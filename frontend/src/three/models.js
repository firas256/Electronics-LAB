// Three.js models of every breadboard part.
// World units: 1 = 0.1 inch (2.54 mm) = one hole pitch. Hole (gx, gy) → (gx, 0, gy); +Y is up.
// The breadboard top is y = 0, the mat under it is MAT_Y. Each view places itself from its comp.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PARTS, LEDS, FETS, DIODES, fmtC } from '../sim/parts.js';
import { WIRECOL, bright, elcapR, filamentRGB } from '../sim/look.js';
import {
  dynTex, glowTex, sootTex, resTex, inductorTex, diodeTex, tapeTex, elcapTex, ventTex, ceramicTex, ldrTex, plusTex,
  chipTex, to92Tex, to220Tex, relayTex, segFaceTex, flagTex, nineTex, aaTex, coinTex, psuPanelTex, drawPsuDisplay,
} from './textures.js';

export const MAT_Y = -3.4;
const BOARD_Z0 = -1.8, BOARD_Z1 = 18.8, HOLE_Y = -0.6, LEG_R = 0.085, TAU = Math.PI * 2;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
function rgba(s) {
  const m = String(s).match(/[\d.]+/g)?.map(Number) || [255, 255, 255, 1];
  return { color: srgb(m[0] / 255, m[1] / 255, m[2] / 255), a: m[3] ?? 1 };
}

// ---------- shared caches (never disposed by a view) ----------
const GC = new Map();
function G(key, make) { let g = GC.get(key); if (!g) { g = make(); g.userData.shared = true; GC.set(key, g); } return g; }
const MC = new Map();
function SM(key, make) { let m = MC.get(key); if (!m) { m = make(); m.userData.shared = true; MC.set(key, m); } return m; }
const std = p => new THREE.MeshStandardMaterial(p);
const M = {
  leg: () => SM('leg', () => std({ color: 0xd6d9de, metalness: 0.92, roughness: 0.3 })),
  steel: () => SM('steel', () => std({ color: 0xbfc3c9, metalness: 0.88, roughness: 0.36 })),
  dark: () => SM('dark', () => std({ color: 0x4a4e55, metalness: 0.75, roughness: 0.42 })),
  brass: () => SM('brass', () => std({ color: 0xcfa95c, metalness: 0.92, roughness: 0.3 })),
  rubber: () => SM('rubber', () => std({ color: 0x171719, metalness: 0, roughness: 0.92 })),
  white: () => SM('white', () => std({ color: 0xf2f2f2, metalness: 0, roughness: 0.5 })),
};

// rounded box, centred on x/z, bottom at y = 0
function rbox(w, h, d, r = 0.1, rc = 0.04) {
  return G(`rbox:${w}:${h}:${d}:${r}:${rc}`, () => {
    r = Math.min(r, w / 2 - 0.01, d / 2 - 0.01, h / 2 - 0.01);
    const iw = w - 2 * r, id = d - 2 * r, c = Math.max(0.001, Math.min(rc, iw / 2 - 0.001, id / 2 - 0.001));
    const s = new THREE.Shape();
    s.moveTo(-iw / 2 + c, -id / 2);
    s.lineTo(iw / 2 - c, -id / 2); s.quadraticCurveTo(iw / 2, -id / 2, iw / 2, -id / 2 + c);
    s.lineTo(iw / 2, id / 2 - c); s.quadraticCurveTo(iw / 2, id / 2, iw / 2 - c, id / 2);
    s.lineTo(-iw / 2 + c, id / 2); s.quadraticCurveTo(-iw / 2, id / 2, -iw / 2, id / 2 - c);
    s.lineTo(-iw / 2, -id / 2 + c); s.quadraticCurveTo(-iw / 2, -id / 2, -iw / 2 + c, -id / 2);
    const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, h - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 3, curveSegments: 4 });
    g.rotateX(-Math.PI / 2); g.translate(0, r, 0);
    return g;
  });
}
// lathe around +Y with v following the height (so band textures land where expected)
function lathe(pts, seg = 28) {
  const g = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(Math.max(0, p[0]), p[1])), seg);
  const pos = g.attributes.position, uv = g.attributes.uv;
  let y0 = Infinity, y1 = -Infinity;
  for (const p of pts) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  for (let i = 0; i < pos.count; i++) uv.setY(i, (pos.getY(i) - y0) / (y1 - y0 || 1));
  return g;
}
const cyl = (r1, r2, h, seg = 24) => G(`cyl:${r1}:${r2}:${h}:${seg}`, () => new THREE.CylinderGeometry(r1, r2, h, seg));
const cylZ = (r, h, seg = 24) => G(`cylz:${r}:${h}:${seg}`, () => new THREE.CylinderGeometry(r, r, h, seg).rotateX(Math.PI / 2));
const box = (w, h, d) => G(`box:${w}:${h}:${d}`, () => new THREE.BoxGeometry(w, h, d));
const planeUp = (w, d) => G(`pu:${w}:${d}`, () => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2));
const planeZ = (w, h) => G(`pz:${w}:${h}`, () => new THREE.PlaneGeometry(w, h));

// path through points with rounded corners
function polyPath(pts, cr) {
  const P = [];
  for (const p of pts) if (!P.length || P[P.length - 1].distanceToSquared(p) > 1e-8) P.push(p.clone());
  const path = new THREE.CurvePath();
  if (P.length < 2) { const a = P[0] || V(0, 0, 0); path.add(new THREE.LineCurve3(a, a.clone().add(V(0, 1e-3, 0)))); return path; }
  let cur = P[0];
  for (let i = 1; i < P.length - 1; i++) {
    const C = P[i], da = P[i - 1].clone().sub(C), db = P[i + 1].clone().sub(C);
    const r = Math.min(cr, da.length() / 2, db.length() / 2);
    const s = C.clone().add(da.normalize().multiplyScalar(r)), e = C.clone().add(db.normalize().multiplyScalar(r));
    if (cur.distanceToSquared(s) > 1e-10) path.add(new THREE.LineCurve3(cur, s));
    if (r > 1e-5) path.add(new THREE.QuadraticBezierCurve3(s, C.clone(), e));
    cur = e;
  }
  path.add(new THREE.LineCurve3(cur, P[P.length - 1]));
  return path;
}
// evenly spaced points along a polyline
function resample(pts, n) {
  const d = [0];
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const L = d[d.length - 1], out = [];
  if (!(L > 1e-6)) return [pts[0].clone(), pts[pts.length - 1].clone()];
  if (!n) n = clamp(Math.ceil(L * 3), 12, 40);
  let j = 1;
  for (let k = 0; k < n; k++) {
    const s = (L * k) / (n - 1);
    while (j < d.length - 1 && d[j] < s) j++;
    const t = (s - d[j - 1]) / (d[j] - d[j - 1] || 1);
    out.push(pts[j - 1].clone().lerp(pts[j], clamp(t, 0, 1)));
  }
  return out;
}
function noPick(o) { o.userData.noPick = true; o.raycast = () => {}; o.castShadow = false; o.receiveShadow = false; return o; }

