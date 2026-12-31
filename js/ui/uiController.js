/**
 * Interactive UI Controller for Multi-Hypervisor & Container Networking 3D Simulator
 * Handles:
 *  - Hypervisor Switcher (VMware / Hyper-V / KVM)
 *  - VM & Container chips + detailed Inspector cards
 *  - Context-aware Virtual Switch / libvirt Network Editor
 *  - Dynamic Reachability Matrix
 *  - Live 3D Ping / TCP / 2-level DNAT port testing
 */

import * as THREE from "three";
import { CONTAINER_RUNTIMES, HOST_INFO } from "../state/networkStore.js";
import { simulatePacket } from "../sim/packetRouter.js";

export class UiController {
  constructor(store, scene3d, hooks = {}) {
    this.store = store;
    this.scene3d = scene3d;
    this.builder = hooks.builder || null;
    this.onInspectorToggle = hooks.onInspectorToggle || null;

    this.inspector = document.getElementById("inspector");
    this.btnInspectorToggle = document.getElementById("btn-inspector-toggle");
    this.btnInspectorClose = document.getElementById("btn-inspector-close");
    this.btnMobileSheet = document.getElementById("btn-mobile-sheet");
    this.mobileSheetLabel = document.getElementById("mobile-sheet-label");

    this.brandBadge = document.getElementById("brand-badge");
    this.brandTitle = document.getElementById("brand-title");
    this.brandSubtitle = document.getElementById("brand-subtitle");
    this.docsLink = document.getElementById("docs-link");
    this.tabVnetLabel = document.getElementById("tab-vnet-label");
    this.vnetEditorHeading = document.getElementById("vnet-editor-heading");
    this.matrixHeading = document.getElementById("matrix-heading");
    this.matrixTbody = document.getElementById("matrix-tbody");
    this.matrixNote = document.getElementById("matrix-note");

    this.vmCountBadge = document.getElementById("vm-count-badge");
    this.vmChipsEl = document.getElementById("vm-chips");
    this.ctChipsEl = document.getElementById("ct-chips");
    this.btnAddCtQuick = document.getElementById("btn-add-ct-quick");
    this.entityDetailEl = document.getElementById("entity-detail");

    this.pingSrcEl = document.getElementById("ping-src");
    this.pingDstEl = document.getElementById("ping-dst");
    this.pingPortEl = document.getElementById("ping-port");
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

    // Auto-collapse inspector on mobile (<960px)
    if (window.innerWidth < 960) {
      this.inspector.classList.add("collapsed");
    }

    this._bindEvents();
    this.renderAll();
  }

  setInspectorOpen(open) {
    this.inspector.classList.toggle("collapsed", !open);
    this.btnMobileSheet.classList.toggle("hidden-by-open", open);
    if (this.onInspectorToggle) this.onInspectorToggle(open);
  }

