/**
 * DarsVoice v2.6.2 — Real Sculpted Three.js / WebGL Three-Device Studio Scene.
 *
 * Physical geometry (all beveled extruded unibodies — zero flat CSS cards):
 *   1. Laptop: CNC aluminum chassis, recessed keyboard well, 72 instanced keys,
 *      precision glass trackpad, speaker grilles, hinge barrel, 106° lid, bezel.
 *   2. Tablet: Chamfered aluminum slab, polished rim highlight, side buttons,
 *      glass front bezel, centered camera lens.
 *   3. Smartphone: Sculpted titanium body, antenna inlays, extruded side buttons,
 *      Dynamic Island cutout, front camera, bottom home indicator.
 *
 * Visual hygiene:
 *   - Non-focused secondary screens render quiet dark DarsVoice Studio UI via
 *     procedural CanvasTextures (ZERO scholar photos, ZERO duplicate video).
 *   - Focused foreground screen presents a clean recessed dark obsidian display
 *     cavity pixel-aligned with the single local looping montage <video> plane.
 *   - Procedural PMREM studio softbox environment + ACESFilmic tone mapping.
 */

import {
  CSS_SCALE_PX_PER_UNIT,
  DEVICE_KEYS,
  HERO_FOV_DEG,
  computeCameraPose,
  computeCss3dMatrix,
  computeDevicePose,
  computeVideoHandoff,
} from './hero-3d-math.js';

export const SCREEN_SPECS = {
  laptop: { worldW: 2.96, worldH: 1.85, cssW: Math.round(2.96 * CSS_SCALE_PX_PER_UNIT), cssH: Math.round(1.85 * CSS_SCALE_PX_PER_UNIT), radiusPx: 9 },
  tablet: { worldW: 2.28, worldH: 1.5, cssW: Math.round(2.28 * CSS_SCALE_PX_PER_UNIT), cssH: Math.round(1.5 * CSS_SCALE_PX_PER_UNIT), radiusPx: 20 },
  phone: { worldW: 0.98, worldH: 2.08, cssW: Math.round(0.98 * CSS_SCALE_PX_PER_UNIT), cssH: Math.round(2.08 * CSS_SCALE_PX_PER_UNIT), radiusPx: 32 },
};

function makeRoundedRectShape(THREE, width, height, radius) {
  const s = new THREE.Shape();
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw * 0.95, hh * 0.95);
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function makeRoundedPlaneGeom(THREE, width, height, radius, segments = 10) {
  const shape = makeRoundedRectShape(THREE, width, height, radius);
  const geom = new THREE.ShapeGeometry(shape, segments);
  const pos = geom.attributes.position;
  const uv = geom.attributes.uv;
  for (let i = 0; i < pos.count; i += 1) {
    uv.setXY(i, (pos.getX(i) + width / 2) / width, (pos.getY(i) + height / 2) / height);
  }
  geom.computeVertexNormals();
  return geom;
}