// ---------- per-view context ----------
class Ctx {
  constructor(c) {
    this.c = c; this.def = PARTS[c.type];
    this.P = { ...(this.def?.props || {}), ...(c.props || {}) };
    this.root = new THREE.Group(); this.root.name = 'part:' + c.type;
    this.mats = []; this.geos = []; this.texs = []; this.body = []; this.ups = [];
    this.flow = null; this.paths = []; this.hot = false;
  }
  bm(p, Cls = THREE.MeshStandardMaterial) { const m = new Cls(p); m.userData.e0 = m.emissive ? m.emissive.clone() : null; this.mats.push(m); this.body.push(m); return m; }
  pm(p, Cls = THREE.MeshStandardMaterial) { const m = new Cls(p); this.mats.push(m); return m; }
  g(geo) { this.geos.push(geo); return geo; }
  mesh(geo, mat, parent = this.root, x = 0, y = 0, z = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
    parent.add(m); return m;
  }
  group(parent = this.root, x = 0, y = 0, z = 0) { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; }
  on(fn) { this.ups.push(fn); }
  decal(parent, tex, w, h, x, y, z, up = true, darken = true) {
    if (!tex) return null;
    const p = { map: tex, transparent: true, roughness: 0.6, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
    const m = this.mesh(up ? planeUp(w, h) : planeZ(w, h), darken ? this.bm(p) : this.pm(p), parent, x, y, z);
    m.castShadow = false;
    return m;
  }
  update(c, f = {}) {
    if (this.th === undefined) { try { this.th = this.def?.thermalOf?.({ ...c, props: this.P }) || null; } catch { this.th = null; } }
    const th = this.th, T = c.state?.T;
    const k = th && !c.burned && T > th.warn ? clamp((T - th.warn) / Math.max(1, th.burn - th.warn), 0, 1) : 0;
    if (k > 0.004) {
      for (const m of this.body) if (m.emissive) { m.emissive.setRGB(1, 0.15, 0.03); m.emissiveIntensity = 0.25 + k * 1.6; }
      this.hot = true;
    } else if (this.hot) {
      for (const m of this.body) if (m.emissive) { m.emissive.copy(m.userData.e0); m.emissiveIntensity = 1; }
      this.hot = false;
    }
    for (const u of this.ups) u(c, f);
  }
  dispose() {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    this.geos.length = this.mats.length = this.texs.length = 0;
  }
}

function tubeAlong(ctx, curve, r, radial = 8, perUnit = 14, cap = 64) {
  const len = curve.getLength();
  return ctx.g(new THREE.TubeGeometry(curve, clamp(Math.ceil(len * perUnit), 6, cap), r, radial, false));
}
function leg(ctx, pts, parent = ctx.root, r = LEG_R, cr = 0.18, mat) {
  return ctx.mesh(tubeAlong(ctx, polyPath(pts, cr), r, 6, 16), mat || M.leg(), parent);
}
// two radial leads from the body (at ±spread, height yTop) down into the holes at ±L/2
function radialLegs(ctx, L, yTop, spread, parent = ctx.root, r = LEG_R) {
  for (const s of [-1, 1]) {
    const hx = (s * L) / 2, sx = s * spread;
    if (Math.abs(hx - sx) < 0.04) leg(ctx, [V(sx, yTop, 0), V(sx, HOLE_Y, 0)], parent, r);
    else if (yTop < 0.75) leg(ctx, [V(sx, yTop, 0), V(sx, Math.min(yTop, 0.2), 0), V(hx, 0.05, 0), V(hx, HOLE_Y, 0)], parent, r, 0.1);
    else { const yb = clamp(yTop - 0.35, 0.45, 0.95); leg(ctx, [V(sx, yTop, 0), V(sx, yb, 0), V(hx, 0.22, 0), V(hx, HOLE_Y, 0)], parent, r); }
  }
}
// additive glow: a sprite at the light source and a pool of light on the board
function halo(ctx, parent, x, y, z) {
  const mat = ctx.pm({ map: glowTex(), color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }, THREE.SpriteMaterial);
  const s = new THREE.Sprite(mat);
  s.position.set(x, y, z); s.renderOrder = 5; s.visible = false; noPick(s); parent.add(s);
  return s;
}
function pool(ctx, parent, x, z) {
  const mat = ctx.pm({ map: glowTex(), color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }, THREE.MeshBasicMaterial);
  const m = new THREE.Mesh(planeUp(1, 1), mat);
  m.position.set(x, 0.03, z); m.renderOrder = 4; m.visible = false; noPick(m); parent.add(m);
  return m;
}
function setHalo(s, a, size, color) {
  s.visible = a > 0.004; s.material.opacity = clamp(a, 0, 1);
  if (color) s.material.color.copy(color);
  s.scale.set(size, size, 1);
}
function setPool(m, a, size, color) {
  m.visible = a > 0.004; m.material.opacity = clamp(a, 0, 1);
  if (color) m.material.color.copy(color);
  m.scale.set(size, 1, size);
}
function charr(ctx) {
  for (const m of ctx.body) {
    if (m.userData.keepGlass) { m.color.setRGB(0.12, 0.1, 0.09); m.opacity = 0.55; continue; }
    m.color.multiplyScalar(0.16);
    if ('roughness' in m) m.roughness = 1;
    if ('metalness' in m) m.metalness *= 0.3;
    if (m.transparent && m.opacity < 0.9) m.opacity = 0.95;
    if (m.emissive) { m.emissive.setRGB(0, 0, 0); m.userData.e0 = m.emissive.clone(); }
  }
}
function soot(ctx, x, z, size) {
  const mat = SM('soot', () => new THREE.MeshBasicMaterial({ map: sootTex(), color: 0xffffff, transparent: true, depthWrite: false, opacity: 0.9 }));
  const m = new THREE.Mesh(planeUp(size, size), mat);
  m.position.set(x, 0.02, z); m.renderOrder = 3; noPick(m); ctx.root.add(m);
}

// ======================================================================
// Two-terminal parts: local frame has pins[0] at (−L/2, 0, 0) and pins[1] at (+L/2, 0, 0)
// ======================================================================
function axialProfile(len, rad, kind) {
  const N = 40, pts = [[0, -len / 2]], h = len / 2;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1), y = -h + len * t, e = Math.min(t, 1 - t) * len;
    const capLen = kind === 'glass' ? 0.26 : kind === 'bone' ? 0.24 : 0.15;
    let s = e < capLen ? Math.sqrt(Math.max(0, 1 - (1 - e / capLen) ** 2)) : 1;
    if (kind === 'bone') s *= 1 - 0.09 * smooth(0.32, 0.68, e);
    pts.push([Math.max(0.09, rad * s), y]);
  }
  pts.push([0, h]);
  return pts;
}
function axial(ctx, L, o) {
  const geo = G(`ax:${o.len}:${o.rad}:${o.prof}`, () => lathe(axialProfile(o.len, o.rad, o.prof), 26));
  const lr = o.legR || LEG_R;
  if (L >= Math.max(o.len + 0.5, 2)) {           // lies flat, raised a little above the board
    const hy = 0.5 + o.rad, e = o.len / 2 - 0.12;
    const b = ctx.mesh(geo, o.mat, ctx.root, 0, hy, 0);
    b.rotation.z = -Math.PI / 2;
    leg(ctx, [V(-e, hy, 0), V(-L / 2, hy, 0), V(-L / 2, HOLE_Y, 0)], ctx.root, lr, 0.22);
    leg(ctx, [V(e, hy, 0), V(L / 2, hy, 0), V(L / 2, HOLE_Y, 0)], ctx.root, lr, 0.22);
    ctx.flow = [V(-L / 2, 0, 0), V(-L / 2, hy, 0), V(L / 2, hy, 0), V(L / 2, 0, 0)];
  } else {                                        // too short a span: stands up hairpin-style over pins[0]
    const y0 = 0.45, top = y0 + o.len;
    ctx.mesh(geo, o.mat, ctx.root, -L / 2, y0 + o.len / 2, 0);
    leg(ctx, [V(-L / 2, y0 + 0.15, 0), V(-L / 2, HOLE_Y, 0)], ctx.root, lr);
    leg(ctx, [V(-L / 2, top - 0.15, 0), V(-L / 2, top + 0.55, 0), V(L / 2, top + 0.55, 0), V(L / 2, HOLE_Y, 0)], ctx.root, lr, 0.34);
    ctx.flow = [V(-L / 2, 0, 0), V(-L / 2, top + 0.55, 0), V(L / 2, top + 0.55, 0), V(L / 2, 0, 0)];
  }
}

const ledLensGeo = () => G('ledLens', () => {
  const p = [[0, 0.34], [1.0, 0.34], [1.0, 2.4]];
  for (let i = 1; i <= 12; i++) { const a = (i / 12) * Math.PI / 2; p.push([Math.cos(a) * 1.0, 2.4 + Math.sin(a) * 1.0]); }
  return lathe(p, 36);
});
const ledFlangeGeo = () => G('ledFlange', () => {
  const R = 1.16, a0 = Math.acos(1.0 / R), s = new THREE.Shape();
  s.moveTo(Math.cos(a0) * R, Math.sin(a0) * R);
  s.absarc(0, 0, R, a0, TAU - a0, false);
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: 0.36, bevelEnabled: false, curveSegments: 30 }).rotateX(-Math.PI / 2);
});
// LED internals: anode post and cathode anvil
function ledInternals(ctx, g) {
  ctx.mesh(box(0.2, 1.1, 0.1), M.dark(), g, -0.33, 1.45, 0);
  const a = ctx.mesh(box(0.62, 0.85, 0.12), M.dark(), g, 0.3, 1.55, 0);
  a.rotation.z = 0.15;
}

