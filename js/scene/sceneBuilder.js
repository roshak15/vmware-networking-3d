/**
 * Three.js 3D Scene Builder & Live Virtualization Manager
 *  - Layer 1 (Y=0): Openable Host PC + Physical LAN Router + LAN NAS + Internet + UTP cables
 *  - Layer 2 (Y=1.45): 5 live 3D vSwitches (VMnet0, VMnet8, VMnet1, VMnet2, LAN-Lab-A)
 *  - Layer 3 (Y=2.12..2.78): Dynamic VM1..VM6 spawning above Host PC with live OLED CanvasTextures
 *  - Live 3D Packet Animation with SRC-NAT / DNAT / DROP 3D badges & red firewall barriers
 *  - Non-destructive selection highlight & desktop sidebar camera viewOffset compensation
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { MODE_META } from "../state/networkStore.js";
import {
  createVmScreenTexture,
  updateVmScreenTexture,
  createVSwitchTexture,
  updateVSwitchTexture,
} from "./canvasTextures.js";
import { SelectionManager } from "./selection.js";

const ASSET_VER = "v=1";
const HOST_POS = new THREE.Vector3(-1.35, 0.0, 0.12);
const ROUTER_POS = new THREE.Vector3(1.28, 0.0, 0.14);
const NAS_POS = new THREE.Vector3(2.48, 0.0, 0.62);
const INET_POS = new THREE.Vector3(2.58, 0.42, -0.88);

export const CAMERA_PRESETS = {
  overview: { pos: [0.65, 2.75, 5.45], target: [0.32, 1.25, 0.05] },
  host:     { pos: [-1.15, 1.35, 2.45], target: [-1.35, 0.72, 0.12] },
  vswitches:{ pos: [-1.25, 2.35, 2.55], target: [-1.35, 1.55, 0.12] },
  vms:      { pos: [-1.25, 2.90, 3.15], target: [-1.35, 2.30, 0.10] },
  lan:      { pos: [1.95, 1.55, 2.75], target: [1.85, 0.35, 0.05] },
};

const VSWITCH_LAYOUT = [
  { id: "vmnet0",    pos: [-2.35, 1.46,  0.34] },
  { id: "vmnet8",    pos: [-1.35, 1.46,  0.34] },
  { id: "vmnet1",    pos: [-0.35, 1.46,  0.34] },
  { id: "vmnet2",    pos: [-1.85, 1.46, -0.30] },
  { id: "lan-lab-a", pos: [-0.85, 1.46, -0.30] },
];

function computeVmSlots(count) {
  const cx = HOST_POS.x;
  if (count <= 1) {
    return [{ x: cx, y: 2.24, z: 0.10, rotY: 0 }];
  }
  if (count === 2) {
    return [
      { x: cx - 0.56, y: 2.24, z: 0.14, rotY: 0.09 },
      { x: cx + 0.56, y: 2.24, z: 0.14, rotY: -0.09 },
    ];
  }
  if (count === 3) {
    return [
      { x: cx - 0.94, y: 2.24, z: 0.22, rotY: 0.14 },
      { x: cx,        y: 2.24, z: 0.06, rotY: 0.0 },
      { x: cx + 0.94, y: 2.24, z: 0.22, rotY: -0.14 },
    ];
  }
  // 4..6 VMs: 2 tiered amphitheater rows directly above Host PC (no occlusion!)
  const frontRow = [
    { x: cx - 0.94, y: 2.14, z: 0.48, rotY: 0.12 },
    { x: cx,        y: 2.14, z: 0.42, rotY: 0.0 },
    { x: cx + 0.94, y: 2.14, z: 0.48, rotY: -0.12 },
  ];
  const backCount = count - 3;
  const backXs =
    backCount === 1
      ? [cx]
      : backCount === 2
      ? [cx - 0.56, cx + 0.56]
      : [cx - 0.94, cx, cx + 0.94];
  const backRow = backXs.map((x, idx) => ({
    x,
    y: 2.80,
    z: -0.34,
    rotY: backCount === 1 ? 0 : idx === 0 ? 0.1 : idx === backCount - 1 ? -0.1 : 0,
  }));
  return [...frontRow, ...backRow];
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function makeSpriteBadge(text, borderColor = "#22c55e", bgColor = "rgba(11, 18, 32, 0.94)") {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(8, 12, 496, 72, 18);
  ctx.fill();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 5;
  ctx.stroke();

  ctx.fillStyle = "#f8fafc";
  ctx.font = "700 28px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const clipped = text.length > 34 ? `${text.slice(0, 33)}…` : text;
  ctx.fillText(clipped, 256, 48);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.55, 0.29, 1);
  sprite.renderOrder = 20;
  return sprite;
}

export class VmwareScene3D {
  constructor(canvas, store, callbacks = {}) {
    this.canvas = canvas;
    this.store = store;
    this.callbacks = callbacks;
    this.isMobile = window.innerWidth <= 900;
    this.sidebarOffsetPx = window.innerWidth >= 960 ? 356 : 0;

    this.templates = {};
    this.hostRoot = null;
    this.sidePanelMesh = null;
    this.eth0Anchor = null;
    this.routerRoot = null;
    this.nasRoot = null;
    this.inetRoot = null;

    this.vswitchEntries = new Map(); // vnetId -> { root, plateTex, ledMat, portAnchor, uplinkMesh }
    this.vmEntries = new Map();      // vmId -> { root, screenTex, ledMat, spawnT, targetPos, targetRotY, cables: [] }
    this.physicalCables = [];
    this.nodeWorldAnchors = new Map(); // routing key -> () => THREE.Vector3

    this.camTween = null;
    this.activePacketAnim = null;
    this.activeBadge = null;
    this.activeBarrier = null;
    this.labelsVisible = true;
    this.staticLabels = []; // 4 clean main anchor labels (Host PC, Router, NAS, Internet)

    this._initRendererAndScene();
    this._initLightsAndDesk();
    this.selection = new SelectionManager(this.scene);
    this._initInteraction();

    this.clock = new THREE.Clock();
    this._animate = this._animate.bind(this);
  }

  _initRendererAndScene() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(Math.min(dpr, this.isMobile ? 1.5 : 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.72;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.05, 60);
    const p0 = this._adjustedPreset(CAMERA_PRESETS.overview);
    this.camera.position.set(...p0.pos);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.set(...p0.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 1.25;
    this.controls.maxDistance = 12.5;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.autoRotateSpeed = 0.85;
    this.controls.update();

    this.updateCameraViewportOffset(this.sidebarOffsetPx);
  }

  _adjustedPreset(preset) {
    const isPortrait = window.innerWidth < window.innerHeight;
    if (!isPortrait) return preset;
    const target = new THREE.Vector3(...preset.target);
    const pos = new THREE.Vector3(...preset.pos);
    const offset = pos.clone().sub(target).multiplyScalar(1.38);
    const adj = target.clone().add(offset);
    return { pos: [adj.x, adj.y + 0.35, adj.z], target: preset.target };
  }

  /** Compensate optical center for open right desktop sidebar (prevents occlusion on 1280x800). */
  updateCameraViewportOffset(sidebarWidthPx = 0) {
    this.sidebarOffsetPx = window.innerWidth >= 960 ? sidebarWidthPx : 0;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (this.sidebarOffsetPx > 0) {
      // Shift view frustum slightly right so 3D subject sits centered in the visible left area!
      this.camera.setViewOffset(w, h, Math.round(this.sidebarOffsetPx * 0.46), 0, w, h);
    } else {
      this.camera.clearViewOffset();
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _initLightsAndDesk() {
    this.scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x111827, 0.58));

    const key = new THREE.DirectionalLight(0xfff7ed, 2.1);
    key.position.set(2.8, 6.2, 4.2);
    key.castShadow = true;
    const smSize = this.isMobile ? 1024 : 2048;
    key.shadow.mapSize.set(smSize, smSize);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 18;
    const ext = 4.6;
    key.shadow.camera.left = -ext;
    key.shadow.camera.right = ext;
    key.shadow.camera.top = ext;
    key.shadow.camera.bottom = -ext;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.012;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x7dd3fc, 1.25);
    rim.position.set(-4.0, 3.6, -3.5);
    this.scene.add(rim);

    const fill = new THREE.DirectionalLight(0xe0f2fe, 0.65);
    fill.position.set(-2.5, 2.0, 4.0);
    this.scene.add(fill);

    // Dark matte studio lab desk + subtle zone floor markings
    const deskGeo = new THREE.CylinderGeometry(4.9, 5.05, 0.08, 64);
    const deskMat = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.78, metalness: 0.14 });
    const desk = new THREE.Mesh(deskGeo, deskMat);
    desk.position.set(0.55, -0.04, 0.0);
    desk.receiveShadow = true;
    this.scene.add(desk);

    const grid = new THREE.GridHelper(8.4, 24, 0x1e293b, 0x131d2e);
    grid.position.set(0.55, 0.002, 0.0);
    grid.material.transparent = true;
    grid.material.opacity = 0.55;
    this.scene.add(grid);

    // Zone A floor outline (Host PC & Virtualization)
    this._addZonePlate(HOST_POS.x, 0.004, HOST_POS.z, 2.7, 1.55, 0x38bdf8, "HOST PC & VMWARE WORKSTATION");
    // Zone B floor outline (Physical LAN)
    this._addZonePlate(1.88, 0.004, 0.35, 2.25, 1.45, 0x22c55e, "FYZICKÁ LAN (192.168.1.0/24)");

    // Layer 2 translucent Virtual Network Bus Deck floating directly above Host PC
    const deckGeo = new THREE.BoxGeometry(2.65, 0.032, 1.15);
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x162236,
      roughness: 0.25,
      metalness: 0.4,
      transparent: true,
      opacity: 0.68,
    });
    const vDeck = new THREE.Mesh(deckGeo, deckMat);
    vDeck.position.set(HOST_POS.x, 1.435, 0.02);
    vDeck.receiveShadow = true;
    this.scene.add(vDeck);

    // Subtle glowing edge frame around vSwitch deck
    const edges = new THREE.EdgesGeometry(deckGeo);
    const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 }));
    line.position.copy(vDeck.position);
    this.scene.add(line);

    // 4 slender vertical riser pillars visually anchoring Layer 2 deck onto Host PC top
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.35, transparent: true, opacity: 0.5 });
    for (const dx of [-0.42, 0.42]) {
      for (const dz of [-0.20, 0.20]) {
        const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.38, 10), pillarMat);
        pil.position.set(HOST_POS.x + dx, 1.24, HOST_POS.z + dz);
        this.scene.add(pil);
      }
    }
  }

  _addZonePlate(x, y, z, w, d, colorHex, label) {
    const planeGeo = new THREE.PlaneGeometry(w, d);
    planeGeo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.045,
      depthWrite: false,
    });
    const m = new THREE.Mesh(planeGeo, mat);
    m.position.set(x, y, z);
    this.scene.add(m);

    const border = new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 0.002, d));
    const bLine = new THREE.LineSegments(border, new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.32 }));
    bLine.position.set(x, y + 0.001, z);
    this.scene.add(bLine);
  }

  async loadAllAssets(onProgress) {
    const loader = new GLTFLoader();
    const manifest = [
      ["host_pc",   `./assets/models/vmware_host_pc.glb?${ASSET_VER}`],
      ["vm_node",   `./assets/models/vmware_vm_node.glb?${ASSET_VER}`],
      ["vswitch",   `./assets/models/vmware_vswitch_unit.glb?${ASSET_VER}`],
      ["router",    `./assets/models/lan_router.glb?${ASSET_VER}`],
      ["nas",       `./assets/models/lan_nas.glb?${ASSET_VER}`],
      ["internet",  `./assets/models/internet_node.glb?${ASSET_VER}`],
      ["rj45_plug", `./assets/models/rj45_plug.glb?${ASSET_VER}`],
    ];

    let done = 0;
    for (const [key, url] of manifest) {
      const gltf = await loader.loadAsync(url);
      this._sanitizeMaterials(gltf.scene);
      this.templates[key] = gltf.scene;
      done++;
      if (onProgress) onProgress(Math.round((done / manifest.length) * 100), key);
    }

    this._buildPhysicalLayer();
    this._buildVSwitchLayer();
    this.syncFromStore("initial");
    requestAnimationFrame(this._animate);
  }

  _sanitizeMaterials(root) {
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      let isGlass = false;
      mats.forEach((m) => {
        if (!m) return;
        if (m.map) m.map.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
        if (m.name === "Mat_SidePanel_Glass" || (m.transparent && m.opacity < 0.85)) {
          isGlass = true;
          m.transmission = 0;
          m.transparent = true;
          m.opacity = m.name === "Mat_SidePanel_Glass" ? 0.24 : m.opacity;
          m.depthWrite = false;
          m.needsUpdate = true;
        }
      });
      obj.castShadow = !isGlass;
      obj.receiveShadow = !isGlass;
      if (isGlass) obj.renderOrder = 3;
    });
  }

  _buildPhysicalLayer() {
    // 1. Hero Host Workstation PC (scale 2.18 -> ~0.96m x 0.50m x 1.01m)
    this.hostRoot = this.templates.host_pc.clone(true);
    this.hostRoot.position.copy(HOST_POS);
    this.hostRoot.scale.setScalar(2.18);
    this._tagClickable(this.hostRoot, "host", "host_pc");
    this.scene.add(this.hostRoot);

    this.sidePanelMesh = this.hostRoot.getObjectByName("SidePanel_Glass");
    this.eth0Anchor = this.hostRoot.getObjectByName("Anchor_Eth0_RJ45");
    if (this.sidePanelMesh) {
      this.sidePanelBaseZ = this.sidePanelMesh.position.z;
    }

    // 2. Physical LAN Router (TP-Link TL-WR841N, scale 4.4 -> crisp desktop proportion)
    this.routerRoot = this.templates.router.clone(true);
    this.routerRoot.position.copy(ROUTER_POS);
    this.routerRoot.scale.setScalar(4.4);
    this.routerRoot.rotation.y = -0.22;
    this._tagClickable(this.routerRoot, "router", "router");
    this.scene.add(this.routerRoot);

    // 3. Physical LAN Peer / NAS
    this.nasRoot = this.templates.nas.clone(true);
    this.nasRoot.position.copy(NAS_POS);
    this.nasRoot.scale.setScalar(4.0);
    this.nasRoot.rotation.y = -0.35;
    this._tagClickable(this.nasRoot, "nas", "nas");
    this.scene.add(this.nasRoot);

    // 4. Internet / WAN Cloud Node
    this.inetRoot = this.templates.internet.clone(true);
    this.inetRoot.position.copy(INET_POS);
    this.inetRoot.scale.setScalar(4.0);
    this.inetRoot.rotation.y = -0.25;
    this._tagClickable(this.inetRoot, "internet", "internet");
    this.scene.add(this.inetRoot);

    // Register routing anchors for physical nodes
    this.hostRoot.updateMatrixWorld(true);
    this.nodeWorldAnchors.set("host:os", () => new THREE.Vector3(HOST_POS.x, 1.04, HOST_POS.z));
    this.nodeWorldAnchors.set("host:eth0", () => {
      if (this.eth0Anchor) {
        const v = new THREE.Vector3();
        this.eth0Anchor.getWorldPosition(v);
        return v;
      }
      return new THREE.Vector3(HOST_POS.x + 0.49, 0.34, HOST_POS.z);
    });
    this.nodeWorldAnchors.set("router", () => new THREE.Vector3(ROUTER_POS.x, 0.14, ROUTER_POS.z - 0.16));
    this.nodeWorldAnchors.set("nas", () => new THREE.Vector3(NAS_POS.x, 0.16, NAS_POS.z - 0.14));
    this.nodeWorldAnchors.set("internet", () => new THREE.Vector3(INET_POS.x, INET_POS.y + 0.35, INET_POS.z));

    this._rebuildPhysicalCables();

    // Register 4 crisp top-level floating CSS label anchors
    this.staticLabels = [
      { id: "lbl-host",   title: "Host PC • eth0 (192.168.1.10)",   pos: new THREE.Vector3(HOST_POS.x, 0.08, HOST_POS.z + 0.56), accent: "#38bdf8", entity: { type: "host", id: "host_pc" } },
      { id: "lbl-router", title: "LAN Router (192.168.1.1)",        pos: new THREE.Vector3(ROUTER_POS.x, 0.92, ROUTER_POS.z), accent: "#38bdf8", entity: { type: "router", id: "router" } },
      { id: "lbl-nas",    title: "LAN Peer / NAS (192.168.1.50)",   pos: new THREE.Vector3(NAS_POS.x, 0.72, NAS_POS.z), accent: "#22c55e", entity: { type: "nas", id: "nas" } },
      { id: "lbl-inet",   title: "Internet / WAN (8.8.8.8)",        pos: new THREE.Vector3(INET_POS.x, INET_POS.y + 0.95, INET_POS.z), accent: "#f59e0b", entity: { type: "internet", id: "internet" } },
    ];
  }

  _rebuildPhysicalCables() {
    for (const c of this.physicalCables) {
      this.scene.remove(c);
      c.geometry?.dispose();
    }
    this.physicalCables = [];

    const pEth0 = this.nodeWorldAnchors.get("host:eth0")();
    const pRouter = this.nodeWorldAnchors.get("router")();
    const pNas = this.nodeWorldAnchors.get("nas")();
    const pInet = new THREE.Vector3(INET_POS.x, INET_POS.y + 0.08, INET_POS.z + 0.16);

    // 1. Host eth0 <-> Physical Router LAN1 (turns red/dashed-dim if physicalLinkUp=false!)
    const ethColor = this.store.physicalLinkUp ? 0x38bdf8 : 0xef4444;
    const ethMid = new THREE.Vector3((pEth0.x + pRouter.x) * 0.5, 0.06, (pEth0.z + pRouter.z) * 0.5 + 0.18);
    this._addCable([pEth0, new THREE.Vector3(pEth0.x + 0.18, pEth0.y - 0.08, pEth0.z + 0.06), ethMid, pRouter], ethColor, 0.017, this.physicalCables, this.store.physicalLinkUp ? 0.95 : 0.35);

    // 2. Physical Router LAN2 <-> Physical LAN NAS
    const nasMid = new THREE.Vector3((pRouter.x + pNas.x) * 0.5, 0.05, (pRouter.z + pNas.z) * 0.5 + 0.15);
    this._addCable([pRouter, nasMid, pNas], 0x22c55e, 0.016, this.physicalCables);

    // 3. Physical Router WAN <-> Internet Node
    const wanMid = new THREE.Vector3((pRouter.x + pInet.x) * 0.5, 0.18, (pRouter.z + pInet.z) * 0.5 - 0.18);
    this._addCable([pRouter, wanMid, pInet], 0xf59e0b, 0.018, this.physicalCables);
  }

  _buildVSwitchLayer() {
    for (const def of VSWITCH_LAYOUT) {
      const vnet = this.store.vnets[def.id];
      const sw = this.templates.vswitch.clone(true);
      sw.position.set(...def.pos);
      sw.scale.setScalar(2.65);

      // Unique materials per vSwitch instance so each has its own CanvasTexture & LED color
      const plateTex = createVSwitchTexture(vnet, 0);
      let ledMat = null;
      sw.traverse((child) => {
        if (!child.isMesh) return;
        child.material = child.material.clone();
        if (child.name === "VSwitch_Label_Plate") {
          child.material.map = plateTex;
          child.material.emissiveMap = plateTex;
          child.material.emissive = new THREE.Color(0xffffff);
          child.material.emissiveIntensity = 0.42;
          child.material.needsUpdate = true;
        } else if (child.name === "VSwitch_Status_Bar") {
          child.material.color.setHex(vnet.colorHex);
          child.material.emissive = new THREE.Color(vnet.colorHex);
          child.material.emissiveIntensity = 2.4;
          ledMat = child.material;
        }
      });

      this._tagClickable(sw, "vswitch", def.id);
      this.scene.add(sw);

      const anchorTop = new THREE.Vector3(def.pos[0], def.pos[1] + 0.11, def.pos[2]);
      const anchorBot = new THREE.Vector3(def.pos[0], def.pos[1] - 0.01, def.pos[2]);
      this.nodeWorldAnchors.set(`vswitch:${def.id}`, () => anchorTop.clone());

      this.vswitchEntries.set(def.id, {
        root: sw,
        plateTex,
        ledMat,
        anchorTop,
        anchorBot,
        uplinkMesh: null,
      });
    }
    this._rebuildVSwitchUplinks();
  }

  _rebuildVSwitchUplinks() {
    const pHostOs = this.nodeWorldAnchors.get("host:os")();
    const pEth0 = this.nodeWorldAnchors.get("host:eth0")();

    for (const [vnetId, entry] of this.vswitchEntries.entries()) {
      if (entry.uplinkMesh) {
        this.scene.remove(entry.uplinkMesh);
        entry.uplinkMesh.geometry?.dispose();
        entry.uplinkMesh = null;
      }
      const vnet = this.store.vnets[vnetId];
      // Show physical/host uplink cables faithfully per VMware docs!
      if (vnetId === "vmnet0") {
        // Bridged connects directly to Host pNIC eth0!
        const p1 = entry.anchorBot;
        const p2 = new THREE.Vector3(HOST_POS.x + 0.35, 1.15, HOST_POS.z + 0.25);
        const p3 = new THREE.Vector3(pEth0.x + 0.05, 0.72, pEth0.z + 0.12);
        entry.uplinkMesh = this._addCable([p1, p2, p3, pEth0], vnet.colorHex, 0.014, null, 0.85);
      } else if (vnetId === "vmnet8") {
        // NAT connects to Host TCP/IP & NAT Service (and routes out eth0)
        const p1 = entry.anchorBot;
        const p2 = new THREE.Vector3(HOST_POS.x, 1.24, HOST_POS.z + 0.12);
        entry.uplinkMesh = this._addCable([p1, p2, pHostOs], vnet.colorHex, 0.015, null, 0.90);
      } else if ((vnetId === "vmnet1" || vnetId === "vmnet2") && vnet.hostAdapter) {
        // Host-Only / Custom connects to Host OS ONLY when "Connect a host virtual adapter" is ON!
        const p1 = entry.anchorBot;
        const p2 = new THREE.Vector3((p1.x + pHostOs.x) * 0.5, 1.24, (p1.z + pHostOs.z) * 0.5);
        entry.uplinkMesh = this._addCable([p1, p2, pHostOs], vnet.colorHex, 0.012, null, 0.75);
      }
      // Note: LAN-Lab-A intentionally has ZERO uplink cable to Host OS — pure L2 isolation!
    }
  }

  _addCable(points, colorHex, radius = 0.014, list = null, opacity = 0.92) {
    const curve = new THREE.CatmullRomCurve3(points);
    const geo = new THREE.TubeGeometry(curve, 24, radius, 8, false);
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: new THREE.Color(colorHex),
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.2,
      transparent: opacity < 0.99,
      opacity,
    });
    const mesh = new THREE.Mesh(geo, mat);
    this.scene.add(mesh);
    if (list) list.push(mesh);
    return mesh;
  }

  _tagClickable(root, type, id) {
    root.traverse((obj) => {
      if (obj.isMesh) {
        obj.userData.entityType = type;
        obj.userData.entityId = id;
      }
    });
  }

  /** Synchronize dynamic VM1..VM6 nodes, OLED screens, cables, vSwitch plates, and selection from NetworkStore. */
  syncFromStore(reason = "update") {
    const vms = this.store.vms;
    const slots = computeVmSlots(vms.length);
    const activeIds = new Set(vms.map((v) => v.id));

    // 1. Remove deleted VMs cleanly (dispose textures & cables)
    for (const [vmId, entry] of Array.from(this.vmEntries.entries())) {
      if (!activeIds.has(vmId)) {
        this._disposeVmEntry(entry);
        this.vmEntries.delete(vmId);
        this.nodeWorldAnchors.delete(`vm:${vmId}`);
      }
    }

    // 2. Spawn new VMs or update existing ones
    vms.forEach((vm, idx) => {
      const slot = slots[idx];
      let entry = this.vmEntries.get(vm.id);
      const meta = MODE_META[vm.nic1.mode] || MODE_META.nat;

      if (!entry) {
        const node = this.templates.vm_node.clone(true);
        node.scale.setScalar(0.1);
        node.position.set(HOST_POS.x, 1.55, HOST_POS.z);

        const screenTex = createVmScreenTexture(vm);
        let ledMat = null;
        node.traverse((child) => {
          if (!child.isMesh) return;
          child.material = child.material.clone();
          if (child.name === "VM_Screen") {
            child.material.map = screenTex;
            child.material.emissiveMap = screenTex;
            child.material.emissive = new THREE.Color(0xffffff);
            child.material.emissiveIntensity = 0.62;
            child.material.needsUpdate = true;
          } else if (child.name === "VM_Status_Bar") {
            child.material.color.setHex(meta.colorHex);
            child.material.emissive = new THREE.Color(meta.colorHex);
            child.material.emissiveIntensity = 2.4;
            ledMat = child.material;
          }
        });

        this._tagClickable(node, "vm", vm.id);
        this.scene.add(node);

        entry = {
          root: node,
          screenTex,
          ledMat,
          spawnT: 0,
          targetPos: new THREE.Vector3(slot.x, slot.y, slot.z),
          targetRotY: slot.rotY,
          cables: [],
        };
        this.vmEntries.set(vm.id, entry);
        this.nodeWorldAnchors.set(`vm:${vm.id}`, () => entry.targetPos.clone().add(new THREE.Vector3(0, 0.24, 0)));
      } else {
        entry.targetPos.set(slot.x, slot.y, slot.z);
        entry.targetRotY = slot.rotY;
        updateVmScreenTexture(entry.screenTex, vm);
        if (entry.ledMat) {
          entry.ledMat.color.setHex(meta.colorHex);
          entry.ledMat.emissive.setHex(meta.colorHex);
        }
      }

      // Rebuild VM -> vSwitch cable(s) cleanly with dispose()
      this._rebuildVmCables(vm, entry);
    });

    // 3. Update vSwitch live CanvasTextures (connected VM count + DHCP/Host/PF flags)
    for (const [vnetId, entry] of this.vswitchEntries.entries()) {
      const vn = this.store.vnets[vnetId];
      const count = vms.filter(
        (v) => (v.nic1.connected && v.nic1.vnetId === vnetId) || (v.nic2?.connected && v.nic2.vnetId === vnetId)
      ).length;
      updateVSwitchTexture(entry.plateTex, vn, count);
    }

    if (reason === "vnet-updated" || reason === "vnet-reset" || reason === "initial") {
      this._rebuildVSwitchUplinks();
    }
    if (reason === "physical-link-toggled") {
      this._rebuildPhysicalCables();
    }

    // 4. Refresh non-destructive selection highlight
    this._applySelectionHighlight();
  }

  _rebuildVmCables(vm, entry) {
    for (const c of entry.cables) {
      this.scene.remove(c);
      c.geometry?.dispose();
    }
    entry.cables = [];

    const attachNicCable = (nic, xOffset = 0) => {
      if (!nic || !nic.connected || !nic.vnetId) return;
      const swEntry = this.vswitchEntries.get(nic.vnetId);
      if (!swEntry) return;
      const meta = MODE_META[nic.mode] || MODE_META.nat;

      const pStart = new THREE.Vector3(entry.targetPos.x + xOffset, entry.targetPos.y + 0.02, entry.targetPos.z);
      const pEnd = swEntry.anchorTop.clone();
      const mid1 = new THREE.Vector3(pStart.x, pStart.y - 0.28, pStart.z);
      const mid2 = new THREE.Vector3(pEnd.x, pEnd.y + 0.26, pEnd.z);
      const mesh = this._addCable([pStart, mid1, mid2, pEnd], meta.colorHex, 0.013, null, 0.90);
      entry.cables.push(mesh);
    };

    attachNicCable(vm.nic1, vm.nic2 ? -0.08 : 0);
    if (vm.nic2) {
      attachNicCable(vm.nic2, +0.08);
    }
  }

  _disposeVmEntry(entry) {
    this.scene.remove(entry.root);
    entry.screenTex?.dispose();
    for (const c of entry.cables) {
      this.scene.remove(c);
      c.geometry?.dispose();
    }
  }

  _applySelectionHighlight() {
    const sel = this.store.selectedEntity;
    if (!sel) {
      this.selection.clear();
      return;
    }
    if (sel.type === "vm") {
      const vm = this.store.getVm(sel.id);
      const entry = this.vmEntries.get(sel.id);
      const colorHex = vm ? (MODE_META[vm.nic1.mode]?.colorHex ?? 0x38bdf8) : 0x38bdf8;
      this.selection.highlightObject(entry?.root, colorHex);
    } else if (sel.type === "vswitch") {
      const entry = this.vswitchEntries.get(sel.id);
      const colorHex = this.store.vnets[sel.id]?.colorHex ?? 0x38bdf8;
      this.selection.highlightObject(entry?.root, colorHex);
    } else if (sel.type === "host") {
      this.selection.highlightObject(this.hostRoot, 0x38bdf8);
    } else if (sel.type === "router") {
      this.selection.highlightObject(this.routerRoot, 0x38bdf8);
    } else if (sel.type === "nas") {
      this.selection.highlightObject(this.nasRoot, 0x22c55e);
    } else if (sel.type === "internet") {
      this.selection.highlightObject(this.inetRoot, 0xf59e0b);
    }
  }

  /** Animate a simulated packet hop-by-hop through the 3D topology with SRC-NAT / DROP visual feedback. */
  playPacketAnimation(simResult, onHopChange) {
    this._clearPacketVisuals();
    if (!simResult || !simResult.hops || simResult.hops.length === 0) return;

    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.068, 18, 18),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.115, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.35, depthWrite: false })
    );
    sphere.add(halo);
    this.scene.add(sphere);

    this.activePacketAnim = {
      simResult,
      sphere,
      halo,
      hopIndex: 0,
      hopT: 0,
      hopDuration: 0.85,
      linger: 0,
      onHopChange,
      badgeShownForHop: -1,
    };
    if (onHopChange) onHopChange(0, simResult.hops[0]);
  }

  _clearPacketVisuals() {
    if (this.activePacketAnim) {
      this.scene.remove(this.activePacketAnim.sphere);
      this.activePacketAnim.sphere.geometry.dispose();
      this.activePacketAnim = null;
    }
    if (this.activeBadge) {
      this.scene.remove(this.activeBadge);
      this.activeBadge.material.map?.dispose();
      this.activeBadge.material.dispose();
      this.activeBadge = null;
    }
    if (this.activeBarrier) {
      this.scene.remove(this.activeBarrier);
      this.activeBarrier.geometry.dispose();
      this.activeBarrier = null;
    }
  }

  _showFloatingBadge(pos, text, color) {
    if (this.activeBadge) {
      this.scene.remove(this.activeBadge);
      this.activeBadge.material.map?.dispose();
      this.activeBadge.material.dispose();
    }
    this.activeBadge = makeSpriteBadge(text, color);
    this.activeBadge.position.copy(pos).add(new THREE.Vector3(0, 0.36, 0));
    this.scene.add(this.activeBadge);
  }

  _showDropBarrier(pos) {
    if (this.activeBarrier) {
      this.scene.remove(this.activeBarrier);
      this.activeBarrier.geometry.dispose();
    }
    const geo = new THREE.OctahedronGeometry(0.24, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      wireframe: true,
      transparent: true,
      opacity: 0.85,
    });
    this.activeBarrier = new THREE.Mesh(geo, mat);
    this.activeBarrier.position.copy(pos);
    this.scene.add(this.activeBarrier);
  }

  tweenToPreset(presetName, durationMs = 680) {
    const raw = CAMERA_PRESETS[presetName];
    if (!raw) return;
    const p = this._adjustedPreset(raw);
    this.camTween = {
      startPos: this.camera.position.clone(),
      endPos: new THREE.Vector3(...p.pos),
      startTarget: this.controls.target.clone(),
      endTarget: new THREE.Vector3(...p.target),
      startTime: performance.now(),
      duration: durationMs,
    };
  }

  setAutoRotate(enabled) {
    this.controls.autoRotate = Boolean(enabled);
  }

  setLabelsVisible(visible) {
    this.labelsVisible = Boolean(visible);
  }

  _initInteraction() {
    const raycaster = new THREE.Raycaster();
    const down = { x: 0, y: 0 };

    this.canvas.addEventListener("pointerdown", (e) => {
      down.x = e.clientX;
      down.y = e.clientY;
      this.camTween = null;
    });

    this.canvas.addEventListener("pointerup", (e) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      const rect = this.canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, this.camera);
      const hits = raycaster.intersectObjects(this.scene.children, true);
      const hit = hits.find((h) => h.object.visible && h.object.userData.entityType);
      if (hit) {
        this.store.selectEntity(hit.object.userData.entityType, hit.object.userData.entityId);
        if (this.callbacks.onEntityPicked) {
          this.callbacks.onEntityPicked(hit.object.userData.entityType, hit.object.userData.entityId);
        }
      }
    });

    this.canvas.addEventListener("dblclick", () => {
      this.tweenToPreset("overview");
    });

    window.addEventListener("resize", () => {
      this.isMobile = window.innerWidth <= 900;
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.updateCameraViewportOffset(this.sidebarOffsetPx);
    });
  }

  _animate() {
    requestAnimationFrame(this._animate);
    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;

    // 1. Animate Host PC glass side panel open / close
    if (this.sidePanelMesh && this.sidePanelBaseZ !== undefined) {
      const targetZ = this.store.sidePanelOpen ? this.sidePanelBaseZ + 0.16 : this.sidePanelBaseZ;
      this.sidePanelMesh.position.z = THREE.MathUtils.lerp(this.sidePanelMesh.position.z, targetZ, Math.min(1, dt * 8));
      const glassMat = this.sidePanelMesh.material;
      if (glassMat && glassMat.transparent) {
        const targetOp = this.store.sidePanelOpen ? 0.12 : 0.28;
        glassMat.opacity = THREE.MathUtils.lerp(glassMat.opacity, targetOp, Math.min(1, dt * 8));
      }
    }

    // 2. Animate dynamic VM1..VM6 spawn & smooth slot repositioning + subtle idle float
    for (const [vmId, entry] of this.vmEntries.entries()) {
      if (entry.spawnT < 1) {
        entry.spawnT = Math.min(1, entry.spawnT + dt / 0.48);
        const k = easeOutBack(entry.spawnT);
        const sc = THREE.MathUtils.lerp(0.15, 2.25, k);
        entry.root.scale.setScalar(sc);
      } else {
        entry.root.scale.setScalar(2.25);
      }
      const bob = Math.sin(elapsed * 2.0 + entry.targetPos.x * 2.0) * 0.014;
      entry.root.position.x = THREE.MathUtils.lerp(entry.root.position.x, entry.targetPos.x, Math.min(1, dt * 8));
      entry.root.position.y = THREE.MathUtils.lerp(entry.root.position.y, entry.targetPos.y + bob, Math.min(1, dt * 8));
      entry.root.position.z = THREE.MathUtils.lerp(entry.root.position.z, entry.targetPos.z, Math.min(1, dt * 8));
      entry.root.rotation.y = THREE.MathUtils.lerp(entry.root.rotation.y, entry.targetRotY, Math.min(1, dt * 8));
    }

    // 3. Animate 3D test packet hop-by-hop
    if (this.activePacketAnim) {
      const anim = this.activePacketAnim;
      const hops = anim.simResult.hops;
      const h = hops[anim.hopIndex];
      const getPt = (key) => this.nodeWorldAnchors.get(key)?.() || new THREE.Vector3(0, 1, 0);
      const pA = getPt(h.from);
      const pB = getPt(h.to);

      if (anim.hopT < 1) {
        anim.hopT = Math.min(1, anim.hopT + dt / anim.hopDuration);
        const col = new THREE.Color(h.color || "#38bdf8");
        anim.sphere.material.color.copy(col);
        anim.halo.material.color.copy(col);

        const pos = new THREE.Vector3().lerpVectors(pA, pB, anim.hopT);
        pos.y += Math.sin(anim.hopT * Math.PI) * 0.16;
        anim.sphere.position.copy(pos);

        if (h.badge && anim.hopT > 0.55 && anim.badgeShownForHop !== anim.hopIndex) {
          anim.badgeShownForHop = anim.hopIndex;
          this._showFloatingBadge(pB, h.badge, h.blocked ? "#ef4444" : h.color);
          if (h.blocked) this._showDropBarrier(pB);
        }
      } else {
        if (anim.hopIndex < hops.length - 1) {
          anim.hopIndex++;
          anim.hopT = 0;
          if (anim.onHopChange) anim.onHopChange(anim.hopIndex, hops[anim.hopIndex]);
        } else {
          anim.linger += dt;
          if (anim.linger > 3.2) {
            this._clearPacketVisuals();
          }
        }
      }
    }

    if (this.activeBarrier) {
      this.activeBarrier.rotation.y += dt * 1.8;
    }

    // 4. Smooth camera preset tween
    if (this.camTween) {
      const t = Math.min(1, (performance.now() - this.camTween.startTime) / this.camTween.duration);
      const k = easeOutCubic(t);
      this.camera.position.lerpVectors(this.camTween.startPos, this.camTween.endPos, k);
      this.controls.target.lerpVectors(this.camTween.startTarget, this.camTween.endTarget, k);
      if (t >= 1) this.camTween = null;
    }

    this.selection.update(elapsed);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    if (this.callbacks.onFrameLabels) {
      this.callbacks.onFrameLabels(this.staticLabels, this.camera, this.labelsVisible);
    }
  }
}
