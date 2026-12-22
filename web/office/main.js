// Kiro page preview · the agent office. Every Kiro session is a little bot at its own
// desk. Click a bot (or its chip in the dock) to open that session. The room is an
// isometric voxel office drawn with three.js: the static room is one merged mesh,
// each bot is a handful of boxes. Built by build.mjs into one kiro-page.html.
import * as THREE from 'three';
import { markdown } from './md.js';
import * as D from './desk.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const $ = s => document.querySelector(s), TAU = Math.PI * 2;
const Q = new URLSearchParams(window.QUERY || location.search.slice(1));
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
function rng(s) { return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const R = rng(11);
const ease = (v, to, k, dt) => v + (to - v) * (1 - Math.exp(-k * dt));
const angTo = (a, b, k, dt) => { const d = ((b - a + Math.PI) % TAU + TAU) % TAU - Math.PI; return a + d * (1 - Math.exp(-k * dt)); };

// ── Renderer and camera ─────────────────────────────────────────────────
const view = $('#office'), canvas = $('#gl');
// On Windows, one pixel per CSS pixel and no antialiasing: they look the same there
// and keep the frame buffers a quarter of the size. The Mac host (window.hoverHost)
// is on Retina displays, where a 1x canvas is visibly soft, so it draws at the
// display's density (up to 2x) with antialiasing; an M-series GPU doesn't notice.
const RETINA = !!window.hoverHost;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: RETINA, alpha: true, powerPreference: RETINA ? 'high-performance' : 'low-power' });
renderer.setPixelRatio(RETINA ? Math.min(2, window.devicePixelRatio || 1) : 1);
renderer.setClearColor(0, 0);
// Neutral keeps the pastel colours as they are picked; ACES pulled them to orange and grey.
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
// The shadow map is drawn only when the light changes (see frame()): the bots and
// everything else that moves have soft blob shadows instead. So its filter is the
// only per-frame cost, and PCF's radius gives the soft edges of an overcast day.
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 90);
const ISO = new THREE.Vector3(1, 0.86, 1).normalize().multiplyScalar(40);
const RIGHT = new THREE.Vector3(1, 0, -1).normalize();
const cam = { x: 0, y: 1.7, z: 0, zoom: 1 }, camTo = { ...cam };
// Shared by the shaders: the clock for what sways and drifts, and how many device
// pixels a world unit is, for the glowing points.
const U = { time: { value: 0 }, px: { value: 1 } };
let aspect = 1, W = 1, H = 1;
function resize() {
  W = view.clientWidth; H = view.clientHeight;
  // Moving between a Retina and a 1x display changes the density.
  if (RETINA) renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(W, H, false); aspect = W / H;
}
function halfWidth(zoom) { return Math.max(6.2 * aspect, 9.2) / zoom; }
const camAt = new THREE.Vector3();
function placeCamera() {
  const t = camAt.set(cam.x, cam.y, cam.z);
  camera.position.copy(t).add(ISO); camera.lookAt(t);
  const w = halfWidth(cam.zoom), h = w / aspect;
  camera.left = -w; camera.right = w; camera.top = h; camera.bottom = -h; camera.updateProjectionMatrix();
  U.px.value = renderer.getPixelRatio() * H / (2 * h);
}

