/**
 * Non-destructive 3D Selection Highlight Manager
 * Lesson enforced from supermicro-proxmox-rack-3d audit:
 *  - NEVER overwrite base PBR albedo/color with flat chalky cyan!
 *  - Apply only a subtle additive emissive tint (<= 0.24) + clean glowing floor/base ring.
 */

import * as THREE from "three";

export class SelectionManager {
  constructor(scene) {
    this.scene = scene;
    this.originalState = new WeakMap();
    this.activeMeshes = [];

    // Subtle selection ring placed beneath the selected 3D entity
    const ringGeo = new THREE.RingGeometry(0.16, 0.195, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ring = new THREE.Mesh(ringGeo, ringMat);
    this.ring.visible = false;
    this.ring.renderOrder = 5;
    scene.add(this.ring);
  }

  clear() {
    for (const mesh of this.activeMeshes) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat || !this.originalState.has(mat)) continue;
        const orig = this.originalState.get(mat);
        if ("emissive" in mat) {
          mat.emissive.copy(orig.emissive);
          mat.emissiveIntensity = orig.emissiveIntensity;
        }
      }
    }
    this.activeMeshes = [];
    this.ring.visible = false;
  }

  highlightObject(rootObj, accentHex = 0x38bdf8) {
    this.clear();
    if (!rootObj) return;

    const meshes = [];
    rootObj.traverse((child) => {
      if (!child.isMesh) return;
      // Preserve live emissive OLED screens and glass transparency untouched
      if (child.name.includes("Screen") || child.name.includes("Label_Plate") || child.name.includes("Glass")) {
        return;
      }
      meshes.push(child);
    });

    for (const mesh of meshes) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat || !("emissive" in mat)) continue;
        if (!this.originalState.has(mat)) {
          this.originalState.set(mat, {
            emissive: mat.emissive.clone(),
            emissiveIntensity: mat.emissiveIntensity ?? 1,
          });
        }
        const orig = this.originalState.get(mat);
        // Only apply subtle additive tint if material is not already a bright LED
        if (orig.emissiveIntensity < 1.2) {
          mat.emissive.setHex(accentHex);
          mat.emissiveIntensity = 0.22;
        }
      }
    }
    this.activeMeshes = meshes;

    // Position glowing base selection ring neatly under object's world bounding box
    rootObj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rootObj);
    if (!box.isEmpty()) {
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      const radius = Math.max(0.18, Math.hypot(size.x, size.z) * 0.56);
      this.ring.position.set(center.x, Math.max(0.012, box.min.y - 0.015), center.z);
      this.ring.scale.set(radius / 0.18, 1, radius / 0.18);
      this.ring.material.color.setHex(accentHex);
      this.ring.visible = true;
    }
  }

  update(timeSec) {
    if (!this.ring.visible) return;
    this.ring.material.opacity = 0.58 + 0.24 * Math.sin(timeSec * 4.0);
  }
}
