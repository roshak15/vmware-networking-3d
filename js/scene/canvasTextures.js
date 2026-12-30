/**
 * Dynamic CanvasTexture generators for 3D OLED VM screens (512x320)
 * and 3D vSwitch top plates (512x256).
 * Eliminates CSS2D label clutter while displaying live IP/Mask/GW/MAC/Ping state.
 */

import * as THREE from "three";
import { MODE_META } from "../state/networkStore.js";

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function createVmScreenTexture(vm) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 320;
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  updateVmScreenTexture(tex, vm);
  return tex;
}

export function updateVmScreenTexture(tex, vm) {
  const canvas = tex.image;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const nic = vm.nic1;
  const meta = MODE_META[nic.mode] || MODE_META.nat;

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

  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 21px system-ui, -apple-system, sans-serif";
  ctx.fillText(`•  ${vm.os}`, 98, 40);

  if (vm.isRouter) {
    roundRect(ctx, w - 146, 14, 128, 34, 8);
    ctx.fillStyle = "rgba(245, 158, 11, 0.22)";
    ctx.fill();
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#fbbf24";
    ctx.font = "700 16px system-ui, sans-serif";
    ctx.fillText("ROUTER VM", w - 131, 37);
  }

  // Network Mode Badge
  roundRect(ctx, 20, 80, 275, 42, 10);
  ctx.fillStyle = `${meta.color}24`;
  ctx.fill();
  ctx.strokeStyle = meta.color;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = meta.color;
  ctx.font = "700 22px system-ui, sans-serif";
  ctx.fillText(meta.label, 34, 108);

  // Status chip right side
  const isErr = nic.status !== "UP";
  const stColor = nic.status === "UP" ? "#22c55e" : nic.status === "APIPA" ? "#f59e0b" : "#ef4444";
  roundRect(ctx, 310, 80, 182, 42, 10);
  ctx.fillStyle = `${stColor}20`;
  ctx.fill();
  ctx.strokeStyle = stColor;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = stColor;
  ctx.font = "700 19px system-ui, sans-serif";
  ctx.fillText(nic.status === "UP" ? "● LINK UP" : nic.status === "APIPA" ? "▲ APIPA" : "✕ OFFLINE", 328, 108);

  // Key-value hardware/network stack rows
  const rows = [
    ["NIC1 IP:", nic.ip],
    ["Brána:", nic.gateway || "— (bez Default GW)"],
    ["MAC:", nic.mac],
    [vm.nic2 ? "NIC2:" : "Info:", vm.nic2 ? `${vm.nic2.ip} (LAN-Lab-A)` : (vm.lastPing || nic.note || "Připraveno")],
  ];

  let y = 160;
  for (const [k, v] of rows) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 20px system-ui, sans-serif";
    ctx.fillText(k, 22, y);

    ctx.fillStyle = k === "Info:" && vm.lastPing ? (vm.lastPing.includes("DROP") ? "#f87171" : "#4ade80") : "#e2e8f0";
    ctx.font = "600 20px ui-monospace, SFMono-Regular, monospace";
    const clipped = v.length > 29 ? `${v.slice(0, 28)}…` : v;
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

export function updateVSwitchTexture(tex, vnet, vmCount = 0) {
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
  ctx.font = "800 44px system-ui, sans-serif";
  ctx.fillText(vnet.title, 30, 74);

  // Subnet line
  ctx.fillStyle = "#f1f5f9";
  ctx.font = "700 29px ui-monospace, SFMono-Regular, monospace";
  const subText = vnet.cidr ? `${vnet.subnet}/${vnet.cidr}` : vnet.subnet;
  ctx.fillText(subText, 30, 134);

  // Services summary
  let flags = "";
  if (vnet.type === "bridged") {
    flags = `pNIC: eth0 • Fyzické DHCP`;
  } else if (vnet.type === "nat") {
    const pf = vnet.portForwarding?.enabled ? ` • PF :${vnet.portForwarding.hostPort}` : "";
    flags = `NAT: .2 • DHCP: ${vnet.dhcp ? "ON" : "OFF"} • Host: ${vnet.hostAdapter ? ".1" : "OFF"}${pf}`;
  } else if (vnet.type === "lan-segment") {
    flags = `Pouze L2 VM↔VM • Bez Host • Bez DHCP`;
  } else {
    flags = `DHCP: ${vnet.dhcp ? "ON" : "OFF"} • Host adaptér: ${vnet.hostAdapter ? "ON (.1)" : "OFF"}`;
  }
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 22px system-ui, sans-serif";
  ctx.fillText(flags, 30, 188);

  // Attached VM count badge
  roundRect(ctx, 30, 204, 175, 28, 8);
  ctx.fillStyle = `${vnet.color}26`;
  ctx.fill();
  ctx.fillStyle = vnet.color;
  ctx.font = "700 18px system-ui, sans-serif";
  ctx.fillText(`Připojeno VM: ${vmCount}`, 42, 224);

  tex.needsUpdate = true;
}
