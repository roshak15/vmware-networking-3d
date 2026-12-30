/**
 * Authentic VMware Workstation Pro L2/L3 Packet Router & Reachability Engine
 * Computes exact hop-by-hop 3D paths, L2/L3/L4 header mutations (Bridged L2,
 * VMnet8 SRC-NAT & Port Forwarding DNAT, Host-Only/Custom/LAN Segment isolation,
 * Disconnected L1 fail, and Multi-NIC Virtual Router VM forwarding).
 */

import { HOST_INFO } from "../state/networkStore.js";

/**
 * Node keys used by 3D packet animator:
 *  - "vm:<id>"        : VM node (e.g. "vm:vm1")
 *  - "vswitch:<id>"   : vSwitch blade ("vswitch:vmnet0", "vswitch:vmnet8", "vswitch:vmnet1", "vswitch:vmnet2", "vswitch:lan-lab-a")
 *  - "host:os"        : Host OS TCP/IP & VMware Hypervisor stack
 *  - "host:eth0"      : Host physical NIC (eth0, 192.168.1.10)
 *  - "router"         : Physical LAN Router (192.168.1.1)
 *  - "nas"            : Physical LAN Peer / NAS (192.168.1.50)
 *  - "internet"       : Internet DNS/Web (8.8.8.8)
 */

function randEphPort() {
  return 51000 + Math.floor(Math.random() * 9000);
}

/**
 * Route a test packet from sourceId ("vm1".."vm6" | "host" | "nas")
 * to targetId ("internet" | "host" | "nas" | "vm1".."vm6").
 */
