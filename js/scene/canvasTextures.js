/**
 * Dynamic CanvasTexture generators for:
 *  - 3D OLED VM screens (512x320)
 *  - 3D vSwitch top plates (512x256)
 *  - 3D Container OLED screens (384x224)
 *  - 3D Host PC Hypervisor Deck plate (512x192)
 * Every glTF-mapped CanvasTexture MUST set tex.flipY = false!
 */

import * as THREE from "three";
import { MODE_META, CONTAINER_RUNTIMES } from "../state/networkStore.js";

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function createVmScreenTexture(vm, profile = null, ctCount = 0) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 320;
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  updateVmScreenTexture(tex, vm, profile, ctCount);
  return tex;
}

export function updateVmScreenTexture(tex, vm, profile = null, ctCount = 0) {
  const canvas = tex.image;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const nic = vm.nic1;
  const modesMap = profile?.modes || MODE_META;
  const meta = modesMap[nic.mode] || modesMap.disconnected || Object.values(modesMap)[0];

  // Deep slate OLED background
  ctx.fillStyle = "#0b1220";
  ctx.fillRect(0, 0, w, h);

  // Header bar
  ctx.fillStyle = "#142034";
  ctx.fillRect(0, 0, w, 64);
  ctx.fillStyle = meta.color;
  ctx.fillRect(0, 60, w, 4);

  // VM Name + OS
  ctx.fillStyle = "#f8fafc";
  ctx.font = "700 28px system-ui, -apple-system, sans-serif";
  ctx.fillText(`${vm.name}`, 20, 41);

  const nameW = Math.min(180, ctx.measureText(vm.name).width);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 19px system-ui, -apple-system, sans-serif";
  const osStr = vm.os.length > 16 ? `${vm.os.slice(0, 15)}…` : vm.os;
  ctx.fillText(`• ${osStr}`, 30 + nameW, 40);

  if (vm.isRouter) {
    roundRect(ctx, w - 134, 14, 116, 34, 8);
    ctx.fillStyle = "rgba(245, 158, 11, 0.22)";
    ctx.fill();
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#fbbf24";
    ctx.font = "700 15px system-ui, sans-serif";
    ctx.fillText("ROUTER VM", w - 122, 36);
  } else if (ctCount > 0) {
    roundRect(ctx, w - 118, 14, 100, 34, 8);
    ctx.fillStyle = "rgba(14, 165, 233, 0.22)";
    ctx.fill();
    ctx.strokeStyle = "#0ea5e9";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#7dd3fc";
    ctx.font = "700 15px system-ui, sans-serif";
    ctx.fillText(`${ctCount}× CT`, w - 92, 36);
  }

  // Network Mode Badge
  roundRect(ctx, 20, 80, 290, 42, 10);
  ctx.fillStyle = `${meta.color}24`;
  ctx.fill();
  ctx.strokeStyle = meta.color;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = meta.color;
  ctx.font = "700 20px system-ui, sans-serif";
  const lbl = meta.label.length > 22 ? `${meta.label.slice(0, 21)}…` : meta.label;
  ctx.fillText(lbl, 32, 108);

  // Status chip right side
  const stColor = nic.status === "UP" ? "#22c55e" : nic.status === "APIPA" ? "#f59e0b" : "#ef4444";
  roundRect(ctx, 322, 80, 170, 42, 10);
  ctx.fillStyle = `${stColor}20`;
  ctx.fill();
  ctx.strokeStyle = stColor;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = stColor;
  ctx.font = "700 18px system-ui, sans-serif";
  ctx.fillText(nic.status === "UP" ? "● LINK UP" : nic.status === "APIPA" ? "▲ APIPA" : "✕ OFFLINE", 338, 108);

  // Key-value hardware/network stack rows
  const rows = [
    ["NIC1 IP:", nic.ip],
    ["Brána:", nic.gateway || "— (bez Default GW)"],
    ["MAC:", nic.mac],
    [vm.nic2 ? "NIC2:" : "Info:", vm.nic2 ? `${vm.nic2.ip} (L2 Segment)` : (vm.lastPing || nic.note || "Připraveno")],
  ];

  let y = 160;
  for (const [k, v] of rows) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 19px system-ui, sans-serif";
    ctx.fillText(k, 22, y);

    ctx.fillStyle = k === "Info:" && vm.lastPing ? (vm.lastPing.includes("DROP") || vm.lastPing.includes("BLOCK") ? "#f87171" : "#4ade80") : "#e2e8f0";
    ctx.font = "600 19px ui-monospace, SFMono-Regular, monospace";
    const s = String(v || "");
    const clipped = s.length > 29 ? `${s.slice(0, 28)}…` : s;
    ctx.fillText(clipped, 118, y);
    y += 40;
  }

  tex.needsUpdate = true;
}

