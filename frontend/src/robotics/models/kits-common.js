// Robotics Lab — shared building blocks for the actuator and robot-kit views (R-models-kits).
// Units are millimetres, +Y is up, a view's root sits on the bench (CONTRACTS §2).
// Geometry and materials are cached and shared between views (userData.shared, never disposed by a view).
// Every view queues its static pieces with `k.add()`; `k.build()` merges them per (parent group, material)
// into one mesh each, and folds the plain opaque materials of a group (colour, roughness and metalness only) into one
// PlainMaterial mesh that carries them per vertex (materials.js), so a whole six-servo arm costs a few dozen draw calls
// and stays cheap at 60 fps.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MODULE, defaultProps } from '../manifest.js';
import { cachedTex, txt, FONT } from '../../three/textures.js';
import { M as MOD, SOLDER, plainGroups, plainMat, plainPaint } from './materials.js';

export { txt };
export const DEG = Math.PI / 180, TAU = Math.PI * 2;
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const num = (v, d) => (Number.isFinite(v) ? v : d);
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---------- caches ----------
const GC = new Map(), MC = new Map();
export function G(key, make) {
  let g = GC.get(key);
  if (!g) { g = make(); g.userData.shared = true; GC.set(key, g); }
  return g;
}
export function M(key, make) {
  let m = MC.get(key);
  if (!m) { m = make(); m.userData.shared = true; MC.set(key, m); }
  return m;
}
const std = p => new THREE.MeshStandardMaterial(p);
const phys = p => new THREE.MeshPhysicalMaterial(p);

export const WIRE = {
  brown: 0x6a3a1c, red: 0xc8261f, orange: 0xf0841a, black: 0x1d1d20, green: 0x23914a, blue: 0x2459c9,
  yellow: 0xf0c419, pink: 0xf07aa8, white: 0xeeeeea, grey: 0x8a8d92, purple: 0x7a3fc0,
};

// Metal roughness is kept ≥ ~0.4 on anything bigger than a screw head: the lab's room environment has bright
// ceiling panels, and a smoother horizontal can or rod mirrors them into a blown-out white streak under the
// lab's exposure and bloom.
// Plastics, header pins, solder, brass and solder mask are the module views' own materials (materials.js), so a
// pin, a board or a black housing looks the same on a kit as on a module and the two share one material each.
const hexStr = c => (typeof c === 'number' ? '#' + c.toString(16).padStart(6, '0') : c);
export const MAT = {
  plastic: (hex, rough = 0.5) => MOD.plastic(hexStr(hex), rough),
  gloss: (hex, rough = 0.32) => M(`gl:${hex}:${rough}`, () => phys({ color: hex, roughness: rough, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.3 })),
  metal: (hex, rough = 0.35) => M(`mt:${hex}:${rough}`, () => std({ color: hex, metalness: 0.9, roughness: rough })),
  alu: () => MAT.metal(0xc0c4c9, 0.55),               // bead-blasted / brushed aluminium
  aluDark: () => MAT.metal(0x2b2d31, 0.42),
  steel: () => MAT.metal(0xb8bcc2, 0.42),
  can: () => MAT.metal(0xb4b8be, 0.5),                // rolled-steel motor cans, battery caps
  chrome: () => MAT.metal(0xc9ccd1, 0.42),            // ground and polished rods and shafts
  brass: MOD.brass,
  gold: MOD.gold,
  tin: MOD.tin,
  rubber: MOD.rubber,
  black: MOD.black,
  dark: () => MAT.plastic(0x2c2e33, 0.5),
  white: MOD.white,
  nylon: () => MAT.plastic(0xebe6d6, 0.5),
  hole: MOD.dark,
  pcb: c => MOD.mask(SOLDER[c] || hexStr(c)),          // a SOLDER colour name or a hex colour
  // see-through plastics: acrylic plates, the SG90's blue case, clear silicone tube
  clear: (hex, opacity, rough = 0.08) => M(`cl:${hex}:${opacity}:${rough}`, () => phys({
    color: hex, roughness: rough, metalness: 0, transparent: true, opacity, clearcoat: 1, clearcoatRoughness: 0.06, depthWrite: opacity > 0.6,
  })),
  // PVC wire insulation: one material for every colour (the colour is per vertex), so a bundle is one draw call
  wire: () => M('wire', () => phys({ color: 0xffffff, vertexColors: true, roughness: 0.42, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.3 })),
};
// Arm/linkage materials per manifest `material` prop
export function linkMat(material) {
  if (material === 'aluminium') return MAT.alu();
  if (material === 'acrylic') return MAT.clear(0x8fd0ff, 0.5);
  return MAT.plastic(0xee7a24, 0.62);                     // printed PLA: matte orange with a slight sheen
}