// ── Building blocks ─────────────────────────────────────────────────────
const unit = new THREE.BoxGeometry(1, 1, 1);
const sstep = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
// Leaves, flowers and grass sway in the vertex shader (the `sway` attribute is how
// far each vertex goes), so the room stays one static mesh and costs the CPU nothing.
function swaying(m) {
  m.onBeforeCompile = sh => {
    sh.uniforms.uTime = U.time;
    sh.vertexShader = 'attribute float sway;\nuniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  if (sway > 0.0) { float ph = uTime * 1.6 + position.x * 1.7 + position.z * 1.3;
    transformed.x += sin(ph) * sway; transformed.z += sin(ph * 0.77 + 1.3) * sway * 0.7; transformed.y += sin(ph * 1.3) * sway * 0.2; }`);
  };
  return m;
}
// Lambert, not the PBR material: the room is matte everywhere, and it is the cheaper
// shader on every pixel.
const voxMat = swaying(new THREE.MeshLambertMaterial({ vertexColors: true }));
// Baked ambient occlusion: darker low down where things meet the floor and towards the
// corner where the walls meet. It never moves, so it costs nothing per frame, where a
// screen-space pass would cost every frame.
//   flat: no darkening near the floor (the floor itself, rugs); base: the height of the
//   surface a thing stands on; wall: the wall a piece belongs to; out: outside the room.
function occlusion(x, y, z, o) {
  const b = o.base || 0;
  let k = o.flat ? 1 : 0.64 + 0.36 * sstep(b - 0.02, b + 0.6, y);
  if (!o.out) {
    if (o.wall !== 'x') k *= 0.82 + 0.18 * sstep(0, 1.6, x - X0);
    if (o.wall !== 'z') k *= 0.82 + 0.18 * sstep(0, 1.6, z - Z0);
  }
  return k;
}
const tmpC = new THREE.Color();
// Pieces gathered into one mesh with a colour per vertex; box, rbox (rounded) and
// slab take the low corner, cyl the centre of its base, ball and cr their centre.
class Vox {
  constructor(o = {}) { this.g = []; this.o = o; }
  set(o) { this.o = o; return this; }
  add(g, c, j = 0.04, o) {
    o = o ? { ...this.o, ...o } : this.o;
    // Everything is merged indexed: a rounded box comes unindexed (six corners to a
    // quad), and welding its corners gives the GPU a fifth of the vertices to shade.
    if (!g.index) { const n = mergeVertices(g); g.dispose(); g = n; }
    const col = tmpC.set(c); if (j) col.multiplyScalar(1 + (R() - 0.5) * j * 2);
    const p = g.attributes.position, n = p.count, a = new Float32Array(n * 3), s = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const y = p.getY(i), k = o.plain ? 1 : occlusion(p.getX(i), y, p.getZ(i), o);
      a[i * 3] = col.r * k; a[i * 3 + 1] = col.g * k; a[i * 3 + 2] = col.b * k;
      if (o.sway) s[i] = o.sway * sstep(o.swayFrom || 0, (o.swayFrom || 0) + (o.swayOver || 0.5), y);
    }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.setAttribute('sway', new THREE.BufferAttribute(s, 1));
    g.clearGroups(); this.g.push(g); return this;
  }
  box(x, y, z, w, h, d, c, j = 0.04, o) { const g = unit.clone(); g.scale(w, h, d); g.translate(x + w / 2, y + h / 2, z + d / 2); return this.add(g, c, j, o); }
  rbox(x, y, z, w, h, d, c, r = 0.05, j = 0.03, o) {
    const m = Math.min(w, h, d); r = Math.min(r, m * 0.49);
    // A rounding under 2 cm is under three pixels even close up: a plain box (twelve
    // triangles, not a hundred) looks the same.
    if (r < 0.02) return this.box(x, y, z, w, h, d, c, j, o);
    const g = new RoundedBoxGeometry(w, h, d, m > 0.3 && r > 0.06 ? 2 : 1, r); g.translate(x + w / 2, y + h / 2, z + d / 2);
    return this.add(g, c, j, o);
  }
  cr(x, y, z, w, h, d, c, r = 0.04, o) { return this.rbox(x - w / 2, y - h / 2, z - d / 2, w, h, d, c, r, 0, o); }
  cyl(x, y, z, rb, rt, h, c, seg = 20, j = 0.03, o) { const g = new THREE.CylinderGeometry(rt, rb, h, seg); g.translate(x, y + h / 2, z); return this.add(g, c, j, o); }
  ball(x, y, z, rx, ry, rz, c, seg = 14, j = 0.04, o) { if (Math.max(rx, ry, rz) < 0.09) seg = Math.min(seg, 8); const g = new THREE.SphereGeometry(1, seg, Math.max(6, seg * 0.6 | 0)); g.scale(rx, ry, rz); g.translate(x, y, z); return this.add(g, c, j, o); }
  // A rounded rectangle seen from above (a rug, a mat): two boxes and four discs.
  slab(x, y, z, w, h, d, r, c, o) {
    this.box(x + r, y, z, w - 2 * r, h, d, c, 0, o).box(x, y, z + r, r, h, d - 2 * r, c, 0, o).box(x + w - r, y, z + r, r, h, d - 2 * r, c, 0, o);
    for (const [cx, cz] of [[x + r, z + r], [x + w - r, z + r], [x + r, z + d - r], [x + w - r, z + d - r]]) this.cyl(cx, y, cz, r, r, h, c, 14, 0, o);
    return this;
  }
  // A flat disc facing along an axis (a speaker, a porthole, a sticker), by its centre.
  disc(x, y, z, r, t, c, axis = 'y', seg = 20, o) { const g = new THREE.CylinderGeometry(r, r, t, seg); if (axis === 'x') g.rotateZ(Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2); g.translate(x, y, z); return this.add(g, c, 0, o); }
  // A thin rod from a to b (a wire, a stem).
  rod(a, b, t, c, o) {
    const d = new THREE.Vector3().subVectors(b, a), g = new THREE.CylinderGeometry(t, t, d.length(), 6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); return this.add(g, c, 0, o);
  }
  mesh(cast = true, mat = voxMat) { const m = new THREE.Mesh(mergeGeometries(this.g), mat); m.castShadow = cast; m.receiveShadow = true; this.g.forEach(g => g.dispose()); this.g = []; return m; }
}
const radial = (stops, n = 64) => { const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'), g = x.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  for (const [o, s] of stops) g.addColorStop(o, s); x.fillStyle = g; x.fillRect(0, 0, n, n); return new THREE.CanvasTexture(c); };
const glowTex = radial([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,.4)'], [1, 'rgba(255,255,255,0)']]);
function glow(color, size, opacity = 1) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  s.scale.setScalar(size); return s;
}
// Light thrown on a wall: a soft patch lying on the wall itself. A camera-facing sprite
// there cut into the wall along a hard line (half of it was behind the wall), which
// slid about as the view moved.
function wallGlow(color, w, h, opacity = 1) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: glowTex, color, opacity, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.renderOrder = 1; return m;
}
function pixelCanvas(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  return { c, x: c.getContext('2d'), t };
}
function screen(tex, w, h) { return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })); }
function box(parent, w, h, d, x, y, z, mat, shadow = true) { const m = new THREE.Mesh(unit, mat); m.scale.set(w, h, d); m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m; }
const hitMat = new THREE.MeshBasicMaterial({ visible: false });
function pivot(parent, x, y, z) { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; }
// Flat decals on the floor, merged: soft contact shadows under things, and pools of
// lamp light at night. A blob under a bot moves with it; the sun's shadow map doesn't
// have to be redrawn for it.
const blobTex = radial([[0, 'rgba(255,255,255,1)'], [0.45, 'rgba(255,255,255,.55)'], [1, 'rgba(255,255,255,0)']]);
const decalMat = (color, opacity, additive) => new THREE.MeshBasicMaterial({ map: additive ? glowTex : blobTex, color, opacity, transparent: true, depthWrite: false, toneMapped: !additive,
  blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
const BLOB_GEO = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), BLOB_MAT = decalMat(0x4a2a1c, 0.34);
class Decals {
  constructor() { this.g = []; }
  at(x, y, z, w, d) { this.g.push(BLOB_GEO.clone().scale(w, 1, d).translate(x, y, z)); return this; }
  mesh(mat) { const m = new THREE.Mesh(mergeGeometries(this.g), mat); m.renderOrder = 1; this.g.forEach(g => g.dispose()); this.g = []; scene.add(m); return m; }
}
const blobs = new Decals(), pools = new Decals();
// Glowing points: string lights, fireflies, motes in the sunbeam. One draw for each
// set; they drift and twinkle in the vertex shader.
const glowVS = `attribute float aSeed; attribute float aSize; attribute vec3 aColor;
uniform float uTime, uPx, uDrift, uBlink, uOpacity; varying vec3 vC; varying float vA;
void main() {
  vec3 p = position; float t = uTime * 0.4 + aSeed * 6.2832;
  p += uDrift * vec3(sin(t * 1.3) + 0.5 * sin(t * 0.71 + 1.7), 0.6 * sin(t * 0.93 + 2.1), cos(t * 1.07) + 0.5 * cos(t * 0.61 + 0.4));
  float tw = 0.5 + 0.5 * sin(uTime * (1.2 + fract(aSeed * 7.31) * 2.2) + aSeed * 41.0);
  vA = uOpacity * mix(1.0, tw * tw, uBlink); vC = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); gl_PointSize = aSize * uPx;
}`;
const glowFS = `varying vec3 vC; varying float vA;
void main() { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard;
  gl_FragColor = vec4(vC, (pow(1.0 - r, 2.4) * 0.65 + smoothstep(0.3, 0.05, r)) * vA); }`;
function glowPoints(list, drift, blink) {
  const n = list.length, p = new Float32Array(n * 3), c = new Float32Array(n * 3), s = new Float32Array(n), e = new Float32Array(n);
  list.forEach(([x, y, z, size, hex], i) => { p.set([x, y, z], i * 3); c.set([(hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255], i * 3); s[i] = size; e[i] = (i * 0.618) % 1; });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aColor', new THREE.BufferAttribute(c, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(s, 1)); g.setAttribute('aSeed', new THREE.BufferAttribute(e, 1));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: glowVS, fragmentShader: glowFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: U.time, uPx: U.px, uDrift: { value: drift }, uBlink: { value: blink }, uOpacity: { value: 1 } } }));
  m.frustumCulled = false; m.renderOrder = 2; scene.add(m); return m;
}

// ── The room ────────────────────────────────────────────────────────────
// 14 × 11 tiles. The back wall is at z = Z0, the left wall at x = X0; the camera looks
// in from the open front-right corner. The palette is soft and warm, after the cosy
// rooms of Animal Crossing: honey floorboards, cream wallpaper over a sage wainscot,
// rounded furniture, plants everywhere, and the room on a small grassy island.
const RW = 14, RD = 11, WH = 4, X0 = -7, Z0 = -5.5;
const walls = new Vox(), room = new Vox(), land = new Vox({ out: true });
const WOOD = 0xc78f5c, WOOD_L = 0xe6b882, WOOD_D = 0x9a6640, CREAM = 0xfff4e0, TERRA = 0xdc7b52;

// The island: a lip of grass over soil and stone, with flowers along its edge.
land.rbox(X0 - 1.25, -0.42, Z0 - 1.25, RW + 2.5, 0.3, RD + 2.5, 0x8fd46c, 0.14, 0.015, { out: true, flat: true });
land.rbox(X0 - 1.1, -1.3, Z0 - 1.1, RW + 2.2, 0.92, RD + 2.2, 0xc8935f, 0.1, 0.015, { out: true, flat: true });
land.rbox(X0 - 0.85, -2.0, Z0 - 0.85, RW + 1.7, 0.74, RD + 1.7, 0x9c7d66, 0.14, 0.015, { out: true, flat: true });
{ const r = rng(21);
  // Pebbles set in the soil's two faces that the camera sees.
  for (let i = 0; i < 26; i++) { const f = r(), side = i % 2, y = -1.25 + r() * 0.75, s = 0.08 + r() * 0.1, c = r() < 0.5 ? 0xb0805a : 0xdab07c;
    if (side) land.ball(X0 + RW + 1.1, y, Z0 - 0.8 + f * (RD + 1.6), s * 0.5, s * 0.4, s, c, 8, 0.05, { out: true, flat: true });
    else land.ball(X0 - 0.8 + f * (RW + 1.6), y, Z0 + RD + 1.1, s, s * 0.4, s * 0.5, c, 8, 0.05, { out: true, flat: true }); }
  const FLOWERS = [0xff9ab0, 0xfff1f4, 0xffd36b, 0xc7a6ff, 0xff8a7a, 0x9fd8ff];
  const flower = (x, z, c) => { const h = 0.16 + r() * 0.14;
    land.cyl(x, -0.12, z, 0.012, 0.012, h, 0x5fae55, 5, 0, { out: true, flat: true, sway: 0.03, swayFrom: -0.12, swayOver: h });
    land.ball(x, -0.12 + h, z, 0.06, 0.045, 0.06, c, 8, 0.05, { out: true, flat: true, sway: 0.03, swayFrom: -0.12, swayOver: h });
    land.ball(x, -0.1 + h, z, 0.025, 0.02, 0.025, 0xffe27a, 6, 0, { out: true, flat: true, sway: 0.03, swayFrom: -0.12, swayOver: h }); };
  const tuft = (x, z) => { for (let k = 0; k < 3; k++) land.rbox(x + (k - 1) * 0.04, -0.12, z + (r() - 0.5) * 0.06, 0.03, 0.1 + r() * 0.1, 0.03, k % 2 ? 0x6fc25a : 0x7fcf62, 0.012, 0.03, { out: true, flat: true, sway: 0.02, swayFrom: -0.12, swayOver: 0.2 }); };
  for (let i = 0; i < 34; i++) { const t = r() * (RW + 2), x = X0 - 1 + t, z = Z0 + RD + 0.25 + r() * 0.8; r() < 0.55 ? flower(x, z, FLOWERS[i % FLOWERS.length]) : tuft(x, z); }
  for (let i = 0; i < 26; i++) { const z = Z0 - 1 + r() * (RD + 2), x = X0 + RW + 0.25 + r() * 0.8; r() < 0.55 ? flower(x, z, FLOWERS[(i + 3) % FLOWERS.length]) : tuft(x, z); }
  // Round bushes on the corners.
  const bush = (x, z, s) => { for (let k = 0; k < 4; k++) { const a = k * 1.9, rr = k ? 0.28 * s : 0; land.ball(x + Math.cos(a) * rr, -0.1 + (k ? 0.22 : 0.34) * s, z + Math.sin(a) * rr, 0.36 * s, 0.32 * s, 0.36 * s, [0x5fb85a, 0x6cc463, 0x57ad55, 0x7ccf6a][k], 12, 0.04, { out: true, flat: true, sway: 0.015 * s, swayFrom: 0 }); } };
  bush(X0 + RW + 0.8, Z0 + RD + 0.75, 1.2); bush(X0 - 0.6, Z0 + RD + 0.8, 1); bush(X0 + RW + 0.7, Z0 - 0.5, 0.9);
}

// The floor: a wooden platform of honey boards, laid staggered.
room.set({ flat: true });
room.rbox(X0 - 0.3, -0.34, Z0 - 0.3, RW + 0.38, 0.25, RD + 0.38, WOOD_D, 0.06, 0, { flat: true, out: true });
{ const PLANK = [0xebbd85, 0xe0b078, 0xe6b680]; let k = 0;
  for (let z = Z0; z < Z0 + RD - 0.01; z += 0.5, k++) {
    let x = X0, len = 0.5 + (k * 0.618 % 1) * 1.6, n = k;
    while (x < X0 + RW - 0.01) { const w = Math.min(len, X0 + RW - x); room.rbox(x + 0.006, -0.1, z + 0.006, w - 0.012, 0.1, 0.488, PLANK[n++ % 3], 0.014, 0.035); x += w; len = 1.7 + R() * 1.1; }
  } }
room.set({});

// Walls: cream wallpaper over a sage wainscot with raised panels, a cream chair rail, a
// wooden skirting board and a wooden cap.
walls.set({ wall: 'z' }).box(X0 - 0.3, -0.1, Z0 - 0.3, RW + 0.3, WH + 0.1, 0.3, 0xf2e3c6, 0);
walls.set({ wall: 'x' }).box(X0 - 0.3, -0.1, Z0, 0.3, WH + 0.1, RD, 0xf2e3c6, 0);
walls.set({ wall: 'z' }).box(X0, 0, Z0, RW, 1.15, 0.035, 0x8cc4a0, 0).rbox(X0, 1.12, Z0, RW, 0.09, 0.08, CREAM, 0.03, 0).rbox(X0, 0, Z0, RW, 0.17, 0.07, WOOD, 0.025, 0);
for (let x = X0 + 0.2; x < X0 + RW - 0.6; x += 0.92) if (x + 0.72 < -6.3 || x > -5) walls.rbox(x, 0.27, Z0 + 0.03, 0.72, 0.74, 0.03, 0x9fd2b2, 0.03, 0.01);
walls.set({ wall: 'x' }).box(X0, 0, Z0 + 0.035, 0.035, 1.15, RD - 0.035, 0x84bc98, 0).rbox(X0, 1.12, Z0 + 0.08, 0.08, 0.09, RD - 0.08, CREAM, 0.03, 0).rbox(X0, 0, Z0 + 0.07, 0.07, 0.17, RD - 0.07, WOOD, 0.025, 0);
for (let z = Z0 + 0.25; z < Z0 + RD - 0.6; z += 0.92) walls.rbox(X0 + 0.03, 0.27, z, 0.03, 0.74, 0.72, 0x97cbaa, 0.03, 0.01);
walls.set({ wall: 'z' }).rbox(X0 - 0.34, WH - 0.02, Z0 - 0.34, RW + 0.36, 0.14, 0.4, 0xd59e68, 0.05, 0).rbox(X0 - 0.34, WH - 0.02, Z0, 0.4, 0.14, RD + 0.02, 0xd09a64, 0.05, 0);
walls.rbox(X0 - 0.31, -0.1, Z0 + RD - 0.03, 0.32, WH + 0.06, 0.05, WOOD, 0.02, 0).rbox(X0 + RW - 0.03, -0.1, Z0 - 0.31, 0.05, WH + 0.06, 0.32, WOOD, 0.02, 0);
walls.set({});
// The wallpaper: a small tile of stripes and flowers, repeated on two planes. They are
// cut finely enough for the baked occlusion to shade the corner smoothly.
const paperTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  x.fillStyle = '#fbf0d9'; x.fillRect(0, 0, 128, 128); x.fillStyle = '#f5e4c6'; x.fillRect(0, 0, 30, 128); x.fillRect(64, 0, 30, 128);
  const dot = (cx, cy, r, s) => { x.fillStyle = s; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill(); };
  for (const [cx, cy] of [[47, 26], [111, 90]]) { for (let k = 0; k < 5; k++) dot(cx + Math.cos(k * TAU / 5) * 5, cy + Math.sin(k * TAU / 5) * 5, 4, '#f6b8a4'); dot(cx, cy, 3, '#f9d77e'); }
  for (const [cx, cy] of [[47, 90], [111, 26]]) { dot(cx, cy, 3.2, '#a9d9b8'); dot(cx - 5, cy + 4, 1.6, '#a9d9b8'); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; })();
{ const ph = WH - 1.2, papers = new Vox();
  const back = new THREE.PlaneGeometry(RW, ph, 28, 4); back.translate(X0 + RW / 2, 1.2 + ph / 2, Z0 + 0.002);
  const left = new THREE.PlaneGeometry(RD, ph, 22, 4); left.rotateY(Math.PI / 2); left.translate(X0 + 0.002, 1.2 + ph / 2, Z0 + RD / 2);
  for (const [g, w, wall] of [[back, RW, 'z'], [left, RD, 'x']]) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 0.95, uv.getY(i) * ph / 0.95); papers.add(g, 0xffffff, 0, { wall }); }
  const m = papers.mesh(false, new THREE.MeshLambertMaterial({ map: paperTex, vertexColors: true })); m.castShadow = false; scene.add(m); }

// String lights along the tops of both walls: a wire sagging between hooks, a bulb on
// every hand's width, each with a glow (warm at night, faint by day).
const fairy = [];
{ const BULB_C = [0xffd78a, 0xff9fb6, 0x9fdcff, 0xc6f59f, 0xffc27a];
  const run = (from, to, n) => { for (let i = 0; i < n; i++) { const pts = [];
    for (let k = 0; k <= 8; k++) { const f = (i + k / 8) / n, sag = Math.sin(k / 8 * Math.PI) * 0.24; pts.push(new THREE.Vector3().lerpVectors(from, to, f).setY(from.y - sag)); }
    for (let k = 0; k < 8; k++) walls.rod(pts[k], pts[k + 1], 0.008, 0x6a5444, { plain: true });
    for (const k of [2, 4, 6]) { const p = pts[k]; walls.ball(p.x, p.y - 0.05, p.z, 0.035, 0.05, 0.035, 0xfff3d8, 8, 0, { plain: true }); fairy.push([p.x, p.y - 0.05, p.z, 0.32, BULB_C[fairy.length % BULB_C.length]]); } } };
  run(new THREE.Vector3(X0 + 0.25, WH - 0.12, Z0 + 0.07), new THREE.Vector3(X0 + RW - 0.25, WH - 0.12, Z0 + 0.07), 9);
  run(new THREE.Vector3(X0 + 0.07, WH - 0.12, Z0 + 0.25), new THREE.Vector3(X0 + 0.07, WH - 0.12, Z0 + RD - 0.25), 7); }
const fairyLights = glowPoints(fairy, 0, 0.35);

// Door on the back wall; the bots come in and leave through it. The panel swings.
const DOOR = { x: -5.65, z: Z0 + 0.35 };
walls.rbox(-6.36, 0, Z0, 1.42, 2.5, 0.1, CREAM, 0.04, 0).box(-6.2, 0, Z0 + 0.01, 1.1, 2.3, 0.095, 0x4a4060, 0);
const doorV = new Vox({ out: true });
doorV.rbox(0, 0, 0, 1.1, 2.27, 0.07, 0x74bf9f, 0.03, 0.02).rbox(0.14, 0.24, 0.06, 0.82, 0.8, 0.025, 0x86cdb0, 0.02, 0)
  .disc(0.55, 1.62, 0.075, 0.25, 0.02, CREAM, 'z', 24).disc(0.55, 1.62, 0.085, 0.2, 0.02, 0xbfe6f5, 'z', 24);
doorV.ball(0.93, 1.05, 0.1, 0.05, 0.05, 0.05, 0xf2c14e, 10, 0);
const door = pivot(scene, -6.2, 0.03, Z0 + 0.095); door.add(doorV.mesh(false));
room.slab(-6.4, 0, Z0 + 0.15, 1.5, 0.025, 0.8, 0.14, 0xec8d74).slab(-6.3, 0.02, Z0 + 0.24, 1.3, 0.012, 0.62, 0.1, 0xf6b49e);
const exitLamp = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.14, 0.1, 1, 0.05), new THREE.MeshBasicMaterial({ color: 0xffcf7a, toneMapped: false }));
exitLamp.position.set(DOOR.x, 2.68, Z0 + 0.06); scene.add(exitLamp);
const exitGlow = wallGlow(0xffb15a, 1.6, 1.2, 0.55); exitGlow.position.set(DOOR.x, 2.7, Z0 + 0.004); scene.add(exitGlow);

// Window with curtains; the sky behind it is a small canvas, redrawn as clouds drift.
walls.set({ wall: 'z' });
walls.rbox(0.05, 3.22, Z0, 2.9, 0.15, 0.13, 0xfffaf0, 0.04, 0).rbox(-0.08, 1.18, Z0, 3.16, 0.12, 0.3, WOOD_L, 0.04, 0.02)
  .rbox(0.05, 1.3, Z0, 0.15, 1.95, 0.13, 0xfffaf0, 0.04, 0).rbox(2.8, 1.3, Z0, 0.15, 1.95, 0.13, 0xfffaf0, 0.04, 0)
  .rbox(1.45, 1.3, Z0, 0.1, 1.95, 0.11, 0xfffaf0, 0.03, 0).rbox(0.15, 2.24, Z0, 2.7, 0.08, 0.11, 0xfffaf0, 0.03, 0);
walls.rod(new THREE.Vector3(-0.6, 3.52, Z0 + 0.14), new THREE.Vector3(3.6, 3.52, Z0 + 0.14), 0.03, WOOD, { wall: 'z' });
for (const x of [-0.6, 3.6]) walls.ball(x, 3.52, Z0 + 0.14, 0.06, 0.06, 0.06, 0xf2c14e, 10, 0);
// A planter box on the sill.
walls.rbox(0.25, 1.3, Z0 + 0.06, 2.5, 0.16, 0.2, TERRA, 0.04, 0.02);
{ const r = rng(31), C = [0xff9ab0, 0xffd36b, 0xfff1f4, 0xc7a6ff];
  for (let i = 0; i < 12; i++) { const x = 0.38 + i * 0.205 + r() * 0.04, h = 0.16 + r() * 0.12, o = { wall: 'z', sway: 0.02, swayFrom: 1.46, swayOver: h };
    walls.ball(x, 1.46 + h * 0.4, Z0 + 0.16, 0.07, 0.07 + h * 0.3, 0.05, i % 2 ? 0x6cc463 : 0x5aae55, 8, 0.04, o);
    if (i % 2 === 0) walls.ball(x, 1.48 + h, Z0 + 0.17, 0.05, 0.04, 0.05, C[(i / 2) % 4], 8, 0.04, o); } }
// Curtains: soft folds, tied back.
for (const [cx, dir] of [[-0.62, 1], [3.02, -1]]) {
  for (let i = 0; i < 5; i++) walls.rbox(cx + i * 0.12 * dir - (dir < 0 ? 0.13 : 0), 1.0, Z0 + 0.12 + (i % 2) * 0.05, 0.13, 2.48, 0.1, i % 2 ? 0xf7b49c : 0xf2a68c, 0.05, 0.01, { wall: 'z' });
  walls.rbox(cx + (dir > 0 ? 0 : -0.62), 1.86, Z0 + 0.12, 0.62, 0.08, 0.2, 0xffe3a8, 0.035, 0, { wall: 'z' }); }
walls.set({});
const sky = pixelCanvas(256, 190); sky.t.magFilter = THREE.LinearFilter;
const skyPane = screen(sky.t, 2.6, 1.92); skyPane.position.set(1.5, 2.26, Z0 + 0.012); scene.add(skyPane);
// The clouds: drawn once on a strip twice the window's width, which wraps; they drift
// by moving the texture's offset, which costs nothing (redrawing the sky did).
const cloudTex = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 190; const x = c.getContext('2d');
  const disc = (cx, cy, r, s) => { x.fillStyle = s; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill(); };
  for (const [cx, cy, k] of [[40, 34, 1], [150, 22, 0.8], [230, 72, 1.1], [330, 40, 0.9], [430, 80, 0.7], [480, 26, 0.75]])
    for (const [ox, oy, rr, col] of [[0, 4, 13, '#e3f1fa'], [-14, 7, 10, '#e3f1fa'], [15, 7, 10, '#e3f1fa'], [0, 0, 13, '#ffffff'], [-13, 4, 9, '#ffffff'], [14, 4, 9, '#ffffff'], [6, -6, 9, '#ffffff']])
      for (const w of [0, 512]) disc(cx + ox * k - w, cy + oy * k, rr * k, col);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.x = 0.5; return t; })();
const clouds = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.92), new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, depthWrite: false, toneMapped: false }));
clouds.position.set(1.5, 2.26, Z0 + 0.014); clouds.renderOrder = 1; scene.add(clouds);
const stars = glowPoints((() => { const r = rng(3), out = [];
  while (out.length < 26) { const x = 0.28 + r() * 2.44, y = 2.5 + r() * 0.68; if (Math.hypot(x - 2.19, y - 2.8) > 0.3) out.push([x, y, Z0 + 0.02, 0.035 + r() * 0.035, r() < 0.3 ? 0xffffff : 0xc8ccff]); }
  return out; })(), 0, 1);

// Wall TV with the office stats, on a low wooden cabinet.
walls.rbox(4.06, 1.58, Z0, 2.68, 1.6, 0.11, 0x3a3346, 0.06, 0, { wall: 'z' }).rbox(4.12, 1.64, Z0 + 0.02, 2.56, 1.48, 0.1, 0x2a2533, 0.04, 0, { wall: 'z' });
// Two copies of the TV's picture, with its cursor and without: the blink swaps which one
// the screen shows, and neither is uploaded again until what the TV says changes.
const tv = pixelCanvas(208, 118), tvOff = pixelCanvas(208, 118);
const tvPane = screen(tv.t, 2.44, 1.38); tvPane.position.set(5.4, 2.38, Z0 + 0.125); scene.add(tvPane);
const tvGlow = wallGlow(0x7ab8ff, 3.9, 2.6, 0.3); tvGlow.position.set(5.4, 2.38, Z0 + 0.004); scene.add(tvGlow);
room.rbox(4.3, 0.06, Z0 + 0.02, 2.2, 0.5, 0.52, WOOD_L, 0.05, 0.02).rbox(4.24, 0.54, Z0 + 0.02, 2.32, 0.07, 0.56, WOOD, 0.03, 0)
  .rbox(4.42, 0.13, Z0 + 0.52, 0.94, 0.36, 0.03, CREAM, 0.025, 0).rbox(5.44, 0.13, Z0 + 0.52, 0.94, 0.36, 0.03, CREAM, 0.025, 0)
  .ball(5.26, 0.32, Z0 + 0.56, 0.025, 0.025, 0.02, 0xf2c14e, 8, 0).ball(5.54, 0.32, Z0 + 0.56, 0.025, 0.025, 0.02, 0xf2c14e, 8, 0);
for (const x of [4.36, 6.44]) room.cyl(x, 0, Z0 + 0.3, 0.035, 0.03, 0.07, WOOD_D, 8, 0);
room.set({ base: 0.61 }).rbox(4.42, 0.61, Z0 + 0.1, 0.3, 0.44, 0.3, 0xf28b78, 0.08).disc(4.57, 0.8, Z0 + 0.405, 0.09, 0.012, 0xfff1e6, 'z', 16).disc(4.57, 0.8, Z0 + 0.41, 0.045, 0.012, 0xc4685a, 'z', 12)
  .rbox(5.9, 0.61, Z0 + 0.12, 0.44, 0.08, 0.3, 0xa8d8ea, 0.03).rbox(5.94, 0.69, Z0 + 0.14, 0.36, 0.07, 0.26, 0xffd98a, 0.03)
  .cyl(5.45, 0.61, Z0 + 0.28, 0.09, 0.1, 0.12, TERRA, 12).ball(5.45, 0.82, Z0 + 0.28, 0.07, 0.13, 0.07, 0x6cbf6a, 10, 0.03, { base: 0.61, sway: 0.01, swayFrom: 0.75 }).set({});

// Coffee counter between the door and the window: mint cupboards, a butcher-block top,
// a coral espresso machine, mugs and jars.
room.rbox(-4.6, 0.04, Z0 + 0.02, 1.9, 0.82, 0.62, 0x8fd0b6, 0.05, 0.02).rbox(-4.68, 0.86, Z0 + 0.02, 2.06, 0.07, 0.68, 0xe9c08a, 0.03, 0.02)
  .rbox(-4.5, 0.14, Z0 + 0.62, 0.84, 0.62, 0.03, 0x9fdac2, 0.03, 0).rbox(-3.58, 0.14, Z0 + 0.62, 0.84, 0.62, 0.03, 0x9fdac2, 0.03, 0)
  .ball(-3.74, 0.62, Z0 + 0.66, 0.03, 0.03, 0.02, 0xf2c14e, 8, 0).ball(-3.42, 0.62, Z0 + 0.66, 0.03, 0.03, 0.02, 0xf2c14e, 8, 0);
room.set({ base: 0.93 })
  .rbox(-4.5, 0.93, Z0 + 0.1, 0.48, 0.58, 0.4, 0xf28b78, 0.09).rbox(-4.45, 1.18, Z0 + 0.47, 0.38, 0.22, 0.04, 0x3a3346, 0.03)
  .rbox(-4.47, 1.43, Z0 + 0.1, 0.42, 0.06, 0.38, 0xfff1e6, 0.03).cyl(-4.26, 0.93, Z0 + 0.38, 0.06, 0.06, 0.03, 0xd9d2c8, 12, 0)
  .cyl(-3.82, 0.93, Z0 + 0.28, 0.06, 0.065, 0.13, 0xffffff, 14).cyl(-3.62, 0.93, Z0 + 0.32, 0.06, 0.065, 0.13, 0xc7a6ff, 14)
  .cyl(-3.15, 0.93, Z0 + 0.3, 0.14, 0.14, 0.3, 0xc8ecf5, 18, 0.02).cyl(-3.15, 1.23, Z0 + 0.3, 0.15, 0.12, 0.05, WOOD, 18, 0)
  .ball(-3.15, 1.0, Z0 + 0.3, 0.1, 0.06, 0.1, 0xd99a5a, 10, 0.05).set({});
room.rbox(-4.6, 1.86, Z0, 1.9, 0.06, 0.3, WOOD, 0.025, 0.02, { wall: 'z' });
for (let i = 0; i < 5; i++) { const x = -4.4 + i * 0.36, h = 0.2 + (i % 2) * 0.08, c = [0xffd98a, 0xf6a68c, 0xa8e0b8, 0xfff4e0, 0xc7a6ff][i];
  room.set({ base: 1.92 }).cyl(x, 1.92, Z0 + 0.15, 0.09, 0.09, h, 0xd8eef2, 14, 0.01).cyl(x, 1.92, Z0 + 0.15, 0.075, 0.075, h * 0.6, c, 12, 0.03).cyl(x, 1.92 + h, Z0 + 0.15, 0.1, 0.1, 0.04, WOOD, 14, 0).set({}); }
const coffeeLed = glow(0x8ff0c8, 0.3, 0.9); coffeeLed.position.set(-4.12, 1.36, Z0 + 0.52); scene.add(coffeeLed);
const steam = [0, 1, 2].map(i => { const s = glow(0xffffff, 0.2, 0.25); scene.add(s); return s; });

// Left wall: bookcase, the session board (cork), the clock, a painting over the sofa.
walls.set({ wall: 'x' });
room.set({ wall: 'x' }).rbox(X0, 0, -4.32, 0.48, 2.46, 0.08, WOOD, 0.03, 0.02).rbox(X0, 0, -2.76, 0.48, 2.46, 0.08, WOOD, 0.03, 0.02).box(X0, 0, -4.3, 0.05, 2.42, 1.6, WOOD_D, 0);
const BOOKS = [0xf28b82, 0xfbbc6a, 0x9ed9a0, 0x8fc8f0, 0xc5a6f0, 0xf6e0a8, 0xf4a6c6, 0x7fc7b0, 0xffffff];
for (const y of [0, 0.6, 1.2, 1.8, 2.38]) {
  room.rbox(X0, y, -4.26, 0.48, 0.07, 1.54, WOOD_L, 0.02, 0.02);
  if (y > 2) continue;
  for (let z = -4.2; z < -2.9;) { const w = 0.06 + R() * 0.07, h = 0.28 + R() * 0.2; if (z + w > -2.82) break;
    room.rbox(X0 + 0.06, y + 0.07, z, 0.33 + R() * 0.06, Math.min(h, 0.5), w, BOOKS[R() * BOOKS.length | 0], 0.012, 0.05, { wall: 'x', base: y }); z += w + (R() < 0.12 ? 0.1 : 0.008); }
}
room.set({ wall: 'x', base: 2.45 }).cyl(X0 + 0.25, 2.45, -3.0, 0.11, 0.13, 0.16, TERRA, 12).ball(X0 + 0.25, 2.72, -3.0, 0.16, 0.16, 0.16, 0x6cc463, 12, 0.04, { wall: 'x', base: 2.45, sway: 0.012, swayFrom: 2.6 })
  .cyl(X0 + 0.25, 2.45, -3.85, 0.07, 0.07, 0.2, 0xf6e0a8, 10).ball(X0 + 0.25, 2.72, -3.85, 0.1, 0.1, 0.1, 0x8fc8f0, 12, 0.02).set({});
walls.rbox(X0, 1.42, -2.24, 0.08, 1.82, 3.08, WOOD_L, 0.05, 0.02);
// The board carries words: on Retina it gets four canvas pixels per grid unit and
// smooth magnification, so its notes read as sharp as the page around it.
const BOARD_K = RETINA ? 4 : 2;
const board = pixelCanvas(240 * BOARD_K, 140 * BOARD_K);
if (RETINA) { board.t.magFilter = THREE.LinearFilter; board.t.anisotropy = 4; }
const boardPane = screen(board.t, 2.84, 1.6); boardPane.rotation.y = Math.PI / 2; boardPane.position.set(X0 + 0.085, 2.33, -0.7); scene.add(boardPane);
walls.rbox(X0, 2.38, 1.18, 0.1, 0.68, 1.24, WOOD, 0.06, 0).rbox(X0, 2.44, 1.24, 0.11, 0.56, 1.12, 0x2a2430, 0.04, 0);
const clock = pixelCanvas(96, 44), clockOff = pixelCanvas(96, 44);
const clockPane = screen(clock.t, 1.04, 0.48); clockPane.rotation.y = Math.PI / 2; clockPane.position.set(X0 + 0.115, 2.72, 1.8); scene.add(clockPane);
const clockGlow = wallGlow(0xff9a4a, 1.9, 1.15, 0.3); clockGlow.rotation.y = Math.PI / 2; clockGlow.position.set(X0 + 0.004, 2.72, 1.8); scene.add(clockGlow);
walls.rbox(X0, 1.58, 3.52, 0.08, 1.08, 1.48, 0xe0aa52, 0.04, 0).box(X0 + 0.06, 1.66, 3.6, 0.03, 0.92, 1.32, 0xa9dcf5, 0)
  .ball(X0 + 0.09, 2.3, 4.5, 0.01, 0.13, 0.13, 0xfff0a8, 12, 0).ball(X0 + 0.09, 1.66, 3.95, 0.02, 0.36, 0.6, 0x86cf7a, 14, 0)
  .ball(X0 + 0.1, 1.66, 4.55, 0.025, 0.28, 0.5, 0x6cbf6a, 14, 0).box(X0 + 0.09, 1.66, 3.6, 0.03, 0.12, 1.32, 0x6cbf6a, 0)
  .rbox(X0 + 0.1, 1.84, 4.08, 0.03, 0.16, 0.16, 0xfff4e0, 0.01, 0).rbox(X0 + 0.11, 1.98, 4.06, 0.03, 0.06, 0.2, 0xf28b78, 0.01, 0);
walls.set({});

// Lounge: a round rug, a plush sofa with a cat asleep on it, a round coffee table and a floor lamp.
room.set({ flat: true }).cyl(-5.5, 0, 4.25, 1.35, 1.35, 0.02, 0xc9b3ec, 40, 0).cyl(-5.5, 0.006, 4.25, 1.1, 1.1, 0.02, 0xe6d9f8, 40, 0).cyl(-5.5, 0.012, 4.25, 0.8, 0.8, 0.02, 0xd4c1f2, 40, 0).set({});
room.set({ wall: 'x' }).rbox(X0 + 0.05, 0.06, 3.15, 0.98, 0.38, 2.2, 0x5fb8a8, 0.1).rbox(X0 + 0.04, 0.36, 3.15, 0.32, 0.66, 2.2, 0x58ad9e, 0.13)
  .rbox(X0 + 0.04, 0.3, 2.98, 1.0, 0.36, 0.26, 0x63bdac, 0.12).rbox(X0 + 0.04, 0.3, 5.18, 1.0, 0.36, 0.26, 0x63bdac, 0.12)
  .rbox(X0 + 0.32, 0.42, 3.24, 0.68, 0.13, 0.96, 0x7fcbbd, 0.06).rbox(X0 + 0.32, 0.42, 4.24, 0.68, 0.13, 0.96, 0x7fcbbd, 0.06)
  .rbox(X0 + 0.34, 0.5, 3.36, 0.16, 0.36, 0.42, 0xffd98a, 0.07).rbox(X0 + 0.34, 0.5, 4.8, 0.16, 0.32, 0.36, 0xf6a08c, 0.07).set({});
for (const [lx, lz] of [[0.12, 3.08], [0.88, 3.08], [0.12, 5.3], [0.88, 5.3]]) room.cyl(X0 + lx, 0, lz, 0.035, 0.035, 0.07, WOOD_D, 8, 0);
room.set({ base: 0 }).cyl(-5.15, 0, 4.3, 0.24, 0.2, 0.04, WOOD, 20).cyl(-5.15, 0.04, 4.3, 0.06, 0.06, 0.28, WOOD, 10).cyl(-5.15, 0.32, 4.3, 0.5, 0.5, 0.06, WOOD_L, 28)
  .set({ base: 0.38 }).rbox(-5.42, 0.38, 3.98, 0.32, 0.05, 0.42, 0x8fc8f0, 0.015).rbox(-5.38, 0.43, 4.02, 0.26, 0.04, 0.36, 0xfbbc6a, 0.015)
  .cyl(-4.95, 0.38, 4.5, 0.06, 0.065, 0.12, 0xfff4e0, 14).cyl(-5.05, 0.38, 4.1, 0.12, 0.12, 0.015, 0xffffff, 18, 0)
  .ball(-5.08, 0.405, 4.08, 0.035, 0.015, 0.035, 0xd99a5a, 8, 0).ball(-5.01, 0.405, 4.14, 0.035, 0.015, 0.035, 0xd99a5a, 8, 0).set({});
room.cyl(-6.62, 0, 2.68, 0.17, 0.15, 0.05, 0x8a6a5a, 16).cyl(-6.62, 0.05, 2.68, 0.025, 0.025, 1.58, 0x8a6a5a, 8, 0);
// Lamp shades glow at night, so they are one unlit mesh with one colour.
const shadeV = new Vox({ plain: true });
shadeV.cyl(-6.62, 1.6, 2.68, 0.27, 0.17, 0.34, 0xffffff, 24, 0);

// A cat, asleep on the sofa. It breathes, and its tail twitches now and then.
const cat = pivot(scene, X0 + 0.66, 0.55, 4.62); cat.rotation.y = 0.5;
{ const v = new Vox({ plain: true }), O = 0xf5ab62, D = 0xd98a46, L = 0xfff1de;
  v.ball(0, 0.12, 0, 0.27, 0.15, 0.21, O, 16, 0).ball(0.04, 0.09, 0.07, 0.2, 0.1, 0.15, L, 14, 0);
  for (const z of [-0.12, 0, 0.12]) v.cr(-0.02, 0.255, z - 0.02, 0.06, 0.02, 0.04, D, 0.01);
  v.ball(0.16, 0.16, 0.13, 0.15, 0.13, 0.14, O, 16, 0).ball(0.24, 0.13, 0.19, 0.07, 0.05, 0.06, L, 10, 0);
  for (const s of [-1, 1]) { const g = new THREE.ConeGeometry(0.05, 0.09, 4); g.rotateZ(s * 0.35 - 0.2); g.translate(0.16 + s * 0.07, 0.3, 0.1 - s * 0.03); v.add(g, D, 0); }
  for (const s of [-1, 1]) v.cr(0.26, 0.17, 0.2 + s * 0.045, 0.012, 0.012, 0.035, 0x5a3a2a, 0.005);
  v.ball(0.29, 0.13, 0.21, 0.015, 0.012, 0.015, 0xff8fa8, 6, 0);
  cat.body = new THREE.Mesh(mergeGeometries(v.g), voxMat); v.g.forEach(g => g.dispose()); v.g = []; cat.add(cat.body);
  cat.tail = pivot(cat, -0.2, 0.06, 0.08); v.ball(0.1, 0, 0.12, 0.06, 0.05, 0.2, O, 10, 0).ball(0.16, 0, 0.3, 0.06, 0.05, 0.06, D, 8, 0);
  cat.tail.add(new THREE.Mesh(mergeGeometries(v.g), voxMat)); v.g.forEach(g => g.dispose()); }

// Beanbags at the front right.
room.ball(5.15, 0.24, 4.25, 0.52, 0.28, 0.5, 0xb9a3e3, 18, 0.02).ball(5.1, 0.42, 4.2, 0.36, 0.16, 0.34, 0xcab8ee, 16, 0.02)
  .ball(6.3, 0.22, 4.85, 0.46, 0.26, 0.46, 0x8fd6c0, 18, 0.02).ball(6.26, 0.38, 4.82, 0.32, 0.14, 0.32, 0xa6e2cf, 16, 0.02);

// Plants: round terracotta pots with puffy crowns that sway a little.
function plant(v, x, z, s = 1, y = 0, seed = 1, kind = 'bush') {
  const r = rng(seed), o = { base: y };
  v.cyl(x, y, z, 0.16 * s, 0.21 * s, 0.34 * s, TERRA, 18, 0.03, o).cyl(x, y + 0.31 * s, z, 0.23 * s, 0.23 * s, 0.07 * s, 0xe8916a, 18, 0, o).cyl(x, y + 0.36 * s, z, 0.19 * s, 0.19 * s, 0.015, 0x7a5236, 14, 0, o);
  const leaf = { base: y, sway: 0.025 * s, swayFrom: y + 0.4 * s, swayOver: 0.6 * s };
  if (kind === 'tall') {
    v.cyl(x, y + 0.36 * s, z, 0.03 * s, 0.025 * s, 0.7 * s, 0x8a6a44, 6, 0, o);
    for (let i = 0; i < 9; i++) { const a = r() * TAU, rr = (0.08 + r() * 0.16) * s, h = (0.65 + i * 0.07 + r() * 0.1) * s;
      v.ball(x + Math.cos(a) * rr, y + h, z + Math.sin(a) * rr, 0.17 * s, 0.11 * s, 0.13 * s, [0x5fb35a, 0x4ea553, 0x72c766, 0x66bd5e][i % 4], 10, 0.05, leaf); }
  } else if (kind === 'flower') {
    for (let i = 0; i < 6; i++) { const a = i * TAU / 6 + r(), rr = 0.1 * s; v.ball(x + Math.cos(a) * rr, y + 0.46 * s, z + Math.sin(a) * rr, 0.11 * s, 0.08 * s, 0.11 * s, 0x6cc463, 10, 0.05, leaf); }
    for (let i = 0; i < 5; i++) { const a = i * TAU / 5 + 0.4, rr = 0.09 * s; v.ball(x + Math.cos(a) * rr, y + 0.56 * s, z + Math.sin(a) * rr, 0.06 * s, 0.05 * s, 0.06 * s, [0xff9ab0, 0xfff1f4, 0xffd36b][i % 3], 8, 0.04, leaf); }
  } else {
    for (let i = 0; i < 6; i++) { const a = i * 1.7 + r(), rr = i ? 0.17 * s : 0, h = (i ? 0.56 : 0.72) * s;
      v.ball(x + Math.cos(a) * rr, y + h, z + Math.sin(a) * rr, 0.22 * s, 0.2 * s, 0.22 * s, [0x5fb35a, 0x6cc463, 0x57ad55, 0x7ccf6a, 0x66bd5e, 0x5aae58][i], 12, 0.04, leaf); }
  }
}
plant(room, 6.4, Z0 + 0.55, 1.6, 0, 3, 'tall'); plant(room, -0.6, Z0 + 0.5, 1.2, 0, 5); plant(room, 6.4, 5, 1.5, 0, 7, 'tall'); plant(room, -3.3, 5.0, 1, 0, 9, 'flower'); plant(room, -3.95, Z0 + 0.32, 0.5, 0.93, 4, 'flower');

// Desks: two rows of three. A bot sits on the -x side facing +x, so its face is lit
// by the screen and turned towards the camera.
const DESKS = [[-3.2, -1.6], [0.6, -1.6], [4.4, -1.6], [-3.2, 2.1], [0.6, 2.1], [4.4, 2.1]].map(([x, z]) => ({ x, z, seat: x - 0.67 }));
for (const z of [-1.6, 2.1]) { const [a, b] = z < 0 ? [0x9ed8b9, 0xbfe6cf] : [0xf6b49a, 0xfbd0bd];
  room.set({ flat: true }).slab(-4.9, 0, z - 1.15, 10.4, 0.018, 2.3, 0.3, a).slab(-4.72, 0.008, z - 0.97, 10.04, 0.016, 1.94, 0.22, b).set({}); }
const deskGlows = [], deskSolids = [];
const MUGS = [0xfff4e0, 0xc7a6ff, 0xf6a68c];
for (const d of DESKS) {
  const { x, z } = d, i = DESKS.indexOf(d);
  room.rbox(x - 0.44, 0.64, z - 0.8, 0.88, 0.075, 1.6, WOOD_L, 0.03, 0.02);
  for (const [lx, lz] of [[-0.4, -0.76], [0.31, -0.76], [-0.4, 0.67], [0.31, 0.67]]) room.rbox(x + lx, 0, z + lz, 0.08, 0.65, 0.08, WOOD, 0.03, 0);
  room.rbox(x - 0.3, 0.12, z + 0.3, 0.66, 0.5, 0.42, CREAM, 0.05, 0.01).rbox(x - 0.32, 0.36, z + 0.34, 0.02, 0.02, 0.34, 0xe8d8bd, 0.008, 0).ball(x - 0.33, 0.46, z + 0.51, 0.025, 0.025, 0.025, 0xf2c14e, 8, 0);
  room.set({ base: 0.715 })
    .rbox(x + 0.02, 0.715, z - 0.14, 0.24, 0.03, 0.28, CREAM, 0.012).rbox(x + 0.1, 0.74, z - 0.04, 0.06, 0.2, 0.08, CREAM, 0.02)
    .rbox(x + 0.02, 0.86, z - 0.43, 0.12, 0.5, 0.86, 0xf4ecdc, 0.05).rbox(x + 0.005, 0.9, z - 0.38, 0.03, 0.42, 0.76, 0x2e3248, 0.015)
    .disc(x + 0.145, 1.1, z, 0.06, 0.012, MUGS[(i + 1) % 3], 'x', 16)
    .rbox(x - 0.37, 0.715, z - 0.27, 0.18, 0.03, 0.54, 0xf7f0e2, 0.012).rbox(x - 0.35, 0.735, z - 0.25, 0.14, 0.015, 0.5, 0xe2d6c2, 0.006)
    .ball(x - 0.29, 0.73, z + 0.4, 0.045, 0.025, 0.035, 0xf7f0e2, 10, 0)
    .rbox(x - 0.1, 0.715, z + 0.3, 0.26, 0.04, 0.34, 0xfffbf2, 0.01, 0.02).rbox(x - 0.08, 0.755, z + 0.33, 0.22, 0.012, 0.28, 0xfff3c4, 0.004, 0)
    .cyl(x + 0.175, 0.715, z + 0.6, 0.055, 0.06, 0.12, MUGS[i % 3], 14).rbox(x + 0.165, 0.75, z + 0.655, 0.02, 0.06, 0.04, MUGS[i % 3], 0.01, 0);
  if (i % 2) room.cyl(x - 0.3, 0.715, z + 0.62, 0.05, 0.06, 0.08, TERRA, 12).ball(x - 0.3, 0.84, z + 0.62, 0.06, 0.06, 0.06, 0x6cc463, 10, 0.05, { base: 0.715, sway: 0.008, swayFrom: 0.8 });
  room.cyl(x + 0.23, 0.715, z - 0.56, 0.09, 0.08, 0.03, 0x8a6a5a, 14).cyl(x + 0.23, 0.745, z - 0.56, 0.016, 0.016, 0.34, 0x8a6a5a, 6, 0).set({});
  shadeV.cyl(x + 0.23, 1.08, z - 0.56, 0.15, 0.08, 0.15, 0xffffff, 18, 0);
  pools.at(x - 0.05, 0.72, z - 0.3, 1.1, 1.3).at(x - 0.15, 0.008, z - 0.2, 2.6, 2.8);
  // The chair.
  const s = d.seat;
  room.rbox(s - 0.25, 0.36, z - 0.25, 0.5, 0.09, 0.5, 0xb8a6e6, 0.045).rbox(s - 0.31, 0.43, z - 0.23, 0.09, 0.56, 0.46, 0xab98dc, 0.045)
    .cyl(s, 0.07, z, 0.03, 0.03, 0.3, 0x7a7088, 8, 0).rbox(s - 0.23, 0.04, z - 0.03, 0.46, 0.04, 0.06, 0x7a7088, 0.015, 0).rbox(s - 0.03, 0.04, z - 0.23, 0.06, 0.04, 0.46, 0x7a7088, 0.015, 0);
  for (const [wx, wz] of [[-0.22, 0], [0.22, 0], [0, -0.22], [0, 0.22]]) room.ball(s + wx, 0.025, z + wz, 0.03, 0.025, 0.03, 0x4a4458, 8, 0);
  blobs.at(x, 0.006, z, 1.25, 2.0).at(s, 0.006, z, 0.85, 0.85);
  const g = glow(0x7fb8ff, 1.3, 0); g.position.set(x - 0.22, 1.02, z); scene.add(g); deskGlows.push(g);
  // What a seated bot's head is behind, for telling a click on the bot from one on its desk.
  for (const [w, h, dd, cx, cy] of [[0.88, 0.72, 1.6, x, 0.36], [0.14, 0.52, 0.86, x + 0.08, 1.11]]) { const m = box(scene, w, h, dd, cx, cy, z, hitMat, false); m.userData.solid = true; deskSolids.push(m); }
}
// Contact shadows under the rest of the furniture.
blobs.at(5.4, 0.006, Z0 + 0.35, 2.6, 1.1).at(-3.65, 0.006, Z0 + 0.4, 2.4, 1.2).at(X0 + 0.3, 0.006, -3.5, 1.0, 2.0).at(X0 + 0.6, 0.006, 4.25, 1.5, 2.8)
  .at(-5.15, 0.03, 4.3, 1.2, 1.2).at(-6.62, 0.006, 2.68, 0.6, 0.6).at(5.15, 0.006, 4.25, 1.4, 1.3).at(6.3, 0.006, 4.85, 1.2, 1.2)
  .at(6.4, 0.006, Z0 + 0.55, 0.9, 0.9).at(-0.6, 0.006, Z0 + 0.5, 0.7, 0.7).at(6.4, 0.006, 5, 0.9, 0.9).at(-3.3, 0.006, 5, 0.6, 0.6);
const blobMesh = blobs.mesh(BLOB_MAT);
pools.at(-6.5, 0.008, 2.9, 3.2, 3.2);
const poolMat = decalMat(0xffb46a, 0, true), poolMesh = pools.mesh(poolMat);
const shadeMat = new THREE.MeshBasicMaterial({ color: 0xffd08a, toneMapped: false }), shadeMesh = new THREE.Mesh(mergeGeometries(shadeV.g), shadeMat); scene.add(shadeMesh);
const floorGlow = wallGlow(0xffb46a, 2.6, 2.2, 0); floorGlow.rotation.y = Math.PI / 2; floorGlow.position.set(X0 + 0.006, 1.7, 2.68); scene.add(floorGlow);

const roomMesh = room.mesh(true), wallMesh = walls.mesh(false), landMesh = land.mesh(false); scene.add(wallMesh, roomMesh, landMesh);

// A little robot vacuum doing laps at the front.
const vac = new THREE.Group(); scene.add(vac);
{ const v = new Vox({ plain: true });
  v.cyl(0, 0.015, 0, 0.27, 0.26, 0.08, 0xfaf3e6, 28, 0).cyl(0, 0.095, 0, 0.18, 0.18, 0.015, 0x8fd6c0, 24, 0).rbox(-0.13, 0.03, 0.2, 0.26, 0.04, 0.06, 0xb9b0a2, 0.02, 0);
  vac.add(v.mesh(false));
  const l = glow(0x4ade80, 0.22, 0.9); l.position.set(0, 0.13, 0.2); vac.add(l);
  const b = new THREE.Mesh(BLOB_GEO, BLOB_MAT); b.scale.set(0.7, 1, 0.7); b.position.y = 0.006; b.renderOrder = 1; vac.add(b); }

// Light through the window: a pane-shaped patch on the floor and a faint beam.
const beamTex = (() => { const c = document.createElement('canvas'); c.width = 4; c.height = 64; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 4, 64); return new THREE.CanvasTexture(c); })();
const patchTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.filter = 'blur(2px)'; x.fillStyle = '#fff';
  for (const [px, py] of [[4, 4], [34, 4], [4, 34], [34, 34]]) x.fillRect(px, py, 26, 26); return new THREE.CanvasTexture(c); })();
function quad(pts, tex) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2)); g.setIndex([0, 3, 1, 1, 3, 2]);
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false }));
}
const patch = quad([[0.3, 0.03, Z0 + 1.2], [2.9, 0.03, Z0 + 1.2], [3.9, 0.03, Z0 + 3.7], [1.3, 0.03, Z0 + 3.7]], patchTex);
const beam = quad([[0.2, 3.25, Z0 + 0.02], [2.8, 3.25, Z0 + 0.02], [3.9, 0.03, Z0 + 3.7], [1.3, 0.03, Z0 + 3.7]], beamTex);
patch.renderOrder = beam.renderOrder = 1; scene.add(patch, beam);
// Motes in the sunbeam by day; fireflies over the grass and round the plants by night.
const dust = glowPoints((() => { const r = rng(4), out = []; for (let i = 0; i < 40; i++) { const f = r(); out.push([0.4 + r() * 2.4 + f * 1.1, 3.1 * (1 - f) + r() * 0.3, Z0 + 0.3 + f * 3.2, 0.05 + r() * 0.04, 0xfff0c8]); } return out; })(), 0.18, 0.5);
const fireflies = glowPoints((() => { const r = rng(8), out = [];
  for (let i = 0; i < 16; i++) out.push([X0 - 0.6 + r() * (RW + 1.5), 0.2 + r() * 0.9, Z0 + RD + 0.5 + r() * 0.6, 0.16 + r() * 0.08, 0xdfff8a]);
  for (let i = 0; i < 10; i++) out.push([X0 + RW + 0.5 + r() * 0.6, 0.2 + r() * 0.9, Z0 + r() * RD, 0.16 + r() * 0.08, 0xdfff8a]);
  for (const [x, z] of [[6.4, Z0 + 0.55], [6.4, 5], [-0.6, Z0 + 0.5], [-3.3, 5]]) for (let i = 0; i < 2; i++) out.push([x + (r() - 0.5) * 0.8, 0.9 + r() * 0.8, z + (r() - 0.5) * 0.8, 0.13, 0xfff09a]);
  return out; })(), 0.45, 1);

// ── Lights and time of day ──────────────────────────────────────────────
// Five lights in all: the sky, the sun (or moon) through the window, a fill from the
// camera's side, and two warm lights for the evening. The desk lamps throw pools of
// light (decals) rather than each being a light every pixel of the room pays for.
const hemi = new THREE.HemisphereLight(); scene.add(hemi);
const sun = new THREE.DirectionalLight(); sun.position.set(-1.5, 10, -12); sun.target.position.set(1.5, 0, 1.5); scene.add(sun, sun.target);
sun.castShadow = true; sun.shadow.mapSize.set(RETINA ? 2048 : 1024, RETINA ? 2048 : 1024); Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 40 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03; sun.shadow.radius = RETINA ? 3 : 2;
const fill = new THREE.DirectionalLight(); fill.position.set(8, 6, 10); scene.add(fill);
const roomLight = new THREE.PointLight(0xffc68a, 0, 15, 1.2); roomLight.position.set(0.5, 3.6, 1); scene.add(roomLight);
const floorLamp = new THREE.PointLight(0xffaa66, 0, 5.5, 1.4); floorLamp.position.set(-6.45, 1.5, 2.8); scene.add(floorLamp);
const TIMES = {
  night: { hemi: [0x9a8fd8, 0x5a3c40, 1.15], sun: [0x9fb2ff, 0.7], fill: [0xffd2b0, 0.55], room: 9, lamp: 3.2, exposure: 1.12, patch: [0x7f92ff, 0.1], beam: [0x7f92ff, 0.05],
    dust: 0, flies: 1, fairy: 1, pool: 0.5, shade: 0xffd08a, glow: 1 },
  day: { hemi: [0xfffaf0, 0xd8b48c, 1.75], sun: [0xfff1d6, 2.6], fill: [0xe2eeff, 0.85], room: 0, lamp: 0, exposure: 1.0, patch: [0xffd08a, 0.36], beam: [0xffe2a8, 0.11],
    dust: 0.9, flies: 0, fairy: 0.22, pool: 0, shade: 0xfbeed8, glow: 0.35 },
};
let time = 'night', shadowDirty = true;
function applyTime(name) {
  time = name; const T = TIMES[name];
  document.body.dataset.time = name;
  hemi.color.set(T.hemi[0]); hemi.groundColor.set(T.hemi[1]); hemi.intensity = T.hemi[2];
  sun.color.set(T.sun[0]); sun.intensity = T.sun[1]; fill.color.set(T.fill[0]); fill.intensity = T.fill[1];
  roomLight.intensity = T.room; floorLamp.intensity = T.lamp; shadeMat.color.set(T.shade); poolMat.opacity = T.pool; floorGlow.material.opacity = T.pool * 0.7;
  renderer.toneMappingExposure = T.exposure;
  patch.material.color.set(T.patch[0]); patch.material.opacity = T.patch[1]; beam.material.color.set(T.beam[0]); beam.material.opacity = T.beam[1];
  dust.material.uniforms.uOpacity.value = T.dust; dust.visible = T.dust > 0; fireflies.material.uniforms.uOpacity.value = T.flies; fireflies.visible = T.flies > 0;
  clouds.visible = name === 'day'; stars.visible = name === 'night';
  fairyLights.material.uniforms.uOpacity.value = T.fairy; clockGlow.material.opacity = 0.3 * T.glow; tvGlow.material.opacity = 0.3 * T.glow;
  shadowDirty = true;
  drawSky(); drawTV();
}
// The view out of the window: hills, a cottage, trees; a sun by day, a moon and a lit
// window by night. Drawn when the time of day changes (the clouds and stars are layers).
function drawSky() {
  const { x, t: tex } = sky, Wd = 256, Hd = 190, night = time === 'night';
  const g = x.createLinearGradient(0, 0, 0, Hd);
  if (night) { g.addColorStop(0, '#1c2150'); g.addColorStop(0.7, '#43397a'); g.addColorStop(1, '#6a4a86'); } else { g.addColorStop(0, '#6ec3f2'); g.addColorStop(0.75, '#bfe8fa'); g.addColorStop(1, '#e8f7fb'); }
  x.fillStyle = g; x.fillRect(0, 0, Wd, Hd);
  const disc = (cx, cy, r, c) => { x.fillStyle = c; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill(); };
  const r = rng(3);
  if (night) {
    for (let i = 0; i < 30; i++) { x.globalAlpha = 0.3 + r() * 0.4; x.fillStyle = '#c8ccff'; x.fillRect(r() * Wd | 0, r() * 110 | 0, 1.2, 1.2); }
    x.globalAlpha = 1; const mg = x.createRadialGradient(196, 42, 4, 196, 42, 46); mg.addColorStop(0, 'rgba(255,240,200,.55)'); mg.addColorStop(1, 'rgba(255,240,200,0)'); x.fillStyle = mg; x.fillRect(140, 0, 116, 100);
    disc(196, 42, 15, '#fff3c8'); disc(203, 37, 13, '#2a2a62');
  } else {
    const sg = x.createRadialGradient(206, 38, 6, 206, 38, 60); sg.addColorStop(0, 'rgba(255,250,215,.95)'); sg.addColorStop(1, 'rgba(255,250,215,0)'); x.fillStyle = sg; x.fillRect(130, 0, 126, 110);
    disc(206, 38, 15, '#fff8d6');
  }
  const hill = (y0, amp, f, ph, c) => { x.fillStyle = c; x.beginPath(); x.moveTo(0, Hd); for (let px = 0; px <= Wd; px += 8) x.lineTo(px, y0 - Math.sin(px * f + ph) * amp); x.lineTo(Wd, Hd); x.fill(); };
  hill(132, 10, 0.02, 1, night ? '#2d2f62' : '#a6dca8'); hill(150, 8, 0.03, 3, night ? '#262856' : '#8ccf86');
  // A cottage on the far hill, and round trees.
  x.fillStyle = night ? '#3d3a6a' : '#fff1dc'; x.fillRect(150, 118, 26, 18);
  x.fillStyle = night ? '#5a3a5a' : '#ec8670'; x.beginPath(); x.moveTo(146, 120); x.lineTo(163, 106); x.lineTo(180, 120); x.fill();
  x.fillStyle = night ? '#ffd27a' : '#9fd8f5'; x.fillRect(156, 123, 6, 6); x.fillRect(166, 123, 6, 6);
  for (const [tx, ty, tr] of [[40, 140, 13], [58, 146, 10], [214, 140, 12], [236, 148, 9], [110, 150, 8]]) { x.fillStyle = night ? '#3a2e4a' : '#9a6a44'; x.fillRect(tx - 1.5, ty, 3, 12); disc(tx, ty - 2, tr, night ? '#22264e' : '#5fb35a'); disc(tx - tr * 0.3, ty - tr * 0.45, tr * 0.55, night ? '#2b3060' : '#78c86c'); }
  x.fillStyle = night ? '#1f2148' : '#77c274'; x.fillRect(0, 168, Wd, 22);
  tex.needsUpdate = true;
}


// ── The bots (Hover's own mascot) ───────────────────────────────────────
// A small boxy bot: a rounded head with a dark visor and two pixel eyes, headphone
// pads, and an antenna bulb whose colour is the session's stage.
const EYE = new THREE.MeshBasicMaterial({ color: 0xaaf6ff, toneMapped: false });
// Rounded unit pieces, scaled to size: the eyes are soft pills and the bulb a ball.
const PILL = new RoundedBoxGeometry(1, 1, 1, 2, 0.45), BALL = new THREE.SphereGeometry(1, 16, 10);
const ringGeo = new THREE.RingGeometry(0.42, 0.52, 40);
const BOTS = [['Andrej', 0x9b6bff], ['Vlad', 0x2fc9b0], ['Moss', 0xff9a4a], ['Nova', 0xff6fae], ['Ada', 0x5aa8ff], ['Rue', 0xb4e04a]];
const BULB = { waking: 0xffd24a, working: 0xc4a2ff, waiting: 0xffb340, done: 0x4ade80, failed: 0xff5b52, stopped: 0x55505f };
const SCREEN = { waking: [0x7fb8ff, 0.25], working: [0x7fb8ff, 0.6], waiting: [0xffb340, 0.6], done: [0x4ade80, 0.42], failed: [0xff5b52, 0.5], stopped: [0, 0] };
const hits = [];
// The bots' bodies: one material for every bot, its colours in the vertices, and each
// joint's pieces merged into one mesh. A bot is about ten draws (it was thirty).
const botMat = new THREE.MeshLambertMaterial({ vertexColors: true });
function part(parent, build, mat = botMat) { const v = new Vox({ plain: true }); build(v); const m = new THREE.Mesh(mergeGeometries(v.g), mat); v.g.forEach(g => g.dispose()); parent.add(m); return m; }
// The bot's shadow: a soft blob on the floor under it, whatever its height.
function footBlob(parent, w, d) { const b = new THREE.Mesh(BLOB_GEO, BLOB_MAT); b.scale.set(w, 1, d); b.renderOrder = 1; parent.add(b); return b; }
const VISOR_C = 0x1d1b30, GLOSS_C = 0x55537e, BLUSH_C = 0xff9fb4;
// The head every bot and helper shares: rounded, with a glossy visor, blush under the
// eyes and round headphone pads.
function botHead(v, main, dark, pale) {
  v.cr(0, 0.22, 0, 0.58, 0.44, 0.48, main, 0.12).cr(0, 0.44, -0.01, 0.44, 0.04, 0.36, pale, 0.02).cr(0, 0.22, -0.235, 0.42, 0.3, 0.03, pale, 0.04)
    .cr(0, 0.21, 0.236, 0.47, 0.3, 0.03, VISOR_C, 0.05).cr(-0.13, 0.32, 0.252, 0.13, 0.026, 0.006, GLOSS_C, 0.01).cr(-0.19, 0.29, 0.252, 0.03, 0.026, 0.006, GLOSS_C, 0.01)
    .cr(-0.155, 0.135, 0.252, 0.06, 0.03, 0.006, BLUSH_C, 0.014).cr(0.155, 0.135, 0.252, 0.06, 0.03, 0.006, BLUSH_C, 0.014);
  for (const s of [-1, 1]) v.disc(s * 0.3, 0.22, 0, 0.11, 0.08, dark, 'x', 18).disc(s * 0.34, 0.22, 0, 0.055, 0.02, pale, 'x', 14);
}
const botColours = color => { const c = new THREE.Color(color); return [color, c.clone().multiplyScalar(0.55).getHex(), c.clone().lerp(new THREE.Color(0xffffff), 0.45).getHex()]; };

class Bot {
  constructor(name, color) {
    this.name = name; this.color = color; this.css = '#' + new THREE.Color(color).getHexString();
    this.t = R() * 10; this.since = 0; this.sinceSeat = 99; this.stage = 'waking'; this.act = null;
    this.x = 0; this.z = 0; this.face = 0; this.yaw = 0; this.path = []; this.seated = false; this.sit = 0; this.walk = 0; this.phase = 0; this.hot = false;
    this.P = { lean: 0, hx: 0, hy: 0, hz: 0, aL: 0, aR: 0, sL: 0, sR: 0, lx: 0, ly: 0 };
    const [main, dark, pale] = botColours(color);
    this.bulbMat = new THREE.MeshBasicMaterial({ color: BULB.waking, toneMapped: false });
    this.mats = [this.bulbMat];
    this.root = new THREE.Group(); scene.add(this.root);
    this.blob = footBlob(this.root, 0.75, 0.62);
    const hips = pivot(this.root, 0, 0.24, 0);
    this.legs = [-1, 1].map(s => { const p = pivot(hips, s * 0.1, 0, 0); part(p, v => v.cr(0, -0.1, 0, 0.13, 0.2, 0.15, dark, 0.05).cr(0, -0.21, 0.03, 0.16, 0.07, 0.22, pale, 0.035)); return p; });
    this.upper = pivot(hips, 0, 0, 0);
    part(this.upper, v => v.cr(0, 0.15, 0, 0.42, 0.3, 0.3, dark, 0.1).cr(0, 0.17, 0.15, 0.2, 0.12, 0.02, pale, 0.01).disc(0, 0.17, 0.162, 0.03, 0.01, BULB.done, 'z', 12));
    this.head = pivot(this.upper, 0, 0.3, 0);
    part(this.head, v => { botHead(v, main, dark, pale); v.cyl(0.14, 0.43, -0.08, 0.018, 0.018, 0.16, dark, 8, 0); });
    const bulb = new THREE.Mesh(BALL, this.bulbMat); bulb.scale.setScalar(0.065); bulb.position.set(0.14, 0.64, -0.08); this.head.add(bulb);
    this.halo = glow(BULB.waking, 0.55, 0.8); this.halo.position.set(0.14, 0.64, -0.08); this.head.add(this.halo); this.mats.push(this.halo.material);
    this.eyes = [-1, 1].map(s => {
      const g = pivot(this.head, s * 0.1, 0.21, 0.258);
      const open = new THREE.Mesh(PILL, EYE); open.scale.set(0.075, 0.11, 0.012); g.add(open);
      const happy = new THREE.Group(); g.add(happy);
      box(happy, 0.055, 0.024, 0.01, -0.018, 0, 0, EYE, false).rotation.z = 0.75;
      box(happy, 0.055, 0.024, 0.01, 0.018, 0, 0, EYE, false).rotation.z = -0.75;
      const shut = box(g, 0.085, 0.022, 0.01, 0, -0.02, 0, EYE, false);
      return { g, open, happy, shut, s };
    });
    this.arms = [-1, 1].map(s => { const p = pivot(this.upper, s * 0.27, 0.27, 0); part(p, v => v.cr(0, -0.1, 0, 0.1, 0.22, 0.12, main, 0.045).ball(0, -0.225, 0, 0.065, 0.06, 0.07, pale, 12, 0)); return p; });
    this.hit = box(this.root, 0.8, 1.3, 0.8, 0, 0.65, 0, hitMat, false); this.hit.userData.bot = this; hits.push(this.hit);
    this.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, toneMapped: false })); this.ring.rotation.x = -Math.PI / 2; this.root.add(this.ring); this.mats.push(this.ring.material);
  }
  place(x, z, seated) { this.x = x; this.z = z; this.seated = seated; this.sit = seated ? 1 : 0; this.yaw = this.face = seated ? Math.PI / 2 : Math.PI; this.sinceSeat = 99; }
  go(path, done) { this.path = path.slice(); this.seated = false; this.arrive = done; }
  sync(stage, act) { if (stage !== this.stage) this.since = 0; this.stage = stage; this.act = act; }
  head3(v) { return v.set(this.x, this.root.position.y + (this.seated ? 1.28 : 1.22), this.z); }
  step(dt) {
    this.t += dt; this.since += dt; this.sinceSeat += dt;
    const t = this.t, P = this.P;
    let walking = false;
    if (this.path.length && this.sit < 0.05) {
      const [px, pz] = this.path[0], dx = px - this.x, dz = pz - this.z, d = Math.hypot(dx, dz), sp = 1.7 * dt;
      if (d <= sp) { this.x = px; this.z = pz; this.path.shift(); if (!this.path.length) { const f = this.arrive; this.arrive = null; f && f(); } }
      else { this.x += dx / d * sp; this.z += dz / d * sp; this.face = Math.atan2(dx, dz); walking = true; }
    }
    this.walk = ease(this.walk, walking ? 1 : 0, 10, dt);
    if (walking) this.phase += dt * 11;
    const seatNow = this.seated && !this.path.length;
    if (seatNow) this.face = Math.PI / 2;
    this.sit = ease(this.sit, seatNow ? 1 : 0, 7, dt);
    this.yaw = angTo(this.yaw, this.face, 9, dt);

    let lean = 0, hx = 0, hy = 0, hz = 0, aL = 0, aR = 0, sL = 0, sR = 0, lx = 0, ly = 0, eyes = 'open', blinkBulb = false, halo = 0.8;
    const sw = Math.sin(this.phase), bulb = BULB[this.stage];
    if (!seatNow) { aL = sw * 0.6 * this.walk; aR = -sw * 0.6 * this.walk; hx = 0.05; if (this.stage === 'done') eyes = 'happy'; }
    else switch (this.stage) {
      case 'waking': {
        const w = this.sinceSeat;
        if (w < 1.6) { aL = aR = -2.9; sL = -0.35; sR = 0.35; lean = -0.14; hx = -0.25; eyes = w < 0.6 ? 'shut' : 'happy'; }
        else { aL = aR = -1.35; hx = 0.08; lx = Math.sin(t * 1.3) * 0.02; }
        blinkBulb = true; break;
      }
      case 'working':
        halo = 0.5 + 0.35 * Math.sin(t * 3); aL = aR = -1.4; lean = 0.08; hx = 0.12;
        if (this.act === 'Thinking') { aR = -2.25; sR = 0.55; hx = -0.2; hz = Math.sin(t * 0.9) * 0.14; ly = 0.02; lx = 0.02; }
        else if (this.act === 'Reading') { hy = Math.sin(t * 1.5) * 0.14; lx = Math.sin(t * 1.5) * 0.022; ly = -0.012; }
        else if (this.act === 'Editing') { aL = -1.4 + Math.sin(t * 22) * 0.14; aR = -1.4 + Math.sin(t * 22 + 2) * 0.14; hx = 0.16; }
        else if (this.act === 'Running') { aL = aR = -1.15; lean = 0.2; hx = 0.05; halo = Math.sin(t * 11) > 0 ? 0.9 : 0.35; }
        break;
      case 'done':
        eyes = 'happy';
        if (this.since < 1.8) { aL = -3 + Math.sin(t * 13) * 0.3; aR = -3 - Math.sin(t * 13) * 0.3; sL = -0.3; sR = 0.3; lean = -0.1; hx = -0.2; }
        else { aL = aR = -2.75; sL = 0.6; sR = -0.6; lean = -0.2; hx = -0.12; hz = Math.sin(t * 0.7) * 0.06; }
        break;
      // Asking the user: a hand up and waving, the bulb blinking amber.
      case 'waiting': blinkBulb = true; aL = -1.4; aR = -2.95 + Math.sin(t * 6) * 0.22; sR = 0.35 + Math.sin(t * 6) * 0.12; lean = -0.06; hx = -0.12; break;
      case 'failed': eyes = 'sad'; blinkBulb = true; aL = aR = -1.5; lean = 0.25; hx = 0.35; break;
      case 'stopped': eyes = 'shut'; halo = 0; aL = aR = -1.55; lean = 0.45 + Math.sin(t * 1.6) * 0.02; hx = 0.42; hz = 0.1; break;
    }
    if (eyes === 'open' && (t % 3.7) < 0.12) eyes = 'shut';
    const k = still ? 30 : 14;
    P.lean = ease(P.lean, lean, k, dt); P.hx = ease(P.hx, hx, k, dt); P.hy = ease(P.hy, hy, k, dt); P.hz = ease(P.hz, hz, k, dt); P.aL = ease(P.aL, aL, k, dt);
    P.aR = ease(P.aR, aR, k, dt); P.sL = ease(P.sL, sL, k, dt); P.sR = ease(P.sR, sR, k, dt); P.lx = ease(P.lx, lx, k, dt); P.ly = ease(P.ly, ly, k, dt);

    const bob = seatNow ? Math.sin(t * 2) * 0.006 : Math.abs(sw) * 0.035 * this.walk;
    this.root.position.set(this.x, this.sit * 0.21 + bob, this.z);
    this.root.rotation.y = this.yaw;
    const legW = sw * 0.6 * this.walk;
    this.legs[0].rotation.x = -Math.PI / 2 * this.sit + legW; this.legs[1].rotation.x = -Math.PI / 2 * this.sit - legW;
    this.upper.rotation.x = P.lean; this.head.rotation.set(P.hx, P.hy, P.hz);
    this.arms[0].rotation.set(P.aL, 0, P.sL); this.arms[1].rotation.set(P.aR, 0, P.sR);
    for (const e of this.eyes) {
      e.g.position.x = e.s * 0.1 + P.lx; e.g.position.y = 0.21 + P.ly;
      e.open.visible = eyes === 'open' || eyes === 'sad'; e.open.scale.y = eyes === 'sad' ? 0.065 : 0.11; e.open.rotation.z = eyes === 'sad' ? -e.s * 0.45 : 0;
      e.happy.visible = eyes === 'happy'; e.shut.visible = eyes === 'shut';
    }
    const on = !blinkBulb || Math.sin(t * 9) > -0.2;
    this.bulbMat.color.set(bulb).multiplyScalar(on ? 1 : 0.35);
    this.halo.material.color.set(bulb); this.halo.material.opacity = on ? halo : 0.05;
    this.ring.position.y = 0.035 - this.root.position.y; this.blob.position.y = 0.007 - this.root.position.y;
    this.ring.material.opacity = ease(this.ring.material.opacity, this.hot ? 0.95 : 0, 12, dt); this.ring.visible = this.ring.material.opacity > 0.02;
  }
  dispose() { scene.remove(this.root); this.mats.forEach(m => m.dispose()); this.root.traverse(o => { if (o.isMesh && o.material === botMat) o.geometry.dispose(); }); hits.splice(hits.indexOf(this.hit), 1); }
}

// ── Helpers: a session's subagents ──────────────────────────────────────
// While a session has subagents out, each is a small bot around its desk doing
// paperwork: writing on a clipboard, stamping it, turning the page and handing a sheet
// in to the desk's tray. They hop out of the session's bot and back into it when done.
// Each is the session bot's colour turned round the hue wheel, with its own eye colour
// and a cap, so they read as its team and not as sessions of their own (they can't be
// clicked; the desk and the bot still can).
const MINI = 0.46, MINI_HUE = [0.5, 0.17, -0.17, 0.33], MINI_EYE = [0xffe08a, 0xaaf6ff, 0xc8ffb0, 0xffc8ea];
// Where they stand, from the desk's centre: on the camera's sides of it, clear of the
// chair and of the walk between the rows.
const MINI_SPOTS = [[0.72, -0.36], [0.72, 0.42], [0.06, 1.08], [-0.62, 1.02]];
const PAPER = new THREE.MeshLambertMaterial({ color: 0xfffbf0 });
const INK = new THREE.MeshBasicMaterial({ color: 0xd8443a });
// What a helper does, in turn, and for how long (s). Each starts at a different point.
const DUTIES = [['write', 2.6], ['stamp', 1.6], ['write', 2.2], ['flip', 0.9], ['write', 1.8], ['file', 1.5]];
const smooth = f => f * f * (3 - 2 * f);
const minis = [], sheets = [];

class Mini {
  constructor(s, slot) {
    this.s = s; this.slot = slot; this.t = R() * 10; this.out = 0; this.leaving = false; this.gone = false;
    this.duty = slot * 2 % DUTIES.length; this.dutyT = 0; this.tossed = false;
    this.P = { lean: 0, hx: 0, hy: 0, aL: 0, aR: 0, sL: 0, sR: 0, leg: 0 };
    const hsl = {}; new THREE.Color(s.b.color).getHSL(hsl);
    const color = new THREE.Color().setHSL((hsl.h + MINI_HUE[slot] + 1) % 1, Math.min(1, hsl.s * 0.9), Math.min(0.7, hsl.l + 0.06));
    const [main, dark, pale] = botColours(color.getHex());
    this.eyeMat = new THREE.MeshBasicMaterial({ color: MINI_EYE[slot], toneMapped: false });
    this.mats = [this.eyeMat];
    this.root = new THREE.Group(); this.root.scale.setScalar(0.001); scene.add(this.root);
    this.blob = footBlob(this.root, 0.8, 0.7);
    const hips = pivot(this.root, 0, 0.24, 0);
    this.legs = [-1, 1].map(k => { const p = pivot(hips, k * 0.1, 0, 0); part(p, v => v.cr(0, -0.1, 0, 0.13, 0.2, 0.15, dark, 0.05).cr(0, -0.21, 0.03, 0.16, 0.07, 0.22, pale, 0.035)); return p; });
    this.upper = pivot(hips, 0, 0, 0);
    part(this.upper, v => v.cr(0, 0.15, 0, 0.42, 0.3, 0.3, dark, 0.1).cr(0, 0.17, 0.15, 0.2, 0.12, 0.02, pale, 0.01));
    this.head = pivot(this.upper, 0, 0.3, 0);
    // The cap and its brim, over the shared head.
    part(this.head, v => { botHead(v, main, dark, pale); v.cr(0, 0.47, 0, 0.62, 0.08, 0.52, pale, 0.04).cr(0, 0.455, 0.32, 0.46, 0.03, 0.16, pale, 0.014).cyl(-0.14, 0.5, -0.08, 0.016, 0.016, 0.12, dark, 8, 0); });
    part(this.head, v => { for (const k of [-1, 1]) v.cr(k * 0.1, 0.21, 0.258, 0.075, 0.11, 0.012, 0xffffff, 0.03); v.ball(-0.14, 0.65, -0.08, 0.05, 0.05, 0.05, 0xffffff, 12, 0); }, this.eyeMat);
    this.arms = [-1, 1].map(k => { const p = pivot(this.upper, k * 0.27, 0.27, 0); part(p, v => v.cr(0, -0.1, 0, 0.1, 0.22, 0.12, main, 0.045).ball(0, -0.225, 0, 0.065, 0.06, 0.07, pale, 12, 0)); return p; });
    this.pencil = part(this.arms[1], v => v.cr(0, -0.26, 0.07, 0.035, 0.035, 0.18, 0xf2c14a, 0.012).cr(0, -0.26, 0.165, 0.036, 0.036, 0.03, 0xff9fb4, 0.012));
    this.stamp = pivot(this.arms[1], 0, -0.29, 0.02);
    part(this.stamp, v => v.cr(0, 0, 0, 0.05, 0.1, 0.05, dark, 0.02).ball(0, 0.06, 0, 0.04, 0.035, 0.04, dark, 10, 0).cr(0, -0.06, 0, 0.12, 0.04, 0.12, 0xd8443a, 0.015));
    // The clipboard is held against the chest, tilted up towards the face. Its top
    // sheet takes the stamp's mark and turns over the clip, leaving a clean one.
    this.board = pivot(this.upper, 0, 0.13, 0.27); this.board.rotation.x = -0.55;
    part(this.board, v => v.cr(0, 0, 0, 0.34, 0.02, 0.42, 0xc8915c, 0.008).cr(0, 0.016, -0.01, 0.3, 0.012, 0.36, 0xfffbf0, 0.004).cr(0, 0.026, 0.19, 0.13, 0.035, 0.05, 0xc8ccd6, 0.012));
    this.page = pivot(this.board, 0, 0.025, 0.17);
    part(this.page, v => v.box(-0.15, -0.003, -0.36, 0.3, 0.006, 0.36, 0xfffbf0, 0));
    this.mark = box(this.page, 0.09, 0.004, 0.07, 0.05, 0.005, -0.24, INK, false); this.mark.visible = false;
    this.yaw = 0;
  }
  // Where it stands, and where it hops from and back to: just in front of the bot.
  spot() { const d = DESKS[this.s.desk], [ox, oz] = MINI_SPOTS[this.slot]; return [d.x + ox, d.z + oz, d]; }
  step(dt) {
    this.t += dt; const t = this.t, P = this.P, b = this.s.b;
    this.out = still ? (this.leaving ? 0 : 1) : Math.max(0, Math.min(1, this.out + dt / 0.6 * (this.leaving ? -1 : 1)));
    if (this.leaving && this.out <= 0) { this.gone = true; return; }
    const [px, pz, d] = this.spot(), bx = b.x + 0.32, bz = b.z, f = smooth(this.out), hop = this.out < 1;
    this.root.position.set(bx + (px - bx) * f, Math.sin(Math.PI * this.out) * 0.42, bz + (pz - bz) * f);
    this.root.scale.setScalar(MINI * Math.max(0.001, Math.min(1, this.out * 1.8)));
    const desk = Math.atan2(d.x - px, Math.max(d.z - 0.6, Math.min(d.z + 0.6, pz)) - pz);
    // At work it turns three-quarters to the room (the camera looks from +x, +z), so
    // its clipboard, pencil and stamp show rather than its back.
    const work = Math.PI / 4 + (this.slot % 2 ? 0.55 : -0.55);
    const face = !hop ? work : this.leaving ? Math.atan2(bx - px, bz - pz) : Math.atan2(px - bx, pz - bz);
    this.yaw = this.out < 0.05 && !this.leaving ? face : angTo(this.yaw, face, 10, dt);

    let lean = 0, hx = 0.28, hy = 0, aL = -1.0, aR = -1.15, sL = 0.35, sR = -0.3, leg = 0, name = 'write';
    if (hop) { aL = aR = -2.7; sL = -0.3; sR = 0.3; hx = -0.15; leg = -0.6 * Math.sin(Math.PI * this.out); }
    else {
      this.dutyT += dt;
      let [n, len] = DUTIES[this.duty];
      if (this.dutyT >= len) {
        // A new page after the turn, and a fresh hand-in after a file.
        if (n === 'flip') { this.page.rotation.x = 0; this.mark.visible = false; }
        this.duty = (this.duty + 1) % DUTIES.length; this.dutyT = 0; this.tossed = false; [n, len] = DUTIES[this.duty];
      }
      name = n; const u = this.dutyT, w = still ? 0 : 1;
      if (n === 'write') { aR = -1.15 + Math.sin(t * 16) * 0.07 * w; sR = -0.32 + Math.sin(t * 6.5) * 0.09 * w; hy = Math.sin(t * 0.8) * 0.08 * w; }
      else if (n === 'stamp') {
        // Up, down hard, a beat on the paper; twice.
        const c = (u / 0.8) % 1;
        aR = c < 0.55 ? -1.1 - smooth(c / 0.55) * 1.1 : c < 0.68 ? -2.2 + (c - 0.55) / 0.13 * 1.15 : -1.05;
        sR = -0.34; lean = c >= 0.68 && c < 0.8 ? 0.06 : 0; hx = 0.34;
        if (c >= 0.68) this.mark.visible = true;
      }
      else if (n === 'flip') { aR = -1.7; sR = -0.4; hx = 0.18; this.page.rotation.x = smooth(Math.min(1, u / (len * 0.75))) * Math.PI; }
      else if (n === 'file') {
        // Lifts the board, sends the top sheet to the desk's tray, and bows a little.
        aL = -1.45; aR = -1.6; hx = 0.05; lean = u > 0.5 && u < 1.1 ? -0.08 : 0;
        if (!this.tossed && u > 0.35) { this.tossed = true; if (!still) toss(this.board.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(d.x + 0.03, 0.77, d.z + 0.47)); }
      }
      leg = Math.max(0, Math.sin(t * 2.2 + this.slot)) * 0.12 * w;
    }
    const k = still ? 30 : 14;
    P.lean = ease(P.lean, lean, k, dt); P.hx = ease(P.hx, hx, k, dt); P.hy = ease(P.hy, hy, k, dt); P.aL = ease(P.aL, aL, k, dt);
    P.aR = ease(P.aR, aR, k, dt); P.sL = ease(P.sL, sL, k, dt); P.sR = ease(P.sR, sR, k, dt); P.leg = ease(P.leg, leg, k, dt);
    this.root.rotation.y = this.yaw;
    this.root.position.y += !hop && !still ? Math.sin(t * 3 + this.slot) * 0.008 : 0;
    this.blob.position.y = (0.007 - this.root.position.y) / this.root.scale.x;
    this.legs[0].rotation.x = P.leg; this.legs[1].rotation.x = hop ? P.leg : -P.leg * 0.3;
    this.upper.rotation.x = P.lean; this.head.rotation.set(P.hx, P.hy, 0);
    this.arms[0].rotation.set(P.aL, 0, P.sL); this.arms[1].rotation.set(P.aR, 0, P.sR);
    // The clipboard comes out once it has landed, and goes away before it hops back.
    this.board.visible = !hop; this.pencil.visible = !hop && name !== 'stamp'; this.stamp.visible = !hop && name === 'stamp';
    this.eyeMat.color.set(MINI_EYE[this.slot]).multiplyScalar((t % 4.1) < 0.12 ? 0.3 : 1);
  }
  dispose() { scene.remove(this.root); this.mats.forEach(m => m.dispose()); this.root.traverse(o => { if (o.isMesh && (o.material === botMat || o.material === this.eyeMat)) o.geometry.dispose(); }); }
}
// A sheet on its way from a clipboard to the desk's tray, in an arc.
function toss(from, to) { const m = new THREE.Mesh(unit, PAPER); m.scale.set(0.13, 0.006, 0.16); m.castShadow = false; scene.add(m); sheets.push({ m, from, to, t: 0 }); }
function stepSheets(dt) {
  for (let i = sheets.length - 1; i >= 0; i--) {
    const p = sheets[i]; p.t += dt / 0.7; const f = Math.min(1, p.t);
    p.m.position.lerpVectors(p.from, p.to, f); p.m.position.y += Math.sin(Math.PI * f) * 0.35;
    p.m.rotation.set(Math.sin(f * 9) * 0.4 * (1 - f), f * 4, 0);
    // It lies on the pile a moment, then is part of it.
    if (p.t >= 1.4) { scene.remove(p.m); sheets.splice(i, 1); }
  }
}
// The subagents a session has out now: its live turn's subagent steps not yet ended,
// once its bot is at its desk.
function subagentsOut(s) {
  if (!busy(s) || !s.b.seated || s.b.path.length) return 0;
  return Math.min(MINI_SPOTS.length, (last(s).steps || []).map(stepOf).filter(x => x.k === 'agent' && !ended(x)).length);
}
function syncMinis(s) {
  const mine = minis.filter(m => m.s === s && !m.leaving), want = subagentsOut(s);
  mine.slice(want).forEach(m => m.leaving = true);
  for (let n = mine.length; n < want; n++) {
    const used = new Set(minis.filter(m => m.s === s).map(m => m.slot)), slot = MINI_SPOTS.findIndex((_, i) => !used.has(i));
    if (slot < 0) break;
    minis.push(new Mini(s, slot));
  }
}



// ── Sessions ────────────────────────────────────────────────────────────
// In Hover the page is shown in the Mac app's WKWebView: the sessions come from Hover as state
// messages, and what the user asks for goes back as messages. Opened on its own in
// a browser it plays with demo sessions instead, so the design can be looked at.
const host = window.hoverHost || window.chrome?.webview || null;
if (host) document.body.classList.add('host');
const min = 60e3, T0 = Date.now();
const DONE_TEXT = 'Done. Settings now keeps the Kiro model and effort you pick, and the Kiro page reads them when a task starts.\n\nI changed Settings.cs only. The build is clean and all 81 tests pass.';
let defaultFolder = host ? null : 'B:\\hover', canStart = true, maxRunning = 3;
// The host has a browser of its own (the Mac's), which the agents drive and the desk's
// Browser panel shows; otherwise the panel is an iframe.
let hostBrowser = false;
// Each agent has a desktop of its own (a Cua Space) the Screen panel shows; the office is
// in its own window rather than the notch.
let spacesOn = !host, inWindow = false;
// Agents may ask other agents for help (the backend's helpers server; not on Windows).
let helpersOK = !host;
// The agent tools, in the picker's order. Hover says which are installed and signed in.
const TOOLS = { kiro: ['Kiro', '#b48cff'], codex: ['Codex', '#3fd6a0'], cursor: ['Cursor', '#7cc0ff'], opencode: ['OpenCode', '#e8e8ec'], claude: ['Claude Code', '#d97757'], agy: ['Antigravity', '#3186ff'] };
// Each tool's own logo, only to show which tool is picked (from the MIT-licensed
// LobeHub icon set; the marks belong to their owners).
const LOGOS = {
  kiro: '<svg viewBox="0 0 24 24"><path fill-rule="evenodd" d="M4.594 6.677C6.67-2.226 18.746-2.211 21.16 6.632c.353 1.297 1.725 7.582-1.673 13.747-1.545 2.797-5.841 5.49-6.99 1.883C8.6 25.477 3.315 24.1 5.789 18.609l-.318.143c-3.57 1.305-3.863-1.208-3.173-2.513.45-.84.727-1.335.937-1.897.353-.975.458-1.568.593-2.498.27-1.837.277-3.607.765-5.167zm8.37.01a.92.92 0 00-.81.428c-.217.323-.33.825-.33 1.462 0 .705.15 1.89 1.14 1.89h.008c.757 0 1.214-.705 1.214-1.89 0-.622-.127-1.125-.367-1.455a1.014 1.014 0 00-.855-.435zm4.08 0a.92.92 0 00-.81.428c-.217.323-.33.825-.33 1.462 0 .705.15 1.89 1.14 1.89h.008c.757 0 1.215-.705 1.215-1.89 0-.622-.128-1.125-.368-1.455a1.014 1.014 0 00-.855-.435z"/></svg>',
  codex: '<svg viewBox="3 2.9 18 18.2"><defs><linearGradient id="cg$" x1="12" x2="12" y1="3" y2="21" gradientUnits="userSpaceOnUse"><stop stop-color="#B1A7FF"/><stop offset=".5" stop-color="#7A9DFF"/><stop offset="1" stop-color="#3941FF"/></linearGradient></defs><path fill="url(#cg$)" d="M9.064 3.344a4.578 4.578 0 012.285-.312c1 .115 1.891.54 2.673 1.275.01.01.024.017.037.021a.09.09 0 00.043 0 4.55 4.55 0 013.046.275l.047.022.116.057a4.581 4.581 0 012.188 2.399c.209.51.313 1.041.315 1.595a4.24 4.24 0 01-.134 1.223.123.123 0 00.03.115c.594.607.988 1.33 1.183 2.17.289 1.425-.007 2.71-.887 3.854l-.136.166a4.548 4.548 0 01-2.201 1.388.123.123 0 00-.081.076c-.191.551-.383 1.023-.74 1.494-.9 1.187-2.222 1.846-3.711 1.838-1.187-.006-2.239-.44-3.157-1.302a.107.107 0 00-.105-.024c-.388.125-.78.143-1.204.138a4.441 4.441 0 01-1.945-.466 4.544 4.544 0 01-1.61-1.335c-.152-.202-.303-.392-.414-.617a5.81 5.81 0 01-.37-.961 4.582 4.582 0 01-.014-2.298.124.124 0 00.006-.056.085.085 0 00-.027-.048 4.467 4.467 0 01-1.034-1.651 3.896 3.896 0 01-.251-1.192 5.189 5.189 0 01.141-1.6c.337-1.112.982-1.985 1.933-2.618.212-.141.413-.251.601-.33.215-.089.43-.164.646-.227a.098.098 0 00.065-.066 4.51 4.51 0 01.829-1.615 4.535 4.535 0 011.837-1.388zm3.482 10.565a.637.637 0 000 1.272h3.636a.637.637 0 100-1.272h-3.636zM8.462 9.23a.637.637 0 00-1.106.631l1.272 2.224-1.266 2.136a.636.636 0 101.095.649l1.454-2.455a.636.636 0 00.005-.64L8.462 9.23z"/></svg>',
  cursor: '<svg viewBox="0 0 24 24"><path fill-rule="evenodd" d="M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z"/></svg>',
  // OpenCode's hollow square, drawn for Hover in its style (the same as the notch's).
  opencode: '<svg viewBox="0 0 24 24"><path fill-rule="evenodd" d="M4 2h16v20H4zM8 6v12h8V6zM8 12h8v6H8z"/></svg>',
  // Claude Code's spark (LobeHub Icons, as the Rust app's marks.slint has it), on Anthropic's clay tile.
  claude: '<svg viewBox="0 0 24 24"><path d="M4.709,15.955 L9.429,13.308 L9.509,13.078 L9.429,12.95 L9.2,12.95 L8.41,12.902 L5.712,12.829 L3.373,12.732 L1.107,12.61 L0.536,12.489 L0,11.784 L0.055,11.432 L0.535,11.111 L1.221,11.171 L2.741,11.274 L5.019,11.432 L6.671,11.529 L9.12,11.784 L9.509,11.784 L9.564,11.627 L9.43,11.529 L9.327,11.432 L6.969,9.836 L4.417,8.148 L3.081,7.176 L2.357,6.685 L1.993,6.223 L1.835,5.215 L2.491,4.493 L3.372,4.553 L3.597,4.614 L4.49,5.3 L6.398,6.776 L8.889,8.609 L9.254,8.913 L9.399,8.81 L9.418,8.737 L9.254,8.463 L7.899,6.017 L6.453,3.527 L5.809,2.495 L5.639,1.876 C5.574,1.638 5.539,1.393 5.535,1.147 L6.283,0.134 L6.696,0 L7.692,0.134 L8.112,0.498 L8.732,1.912 L9.734,4.141 L11.289,7.171 L11.745,8.069 L11.988,8.901 L12.079,9.156 L12.237,9.156 L12.237,9.01 L12.365,7.304 L12.602,5.209 L12.832,2.514 L12.912,1.754 L13.288,0.844 L14.035,0.352 L14.619,0.632 L15.099,1.317 L15.032,1.761 L14.746,3.612 L14.187,6.515 L13.823,8.457 L14.035,8.457 L14.278,8.215 L15.263,6.909 L16.915,4.845 L17.645,4.025 L18.495,3.121 L19.042,2.69 L20.075,2.69 L20.835,3.819 L20.495,4.985 L19.431,6.332 L18.55,7.474 L17.286,9.174 L16.496,10.534 L16.569,10.644 L16.757,10.624 L19.613,10.018 L21.156,9.738 L22.997,9.423 L23.83,9.811 L23.921,10.206 L23.593,11.013 L21.624,11.499 L19.315,11.961 L15.876,12.774 L15.834,12.804 L15.883,12.865 L17.432,13.011 L18.094,13.047 L19.716,13.047 L22.736,13.272 L23.526,13.794 L24,14.432 L23.921,14.917 L22.706,15.537 L21.066,15.148 L17.237,14.238 L15.925,13.909 L15.743,13.909 L15.743,14.019 L16.836,15.087 L18.842,16.897 L21.351,19.227 L21.478,19.805 L21.156,20.26 L20.816,20.211 L18.611,18.554 L17.76,17.807 L15.834,16.187 L15.706,16.187 L15.706,16.357 L16.15,17.006 L18.495,20.527 L18.617,21.607 L18.447,21.96 L17.839,22.173 L17.171,22.051 L15.797,20.126 L14.382,17.959 L13.239,16.016 L13.099,16.096 L12.425,23.35 L12.109,23.72 L11.38,24 L10.773,23.539 L10.451,22.792 L10.773,21.316 L11.162,19.392 L11.477,17.862 L11.763,15.962 L11.933,15.33 L11.921,15.288 L11.781,15.306 L10.347,17.273 L8.167,20.218 L6.441,22.063 L6.027,22.227 L5.31,21.857 L5.377,21.195 L5.778,20.606 L8.166,17.57 L9.606,15.688 L10.536,14.602 L10.53,14.444 L10.475,14.444 L4.132,18.56 L3.002,18.706 L2.515,18.25 L2.576,17.504 L2.807,17.261 L4.715,15.949 L4.709,15.955 L4.709,15.955 Z"/></svg>',
  // Antigravity's arch (LobeHub Icons, MIT; the Rust app's marks.slint has it too), in Google's blue.
  agy: '<svg viewBox="0 1 24 22.4"><path d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z"/></svg>',
};
// The gradient id has to be unique on the page, and the logo shows twice.
let logoN = 0;
const logo = id => (LOGOS[id] || LOGOS.kiro).replaceAll('cg$', 'cg' + logoN++);
// The demo's own list, until Hover sends the real ones.
let tools = Object.keys(TOOLS).map(id => ({ id, name: TOOLS[id][0], ready: true, hint: '', access: 'full', readOnly: id !== 'codex', models: [{ id: 'auto', name: 'Auto' }, { id: 'm1', name: 'GPT-6 Astra' }], model: 'm1', efforts: ['low', 'medium', 'high'], effort: 'high' })), newTool = 'kiro', toolPicked = false;
// The access the new-task box picked, by tool, for the tasks it starts next.
const newAccess = {};
// What Git says about each folder the box picked (inspectFolder), and the user's own
// branch choice for it. Unpicked, a folder another agent is busy in gets its own
// branch: two agents in one checkout edit the same files.
const folderInfo = {}, folderAsked = {}, branchPicked = {};
let helpersPicked = false;
const ownBranchOf = f => { const i = folderInfo[f]; return !!i?.ownBranch && (branchPicked[f] ?? i.others > 0); };
function askFolder(f) {
  if (!f || folderInfo[f] || Date.now() - (folderAsked[f] || 0) < 5000) return;
  folderAsked[f] = Date.now();
  if (host) host.postMessage({ type: 'inspectFolder', folder: f });
  else setTimeout(() => { folderInfo[f] = { folder: f, ok: true, git: true, commit: true, ownBranch: true, branch: 'main', changes: 2, others: sessions.filter(s => busy(s) && s.folder === f).length }; renderNew(); }, 120);
}
const newAccessOf = x => { const a = newAccess[x.id] || x.access; return ACCESS[a] && (a !== 'read' || x.readOnly) ? a : 'full'; };
const toolOf = s => tools.find(x => x.id === (s?.tool || 'kiro')) || tools[0];
// The tool shows as its own logo, never its name (that is in the tooltip).
const badge = id => `<span class="lg mini ${TOOLS[id] ? id : 'kiro'}" title="${(TOOLS[id] || TOOLS.kiro)[0]}" role="img" aria-label="${(TOOLS[id] || TOOLS.kiro)[0]}">${logo(id)}</span>`;
let sessions = host ? [] : demo();
if (!host) sessions.forEach((s, i) => s.tool = ['kiro', 'codex', 'kiro', 'cursor', 'codex', 'codex'][i]);
let nextId = 7, sel = null, drawerOpen = false, panel = null, newFolder = defaultFolder, firstState = true;
const timers = {}, leaving = [];
const last = s => { for (let i = s.turns.length - 1; i >= 0; i--) if (!s.turns[i].queued) return s.turns[i]; return s.turns[0]; };
const busy = s => ['waking', 'working', 'waiting'].includes(last(s).stage);
// viewing: a session from the history, shown in the chat without a desk. A reply to
// it brings it back (pendingKey is the one waited for).
let viewing = null, pendingKey = null, history = [];
// The new-task circle: 'rest' (the circle), 'pick' (the logos out) or 'open' (the box).
let fab = 'rest';
const cur = () => viewing || sessions.find(s => s.id === sel);
const short = f => (f || '').split(/[\\/]/).pop();
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ago = ms => { const m = Math.round((Date.now() - ms) / min); return m < 1 ? 'now' : m < 60 ? `${m} min ago` : m < 24 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const WORD = { waking: 'Starting', working: 'Working', waiting: 'Waiting for you', done: 'Done', failed: 'Couldn’t finish', stopped: 'Stopped' };

function demo() {
  const F = 'B:\\hover';
  return [
    { id: 1, key: 'demo-1', bot: 0, desk: 0, title: 'Add refresh token expiry', folder: F, ctx: 31, ext: { Orch: { Delegation: true } }, space: { name: 'hover-hover-1a2b3c', project: 'hover', phase: 'ready', line: 'The project’s desktop is ready.', with: [2, 3] }, apps: { pids: [5150], bundles: ['dev.example.demo'], names: ['Demo'] }, turns: [{ prompt: 'Refresh tokens never expire. Make them expire after 30 days and return 401 when one is used after that.', stage: 'working', act: 'Reading', file: 'src/auth/refresh.ts', target: 'src/auth/refresh.ts', t0: T0 - 1.4 * min, woke: 2.3,
      steps: [['read', 'Read src/auth/session.ts'], ['read', 'Read src/auth/refresh.ts'], { k: 'web', verb: 'Opened', cmd: 'http://localhost:5173/login', status: 'completed', ms: 1200 },
        { k: 'screen', verb: 'Opened', cmd: 'Demo', status: 'completed' }, { k: 'screen', verb: 'Clicked', cmd: 'Name', status: 'completed' }, { k: 'screen', verb: 'Typed', cmd: '“Ada”', status: 'completed' },
        { k: 'agent', verb: 'Subagent', agent: 'explore', cmd: 'Find every caller of refresh()', status: 'in_progress' }, { k: 'agent', verb: 'Subagent', agent: 'test-writer', cmd: 'Write tests for expired tokens', status: 'in_progress' }], final: 'Done. Refresh tokens now expire after 30 days, and using an expired one returns 401.\n\nI changed refresh.ts and added two tests. All 83 tests pass.' }] },
    { id: 2, key: 'demo-2', bot: 1, desk: 1, title: 'Fix the notch flicker on resize', folder: 'B:\\Hover\\worktrees\\hover-3fa29c1e', project: F, ctx: 48,
      ext: { Workspace: { Kind: 'worktree', Source: F, Branch: 'hover/fix-notch-flicker-3fa2', Base: 'main' } }, checks: { watching: false, rounds: 0, state: 'fail', fail: 2, pass: 5, pending: 0, url: 'https://github.com/example/hover/pull/42' }, turns: [{ prompt: 'The notch blinks when I change the workspace size in Settings. Find out why and fix it.', stage: 'done', t0: T0 - 26 * min, woke: 2.1, took: 3 * min + 12e3,
      steps: [{ k: 'read', verb: 'Read', name: 'Notch.cs', dir: 'src/Hover/Owl', status: 'completed' }, { k: 'read', verb: 'Read', name: 'HostWindow.cs', dir: 'src/Hover/Interop', status: 'completed' },
        { k: 'search', verb: 'Searched', cmd: 'SetWindowPos(', status: 'completed' },
        { k: 'edit', verb: 'Edited', name: 'Notch.cs', dir: 'src/Hover/Owl', status: 'completed', add: 2, del: 1, ms: 2100, diff: '  private void Layout()\n- _window.Width = w; _window.Left = x;\n+ _window.PlaceDevice(x, top, w, h);\n+ // size and place in one call' },
        { k: 'run', verb: 'Ran', cmd: 'dotnet test .\\Hover.slnx -c Release', status: 'completed', exit: 0, ms: 14e3, out: 'Passed!  - Failed: 0, Passed: 81, Skipped: 0\nDuration: 13.8 s - Hover.Tests.dll (net10.0)' }],
      answer: 'The notch window was resized and moved in **two separate calls**, so for one frame it had the new size at the old place. That is the blink.\n\n- Size and position now go through one `SetWindowPos`.\n- Build clean, **81/81** tests pass.\n\n```csharp\n_window.PlaceDevice(x, s.Work.Top, w, h);\n```' }] },
    { id: 3, key: 'demo-3', bot: 2, desk: 3, title: 'Tests for the calendar reader', folder: F, ctx: 12, arrive: true, turns: [{ prompt: 'Write tests for Calendar.cs covering all-day events and repeating events.', stage: 'waking', t0: T0, steps: [], target: 'tests/Hover.Tests/CalendarTests.cs' }] },
    { id: 4, key: 'demo-4', bot: 3, desk: 4, title: 'Upgrade three.js to 0.171', folder: 'B:\\site', ctx: 22, turns: [{ prompt: 'Upgrade three to 0.171 and fix anything that breaks.', stage: 'failed', t0: T0 - 2.3 * 60 * min, woke: 2.4, took: 48e3, steps: [['read', 'Read package.json'], ['run', 'Ran npm install three@0.171.0', 'failed']],
      answer: 'I couldn\'t finish. npm install stopped with a peer dependency conflict: @react-three/fiber 8 needs three 0.170 or older.\n\nReply "upgrade fiber too" and I will move both together.' }] },
    { id: 5, key: 'demo-5', bot: 4, desk: 2, title: 'Upgrade the office to three.js 0.171', folder: 'B:\\site', ctx: 9,
      ask: { id: 'a1', kind: 'execute', title: 'Wants to run a command', line: 'Wants to run npm install', command: 'npm install three@0.171.0', reason: 'Installs packages or uses the network', danger: false, allow: 'Run', more: 0 },
      turns: [{ prompt: 'Upgrade three to 0.171 and fix anything that breaks.', stage: 'waiting', act: 'Running', file: 'npm install three@0.171.0', t0: T0 - 0.6 * min, woke: 2, steps: [['read', 'Read package.json'], ['run', 'Running npm install three@0.171.0']] }] },
    // A helper Andrej asked for: a bot at a desk of its own, shown under Andrej on the task board.
    { id: 6, key: 'demo-6', bot: 5, desk: 5, title: 'Write tests for expired refresh tokens', folder: F, ctx: 6, ext: { Orch: { Parent: 'demo-1', Depth: 1 } },
      turns: [{ prompt: 'Write tests for refresh tokens older than 30 days: each must get a 401.', stage: 'working', act: 'Editing', file: 'tests/refresh.test.ts', target: 'tests/refresh.test.ts', t0: T0 - 0.9 * min, woke: 2.2, steps: [['read', 'Read src/auth/refresh.ts']] }] },
  ];
}

function pathIn(d) { return [[DOOR.x, 0.25], [d.seat + 0.05, 0.25], [d.seat + 0.05, d.z]]; }
function pathOut(d) { return [[d.seat + 0.05, 0.25], [DOOR.x, 0.25], [DOOR.x, Z0 + 0.1]]; }
function spawn(s, walkIn) {
  const [name, color] = BOTS[s.bot % BOTS.length], d = DESKS[s.desk];
  s.b = new Bot(name, color); s.b.sync(last(s).stage, poseOf(last(s)));
  if (walkIn) { s.b.place(DOOR.x, Z0 + 0.1, false); s.b.go(pathIn(d), () => { s.b.seated = true; s.b.sinceSeat = 0; }); }
  else s.b.place(d.seat + 0.05, d.z, true);
  const el = document.createElement('div'); el.className = 'tag';
  el.innerHTML = `<div class="in"><div class="ask-slot"></div><div class="bub"><span></span></div><button class="nm" style="--c:${s.b.css}">${badge(s.tool)}${name}</button></div>`;
  el.querySelector('button').onclick = () => openSession(s.id);
  $('#tags').appendChild(el); s.tag = el; s.tagText = null; s.tagShown = 0;
}
const poseOf = T => T.pose || T.act;
// The bot walks out and is gone; its desk is free once it has left.
function retire(s) {
  clearTimeout(timers[s.id]); sessions = sessions.filter(x => x !== s); s.tag.remove();
  const b = s.b, d = DESKS[s.desk]; b.sync('done', null); b.hot = false; leaving.push({ b, desk: s.desk });
  minis.forEach(m => { if (m.s === s) m.leaving = true; });
  b.go(pathOut(d), () => { b.dispose(); leaving.splice(leaving.findIndex(l => l.b === b), 1); });
  if (sel === s.id) closeDrawer();
  if (deskMenuFor === s.id) closeDeskMenu();
  if (desk?.id === s.id) closePanel();
  changed();
}
function freeDesk() { const used = new Set([...sessions.map(s => s.desk), ...leaving.map(l => l.desk)]); return DESKS.findIndex((_, i) => !used.has(i)); }
function freeBot() { const used = new Set(sessions.map(s => s.bot)); const i = BOTS.findIndex((_, i) => !used.has(i)); return i < 0 ? 0 : i; }

// Hover's state: every session, its turns, and what the running one is doing.
function fromHost(m) {
  // A delta that doesn't fit what the page has (it can't, unless a state was lost): the
  // whole state instead, before anything changes.
  if (m.sessions.some(h => h.turnsFrom != null && !(sessions.find(x => x.id === h.id)?.raw?.length >= h.turnsFrom))) { host?.postMessage({ type: 'needState' }); return; }
  // In the notch the office fills the shape, edge to edge.
  document.body.classList.toggle('notch', !m.window);
  canStart = m.canStart; maxRunning = m.maxRunning; helpersOK = !!m.helpers; hostBrowser = !!m.browser; spacesOn = !!m.spaces; inWindow = !!m.window; syncBig(); if (m.tools) tools = m.tools; if (!toolPicked && m.tool) newTool = m.tool;
  if (m.history) history = m.history;
  defaultFolder = m.folder || null; if (!newFolder) newFolder = defaultFolder;
  const seen = new Set();
  for (const h of m.sessions) {
    seen.add(h.id); noteSpace(h.space);
    // The Mac host sends only what changed: a session's turns from turnsFrom on, after the
    // ones the page has (raw, as the host sent them).
    const raw = h.turnsFrom == null ? h.turns : sessions.find(x => x.id === h.id).raw.slice(0, h.turnsFrom).concat(h.turns);
    const turns = raw.map(t => ({ ...t, t0: t.t0 || Date.now() }));
    let i = turns.length - 1; while (i > 0 && turns[i].queued) i--;
    Object.assign(turns[i], { act: h.act, pose: h.pose, file: h.file });
    let s = sessions.find(x => x.id === h.id);
    if (!s) {
      s = { id: h.id, key: h.key, files: h.files, tool: h.tool, bot: h.bot, desk: h.seat, title: h.title, folder: h.folder, ctx: h.ctx, ask: h.ask, access: h.access, testing: h.testing, browsing: h.browsing, apps: h.apps, space: h.space, ext: h.ext, project: h.project, checks: h.checks, turns, raw };
      sessions.push(s); spawn(s, !firstState && last(s).stage === 'waking');
    } else {
      turns.forEach((t, k) => { const old = s.turns[k]; if (t.answer && !(old && old.answer)) t.fresh = !firstState; });
      if (last(s).stage === 'waking' && s.turns.length !== turns.length && s.b.seated) s.b.sinceSeat = 0;
      Object.assign(s, { files: h.files, title: h.title, folder: h.folder, ctx: h.ctx, ask: h.ask, access: h.access, testing: h.testing, browsing: h.browsing, apps: h.apps, space: h.space, ext: h.ext, project: h.project, checks: h.checks, turns, raw });
    }
  }
  for (const s of [...sessions]) if (!seen.has(s.id)) retire(s);
  // A history session came back to a desk: the chat follows it there.
  const woke = (pendingKey || viewing?.key) && sessions.find(s => s.key === (pendingKey || viewing.key));
  if (woke) { pendingKey = null; openSession(woke.id); }
  // The page was made again (it is dropped while hidden): reopen the session that was open.
  if (firstState && m.open != null && sessions.some(s => s.id === m.open)) openSession(m.open);
  firstState = false;
  changed(cur());
  renderTools(); if (fab === 'open') renderNew();
}

// ── The demo's scripted runs, so a browser shows every stage in order ───
function script(T) {
  const f = T.target || 'src/Hover/Core/Settings.cs';
  return [{ stage: 'waking', ms: 800 }, { stage: 'working', act: 'Thinking', ms: 2600 },
    { stage: 'working', act: 'Reading', ms: 3000, file: f, step: ['read', 'Read ' + f] },
    // Two subagents at once, so the helpers at the desk show.
    { stage: 'working', act: 'Thinking', ms: 9000, steps: [{ k: 'agent', verb: 'Subagent', agent: 'explore', cmd: 'Find every place Settings is read', status: 'in_progress' },
      { k: 'agent', verb: 'Subagent', agent: 'reviewer', cmd: 'Check the tests that cover it', status: 'in_progress' }] },
    { stage: 'working', act: 'Editing', ms: 4200, file: f, step: ['edit', 'Edited ' + f, '+14 −2'] },
    { stage: 'working', act: 'Running', ms: 3400, file: 'dotnet test', step: ['run', 'Ran dotnet test', '81 passed'] }, { stage: 'done' }];
}
function play(s, T, from = 0) {
  clearTimeout(timers[s.id]);
  const steps = script(T); let k = from;
  if (!from) { T.stage = 'waking'; T.act = null; T.t0 = Date.now(); T.steps = []; T.answer = ''; if (s.b?.seated) s.b.sinceSeat = 0; }
  T.queued = false;
  const next = () => {
    if (!sessions.includes(s)) return;
    // Waking lasts until the bot has walked in, sat down and stretched.
    if (T.stage === 'waking' && k > 0 && (!s.b.seated || s.b.path.length || s.b.sinceSeat < 1.9)) { timers[s.id] = setTimeout(next, 200); return; }
    const S = steps[k++];
    if (S.stage === 'working' && T.stage === 'waking') T.woke = (Date.now() - T.t0) / 1000;
    for (const x of T.steps) if (x.k === 'agent' && x.status === 'in_progress') Object.assign(x, { status: 'completed', ms: 9000, out: 'Found four places; all of them read through Settings.Load.' });
    T.stage = S.stage; T.act = S.act || null; if (S.file) T.file = S.file; if (S.step) T.steps.push(S.step); if (S.steps) T.steps.push(...S.steps.map(x => ({ ...x })));
    if (S.stage === 'done') {
      T.took = Date.now() - T.t0; s.ctx = Math.min(90, s.ctx + 6); T.answer = T.final || DONE_TEXT; T.fresh = true;
      changed(s);
      const q = s.turns.find(x => x.queued); if (q) timers[s.id] = setTimeout(() => play(s, q), 1800);
      return;
    }
    changed(s);
    timers[s.id] = setTimeout(next, S.ms);
  };
  next();
}

// ── What the user asks for ──────────────────────────────────────────────
function doStop(s) {
  if (host) return host.postMessage({ type: 'stop', id: s.id });
  clearTimeout(timers[s.id]); const T = last(s); s.ask = null;
  if (busy(s)) { T.stage = 'stopped'; T.took = Date.now() - T.t0; T.answer = 'Stopped. Nothing after the last step above was changed.'; }
  s.turns.forEach(x => { if (x.queued) { x.queued = false; x.stage = 'stopped'; x.took = 0; x.steps = []; x.answer = 'Not sent: the run before it was stopped.'; } });
  changed(s);
}
function doReply(text, images = [], s = cur()) {
  if (!s || (!text && !images.length)) return;
  if (s.archived) { if (!host) return toast('In Hover this wakes the session.'); pendingKey = s.key; return host.postMessage({ type: 'reply', key: s.key, text, images }); }
  // A reply while a question waits is its answer, in the user's own words, where the
  // question takes one. A reply while it asks to run something leaves that request
  // for its own buttons and waits behind it.
  if (s.ask?.questions) {
    if (s.ask.questions.length === 1 && s.ask.questions[0].custom && !images.length) {
      const p = picksOf(s.ask); p.sel[0] = []; p.text[0] = text; return sendAnswers(s, s.ask);
    }
    return toast('Answer the question above first, or skip it.');
  }
  if (host) return host.postMessage({ type: 'reply', id: s.id, text, images });
  const wait = busy(s), T = { prompt: text, images, stage: 'waking', t0: Date.now(), steps: [], queued: wait };
  s.turns.push(T);
  if (wait) changed(s); else play(s, T);
}
function doNew(text, folder, images = []) {
  const acc = newAccessOf(tools.find(x => x.id === newTool) || tools[0]);
  const ownBranch = acc !== 'read' && ownBranchOf(folder), helpers = helpersOK && newTool !== 'opencode' && helpersPicked;
  if (host) { host.postMessage({ type: 'new', prompt: text, folder, images, tool: newTool, access: acc, ownBranch, helpers }); delete folderInfo[folder]; return true; }
  let desk = freeDesk();
  if (desk < 0) {
    const old = sessions.filter(s => !busy(s)).sort((a, b) => last(a).t0 - last(b).t0)[0];
    if (!old) { toast('All six desks are busy. Stop or remove a session first.'); return false; }
    desk = old.desk; retire(old);
  }
  const title = text || 'Look at the attached image';
  const s = { id: nextId++, tool: newTool, access: newAccessOf(tools.find(x => x.id === newTool) || tools[0]), bot: freeBot(), desk, folder, title: title.length > 60 ? title.slice(0, 59).trimEnd() + '…' : title, ctx: 3, turns: [{ prompt: text, images, stage: 'waking', t0: Date.now(), steps: [] }] };
  sessions.push(s); spawn(s, true); play(s, s.turns[0]);
  return true;
}

// ── Wall canvases: the TV, the session board, the clock ─────────────────
const count = st => sessions.filter(s => st.includes(last(s).stage)).length;
let tvKey = '';
function drawTV() {
  const rows = [['Working', count(['waking', 'working', 'waiting']), '#c4a2ff'], ['Done', count(['done']), '#4ade80'], ['Failed', count(['failed']), '#ff6b62'], ['Stopped', count(['stopped']), '#8a8fa0']];
  const s = cur() || sessions.find(busy), T = s && last(s), what = !T ? '' : T.stage === 'working' ? `${T.act || ''} ${short(T.file)}`.trim() : WORD[T.stage] || '';
  const key = [rows.map(r => r[1]), s?.b.name, s?.b.css, what, s?.ctx, fontsIn].join('|');
  if (key === tvKey) return; tvKey = key;
  for (const [{ x, t: tex }, on] of [[tv, true], [tvOff, false]]) { drawTVOnce(x, rows, s, what, on); tex.needsUpdate = true; }
}
function drawTVOnce(x, rows, s, what, cursor) {
  x.fillStyle = '#061022'; x.fillRect(0, 0, 208, 118);
  x.fillStyle = '#0b1b36'; for (let y = 0; y < 118; y += 3) x.fillRect(0, y, 208, 1);
  x.font = 'bold 11px "Pixelify Sans", monospace'; x.textBaseline = 'top';
  x.fillStyle = '#9ad2ff'; x.fillText('AGENT OFFICE', 10, 8);
  x.fillStyle = '#2f5a8a'; x.fillRect(10, 22, 188, 1);
  rows.forEach(([l, v, c], i) => { x.fillStyle = '#6fa8d8'; x.fillText(l, 10, 30 + i * 14); x.fillStyle = c; x.fillText(String(v), 70, 30 + i * 14); for (let k = 0; k < v; k++) x.fillRect(86 + k * 8, 33 + i * 14, 6, 6); });
  if (s) {
    x.fillStyle = s.b.css; x.fillText(s.b.name, 10, 90);
    x.fillStyle = '#cfe6ff';
    x.fillText(what.length > 24 ? what.slice(0, 23) + '…' : what, 46, 90);
    if (s.ctx != null) { x.fillStyle = '#1c3458'; x.fillRect(10, 105, 150, 5); x.fillStyle = '#9ad2ff'; x.fillRect(10, 105, 1.5 * s.ctx, 5); x.fillStyle = '#6fa8d8'; x.fillText(`${s.ctx}%`, 166, 101); }
  } else { x.fillStyle = '#6fa8d8'; x.fillText('No sessions yet', 10, 90); }
  if (cursor) { x.fillStyle = '#9ad2ff'; x.fillRect(190, 8, 6, 10); }
}
const COLS = [['WAKING', '#f5b83d', ['waking']], ['DOING', '#9b6bff', ['working', 'waiting']], ['FINISHED', '#2fae66', ['done', 'failed', 'stopped']]];
// The canvas is twice the board's 240 x 140 grid, so the notes can carry a title.
function fit(x, text, w) { if (x.measureText(text).width <= w) return text; while (text && x.measureText(text + '…').width > w) text = text.slice(0, -1); return text.trimEnd() + '…'; }
function drawBoard() {
  const { x, t } = board;
  x.setTransform(BOARD_K, 0, 0, BOARD_K, 0, 0);
  // Cork, speckled, with a darker strip along the bottom.
  x.fillStyle = '#dcae78'; x.fillRect(0, 0, 240, 140); x.fillStyle = '#c99660'; x.fillRect(0, 133, 240, 7);
  { const r = rng(17); for (let i = 0; i < 320; i++) { x.fillStyle = r() < 0.5 ? '#c99660' : '#e8c08e'; x.fillRect(r() * 240, r() * 133, 1, 1); } }
  x.textBaseline = 'top';
  COLS.forEach(([h, c, st], i) => {
    const cx = 8 + i * 78; x.font = 'bold 11px "Pixelify Sans", monospace'; x.fillStyle = c; x.fillRect(cx, 7, 70, 14); x.fillStyle = '#fff'; x.fillText(h, cx + 5, 8);
    if (i && sessions.length) { x.fillStyle = 'rgba(120,70,30,.25)'; x.fillRect(cx - 5, 8, 1, 118); }
    const list = sessions.filter(s => st.includes(last(s).stage)), room = list.length > 3 ? 2 : 3;
    list.slice(0, room).forEach((s, k) => {
      const ny = 27 + k * 34, T = last(s);
      x.fillStyle = 'rgba(80,40,10,.22)'; x.fillRect(cx + 1.5, ny + 1.5, 68, 31);
      x.fillStyle = '#fffaf0'; x.fillRect(cx, ny, 68, 31); x.fillStyle = s.b.css; x.fillRect(cx, ny, 3, 31);
      // A pin in the bot's colour.
      x.fillStyle = 'rgba(80,40,10,.3)'; x.beginPath(); x.arc(cx + 35.6, ny + 1.6, 2.2, 0, TAU); x.fill();
      x.fillStyle = s.b.css; x.beginPath(); x.arc(cx + 35, ny + 1, 2.2, 0, TAU); x.fill();
      x.font = 'bold 8px "Pixelify Sans", monospace'; x.fillStyle = '#2a2233'; x.fillText(s.b.name, cx + 6, ny + 3);
      const mark = T.stage === 'failed' ? '#ff453a' : T.stage === 'stopped' ? '#8e8a96' : T.stage === 'done' ? '#2fae66' : null;
      if (mark) { x.fillStyle = mark; x.fillRect(cx + 60, ny + 4, 5, 5); }
      // The title on up to two lines.
      x.font = '7px Inter, "Segoe UI", sans-serif'; x.fillStyle = '#5a5263';
      const words = (s.title || '').split(/\s+/); let line = '', row = 0;
      for (let j = 0; j < words.length && row < 2; j++) {
        const next = line ? line + ' ' + words[j] : words[j];
        if (x.measureText(next).width <= 58 || !line) { line = next; continue; }
        if (row === 1) { line = next; break; }
        x.fillText(fit(x, line, 58), cx + 6, ny + 13); row = 1; line = words[j];
      }
      if (line) x.fillText(fit(x, line, 58), cx + 6, ny + 13 + row * 8.5);
    });
    if (list.length > room) { x.font = '7px Inter, "Segoe UI", sans-serif'; x.fillStyle = '#5a3a22'; x.fillText(`+${list.length - room} more`, cx + 3, 29 + room * 34); }
  });
  // An empty office says how to fill it.
  if (!sessions.length) {
    x.textAlign = 'center'; x.fillStyle = '#4a2c16'; x.font = 'bold 16px "Pixelify Sans", monospace'; x.fillText('The office is quiet', 120, 46);
    x.fillStyle = '#5a3a22'; x.font = '10px Inter, "Segoe UI", sans-serif';
    x.fillText('Give Kiro, Codex, Cursor or OpenCode', 120, 72); x.fillText('a task, and a bot walks in to do it.', 120, 86);
    x.textAlign = 'start';
  }
  x.setTransform(1, 0, 0, 1, 0, 0);
  t.needsUpdate = true;
}
// The colon blinks with the real seconds, so the clock is the PC's clock: the blink
// swaps between the two copies, and the canvases are drawn again only each minute.
// The digits are seven-segment, not text: Pixelify Sans's bold 2 reads as an 8 at this
// size, and its digits differ in width, so the unlit 88:88 did not sit under them.
// Segments a to g: top, upper right, lower right, bottom, lower left, upper left, middle.
const SEG = [[1, 0, 13, 3], [12, 1, 3, 12], [12, 14, 3, 12], [1, 24, 13, 3], [0, 14, 3, 12], [0, 1, 3, 12], [1, 12, 13, 3]];
const SEG_ON = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];
const SEG_X = [10, 29, 52, 71], SEG_Y = 9;
let clockKey = '';
function drawClock() {
  const d = new Date(), hhmm = String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
  clockPane.material.map = d.getSeconds() % 2 ? clockOff.t : clock.t;
  if (clockKey === hhmm) return; clockKey = hhmm;
  for (const [{ x, t: tex }, colon] of [[clock, true], [clockOff, false]]) {
    x.fillStyle = '#0f0d12'; x.fillRect(0, 0, 96, 44);
    // The unlit segments first: they overlap the lit ones at the corners.
    for (const on of [false, true]) SEG_X.forEach((dx, i) => SEG.forEach(([sx, sy, w, h], k) => {
      if (SEG_ON[hhmm[i]].includes('abcdefg'[k]) !== on) return;
      x.fillStyle = on ? '#ff8a3a' : '#1e1414'; x.fillRect(dx + sx, SEG_Y + sy, w, h);
    }));
    x.fillStyle = colon ? '#ff8a3a' : '#1e1414'; x.fillRect(47, SEG_Y + 6, 3, 3); x.fillRect(47, SEG_Y + 18, 3, 3);
    tex.needsUpdate = true;
  }
}

// ── Things in the room that can be clicked ──────────────────────────────
const fullDate = () => new Date().toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const PROPS = [
  { hint: () => 'Office overview', at: [5.4, 2.38, Z0 + 0.2, 2.6, 1.55, 0.35], pane: tvPane, go: () => openPanel('tv') },
  { hint: () => 'Task board', at: [X0 + 0.2, 2.33, -0.7, 0.35, 1.75, 3], pane: boardPane, go: () => openBoard() },
  { hint: fullDate, at: [X0 + 0.2, 2.72, 1.8, 0.35, 0.62, 1.2], pane: clockPane, go: () => toast(fullDate()) },
  { hint: () => time === 'day' ? 'Make it night' : 'Make it day', at: [1.5, 2.3, Z0 + 0.2, 2.9, 2.1, 0.35], pane: skyPane, go: () => setTime(time === 'day' ? 'night' : 'day') },
  { hint: () => 'New task', at: [DOOR.x, 1.2, Z0 + 0.3, 1.3, 2.45, 0.5], go: () => openNew() },
  { hint: () => 'Session history', at: [X0 + 0.25, 1.21, -3.53, 0.5, 2.42, 1.6], go: () => openPanel('history') },
];
for (const p of PROPS) { const [x, y, z, w, h, d] = p.at; p.hit = box(scene, w, h, d, x, y, z, hitMat, false); p.hit.userData.prop = p; hits.push(p.hit); }
// Each desk opens its menu (the bot on its chair opens the chat). The box covers the
// desk and its monitor and stops short of the chair, so the two never overlap.
DESKS.forEach((d, i) => { const h = box(scene, 0.78, 1.36, 1.66, d.x + 0.08, 0.68, d.z, hitMat, false); h.userData.desk = i; hits.push(h); });

// ── Page UI: tags over the bots, the dock, the drawer and the panels ────
const LOGO = c => `<span class="av" style="--c:${c}"><i></i></span>`;
const ICON = {
  read: '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  run: '<svg viewBox="0 0 24 24"><path d="m4 17 6-5-6-5"/><path d="M12 19h8"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  think: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2Z"/></svg>',
  thought: '<svg viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0-6 6c0 1.2.3 2.2.9 3.1C5.2 12.6 4 14 4 15.7 4 17.5 5.5 19 7.3 19H17a4 4 0 0 0 .6-8A6 6 0 0 0 12 3Z"/></svg>',
  agent: '<svg viewBox="0 0 24 24"><rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 8V4M9 13h.01M15 13h.01"/></svg>',
  screen: '<svg viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  web: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
};
const CHAT = '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12Z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/></svg>';
const COPY = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
const UNDO = '<svg viewBox="0 0 24 24"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/></svg>';
const RETRY = '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 15.5-6.3L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.3L3 16"/><path d="M3 21v-5h5"/></svg>';
// What a Copy button takes, by its id: filled as the thread is drawn.
const copies = new Map(); let copyN = 0;
const copyBtn = (text, label = 'Copy') => { const id = ++copyN; copies.set(id, text); return `<button class="cp" data-cp="${id}" title="${label}" aria-label="${label}">${COPY}</button>`; };
// A change as rows, with the file's line numbers where the diff names them (a unified
// diff's @@ headers); Hover's own previews carry none, and none are made up.
function diffRows(diff) {
  let o = null, n = null;
  const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
  const numbered = diff.split('\n').some(l => hunk.test(l));
  return diff.split('\n').map(l => {
    const h = hunk.exec(l);
    if (h) { o = +h[1]; n = +h[2]; return `<span class="h"><i></i><i></i>${esc(l)}</span>`; }
    const k = l[0] === '+' ? 'a' : l[0] === '-' ? 'd' : 'c';
    const gut = numbered ? `<i>${k !== 'a' && o != null ? o++ : ''}</i><i>${k !== 'd' && n != null ? n++ : ''}</i>` : '';
    return `<span class="${k}">${gut}${esc(l) || ' '}</span>`;
  }).join('');
}
// The live verb for a step that is still going: Edited → Editing.
const VERB_ON = { Read: 'Reading', Edited: 'Editing', Ran: 'Running', Searched: 'Searching', Fetched: 'Fetching', Deleted: 'Deleting', Moved: 'Moving',
  Opened: 'Opening', Clicked: 'Clicking', Typed: 'Typing', Pressed: 'Pressing', Scrolled: 'Scrolling', 'Read the page': 'Reading the page', 'Took a screenshot': 'Taking a screenshot',
  'Ran a script on the page': 'Running a script on the page', 'Waited for': 'Waiting for', 'Read the console': 'Reading the console', 'Went back': 'Going back', 'Reloaded the page': 'Reloading the page' };
const CARET = '<svg class="car" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>';
const CHECK = '<svg class="ckm" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>';
const FOLDER = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';
const SHIELD = '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v5c0 4.4 3 8.3 7 9.5 4-1.2 7-5.1 7-9.5V6Z"/></svg>';
// What a session may do on its own, picked when it starts.
const ACCESS = {
  full: ['Trust all', 'Never asks. Edits, runs commands and goes online on its own.'],
  risky: ['Ask first', 'Asks before commands, deletes, the network and anything outside the folder.'],
  always: ['Ask always', 'Asks before every change and every command.'],
  read: ['Read only', 'Reads and searches. Changes nothing.'],
};
const accessNote = (id, tool) => tool === 'codex' && id === 'risky' ? 'Asks to write outside the folder or go online. Codex runs the rest.' : ACCESS[id][1];
function bubbleFor(s) {
  const T = last(s), b = s.b;
  if (b.path.length) return 'On my way…';
  switch (T.stage) {
    case 'waking': return 'Waking up…';
    // The question shows over the head in place of the bubble.
    case 'waiting': return '';
    case 'working': { const n = minis.filter(m => m.s === s && !m.leaving).length; if (n) return n === 1 ? 'My helper’s on it…' : `${n} helpers on it…`; }
      return T.act === 'Thinking' ? 'Thinking…' : T.act === 'Writing' ? 'Writing it up…' : T.file && T.act ? `${T.act} ${short(T.file)}` : `${T.act || 'Working'}…`;
    case 'done': return b.since < 6 ? 'Done! ✓' : '';
    case 'failed': return 'Couldn’t finish';
    default: return 'z z z';
  }
}
// Answers are Markdown; each is turned into HTML once and kept a while.
const mdCache = new Map();
function md(text, s) {
  const k = (s.files || '') + '\u0000' + text;
  let h = mdCache.get(k);
  if (h == null) { h = markdown(text, { image: imageFor(s) }); if (mdCache.size > 80) mdCache.clear(); mdCache.set(k, h); }
  return h;
}
// Where an image in an answer may load from: the web, or a file in the session's
// own folder (Hover serves that folder as the session's files host).
function imageFor(s) {
  return src => {
    if (/^https?:\/\//i.test(src)) return src;
    if (!s.files) return null;
    let q = src.replace(/^file:\/+/i, '').replace(/\\/g, '/');
    try { q = decodeURIComponent(q); } catch {}
    const root = (s.folder || '').replace(/\\/g, '/').replace(/\/+$/, '') + '/';
    if (q.startsWith('/') && root.startsWith('/')) { if (!q.startsWith(root)) return null; q = q.slice(root.length); }
    if (/^[a-z]:\//i.test(q)) { if (!q.toLowerCase().startsWith(root.toLowerCase())) return null; q = q.slice(root.length); }
    q = q.replace(/^\.\//, '');
    if (q.startsWith('/') || q.split('/').includes('..')) return null;
    return (s.files.includes('://') ? s.files : `https://${s.files}/`) + q.split('/').map(encodeURIComponent).join('/');
  };
}
const took = ms => ms == null ? '' : ms < 60e3 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3600e3 ? `${Math.floor(ms / 60e3)}m ${String(Math.round(ms % 60e3 / 1000) % 60).padStart(2, '0')}s` : `${Math.floor(ms / 3600e3)}h ${String(Math.floor(ms % 3600e3 / 60e3)).padStart(2, '0')}m`;
const hm = ms => ms ? new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
// A command as a row shows its program and first argument; the whole line is in
// its tooltip and its output block.
const cmdShort = c => { const w = String(c).trim().split(/\s+/); w[0] = short(w[0].replace(/^["']|["']$/g, '')); return w.slice(0, 2).join(' ') + (w.length > 2 ? ' …' : ''); };
const ended = x => x.status === 'completed' || x.status === 'failed';
// Steps from Hover are objects; the demo's are [icon, "Verb target", tag].
function stepOf(x) {
  if (!Array.isArray(x)) return x;
  const [k, text, tag] = x, sp = text.indexOf(' '), verb = sp < 0 ? text : text.slice(0, sp), rest = sp < 0 ? '' : text.slice(sp + 1);
  const o = { k, verb, status: tag === 'failed' ? 'failed' : 'completed', tag: tag === 'failed' ? null : tag };
  if (k === 'run' || k === 'search') o.cmd = rest;
  else if (rest) { const i = rest.lastIndexOf('/'); o.name = rest.slice(i + 1); o.dir = i < 0 ? null : rest.slice(0, i); }
  const m = /^\+(\d+) −(\d+)$/.exec(o.tag || ''); if (m) { o.add = +m[1]; o.del = +m[2]; o.tag = null; }
  return o;
}
// Which step blocks the user opened or closed, by session, turn and step.
const stepOpen = new Map(), turnOpen = new Map();
function stepRow(x, key, live, open) {
  const verb = live ? (x.k === 'thought' ? 'Thinking' : VERB_ON[x.verb] || x.verb) : x.verb, fail = x.status === 'failed';
  const body = x.k === 'agent' ? `${esc(live ? 'Subagent working' : verb)}${x.agent ? ` <b>${esc(x.agent)}</b>` : ''}${x.cmd ? `<span class="pth">${esc(x.cmd.length > 70 ? x.cmd.slice(0, 69) + '…' : x.cmd)}</span>` : ''}`
    : x.k === 'thought' ? `${live ? `<b>${esc(verb)}</b>` : esc(verb)}${x.out ? `<span class="pth">${esc(x.out.replace(/\s+/g, ' ').slice(0, 90))}</span>` : ''}`
    : x.name ? `${esc(verb)} <b>${esc(x.name)}</b>${x.dir ? `<span class="pth">${esc(x.dir)}</span>` : ''}`
    : x.cmd ? `${esc(verb)} <code>${esc(x.k === 'run' ? cmdShort(x.cmd) : x.k === 'web' ? D.pageLabel(x.cmd).slice(0, 48) : x.cmd.length > 48 ? x.cmd.slice(0, 47) + '…' : x.cmd)}</code>`
    : live ? `<b>${esc(verb)}</b>` : esc(verb);
  const r = [];
  if (x.add || x.del) r.push(`<span class="a">+${x.add || 0}</span><span class="d">−${x.del || 0}</span>`);
  if (fail) r.push('<span class="bad">failed</span>');
  else if (x.k === 'run' && x.exit) r.push(`<span class="bad">exit ${x.exit}</span>`);
  else if (x.k === 'agent' && !live && x.status === 'completed') r.push(`<span class="okp">${CHECK} done</span>`);
  else if (x.tag) r.push(`<span class="okp">${CHECK} ${esc(x.tag)}</span>`);
  if (x.ms >= 1000) r.push(`<span>${took(x.ms)}</span>`);
  const numbered = x.diff && /^@@ /m.test(x.diff);
  const blk = x.diff ? `<div class="blk${numbered ? ' num' : ''}"><div class="bh">${esc([x.dir, x.name].filter(Boolean).join('/') || 'Change')}${x.add || x.del ? `<span class="pm"><span class="a">+${x.add || 0}</span> <span class="d">−${x.del || 0}</span></span>` : ''}${copyBtn(x.diff, 'Copy the change')}</div><pre>${diffRows(x.diff)}</pre></div>`
    : x.k === 'thought' && x.out ? `<div class="blk th"><div class="tt">${esc(x.out)}</div></div>`
    : x.k === 'agent' && x.out ? `<div class="blk th"><div class="bh">What it came back with${copyBtn(x.out)}</div><div class="tt">${esc(x.out)}</div></div>`
    // Unknown is not success: no exit code, no green.
    : x.out ? `<div class="blk"><div class="bh">Terminal${x.exit != null ? `<span class="ex${x.exit ? ' bad' : ''}">exit ${x.exit}</span>` : ''}${copyBtn((x.cmd ? '$ ' + x.cmd + '\n' : '') + x.out, 'Copy the output')}</div><pre>${x.cmd ? `<span class="pr">$ ${esc(x.cmd)}</span>` : ''}${x.out.split('\n').map(l => `<span>${esc(l) || ' '}</span>`).join('')}</pre></div>` : '';
  const tip = x.cmd || [x.dir, x.name].filter(Boolean).join('/') || verb;
  return `<div class="s k-${x.k || 'think'}${fail ? ' fail' : ''}${live ? ' live' : ''}${blk ? ' exp' : ''}${blk && open ? ' open' : ''}" data-s="${key}" title="${esc(tip)}"${blk ? ` role="button" tabindex="0" aria-expanded="${!!open}"` : ''}>`
    + `<span class="n">${ICON[x.k] || ICON.think}</span><span class="tx">${body}</span><span class="r">${r.join('')}${blk ? CARET : ''}</span></div>${blk}`;
}
// One turn's tool calls as a timeline. Files read one after another fold into one
// row with their names under it. While the turn runs, its latest change or output
// is open.
function stepsHTML(s, T, ti, liveTurn) {
  const list = T.steps.map(stepOf), rows = [], id = s.key || s.id;
  const isLive = j => liveTurn && j === list.length - 1 && !ended(list[j]);
  const lastBlk = liveTurn ? list.findLastIndex(x => x.diff || x.out) : -1;
  for (let j = 0; j < list.length; j++) {
    const x = list[j];
    if (x.k === 'read' && x.name && !isLive(j) && x.status !== 'failed') {
      let e = j;
      while (e + 1 < list.length && list[e + 1].k === 'read' && list[e + 1].name && !isLive(e + 1) && list[e + 1].status !== 'failed') e++;
      const names = [...new Map(list.slice(j, e + 1).map(y => [y.name, [y.dir, y.name].filter(Boolean).join('/')])).entries()];
      if (names.length > 1) {
        rows.push(`<div class="s k-read"><span class="n">${ICON.read}</span><span class="tx">Read <b>${names.length} files</b></span><span class="r"></span></div>`
          + `<div class="fchips">${names.map(([n, full]) => `<span title="${esc(full)}">${esc(n)}</span>`).join('')}</div>`);
        j = e; continue;
      }
    }
    const key = `${id}:${ti}:${j}`;
    rows.push(stepRow(x, key, isLive(j), stepOpen.has(key) ? stepOpen.get(key) : j === lastBlk));
  }
  if (!rows.length) return '';
  // Over the timeline, one line: how long it worked and what it did. A finished turn
  // folds to it; the one running stays open. A click opens or folds it.
  const n = k => list.filter(x => x.k === k).length, files = new Set(list.filter(x => x.k === 'edit').map(x => x.name || x.cmd || x.verb)).size;
  const bits = [n('read') && `${n('read')} read`, files && `${files} file${files === 1 ? '' : 's'} edited`, n('run') && `${n('run')} run`, n('agent') && `${n('agent')} subagent${n('agent') === 1 ? '' : 's'}`].filter(Boolean);
  const key = `${id}:${ti}`, open = turnOpen.has(key) && turnOpen.get(key);
  // As in Codex: steps fold away once done. While the turn runs, only the step it
  // is on shows under the line; the rest are one click away.
  const j = list.length - 1, now = liveTurn && !open && j >= 0 && isLive(j) ? `<div class="steps now">${stepRow(list[j], `${id}:${ti}:${j}:now`, true, stepOpen.get(`${id}:${ti}:${j}:now`))}</div>` : '';
  const head = liveTurn ? `Working <span class="tm" data-t0="${T.t0}">${clockOf(T.t0)}</span>` : `Worked ${took(T.took ?? 0) || '—'}`;
  return `<div class="sum${open ? ' open' : ''}" data-t="${key}" role="button" tabindex="0" aria-expanded="${open}"><span class="sw"><b>${head}</b>${bits.map(b => `<span class="dot">·</span>${b}`).join('')}</span>${CARET}</div><div class="steps">${rows.join('')}</div>${now}`;
}
// What a finished turn changed, file by file.
function changesHTML(T) {
  const by = new Map();
  for (const x of T.steps.map(stepOf)) {
    if (x.k !== 'edit' || !x.name || !(x.add || x.del)) continue;
    const dir = (x.dir || '').split('/').pop(), k = (dir ? dir + '/' : '') + x.name, v = by.get(k) || [0, 0, [x.dir, x.name].filter(Boolean).join('/')];
    v[0] += x.add || 0; v[1] += x.del || 0; by.set(k, v);
  }
  if (!by.size) return '';
  const all = [...by.values()], a = all.reduce((n, v) => n + v[0], 0), d = all.reduce((n, v) => n + v[1], 0);
  const pm = (a, d) => `${a ? `<span class="a">+${a}</span>` : ''}${d ? `<span class="d">−${d}</span>` : ''}`;
  return `<div class="chg"><div class="ch">${by.size} file${by.size === 1 ? '' : 's'} changed <span>+${a} −${d}</span></div>`
    + [...by].map(([k, v]) => `<div class="fr" title="${esc(v[2])}"><span>${esc(k)}</span><i>${pm(v[0], v[1])}</i></div>`).join('') + '</div>';
}
// What a turn cost: "0.09 credits", and "<0.01 credits" for less.
const credits = n => { const s = n.toFixed(2); return n < 0.005 ? '<0.01 credits' : `${s} credit${s === '1.00' ? '' : 's'}`; };
function renderDrawer() {
  const s = cur(); if (!s) return;
  const T = last(s), st = T.stage, x = toolOf(s), hide = x.hideSteps;
  $('#dAv').innerHTML = `<span class="lg ${TOOLS[s.tool] ? s.tool : 'kiro'}" role="img" aria-label="${esc(x.name)}" title="${esc(x.name)}">${logo(s.tool)}</span>`;
  $('#dTitle').textContent = s.title; $('#dTitle').title = s.title;
  // A task on its own branch shows the branch; its folder is Hover's, not one the user picked.
  const f = $('#dFolder'), br = branchOf(s);
  f.innerHTML = br ? BRANCH + `<span>${esc(br)}</span>` : FOLDER + `<span>${esc(short(s.folder) || s.folder || '')}</span>`;
  f.title = br ? `Its own branch, from ${short(s.project) || 'the project'}, in ${s.folder}` : s.folder || ''; f.hidden = !s.folder;
  const acc = $('#dAccess'), ac = ACCESS[s.access]; acc.hidden = !ac;
  if (ac) { acc.innerHTML = SHIELD + esc(ac[0]); acc.title = accessNote(s.access, s.tool); acc.className = 'chip ' + s.access; }
  const ctx = $('#ctx'); ctx.hidden = s.ctx == null;
  if (s.ctx != null) { const tip = `${s.ctx}% of the context window used`; ctx.dataset.tip = tip; ctx.setAttribute('aria-label', tip); $('#ctxRing').style.setProperty('--p', s.ctx); $('#ctxPct').textContent = s.ctx + '%'; }
  const th = $('#thread'), keep = th.scrollHeight - th.scrollTop - th.clientHeight < 40;
  // A typed answer to a question keeps its box's focus through the redraw.
  const typing = th.contains(document.activeElement) ? document.activeElement.dataset?.qt : undefined;
  let fresh = false;
  copies.clear();
  th.innerHTML = s.turns.map((T, i) => {
    const lastTurn = T === last(s), liveTurn = lastTurn && (st === 'working' || st === 'waiting');
    const steps = hide ? '' : stepsHTML(s, T, i, liveTurn);
    const now = lastTurn && st === 'waiting' && s.ask && !s.archived ? askHTML(s, 'chat') : '';
    if (T.answer && T.fresh) { fresh = true; T.fresh = false; }
    // Under an answer: Copy, Retry on the newest turn once it has ended, and when it finished.
    // Try again (the folder goes back too) takes Retry's place; never both.
    const retry = lastTurn && !s.archived && !busy(s) && T.prompt && !T.again ? `<button class="act" data-retry="${i}" title="Send this message again">${RETRY}<span>Retry</span></button>` : '';
    // The backend offers these on a turn when it kept the folder as it was before it (restore)
    // or can run it again (again); the host does the work and sends the state back.
    const chk = s.archived || busy(s) ? '' : (T.restore ? `<button class="act" data-restore="${i}" title="${esc(typeof T.restore === 'string' ? T.restore : 'Put the files back as they were before this turn')}">${UNDO}<span>Restore</span></button>` : '') + (T.again ? `<button class="act" data-again="${i}" title="Run this turn again">${RETRY}<span>Try again</span></button>` : '');
    const acts = T.answer ? `<div class="acts"><button class="act" data-cp="${(copies.set(++copyN, T.answer), copyN)}" title="Copy the answer">${COPY}<span>Copy</span></button>${retry}${chk}${T.t0 && T.took != null ? `<span class="at">${hm(T.t0 + T.took)}</span>` : ''}</div>` : '';
    const ans = T.answer ? `<div><div class="who2">${badge(s.tool)}<b>${esc(s.b.name)}</b>${T.took != null ? `<span>· ${took(T.took)}</span>` : ''}</div><div class="ans md ${T.stage === 'failed' ? 'err' : ''}${fresh && lastTurn ? ' fresh' : ''}">${md(T.answer, s)}</div>${acts}</div>` : '';
    const chg = T.answer && !hide ? changesHTML(T) : '';
    // What the turn cost, under its answer, when the tool says (Kiro does).
    const use = T.answer && T.credits != null ? `<div class="use" title="Kiro credits this turn used">${esc(credits(T.credits))}</div>` : '';
    const pics = T.images?.length ? `<div class="pics">${T.images.map(u => `<img src="${esc(u)}" alt="Attached image" loading="lazy">`).join('')}</div>` : '';
    return `<div class="me">${T.prompt ? copyBtn(T.prompt, 'Copy the message') : ''}${pics}${esc(T.prompt)}${T.queued ? '<span class="q">Queued · sends when this run ends</span>' : ''}${T.t0 ? `<span class="when">${hm(T.t0)}</span>` : ''}</div>${steps}${now}${ans}${chg}${use}`;
  }).join('');
  // A code block in an answer gets its language and a Copy button.
  for (const pre of th.querySelectorAll('.ans pre')) {
    const box = document.createElement('div'); box.className = 'cb';
    box.innerHTML = `<div class="ch">${esc(pre.dataset.lang || 'code')}<button type="button" data-copy>Copy</button></div>`;
    pre.replaceWith(box); box.appendChild(pre);
  }
  if (keep || fresh) th.scrollTop = 1e9;
  if (typing != null) { const box = th.querySelector(`[data-qt="${typing}"]`); if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } }
  const b = busy(s);
  $('#input').placeholder = s.archived ? `Reply to wake ${x.name} and carry on…` : s.ask ? `Or tell ${s.b.name} what to do instead…` : b ? `Reply. ${s.b.name} reads it when this run ends` : `Reply to ${s.b.name}…`;
  $('#dDel').hidden = false; $('#dBoard').hidden = !!s.archived; renderPill('#dModel', s.tool); syncSend(); renderSurf();
}
// Over the composer while a run goes: what the agent does now, for how long, and
// Stop. Amber while it waits for the user.
const day = ms => { const d = new Date(ms), n = new Date(); const k = (n - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5; return k < 1 ? 'Today' : k < 2 ? 'Yesterday' : k < 7 ? 'This week' : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); };
// A history row's date, beside the day heading over it: the time today and
// yesterday, the weekday this week, and the date before that (with the year when it
// isn't this one).
const stamp = ms => {
  const d = new Date(ms), n = new Date(), k = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return k < 2 ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : k < 7 ? d.toLocaleDateString(undefined, { weekday: 'short' })
    : d.toLocaleDateString(undefined, d.getFullYear() === n.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
};
let historyFind = '';
function renderPanel() {
  if (!panel) return;
  if (panel === 'desk') return renderDesk();
  const body = $('#pBody');
  if (panel === 'history') {
    $('#pTitle').textContent = 'Session history';
    $('#pSub').textContent = `${history.length} session${history.length === 1 ? '' : 's'}, kept until you delete them`;
    const q = historyFind.toLowerCase(), list = history.filter(h => !q || (h.title + ' ' + h.folder + ' ' + h.tool).toLowerCase().includes(q));
    let at = '';
    const rows = list.map(h => {
      const head = day(h.at) !== at ? `<h4 class="sh">${esc(at = day(h.at))}</h4>` : '';
      const desk = sessions.some(s => s.key === h.key), tool = TOOLS[h.tool] ? h.tool : 'kiro';
      const meta = [`<span class="hs st-${h.stage}"><i></i>${esc(WORD[h.stage] || h.stage)}</span>`, `${h.turns} turn${h.turns === 1 ? '' : 's'}`, `<span class="hf" title="${esc(h.folder)}">${esc(short(h.folder))}</span>`];
      const when = new Date(h.at).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' });
      return head + `<div class="hrow"><button class="hr" data-key="${h.key}" title="${esc(h.title)}"><span class="lg ${tool}" role="img" aria-label="${TOOLS[tool][0]}">${logo(tool)}</span>`
        + `<span class="ht"><span class="h1"><b>${esc(h.title)}</b><time datetime="${new Date(h.at).toISOString()}" title="${esc(when)}">${esc(stamp(h.at))}</time></span><span class="hm">${meta.join('<span class="dot">·</span>')}${desk ? '<span class="hat">At a desk</span>' : ''}</span></span></button>`
        + `<button class="hx" data-del="${h.key}" aria-label="Delete ${esc(h.title)}" title="Delete"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button></div>`;
    }).join('');
    const find = body.querySelector('#hFind'), had = document.activeElement === find;
    body.innerHTML = `<label class="hfind"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="hFind" type="search" placeholder="Find a session" aria-label="Find a session" value="${esc(historyFind)}"></label>${rows || `<p class="none">${history.length ? 'Nothing matches.' : 'Sessions you start are kept here. Open one to read it, reply to carry on.'}</p>`}`;
    if (had) { const f = body.querySelector('#hFind'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
    return;
  }
  {
    $('#pTitle').textContent = 'Office overview';
    $('#pSub').textContent = `Up to ${maxRunning === 1 ? 'one task runs' : maxRunning + ' tasks run'} at once, across ${tools.map(t => t.name).join(', ').replace(/, ([^,]*)$/, ' and $1')}`;
    const stats = [['Working', count(['waking', 'working', 'waiting']), 'var(--li)'], ['Done', count(['done']), 'var(--ok)'], ['Failed', count(['failed']), 'var(--bad)'], ['Stopped', count(['stopped']), 'var(--stop)']];
    body.innerHTML = `<div class="stats">${stats.map(([l, v, c]) => `<div style="--k:${c}"><b>${v}</b><span>${l}</span></div>`).join('')}</div>
      <h4 class="sh">Context used</h4>${sessions.map(s => `<button class="meter" data-open="${s.id}">${LOGO(s.b.css)}<span class="mt"><b>${esc(s.b.name)}</b><span>${esc(s.title)}</span><i><u style="width:${s.ctx ?? 0}%"></u></i></span><em>${s.ctx == null ? '—' : s.ctx + '%'}</em></button>`).join('') || '<p class="none">No sessions yet. Press + to give an agent a task.</p>'}`;
  }
}
function changed(s) {
  // The desk's panel asks Hover again (throttled), rather than redrawing from nothing.
  if (panel === 'desk') { if (!s || s.id === desk?.id) { deskDirty = true; screenPulse(); if (desk?.ui.tab === 'screen') renderDesk(); } }
  if (deskMenuFor != null && (!s || s.id === deskMenuFor)) renderDeskMenu();
  drawBoard(); renderBoard(); renderSurf(); if (panel !== 'desk') renderPanel(); renderAsks();
  if (s && s.id === sel && drawerOpen) renderDrawer();
}

// ── What an agent asks before it acts ───────────────────────────────────
// The question, as a card: over the bot's head in the room, or at the end of its
// chat. Run (or Allow edit, Delete) allows it once, Trust allows it again for the rest
// of the session, Deny turns it down and the agent carries on without it.
function askHTML(s, where) {
  const a = s.ask; if (!a) return '';
  if (a.questions?.length) return questionHTML(s, a, where);
  const body = a.command ? `<span class="pr">$</span>${esc(a.command)}`
    : a.preview ? (a.path ? `<span class="pth">${esc(a.path)}</span>\n` : '') + a.preview.split('\n').map(l => `<span class="${l[0] === '+' ? 'a' : l[0] === '-' ? 'd' : ''}">${esc(l)}</span>`).join('\n')
    : esc(a.path || a.title);
  return `<div class="askc ${where}${a.danger ? ' dz' : ''}" data-sid="${s.id}" data-ask="${esc(a.id)}" role="group" aria-label="${esc(a.title)}">`
    + `<div class="at">${badge(s.tool)}<b>${esc(a.title)}</b>${a.more ? `<em>+${a.more} more</em>` : ''}</div>`
    + `<pre>${body}</pre>${a.reason ? `<div class="ar"><i></i>${esc(a.reason)}</div>` : ''}`
    + `<div class="ab"><button data-ans="deny">Deny</button><span class="sp"></span><button data-ans="trust" title="Allow this again for the rest of the session">Trust</button>`
    + `<button data-ans="allow" class="${a.danger ? 'dz' : 'pri'}">${esc(a.allow || 'Allow')}</button></div></div>`;
}
function answer(s, id, how) {
  if (host) { host.postMessage({ type: 'answer', id: s.id, ask: id, answer: how }); return; }
  // The demo: the bot gets on with it, or finds another way.
  const T = last(s); s.ask = null;
  if (how === 'deny') { T.stage = 'working'; T.act = 'Thinking'; changed(s); timers[s.id] = setTimeout(() => play(s, T, 5), 2500); return; }
  T.stage = 'working'; T.act = 'Running'; changed(s); play(s, T, 4);
}
function renderAsks() {
  for (const s of sessions) {
    const slot = s.tag?.querySelector('.ask-slot'); if (!slot) continue;
    const key = last(s).stage === 'waiting' && s.ask ? s.ask.id + (s.ask.more || 0) : '';
    if (slot.dataset.key === key) continue;
    slot.dataset.key = key; slot.innerHTML = key ? askHTML(s, 'over') : '';
  }
}
addEventListener('click', e => {
  const b = e.target.closest('[data-ans]'); if (!b) return;
  const card = b.closest('.askc'), s = sessions.find(x => x.id === +card.dataset.sid);
  if (s?.ask && s.ask.id === card.dataset.ask) answer(s, s.ask.id, b.dataset.ans);
});

// ── What an agent asks the user (OpenCode's question tool) ──────────────
// Its choices are buttons that toggle (one, or several where it allows), with a box
// for an answer of one's own where it allows; the picks survive a redraw. Answer
// sends them, Skip turns the question down, and the agent is told either way.
const qPick = new Map();
function picksOf(a) {
  let p = qPick.get(a.id);
  if (!p) { p = { sel: a.questions.map(() => []), text: a.questions.map(() => '') }; qPick.set(a.id, p); if (qPick.size > 20) qPick.delete(qPick.keys().next().value); }
  return p;
}
function questionHTML(s, a, where) {
  const p = picksOf(a);
  // Over the head it stays small; the choices are in the chat, which Answer… opens.
  if (where === 'over') return `<div class="askc over" data-sid="${s.id}" data-ask="${esc(a.id)}" role="group" aria-label="${esc(a.title)}">`
    + `<div class="at">${badge(s.tool)}<b>${esc(a.title)}</b>${a.more ? `<em>+${a.more} more</em>` : ''}</div>`
    + `<div class="qq"><div class="qh">${esc(a.questions[0].header)}</div><p class="qline">${esc(a.questions[0].question)}</p></div>`
    + `<div class="ab"><button data-ans="deny">Skip</button><span class="sp"></span><button data-qopen class="pri">Answer…</button></div></div>`;
  const qs = a.questions.map((q, qi) => `<div class="qq"><div class="qh">${esc(q.header)}</div><p>${esc(q.question)}</p>`
    + `<div class="qo" role="group" aria-label="${esc(q.header)}${q.multiple ? ', pick any' : ', pick one'}">`
    + q.options.map(o => `<button type="button" data-q="${qi}" data-opt="${esc(o.label)}" aria-pressed="${p.sel[qi].includes(o.label)}">${esc(o.label)}${o.description ? `<small>${esc(o.description)}</small>` : ''}</button>`).join('')
    + (q.custom ? `<input type="text" data-qt="${qi}" maxlength="2000" placeholder="Or type your own answer" aria-label="Your own answer: ${esc(q.header)}" value="${esc(p.text[qi])}">` : '')
    + '</div></div>').join('');
  return `<div class="askc ${where}" data-sid="${s.id}" data-ask="${esc(a.id)}" role="group" aria-label="${esc(a.title)}">`
    + `<div class="at">${badge(s.tool)}<b>${esc(a.title)}</b>${a.more ? `<em>+${a.more} more</em>` : ''}</div>${qs}`
    + `<div class="ab"><button data-ans="deny" title="Don’t answer. ${esc(s.b?.name || 'The agent')} is told you skipped it.">Skip</button><span class="sp"></span><button data-qsend class="pri">Answer</button></div></div>`;
}
function sendAnswers(s, a) {
  const p = picksOf(a), answers = a.questions.map((_, i) => [...p.sel[i], ...(p.text[i].trim() ? [p.text[i].trim()] : [])]);
  if (answers.some(x => !x.length)) return toast(a.questions.length > 1 ? 'Answer each question first.' : 'Pick an answer first.');
  qPick.delete(a.id);
  if (host) { host.postMessage({ type: 'answer', id: s.id, ask: a.id, answers }); return; }
  s.ask = null; const T = last(s); T.stage = 'working'; T.act = 'Thinking'; changed(s); play(s, T, 2);
}
addEventListener('click', e => {
  const qo = e.target.closest('[data-qopen]'); if (qo) { const card = qo.closest('.askc'); return openSession(+card.dataset.sid); }
  const opt = e.target.closest('[data-opt]'), go = e.target.closest('[data-qsend]'); if (!opt && !go) return;
  const card = e.target.closest('.askc'), s = sessions.find(x => x.id === +card.dataset.sid), a = s?.ask;
  if (!a?.questions || a.id !== card.dataset.ask) return;
  if (go) return sendAnswers(s, a);
  const qi = +opt.dataset.q, label = opt.dataset.opt, p = picksOf(a), sel = p.sel[qi];
  p.sel[qi] = sel.includes(label) ? sel.filter(x => x !== label) : a.questions[qi].multiple ? [...sel, label] : [label];
  // The same question shows over the bot's head and in its chat: both follow.
  for (const b of document.querySelectorAll(`.askc[data-ask="${CSS.escape(a.id)}"] [data-q="${qi}"]`)) b.setAttribute('aria-pressed', p.sel[qi].includes(b.dataset.opt));
});
addEventListener('input', e => {
  const t = e.target.closest?.('[data-qt]'); if (!t) return;
  const card = t.closest('.askc'), s = sessions.find(x => x.id === +card.dataset.sid);
  if (s?.ask?.questions && s.ask.id === card.dataset.ask) picksOf(s.ask).text[+t.dataset.qt] = t.value;
});
addEventListener('keydown', e => {
  const t = e.target.closest?.('[data-qt]'); if (!t || e.key !== 'Enter') return;
  e.preventDefault(); t.closest('.askc').querySelector('[data-qsend]')?.click();
});

const clockOf = t0 => { const n = Math.max(0, Math.floor((Date.now() - t0) / 1000)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
setInterval(() => { if (paused) return; for (const lt of document.querySelectorAll('#thread .sum .tm, #deskMenu .tm, #board .tm, #pBody .sptm[data-t0]')) lt.textContent = clockOf(+lt.dataset.t0); }, 1000);
function openSession(id) {
  // On the board a desk tab stays open beside the chat, and follows it to this session.
  const tab = boardOn && panel === 'desk' && desk ? desk.ui.tab : null;
  if (!tab) closePanel(true);
  fold();
  viewing = null; sel = id; drawerOpen = true; view.classList.add('open'); $('#drawer').classList.add('open'); $('#drawer').setAttribute('aria-hidden', 'false');
  host?.postMessage({ type: 'open', id });
  if (tab && desk.id !== id) openDesk(id, tab);
  renderDrawer(); drawTV(); syncBoard();
}
function closeDrawer() { if (drawerOpen && !viewing) host?.postMessage({ type: 'close' }); viewing = null; drawerOpen = false; view.classList.remove('open'); $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true'); syncBoard(); }
function openPanel(kind) {
  // The board keeps the chat beside a desk tab; anything else opens as it does in the room.
  if (drawerOpen && !(boardOn && kind === 'desk')) closeDrawer();
  fold();
  if (kind !== 'desk') leaveDesk();
  panel = kind; view.classList.add('open'); $('#panel').classList.add('open'); $('#panel').classList.toggle('wide', kind === 'desk'); $('#panel').setAttribute('aria-hidden', 'false');
  $('#pBody').classList.toggle('desk', kind === 'desk'); if (kind !== 'desk') $('#pBody').innerHTML = '';
  renderPanel(); syncBoard();
}
function closePanel(keepOpen) { if (!panel) return; leaveDesk(); panel = null; $('#panel').classList.remove('open'); $('#panel').setAttribute('aria-hidden', 'true'); if (!keepOpen) view.classList.remove('open'); syncBoard(); }
let toastTimer;
function toast(text) { const t = $('#toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800); }

// ── The task board: the cork board on the wall, close up ────────────────
// A click on the board (or B) moves the camera in on it, and the board fills the
// office: every task as a card, by the wall board's columns. Picking a card docks its
// chat beside the board, and a desk tab beside the chat. Esc steps back (the tab, then
// the chat, then the office), and the notch folding leaves it, so the notch always
// opens on the room. The room stops drawing while the board covers it.
let boardOn = false, boardCovers = false, boardTimer = 0, boardLast = null, boardHTML = '';
const BRANCH = '<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-6 3-11 6"/></svg>';
const leadKey = s => s.ext?.Orch?.Parent || null;
const helpersOf = s => s.key ? sessions.filter(x => leadKey(x) === s.key) : [];
// A helper's prompt is Hover's framing round its lead's brief (orch.go helperPrompt): the card shows the brief.
const titleOf = s => {
  if (!/^\[Hover helper task\]/.test(s.title || '')) return s.title;
  const p = s.turns?.[0]?.prompt || '', m = /Access: [^\n]*\n\n([\s\S]*?)(?:\n\nWhen you are done|$)/.exec(p);
  return (m?.[1] || '').replace(/\s+/g, ' ').trim() || 'A job for its lead';
};
const branchOf = s => s.ext?.Workspace?.Kind === 'worktree' ? s.ext.Workspace.Branch || null : null;
function openBoard(pick) {
  if (boardOn) { if (pick != null && sessions.some(s => s.id === pick)) openSession(pick); return; }
  closeDeskMenu(); closeHud(); fold(); closeMenu();
  // What was open comes along: the chat, or the desk tab (with its chat).
  const tab = panel === 'desk' && desk ? desk.ui.tab : null;
  const want = pick ?? (drawerOpen && !viewing ? sel : null) ?? (tab ? desk.id : null) ?? boardLast;
  if (panel && panel !== 'desk') closePanel(true);
  if (drawerOpen && viewing) closeDrawer();
  boardOn = true; boardHTML = ''; view.classList.add('board'); $('#board').setAttribute('aria-hidden', 'false');
  renderBoard();
  if (want != null && sessions.some(s => s.id === want)) { openSession(want); if (tab && desk?.id !== want) openDesk(want, tab); }
  syncBoard();
  // The room is drawn until the board has come up over it, then not at all.
  clearTimeout(boardTimer); boardTimer = setTimeout(() => { if (boardOn) boardCovers = true; }, still ? 0 : 560);
  setTimeout(() => { if (boardOn && !$('#board').contains(document.activeElement) && !$('#drawer').contains(document.activeElement)) ($('#bCols .bcard.on') || $('#bCols .bcard') || $('#bNew')).focus({ preventScroll: true }); }, still ? 0 : 200);
}
// instant: the notch folded, so nobody sees it go; the camera is put back at once.
function closeBoard(instant) {
  if (!boardOn) return;
  boardLast = drawerOpen && !viewing ? sel : panel === 'desk' && desk ? desk.id : boardLast;
  if (panel) closePanel(true);
  if (drawerOpen) closeDrawer();
  boardOn = false; boardCovers = false; clearTimeout(boardTimer);
  view.classList.remove('board', 'pick', 'desk', 'fold', 'open'); $('#board').setAttribute('aria-hidden', 'true');
  if (instant) Object.assign(cam, { x: userView.x, y: 1.7, z: userView.z, zoom: userView.zoom });
  wake();
}
// One step back: the tab beside the chat, the chat, then the office.
function boardBack() { if (panel) closePanel(true); else if (drawerOpen) closeDrawer(); else closeBoard(); syncBoard(); }
// The layout follows what is open: a chat docks (pick), a desk tab beside it (desk), and
// the board folds to its logos when the three wouldn't fit.
function syncBoard() {
  if (!boardOn) return;
  const pick = drawerOpen, dk = panel === 'desk', w = view.clientWidth;
  view.classList.toggle('pick', pick); view.classList.toggle('desk', dk);
  view.classList.toggle('fold', pick && (dk ? w < 1260 : w < 760));
  renderBoard(); renderSurf();
}
function boardCard(s, help) {
  const T = last(s), st = T.stage, b = busy(s), on = drawerOpen && !viewing && s.id === sel;
  const ck = s.checks, br = branchOf(s), kids = help ? [] : helpersOf(s);
  const when = b && T.t0 ? `<span class="bwhen tm" data-t0="${T.t0}">${clockOf(T.t0)}</span>` : T.t0 ? `<span class="bwhen">${esc(ago(T.t0 + (T.took || 0)))}</span>` : '';
  const chips = [
    br ? `<span class="bchip br" title="Works on its own branch, in a folder of its own">${BRANCH}${esc(br)}</span>`
      : s.folder ? `<span class="bchip" title="${esc(s.folder)}">${FOLDER}${esc(short(s.project || s.folder))}</span>` : '',
    ck?.state === 'fail' ? `<span class="bchip fail" title="Checks on the pull request">✗ ${ck.fail} failing</span>${ck.watching ? '' : `<button class="bchip fix" data-ckfix="${s.id}" title="Send the failing checks’ logs to ${esc(s.b.name)}">Fix</button>`}`
      : ck?.state === 'pending' ? `<span class="bchip pend">◌ Checks running</span>` : ck?.state === 'pass' ? `<span class="bchip pass">✓ Checks pass</span>` : '',
    ck?.watching ? `<span class="bchip" title="Hover sends ${esc(s.b.name)} the failures when the checks finish">${D.ICONS.eye}Watching${ck.rounds ? ` · ${ck.rounds}/3` : ''}</span>` : '',
    kids.length ? `<span class="bchip">${ICON.agent}${kids.length} helper${kids.length === 1 ? '' : 's'}</span>` : '',
  ].join('');
  const ask = st === 'waiting' && s.ask ? `<div class="bask">${esc(s.ask.line || s.ask.title || 'Waiting for you')}</div>` : '';
  return `<div class="bcard st-${st}${on ? ' on' : ''}" style="--c:${s.b.css}" role="button" tabindex="0" data-bopen="${s.id}" aria-label="${esc(`${s.b.name}, ${WORD[st] || st}: ${titleOf(s)}`)}"${on ? ' aria-current="true"' : ''}>`
    + `<div class="bc1"><span class="bav">${LOGO(s.b.css)}${badge(s.tool)}</span><span class="bnm">${esc(s.b.name)}</span><span class="bst">${esc(help ? 'Helper · ' + (WORD[st] || st) : WORD[st] || st)}</span>${when}</div>`
    + `<div class="bti" title="${esc(titleOf(s))}">${esc(titleOf(s))}</div>${ask}<div class="bmeta">${chips}</div>`
    + (kids.length ? `<div class="bhelp">${kids.map(k => boardCard(k, true)).join('')}</div>` : '') + '</div>';
}
function renderBoard() {
  if (!boardOn) return;
  const lead = s => !leadKey(s) || !sessions.some(x => x.key === leadKey(s));
  const need = sessions.filter(s => last(s).stage === 'waiting').length, work = sessions.filter(s => ['waking', 'working'].includes(last(s).stage)).length;
  const sub = sessions.length ? [`${sessions.length} task${sessions.length === 1 ? '' : 's'}`, work && `${work} working`, need && `<span class="need">${need} need${need === 1 ? 's' : ''} you</span>`].filter(Boolean).join(' · ') : '';
  // Within a column: those waiting on the user first, then the newest.
  const order = (a, b) => (last(b).stage === 'waiting') - (last(a).stage === 'waiting') || (last(b).t0 || 0) - (last(a).t0 || 0);
  const cols = sessions.length ? COLS.map(([h, c, st]) => {
    const list = sessions.filter(s => lead(s) && st.includes(last(s).stage)).sort(order);
    return `<section class="bcol" aria-label="${h[0] + h.slice(1).toLowerCase()}"><h4 style="--k:${c}"><i></i><b>${h}</b><span>${list.length}</span></h4><div class="blist">${list.map(s => boardCard(s)).join('') || '<p class="bnone">Nobody here</p>'}</div></section>`;
  }).join('') : '<div class="bempty"><b>The office is quiet</b><span>Give Kiro, Codex, Cursor or OpenCode a task, and a bot walks in to do it.</span></div>';
  const html = sub + '\u0000' + cols;
  if (html === boardHTML) return;
  boardHTML = html;
  $('#bSub').innerHTML = sub;
  const box = $('#bCols'), top = box.scrollTop, focus = document.activeElement?.closest?.('#bCols [data-bopen]')?.dataset.bopen;
  box.innerHTML = cols; box.scrollTop = top;
  if (focus) box.querySelector(`[data-bopen="${focus}"]`)?.focus({ preventScroll: true });
}
// On the board, the chat's header has the desk's tabs: each opens beside the chat.
function renderSurf() {
  // Once a tab is open, the panel's own row of tabs takes over.
  const el = $('#dSurf'), s = boardOn && drawerOpen && !viewing && panel !== 'desk' && cur();
  el.hidden = !s; if (!s) return;
  const av = availOf(s), open = null;
  const html = D.SURFACES.map(([id, nm, key]) => `<button data-surf="${id}" aria-pressed="${id === open}" title="${esc(nm)} (${key})${av[id][0] ? '' : ' · ' + esc(av[id][1])}" aria-label="${esc(nm)}"${av[id][0] ? '' : ' aria-disabled="true"'}>${D.ICONS[id]}</button>`).join('');
  if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
}
$('#dSurf').addEventListener('click', e => {
  const b = e.target.closest('[data-surf]'), s = cur(); if (!b || !s) return;
  if (panel === 'desk' && desk?.id === s.id && desk.ui.tab === b.dataset.surf) { closePanel(true); syncBoard(); return; }
  deskAsk(s, 'probe'); pickSurface(b.dataset.surf, s.id);
});
$('#bBack').onclick = () => closeBoard();
$('#bNew').onclick = () => openNew();
$('#dBoard').onclick = () => { const s = cur(); openBoard(s && !viewing ? s.id : null); };
$('#bCols').addEventListener('click', e => {
  const fix = e.target.closest('[data-ckfix]'); if (fix) { e.stopPropagation(); return fixChecks(sessions.find(x => x.id === +fix.dataset.ckfix)); }
  const c = e.target.closest('[data-bopen]'); if (!c) return;
  const id = +c.dataset.bopen;
  if (drawerOpen && sel === id && !viewing) { closeDrawer(); syncBoard(); } else openSession(id);
});
$('#bCols').addEventListener('keydown', e => {
  const c = e.target.closest('[data-bopen]'); if (!c || e.target.closest('button')) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSession(+c.dataset.bopen); setTimeout(() => $('#input').focus(), 0); return; }
  // Up and down walk the cards in the order they show.
  const all = [...$('#bCols').querySelectorAll('[data-bopen]')], i = all.indexOf(c), d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (d) { e.preventDefault(); all[clampTo(i + d, 0, all.length - 1)]?.focus(); }
});
addEventListener('resize', () => syncBoard());
// Fix: the PR's failing checks and the end of their logs go to the agent as a reply.
function fixChecks(s) {
  if (!s) return;
  if (!host) { toast(`In Hover this sends the failing checks to ${s.b.name}.`); return; }
  host.postMessage({ type: 'checks', id: s.id, op: 'fix' });
  toast(busy(s) ? `${s.b.name} gets the failing checks after this run.` : `Sent the failing checks to ${s.b.name}.`);
}

// ── Moving around: drag to pan, wheel to zoom, double-click to reset ────
// Where the user left the camera, kept across the page being dropped and made again.
const userView = (() => { try { const v = JSON.parse(localStorage.getItem('office.view')); if (v && [v.x, v.z, v.zoom].every(Number.isFinite)) return v; } catch {} return { x: 0, z: 0, zoom: 1 }; })();
let viewSave;
Object.assign(cam, { x: userView.x, z: userView.z, zoom: userView.zoom });
const FWD = new THREE.Vector3(-1, 0, -1).normalize(), SIN_E = ISO.y / ISO.length();
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
// A move on screen (px, y up) as a move over the floor.
function overFloor(dx, dy, zoom) { const w = 2 * halfWidth(zoom) / W; return { x: (RIGHT.x * dx + FWD.x * dy / SIN_E) * w, z: (RIGHT.z * dx + FWD.z * dy / SIN_E) * w }; }
function zoomBy(k, dx = 0, dy = 0) {
  const old = userView.zoom, nz = clampN(old * k, 0.85, 2.8); if (nz === old) return;
  const a = overFloor(dx, dy, old), b = overFloor(dx, dy, nz);
  userView.x += a.x - b.x; userView.z += a.z - b.z; userView.zoom = nz; clampView();
}
function clampView() { userView.x = clampN(userView.x, -6, 6); userView.z = clampN(userView.z, -5, 5); clearTimeout(viewSave); viewSave = setTimeout(() => localStorage.setItem('office.view', JSON.stringify(userView)), 400); }
function resetView() { Object.assign(userView, { x: 0, z: 0, zoom: 1 }); clampView(); }
canvas.addEventListener('wheel', e => {
  e.preventDefault(); if (drawerOpen || panel) return;
  const r = canvas.getBoundingClientRect(); zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left - W / 2, -(e.clientY - r.top - H / 2));
}, { passive: false });


// ── Pointer and keys ────────────────────────────────────────────────────
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let pointer = null, hovered = null, down = null, dragging = false, px0 = 0, py0 = 0;
const pointAt = e => { const r = canvas.getBoundingClientRect(); pointer = [(e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, e.clientX - r.left, e.clientY - r.top]; };
canvas.addEventListener('pointermove', e => {
  pointAt(e);
  if (down && !drawerOpen && !panel) {
    if (!dragging && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) { dragging = true; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); }
    if (dragging) { const g = overFloor(e.clientX - px0, -(e.clientY - py0), userView.zoom); userView.x -= g.x; userView.z -= g.z; clampView(); }
  }
  px0 = e.clientX; py0 = e.clientY;
});
canvas.addEventListener('pointerleave', () => { pointer = null; });
canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; px0 = e.clientX; py0 = e.clientY; dragging = false; });
canvas.addEventListener('pointerup', e => {
  const was = dragging; dragging = false; down = null; canvas.classList.remove('drag');
  if (was) return;
  // What is under the click itself: a tap can come with no move before it.
  pointAt(e); pick();
  if (hovered?.bot) { const s = sessions.find(x => x.b === hovered.bot); if (s) openSession(s.id); }
  else if (hovered?.desk != null) { const s = sessions.find(x => x.desk === hovered.desk); if (s) openDeskMenu(s, e.clientX, e.clientY); }
  else if (hovered?.prop) hovered.prop.go();
  else if (fab !== 'rest') fold();
  else if (drawerOpen) closeDrawer(); else if (panel) closePanel();
});
canvas.addEventListener('dblclick', () => { if (!hovered && !drawerOpen && !panel) resetView(); });
// The bot's own boxes (not its hit box or ring), for telling it apart from the desk
// in front of it: seen from the camera, a seated bot is behind its monitor, so its
// hit box and the desk's overlap, and the nearer box isn't what the pointer is on.
// Tested against the desk and monitor as two boxes each (deskSolids) rather than the
// room's mesh, which is tens of thousands of triangles to walk on every pointer move.
const botParts = b => { const out = []; b.root.traverse(o => { if (o.isMesh && o !== b.hit && o !== b.ring && o !== b.blob) out.push(o); }); return out; };
function pick() {
  let hit = null;
  if (pointer && !dragging) { ndc.set(pointer[0], pointer[1]); ray.setFromCamera(ndc, camera);
    const found = ray.intersectObjects(hits, false).map(x => x.object);
    const bot = found.find(o => o.userData.bot && sessions.some(s => s.b === o.userData.bot))?.userData.bot;
    const deskHit = found.find(o => o.userData.desk != null && sessions.some(s => s.desk === o.userData.desk));
    const first = found[0];
    if (bot && deskHit) {
      // Both: whichever surface is really under the pointer, the bot's body or the room's.
      const v = ray.intersectObjects([...deskSolids, ...botParts(bot)], false)[0]?.object;
      hit = v && !v.userData.solid ? { bot } : { desk: deskHit.userData.desk };
    } else if (bot && (first?.userData.bot || !first?.userData.prop)) hit = { bot };
    else if (first?.userData.prop) hit = { prop: first.userData.prop };
    // Only a desk with a session at it opens a menu.
    else if (deskHit) hit = { desk: deskHit.userData.desk }; }
  const same = hit?.bot === hovered?.bot && hit?.prop === hovered?.prop && hit?.desk === hovered?.desk;
  if (!same) { hovered = hit; canvas.style.cursor = hit ? 'pointer' : ''; }
  for (const s of sessions) { s.b.hot = s.b === hovered?.bot || s.desk === hovered?.desk || (drawerOpen && s.id === sel) || (panel === 'desk' && desk?.id === s.id); s.tag.classList.toggle('hot', s.b.hot); }
  for (const p of PROPS) p.pane?.material.color.setScalar(p === hovered?.prop ? 1.35 : 1);
  const tip = $('#tip'), atDesk = hovered?.desk != null && sessions.find(s => s.desk === hovered.desk), atBot = hovered?.bot && sessions.find(s => s.b === hovered.bot);
  const want = !pointer || deskMenuFor != null || drawerOpen && atBot && sel === atBot.id ? ''
    : atBot ? `chat:${atBot.id}` : atDesk ? `desk:${atDesk.id}` : hovered?.prop ? 'prop:' + hovered.prop.hint() : '';
  if (want) {
    if (tip.dataset.k !== want) {
      tip.dataset.k = want;
      tip.innerHTML = atBot ? `<i style="--c:${atBot.b.css}">${CHAT}</i>Chat with <b>${esc(atBot.b.name)}</b>`
        : atDesk ? `<i style="--c:${atDesk.b.css}">${D.ICONS.screen}</i><b>${esc(atDesk.b.name)}’s desk</b><span>Browser, terminal, files, screen…</span>`
        : esc(hovered.prop.hint());
      tip.className = atBot ? 'bot' : atDesk ? 'desk' : '';
    }
    tip.style.transform = `translate(${pointer[2] + 14}px,${pointer[3] + 16}px)`; tip.hidden = false;
  } else { tip.hidden = true; tip.dataset.k = ''; }
}
$('#pBody').addEventListener('click', e => {
  const b = e.target.closest('[data-open]'); if (b) return openSession(+b.dataset.open);
  const k = e.target.closest('[data-key]'); if (k) return openHistory(k.dataset.key);
  const d = e.target.closest('[data-del]');
  if (d) { const h = history.find(x => x.key === d.dataset.del); if (h) askDelete({ ...sessions.find(s => s.key === h.key), ...h, archived: !sessions.some(s => s.key === h.key) }); }
});
$('#pBody').addEventListener('input', e => { if (e.target.id === 'hFind') { historyFind = e.target.value; renderPanel(); } });
$('#dClose').onclick = closeDrawer; $('#pClose').onclick = () => closePanel();
// A step with a change or output opens and closes, and stays as the user left it.
function toggleStep(row) {
  const open = !row.classList.contains('open'), map = row.dataset.t ? turnOpen : stepOpen;
  row.classList.toggle('open', open); row.setAttribute('aria-expanded', open); map.set(row.dataset.t || row.dataset.s, open);
}
$('#thread').addEventListener('click', e => {
  const row = e.target.closest('.s.exp,.sum'); if (row) return toggleStep(row);
  const c = e.target.closest('[data-copy]'); if (c) return copyText(c.closest('.cb').querySelector('pre').textContent, c);
  const cp = e.target.closest('[data-cp]'); if (cp) { e.stopPropagation(); return copyText(copies.get(+cp.dataset.cp) ?? '', cp); }
  const rt = e.target.closest('[data-retry]'); if (rt) { const s = cur(), T = s?.turns[+rt.dataset.retry]; if (T?.prompt) doReply(T.prompt); }
  const ck = e.target.closest('[data-restore],[data-again]');
  if (ck) { const s = cur(); if (!host) return toast('In Hover this works on the real session.'); if (s) askRewind(s, ck.dataset.restore != null, +(ck.dataset.restore ?? ck.dataset.again)); }
}, true);
$('#thread').addEventListener('keydown', e => { const row = e.target.closest?.('.s.exp,.sum'); if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleStep(row); } });
function copyText(text, btn) {
  // Text buttons say Copied; icon buttons turn green for a moment.
  const done = () => {
    if (btn.matches('.cp,.act')) { btn.classList.add('ok'); setTimeout(() => btn.classList.remove('ok'), 1400); return; }
    btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
  };
  const old = () => { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); done(); };
  navigator.clipboard?.writeText(text).then(done, old) ?? old();
}
// Links open in the browser, through Hover.
$('#thread').addEventListener('click', e => { const a = e.target.closest('a[href]'); if (!a) return; e.preventDefault(); if (host) host.postMessage({ type: 'link', url: a.href }); else open(a.href, '_blank', 'noopener'); });
$('#dDel').onclick = () => { const s = cur(); if (s) askDelete(s); };
const input = $('#input');
function autosize(el) { el.style.height = '28px'; el.style.height = Math.min(112, Math.max(28, el.scrollHeight)) + 'px'; }

// Pasted, dropped or picked images, kept as data: URLs until sent. Big ones are
// scaled to 2000 px on the long side, which is plenty for Kiro to read them.
const MAX_PICS = 4, attached = { reply: [], new: [] };
function shrink(file) {
  return new Promise(res => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 2000 / Math.max(img.width, img.height));
      if (k === 1 && file.size < 3e6 && /png|jpeg|webp|gif/.test(file.type)) { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); URL.revokeObjectURL(url); return; }
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.9));
    };
    img.onerror = () => { URL.revokeObjectURL(url); res(null); };
    img.src = url;
  });
}
async function addPics(files, which) {
  const list = [...files].filter(f => f.type.startsWith('image/'));
  if (!list.length) return false;
  for (const f of list) {
    if (attached[which].length >= MAX_PICS) { toast(`Up to ${MAX_PICS} images at a time.`); break; }
    const d = await shrink(f); if (d) attached[which].push(d);
  }
  renderPics(which); return true;
}
function renderPics(which) {
  const box = $(which === 'reply' ? '#shots' : '#nShots'), list = attached[which];
  box.hidden = !list.length;
  box.innerHTML = list.map((d, i) => `<div class="shot"><img src="${d}" alt="Image ${i + 1}"><button data-rm="${i}" aria-label="Remove image ${i + 1}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`).join('');
  if (which === 'reply') syncSend(); else renderNew();
}
for (const [which, el, strip] of [['reply', input, '#shots'], ['new', $('#nInput'), '#nShots']]) {
  el.addEventListener('paste', e => { const files = [...(e.clipboardData?.items || [])].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean); if (files.length) { e.preventDefault(); addPics(files, which); } });
  $(strip).addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { attached[which].splice(+b.dataset.rm, 1); renderPics(which); } });
}
const composer = $('#composer');
composer.addEventListener('dragover', e => { if ([...e.dataTransfer.items].some(i => i.kind === 'file')) { e.preventDefault(); composer.classList.add('over'); } });
composer.addEventListener('dragleave', () => composer.classList.remove('over'));
composer.addEventListener('drop', e => { composer.classList.remove('over'); if (e.dataTransfer.files.length) { e.preventDefault(); addPics(e.dataTransfer.files, 'reply'); } });
$('#attach').onclick = () => $('#pick').click();
$('#pick').onchange = e => { addPics(e.target.files, 'reply'); e.target.value = ''; input.focus(); };