function makeBeveledSlab(THREE, width, height, depth, radius, bevel = 0.018) {
  const shape = makeRoundedRectShape(THREE, width - bevel * 2, height - bevel * 2, Math.max(0.01, radius - bevel));
  const coreDepth = Math.max(0.008, depth - bevel * 2);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geom.translate(0, 0, -coreDepth / 2);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Generates an understated DarsVoice Studio interface texture for secondary
 * non-focused devices (zero scholar photos, zero duplicate video frames).
 */
function createIdleScreenTexture(THREE, kind) {
  const w = kind === 'phone' ? 256 : 512;
  const h = kind === 'phone' ? 512 : kind === 'tablet' ? 336 : 320;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Deep matte obsidian-emerald gradient
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#09120e');
  bg.addColorStop(0.5, '#050a08');
  bg.addColorStop(1, '#0b1410');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle soft studio glow
  const rg = ctx.createRadialGradient(w * 0.5, h * 0.46, 6, w * 0.5, h * 0.46, Math.max(w, h) * 0.42);
  rg.addColorStop(0, 'rgba(30, 194, 131, 0.14)');
  rg.addColorStop(0.5, 'rgba(223, 184, 104, 0.05)');
  rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, w, h);

  // Subtle hairline frame
  ctx.strokeStyle = 'rgba(223, 184, 104, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(12, 12, w - 24, h - 24);

  // Minimal DarsVoice mark + wordmark
  ctx.fillStyle = 'rgba(245, 242, 234, 0.8)';
  ctx.textAlign = 'center';
  ctx.font = kind === 'phone' ? '600 15px Georgia, serif' : '600 17px Georgia, serif';
  ctx.fillText('DarsVoice', w / 2, kind === 'phone' ? h * 0.34 : h * 0.38);

  ctx.fillStyle = 'rgba(223, 184, 104, 0.72)';
  ctx.font = kind === 'phone' ? '600 9px system-ui, sans-serif' : '600 10px system-ui, sans-serif';
  ctx.fillText('AR  →  EN  ·  বাংলা', w / 2, kind === 'phone' ? h * 0.4 : h * 0.45);

  // Quiet minimalist audio waveform bars
  const bars = kind === 'phone' ? 19 : 31;
  const barGap = kind === 'phone' ? 6.5 : 8;
  const startX = w / 2 - ((bars - 1) * barGap) / 2;
  const midY = kind === 'phone' ? h * 0.56 : h * 0.59;
  for (let i = 0; i < bars; i += 1) {
    const t = Math.abs(i - (bars - 1) / 2) / ((bars - 1) / 2);
    const env = Math.pow(1 - t, 1.35);
    const bh = 5 + env * (kind === 'phone' ? 38 : 32) * (0.55 + 0.45 * Math.sin(i * 1.15 + 0.4));
    ctx.fillStyle = i % 3 === 0 ? 'rgba(223, 184, 104, 0.52)' : 'rgba(30, 194, 131, 0.62)';
    ctx.beginPath();
    ctx.roundRect(startX + i * barGap - 1.25, midY - bh / 2, 2.5, bh, 1.5);
    ctx.fill();
  }

  // Subtle pill badge at bottom
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  const pw = kind === 'phone' ? 98 : 114;
  const ph = 18;
  ctx.beginPath();
  ctx.roundRect(w / 2 - pw / 2, h * 0.74 - ph / 2, pw, ph, 9);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = 'rgba(139, 240, 199, 0.85)';
  ctx.font = '600 7px system-ui, sans-serif';
  ctx.fillText('MALE VOICE READY', w / 2, h * 0.74 + 2.5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 1;
  return tex;
}

function createContactShadowTexture(THREE) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size * 0.48);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.64)');
  g.addColorStop(0.42, 'rgba(0, 0, 0, 0.28)');
  g.addColorStop(0.75, 'rgba(0, 0, 0, 0.08)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

/**
 * Generates a realistic brushed anodized aluminum grain roughness/bump canvas.
 */
function createBrushedMetalTexture(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 1) {
    const v = 114 + Math.round(Math.sin(y * 1.7) * 8 + ((y * 37) % 17) - 8);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(0, y, 256, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function buildStudioEnvironment(THREE, renderer) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x161f1b);

  const addPanel = (w, h, color, intensity, pos, rot) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    envScene.add(mesh);
  };

  // Bright overhead warm-white key softbox
  addPanel(16, 8, 0xfff8eb, 3.2, [0, 7, 3.5], [Math.PI / 2.2, 0, 0]);
  // Left cool-silver edge kicker for crisp chamfer speculars
  addPanel(7, 10, 0xe8f5f1, 2.8, [-7.5, 2.2, 5], [0, Math.PI / 2.8, 0]);
  // Right warm-gold specular strip (boosted to replace dedicated point light at zero runtime cost)
  addPanel(5.8, 9.5, 0xf7dcb2, 4.1, [7.6, 2.5, 4.2], [0, -Math.PI / 2.6, 0]);
  // Front ambient fill placed high/wide so it illuminates aluminum decks without fogging screen glass
  addPanel(10, 4, 0xd8dfd9, 0.9, [-3.5, 6.5, 8], [Math.PI / 2.6, 0.25, 0]);
  // Subtle emerald rim behind
  addPanel(14, 5, 0x35e69f, 1.8, [0, -1.8, -8], [0, 0, 0]);
  // Ground bounce
  addPanel(18, 18, 0x1e2e27, 0.9, [0, -6, 0], [-Math.PI / 2, 0, 0]);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  return rt.texture;
}