// A material carrying a canvas texture (labels, silkscreen); null outside a browser so Node tests build fine.
export function texMat(key, w, h, draw, o = {}) {
  const tex = cachedTex('kit:' + key, w, h, draw);
  if (!tex) return null;
  // o.pcb: a printed board top, with the same finish as the module boards' tops (materials.js pcb())
  return M('tm:' + key, () => (o.pcb ? std({ map: tex, roughness: 0.4, metalness: 0.02 })
    : std({ map: tex, roughness: o.rough ?? 0.55, metalness: o.metal ?? 0, transparent: !!o.alpha, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
}

// ---------- matrices ----------
const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
export function T(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) {
  _e.set(rx, ry, rz); _q.setFromEuler(_e); _p.set(x, y, z);
  if (Array.isArray(s)) _s.set(s[0], s[1], s[2]); else _s.set(s, s, s);
  return new THREE.Matrix4().compose(_p, _q, _s);
}
export const I4 = () => new THREE.Matrix4();
export const mul = (...ms) => ms.reduce((a, b) => a.clone().multiply(b));
// Frame from three axes (must be right-handed: mirrored frames would turn the merged meshes inside out).
export function basis(x, y, z, o = [0, 0, 0]) {
  const m = new THREE.Matrix4().makeBasis(V(...x), V(...y), V(...z));
  if (m.determinant() < 0) throw new Error('basis(): left-handed frame');
  return m.setPosition(o[0], o[1], o[2]);
}
export const pt = (m, x, y, z) => V(x, y, z).applyMatrix4(m);
export function setFrom(obj, m) { m.decompose(obj.position, obj.quaternion, obj.scale); return obj; }

// Matrix of `obj` relative to `root` (independent of where the app places the root).
export function relMatrix(obj, root, out = new THREE.Matrix4()) {
  out.identity();
  for (let o = obj; o && o !== root; o = o.parent) { o.updateMatrix(); out.premultiply(o.matrix); }
  return out;
}

// ---------- geometry (all cached) ----------
// rounded box: centred on x/z, bottom at y = 0, every edge bevelled by r
export function rbox(w, h, d, r = 0.5, rc = r) {
  return G(`rbox:${w}:${h}:${d}:${r}:${rc}`, () => {
    r = Math.max(0.01, Math.min(r, w / 2 - 0.01, d / 2 - 0.01, h / 2 - 0.01));
    const iw = w - 2 * r, id = d - 2 * r, c = Math.max(0.001, Math.min(rc, iw / 2 - 0.001, id / 2 - 0.001));
    const s = new THREE.Shape();
    s.moveTo(-iw / 2 + c, -id / 2);
    s.lineTo(iw / 2 - c, -id / 2); s.quadraticCurveTo(iw / 2, -id / 2, iw / 2, -id / 2 + c);
    s.lineTo(iw / 2, id / 2 - c); s.quadraticCurveTo(iw / 2, id / 2, iw / 2 - c, id / 2);
    s.lineTo(-iw / 2 + c, id / 2); s.quadraticCurveTo(-iw / 2, id / 2, -iw / 2, id / 2 - c);
    s.lineTo(-iw / 2, -id / 2 + c); s.quadraticCurveTo(-iw / 2, -id / 2, -iw / 2 + c, -id / 2);
    const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, h - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 3 });
    g.rotateX(-Math.PI / 2); g.translate(0, r, 0);
    return g;
  });
}
export const box = (w, h, d) => G(`box:${w}:${h}:${d}`, () => new THREE.BoxGeometry(w, h, d));
// cylinders: centred, axis along Y / X / Z
export const cyl = (r, h, seg = 24, r2 = r) => G(`cyl:${r}:${r2}:${h}:${seg}`, () => new THREE.CylinderGeometry(r2, r, h, seg));
export const cylX = (r, h, seg = 24) => G(`cylx:${r}:${h}:${seg}`, () => new THREE.CylinderGeometry(r, r, h, seg).rotateZ(Math.PI / 2));
export const cylZ = (r, h, seg = 24) => G(`cylz:${r}:${h}:${seg}`, () => new THREE.CylinderGeometry(r, r, h, seg).rotateX(Math.PI / 2));
export const sphere = (r, seg = 16) => G(`sph:${r}:${seg}`, () => new THREE.SphereGeometry(r, seg, Math.max(6, seg >> 1)));
export const torus = (R, r, seg = 16, rs = 6) => G(`tor:${R}:${r}:${seg}:${rs}`, () => new THREE.TorusGeometry(R, r, rs, seg));
export const planeUp = (w, d) => G(`pu:${w}:${d}`, () => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2));
export const planeZ = (w, h) => G(`pz:${w}:${h}`, () => new THREE.PlaneGeometry(w, h));
// bevelled cylinder along Y, bottom at y = 0
export const bcyl = (r, h, b = 0.4, seg = 28) => G(`bcyl:${r}:${h}:${b}:${seg}`, () => lathe([[0, 0], [r - b, 0], [r, b], [r, h - b], [r - b, h], [0, h]], seg));
export function lathe(pts, seg = 28) {
  return new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(Math.max(0, p[0]), p[1])), seg);
}
// hexagonal prism along Y, bottom at 0 (nuts, brass standoffs): af = across flats
export const hex = (af, h) => G(`hex:${af}:${h}`, () => new THREE.CylinderGeometry(af / Math.sqrt(3), af / Math.sqrt(3), h, 6).rotateY(Math.PI / 6).translate(0, h / 2, 0));