const TWO = {
  wire(ctx, L) {
    const col = WIRECOL[ctx.P.color] || ctx.P.color || WIRECOL.red;
    const mat = SM('wire:' + col, () => new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.42, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.32 }));
    const H = clamp(0.55 + L * 0.075, 0.75, 2.1), y0 = 0.34;
    const curve = new THREE.CubicBezierCurve3(V(-L / 2, y0, 0), V(-L / 2, y0 + H * 1.33, 0), V(L / 2, y0 + H * 1.33, 0), V(L / 2, y0, 0));
    ctx.mesh(ctx.g(new THREE.TubeGeometry(curve, Math.min(110, Math.ceil(22 + L * 3)), 0.2, 10, false)), mat);
    for (const s of [-1, 1]) {
      ctx.mesh(cyl(0.2, 0.2, 0.08, 10), mat, ctx.root, (s * L) / 2, y0 - 0.03, 0);
      ctx.mesh(cyl(0.075, 0.075, y0 - HOLE_Y, 8), M.leg(), ctx.root, (s * L) / 2, (y0 + HOLE_Y) / 2, 0);
    }
    ctx.flow = [V(-L / 2, 0, 0), ...curve.getPoints(30), V(L / 2, 0, 0)];
  },
  resistor(ctx, L) {
    axial(ctx, L, { len: 2.48, rad: 0.47, prof: 'bone', mat: ctx.bm({ color: 0xffffff, map: resTex(ctx.P.R), roughness: 0.55 }) });
  },
  mystery(ctx, L) {
    axial(ctx, L, { len: 2.6, rad: 0.53, prof: 'epoxy', mat: ctx.bm({ color: 0xffffff, map: tapeTex(), roughness: 0.88 }) });
  },
  diode(ctx, L) {
    const d = DIODES[ctx.P.model] || DIODES['1N4148'], glass = d.look === 'glass';
    if (glass) {
      const mat = ctx.bm({ color: 0xffffff, map: diodeTex(/Zener/.test(ctx.P.model) ? 'zener' : 'glass'), roughness: 0.1, metalness: 0, transparent: true, opacity: 0.86 });
      axial(ctx, L, { len: 1.6, rad: 0.36, prof: 'glass', mat });
    } else {
      const mat = ctx.bm({ color: 0xffffff, map: diodeTex(ctx.P.model === '1N5819' ? 'schottky' : 'black'), roughness: 0.5 });
      axial(ctx, L, { len: 2.05, rad: 0.53, prof: 'epoxy', mat, legR: 0.1 });
    }
  },
  inductor(ctx, L) {
    axial(ctx, L, { len: 2.9, rad: 0.58, prof: 'bone', mat: ctx.bm({ color: 0xffffff, map: inductorTex(ctx.P.L), roughness: 0.45 }) });
  },
  led(ctx, L) {
    const col = LEDS[ctx.P.color] || LEDS.red, lc = rgba(col.lens), glow = srgb(col.glow[0] / 255, col.glow[1] / 255, col.glow[2] / 255);
    const hb = L > 1.5 ? 1.5 : 1.0, g = ctx.group(ctx.root, 0, hb, 0);
    const lens = ctx.bm({ color: lc.color, transparent: true, opacity: lc.a * 0.95, roughness: 0.16, metalness: 0, emissive: glow, emissiveIntensity: 0 });
    lens.envMapIntensity = 0.5;
    ctx.mesh(ledFlangeGeo(), lens, g);
    ctx.mesh(ledLensGeo(), lens, g);
    ledInternals(ctx, g);
    for (const s of [-1, 1]) {
      const hx = (s * L) / 2, sx = s * 0.5, top = hb + 1.3;
      if (Math.abs(hx - sx) < 0.04) leg(ctx, [V(sx, top, 0), V(sx, HOLE_Y, 0)]);
      else leg(ctx, [V(sx, top, 0), V(sx, hb - 0.4, 0), V(hx, 0.3, 0), V(hx, HOLE_Y, 0)]);
    }
    const h = halo(ctx, ctx.root, 0, hb + 2.5, 0), pl = pool(ctx, ctx.root, 0, 0);
    ctx.flow = [V(-L / 2, 0, 0), V(-0.5, hb, 0), V(-0.5, hb + 1.5, 0), V(0.5, hb + 1.5, 0), V(0.5, hb, 0), V(L / 2, 0, 0)];
    ctx.on(c => {
      const b = c.burned ? 0 : bright(c._ai || 0);
      lens.emissive.copy(glow); lens.emissiveIntensity = b * 0.55;
      if (!c.burned) lens.opacity = Math.min(1, lc.a * 0.95 + b * 0.12);
      setHalo(h, Math.min(0.36, b * 0.34), 2.6 + b * 3.8, glow);
      setPool(pl, b * 0.24, 3 + b * 5, glow);
    });
  },
  ceramic(ctx, L) {
    const C = ctx.P.C, r = C <= 10e-9 ? 0.9 : C <= 220e-9 ? 1.05 : 1.3, base = 1.0, cy = base + r * 0.95;
    const geo = G('cer:' + r, () => new THREE.SphereGeometry(r, 28, 18).scale(1, 0.95, 0.34));
    ctx.mesh(geo, ctx.bm({ color: 0xd2873a, roughness: 0.36, metalness: 0 }), ctx.root, 0, cy, 0);
    const tex = ceramicTex(C);
    ctx.decal(ctx.root, tex, r * 1.2, r * 0.6, 0, cy, r * 0.34 + 0.012, false);
    const back = ctx.decal(ctx.root, tex, r * 1.2, r * 0.6, 0, cy, -(r * 0.34 + 0.012), false);
    if (back) back.rotation.y = Math.PI;
    radialLegs(ctx, L, cy - r * 0.55, 0.45);
    ctx.flow = [V(-L / 2, 0, 0), V(-0.45, base, 0), V(-0.45, cy, 0), V(0.45, cy, 0), V(0.45, base, 0), V(L / 2, 0, 0)];
  },
  elcap(ctx, L) {
    const C = ctx.P.C, Vr = ctx.P.Vr ?? 16, R = elcapR(C);
    const H = R < 1.1 ? 4.3 : R < 1.4 ? 4.4 : R < 1.7 ? 4.6 : 5.0;
    const spread = R < 1.1 ? 0.4 : R < 1.4 ? 0.5 : R < 1.7 ? 0.69 : 0.98;
    const base = Math.abs(L / 2 - spread) < 0.12 ? 0.2 : 0.9, g = ctx.group(ctx.root, 0, base, 0);
    const sleeve = ctx.bm({ color: 0xffffff, map: elcapTex(C, Vr, fmtC(C)), roughness: 0.42 });
    ctx.mesh(G(`elcap:${R}:${H}`, () => lathe([[0, 0.06], [R * 0.9, 0.06], [R, 0.2], [R, H * 0.8], [R * 0.93, H * 0.83], [R * 0.93, H * 0.86], [R, H * 0.89], [R, H - 0.1], [R * 0.97, H - 0.02], [R * 0.9, H]], 40)), sleeve, g);
    if (ctx.c.burned) {
      const dome = ctx.mesh(G('elcapDome:' + R, () => new THREE.SphereGeometry(R * 0.9, 28, 10, 0, TAU, 0, Math.PI / 2).scale(1, 0.55, 1)), ctx.bm({ color: 0xc2c6cc, metalness: 0.7, roughness: 0.5 }), g, 0, H - 0.02, 0);
      dome.rotation.z = 0.08;
    } else {
      const top = SM('elcapTop', () => std({ color: 0xffffff, map: ventTex(), metalness: 0.85, roughness: 0.3 }));
      ctx.mesh(G('elcapTopG:' + R, () => new THREE.CircleGeometry(R * 0.9, 40).rotateX(-Math.PI / 2)), top, g, 0, H - 0.012, 0);
    }
    radialLegs(ctx, L, base + 0.3, spread);
    ctx.flow = [V(-L / 2, 0, 0), V(-spread, base, 0), V(-spread, base + H * 0.5, 0), V(spread, base + H * 0.5, 0), V(spread, base, 0), V(L / 2, 0, 0)];
  },
  ldr(ctx, L) {
    const base = 1.0, r = 1.0, h = 0.75;
    ctx.mesh(cyl(r, r, h, 36), ctx.bm({ color: 0xece6d6, roughness: 0.6 }), ctx.root, 0, base + h / 2, 0);
    const t = ldrTex();
    if (t) ctx.mesh(G('ldrTop', () => new THREE.CircleGeometry(r * 0.99, 36).rotateX(-Math.PI / 2)), ctx.bm({ color: 0xffffff, map: t, roughness: 0.25 }), ctx.root, 0, base + h + 0.004, 0);
    radialLegs(ctx, L, base + 0.1, 0.5);
    ctx.flow = [V(-L / 2, 0, 0), V(-0.5, base, 0), V(-0.5, base + h, 0), V(0.5, base + h, 0), V(0.5, base, 0), V(L / 2, 0, 0)];
  },
  ntc(ctx, L) {
    const cy = 1.9;
    ctx.mesh(G('ntcBead', () => new THREE.SphereGeometry(0.55, 24, 16).scale(1, 1.25, 0.85)), ctx.bm({ color: 0x23304f, roughness: 0.22 }), ctx.root, 0, cy, 0);
    radialLegs(ctx, L, cy - 0.3, 0.18, ctx.root, 0.07);
    ctx.flow = [V(-L / 2, 0, 0), V(-0.18, 1.2, 0), V(0, cy, 0), V(0.18, 1.2, 0), V(L / 2, 0, 0)];
  },
  lamp(ctx, L) {
    const holder = ctx.bm({ color: 0xe9e6de, roughness: 0.55 });
    ctx.mesh(G('lampHolder', () => lathe([[0, 0.5], [1.2, 0.5], [1.3, 0.62], [1.3, 1.8], [0.9, 1.8], [0.9, 1.6], [0, 1.6]], 32)), holder);
    ctx.mesh(G('lampScrew', () => { const p = [[0.86, 1.6]]; for (let i = 0; i < 9; i++) p.push([i % 2 ? 0.8 : 0.9, 1.75 + i * 0.13]); p.push([0.82, 2.95], [0.7, 3.0]); return lathe(p, 32); }), M.brass());
    const glass = ctx.bm({ color: 0xffffff, transparent: true, opacity: 0.2, roughness: 0.04, metalness: 0, depthWrite: false, emissive: 0x000000 });
    glass.userData.keepGlass = true;
    const gm = ctx.mesh(G('lampGlass', () => { const p = [[0.72, 2.95], [0.7, 3.25]]; for (let i = 0; i <= 14; i++) { const a = -0.95 + (i / 14) * (Math.PI / 2 + 0.95); p.push([Math.cos(a) * 1.55, 4.5 + Math.sin(a) * 1.55]); } return lathe(p, 36); }), glass);
    gm.castShadow = false; gm.renderOrder = 2;
    for (const s of [-1, 1]) leg(ctx, [V(s * 0.25, 2.9, 0), V(s * 0.45, 3.6, 0), V(s * 0.45, 4.45, 0)], ctx.root, 0.03, 0.1, M.dark());
    const fil = ctx.pm({ color: 0x4f4a44, metalness: 0.6, roughness: 0.4, emissive: 0x000000, emissiveIntensity: 0 });
    const fm = ctx.mesh(G('filament', () => {
      const pts = []; for (let i = 0; i <= 80; i++) { const t = i / 80, a = t * TAU * 7; pts.push(V(-0.45 + 0.9 * t, 4.45 + Math.sin(a) * 0.08, Math.cos(a) * 0.08)); }
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 160, 0.022, 5, false);
    }), fil);
    fm.castShadow = false;
    if (ctx.c.burned) fm.visible = false;
    radialLegs(ctx, L, 0.6, 0.5);
    const h = halo(ctx, ctx.root, 0, 4.5, 0), pl = pool(ctx, ctx.root, 0, 0), col = new THREE.Color();
    ctx.flow = [V(-L / 2, 0, 0), V(-0.5, 0.5, 0), V(-0.45, 4.45, 0), V(0.45, 4.45, 0), V(0.5, 0.5, 0), V(L / 2, 0, 0)];
    ctx.on(c => {
      const T = c.state?.Tf || 300, I = c.burned || T < 850 ? 0 : clamp((T - 850) / 1850, 0, 1.25) ** 2.4;
      const [r, g2, b] = filamentRGB(T);
      col.setRGB(r / 255, g2 / 255, b / 255, THREE.SRGBColorSpace);
      fil.emissive.copy(col); fil.emissiveIntensity = I > 0 ? 0.4 + I * 5 : 0;
      glass.emissive.copy(col); glass.emissiveIntensity = I * 0.35;
      setHalo(h, Math.min(0.5, I * 0.45), 2.5 + I * 4.5, col);
      setPool(pl, I * 0.22, 5 + I * 6, col);
    });
  },
  buzzer(ctx, L) {
    const vib = ctx.group(ctx.root);
    ctx.mesh(G('buzzer', () => lathe([[0, 0.2], [2.2, 0.2], [2.36, 0.34], [2.36, 3.6], [2.26, 3.84], [0.52, 3.84], [0.46, 3.6], [0, 3.6]], 44)), ctx.bm({ color: 0x151517, roughness: 0.62 }), vib);
    ctx.decal(vib, plusTex(), 0.9, 0.9, -1.4, 3.846, 0, true);
    radialLegs(ctx, L, 0.3, 1.5);
    ctx.flow = [V(-L / 2, 0, 0), V(-1.5, 0.3, 0), V(-1.0, 2.0, 0), V(1.0, 2.0, 0), V(1.5, 0.3, 0), V(L / 2, 0, 0)];
    ctx.on((c, f) => {
      const on = !c.burned && (c._ai || 0) > 4e-3 && f.dt > 0;
      vib.position.set(on ? (Math.random() - 0.5) * 0.035 : 0, 0, on ? (Math.random() - 0.5) * 0.035 : 0);
    });
  },
  piezo(ctx, L) {
    const R = 2.36, cy = 1.0 + R, vib = ctx.group(ctx.root, 0, cy, 0);
    ctx.mesh(cylZ(R, 0.1, 48), ctx.bm({ color: 0xcaa253, metalness: 0.9, roughness: 0.3 }), vib);
    ctx.mesh(cylZ(R * 0.7, 0.08, 44), ctx.bm({ color: 0xf0eee8, roughness: 0.7 }), vib, 0, 0, 0.08);
    ctx.mesh(cylZ(R * 0.62, 0.03, 44), ctx.bm({ color: 0xcfd3d8, metalness: 0.85, roughness: 0.3 }), vib, 0, 0, 0.13);
    for (const s of [-1, 1]) ctx.mesh(G('blob', () => new THREE.SphereGeometry(0.16, 12, 8)), M.steel(), vib, s * 0.5, -R * 0.82, 0.12);
    radialLegs(ctx, L, cy - R * 0.84, 0.5);
    ctx.flow = [V(-L / 2, 0, 0), V(-0.5, cy - R * 0.84, 0), V(0, cy, 0), V(0.5, cy - R * 0.84, 0), V(L / 2, 0, 0)];
    ctx.on((c, f) => {
      const on = !c.burned && (c.state?.freq || 0) > 20 && f.dt > 0;
      vib.position.z = on ? (Math.random() - 0.5) * 0.03 : 0;
    });
  },
};