function buildLaptop(THREE, mats, idleTex) {
  const group = new THREE.Group();
  const baseW = 3.28;
  const baseD = 2.18;
  const baseH = 0.072;

  // Base unibody chassis (slightly tilted forward in resting position)
  const deckWrap = new THREE.Group();
  deckWrap.position.set(0, -0.96, 0.56);
  deckWrap.rotation.x = 0.08;
  group.add(deckWrap);

  const baseMesh = new THREE.Mesh(makeBeveledSlab(THREE, baseW, baseD, baseH, 0.12, 0.02), mats.aluminumDark);
  baseMesh.rotation.x = Math.PI / 2;
  deckWrap.add(baseMesh);

  // Subtle chamfer rim along top edge of deck (clears extruded bevel height cleanly to avoid z-fighting)
  const baseTop = new THREE.Mesh(makeRoundedPlaneGeom(THREE, baseW - 0.08, baseD - 0.08, 0.09, 14), mats.aluminumMid);
  baseTop.rotation.x = -Math.PI / 2;
  baseTop.position.set(0, baseH / 2 + 0.004, 0);
  deckWrap.add(baseTop);

  // Front thumb-opening scoop recess
  const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.024, 0.09), mats.chassisTrim);
  scoop.position.set(0, baseH / 2 - 0.004, baseD / 2 - 0.01);
  deckWrap.add(scoop);

  // Recessed dark keyboard well
  const kbWell = new THREE.Mesh(makeRoundedPlaneGeom(THREE, 2.54, 1.0, 0.04, 8), mats.kbRecess);
  kbWell.rotation.x = -Math.PI / 2;
  kbWell.position.set(0, baseH / 2 + 0.003, -0.32);
  deckWrap.add(kbWell);

  // 72 sculpted backlit keys in 1 InstancedMesh draw call
  const rows = 5;
  const cols = 14;
  const keyGeom = new THREE.BoxGeometry(0.145, 0.02, 0.135);
  const keyInst = new THREE.InstancedMesh(keyGeom, mats.keyCap, rows * cols + 2);
  const dummy = new THREE.Object3D();
  let kIdx = 0;
  for (let r = 0; r < rows; r += 1) {
    const z = -0.68 + r * 0.175;
    for (let c = 0; c < cols; c += 1) {
      if (r === 4 && c >= 4 && c <= 9) continue; // spacebar zone
      const x = -1.11 + c * 0.17;
      dummy.position.set(x, baseH / 2 + 0.014, z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      keyInst.setMatrixAt(kIdx++, dummy.matrix);
    }
  }
  // Wide spacebar
  dummy.position.set(0, baseH / 2 + 0.014, -0.68 + 4 * 0.175);
  dummy.scale.set(6.2, 1, 1);
  dummy.updateMatrix();
  keyInst.setMatrixAt(kIdx++, dummy.matrix);
  keyInst.count = kIdx;
  keyInst.instanceMatrix.needsUpdate = true;
  deckWrap.add(keyInst);

  // Precision speaker micro-grille strips left & right of keyboard
  const grilleGeom = new THREE.PlaneGeometry(0.24, 0.94);
  const gLeft = new THREE.Mesh(grilleGeom, mats.grille);
  gLeft.rotation.x = -Math.PI / 2;
  gLeft.position.set(-1.43, baseH / 2 + 0.0025, -0.32);
  const gRight = gLeft.clone();
  gRight.position.x = 1.43;
  deckWrap.add(gLeft, gRight);

  // Flush glass trackpad with chamfer border
  const tpBorder = new THREE.Mesh(makeRoundedPlaneGeom(THREE, 1.06, 0.68, 0.04, 10), mats.chassisTrim);
  tpBorder.rotation.x = -Math.PI / 2;
  tpBorder.position.set(0, baseH / 2 + 0.0025, 0.6);
  const tpGlass = new THREE.Mesh(makeRoundedPlaneGeom(THREE, 1.02, 0.64, 0.036, 10), mats.trackpad);
  tpGlass.rotation.x = -Math.PI / 2;
  tpGlass.position.set(0, baseH / 2 + 0.004, 0.6);
  deckWrap.add(tpBorder, tpGlass);

  // Hinge barrel
  const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 2.38, 20), mats.chassisTrim);
  hinge.rotation.z = Math.PI / 2;
  hinge.position.set(0, baseH / 2 + 0.015, -baseD / 2 + 0.04);
  deckWrap.add(hinge);

  // Hinged Lid (~104° open)
  const lidW = 3.24;
  const lidH = 2.08;
  const lidD = 0.056;
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, baseH / 2 + 0.02, -baseD / 2 + 0.035);
  lidPivot.rotation.x = -0.14;
  deckWrap.add(lidPivot);

  const lidShell = new THREE.Mesh(makeBeveledSlab(THREE, lidW, lidH, lidD, 0.11, 0.016), mats.aluminumMid);
  lidShell.position.set(0, lidH / 2, -lidD / 2);
  lidPivot.add(lidShell);

  // Glossy black display bezel glass
  const bezelGlass = new THREE.Mesh(makeRoundedPlaneGeom(THREE, lidW - 0.06, lidH - 0.06, 0.085, 16), mats.bezelGlass);
  bezelGlass.position.set(0, lidH / 2, 0.003);
  lidPivot.add(bezelGlass);

  // Webcam pill notch + subtle lens reflection
  const camNotch = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.062, 0.006), mats.bezelGlass);
  camNotch.position.set(0, lidH - 0.06, 0.007);
  const camLens = new THREE.Mesh(new THREE.CircleGeometry(0.016, 16), mats.cameraLens);
  camLens.position.set(0, lidH - 0.058, 0.011);
  lidPivot.add(camNotch, camLens);

  // OLED self-lit screen surface (pure jet-black base + crisp emissive artwork, zero milky tint)
  const spec = SCREEN_SPECS.laptop;
  const screenMat = new THREE.MeshStandardMaterial({
    map: null,
    emissiveMap: idleTex,
    color: 0x050907,
    roughness: 0.45,
    metalness: 0.0,
    envMapIntensity: 0.05,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.0,
  });
  const screenMesh = new THREE.Mesh(makeRoundedPlaneGeom(THREE, spec.worldW, spec.worldH, 0.045, 12), screenMat);
  screenMesh.position.set(0, lidH / 2 - 0.015, 0.0065);
  lidPivot.add(screenMesh);

  // Exact DOM projection anchor flush in front of display bezel
  const screenAnchor = new THREE.Object3D();
  screenAnchor.position.set(0, lidH / 2 - 0.015, 0.0085);
  lidPivot.add(screenAnchor);

  return { group, screenAnchor, screenMat, idleTex, shadowScale: [3.6, 2.5], shadowOffsetY: -1.16 };
}

