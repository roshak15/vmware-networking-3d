/**
 * 4-Layer Multi-Hypervisor & Container L2/L3/L4 Packet Routing Engine
 * Covers:
 *  - VMware Workstation Pro (Bridged, NAT, Host-Only, Custom, LAN Segment, Disconnected)
 *  - Microsoft Hyper-V (External w/ AllowManagementOS, Default WinNAT, Internal w/ New-NetNat, Private, VLAN 10)
 *  - Linux KVM / libvirt (Host Bridge br0, NAT virbr0, Routed virbr1 w/ static route check, Isolated, Macvtap kernel block)
 *  - Layer-4 Containers (Docker, Podman w/ pasta & Pods, LXC) + 2-level DNAT port forwarding validation!
 */

import { HOST_INFO } from "../state/networkStore.js";

function randEphPort() {
  return 51000 + Math.floor(Math.random() * 9000);
}

function hop(from, to, header, desc, color, blocked = false, badge = null) {
  return { from, to, header, desc, color, blocked, badge };
}

function okResult(summary, hops, shortBadge) {
  return { ok: true, summary, hops, shortBadge, blockedAt: null };
}

function failResult(summary, hops, blockedAt) {
  return { ok: false, summary, hops, shortBadge: "✕ DROP / BLOCKED", blockedAt };
}

function resolveContainerPortMatch(ct, targetPort) {
  if (!ct) return { ok: true, note: "" };
  if (ct.netMode === "none") {
    return { ok: false, reason: `${ct.name} má --network none (jen loopback 127.0.0.1).` };
  }
  if (ct.netMode === "macvlan" || ct.netMode === "vm-br0") {
    return { ok: true, mode: "direct", matchedPort: targetPort || ct.ports?.[0]?.ctPort || 80 };
  }
  if (ct.netMode === "host") {
    const port = Number(targetPort) || ct.ports?.[0]?.ctPort || 80;
    const match = (ct.ports || []).find((p) => Number(p.ctPort) === port);
    if (!match && targetPort) {
      return { ok: false, reason: `Na ${ct.name} (host netns) neběží port :${port}.` };
    }
    return { ok: true, mode: "host", matchedPort: port };
  }
  // NAT / bridge / pasta / pod / lxcbr0 require published vmPort!
  const ports = ct.ports || [];
  if (ports.length === 0) {
    return { ok: false, reason: `${ct.name} (${ct.netMode}) nemá publikovaný žádný port (-p chybí)!` };
  }
  const reqPort = Number(targetPort) || ports[0].vmPort;
  const match = ports.find((p) => Number(p.vmPort) === reqPort);
  if (!match) {
    const avail = ports.map((p) => `:${p.vmPort}→:${p.ctPort}`).join(", ");
    return { ok: false, reason: `Port :${reqPort} není publikován na ${ct.name} (otevřeno jen ${avail}).` };
  }
  return { ok: true, mode: "dnat", vmPort: match.vmPort, ctPort: match.ctPort, proto: match.proto || "TCP" };
}

/**
 * Route a test packet between any nodes:
 *   sourceId / targetId: "vm1".."vm6" | "ct1".."ctN" | "host" | "nas" | "internet"
 *   targetPort (optional): explicit TCP/UDP port for container/DNAT verification
 */
