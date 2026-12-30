/**
 * VMware Workstation Pro Virtual Networking State Store
 * Authentic Broadcom / VMware Workstation Pro (17.x / 25H2 / 26H1) model:
 *  - 6 VM adapter modes: Bridged (VMnet0), NAT (VMnet8), Host-Only (VMnet1),
 *    Custom (VMnet2), LAN Segment (LAN-Lab-A / LAN-Lab-B), Disconnected
 *  - Virtual Network Editor toggles (DHCP, Host Virtual Adapter, NAT Port Forwarding)
 *  - Dynamic VM1..VM6 lifecycle + optional NIC2 Multi-NIC Virtual Router VM
 */

export const MODE_META = {
  bridged: {
    id: "bridged",
    label: "Bridged (VMnet0)",
    short: "Bridged",
    vnetDefault: "vmnet0",
    color: "#38bdf8",
    colorHex: 0x38bdf8,
    desc: "Přímé L2 přemostění (VMware Bridge Protocol) na fyzickou eth0. VM dostane vlastní IP z fyzického LAN routeru a je plně viditelná z celé sítě.",
  },
  nat: {
    id: "nat",
    label: "NAT (VMnet8)",
    short: "NAT",
    vnetDefault: "vmnet8",
    color: "#22c55e",
    colorHex: 0x22c55e,
    desc: "Sdílí IP hostitele přes VMware NAT Service (.2) a VMware DHCP. Bezpečný přístup na Internet; příchozí spojení z LAN je blokováno bez Port Forwardingu.",
  },
  "host-only": {
    id: "host-only",
    label: "Host-Only (VMnet1)",
    short: "Host-Only",
    vnetDefault: "vmnet1",
    color: "#a855f7",
    colorHex: 0xa855f7,
    desc: "Izolovaný vSwitch bez brány na Internet. Komunikace jen mezi VM na VMnet1 a Host PC (pokud je zapnut Host Virtual Adapter).",
  },
  custom: {
    id: "custom",
    label: "Custom (VMnet2)",
    short: "Custom",
    vnetDefault: "vmnet2",
    color: "#f59e0b",
    colorHex: 0xf59e0b,
    desc: "Vlastní virtuální switch z Virtual Network Editoru (10.10.2.0/24) s nezávislým přepínačem lokálního DHCP a Host Virtual Adapteru.",
  },
  "lan-segment": {
    id: "lan-segment",
    label: "LAN Segment (L2)",
    short: "LAN Seg",
    vnetDefault: "lan-lab-a",
    color: "#f43f5e",
    colorHex: 0xf43f5e,
    desc: "Čistě privátní L2 segment jen pro přiřazené VM – bez hostitele a bez vestavěného DHCP (vyžaduje statickou IP nebo vlastní Router/DHCP VM).",
  },
  disconnected: {
    id: "disconnected",
    label: "Disconnected (Odpojeno)",
    short: "Offline",
    vnetDefault: null,
    color: "#64748b",
    colorHex: 0x64748b,
    desc: "Virtuální síťový kabel je vytažen (Connected = vypnuto, NO-CARRIER). Veškerá L2/L3 komunikace selže.",
  },
};

export const OS_PRESETS = [
  { os: "Ubuntu 24.04", defaultMode: "nat" },
  { os: "Windows 11", defaultMode: "bridged" },
  { os: "Debian 12", defaultMode: "host-only" },
  { os: "Kali Linux", defaultMode: "custom" },
  { os: "Alpine Linux", defaultMode: "lan-segment" },
  { os: "Rocky Linux 9", defaultMode: "nat" },
];

export const HOST_INFO = {
  hostname: "Workstation-Host",
  physicalNic: "eth0 (1GbE PCIe)",
  physicalIp: "192.168.1.10",
  physicalMask: "255.255.255.0",
  physicalMac: "B4:2E:99:14:7A:10",
  routerIp: "192.168.1.1",
  routerMac: "C0:25:E9:84:1E:01",
  lanPeerIp: "192.168.1.50",
  lanPeerMac: "D8:5E:D3:22:08:50",
  internetIp: "8.8.8.8",
};

function makeMac(idx, nicNum = 1) {
  const b5 = (0x10 + idx * 3 + (nicNum - 1)).toString(16).toUpperCase().padStart(2, "0");
  const b6 = (0xA0 + idx * 7 + nicNum).toString(16).toUpperCase().padStart(2, "0");
  return `00:0C:29:4F:${b5}:${b6}`;
}