function syncSend() {
  const s = cur(), empty = !input.value.trim() && !attached.reply.length, b = $('#send');
  // While a run goes, an empty box makes this the Stop button; words in it queue a reply.
  const running = !!s && !s.archived && busy(s), stop = running && empty;
  b.disabled = empty && !stop; b.classList.toggle('stop', stop);
  const queued = !!s && s.turns.some(t => t.queued);
  const label = stop ? (queued ? 'Stop this reply and send the next one' : 'Stop this run') : running ? 'Queue this reply' : 'Send';
  b.setAttribute('aria-label', label); b.title = stop ? label : label + ' (Enter)';
}
function send() { const v = input.value.trim(), pics = attached.reply.splice(0); if (!v && !pics.length) return; input.value = ''; autosize(input); renderPics('reply'); doReply(v, pics); syncSend(); }
input.addEventListener('input', () => { autosize(input); syncSend(); });
input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
composer.addEventListener('mousedown', e => { if (!e.target.closest('button,textarea,img')) { e.preventDefault(); input.focus(); } });
$('#send').onclick = () => { const s = cur(); if ($('#send').classList.contains('stop')) { if (s) doStop(s); } else send(); };

// New task: the circle, the agents' logos, then the box for the one picked. The
// folder and the model are the tool's own; each session keeps its folder.
function renderTools() {
  $('#fabTools').innerHTML = tools.map((x, i) => `<button class="lg ${x.id}${x.ready ? '' : ' off'}" role="menuitem" data-tool="${x.id}" style="--i:${i}" tabindex="${fab === 'pick' ? 0 : -1}" aria-label="${esc(x.ready ? x.name : `${x.name}: ${x.hint}`)}"><span class="tip">${esc(x.name)}${x.ready ? '' : ' <em>· ' + esc(x.hint) + '</em>'}</span>${logo(x.id)}</button>`).join('');
}
function renderNew() {
  const full = sessions.length >= DESKS.length && !sessions.some(s => !busy(s));
  const tool = tools.find(x => x.id === newTool) || tools[0];
  const who = $('#nWho'); who.className = 'lg ' + tool.id; who.innerHTML = logo(tool.id); who.title = `${tool.name} · change agent`; who.setAttribute('aria-label', `${tool.name}. Change agent`);
  $('#nFolderText').textContent = newFolder ? short(newFolder) : 'Choose a folder';
  $('#nFolder').title = newFolder ? `${newFolder}\nClick to change` : `Pick the folder ${tool.name} works in`;
  $('#nFolder').classList.toggle('none', !newFolder);
  $('#nInput').placeholder = `What should ${tool.name} do? Paste an image to show it.`;
  renderPill('#nModel', tool.id);
  // What this task may do on its own: the tool's setting until the box picks another.
  const acc = newAccessOf(tool);
  $('#nAccessText').textContent = ACCESS[acc][0];
  $('#nAccess').classList.toggle('full', acc === 'full');
  $('#nAccess').title = `${ACCESS[acc][0]}: ${accessNote(acc, tool.id)} Click to change.`;
  $('#nAccess').setAttribute('aria-label', `Tool access: ${ACCESS[acc][0]}. Change`);
  // Said only when something stops the task from starting.
  const why = !tool.ready ? tool.hint : !canStart ? `${maxRunning === 1 ? '1 task is' : maxRunning + ' tasks are'} running. Start another when one is done.` : full ? 'All six desks are busy. Stop or remove a session first.' : '';
  $('#nNote').textContent = why; $('#nNote').hidden = !why;
  // Own branch: a Git project with a commit, for a task that may edit.
  askFolder(newFolder);
  const fi = folderInfo[newFolder], canBranch = !!fi?.ownBranch && acc !== 'read', own = canBranch && ownBranchOf(newFolder);
  const nb = $('#nBranch'); nb.hidden = !canBranch; nb.setAttribute('aria-pressed', own);
  nb.title = own ? `On: ${tool.name} works on a new branch, in a folder of its own. Click to work in the folder itself.` : `Off: ${tool.name} works in the folder itself. Click to give it its own branch.`;
  nb.setAttribute('aria-label', `Own branch: ${own ? 'on' : 'off'}`);
  // Helpers: the agent may ask other agents for help (OpenCode's shared server can't lead).
  const canHelp = helpersOK && tool.id !== 'opencode', help = canHelp && helpersPicked;
  const nh = $('#nHelp'); nh.hidden = !canHelp; nh.setAttribute('aria-pressed', help);
  nh.title = help ? `On: ${tool.name} may ask other agents for help. Click to turn off.` : `Off: let ${tool.name} ask other agents for help.`;
  nh.setAttribute('aria-label', `Helpers: ${help ? 'on' : 'off'}`);
  const n = fi?.changes || 0, others = fi?.others || 0, info = !canBranch ? '' : own
    ? `<b>Own branch</b> from ${esc(fi.branch || 'HEAD')}, in a folder of its own.${n ? ` ${n} uncommitted change${n === 1 ? ' stays' : 's stay'} in your checkout.` : ''}`
    : others ? `${others} other agent${others === 1 ? ' is' : 's are'} working in this project. <b>Own branch</b> keeps their changes apart.` : '';
  const ni = $('#nInfo'); ni.innerHTML = why ? '' : info; ni.hidden = !!why || !info;
  const draft = !!$('#nInput').value.trim() || attached.new.length > 0;
  $('#nGo').disabled = !tool.ready || !canStart || full || !newFolder || !draft;
  $('#nGo').title = !newFolder ? 'Choose a folder first' : `Start (Enter). ${tool.name} starts with ${ACCESS[acc][0].toLowerCase()}.`;
  $('#fab').classList.toggle('draft', draft);
}
function setFab(to) {
  if (to === fab) return;
  fab = to; const f = $('#fab');
  f.className = 's-' + to; $('#fabMain').setAttribute('aria-expanded', to === 'pick');
  $('#fabMain').setAttribute('aria-label', to === 'pick' ? 'Close' : 'New task');
  $('#newtask').setAttribute('aria-hidden', to !== 'open');
  renderTools(); renderNew();
  if (to === 'pick') $('#fabTools .lg:not(.off)')?.focus();
  else if (to === 'open') setTimeout(() => $('#nInput').focus(), 60);
}
// Back to the circle; what was typed stays for next time.
function fold() { if (fab === 'rest') return; const had = fab === 'open' || document.activeElement?.closest('#fab'); closeMenu(); setFab('rest'); if (had) $('#fabMain').focus({ preventScroll: true }); }
function openNew() { if (drawerOpen) closeDrawer(); closePanel(); setFab('pick'); }
$('#fabMain').onclick = () => fab === 'pick' ? fold() : openNew();
$('#fabTools').onclick = e => {
  const b = e.target.closest('[data-tool]'); if (!b) return;
  const x = tools.find(t => t.id === b.dataset.tool);
  // A tool that isn't ready opens its one-click setup where the host has one.
  if (!x.ready) { if (x.canSetup && host) { host.postMessage({ type: 'setup', tool: x.id, open: true }); return; } return toast(x.hint); }
  newTool = x.id; toolPicked = true; setFab('open');
};
$('#fabTools').addEventListener('keydown', e => {
  const items = [...$('#fabTools').querySelectorAll('.lg')], i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); items[(i + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length]?.focus(); }
});
$('#nWho').onclick = () => { closeMenu(); setFab('pick'); };
$('#nFold').onclick = fold;
$('#nAttach').onclick = () => $('#nPick').click();
$('#nPick').onchange = e => { addPics(e.target.files, 'new'); e.target.value = ''; $('#nInput').focus(); };
{ const c = $('#newtask');
  c.addEventListener('dragover', e => { if ([...e.dataTransfer.items].some(i => i.kind === 'file')) { e.preventDefault(); c.classList.add('over'); } });
  c.addEventListener('dragleave', () => c.classList.remove('over'));
  c.addEventListener('drop', e => { c.classList.remove('over'); if (e.dataTransfer.files.length) { e.preventDefault(); addPics(e.dataTransfer.files, 'new'); } }); }