export function simulatePacket(store, sourceId, targetId, targetPort = null) {
  if (sourceId === targetId) {
    return failResult("Zdroj a cíl nesmí být stejné zařízení.", [], null);
  }

  const srcCt = sourceId.startsWith("ct") ? store.getContainer(sourceId) : null;
  const dstCt = targetId.startsWith("ct") ? store.getContainer(targetId) : null;
  const srcVm = srcCt ? store.getVm(srcCt.vmId) : sourceId.startsWith("vm") ? store.getVm(sourceId) : null;
  const dstVm = dstCt ? store.getVm(dstCt.vmId) : targetId.startsWith("vm") ? store.getVm(targetId) : null;

  // --- Special Case: Container -> Container on the SAME parent VM ---
  if (srcCt && dstCt && srcCt.vmId === dstCt.vmId) {
    if (srcCt.netMode === "none" || dstCt.netMode === "none") {
      return failResult(
        `BLOKOVÁNO: Jeden z kontejnerů má síťový režim „none“ (jen loopback lo).`,
        [hop(`ct:${srcCt.id}`, `vm:${srcVm.id}`, "--network none", "Síťový namespace je izolován", "#ef4444", true, "✕ DROP: network none")],
        `ct:${srcCt.id}`
      );
    }
    if (srcCt.netMode === "pod" && dstCt.netMode === "pod" && srcCt.podName === dstCt.podName) {
      return okResult(
        `OK (Sdílený Podman Pod „${srcCt.podName}“): ${srcCt.name} a ${dstCt.name} sdílí stejný infra network namespace a mluví spolu přes 127.0.0.1!`,
        [hop(`ct:${srcCt.id}`, `ct:${dstCt.id}`, `127.0.0.1 (Pod ${srcCt.podName})`, "Sdílený localhost uvnitř Podu", "#a855f7", false, "Pod lo 127.0.0.1")],
        `OK (Pod localhost)`
      );
    }
    if (srcCt.runtime === "podman" && srcCt.netMode === "pasta" && dstCt.netMode === "pasta") {
      return failResult(
        `BLOKOVÁNO (Rootless pasta): Dva samostatné Podman rootless kontejnery bez Podu mají oddělené netns. Pro CT↔CT je dej do společného Podman Podu!`,
        [hop(`ct:${srcCt.id}`, `vm:${srcVm.id}`, "pasta netns izolace", "Chybí sdílený Pod nebo bridge", "#ef4444", true, "✕ DROP: pasta izolace")],
        `vm:${srcVm.id}`
      );
    }
    if (srcCt.netMode === dstCt.netMode || (srcCt.netMode === "bridge" && dstCt.netMode === "bridge")) {
      return okResult(
        `OK (L2 CT↔CT uvnitř ${srcVm.name}): Přímá komunikace přes interní bridge ${srcCt.netMode} (${srcCt.ip} → ${dstCt.ip}).`,
        [
          hop(`ct:${srcCt.id}`, `vm:${srcVm.id}`, `${srcCt.ip} → ${dstCt.ip}`, `Interní bridge ${srcCt.netMode}`, "#0ea5e9"),
          hop(`vm:${srcVm.id}`, `ct:${dstCt.id}`, "Doručeno v rámci VM", "Stejný síťový segment", "#22c55e"),
        ],
        `OK (CT↔CT ${srcCt.netMode})`
      );
    }
    return okResult(
      `OK (Přes ${srcVm.name}): ${srcCt.name} (${srcCt.netMode}) osloví ${dstCt.name} (${dstCt.netMode}) přes IP/port mateřské VM.`,
      [
        hop(`ct:${srcCt.id}`, `vm:${srcVm.id}`, `${srcCt.ip} → VM IP`, "Směrování přes síťový stack VM", "#38bdf8"),
        hop(`vm:${srcVm.id}`, `ct:${dstCt.id}`, `Přepnuto na ${dstCt.name}`, "Doručeno uvnitř Linux VM", "#22c55e"),
      ],
      `OK (CT↔CT přes VM)`
    );
  }

  // --- Special Case: Container <-> its own parent VM ---
  if (srcCt && targetId === srcCt.vmId) {
    if (srcCt.netMode === "none") {
      return failResult(
        `BLOKOVÁNO: ${srcCt.name} má --network none.`,
        [hop(`ct:${srcCt.id}`, `ct:${srcCt.id}`, "no veth", "Žádné rozhraní k VM", "#ef4444", true, "✕ DROP: none")],
        `ct:${srcCt.id}`
      );
    }
    if (srcCt.netMode === "macvlan") {
      return failResult(
        `KERNEL BLOCK (Docker macvlan): Jádro Linuxu blokuje přímou komunikaci mezi macvlan kontejnerem a jeho mateřskou VM (${srcVm.name}) přes stejné rozhraní!`,
        [hop(`ct:${srcCt.id}`, `vm:${srcVm.id}`, "macvlan hairpin block", "Linux kernel blokuje CT ↔ mateřská VM", "#ef4444", true, "✕ KERNEL BLOCK: macvlan")],
        `vm:${srcVm.id}`
      );
    }
    return okResult(
      `OK (CT → mateřská VM): ${srcCt.name} komunikuje s ${srcVm.name} přes ${srcCt.netMode === "vm-br0" ? "L2 br0" : srcCt.netMode}.`,
      [hop(`ct:${srcCt.id}`, `vm:${srcVm.id}`, `${srcCt.ip} → ${srcVm.nic1.ip}`, `Přímé spojení (${srcCt.netMode})`, "#22c55e")],
      `OK (CT → ${srcVm.name})`
    );
  }
  if (dstCt && sourceId === dstCt.vmId) {
    if (dstCt.netMode === "macvlan") {
      return failResult(
        `KERNEL BLOCK (Docker macvlan): Mateřská VM (${dstVm.name}) nemůže přímo pingnout svůj vlastní macvlan kontejner!`,
        [hop(`vm:${dstVm.id}`, `ct:${dstCt.id}`, "macvlan isolation", "Kernel blokuje VM ↔ macvlan CT", "#ef4444", true, "✕ KERNEL BLOCK: macvlan")],
        `ct:${dstCt.id}`
      );
    }
    if (dstCt.netMode === "none") {
      return failResult(
        `BLOKOVÁNO: ${dstCt.name} má --network none.`,
        [hop(`vm:${dstVm.id}`, `vm:${dstVm.id}`, "Izolováno", "Kontejner nemá rozhraní", "#ef4444", true, "✕ DROP: none")],
        `vm:${dstVm.id}`
      );
    }
    return okResult(
      `OK (VM → CT): ${dstVm.name} přistupuje přímo do kontejneru ${dstCt.name} (${dstCt.ip}).`,
      [hop(`vm:${dstVm.id}`, `ct:${dstCt.id}`, `${dstVm.nic1.ip} → ${dstCt.ip}`, `Přes ${dstCt.netMode}`, "#22c55e")],
      `OK (${dstVm.name} → ${dstCt.name})`
    );
  }

  // --- If source is a container going outside its VM ---
  let prefixHops = [];
  if (srcCt) {
    if (srcCt.netMode === "none") {
      return failResult(
        `BLOKOVÁNO: ${srcCt.name} je spuštěn s --network none (žádný uplink ven z VM).`,
        [hop(`ct:${srcCt.id}`, `ct:${srcCt.id}`, "jen lo (127.0.0.1)", "Síťový namespace je odpojen", "#ef4444", true, "✕ DROP: network none")],
        `ct:${srcCt.id}`
      );
    }
    const isL2Direct = srcCt.netMode === "macvlan" || srcCt.netMode === "vm-br0";
    prefixHops.push(
      hop(
        `ct:${srcCt.id}`,
        `vm:${srcVm.id}`,
        isL2Direct ? `L2 ${srcCt.netMode} (${srcCt.ip})` : `SRC-NAT: ${srcCt.ip} → ${srcVm.nic1.ip}`,
        isL2Direct
          ? `Přímá MAC kontejneru přes ${srcCt.netMode}`
          : `1. překlad NAT uvnitř ${srcVm.name} (${srcCt.netMode})`,
        isL2Direct ? "#f59e0b" : "#0ea5e9",
        false,
        isL2Direct ? null : `CT SNAT → ${srcVm.nic1.ip}`
      )
    );
  }

  // --- Compute core VM-level route across active hypervisor ---
  const coreSrc = srcVm ? srcVm.id : sourceId;
  const coreDst = dstVm ? dstVm.id : targetId;
  const effectivePort = targetPort || (dstCt ? (dstCt.ports?.[0]?.vmPort || dstCt.ports?.[0]?.ctPort) : null);

  const vmResult = routeBetweenVmAndEndpoints(store, coreSrc, coreDst, effectivePort, dstCt);

  if (!vmResult.ok) {
    return failResult(vmResult.summary, [...prefixHops, ...vmResult.hops], vmResult.blockedAt);
  }

  // --- Append destination container hop + Level-2 DNAT port verification ---
  let suffixHops = [];
  if (dstCt) {
    const portCheck = resolveContainerPortMatch(dstCt, effectivePort);
    if (!portCheck.ok) {
      return failResult(
        `RST / DROP na ${dstVm.name}: Paket dorazil do VM, ale kontejner ${dstCt.name} není dostupný — ${portCheck.reason}`,
        [
          ...prefixHops,
          ...vmResult.hops,
          hop(`vm:${dstVm.id}`, `ct:${dstCt.id}`, `RST :${effectivePort || "?"}`, portCheck.reason, "#ef4444", true, `✕ RST: Port není publikován`),
        ],
        `vm:${dstVm.id}`
      );
    }
    const label =
      portCheck.mode === "dnat"
        ? `DNAT :${portCheck.vmPort} → ${dstCt.ip}:${portCheck.ctPort}/${portCheck.proto}`
        : portCheck.mode === "host"
        ? `HOST NETNS :${portCheck.matchedPort}`
        : `L2 DIRECT → ${dstCt.ip}:${portCheck.matchedPort}`;
    suffixHops.push(
      hop(`vm:${dstVm.id}`, `ct:${dstCt.id}`, label, `Doručeno do ${dstCt.runtime.toUpperCase()} kontejneru ${dstCt.name}`, "#22c55e", false, label)
    );
    return okResult(
      `OK (${dstCt.name}): ${vmResult.summary} → následně ${label}.`,
      [...prefixHops, ...vmResult.hops, ...suffixHops],
      `✓ OK → ${dstCt.name} (:${portCheck.ctPort || portCheck.matchedPort})`
    );
  }

  const finalNote = srcCt ? `Odchod z ${srcCt.name} přes ${srcVm.name}: ${vmResult.summary}` : vmResult.summary;
  return okResult(finalNote, [...prefixHops, ...vmResult.hops], vmResult.shortBadge);
}