export class NetworkStore {
  constructor() {
    this.listeners = new Set();
    this.nextVmIndex = 1;
    this.selectedEntity = { type: "vm", id: "vm1" }; // { type: 'vm'|'vswitch'|'host'|'router'|'nas'|'internet', id }
    this.sidePanelOpen = true;
    this.physicalLinkUp = true; // Used to demonstrate 'Replicate physical network connection state'

    this.vnets = this._createDefaultVnets();
    this.vms = [];
    this.natTable = [];
    this.lastPacketLog = null;

    // Default 3 VMs for immediate visual contrast (NAT, Bridged, Host-Only)
    this.addVm({ os: "Ubuntu 24.04", mode: "nat" });
    this.addVm({ os: "Windows 11", mode: "bridged" });
    this.addVm({ os: "Debian 12", mode: "host-only" });
    this.selectedEntity = { type: "vm", id: "vm1" };
    this.recomputeAll();
  }

  _createDefaultVnets() {
    return {
      vmnet0: {
        id: "vmnet0",
        name: "VMnet0",
        title: "VMnet0 • Bridged",
        type: "bridged",
        color: "#38bdf8",
        colorHex: 0x38bdf8,
        subnet: "192.168.1.0",
        cidr: 24,
        mask: "255.255.255.0",
        gateway: "192.168.1.1",
        hostAdapter: false,
        hostIp: null,
        dhcp: false,
        externalDhcp: true,
        bridgedTo: "Automatic (eth0 1GbE)",
      },
      vmnet8: {
        id: "vmnet8",
        name: "VMnet8",
        title: "VMnet8 • NAT",
        type: "nat",
        color: "#22c55e",
        colorHex: 0x22c55e,
        subnet: "192.168.100.0",
        cidr: 24,
        mask: "255.255.255.0",
        gateway: "192.168.100.2",
        hostAdapter: true,
        hostIp: "192.168.100.1",
        dhcp: true,
        dhcpRange: "192.168.100.128 – .254",
        portForwarding: {
          enabled: false,
          hostPort: 8080,
          vmId: "vm1",
          vmPort: 80,
          proto: "TCP",
        },
      },
      vmnet1: {
        id: "vmnet1",
        name: "VMnet1",
        title: "VMnet1 • Host-Only",
        type: "host-only",
        color: "#a855f7",
        colorHex: 0xa855f7,
        subnet: "192.168.200.0",
        cidr: 24,
        mask: "255.255.255.0",
        gateway: null,
        hostAdapter: true,
        hostIp: "192.168.200.1",
        dhcp: true,
        dhcpRange: "192.168.200.128 – .254",
      },
      vmnet2: {
        id: "vmnet2",
        name: "VMnet2",
        title: "VMnet2 • Custom",
        type: "custom",
        color: "#f59e0b",
        colorHex: 0xf59e0b,
        subnet: "10.10.2.0",
        cidr: 24,
        mask: "255.255.255.0",
        gateway: null,
        hostAdapter: false,
        hostIp: "10.10.2.1",
        dhcp: true,
        dhcpRange: "10.10.2.128 – .254",
      },
      "lan-lab-a": {
        id: "lan-lab-a",
        name: "LAN-Lab-A",
        title: "LAN Segment • L2",
        type: "lan-segment",
        color: "#f43f5e",
        colorHex: 0xf43f5e,
        subnet: "L2 Privátní",
        cidr: null,
        mask: "255.255.255.0",
        gateway: null,
        hostAdapter: false,
        hostIp: null,
        dhcp: false,
      },
    };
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

  addVm(opts = {}) {
    if (this.vms.length >= 6) return null;
    const idx = this.nextVmIndex++;
    const preset = OS_PRESETS[(idx - 1) % OS_PRESETS.length];
    const mode = opts.mode || preset.defaultMode;
    const meta = MODE_META[mode] || MODE_META.nat;
    const vm = {
      id: `vm${idx}`,
      num: idx,
      name: `VM${idx}`,
      os: opts.os || preset.os,
      isRouter: false,
      guestDhcpOnNic2: true,
      lastPing: null,
      nic1: {
        mode,
        vnetId: meta.vnetDefault,
        connected: mode !== "disconnected",
        connectAtPowerOn: true,
        replicatePhysicalState: mode === "bridged",
        mac: makeMac(idx, 1),
        ipMode: "dhcp",
        staticIp: "",
        staticGw: "",
        ip: "",
        mask: "255.255.255.0",
        gateway: null,
        status: "UP",
        note: "",
      },
      nic2: null,
    };
    this.vms.push(vm);
    this.selectedEntity = { type: "vm", id: vm.id };
    this.recomputeAll();
    this.emit("vm-added");
    return vm;
  }

  removeVm(id) {
    const idx = this.vms.findIndex((v) => v.id === id);
    if (idx === -1) return false;
    this.vms.splice(idx, 1);
    if (this.vnets.vmnet8.portForwarding.vmId === id) {
      const nextNat = this.vms.find((v) => v.nic1.mode === "nat");
      this.vnets.vmnet8.portForwarding.vmId = nextNat ? nextNat.id : (this.vms[0]?.id || "");
    }
    if (this.selectedEntity?.type === "vm" && this.selectedEntity.id === id) {
      this.selectedEntity = this.vms.length > 0
        ? { type: "vm", id: this.vms[0].id }
        : { type: "host", id: "host_pc" };
    }
    this.recomputeAll();
    this.emit("vm-removed");
    return true;
  }

  setVmMode(vmId, mode, nicKey = "nic1") {
    const vm = this.getVm(vmId);
    if (!vm || !vm[nicKey] || !MODE_META[mode]) return;
    const nic = vm[nicKey];
    nic.mode = mode;
    nic.vnetId = MODE_META[mode].vnetDefault;
    nic.connected = mode !== "disconnected";
    if (mode === "lan-segment") {
      // By default in LAN segment keep DHCP to demonstrate APIPA unless static or Router VM DHCP is present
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
      vm[nicKey].mode = "nat";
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
      // Configure classic Multi-NIC Virtual Router: NIC1 = NAT (VMnet8), NIC2 = LAN Segment (172.16.10.1 + Guest DHCP)
      if (vm.nic1.mode === "disconnected" || vm.nic1.mode === "lan-segment") {
        vm.nic1.mode = "nat";
        vm.nic1.vnetId = "vmnet8";
        vm.nic1.connected = true;
      }
      if (!vm.nic2) {
        vm.nic2 = {
          mode: "lan-segment",
          vnetId: "lan-lab-a",
          connected: true,
          connectAtPowerOn: true,
          replicatePhysicalState: false,
          mac: makeMac(vm.num, 2),
          ipMode: "static",
          staticIp: "172.16.10.1",
          staticGw: "",
          ip: "172.16.10.1",
          mask: "255.255.255.0",
          gateway: null,
          status: "UP",
          note: "GW + DHCP pro LAN-Lab-A",
        };
      }
    } else {
      vm.nic2 = null;
    }
    this.recomputeAll();
    this.emit("vm-router-toggled");
  }

  updateVnet(vnetId, patch) {
    const vn = this.vnets[vnetId];
    if (!vn) return;
    Object.assign(vn, patch);
    this.recomputeAll();
    this.emit("vnet-updated");
  }

  updatePortForwarding(patch) {
    Object.assign(this.vnets.vmnet8.portForwarding, patch);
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
    this.vnets = this._createDefaultVnets();
    this.physicalLinkUp = true;
    this.natTable = [];
    this.recomputeAll();
    this.emit("vnet-reset");
  }

  recordNatEntry(srcVmIp, srcPort, hostPort, dstIp, dstPort, proto = "ICMP/TCP") {
    this.natTable.unshift({
      time: new Date().toLocaleTimeString("cs-CZ", { hour12: false }),
      inside: `${srcVmIp}:${srcPort}`,
      outside: `${HOST_INFO.physicalIp}:${hostPort}`,
      dest: `${dstIp}:${dstPort}`,
      proto,
    });
    if (this.natTable.length > 6) this.natTable.pop();
    this.emit("nat-updated");
  }

  /**
   * Recompute deterministic IPv4 addresses, gateways, and link states for all VMs
   * based on Virtual Network Editor DHCP/Host settings and Multi-NIC Router VM presence.
   */
  recomputeAll() {
    const counters = { vmnet0: 105, vmnet8: 128, vmnet1: 128, vmnet2: 128, "lan-lab-a": 10 };

    // Detect if any Multi-NIC Router VM runs Guest DHCP on LAN-Lab-A
    const lanRouterVm = this.vms.find(
      (v) => v.isRouter && v.nic2 && v.nic2.connected && v.nic2.vnetId === "lan-lab-a" && v.guestDhcpOnNic2
    );

    const assignNic = (vm, nic, isNic2) => {
      if (!nic) return;
      if (!nic.connected || nic.mode === "disconnected") {
        nic.status = "NO-CARRIER";
        nic.ip = "— (Odpojeno)";
        nic.gateway = null;
        nic.note = "Virtuální kabel odpojen";
        return;
      }

      if (nic.mode === "bridged") {
        if (!this.physicalLinkUp && nic.replicatePhysicalState) {
          nic.status = "NO-CARRIER";
          nic.ip = "— (pNIC DOWN)";
          nic.gateway = null;
          nic.note = "Replicate physical state: eth0 bez linky";
          return;
        }
        nic.status = "UP";
        if (nic.ipMode === "static" && nic.staticIp) {
          nic.ip = nic.staticIp;
          nic.gateway = nic.staticGw || "192.168.1.1";
          nic.note = "Statická IP (fyzická LAN)";
        } else {
          nic.ip = `192.168.1.${counters.vmnet0++}`;
          nic.gateway = "192.168.1.1";
          nic.note = "DHCP z fyzického LAN routeru";
        }
        return;
      }

      if (nic.mode === "nat") {
        const vn = this.vnets.vmnet8;
        nic.status = "UP";
        if (nic.ipMode === "static" && nic.staticIp) {
          nic.ip = nic.staticIp;
          nic.gateway = nic.staticGw || vn.gateway;
          nic.note = "Statická IP ve VMnet8";
        } else if (vn.dhcp) {
          nic.ip = `192.168.100.${counters.vmnet8++}`;
          nic.gateway = vn.gateway;
          nic.note = "VMware DHCP • GW .2 (NAT)";
        } else {
          nic.status = "APIPA";
          nic.ip = `169.254.80.${10 + vm.num}`;
          nic.gateway = null;
          nic.note = "VMware DHCP vypnuto → APIPA!";
        }
        return;
      }

      if (nic.mode === "host-only") {
        const vn = this.vnets.vmnet1;
        nic.status = "UP";
        if (nic.ipMode === "static" && nic.staticIp) {
          nic.ip = nic.staticIp;
          nic.gateway = null;
          nic.note = "Statická IP (Host-Only)";
        } else if (vn.dhcp) {
          nic.ip = `192.168.200.${counters.vmnet1++}`;
          nic.gateway = null;
          nic.note = vn.hostAdapter ? "VMware DHCP • bez brány" : "DHCP • Host adaptér vypnut";
        } else {
          nic.status = "APIPA";
          nic.ip = `169.254.10.${10 + vm.num}`;
          nic.gateway = null;
          nic.note = "VMware DHCP vypnuto → APIPA!";
        }
        return;
      }

      if (nic.mode === "custom") {
        const vn = this.vnets.vmnet2;
        nic.status = "UP";
        if (nic.ipMode === "static" && nic.staticIp) {
          nic.ip = nic.staticIp;
          nic.gateway = null;
          nic.note = "Statická IP (VMnet2)";
        } else if (vn.dhcp) {
          nic.ip = `10.10.2.${counters.vmnet2++}`;
          nic.gateway = null;
          nic.note = vn.hostAdapter ? "VMware DHCP • Host .1" : "VMware DHCP • izolováno od Host";
        } else {
          nic.status = "APIPA";
          nic.ip = `169.254.20.${10 + vm.num}`;
          nic.gateway = null;
          nic.note = "DHCP na VMnet2 vypnuto → APIPA!";
        }
        return;
      }

      if (nic.mode === "lan-segment") {
        if (isNic2 && vm.isRouter) {
          nic.status = "UP";
          nic.ip = "172.16.10.1";
          nic.gateway = null;
          nic.note = "Router VM brána + Guest DHCP";
          return;
        }
        if (nic.ipMode === "static" && nic.staticIp) {
          nic.status = "UP";
          nic.ip = nic.staticIp;
          nic.gateway = nic.staticGw || (lanRouterVm ? "172.16.10.1" : null);
          nic.note = "Statická IP v LAN-Lab-A";
        } else if (lanRouterVm) {
          nic.status = "UP";
          nic.ip = `172.16.10.${counters["lan-lab-a"]++}`;
          nic.gateway = "172.16.10.1";
          nic.note = `DHCP od ${lanRouterVm.name} (GW .1)`;
        } else {
          nic.status = "APIPA";
          nic.ip = `169.254.99.${10 + vm.num}`;
          nic.gateway = null;
          nic.note = "Bez DHCP v LAN Segmentu → APIPA!";
        }
      }
    };

    for (const vm of this.vms) {
      assignNic(vm, vm.nic1, false);
      if (vm.nic2) assignNic(vm, vm.nic2, true);
    }
  }
}