  _bindEvents() {
    // Hypervisor Switcher (desktop + mobile synchronized)
    document.querySelectorAll("[data-hv]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const hvId = btn.dataset.hv;
        this.store.setHypervisor(hvId);
      });
    });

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

    // Inspector open/close
    this.btnInspectorToggle.addEventListener("click", () => {
      this.setInspectorOpen(this.inspector.classList.contains("collapsed"));
    });
    this.btnInspectorClose.addEventListener("click", () => this.setInspectorOpen(false));
    this.btnMobileSheet.addEventListener("click", () => this.setInspectorOpen(true));

    // Quick add container button inside inspector
    this.btnAddCtQuick?.addEventListener("click", () => {
      if (this.builder) {
        if (this.store.selectedEntity?.type === "vm") {
          this.builder.ctDraft.vmId = this.store.selectedEntity.id;
        }
        this.builder.open("ct");
      }
    });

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
    const portVal = this.pingPortEl?.value ? Number(this.pingPortEl.value) : null;
    const res = simulatePacket(this.store, src, dst, portVal);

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
    const prof = this.store.profile;
    const count = this.store.vms.length;
    this.vmCountBadge.textContent = `${count}/6`;

    // Sync topbar branding & hypervisor switcher pills
    this.brandBadge.textContent = prof.shortBadge;
    this.brandBadge.style.background = `linear-gradient(135deg, ${prof.accent}, #22c55e)`;
    this.brandTitle.textContent = prof.name;
    this.brandSubtitle.textContent = prof.subtitle;
    if (this.docsLink) this.docsLink.href = prof.docsUrl;
    if (this.tabVnetLabel) this.tabVnetLabel.textContent = prof.shortName === "VMware" ? "Virtual Network Editor" : prof.editorTitle;
    if (this.vnetEditorHeading) this.vnetEditorHeading.textContent = prof.editorTitle;
    if (this.matrixHeading) this.matrixHeading.textContent = `Matice dosažitelnosti (${prof.shortName})`;

    document.querySelectorAll("[data-hv]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.hv === this.store.hypervisor);
    });

    this.renderVmChips();
    this.renderCtChips();
    this.renderEntityDetail();
    this.renderPingSelectors();
    this.renderVnetEditor();
    this.renderMatrix();
    this.renderNatTable();
    this.updateMobilePill();
  }

  updateMobilePill() {
    const sel = this.store.selectedEntity;
    if (sel?.type === "container") {
      const ct = this.store.getContainer(sel.id);
      if (ct) {
        const rt = CONTAINER_RUNTIMES[ct.runtime] || CONTAINER_RUNTIMES.docker;
        this.mobileSheetLabel.textContent = `${ct.name} • ${rt.short} ▲`;
        return;
      }
    }
    if (sel?.type === "vm") {
      const vm = this.store.getVm(sel.id);
      if (vm) {
        const meta = this.store.getModeMeta(vm.nic1.mode);
        this.mobileSheetLabel.textContent = `${vm.name} • ${meta.short} ▲`;
        return;
      }
    }
    this.mobileSheetLabel.textContent = `${this.store.profile.shortName} (${this.store.vms.length} VM • ${this.store.containers.length} CT) ▲`;
  }

  renderVmChips() {
    this.vmChipsEl.innerHTML = "";
    if (this.store.vms.length === 0) {
      this.vmChipsEl.innerHTML = `<span class="muted-note">Žádné VM — klikni nahoře na „+ Stavět“.</span>`;
      return;
    }
    for (const vm of this.store.vms) {
      const meta = this.store.getModeMeta(vm.nic1.mode);
      const ctCount = this.store.getContainersForVm(vm.id).length;
      const active = this.store.selectedEntity?.type === "vm" && this.store.selectedEntity.id === vm.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `vm-chip${active ? " active" : ""}`;
      btn.innerHTML = `
        <span class="dot" style="background:${meta.color}"></span>
        <span>${vm.name}</span>
        <span class="sub">${meta.short}${vm.isRouter ? " +R" : ""}${ctCount ? ` • ${ctCount}CT` : ""}</span>
      `;
      btn.addEventListener("click", () => this.store.selectEntity("vm", vm.id));
      this.vmChipsEl.appendChild(btn);
    }
  }

  renderCtChips() {
    if (!this.ctChipsEl) return;
    this.ctChipsEl.innerHTML = "";
    if (this.store.containers.length === 0) return;

    for (const ct of this.store.containers) {
      const rt = CONTAINER_RUNTIMES[ct.runtime] || CONTAINER_RUNTIMES.docker;
      const parentVm = this.store.getVm(ct.vmId);
      const active = this.store.selectedEntity?.type === "container" && this.store.selectedEntity.id === ct.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `ct-chip${active ? " active" : ""}`;
      btn.style.setProperty("--ct-col", rt.color);
      const portBadge = ct.ports?.length ? `:${ct.ports[0].vmPort || ct.ports[0].ctPort}` : ct.netMode;
      btn.innerHTML = `
        <span class="dot" style="background:${rt.color}"></span>
        <span>${ct.name}</span>
        <span class="sub">${parentVm?.name || ct.vmId} • ${portBadge}</span>
      `;
      btn.addEventListener("click", () => this.store.selectEntity("container", ct.id));
      this.ctChipsEl.appendChild(btn);
    }
  }

  renderEntityDetail() {
    const sel = this.store.selectedEntity;
    if (!sel) return;

    // 1. Selected Container Detail Card
    if (sel.type === "container") {
      const ct = this.store.getContainer(sel.id);
      if (!ct) return;
      const rt = CONTAINER_RUNTIMES[ct.runtime] || CONTAINER_RUNTIMES.docker;
      const parentVm = this.store.getVm(ct.vmId);
      const cli = this.store.generateContainerCliPreview(ct);
      const portsText = ct.netMode === "none"
        ? "— (izolováno)"
        : ct.netMode === "host"
        ? (ct.ports?.map((p) => `VM :${p.ctPort}/${p.proto} (host netns)`).join(", ") || "Sdíleno s VM")
        : ct.netMode === "macvlan" || ct.netMode === "vm-br0"
        ? "Přímý L2 v síti VM"
        : (ct.ports?.map((p) => `VM :${p.vmPort} → CT :${p.ctPort}/${p.proto}`).join(", ") || "Bez -p mapování");

      this.entityDetailEl.innerHTML = `
        <div class="detail-title-row">
          <h3 style="display:flex;align-items:center;gap:7px">
            <span class="dot" style="width:9px;height:9px;border-radius:50%;background:${rt.color}"></span>
            ${ct.name} <span style="font-weight:500;color:#94a3b8;font-size:12px">${rt.short}</span>
          </h3>
          <button id="btn-del-ct" type="button" class="btn-mini btn-danger">Smazat</button>
        </div>

        <div class="kv-grid">
          <span class="kv-k">Hostitel (VM)</span><span class="kv-v">${parentVm ? `${parentVm.name} (${parentVm.nic1.ip})` : ct.vmId}</span>
          <span class="kv-k">Image / Šablona</span><span class="kv-v">${ct.image}</span>
          <span class="kv-k">Síťový režim</span><span class="kv-v">${ct.netMode}${ct.podName ? ` (Pod: ${ct.podName})` : ""}</span>
          <span class="kv-k">IPv4 / stav</span><span class="kv-v">${ct.ip}</span>
          <span class="kv-k">Port mapping</span><span class="kv-v">${portsText}</span>
          <span class="kv-k">MAC adresa</span><span class="kv-v">${ct.mac}</span>
        </div>

        <div class="cli-box" style="margin-top:8px">
          <div class="cli-head"><span>Příkaz kontejneru</span></div>
          <pre class="cli-code">${cli.replace(/</g, "&lt;")}</pre>
        </div>
        ${parentVm ? `<button id="btn-sel-parent-vm" type="button" class="btn-mini" style="margin-top:8px">↑ Přejít na mateřskou ${parentVm.name}</button>` : ""}
      `;

      this.entityDetailEl.querySelector("#btn-del-ct")?.addEventListener("click", () => this.store.removeContainer(ct.id));
      this.entityDetailEl.querySelector("#btn-sel-parent-vm")?.addEventListener("click", () => this.store.selectEntity("vm", parentVm.id));
      return;
    }

    // 2. Selected VM Detail Card
    if (sel.type === "vm") {
      const vm = this.store.getVm(sel.id);
      if (!vm) return;
      const nic = vm.nic1;
      const meta = this.store.getModeMeta(nic.mode);
      const hostedCts = this.store.getContainersForVm(vm.id);

      const modeButtons = Object.values(this.store.modes)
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

        <div class="block-head" style="margin-top:6px"><h2>Network Adapter 1 (${this.store.profile.shortName})</h2></div>
        <div class="mode-grid">${modeButtons}</div>

        <div class="kv-grid">
          <span class="kv-k">IPv4 adresa</span><span class="kv-v">${nic.ip}</span>
          <span class="kv-k">Default Gateway</span><span class="kv-v">${nic.gateway || "— (bez brány)"}</span>
          <span class="kv-k">MAC (${this.store.profile.macOui})</span><span class="kv-v">${nic.mac}</span>
          <span class="kv-k">Linka / Stav</span><span class="kv-v">${nic.status} • ${nic.note}</span>
          <span class="kv-k">Kontejnery</span><span class="kv-v">${hostedCts.length}/4 běžících</span>
          ${vm.nic2 ? `<span class="kv-k">NIC2 (L2 Seg)</span><span class="kv-v">${vm.nic2.ip} /24 (GW+DHCP)</span>` : ""}
        </div>

        ${
          meta.role === "external" && this.store.hypervisor === "vmware"
            ? `<label class="toggle-row">
                 <span>Replicate physical network connection state</span>
                 <input id="chk-replicate" type="checkbox" ${nic.replicatePhysicalState ? "checked" : ""} />
               </label>`
            : ""
        }

        ${
          meta.role === "isolated-l2" || nic.status === "APIPA"
            ? `<div class="static-ip-row">
                 <input id="inp-static-ip" type="text" placeholder="Statická IP (např. 172.16.10.${10 + vm.num})" value="${nic.staticIp || ""}" />
                 <button id="btn-apply-static" type="button" class="btn-mini btn-accent">Nastavit IP</button>
               </div>`
            : ""
        }

        <label class="toggle-row" style="margin-top:4px;border-top:1px solid rgba(148,163,184,0.12);padding-top:8px">
          <span><strong>Multi-NIC Router VM</strong> (NIC2 = izolovaný L2)</span>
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

    // 3. Selected vSwitch Detail Card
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
          <span class="kv-k">DHCP služba</span><span class="kv-v">${vn.externalDhcp ? "Fyzický LAN Router" : vn.dhcp ? "Zapnuto" : "Vypnuto"}</span>
          <span class="kv-k">Host adaptér</span><span class="kv-v">${vn.hostAdapter ? `Zapnut (${vn.hostIp || "eth0"})` : "Odpojen"}</span>
        </div>
        <p class="muted-note">Všechny pokročilé přepínače najdeš v záložce <strong>${this.store.profile.editorTitle}</strong>.</p>
      `;
      return;
    }

    // 4. Physical infrastructure nodes
    const infoMap = {
      host: {
        title: `Host PC • ${this.store.profile.name}`,
        desc: this.store.profile.deckSub,
        rows: [
          ["Fyzická pNIC", HOST_INFO.physicalNic],
          ["Fyzická IP", `${HOST_INFO.physicalIp} /24`],
          ["MAC OUI (VM)", `${this.store.profile.macOui}:xx:xx:xx`],
          ["Stav eth0", this.store.physicalLinkUp ? "LINK UP (1000 Mbps)" : "LINK DOWN (Odpojeno)"],
        ],
      },
      router: {
        title: "Fyzický LAN Router (GW + DHCP)",
        desc: "Domácí/školní LAN router. Přiděluje IP adresy fyzickým zařízením i VM v režimu Bridged / External / br0 / Macvtap.",
        rows: [
          ["LAN brána", `${HOST_INFO.routerIp} /24`],
          ["DHCP rozsah", "192.168.1.100 – .199"],
          ["KVM Routed", this.store.vnets.vmnet1?.staticRouteOnLanRouter ? "Statická routa OK" : "Bez statické routy"],
        ],
      },
      nas: {
        title: "Fyzický LAN Peer / NAS",
        desc: "Ideální zdroj i cíl testu pro 2-úrovňový DNAT (zkus LAN NAS → ct1 na portu :8080 s zapnutým vs. vypnutým Port Forwardingem!).",
        rows: [
          ["IPv4 adresa", `${HOST_INFO.lanPeerIp} /24`],
          ["MAC adresa", HOST_INFO.lanPeerMac],
        ],
      },
      internet: {
        title: "Internet / Veřejný DNS (8.8.8.8)",
        desc: "Cíl za WAN rozhraním fyzického routeru.",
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
      ...this.store.vms.map((v) => ({ value: v.id, label: `${v.name} (${this.store.getModeMeta(v.nic1.mode).short})` })),
      ...this.store.containers.map((c) => ({ value: c.id, label: `CT: ${c.name} (${c.vmId})` })),
      { value: "host", label: "Host PC (192.168.1.10)" },
      { value: "nas", label: "LAN NAS (192.168.1.50)" },
    ];
    const dstOpts = [
      { value: "internet", label: "Internet (8.8.8.8)" },
      { value: "host", label: "Host PC" },
      { value: "nas", label: "LAN NAS (192.168.1.50)" },
      ...this.store.containers.map((c) => ({ value: c.id, label: `CT: ${c.name} (${c.netMode})` })),
      ...this.store.vms.map((v) => ({ value: v.id, label: `${v.name} (${v.nic1.ip})` })),
    ];

    this.pingSrcEl.innerHTML = srcOpts.map((o) => `<option value="${o.value}">${o.label}</option>`).join("");
    this.pingDstEl.innerHTML = dstOpts.map((o) => `<option value="${o.value}">${o.label}</option>`).join("");

    if (srcOpts.some((o) => o.value === prevSrc)) this.pingSrcEl.value = prevSrc;
    if (dstOpts.some((o) => o.value === prevDst)) this.pingDstEl.value = prevDst;
  }

  renderVnetEditor() {
    const hv = this.store.hypervisor;
    const vn0 = this.store.vnets.vmnet0;
    const vn8 = this.store.vnets.vmnet8;
    const vn1 = this.store.vnets.vmnet1;
    const vn2 = this.store.vnets.vmnet2;
    const vnL = this.store.vnets["lan-lab-a"];
    const pf = this.store.portForwarding;
    const pfVms = this.store.vms.filter((v) => {
      const r = this.store.getModeMeta(v.nic1.mode).role;
      return hv === "hyperv" ? r === "internal" : r === "nat";
    });

    const pfBlock = (label) => `
      <label class="toggle-row">
        <span>${label} (Host :${pf.hostPort} → ${pf.vmId?.toUpperCase() || "?"} :${pf.vmPort})</span>
        <input id="ve-pf-enabled" type="checkbox" ${pf.enabled ? "checked" : ""} />
      </label>
      ${
        pf.enabled && pfVms.length > 0
          ? `<div class="b-row-2" style="margin-top:4px">
               <label class="field"><span>Cílová VM</span>
                 <select id="ve-pf-vm">
                   ${pfVms.map((v) => `<option value="${v.id}" ${pf.vmId === v.id ? "selected" : ""}>${v.name}</option>`).join("")}
                 </select>
               </label>
               <label class="field"><span>Host :Port → VM :Port</span>
                 <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px">
                   <input id="ve-pf-hport" type="number" value="${pf.hostPort}" />
                   <input id="ve-pf-vport" type="number" value="${pf.vmPort}" />
                 </div>
               </label>
             </div>`
          : ""
      }
    `;

    if (hv === "vmware") {
      this.vnetListEl.innerHTML = `
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn0.color};width:9px;height:9px;border-radius:50%"></span>${vn0.title}</span><span class="vnet-subnet">192.168.1.0/24</span></div>
          <label class="toggle-row"><span>Fyzický kabel Host eth0 připojen (Link UP)</span><input id="ve-phys-link" type="checkbox" ${this.store.physicalLinkUp ? "checked" : ""} /></label>
          <label class="toggle-row"><span>Promiscuous Mode (macvlan/br0)</span><input id="ve-promisc-0" type="checkbox" ${vn0.promiscuous ? "checked" : ""} /></label>
        </div>
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn8.color};width:9px;height:9px;border-radius:50%"></span>${vn8.title}</span><span class="vnet-subnet">192.168.100.0/24</span></div>
          <label class="toggle-row"><span>Use local DHCP service (.128–.254)</span><input id="ve-vmnet8-dhcp" type="checkbox" ${vn8.dhcp ? "checked" : ""} /></label>
          <label class="toggle-row"><span>Connect a host virtual adapter (.1)</span><input id="ve-vmnet8-host" type="checkbox" ${vn8.hostAdapter ? "checked" : ""} /></label>
          ${pfBlock("NAT Port Forwarding")}
        </div>
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn1.color};width:9px;height:9px;border-radius:50%"></span>${vn1.title}</span><span class="vnet-subnet">192.168.200.0/24</span></div>
          <label class="toggle-row"><span>Use local DHCP service</span><input id="ve-vmnet1-dhcp" type="checkbox" ${vn1.dhcp ? "checked" : ""} /></label>
          <label class="toggle-row"><span>Connect a host virtual adapter (.1)</span><input id="ve-vmnet1-host" type="checkbox" ${vn1.hostAdapter ? "checked" : ""} /></label>
        </div>
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn2.color};width:9px;height:9px;border-radius:50%"></span>${vn2.title}</span><span class="vnet-subnet">10.10.2.0/24</span></div>
          <label class="toggle-row"><span>Use local DHCP service</span><input id="ve-vmnet2-dhcp" type="checkbox" ${vn2.dhcp ? "checked" : ""} /></label>
          <label class="toggle-row"><span>Connect a host virtual adapter (.1)</span><input id="ve-vmnet2-host" type="checkbox" ${vn2.hostAdapter ? "checked" : ""} /></label>
        </div>
      `;
    } else if (hv === "hyperv") {
      this.vnetListEl.innerHTML = `
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn0.color};width:9px;height:9px;border-radius:50%"></span>${vn0.title}</span><span class="vnet-subnet">192.168.1.0/24</span></div>
          <label class="toggle-row"><span>AllowManagementOS (sdílet pNIC s Host OS)</span><input id="ve-hv-mgmt" type="checkbox" ${vn0.allowManagementOs !== false ? "checked" : ""} /></label>
          <label class="toggle-row"><span>Enable MAC Address Spoofing (macvlan)</span><input id="ve-promisc-0" type="checkbox" ${vn0.promiscuous ? "checked" : ""} /></label>
          <label class="toggle-row"><span>Fyzický kabel eth0 připojen</span><input id="ve-phys-link" type="checkbox" ${this.store.physicalLinkUp ? "checked" : ""} /></label>
        </div>
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn8.color};width:9px;height:9px;border-radius:50%"></span>${vn8.title}</span><span class="vnet-subnet">172.24.160.0/20</span></div>
          <p class="muted-note" style="margin-bottom:0">HNS Default Switch má WinNAT &amp; mini-DHCP, ale <strong>nemá GUI port-forwarding</strong>. Pro stabilní mapování portů zapni <code>New-NetNat</code> na Internal Switch níže.</p>
        </div>
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn1.color};width:9px;height:9px;border-radius:50%"></span>${vn1.title}</span><span class="vnet-subnet">192.168.150.0/24</span></div>
          <label class="toggle-row"><span>Zapnout <code>New-NetNat</code> (WinNAT ven)</span><input id="ve-hv-netnat" type="checkbox" ${vn1.enableNetNat ? "checked" : ""} /></label>
          ${vn1.enableNetNat ? pfBlock("Add-NetNatStaticMapping") : `<p class="muted-note" style="margin-bottom:0">Bez DHCP — přiděl statickou IP nebo zapni New-NetNat.</p>`}
        </div>
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn2.color};width:9px;height:9px;border-radius:50%"></span>${vn2.title}</span><span class="vnet-subnet">L2 Privátní</span></div>
          <p class="muted-note" style="margin-bottom:0">Čistě VM ↔ VM bez vEthernet adaptéru na Host OS.</p>
        </div>
      `;
    } else {
      // KVM / libvirt
      this.vnetListEl.innerHTML = `
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn0.color};width:9px;height:9px;border-radius:50%"></span>${vn0.title}</span><span class="vnet-subnet">192.168.1.0/24</span></div>
          <label class="toggle-row"><span>Fyzický kabel Host eth0 připojen</span><input id="ve-phys-link" type="checkbox" ${this.store.physicalLinkUp ? "checked" : ""} /></label>
        </div>
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn8.color};width:9px;height:9px;border-radius:50%"></span>${vn8.title}</span><span class="vnet-subnet">192.168.122.0/24</span></div>
          <label class="toggle-row"><span>dnsmasq DHCP/DNS</span><input id="ve-vmnet8-dhcp" type="checkbox" ${vn8.dhcp ? "checked" : ""} /></label>
          ${pfBlock("nftables DNAT pravidlo")}
        </div>
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vn1.color};width:9px;height:9px;border-radius:50%"></span>${vn1.title}</span><span class="vnet-subnet">192.168.130.0/24</span></div>
          <label class="toggle-row"><span>Statická routa na LAN routeru (via .10)</span><input id="ve-kvm-route" type="checkbox" ${vn1.staticRouteOnLanRouter ? "checked" : ""} /></label>
          <p class="muted-note" style="margin-bottom:0">Routed režim nepoužívá NAT! Bez zpětné routy <code>192.168.130.0/24 via 192.168.1.10</code> paket ztratí odpověď.</p>
        </div>
        <div class="vnet-card">
          <div class="vnet-card-head"><span class="vnet-card-title"><span class="dot" style="background:${vnL.color};width:9px;height:9px;border-radius:50%"></span>${vnL.title}</span><span class="vnet-subnet">eth0 direct</span></div>
          <label class="field">
            <span>Macvtap mode (VM ↔ Host je v jádře vždy BLOKOVÁN!)</span>
            <select id="ve-kvm-macvtap">
              <option value="bridge" ${vnL.macvtapMode === "bridge" ? "selected" : ""}>bridge (VM ↔ VM povoleno)</option>
              <option value="vepa" ${vnL.macvtapMode === "vepa" ? "selected" : ""}>vepa (vyžaduje hairpin switch)</option>
              <option value="private" ${vnL.macvtapMode === "private" ? "selected" : ""}>private (VM ↔ VM blokováno)</option>
            </select>
          </label>
        </div>
      `;
    }

    // Bind editor controls
    this.vnetListEl.querySelector("#ve-phys-link")?.addEventListener("change", (e) => this.store.setPhysicalLinkUp(e.target.checked));
    this.vnetListEl.querySelector("#ve-promisc-0")?.addEventListener("change", (e) => this.store.updateVnet("vmnet0", { promiscuous: e.target.checked }));
    this.vnetListEl.querySelector("#ve-hv-mgmt")?.addEventListener("change", (e) => this.store.updateVnet("vmnet0", { allowManagementOs: e.target.checked }));
    this.vnetListEl.querySelector("#ve-hv-netnat")?.addEventListener("change", (e) => this.store.updateVnet("vmnet1", { enableNetNat: e.target.checked }));
    this.vnetListEl.querySelector("#ve-kvm-route")?.addEventListener("change", (e) => this.store.updateVnet("vmnet1", { staticRouteOnLanRouter: e.target.checked }));
    this.vnetListEl.querySelector("#ve-kvm-macvtap")?.addEventListener("change", (e) => this.store.updateVnet("lan-lab-a", { macvtapMode: e.target.value }));

    this.vnetListEl.querySelector("#ve-vmnet8-dhcp")?.addEventListener("change", (e) => this.store.updateVnet("vmnet8", { dhcp: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet8-host")?.addEventListener("change", (e) => this.store.updateVnet("vmnet8", { hostAdapter: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet1-dhcp")?.addEventListener("change", (e) => this.store.updateVnet("vmnet1", { dhcp: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet1-host")?.addEventListener("change", (e) => this.store.updateVnet("vmnet1", { hostAdapter: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet2-dhcp")?.addEventListener("change", (e) => this.store.updateVnet("vmnet2", { dhcp: e.target.checked }));
    this.vnetListEl.querySelector("#ve-vmnet2-host")?.addEventListener("change", (e) => this.store.updateVnet("vmnet2", { hostAdapter: e.target.checked }));

    this.vnetListEl.querySelector("#ve-pf-enabled")?.addEventListener("change", (e) => this.store.updatePortForwarding({ enabled: e.target.checked }));
    this.vnetListEl.querySelector("#ve-pf-vm")?.addEventListener("change", (e) => this.store.updatePortForwarding({ vmId: e.target.value }));
    this.vnetListEl.querySelector("#ve-pf-hport")?.addEventListener("change", (e) => this.store.updatePortForwarding({ hostPort: Number(e.target.value) || 8080 }));
    this.vnetListEl.querySelector("#ve-pf-vport")?.addEventListener("change", (e) => this.store.updatePortForwarding({ vmPort: Number(e.target.value) || 8080 }));
  }

  renderMatrix() {
    if (!this.matrixTbody) return;
    const prof = this.store.profile;
    this.matrixTbody.innerHTML = prof.matrix
      .map(
        (r) => `
        <tr>
          <td><span class="dot" style="background:${r.color}"></span>${r.label}</td>
          <td class="${r.vmVm[0]}">${r.vmVm[1]}</td>
          <td class="${r.vmHost[0]}">${r.vmHost[1]}</td>
          <td class="${r.toLan[0]}">${r.toLan[1]}</td>
          <td class="${r.fromLan[0]}">${r.fromLan[1]}</td>
          <td class="${r.inet[0]}">${r.inet[1]}</td>
        </tr>`
      )
      .join("");
    if (this.matrixNote) this.matrixNote.textContent = prof.matrixNote;
  }

  renderNatTable() {
    if (this.store.natTable.length === 0) {
      this.natTableWrap.innerHTML = `<span class="muted-note">Zatím žádný NAT překlad — odešli paket z NAT VM/kontejneru nebo zapni Port Forwarding.</span>`;
      return;
    }
    this.natTableWrap.innerHTML = this.store.natTable
      .map((r) => `<div class="nat-row"><span>${r.inside}</span><span>→ ${r.outside}</span></div>`)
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