function buildTwo(ctx) {
  const c = ctx.c, [a, b] = c.pins || [{ x: -0.5, y: 0 }, { x: 0.5, y: 0 }];
  const dx = b.x - a.x, dz = b.y - a.y, L = Math.hypot(dx, dz) || 1e-3;
  ctx.root.position.set((a.x + b.x) / 2, 0, (a.y + b.y) / 2);
  ctx.root.rotation.y = Math.atan2(-dz, dx);
  (TWO[c.type] || TWO.resistor)(ctx, L);
  if (!ctx.flow) ctx.flow = [V(-L / 2, 0, 0), V(-L / 2, 1, 0), V(L / 2, 1, 0), V(L / 2, 0, 0)];
  if (c.burned && c.type !== 'wire') soot(ctx, 0, 0, 3.2);
}

// ======================================================================
// Fixed-footprint parts: local pin k at (fp[k][0], 0, fp[k][1])
// ======================================================================
const dipLegGeo = () => G('dipLeg', () => {
  const sh = new THREE.BoxGeometry(0.5, 0.1, 0.34).translate(0, 0.67, -0.13);      // shoulder out of the body side
  const dn = new THREE.BoxGeometry(0.5, 0.62, 0.1).translate(0, 0.36, 0);          // wide part going down
  const pin = new THREE.BoxGeometry(0.18, 0.7, 0.1).translate(0, -0.27, 0);        // narrow pin into the hole
  return mergeGeometries([sh, dn, pin]);
});
function dip(ctx) {
  const def = ctx.def, n = def.dip, m = n / 2, len = m - 1 + 0.86, cx = (m - 1) / 2, label = def.label || def.name;
  ctx.mesh(rbox(len, 1.25, 2.45, 0.08, 0.02), ctx.bm({ color: 0x1c1d20, roughness: 0.62, metalness: 0.05 }), ctx.root, cx, 0.32, 1.5);
  ctx.decal(ctx.root, chipTex(label, n, len - 0.16), len - 0.16, 2.3, cx, 1.574, 1.5);
  for (const [x, z] of def.fp) {
    const l = ctx.mesh(dipLegGeo(), M.leg(), ctx.root, x, 0, z);
    if (z === 0) l.rotation.y = Math.PI;
  }
}
function to92(ctx, model) {
  const geo = G('to92', () => {
    const s = new THREE.Shape(), a1 = Math.atan2(-0.55, 0.775);
    s.moveTo(-0.775, -0.4); s.lineTo(0.775, -0.4); s.absarc(0, 0.15, 0.95, a1, Math.PI - a1, false); s.closePath();
    return new THREE.ExtrudeGeometry(s, { depth: 1.9, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 2, curveSegments: 28 }).rotateX(-Math.PI / 2);
  });
  ctx.mesh(geo, ctx.bm({ color: 0x18191b, roughness: 0.55 }), ctx.root, 1, 1.1, 0);
  ctx.decal(ctx.root, to92Tex(model), 1.4, 1.1, 1, 2.15, 0.462, false);
  [[0.5, 0], [1, 1], [1.5, 2]].forEach(([xb, xp]) => leg(ctx, [V(xb, 1.2, -0.12), V(xb, 0.8, -0.12), V(xp, 0.35, 0), V(xp, HOLE_Y, 0)], ctx.root, 0.075, 0.14));
}
function to220(ctx, a, b) {
  ctx.mesh(rbox(3.94, 3.6, 1.26, 0.06, 0.02), ctx.bm({ color: 0x18191b, roughness: 0.5 }), ctx.root, 1, 1.3, 0.18);
  const tab = G('to220tab', () => {
    const s = new THREE.Shape();
    s.moveTo(-1.97, 0); s.lineTo(1.97, 0); s.lineTo(1.97, 6.3); s.lineTo(-1.97, 6.3); s.closePath();
    const hole = new THREE.Path(); hole.absarc(0, 5.0, 0.72, 0, TAU, true); s.holes.push(hole);
    return new THREE.ExtrudeGeometry(s, { depth: 0.5, bevelEnabled: false, curveSegments: 28 });
  });
  ctx.mesh(tab, ctx.bm({ color: 0xc9cdd2, metalness: 0.9, roughness: 0.3 }), ctx.root, 1, 1.3, -0.95);
  ctx.decal(ctx.root, to220Tex(a, b), 3.4, 2.4, 1, 3.15, 0.818, false);
  for (const xp of [0, 1, 2]) {
    ctx.mesh(box(0.38, 0.5, 0.12), M.leg(), ctx.root, xp, 1.1, 0.15);
    leg(ctx, [V(xp, 1.0, 0.15), V(xp, 0.55, 0.15), V(xp, 0.25, 0), V(xp, HOLE_Y, 0)], ctx.root, 0.07, 0.12);
  }
}
const SEG = (() => {
  const x0 = 0.85, x1 = 3.05, z0 = 1.0, zm = 3.0, z1 = 5.0, t = 0.42, sl = 0.12;
  const sk = ([x, z]) => [x + sl * (zm - z), z];
  const H = (xa, xb, z) => [[xa + t / 2, z], [xa + t, z - t / 2], [xb - t, z - t / 2], [xb - t / 2, z], [xb - t, z + t / 2], [xa + t, z + t / 2]].map(sk);
  const Vt = (x, za, zb) => [[x, za + t / 2], [x + t / 2, za + t], [x + t / 2, zb - t], [x, zb - t / 2], [x - t / 2, zb - t], [x - t / 2, za + t]].map(sk);
  return { A: H(x0, x1, z0), G: H(x0, x1, zm), D: H(x0, x1, z1), F: Vt(x0, z0, zm), B: Vt(x1, z0, zm), E: Vt(x0, zm, z1), C: Vt(x1, zm, z1), DP: 'dp' };
})();
function segGeo(k) {
  return G('seg:' + k, () => {
    const s = new THREE.Shape();
    if (SEG[k] === 'dp') s.absarc(3.62, -5.05, 0.22, 0, TAU, false);
    else SEG[k].forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
    return new THREE.ShapeGeometry(s, 12).rotateX(-Math.PI / 2);
  });
}