export function createVSwitchTexture(vnet, vmCount = 0) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  updateVSwitchTexture(tex, vnet, vmCount);
  return tex;
}

export function updateVSwitchTexture(tex, vnet, vmCount = 0, pf = null) {
  const canvas = tex.image;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, w, h);

  roundRect(ctx, 12, 12, w - 24, h - 24, 18);
  ctx.fillStyle = "#141f34";
  ctx.fill();
  ctx.strokeStyle = vnet.color;
  ctx.lineWidth = 6;
  ctx.stroke();

  // Title
  ctx.fillStyle = vnet.color;
  ctx.font = "800 38px system-ui, sans-serif";
  const t = vnet.title.length > 21 ? `${vnet.title.slice(0, 20)}…` : vnet.title;
  ctx.fillText(t, 28, 72);

  // Subnet line
  ctx.fillStyle = "#f1f5f9";
  ctx.font = "700 28px ui-monospace, SFMono-Regular, monospace";
  const subText = vnet.cidr ? `${vnet.subnet}/${vnet.cidr}` : vnet.subnet;
  ctx.fillText(subText, 28, 130);

  // Context-aware services summary (VMware / Hyper-V / KVM)
  let flags = "";
  if (vnet.type === "bridged" || vnet.type === "bridge") {
    flags = `pNIC: eth0 • Fyzické DHCP`;
  } else if (vnet.type === "external") {
    flags = `pNIC: eth0 • MgmtOS: ${vnet.allowManagementOs !== false ? "ON" : "OFF"}`;
  } else if (vnet.type === "nat") {
    const pfStr = pf?.enabled ? ` • PF :${pf.hostPort}` : "";
    flags = `GW: ${vnet.gateway || ".1"} • DHCP: ${vnet.dhcp ? "ON" : "OFF"}${pfStr}`;
  } else if (vnet.type === "internal") {
    flags = `Host: .1 • NetNat: ${vnet.enableNetNat ? "ON" : "OFF"} • bez DHCP`;
  } else if (vnet.type === "routed") {
    flags = `L3 bez NAT • Routa: ${vnet.staticRouteOnLanRouter ? "OK" : "CHYBÍ!"}`;
  } else if (vnet.type === "macvtap") {
    flags = `mode: ${vnet.macvtapMode || "bridge"} • Host: KERNEL BLOCK`;
  } else if (vnet.type === "lan-segment" || vnet.type === "private" || vnet.type === "vlan") {
    flags = `Pouze L2 VM↔VM • Bez Host • Bez DHCP`;
  } else {
    flags = `DHCP: ${vnet.dhcp ? "ON" : "OFF"} • Host: ${vnet.hostAdapter ? "ON (.1)" : "OFF"}`;
  }
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 21px system-ui, sans-serif";
  ctx.fillText(flags, 28, 184);

  // Attached VM count badge
  roundRect(ctx, 28, 200, 175, 30, 8);
  ctx.fillStyle = `${vnet.color}26`;
  ctx.fill();
  ctx.fillStyle = vnet.color;
  ctx.font = "700 18px system-ui, sans-serif";
  ctx.fillText(`Připojeno VM: ${vmCount}`, 40, 221);

  tex.needsUpdate = true;
}

export function createContainerScreenTexture(ct, parentVm) {
  const canvas = document.createElement("canvas");
  canvas.width = 384;
  canvas.height = 224;
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  updateContainerScreenTexture(tex, ct, parentVm);
  return tex;
}

