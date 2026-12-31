/**
 * Side Configurator Drawer Controller (#builder-drawer)
 * Allows creating:
 *  - Tab 1: New VM (OS preset, hypervisor network mode, optional static IP, live CLI preview + Copy)
 *  - Tab 2: New Container (Docker / Podman / LXC) above a chosen VM with live port collision validation,
 *           one-click suggested free port fix, Podman Pod localhost namespace grouping, and live CLI preview!
 */

import { CONTAINER_RUNTIMES, OS_PRESETS } from "../state/networkStore.js";

export class BuilderController {
  constructor(store, scene3d, hooks = {}) {
    this.store = store;
    this.scene3d = scene3d;
    this.hooks = hooks; // { onOpen, onClose, isOpen }

    this.drawer = document.getElementById("builder-drawer");
    this.btnOpen = document.getElementById("btn-open-builder");
    this.btnClose = document.getElementById("btn-builder-close");
    this.tabBtns = Array.from(document.querySelectorAll(".btab"));
    this.panels = Array.from(document.querySelectorAll(".btab-panel"));

    // Draft VM config
    this.vmDraft = {
      name: "",
      os: OS_PRESETS[0].os,
      mode: "nat",
      staticIp: "",
      isRouter: false,
    };

    // Draft Container config
    this.ctDraft = {
      vmId: "vm1",
      runtime: "docker",
      name: "api-svc",
      image: "node:22-alpine",
      netMode: "bridge",
      podName: "web-pod",
      ports: [{ vmPort: 8081, ctPort: 3000, proto: "TCP" }],
    };

    this._bindEvents();
    this.syncDefaultsForHypervisor();
    this.render();
  }

  isOpen() {
    return !this.drawer.classList.contains("collapsed");
  }

  open(tab = null) {
    if (tab) this.switchTab(tab);
    this.drawer.classList.remove("collapsed");
    if (this.hooks.onOpen) this.hooks.onOpen();
    this.render();
  }

  close() {
    this.drawer.classList.add("collapsed");
    if (this.hooks.onClose) this.hooks.onClose();
  }

  toggle(tab = null) {
    if (this.isOpen() && !tab) this.close();
    else this.open(tab);
  }