// Flat 2D profiles extruded along +Z (thickness t, centred on z = 0), small bevel. Units: the shape's own (u, v).
export function slab(key, t, shapeFn, bevel = 0.3, curve = 10) {
  return G(`slab:${key}:${t}:${bevel}`, () => {
    const b = Math.min(bevel, t / 3);
    const g = new THREE.ExtrudeGeometry(shapeFn(), { depth: Math.max(0.01, t - 2 * b), bevelEnabled: b > 0.01, bevelThickness: b, bevelSize: b, bevelSegments: 1, curveSegments: curve });
    g.translate(0, 0, -(t - 2 * b) / 2);
    return dropDegenerate(g);
  });
}
// Removes the zero-area triangles a bevelled extrusion leaves around small holes: their normals are zero, which
// lights to NaN in the shader, and the bloom pass smears such a pixel into a white blob. (Non-indexed geometry.)
function dropDegenerate(g) {
  const n = g.attributes.normal, keep = [];
  for (let t = 0; t < n.count; t += 3) {
    let ok = true;
    for (let v = t; v < t + 3; v++) if (n.getX(v) === 0 && n.getY(v) === 0 && n.getZ(v) === 0) ok = false;
    if (ok) keep.push(t);
  }
  if (keep.length * 3 === n.count) return g;
  for (const name of Object.keys(g.attributes)) {
    const a = g.attributes[name], k = a.itemSize, out = new Float32Array(keep.length * 3 * k);
    keep.forEach((t, i) => out.set(a.array.subarray(t * k, (t + 3) * k), i * 3 * k));
    g.setAttribute(name, new THREE.BufferAttribute(out, k));
  }
  g.clearGroups();
  return g;
}
export const circleHole = (x, y, r) => { const p = new THREE.Path(); p.absarc(x, y, r, 0, TAU, true); return p; };
// rectangular hole w × h centred on (x, y) (clockwise, as holes must be)
export const rectHole = (x, y, w, h) => { const p = new THREE.Path(); p.moveTo(x - w / 2, y - h / 2); p.lineTo(x - w / 2, y + h / 2); p.lineTo(x + w / 2, y + h / 2); p.lineTo(x + w / 2, y - h / 2); p.closePath(); return p; };
// capsule outline from (0, 0) to (len, 0), end radii r0 and r1, round holes [[u, r], …] on the centre line
export function capsuleShape(len, r0, r1 = r0, holes = []) {
  const s = new THREE.Shape(), a = Math.asin(clamp((r0 - r1) / Math.max(len, 1e-3), -1, 1));
  s.absarc(0, 0, r0, Math.PI / 2 + a, Math.PI * 1.5 - a, false);
  s.absarc(len, 0, r1, -Math.PI / 2 - a, Math.PI / 2 + a, false);
  s.closePath();
  for (const [u, r] of holes) s.holes.push(circleHole(u, 0, r));
  return s;
}
// rounded rectangle centred on (0, 0) with holes: [u, v, r] round, [u, v, w, h] rectangular
export function rrectShape(w, h, rc, holes = []) {
  const s = new THREE.Shape(), x = w / 2, y = h / 2, c = Math.min(rc, x, y);
  s.moveTo(-x + c, -y); s.lineTo(x - c, -y); s.absarc(x - c, -y + c, c, -Math.PI / 2, 0);
  s.lineTo(x, y - c); s.absarc(x - c, y - c, c, 0, Math.PI / 2);
  s.lineTo(-x + c, y); s.absarc(-x + c, y - c, c, Math.PI / 2, Math.PI);
  s.lineTo(-x, -y + c); s.absarc(-x + c, -y + c, c, Math.PI, Math.PI * 1.5);
  for (const h of holes) s.holes.push(h.length === 4 ? rectHole(...h) : circleHole(...h));
  return s;
}
// spur gear outline (module m, z teeth), optional bore
export function gearShape(z, m, bore = 0) {
  const s = new THREE.Shape(), ra = (z + 2) * m / 2, rf = (z - 2.5) * m / 2;
  for (let i = 0; i < z; i++) {
    const a = (i / z) * TAU, w = TAU / z;
    const pts = [[rf, a], [ra, a + w * 0.18], [ra, a + w * 0.42], [rf, a + w * 0.6]];
    pts.forEach(([r, t], j) => (i === 0 && j === 0 ? s.moveTo(r * Math.cos(t), r * Math.sin(t)) : s.lineTo(r * Math.cos(t), r * Math.sin(t))));
  }
  s.closePath();
  if (bore > 0) s.holes.push(circleHole(0, 0, bore));
  return s;
}
// D-shaft cross-section (radius r, flat(s) at y = ±f), centred; two = double-D
export function dShape(r, f, two = true) {
  const s = new THREE.Shape(), b = Math.asin(clamp(f / r, -1, 1));
  if (two) {
    s.absarc(0, 0, r, -b, b, false);
    s.lineTo(-r * Math.cos(b), f);
    s.absarc(0, 0, r, Math.PI - b, Math.PI + b, false);
  } else s.absarc(0, 0, r, Math.PI - b, TAU + b, false);
  s.closePath();
  return s;
}