const FIX = {
  rgbled(ctx) {
    const hb = 1.4, g = ctx.group(ctx.root, 1.5, hb, 0);
    const lens = ctx.bm({ color: 0xeef0f3, transparent: true, opacity: 0.9, roughness: 0.38, metalness: 0, emissive: 0x000000, emissiveIntensity: 0 });
    const fl = ctx.mesh(ledFlangeGeo(), lens, g); fl.rotation.y = Math.PI;
    ctx.mesh(ledLensGeo(), lens, g);
    ctx.mesh(box(0.9, 0.12, 0.5), M.dark(), g, 0, 1.25, 0);
    [-0.6, -0.2, 0.2, 0.6].forEach((o, i) => leg(ctx, [V(1.5 + o, hb + 1.2, 0), V(1.5 + o, hb - 0.3, 0), V(i, 0.3, 0), V(i, HOLE_Y, 0)], ctx.root, 0.08, 0.15));
    const h = halo(ctx, ctx.root, 1.5, hb + 2.5, 0), pl = pool(ctx, ctx.root, 1.5, 0), col = new THREE.Color();
    ctx.on(c => {
      const off = c.burned;
      const r = off ? 0 : Math.min(1, bright(c._r || 0)), gg = off ? 0 : Math.min(1, bright(c._g || 0)) * 0.9, b = off ? 0 : Math.min(1, bright(c._b || 0));
      const mx = Math.max(r, gg, b);
      if (mx > 0) col.setRGB(r / mx, gg / mx, b / mx, THREE.SRGBColorSpace); else col.setRGB(0, 0, 0);
      lens.emissive.copy(col); lens.emissiveIntensity = mx * 0.55;
      setHalo(h, Math.min(0.36, mx * 0.34), 2.6 + mx * 3.8, col);
      setPool(pl, mx * 0.24, 3 + mx * 5, col);
    });
  },
  pot(ctx) {
    ctx.mesh(rbox(3.7, 2.2, 3.5, 0.1, 0.05), ctx.bm({ color: 0x26406a, roughness: 0.55 }), ctx.root, 1, 0.3, -1.95);
    ctx.mesh(rbox(3.4, 0.12, 3.2, 0.03, 0.05), M.steel(), ctx.root, 1, 2.48, -1.95);
    ctx.mesh(cyl(0.75, 0.75, 0.5, 28), M.steel(), ctx.root, 1, 2.85, -1.95);
    const knob = ctx.group(ctx.root, 1, 3.05, -1.95);
    const k1 = ctx.mesh(G('potKnob', () => { const p = [[0, 0], [1.38, 0], [1.42, 0.15], [1.3, 0.25], [1.22, 1.0], [1.12, 1.12], [0, 1.12]]; return lathe(p, 40); }), ctx.bm({ color: 0x232529, roughness: 0.5 }), knob);
    const k2 = ctx.mesh(box(0.16, 0.05, 0.95), M.white(), knob, 0, 1.13, -0.5);
    k1.userData.part = k2.userData.part = 'knob';
    for (const xp of [0, 1, 2]) leg(ctx, [V(xp, 0.75, -0.7), V(xp, 0.75, 0), V(xp, HOLE_Y, 0)], ctx.root, 0.1, 0.16);
    ctx.on(c => { knob.rotation.y = -((c.state?.pos ?? 0.5) - 0.5) * 1.5 * Math.PI; });
  },
  button(ctx) {
    const cx = 1, cz = 1.5;
    ctx.mesh(rbox(2.36, 0.9, 2.36, 0.06, 0.04), ctx.bm({ color: 0x1b1b1d, roughness: 0.6 }), ctx.root, cx, 0.15, cz);
    ctx.mesh(rbox(2.36, 0.1, 2.36, 0.03, 0.04), M.steel(), ctx.root, cx, 1.04, cz);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) ctx.mesh(cyl(0.13, 0.13, 0.05, 12), M.dark(), ctx.root, cx + sx * 0.85, 1.16, cz + sz * 0.85);
    const act = ctx.group(ctx.root, cx, 1.14, cz);
    const stem = ctx.mesh(cyl(0.62, 0.62, 0.45, 28), ctx.bm({ color: 0x2a2a2d, roughness: 0.5 }), act, 0, 0.22, 0);
    const cap = ctx.mesh(G('btnCap', () => lathe([[0, 0.42], [0.95, 0.42], [1.02, 0.5], [1.02, 0.84], [0.9, 1.0], [0, 1.03]], 36)), ctx.bm({ color: ctx.P.cap || '#d33a2c', roughness: 0.35 }), act);
    stem.userData.part = cap.userData.part = 'cap';
    for (const [x, z] of ctx.def.fp) leg(ctx, [V(x, 0.4, z === 0 ? 0.55 : 2.45), V(x, 0.4, z), V(x, HOLE_Y, z)], ctx.root, 0.09, 0.12);
    ctx.on(c => { act.position.y = 1.14 - (c.state?.pressed ? 0.24 : 0); });
  },
  slide(ctx) {
    ctx.mesh(rbox(3.4, 0.5, 1.4, 0.05, 0.04), ctx.bm({ color: 0x1b1b1d, roughness: 0.6 }), ctx.root, 1, 0.25, -0.9);
    ctx.mesh(rbox(3.4, 0.95, 1.4, 0.05, 0.04), ctx.bm({ color: 0xc8ccd2, metalness: 0.85, roughness: 0.35 }), ctx.root, 1, 0.75, -0.9);
    ctx.mesh(box(2.0, 0.02, 0.6), M.rubber(), ctx.root, 1, 1.705, -0.9);
    const act = ctx.mesh(rbox(0.55, 1.0, 0.55, 0.06, 0.04), ctx.bm({ color: 0x202022, roughness: 0.5 }), ctx.root, 1, 1.45, -0.9);
    act.userData.part = 'slider';
    for (const xp of [0, 1, 2]) leg(ctx, [V(xp, 0.4, -0.9), V(xp, 0.12, -0.9), V(xp, 0.12, 0), V(xp, HOLE_Y, 0)], ctx.root, 0.08, 0.1);
    ctx.on(c => { act.position.x = 1 + (c.state?.pos ? 0.5 : -0.5); });
  },
  relay(ctx) {
    ctx.mesh(rbox(5.8, 5.9, 5.2, 0.12, 0.05), ctx.bm({ color: 0x2b60b2, roughness: 0.42 }), ctx.root, 2, 0.2, 1.5);
    ctx.decal(ctx.root, relayTex(), 5.55, 4.95, 2, 6.104, 1.5);
    for (const [x, z] of ctx.def.fp) ctx.mesh(box(0.25, 0.95, 0.12), M.leg(), ctx.root, x, -0.2, z);
  },
  sevenseg(ctx) {
    ctx.mesh(rbox(5.1, 3.1, 5.4, 0.06, 0.02), ctx.bm({ color: 0x26272a, roughness: 0.6 }), ctx.root, 2, 0.2, 3);
    ctx.decal(ctx.root, segFaceTex(), 4.95, 5.25, 2, 3.302, 3);
    const off = new THREE.Color(0x5a4f4d), red = srgb(1, 0.16, 0.08), segs = {};
    for (const k of Object.keys(SEG)) {
      const m = ctx.pm({ color: off.clone(), roughness: 0.45, metalness: 0, emissive: red, emissiveIntensity: 0 });
      const sm = ctx.mesh(segGeo(k), m, ctx.root, 0.08, 3.31, 0.02);
      sm.castShadow = false;
      segs[k] = m;
    }
    for (const [x, z] of ctx.def.fp) leg(ctx, [V(x, 0.4, z === 0 ? 0.6 : 5.4), V(x, 0.2, z), V(x, HOLE_Y, z)], ctx.root, 0.085, 0.1);
    const h = halo(ctx, ctx.root, 2, 3.9, 3);
    ctx.on(c => {
      let mx = 0;
      for (const k in segs) {
        const b = c.burned ? 0 : Math.min(1.1, bright(c._sb?.[k] || 0));
        segs[k].emissiveIntensity = b * 0.75;
        segs[k].color.copy(off).lerp(red, Math.min(1, b));
        mx = Math.max(mx, b);
      }
      setHalo(h, mx * 0.3, 7, red);
    });
  },
  testpoint(ctx) {
    const tag = String(ctx.c.tag || ctx.c.label || 'TP');
    ctx.mesh(cyl(0.08, 0.08, 1.7, 8), M.leg(), ctx.root, 0, 0.25, 0);
    ctx.mesh(cyl(0.38, 0.44, 0.7, 20), ctx.bm({ color: 0xff8a1f, roughness: 0.45 }), ctx.root, 0, 0.5, 0);
    ctx.mesh(G('tpLoop', () => new THREE.TorusGeometry(0.32, 0.06, 8, 24)), M.leg(), ctx.root, 0, 1.3, 0);
    const fl = ctx.group(ctx.root, 0, 2.55, 0);
    fl.rotation.y = (ctx.c.rot || 0) * Math.PI / 2;      // undo the part rotation so the tag always faces the viewer
    const t = flagTex(tag);
    if (t) { const m = ctx.mesh(planeZ(2.4, 0.9), ctx.pm({ map: t, transparent: true, side: THREE.DoubleSide, roughness: 0.6 }), fl); m.castShadow = false; }
    ctx.mesh(cyl(0.05, 0.05, 0.7, 6), M.dark(), ctx.root, 0, 1.95, 0);
  },
  generic(ctx) {
    const fp = ctx.def.fp || [[0, 0]];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of fp) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    ctx.mesh(rbox(x1 - x0 + 0.9, 1.2, z1 - z0 + 0.9, 0.08), ctx.bm({ color: 0x333438, roughness: 0.6 }), ctx.root, (x0 + x1) / 2, 0.3, (z0 + z1) / 2);
    for (const [x, z] of fp) ctx.mesh(cyl(0.08, 0.08, 1.0, 8), M.leg(), ctx.root, x, -0.1, z);
  },
};
FIX.npn = ctx => to92(ctx, ctx.P.model || '2N3904');
FIX.pnp = ctx => to92(ctx, ctx.P.model || '2N3906');
FIX.nmos = FIX.pmos = ctx => (FETS[ctx.P.model]?.pkg === 'TO220' ? to220(ctx, ctx.P.model, ctx.c.type === 'nmos' ? 'N-MOSFET' : 'P-MOSFET') : to92(ctx, ctx.P.model || '2N7000'));
FIX.reg7805 = ctx => to220(ctx, '7805', '+5 V REG');
FIX.lm317 = ctx => to220(ctx, 'LM317', 'ADJ REG');

