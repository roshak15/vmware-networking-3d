/**
 * Interactive UI Controller for VMware Workstation Pro 3D Simulator
 * Handles VM roster, 6 network adapter modes, Multi-NIC Router VM,
 * Virtual Network Editor, live 3D Ping/TCP packet testing, dock controls, and gallery modal.
 */

import * as THREE from "three";
import { MODE_META, HOST_INFO } from "../state/networkStore.js";
import { simulatePacket } from "../sim/packetRouter.js";

export class UiController {
  constructor(store, scene3d) {
    this.store = store;
    this.scene3d = scene3d;

    this.inspector = document.getElementById("inspector");
    this.btnInspectorToggle = document.getElementById("btn-inspector-toggle");
    this.btnInspectorClose = document.getElementById("btn-inspector-close");
    this.btnMobileSheet = document.getElementById("btn-mobile-sheet");
    this.mobileSheetLabel = document.getElementById("mobile-sheet-label");

    this.btnAddVmTop = document.getElementById("btn-add-vm-top");
    this.btnAddVm = document.getElementById("btn-add-vm");
    this.vmCountBadge = document.getElementById("vm-count-badge");
    this.vmChipsEl = document.getElementById("vm-chips");
    this.entityDetailEl = document.getElementById("entity-detail");

    this.pingSrcEl = document.getElementById("ping-src");
    this.pingDstEl = document.getElementById("ping-dst");
    this.btnSendPacket = document.getElementById("btn-send-packet");
    this.pingResultBox = document.getElementById("ping-result-box");

    this.packetTicker = document.getElementById("packet-ticker");
    this.tickerDot = document.getElementById("ticker-dot");
    this.tickerTitle = document.getElementById("ticker-title");
    this.tickerSub = document.getElementById("ticker-sub");
    this.btnTickerClose = document.getElementById("btn-ticker-close");

    this.vnetListEl = document.getElementById("vnet-editor-list");
    this.natTableWrap = document.getElementById("nat-table-wrap");
    this.btnVnetReset = document.getElementById("btn-vnet-reset");

    this.labelsLayer = document.getElementById("labels-layer");
    this.labelEls = new Map();

    // Auto-collapse inspector on mobile (<960px) so 3D scene has full breathing room
    if (window.innerWidth < 960) {
      this.inspector.classList.add("collapsed");
    } else {
      this.scene3d.updateCameraViewportOffset(356);
    }

    this._bindEvents();
    this.renderAll();
  }