// ── The model pill and its menu ─────────────────────────────────────────
// The pick is the tool's default from then on, as in Settings, from its next turn.
const EFFORT = e => e === 'xhigh' ? 'X-High' : e ? e[0].toUpperCase() + e.slice(1) : '';
// The efforts a model takes: its own levels (OpenCode's variants), or the tool's list
// when models don't carry any.
const effortsFor = (x, id) => { const ms = x.models || [], m = ms.find(m => m.id === id); return ms.some(m => m.levels) ? m?.levels || [] : x.efforts || []; };
const effortsOf = x => effortsFor(x, x.model || '');
function renderPill(sel, toolId) {
  const x = tools.find(t => t.id === toolId) || tools[0], el = $(sel);
  const m = (x.models || []).find(m => m.id === (x.model || '')) || (x.models || [])[0];
  const eff = effortsOf(x).includes(x.effort) ? x.effort : null;
  el.dataset.tool = x.id;
  el.innerHTML = `<span>${esc(m?.name || 'Default')}</span>${eff ? `<em>${esc(EFFORT(eff))}</em>` : ''}<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>`;
  el.setAttribute('aria-label', `Model: ${m?.name || 'Default'}${eff ? ', ' + EFFORT(eff) : ''}. Change`);
  el.hidden = !(x.models || []).length;
}
let menuFor = null;
function openMenu(pill) {
  const x = tools.find(t => t.id === pill.dataset.tool); if (!x) return;
  const menu = $('#mMenu'); menuFor = pill; pill.setAttribute('aria-expanded', 'true');
  const cur = x.model || (x.models[0]?.id ?? '');
  // As in Cursor: a model that takes an effort has a chevron, and its efforts open to
  // the side on hover (or ArrowRight). The picked model shows its effort.
  menu.innerHTML = `<h5>${esc(x.name)} model</h5>` + x.models.map(m => {
    const lv = effortsFor(x, m.id), eff = m.id === cur && lv.includes(x.effort) ? x.effort : null;
    return `<button role="menuitemradio" class="mrow" aria-checked="${m.id === cur}" data-model="${esc(m.id)}"${lv.length ? ' aria-haspopup="menu" aria-expanded="false"' : ''}><span>${esc(m.name)}</span>${eff ? `<em>${esc(EFFORT(eff))}</em>` : ''}${lv.length ? '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>' : ''}</button>`;
  }).join('') + `<p>Used by ${esc(x.name)} from its next turn.</p>`;
  menu.hidden = false;
  const r = pill.getBoundingClientRect(), o = view.getBoundingClientRect(), mh = Math.min(menu.scrollHeight, o.height - 20);
  menu.style.left = Math.max(8, Math.min(r.left - o.left, o.width - 258)) + 'px';
  menu.style.top = Math.max(8, r.top - o.top - mh - 6) + 'px';
  (menu.querySelector('[aria-checked="true"]') || menu.querySelector('button'))?.focus();
}
function closeMenu() { if (!menuFor) return; closeSub(); $('#mMenu').hidden = true; menuFor.setAttribute('aria-expanded', 'false'); menuFor.focus(); menuFor = null; }
// The efforts of one model, beside the menu: to its right, or its left where the office
// has no room, with the first level level with the model's row.
let subFor = null, subTimer = 0;
function openSub(row, focus) {
  clearTimeout(subTimer);
  const x = tools.find(t => t.id === menuFor?.dataset.tool), sub = $('#mSub');
  if (!x || row === subFor) { if (x && focus) (sub.querySelector('[aria-checked="true"]') || sub.querySelector('button'))?.focus(); return; }
  closeSub();
  const lv = effortsFor(x, row.dataset.model); if (!lv.length) return;
  subFor = row; row.setAttribute('aria-expanded', 'true'); row.classList.add('open');
  sub.setAttribute('aria-label', `${row.querySelector('span').textContent} ${x.effortLabel || 'Effort'}`);
  sub.innerHTML = `<h5>${esc(x.effortLabel || 'Effort')}</h5>` + lv.map(e => `<button role="menuitemradio" aria-checked="${e === x.effort}" data-effort="${esc(e)}">${esc(EFFORT(e))}</button>`).join('');
  sub.hidden = false;
  const m = $('#mMenu').getBoundingClientRect(), r = row.getBoundingClientRect(), o = view.getBoundingClientRect(), w = sub.offsetWidth, h = sub.offsetHeight;
  let left = m.right - o.left + 4;
  if (left + w > o.width - 8) left = Math.max(8, m.left - o.left - w - 4);
  sub.style.left = left + 'px';
  sub.style.top = Math.max(8, Math.min(r.top - o.top - sub.querySelector('button').offsetTop, o.height - h - 8)) + 'px';
  if (focus) (sub.querySelector('[aria-checked="true"]') || sub.querySelector('button'))?.focus();
}
function closeSub() {
  clearTimeout(subTimer); if (!subFor) return;
  $('#mSub').hidden = true; subFor.setAttribute('aria-expanded', 'false'); subFor.classList.remove('open'); subFor = null;
}
// The model and effort picked, kept as the tool's default.
function pickModel(x, model, effort) {
  x.model = model; x.effort = effort;
  host?.postMessage({ type: 'setModel', tool: x.id, model: x.model, effort: x.effort || null });
  renderPill('#' + menuFor.id, x.id); closeMenu();
}
for (const id of ['#dModel', '#nModel']) $(id).onclick = e => { e.stopPropagation(); menuFor === $(id) ? closeMenu() : (closeMenu(), openMenu($(id))); };
// The new task's tool access: Trust all never asks; the rest ask more, or change nothing.
function openAccess(pill) {
  const x = tools.find(t => t.id === newTool) || tools[0], menu = $('#mMenu'), now = newAccessOf(x);
  menuFor = pill; pill.setAttribute('aria-expanded', 'true');
  menu.innerHTML = `<h5>${esc(x.name)} may</h5>` + Object.keys(ACCESS).filter(a => a !== 'read' || x.readOnly)
    .map(a => `<button role="menuitemradio" class="acc-opt" aria-checked="${a === now}" data-access="${a}"><span><b>${esc(ACCESS[a][0])}</b><em>${esc(accessNote(a, x.id))}</em></span></button>`).join('')
    + '<p>For this task only. Settings keeps the default.</p>';
  menu.hidden = false;
  const r = pill.getBoundingClientRect(), o = view.getBoundingClientRect(), mh = Math.min(menu.scrollHeight, o.height - 20);
  menu.style.left = Math.max(8, Math.min(r.left - o.left, o.width - 258)) + 'px';
  menu.style.top = Math.max(8, r.top - o.top - mh - 6) + 'px';
  (menu.querySelector('[aria-checked="true"]') || menu.querySelector('button'))?.focus();
}
$('#nAccess').onclick = e => { e.stopPropagation(); menuFor === $('#nAccess') ? closeMenu() : (closeMenu(), openAccess($('#nAccess'))); };
$('#mMenu').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !menuFor) return;
  if (b.dataset.access) { newAccess[newTool] = b.dataset.access; closeMenu(); renderNew(); return; }
  // A model on its own keeps the effort, which applies where the model takes it.
  const x = tools.find(t => t.id === menuFor.dataset.tool);
  if (b.dataset.model != null) pickModel(x, b.dataset.model, x.effort);
});
// A short wait before another row's efforts replace the open ones, so the pointer can
// cross a row or two on its way over to them.
$('#mMenu').addEventListener('pointerover', e => {
  const row = e.target.closest('.mrow'); if (!row) return;
  clearTimeout(subTimer);
  if (row !== subFor) subTimer = setTimeout(() => openSub(row), subFor ? 160 : 60);
});
$('#mMenu').addEventListener('scroll', closeSub);
$('#mSub').addEventListener('pointerenter', () => clearTimeout(subTimer));
$('#mSub').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !subFor || !menuFor) return;
  pickModel(tools.find(t => t.id === menuFor.dataset.tool), subFor.dataset.model, b.dataset.effort);
});
// Arrows move within a list; Right opens a model's efforts and Left (or Esc) goes back.
const arrows = (e, list) => {
  const items = [...list.querySelectorAll('button')], i = items.indexOf(document.activeElement);
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return false;
  e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  return true;
};
$('#mMenu').addEventListener('keydown', e => {
  if (arrows(e, $('#mMenu'))) closeSub();
  else if (e.key === 'ArrowRight' && document.activeElement?.matches('.mrow[aria-haspopup]')) { e.preventDefault(); openSub(document.activeElement, true); }
  else if (e.key === 'Escape') { e.stopPropagation(); subFor ? closeSub() : closeMenu(); }
});
$('#mSub').addEventListener('keydown', e => {
  if (arrows(e, $('#mSub'))) return;
  if (e.key === 'ArrowLeft' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const row = subFor; closeSub(); row?.focus(); }
});
addEventListener('pointerdown', e => { if (menuFor && !e.target.closest('#mMenu,#mSub,.mpill,#nAccess')) closeMenu(); });