// ---------- the per-view builder ----------
const _pinM4 = new THREE.Matrix4(), _pinM3 = new THREE.Matrix3();     // updatePins() scratch (runs every frame on the balance bot)
export class Kit {
  constructor(dev, ctx = {}) {
    this.dev = dev || {}; this.type = this.dev.type; this.def = MODULE[this.type];
    this.P = { ...defaultProps(this.type), ...(this.dev.props || {}) };
    this.ctx = ctx || {}; this.low = this.ctx.quality === 'low';
    this.root = new THREE.Group(); this.root.name = 'kit:' + this.type;
    this.root.userData.type = this.type;               // same tags as the module views (picking in the app/gallery)
    if (this.dev.id != null) this.root.userData.devId = this.dev.id;
    this.batches = new Map();          // parent → Map(material → [{ geo, m, temp }])
    this.geos = []; this.mats = []; this.ups = []; this.pinDefs = [];
    this.pins = {}; this.pinNormals = {}; this.livePins = false; this.disposers = [];
  }
  seg(n) { return this.low ? Math.max(6, Math.round(n / 2)) : n; }
  group(parent = this.root, m) { const g = new THREE.Group(); if (m) setFrom(g, m); parent.add(g); return g; }
  // static piece: merged with the other pieces of the same material under the same parent
  add(parent, geo, mat, m = I4(), temp = false) {
    if (!geo || !mat) return;
    let byMat = this.batches.get(parent);
    if (!byMat) { byMat = new Map(); this.batches.set(parent, byMat); }
    let list = byMat.get(mat);
    if (!list) { list = []; byMat.set(mat, list); }
    list.push({ geo, m, temp });
  }
  // stand-alone mesh (animated parts, per-view materials)
  mesh(parent, geo, mat, m) {
    const o = new THREE.Mesh(geo, mat);
    if (m) setFrom(o, m);
    o.castShadow = true; o.receiveShadow = true;
    parent.add(o);
    return o;
  }
  ownMat(m) { this.mats.push(m); return m; }
  ownGeo(g) { this.geos.push(g); return g; }
  on(fn) { this.ups.push(fn); }
  // wire attach point: p (and outward direction n) in `parent` space, optionally through matrix m
  pin(id, parent, p, n = [0, 1, 0], m) {
    const P = V(...p), N = V(...n);
    if (m) { P.applyMatrix4(m); N.transformDirection(m); }
    this.pinDefs.push({ id, parent, p: P, n: N });
  }
  // Recompute pins in root space; the Vector3 objects are reused so the app can keep references.
  updatePins() {
    const R = _pinM4, N = _pinM3;
    for (const d of this.pinDefs) {
      relMatrix(d.parent, this.root, R);
      N.setFromMatrix4(R);
      (this.pins[d.id] ||= V()).copy(d.p).applyMatrix4(R);
      (this.pinNormals[d.id] ||= V()).copy(d.n).applyMatrix3(N).normalize();
    }
  }
  // One mesh per (parent, material); the plain opaque materials of a parent share one PlainMaterial mesh (materials.js),
  // so a link with its screws, bracket, bearing boss and sleeve is one draw call.
  merge() {
    for (const [parent, byMat] of this.batches) {
      const { plain, rest } = plainGroups(byMat);
      for (const [key, mats] of plain) {
        const parts = [];
        for (const [mat, list] of mats) {
          for (const e of list) { parts.push(plainPaint(prepGeo(e.geo, e.m), mat)); if (e.temp) e.geo.dispose(); }
        }
        const g = mergeGeometries(parts, false);
        for (const p of parts) p.dispose();
        this.geos.push(g);
        const mesh = new THREE.Mesh(g, plainMat(key));
        mesh.castShadow = true; mesh.receiveShadow = true;
        parent.add(mesh);
      }
      for (const [mat, list] of rest) {
        let mesh;
        if (list.length === 1) {
          const e = list[0];
          if (e.temp) this.geos.push(e.geo);
          mesh = new THREE.Mesh(e.geo, mat);
          setFrom(mesh, e.m);
        } else {
          const parts = list.map(e => prepGeo(e.geo, e.m, mat.vertexColors));
          const g = mergeGeometries(parts, false);
          for (const p of parts) p.dispose();
          for (const e of list) if (e.temp) e.geo.dispose();
          this.geos.push(g);
          mesh = new THREE.Mesh(g, mat);
        }
        mesh.castShadow = !mat.transparent || mat.opacity > 0.6;
        mesh.receiveShadow = true;
        if (mat.transparent) mesh.renderOrder = 1;
        parent.add(mesh);
      }
    }
    this.batches.clear();
  }
  // finish: merge, compute pins, return the view object (CONTRACTS §9)
  build(extra = {}) {
    this.merge();
    this.updatePins();
    const k = this;
    let disposed = false;
    const view = {
      root: k.root, pins: k.pins, pinNormals: k.pinNormals,
      // returns true when something visibly moved (hint for on-demand shadow maps)
      update(dev, dt = 0) {
        if (disposed) return false;
        let moved = false;
        for (const fn of k.ups) if (fn(dev || k.dev, Number.isFinite(dt) ? Math.max(0, dt) : 0)) moved = true;
        if (moved && k.livePins) k.updatePins();
        return moved;
      },
      // frees only what this view made (shared cached geometry/materials stay) and detaches the root
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const fn of k.disposers) fn();
        for (const g of k.geos) g.dispose();
        for (const m of k.mats) m.dispose();
        k.geos.length = 0; k.mats.length = 0; k.ups.length = 0; k.disposers.length = 0;
        k.root.removeFromParent();
      },
      ...extra,
    };
    view.update(k.dev, 0);
    return view;
  }
}

