// Robotics Lab — shared three.js building blocks for the module views (R-models-modules).
// models/kits.js (R-models-kits) may import any export of this file.
//
// Units are millimetres, +Y up, a module's origin at the centre of its footprint with its bottom at y = 0 (CONTRACTS §2).
// A view is assembled with a ViewBuilder:
//   - static parts (boards, chips, headers, connectors…) go through b.add(geometry, material, …): they are merged into
//     ONE mesh per material when the view is finished, and every later view with the same static key reuses the merged
//     geometry. A Mega with 90 header pins is therefore a handful of draw calls.
//   - moving or glowing parts (knobs, LEDs, displays) are separate objects made with b.mesh()/b.group(), animated in
//     b.on(fn) callbacks that run from view.update(dev, dt).
//   - b.pin(id, x, y, z, normal) records wire attach points, b.control(name, obj, data) tags clickable parts.
//   - b.push(x, y, z, ry)/b.pop() move a local frame, so helpers can be written around their own origin.
// Geometries, materials and canvas textures made through geo()/mat()/canvasTex() are cached by key, shared by every
// view and never disposed by a view. Anything a view creates for itself is registered with b.own() and freed by dispose().
// Everything here builds in Node: canvas textures are null without a DOM (materials then fall back to plain colours).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MODULE, defaultProps } from '../manifest.js';

export const HAS_DOM = typeof document !== 'undefined' && typeof document.createElement === 'function';
export const PITCH = 2.54;
export const FONT = '"Inter", "Helvetica Neue", Arial, sans-serif';
export const MONO = '"Share Tech Mono", ui-monospace, monospace';
const TAU = Math.PI * 2;

// solder-mask colours of real boards
export const SOLDER = {
  teal: '#0a7d8f', blue: '#1b4d9e', navy: '#151d33', black: '#17191c', green: '#1c6638', red: '#a8222b',
  purple: '#4c2a7c', white: '#e9e7e1',
};
export const SILK = '#f2f1ec';
export const LED_RGB = { red: '#ff2a14', green: '#22ff55', blue: '#2a63ff', yellow: '#ffc81a', orange: '#ff7a14', white: '#fff4e2' };
// Glow scale (0…1, linear rgb) that keeps a lit LED of any colour about as bright as a red one: green and white carry far
// more luminance and would otherwise flood the bloom pass.
export const evenGlow = (r, g, b) => Math.min(1, 0.23 / Math.max(0.2126 * r + 0.7152 * g + 0.0722 * b, 1e-3));   // 0.23: the red LED's luminance