// ── The desk: T3 Code's panel launcher, for one session ─────────────────
// A click on a desk opens its menu (Browser, Terminal, Files, Diff, Pull request,
// Linked pull requests, Agents, Screen), each with its letter. A row opens the wide
// side panel on that surface, with the others as tabs along its top. The data comes
// from Hover ({type:'desk', what}), asked again while the session changes; the
// screen comes as frames ({type:'screen'}) while its tab shows.
let deskMenuFor = null, deskSubOpen = false, desk = null, deskDirty = false, deskHTML = '';
const probes = {}, deskUI = {}, deskCache = new Map(), deskAt = {}, deskInflight = {};
const deskKey = (id, what, arg) => `${id}|${what}|${arg ?? ''}`;
const deskGet = (s, what, arg) => deskCache.get(deskKey(s.id, what, arg));
const deskSteps = s => s.turns.flatMap(t => (t.steps || []).map(stepOf));
const deskOf = () => desk && sessions.find(x => x.id === desk.id);
const uiOf = id => deskUI[id] ||= { tab: 'browser', url: null, file: null, find: '', open: new Set(), diffOpen: new Map(), agentOpen: new Set(), watch: false };
// The Agents tab is also where a lead's helpers switch is, so it opens wherever helpers can.
const availOf = s => { const a = D.availability(probes[s.id], s, deskSteps(s)); if (helpersOK && s.tool !== 'opencode' && !leadKey(s)) a.agents = [true, '']; return a; };
const clampTo = (v, a, b) => Math.max(a, Math.min(b, v));