function buildTablet(THREE, mats, idleTex) {
  const group = new THREE.Group();
  const w = 2.56;
  const h = 1.78;
  const d = 0.066;

  // Chamfered aluminum body
  const body = new THREE.Mesh(makeBeveledSlab(THREE, w, h, d, 0.16, 0.018), mats.titaniumEdge);
  group.add(body);

  // Front glossy obsidian glass bezel
  const glass = new THREE.Mesh(makeRoundedPlaneGeom(THREE, w - 0.05, h - 0.05, 0.135, 18), mats.bezelGlass);
  glass.position.set(0, 0, d / 2 + 0.002);
  group.add(glass);

  // Extruded side power & volume buttons
  const btnMat = mats.aluminumDark;
  const pwr = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 0.028), btnMat);
  pwr.position.set(0.84, h / 2 + 0.008, 0);
  const volUp = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.14, 0.028), btnMat);
  volUp.position.set(w / 2 + 0.008, 0.44, 0);
  const volDn = volUp.clone();
  volDn.position.y = 0.24;
  group.add(pwr, volUp, volDn);

  // Top-center camera dot
  const cam = new THREE.Mesh(new THREE.CircleGeometry(0.018, 16), mats.cameraLens);
  cam.position.set(0, h / 2 - 0.072, d / 2 + 0.005);
  group.add(cam);

  const spec = SCREEN_SPECS.tablet;
  const screenMat = new THREE.MeshStandardMaterial({
    map: null,
    emissiveMap: idleTex,
    color: 0x050907,
    roughness: 0.45,
    metalness: 0.0,
    envMapIntensity: 0.05,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.0,
  });
  const screenMesh = new THREE.Mesh(makeRoundedPlaneGeom(THREE, spec.worldW, spec.worldH, 0.095, 16), screenMat);
  screenMesh.position.set(0, 0, d / 2 + 0.0045);
  group.add(screenMesh);

  const screenAnchor = new THREE.Object3D();
  screenAnchor.position.set(0, 0, d / 2 + 0.007);
  group.add(screenAnchor);

  return { group, screenAnchor, screenMat, idleTex, shadowScale: [2.8, 1.55], shadowOffsetY: -1.16 };
}

