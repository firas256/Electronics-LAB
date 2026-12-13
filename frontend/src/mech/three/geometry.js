// Mechanics Lab — procedural geometry for the parts, in mm. Every rotating part is built around its own axle:
// local +z is the axle's +axis and z = 0 is the middle of its layer; tooth 0 / pin / lobe points along local +x.
// Geometries are cached by their parameters and shared by every view (never disposed by a view).
import * as THREE from 'three';
import { camRadius, genevaC, GENEVA_PIN, sprocketR, pulleyR } from '../engine/index.js';

const TAU = Math.PI * 2;
const PA = (20 * Math.PI) / 180;           // pressure angle of every gear
const inv = a => Math.tan(a) - a;           // involute function

const cache = new Map();
export function cached(key, make) {
  let g = cache.get(key);
  if (!g) { g = make(); g.userData.shared = true; cache.set(key, g); }
  return g;
}

// extrude a shape between z = −w/2 and +w/2 with a small chamfer that keeps the outline exact
function extrude(shape, w, ch = 0.3, curve = 24) {
  const c = Math.min(ch, w / 4);
  const g = new THREE.ExtrudeGeometry(shape, { depth: w - 2 * c, bevelEnabled: c > 0, bevelThickness: c, bevelSize: c, bevelOffset: -c, bevelSegments: 1, curveSegments: curve });
  g.translate(0, 0, -w / 2 + c);
  return g;
}
const ring = r => { const p = new THREE.Path(); p.absarc(0, 0, r, 0, TAU, true); return p; };
// a closed shape from points [x, y] (counter-clockwise)
function poly(pts) { const s = new THREE.Shape(); pts.forEach(([x, y], k) => (k ? s.lineTo(x, y) : s.moveTo(x, y))); s.closePath(); return s; }
// outline from a radius function ρ(θ), n samples
function radial(f, n) { const pts = []; for (let k = 0; k < n; k++) { const t = (k / n) * TAU, r = f(t); pts.push([r * Math.cos(t), r * Math.sin(t)]); } return pts; }

// ---------- spur gears (module 1 involute) ----------
// outline of a T-tooth gear: tooth k centred at angle k·2π/T. Teeth narrow at the tip, the root is a circle.
export function gearOutline(T, m = 1) {
  const r = (T * m) / 2, rb = r * Math.cos(PA), ra = r + m, rf = r - 1.25 * m;
  const half = rho => Math.PI / (2 * T) + inv(PA) - inv(Math.acos(Math.min(1, rb / Math.max(rho, rb))));   // half tooth angle at ρ
  const r0 = Math.max(rf, Math.min(rb, ra)), N = 5, pts = [];
  const flank = [];
  for (let k = 0; k <= N; k++) { const t = k / N; flank.push(r0 + (ra - r0) * (1 - (1 - t) * (1 - t))); }   // denser near the tip
  for (let k = 0; k < T; k++) {
    const c = (k * TAU) / T;
    pts.push([rf * Math.cos(c - Math.PI / T), rf * Math.sin(c - Math.PI / T)]);                     // middle of the gap
    if (rf < r0 - 1e-6) { const a = c - half(r0); pts.push([rf * Math.cos(a), rf * Math.sin(a)]); }
    for (const rho of flank) { const a = c - half(rho); pts.push([rho * Math.cos(a), rho * Math.sin(a)]); }
    for (const rho of [...flank].reverse()) { const a = c + half(rho); pts.push([rho * Math.cos(a), rho * Math.sin(a)]); }
    if (rf < r0 - 1e-6) { const a = c + half(r0); pts.push([rf * Math.cos(a), rf * Math.sin(a)]); }
  }
  return pts;
}