function deskAsk(s, what, arg) {
  const k = deskKey(s.id, what, arg); deskAt[k] = Date.now(); deskInflight[k] = Date.now();
  if (host) host.postMessage({ type: 'desk', id: s.id, what, arg });
  else setTimeout(() => onDesk({ id: s.id, what, arg, data: demoDesk(s, what, arg) }), 150);
}
function onDesk(m) {
  const k = deskKey(m.id, m.what, m.arg); delete deskInflight[k];
  deskCache.set(k, m.data);
  if (m.what === 'probe') { probes[m.id] = m.data; if (deskMenuFor === m.id) renderDeskMenu(); }
  if (m.what === 'browser' && deskSubOpen && deskMenuFor === m.id) openDeskSub();
  const s = deskOf();
  if (s?.id === m.id) {
    // The browser opens on the newest local server the agent started, if any.
    if (m.what === 'browser' && !desk.ui.url && !desk.ui.picked) { const p = m.data?.pages?.find(x => x.local) || m.data?.pages?.[0]; if (p) desk.ui.url = p.url; }
    renderDesk();
  }
}
// How often a surface is asked again while its session changes (ms); git and gh less.
const PERIOD = { terminal: 700, agents: 700, browser: 1500, files: 3000, file: 4000, diff: 2500, pr: 30000, issues: 30000, linked: 30000, probe: 4000 };
function deskFetch(force) {
  const s = deskOf(); if (!s || paused) return;
  const ui = desk.ui, what = ui.tab === 'files' && ui.file ? 'file' : ui.tab, arg = what === 'file' ? ui.file : undefined;
  const due = (w, a, f) => {
    const k = deskKey(s.id, w, a), age = Date.now() - (deskAt[k] || 0);
    if (deskInflight[k] && Date.now() - deskInflight[k] < 15000) return;
    if ((f && age > 400) || (deskDirty && age > PERIOD[w]) || age > (busy(s) ? Math.max(PERIOD[w], 6000) : 60000)) deskAsk(s, w, a);
  };
  if (what !== 'screen') due(what, arg, force);
  if (what === 'browser' || force) due('probe', undefined, force);
  deskDirty = false;
}
setInterval(() => deskFetch(false), 500);

function openDeskMenu(s, x, y) {
  closeMenu(); closeHud(); fold(); closeDeskSub();
  deskMenuFor = s.id; const m = $('#deskMenu'); m.dataset.for = ''; renderDeskMenu();
  const o = view.getBoundingClientRect(); m.hidden = false;
  m.style.left = clampTo(x - o.left + 6, 8, o.width - m.offsetWidth - 8) + 'px';
  m.style.top = clampTo(y - o.top - 12, 8, o.height - m.offsetHeight - 8) + 'px';
  // It grows from where the click was.
  m.style.setProperty('--ox', `${x - o.left - parseFloat(m.style.left)}px`); m.style.setProperty('--oy', `${y - o.top - parseFloat(m.style.top)}px`);
  m.style.animation = 'none'; void m.offsetWidth; m.style.animation = '';
  (m.querySelector('.dtile:not([aria-disabled="true"])') || m.querySelector('.dtile'))?.focus();
  deskAsk(s, 'probe'); deskAsk(s, 'browser');
}
// The desk as a card, in the chat's style: who works here and on what (the chat's
// header), what it does now (the chat's live step, or the answer it gave), its nine
// surfaces as tiles with what each holds, and a reply box. Built once per open; the
// parts redraw in place, so a reply being typed keeps its text and focus.
function renderDeskMenu() {
  const s = sessions.find(x => x.id === deskMenuFor); if (!s) return closeDeskMenu();
  const m = $('#deskMenu'), x = toolOf(s);
  if (m.dataset.for !== String(s.id)) {
    m.dataset.for = String(s.id);
    m.innerHTML = '<div class="dhd"></div><div class="dnow"></div><div class="dtiles" role="group" aria-label="Surfaces"></div>'
      + `<div class="dcomp composer"><textarea id="dmInput" rows="1" aria-label="Reply"></textarea><button class="go" id="dmGo" aria-label="Send"><svg class="up" viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg><svg class="sq" viewBox="0 0 24 24"><rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="#000" stroke="none"/></svg></button></div>`
      + `<button role="menuitem" class="dchat" data-chat>${CHAT}<span></span><kbd>↵</kbd></button>`;
  }
  m.setAttribute('aria-label', `${s.b.name}’s desk`);
  m.style.setProperty('--c', s.b.css);
  const T = last(s), st = T.stage, p = probes[s.id], av = availOf(s), b = busy(s);
  const focus = document.activeElement?.closest?.('#deskMenu [data-surface]')?.dataset.surface;
  const what = { waking: 'Waking up', working: 'Working', waiting: 'Waiting for you', done: 'Done', failed: 'Couldn’t finish', stopped: 'Stopped', queued: 'Queued' }[st] || '';
  const clock = b && T.t0 ? ` <span class="tm" data-t0="${T.t0}">${clockOf(T.t0)}</span>` : T.took != null ? ` · ${took(T.took)}` : '';
  const ac = ACCESS[s.access];
  const head = `<span class="dav"><span class="lg ${TOOLS[s.tool] ? s.tool : 'kiro'}" role="img" aria-label="${esc(x.name)}" title="${esc(x.name)}">${logo(s.tool)}</span><i class="dot st-${st}"></i></span>`
    + `<div class="dtt"><b>${esc(s.b.name)}’s desk</b><span class="dtl" title="${esc(s.title)}">${esc(s.title)}</span>`
    + `<div class="dmeta"><span class="chip dst st-${st}">${esc(what)}${clock}</span>${s.folder ? `<span class="chip" title="${esc(s.folder)}">${FOLDER}<span>${esc(short(s.folder))}</span></span>` : ''}${ac ? `<span class="chip ${s.access}" title="${esc(accessNote(s.access, s.tool))}">${SHIELD}${esc(ac[0])}</span>` : ''}${s.ctx != null ? `<span class="chip" title="${s.ctx}% of the context window used">${s.ctx}%</span>` : ''}</div></div>`;
  const hd = m.querySelector('.dhd'); if (hd.dataset.h !== head) { hd.innerHTML = head; hd.dataset.h = head; }
  // What it is doing: its last steps as the chat shows them, the helpers it has out,
  // the question it waits on, or what it answered.
  const list = (T.steps || []).map(stepOf), helpers = minis.filter(n => n.s === s && !n.leaving);
  let now = '';
  if (st === 'waiting' && s.ask) now = `<div class="dask"><b>${esc(s.ask.title || 'A question for you')}</b>${s.ask.line ? `<span>${esc(s.ask.line)}</span>` : ''}<button class="pbtn sm" data-chat>Review</button></div>`;
  else if (b) {
    const rows = list.slice(-3).map((y, j, a) => stepRow(y, `dm:${s.id}:${list.length - a.length + j}`, j === a.length - 1 && !ended(y), false)).join('');
    now = rows ? `<div class="steps">${rows}</div>` : `<p class="dline">${esc(bubbleFor(s) || 'Getting started…')}</p>`;
    if (helpers.length) now += `<p class="dhelp">${helpers.map(n => `<i style="--h:#${n.mats[0].color.getHexString()}"></i>`).join('')}${helpers.length === 1 ? 'A helper is' : `${helpers.length} helpers are`} on subagent tasks at the desk</p>`;
  } else if (T.answer) {
    const plain = T.answer.replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>|\-]+/g, ' ').replace(/\[(.*?)\]\(.*?\)/g, '$1').replace(/\s+/g, ' ').trim();
    const edits = new Set(list.filter(y => y.k === 'edit').map(y => y.name)).size;
    now = `<div class="dans${st === 'failed' ? ' err' : ''}">${esc(plain.length > 220 ? plain.slice(0, 219) + '…' : plain)}</div><p class="dline">${[`${list.length} step${list.length === 1 ? '' : 's'}`, edits && `${edits} file${edits === 1 ? '' : 's'} edited`].filter(Boolean).join(' · ')}</p>`;
  } else now = `<p class="dline">${esc(bubbleFor(s) || 'Nothing yet.')}</p>`;
  const nw = m.querySelector('.dnow'); if (nw.dataset.h !== now) { nw.innerHTML = now; nw.dataset.h = now; }
  const tiles = D.SURFACES.map(([id, name, key]) => {
    const [ok, why] = av[id], n = id === 'agents' ? p?.running || 0 : 0;
    const live = id === 'screen' && s.testing || id === 'browser' && s.browsing;
    return `<button role="menuitem" class="dtile${live ? ' live' : ''}" data-surface="${id}" aria-keyshortcuts="${key}"${ok ? '' : ` aria-disabled="true" title="${esc(why)}"`}>`
      + `<span class="di">${D.ICONS[id]}${n ? `<b class="bdg">${n}</b>` : ''}${live ? '<i class="lv"></i>' : ''}</span><kbd>${key}</kbd><span class="dl">${esc(name)}</span><span class="dd">${esc(ok ? D.tileDetail(id, p, s, agentTabs[s.id], deskGet(s, 'browser')?.pages) : why)}</span></button>`;
  }).join('');
  const tl = m.querySelector('.dtiles'); if (tl.dataset.h !== tiles) { tl.innerHTML = tiles; tl.dataset.h = tiles; }
  const inp = $('#dmInput');
  inp.placeholder = s.archived ? `Reply to wake ${x.name}…` : s.ask ? `Or tell ${s.b.name} what to do instead…` : b ? `Reply. ${s.b.name} reads it after this run` : `Reply to ${s.b.name}…`;
  syncDeskSend();
  m.querySelector('.dchat span').textContent = `Open the chat with ${s.b.name}`;
  if (focus && !m.contains(document.activeElement)) m.querySelector(`[data-surface="${focus}"]`)?.focus();
}
// One round button, as the chat's: sends what is typed, or stops the run when empty.
function syncDeskSend() {
  const s = sessions.find(x => x.id === deskMenuFor), g = $('#dmGo'); if (!s || !g) return;
  const stop = busy(s) && !$('#dmInput').value.trim();
  g.classList.toggle('stop', stop); g.setAttribute('aria-label', stop ? 'Stop' : 'Send'); g.title = stop ? 'Stop the run' : 'Send (Enter)';
  g.disabled = !stop && !$('#dmInput').value.trim();
}
function deskSend() {
  const s = sessions.find(x => x.id === deskMenuFor); if (!s) return;
  const v = $('#dmInput').value.trim();
  if (!v) { if (busy(s)) doStop(s); return; }
  doReply(v, [], s); $('#dmInput').value = ''; autosize($('#dmInput')); syncDeskSend();
  toast(busy(s) ? `${s.b.name} reads it after this run.` : `Sent to ${s.b.name}.`);
}
function closeDeskMenu() { if (deskMenuFor == null) return; closeDeskSub(); deskMenuFor = null; $('#deskMenu').hidden = true; }
// The pages the agent opened, beside the Browser row, as T3 Code's profiles are.
function openDeskSub(focus) {
  const s = sessions.find(x => x.id === deskMenuFor), pages = s && deskGet(s, 'browser')?.pages; if (!pages?.length) return;
  const sub = $('#deskSub'), row = $('#deskMenu [data-surface="browser"]');
  sub.innerHTML = `<h5>Pages ${esc(s.b.name)} opened</h5>` + pages.slice(0, 12).map(p => `<button role="menuitem" data-url="${esc(p.url)}" title="${esc(p.url)}">${p.kind === 'server' ? D.ICONS.server : D.ICONS.browser}<span>${esc(p.kind === 'fetch' && p.title ? p.title : D.pageLabel(p.url))}</span><em>${esc(D.KINDS[p.kind] || '')}</em></button>`).join('');
  sub.hidden = false; deskSubOpen = true; row?.setAttribute('aria-expanded', 'true'); row?.classList.add('open');
  const m = $('#deskMenu').getBoundingClientRect(), r = row.getBoundingClientRect(), o = view.getBoundingClientRect();
  let left = m.right - o.left + 4; if (left + sub.offsetWidth > o.width - 8) left = Math.max(8, m.left - o.left - sub.offsetWidth - 4);
  sub.style.left = left + 'px'; sub.style.top = clampTo(r.top - o.top - 6, 8, o.height - sub.offsetHeight - 8) + 'px';
  if (focus) sub.querySelector('button')?.focus();
}
function closeDeskSub() { if (!deskSubOpen) return; deskSubOpen = false; $('#deskSub').hidden = true; const row = $('#deskMenu [data-surface="browser"]'); row?.setAttribute('aria-expanded', 'false'); row?.classList.remove('open'); }
function pickSurface(id, sid) {
  const s = sessions.find(x => x.id === (sid ?? deskMenuFor ?? desk?.id)); if (!s) return;
  const [ok, why] = availOf(s)[id];
  if (!ok) { toast(why); return; }
  if ((id === 'pr' || id === 'issues') && host) host.postMessage({ type: 'gh' });
  openDesk(s.id, id);
}
$('#deskMenu').addEventListener('click', e => {
  if (e.target.closest('[data-chat]')) { const id = deskMenuFor; closeDeskMenu(); return openSession(id); }
  if (e.target.closest('#dmGo')) return deskSend();
  if (e.target.closest('.dcomp')) { $('#dmInput').focus(); return; }
  const b = e.target.closest('.dtile'); if (b) pickSurface(b.dataset.surface);
});
$('#deskMenu').addEventListener('input', e => { if (e.target.id === 'dmInput') { autosize(e.target); syncDeskSend(); } });
$('#deskSub').addEventListener('click', e => { const b = e.target.closest('[data-url]'); if (!b) return; const id = deskMenuFor; closeDeskMenu(); openDesk(id, 'browser', { url: b.dataset.url }); });
$('#deskMenu').addEventListener('keydown', e => {
  if (e.target.id === 'dmInput') {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); deskSend(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeDeskMenu(); }
    e.stopPropagation(); return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const f = D.SURFACES.find(x => x[2].toLowerCase() === e.key.toLowerCase());
  if (f) { e.preventDefault(); e.stopPropagation(); pickSurface(f[0]); return; }
  if (e.key === 'Enter' && !document.activeElement?.closest('.dtile,button')) { e.preventDefault(); const id = deskMenuFor; closeDeskMenu(); openSession(id); return; }
  // The tiles are a grid of four: arrows move across and down.
  const tiles = [...$('#deskMenu').querySelectorAll('.dtile')], i = tiles.indexOf(document.activeElement);
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[e.key];
  if (step != null && i >= 0) {
    e.preventDefault(); closeDeskSub();
    const j = i + step;
    if (j >= tiles.length) $('#dmInput').focus(); else if (j >= 0) tiles[j].focus();
    return;
  }
  if (step != null) { e.preventDefault(); (e.key === 'ArrowUp' ? tiles[tiles.length - 1] : tiles[0])?.focus(); return; }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeDeskMenu(); }
});
$('#deskSub').addEventListener('keydown', e => {
  if (arrows(e, $('#deskSub'))) return;
  if (e.key === 'ArrowLeft' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeDeskSub(); $('#deskMenu [data-surface="browser"]')?.focus(); }
});
addEventListener('pointerdown', e => { if (deskMenuFor != null && !e.target.closest('#deskMenu,#deskSub')) closeDeskMenu(); });