// Geometry copy ready for merging: non-indexed, position/normal/uv only, transformed.
function prepGeo(geo, m, color = false) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv' && !(color && name === 'color')) g.deleteAttribute(name);
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  g.morphAttributes = {};
  g.clearGroups();
  g.applyMatrix4(m);
  return g;
}

// ---------- small hardware ----------
// Pan-head (cross) or socket-cap screw head seated at the origin, axis +Y; d = thread diameter.
export function screw(k, parent, m, d = 3, kind = 'pan', mat) {
  const seg = k.seg(16);
  if (kind === 'socket') {
    k.add(parent, bcyl(d * 0.82, d * 0.95, d * 0.08, seg), mat || MAT.steel(), m);
    k.add(parent, G(`hexsock:${d}`, () => new THREE.CylinderGeometry(d * 0.34, d * 0.34, 0.2, 6).translate(0, d * 0.95 + 0.02, 0)), MAT.hole(), m);
  } else {
    k.add(parent, G(`pan:${d}:${seg}`, () => lathe([[0, 0], [d * 0.95, 0], [d * 0.95, d * 0.22], [d * 0.8, d * 0.5], [d * 0.45, d * 0.62], [0, d * 0.64]], seg)), mat || MAT.steel(), m);
    const rec = G(`cross:${d}`, () => new THREE.BoxGeometry(d * 0.9, 0.2, d * 0.2).translate(0, d * 0.62, 0));
    k.add(parent, rec, MAT.hole(), m);
    k.add(parent, rec, MAT.hole(), mul(m, T(0, 0, 0, 0, Math.PI / 2)));
  }
}
// hex nut seated at the origin, axis +Y
export function nut(k, parent, m, d = 3) { k.add(parent, hex(d * 1.83, d * 0.8), MAT.steel(), m); }
// brass hex standoff from y = 0 to y = h
export function standoff(k, parent, m, h, af = 5) { k.add(parent, hex(af, h), MAT.brass(), m); }
// cable tie around a bundle running along local Z (radius r), head on +Y
export function tie(k, parent, m, r = 2) {
  k.add(parent, torus(r + 0.5, 0.55, k.seg(14), 4), MAT.black(), m);
  k.add(parent, box(2.6, 2.0, 3.4), MAT.black(), mul(m, T(0, r + 1.3, 0)));
}
// round wheel hole look: dark disc (for through holes in plates), axis +Y
export function holeMark(k, parent, m, r) { k.add(parent, cyl(r, 0.06, k.seg(14)), MAT.hole(), m); }