export function updateContainerScreenTexture(tex, ct, parentVm) {
  const canvas = tex.image;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const rt = CONTAINER_RUNTIMES[ct.runtime] || CONTAINER_RUNTIMES.docker;

  ctx.fillStyle = "#08101d";
  ctx.fillRect(0, 0, w, h);

  // Top safe margin avoids overlap with the overhanging CT_Runtime_Frame rim
  const topPad = 36;

  // Accent header strip
  ctx.fillStyle = "#111c30";
  ctx.fillRect(0, topPad, w, 44);
  ctx.fillStyle = rt.color;
  ctx.fillRect(0, topPad + 41, w, 3);

  // Runtime pill
  roundRect(ctx, 16, topPad + 8, 96, 26, 7);
  ctx.fillStyle = `${rt.color}28`;
  ctx.fill();
  ctx.strokeStyle = rt.color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = rt.color;
  ctx.font = "800 15px system-ui, sans-serif";
  ctx.fillText(rt.short, 26, topPad + 26);

  // Container name
  ctx.fillStyle = "#f8fafc";
  ctx.font = "700 21px system-ui, sans-serif";
  const nm = ct.name.length > 15 ? `${ct.name.slice(0, 14)}…` : ct.name;
  ctx.fillText(nm, 122, topPad + 28);

  // Big port mapping banner
  let portText = "Bez publik. portu";
  if (ct.netMode === "none") {
    portText = "IZOLOVÁNO (none)";
  } else if (ct.netMode === "host") {
    const first = ct.ports?.[0];
    portText = first ? `HOST :${first.ctPort}/${first.proto}` : "HOST NETNS";
  } else if (ct.netMode === "macvlan" || ct.netMode === "vm-br0") {
    portText = `L2 DIRECT (${ct.netMode})`;
  } else if (ct.ports?.length > 0) {
    const p = ct.ports[0];
    const extra = ct.ports.length > 1 ? ` +${ct.ports.length - 1}` : "";
    portText = `VM :${p.vmPort} → :${p.ctPort}/${p.proto}${extra}`;
  }

  roundRect(ctx, 16, topPad + 54, w - 32, 46, 10);
  ctx.fillStyle = ct.netMode === "none" ? "rgba(239,68,68,0.18)" : `${rt.color}1E`;
  ctx.fill();
  ctx.strokeStyle = ct.netMode === "none" ? "#ef4444" : rt.color;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = "#e0f2fe";
  ctx.font = "800 22px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(portText, 28, topPad + 84);

  // Network mode + IP + parent VM
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 17px system-ui, sans-serif";
  const netLbl = ct.netMode === "pod" ? `Pod: ${ct.podName}` : `Síť: ${ct.netMode}`;
  ctx.fillText(`${netLbl}  •  ${parentVm ? parentVm.name : ct.vmId}`, 20, topPad + 128);

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "600 17px ui-monospace, SFMono-Regular, monospace";
  const ipStr = String(ct.ip || "");
  ctx.fillText(ipStr.length > 27 ? `${ipStr.slice(0, 26)}…` : ipStr, 20, topPad + 158);

  tex.needsUpdate = true;
}

export function createHypervisorDeckTexture(profile) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  updateHypervisorDeckTexture(tex, profile);
  return tex;
}

export function updateHypervisorDeckTexture(tex, profile) {
  const canvas = tex.image;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = "#0b1220";
  ctx.fillRect(0, 0, w, h);

  roundRect(ctx, 10, 10, w - 20, h - 20, 16);
  ctx.fillStyle = "#111b2e";
  ctx.fill();
  ctx.strokeStyle = profile.accent;
  ctx.lineWidth = 6;
  ctx.stroke();

  // Badge square
  roundRect(ctx, 28, 34, 68, 68, 14);
  ctx.fillStyle = `${profile.accent}2A`;
  ctx.fill();
  ctx.strokeStyle = profile.accent;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = profile.accent;
  ctx.font = "900 32px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(profile.shortBadge, 62, 80);
  ctx.textAlign = "left";

  // Deck Title
  ctx.fillStyle = "#f8fafc";
  ctx.font = "800 34px system-ui, sans-serif";
  ctx.fillText(profile.deckTitle, 114, 70);

  ctx.fillStyle = profile.accent;
  ctx.font = "600 18px system-ui, sans-serif";
  ctx.fillText(profile.deckSub, 114, 100);

  // Subtle divider
  ctx.fillStyle = "rgba(148,163,184,0.22)";
  ctx.fillRect(28, 128, w - 56, 2);

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "700 20px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(`OUI: ${profile.macOui}:xx:xx:xx`, 30, 174);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 18px system-ui, sans-serif";
  ctx.fillText("Host OS: eth0 (192.168.1.10/24)  •  vSwitch Engine", 30, 212);

  tex.needsUpdate = true;
}