export function simulatePacket(store, sourceId, targetId) {
  const srcPort = randEphPort();
  const isSrcVm = sourceId.startsWith("vm");
  const isDstVm = targetId.startsWith("vm");
  const srcVm = isSrcVm ? store.getVm(sourceId) : null;
  const dstVm = isDstVm ? store.getVm(targetId) : null;

  if (sourceId === targetId) {
    return failResult("Zdroj a cíl nesmí být stejné zařízení.", [], null);
  }

  // =========================================================================
  // CASE 1: Physical LAN Peer (NAS 192.168.1.50) -> VM (Inbound test!)
  // =========================================================================
  if (sourceId === "nas" && dstVm) {
    const nic = dstVm.nic1;
    if (!store.physicalLinkUp) {
      return failResult(
        `Fyzický kabel eth0 hostitele je odpojen (Link DOWN).`,
        [
          hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${dstVm.name}`, "LAN L2 rámec", "#38bdf8"),
          hop("router", "host:eth0", "Link DOWN", "Fyzická eth0 odpojena", "#ef4444", true, "✕ DROP: eth0 DOWN"),
        ],
        "host:eth0"
      );
    }
    if (!nic.connected || nic.mode === "disconnected") {
      return failResult(
        `${dstVm.name} má odpojený virtuální adaptér (Disconnected / NO-CARRIER).`,
        [hop("nas", "router", `${HOST_INFO.lanPeerIp}`, "Cíl nedostupný", "#ef4444", true, "✕ DROP: VM Offline")],
        "router"
      );
    }
    if (nic.mode === "bridged") {
      if (nic.status !== "UP") {
        return failResult(
          `${dstVm.name} (Bridged) nemá aktivní linku.`,
          [hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${dstVm.name}`, "ARP bez odpovědi", "#ef4444", true, "✕ DROP: NO-CARRIER")],
          "router"
        );
      }
      return okResult(
        `OK (Bridged): ${dstVm.name} má vlastní IP ${nic.ip} přímo ve fyzické LAN — NAS se k ní připojí napřímo přes VMnet0.`,
        [
          hop("nas", "router", `SRC ${HOST_INFO.lanPeerIp} → DST ${nic.ip}`, "Fyzický LAN switch (L2)", "#38bdf8"),
          hop("router", "host:eth0", `SRC ${HOST_INFO.lanPeerIp} → DST ${nic.ip}`, "Průchod přes eth0 (VMware Bridge Protocol)", "#38bdf8"),
          hop("host:eth0", "vswitch:vmnet0", `DST MAC ${nic.mac}`, "L2 most VMnet0 (bez NAT!)", "#38bdf8"),
          hop("vswitch:vmnet0", `vm:${dstVm.id}`, `ICMP Echo Reply OK`, `${dstVm.name} odpovídá přímo`, "#22c55e"),
        ],
        `Ping OK (1 ms) • Přímý L2 přístup (Bridged)`
      );
    }
    if (nic.mode === "nat") {
      const pf = store.vnets.vmnet8.portForwarding;
      if (pf.enabled && pf.vmId === dstVm.id && nic.status === "UP") {
        store.recordNatEntry(nic.ip, pf.vmPort, pf.hostPort, HOST_INFO.lanPeerIp, srcPort, `DNAT ${pf.proto}`);
        return okResult(
          `OK (NAT Port Forwarding): Příchozí provoz z LAN na ${HOST_INFO.physicalIp}:${pf.hostPort} je přeložen (DNAT) přes VMnet8 na ${nic.ip}:${pf.vmPort}.`,
          [
            hop("nas", "router", `${HOST_INFO.lanPeerIp}:${srcPort} → ${HOST_INFO.physicalIp}:${pf.hostPort}`, "LAN TCP SYN na Host IP", "#38bdf8"),
            hop("router", "host:eth0", `DST ${HOST_INFO.physicalIp}:${pf.hostPort}`, "Doručeno na eth0 hostitele", "#38bdf8"),
            hop("host:eth0", "vswitch:vmnet8", `DNAT :${pf.hostPort} → ${nic.ip}:${pf.vmPort}`, "VMware NAT Service aplikuje Port Forwarding", "#22c55e", false, `DNAT → ${nic.ip}:${pf.vmPort}`),
            hop("vswitch:vmnet8", `vm:${dstVm.id}`, `DST ${nic.ip}:${pf.vmPort}`, `Doručeno do ${dstVm.name}`, "#22c55e"),
          ],
          `TCP :${pf.hostPort} → :${pf.vmPort} OK (Port Forwarding)`
        );
      }
      return failResult(
        `BLOKOVÁNO (NAT): ${dstVm.name} (${nic.ip}) je skrytá za VMware NAT Service. Zapni Port Forwarding v záložce Virtual Network Editor!`,
        [
          hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${HOST_INFO.physicalIp}:8080`, "Pokus o příchozí spojení z LAN", "#38bdf8"),
          hop("router", "host:eth0", `DST ${HOST_INFO.physicalIp}:8080`, "Přijato na eth0 hostitele", "#38bdf8"),
          hop("host:eth0", "vswitch:vmnet8", "Chybí pravidlo DNAT / Port Forwarding", "VMware NAT zahazuje nevyžádaný příchozí paket", "#ef4444", true, "✕ DROP: Chybí Port Forwarding"),
        ],
        "vswitch:vmnet8"
      );
    }
    return failResult(
      `BLOKOVÁNO (${nic.mode}): Izolovaná virtuální síť není dosažitelná z fyzické LAN.`,
      [
        hop("nas", "router", `${HOST_INFO.lanPeerIp} → ${dstVm.name}`, "Router nezná cestu do privátní VMnet", "#38bdf8"),
        hop("router", "host:eth0", "No route to host", `Režim ${nic.mode} nemá propojení s fyzickou LAN`, "#ef4444", true, "✕ DROP: Izolováno od LAN"),
      ],
      "host:eth0"
    );
  }

  // =========================================================================
  // CASE 2: Host PC -> VM
  // =========================================================================
  if (sourceId === "host" && dstVm) {
    const nic = dstVm.nic1;
    if (!nic.connected || nic.mode === "disconnected") {
      return failResult(
        `${dstVm.name} je odpojená (Disconnected / NO-CARRIER).`,
        [hop("host:os", "host:os", "No carrier", "Virtuální adaptér VM je odpojen", "#ef4444", true, "✕ DROP: Disconnected")],
        "host:os"
      );
    }
    if (nic.mode === "lan-segment") {
      return failResult(
        `BLOKOVÁNO (LAN Segment): LAN Segment nemá Host Virtual Adapter — Host PC se do něj přímo nepřipojí!`,
        [
          hop("host:os", "vswitch:lan-lab-a", `${HOST_INFO.physicalIp} → ${dstVm.name}`, "Hostitel nemá rozhraní v LAN-Lab-A", "#ef4444", true, "✕ DROP: Bez Host adaptéru"),
        ],
        "vswitch:lan-lab-a"
      );
    }
    if (nic.mode === "bridged") {
      return okResult(
        `OK (Bridged): Host PC (${HOST_INFO.physicalIp}) komunikuje s ${dstVm.name} (${nic.ip}) přes VMnet0 v rámci stejné LAN podsítě.`,
        [
          hop("host:os", "host:eth0", `SRC ${HOST_INFO.physicalIp} → DST ${nic.ip}`, "Odesláno přes pNIC eth0", "#38bdf8"),
          hop("host:eth0", "vswitch:vmnet0", `L2 Bridge (VMnet0)`, "Přemostění na virtuální switch", "#38bdf8"),
          hop("vswitch:vmnet0", `vm:${dstVm.id}`, `ICMP Echo OK`, `${dstVm.name} odpovídá`, "#22c55e"),
        ],
        `Host → ${dstVm.name} OK (Bridged)`
      );
    }
    const vn = store.vnets[nic.vnetId];
    if (vn && !vn.hostAdapter) {
      return failResult(
        `BLOKOVÁNO (${vn.name}): V editoru je vypnutý „Connect a host virtual adapter“ — Host PC nemá IP rozhraní v ${vn.name}!`,
        [
          hop("host:os", `vswitch:${vn.id}`, `Chybí Host Virtual Adapter`, `Zapni Host Virtual Adapter pro ${vn.name}`, "#ef4444", true, "✕ DROP: Host Adaptér OFF"),
        ],
        `vswitch:${vn.id}`
      );
    }
    if (nic.status === "APIPA") {
      return failResult(
        `SELHALO (APIPA): ${dstVm.name} má jen APIPA ${nic.ip} (DHCP je vypnuté) — jiná podsíť než Host adaptér ${vn.hostIp}.`,
        [
          hop("host:os", `vswitch:${vn.id}`, `${vn.hostIp} → ${nic.ip}`, "Nesoulad podsítí (DHCP vypnuto)", "#ef4444", true, "✕ DROP: APIPA / Bez DHCP"),
        ],
        `vswitch:${vn.id}`
      );
    }
    return okResult(
      `OK (${vn.name}): Host PC komunikuje přes svůj virtuální adaptér ${vn.hostIp} přímo s ${dstVm.name} (${nic.ip}).`,
      [
        hop("host:os", `vswitch:${vn.id}`, `SRC ${vn.hostIp} → DST ${nic.ip}`, `Host Virtual Adapter (${vn.name})`, vn.color),
        hop(`vswitch:${vn.id}`, `vm:${dstVm.id}`, `ICMP Echo Reply OK`, `Přímá komunikace Host ↔ ${dstVm.name}`, "#22c55e"),
      ],
      `Host (${vn.hostIp}) → ${dstVm.name} OK`
    );
  }

  // =========================================================================
  // CASE 3: VM -> Everything (Host, Internet, LAN Peer NAS, another VM)
  // =========================================================================
  if (!srcVm) {
    return failResult("Neplatný zdroj paketu.", [], null);
  }

  const nic = srcVm.nic1;
  if (!nic.connected || nic.mode === "disconnected") {
    return failResult(
      `SELHALO (Disconnected): Adaptér ${srcVm.name} je odpojený (NO-CARRIER). Zaškrtni Connected nebo vyber režim sítě.`,
      [hop(`vm:${srcVm.id}`, `vm:${srcVm.id}`, "L1 NO-CARRIER", "Virtuální kabel vytažen", "#ef4444", true, "✕ DROP: Disconnected")],
      `vm:${srcVm.id}`
    );
  }

  if (nic.status === "NO-CARRIER") {
    return failResult(
      `SELHALO (Replicate physical state): Fyzická eth0 hostitele je bez linky, takže ${srcVm.name} v Bridged režimu ztratila carrier.`,
      [hop(`vm:${srcVm.id}`, "vswitch:vmnet0", "NO-CARRIER", "Fyzická eth0 je odpojena", "#ef4444", true, "✕ DROP: pNIC DOWN")],
      "vswitch:vmnet0"
    );
  }

  // Helper: Check if a Multi-NIC Router VM bridges LAN-Lab-A -> NAT VMnet8
  const lanRouterVm = store.vms.find(
    (v) =>
      v.id !== srcVm.id &&
      v.isRouter &&
      v.nic2 &&
      v.nic2.connected &&
      v.nic2.vnetId === "lan-lab-a" &&
      v.nic1 &&
      v.nic1.connected &&
      (v.nic1.mode === "nat" || v.nic1.mode === "bridged") &&
      v.nic1.status === "UP"
  );

  // ---- 3A: VM -> another VM ----
  if (dstVm) {
    const dNic = dstVm.nic1;
    if (!dNic.connected || dNic.mode === "disconnected") {
      return failResult(
        `Cílová ${dstVm.name} je odpojená (Disconnected).`,
        [hop(`vm:${srcVm.id}`, `vswitch:${nic.vnetId}`, `${nic.ip} → ${dstVm.name}`, "Cílová VM má vytažený kabel", "#ef4444", true, "✕ DROP: Cíl Offline")],
        `vswitch:${nic.vnetId}`
      );
    }

    // Same vSwitch / LAN Segment direct L2 communication
    const sharedVnet =
      (nic.vnetId && nic.vnetId === dNic.vnetId) ||
      (srcVm.nic2?.connected && srcVm.nic2.vnetId === dNic.vnetId) ||
      (dstVm.nic2?.connected && dstVm.nic2.vnetId === nic.vnetId);

    if (sharedVnet) {
      const commonId =
        nic.vnetId === dNic.vnetId
          ? nic.vnetId
          : srcVm.nic2?.vnetId === dNic.vnetId
          ? srcVm.nic2.vnetId
          : nic.vnetId;
      const vn = store.vnets[commonId];
      if (nic.status === "APIPA" && dNic.status === "APIPA") {
        return okResult(
          `L2 OK (APIPA v ${vn.name}): Obě VM jsou ve stejném segmentu bez DHCP — komunikují alespoň přes link-local APIPA (${nic.ip} ↔ ${dNic.ip}).`,
          [
            hop(`vm:${srcVm.id}`, `vswitch:${commonId}`, `${nic.ip} → ${dNic.ip}`, `L2 přepnutí v ${vn.name} (APIPA)`, vn.color),
            hop(`vswitch:${commonId}`, `vm:${dstVm.id}`, `ICMP Echo Reply OK`, "Obě VM ve stejném L2 segmentu", "#22c55e"),
          ],
          `L2 OK (APIPA) přes ${vn.name}`
        );
      }
      if (nic.status === "APIPA" || dNic.status === "APIPA") {
        return failResult(
          `L3 NESOULAD (${vn.name}): Jedna VM má APIPA (bez DHCP) a druhá statickou/DHCP IP v jiné podsíti.`,
          [
            hop(`vm:${srcVm.id}`, `vswitch:${commonId}`, `${nic.ip} → ${dNic.ip}`, "Různé IP podsítě na stejném L2 switchi", "#ef4444", true, "✕ DROP: Jiná podsíť (APIPA)"),
          ],
          `vswitch:${commonId}`
        );
      }
      return okResult(
        `OK (L2 přímé spojení): ${srcVm.name} (${nic.ip}) a ${dstVm.name} (${dNic.ip}) jsou na stejném virtuálním switchi ${vn.name}.`,
        [
          hop(`vm:${srcVm.id}`, `vswitch:${commonId}`, `SRC ${nic.ip} → DST ${dNic.ip}`, `L2 switch ${vn.name}`, vn.color),
          hop(`vswitch:${commonId}`, `vm:${dstVm.id}`, `ICMP Echo Reply OK`, `Přímá komunikace VM ↔ VM`, "#22c55e"),
        ],
        `VM ↔ VM OK přes ${vn.name}`
      );
    }

    // NAT VM -> Bridged VM (outbound through NAT to physical LAN where Bridged VM sits!)
    if (nic.mode === "nat" && dNic.mode === "bridged" && nic.status === "UP" && dNic.status === "UP") {
      const hostPort = 60000 + (srcPort % 4000);
      store.recordNatEntry(nic.ip, srcPort, hostPort, dNic.ip, 80, "ICMP/NAT");
      return okResult(
        `OK (přes NAT → LAN → Bridged): ${srcVm.name} (${nic.ip}) přeloží SRC IP v VMnet8 na Host IP (${HOST_INFO.physicalIp}) a dosáhne Bridged ${dstVm.name} (${dNic.ip}).`,
        [
          hop(`vm:${srcVm.id}`, "vswitch:vmnet8", `SRC ${nic.ip} → DST ${dNic.ip}`, "Odesláno na NAT bránu .2", "#22c55e"),
          hop("vswitch:vmnet8", "host:eth0", `SRC-NAT: ${nic.ip} → ${HOST_INFO.physicalIp}`, "VMware NAT přepisuje zdrojovou IP", "#22c55e", false, `SRC-NAT → ${HOST_INFO.physicalIp}`),
          hop("host:eth0", "vswitch:vmnet0", `SRC ${HOST_INFO.physicalIp} → DST ${dNic.ip}`, "L2 Bridge do VMnet0", "#38bdf8"),
          hop("vswitch:vmnet0", `vm:${dstVm.id}`, `Doručeno do ${dstVm.name}`, "Bridged VM odpovídá na Host IP", "#22c55e"),
        ],
        `OK (SRC-NAT → Bridged ${dNic.ip})`
      );
    }

    return failResult(
      `BLOKOVÁNO (různé virtuální sítě): ${srcVm.name} (${nic.mode}) a ${dstVm.name} (${dNic.mode}) jsou na oddělených vSwitchích bez společného routeru.`,
      [
        hop(`vm:${srcVm.id}`, `vswitch:${nic.vnetId}`, `${nic.ip} → ${dNic.ip}`, `Oddělené vSwitche (${nic.vnetId} ≠ ${dNic.vnetId})`, "#ef4444", true, "✕ DROP: Jiný vSwitch"),
      ],
      `vswitch:${nic.vnetId}`
    );
  }

  // ---- 3B: VM -> Host PC ----
  if (targetId === "host") {
    if (nic.mode === "lan-segment") {
      return failResult(
        `BLOKOVÁNO (LAN Segment): ${srcVm.name} je v čistě privátním L2 segmentu LAN-Lab-A bez Host Virtual Adapteru.`,
        [
          hop(`vm:${srcVm.id}`, "vswitch:lan-lab-a", `${nic.ip} → Host PC`, "LAN Segment nemá napojení na Host OS", "#ef4444", true, "✕ DROP: Bez Host adaptéru"),
        ],
        "vswitch:lan-lab-a"
      );
    }
    if (nic.mode === "bridged") {
      return okResult(
        `OK (Bridged): ${srcVm.name} (${nic.ip}) dosáhne na Host PC (${HOST_INFO.physicalIp}) přímo po L2 přes VMnet0 a fyzickou eth0.`,
        [
          hop(`vm:${srcVm.id}`, "vswitch:vmnet0", `SRC ${nic.ip} → DST ${HOST_INFO.physicalIp}`, "VMnet0 L2 přemostění", "#38bdf8"),
          hop("vswitch:vmnet0", "host:eth0", `MAC ${nic.mac} → ${HOST_INFO.physicalMac}`, "Přijato na pNIC eth0", "#38bdf8"),
          hop("host:eth0", "host:os", "ICMP Echo Reply OK", "Host OS odpovídá", "#22c55e"),
        ],
        `Ping Host OK (Bridged)`
      );
    }
    const vn = store.vnets[nic.vnetId];
    if (!vn.hostAdapter) {
      return failResult(
        `BLOKOVÁNO (${vn.name}): V editoru je odškrtnut „Connect a host virtual adapter“ — hostitel není připojen do ${vn.name}!`,
        [
          hop(`vm:${srcVm.id}`, `vswitch:${vn.id}`, `${nic.ip} → Host`, "Host Virtual Adapter je vypnut", "#ef4444", true, "✕ DROP: Host Adaptér OFF"),
        ],
        `vswitch:${vn.id}`
      );
    }
    if (nic.status === "APIPA") {
      return failResult(
        `SELHALO (APIPA): DHCP na ${vn.name} je vypnuto, ${srcVm.name} dostala jen ${nic.ip} a nemůže komunikovat s ${vn.hostIp}.`,
        [
          hop(`vm:${srcVm.id}`, `vswitch:${vn.id}`, `${nic.ip} → ${vn.hostIp}`, "APIPA vs. podsíť hostitele", "#ef4444", true, "✕ DROP: APIPA (DHCP OFF)"),
        ],
        `vswitch:${vn.id}`
      );
    }
    return okResult(
      `OK (${vn.name}): ${srcVm.name} (${nic.ip}) komunikuje přímo s virtuálním adaptérem hostitele ${vn.hostIp}.`,
      [
        hop(`vm:${srcVm.id}`, `vswitch:${vn.id}`, `SRC ${nic.ip} → DST ${vn.hostIp}`, `Přepnuto na ${vn.name}`, vn.color),
        hop(`vswitch:${vn.id}`, "host:os", `Host Virtual Adapter (${vn.hostIp})`, "Host OS přijímá a odpovídá", "#22c55e"),
      ],
      `Ping Host (${vn.hostIp}) OK`
    );
  }

  // ---- 3C: VM -> Physical LAN Peer (NAS 192.168.1.50) or Internet (8.8.8.8) ----
  const isInternet = targetId === "internet";
  const dstIp = isInternet ? HOST_INFO.internetIp : HOST_INFO.lanPeerIp;
  const dstLabel = isInternet ? "Internet (8.8.8.8)" : "LAN NAS (192.168.1.50)";

  // Check LAN Segment routed via Multi-NIC Router VM!
  if (nic.mode === "lan-segment") {
    if (lanRouterVm && nic.status === "UP") {
      const hostPort = 61000 + (srcPort % 3000);
      if (lanRouterVm.nic1.mode === "nat") {
        store.recordNatEntry(lanRouterVm.nic1.ip, srcPort, hostPort, dstIp, isInternet ? 443 : 445, "Router-VM NAT");
      }
      const hops = [
        hop(`vm:${srcVm.id}`, "vswitch:lan-lab-a", `SRC ${nic.ip} → DST ${dstIp}`, `Přes L2 LAN-Lab-A na bránu ${lanRouterVm.name} (172.16.10.1)`, "#f43f5e"),
        hop("vswitch:lan-lab-a", `vm:${lanRouterVm.id}`, `L3 Forwarding + NAT (${lanRouterVm.name})`, `Router VM routuje NIC2 → NIC1 (${lanRouterVm.nic1.ip})`, "#f59e0b", false, `Router VM: ${nic.ip} → ${lanRouterVm.nic1.ip}`),
        hop(`vm:${lanRouterVm.id}`, `vswitch:${lanRouterVm.nic1.vnetId}`, `Odchod přes ${lanRouterVm.nic1.vnetId}`, "Výstupní adaptér Router VM", "#22c55e"),
        hop(`vswitch:${lanRouterVm.nic1.vnetId}`, "host:eth0", `SRC ${HOST_INFO.physicalIp} → DST ${dstIp}`, "Přes hostitelskou eth0 do fyzické LAN", "#22c55e"),
        hop("host:eth0", "router", `Fyzický router ${HOST_INFO.routerIp}`, isInternet ? "WAN směrování na Internet" : "L2 přepnutí na LAN NAS", "#38bdf8"),
        hop("router", isInternet ? "internet" : "nas", `Doručeno do ${dstLabel}`, "Odpověď se vrací přes Router VM!", "#22c55e"),
      ];
      return okResult(
        `OK (Multi-NIC Router VM): ${srcVm.name} z izolovaného LAN-Lab-A routuje přes ${lanRouterVm.name} (${lanRouterVm.nic2.ip} → ${lanRouterVm.nic1.ip}) až do ${dstLabel}!`,
        hops,
        `OK přes Router VM (${lanRouterVm.name})`
      );
    }
    return failResult(
      `BLOKOVÁNO (LAN Segment): ${srcVm.name} je v izolovaném L2 segmentu bez brány a bez NATu. (Tip: zapni u jiné VM roli „Multi-NIC Router VM“!)`,
      [
        hop(`vm:${srcVm.id}`, "vswitch:lan-lab-a", `${nic.ip} → ${dstIp}`, "Žádná brána ani uplink ven", "#ef4444", true, "✕ DROP: Izolovaný LAN Segment"),
      ],
      "vswitch:lan-lab-a"
    );
  }

  if (nic.mode === "host-only" || nic.mode === "custom") {
    const vn = store.vnets[nic.vnetId];
    return failResult(
      `BLOKOVÁNO (${vn.name}): Režim ${nic.mode === "host-only" ? "Host-Only" : "Custom"} nemá Default Gateway ani VMware NAT Service — paket se nedostane ven z PC.`,
      [
        hop(`vm:${srcVm.id}`, `vswitch:${vn.id}`, `${nic.ip} → ${dstIp}`, `Chybí brána (GW = žádná) a uplink na eth0`, "#ef4444", true, `✕ DROP: ${vn.name} je izolovaná`),
      ],
      `vswitch:${vn.id}`
    );
  }

  if (!store.physicalLinkUp) {
    return failResult(
      `SELHALO: Fyzický kabel eth0 hostitele je odpojen — žádná VM se nedostane do fyzické LAN ani na Internet.`,
      [
        hop(`vm:${srcVm.id}`, `vswitch:${nic.vnetId}`, `${nic.ip} → ${dstIp}`, "Přepnuto na vSwitch", store.vnets[nic.vnetId].color),
        hop(`vswitch:${nic.vnetId}`, "host:eth0", "eth0 Link DOWN", "Fyzický port hostitele je bez linky", "#ef4444", true, "✕ DROP: Fyzická eth0 DOWN"),
      ],
      "host:eth0"
    );
  }

  if (nic.mode === "bridged") {
    const hops = [
      hop(`vm:${srcVm.id}`, "vswitch:vmnet0", `SRC ${nic.ip} (${nic.mac}) → DST ${dstIp}`, "VMnet0 L2 přemostění (bez přepisu IP!)", "#38bdf8"),
      hop("vswitch:vmnet0", "host:eth0", `SRC ${nic.ip} → DST ${dstIp}`, "Průchod přes eth0 (VMware Bridge Protocol)", "#38bdf8"),
      hop("host:eth0", "router", `Fyzická LAN (${HOST_INFO.routerIp})`, isInternet ? "LAN Router provádí WAN NAT" : "Fyzický LAN switch na NAS", "#38bdf8"),
      hop("router", isInternet ? "internet" : "nas", `Doručeno do ${dstLabel}`, "Odpověď přímo na IP VM", "#22c55e"),
    ];
    return okResult(
      `OK (Bridged VMnet0): Paket opouští PC s původní SRC IP ${nic.ip} a MAC ${nic.mac} — žádný NAT na hostiteli.`,
      hops,
      `Ping ${isInternet ? "8.8.8.8" : "NAS"} OK (Bridged)`
    );
  }

  if (nic.mode === "nat") {
    if (nic.status === "APIPA") {
      return failResult(
        `SELHALO (APIPA): VMware DHCP na VMnet8 je vypnuté — ${srcVm.name} nemá platnou IP ani bránu .2!`,
        [
          hop(`vm:${srcVm.id}`, "vswitch:vmnet8", `${nic.ip} → ${dstIp}`, "Bez DHCP nemá VM Default Gateway .2", "#ef4444", true, "✕ DROP: APIPA (DHCP OFF)"),
        ],
        "vswitch:vmnet8"
      );
    }
    const hostPort = 60200 + (srcPort % 3500);
    store.recordNatEntry(nic.ip, srcPort, hostPort, dstIp, isInternet ? 443 : 445, isInternet ? "HTTPS/NAT" : "SMB/NAT");
    const hops = [
      hop(`vm:${srcVm.id}`, "vswitch:vmnet8", `SRC ${nic.ip}:${srcPort} → DST ${dstIp}`, "Směrováno na VMware NAT GW 192.168.100.2", "#22c55e"),
      hop("vswitch:vmnet8", "host:eth0", `SRC-NAT: ${nic.ip}:${srcPort} → ${HOST_INFO.physicalIp}:${hostPort}`, "VMware NAT Service přepisuje SRC IP na IP hostitele!", "#22c55e", false, `SRC-NAT → ${HOST_INFO.physicalIp}:${hostPort}`),
      hop("host:eth0", "router", `SRC ${HOST_INFO.physicalIp}:${hostPort} → DST ${dstIp}`, "Fyzický LAN Router vidí pouze IP hostitele", "#38bdf8"),
      hop("router", isInternet ? "internet" : "nas", `Doručeno do ${dstLabel}`, "Odpověď se přeloží zpět přes NAT tabulku", "#22c55e"),
    ];
    return okResult(
      `OK (NAT VMnet8): VMware NAT Service přepsala zdrojovou adresu ${nic.ip}:${srcPort} na IP hostitele ${HOST_INFO.physicalIp}:${hostPort}.`,
      hops,
      `OK (SRC-NAT → ${HOST_INFO.physicalIp})`
    );
  }

  return failResult("Neznámý stav směrování.", [], null);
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