function routeBetweenVmAndEndpoints(store, sourceId, targetId, targetPort, dstCt) {
  const hv = store.hypervisor;
  const srcPort = randEphPort();
  const srcVm = sourceId.startsWith("vm") ? store.getVm(sourceId) : null;
  const dstVm = targetId.startsWith("vm") ? store.getVm(targetId) : null;

  // =========================================================================
  // CASE 1: Physical LAN Peer (NAS 192.168.1.50) -> VM (Inbound test!)
  // =========================================================================
  if (sourceId === "nas" && dstVm) {
    const nic = dstVm.nic1;
    const meta = store.getModeMeta(nic.mode);
    if (!store.physicalLinkUp) {
      return failResult("Fyzický kabel eth0 hostitele je odpojen (Link DOWN).", [
        hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${dstVm.name}`, "LAN L2 rámec", "#38bdf8"),
        hop("router", "host:eth0", "Link DOWN", "Fyzická eth0 odpojena", "#ef4444", true, "✕ DROP: eth0 DOWN"),
      ], "host:eth0");
    }
    if (!nic.connected || meta.role === "offline") {
      return failResult(`${dstVm.name} je odpojená (${meta.label}).`, [
        hop("nas", "router", `${HOST_INFO.lanPeerIp}`, "Cíl nedostupný", "#ef4444", true, "✕ DROP: VM Offline"),
      ], "router");
    }

    if (meta.role === "external" || (hv === "kvm" && meta.role === "isolated-l2")) {
      return okResult(
        `OK (${meta.short}): ${dstVm.name} má vlastní IP ${nic.ip} přímo ve fyzické LAN.`,
        [
          hop("nas", "router", `SRC ${HOST_INFO.lanPeerIp} → DST ${nic.ip}`, "Fyzický LAN switch (L2)", "#38bdf8"),
          hop("router", "host:eth0", `SRC ${HOST_INFO.lanPeerIp} → DST ${nic.ip}`, `Průchod přes eth0 (${meta.short})`, "#38bdf8"),
          hop("host:eth0", `vswitch:${nic.vnetId}`, `DST MAC ${nic.mac}`, "L2 most bez NATu", "#38bdf8"),
          hop(`vswitch:${nic.vnetId}`, `vm:${dstVm.id}`, `OK (${nic.ip})`, `${dstVm.name} odpovídá přímo`, "#22c55e"),
        ],
        `Ping OK (${meta.short})`
      );
    }

    // KVM Routed (virbr1): direct inbound without NAT if static route exists!
    if (hv === "kvm" && meta.role === "internal") {
      const vn = store.vnets.vmnet1;
      if (!vn.staticRouteOnLanRouter) {
        return failResult(
          `DROP na LAN Routeru: KVM Routed (virbr1) nepoužívá NAT a na routeru ${HOST_INFO.routerIp} chybí statická routa 192.168.130.0/24 via 192.168.1.10!`,
          [
            hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${nic.ip}`, "Hledá cestu do 192.168.130.0/24", "#38bdf8"),
            hop("router", "router", "No route to 192.168.130.0/24", "Zapni statickou routu v editoru!", "#ef4444", true, "✕ DROP: Chybí statická routa"),
          ],
          "router"
        );
      }
      return okResult(
        `OK (KVM Routed L3): Přímý přístup z LAN na ${nic.ip} bez Port Forwardingu díky statické routě na routeru!`,
        [
          hop("nas", "router", `SRC ${HOST_INFO.lanPeerIp} → DST ${nic.ip}`, "LAN router má statickou routu via .10", "#a855f7"),
          hop("router", "host:eth0", "L3 forward → 192.168.1.10", "Čisté směrování bez NATu", "#a855f7"),
          hop("host:eth0", "vswitch:vmnet1", "virbr1 (forward mode='route')", "Průchod bez překladu IP", "#a855f7"),
          hop("vswitch:vmnet1", `vm:${dstVm.id}`, `OK (${nic.ip})`, `${dstVm.name} odpovídá přímo`, "#22c55e"),
        ],
        `OK (KVM Routed bez NAT)`
      );
    }

    // Hyper-V Internal + New-NetNat (stable static mapping!)
    if (hv === "hyperv" && meta.role === "internal" && store.vnets.vmnet1.enableNetNat) {
      const pf = store.portForwarding;
      if (pf.enabled && pf.vmId === dstVm.id) {
        store.recordNatEntry(nic.ip, pf.vmPort, pf.hostPort, HOST_INFO.lanPeerIp, srcPort, "NetNat StaticMap");
        return okResult(
          `OK (Hyper-V Add-NetNatStaticMapping): Host:${pf.hostPort} → ${nic.ip}:${pf.vmPort}.`,
          [
            hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${HOST_INFO.physicalIp}:${pf.hostPort}`, "LAN požadavek na Host IP", "#38bdf8"),
            hop("router", "host:eth0", `Host :${pf.hostPort}`, "Přijato na Host", "#38bdf8"),
            hop("host:eth0", "vswitch:vmnet1", `DNAT :${pf.hostPort} → ${nic.ip}:${pf.vmPort}`, "WinNAT static mapping", "#22c55e", false, `NetNat :${pf.hostPort}→:${pf.vmPort}`),
            hop("vswitch:vmnet1", `vm:${dstVm.id}`, `Doručeno do ${dstVm.name}`, "IntSwitch OK", "#22c55e"),
          ],
          `OK (NetNat :${pf.hostPort})`
        );
      }
      return failResult(
        `BLOKOVÁNO (Hyper-V NetNat): Zapni Port Forwarding (Add-NetNatStaticMapping) pro ${dstVm.name}!`,
        [
          hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${HOST_INFO.physicalIp}`, "Pokus o příchozí spojení", "#38bdf8"),
          hop("router", "host:eth0", "Chybí StaticMapping", "WinNAT zahazuje", "#ef4444", true, "✕ DROP: Chybí StaticMapping"),
        ],
        "host:eth0"
      );
    }

    // Standard NAT (VMware VMnet8 / KVM virbr0 / Hyper-V Default Switch)
    if (meta.role === "nat") {
      if (hv === "hyperv") {
        return failResult(
          `BLOKOVÁNO (Hyper-V Default Switch): Dynamický HNS switch nemá GUI Port Forwarding. Pro stabilní PF použij Internal Switch + New-NetNat!`,
          [
            hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${HOST_INFO.physicalIp}`, "Pokus na Default Switch", "#38bdf8"),
            hop("router", "host:eth0", "HNS WinNAT blokuje", "Default Switch bez static mappingu", "#ef4444", true, "✕ DROP: Default Switch"),
          ],
          "host:eth0"
        );
      }
      const pf = store.portForwarding;
      const reqPort = Number(targetPort) || pf.hostPort;
      if (pf.enabled && pf.vmId === dstVm.id && (!targetPort || Number(pf.hostPort) === reqPort || dstCt)) {
        const mappedVmPort = pf.vmPort;
        store.recordNatEntry(nic.ip, mappedVmPort, pf.hostPort, HOST_INFO.lanPeerIp, srcPort, "DNAT PF");
        return okResult(
          `OK (DNAT Port Forwarding): Host ${HOST_INFO.physicalIp}:${pf.hostPort} → ${dstVm.name} (${nic.ip}:${mappedVmPort}).`,
          [
            hop("nas", "router", `${HOST_INFO.lanPeerIp}:${srcPort} → ${HOST_INFO.physicalIp}:${pf.hostPort}`, "LAN TCP SYN na Host IP", "#38bdf8"),
            hop("router", "host:eth0", `DST ${HOST_INFO.physicalIp}:${pf.hostPort}`, "Přijato na eth0 hostitele", "#38bdf8"),
            hop("host:eth0", "vswitch:vmnet8", `DNAT :${pf.hostPort} → ${nic.ip}:${mappedVmPort}`, `${store.profile.shortName} NAT překlad cíle`, "#22c55e", false, `DNAT → ${nic.ip}:${mappedVmPort}`),
            hop("vswitch:vmnet8", `vm:${dstVm.id}`, `DST ${nic.ip}:${mappedVmPort}`, `Doručeno do ${dstVm.name}`, "#22c55e"),
          ],
          `DNAT :${pf.hostPort} → :${mappedVmPort}`
        );
      }
      return failResult(
        `BLOKOVÁNO (${meta.label}): Příchozí provoz z LAN je blokován — zapni Port Forwarding na ${dstVm.name} v editoru sítí!`,
        [
          hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${HOST_INFO.physicalIp}:8080`, "Pokus o příchozí spojení", "#38bdf8"),
          hop("router", "host:eth0", `DST ${HOST_INFO.physicalIp}:8080`, "Přijato na eth0 hostitele", "#38bdf8"),
          hop("host:eth0", "vswitch:vmnet8", "Chybí pravidlo DNAT / Port Forwarding", "NAT služba zahazuje nevyžádaný paket", "#ef4444", true, "✕ DROP: Chybí Port Forwarding"),
        ],
        "vswitch:vmnet8"
      );
    }

    return failResult(
      `BLOKOVÁNO (${meta.label}): Izolovaná virtuální síť není dosažitelná z fyzické LAN.`,
      [
        hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${dstVm.name}`, "Router nezná cestu", "#38bdf8"),
        hop("router", "host:eth0", "No route to host", `Režim ${meta.short} je izolovaný od LAN`, "#ef4444", true, "✕ DROP: Izolováno"),
      ],
      "host:eth0"
    );
  }

  // =========================================================================
  // CASE 2: Host PC <-> VM (Checks Hyper-V AllowManagementOS & KVM Macvtap!)
  // =========================================================================
  if ((sourceId === "host" && dstVm) || (srcVm && targetId === "host")) {
    const vm = srcVm || dstVm;
    const toHost = Boolean(srcVm);
    const nic = vm.nic1;
    const meta = store.getModeMeta(nic.mode);
    const vn = nic.vnetId ? store.vnets[nic.vnetId] : null;
    const a = toHost ? `vm:${vm.id}` : "host:os";
    const b = toHost ? "host:os" : `vm:${vm.id}`;

    if (!nic.connected || meta.role === "offline") {
      return failResult(`${vm.name} je odpojená (${meta.label}).`, [
        hop(a, a, "NO-CARRIER", "Virtuální kabel odpojen", "#ef4444", true, "✕ DROP: Offline"),
      ], a);
    }
    // Classic KVM Macvtap Kernel Trap!
    if (hv === "kvm" && meta.role === "isolated-l2") {
      return failResult(
        `KERNEL BLOCK (KVM Macvtap): Jádro Linuxu blokuje komunikaci mezi Host PC a macvtap VM přes stejnou fyzickou eth0! (Řešení: použij Host Bridge br0.)`,
        [hop(a, "vswitch:lan-lab-a", `eth0 ↔ macvtap0`, "Linux kernel izoluje Host od Macvtap", "#ef4444", true, "✕ KERNEL BLOCK: Macvtap")],
        "vswitch:lan-lab-a"
      );
    }
    // Hyper-V External with AllowManagementOS = false!
    if (hv === "hyperv" && meta.role === "external" && vn && !vn.allowManagementOs) {
      return failResult(
        `BLOKOVÁNO (Hyper-V External): AllowManagementOS je vypnuté — pNIC je vyhrazena jen pro VM, Host OS nemá vEthernet rozhraní!`,
        [hop(a, "vswitch:vmnet0", "AllowManagementOS = FALSE", "Host OS odpojen z ExtSwitch", "#ef4444", true, "✕ DROP: Mgmt OS OFF")],
        "vswitch:vmnet0"
      );
    }
    if (meta.role === "isolated-l2" || (hv === "hyperv" && meta.role === "custom")) {
      return failResult(
        `BLOKOVÁNO (${meta.label}): Tato síť nemá adaptér na Host OS (žádný Host Virtual Adapter / vEthernet).`,
        [hop(a, `vswitch:${nic.vnetId}`, "Bez Host adaptéru", "Hostitel není připojen k tomuto switchi", "#ef4444", true, "✕ DROP: Bez Host adaptéru")],
        `vswitch:${nic.vnetId}`
      );
    }
    if (meta.role === "external") {
      return okResult(
        `OK (${meta.short}): Přímá komunikace Host PC (${HOST_INFO.physicalIp}) ↔ ${vm.name} (${nic.ip}) po L2.`,
        [
          hop(a, `vswitch:${nic.vnetId}`, `${HOST_INFO.physicalIp} ↔ ${nic.ip}`, `L2 ${vn.name}`, "#38bdf8"),
          hop(`vswitch:${nic.vnetId}`, b, "ICMP Echo OK", "Obousměrná komunikace funguje", "#22c55e"),
        ],
        `Ping Host OK (${meta.short})`
      );
    }
    if (vn && !vn.hostAdapter) {
      return failResult(
        `BLOKOVÁNO (${vn.name}): Host Virtual Adapter je v editoru vypnutý!`,
        [hop(a, `vswitch:${vn.id}`, "Host Adaptér OFF", `Zapni Host adaptér pro ${vn.name}`, "#ef4444", true, "✕ DROP: Host Adaptér OFF")],
        `vswitch:${vn.id}`
      );
    }
    if (nic.status === "APIPA") {
      return failResult(
        `SELHALO (APIPA): ${vm.name} má jen ${nic.ip} (chybí DHCP / statická IP) — jiná podsíť než Host ${vn.hostIp}.`,
        [hop(a, `vswitch:${vn.id}`, `${nic.ip} vs. ${vn.hostIp}`, "Nesoulad podsítí (APIPA)", "#ef4444", true, "✕ DROP: APIPA")],
        `vswitch:${vn.id}`
      );
    }
    return okResult(
      `OK (${vn.name}): Přímá komunikace Host (${vn.hostIp}) ↔ ${vm.name} (${nic.ip}).`,
      [
        hop(a, `vswitch:${vn.id}`, `${vn.hostIp} ↔ ${nic.ip}`, `Host rozhraní na ${vn.name}`, vn.color),
        hop(`vswitch:${vn.id}`, b, "ICMP Echo OK", "Host ↔ VM OK", "#22c55e"),
      ],
      `Ping Host (${vn.hostIp}) OK`
    );
  }

  // =========================================================================
  // CASE 3: VM -> VM
  // =========================================================================
  if (srcVm && dstVm) {
    const sNic = srcVm.nic1;
    const dNic = dstVm.nic1;
    const sMeta = store.getModeMeta(sNic.mode);
    const dMeta = store.getModeMeta(dNic.mode);
    if (!sNic.connected || !dNic.connected) {
      return failResult("Jedna z VM má odpojený adaptér.", [
        hop(`vm:${srcVm.id}`, `vm:${srcVm.id}`, "Link DOWN", "Chybí spojení", "#ef4444", true, "✕ DROP: Offline"),
      ], `vm:${srcVm.id}`);
    }
    // KVM Macvtap mode: private/vepa blocks VM<->VM on same host!
    if (hv === "kvm" && sMeta.role === "isolated-l2" && dMeta.role === "isolated-l2") {
      const mMode = store.vnets["lan-lab-a"].macvtapMode || "bridge";
      if (mMode !== "bridge") {
        return failResult(
          `BLOKOVÁNO (Macvtap mode=${mMode}): V režimu „${mMode}“ spolu VM na stejné eth0 nemohou komunikovat napřímo!`,
          [hop(`vm:${srcVm.id}`, "vswitch:lan-lab-a", `mode=${mMode}`, "Macvtap zakazuje přímý VM↔VM přenos", "#ef4444", true, `✕ DROP: Macvtap ${mMode}`)],
          "vswitch:lan-lab-a"
        );
      }
    }
    const sharedVnet =
      (sNic.vnetId && sNic.vnetId === dNic.vnetId) ||
      (srcVm.nic2?.connected && srcVm.nic2.vnetId === dNic.vnetId) ||
      (dstVm.nic2?.connected && dstVm.nic2.vnetId === sNic.vnetId);
    if (sharedVnet) {
      const commonId = sNic.vnetId === dNic.vnetId ? sNic.vnetId : srcVm.nic2?.vnetId || sNic.vnetId;
      const vn = store.vnets[commonId];
      return okResult(
        `OK (L2 ${vn.name}): ${srcVm.name} (${sNic.ip}) ↔ ${dstVm.name} (${dNic.ip}).`,
        [
          hop(`vm:${srcVm.id}`, `vswitch:${commonId}`, `${sNic.ip} → ${dNic.ip}`, `L2 switch ${vn.name}`, vn.color),
          hop(`vswitch:${commonId}`, `vm:${dstVm.id}`, "ICMP Echo OK", "Stejný virtuální switch", "#22c55e"),
        ],
        `OK (${vn.name})`
      );
    }
    if (sMeta.role === "nat" && dMeta.role === "external") {
      store.recordNatEntry(sNic.ip, srcPort, 60120, dNic.ip, 80, "SNAT→LAN");
      return okResult(
        `OK (NAT → External): ${srcVm.name} přeloží SRC IP na ${HOST_INFO.physicalIp} a dosáhne ${dstVm.name} (${dNic.ip}).`,
        [
          hop(`vm:${srcVm.id}`, "vswitch:vmnet8", `SRC ${sNic.ip}`, "Odesláno na NAT bránu", "#22c55e"),
          hop("vswitch:vmnet8", "host:eth0", `SRC-NAT → ${HOST_INFO.physicalIp}`, "Překlad zdrojové IP", "#22c55e", false, `SRC-NAT → ${HOST_INFO.physicalIp}`),
          hop("host:eth0", "vswitch:vmnet0", `DST ${dNic.ip}`, "L2 most na External", "#38bdf8"),
          hop("vswitch:vmnet0", `vm:${dstVm.id}`, "Doručeno OK", "External VM odpovídá", "#22c55e"),
        ],
        `OK (SRC-NAT → ${dNic.ip})`
      );
    }
    return failResult(
      `BLOKOVÁNO: ${srcVm.name} (${sMeta.short}) a ${dstVm.name} (${dMeta.short}) jsou na oddělených virtuálních sítích.`,
      [hop(`vm:${srcVm.id}`, `vswitch:${sNic.vnetId}`, "Oddělené sítě", "Chybí router mezi vSwitchi", "#ef4444", true, "✕ DROP: Jiný vSwitch")],
      `vswitch:${sNic.vnetId}`
    );
  }

  // =========================================================================
  // CASE 4: VM -> Physical LAN Peer (NAS) or Internet (8.8.8.8)
  // =========================================================================
  if (!srcVm) return failResult("Neplatný zdroj paketu.", [], null);
  const nic = srcVm.nic1;
  const meta = store.getModeMeta(nic.mode);
  const isInternet = targetId === "internet";
  const dstIp = isInternet ? HOST_INFO.internetIp : HOST_INFO.lanPeerIp;
  const dstLabel = isInternet ? "Internet (8.8.8.8)" : "LAN NAS (192.168.1.50)";

  if (!nic.connected || meta.role === "offline") {
    return failResult(`${srcVm.name} je odpojená (${meta.label}).`, [
      hop(`vm:${srcVm.id}`, `vm:${srcVm.id}`, "NO-CARRIER", "Virtuální kabel odpojen", "#ef4444", true, "✕ DROP: Offline"),
    ], `vm:${srcVm.id}`);
  }

  // KVM Routed virbr1 -> checks staticRouteOnLanRouter!
  if (hv === "kvm" && meta.role === "internal") {
    const vn = store.vnets.vmnet1;
    if (!vn.staticRouteOnLanRouter) {
      return failResult(
        `DROP (zpětná cesta): Paket z ${nic.ip} prošel BEZ NATu až na LAN router ${HOST_INFO.routerIp}, ten ale nezná statickou routu pro 192.168.130.0/24!`,
        [
          hop(`vm:${srcVm.id}`, "vswitch:vmnet1", `SRC ${nic.ip} → DST ${dstIp}`, "KVM Routed (BEZ NAT!)", "#a855f7"),
          hop("vswitch:vmnet1", "host:eth0", `SRC ${nic.ip} (nezměněno)`, "Čistý L3 forwarding", "#a855f7"),
          hop("host:eth0", "router", `Chybí routa zpět pro 192.168.130.0/24`, "Zapni statickou routu v editoru!", "#ef4444", true, "✕ DROP: Chybí statická routa"),
        ],
        "router"
      );
    }
    return okResult(
      `OK (KVM Routed L3): Paket opouští PC BEZ NATu (SRC ${nic.ip}); zpětná cesta funguje díky statické routě na ${HOST_INFO.routerIp}!`,
      [
        hop(`vm:${srcVm.id}`, "vswitch:vmnet1", `SRC ${nic.ip} → DST ${dstIp}`, "Routed virbr1", "#a855f7"),
        hop("vswitch:vmnet1", "host:eth0", `SRC ${nic.ip} (bez NAT!)`, "L3 forwarding na Hostu", "#a855f7", false, "Bez NAT (L3 Route)"),
        hop("host:eth0", "router", `Statická routa OK`, isInternet ? "WAN NAT na routeru" : "L2 přepnutí na NAS", "#38bdf8"),
        hop("router", isInternet ? "internet" : "nas", `Doručeno do ${dstLabel}`, "Obousměrná komunikace OK", "#22c55e"),
      ],
      `OK (Routed bez NAT)`
    );
  }

  // Hyper-V Internal Switch (works ONLY when New-NetNat enabled!)
  if (hv === "hyperv" && meta.role === "internal") {
    const vn = store.vnets.vmnet1;
    if (!vn.enableNetNat) {
      return failResult(
        `BLOKOVÁNO (Hyper-V Internal): Bez zapnutého New-NetNat nemá Internal Switch žádnou cestu ven!`,
        [hop(`vm:${srcVm.id}`, "vswitch:vmnet1", "Internal bez NAT", "Zapni New-NetNat v editoru!", "#ef4444", true, "✕ DROP: New-NetNat OFF")],
        "vswitch:vmnet1"
      );
    }
    store.recordNatEntry(nic.ip, srcPort, 60500 + (srcPort % 2000), dstIp, isInternet ? 443 : 445, "WinNAT");
    return okResult(
      `OK (Hyper-V Internal + New-NetNat): WinNAT přeložil ${nic.ip} na Host IP ${HOST_INFO.physicalIp}.`,
      [
        hop(`vm:${srcVm.id}`, "vswitch:vmnet1", `SRC ${nic.ip} → DST ${dstIp}`, "GW 192.168.150.1 (WinNAT)", "#a855f7"),
        hop("vswitch:vmnet1", "host:eth0", `SRC-NAT → ${HOST_INFO.physicalIp}`, "Hyper-V WinNAT překlad", "#22c55e", false, `WinNAT → ${HOST_INFO.physicalIp}`),
        hop("host:eth0", "router", `Fyzická LAN (${HOST_INFO.routerIp})`, "Odchod ven", "#38bdf8"),
        hop("router", isInternet ? "internet" : "nas", `Doručeno do ${dstLabel}`, "WinNAT OK", "#22c55e"),
      ],
      `OK (WinNAT → ${HOST_INFO.physicalIp})`
    );
  }

  // Isolated L2 (VMware LAN Segment / Hyper-V VLAN 10) -> check Multi-NIC Router VM!
  if (meta.role === "isolated-l2" && hv !== "kvm") {
    const lanRouterVm = store.vms.find(
      (v) => v.id !== srcVm.id && v.isRouter && v.nic2?.connected && v.nic1?.connected && ["nat", "external"].includes(store.getModeMeta(v.nic1.mode).role)
    );
    if (lanRouterVm && nic.status === "UP") {
      return okResult(
        `OK (Multi-NIC Router VM ${lanRouterVm.name}): ${srcVm.name} z izolovaného segmentu routuje přes ${lanRouterVm.name} ven do ${dstLabel}!`,
        [
          hop(`vm:${srcVm.id}`, "vswitch:lan-lab-a", `SRC ${nic.ip} → ${lanRouterVm.nic2.ip}`, `Přes L2 segment na ${lanRouterVm.name}`, "#f43f5e"),
          hop("vswitch:lan-lab-a", `vm:${lanRouterVm.id}`, `L3 Forwarding + NAT`, `${lanRouterVm.name} přepojuje NIC2 → NIC1`, "#f59e0b", false, `Router VM: ${lanRouterVm.name}`),
          hop(`vm:${lanRouterVm.id}`, `vswitch:${lanRouterVm.nic1.vnetId}`, `Odchod přes NIC1`, "Výstup z Router VM", "#22c55e"),
          hop(`vswitch:${lanRouterVm.nic1.vnetId}`, "host:eth0", `SRC ${HOST_INFO.physicalIp}`, "Do fyzické LAN", "#22c55e"),
          hop("host:eth0", "router", `Router ${HOST_INFO.routerIp}`, "Doručování", "#38bdf8"),
          hop("router", isInternet ? "internet" : "nas", `Doručeno do ${dstLabel}`, "OK!", "#22c55e"),
        ],
        `OK přes ${lanRouterVm.name}`
      );
    }
    return failResult(
      `BLOKOVÁNO (${meta.label}): Izolovaný L2 segment bez brány ven. (Tip: zapni u jiné VM roli Multi-NIC Router VM!)`,
      [hop(`vm:${srcVm.id}`, "vswitch:lan-lab-a", `${nic.ip} → ${dstIp}`, "Izolovaný L2 segment", "#ef4444", true, "✕ DROP: Izolováno")],
      "vswitch:lan-lab-a"
    );
  }

  if (meta.role === "internal" || meta.role === "custom") {
    return failResult(
      `BLOKOVÁNO (${meta.label}): Bez brány a bez NATu se paket nedostane ven z PC.`,
      [hop(`vm:${srcVm.id}`, `vswitch:${nic.vnetId}`, `${nic.ip} → ${dstIp}`, "Izolovaná virtuální síť", "#ef4444", true, `✕ DROP: ${meta.short}`)],
      `vswitch:${nic.vnetId}`
    );
  }

  if (!store.physicalLinkUp) {
    return failResult("Fyzický kabel eth0 hostitele je odpojen (Link DOWN).", [
      hop(`vm:${srcVm.id}`, `vswitch:${nic.vnetId}`, `${nic.ip}`, "Přepnuto na vSwitch", meta.color),
      hop(`vswitch:${nic.vnetId}`, "host:eth0", "eth0 DOWN", "Fyzická linka odpojena", "#ef4444", true, "✕ DROP: eth0 DOWN"),
    ], "host:eth0");
  }

  if (meta.role === "external" || (hv === "kvm" && meta.role === "isolated-l2")) {
    return okResult(
      `OK (${meta.short}): Paket odchází s původní SRC IP ${nic.ip} a MAC ${nic.mac} (bez NAT na hostiteli).`,
      [
        hop(`vm:${srcVm.id}`, `vswitch:${nic.vnetId}`, `SRC ${nic.ip} → DST ${dstIp}`, `L2 ${meta.short}`, meta.color),
        hop(`vswitch:${nic.vnetId}`, "host:eth0", `SRC ${nic.ip}`, "Průchod přes eth0", meta.color),
        hop("host:eth0", "router", `Fyzický router ${HOST_INFO.routerIp}`, isInternet ? "WAN NAT" : "LAN switch", "#38bdf8"),
        hop("router", isInternet ? "internet" : "nas", `Doručeno do ${dstLabel}`, "Přímá odpověď OK", "#22c55e"),
      ],
      `OK (${meta.short})`
    );
  }

  // NAT (VMnet8 / Default Switch / virbr0)
  if (nic.status === "APIPA") {
    return failResult(
      `SELHALO (APIPA): DHCP je vypnuté — ${srcVm.name} nemá platnou IP ani bránu!`,
      [hop(`vm:${srcVm.id}`, "vswitch:vmnet8", `${nic.ip}`, "Chybí DHCP / Gateway", "#ef4444", true, "✕ DROP: APIPA")],
      "vswitch:vmnet8"
    );
  }
  const hPort = 60200 + (srcPort % 3000);
  store.recordNatEntry(nic.ip, srcPort, hPort, dstIp, isInternet ? 443 : 445, "SNAT");
  return okResult(
    `OK (${meta.short}): NAT služba přepsala ${nic.ip}:${srcPort} → ${HOST_INFO.physicalIp}:${hPort}.`,
    [
      hop(`vm:${srcVm.id}`, "vswitch:vmnet8", `SRC ${nic.ip}:${srcPort} → DST ${dstIp}`, `GW ${store.vnets.vmnet8.gateway}`, "#22c55e"),
      hop("vswitch:vmnet8", "host:eth0", `SRC-NAT → ${HOST_INFO.physicalIp}:${hPort}`, `${store.profile.shortName} NAT překlad`, "#22c55e", false, `SRC-NAT → ${HOST_INFO.physicalIp}`),
      hop("host:eth0", "router", `Fyzický router ${HOST_INFO.routerIp}`, "Fyzická LAN", "#38bdf8"),
      hop("router", isInternet ? "internet" : "nas", `Doručeno do ${dstLabel}`, "Odpověď se vrátí přes NAT", "#22c55e"),
    ],
    `OK (SRC-NAT → ${HOST_INFO.physicalIp})`
  );
}