function buildFixed(ctx) {
  const c = ctx.c;
  ctx.root.position.set(c.at?.x || 0, 0, c.at?.y || 0);
  ctx.root.rotation.y = -(c.rot || 0) * Math.PI / 2;
  if (ctx.def.dip) dip(ctx); else (FIX[c.type] || FIX.generic)(ctx);
  if (c.burned) {
    const fp = ctx.def.fp || [[0, 0]];
    let x = 0, z = 0; for (const p of fp) { x += p[0]; z += p[1]; }
    soot(ctx, x / fp.length, z / fp.length, 4.5);
  }
}

// ======================================================================
// Floating parts: body on the mat, cables from its terminals to two holes.
// Each builder returns { anchors: [[x, y, z], [x, y, z]] in body space (y above the mat), exit: [dx, dz] }
// ======================================================================
const FLOAT = {
  nine(ctx, g) {
    ctx.mesh(rbox(19, 6.9, 10.4, 0.55, 0.7), ctx.bm({ color: 0x1f252b, roughness: 0.42, metalness: 0.2 }), g, 0, 0, 0);
    ctx.decal(g, nineTex(), 17.6, 9.2, 0.2, 6.905, 0);
    ctx.mesh(rbox(0.9, 4.2, 7.2, 0.25, 0.3), ctx.bm({ color: 0x18181a, roughness: 0.55 }), g, -9.95, 1.35, 0);
    return { anchors: [[-10.35, 3.45, -1.4], [-10.35, 3.45, 1.4]], exit: [-1, 0] };
  },
  aa(ctx, g) {
    const cells = ctx.def.batt.cells, w = 6 * cells + 2;
    ctx.mesh(rbox(w, 5.3, 12, 0.35, 0.5), ctx.bm({ color: 0x19191b, roughness: 0.58 }), g, 0, 0, 0);
    ctx.mesh(rbox(w - 1.2, 0.16, 10.8, 0.06, 0.4), ctx.bm({ color: 0x222225, roughness: 0.6 }), g, 0, 5.22, 0);
    ctx.decal(g, aaTex(cells), w - 1.6, 10.2, 0, 5.39, 0);
    ctx.mesh(cyl(0.32, 0.32, 0.08, 16), M.steel(), g, 0, 5.42, -4.4);
    ctx.mesh(cylZ(0.75, 0.3, 20), M.rubber(), g, 0, 2.0, 6.05);
    return { anchors: [[-0.45, 2.0, 6.15], [0.45, 2.0, 6.15]], exit: [0, 1] };
  },
  coin(ctx, g) {
    ctx.mesh(cyl(4.3, 4.4, 1.3, 44), ctx.bm({ color: 0x1b1b1d, roughness: 0.6 }), g, 0, 0.65, 0);
    ctx.mesh(rbox(3.6, 1.0, 1.6, 0.15, 0.2), ctx.bm({ color: 0x1b1b1d, roughness: 0.6 }), g, 0, 0, 3.9);
    ctx.mesh(cyl(3.94, 3.94, 1.26, 56), ctx.bm({ color: 0xcfd3d8, metalness: 0.92, roughness: 0.26 }), g, 0, 1.93, 0);
    const t = coinTex();
    if (t) ctx.mesh(G('coinTop', () => new THREE.CircleGeometry(3.9, 48).rotateX(-Math.PI / 2)), ctx.bm({ color: 0xffffff, map: t, metalness: 0.7, roughness: 0.3 }), g, 0, 2.565, 0);
    ctx.mesh(rbox(1.4, 0.15, 5.6, 0.04, 0.2), M.steel(), g, 0, 2.56, 1.8);
    return { anchors: [[-1.2, 0.5, 4.75], [1.2, 0.5, 4.75]], exit: [0, 1] };
  },
  motor(ctx, g) {
    const ay = 3.4;
    for (const z of [-1.8, 1.4]) ctx.mesh(rbox(6.6, 1.5, 1.2, 0.15, 0.2), ctx.bm({ color: 0x3d4046, roughness: 0.6 }), g, 0, 0, z);
    const can = ctx.mesh(G('motorCan', () => lathe([[0, -3.0], [2.7, -3.0], [3.0, -2.75], [3.0, 2.6], [2.85, 2.9], [0, 2.9]], 44).rotateX(Math.PI / 2)), ctx.bm({ color: 0xc6cad0, metalness: 0.85, roughness: 0.34 }), g, 0, ay, 0);
    can.castShadow = true;
    ctx.mesh(cylZ(2.6, 0.7, 40), ctx.bm({ color: 0x6b3b22, roughness: 0.6 }), g, 0, ay, 3.25);
    for (const s of [-1, 1]) ctx.mesh(box(0.55, 1.2, 0.12), M.brass(), g, s * 1.4, ay + 1.6, 3.62);
    ctx.mesh(cylZ(0.9, 0.4, 24), M.steel(), g, 0, ay, -3.2);
    ctx.mesh(cylZ(0.22, 2.0, 12), M.steel(), g, 0, ay, -4.2);
    const rotor = ctx.group(g, 0, ay, -4.75);
    ctx.mesh(cylZ(0.6, 0.6, 20), ctx.bm({ color: 0xff7a2f, roughness: 0.45 }), rotor);
    const bladeMat = ctx.pm({ color: 0xff7a2f, roughness: 0.45, transparent: true, opacity: 1 });
    const bladeGeo = G('blade', () => {
      const s = new THREE.Shape();
      s.moveTo(0, 0.4); s.bezierCurveTo(-1.0, 1.2, -0.9, 3.5, 0, 4.0); s.bezierCurveTo(0.55, 3.5, 0.65, 1.2, 0, 0.4);
      return new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false, curveSegments: 12 }).translate(0, 0, -0.05);
    });
    for (let k = 0; k < 3; k++) { const bg = ctx.group(rotor); bg.rotation.z = (k * TAU) / 3; const b = ctx.mesh(bladeGeo, bladeMat, bg); b.rotation.y = 0.38; }
    const blurMat = ctx.pm({ color: 0xff7a2f, transparent: true, opacity: 0, depthWrite: false, roughness: 0.6, side: THREE.DoubleSide });
    const blur = ctx.mesh(G('blurDisc', () => new THREE.RingGeometry(0.6, 4.1, 48)), blurMat, g, 0, ay, -4.75);
    blur.castShadow = false; blur.visible = false;
    let ang = 0;
    ctx.on((c, f) => {
      const w = c.burned ? 0 : c.state?.w || 0, aw = Math.abs(w);
      if (aw < 60) ang += w * (f.simDt || 0); else ang += Math.sign(w) * 14 * (f.dt || 0);
      rotor.rotation.z = ang;
      const bl = clamp((aw - 60) / 400, 0, 0.75);
      blur.visible = bl > 0.01; blurMat.opacity = bl * 0.8; bladeMat.opacity = 1 - bl * 0.85;
    });
    return { anchors: [[-1.4, ay + 2.15, 3.62], [1.4, ay + 2.15, 3.62]], exit: [0, 1] };
  },
  speaker(ctx, g) {
    const R = 6.2;
    ctx.mesh(cyl(3.0, 3.0, 1.8, 40), ctx.bm({ color: 0x2a2b2e, metalness: 0.5, roughness: 0.45 }), g, 0, 0.9, 0);
    ctx.mesh(G('spkBasket', () => lathe([[3.0, 1.8], [3.4, 2.2], [5.8, 3.9], [R, 4.05], [R + 0.3, 4.2], [R + 0.3, 4.35], [R - 0.2, 4.35]], 48)), ctx.bm({ color: 0x55595f, metalness: 0.7, roughness: 0.45, side: THREE.DoubleSide }), g);
    const vib = ctx.group(g);
    ctx.mesh(G('spkCone', () => lathe([[1.6, 2.55], [3.6, 3.2], [5.45, 3.95]], 48)), ctx.bm({ color: 0x26272a, roughness: 0.95, side: THREE.DoubleSide }), vib);
    const sur = ctx.mesh(G('spkSurround', () => new THREE.TorusGeometry(5.72, 0.3, 10, 56).rotateX(Math.PI / 2)), ctx.bm({ color: 0x1f2022, roughness: 0.8 }), vib, 0, 4.0, 0);
    sur.castShadow = false;
    ctx.mesh(G('spkCap', () => new THREE.SphereGeometry(1.7, 28, 12, 0, TAU, 0, Math.PI / 2).scale(1, 0.45, 1)), ctx.bm({ color: 0x1c1d1f, roughness: 0.6 }), vib, 0, 2.5, 0);
    for (const s of [-1, 1]) ctx.mesh(box(0.6, 0.12, 0.9), M.brass(), g, s * 1.5, 4.3, 6.45);
    ctx.on((c, f) => { const on = !c.burned && (c.state?.freq || 0) > 20 && f.dt > 0; vib.position.y = on ? (Math.random() - 0.5) * 0.07 : 0; });
    return { anchors: [[-1.5, 4.35, 6.75], [1.5, 4.35, 6.75]], exit: [0, 1] };
  },
  psu(ctx, g) {
    const w = 22, d = 14, h = 10;
    ctx.mesh(rbox(w, h, d, 0.35, 0.4), ctx.bm({ color: 0xc9cdd2, metalness: 0.55, roughness: 0.4 }), g, 0, 0.3, 0);
    for (const [x, z] of [[-9.5, -5.5], [9.5, -5.5], [-9.5, 5.5], [9.5, 5.5]]) ctx.mesh(cyl(0.7, 0.8, 0.3, 16), M.rubber(), g, x, 0.15, z);
    ctx.mesh(rbox(w - 0.6, h - 0.6, 0.3, 0.08, 0.2), ctx.bm({ color: 0x24272c, roughness: 0.55 }), g, 0, 0.6, 6.95);
    ctx.decal(g, psuPanelTex(), w - 1, h - 0.6, 0, 0.3 + h / 2, 7.105, false);
    const disp = dynTex(512, 150);
    if (disp) {
      ctx.texs.push(disp.tex);
      const dm = ctx.mesh(planeZ(10.4, 3.04), ctx.pm({ map: disp.tex, color: 0xffffff, emissive: 0xffffff, emissiveMap: disp.tex, emissiveIntensity: 1.1, roughness: 0.25 }), g, -4.6, 7.45, 7.115);
      dm.castShadow = false;
    }
    const knobG = G('psuKnob', () => lathe([[0, 0], [1.3, 0], [1.25, 0.9], [1.1, 1.05], [0, 1.05]], 40).rotateX(Math.PI / 2));
    const knobs = [-7.2, -2.6].map(x => {
      const kg = ctx.group(g, x, 3.4, 7.1);
      ctx.mesh(knobG, ctx.bm({ color: 0x1b1c1f, roughness: 0.5 }), kg);
      ctx.mesh(box(0.14, 0.85, 0.05), M.white(), kg, 0, 0.55, 1.08);
      return kg;
    });
    const cv = ctx.pm({ color: 0x1d3a22, emissive: srgb(0.3, 1, 0.4), emissiveIntensity: 0, roughness: 0.3 });
    const ccm = ctx.pm({ color: 0x3a1d1d, emissive: srgb(1, 0.25, 0.15), emissiveIntensity: 0, roughness: 0.3 });
    ctx.mesh(G('psuLed', () => new THREE.SphereGeometry(0.3, 16, 10)), cv, g, 1.7, 7.95, 7.12);
    ctx.mesh(G('psuLed', () => new THREE.SphereGeometry(0.3, 16, 10)), ccm, g, 1.7, 6.75, 7.12);
    for (const [x, col] of [[6, 0xd8382b], [9, 0x1d1e21]]) {
      ctx.mesh(G('postNut', () => new THREE.CylinderGeometry(0.78, 0.78, 0.4, 6).rotateX(Math.PI / 2)), M.steel(), g, x, 3.5, 7.3);
      ctx.mesh(cylZ(0.6, 1.0, 24), ctx.bm({ color: col, roughness: 0.4 }), g, x, 3.5, 7.95);
      ctx.mesh(cylZ(0.2, 0.4, 12), M.brass(), g, x, 3.5, 8.6);
    }
    ctx.mesh(rbox(1.4, 0.9, 0.5, 0.08, 0.1), ctx.bm({ color: 0x151517, roughness: 0.6 }), g, 9.2, 7.0, 7.2);
    let shown = '', last = -1;
    const P = ctx.P;
    const paint = (c, t) => {
      const d = c._d?.[0], Vv = d && Number.isFinite(d.v) ? d.v : +(P.V ?? 0), Ii = d && Number.isFinite(d.i) ? Math.abs(d.i) : 0, cc = !!d?.cc;
      const s = `${Math.max(0, Vv).toFixed(2)}|${Ii.toFixed(3)}|${cc ? 1 : 0}`;
      cv.emissiveIntensity = c.burned ? 0 : cc ? 0 : 2.5; ccm.emissiveIntensity = c.burned ? 0 : cc ? 3 : 0;
      knobs[0].rotation.z = -((+(P.V ?? 0)) / 15 - 0.5) * 1.5 * Math.PI;
      knobs[1].rotation.z = -((+(P.I ?? 0.5)) / 2 - 0.5) * 1.5 * Math.PI;
      if (!disp || s === shown || (t - last < 0.12 && last >= 0)) return;
      shown = s; last = t;
      const [a, b] = s.split('|');
      drawPsuDisplay(disp.g, 512, 150, c.burned ? '----' : a, c.burned ? '-.---' : b, cc);
      disp.tex.needsUpdate = true;
    };
    paint(ctx.c, 0);
    ctx.on((c, f) => paint(c, f.t ?? 0));
    return { anchors: [[6, 3.5, 8.8], [9, 3.5, 8.8]], exit: [0, 1] };
  },
};