// ---------- wires ----------
// Several insulated wires side by side along a centre path (array of [x, y, z] in `parent` space).
// Wire i is offset by (i − (n−1)/2)·pitch along up × tangent (or the opposite side when that is where o.ends /
// o.starts put the first wire, so the wires never cross); o.ends / o.starts pin individual wire ends.
export function wires(k, parent, path, colors, o = {}) {
  const n = colors.length, pitch = o.pitch ?? 1.1, r = o.r ?? 0.55, up = V(...(o.up || [0, 1, 0]));
  const P = path.map(p => V(...p)), tan = V();
  const lats = P.map((p, j) => {
    tan.copy(P[Math.min(j + 1, P.length - 1)]).sub(P[Math.max(j - 1, 0)]).normalize();
    const l = up.clone().cross(tan);
    return l.lengthSq() < 1e-6 ? V(1, 0, 0) : l.normalize();
  });
  const pin = o.ends || o.starts, at = o.ends ? lats[lats.length - 1] : lats[0];
  const sign = pin && n > 1 && V(...pin[0]).sub(V(...pin[n - 1])).dot(at) > 0 ? -1 : 1;
  for (let i = 0; i < n; i++) {
    const off = sign * (i - (n - 1) / 2) * pitch;
    const pts = P.map((p, j) => p.clone().addScaledVector(lats[j], off));
    if (o.starts?.[i]) pts[0] = V(...o.starts[i]);
    if (o.ends?.[i]) pts[pts.length - 1] = V(...o.ends[i]);
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const segs = clamp(Math.ceil(curve.getLength() / 2.5), 8, k.low ? 24 : 90);
    const tube = new THREE.TubeGeometry(curve, segs, r, k.low ? 4 : 6, false), c = new THREE.Color(WIRE[colors[i]] ?? colors[i]);
    const rgb = new Float32Array(tube.attributes.position.count * 3);
    for (let j = 0; j < rgb.length; j += 3) { rgb[j] = c.r; rgb[j + 1] = c.g; rgb[j + 2] = c.b; }
    tube.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    k.add(parent, tube, MAT.wire(), I4(), true);
  }
}

// Female crimp housing lying flat (n contacts, pitch p). Local frame: openings face +Z at z = 0, the body
// runs back to z = −len, contacts at x = (i − (n−1)/2)·p, y = h/2. Returns the contact points (local).
export function femaleHousing(k, parent, m, n, p = 2.54, o = {}) {
  const len = o.len ?? 14, h = o.h ?? p, w = n * p, col = o.color ?? 0x1d1e21;
  const mat = MAT.plastic(col, 0.5);
  k.add(parent, rbox(w, h, len, 0.25), mat, mul(m, T(0, 0, -len / 2)));
  const out = [];
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * p;
    k.add(parent, box(p * 0.42, p * 0.42, 0.3), MAT.hole(), mul(m, T(x, h / 2, 0.06)));
    if (o.latch !== false) k.add(parent, box(p * 0.5, 0.3, len * 0.35), MAT.plastic(col, 0.62), mul(m, T(x, h + 0.12, -len * 0.55)));
    out.push([x, h / 2, 0]);
  }
  return out;
}

// Small header strip PCB (the kit's own pins). Pins run along local +X (groups separated by one pitch), male
// headers stand up, the wire attach point is the pin tip. `groups` = [{ name, pins: [{ id, label }] }].
export function pinStrip(k, parent, m, groups, o = {}) {
  const pitch = 2.54, slots = [];
  let x = 0;
  for (const g of groups) {
    for (const p of g.pins) { slots.push({ ...p, x, group: g }); x += pitch; }
    x += pitch;
  }
  const span = x - 2 * pitch;
  for (const s of slots) s.x -= span / 2;
  const w = span + 7, d = o.depth ?? 12, t = 1.6, px = 12;
  const key = 'strip:' + groups.map(g => `${g.name}=${g.pins.map(p => p.label).join(',')}`).join('|');
  // silkscreen: a frame and name over each group, a short label under each pin
  const face = texMat(key, Math.round(w * px), Math.round(d * px), (c, cw, ch) => {
    const X = v => (v + w / 2) * px;
    c.fillStyle = SOLDER.black; c.fillRect(0, 0, cw, ch);
    c.strokeStyle = 'rgba(236,235,226,0.8)'; c.lineWidth = 1.5;
    for (const g of groups) {
      const xs = slots.filter(q => q.group === g).map(q => q.x);
      const a = X(Math.min(...xs) - 1.45), b = X(Math.max(...xs) + 1.45);
      c.strokeRect(a, ch * 0.32, b - a, ch * 0.36);
      if (g.name) txt(c, g.name, (a + b) / 2, ch * 0.16, Math.min(ch * 0.2, (b - a) * 1.7 / g.name.length), '#ecebe3', { weight: 700 });
    }
    for (const q of slots) {
      // as big as fits: a label never runs into its neighbour's (two-letter ones like 'LA', 'RB' did)
      let size = Math.min(ch * 0.18, pitch * px * 1.55 / Math.max(1, q.label.length));
      c.font = `700 ${size}px ${FONT}`;
      const wide = c.measureText(q.label).width, room = pitch * px * 0.9;
      if (wide > room) size *= room / wide;
      txt(c, q.label, X(q.x), ch * 0.85, size, '#ecebe3', { weight: 700 });
    }
  }, { pcb: true });
  k.add(parent, rbox(w, t, d, 0.3), MAT.pcb('black'), m);
  if (face) k.add(parent, planeUp(w - 0.4, d - 0.4), face, mul(m, T(0, t + 0.02, 0)));
  for (const s of [-1, 1]) screw(k, parent, mul(m, T(s * (w / 2 - 2), t, 0)), 2);
  for (const g of groups) {
    const xs = slots.filter(q => q.group === g).map(q => q.x);
    k.add(parent, rbox(xs.length * pitch, 2.5, pitch, 0.2), MAT.black(), mul(m, T((xs[0] + xs[xs.length - 1]) / 2, t, 0)));
  }
  const pinGeo = G('hdrpin', () => new THREE.BoxGeometry(0.64, 9.1, 0.64).translate(0, 3.95, 0));
  for (const s of slots) {
    k.add(parent, pinGeo, MAT.gold(), mul(m, T(s.x, t, 0)));
    k.pin(s.id, parent, [s.x, t + 8.5, 0], [0, 1, 0], m);
  }
  return { width: w, depth: d, x: Object.fromEntries(slots.map(q => [q.id, q.x])) };
}