function openDesk(id, tab, opts = {}) {
  closeDeskMenu();
  const s = sessions.find(x => x.id === id); if (!s) return;
  const ui = uiOf(id);
  if (opts.url) { ui.url = opts.url; ui.picked = true; }
  if (desk && desk.id !== id) leaveDesk();
  if (tab !== 'screen') { ui.control = false; ui.replay = null; ui.big = false; }
  $('#panel').classList.toggle('big', !!ui.big && tab === 'screen');
  ui.tab = tab; desk = { id, ui };
  if ((tab === 'pr' || tab === 'issues') && host) host.postMessage({ type: 'gh' });
  if (panel !== 'desk') openPanel('desk'); else renderDesk();
  deskFetch(true); screenPulse();
}
// The panel goes, or shows something else: the screen stops, the page in the browser goes.
function leaveDesk() {
  if (!desk) return;
  if (host && spacePlaced !== 'none') { host.postMessage({ type: 'spaceOverlay', space: spacePlaced.split('|')[0], rect: null }); spacePlaced = 'none'; }
  desk.ui.control = false; desk.ui.big = false; desk.ui.replay = null; $('#panel').classList.remove('big');
  desk = null; deskHTML = ''; screenPulse(); placeBrowser();
  const body = $('#pBody'); body.classList.remove('desk'); body.innerHTML = '';
}
function renderDesk() {
  const s = deskOf(); if (!s) { closePanel(); return; }
  const ui = desk.ui, tab = ui.tab, name = D.SURFACES.find(x => x[0] === tab)[1], bot = s.b.name;
  $('#pTitle').textContent = tab === 'files' && ui.file ? ui.file.split('/').pop() : name;
  $('#pSub').textContent = `${bot} · ${s.title}`;
  const body = $('#pBody'); body.classList.add('desk');
  if (!body.querySelector(':scope > .dtabs')) { body.innerHTML = '<div class="dtabs" role="tablist" aria-label="Desk"></div><div class="dbody"></div>'; deskHTML = ''; }
  const av = availOf(s), p = probes[s.id];
  const tabs = D.SURFACES.map(([id, nm, key]) => `<button role="tab" data-tab="${id}" aria-selected="${id === tab}" aria-label="${esc(nm)}" title="${esc(nm)} (${key})${av[id][0] ? '' : ' · ' + esc(av[id][1])}"${av[id][0] ? '' : ' aria-disabled="true"'}>${D.ICONS[id]}${id === 'agents' && p?.running ? `<b class="bdg">${p.running}</b>` : ''}${id === 'screen' && s.testing ? '<b class="rec"></b>' : ''}</button>`).join('');
  const tabsEl = body.querySelector('.dtabs'); if (tabsEl.dataset.h !== tabs) { tabsEl.innerHTML = tabs; tabsEl.dataset.h = tabs; }
  const el = body.querySelector('.dbody');
  // (Not data-tab or data-file: the clicks inside look for those.)
  if (el.dataset.view !== tab || el.dataset.shows !== (ui.file || '')) { el.dataset.view = tab; el.dataset.shows = ui.file || ''; el.innerHTML = ''; deskHTML = ''; body.scrollTop = 0; }
  if (tab === 'browser') return renderBrowser(s, el);
  if (tab === 'screen') return spacesOn ? renderSpace(s, el) : renderScreen(s, el);
  const html = tab === 'terminal' ? D.terminalHTML(deskGet(s, 'terminal'), bot)
    : tab === 'files' ? (ui.file ? D.fileHTML(deskGet(s, 'file', ui.file), ui.file) : D.filesHTML(deskGet(s, 'files'), ui, bot))
    : tab === 'diff' ? wtBar(s) + D.diffHTML(deskGet(s, 'diff'), ui)
    : tab === 'pr' ? D.prHTML(deskGet(s, 'pr'), t => md(t, s), gh, ui, checkActs(s, deskGet(s, 'pr')))
    : tab === 'issues' ? D.issuesHTML(deskGet(s, 'issues'), gh)
    : tab === 'linked' ? D.linkedHTML(deskGet(s, 'linked'))
    : delegateRow(s) + D.agentsHTML(deskGet(s, 'agents'), ui);
  if (html === deskHTML) return;
  // A pull request being written isn't redrawn under the user's typing.
  if (tab === 'pr' && document.activeElement?.closest?.('#pBody [data-prform]') && !ui.prDirty) return;
  ui.prDirty = false;
  const atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 40, top = body.scrollTop, findHad = document.activeElement?.id === 'fFind';
  deskHTML = html; el.innerHTML = html;
  // The terminal follows its newest output while the user is at its end.
  body.scrollTop = tab === 'terminal' && (atEnd || !top) ? 1e9 : top;
  if (findHad) { const f = $('#fFind'); f?.focus(); f?.setSelectionRange(f.value.length, f.value.length); }
}
// The bar redraws as the pages change; the page itself only when its address does, so
// an app the user is looking at isn't reloaded under them.
function renderBrowser(s, el) {
  const ui = desk.ui;
  if (!el.querySelector('.bwrap')) el.innerHTML = '<div class="bwrap"><div class="bbar"></div><div class="bview"></div></div>';
  const tab = agentTabs[s.id];
  const bar = hostBrowser ? D.nativeBarHTML(deskGet(s, 'browser'), tab, ui.url, s.b.name, s.browsing) : D.browserBarHTML(deskGet(s, 'browser'), ui.url, s.b.name), barEl = el.querySelector('.bbar');
  if (barEl.dataset.h !== bar && document.activeElement?.id !== 'bAddr') { barEl.innerHTML = bar; barEl.dataset.h = bar; }
  const v = el.querySelector('.bview');
  if (hostBrowser) {
    // Hover's own browser, the one the agent drives, is laid over this box by the host
    // (placeBrowser). The newest local server opens in it if nothing has yet.
    if (!tab?.url && ui.url && ui.sent !== ui.url) { ui.sent = ui.url; host.postMessage({ type: 'browserGo', id: s.id, url: ui.url }); }
    const inner = tab?.url ? '<div class="bnat"><i class="spin"></i></div>' : `<div class="bnat">${D.browserEmptyHTML(s.b.name)}</div>`;
    if (v.dataset.url !== 'native' || v.dataset.h !== inner) { v.dataset.url = 'native'; v.dataset.h = inner; v.innerHTML = inner; }
    placeBrowser();
    return;
  }
  if (v.dataset.url === (ui.url || '')) return;
  v.dataset.url = ui.url || '';
  if (!ui.url) { v.innerHTML = D.browserEmptyHTML(s.b.name); return; }
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(ui.url);
  // Sandboxed: scripts run, but it can't reach the office, open windows or move the page.
  v.innerHTML = `<iframe sandbox="allow-scripts allow-forms allow-same-origin" referrerpolicy="no-referrer" src="${esc(ui.url)}" title="${esc(D.pageLabel(ui.url))}"></iframe>`
    + (local ? '<p class="bnote">Nothing showing? The server may have stopped; its output is in the terminal.</p>' : '<p class="bnote">Some sites won’t show inside Hover. The arrow above opens it in your browser.</p>');
}

// Hover's browser, by session, as the host reports it: its address, title, loading.
const agentTabs = {};
function onAgentBrowser(m) {
  agentTabs[m.id] = m;
  const s = deskOf();
  if (s?.id === m.id && desk.ui.tab === 'browser') renderDesk();
  if (deskMenuFor === m.id) renderDeskMenu();
}
// Where the host lays the browser: over the Browser panel's page box while it shows
// and nothing of the office covers it; nowhere otherwise. Checked often, sent on change.
let placed = 'none';
function placeBrowser() {
  if (!host || !hostBrowser) return;
  const s = deskOf();
  let id = null, r = null;
  if (s && !paused && panel === 'desk' && desk.ui.tab === 'browser' && agentTabs[s.id]?.url) {
    const v = $('#pBody .bview'), over = deskMenuFor != null || !$('#confirm').hidden || !$('#mMenu').hidden || !$('#hudMenu').hidden || drawerOpen;
    const b = v?.getBoundingClientRect();
    if (b && !over && b.width > 40 && b.height > 40) { id = s.id; r = { x: b.left, y: b.top, w: b.width, h: b.height, vw: innerWidth, vh: innerHeight }; }
  }
  const key = id == null ? 'none' : [id, r.x, r.y, r.w, r.h].map(Math.round).join('|');
  if (key === placed) return;
  const was = placed === 'none' ? null : +placed.split('|')[0];
  placed = key;
  if (was != null && was !== id) host.postMessage({ type: 'browserView', id: was, rect: null });
  if (id != null) host.postMessage({ type: 'browserView', id, rect: r });
}
setInterval(placeBrowser, 120);
// The user's address or a picked page: in Hover's browser, or the iframe.
function browse(url) {
  const s = deskOf(); if (!s) return;
  desk.ui.url = url; desk.ui.picked = true;
  if (hostBrowser) { desk.ui.sent = url; host.postMessage({ type: 'browserGo', id: s.id, url }); }
  renderDesk();
}

// ── GitHub: the CLI's setup, and pull requests made here ─────────────────
let gh = null;
function onGh(m) {
  const was = gh; gh = m;
  // Signed in just now: the panels read again.
  if (m.signedIn && was && !was.signedIn) for (const k of [...deskCache.keys()]) if (/\|(pr|issues|linked|probe)\|/.test(k)) { deskCache.delete(k); delete deskAt[k]; }
  const s = deskOf(); if (s && (desk.ui.tab === 'pr' || desk.ui.tab === 'issues')) { desk.ui.prDirty = true; if (m.signedIn && was && !was.signedIn) deskFetch(true); renderDesk(); }
}
function onDeskAction(m) {
  const ui = uiOf(m.id); ui.prBusy = false; ui.prResult = m.data; ui.prDirty = true;
  if (m.data?.ok) { for (const w of ['pr', 'probe', 'linked', 'diff', 'files']) { const k = deskKey(m.id, w); deskCache.delete(k); delete deskAt[k]; } if (m.data.url) toast('Pull request opened.'); }
  const s = deskOf(); if (s?.id === m.id) { if (m.data?.ok) deskFetch(true); renderDesk(); }
}

// ── The screen: the agent's desktop ────────────────────────────────────
// Live while the agent tests (computer use), or when the user watches or takes
// control; otherwise a still of the agent's desktop (the desktop picture, and the apps
// it opened). Hover is asked again every 3 s while the tab shows, and stops on its own
// when it isn't. The page keeps what it was shown, a frame a second for the last few
// minutes, so the timeline can replay it.
const scr = { image: null, live: false, access: true, w: 0, h: 0, fps: 0, frames: [], times: [] };
let scrWant = null, scrFor = null, demoScr = 0;
const scrLive = s => s.testing || desk.ui.watch || desk.ui.control;
function screenPulse(renew) {
  // An agent with a desktop of its own: never a capture of the user's screen.
  const s = !paused && !spacesOn && panel === 'desk' && desk?.ui.tab === 'screen' ? deskOf() : null;
  if (s && scrFor !== s.id) { scrFor = s.id; Object.assign(scr, { image: null, frames: [], times: [], fps: 0 }); }
  const want = s ? (scrLive(s) ? 'live' : 'still') + '|' + JSON.stringify(s.apps || null) : null;
  if (!want) { if (scrWant) { scrWant = null; host?.postMessage({ type: 'screen', on: false }); clearInterval(demoScr); demoScr = 0; } return; }
  const changedWant = want !== scrWant; scrWant = want;
  if (!changedWant && !renew) return;
  // Only the desktop and the apps the agent opened: never the user's own windows.
  if (host) host.postMessage({ type: 'screen', on: true, live: want.startsWith('live'), apps: s.apps || null });
  else if (changedWant) {
    clearInterval(demoScr); demoScr = 0;
    const apps = !!s.apps;
    onScreen({ image: demoFrame(false, apps), live: false, access: true, w: 1512, h: 982 });
    if (want.startsWith('live')) demoScr = setInterval(() => onScreen({ image: demoFrame(true, apps), live: true, access: true, w: 1512, h: 982 }), 125);
  }
  if (changedWant && s) renderDesk();
}
setInterval(() => screenPulse(true), 3000);
function onScreen(m) {
  const now = Date.now();
  if (m.image) {
    scr.image = m.image;
    // Frames a second, for the last 3 s: the bar's rate.
    scr.times.push(now); while (scr.times.length && now - scr.times[0] > 3000) scr.times.shift();
    scr.fps = m.live ? Math.round(scr.times.length / Math.min(3, Math.max(1, (now - scr.times[0]) / 1000 || 1))) : 0;
    const f = scr.frames, lastF = f[f.length - 1];
    if (!lastF || now - lastF.t >= 1000) { f.push({ t: now, image: m.image }); if (f.length > 240) f.shift(); }
  }
  if (m.w) { scr.w = m.w; scr.h = m.h; }
  scr.live = !!m.live && !!m.image; scr.access = m.access !== false;
  const s = deskOf(); if (s && desk.ui.tab === 'screen') renderScreen(s, $('#pBody .dbody'));
}
// When the page first saw each computer-use step: the activity's times, and where in
// the replay each one is.
const seenAt = new Map();
function screenActions(s) {
  const out = [];
  s.turns.forEach((T, ti) => (T.steps || []).forEach((x, j) => {
    const y = stepOf(x); if (y.k !== 'screen') return;
    const k = `${s.id}:${ti}:${j}`; if (!seenAt.has(k)) seenAt.set(k, Date.now());
    out.push({ ...y, t: seenAt.get(k) });
  }));
  return out.reverse();
}
function renderScreen(s, el) {
  if (!el) return;
  const ui = desk.ui;
  if (!el.querySelector('.vm')) { el.innerHTML = D.screenHTML(s.b.name); bindScreen(el); }
  if (ui.replay != null && ui.replay >= scr.frames.length) ui.replay = null;
  const p = D.screenParts(scr, { bot: s.b.name, testing: !!s.testing, mac: RETINA, apps: s.apps, actions: screenActions(s), watch: ui.watch, control: ui.control, big: ui.big,
    replay: ui.replay, frames: scr.frames, canControl: (!host || hostBrowser) && !!s.apps });
  const set = (sel, html) => { const n = el.querySelector(sel); if (n.dataset.h !== html) { n.innerHTML = html; n.dataset.h = html; } };
  set('.vmbar', p.bar); set('.vmover', p.over);
  // The footer keeps the scrubber under the user's thumb.
  if (!document.activeElement?.matches?.('[data-vmscrub]')) set('.vmfoot', p.foot);
  el.querySelector('.vm').classList.toggle('live', p.live);
  el.querySelector('.vm').classList.toggle('ctl', !!ui.control);
  const img = el.querySelector('#scrImg'), src = ui.replay != null ? scr.frames[ui.replay].image : scr.image;
  if (src && img.getAttribute('src') !== src) img.src = src;
  img.alt = `${s.b.name}’s desktop${p.live ? ', live' : ''}`;
}
// ── The project's desktop: a Cua Space ──────────────────────────────────
// The agents working in one folder share one desktop, each with its own cursor. Its
// live viewer is Cua's own, laid over the panel's box by the host (placeSpace); it is
// interactive, so a click in it is the user stepping in. Until the Space is up, the
// box says how it is getting on. Opening the panel makes it if the project has none.
const spaceView = {};
const spaceOf = s => (host && s.space?.name) || (s.folder ? 'f:' + s.folder.replace(/[\\/]+$/, '').toLowerCase() : `s${s.id}`);
// How long a desktop takes here to start, and its viewer to open (seconds), learnt from the
// last ones: the boot view's bar runs to that. A Mac VM boots in about 25 s.
const bootTimes = (() => { try { return { start: 25, view: 5, ...JSON.parse(localStorage.getItem('spaceBoot') || '{}') }; } catch { return { start: 25, view: 5 }; } })();
function learnBoot(k, ms) {
  if (!(ms > 500 && ms < 600e3)) return;
  bootTimes[k] = Math.round((bootTimes[k] * 0.5 + ms / 1000 * 0.5) * 10) / 10;
  try { localStorage.setItem('spaceBoot', JSON.stringify(bootTimes)); } catch {}
}
// Each desktop's last phase, to time a start (starting → ready) and an open (ready → its link).
const spacePhase = {};
function noteSpace(sp) {
  if (!sp?.name) return;
  const was = spacePhase[sp.name];
  if (was && was.phase === 'starting' && sp.phase === 'ready' && was.since) learnBoot('start', (sp.since || Date.now()) - was.since);
  if (sp.phase === 'creating') sp.made = true;
  spacePhase[sp.name] = { phase: sp.phase, since: sp.since };
}
function onSpace(m) {
  const of = sessions.find(x => x.id === m.id); if (!of) return;
  const k = spaceOf(of), had = spaceView[k];
  if (m.data?.url && !had?.url && of.space?.phase === 'ready' && of.space.since) learnBoot('view', Date.now() - Math.max(of.space.since, had?.asked || 0));
  spaceView[k] = { ...m.data, at: Date.now(), up: had?.url === m.data?.url && had?.up, windowed: had?.url === m.data?.url && had?.windowed };
  const s = deskOf(); if (s && spaceOf(s) === spaceOf(of) && desk.ui.tab === 'screen') renderDesk();
}
// Bigger on a live desktop (a Cua Space): it opens in a window of its own, the size of the
// screen, with the same live view (the host moves it, so it doesn't connect again), and
// the office folds. False when this desktop has no live view to move (the panel grows).
function popSpace() {
  const s = deskOf(), k = s && spaceOf(s), v = k && spaceView[k];
  if (!host || !spacesOn || !v?.url || s.space?.phase !== 'ready') return false;
  const b = $('#pBody .spbox')?.getBoundingClientRect();
  host.postMessage({ type: 'spaceWindow', space: k, id: s.id, url: v.url, title: `${s.space.project || s.b.name} desktop`,
    rect: b ? { x: b.left, y: b.top, w: b.width, h: b.height, vw: innerWidth } : null });
  v.windowed = true; placeSpace(); renderDesk();
  return true;
}
// The host's window for a desktop opened (on) or closed (off).
function onSpaceWindowed(m) {
  const v = spaceView[m.space]; if (v) v.windowed = !!m.on;
  const s = deskOf(); if (s && spaceOf(s) === m.space && desk.ui.tab === 'screen') renderDesk();
  placeSpace();
}
// An agent's hover_show: one of its desk's tabs, opened for the user. While the office is out
// of sight it waits (the latest one) for the user to open it, rather than pop it open.
let pendingShow = null;
function onShow(m) {
  const s = sessions.find(x => x.id === m.id); if (!s) return;
  if (paused) { pendingShow = m; return; }
  const tab = D.SURFACES.some(x => x[0] === m.tab) ? m.tab : 'files', ui = uiOf(s.id);
  if (tab === 'files') ui.file = m.file || null;
  if (tab === 'browser' && m.url) { ui.url = m.url; ui.picked = true; if (hostBrowser) { ui.sent = m.url; host.postMessage({ type: 'browserGo', id: s.id, url: m.url }); } }
  openDesk(s.id, tab);
}
// What is open, so a page made again (or one in a window) can show it again.
window.hoverOpenState = () => Object.assign(boardOn ? { board: true } : {}, panel === 'desk' && desk ? { desk: desk.id, tab: desk.ui.tab, ...(boardOn && drawerOpen && !viewing ? { chat: cur().id } : {}) } : drawerOpen && cur() && !viewing ? { chat: cur().id } : {});
// The host's viewer over the panel has loaded (on) or was let go (off): the boot view
// shows under it until then.
function onSpaceLoaded(m) {
  for (const s of sessions) if (spaceOf(s) === m.space && spaceView[m.space]) spaceView[m.space].up = !!m.on;
  const s = deskOf(); if (s && spaceOf(s) === m.space && desk.ui.tab === 'screen') renderDesk();
}
function askSpace(s, force) {
  const v = spaceView[spaceOf(s)];
  // A desktop that just became ready is asked at once: its link is usually waiting.
  if (!force && v && (v.url || Date.now() - v.at < 4000 && !(s.space?.phase === 'ready' && v.phase !== 'ready'))) return;
  spaceView[spaceOf(s)] = { ...(v || {}), at: Date.now(), asked: Date.now(), phase: s.space?.phase };
  if (host) host.postMessage({ type: 'spaceView', id: s.id });
  else setTimeout(() => onSpace({ id: s.id, data: s.space?.phase === 'ready' || !s.space ? { phase: 'ready', url: 'about:blank' } : s.space }), 200);
}
function renderSpace(s, el) {
  const sp = s.space || { phase: 'none' }, v = spaceView[spaceOf(s)] || {};
  const mates = (sp.with || []).map(id => sessions.find(x => x.id === id)?.b.name).filter(Boolean);
  if (sp.phase === 'ready' && !v.url) askSpace(s);
  if (sp.phase !== 'ready' && sp.phase !== 'failed' && !v.at) askSpace(s, true);
  // Its activity: what every agent of the project did on the shared desktop.
  const acts = [s, ...(sp.with || []).map(id => sessions.find(x => x.id === id)).filter(Boolean)]
    .flatMap(x => screenActions(x).map(a => ({ ...a, who: x === s || !mates.length ? '' : x.b.name }))).sort((a, b) => b.t - a.t);
  const html = D.spaceHTML(s.b.name, sp, v, acts, !!desk.ui.big, !host, mates, bootTimes);
  if (el.dataset.h !== html) {
    // Only the boot view's line or bar changed (a download's progress): patched in place,
    // so its animation runs on instead of starting again.
    const key = h => h.replace(/(<[^>]*\sdata-d[^>]*>)[\s\S]*?(<\/)/g, '$1$2');
    const was = el.dataset.h;
    el.dataset.h = html;
    if (was && key(was) === key(html)) {
      const t = document.createElement('template'); t.innerHTML = html;
      const now = el.querySelectorAll('[data-d]'), next = t.content.querySelectorAll('[data-d]');
      now.forEach((n, i) => { if (next[i] && n.innerHTML !== next[i].innerHTML) n.innerHTML = next[i].innerHTML; });
    } else {
      el.innerHTML = html;
      // The bar of an estimate starts where the time so far puts it, and the clock at once.
      const est = el.querySelector('.spbar.est i');
      if (est && sp.since) est.style.animationDelay = `${-Math.max(0, (Date.now() - sp.since) / 1000)}s`;
      for (const t of el.querySelectorAll('.sptm[data-t0]')) t.textContent = clockOf(+t.dataset.t0);
    }
  }
  placeSpace();
}
let spacePlaced = 'none';
function placeSpace() {
  if (!host) return;
  const s = deskOf();
  let id = null, r = null, url = '';
  if (s && spacesOn && !paused && panel === 'desk' && desk.ui.tab === 'screen' && spaceView[spaceOf(s)]?.url && !spaceView[spaceOf(s)].windowed) {
    const b = $('#pBody .spbox')?.getBoundingClientRect(), over = deskMenuFor != null || !$('#confirm').hidden || !$('#mMenu').hidden || !$('#hudMenu').hidden || drawerOpen || !$('#tdrop').hidden;
    if (b && !over && b.width > 40 && b.height > 40) { id = spaceOf(s); url = spaceView[id].url; r = { x: b.left, y: b.top, w: b.width, h: b.height, vw: innerWidth }; }
  }
  const key = id == null ? 'none' : [id, url, r.x, r.y, r.w, r.h].map(x => typeof x === 'number' ? Math.round(x) : x).join('|');
  if (key === spacePlaced) return;
  const was = spacePlaced === 'none' ? null : spacePlaced.split('|')[0];
  spacePlaced = key;
  if (was != null && was !== id) host.postMessage({ type: 'spaceOverlay', space: was, rect: null });
  if (id != null) host.postMessage({ type: 'spaceOverlay', space: id, url, rect: r });
}
setInterval(placeSpace, 120);
queueMicrotask(() => syncBig());
// The office in a window, and full screen: carries what is open there.
function syncBig() {
  const b = $('#bigBtn'); if (!b) return;
  b.innerHTML = D.ICONS.grow;
  b.title = inWindow ? 'Full screen' : 'Open Hover in a window, for the browser, desktops and more room';
  b.setAttribute('aria-label', inWindow ? 'Full screen' : 'Open Hover in a window');
}
$('#bigBtn').onclick = () => {
  const open = window.hoverOpenState();
  if (host) host.postMessage({ type: 'window', open });
  else toast('In Hover this opens the office in its own window.');
};
function onRestore(m) {
  if (m.board) { openBoard(m.chat ?? m.desk ?? null); if (m.desk != null && m.tab && sessions.some(s => s.id === m.desk)) openDesk(m.desk, m.tab); return; }
  if (m.desk != null && sessions.some(s => s.id === m.desk)) openDesk(m.desk, m.tab || 'browser');
  else if (m.chat != null && sessions.some(s => s.id === m.chat)) openSession(m.chat);
}

// ── An app or files dragged onto the notch: the agents' desktops as drop targets ──
let tdrag = null;
function onTeleportDrag(m) {
  const box = $('#tdrop');
  if (m.phase === 'cancel') { tdrag = null; box.hidden = true; return; }
  const k = innerWidth / (m.vw || innerWidth), x = m.x * k, y = m.y * k;
  if (m.phase === 'start' || !tdrag) {
    tdrag = { app: m.app, bundle: m.bundle, path: m.path, files: m.files || [] };
    closeDeskMenu(); closeHud();
    // One target per project's desktop, with the agents that share it.
    const desks = new Map();
    for (const s of sessions) {
      const k = spacesOn ? spaceOf(s) : `s${s.id}`;
      if (!desks.has(k)) desks.set(k, { id: s.id, project: s.space?.project || short(s.folder) || 'Project', space: s.space, agents: [] });
      desks.get(k).agents.push({ name: s.b.name, css: s.b.css, badge: badge(s.tool) });
    }
    // The project new tasks start in has its desktop too, before any agent is at work.
    if (spacesOn && defaultFolder && !sessions.some(s => s.folder && s.folder.replace(/[\\/]+$/, '').toLowerCase() === defaultFolder.replace(/[\\/]+$/, '').toLowerCase()))
      desks.set('f:' + defaultFolder, { id: 'f', folder: defaultFolder, project: short(defaultFolder) || 'Project', space: null, agents: [] });
    box.innerHTML = D.dropHTML(tdrag, [...desks.values()], spacesOn);
    box.hidden = false;
  }
  const hit = document.elementsFromPoint(x, y).find(e => e.matches?.('#tdrop [data-tdrop]'));
  box.querySelectorAll('[data-tdrop]').forEach(t => t.classList.toggle('on', t === hit));
  if (m.phase !== 'drop') return;
  const d = tdrag; tdrag = null;
  setTimeout(() => { box.hidden = true; }, hit ? 900 : 200);
  if (!hit) return;
  const own = hit.dataset.tdrop === 'f';
  const s = own ? null : sessions.find(x => x.id === +hit.dataset.tdrop); if (!own && !s) return;
  hit.classList.add('sent');
  const where = own ? `the ${short(defaultFolder)} desktop` : s.space?.project ? `the ${s.space.project} desktop` : `${s.b.name}’s desktop`;
  const to = own ? { folder: defaultFolder } : { id: s.id };
  if (!spacesOn) { toast('Turn on agent desktops in Settings → Computer Use first.'); return; }
  if (d.files.length) { host?.postMessage({ type: 'spaceFiles', ...to, paths: d.files }); toast(`Sending ${d.app} to ${where}…`); }
  else if (d.path) { host?.postMessage({ type: 'teleport', ...to, app: d.app, path: d.path }); toast(`Sending ${d.app} to ${where}…`); }
  else toast(`Hover couldn’t tell which app that is.`);
}
function onTeleport(m) {
  const s = sessions.find(x => x.id === m.id), who = s?.space?.project ? `the ${s.space.project} desktop` : s ? `${s.b.name}’s desktop` : defaultFolder ? `the ${short(defaultFolder)} desktop` : 'the desktop';
  if (m.phase === 'sending') { if (m.line) toast(m.line); return; }
  if (m.phase !== 'done') return;
  const n = m.data?.sent ?? 0;
  toast(m.data?.error ? m.data.error : m.app === 'files' ? `Sent ${n} item${n === 1 ? '' : 's'} to the Downloads on ${who}.` : `${m.app} is on ${who}.`);
}

// Take control: clicks, keys and the wheel on the desktop go to the agent's apps.
function bindScreen(el) {
  const box = el.querySelector('.vmscreen');
  // Where in the display (0…1) the pointer is, inside the picture as drawn.
  const at = e => {
    const img = box.querySelector('#scrImg'), r = img.getBoundingClientRect(), k = (img.naturalWidth || 16) / (img.naturalHeight || 10);
    let w = r.width, h = r.width / k; if (h > r.height) { h = r.height; w = h * k; }
    const x = (e.clientX - r.left - (r.width - w) / 2) / w, y = (e.clientY - r.top - (r.height - h) / 2) / h;
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y, px: e.clientX - box.getBoundingClientRect().left, py: e.clientY - box.getBoundingClientRect().top } : null;
  };
  const input = m => {
    const s = deskOf(); if (!s || !desk.ui.control) return;
    if (host) host.postMessage({ type: 'screenInput', apps: s.apps || null, ...m });
    else if (m.kind === 'click' && !demoTold) { demoTold = true; toast(`In Hover this clicks in ${s.b.name}’s app, in the background.`); }
  };
  let downAt = 0, typed = '', typeT = 0;
  box.addEventListener('pointerdown', e => {
    if (!desk?.ui.control) return;
    const p = at(e); if (!p) return;
    e.preventDefault(); box.focus({ preventScroll: true });
    const rip = box.querySelector('.vmrip'); rip.style.left = p.px + 'px'; rip.style.top = p.py + 'px'; rip.classList.remove('go'); void rip.offsetWidth; rip.classList.add('go');
    const dbl = Date.now() - downAt < 350; downAt = Date.now();
    input({ kind: 'click', x: p.x, y: p.y, count: dbl ? 2 : 1, button: e.button === 2 ? 'right' : 'left' });
  });
  box.addEventListener('contextmenu', e => { if (desk?.ui.control) e.preventDefault(); });
  let wheelT = 0, wheelDy = 0;
  box.addEventListener('wheel', e => {
    if (!desk?.ui.control) return;
    const p = at(e); if (!p) return; e.preventDefault();
    wheelDy += e.deltaY; clearTimeout(wheelT);
    wheelT = setTimeout(() => { input({ kind: 'scroll', x: p.x, y: p.y, dy: wheelDy }); wheelDy = 0; }, 120);
  }, { passive: false });
  const KEYS = { Enter: 'return', Tab: 'tab', Backspace: 'delete', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Home: 'home', End: 'end', PageUp: 'pageup', PageDown: 'pagedown' };
  const flush = () => { if (typed) { input({ kind: 'type', text: typed }); typed = ''; } };
  box.addEventListener('keydown', e => {
    if (!desk?.ui.control) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); flush(); desk.ui.control = false; screenPulse(); renderDesk(); return; }
    const mods = [e.metaKey && 'cmd', e.ctrlKey && 'ctrl', e.altKey && 'option'].filter(Boolean);
    e.preventDefault(); e.stopPropagation();
    if (!mods.length && e.key.length === 1) { typed += e.key; clearTimeout(typeT); typeT = setTimeout(flush, 250); return; }
    flush();
    const key = KEYS[e.key] || (e.key.length === 1 ? e.key.toLowerCase() : null);
    if (key) input({ kind: 'key', key, modifiers: e.shiftKey && mods.length ? [...mods, 'shift'] : mods });
  });
}
let demoTold = false;
function onScreenInput(m) { if (m.error) toast(m.error); }
// ── What the panel's controls do ────────────────────────────────────────
$('#pBody').addEventListener('click', e => {
  if (panel !== 'desk' || !desk) return;
  const ui = desk.ui, t = e.target;
  const tab = t.closest('[data-tab]'); if (tab) return pickSurface(tab.dataset.tab);
  const ext = t.closest('[data-ext]'); if (ext) { const url = ext.dataset.ext; if (url) host ? host.postMessage({ type: 'link', url }) : open(url, '_blank', 'noopener'); return; }
  const f = t.closest('[data-file]'); if (f) { ui.file = f.dataset.file; renderDesk(); deskFetch(true); return; }
  if (t.closest('[data-fback]')) { ui.file = null; renderDesk(); deskFetch(true); return; }
  const is = t.closest('[data-issue]'); if (is) { startIssue(is.dataset.issue); return; }
  const dir = t.closest('[data-dir]'); if (dir) { const p = dir.dataset.dir; ui.open.has(p) ? ui.open.delete(p) : ui.open.add(p); renderDesk(); return; }
  const df = t.closest('[data-df]'); if (df) { ui.diffOpen.set(df.dataset.df, df.getAttribute('aria-expanded') !== 'true'); renderDesk(); return; }
  const sa = t.closest('[data-sa]'); if (sa) { const id = sa.dataset.sa; ui.agentOpen.has(id) ? ui.agentOpen.delete(id) : ui.agentOpen.add(id); renderDesk(); return; }
  const u = t.closest('[data-url]'); if (u) { browse(u.dataset.url); return; }
  if (t.closest('[data-breload]')) { const fr = $('#pBody iframe'); if (fr) fr.src = fr.src; return; }
  const nav = t.closest('[data-bnav]'); if (nav) { host?.postMessage({ type: 'browserNav', id: desk.id, what: nav.dataset.bnav }); return; }
  const g = t.closest('[data-gh]'); if (g) { if (host) host.postMessage({ type: 'gh', step: g.dataset.gh }); else demoGh(g.dataset.gh); return; }
  const gc = t.closest('[data-ghcopy]'); if (gc) { copyText(gc.dataset.ghcopy, gc); return; }
  if (t.closest('[data-watch]')) { ui.watch = !ui.watch; screenPulse(); renderDesk(); return; }
  if (t.closest('[data-vmcontrol]')) { ui.control = !ui.control; ui.replay = null; screenPulse(); renderDesk(); if (ui.control) $('#pBody .vmscreen')?.focus({ preventScroll: true }); return; }
  if (t.closest('[data-vmbig]')) { if (!popSpace()) { ui.big = !ui.big; $('#panel').classList.toggle('big', ui.big); renderDesk(); } return; }
  if (t.closest('[data-spfocus]')) { const s = deskOf(); if (s && host) host.postMessage({ type: 'spaceWindow', space: spaceOf(s), id: s.id, focus: true }); return; }
  if (t.closest('[data-spretry]')) { const s = deskOf(); if (s) { spaceView[spaceOf(s)] = null; s.space = { phase: 'starting', line: 'Starting its desktop…' }; askSpace(s, true); renderDesk(); } return; }
  if (t.closest('[data-vmlive]')) { ui.replay = null; renderDesk(); return; }
  const at = t.closest('[data-vmat]'); if (at) { const tt = +at.dataset.vmat, f = scr.frames; if (f.length) { let i = f.findIndex(x => x.t >= tt); if (i < 0) i = f.length - 1; ui.replay = i; ui.control = false; renderDesk(); } return; }
  if (t.closest('[data-saccess]')) { host?.postMessage({ type: 'screenAccess' }); return; }
  if (t.closest('[data-wtmerge]')) { const s = deskOf(); if (s) askMerge(s); return; }
  const fx = t.closest('[data-ckfix]'); if (fx) { fixChecks(deskOf()); return; }
  if (t.closest('[data-ckwatch]')) { watchChecks(deskOf()); return; }
  if (t.closest('[data-delegate]')) { delegate(deskOf()); return; }
  const hp = t.closest('[data-helper]'); if (hp) { openSession(+hp.dataset.helper); return; }
});