// ---------- caches ----------
const GEOS = new Map(), MATS = new Map(), TEXS = new Map(), STATIC = new Map();
export function geo(key, make) {
  let g = GEOS.get(key);
  if (!g) { g = make(); g.userData.shared = true; GEOS.set(key, g); }
  return g;
}
export function mat(key, make) {
  let m = MATS.get(key);
  if (!m) { m = make(); m.userData.shared = true; MATS.set(key, m); }
  return m;
}
// Web fonts may arrive after the first textures were painted: repaint the text ones once they do.
const repaint = [];
let fontsHooked = false;
function hookFonts() {
  if (fontsHooked || !document.fonts) return;
  fontsHooked = true;
  const want = ['600 32px "Inter"', '700 32px "Inter"', '32px "Share Tech Mono"'];
  Promise.all(want.map(f => document.fonts.load(f).catch(() => null)))
    .then(() => document.fonts.ready)
    .then(() => { for (const f of repaint) f(); })
    .catch(() => {});
}
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
// A texture painted once and shared by every view that asks for the same key. Null outside a browser.
export function canvasTex(key, w, h, draw, o = {}) {
  if (!HAS_DOM) return null;
  let t = TEXS.get(key);
  if (t) return t;
  const cv = makeCanvas(w, h);
  const paint = () => { const g = cv.getContext('2d'); g.clearRect(0, 0, w, h); draw(g, w, h); };
  paint();
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = o.data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (o.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.userData.shared = true;
  TEXS.set(key, t);
  if (o.text) { hookFonts(); repaint.push(() => { paint(); t.needsUpdate = true; }); }
  return t;
}
// A canvas texture owned by one view (redrawn while it runs). Null outside a browser.
export function dynCanvas(b, w, h) {
  if (!HAS_DOM) return null;
  const cv = makeCanvas(w, h), tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  b.own(tex);
  return { cv, g: cv.getContext('2d'), tex };
}

// ---------- geometry primitives (cached) ----------
export const box = (w, h, d) => geo(`box:${w}:${h}:${d}`, () => new THREE.BoxGeometry(w, h, d));
export const cyl = (rt, rb, h, seg = 24) => geo(`cyl:${rt}:${rb}:${h}:${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
export const sphere = (r, ws = 20, hs = 14) => geo(`sph:${r}:${ws}:${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
export const planeUp = (w, d) => geo(`pu:${w}:${d}`, () => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2));
export const planeZ = (w, h) => geo(`pz:${w}:${h}`, () => new THREE.PlaneGeometry(w, h));
export const disc = (r, seg = 28) => geo(`disc:${r}:${seg}`, () => new THREE.CircleGeometry(r, seg).rotateX(-Math.PI / 2));
// knurled / fluted knob body: n ribs round a cylinder (radius r at the ribs, r − depth between them), bottom at y = 0,
// top radius r·taper
export const ribbed = (r, h, n = 24, depth = 0.35, taper = 0.94) => geo(`rib:${r}:${h}:${n}:${depth}:${taper}`, () => {
  const g = new THREE.CylinderGeometry(r * taper, r, h, n * 2, 1).translate(0, h / 2, 0), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), d = Math.hypot(x, z);
    if (d < 1e-3 || Math.round((Math.atan2(x, z) / TAU) * n * 2) % 2 === 0) continue;
    const k = 1 - depth / d;
    p.setXYZ(i, x * k, p.getY(i), z * k);
  }
  const flat = g.toNonIndexed();                  // faceted: every rib face catches the light on its own
  g.dispose();
  flat.computeVertexNormals();
  return flat;
});
// lathe around +Y from [[r, y], …]
export const lathe = (key, pts, seg = 28) => geo('lathe:' + key, () => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(Math.max(0, p[0]), p[1])), seg));
function roundRectShape(w, d, r) {
  r = Math.max(0.001, Math.min(r, w / 2 - 0.001, d / 2 - 0.001));
  const s = new THREE.Shape(), x = w / 2, z = d / 2;
  s.moveTo(-x + r, -z); s.lineTo(x - r, -z); s.quadraticCurveTo(x, -z, x, -z + r);
  s.lineTo(x, z - r); s.quadraticCurveTo(x, z, x - r, z); s.lineTo(-x + r, z);
  s.quadraticCurveTo(-x, z, -x, z - r); s.lineTo(-x, -z + r); s.quadraticCurveTo(-x, -z, -x + r, -z);
  return s;
}
// flat slab with rounded corners (plan view), bottom at y = 0
export const slab = (w, d, h, r = 0.8) => geo(`slab:${w}:${d}:${h}:${r}`, () => {
  const g = new THREE.ExtrudeGeometry(roundRectShape(w, d, r), { depth: h, bevelEnabled: false, curveSegments: 5 });
  return g.rotateX(-Math.PI / 2).translate(0, 0, 0);
});
// box with rounded edges all round, bottom at y = 0
export const rbox = (w, h, d, r = 0.5) => geo(`rbox:${w}:${h}:${d}:${r}`, () => {
  r = Math.min(r, w / 2 - 0.01, d / 2 - 0.01, h / 2 - 0.01);
  const g = new THREE.ExtrudeGeometry(roundRectShape(w - 2 * r, d - 2 * r, r * 0.6), {
    depth: Math.max(0.001, h - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 4,
  });
  return g.rotateX(-Math.PI / 2).translate(0, r, 0);
});
// stadium-profile tube along X (USB-C shells, rounded slots), centred
export const stadium = (len, w, h) => geo(`stad:${len}:${w}:${h}`, () => {
  const g = new THREE.ExtrudeGeometry(roundRectShape(w, h, h / 2 - 0.001), { depth: len, bevelEnabled: false, curveSegments: 8 });
  return g.translate(0, 0, -len / 2).rotateY(Math.PI / 2);
});

// ---------- materials (cached) ----------
const std = (key, p) => mat(key, () => new THREE.MeshStandardMaterial(p));
export const M = {
  plastic: (c, rough = 0.55) => std(`pl:${c}:${rough}`, { color: c, roughness: rough, metalness: 0 }),
  metal: (c, rough = 0.3) => std(`mt:${c}:${rough}`, { color: c, roughness: rough, metalness: 1 }),
  // gold-flashed header pins: satin, not mirror, so their tips do not bloom into glowing dots under the lab's exposure
  gold: () => M.metal('#d8b260', 0.36),
  tin: () => M.metal('#c9cdd2', 0.3),
  steel: () => M.metal('#b8bdc3', 0.36),
  alu: () => M.metal('#c2c6cb', 0.42),
  brass: () => M.metal('#cba252', 0.38),
  copper: () => M.metal('#c07a4c', 0.32),
  black: () => M.plastic('#1b1c1f', 0.58),
  epoxy: () => M.plastic('#202124', 0.42),
  white: () => M.plastic('#efede6', 0.5),
  rubber: () => M.plastic('#141416', 0.9),
  dark: () => M.plastic('#08090a', 0.8),
  // bare solder mask (board edges and boards without a printed top); pcb() tops use the same finish
  mask: c => std(`mask:${c}`, { color: c, roughness: 0.4, metalness: 0.02 }),
  // LED and display glows (additive, never tone-mapped)
  glow: () => mat('glow', () => new THREE.SpriteMaterial({ map: glowTex(), color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })),
};
export function shade(hex, k) { const c = new THREE.Color(hex); return '#' + c.multiplyScalar(k).getHexString(); }
// a decal material (canvas texture painted once, cached by key) for chip markings, stickers, panels
export function decal(key, w, h, draw, o = {}) {
  return mat('decal:' + key, () => {
    const map = canvasTex('decal:' + key, w, h, draw, { text: true });
    return new THREE.MeshStandardMaterial({
      color: map ? 0xffffff : (o.fallback ?? '#333333'), map, transparent: !!o.transparent, alphaTest: o.transparent ? 0.02 : 0,
      roughness: o.rough ?? 0.5, metalness: o.metal ?? 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
  });
}
export const glowTex = () => canvasTex('glow', 128, 128, (g, w) => {
  const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,0.55)');
  r.addColorStop(0.5, 'rgba(255,255,255,0.13)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, w, w);
});

// ---------- plain materials: one draw call instead of one per material ----------
// Static parts in opaque, untextured MeshStandardMaterials that differ only in colour, roughness and metalness are drawn
// as ONE mesh per group: the three values ride on the vertices (the 'color' and 'plainRM' attributes) and PlainMaterial's
// shader reads them exactly where three reads its uniforms. Every part is lit as before, so the look does not change,
// but a board, an arm link or a plate studded with screws costs one draw call (and one shadow-map draw) instead of one
// per material. Only shared (cached, never animated) materials take part; the rest stay as they are.
export class PlainMaterial extends THREE.MeshStandardMaterial {
  constructor(p = {}) { super({ ...p, vertexColors: true }); this.name = 'plain'; }
  // methods on the class, so a clone (the app's ghost preview) keeps them
  onBeforeCompile(sh) {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 plainRM;\nvarying vec2 vPlainRM;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvPlainRM = plainRM;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPlainRM;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vPlainRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vPlainRM.y;');
  }
  customProgramCacheKey() { return 'robotics-plain-rm'; }
}
const MAPS = ['map', 'lightMap', 'aoMap', 'emissiveMap', 'bumpMap', 'normalMap', 'displacementMap', 'roughnessMap', 'metalnessMap', 'alphaMap', 'envMap'];
// the PlainMaterial key a material can be drawn with, or null when it must keep its own draw call
export function plainKey(m) {
  if (!m || m.type !== 'MeshStandardMaterial' || m instanceof PlainMaterial || !m.userData?.shared) return null;
  if (m.transparent || m.opacity !== 1 || m.alphaTest !== 0 || m.vertexColors || m.side !== THREE.FrontSide || m.flatShading
    || m.wireframe || m.polygonOffset || !m.depthTest || !m.depthWrite || !m.colorWrite || !m.toneMapped || !m.visible
    || m.blending !== THREE.NormalBlending || m.emissive.getHex() !== 0 || m.clippingPlanes || Object.hasOwn(m, 'onBeforeCompile')) return null;
  for (const k of MAPS) if (m[k]) return null;
  return `plain:${m.envMapIntensity}:${m.fog ? 1 : 0}:${m.dithering ? 1 : 0}`;
}
export const plainMat = key => mat(key, () => {
  const [, env, fog, dither] = key.split(':');
  return new PlainMaterial({ envMapIntensity: +env, fog: fog === '1', dithering: dither === '1' });
});
// material m's colour, roughness and metalness on every vertex of g (a prepared copy)
export function plainPaint(g, m) {
  const n = g.attributes.position.count, c = new Float32Array(n * 3), rm = new Float32Array(n * 2);
  const { r, g: gr, b } = m.color, ro = m.roughness, me = m.metalness;
  for (let i = 0; i < n; i++) { c[3 * i] = r; c[3 * i + 1] = gr; c[3 * i + 2] = b; rm[2 * i] = ro; rm[2 * i + 1] = me; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setAttribute('plainRM', new THREE.BufferAttribute(rm, 2));
  return g;
}
// On by default; tests switch it off to build the same view one mesh per material and compare.
let plainOn = true;
export function setPlainMerge(on) { plainOn = !!on; }
// Sorts [material, parts] buckets: plain ones that can share a PlainMaterial with at least one other (key → [[material,
// parts], …]) and the rest ([[material, parts], …], drawn as before).
export function plainGroups(buckets) {
  const plain = new Map(), rest = [];
  for (const e of buckets) {
    const k = plainOn ? plainKey(e[0]) : null;
    if (k) { if (!plain.has(k)) plain.set(k, []); plain.get(k).push(e); } else rest.push(e);
  }
  for (const [k, list] of plain) if (list.length < 2) { rest.push(...list); plain.delete(k); }
  return { plain, rest };
}

// ---------- merging static geometry ----------
// list: [[geometry, matrix, plain material?], …]; with a third entry the part is painted for a PlainMaterial
function bake(list) {
  const parts = list.map(([g, m4, pm]) => {
    const c = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(c.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') c.deleteAttribute(k);
    if (!c.attributes.normal) c.computeVertexNormals();
    if (!c.attributes.uv) c.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(c.attributes.position.count * 2), 2));
    c.morphAttributes = {};
    c.clearGroups();
    c.applyMatrix4(m4);
    return pm ? plainPaint(c, pm) : c;
  });
  if (parts.length === 1) return parts[0];
  const out = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return out;
}

const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const local = (x, y, z, ry = 0, rx = 0, rz = 0, s = 1) =>
  new THREE.Matrix4().compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), _s.set(s, s, s));

export class ViewBuilder {
  // dev: runtime device or { type, props, id }; ctx: { quality, envMap, device }; key: static-geometry cache key
  constructor(dev, ctx = {}, key = null) {
    this.dev = dev; this.type = dev.type; this.def = MODULE[dev.type] || null;
    this.P = { ...defaultProps(dev.type), ...(dev.props || {}) };
    this.ctx = ctx || {}; this.low = this.ctx.quality === 'low';
    this.key = key && `${plainOn ? 'p' : 'm'}|${key}`; this.hit = key ? STATIC.get(this.key) || null : null;
    this.root = new THREE.Group();
    this.root.name = 'module:' + dev.type;
    this.root.userData.type = dev.type;
    if (dev.id != null) this.root.userData.devId = dev.id;
    this.top = 0; this.time = 0;
    this.stack = [new THREE.Matrix4()];
    this.buckets = new Map(); this.owned = []; this.ups = []; this.scratch = [];
    this.pins = {}; this.pinNormals = {}; this.controls = {};
  }
  get frame() { return this.stack[this.stack.length - 1]; }
  // rx = π flips the frame upside down (parts on the underside of a board)
  push(x = 0, y = 0, z = 0, ry = 0, rx = 0) { this.stack.push(this.frame.clone().multiply(local(x, y, z, ry, rx))); return this; }
  pop() { if (this.stack.length > 1) this.stack.pop(); return this; }
  // static part (merged per material). Materials that are not shared become ordinary meshes.
  add(g, m, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) {
    if (!m.userData.shared) {
      const o = new THREE.Mesh(g, m);
      o.position.set(x, y, z); o.rotation.set(rx, ry, rz, 'YXZ'); o.scale.setScalar(s); o.castShadow = o.receiveShadow = true;
      this.root.add(o);
      return this.place(o);
    }
    if (this.hit) return null;
    let list = this.buckets.get(m);
    if (!list) this.buckets.set(m, (list = []));
    list.push([g, this.frame.clone().multiply(local(x, y, z, ry, rx, rz, s))]);
    return null;
  }
  // shorthands: box with its bottom at y, vertical cylinder with its bottom at y
  box(w, h, d, m, x = 0, y = 0, z = 0, ry = 0) { return this.add(box(w, h, d), m, x, y + h / 2, z, ry); }
  cyl(r, h, m, x = 0, y = 0, z = 0, seg = 24, r2 = r) { return this.add(cyl(r, r2, h, seg), m, x, y + h / 2, z); }
  // dynamic objects: placed in the current local frame
  place(o) {
    if (this.stack.length > 1 && o.parent === this.root) { o.updateMatrix(); o.applyMatrix4(this.frame); }
    return o;
  }
  mesh(g, m, x = 0, y = 0, z = 0, parent = this.root) {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true;
    parent.add(o);
    if (parent === this.root) this.place(o);
    return o;
  }
  group(x = 0, y = 0, z = 0, parent = this.root) {
    const o = new THREE.Group();
    o.position.set(x, y, z); parent.add(o);
    if (parent === this.root) this.place(o);
    return o;
  }
  own(...xs) { for (const x of xs) if (x) this.owned.push(x); return xs[0]; }
  pin(id, x, y, z, n) {
    const p = new THREE.Vector3(x, y, z).applyMatrix4(this.frame);
    this.pins[id] = p;
    if (n) this.pinNormals[id] = new THREE.Vector3(...n).transformDirection(this.frame);
    return p;
  }
  // clickable part: userData lands on the object and on every mesh under it, so a raycast hit carries it
  control(name, obj, data) {
    obj.traverse(o => { Object.assign(o.userData, data); });
    this.controls[name] = obj;
    return obj;
  }
  on(fn) { this.ups.push(fn); }
  // an animation that moves obj: update() reports true when obj's position or rotation changed (shadow-map hint)
  move(obj, fn) {
    const p = new THREE.Vector3(), r = new THREE.Euler();
    this.ups.push((dev, dt, t) => {
      p.copy(obj.position); r.copy(obj.rotation);
      fn(dev, dt, t);
      return !p.equals(obj.position) || !r.equals(obj.rotation);
    });
  }
  finish() {
    let pairs = this.hit;
    if (!pairs) {
      const { plain, rest } = plainGroups(this.buckets);
      pairs = [...plain].map(([k, list]) => ({ m: plainMat(k), g: bake(list.flatMap(([m, parts]) => parts.map(([g, m4]) => [g, m4, m]))) }));
      for (const [m, list] of rest) pairs.push({ m, g: bake(list) });
      if (this.key) { for (const p of pairs) p.g.userData.shared = true; STATIC.set(this.key, pairs); }
      else for (const p of pairs) this.owned.push(p.g);
    }
    for (const { m, g } of pairs) {
      const o = new THREE.Mesh(g, m);
      o.name = 'static'; o.castShadow = true; o.receiveShadow = true;
      this.root.add(o);
    }
    this.buckets.clear();
    for (const g of this.scratch) g.dispose();
    this.scratch.length = 0;
    const ups = this.ups, owned = this.owned, root = this.root;
    let disposed = false;
    const view = {
      root, pins: this.pins, pinNormals: this.pinNormals, controls: this.controls,
      // returns true when a part moved (knob, lever, relay armature…), so the caller can refresh shadows
      update: (dev, dt = 0) => {
        if (disposed) return false;
        const d = dev || this.dev, s = Number.isFinite(dt) ? Math.max(0, dt) : 0;
        let moved = false;
        this.time += s;
        for (const f of ups) if (f(d, s, this.time) === true) moved = true;
        return moved;
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        for (const x of owned) x.dispose?.();
        owned.length = 0;
        root.removeFromParent();
      },
    };
    return view;
  }
}

// ---------- silkscreen painter (mm → canvas px, origin at the board centre, canvas up = −Z) ----------
// With `keep` set (an array), text, pads and filled shapes record their footprint there ([x0, z0, x1, z1] in mm), so
// the decorative copper traces of silkTex() can stay clear of them.
export class Painter {
  constructor(g, w, d, k, keep = null) { this.g = g; this.w = w; this.d = d; this.k = k; this.keep = keep; }
  X(x) { return (x + this.w / 2) * this.k; }
  Z(z) { return (z + this.d / 2) * this.k; }
  mark(x0, z0, x1, z1) { this.keep?.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)]); }
  text(s, x, z, h = 1.2, o = {}) {
    const g = this.g;
    g.save();
    g.translate(this.X(x), this.Z(z));
    if (o.rot) g.rotate((o.rot * Math.PI) / 180);
    g.font = `${o.weight || 600} ${Math.max(4, h * this.k * 1.38)}px ${o.font || FONT}`;
    g.fillStyle = o.color || SILK;
    g.textAlign = o.align || 'center';
    g.textBaseline = 'middle';
    g.fillText(String(s), 0, 0);
    const len = g.measureText(String(s)).width / this.k;
    g.restore();
    if (this.keep) {
      // footprint along the text (u) and across it (v), turned like the text
      const a = o.align === 'left' ? 0 : o.align === 'right' ? -len : -len / 2;
      const r = ((o.rot || 0) * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r), hv = h * 0.75;
      const pts = [[a, -hv], [a + len, -hv], [a, hv], [a + len, hv]].map(([u, v]) => [x + u * c - v * sn, z + u * sn + v * c]);
      this.mark(Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1])), Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1])));
    }
  }
  rect(x, z, w, d, o = {}) {
    const g = this.g;
    g.beginPath();
    g.roundRect(this.X(x - w / 2), this.Z(z - d / 2), w * this.k, d * this.k, (o.r || 0) * this.k);
    if (o.fill) { g.fillStyle = o.fill; g.fill(); this.mark(x - w / 2, z - d / 2, x + w / 2, z + d / 2); }
    if (o.stroke !== false && !o.fill) { g.strokeStyle = o.stroke || SILK; g.lineWidth = (o.lw || 0.18) * this.k; g.stroke(); }
  }
  line(pts, o = {}) {
    const g = this.g;
    g.beginPath();
    pts.forEach(([x, z], i) => (i ? g.lineTo(this.X(x), this.Z(z)) : g.moveTo(this.X(x), this.Z(z))));
    g.strokeStyle = o.color || SILK; g.lineWidth = (o.lw || 0.18) * this.k; g.lineCap = 'round'; g.lineJoin = 'round';
    g.stroke();
  }
  circle(x, z, r, o = {}) {
    const g = this.g;
    g.beginPath(); g.arc(this.X(x), this.Z(z), r * this.k, 0, TAU);
    if (o.fill) { g.fillStyle = o.fill; g.fill(); this.mark(x - r, z - r, x + r, z + r); }
    else { g.strokeStyle = o.stroke || SILK; g.lineWidth = (o.lw || 0.18) * this.k; g.stroke(); }
  }
  pad(x, z, w, d = w, o = {}) { this.rect(x, z, w, d, { fill: o.gold ? '#d8b25e' : '#c6cacf', r: o.round ? Math.min(w, d) / 2 : 0.15 }); }
  hole(x, z, r = 1.6) {
    this.circle(x, z, r + 0.7, { fill: '#c6cacf' });
    this.circle(x, z, r, { fill: '#0b0c0d' });
  }
  // labels next to a row of pins, drawn towards the inside of the board
  pinLabels(list, side, o = {}) {
    const off = o.off ?? 2.2, h = o.h ?? 1.05;
    for (const p of list) {
      const s = o.names?.[p.id] ?? p.label;
      if (!s) continue;
      if (side === 'left') this.text(s, p.x + off, p.z, h, { align: 'left', ...o.t });
      else if (side === 'right') this.text(s, p.x - off, p.z, h, { align: 'right', ...o.t });
      else if (side === 'top') this.text(s, p.x, p.z + off, h, { align: 'right', rot: -90, ...o.t });
      else this.text(s, p.x, p.z - off, h, { align: 'left', rot: -90, ...o.t });
    }
  }
}
// deterministic pseudo-random numbers for decorations (traces, speckle)
export function seeded(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// Decorative copper traces for a board w × d mm: n random three-leg runs (seeded by key), each ending in a via. Runs
// that would pass within 0.5 mm of a `keep` footprint ([x0, z0, x1, z1] in mm: silk text, pads, holes) are left out,
// so no trace or via lands on the printing. Returns [{ pts: [[x, z], …], lw }].
export function silkTraces(key, w, d, n, keep = []) {
  const rnd = seeded(key), out = [];
  const clear = (x0, z0, x1, z1, m) => !keep.some(([a, b, c, e]) => x0 < c + m && x1 > a - m && z0 < e + m && z1 > b - m);
  for (let i = 0; i < n; i++) {
    let x = (rnd() - 0.5) * w * 0.9, z = (rnd() - 0.5) * d * 0.9;
    const pts = [[x, z]];
    for (let s = 0; s < 3; s++) {
      const L = (0.08 + rnd() * 0.3) * Math.min(w, d);
      if (s % 2 === 0) x = Math.max(-w / 2 + 1, Math.min(w / 2 - 1, x + (rnd() < 0.5 ? -L : L)));
      else z = Math.max(-d / 2 + 1, Math.min(d / 2 - 1, z + (rnd() < 0.5 ? -L : L)));
      pts.push([x, z]);
    }
    const lw = 0.25 + rnd() * 0.25;
    const free = pts.every(([x1, z1], j) => {
      const [x0, z0] = pts[Math.max(0, j - 1)];
      return clear(Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), 0.5);   // trace half-width or via radius, plus a gap
    });
    if (free) out.push({ pts, lw });
  }
  return out;
}
// the board's top face: solder mask, a few copper traces under it, then the module's own silkscreen drawing. The silk is
// painted first on a layer of its own, so the traces (and their vias) can keep clear of its text, pads and holes.
function silkTex(key, w, d, color, r, draw, traces) {
  const k = Math.min(24, Math.max(8, 1024 / Math.max(w, d)));
  const W = Math.round(w * k), H = Math.round(d * k);
  return canvasTex('silk:' + key, W, H, g => {
    const layer = makeCanvas(W, H), keep = [];
    draw?.(new Painter(layer.getContext('2d'), w, d, W / w, keep));
    const p = new Painter(g, w, d, W / w);
    g.beginPath(); g.roundRect(0, 0, W, H, r * p.k); g.clip();
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, shade(color, 1.08)); grad.addColorStop(1, shade(color, 0.92));
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    const tc = shade(color, 1.32);
    for (const { pts, lw } of silkTraces(key, w, d, traces, keep)) {
      const [x, z] = pts[pts.length - 1];
      p.line(pts, { color: tc, lw });
      p.circle(x, z, 0.35, { fill: '#c6cacf' });
    }
    g.drawImage(layer, 0, 0);
  }, { text: true });
}
// PCB: rounded board with its silkscreen on top. Returns the y of the top face (also kept in b.top).
export function pcb(b, o) {
  const w = o.w, d = o.d, t = o.t ?? 1.6, y = o.y ?? 0, r = o.r ?? 0.7, hex = SOLDER[o.color] || o.color || SOLDER.blue;
  const key = o.key || b.type;
  b.add(slab(w, d, t, r), M.plastic(shade(hex, 0.62), 0.7), o.x || 0, y, o.z || 0);
  const m = mat('pcbtop:' + key, () => {
    const map = silkTex(key, w, d, hex, r, o.silk, o.traces ?? Math.round(Math.min(26, (w * d) / 60)));
    return new THREE.MeshStandardMaterial({ color: map ? 0xffffff : hex, map, roughness: 0.4, metalness: 0.02, alphaTest: 0.5 });
  });
  b.add(planeUp(w, d), m, o.x || 0, y + t + 0.012, o.z || 0);
  b.top = y + t;
  return b.top;
}