function cables(ctx, spec, b, flip) {
  const s = flip ? -1 : 1, def = ctx.def;
  ctx.c.pins.forEach((p, i) => {
    const [ax, ay, az] = spec.anchors[i], [ex, ez] = spec.exit;
    const A = V(b.x + s * ax, MAT_Y + ay, b.y + s * az), E = V(s * ex, 0, s * ez), H = V(p.x, 0, p.y);
    const pts = [A, A.clone().addScaledVector(E, 1.1).add(V(0, 0.3, 0))];
    const above = b.y < 9;
    if (ctx.c.type === 'psu' && !above) {             // supply in front of the board: run the lead round its side
      const side = p.x < b.x ? -1 : 1;
      pts.push(V(b.x + side * 12.8, 1.2, A.z + 0.6), V(b.x + side * 12.8, 2.2, b.y - 7.5));
    }
    const last = pts[pts.length - 1], edgeZ = above ? BOARD_Z0 - 0.7 : BOARD_Z1 + 0.7;
    const t = Math.abs(H.z - last.z) > 1e-3 ? (edgeZ - last.z) / (H.z - last.z) : -1;
    if (t > 0.05 && t < 0.95) pts.push(V(last.x + (H.x - last.x) * t, 1.9, edgeZ));
    const ref = pts[pts.length - 1], dir = V(ref.x - H.x, 0, ref.z - H.z);
    if (dir.lengthSq() > 1e-6) dir.normalize();
    pts.push(V(H.x, 3.0, H.z).addScaledVector(dir, 0.7), V(H.x, 1.55, H.z));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
    const col = def.wires?.[i] || (i ? '#1d1d1d' : '#d63a2f');
    const mat = SM('cable:' + col, () => new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.45, clearcoat: 0.4, clearcoatRoughness: 0.4 }));
    ctx.mesh(tubeAlong(ctx, curve, 0.24, 8, 6, 110), mat);
    ctx.mesh(rbox(0.62, 1.45, 0.62, 0.06, 0.05), mat, ctx.root, H.x, 0.12, H.z);
    ctx.mesh(cyl(0.08, 0.08, 0.8, 8), M.leg(), ctx.root, H.x, -0.25, H.z);
    ctx.paths.push([...curve.getSpacedPoints(Math.max(12, Math.min(40, Math.ceil(curve.getLength() * 1.2)))), V(H.x, 0, H.z)]);
  });
}
function buildFloat(ctx) {
  const c = ctx.c, def = ctx.def, b = c.body || { x: 0, y: 0 };
  const flip = c.type !== 'psu' && b.y > 9;            // below the board: turn so the leads face the board
  const g = ctx.group(ctx.root, b.x, MAT_Y, b.y);
  g.rotation.y = flip ? Math.PI : 0;
  const kind = def.batt ? def.batt.look : c.type;
  const spec = (FLOAT[kind] || FLOAT.aa)(ctx, g);
  if (Array.isArray(c.pins) && c.pins.length === 2) cables(ctx, spec, b, flip);
}