function buildPhone(THREE, mats, idleTex) {
  const group = new THREE.Group();
  const w = 1.12;
  const h = 2.28;
  const d = 0.092;

  // Brushed titanium rounded unibody
  const body = new THREE.Mesh(makeBeveledSlab(THREE, w, h, d, 0.21, 0.022), mats.titaniumEdge);
  group.add(body);

  // Subtle antenna band inlays on edges
  const antMat = mats.chassisTrim;
  const antGeo = new THREE.BoxGeometry(w + 0.003, 0.016, d * 0.65);
  const antT = new THREE.Mesh(antGeo, antMat);
  antT.position.set(0, h / 2 - 0.34, 0);
  const antB = antT.clone();
  antB.position.y = -(h / 2 - 0.34);
  group.add(antT, antB);

  // Extruded side power & volume buttons
  const pwr = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.24, 0.028), mats.aluminumDark);
  pwr.position.set(w / 2 + 0.01, 0.34, 0);
  const mute = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.1, 0.028), mats.aluminumDark);
  mute.position.set(-w / 2 - 0.009, 0.62, 0);
  const volUp = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.18, 0.028), mats.aluminumDark);
  volUp.position.set(-w / 2 - 0.01, 0.34, 0);
  const volDn = volUp.clone();
  volDn.position.y = 0.1;
  group.add(pwr, mute, volUp, volDn);

  // Front obsidian glass bezel
  const glass = new THREE.Mesh(makeRoundedPlaneGeom(THREE, w - 0.055, h - 0.055, 0.182, 20), mats.bezelGlass);
  glass.position.set(0, 0, d / 2 + 0.002);
  group.add(glass);

  const spec = SCREEN_SPECS.phone;
  const screenMat = new THREE.MeshStandardMaterial({
    map: null,
    emissiveMap: idleTex,
    color: 0x050907,
    roughness: 0.45,
    metalness: 0.0,
    envMapIntensity: 0.05,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.0,
  });
  const screenMesh = new THREE.Mesh(makeRoundedPlaneGeom(THREE, spec.worldW, spec.worldH, 0.155, 20), screenMat);
  screenMesh.position.set(0, 0, d / 2 + 0.0045);
  group.add(screenMesh);

  // Sculpted Dynamic Island pill + front lens above screen video region
  const island = new THREE.Mesh(makeRoundedPlaneGeom(THREE, 0.28, 0.072, 0.036, 12), mats.bezelGlass);
  island.position.set(0, spec.worldH / 2 - 0.088, d / 2 + 0.008);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.016, 16), mats.cameraLens);
  lens.position.set(0.076, spec.worldH / 2 - 0.088, d / 2 + 0.01);
  group.add(island, lens);

  // Subtle bottom home bar indicator
  const homeBar = new THREE.Mesh(makeRoundedPlaneGeom(THREE, 0.34, 0.016, 0.008, 8), mats.homeBar);
  homeBar.position.set(0, -spec.worldH / 2 + 0.052, d / 2 + 0.008);
  group.add(homeBar);

  const screenAnchor = new THREE.Object3D();
  screenAnchor.position.set(0, 0, d / 2 + 0.0075);
  group.add(screenAnchor);

  return { group, screenAnchor, screenMat, idleTex, shadowScale: [1.55, 1.0], shadowOffsetY: -1.32 };
}