// One strip group per manifest header on `side`, with short silkscreen labels.
export function headerGroups(def, side, names = []) {
  return (def.headers || []).filter(h => h.side === side).map((h, i) => ({
    name: names[i] || '',
    pins: h.pins.map(id => ({ id, label: shortPin(def.pinMap[id]?.label || id) })),
  }));
}
const SHORT = [
  [/^(BASE|SHOULDER|ELBOW|WRIST|ROLL|GRIP|PAN|TILT) GND$/, '−'], [/^(BASE|SHOULDER|ELBOW|WRIST|ROLL|GRIP|PAN|TILT) V\+$/, '+'],
  [/^(BASE|SHOULDER|ELBOW|WRIST|ROLL|GRIP|PAN|TILT) signal$/, 'S'],
  [/^Left motor /, 'L'], [/^Right motor /, 'R'], [/^Front-left /, 'FL'], [/^Rear-left /, 'RL'], [/^Front-right /, 'FR'], [/^Rear-right /, 'RR'],
  [/^Line (left|centre|right)$/, w => w[5].toUpperCase()], [/^(Sonar|Line sensors|IMU|Motor|Min switch|Max switch) /, ''],
  [/^(Left|Right) encoder ([AB])$/, w => w[0] + w.at(-1)], [/^Encoder (GND|VCC)\b.*$/, w => w.slice(8, 11)],
];
function shortPin(label) {
  for (const [re, to] of SHORT) if (re.test(label)) return typeof to === 'function' ? to(label) : label.replace(re, to);
  return label;
}