// a spur gear 6 mm wide with an axle bore and, on big gears, lightening holes
export function spurGeometry(T, w = 6) {
  return cached(`spur:${T}:${w}`, () => {
    const s = poly(gearOutline(T));
    s.holes.push(ring(2.05));
    const rf = T / 2 - 1.25, hub = 5.5;
    if (T >= 36) {
      const n = T >= 50 ? 6 : 5, rc = (rf - 1.6 + hub) / 2, hr = Math.min((rf - 1.6 - hub) / 2, (Math.PI * rc) / n - 1.4);
      for (let k = 0; k < n; k++) { const p = new THREE.Path(), a = (k * TAU) / n + Math.PI / n; p.absarc(rc * Math.cos(a), rc * Math.sin(a), hr, 0, TAU, true); s.holes.push(p); }
    }
    return extrude(s, w, 0.3);
  });
}
// raised hub ring on both faces (big gears look moulded, not stamped)
export function hubGeometry(r, w) { return cached(`hub:${r}:${w}`, () => { const s = new THREE.Shape(); s.absarc(0, 0, r, 0, TAU, false); s.holes.push(ring(2.05)); return extrude(s, w, 0.4); }); }

// ---------- bevel gears ----------
// teeth on a cone: the pitch circle (radius T/2) is at z = 0, the apex at z = +apex (the crossing point of the axles).
export function bevelGeometry(T, apex) {
  return cached(`bevel:${T}:${apex}`, () => {
    const h = Math.max(2.2, Math.min(5, apex / 3));
    const s = poly(gearOutline(T)); s.holes.push(ring(2.05));
    const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 16 });
    const pos = g.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const z = pos.getZ(k), f = (apex - z) / apex, x = pos.getX(k), y = pos.getY(k);
      if (Math.hypot(x, y) > 2.2) { pos.setX(k, x * f); pos.setY(k, y * f); }
    }
    g.computeVertexNormals();
    // back hub, away from the apex
    const hub = new THREE.CylinderGeometry(4.5, 4.5, 4, 24, 1, false).rotateX(Math.PI / 2).translate(0, 0, -2);
    return mergeAll([g, hub]);
  });
}

