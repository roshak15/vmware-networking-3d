/**
 * Multi-Hypervisor & Container Networking State Store
 * Supports live switching between:
 *  - VMware Workstation Pro (VMnet0, VMnet8, VMnet1, VMnet2, LAN-Lab-A)
 *  - Microsoft Hyper-V (ExtSwitch, Default Switch HNS, IntSwitch + New-NetNat, PrivSwitch, VLAN 10)
 *  - Linux KVM / libvirt (br0, virbr0 NAT, virbr1 Routed, virbr2 Isolated, Macvtap eth0)
 * Plus Layer-4 Containers (Docker, Podman w/ pasta/Pod, LXC) hosted above Linux VMs with port mapping & CLI preview.
 */

import {
  HYPERVISOR_PROFILES,
  CONTAINER_RUNTIMES,
  OS_PRESETS,
  HOST_INFO,
} from "./hypervisorProfiles.js";

export { HYPERVISOR_PROFILES, CONTAINER_RUNTIMES, OS_PRESETS, HOST_INFO };

/** Backwards-compatible proxy getter for current active hypervisor modes. */
export let MODE_META = HYPERVISOR_PROFILES.vmware.modes;

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function makeMacForOui(oui, idx, sub = 1) {
  const b4 = (0x40 + idx).toString(16).toUpperCase().padStart(2, "0");
  const b5 = (0x10 + idx * 3 + (sub - 1)).toString(16).toUpperCase().padStart(2, "0");
  const b6 = (0xA0 + idx * 7 + sub).toString(16).toUpperCase().padStart(2, "0");
  return `${oui}:${b4}:${b5}:${b6}`;
}

export class NetworkStore {
  constructor() {
    this.listeners = new Set();
    this.hypervisor = "vmware";
    this.nextVmIndex = 1;
    this.nextCtIndex = 1;
    this.selectedEntity = { type: "vm", id: "vm1" };
    this.sidePanelOpen = true;
    this.physicalLinkUp = true;
    this.natTable = [];
    this.lastPacketLog = null;

    this.vnets = this._createDefaultVnetsFor("vmware");
    this.portForwarding = {
      enabled: false,
      hostPort: 8080,
      vmId: "vm1",
      vmPort: 8080,
      proto: "TCP",
    };

    this.vms = [];
    this.containers = [];

    // Default 3 VMs (immediate visual contrast: NAT, Bridged/External, Host-Only/Internal/Routed)
    this.addVm({ os: "Ubuntu 24.04", mode: "nat", services: [22, 80] }, false);
    this.addVm({ os: "Windows 11", mode: "bridged", services: [3389] }, false);
    this.addVm({ os: "Debian 12", mode: "host-only", services: [22] }, false);

    // Pre-seed 1 showcase Docker container above VM1 so Layer 4 is immediately visible!
    this.addContainer(
      {
        vmId: "vm1",
        runtime: "docker",
        name: "nginx-web",
        image: "nginx:alpine",
        netMode: "bridge",
        ports: [{ vmPort: 8080, ctPort: 80, proto: "TCP" }],
      },
      false
    );

    this.selectedEntity = { type: "vm", id: "vm1" };
    this.recomputeAll();
  }

  get profile() {
    return HYPERVISOR_PROFILES[this.hypervisor];
  }

  get modes() {
    return this.profile.modes;
  }

  getModeMeta(modeId) {
    return this.profile.modes[modeId] || this.profile.modes.disconnected;
  }

  _roleToModeId(hvId, role) {
    const prof = HYPERVISOR_PROFILES[hvId];
    for (const m of Object.values(prof.modes)) {
      if (m.role === role) return m.id;
    }
    return "disconnected";
  }

  _createDefaultVnetsFor(hvId) {
    const prof = HYPERVISOR_PROFILES[hvId];
    const cloned = deepClone(prof.vnets);
    // Keep shared portForwarding reference on vmnet8 (and on Hyper-V Internal Switch when NetNat active)
    return cloned;
  }