// ── Own branch, checks and helpers, in the desk's tabs ──────────────────
// A task on its own branch (a worktree Hover made): the Diff tab says how far the
// branch is ahead and merges it into the checkout it came from, after asking.
const wt = {}, wtAt = {};
function wtStatus(s, force) {
  if (!branchOf(s) || (!force && Date.now() - (wtAt[s.id] || 0) < 4000)) return;
  wtAt[s.id] = Date.now();
  if (host) host.postMessage({ type: 'worktree', id: s.id, op: 'status' });
  else setTimeout(() => onWorktree({ id: s.id, op: 'status', ok: true, branch: branchOf(s), base: 'main', source: s.project, sourceBranch: 'main', ahead: 2, behind: 0, changed: 1, untracked: 0, canMerge: true }), 100);
}
function wtBar(s) {
  const br = branchOf(s); if (!br) return '';
  wtStatus(s);
  const w = wt[s.id], into = w?.sourceBranch || s.ext.Workspace.Base || 'main', loose = w ? (w.changed || 0) + (w.untracked || 0) : 0;
  const what = !w ? 'Reading the branch…' : !w.ok ? w.error || 'Couldn’t read the branch.'
    : [w.ahead ? `${w.ahead} commit${w.ahead === 1 ? '' : 's'} ahead of ${into}` : `No commits beyond ${into} yet`, loose && `${loose} change${loose === 1 ? '' : 's'} not committed`].filter(Boolean).join(' · ');
  const can = !!(w?.ok && w.canMerge && !busy(s));
  const why = busy(s) ? `${s.b.name} is still working on it.` : w?.why || '';
  // Why it can't merge is said in the bar, not only in the button's tooltip.
  return `<div class="wtbar">${BRANCH}<b>${esc(br)}</b><span>${esc(what)}${w?.ok && !can && why ? `<em>${esc(why)}</em>` : ''}</span><button class="pbtn sm${can ? ' pri' : ''}" data-wtmerge${can ? '' : ` disabled title="${esc(why)}"`}>${loose ? 'Commit and merge' : 'Merge'} into ${esc(into)}</button></div>`;
}
function askMerge(s) {
  const w = wt[s.id], br = branchOf(s); if (!w?.ok || !br) return;
  const into = w.sourceBranch || 'main', loose = (w.changed || 0) + (w.untracked || 0);
  $('#cfTitle').textContent = `Merge ${br} into ${into}?`;
  $('#cfText').textContent = `${loose ? `Its ${loose} uncommitted change${loose === 1 ? ' is' : 's are'} committed first. ` : ''}The branch goes into ${into} in ${short(w.source || s.project) || 'your checkout'}. If anything conflicts, nothing is changed and the files are listed.`;
  $('#cfYes').textContent = 'Merge';
  confirmAction = () => {
    if (!host) { toast(`Merged ${br} into ${into}.`); return; }
    host.postMessage({ type: 'worktree', id: s.id, op: 'merge', commit: loose > 0 }); toast(`Merging ${br}…`);
  };
  $('#confirm').hidden = false; $('#cfNo').focus();
}
function onWorktree(m) {
  const s = sessions.find(x => x.id === m.id);
  if (m.op === 'status') wt[m.id] = m;
  else if (m.op === 'merge') {
    toast(!m.ok ? m.error || 'The merge didn’t work.' : m.conflicts?.length ? `${m.message} ${m.conflicts.slice(0, 3).join(', ')}${m.conflicts.length > 3 ? '…' : ''}` : m.message || 'Merged.');
    if (s) { wtStatus(s, true); deskDirty = true; }
  } else if (m.op === 'remove') toast(m.ok ? (m.done || []).join(' ') : m.error || (m.blockers || []).join(' '));
  if (s && desk?.id === s.id && panel === 'desk') renderDesk();
}
// The PR tab: Fix sends the failing checks to the agent; Watch does that by itself
// each time the checks finish failing (three rounds at most), and says when they pass.
function checkActs(s, d) {
  if (!d || d.error || d.create || d.setup) return '';
  const ck = s.checks, watching = !!ck?.watching, fail = d.fail || 0;
  const fix = fail ? `<button class="pbtn sm pri" data-ckfix>Fix with ${esc(s.b.name)}</button>` : '';
  const watch = fail || d.pending || watching ? `<button class="pbtn sm" data-ckwatch aria-pressed="${watching}">${D.ICONS.eye}${watching ? 'Watching checks' : 'Watch checks'}</button>` : '';
  const note = watching ? `<em>${ck.rounds ? `Round ${ck.rounds} of 3. ` : ''}When they finish, Hover sends ${esc(s.b.name)} any that failed.</em>` : '';
  return fix || watch ? `<div class="ckacts">${fix}${watch}${note}</div>` : '';
}
function watchChecks(s) {
  if (!s) return;
  const on = !s.checks?.watching;
  s.checks = { ...(s.checks || {}), watching: on };
  if (host) host.postMessage({ type: 'checks', id: s.id, op: 'watch', on });
  toast(on ? `Watching the checks. Failures go to ${s.b.name} when they finish.` : 'Stopped watching the checks.');
  renderDesk(); renderBoard();
}
function onChecks(m) {
  const s = sessions.find(x => x.id === m.id);
  if (!m.ok) { toast(m.error || 'Couldn’t read the checks.'); if (s && m.op === 'watch') { s.checks = { ...(s.checks || {}), watching: !!m.watching }; renderBoard(); } }
  else if (s && m.op === 'watch') s.checks = { ...(s.checks || {}), watching: !!m.watching };
  if (s && desk?.id === s.id && panel === 'desk') renderDesk();
}
// The Agents tab: whether this agent may ask other agents for help, and the helpers it has.
function delegateRow(s) {
  if (!helpersOK || s.tool === 'opencode' || leadKey(s)) return '';
  const on = !!s.ext?.Orch?.Delegation, kids = helpersOf(s);
  const rows = kids.map(k => `<button class="lrow" data-helper="${k.id}">${LOGO(k.b.css)}<span class="lt"><b>${esc(k.b.name)} · ${esc(WORD[last(k).stage] || '')}</b><i>${esc(titleOf(k))}</i></span>${badge(k.tool)}</button>`).join('');
  return `<div class="dlg"><span>Let ${esc(s.b.name)} ask other agents for help<em>${on ? 'Up to 6 helpers, 2 at once, each with this task’s access or less. They work at desks of their own.' : 'A helper works at a desk of its own and reports back.'}</em></span>`
    + `<button class="tgl" role="switch" aria-checked="${on}" data-delegate aria-label="Let ${esc(s.b.name)} ask other agents for help"></button></div>`
    + (rows ? `<h4 class="sh">Helpers</h4>${rows}` : '');
}
function delegate(s) {
  if (!s) return;
  const on = !s.ext?.Orch?.Delegation;
  s.ext = { ...(s.ext || {}), Orch: { ...(s.ext?.Orch || {}), Delegation: on } };
  if (host) host.postMessage({ type: 'delegation', id: s.id, on });
  else toast(on ? `${s.b.name} can ask other agents for help.` : `${s.b.name} won’t ask other agents.`);
  renderDesk();
}
$('#pBody').addEventListener('submit', e => {
  if (!desk || !e.target.matches('[data-baddr],[data-prform]')) return;
  e.preventDefault();
  if (e.target.matches('[data-prform]')) return createPr(e.target);
  const url = D.normalizeUrl($('#bAddr').value);
  if (!url) { toast('Type a web address, like localhost:3000.'); return; }
  $('#bAddr').blur(); browse(url);
});
// An open issue's row: a new task in this desk's folder, with its agent and the prompt Hover wrote for
// the issue (the agent reads the issue itself with gh). A second click while it starts is ignored.
let issueAt = 0;
function startIssue(number) {
  const s = deskOf(), i = s && deskGet(s, 'issues')?.issues?.find(x => String(x.number) === number);
  if (!i?.prompt || !s.folder || Date.now() - issueAt < 3000) return;
  issueAt = Date.now();
  if (host) { host.postMessage({ type: 'new', prompt: i.prompt, folder: s.folder, tool: s.tool }); toast(`Starting a task for issue #${i.number}…`); }
  else toast('In Hover this starts a new task.');
}
// Create pull request: what the form says, to Hover, which pushes and opens it.
function createPr(form) {
  const s = deskOf(); if (!s) return;
  const ui = desk.ui, f = new FormData(form);
  const args = { title: String(f.get('title') || '').trim(), body: String(f.get('body') || ''), branch: String(f.get('branch') || '').trim(), base: String(f.get('base') || '').trim(), draft: f.get('draft') === 'on', commit: f.get('commit') === 'on' };
  if (!args.title) { toast('Give the pull request a title.'); return; }
  Object.assign(ui.prForm ||= {}, args);
  ui.prBusy = true; ui.prResult = null; ui.prDirty = true; document.activeElement?.blur(); renderDesk();
  if (host) host.postMessage({ type: 'deskAction', id: s.id, what: 'prCreate', args });
  else setTimeout(() => onDeskAction({ id: s.id, what: 'prCreate', data: { ok: true, url: 'https://github.com/example/hover/pull/43', steps: ['Pushed'] } }), 900);
}
$('#pBody').addEventListener('input', e => {
  if (e.target.matches('[data-vmscrub]') && desk) { const i = +e.target.value; desk.ui.replay = i >= scr.frames.length - 1 ? null : i; desk.ui.control = false; renderDesk(); return; }
  if (e.target.id === 'fFind' && desk) { desk.ui.find = e.target.value; renderDesk(); }
  // The pull request form keeps what is typed, for when it is drawn again.
  const f = e.target.closest?.('[data-prform]'); if (f && desk && e.target.name) (desk.ui.prForm ||= {})[e.target.name] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
});
// The letters switch surfaces while the desk's panel shows, as in T3 Code.
addEventListener('keydown', e => {
  if (panel !== 'desk' || !desk || deskMenuFor != null || e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
  if (desk.ui.tab === 'screen' && e.key.toLowerCase() === 'f') { e.preventDefault(); if (!popSpace()) { desk.ui.big = !desk.ui.big; $('#panel').classList.toggle('big', desk.ui.big); renderDesk(); } return; }
  const f = D.SURFACES.find(x => x[2].toLowerCase() === e.key.toLowerCase());
  if (f) { e.preventDefault(); pickSurface(f[0]); }
});

// ── The demo's desk, so a browser shows every surface ───────────────────
function demoDesk(s, what, arg) {
  const steps = deskSteps(s), runs = steps.filter(x => x.k === 'run');
  const pages = [{ url: 'http://localhost:5173/', kind: 'server', local: true, status: 'completed' }, { url: 'https://threejs.org/docs/', kind: 'fetch', local: false, title: 'three.js docs', status: 'completed' }];
  const tree = ['README.md', 'package.json', 'src/auth/refresh.ts', 'src/auth/session.ts', 'src/Hover/Owl/Notch.cs', 'src/Hover/Interop/HostWindow.cs', 'src/Hover/Core/Settings.cs', 'tests/Hover.Tests/CalendarTests.cs', 'web/office/main.js', 'web/office/desk.js'];
  switch (what) {
    case 'probe': return { folder: true, git: true, branch: 'fix/notch-flicker', changed: 3, gh: true, pr: { number: 42, title: s.title, state: 'open', isDraft: false }, commands: runs.length + 1, agents: 2, running: busy(s) ? 1 : 0, pages: pages.length, linked: 2 };
    case 'browser': return { pages };
    case 'terminal': return { commands: [{ cmd: 'npm run dev', status: 'completed', exit: 0, ms: 1800, out: '  VITE v6.0.7  ready in 412 ms\n\n  ➜  Local:   http://localhost:5173/\n  ➜  Network: use --host to expose' },
      ...runs.map(x => ({ cmd: x.cmd, status: x.status, exit: x.exit ?? (x.status === 'failed' ? 1 : 0), ms: x.ms, out: x.out || (x.status === 'failed' ? 'npm ERR! ERESOLVE could not resolve\nnpm ERR! peer three@"<=0.170" from @react-three/fiber@8.17.10' : 'Passed!  - Failed: 0, Passed: 81, Skipped: 0') }))] };
    case 'agents': return { running: busy(s) ? 1 : 0, agents: [{ id: 'a1', name: 'explore', task: 'Find where the notch is resized', prompt: 'Look through src/Hover/Owl and list every place the notch window changes size or position.', status: 'completed', ms: 21400, out: 'Notch.cs: Layout() sets Width, then Left.\nHostWindow.cs: PlaceDevice() moves and sizes in one SetWindowPos.' },
      { id: 'a2', name: 'test-runner', task: 'Run the tests after the fix', prompt: 'Run dotnet test and report failures.', status: busy(s) ? 'in_progress' : 'completed', ms: busy(s) ? null : 14000, out: busy(s) ? null : 'All 81 tests pass.' }] };
    case 'files': return { git: true, branch: 'fix/notch-flicker', more: false, tree,
      changed: [{ path: 'src/Hover/Owl/Notch.cs', status: 'M', add: 2, del: 1 }, { path: 'web/office/desk.js', status: '?', add: 0, del: 0 }, { path: 'src/auth/refresh.ts', status: 'M', add: 14, del: 2 }],
      touched: [{ path: 'src/Hover/Owl/Notch.cs', read: 2, edit: 1 }, { path: 'src/Hover/Interop/HostWindow.cs', read: 1, edit: 0 }] };
    case 'file': return { path: arg, size: 1480, text: `// ${arg}\nnamespace Hover.Owl;\n\ninternal sealed class Notch\n{\n    private void Layout()\n    {\n        _window.PlaceDevice(x, top, w, h);\n        // size and place in one call\n    }\n}\n` };
    case 'diff': return { git: true, branch: 'fix/notch-flicker', files: [
      { path: 'src/Hover/Owl/Notch.cs', status: 'M', add: 2, del: 1, patch: '@@ -40,6 +40,7 @@ internal sealed class Notch\n     private void Layout()\n     {\n-        _window.Width = w; _window.Left = x;\n+        _window.PlaceDevice(x, top, w, h);\n+        // size and place in one call\n     }\n }' },
      { path: 'web/office/desk.js', status: 'A', add: 3, del: 0, patch: '@@ -0,0 +1,3 @@\n+// The desk menu\'s panels.\n+export const SURFACES = [];\n+export const ICONS = {};' }] };
    case 'pr': if (s.id === 1) return gh?.signedIn ? { none: true, error: 'This branch has no pull request yet.', create: { branch: 'fix/refresh-expiry', base: 'main', onDefault: false, ahead: 2, changed: 3, title: s.title, body: 'Refresh tokens now expire after 30 days.', busy: false } } : { setup: gh?.installed ? 'signin' : 'install', error: 'Set up the GitHub CLI.' };
      return { number: 42, title: s.title, state: 'open', isDraft: false, url: 'https://github.com/example/hover/pull/42', head: 'fix/notch-flicker', base: 'main', additions: 16, deletions: 3, changedFiles: 3, author: 'pip-bot', review: 'REVIEW_REQUIRED', comments: 2, pass: 5, fail: 0, pending: 1, skip: 1,
      checks: [{ name: 'build (windows-latest)', state: 'pass' }, { name: 'build (macos-14)', state: 'pass' }, { name: 'test', state: 'pending' }, { name: 'lint', state: 'pass' }],
      body: 'The notch window was **resized and moved in two calls**, so for one frame it had the new size at the old place.\n\n- Size and position go through one `SetWindowPos`.\n- Build clean, 81/81 tests pass.' };
    case 'issues': return { issues: [{ number: 118, title: 'Notch flickers when the workspace changes', labels: ['bug', 'windows'], updatedAt: '2026-12-18T09:12:00Z', url: 'https://github.com/example/hover/issues/118', author: 'pip-bot', prompt: 'Work on GitHub issue #118: Notch flickers when the workspace changes\nhttps://github.com/example/hover/issues/118' },
      { number: 112, title: 'Desk card: show the open issues', labels: [], updatedAt: '2026-12-15T16:40:00Z', url: 'https://github.com/example/hover/issues/112', author: 'octocat', prompt: 'Work on GitHub issue #112: Desk card: show the open issues\nhttps://github.com/example/hover/issues/112' }],
      prs: [{ number: 42, title: s.title, isDraft: false, updatedAt: '2026-12-19T11:00:00Z', url: 'https://github.com/example/hover/pull/42', author: 'pip-bot', head: 'fix/notch-flicker' }] };
    case 'linked': return { gh: true, prs: [{ url: 'https://github.com/example/hover/pull/42', repo: 'example/hover', number: 42, title: s.title, state: 'open', additions: 16, deletions: 3, head: 'fix/notch-flicker' }, { url: 'https://github.com/example/hover/pull/37', repo: 'example/hover', number: 37, title: 'Office: desk lamps follow the time of day', state: 'merged', additions: 40, deletions: 12 }] };
  }
  return { error: 'Unknown panel.' };
}
// The demo's GitHub CLI setup: install, a code to enter, then signed in.
function demoGh(step) {
  if (step === 'cancel') return onGh({ checked: true, installed: !!gh?.installed, signedIn: false });
  onGh({ checked: true, installed: false, busy: true, step: 'installing', line: 'Installing the GitHub CLI…' });
  setTimeout(() => onGh({ checked: true, installed: true, busy: true, step: 'signing-in', line: 'Enter the code at github.com/login/device, then come back.', code: 'H0VR-2026', url: 'https://github.com/login/device' }), 1200);
  setTimeout(() => { onGh({ checked: true, installed: true, signedIn: true, user: 'octocat' }); const s = deskOf(); if (s) { deskCache.delete(deskKey(s.id, 'pr')); deskAsk(s, 'pr'); } }, 4200);
}
// A made-up desktop, and on it a window the demo agent is testing, with its pointer.
function demoFrame(live, apps = true) {
  const c = document.createElement('canvas'); c.width = 1512; c.height = 982; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 1512, 982); g.addColorStop(0, '#1d2b64'); g.addColorStop(0.55, '#7a3e8f'); g.addColorStop(1, '#f8a978'); x.fillStyle = g; x.fillRect(0, 0, 1512, 982);
  x.font = '600 13px Inter, sans-serif';
  for (let i = 0; i < 3; i++) { x.fillStyle = 'rgba(255,255,255,.85)'; x.fillRect(1420, 50 + i * 90, 48, 40); x.fillStyle = '#fff'; x.fillText(['Projects', 'Notes', 'Demo'][i], 1416, 110 + i * 90); }
  if (apps) {
    const t = Date.now() / 1000;
    x.fillStyle = 'rgba(250,250,252,.98)'; x.fillRect(260, 150, 860, 560); x.fillStyle = '#e9e9ee'; x.fillRect(260, 150, 860, 38);
    [['#ff5f57', 284], ['#febc2e', 304], ['#28c840', 324]].forEach(([c2, cx]) => { x.fillStyle = c2; x.beginPath(); x.arc(cx, 169, 6, 0, TAU); x.fill(); });
    x.fillStyle = '#555'; x.fillText('Demo — localhost:5173', 610, 174);
    x.fillStyle = '#1d1d1f'; x.font = '700 30px Inter, sans-serif'; x.fillText('Sign in', 340, 270); x.font = '15px Inter, sans-serif'; x.fillStyle = '#6e6e73'; x.fillText('Name', 340, 320);
    x.strokeStyle = '#c7c7cc'; x.lineWidth = 1.5; x.strokeRect(340, 332, 360, 40); x.fillStyle = '#1d1d1f'; x.fillText(live ? 'Ada' + ((t % 1) < 0.5 ? '|' : '') : '', 352, 358);
    x.fillStyle = '#9046FF'; x.fillRect(340, 400, 140, 44); x.fillStyle = '#fff'; x.font = '600 15px Inter, sans-serif'; x.fillText('Sign in', 382, 428);
    if (live) {
      // Cua's agent cursor: its own, not the user's, gliding between the fields.
      const k = (Math.sin(t * 0.9) + 1) / 2, px = 420 + k * 20, py = 352 + k * 70;
      x.fillStyle = '#9b6bff'; x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.moveTo(px, py); x.lineTo(px, py + 24); x.lineTo(px + 7, py + 17); x.lineTo(px + 17, py + 17); x.closePath(); x.fill(); x.stroke();
      x.fillStyle = 'rgba(155,107,255,.25)'; x.beginPath(); x.arc(px, py, 16 + 6 * Math.sin(t * 6), 0, TAU); x.fill();
    }
  }
  return c.toDataURL('image/jpeg', 0.82);
}

// ── Deleting a session, after asking ────────────────────────────────────
let confirmAction = null;
// Restore and Try again change the project folder: both ask first, as the native office does.
function askRewind(s, restore, turn) {
  $('#cfTitle').textContent = restore ? 'Restore to this answer?' : 'Try this message again?';
  $('#cfText').textContent = restore
    ? 'The folder and the chat go back to just after this answer. The folder as it is now is kept in the checkpoint store.'
    : 'The folder and the chat go back to before this message, and it is sent again. The folder as it is now is kept in the checkpoint store.';
  $('#cfYes').textContent = restore ? 'Restore' : 'Try again';
  confirmAction = () => host.postMessage({ type: restore ? 'restore' : 'again', id: s.id, turn });
  $('#confirm').hidden = false; $('#cfNo').focus();
}
function askDelete(s) {
  $('#cfTitle').textContent = 'Delete this session?';
  $('#cfYes').textContent = 'Delete';
  $('#cfText').textContent = `“${s.title}” goes from the office and the history${busy(s) ? ', and its run is stopped' : ''}. This can’t be undone.`;
  // Its own branch's folder can go too; the branch stays, and nothing unsaved is lost.
  const br = !s.archived && branchOf(s);
  $('#cfOpt').hidden = !br; $('#cfOptBox').checked = true;
  $('#cfOptText').textContent = br ? `Also remove its folder. Branch ${br} stays, and the folder is kept if anything in it isn’t committed.` : '';
  confirmAction = () => {
    const removeWorktree = !!br && $('#cfOptBox').checked;
    if (host) host.postMessage({ type: 'delete', ...(s.archived ? { key: s.key } : { id: s.id }), ...(removeWorktree ? { removeWorktree } : {}) });
    else if (sessions.includes(s)) retire(s);
    history = history.filter(h => h.key !== s.key);
    if (cur() === s) closeDrawer();
    renderPanel();
  };
  $('#confirm').hidden = false; $('#cfNo').focus();
}
function closeConfirm() { $('#confirm').hidden = true; $('#cfOpt').hidden = true; confirmAction = null; }
$('#cfNo').onclick = closeConfirm;
$('#cfYes').onclick = () => { const a = confirmAction; closeConfirm(); a?.(); };
$('#confirm').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeConfirm(); } });

// ── History, on the bookshelf ───────────────────────────────────────────
function openHistory(key) {
  const here = sessions.find(s => s.key === key);
  if (here) return openSession(here.id);
  if (host) host.postMessage({ type: 'history', key });
}
// A saved session, as the chat shows it: no desk, a bot in its tool's colour.
function showTranscript(h) {
  const s = { ...h, archived: true, turns: h.turns.map(t => ({ ...t, t0: t.t0 || Date.now() })) };
  s.b = { name: 'History', css: (TOOLS[s.tool] || TOOLS.kiro)[1] };
  closePanel(true); fold();
  viewing = s; sel = null; drawerOpen = true; view.classList.add('open'); $('#drawer').classList.add('open'); $('#drawer').setAttribute('aria-hidden', 'false');
  renderDrawer();
}
// The menu: time of day, music, the history and Settings.
function closeHud() { $('#hudMenu').hidden = true; $('#menuBtn').setAttribute('aria-expanded', 'false'); }
$('#menuBtn').onclick = e => { e.stopPropagation(); const m = $('#hudMenu'), open = m.hidden; m.hidden = !open; $('#menuBtn').setAttribute('aria-expanded', open); if (open) (m.querySelector('.tseg .on') || m.querySelector('button')).focus(); };
addEventListener('pointerdown', e => { if (!e.target.closest('#hudMenu,#menuBtn')) closeHud(); });
$('#hudMenu').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeHud(); $('#menuBtn').focus(); } });
$('#histBtn').onclick = () => { closeHud(); panel === 'history' ? closePanel() : openPanel('history'); };
$('#setBtn').onclick = () => { closeHud(); if (host) host.postMessage({ type: 'settings' }); else toast('In Hover this opens Settings.'); };
$('#nInput').addEventListener('input', renderNew);
$('#nInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#nGo').click(); } });
$('#nBranch').onclick = () => { branchPicked[newFolder] = !ownBranchOf(newFolder); renderNew(); };
$('#nHelp').onclick = () => { helpersPicked = !helpersPicked; renderNew(); };
$('#nFolder').onclick = () => { if (host) host.postMessage({ type: 'pickFolder', folder: newFolder }); else toast('In Hover this opens a folder picker.'); };
$('#nGo').onclick = () => { const v = $('#nInput').value.trim(); if ($('#nGo').disabled) return; if (doNew(v, newFolder, attached.new.slice())) { attached.new.length = 0; renderPics('new'); $('#nInput').value = ''; fold(); } };
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (fab !== 'rest') fold(); else if (boardOn) boardBack(); else if (drawerOpen) closeDrawer(); else if (panel) closePanel(); else host?.postMessage({ type: 'fold' }); return; }
  if (e.target.closest('textarea,input')) return;
  if (e.key.toLowerCase() === 'b' && !e.metaKey && !e.ctrlKey && !e.altKey && deskMenuFor == null && fab === 'rest' && $('#confirm').hidden) { e.preventDefault(); boardOn ? closeBoard() : openBoard(); return; }
  if (boardOn) return;
  if (e.key === '+' || e.key === '=') zoomBy(1.25); else if (e.key === '-') zoomBy(0.8); else if (e.key === '0') resetView();
});
host?.addEventListener('message', e => {
  const m = e.data; if (!m || typeof m !== 'object') return;
  if (m.type === 'state') fromHost(m);
  else if (m.type === 'toast') toast(m.text);
  else if (m.type === 'transcript') showTranscript(m.session);
  else if (m.type === 'visible') { if (!m.on && boardOn && !inWindow) closeBoard(true); paused = !m.on; wake(); beats.follow(m.on); screenPulse(); if (m.on && pendingShow) { const p = pendingShow; pendingShow = null; onShow(p); } }
  else if (m.type === 'desk') onDesk(m);
  else if (m.type === 'screen') onScreen(m);
  else if (m.type === 'agentBrowser') onAgentBrowser(m);
  else if (m.type === 'screenInput') onScreenInput(m);
  else if (m.type === 'space') onSpace(m);
  else if (m.type === 'spaceLoaded') onSpaceLoaded(m);
  else if (m.type === 'spaceWindowed') onSpaceWindowed(m);
  else if (m.type === 'show') onShow(m);
  else if (m.type === 'teleportDrag') onTeleportDrag(m);
  else if (m.type === 'teleport') onTeleport(m);
  else if (m.type === 'restore') onRestore(m);
  else if (m.type === 'gh') onGh(m);
  else if (m.type === 'deskAction') onDeskAction(m);
  else if (m.type === 'inspectFolder') { if (m.folder) { folderInfo[m.folder] = m; if (fab === 'open') renderNew(); } }
  else if (m.type === 'worktree') onWorktree(m);
  else if (m.type === 'checks') onChecks(m);
  else if (m.type === 'notify') toast(m.text || m.title);
  else if (m.type === 'folder') { newFolder = m.text; renderNew(); $('#nInput').focus(); }
  // The notch's Review on a question: its chat opens here.
  else if (m.type === 'reveal') { if (sessions.some(s => s.id === m.id)) openSession(m.id); }
});

// Chill beats: a CC0 lofi loop (omfgdude, opengameart.org/node/94031), off until
// switched on, remembered, faded in and out, and silent while the page is hidden.
const beats = (() => {
  const btn = $('#beats'); let audio = null, want = localStorage.getItem('office.beats') === 'on', seen = true, fade = 0;
  const ramp = to => { cancelAnimationFrame(fade); const step = () => { audio.volume = Math.max(0, Math.min(0.32, audio.volume + (to > audio.volume ? 0.02 : -0.03))); if (Math.abs(audio.volume - to) > 0.02) fade = requestAnimationFrame(step); else { audio.volume = to; if (!to) audio.pause(); } }; step(); };
  function sync() {
    btn.classList.toggle('on', want); btn.setAttribute('aria-checked', want);
    if (want && seen) {
      if (!audio) { audio = new Audio(window.hoverHost ? 'office-beats.m4a' : 'office-beats.ogg'); audio.loop = true; audio.volume = 0; audio.preload = 'auto'; }
      audio.play().then(() => ramp(0.32)).catch(() => { want = false; btn.classList.remove('on'); });
    } else if (audio && !audio.paused) ramp(0);
  }
  btn.onclick = () => { want = !want; localStorage.setItem('office.beats', want ? 'on' : 'off'); sync(); };
  // Played only after a click on the page: WKWebView, like any browser, won't autoplay.
  addEventListener('pointerdown', () => { if (want && audio?.paused !== false) sync(); }, { once: true });
  return { follow(on) { seen = on; sync(); } };
})();

// Time of day: follows the PC's clock (day from 7 to 19) until the user picks one.
let manualTime = localStorage.getItem('office.time') || '';
function setTime(t) { manualTime = t; if (t) localStorage.setItem('office.time', t); else localStorage.removeItem('office.time'); applyTime(t || autoTime()); shadowDirty = true; poke(); document.querySelectorAll('[data-time]').forEach(b => { b.classList.toggle('on', b.dataset.time === (t || 'auto')); b.setAttribute('aria-checked', b.dataset.time === (t || 'auto')); }); }
const autoTime = () => { const h = new Date().getHours(); return h >= 7 && h < 19 ? 'day' : 'night'; };
document.querySelectorAll('[data-time]').forEach(b => b.onclick = () => setTime(b.dataset.time === 'auto' ? '' : b.dataset.time));
setInterval(() => { if (!manualTime && autoTime() !== time) applyTime(autoTime()); }, 60e3);

// Demo only: force the open (or first) session into a stage, or play a run.
if (!host) {
  const FORCE = [['Waking up', 'waking'], ['Thinking', 'working', 'Thinking'], ['Reading', 'working', 'Reading'], ['Editing', 'working', 'Editing'], ['Running', 'working', 'Running'], ['Done', 'done'], ['Couldn’t finish', 'failed'], ['Stopped', 'stopped']];
  $('#force').insertAdjacentHTML('beforeend', FORCE.map(([l], i) => `<button data-f="${i}">${l}</button>`).join('') + '<button data-play class="play">▶ Play a full run</button>');
  $('#force').addEventListener('click', e => {
    const b = e.target.closest('[data-f],[data-play]'); if (!b) return;
    const s = cur() || sessions[0]; if (!s) return; const T = last(s);
    if (b.hasAttribute('data-play')) { play(s, T); return; }
    const [, stage, act] = FORCE[+b.dataset.f];
    clearTimeout(timers[s.id]); T.stage = stage; T.act = act || null; T.file = T.file || 'src/auth/refresh.ts';
    if (stage === 'waking') { T.t0 = Date.now(); s.b.sinceSeat = 0; }
    T.took ||= 97e3; T.woke ||= 2.2;
    if (stage === 'done' && !T.answer) T.answer = T.final || DONE_TEXT;
    if (stage === 'failed') T.answer = 'I couldn\'t finish. dotnet test failed: 2 tests in AuthTests expect tokens that never expire.';
    if (stage === 'stopped') T.answer = 'Stopped. Nothing after the last step above was changed.';
    changed(s);
  });
}

// ── Frame loop ──────────────────────────────────────────────────────────
// Capped at 30 fps. requestAnimationFrame stops by itself when the page is hidden.
// A hosted page starts paused: the host says when it is in sight ({type:'visible'}), and
// a folded notch's page asks for no frames at all (wake starts the loop again).
let prev = 0, acc = 0, frames = 0, clockT = 0, tvAt = -1, clockAt = -1, paused = !!host, fontsIn = 0, looping = false;
function wake() { if (paused || looping) return; looping = true; prev = performance.now(); requestAnimationFrame(frame); }
// The display's frame period, measured, so a capped rate lands on whole frames of it:
// 60 fps on a 120 Hz display is every second frame, never a mix of one and three.
let vsync = 1 / 60;
const CAM_KEYS = ['x', 'y', 'z', 'zoom'];
let lively = true, pokedAt = 0;
// Anything the user does (or Hover sends) wakes the room to full speed for a moment.
function poke() { pokedAt = performance.now(); }
for (const e of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'resize', 'message']) addEventListener(e, poke, { passive: true });
host?.addEventListener('message', poke);
const v3 = new THREE.Vector3();
const FOCUS = { board: [X0 + 1.2, 2.1, -0.7, 2.6], tv: [5.2, 1.6, Z0 + 1.6, 1.35], history: [X0 + 1.4, 1.4, -3.5, 1.35] };
function frame(now) {
  // Hover says when the page is out of sight; nothing is drawn until it's back.
  if (paused || boardCovers) { looping = false; return; }
  requestAnimationFrame(frame);
  const raw = (now - prev) / 1000; prev = now;
  if (raw > 0.004 && raw < 0.05) vsync += (raw - vsync) * 0.1;
  const dt = Math.min(0.1, raw || 0); acc += dt;
  // The room always has something moving (leaves, fireflies, the vacuum), so it is
  // drawn on every display frame up to 60 fps; while a bot walks or works, the camera
  // moves or the pointer is about, the Mac host goes to the display's full rate (120 Hz
  // on ProMotion). A frame costs a few milliseconds: the shadow map is never redrawn
  // and nothing is uploaded. With motion off, an idle room is drawn once a second.
  const calm = !lively && now - pokedAt > 1500;
  // A live view (the agent's desktop or browser) laid over the panel: the room behind
  // it needs only a few frames, and the view gets the machine.
  const covered = spacePlaced !== 'none' || placed !== 'none';
  const every = covered ? 1 / 12 : calm ? (still ? 1 : 1 / 60) : RETINA ? 0 : 1 / 60;
  if (acc + vsync * 0.5 < every) return;
  const step = acc; acc = 0; clockT += step;
  for (const s of sessions) { s.b.sync(last(s).stage, poseOf(last(s))); s.b.step(step); }
  for (const l of leaving) l.b.step(step);
  for (const s of sessions) syncMinis(s);
  for (let i = minis.length - 1; i >= 0; i--) { const m = minis[i]; m.step(step); if (m.gone) { m.dispose(); minis.splice(i, 1); } }
  stepSheets(step);
  // The door swings open while a bot is near it.
  let near = false;
  for (const s of sessions) if (Math.hypot(s.b.x - DOOR.x, s.b.z - Z0) < 1.5) near = true;
  for (const l of leaving) if (Math.hypot(l.b.x - DOOR.x, l.b.z - Z0) < 1.5) near = true;
  door.rotation.y = ease(door.rotation.y, near ? -1.3 : 0, 6, step);
  // Screen light on each bot's face, by stage.
  deskGlows.forEach((g, i) => { const s = sessions.find(x => x.desk === i && x.b.seated && !x.b.path.length); const [c, o] = s ? SCREEN[last(s).stage] || [0, 0] : [0, 0];
    g.material.color.set(c || 0x000000); g.material.opacity = ease(g.material.opacity, o * (s && last(s).act === 'Running' && Math.sin(clockT * 11) > 0 ? 1.3 : 1), 8, step); });
  if (!still) {
    const a = clockT * 0.21; vac.position.set(0.6 + Math.sin(a) * 3, 0, 4.3 + Math.sin(a * 2.3) * 0.7);
    vac.rotation.y = Math.atan2(Math.cos(a) * 3, Math.cos(a * 2.3) * 0.7 * 2.3);
    steam.forEach((s, i) => { const f = (clockT * 0.5 + i / 3) % 1; s.position.set(-4.26 + Math.sin(f * 6 + i) * 0.04, 1.6 + f * 0.6, Z0 + 0.3); s.material.opacity = 0.3 * (1 - f); s.scale.setScalar(0.15 + f * 0.25); });
    exitGlow.material.opacity = (0.5 + Math.sin(clockT * 2) * 0.05) * TIMES[time].glow;
    // The cat breathes, and every few seconds flicks its tail.
    cat.body.scale.set(1, 1 + Math.sin(clockT * 1.9) * 0.035, 1 + Math.sin(clockT * 1.9) * 0.015);
    cat.tail.rotation.y = Math.max(0, Math.sin(clockT * 0.9)) ** 8 * 0.5 * Math.sin(clockT * 9);
    U.time.value = clockT; cloudTex.offset.x = clockT * 0.006 % 1;
  }
  // Camera: where the user put it; or close on the open session's bot, or on the
  // board or the TV, left of the side panel.
  // The desk's panel is wider; the camera keeps its bot in view beside it.
  const dk = panel === 'desk' && desk && sessions.find(x => x.id === desk.id);
  const s = drawerOpen && !viewing && cur(), side = W < 700 ? 0 : (dk ? Math.min(720, W - 24) : Math.min(424, W * 0.42)) / 2;
  const aim = (x, y, z, zoom) => { const off = side * 2 * halfWidth(zoom) / W; Object.assign(camTo, { x: x + RIGHT.x * off, y, z: z + RIGHT.z * off, zoom }); };
  if (boardOn) Object.assign(camTo, { x: FOCUS.board[0], y: FOCUS.board[1], z: FOCUS.board[2], zoom: 3.4 });
  else if (s) aim(s.b.x, 0.9, s.b.z, W < 700 ? 1.3 : 1.45);
  else if (dk) aim(dk.b.x + 0.3, 0.9, dk.b.z, W < 700 ? 1.3 : 1.6);
  else if (panel && FOCUS[panel]) aim(...FOCUS[panel]);
  else Object.assign(camTo, { x: userView.x, y: 1.7, z: userView.z, zoom: userView.zoom });
  for (const k of CAM_KEYS) cam[k] = ease(cam[k], camTo[k], still || dragging ? 60 : 5, step);
  placeCamera();
  pick();
  // Tags follow the bots' heads; bubbles type out new text. Each write to the page is
  // made only when its value changed, so a still room touches no style at all.
  for (const s of sessions) {
    s.b.head3(v3).project(camera);
    const at = `translate(${((v3.x + 1) / 2 * W).toFixed(1)}px,${((1 - v3.y) / 2 * H).toFixed(1)}px)`;
    if (s.tagAt !== at) { s.tagAt = at; s.tag.style.transform = at; }
    const want = bubbleFor(s);
    if (want !== s.tagText) { s.tagText = want; s.tagShown = 0; }
    const cls = `tag st-${last(s).stage}${s.b.hot ? ' hot' : ''}`;
    if (s.tag.className !== cls) s.tag.className = cls;
    const n = Math.min(want.length, (s.tagShown += step * 45) | 0);
    const span = s.tagSpan ||= s.tag.querySelector('.bub span'), bub = s.tagBub ||= s.tag.querySelector('.bub'), text = want.slice(0, still ? want.length : n);
    if (span.textContent !== text) span.textContent = text;
    if (bub.hidden !== !want) bub.hidden = !want;
  }
  // The TV's cursor blinks by swapping pictures; each picture is drawn again only when
  // what it says changes, and the clock only when the minute does.
  if ((clockT * 4 | 0) !== tvAt) { tvAt = clockT * 4 | 0; drawTV(); tvPane.material.map = (clockT * 2 | 0) % 2 ? tv.t : tvOff.t; }
  if ((clockT * 2 | 0) !== clockAt) { clockAt = clockT * 2 | 0; drawClock(); }
  // Only the room and its furniture cast into the shadow map, and they never move: it
  // is drawn again only when the light changes (the time of day). What moves has a
  // blob shadow of its own.
  const walking = leaving.length > 0 || sessions.some(s => s.b.path.length) || sheets.length > 0 || minis.some(m => m.out < 1);
  if (shadowDirty) { renderer.shadowMap.needsUpdate = true; shadowDirty = false; }
  renderer.render(scene, camera);
  lively = walking || minis.length > 0 || sessions.some(s => busy(s) || s.b.since < 2 || s.tagShown < (s.tagText?.length ?? 0)) || dragging ||
    Math.abs(door.rotation.y - (near ? -1.3 : 0)) > 0.01 || CAM_KEYS.some(k => Math.abs(cam[k] - camTo[k]) > 0.002);
  window.FRAMES = ++frames;
}

// ── Start ───────────────────────────────────────────────────────────────
resize(); addEventListener('resize', resize);
for (const s of sessions) spawn(s, !!s.arrive);
setTime(Q.get('time') ?? manualTime);
drawBoard(); drawClock(); clampView(); renderTools(); renderNew();
// ?frozen (tests/visual): the demo holds still, so each state looks the same every time.
if (!host && !Q.has('frozen')) { play(sessions[0], last(sessions[0]), 3); play(sessions[2], last(sessions[2])); }
// The background E2E harness's hook (tests/macos/e2e): only when it sets hoverE2E
// before the page loads; Hover itself never does.
if (host && window.hoverE2E) window.__office = {
  state: () => ({ panel, deskMenu: deskMenuFor, drawerOpen, tab: desk?.ui.tab ?? null,
    sessions: sessions.map(s => ({ id: s.id, stage: last(s).stage, testing: !!s.testing, browsing: !!s.browsing, apps: s.apps || null,
      minis: minis.filter(m => m.s === s && !m.leaving).length, steps: (last(s).steps || []).map(x => stepOf(x).k) })) }),
  openDeskMenu: id => openDeskMenu(sessions.find(x => x.id === id), 420, 260),
  openDesk: (id, tab) => openDesk(id, tab),
  openSession: id => openSession(id),
  spaces: () => spacesOn,
  // A page without a window gets no animation frames: the harness turns the clock.
  tick: (n = 1) => { for (let i = 0; i < n; i++) { e2eNow = Math.max(e2eNow + 34, performance.now()); frame(e2eNow); } },
};
var e2eNow = 0;
// The demo's test hook (?debug, never in Hover): a session held in a stage with given
// steps, for screenshots of states that otherwise pass in seconds.
if (!host && /[?&]debug\b/.test(location.search)) window.__office = {
  gh: m => onGh(m),
  drag: m => onTeleportDrag(m),
  // The wall canvases as pictures, for tests/visual's golden check.
  canvases: () => ({ clock: clock.c.toDataURL(), clockOff: clockOff.c.toDataURL(), tv: tv.c.toDataURL(), board: board.c.toDataURL() }),
  hold(id, stage, steps, extra = {}) { const s = sessions.find(x => x.id === id); clearTimeout(timers[s.id]); const T = last(s); Object.assign(T, { stage, steps, answer: '' }); Object.assign(s, extra); changed(s); },
};
if (Q.has('open')) openSession(+Q.get('open'));
if (Q.has('panel')) openPanel(Q.get('panel'));
if (Q.has('board')) openBoard(Q.get('board') ? +Q.get('board') : null);
if (Q.has('f')) document.querySelector(`#force [data-f="${Q.get('f')}"]`)?.click();
// Preview only: where a desk is on screen, and ?desk=<id> (its menu) or ?desk=<id>:<surface>.
if (!host) {
  window.DESK_AT = i => { placeCamera(); camera.updateMatrixWorld(); const r = canvas.getBoundingClientRect(), p = new THREE.Vector3(DESKS[i].x + 0.1, 0.75, DESKS[i].z).project(camera); return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height]; };
  if (Q.has('desk')) setTimeout(() => {
    const [id, tab] = Q.get('desk').split(':'), s = sessions.find(x => x.id === +id); if (!s) return;
    if (tab) openDesk(s.id, tab); else openDeskMenu(s, ...window.DESK_AT(s.desk));
  }, 300);
  // ?hover=bot:<id> or desk:<id>: the pointer resting there, to look at the hover.
  window.BOT_AT = id => { placeCamera(); camera.updateMatrixWorld(); const b = sessions.find(x => x.id === id).b, r = canvas.getBoundingClientRect(), p = new THREE.Vector3(b.root.position.x, 1.05, b.root.position.z).project(camera); return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height]; };
  if (Q.has('hover')) setTimeout(() => {
    const [what, id] = Q.get('hover').split(':'), s = sessions.find(x => x.id === +id); if (!s) return;
    const [x, y] = what === 'bot' ? window.BOT_AT(s.id) : window.DESK_AT(s.desk);
    canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
  }, 1500);
}
// The canvases are drawn again once the pixel font is in (their keys include fontsIn).
document.fonts?.ready.then(() => { fontsIn = 1; drawBoard(); drawTV(); });
wake();
host?.postMessage({ type: 'ready' });
window.READY = true;