// ---------- helical threads (worms, lead screws) ----------
// a right-hand thread: crest at axial position z = lead·ψ/2π + k·lead/starts, swept trapezoid profile [ρ, dz]
function threadGeometry(rRoot, rTip, lead, starts, z0, z1, halfRoot, halfTip, segPerTurn = 24) {
  const prof = [[rRoot, -halfRoot], [rTip, -halfTip], [rTip, halfTip], [rRoot, halfRoot]];
  const pos = [], idx = [];
  for (let s = 0; s < starts; s++) {
    const off = (s * lead) / starts, psi0 = ((z0 - off) / lead) * TAU, psi1 = ((z1 - off) / lead) * TAU;
    const n = Math.max(2, Math.ceil(((psi1 - psi0) / TAU) * segPerTurn));
    const base = pos.length / 3;
    for (let k = 0; k <= n; k++) {
      const psi = psi0 + ((psi1 - psi0) * k) / n, zc = off + (lead * psi) / TAU, c = Math.cos(psi), sn = Math.sin(psi);
      for (const [r, dz] of prof) pos.push(r * c, r * sn, Math.max(z0, Math.min(z1, zc + dz)));
    }
    for (let k = 0; k < n; k++) for (let e = 0; e < 3; e++) {
      const a = base + k * 4 + e, b = a + 1, c2 = a + 4, d = b + 4;
      idx.push(a, c2, b, b, c2, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// worm: 8 mm pitch diameter, 16 mm long, module 1 (axial pitch π)
export function wormGeometry(starts) {
  return cached(`worm:${starts}`, () => {
    const core = new THREE.CylinderGeometry(2.9, 2.9, 16, 28).rotateX(Math.PI / 2);
    const th = threadGeometry(2.8, 5, starts * Math.PI, starts, -7.6, 7.6, 1.05, 0.42);
    return mergeAll([core, th]);
  });
}
// T8 lead screw from z = 0 to len: 2 mm pitch, 1 start (2 mm lead) or 4 starts (8 mm lead)
export function screwGeometry(lead, len) {
  return cached(`screw:${lead}:${len}`, () => {
    const core = new THREE.CylinderGeometry(3.05, 3.05, len, 24).rotateX(Math.PI / 2).translate(0, 0, len / 2);
    const th = threadGeometry(3, 4, lead, lead / 2, 0.2, len - 0.2, 0.62, 0.3, 18);
    return mergeAll([core, th]);
  });
}

// ---------- rack ----------
// teeth along local +x from 0 to len, pitch line at y = 0, tips toward +y; first tooth centre at s0 (mod π)
export function rackGeometry(len, s0) {
  return cached(`rack:${len}:${s0.toFixed(2)}`, () => {
    const p = Math.PI, hr = p / 4 + 1.25 * Math.tan(PA), ht = p / 4 - Math.tan(PA);
    const pts = [[0, -7], [len, -7], [len, -1.25]];
    let k = Math.floor((len - hr - 0.2 - s0) / p);
    for (; k >= 0 && s0 + k * p - hr > 0.2; k--) {
      const c = s0 + k * p;
      pts.push([c + hr, -1.25], [c + ht, 1], [c - ht, 1], [c - hr, -1.25]);
    }
    pts.push([0, -1.25]);
    return extrude(poly(pts), 6, 0.3);
  });
}

// ---------- belts and chains: pulleys and sprockets ----------
export function pulleyGeometry(T) {
  return cached(`pulley:${T}`, () => {
    const r = pulleyR(T), rt = r - 0.25, gr = 0.55;
    // GT2 grooves: round notches between flat tooth tops
    const f = t => { const k = Math.round((t * T) / TAU), d = Math.abs(t - (k * TAU) / T) * rt; return d < gr ? rt - Math.sqrt(gr * gr - d * d) - 0.2 : rt; };
    const body = poly(radial(f, T * 10)); body.holes.push(ring(2.05));
    const flange = new THREE.Shape(); flange.absarc(0, 0, r + 2.5, 0, TAU, false); flange.holes.push(ring(2.05));
    const fl = extrude(flange, 1, 0.25, 40);
    return mergeAll([extrude(body, 5, 0.15), fl.clone().translate(0, 0, -3), fl.clone().translate(0, 0, 3)]);
  });
}
export function sprocketGeometry(T) {
  return cached(`sprocket:${T}`, () => {
    const R = sprocketR(T), rs = 1.75, rt = R + 1.7, a = TAU / T;
    const f = t => {
      const k = Math.round(t / a), d = t - k * a, s = R * Math.sin(Math.abs(d));
      const r = s < rs ? R * Math.cos(d) - Math.sqrt(rs * rs - s * s) : R * Math.cos(d) + (s - rs) * 2.4;
      return Math.min(rt, r);
    };
    const s = poly(radial(f, T * 16)); s.holes.push(ring(2.05));
    return extrude(s, 3, 0.35);
  });
}

// ---------- cams, cranks, Geneva, ratchet ----------
export function camGeometry(profile, lift) {
  return cached(`cam:${profile}:${lift}`, () => {
    let pts;
    if (profile === 'snail') {
      pts = [];
      const n = 120;
      for (let k = 0; k <= n; k++) { const t = (k / n) * (TAU - 1e-4), r = camRadius(profile, lift, t); pts.push([r * Math.cos(t), r * Math.sin(t)]); }
    } else pts = radial(t => camRadius(profile, lift, t), 120);
    const s = poly(pts); s.holes.push(ring(2.05));
    return extrude(s, 6, 0.4);
  });
}
// flat arm from its hub to a pin at radius r (a crank arm or lever), thickness t, end radius e
export function armGeometry(r, back = 0, t = 3, hub = 5.5, end = 4) {
  return cached(`arm:${r}:${back}:${t}`, () => {
    const s = new THREE.Shape();
    const a = Math.asin(Math.min(1, (hub - end) / Math.max(r + back, 1)));
    s.absarc(-back, 0, hub, Math.PI / 2 + a, (3 * Math.PI) / 2 - a, false);
    s.absarc(r, 0, end, -Math.PI / 2 - a, Math.PI / 2 + a, false);
    s.closePath();
    s.holes.push(ring(2.05));
    const hole = new THREE.Path(); hole.absarc(r, 0, 1.6, 0, TAU, true); s.holes.push(hole);
    return extrude(s, t, 0.4);
  });
}
// Geneva wheel: n slots (slot 0 along +x) from the rim down toward the centre, and between them concave arcs that the
// driver's locking disc turns in while the wheel dwells
export const LOCK_R = GENEVA_PIN - 4;       // radius of the driver's locking disc, mm
export function genevaWheelGeometry(n) {
  return cached(`gwheel:${n}`, () => {
    const C = genevaC(n), R = Math.sqrt(C * C - GENEVA_PIN ** 2), rl = LOCK_R + 0.4, hw = 2.4, rin = C - GENEVA_PIN - 1.2;
    const step = TAU / n, e = Math.asin(hw / R), L = Math.sqrt(R * R - hw * hw), pts = [];
    for (let k = 0; k < n; k++) {
      const th = k * step, ux = Math.cos(th), uy = Math.sin(th), nx = -uy, ny = ux;
      // down the slot's right side, round its bottom, up its left side
      pts.push([L * ux - hw * nx, L * uy - hw * ny]);
      for (let q = 0; q <= 10; q++) { const a = th - Math.PI / 2 - (q / 10) * Math.PI; pts.push([rin * ux + hw * Math.cos(a), rin * uy + hw * Math.sin(a)]); }
      pts.push([L * ux + hw * nx, L * uy + hw * ny]);
      // the rim to the next slot, cut where the locking disc (centred C away, between the slots) turns
      const cx = C * Math.cos(th + step / 2), cy = C * Math.sin(th + step / 2);
      for (let q = 1; q < 40; q++) {
        const t = th + e + ((step - 2 * e) * q) / 40, tx = Math.cos(t), ty = Math.sin(t);
        const b = tx * cx + ty * cy, disc = b * b - (C * C - rl * rl);
        const r = disc > 0 ? Math.min(R, Math.max(rin + hw + 1, b - Math.sqrt(disc))) : R;
        pts.push([r * tx, r * ty]);
      }
    }
    const s = poly(pts); s.holes.push(ring(2.05));
    return extrude(s, 4, 0.35);
  });
}
// Geneva driver: back plate with the pin at +x, locking disc with a crescent cut facing the pin
export function genevaLockGeometry(n) {
  return cached(`glock:${n}`, () => {
    const C = genevaC(n), R = Math.sqrt(C * C - GENEVA_PIN ** 2) + 0.6, rl = LOCK_R;
    const f = t => {
      const ux = Math.cos(t), uy = Math.sin(t), b = ux * C, disc = b * b - (C * C - R * R);
      if (disc > 0) { const r1 = b - Math.sqrt(disc); if (r1 < rl) return Math.max(3.2, r1); }
      return rl;
    };
    const s = poly(radial(f, 120)); s.holes.push(ring(2.05));
    return extrude(s, 4, 0.35);
  });
}
// ratchet wheel: 24 saw teeth; `ccw` lets it turn counter-clockwise past a pawl
export function ratchetGeometry(allow) {
  return cached(`ratchet:${allow}`, () => {
    const n = 24, ri = 11.5, ro = 14, pts = [];
    for (let k = 0; k < n; k++) {
      const a0 = (k * TAU) / n, a1 = ((k + 1) * TAU) / n;
      if (allow === 'cw') { pts.push([ri * Math.cos(a0), ri * Math.sin(a0)]); pts.push([ro * Math.cos(a1 - 0.02), ro * Math.sin(a1 - 0.02)]); }
      else { pts.push([ro * Math.cos(a0 + 0.02), ro * Math.sin(a0 + 0.02)]); pts.push([ri * Math.cos(a1), ri * Math.sin(a1)]); }
    }
    const s = poly(pts); s.holes.push(ring(2.05));
    return extrude(s, 4, 0.3);
  });
}
export const ratchetRadius = (allow, t) => { const f = ((t / TAU) * 24) % 1, u = f < 0 ? f + 1 : f; return 11.5 + 2.5 * (allow === 'cw' ? u : 1 - u); };

// ---------- simple shapes ----------
// a stadium (two round ends) from x = 0 to len, width 2e, thickness t, with pin holes at both ends
export function linkGeometry(len, e = 3.5, t = 2.8, hole = 1.6) {
  return cached(`link:${len.toFixed(1)}:${e}:${t}`, () => {
    const s = new THREE.Shape();
    s.absarc(0, 0, e, Math.PI / 2, (3 * Math.PI) / 2, false);
    s.absarc(len, 0, e, -Math.PI / 2, Math.PI / 2, false);
    s.closePath();
    for (const x of [0, len]) { const h = new THREE.Path(); h.absarc(x, 0, hole, 0, TAU, true); s.holes.push(h); }
    return extrude(s, t, 0.35, 16);
  });
}
// chain link plate, waisted like a real one, centred, 6.35 mm between pin holes
export function chainPlateGeometry() {
  return cached('chainplate', () => {
    const p = 6.35, e = 2.9, s = new THREE.Shape();
    s.absarc(-p / 2, 0, e, Math.PI / 2, (3 * Math.PI) / 2, false);
    s.quadraticCurveTo(0, -e * 0.62, p / 2, -e);
    s.absarc(p / 2, 0, e, -Math.PI / 2, Math.PI / 2, false);
    s.quadraticCurveTo(0, e * 0.62, -p / 2, e);
    return extrude(s, 0.75, 0.15, 8);
  });
}
// a lathe around local +z from [r, z] points
export function latheZ(key, pts, seg = 40) {
  return cached(`lathe:${key}`, () => new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), seg).rotateX(Math.PI / 2));
}
export const cylZ = (r, len, seg = 24, z0 = -len / 2) => cached(`cylz:${r}:${len}:${seg}:${z0}`, () => new THREE.CylinderGeometry(r, r, len, seg).rotateX(Math.PI / 2).translate(0, 0, z0 + len / 2));
export const boxG = (x, y, z) => cached(`box:${x}:${y}:${z}`, () => new THREE.BoxGeometry(x, y, z));
// a box with rounded vertical edges (extruded rounded rectangle), centred
export function rboxG(x, y, z, r = 1.5) {
  return cached(`rbox:${x}:${y}:${z}:${r}`, () => {
    const rr = Math.min(r, x / 2 - 0.01, y / 2 - 0.01), s = new THREE.Shape(), hx = x / 2, hy = y / 2;
    s.moveTo(-hx + rr, -hy); s.lineTo(hx - rr, -hy); s.quadraticCurveTo(hx, -hy, hx, -hy + rr); s.lineTo(hx, hy - rr);
    s.quadraticCurveTo(hx, hy, hx - rr, hy); s.lineTo(-hx + rr, hy); s.quadraticCurveTo(-hx, hy, -hx, hy - rr); s.lineTo(-hx, -hy + rr);
    s.quadraticCurveTo(-hx, -hy, -hx + rr, -hy);
    return extrude(s, z, Math.min(0.6, z / 4), 6);
  });
}

// merge non-indexed geometries with the same attributes (position + normal)
export function mergeAll(list) {
  const pos = [], nor = [];
  for (const g of list) {
    const gg = g.index ? g.toNonIndexed() : g;
    if (!gg.attributes.normal) gg.computeVertexNormals();
    pos.push(...gg.attributes.position.array); nor.push(...gg.attributes.normal.array);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return out;
}