  _bindEvents() {
    // Inspector tabs
    document.querySelectorAll(".itab").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.itab;
        document.querySelectorAll(".itab").forEach((b) => {
          const on = b === btn;
          b.classList.toggle("active", on);
          b.setAttribute("aria-selected", String(on));
        });
        document.querySelectorAll(".itab-panel").forEach((p) => {
          p.classList.toggle("active", p.dataset.ipanel === tab);
        });
      });
    });

    // Inspector open/close + desktop camera offset compensation
    const setInspectorOpen = (open) => {
      this.inspector.classList.toggle("collapsed", !open);
      this.btnMobileSheet.classList.toggle("hidden-by-open", open);
      this.scene3d.updateCameraViewportOffset(open ? 356 : 0);
    };

    this.btnInspectorToggle.addEventListener("click", () => {
      setInspectorOpen(this.inspector.classList.contains("collapsed"));
    });
    this.btnInspectorClose.addEventListener("click", () => setInspectorOpen(false));
    this.btnMobileSheet.addEventListener("click", () => setInspectorOpen(true));

    // Add VM buttons (top bar + inside inspector)
    const handleAddVm = () => {
      const vm = this.store.addVm();
      if (!vm) return;
      this.scene3d.tweenToPreset("overview", 550);
    };
    this.btnAddVmTop.addEventListener("click", handleAddVm);
    this.btnAddVm.addEventListener("click", handleAddVm);

    // Send 3D test packet
    this.btnSendPacket.addEventListener("click", () => this.runPacketTest());
    this.btnTickerClose.addEventListener("click", () => this.packetTicker.classList.add("hidden"));
    this.btnVnetReset.addEventListener("click", () => this.store.restoreDefaults());

    // Bottom dock camera presets & toggles
    const camBtns = Array.from(document.querySelectorAll("[data-cam]"));
    camBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        camBtns.forEach((b) => b.classList.toggle("active", b === btn));
        this.scene3d.tweenToPreset(btn.dataset.cam);
      });
    });

    const btnSidePanel = document.getElementById("btn-sidepanel");
    btnSidePanel.addEventListener("click", () => {
      const next = !this.store.sidePanelOpen;
      this.store.setSidePanelOpen(next);
      btnSidePanel.textContent = next ? "Bočnice: Otevřená" : "Bočnice: Zavřená";
      btnSidePanel.classList.toggle("active", next);
      btnSidePanel.setAttribute("aria-pressed", String(next));
    });

    const btnLabels = document.getElementById("btn-labels");
    btnLabels.addEventListener("click", () => {
      const next = !this.scene3d.labelsVisible;
      this.scene3d.setLabelsVisible(next);
      this.labelsLayer.classList.toggle("hidden", !next);
      btnLabels.classList.toggle("active", next);
      btnLabels.setAttribute("aria-pressed", String(next));
    });

    const btnAuto = document.getElementById("btn-autorotate");
    btnAuto.addEventListener("click", () => {
      const next = !btnAuto.classList.contains("active");
      this.scene3d.setAutoRotate(next);
      btnAuto.classList.toggle("active", next);
      btnAuto.setAttribute("aria-pressed", String(next));
    });

    document.getElementById("btn-reset-view").addEventListener("click", () => {
      camBtns.forEach((b) => b.classList.toggle("active", b.dataset.cam === "overview"));
      this.scene3d.tweenToPreset("overview");
    });

    // Gallery Modal
    const modal = document.getElementById("gallery-modal");
    const openGal = () => modal.classList.remove("hidden");
    const closeGal = () => {
      modal.classList.add("hidden");
      modal.querySelector("video")?.pause();
    };
    document.getElementById("btn-gallery").addEventListener("click", openGal);
    document.getElementById("btn-gallery-close").addEventListener("click", closeGal);
    document.getElementById("gallery-backdrop").addEventListener("click", closeGal);
    document.querySelectorAll(".gtab").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.gtab;
        document.querySelectorAll(".gtab").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".gpanel").forEach((p) => p.classList.toggle("active", p.dataset.gpanel === key));
        if (key !== "video") modal.querySelector("video")?.pause();
      });
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeGal();
    });
  }

  runPacketTest() {
    const src = this.pingSrcEl.value;
    const dst = this.pingDstEl.value;
    const res = simulatePacket(this.store, src, dst);

    // Update lastPing badge on source VM OLED screen
    if (src.startsWith("vm")) {
      const vm = this.store.getVm(src);
      if (vm) {
        vm.lastPing = res.shortBadge;
        this.scene3d.syncFromStore("ping-update");
      }
    }

    this.pingResultBox.classList.remove("hidden", "ok", "fail");
    this.pingResultBox.classList.add(res.ok ? "ok" : "fail");
    this.pingResultBox.innerHTML = `<strong>${res.ok ? "✓" : "✕"} ${res.shortBadge}</strong><br/>${res.summary}`;

    this.packetTicker.classList.remove("hidden");
    this.tickerDot.style.background = res.ok ? "#22c55e" : "#ef4444";
    this.tickerTitle.textContent = `${res.ok ? "✓" : "✕"} ${res.shortBadge}`;
    this.tickerSub.textContent = res.summary;

    this.scene3d.playPacketAnimation(res, (idx, h) => {
      this.tickerDot.style.background = h.blocked ? "#ef4444" : (h.color || "#38bdf8");
      this.tickerTitle.textContent = `Krok ${idx + 1}/${res.hops.length}: ${h.header}`;
      this.tickerSub.textContent = h.desc;
    });

    this.renderNatTable();
  }

  renderAll() {
    const count = this.store.vms.length;
    this.vmCountBadge.textContent = `${count}/6`;
    this.btnAddVmTop.disabled = count >= 6;
    this.btnAddVm.disabled = count >= 6;

    this.renderVmChips();
    this.renderEntityDetail();
    this.renderPingSelectors();
    this.renderVnetEditor();
    this.renderNatTable();
    this.updateMobilePill();
  }

  updateMobilePill() {
    const sel = this.store.selectedEntity;
    if (sel?.type === "vm") {
      const vm = this.store.getVm(sel.id);
      if (vm) {
        const meta = MODE_META[vm.nic1.mode] || MODE_META.nat;
        this.mobileSheetLabel.textContent = `${vm.name} • ${meta.short} ▲`;
        return;
      }
    }
    this.mobileSheetLabel.textContent = `VMware Inspektor (${this.store.vms.length} VM) ▲`;
  }

  renderVmChips() {
    this.vmChipsEl.innerHTML = "";
    if (this.store.vms.length === 0) {
      this.vmChipsEl.innerHTML = `<span class="muted-note">Žádné VM neběží — klikni na „+ Přidat VM“.</span>`;
      return;
    }
    for (const vm of this.store.vms) {
      const meta = MODE_META[vm.nic1.mode] || MODE_META.nat;
      const active = this.store.selectedEntity?.type === "vm" && this.store.selectedEntity.id === vm.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `vm-chip${active ? " active" : ""}`;
      btn.innerHTML = `
        <span class="dot" style="background:${meta.color}"></span>
        <span>${vm.name}</span>
        <span class="sub">${meta.short}${vm.isRouter ? " +R" : ""}</span>
      `;
      btn.addEventListener("click", () => this.store.selectEntity("vm", vm.id));
      this.vmChipsEl.appendChild(btn);
    }
  }

  renderEntityDetail() {
    const sel = this.store.selectedEntity;
    if (!sel) return;

    if (sel.type === "vm") {
      const vm = this.store.getVm(sel.id);
      if (!vm) return;
      const nic = vm.nic1;
      const meta = MODE_META[nic.mode] || MODE_META.nat;

      const modeButtons = Object.values(MODE_META)
        .map(
          (m) => `
          <button type="button" class="mode-btn${nic.mode === m.id ? " active" : ""}" data-set-mode="${m.id}" style="--mode-col:${m.color}">
            <span class="dot" style="background:${m.color}"></span>
            <span>${m.short}</span>
          </button>`
        )
        .join("");

      this.entityDetailEl.innerHTML = `
        <div class="detail-title-row">
          <h3>${vm.name} <span style="font-weight:500;color:#94a3b8;font-size:12.5px">(${vm.os})</span></h3>
          <button id="btn-del-vm" type="button" class="btn-mini btn-danger">Smazat</button>
        </div>
        <p class="muted-note">${meta.desc}</p>

        <div class="block-head" style="margin-top:6px"><h2>Network Adapter 1 (Režim VMware)</h2></div>
        <div class="mode-grid">${modeButtons}</div>

        <div class="kv-grid">
          <span class="kv-k">IPv4 adresa</span><span class="kv-v">${nic.ip}</span>
          <span class="kv-k">Default Gateway</span><span class="kv-v">${nic.gateway || "— (bez brány)"}</span>
          <span class="kv-k">MAC (VMware OUI)</span><span class="kv-v">${nic.mac}</span>
          <span class="kv-k">Linka / Stav</span><span class="kv-v">${nic.status} • ${nic.note}</span>
          ${vm.nic2 ? `<span class="kv-k">NIC2 (LAN-Lab-A)</span><span class="kv-v">${vm.nic2.ip} /24 (GW+DHCP)</span>` : ""}
        </div>

        ${
          nic.mode === "bridged"
            ? `<label class="toggle-row">
                 <span>Replicate physical network connection state</span>
                 <input id="chk-replicate" type="checkbox" ${nic.replicatePhysicalState ? "checked" : ""} />
               </label>`
            : ""
        }

        ${
          nic.mode === "lan-segment" || nic.status === "APIPA"
            ? `<div class="static-ip-row">
                 <input id="inp-static-ip" type="text" placeholder="Statická IP (např. 172.16.10.${10 + vm.num})" value="${nic.staticIp || ""}" />
                 <button id="btn-apply-static" type="button" class="btn-mini btn-accent">Nastavit IP</button>
               </div>`
            : ""
        }

        <label class="toggle-row" style="margin-top:4px;border-top:1px solid rgba(148,163,184,0.12);padding-top:8px">
          <span><strong>Multi-NIC Router VM</strong> (NIC2 = LAN-Lab-A + DHCP)</span>
          <input id="chk-router-vm" type="checkbox" ${vm.isRouter ? "checked" : ""} />
        </label>
      `;

      this.entityDetailEl.querySelectorAll("[data-set-mode]").forEach((btn) => {
        btn.addEventListener("click", () => this.store.setVmMode(vm.id, btn.dataset.setMode, "nic1"));
      });
      this.entityDetailEl.querySelector("#btn-del-vm")?.addEventListener("click", () => this.store.removeVm(vm.id));
      this.entityDetailEl.querySelector("#chk-replicate")?.addEventListener("change", (e) => {
        this.store.updateVmNic(vm.id, { replicatePhysicalState: e.target.checked }, "nic1");
      });
      this.entityDetailEl.querySelector("#btn-apply-static")?.addEventListener("click", () => {
        const val = this.entityDetailEl.querySelector("#inp-static-ip").value.trim();
        this.store.updateVmNic(vm.id, { ipMode: val ? "static" : "dhcp", staticIp: val }, "nic1");
      });
      this.entityDetailEl.querySelector("#chk-router-vm")?.addEventListener("change", (e) => {
        this.store.toggleVmRouterRole(vm.id, e.target.checked);
      });
      return;
    }

    if (sel.type === "vswitch") {
      const vn = this.store.vnets[sel.id];
      if (!vn) return;
      this.entityDetailEl.innerHTML = `
        <div class="detail-title-row">
          <h3 style="color:${vn.color}">${vn.title}</h3>
        </div>
        <div class="kv-grid">
          <span class="kv-k">Podsíť</span><span class="kv-v">${vn.cidr ? `${vn.subnet}/${vn.cidr}` : vn.subnet}</span>
          <span class="kv-k">Gateway</span><span class="kv-v">${vn.gateway || "—"}</span>
          <span class="kv-k">VMware DHCP</span><span class="kv-v">${vn.externalDhcp ? "Fyzický LAN Router" : vn.dhcp ? "Zapnuto" : "Vypnuto"}</span>
          <span class="kv-k">Host Adaptér</span><span class="kv-v">${vn.hostAdapter ? `Zapnut (${vn.hostIp})` : "Odpojen"}</span>
        </div>
        <p class="muted-note">Podrobné přepínače (DHCP, Host Virtual Adapter, Port Forwarding) najdeš v záložce <strong>Virtual Network Editor</strong>.</p>
      `;
      return;
    }

    // Physical infrastructure nodes (Host PC, Router, NAS, Internet)
    const infoMap = {
      host: {
        title: "Host PC • VMware Workstation Pro",
        desc: "Fyzický počítač s operačním systémem a Type-2 hypervizorem VMware Workstation Pro. Obsahuje fyzickou PCIe kartu eth0 (192.168.1.10) a virtuální síťové adaptéry VMnet1/VMnet8.",
        rows: [
          ["Fyzická pNIC", HOST_INFO.physicalNic],
          ["Fyzická IP", `${HOST_INFO.physicalIp} /24`],
          ["Fyzická MAC", HOST_INFO.physicalMac],
          ["Stav eth0", this.store.physicalLinkUp ? "LINK UP (1000 Mbps)" : "LINK DOWN (Odpojeno)"],
        ],
      },
      router: {
        title: "Fyzický LAN Router (GW + DHCP)",
        desc: "Domácí/školní LAN router (TP-Link TL-WR841N). Přiděluje IP adresy fyzickým zařízením i VM v režimu Bridged (VMnet0) a zajišťuje výstup na Internet.",
        rows: [
          ["LAN brána", `${HOST_INFO.routerIp} /24`],
          ["DHCP rozsah", "192.168.1.100 – .199"],
          ["WAN uplink", "Připojeno k Internetu"],
        ],
      },
      nas: {
        title: "Fyzický LAN Peer / NAS",
        desc: "Další reálné zařízení ve fyzické síti LAN. Ideální cíl i zdroj testu — otestuj příchozí spojení „LAN NAS → VM“ u Bridged vs. NAT (s/bez Port Forwardingu).",
        rows: [
          ["IPv4 adresa", `${HOST_INFO.lanPeerIp} /24`],
          ["MAC adresa", HOST_INFO.lanPeerMac],
          ["Služby", "SMB / Ping / Web test"],
        ],
      },
      internet: {
        title: "Internet / Veřejný DNS (8.8.8.8)",
        desc: "Cíl za WAN rozhraním fyzického routeru. Dosáhnou na něj jen VM v režimu Bridged, NAT (přes VMware NAT Service) nebo z LAN Segmentu přes Multi-NIC Router VM.",
        rows: [
          ["Veřejná IP", HOST_INFO.internetIp],
          ["Protokoly", "ICMP / HTTPS :443"],
        ],
      },
    };
    const info = infoMap[sel.type] || infoMap.host;
    this.entityDetailEl.innerHTML = `
      <div class="detail-title-row"><h3>${info.title}</h3></div>
      <p class="muted-note">${info.desc}</p>
      <div class="kv-grid">
        ${info.rows.map(([k, v]) => `<span class="kv-k">${k}</span><span class="kv-v">${v}</span>`).join("")}
      </div>
    `;
  }

  renderPingSelectors() {
    const prevSrc = this.pingSrcEl.value;
    const prevDst = this.pingDstEl.value;

    const srcOpts = [
      ...this.store.vms.map((v) => ({ value: v.id, label: `${v.name} (${MODE_META[v.nic1.mode].short})` })),
      { value: "host", label: "Host PC (192.168.1.10)" },
      { value: "nas", label: "LAN NAS (192.168.1.50)" },
    ];
    const dstOpts = [
      { value: "internet", label: "Internet (8.8.8.8)" },
      { value: "host", label: "Host PC" },
      { value: "nas", label: "LAN NAS (192.168.1.50)" },
      ...this.store.vms.map((v) => ({ value: v.id, label: `${v.name} (${v.nic1.ip})` })),
    ];

    this.pingSrcEl.innerHTML = srcOpts.map((o) => `<option value="${o.value}">${o.label}</option>`).join("");
    this.pingDstEl.innerHTML = dstOpts.map((o) => `<option value="${o.value}">${o.label}</option>`).join("");

    if (srcOpts.some((o) => o.value === prevSrc)) this.pingSrcEl.value = prevSrc;
    if (dstOpts.some((o) => o.value === prevDst)) this.pingDstEl.value = prevDst;
  }

  renderVnetEditor() {
    const vn0 = this.store.vnets.vmnet0;
    const vn8 = this.store.vnets.vmnet8;
    const vn1 = this.store.vnets.vmnet1;
    const vn2 = this.store.vnets.vmnet2;
    const natVms = this.store.vms.filter((v) => v.nic1.mode === "nat");

    this.vnetListEl.innerHTML = `
      <div class="vnet-card">
        <div class="vnet-card-head">
          <span class="vnet-card-title"><span class="dot" style="background:${vn0.color};width:9px;height:9px;border-radius:50%"></span>VMnet0 • Bridged</span>
          <span class="vnet-subnet">192.168.1.0/24</span>
        </div>
        <label class="toggle-row">
          <span>Fyzický kabel Host eth0 připojen (Link UP)</span>
          <input id="ve-phys-link" type="checkbox" ${this.store.physicalLinkUp ? "checked" : ""} />
        </label>
      </div>

      <div class="vnet-card">
        <div class="vnet-card-head">
          <span class="vnet-card-title"><span class="dot" style="background:${vn8.color};width:9px;height:9px;border-radius:50%"></span>VMnet8 • NAT</span>
          <span class="vnet-subnet">192.168.100.0/24 (GW .2)</span>
        </div>
        <label class="toggle-row">
          <span>Use local DHCP service (.128–.254)</span>
          <input id="ve-vmnet8-dhcp" type="checkbox" ${vn8.dhcp ? "checked" : ""} />
        </label>
        <label class="toggle-row">
          <span>Connect a host virtual adapter (.1)</span>
          <input id="ve-vmnet8-host" type="checkbox" ${vn8.hostAdapter ? "checked" : ""} />
        </label>
        <label class="toggle-row">
          <span>NAT Port Forwarding (Host :8080 → VM :80)</span>
          <input id="ve-vmnet8-pf" type="checkbox" ${vn8.portForwarding.enabled ? "checked" : ""} />
        </label>
        ${
          vn8.portForwarding.enabled && natVms.length > 0
            ? `<div class="field" style="margin-top:4px">
                 <span>Cílová NAT VM pro port :8080</span>
                 <select id="ve-vmnet8-pf-vm">
                   ${natVms.map((v) => `<option value="${v.id}" ${vn8.portForwarding.vmId === v.id ? "selected" : ""}>${v.name} (${v.nic1.ip})</option>`).join("")}
                 </select>
               </div>`
            : ""
        }
      </div>

      <div class="vnet-card">
        <div class="vnet-card-head">
          <span class="vnet-card-title"><span class="dot" style="background:${vn1.color};width:9px;height:9px;border-radius:50%"></span>VMnet1 • Host-Only</span>
          <span class="vnet-subnet">192.168.200.0/24</span>
        </div>
        <label class="toggle-row">
          <span>Use local DHCP service (.128–.254)</span>
          <input id="ve-vmnet1-dhcp" type="checkbox" ${vn1.dhcp ? "checked" : ""} />
        </label>
        <label class="toggle-row">
          <span>Connect a host virtual adapter (.1)</span>
          <input id="ve-vmnet1-host" type="checkbox" ${vn1.hostAdapter ? "checked" : ""} />
        </label>
      </div>

      <div class="vnet-card">
        <div class="vnet-card-head">
          <span class="vnet-card-title"><span class="dot" style="background:${vn2.color};width:9px;height:9px;border-radius:50%"></span>VMnet2 • Custom</span>
          <span class="vnet-subnet">10.10.2.0/24</span>
        </div>
        <label class="toggle-row">
          <span>Use local DHCP service (.128–.254)</span>
          <input id="ve-vmnet2-dhcp" type="checkbox" ${vn2.dhcp ? "checked" : ""} />
        </label>
        <label class="toggle-row">
          <span>Connect a host virtual adapter (.1)</span>
          <input id="ve-vmnet2-host" type="checkbox" ${vn2.hostAdapter ? "checked" : ""} />
        </label>
      </div>

      <div class="vnet-card">
        <div class="vnet-card-head">
          <span class="vnet-card-title"><span class="dot" style="background:#f43f5e;width:9px;height:9px;border-radius:50%"></span>LAN-Lab-A • LAN Segment</span>
          <span class="vnet-subnet">Privátní L2</span>
        </div>
        <p class="muted-note" style="margin-bottom:0">
          Bez Host adaptéru a bez vestavěného DHCP. Komunikují jen VM přiřazené do tohoto segmentu (nebo přes Multi-NIC Router VM).
        </p>
      </div>
    `;

    this.vnetListEl.querySelector("#ve-phys-link")?.addEventListener("change", (e) => this.store.setPhysicalLinkUp(e.target.checked));
    this.vnetListEl.querySelector("#ve-vmnet8-dhcp")?.addEventListener("change", (e) => this.store.updateVnet("vmnet8", { dhcp: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet8-host")?.addEventListener("change", (e) => this.store.updateVnet("vmnet8", { hostAdapter: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet8-pf")?.addEventListener("change", (e) => this.store.updatePortForwarding({ enabled: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet8-pf-vm")?.addEventListener("change", (e) => this.store.updatePortForwarding({ vmId: e.target.value }));
    this.vnetListEl.querySelector("#ve-vmnet1-dhcp")?.addEventListener("change", (e) => this.store.updateVnet("vmnet1", { dhcp: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet1-host")?.addEventListener("change", (e) => this.store.updateVnet("vmnet1", { hostAdapter: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet2-dhcp")?.addEventListener("change", (e) => this.store.updateVnet("vmnet2", { dhcp: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet2-host")?.addEventListener("change", (e) => this.store.updateVnet("vmnet2", { hostAdapter: e.target.checked }));
  }

  renderNatTable() {
    if (this.store.natTable.length === 0) {
      this.natTableWrap.innerHTML = `<span class="muted-note">Zatím žádný NAT překlad — odešli paket z NAT VM na Internet nebo zapni Port Forwarding.</span>`;
      return;
    }
    this.natTableWrap.innerHTML = this.store.natTable
      .map(
        (r) => `<div class="nat-row"><span>${r.inside}</span><span>→ ${r.outside}</span></div>`
      )
      .join("");
  }

  updateStaticLabels(labels, camera, visible) {
    if (!visible) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const v = new THREE.Vector3();

    for (const item of labels) {
      let el = this.labelEls.get(item.id);
      if (!el) {
        el = document.createElement("button");
        el.type = "button";
        el.className = "scene-label";
        el.innerHTML = `<span class="sdot" style="background:${item.accent}"></span><span>${item.title}</span>`;
        el.addEventListener("click", () => {
          this.store.selectEntity(item.entity.type, item.entity.id);
        });
        this.labelsLayer.appendChild(el);
        this.labelEls.set(item.id, el);
      }

      v.copy(item.pos).project(camera);
      if (v.z < -1 || v.z > 1) {
        el.style.display = "none";
        continue;
      }
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      el.style.display = "inline-flex";
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }
}