export async function createHero3DScene({ canvas, stage, videoHost, onContextLost }) {
  const THREE = await import('../vendor/three.module.min.js');

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
  } catch (err) {
    throw new Error(`WebGL unavailable: ${err?.message || err}`);
  }

  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.32;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.environment = buildStudioEnvironment(THREE, renderer);

  const camera = new THREE.PerspectiveCamera(HERO_FOV_DEG, 16 / 10, 0.5, 40);
  camera.position.set(0, 0.34, 8.65);
  camera.lookAt(0, -0.02, 0);

  // Studio 3-light rig (warm key + emerald rim + hemisphere; gold kicker handled by PMREM)
  scene.add(new THREE.HemisphereLight(0xfdf5e6, 0x12261e, 1.12));

  const keyLight = new THREE.DirectionalLight(0xfff4e0, 2.95);
  keyLight.position.set(4.5, 5.5, 6.8);
  scene.add(keyLight);

  const rimLeft = new THREE.DirectionalLight(0x4ff0ae, 1.75);
  rimLeft.position.set(-6.0, 2.6, 2.8);
  scene.add(rimLeft);

  // Shared PBR metallic & glass materials (MeshStandardMaterial avoids clearcoat overhead on integrated GPUs)
  const metalRoughTex = createBrushedMetalTexture(THREE);
  const mats = {
    aluminumMid: new THREE.MeshStandardMaterial({
      color: 0x707780,
      metalness: 0.9,
      roughness: 0.28,
      roughnessMap: metalRoughTex,
      envMapIntensity: 1.35,
    }),
    aluminumDark: new THREE.MeshStandardMaterial({
      color: 0x454b53,
      metalness: 0.88,
      roughness: 0.34,
      roughnessMap: metalRoughTex,
      envMapIntensity: 1.25,
    }),
    titaniumEdge: new THREE.MeshStandardMaterial({
      color: 0x9aa0a6,
      metalness: 0.94,
      roughness: 0.2,
      roughnessMap: metalRoughTex,
      envMapIntensity: 1.55,
    }),
    chassisTrim: new THREE.MeshStandardMaterial({
      color: 0x262b30,
      metalness: 0.78,
      roughness: 0.38,
    }),
    kbRecess: new THREE.MeshStandardMaterial({
      color: 0x16191d,
      metalness: 0.35,
      roughness: 0.72,
    }),
    keyCap: new THREE.MeshStandardMaterial({
      color: 0x2e3338,
      metalness: 0.2,
      roughness: 0.42,
      emissive: new THREE.Color(0x13261d),
      emissiveIntensity: 0.35,
    }),
    trackpad: new THREE.MeshStandardMaterial({
      color: 0x4a5057,
      metalness: 0.76,
      roughness: 0.14,
      envMapIntensity: 1.3,
    }),
    grille: new THREE.MeshStandardMaterial({
      color: 0x181b1e,
      metalness: 0.5,
      roughness: 0.85,
    }),
    bezelGlass: new THREE.MeshStandardMaterial({
      color: 0x050706,
      metalness: 0.18,
      roughness: 0.22,
      envMapIntensity: 0.18,
    }),
    cameraLens: new THREE.MeshStandardMaterial({
      color: 0x1c3a32,
      metalness: 0.9,
      roughness: 0.08,
      emissive: new THREE.Color(0x0d261e),
      emissiveIntensity: 0.5,
    }),
    homeBar: new THREE.MeshBasicMaterial({
      color: 0x8f9792,
      transparent: true,
      opacity: 0.5,
    }),
  };

  // Sculpted devices + individual dynamic contact shadows
  const shadowTex = createContactShadowTexture(THREE);
  const idleTextures = {
    laptop: createIdleScreenTexture(THREE, 'laptop'),
    tablet: createIdleScreenTexture(THREE, 'tablet'),
    phone: createIdleScreenTexture(THREE, 'phone'),
  };

  const builtDevices = [
    buildLaptop(THREE, mats, idleTextures.laptop),
    buildTablet(THREE, mats, idleTextures.tablet),
    buildPhone(THREE, mats, idleTextures.phone),
  ];

  const shadowPlanes = builtDevices.map((d) => {
    const sm = new THREE.Mesh(
      new THREE.PlaneGeometry(d.shadowScale[0], d.shadowScale[1]),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      })
    );
    sm.rotation.x = -Math.PI / 2;
    sm.position.set(0, -1.62, 0);
    scene.add(sm);
    scene.add(d.group);
    return sm;
  });

  // Subtle dark obsidian ground sheen plane beneath devices (basic material avoids PBR shader cost across 40% of frame)
  const floorPlane = new THREE.Mesh(
    new THREE.CircleGeometry(7.2, 32),
    new THREE.MeshBasicMaterial({
      color: 0x060b09,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    })
  );
  floorPlane.rotation.x = -Math.PI / 2;
  floorPlane.position.set(0, -1.65, -0.4);
  scene.add(floorPlane);

  const handleContextLost = (ev) => {
    ev.preventDefault();
    onContextLost?.();
  };
  canvas.addEventListener('webglcontextlost', handleContextLost, false);

  const videoLayer = videoHost.parentElement;
  let width = stage.clientWidth || 720;
  let height = stage.clientHeight || 480;
  let isMobile = width < 560;
  let cachedFovPx = (0.5 / Math.tan(((HERO_FOV_DEG * Math.PI) / 180) / 2)) * height;
  let lastVideoVisible = false;
  let lastActiveKey = '';
  let lastTransform = '';
  let lastOpacity = '';
  let lastVis = '';
  let lastStageVideoLive = '';

  function resize() {
    const rect = stage.getBoundingClientRect();
    width = Math.max(240, Math.round(rect.width || stage.clientWidth || 720));
    height = Math.max(260, Math.round(rect.height || stage.clientHeight || 480));
    isMobile = width < 560;
    cachedFovPx = (0.5 / Math.tan(((HERO_FOV_DEG * Math.PI) / 180) / 2)) * height;

    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.position.set(0, isMobile ? 0.3 : 0.34, isMobile ? 8.35 : 8.65);
    camera.lookAt(0, isMobile ? 0.0 : -0.02, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    if (videoLayer) {
      videoLayer.style.perspective = `${cachedFovPx.toFixed(2)}px`;
    }
  }

  resize();

  function renderFrame({
    prevFocusIdx,
    nextFocusIdx,
    transitionT,
    crossfadeT = 0,
    timeSec,
    idleMotion = true,
    videoReady = false,
    keepVideoWarm = false,
  }) {
    const handoff = computeVideoHandoff(prevFocusIdx, nextFocusIdx, transitionT);
    const activeIdx = handoff.attachIdx;
    const activeKey = DEVICE_KEYS[activeIdx];

    // Synchronized camera dolly, pan anticipation, and subtle crossfade breathing
    const camPose = computeCameraPose(prevFocusIdx, nextFocusIdx, transitionT, crossfadeT, timeSec, isMobile, idleMotion);
    camera.position.set(camPose.x, camPose.y, camPose.z);
    camera.lookAt(0, camPose.lookAtY, 0);
    camera.updateMatrixWorld(true);

    // Update sculpted hardware poses, screen cavity vs idle UI surface, and shadows
    builtDevices.forEach((dev, i) => {
      const pose = computeDevicePose(i, prevFocusIdx, nextFocusIdx, transitionT, timeSec, isMobile, idleMotion);
      dev.group.position.set(pose.x, pose.y, pose.z);
      dev.group.rotation.set(pose.rotX, pose.rotY, pose.rotZ);
      dev.group.scale.setScalar(pose.scale);
      dev.group.updateMatrixWorld(true);

      const isFocusedWithVideo = i === activeIdx && videoReady && handoff.opacity > 0.08;
      if (isFocusedWithVideo) {
        if (dev.screenMat.emissiveMap !== null) {
          dev.screenMat.emissiveMap = null;
          dev.screenMat.color.setHex(0x040705);
          dev.screenMat.emissiveIntensity = 0.0;
          dev.screenMat.needsUpdate = true;
        }
      } else if (dev.screenMat.emissiveMap !== dev.idleTex) {
        dev.screenMat.emissiveMap = dev.idleTex;
        dev.screenMat.color.setHex(0x050907);
        dev.screenMat.emissiveIntensity = 1.0;
        dev.screenMat.needsUpdate = true;
      }

      const sp = shadowPlanes[i];
      sp.position.set(pose.x * 0.96, -1.62, pose.z * 0.96);
      sp.scale.setScalar(pose.scale * (0.85 + Math.max(0, pose.z) * 0.06));
      sp.material.opacity = pose.z > 0.5 ? 0.68 : 0.34;
    });

    renderer.render(scene, camera);

    // Align the constant-size GPU-scaled video plane precisely onto the focused screen anchor (zero layout readback)
    const targetDev = builtDevices[activeIdx];
    const spec = SCREEN_SPECS[activeKey];
    targetDev.screenAnchor.updateMatrixWorld(true);

    const { cssTransform } = computeCss3dMatrix(
      camera.matrixWorldInverse.elements,
      targetDev.screenAnchor.matrixWorld.elements,
      HERO_FOV_DEG,
      height,
      CSS_SCALE_PX_PER_UNIT
    );

    const deviceChanged = lastActiveKey !== activeKey;
    if (deviceChanged) {
      lastActiveKey = activeKey;
      videoHost.dataset.device = activeKey;
      videoHost.style.width = `${spec.cssW}px`;
      videoHost.style.height = `${spec.cssH}px`;
      videoHost.style.borderRadius = `${spec.radiusPx}px`;
    }
    if ((videoReady || deviceChanged) && lastTransform !== cssTransform) {
      lastTransform = cssTransform;
      videoHost.style.transform = cssTransform;
    }

    const keepAliveOp = keepVideoWarm ? 0.005 : 0;
    const targetOpNum = videoReady ? Math.max(keepAliveOp, handoff.opacity) : keepAliveOp;
    const targetOp = targetOpNum.toFixed(3);
    if (lastOpacity !== targetOp) {
      lastOpacity = targetOp;
      videoHost.style.opacity = targetOp;
    }
    const targetVis = targetOpNum > 0 ? 'visible' : 'hidden';
    if (lastVis !== targetVis) {
      lastVis = targetVis;
      videoHost.style.visibility = targetVis;
    }

    const liveAttr = videoReady ? 'true' : 'false';
    if (lastStageVideoLive !== liveAttr) {
      lastStageVideoLive = liveAttr;
      stage.dataset.videoLive = liveAttr;
    }
    lastVideoVisible = videoReady && handoff.opacity > 0.5;

    return { activeIdx, activeKey, handoffOpacity: handoff.opacity };
  }

  function getProjectedRect() {
    if (!lastVideoVisible || !lastActiveKey) return null;
    const r = videoHost.getBoundingClientRect();
    return {
      device: lastActiveKey,
      w: Math.round(r.width),
      h: Math.round(r.height),
      x: Math.round(r.left),
      y: Math.round(r.top),
    };
  }

  function dispose() {
    canvas.removeEventListener('webglcontextlost', handleContextLost);
    renderer.dispose();
  }

  return {
    renderFrame,
    resize,
    dispose,
    getProjectedRect,
    getSize: () => ({ width, height, isMobile }),
  };
}
