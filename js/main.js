/**
 * Entry point for VMware Workstation Pro — 3D Virtual Networking Simulator
 */

import { NetworkStore } from "./state/networkStore.js";
import { VmwareScene3D } from "./scene/sceneBuilder.js";
import { UiController } from "./ui/uiController.js";

const canvas = document.getElementById("scene-canvas");
const loadingOverlay = document.getElementById("loading-overlay");
const progressFill = document.getElementById("progress-fill");
const progressText = document.getElementById("progress-text");

const store = new NetworkStore();
let ui = null;

const scene3d = new VmwareScene3D(canvas, store, {
  onEntityPicked: (type, id) => {
    // Open mobile bottom sheet automatically when tapping a VM or vSwitch on phone
    if (window.innerWidth < 960 && ui) {
      ui.inspector.classList.remove("collapsed");
      ui.btnMobileSheet.classList.add("hidden-by-open");
    }
  },
  onFrameLabels: (labels, camera, visible) => {
    if (ui) ui.updateStaticLabels(labels, camera, visible);
  },
});

ui = new UiController(store, scene3d);

store.subscribe((s, reason) => {
  scene3d.syncFromStore(reason);
  ui.renderAll();
});

scene3d
  .loadAllAssets((pct) => {
    progressFill.style.width = `${pct}%`;
    progressText.textContent = `${pct} %`;
  })
  .then(() => {
    loadingOverlay.classList.add("done");
  })
  .catch((err) => {
    console.error("Failed to load VMware 3D assets:", err);
    document.querySelector(".loader-title").textContent = "Nepodařilo se načíst 3D modely";
    progressText.textContent = "Zkontrolujte připojení nebo soubory v assets/models/";
  });