// ======================================================================
// public API
// ======================================================================
export function geomKey(c) {
  return JSON.stringify([c.type, c.pins || null, c.at || null, c.rot || 0, c.body || null, c.props || null, !!c.burned,
    c.type === 'testpoint' ? String(c.tag || c.label || '') : '']);
}

export function createPartView(comp) {
  const ctx = new Ctx(comp), def = ctx.def;
  if (!def) FIX.generic(Object.assign(ctx, { def: { fp: [[0, 0]] } }));
  else if (def.kind === 'two') buildTwo(ctx);
  else if (def.kind === 'fixed') buildFixed(ctx);
  else buildFloat(ctx);
  if (comp.burned) charr(ctx);
  // current paths in world space
  if (def?.kind === 'two' && ctx.flow) {
    ctx.root.updateMatrix();
    ctx.paths = [resample(ctx.flow).map(p => p.applyMatrix4(ctx.root.matrix))];
  }
  ctx.update(comp, { t: 0, dt: 0, simDt: 0, sim: null });
  return {
    root: ctx.root,
    paths: ctx.paths,
    update: (c, f) => ctx.update(c, f || {}),
    dispose: () => { ctx.dispose(); ctx.root.removeFromParent(); },
  };
}

// a comp laid out around the origin, for catalog thumbnails
export function thumbComp(type, props = {}) {
  const def = PARTS[type];
  const c = { id: 'thumb', type, props: { ...(def?.props || {}), ...props }, state: { pos: 0.5 }, label: '' };
  if (!def) return c;
  if (def.kind === 'two') {
    const span = { wire: 4, resistor: 4, mystery: 4, diode: 4, inductor: 4, buzzer: 3 }[type] || 1;
    c.pins = [{ x: -span / 2, y: 0 }, { x: span / 2, y: 0 }];
  } else if (def.kind === 'fixed') {
    c.at = { x: 0, y: 0 }; c.rot = 0;
    if (type === 'testpoint') c.tag = 'TP';
  } else c.body = { x: 0, y: 0 };
  return c;
}