  switchTab(tabKey) {
    this.tabBtns.forEach((b) => {
      const on = b.dataset.btab === tabKey;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
    this.panels.forEach((p) => {
      p.classList.toggle("active", p.dataset.bpanel === tabKey);
    });
  }

  syncDefaultsForHypervisor() {
    const modeIds = Object.keys(this.store.modes);
    if (!modeIds.includes(this.vmDraft.mode)) {
      this.vmDraft.mode = modeIds.find((id) => this.store.modes[id].role === "nat") || modeIds[0];
    }
    if (!this.store.getVm(this.ctDraft.vmId) && this.store.vms.length > 0) {
      const firstLinux = this.store.vms.find((v) => this.store.isLinuxVm(v));
      this.ctDraft.vmId = (firstLinux || this.store.vms[0]).id;
    }
  }

  _bindEvents() {
    this.btnOpen?.addEventListener("click", () => this.toggle());
    this.btnClose?.addEventListener("click", () => this.close());

    this.tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => this.switchTab(btn.dataset.btab));
    });
  }

  render() {
    this.syncDefaultsForHypervisor();
    this._renderVmBuilder();
    this._renderContainerBuilder();
  }

  _copyWithFeedback(btn, text) {
    const done = () => {
      const orig = btn.textContent;
      btn.textContent = "Zkopírováno ✓";
      setTimeout(() => { btn.textContent = orig; }, 1200);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(done);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch { /* ignore */ }
      ta.remove();
      done();
    }
  }

  _renderVmBuilder() {
    const container = document.getElementById("builder-vm-panel");
    if (!container) return;
    const atLimit = this.store.vms.length >= 6;
    const defaultName = `VM${this.store.nextVmIndex}`;
    const modes = Object.values(this.store.modes);
    const cli = this.store.generateVmCliPreview({
      name: this.vmDraft.name || defaultName,
      os: this.vmDraft.os,
      mode: this.vmDraft.mode,
      staticIp: this.vmDraft.staticIp,
    });

    container.innerHTML = `
      <div class="b-section">
        <div class="b-label">Profil hypervizoru</div>
        <div class="b-chip-line">
          <span class="dot" style="background:${this.store.profile.accent}"></span>
          <strong>${this.store.profile.name}</strong>
          <span class="muted-inline">(${this.store.vms.length}/6 VM)</span>
        </div>
      </div>

      <label class="b-field">
        <span>Název VM</span>
        <input id="b-vm-name" type="text" maxlength="16" placeholder="${defaultName}" value="${this.vmDraft.name}" />
      </label>

      <label class="b-field">
        <span>Operační systém</span>
        <select id="b-vm-os">
          ${OS_PRESETS.map((o) => `<option value="${o.os}" ${o.os === this.vmDraft.os ? "selected" : ""}>${o.os}${o.isLinux ? " (Linux — kontejnery OK)" : " (Windows)"}</option>`).join("")}
        </select>
      </label>

      <div class="b-field">
        <span>Síťový režim (${this.store.profile.shortName})</span>
        <div class="mode-grid">
          ${modes.map((m) => `
            <button type="button" class="mode-btn${this.vmDraft.mode === m.id ? " active" : ""}" data-bvm-mode="${m.id}" style="--mode-col:${m.color}">
              <span class="dot" style="background:${m.color}"></span>
              <span>${m.short}</span>
            </button>
          `).join("")}
        </div>
      </div>

      <label class="b-field">
        <span>Statická IPv4 (volitelné, prázdné = DHCP)</span>
        <input id="b-vm-ip" type="text" placeholder="např. 192.168.100.55" value="${this.vmDraft.staticIp}" />
      </label>

      <label class="toggle-row">
        <span><strong>Multi-NIC Router VM</strong> (NIC2 = izolovaný L2)</span>
        <input id="b-vm-router" type="checkbox" ${this.vmDraft.isRouter ? "checked" : ""} />
      </label>

      <div class="cli-box">
        <div class="cli-head">
          <span>Náhled CLI (${this.store.profile.shortName})</span>
          <button id="b-vm-copy" type="button" class="btn-mini">Kopírovat</button>
        </div>
        <pre class="cli-code" id="b-vm-cli">${cli.replace(/</g, "&lt;")}</pre>
      </div>

      ${atLimit ? `<div class="b-alert error">Dosažen limit 6 virtuálních strojů na jednom PC. Smaž některou VM v pravém panelu.</div>` : ""}

      <button id="b-vm-create" type="button" class="btn-primary btn-full" ${atLimit ? "disabled" : ""}>
        + Vytvořit VM ve 3D
      </button>
    `;

    const refreshCli = () => {
      const cliText = this.store.generateVmCliPreview({
        name: this.vmDraft.name || defaultName,
        os: this.vmDraft.os,
        mode: this.vmDraft.mode,
        staticIp: this.vmDraft.staticIp,
      });
      const pre = container.querySelector("#b-vm-cli");
      if (pre) pre.textContent = cliText;
    };

    container.querySelector("#b-vm-name")?.addEventListener("input", (e) => {
      this.vmDraft.name = e.target.value;
      refreshCli();
    });
    container.querySelector("#b-vm-os")?.addEventListener("change", (e) => {
      this.vmDraft.os = e.target.value;
      refreshCli();
    });
    container.querySelectorAll("[data-bvm-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.vmDraft.mode = btn.dataset.bvmMode;
        this._renderVmBuilder();
      });
    });
    container.querySelector("#b-vm-ip")?.addEventListener("input", (e) => {
      this.vmDraft.staticIp = e.target.value.trim();
      refreshCli();
    });
    container.querySelector("#b-vm-router")?.addEventListener("change", (e) => {
      this.vmDraft.isRouter = e.target.checked;
    });
    container.querySelector("#b-vm-copy")?.addEventListener("click", (e) => {
      this._copyWithFeedback(e.currentTarget, container.querySelector("#b-vm-cli").textContent);
    });
    container.querySelector("#b-vm-create")?.addEventListener("click", () => {
      const vm = this.store.addVm({
        name: this.vmDraft.name || defaultName,
        os: this.vmDraft.os,
        mode: this.vmDraft.mode,
        staticIp: this.vmDraft.staticIp,
        isRouter: this.vmDraft.isRouter,
      });
      if (vm) {
        this.vmDraft.name = "";
        this.vmDraft.staticIp = "";
        this.ctDraft.vmId = this.store.isLinuxVm(vm) ? vm.id : this.ctDraft.vmId;
        this.scene3d.tweenToPreset("overview", 550);
        if (window.innerWidth < 960) this.close();
      }
    });
  }

  _renderContainerBuilder() {
    const container = document.getElementById("builder-ct-panel");
    if (!container) return;

    const rt = CONTAINER_RUNTIMES[this.ctDraft.runtime] || CONTAINER_RUNTIMES.docker;
    if (!rt.modes.some((m) => m.id === this.ctDraft.netMode)) {
      this.ctDraft.netMode = rt.modes[0].id;
    }

    const noPortModes = new Set(["none", "macvlan", "vm-br0"]);
    const showPorts = !noPortModes.has(this.ctDraft.netMode);
    const isHostMode = this.ctDraft.netMode === "host";
    const validation = this.store.validateContainerConfig(this.ctDraft);
    const cli = this.store.generateContainerCliPreview(this.ctDraft);

    const vmOptions = this.store.vms
      .map((v) => {
        const isLin = this.store.isLinuxVm(v);
        const ctCount = this.store.getContainersForVm(v.id).length;
        return `<option value="${v.id}" ${v.id === this.ctDraft.vmId ? "selected" : ""}>${v.name} — ${v.os} (${ctCount}/4 CT)${isLin ? "" : " ⚠ Windows"}</option>`;
      })
      .join("");

    container.innerHTML = `
      <label class="b-field">
        <span>Mateřská VM (hostitel kontejneru)</span>
        <select id="b-ct-vm" ${this.store.vms.length === 0 ? "disabled" : ""}>
          ${vmOptions || `<option value="">Žádná VM</option>`}
        </select>
      </label>

      <div class="b-field">
        <span>Runtime (Layer 4)</span>
        <div class="rt-grid">
          ${Object.values(CONTAINER_RUNTIMES).map((r) => `
            <button type="button" class="rt-btn${this.ctDraft.runtime === r.id ? " active" : ""}" data-bct-rt="${r.id}" style="--rt-col:${r.color}">
              <span class="dot" style="background:${r.color}"></span>
              <span>${r.short}</span>
            </button>
          `).join("")}
        </div>
      </div>

      <div class="b-field">
        <span>Rychlá šablona (preset)</span>
        <div class="preset-row">
          ${rt.presets.map((p, i) => `
            <button type="button" class="preset-chip" data-bct-preset="${i}">${p.name} :${p.ctPort}</button>
          `).join("")}
        </div>
      </div>

      <div class="b-row-2">
        <label class="b-field">
          <span>Název kontejneru</span>
          <input id="b-ct-name" type="text" maxlength="18" value="${this.ctDraft.name}" />
        </label>
        <label class="b-field">
          <span>Image / Šablona</span>
          <input id="b-ct-image" type="text" value="${this.ctDraft.image}" />
        </label>
      </div>

      <label class="b-field">
        <span>Síťový režim (${rt.label})</span>
        <select id="b-ct-net">
          ${rt.modes.map((m) => `<option value="${m.id}" ${m.id === this.ctDraft.netMode ? "selected" : ""}>${m.label}</option>`).join("")}
        </select>
        <small class="b-hint">${(rt.modes.find((m) => m.id === this.ctDraft.netMode) || rt.modes[0]).desc}</small>
      </label>

      ${
        this.ctDraft.netMode === "pod"
          ? `<label class="b-field">
               <span>Název Podman Podu (sdílený localhost 127.0.0.1)</span>
               <input id="b-ct-pod" type="text" maxlength="18" placeholder="web-pod" value="${this.ctDraft.podName}" />
             </label>`
          : ""
      }

      ${
        showPorts
          ? `<div class="b-field">
               <div class="b-label-row">
                 <span>Mapování portů (${isHostMode ? "sdílený port VM" : "VM :port → CT :port"})</span>
                 <button id="b-ct-addport" type="button" class="btn-mini">+ Port</button>
               </div>
               <div class="port-list">
                 ${this.ctDraft.ports.map((p, idx) => `
                   <div class="port-row" data-port-idx="${idx}">
                     ${isHostMode ? `<span class="port-tag">VM</span>` : `<input type="number" min="1" max="65535" data-pf="vmPort" value="${p.vmPort ?? ""}" title="Port na mateřské VM" />`}
                     <span class="port-arrow">${isHostMode ? ":" : "→"}</span>
                     <input type="number" min="1" max="65535" data-pf="ctPort" value="${p.ctPort ?? ""}" title="Port uvnitř kontejneru" />
                     <select data-pf="proto">
                       <option value="TCP" ${p.proto === "TCP" ? "selected" : ""}>TCP</option>
                       <option value="UDP" ${p.proto === "UDP" ? "selected" : ""}>UDP</option>
                     </select>
                     ${this.ctDraft.ports.length > 1 ? `<button type="button" class="btn-icon-sm" data-del-port="${idx}" aria-label="Odebrat port">✕</button>` : `<span></span>`}
                   </div>
                 `).join("")}
               </div>
             </div>`
          : `<div class="b-hint-box">Režim <strong>${this.ctDraft.netMode}</strong> nepoužívá <code>-p</code> DNAT port mapping.</div>`
      }

      ${
        validation.errors.length > 0
          ? `<div class="b-alert error">
               ${validation.errors.map((e) => `<div>✕ ${e}</div>`).join("")}
               ${validation.suggestedPort ? `<button id="b-ct-fixport" type="button" class="btn-mini btn-accent" style="margin-top:6px">Použít volný port :${validation.suggestedPort}</button>` : ""}
             </div>`
          : ""
      }
      ${
        validation.warnings.length > 0
          ? `<div class="b-alert warn">${validation.warnings.map((w) => `<div>⚠ ${w}</div>`).join("")}</div>`
          : ""
      }

      <div class="cli-box">
        <div class="cli-head">
          <span>Náhled CLI (${rt.short})</span>
          <button id="b-ct-copy" type="button" class="btn-mini">Kopírovat</button>
        </div>
        <pre class="cli-code" id="b-ct-cli">${cli.replace(/</g, "&lt;")}</pre>
      </div>

      <button id="b-ct-create" type="button" class="btn-primary btn-full" ${!validation.ok ? "disabled" : ""}>
        + Vytvořit kontejner nad ${this.store.getVm(this.ctDraft.vmId)?.name || "VM"}
      </button>
    `;

    container.querySelector("#b-ct-vm")?.addEventListener("change", (e) => {
      this.ctDraft.vmId = e.target.value;
      this._renderContainerBuilder();
    });
    container.querySelectorAll("[data-bct-rt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextRt = btn.dataset.bctRt;
        this.ctDraft.runtime = nextRt;
        const nextMeta = CONTAINER_RUNTIMES[nextRt];
        this.ctDraft.netMode = nextMeta.modes[0].id;
        const p0 = nextMeta.presets[0];
        this.ctDraft.image = p0.image;
        this.ctDraft.ports = [{ vmPort: p0.vmPort + 1, ctPort: p0.ctPort, proto: p0.proto }];
        this._renderContainerBuilder();
      });
    });
    container.querySelectorAll("[data-bct-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = rt.presets[Number(btn.dataset.bctPreset)];
        this.ctDraft.name = p.name;
        this.ctDraft.image = p.image;
        this.ctDraft.ports = [{ vmPort: p.vmPort, ctPort: p.ctPort, proto: p.proto }];
        this._renderContainerBuilder();
      });
    });
    container.querySelector("#b-ct-name")?.addEventListener("input", (e) => {
      this.ctDraft.name = e.target.value;
      const pre = container.querySelector("#b-ct-cli");
      if (pre) pre.textContent = this.store.generateContainerCliPreview(this.ctDraft);
    });
    container.querySelector("#b-ct-image")?.addEventListener("input", (e) => {
      this.ctDraft.image = e.target.value;
      const pre = container.querySelector("#b-ct-cli");
      if (pre) pre.textContent = this.store.generateContainerCliPreview(this.ctDraft);
    });
    container.querySelector("#b-ct-net")?.addEventListener("change", (e) => {
      this.ctDraft.netMode = e.target.value;
      this._renderContainerBuilder();
    });
    container.querySelector("#b-ct-pod")?.addEventListener("input", (e) => {
      this.ctDraft.podName = e.target.value;
      const pre = container.querySelector("#b-ct-cli");
      if (pre) pre.textContent = this.store.generateContainerCliPreview(this.ctDraft);
    });
    container.querySelector("#b-ct-addport")?.addEventListener("click", () => {
      if (this.ctDraft.ports.length >= 4) return;
      this.ctDraft.ports.push({ vmPort: 8090 + this.ctDraft.ports.length, ctPort: 8080, proto: "TCP" });
      this._renderContainerBuilder();
    });
    container.querySelectorAll(".port-row").forEach((row) => {
      const idx = Number(row.dataset.portIdx);
      row.querySelectorAll("[data-pf]").forEach((el) => {
        el.addEventListener("change", () => {
          const field = el.dataset.pf;
          this.ctDraft.ports[idx][field] = field === "proto" ? el.value : Number(el.value);
          this._renderContainerBuilder();
        });
      });
      row.querySelector("[data-del-port]")?.addEventListener("click", () => {
        this.ctDraft.ports.splice(idx, 1);
        this._renderContainerBuilder();
      });
    });
    container.querySelector("#b-ct-fixport")?.addEventListener("click", () => {
      if (validation.suggestedPort && this.ctDraft.ports[0]) {
        if (isHostMode) this.ctDraft.ports[0].ctPort = validation.suggestedPort;
        else this.ctDraft.ports[0].vmPort = validation.suggestedPort;
        this._renderContainerBuilder();
      }
    });
    container.querySelector("#b-ct-copy")?.addEventListener("click", (e) => {
      this._copyWithFeedback(e.currentTarget, container.querySelector("#b-ct-cli").textContent);
    });
    container.querySelector("#b-ct-create")?.addEventListener("click", () => {
      const res = this.store.addContainer(this.ctDraft);
      if (res.ok) {
        this.ctDraft.name = `${rt.presets[0].name}-${this.store.nextCtIndex}`;
        this.scene3d.focusSelectedContainers(600);
        if (window.innerWidth < 960) this.close();
        else this._renderContainerBuilder();
      }
    });
  }
}