// A round tube along a quadratic Bézier a → c → b whose buffers are made once: set() rewrites the vertex positions
// and normals in place (no new geometry, no garbage), so a cable that follows a moving joint costs only the upload.
// Same vertex layout, uvs and index as THREE.TubeGeometry(curve, segs, r, radial): rings evenly spaced along the
// length, normals carried along the curve without twisting.
const ARC = 4;                                         // length-table samples per ring
export function liveTube(segs, radial, r) {
  const geo = new THREE.TubeGeometry(new THREE.LineCurve3(V(0, 0, 0), V(0, 0, -1)), segs, r, radial, false);
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  pos.setUsage(THREE.DynamicDrawUsage); nor.setUsage(THREE.DynamicDrawUsage);
  const cs = new Float32Array(radial + 1), sn = new Float32Array(radial + 1);
  for (let j = 0; j <= radial; j++) { const v = (j / radial) * TAU; sn[j] = Math.sin(v); cs[j] = -Math.cos(v); }
  const n = segs * ARC, len = new Float64Array(n + 1);
  const P = V(), Q = V(), Tn = V(), N = V(), Bn = V();
  const box = (geo.boundingBox = new THREE.Box3()), sphere = (geo.boundingSphere = new THREE.Sphere());
  const at = (t, a, c, b, out) => { const u = 1 - t; return out.set(u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y, u * u * a.z + 2 * u * t * c.z + t * t * b.z); };
  // a unit normal to Tn, toward the axis in which Tn is smallest (as three's Frenet frames start)
  const firstNormal = () => {
    const x = Math.abs(Tn.x), y = Math.abs(Tn.y), z = Math.abs(Tn.z);
    N.set(x <= y && x <= z ? 1 : 0, y < x && y <= z ? 1 : 0, z < x && z < y ? 1 : 0);
    N.addScaledVector(Tn, -N.dot(Tn)).normalize();
  };
  return {
    geo,
    set(a, c, b) {
      // arc-length table, so the rings are evenly spaced like TubeGeometry's getPointAt()
      at(0, a, c, b, Q); len[0] = 0;
      for (let i = 1; i <= n; i++) { at(i / n, a, c, b, P); len[i] = len[i - 1] + P.distanceTo(Q); Q.copy(P); }
      const L = len[n], pa = pos.array, na = nor.array;
      let k = 0;
      for (let i = 0; i <= segs; i++) {
        const want = (i / segs) * L;
        while (k < n - 1 && len[k + 1] < want) k++;
        const span = len[k + 1] - len[k], t = (k + (span > 1e-9 ? (want - len[k]) / span : 0)) / n, u = 1 - t;
        at(t, a, c, b, P);
        Tn.set(2 * u * (c.x - a.x) + 2 * t * (b.x - c.x), 2 * u * (c.y - a.y) + 2 * t * (b.y - c.y), 2 * u * (c.z - a.z) + 2 * t * (b.z - c.z));
        if (Tn.lengthSq() < 1e-12) Tn.subVectors(b, a);
        if (Tn.lengthSq() < 1e-12) Tn.set(0, 0, -1);
        Tn.normalize();
        if (i === 0) firstNormal();
        else {
          N.addScaledVector(Tn, -N.dot(Tn));             // carry the last normal along (no twist)
          if (N.lengthSq() < 1e-10) firstNormal(); else N.normalize();
        }
        Bn.crossVectors(Tn, N);
        for (let j = 0, o = i * (radial + 1) * 3; j <= radial; j++, o += 3) {
          const x = cs[j] * N.x + sn[j] * Bn.x, y = cs[j] * N.y + sn[j] * Bn.y, z = cs[j] * N.z + sn[j] * Bn.z;
          na[o] = x; na[o + 1] = y; na[o + 2] = z;
          pa[o] = P.x + r * x; pa[o + 1] = P.y + r * y; pa[o + 2] = P.z + r * z;
        }
      }
      pos.needsUpdate = true; nor.needsUpdate = true;
      // bounds without walking every vertex (that loop boxed its numbers: ~50 kB/s of garbage with the 6-DOF arm
      // moving): the curve never leaves the triangle a, c, b and the tube stays within r of the curve
      box.makeEmpty(); box.expandByPoint(a); box.expandByPoint(c); box.expandByPoint(b); box.expandByScalar(r + 1e-3);
      box.getBoundingSphere(sphere);
    },
  };
}

// A slack cable sleeve across a joint: from anchor A (fixed in `frame`, frame coords) to anchor B (fixed in
// `child`, child coords), reshaped only when the joint has moved, in place (liveTube: nothing is allocated per
// frame). 'bend' bulges to the outside of the bend between two links and passes the joint axis when they are in
// line; 'around' sags on the anchors' side.
export function serviceLoop(k, frame, child, A, B, pivot, axis, r, mode = 'bend') {
  const tube = liveTube(k.low ? 10 : 22, k.low ? 5 : 8, r);
  const mesh = new THREE.Mesh(tube.geo, MAT.plastic(0x1f2023, 0.72));
  mesh.castShadow = true; mesh.receiveShadow = true;
  frame.add(mesh);
  const a = V(...A), b = V(...B), P = V(...pivot), ax = V(...axis).normalize();
  const Bp = V(), pa = V(), pb = V(), mid = V(), ctrl = V();
  let last = null;
  k.disposers.push(() => tube.geo.dispose());
  return angle => {
    if (last !== null && Math.abs(angle - last) < 0.003) return false;
    last = angle;
    child.updateMatrix();
    Bp.copy(b).applyMatrix4(child.matrix);
    pa.copy(a).sub(P); pb.copy(Bp).sub(P);
    const along = (pa.dot(ax) + pb.dot(ax)) / 2;
    pa.addScaledVector(ax, -pa.dot(ax)); pb.addScaledVector(ax, -pb.dot(ax));
    if (mode === 'bend') mid.copy(pa).add(pb).multiplyScalar(-0.4);
    else {
      const len = Math.max(pa.length(), pb.length()) * 1.1 + 4;
      mid.copy(pa).add(pb);
      if (mid.lengthSq() <= 1e-6) mid.copy(pa);
      mid.normalize().multiplyScalar(len);
    }
    // the curve passes C = P + mid + along·axis at its middle: control point 2C − (a + B)/2
    ctrl.copy(P).add(mid).addScaledVector(ax, along).multiplyScalar(2).addScaledVector(a, -0.5).addScaledVector(Bp, -0.5);
    tube.set(a, ctrl, Bp);
    return true;
  };
}