// ---------- rows of pins ----------
// ids laid out from (x0, z0) in steps of (dx, dz): [{ id, x, z, label }]
export function row(b, ids, x0, z0, dx, dz) {
  return ids.map((id, k) => ({ id, x: x0 + k * dx, z: z0 + k * dz, label: silkName(b.def?.pinMap?.[id]) }));
}
// a row centred on (cx, cz) along x or z
export function crow(b, ids, cx, cz, axis, pitch = PITCH) {
  const off = ((ids.length - 1) * pitch) / 2;
  return axis === 'x' ? row(b, ids, cx - off, cz, pitch, 0) : row(b, ids, cx, cz - off, 0, pitch);
}
// pin ids of the manifest header on `side` (the n-th one when a side has several)
export function hdr(b, side, n = 0) {
  return (b.def?.headers || []).filter(h => h.side === side)[n]?.pins.slice() || [];
}
// short silkscreen text for a manifest pin: the label without the explanation in brackets
export function silkName(p) {
  if (!p) return '';
  const s = String(p.label ?? p.id).split(' (')[0];
  return s.length > 7 ? p.id : s;
}

// ---------- headers and connectors ----------
const tipZ = () => geo('tipZ', () => new THREE.CylinderGeometry(0.2, 0.45, 0.6, 4).rotateY(Math.PI / 4).rotateX(Math.PI / 2));
const post = () => geo('post', () => {
  const shaft = new THREE.BoxGeometry(0.64, 10.6, 0.64).translate(0, 5.3, 0);
  const tip = new THREE.CylinderGeometry(0.2, 0.45, 0.6, 4).rotateY(Math.PI / 4).translate(0, 10.9, 0);
  const g = mergeGeometries([shaft.toNonIndexed(), tip.toNonIndexed()]);
  shaft.dispose(); tip.dispose();
  return g;
});
// Male header pins. style 'up': straight pins standing on the board (tip 8.5 mm above it);
// 'out': right-angle pins lying along the board, pointing out over the edge in direction dir = [nx, nz].
export function maleHeader(b, pins, o = {}) {
  const y = o.y ?? b.top, style = o.style || 'up', len = o.len ?? 6;
  const plastic = o.plastic || M.black(), metal = o.metal || M.gold();
  for (const p of pins) {
    if (style === 'up') {
      b.add(box(2.5, 2.5, 2.5), plastic, p.x, y + 1.25, p.z);
      b.add(post(), metal, p.x, y - 2.6, p.z);
      if (p.id) b.pin(p.id, p.x, y + 8.5, p.z);
    } else {
      const [nx, nz] = o.dir, ry = Math.atan2(nx, nz);
      b.push(p.x, y, p.z, ry);
      b.add(box(2.5, 2.5, 2.5), plastic, 0, 1.25, 0);
      b.add(box(0.64, 0.64, len + 3.2), metal, 0, 1.25, (len + 3.2) / 2 - 1.95);
      b.add(box(0.64, 2.9, 0.64), metal, 0, -0.2, -1.6);
      b.add(tipZ(), metal, 0, 1.25, len + 1.55);
      if (p.id) b.pin(p.id, 0, 1.25, len + 1.85, [0, 0, 1]);
      b.pop();
    }
  }
}
const socketMat = () => mat('socket', () => {
  const map = canvasTex('socket', 64, 64, (g, w) => {
    g.fillStyle = '#1d1e21'; g.fillRect(0, 0, w, w);
    const gr = g.createLinearGradient(0, 16, 0, 48);
    gr.addColorStop(0, '#000'); gr.addColorStop(1, '#2a2b2f');
    g.fillStyle = gr; g.fillRect(18, 18, 28, 28);
    g.fillStyle = '#9b8656'; g.fillRect(27, 27, 10, 10);
  });
  return new THREE.MeshStandardMaterial({ color: map ? 0xffffff : '#1d1e21', map, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
});
// Female header (sockets): wires plug in from above; attach point at the top of each socket.
export function femaleHeader(b, pins, o = {}) {
  const y = o.y ?? b.top, h = o.h ?? 8.5;
  for (const p of pins) {
    b.add(box(2.54, h, 2.54), o.plastic || M.plastic('#17181a', 0.5), p.x, y + h / 2, p.z);
    b.add(planeUp(2.5, 2.5), socketMat(), p.x, y + h + 0.02, p.z);
    if (p.id) b.pin(p.id, p.x, y + h, p.z);
  }
}
// Screw terminal block (5 mm pitch typical). face = [nx, nz]: side where the wires go in. Attach at the screw tops.
export function screwTerminal(b, pins, o = {}) {
  const y = o.y ?? b.top, [nx, nz] = o.face || [0, 1], ry = Math.atan2(nx, nz), pitch = o.pitch ?? 5;
  const body = M.plastic(o.color === 'green' ? '#1f8a4c' : o.color === 'black' ? '#1d1e21' : '#2468c8', 0.45);
  const h = o.h ?? 10, d = o.d ?? 7.6;
  for (const p of pins) {
    b.push(p.x, y, p.z, ry);
    b.add(rbox(pitch - 0.05, h, d, 0.3), body, 0, 0, 0);
    b.add(box(pitch * 0.7, h * 0.45, 0.6), body, 0, h * 0.36, -d / 2 - 0.25);
    b.add(cyl(1.55, 1.55, 0.8, 18), M.steel(), 0, h - 0.3, -0.6);
    b.add(box(0.45, 0.3, 3.0), M.dark(), 0, h + 0.15, -0.6, Math.PI / 4);
    b.add(box(3.1, 3.1, 0.3), M.dark(), 0, 2.4, d / 2 + 0.02);
    b.add(box(2.6, 0.5, 0.5), M.tin(), 0, 1.15, d / 2 - 0.2);
    if (p.id) b.pin(p.id, 0, h + 0.4, -0.6);
    b.pop();
  }
}
// pin positions along a screw terminal (centres pitch apart) as a row
export const termRow = (b, ids, x0, z0, axis, pitch = 5) => row(b, ids, x0, z0, axis === 'x' ? pitch : 0, axis === 'z' ? pitch : 0);

// Connectors with their opening facing local −X at x = 0 (b.push to place and turn them).
export function usbB(b) {
  b.add(rbox(16, 11, 12, 0.6), M.steel(), 8, 0, 0);
  b.add(box(0.3, 7.6, 8.6), M.dark(), -0.05, 5.4, 0);
  b.add(box(1, 3.6, 5.6), M.white(), 0.2, 4.6, 0);
}
export function usbMicro(b) {
  b.add(box(5.6, 2.7, 7.6), M.steel(), 2.8, 1.35, 0);
  b.add(box(0.2, 1.6, 6.4), M.dark(), -0.02, 1.35, 0);
  b.add(box(0.6, 0.5, 4.2), M.black(), 0.3, 1.5, 0);
}
export function usbMini(b) {
  b.add(box(9.2, 4, 7.7), M.steel(), 4.6, 2, 0);
  b.add(box(0.2, 2.8, 6.6), M.dark(), -0.02, 2, 0);
  b.add(box(0.8, 1, 4.6), M.black(), 0.4, 2.1, 0);
}
// Satin shell: a polished one turned side-on catches the key light on one flat facet of its rounded side, which the bloom
// pass turns into a glowing bar.
export function usbC(b) {
  b.add(stadium(7.4, 8.9, 3.2), M.metal('#b8bdc3', 0.55), 3.7, 1.6, 0);
  b.add(stadium(0.2, 8, 2.4), M.dark(), -0.02, 1.6, 0);
  b.add(box(0.8, 0.6, 5.6), M.black(), 0.4, 1.6, 0);
}
export function barrelJack(b) {
  b.add(rbox(14, 11, 9, 0.6), M.plastic('#161719', 0.6), 7, 0, 0);
  b.add(cyl(3.2, 3.2, 0.3, 24), M.dark(), -0.05, 6.4, 0, 0, 0, Math.PI / 2);
  b.add(cyl(1.0, 1.0, 1.2, 12), M.tin(), 0.4, 6.4, 0, 0, 0, Math.PI / 2);
}
// XT60 plug (battery lead): yellow nylon body with two gold contacts, opening at local −X
export function xt60(b) {
  b.add(rbox(16, 8, 15.6, 1), M.plastic('#e6c21e', 0.5), 8, 0, 0);
  for (const s of [-1, 1]) {
    b.add(cyl(2.25, 2.25, 0.3, 18), M.dark(), -0.05, 4, s * 3.6, 0, 0, Math.PI / 2);
    b.add(cyl(1.75, 1.75, 1.2, 16), M.gold(), 0.5, 4, s * 3.6, 0, 0, Math.PI / 2);
  }
}

// ---------- chips and passives ----------
// chip markings: one shared decal per text
function chipText(b, text, w, d, x, y, z, ry = 0) {
  if (!text) return;
  const W = 256, H = Math.max(32, Math.round((256 * d) / w));
  const m = decal(`chip:${text}:${W}x${H}`, W, H, (g) => {
    g.fillStyle = 'rgba(205,205,200,0.85)';
    g.font = `600 ${Math.min(H * 0.34, (W * 1.5) / Math.max(4, text.length))}px ${FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const lines = text.split('\n');
    lines.forEach((s, i) => g.fillText(s, W / 2, H / 2 + (i - (lines.length - 1) / 2) * H * 0.36));
    g.beginPath(); g.arc(H * 0.16, H * 0.8, H * 0.07, 0, TAU); g.fillStyle = 'rgba(0,0,0,0.6)'; g.fill();
  }, { transparent: true });
  b.add(planeUp(w * 0.92, d * 0.92), m, x, y + 0.02, z, ry);
}
// Quad flat pack: square body, n leads per side at `pitch`
export function qfp(b, x, z, size, n, o = {}) {
  const y = o.y ?? b.top, h = o.h ?? 1.2, pitch = o.pitch ?? 0.5, ry = o.ry || 0;
  b.push(x, y, z, ry);
  b.add(box(size, h, size), M.epoxy(), 0, 0.1 + h / 2, 0);
  const span = (n - 1) * pitch;
  for (let s = 0; s < 4; s++) {
    const a = (s * Math.PI) / 2;
    for (let i = 0; i < n; i++) {
      const u = -span / 2 + i * pitch, r = size / 2 + 0.5;
      b.add(box(0.22, 0.18, 1.0), M.tin(), Math.cos(a) * u - Math.sin(a) * r, 0.25, Math.sin(a) * u + Math.cos(a) * r, -a);
    }
  }
  chipText(b, o.text, size, size, 0, 0.1 + h, 0);
  b.pop();
}
// QFN: flat square body with pads only
export function qfn(b, x, z, size, o = {}) {
  const y = o.y ?? b.top, ry = o.ry || 0;
  b.push(x, y, z, ry);
  b.add(box(size, 0.85, size), M.epoxy(), 0, 0.425, 0);
  const n = Math.max(3, Math.round(size / 0.5) - 2);
  for (let s = 0; s < 4; s++) {
    const a = (s * Math.PI) / 2;
    for (let i = 0; i < n; i++) {
      const u = (i - (n - 1) / 2) * 0.5, r = size / 2 + 0.05;
      b.add(box(0.25, 0.2, 0.4), M.tin(), Math.cos(a) * u - Math.sin(a) * r, 0.1, Math.sin(a) * u + Math.cos(a) * r, -a);
    }
  }
  chipText(b, o.text, size, size, 0, 0.85, 0);
  b.pop();
}
// Small-outline package: n leads (two rows) along local x
export function soic(b, x, z, n, o = {}) {
  const y = o.y ?? b.top, pitch = o.pitch ?? 1.27, bw = o.w ?? 3.9, h = o.h ?? 1.5, ry = o.ry || 0;
  const len = (n / 2) * pitch + 0.4;
  b.push(x, y, z, ry);
  b.add(box(len, h, bw), M.epoxy(), 0, 0.15 + h / 2, 0);
  for (let i = 0; i < n / 2; i++) {
    const u = (i - (n / 2 - 1) / 2) * pitch;
    for (const s of [-1, 1]) b.add(box(0.42, 0.2, 1.1), M.tin(), u, 0.25, s * (bw / 2 + 0.45));
  }
  chipText(b, o.text, len, bw, 0, 0.15 + h, 0);
  b.pop();
}
// DIP package, optionally in a socket; leads every 2.54 mm along local x, rows 7.62 mm apart
export function dip(b, x, z, n, o = {}) {
  const y = o.y ?? b.top, ry = o.ry || 0, len = (n / 2) * PITCH, sock = o.socket ? 3.2 : 0.6;
  b.push(x, y, z, ry);
  if (o.socket) b.box(len + 1.2, 3.2, 10, M.plastic('#1e1f22', 0.6), 0, 0, 0);
  b.add(rbox(len - 0.4, 3.4, 6.6, 0.35), M.epoxy(), 0, sock, 0);
  for (let i = 0; i < n / 2; i++) {
    const u = (i - (n / 2 - 1) / 2) * PITCH;
    for (const s of [-1, 1]) {
      b.add(box(0.5, 0.25, 0.9), M.tin(), u, sock + 1.6, s * 3.65);
      b.add(box(0.5, sock + 1.6, 0.25), M.tin(), u, (sock + 1.6) / 2, s * 3.95);
    }
  }
  b.add(cyl(0.6, 0.6, 0.05, 16), M.dark(), -len / 2 + 0.9, sock + 3.4, 0);
  chipText(b, o.text, len - 1.2, 6.2, 0, sock + 3.4, 0);
  b.pop();
}
// SOT-23 (3 or 6 leads), SOT-223 regulator, TO-252 (DPAK)
export function sot23(b, x, z, n = 3, o = {}) {
  const y = o.y ?? b.top;
  b.push(x, y, z, o.ry || 0);
  b.box(2.9, 1.0, 1.4, M.epoxy(), 0, 0.1, 0);
  const top = n === 3 ? [-0.95, 0.95] : [-0.95, 0, 0.95];
  for (const u of top) b.add(box(0.4, 0.15, 0.7), M.tin(), u, 0.12, -1.0);
  for (const u of (n === 3 ? [0] : [-0.95, 0, 0.95])) b.add(box(0.4, 0.15, 0.7), M.tin(), u, 0.12, 1.0);
  b.pop();
}
export function sot223(b, x, z, o = {}) {
  const y = o.y ?? b.top;
  b.push(x, y, z, o.ry || 0);
  b.box(6.5, 1.6, 3.5, M.epoxy(), 0, 0.1, 0);
  b.box(3.0, 0.25, 2.0, M.tin(), 0, 0.1, -2.6);
  for (const u of [-2.3, 0, 2.3]) b.add(box(0.7, 0.2, 1.6), M.tin(), u, 0.15, 2.4);
  chipText(b, o.text, 6.5, 3.5, 0, 1.7, 0);
  b.pop();
}
export function dpak(b, x, z, o = {}) {
  const y = o.y ?? b.top, w = o.w ?? 6.6, d = o.d ?? 6.1;
  b.push(x, y, z, o.ry || 0);
  b.box(w, 2.3, d, M.epoxy(), 0, 0, 0);
  b.box(w * 0.82, 0.5, 1.4, M.tin(), 0, 0, -d / 2 - 0.6);
  for (const u of o.leads || [-2.28, 2.28]) b.add(box(0.8, 0.5, 2.4), M.tin(), u, 0.3, d / 2 + 1.0);
  chipText(b, o.text, w, d, 0, 2.3, 0);
  b.pop();
}
// TO-220 standing up (tab at the back, legs into the board), facing local +Z
export function to220(b, x, z, o = {}) {
  const y = o.y ?? b.top;
  b.push(x, y, z, o.ry || 0);
  b.box(10, 9, 4.5, M.epoxy(), 0, 3, 0);
  b.box(10, 16, 1.3, M.tin(), 0, 3, -2.75);
  b.add(cyl(1.8, 1.8, 1.4, 20), M.dark(), 0, 15.3, -2.75, 0, Math.PI / 2);
  for (const u of [-2.54, 0, 2.54]) b.box(0.8, 3.2, 0.5, M.tin(), u, 0, 0);
  if (o.text) b.add(planeZ(9, 4), decal(`to220:${o.text}`, 256, 112, g => {
    g.fillStyle = 'rgba(210,210,205,0.9)'; g.font = `600 40px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(o.text, 128, 56);
  }, { transparent: true }), 0, 8.2, 2.27);
  b.pop();
}
// surface-mount passives: 'r' resistor (black, "103"), 'c' ceramic capacitor (tan), 'd' diode (black, grey stripe)
export function smd(b, x, z, kind = 'r', o = {}) {
  const y = o.y ?? b.top, s = o.size === 'big' ? 1.6 : 1;
  b.push(x, y, z, o.ry || 0);
  const L = 1.6 * s, W = 0.8 * s, H = (kind === 'c' ? 0.8 : 0.45) * s;
  const body = kind === 'c' ? M.plastic('#b89568', 0.6) : M.epoxy();
  b.box(L * 0.7, H, W, body, 0, 0, 0);
  for (const e of [-1, 1]) b.box(L * 0.16, H, W, M.tin(), e * L * 0.42, 0, 0);
  if (kind === 'd') b.box(L * 0.12, H + 0.01, W, M.plastic('#9aa0a6', 0.5), L * 0.24, 0, 0);
  b.pop();
}
export function smds(b, list, o = {}) { for (const [x, z, kind, ry] of list) smd(b, x, z, kind, { ...o, ry }); }
// crystals: HC-49/S lying flat (local x along its length) or a small SMD can
export function crystal(b, x, z, o = {}) {
  const y = o.y ?? b.top;
  b.push(x, y, z, o.ry || 0);
  if (o.kind === 'smd') {
    b.box(3.2, 0.3, 2.5, M.plastic('#d4c7a4', 0.6), 0, 0, 0);
    b.box(2.9, 0.55, 2.2, M.steel(), 0, 0.3, 0);
  } else {
    b.add(rbox(11.4, 3.6, 4.8, 1.2), M.steel(), 0, 0, 0);
    b.box(12.2, 0.4, 5.4, M.steel(), 0, 0, 0);
  }
  b.pop();
}
// electrolytic capacitor standing on the board: can with sleeve, stripe and vented top
export function ecap(b, x, z, o = {}) {
  const y = o.y ?? b.top, r = o.r ?? 3.15, h = o.h ?? 7, col = o.color || '#1d2954';
  const sleeve = mat(`ecap:${col}`, () => {
    const map = canvasTex(`ecap:${col}`, 256, 64, (g, w, hh) => {
      g.fillStyle = col; g.fillRect(0, 0, w, hh);
      g.fillStyle = '#c6cbd4'; g.fillRect(w * 0.06, 0, w * 0.16, hh);
      g.fillStyle = col; g.font = `700 ${hh * 0.4}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (let k = 0; k < 3; k++) g.fillText('−', w * 0.14, hh * (0.2 + k * 0.3));
    });
    return new THREE.MeshStandardMaterial({ color: map ? 0xffffff : col, map, roughness: 0.38 });
  });
  b.add(lathe(`ecap:${r}:${h}`, [[0, 0], [r * 0.92, 0], [r, 0.25], [r, h * 0.82], [r * 0.94, h * 0.85], [r * 0.94, h * 0.88], [r, h * 0.9], [r, h - 0.15], [r * 0.96, h], [0, h]], 32), sleeve, x, y, z, o.ry || 0);
  b.add(disc(r * 0.88, 28), M.alu(), x, y + h + 0.01, z);
  b.add(box(r * 1.2, 0.05, 0.18), M.dark(), x, y + h + 0.03, z);
  b.add(box(0.18, 0.05, r * 1.2), M.dark(), x, y + h + 0.03, z);
}
// SMD (V-chip) electrolytic: aluminium can on a black square base
export function vcap(b, x, z, o = {}) {
  const y = o.y ?? b.top, r = o.r ?? 2.5, h = o.h ?? 5.4;
  b.box(r * 2 + 0.3, 0.8, r * 2 + 0.3, M.black(), x, y, z);
  b.add(cyl(r, r, h - 0.8, 28), M.alu(), x, y + 0.8 + (h - 0.8) / 2, z);
  b.add(geo(`vcapTop:${r}`, () => new THREE.CircleGeometry(r * 0.98, 28, Math.PI * 0.75, Math.PI * 0.5).rotateX(-Math.PI / 2)), M.plastic('#1f2a5a', 0.4), x, y + h + 0.01, z);
}
// Trimmer potentiometers. kind '3362': blue cube with a white rotor (returns the rotor for animation);
// '3296': tall blue multi-turn box with a brass screw; 'smd': small SMD trimmer with a metal cross (returns rotor).
export function trimpot(b, x, z, kind = '3362', o = {}) {
  const y = o.y ?? b.top, blue = M.plastic('#2f5fd0', 0.45);
  if (kind === '3296') {
    b.push(x, y, z, o.ry || 0);
    b.add(rbox(9.6, 9.8, 4.8, 0.4), blue, 0, 0, 0);
    b.add(cyl(1.15, 1.15, 1.2, 16), M.brass(), -3.3, 10.2, 0);
    b.add(box(0.3, 0.2, 2.0), M.dark(), -3.3, 10.82, 0);
    b.pop();
    return null;
  }
  const s = kind === 'smd' ? 3.2 : 6.6, h = kind === 'smd' ? 1.2 : 4.4;
  b.box(s, h, s, kind === 'smd' ? M.white() : blue, x, y, z);
  const rot = b.group(x, y + h, z);
  const rm = kind === 'smd' ? M.steel() : M.plastic('#f0efe9', 0.5);
  b.mesh(cyl(s * 0.34, s * 0.34, 0.5, 20), rm, 0, 0.25, 0, rot);
  b.mesh(box(s * 0.56, 0.2, 0.32), M.dark(), 0, 0.55, 0, rot);
  b.mesh(box(0.32, 0.2, s * 0.56), M.dark(), 0, 0.55, 0, rot);
  return rot;
}
// tactile push buttons: 6×6 through-hole (or 'smd' 3×4 / 'big' 12×12). Returns the moving cap.
export function tact(b, x, z, o = {}) {
  const y = o.y ?? b.top, kind = o.kind || '6';
  const s = kind === 'big' ? 12 : kind === 'smd' ? 4 : 6, h = kind === 'big' ? 3.6 : kind === 'smd' ? 1.4 : 3.4;
  b.push(x, y, z, o.ry || 0);
  b.box(s, h, kind === 'smd' ? 3 : s, kind === 'smd' ? M.white() : M.black(), 0, 0, 0);
  if (kind !== 'smd') b.box(s, 0.25, s, M.steel(), 0, h, 0);
  if (kind === 'big') for (const [cx, cz] of [[-4.5, -4.5], [4.5, -4.5], [-4.5, 4.5], [4.5, 4.5]]) b.cyl(0.7, 0.4, M.dark(), cx, h + 0.25, cz, 12);
  b.pop();
  const capR = kind === 'big' ? 3.6 : kind === 'smd' ? 0.9 : 1.75, capH = kind === 'big' ? 3.2 : kind === 'smd' ? 0.6 : 1.6;
  const cap = b.group(x, y + h + (kind === 'smd' ? 0 : 0.25), z);
  b.mesh(cyl(capR, capR, capH, 24), o.cap ? M.plastic(o.cap, 0.45) : M.plastic('#202124', 0.5), 0, capH / 2, 0, cap);
  return cap;
}
// finned heatsink: base plate plus fins running along local z
export function heatsink(b, x, y, z, o = {}) {
  const w = o.w ?? 23, d = o.d ?? 23, h = o.h ?? 25, n = o.fins ?? 8, m = o.mat || M.metal('#2a2c30', 0.55), base = o.base ?? 3;
  b.push(x, y, z, o.ry || 0);
  b.box(w, base, d, m, 0, 0, 0);
  const t = Math.min(1.4, w / n / 2);
  for (let i = 0; i < n; i++) b.box(t, h - base, d, m, -w / 2 + t / 2 + (i * (w - t)) / (n - 1), base, 0);
  b.pop();
}
// shielded SMD power inductor (square, black)
export function inductor(b, x, z, s = 7, h = 4.5, o = {}) {
  const y = o.y ?? b.top;
  b.add(rbox(s, h, s, 0.6), M.plastic('#232427', 0.5), x, y, z);
  b.add(disc(s * 0.32, 24), M.plastic('#3a3b3f', 0.4), x, y + h + 0.01, z);
  if (o.text) chipText(b, o.text, s * 0.6, s * 0.4, x, y + h + 0.02, z);
}
// a soft insulated lead along points [[x, y, z]…] ending in a tinned tip
export function lead(b, pts, color, o = {}) {
  const r = o.r ?? 0.75, curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'centripetal');
  if (!b.hit) {
    const g = new THREE.TubeGeometry(curve, Math.max(8, pts.length * 10), r, 10, false);
    b.scratch.push(g);
    b.add(g, M.plastic(color, 0.42));
  }
  if (o.tip !== false) {
    const a = curve.getPoint(1), t = curve.getTangent(1).normalize();
    const tipLen = o.tipLen ?? 4;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), t);
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    const c = a.clone().addScaledVector(t, tipLen / 2);
    b.add(cyl(r * 0.6, r * 0.6, tipLen, 8), M.tin(), c.x, c.y, c.z, e.y, e.x, e.z);
    return a.clone().addScaledVector(t, tipLen);
  }
  return curve.getPoint(1);
}
// a flat printed label (canvas, shared by key) lying on a surface at height y, or standing (o.up = false, facing +Z)
export function sticker(b, key, w, d, x, y, z, draw, o = {}) {
  const ppm = Math.min(24, 768 / Math.max(w, d));
  const m = decal('stk:' + key, Math.round(w * ppm), Math.round(d * ppm), (g, W, H) => draw(new Painter(g, w, d, W / w), g, W, H), { rough: o.rough ?? 0.55, transparent: o.transparent });
  b.add(o.up === false ? planeZ(w, d) : planeUp(w, d), m, x, y, z, o.ry || 0, o.rx || 0);
}

// ---------- lights ----------
// a glow sprite (hidden until set)
export function glowSprite(b, x, y, z, parent = b.root) {
  const m = M.glow().clone();
  m.userData = {};
  const s = new THREE.Sprite(b.own(m));
  s.position.set(x, y, z); s.visible = false; s.renderOrder = 5;
  s.raycast = () => {}; s.userData.noPick = true;
  parent.add(s);
  if (parent === b.root) b.place(s);
  return s;
}
// SMD LED (0603/0805 or 3 mm through-hole 'dome'). o.glow scales the halo (smaller on panels next to displays).
// Returns { set(level 0…1, colorName?) }.
export function smdLed(b, x, z, color = 'red', o = {}) {
  const y = o.y ?? b.top, dome = o.kind === 'dome', L = o.big ? 2.0 : 1.6, W = o.big ? 1.25 : 0.8, glowK = o.glow ?? 1;
  const col = new THREE.Color(LED_RGB[color] || color);
  if (!dome) b.add(box(L, 0.3, W), M.white(), x, y + 0.15, z, o.ry || 0);
  const lensMat = b.own(new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff).lerp(col, 0.35), roughness: 0.18, metalness: 0, transparent: true, opacity: 0.82,
    emissive: col, emissiveIntensity: 0,
  }));
  const lens = dome
    ? b.mesh(lathe('dome3', [[0, 0], [1.6, 0], [1.6, 0.4], [1.5, 0.45], [1.5, 3.2], ...Array.from({ length: 7 }, (_, i) => [1.5 * Math.cos((i + 1) / 7 * Math.PI / 2), 3.2 + 1.5 * Math.sin((i + 1) / 7 * Math.PI / 2)])], 20), lensMat, x, y + 1, z)
    : b.mesh(box(L * 0.82, 0.32, W * 0.86), lensMat, x, y + 0.45, z);
  lens.castShadow = false;
  if (!dome) lens.rotation.y = o.ry || 0;
  const halo = glowSprite(b, x, y + (dome ? 3.6 : 0.9), z);
  halo.material.color.copy(col);
  let last = -1;
  return {
    lens,
    set(v, c) {
      v = Math.max(0, Math.min(1, +v || 0));
      if (c && LED_RGB[c]) { col.set(LED_RGB[c]); lensMat.emissive.copy(col); halo.material.color.copy(col); }
      if (Math.abs(v - last) < 0.004 && !c) return;
      last = v;
      const e = evenGlow(col.r, col.g, col.b);
      lensMat.emissiveIntensity = v * 2.6 * e;
      halo.visible = v > 0.02 && !b.low;
      halo.material.opacity = Math.min(0.9, v * 0.75) * Math.sqrt(e);
      const sz = (dome ? 7 : 4.5) * (0.6 + v * 0.6) * glowK;
      halo.scale.set(sz, sz, 1);
    },
  };
}
// power LED following dev.status.powered
export function powerLed(b, x, z, color = 'red', o = {}) {
  const led = smdLed(b, x, z, color, o);
  b.on(dev => led.set(dev?.status?.powered ? 1 : 0));
  return led;
}
