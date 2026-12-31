/**
 * Entry point for Multi-Hypervisor & Container Networking 3D Simulator
 * Wires NetworkStore <-> VmwareScene3D <-> UiController <-> BuilderController
 * with mutual exclusion between left #builder-drawer and right #inspector on <1440px.
 */

import { NetworkStore } from "./state/networkStore.js";
import { VmwareScene3D } from "./scene/sceneBuilder.js";
import { UiController } from "./ui/uiController.js";
import { BuilderController } from "./ui/builderController.js";

const canvas = document.getElementById("scene-canvas");
const loadingOverlay = document.getElementById("loading-overlay");
const progressFill = document.getElementById("progress-fill");
const progressText = document.getElementById("progress-text");

const store = new NetworkStore();
let ui = null;
let builder = null;

const updateCameraOffset = () => {
  if (!scene3d) return;
  const w = window.innerWidth;
  if (w < 960) {
    scene3d.updateCameraViewportOffset(0);
    return;
  }
  const inspOpen = ui && !ui.inspector.classList.contains("collapsed");
  const buildOpen = builder && builder.isOpen();
  if (inspOpen && buildOpen) scene3d.updateCameraViewportOffset(0);
  else if (inspOpen) scene3d.updateCameraViewportOffset(356);
  else if (buildOpen) scene3d.updateCameraViewportOffset(-368);
  else scene3d.updateCameraViewportOffset(0);
};

const scene3d = new VmwareScene3D(canvas, store, {
  onEntityPicked: (type, id) => {
    // Open mobile bottom sheet automatically when tapping a 3D entity on phone
    if (window.innerWidth < 960 && ui) {
      builder?.close();
      ui.setInspectorOpen(true);
    }
  },
  onFrameLabels: (labels, camera, visible) => {
    if (ui) ui.updateStaticLabels(labels, camera, visible);
  },
});

builder = new BuilderController(store, scene3d, {
  onOpen: () => {
    if (window.innerWidth < 1440 && ui) {
      ui.inspector.classList.add("collapsed");
      ui.btnMobileSheet.classList.add("hidden-by-open");
    }
    updateCameraOffset();
  },
  onClose: () => {
    if (ui && ui.inspector.classList.contains("collapsed")) {
      ui.btnMobileSheet.classList.remove("hidden-by-open");
    }
    updateCameraOffset();
  },
});

ui = new UiController(store, scene3d, {
  builder,
  onInspectorToggle: (open) => {
    if (open && window.innerWidth < 1440) {
      builder.drawer.classList.add("collapsed");
    }
    updateCameraOffset();
  },
});

window.addEventListener("resize", updateCameraOffset);

store.subscribe((s, reason) => {
  scene3d.syncFromStore(reason);
  ui.renderAll();
  builder.render();
});

// Expose handle cleanly for automated verification / debugging
window.__vmLab = { store, scene3d, ui, builder };

scene3d
  .loadAllAssets((pct) => {
    progressFill.style.width = `${pct}%`;
    progressText.textContent = `${pct} %`;
  })
  .then(() => {
    loadingOverlay.classList.add("done");
    updateCameraOffset();
  })
  .catch((err) => {
    console.error("Failed to load 3D assets:", err);
    document.querySelector(".loader-title").textContent = "Nepodařilo se načíst 3D modely";
    progressText.textContent = "Zkontrolujte připojení nebo soubory v assets/models/";
  });