  setHypervisor(hvId) {
    if (!HYPERVISOR_PROFILES[hvId] || hvId === this.hypervisor) return;
    const prevProfile = this.profile;
    this.hypervisor = hvId;
    MODE_META = this.profile.modes;
    this.vnets = this._createDefaultVnetsFor(hvId);
    this.natTable = [];

    // Remap every VM NIC preserving its logical role & update MAC OUI authentically
    for (const vm of this.vms) {
      const remapNic = (nic, nicIdx) => {
        if (!nic) return;
        const oldMeta = prevProfile.modes[nic.mode] || prevProfile.modes.disconnected;
        const newModeId = this._roleToModeId(hvId, oldMeta.role);
        const newMeta = this.profile.modes[newModeId];
        nic.mode = newModeId;
        nic.vnetId = newMeta.vnetDefault;
        nic.connected = newModeId !== "disconnected";
        nic.mac = makeMacForOui(this.profile.macOui, vm.num, nicIdx);
      };
      remapNic(vm.nic1, 1);
      remapNic(vm.nic2, 2);
    }

    // Recompute static/DHCP states for all VMs & containers
    this.recomputeAll();
    this.emit("hypervisor-changed");
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(reason = "update") {
    this.listeners.forEach((fn) => fn(this, reason));
  }

  getVm(id) {
    return this.vms.find((v) => v.id === id) || null;
  }

  getContainer(id) {
    return this.containers.find((c) => c.id === id) || null;
  }

  getContainersForVm(vmId) {
    return this.containers.filter((c) => c.vmId === vmId);
  }

  isLinuxVm(vm) {
    if (!vm) return false;
    const preset = OS_PRESETS.find((o) => o.os === vm.os);
    if (preset) return preset.isLinux;
    return !/windows/i.test(vm.os);
  }

  addVm(opts = {}, emitEvent = true) {
    if (this.vms.length >= 6) return null;
    const idx = this.nextVmIndex++;
    const preset = OS_PRESETS[(idx - 1) % OS_PRESETS.length];
    const requestedMode = opts.mode || this._roleToModeId(this.hypervisor, preset.defaultRole);
    const meta = this.profile.modes[requestedMode] ? this.profile.modes[requestedMode] : Object.values(this.profile.modes)[1];
    const vm = {
      id: `vm${idx}`,
      num: idx,
      name: (opts.name || `VM${idx}`).trim() || `VM${idx}`,
      os: opts.os || preset.os,
      isRouter: Boolean(opts.isRouter),
      guestDhcpOnNic2: true,
      services: Array.isArray(opts.services) ? [...opts.services] : [22],
      lastPing: null,
      nic1: {
        mode: meta.id,
        vnetId: meta.vnetDefault,
        connected: meta.id !== "disconnected",
        connectAtPowerOn: true,
        replicatePhysicalState: meta.role === "external",
        mac: makeMacForOui(this.profile.macOui, idx, 1),
        ipMode: opts.staticIp ? "static" : "dhcp",
        staticIp: opts.staticIp || "",
        staticGw: opts.staticGw || "",
        ip: "",
        mask: "255.255.255.0",
        gateway: null,
        status: "UP",
        note: "",
      },
      nic2: null,
    };
    this.vms.push(vm);
    if (vm.isRouter) {
      this._attachRouterNic2(vm);
    }
    this.selectedEntity = { type: "vm", id: vm.id };
    this.recomputeAll();
    if (emitEvent) this.emit("vm-added");
    return vm;
  }

  _attachRouterNic2(vm) {
    const l2ModeId = this._roleToModeId(this.hypervisor, "isolated-l2");
    vm.nic2 = {
      mode: l2ModeId,
      vnetId: "lan-lab-a",
      connected: true,
      connectAtPowerOn: true,
      replicatePhysicalState: false,
      mac: makeMacForOui(this.profile.macOui, vm.num, 2),
      ipMode: "static",
      staticIp: "172.16.10.1",
      staticGw: "",
      ip: "172.16.10.1",
      mask: "255.255.255.0",
      gateway: null,
      status: "UP",
      note: "GW + DHCP pro L2 segment",
    };
  }

  removeVm(id) {
    const idx = this.vms.findIndex((v) => v.id === id);
    if (idx === -1) return false;
    this.vms.splice(idx, 1);
    // Remove containers hosted on that VM
    this.containers = this.containers.filter((c) => c.vmId !== id);

    if (this.portForwarding.vmId === id) {
      const nextNat = this.vms.find((v) => this.getModeMeta(v.nic1.mode).role === "nat");
      this.portForwarding.vmId = nextNat ? nextNat.id : (this.vms[0]?.id || "");
    }
    if (
      (this.selectedEntity?.type === "vm" && this.selectedEntity.id === id) ||
      (this.selectedEntity?.type === "container" && !this.getContainer(this.selectedEntity.id))
    ) {
      this.selectedEntity = this.vms.length > 0
        ? { type: "vm", id: this.vms[0].id }
        : { type: "host", id: "host_pc" };
    }
    this.recomputeAll();
    this.emit("vm-removed");
    return true;
  }

  setVmMode(vmId, modeId, nicKey = "nic1") {
    const vm = this.getVm(vmId);
    const meta = this.profile.modes[modeId];
    if (!vm || !vm[nicKey] || !meta) return;
    const nic = vm[nicKey];
    nic.mode = modeId;
    nic.vnetId = meta.vnetDefault;
    nic.connected = modeId !== "disconnected";
    if (meta.role === "isolated-l2" && this.hypervisor !== "kvm") {
      nic.ipMode = nic.staticIp ? "static" : "dhcp";
    }
    this.recomputeAll();
    this.emit("vm-mode-changed");
  }

  updateVmNic(vmId, patch, nicKey = "nic1") {
    const vm = this.getVm(vmId);
    if (!vm || !vm[nicKey]) return;
    Object.assign(vm[nicKey], patch);
    if (patch.connected === false) {
      vm[nicKey].mode = "disconnected";
      vm[nicKey].vnetId = null;
    } else if (patch.connected === true && vm[nicKey].mode === "disconnected") {
      const natId = this._roleToModeId(this.hypervisor, "nat");
      vm[nicKey].mode = natId;
      vm[nicKey].vnetId = "vmnet8";
    }
    this.recomputeAll();
    this.emit("vm-updated");
  }

  toggleVmRouterRole(vmId, enable) {
    const vm = this.getVm(vmId);
    if (!vm) return;
    vm.isRouter = Boolean(enable);
    if (vm.isRouter) {
      const role = this.getModeMeta(vm.nic1.mode).role;
      if (role === "offline" || role === "isolated-l2") {
        const natId = this._roleToModeId(this.hypervisor, "nat");
        vm.nic1.mode = natId;
        vm.nic1.vnetId = "vmnet8";
        vm.nic1.connected = true;
      }
      if (!vm.nic2) this._attachRouterNic2(vm);
    } else {
      vm.nic2 = null;
    }
    this.recomputeAll();
    this.emit("vm-router-toggled");
  }

  // -------------------------------------------------------------------------
  // Layer 4: Containers (Docker / Podman / LXC) Validation & CRUD
  // -------------------------------------------------------------------------
  validateContainerConfig(cfg, ignoreCtId = null) {
    const errors = [];
    const warnings = [];
    const vm = this.getVm(cfg.vmId);

    if (!vm) {
      errors.push("Vyber existující hostitelskou VM.");
      return { ok: false, errors, warnings, suggestedPort: null };
    }

    const vmCts = this.getContainersForVm(vm.id).filter((c) => c.id !== ignoreCtId);
    if (vmCts.length >= 4 && !ignoreCtId) {
      errors.push(`${vm.name} už má maximum 4 kontejnery.`);
    }

    if (!this.isLinuxVm(vm)) {
      if (cfg.runtime === "lxc") {
        errors.push(`LXC vyžaduje přímo jádro Linuxu (na ${vm.os} nelze spustit). Vyber Linux VM.`);
      } else {
        errors.push(`${CONTAINER_RUNTIMES[cfg.runtime].label} na ${vm.os} vyžaduje WSL2 Linux VM (Nested Virtualization). Pro přímou simulaci vyber Linux VM.`);
      }
    }

    const ports = Array.isArray(cfg.ports) ? cfg.ports : [];
    const noPortModes = new Set(["none", "macvlan", "vm-br0", "host"]);
    let suggestedPort = null;

    const usedVmPorts = new Map(); // "8080/TCP" -> owner description
    for (const existing of vmCts) {
      if (existing.netMode === "host") {
        for (const p of existing.ports || []) {
          usedVmPorts.set(`${p.ctPort}/${p.proto}`, `${existing.name} (host netns)`);
        }
      } else if (!noPortModes.has(existing.netMode)) {
        for (const p of existing.ports || []) {
          if (p.vmPort) usedVmPorts.set(`${p.vmPort}/${p.proto}`, `${existing.name}`);
        }
      }
    }

    for (const p of ports) {
      const proto = (p.proto || "TCP").toUpperCase();
      const ctPort = Number(p.ctPort);
      const vmPort = Number(p.vmPort);

      if (!ctPort || ctPort < 1 || ctPort > 65535) {
        errors.push(`Neplatný port kontejneru: ${p.ctPort}`);
        continue;
      }

      if (cfg.netMode === "none") continue;

      if (cfg.netMode === "host") {
        const key = `${ctPort}/${proto}`;
        if (usedVmPorts.has(key)) {
          errors.push(`Kolize portu (EADDRINUSE): ${key} už používá ${usedVmPorts.get(key)} na ${vm.name}.`);
          suggestedPort = this._findFreePort(usedVmPorts, ctPort + 1, proto);
        }
        continue;
      }

      if (cfg.netMode === "macvlan" || cfg.netMode === "vm-br0") {
        const vn = this.vnets[vm.nic1.vnetId];
        if (vn && !vn.promiscuous && this.hypervisor === "hyperv") {
          warnings.push(`Tip: V Hyper-V zapni „MAC Address Spoofing“ na ${vn.name}, jinak vSwitch zahodí rámce s cizí MAC kontejneru!`);
        } else {
          warnings.push(`${cfg.netMode} posílá z vNIC VM vlastní MAC kontejneru (vyžaduje Promiscuous / MAC Spoofing na vSwitchi).`);
        }
        continue;
      }

      // Bridge / app-net / pasta / podman0 / pod / lxcbr0 use vmPort -> ctPort
      if (!vmPort || vmPort < 1 || vmPort > 65535) {
        errors.push(`Neplatný publikovaný port VM: ${p.vmPort}`);
        continue;
      }
      if (cfg.runtime === "podman" && cfg.netMode === "pasta" && vmPort < 1024) {
        errors.push(`Podman Rootless (pasta) nemůže publikovat privilegovaný port ${vmPort} (< 1024). Použij např. ${Math.max(1024, vmPort + 8000)} nebo přepni na Rootful (podman0).`);
        suggestedPort = Math.max(8080, vmPort + 8000);
      }
      const key = `${vmPort}/${proto}`;
      if (usedVmPorts.has(key)) {
        errors.push(`Kolize portu (EADDRINUSE): ${vm.name}:${vmPort}/${proto} už obsadil ${usedVmPorts.get(key)}.`);
        suggestedPort = this._findFreePort(usedVmPorts, Math.max(1024, vmPort + 1), proto);
      }

      // Check Pod-internal ctPort collision (shared localhost namespace!)
      if (cfg.netMode === "pod" && cfg.podName) {
        const podPeers = vmCts.filter((c) => c.netMode === "pod" && c.podName === cfg.podName);
        for (const peer of podPeers) {
          if ((peer.ports || []).some((pp) => Number(pp.ctPort) === ctPort && pp.proto === proto)) {
            errors.push(`Kolize uvnitř Podu „${cfg.podName}“: sdílený localhost port :${ctPort}/${proto} už používá ${peer.name}.`);
            suggestedPort = ctPort + 1;
          }
        }
      }
    }

    return { ok: errors.length === 0, errors, warnings, suggestedPort };
  }

  _findFreePort(usedMap, startPort, proto) {
    let p = Math.max(1024, startPort);
    while (usedMap.has(`${p}/${proto}`) && p < 65000) p++;
    return p;
  }

  addContainer(cfg, emitEvent = true) {
    const check = this.validateContainerConfig(cfg);
    if (!check.ok) return { ok: false, errors: check.errors, suggestedPort: check.suggestedPort };

    const idx = this.nextCtIndex++;
    const rt = CONTAINER_RUNTIMES[cfg.runtime] || CONTAINER_RUNTIMES.docker;
    const ct = {
      id: `ct${idx}`,
      num: idx,
      vmId: cfg.vmId,
      runtime: cfg.runtime,
      name: (cfg.name || `ct${idx}`).trim().replace(/\s+/g, "-") || `ct${idx}`,
      image: cfg.image || rt.presets[0].image,
      netMode: cfg.netMode || rt.modes[0].id,
      podName: cfg.netMode === "pod" ? ((cfg.podName || "pod-web").trim() || "pod-web") : null,
      ports: (cfg.ports || []).map((p) => ({
        vmPort: Number(p.vmPort) || null,
        ctPort: Number(p.ctPort) || 80,
        proto: (p.proto || "TCP").toUpperCase(),
      })),
      ip: "",
      mac: makeMacForOui(rt.macOui, idx, 3),
      status: "RUNNING",
      lastPing: null,
    };
    this.containers.push(ct);
    this.selectedEntity = { type: "container", id: ct.id };
    this.recomputeAll();
    if (emitEvent) this.emit("container-added");
    return { ok: true, container: ct, warnings: check.warnings };
  }

  removeContainer(ctId) {
    const idx = this.containers.findIndex((c) => c.id === ctId);
    if (idx === -1) return false;
    const vmId = this.containers[idx].vmId;
    this.containers.splice(idx, 1);
    if (this.selectedEntity?.type === "container" && this.selectedEntity.id === ctId) {
      this.selectedEntity = this.getVm(vmId) ? { type: "vm", id: vmId } : { type: "host", id: "host_pc" };
    }
    this.recomputeAll();
    this.emit("container-removed");
    return true;
  }

  // -------------------------------------------------------------------------
  // CLI Command Generator for Side Configurator
  // -------------------------------------------------------------------------
  generateVmCliPreview(cfg) {
    const name = (cfg.name || "VM4").trim() || "VM4";
    const meta = this.profile.modes[cfg.mode] || this.profile.modes.disconnected;
    const vn = meta.vnetDefault ? this.vnets[meta.vnetDefault] : null;
    if (this.hypervisor === "vmware") {
      const conn =
        meta.id === "bridged" ? "bridged"
          : meta.id === "nat" ? "nat"
          : meta.id === "host-only" ? "hostonly"
          : meta.id === "custom" ? "custom"
          : meta.id === "lan-segment" ? "pvn"
          : "disconnected";
      return [
        `# ${name}.vmx (VMware Workstation Pro)`,
        `ethernet0.present = "TRUE"`,
        `ethernet0.virtualDev = "vmxnet3"`,
        `ethernet0.connectionType = "${conn}"`,
        vn && conn === "custom" ? `ethernet0.vnet = "${vn.name}"` : null,
        cfg.staticIp ? `# Guest static IP: ${cfg.staticIp}/24` : `# Guest DHCP (${vn?.subnet || "none"})`,
      ].filter(Boolean).join("\n");
    }
    if (this.hypervisor === "hyperv") {
      if (meta.id === "disconnected") {
        return `New-VM -Name "${name}" -Generation 2\nDisconnect-VMNetworkAdapter -VMName "${name}"`;
      }
      const swName = vn?.name || "Default Switch";
      const lines = [
        `# PowerShell (Hyper-V Manager)`,
        `New-VM -Name "${name}" -Generation 2 -SwitchName "${swName}"`,
      ];
      if (meta.id === "hv-vlan") {
        lines.push(`Set-VMNetworkAdapterVlan -VMName "${name}" -Access -VlanId 10`);
      }
      if (meta.id === "hv-internal" && vn?.enableNetNat) {
        lines.push(`# Add-NetNatStaticMapping pro statický Port Forwarding`);
      }
      return lines.join("\n");
    }
    // KVM / libvirt
    const netArg =
      meta.id === "kvm-bridge" ? "bridge=br0,model=virtio"
        : meta.id === "kvm-nat" ? "network=default,model=virtio"
        : meta.id === "kvm-routed" ? "network=routed-virbr1,model=virtio"
        : meta.id === "kvm-isolated" ? "network=isolated-virbr2,model=virtio"
        : meta.id === "kvm-macvtap" ? `type=direct,source=eth0,source_mode=${vn?.macvtapMode || "bridge"},model=virtio`
        : "none";
    return [
      `# Linux KVM / libvirt`,
      `virt-install --name ${name.toLowerCase()} \\`,
      `  --os-variant ${/win/i.test(cfg.os || "") ? "win11" : "ubuntu24.04"} \\`,
      `  --network ${netArg}`,
    ].join("\n");
  }

  generateContainerCliPreview(cfg) {
    const name = (cfg.name || "ct-app").trim().replace(/\s+/g, "-") || "ct-app";
    const image = cfg.image || "nginx:alpine";
    const portFlags = (cfg.ports || [])
      .filter(() => !["none", "host", "macvlan", "vm-br0"].includes(cfg.netMode))
      .map((p) => `-p ${p.vmPort}:${p.ctPort}/${(p.proto || "tcp").toLowerCase()}`)
      .join(" ");

    if (cfg.runtime === "docker") {
      const netFlag = cfg.netMode === "bridge" ? "" : `--network ${cfg.netMode} `;
      return `docker run -d --name ${name} ${netFlag}${portFlags ? portFlags + " " : ""}${image}`;
    }
    if (cfg.runtime === "podman") {
      if (cfg.netMode === "pod") {
        const pn = (cfg.podName || "pod-web").trim();
        return `podman pod create --name ${pn} ${portFlags}\npodman run -d --pod ${pn} --name ${name} ${image}`;
      }
      const prefix = cfg.netMode === "podman0" ? "sudo podman" : "podman";
      const netFlag = cfg.netMode === "pasta" ? "--network pasta " : cfg.netMode === "podman0" ? "--network podman " : `--network ${cfg.netMode} `;
      return `${prefix} run -d --name ${name} ${netFlag}${portFlags ? portFlags + " " : ""}${image}`;
    }
    // LXC
    const br = cfg.netMode === "vm-br0" ? "br0" : "lxcbr0";
    const lines = [
      `sudo lxc-create -n ${name} -t download -- -d ${image.split("-")[0]} -r ${image.split("-")[1] || "noble"} -a amd64`,
      cfg.netMode === "none"
        ? `# /var/lib/lxc/${name}/config: lxc.net.0.type = empty`
        : `# /var/lib/lxc/${name}/config: lxc.net.0.link = ${br}`,
      `sudo lxc-start -n ${name}`,
    ];
    if (cfg.netMode === "lxcbr0" && cfg.ports?.length) {
      const p = cfg.ports[0];
      lines.push(`sudo nft add rule ip nat PREROUTING iifname eth0 ${(p.proto || "tcp").toLowerCase()} dport ${p.vmPort} dnat to 10.0.3.10:${p.ctPort}`);
    }
    return lines.join("\n");
  }

  // -------------------------------------------------------------------------
  // Virtual Network Editor & Infrastructure Toggles
  // -------------------------------------------------------------------------
  updateVnet(vnetId, patch) {
    const vn = this.vnets[vnetId];
    if (!vn) return;
    Object.assign(vn, patch);
    this.recomputeAll();
    this.emit("vnet-updated");
  }

  updatePortForwarding(patch) {
    Object.assign(this.portForwarding, patch);
    this.recomputeAll();
    this.emit("vnet-updated");
  }

  setSidePanelOpen(open) {
    this.sidePanelOpen = Boolean(open);
    this.emit("sidepanel-toggled");
  }

  setPhysicalLinkUp(up) {
    this.physicalLinkUp = Boolean(up);
    this.recomputeAll();
    this.emit("physical-link-toggled");
  }

  selectEntity(type, id) {
    this.selectedEntity = { type, id };
    this.emit("selection-changed");
  }

  restoreDefaults() {
    this.vnets = this._createDefaultVnetsFor(this.hypervisor);
    this.physicalLinkUp = true;
    this.portForwarding.enabled = false;
    this.natTable = [];
    this.recomputeAll();
    this.emit("vnet-reset");
  }

  recordNatEntry(srcIp, srcPort, hostPort, dstIp, dstPort, proto = "NAT") {
    this.natTable.unshift({
      time: new Date().toLocaleTimeString("cs-CZ", { hour12: false }),
      inside: `${srcIp}:${srcPort}`,
      outside: `${HOST_INFO.physicalIp}:${hostPort}`,
      dest: `${dstIp}:${dstPort}`,
      proto,
    });
    if (this.natTable.length > 6) this.natTable.pop();
    this.emit("nat-updated");
  }

  // -------------------------------------------------------------------------
  // Deterministic IP / Gateway / Status Computation
  // -------------------------------------------------------------------------
  recomputeAll() {
    const extCounter = { n: 105 };
    const natCounter = { n: this.hypervisor === "kvm" ? 10 : this.hypervisor === "hyperv" ? 20 : 128 };
    const intCounter = { n: this.hypervisor === "kvm" ? 10 : this.hypervisor === "hyperv" ? 10 : 128 };
    const custCounter = { n: 128 };
    const l2Counter = { n: 10 };

    const lanRouterVm = this.vms.find(
      (v) => v.isRouter && v.nic2?.connected && v.nic2.vnetId === "lan-lab-a" && v.guestDhcpOnNic2
    );

    const assignNic = (vm, nic, isNic2) => {
      if (!nic) return;
      const meta = this.getModeMeta(nic.mode);
      if (!nic.connected || meta.role === "offline") {
        nic.status = "NO-CARRIER";
        nic.ip = "— (Odpojeno)";
        nic.gateway = null;
        nic.note = "Linka odpojena";
        return;
      }

      if (meta.role === "external") {
        if (!this.physicalLinkUp && nic.replicatePhysicalState) {
          nic.status = "NO-CARRIER";
          nic.ip = "— (pNIC DOWN)";
          nic.gateway = null;
          nic.note = "pNIC eth0 bez linky";
          return;
        }
        nic.status = "UP";
        nic.ip = nic.ipMode === "static" && nic.staticIp ? nic.staticIp : `192.168.1.${extCounter.n++}`;
        nic.gateway = nic.staticGw || "192.168.1.1";
        nic.note = this.hypervisor === "kvm" ? "br0 → LAN DHCP" : this.hypervisor === "hyperv" ? "ExtSwitch → LAN DHCP" : "LAN DHCP (VMnet0)";
        return;
      }

      if (meta.role === "nat") {
        const vn = this.vnets.vmnet8;
        nic.status = "UP";
        if (nic.ipMode === "static" && nic.staticIp) {
          nic.ip = nic.staticIp;
          nic.gateway = nic.staticGw || vn.gateway;
          nic.note = `Statická IP (${vn.name})`;
        } else if (vn.dhcp) {
          const prefix = this.hypervisor === "kvm" ? "192.168.122" : this.hypervisor === "hyperv" ? "172.24.160" : "192.168.100";
          nic.ip = `${prefix}.${natCounter.n++}`;
          nic.gateway = vn.gateway;
          nic.note = this.hypervisor === "kvm" ? "dnsmasq • GW .1 (MASQ)" : this.hypervisor === "hyperv" ? "HNS WinNAT • GW .1" : "VMware DHCP • GW .2 (NAT)";
        } else {
          nic.status = "APIPA";
          nic.ip = `169.254.80.${10 + vm.num}`;
          nic.gateway = null;
          nic.note = "DHCP vypnuto → APIPA!";
        }
        return;
      }

      if (meta.role === "internal") {
        const vn = this.vnets.vmnet1;
        nic.status = "UP";
        if (this.hypervisor === "hyperv") {
          // Hyper-V Internal Switch has NO built-in DHCP!
          if (nic.ipMode === "static" && nic.staticIp) {
            nic.ip = nic.staticIp;
            nic.gateway = vn.enableNetNat ? vn.gateway : null;
            nic.note = vn.enableNetNat ? "Statická • WinNAT GW .1" : "Statická • bez NAT";
          } else if (vn.enableNetNat) {
            nic.ip = `192.168.150.${intCounter.n++}`;
            nic.gateway = vn.gateway;
            nic.note = "Simul. statická • WinNAT";
          } else {
            nic.status = "APIPA";
            nic.ip = `169.254.150.${10 + vm.num}`;
            nic.gateway = null;
            nic.note = "Hyper-V Internal nemá DHCP → APIPA!";
          }
          return;
        }
        if (this.hypervisor === "kvm") {
          // KVM Routed virbr1
          if (vn.dhcp) {
            nic.ip = `192.168.130.${intCounter.n++}`;
            nic.gateway = vn.gateway;
            nic.note = vn.staticRouteOnLanRouter ? "Routed • Zpětná routa OK" : "Routed • Chybí routa na routeru!";
          } else {
            nic.status = "APIPA";
            nic.ip = `169.254.130.${10 + vm.num}`;
            nic.gateway = null;
            nic.note = "dnsmasq vypnut → APIPA!";
          }
          return;
        }
        // VMware Host-Only
        if (nic.ipMode === "static" && nic.staticIp) {
          nic.ip = nic.staticIp;
          nic.gateway = null;
          nic.note = "Statická IP (Host-Only)";
        } else if (vn.dhcp) {
          nic.ip = `192.168.200.${intCounter.n++}`;
          nic.gateway = null;
          nic.note = vn.hostAdapter ? "VMware DHCP • bez brány" : "DHCP • Host adaptér OFF";
        } else {
          nic.status = "APIPA";
          nic.ip = `169.254.10.${10 + vm.num}`;
          nic.gateway = null;
          nic.note = "DHCP vypnuto → APIPA!";
        }
        return;
      }

      if (meta.role === "custom") {
        const vn = this.vnets.vmnet2;
        nic.status = "UP";
        if (this.hypervisor === "hyperv") {
          if (nic.ipMode === "static" && nic.staticIp) {
            nic.ip = nic.staticIp;
            nic.gateway = null;
            nic.note = "Statická IP (Private)";
          } else {
            nic.status = "APIPA";
            nic.ip = `169.254.210.${10 + vm.num}`;
            nic.gateway = null;
            nic.note = "Private nemá DHCP → APIPA!";
          }
          return;
        }
        const prefix = this.hypervisor === "kvm" ? "192.168.140" : "10.10.2";
        if (vn.dhcp) {
          nic.ip = `${prefix}.${custCounter.n++}`;
          nic.gateway = null;
          nic.note = vn.hostAdapter ? "DHCP • Host .1 (izolováno)" : "DHCP • bez Host adaptéru";
        } else {
          nic.status = "APIPA";
          nic.ip = `169.254.20.${10 + vm.num}`;
          nic.gateway = null;
          nic.note = "DHCP vypnuto → APIPA!";
        }
        return;
      }

      if (meta.role === "isolated-l2") {
        const vn = this.vnets["lan-lab-a"];
        if (this.hypervisor === "kvm") {
          // Macvtap gets direct LAN IP!
          nic.status = this.physicalLinkUp ? "UP" : "NO-CARRIER";
          nic.ip = this.physicalLinkUp ? `192.168.1.${extCounter.n++}` : "— (eth0 DOWN)";
          nic.gateway = this.physicalLinkUp ? "192.168.1.1" : null;
          nic.note = `Macvtap (${vn.macvtapMode || "bridge"}) • Host BLOK!`;
          return;
        }
        if (isNic2 && vm.isRouter) {
          nic.status = "UP";
          nic.ip = "172.16.10.1";
          nic.gateway = null;
          nic.note = "Router VM brána + DHCP";
          return;
        }
        if (nic.ipMode === "static" && nic.staticIp) {
          nic.status = "UP";
          nic.ip = nic.staticIp;
          nic.gateway = nic.staticGw || (lanRouterVm ? "172.16.10.1" : null);
          nic.note = `Statická IP (${vn.name})`;
        } else if (lanRouterVm) {
          nic.status = "UP";
          nic.ip = `172.16.10.${l2Counter.n++}`;
          nic.gateway = "172.16.10.1";
          nic.note = `DHCP od ${lanRouterVm.name}`;
        } else {
          nic.status = "APIPA";
          nic.ip = `169.254.99.${10 + vm.num}`;
          nic.gateway = null;
          nic.note = `Bez DHCP v ${vn.name} → APIPA!`;
        }
      }
    };

    for (const vm of this.vms) {
      assignNic(vm, vm.nic1, false);
      if (vm.nic2) assignNic(vm, vm.nic2, true);
    }

    // Recompute Container IPs per parent VM
    const podIps = new Map();
    for (const vm of this.vms) {
      const cts = this.getContainersForVm(vm.id);
      let d0 = 2, d1 = 2, p0 = 2, lx = 10, mv = 55;
      for (const ct of cts) {
        if (ct.netMode === "none") {
          ct.ip = "127.0.0.1 (jen lo)";
          ct.status = "ISOLATED";
        } else if (ct.netMode === "host") {
          ct.ip = `${vm.nic1.ip} (VM netns)`;
          ct.status = "HOST NET";
        } else if (ct.netMode === "pasta") {
          ct.ip = `${vm.nic1.ip} (pasta tap)`;
          ct.status = "ROOTLESS";
        } else if (ct.netMode === "pod") {
          const pKey = `${vm.id}:${ct.podName}`;
          if (!podIps.has(pKey)) podIps.set(pKey, `10.88.1.${10 + podIps.size}`);
          ct.ip = `${podIps.get(pKey)} (Pod ${ct.podName})`;
          ct.status = "POD";
        } else if (ct.netMode === "bridge") {
          ct.ip = `172.17.0.${d0++}`;
          ct.status = "RUNNING";
        } else if (ct.netMode === "app-net") {
          ct.ip = `172.18.0.${d1++}`;
          ct.status = "RUNNING";
        } else if (ct.netMode === "podman0") {
          ct.ip = `10.88.0.${p0++}`;
          ct.status = "RUNNING";
        } else if (ct.netMode === "lxcbr0") {
          ct.ip = `10.0.3.${lx++}`;
          ct.status = "RUNNING";
        } else if (ct.netMode === "macvlan" || ct.netMode === "vm-br0") {
          const base = vm.nic1.ip.includes(".") ? vm.nic1.ip.split(".").slice(0, 3).join(".") : "192.168.1";
          ct.ip = `${base}.${mv++}`;
          ct.status = "L2 DIRECT";
        }
      }
    }
  }
}
