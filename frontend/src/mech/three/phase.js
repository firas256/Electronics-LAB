// Mechanics Lab — tooth phasing (pure math, no three.js, runs in Node). The engine reports every angle relative to
// the design pose, so the 3D models must start with their teeth interlocked; exact tooth ratios keep them meshing
// from then on. Module 1 everywhere: circular pitch p = π mm, so one tooth of a T-tooth gear spans 2π/T rad.
//
// Each part's local frame: +z is its axle's +axis, local x/y are e1/e2 below (e1 × e2 = axis), so an angle measured
// in it is the engine's right-handed angle. A gear's phase `off` is the local angle of its tooth 0.
// Two toothed parts mesh when, at the pitch point P, a tooth of one faces a gap of the other. Writing the teeth's
// position along a common tangent t as s = −p·e·u + p·ℤ, with u = (φ_P − off)/(2π/T) the tooth phase at P and
// e = ±1 the side the part's positive rotation moves P along t, the condition is e_B·u_B − e_A·u_A ≡ ½ (mod 1).
import { genevaAngle } from '../engine/analyze.js';

export const P = Math.PI;                                       // circular pitch, mm
export const AXV = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
export const FRAME = { z: [[1, 0, 0], [0, 1, 0]], x: [[0, 0, -1], [0, 1, 0]], y: [[1, 0, 0], [0, 0, -1]] };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; };
const frac = v => v - Math.floor(v);
const sgn = v => (v < 0 ? -1 : 1);

// angle of world point Q around a part (centre c, axis name) in that part's local frame
export function localAngle(axis, c, Q) {
  const [e1, e2] = FRAME[axis] || FRAME.z, v = sub(Q, c);
  return Math.atan2(dot(v, e2), dot(v, e1));
}
// velocity direction of point Q when a part turns positively about its axis
const spinAt = (axis, c, Q) => cross(AXV[axis] || AXV.z, sub(Q, c));

// tooth phase u of a rot part at point Q, given its phase offset
const uOf = (n, Q, off) => (localAngle(n.axis, n.c, Q) - off) / (2 * Math.PI / n.teeth);
const offFor = (n, Q, u) => localAngle(n.axis, n.c, Q) - u * (2 * Math.PI / n.teeth);

// pitch point of a spur or bevel pair
function pitchPoint(kind, A, B) {
  const aA = AXV[A.axis];
  if (kind === 'spur') {
    const d = sub(B.c, A.c), perp = sub(d, mul(aA, dot(d, aA)));
    return add(A.c, mul(unit(perp), A.teeth / 2));
  }
  const O = add(A.c, mul(aA, dot(sub(B.c, A.c), aA)));            // crossing point of the two axle lines
  return add(add(O, mul(unit(sub(A.c, O)), B.teeth / 2)), mul(unit(sub(B.c, O)), A.teeth / 2));
}

// Phase every toothed part so it interlocks with its neighbours.
// nodes: Map id → { type, c: [x,y,z] (rest centre), axis, teeth?, starts?, home?, u? } (racks: home + u direction)
// meshes: [{ a, b, kind }] from sim.analysis.meshes. → Map id → { off } | { psi0 } (worms) | { s0, side } (racks)
export function toothPhases(nodes, meshes) {
  const out = new Map();
  const toothy = meshes.filter(m => ['spur', 'bevel', 'worm', 'rack'].includes(m.kind) && nodes.has(m.a) && nodes.has(m.b));
  const adj = new Map();
  for (const m of toothy) for (const id of [m.a, m.b]) { if (!adj.has(id)) adj.set(id, []); adj.get(id).push(m); }
  const seed = id => {
    const n = nodes.get(id);
    out.set(id, n.type === 'worm' ? { psi0: 0 } : n.type === 'rack' ? { s0: 0, side: 1 } : { off: 0 });
  };
  for (const start of adj.keys()) {
    if (out.has(start)) continue;
    seed(start);
    const queue = [start];
    while (queue.length) {
      const v = queue.shift();
      for (const m of adj.get(v)) {
        const w = m.a === v ? m.b : m.a;
        if (out.has(w)) continue;
        out.set(w, solve(m, v, w, nodes, out));
        queue.push(w);
      }
    }
  }
  // racks that took their phase from a pinion still need their tooth side; racks seeded alone keep side +1
  for (const m of toothy) if (m.kind === 'rack') out.get(m.b).side = rackSide(nodes.get(m.a), nodes.get(m.b));
  return out;
}

function rackSide(G, R) {
  const n = [-R.u[1], R.u[0], 0];
  return sgn(dot(sub(G.c, R.home), n));
}

// phase of w, given the phase of v across mesh m
function solve(m, v, w, nodes, out) {
  const V = nodes.get(v), W = nodes.get(w);
  if (m.kind === 'spur' || m.kind === 'bevel') {
    const [A, B] = m.a === v ? [V, W] : [W, V];
    const Q = pitchPoint(m.kind, A, B);
    const e = sgn(dot(spinAt(V.axis, V.c, Q), spinAt(W.axis, W.c, Q)));   // e_W with e_V = +1
    const uV = uOf(V, Q, out.get(v).off);
    return { off: offFor(W, Q, e * (0.5 + uV)) };
  }
  if (m.kind === 'worm') {
    const [Wm, G] = V.type === 'worm' ? [V, W] : [W, V];
    const aW = AXV[Wm.axis], dv = sub(G.c, Wm.c), aG = AXV[G.axis];
    const off = sub(sub(dv, mul(aW, dot(dv, aW))), mul(aG, dot(dv, aG)));
    const Q = sub(G.c, mul(unit(off), G.teeth / 2));                    // pitch point, on the wheel toward the worm
    const lead = Wm.starts * P, eG = sgn(dot(spinAt(G.axis, G.c, Q), aW));
    const zQ = dot(sub(Q, Wm.c), aW), psiQ = localAngle(Wm.axis, Wm.c, Q);
    // thread crest along the worm axis at angle ψ: z = lead/2π·(ψ − ψ0) + k·p (right-hand); a wheel tooth sits in the groove
    if (V === G) {
      const uG = uOf(G, Q, out.get(G.id).off);
      return { psi0: psiQ - (2 * Math.PI / lead) * (zQ - P * eG * uG - P / 2) };
    }
    const uG = eG * frac((zQ - P / 2 - (lead / (2 * Math.PI)) * (psiQ - out.get(Wm.id).psi0)) / P);
    return { off: offFor(G, Q, uG) };
  }
  // rack: m.a is the pinion, m.b the rack. Rack teeth sit at s0 + k·p from its hole along u.
  const [G, R] = m.a === v ? [V, W] : [W, V];
  const Q = add(R.home, mul(R.u, dot(sub(G.c, R.home), R.u)));
  const sQ = dot(sub(Q, R.home), R.u), eG = sgn(dot(spinAt(G.axis, G.c, Q), R.u));
  if (V === G) {
    const uG = uOf(G, Q, out.get(G.id).off);
    return { s0: frac((sQ - P * eG * uG + P / 2) / P) * P, side: rackSide(G, R) };
  }
  const uG = eG * frac((sQ + P / 2 - out.get(R.id).s0) / P);
  return { off: offFor(G, Q, uG) };
}

// Geneva wheel slot angle at rest (local angle of a slot) so the driver's pin enters it: during the dwell the
// locking arc faces the driver. driver/wheel: { c, rot (deg, driver only), slots }.
export function genevaOffset(driver, wheel) {
  const th = Math.atan2(wheel.c[1] - driver.c[1], wheel.c[0] - driver.c[0]);
  const a0 = wrapPi(driver.rot * Math.PI / 180 - th);
  return th + Math.PI - genevaAngle(wheel.slots, a0);
}
const wrapPi = a => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

// the phase nodes for a sim: every gear, bevel, worm and rack at its rest pose
export function phaseNodes(sim) {
  const nodes = new Map();
  for (const p of sim.design.parts) {
    if (!['gear', 'bevel', 'worm', 'rack'].includes(p.type)) continue;
    const ps = sim.pose(p.id);
    if (!ps) continue;
    if (p.type === 'rack') nodes.set(p.id, { id: p.id, type: 'rack', home: ps.home || ps.pos, u: ps.u, c: ps.home || ps.pos });
    else nodes.set(p.id, { id: p.id, type: p.type, c: ps.pos, axis: ps.axis || 'z', teeth: p.props.teeth, starts: p.props.starts });
  }
  return nodes;
}

// every phase for a sim (gears, worms, racks and Geneva wheels)
export function phasesFor(sim) {
  const out = toothPhases(phaseNodes(sim), sim.analysis.meshes);
  for (const m of sim.analysis.meshes) {
    if (m.kind !== 'geneva') continue;
    const D = sim.design.parts.find(p => p.id === m.a), W = sim.design.parts.find(p => p.id === m.b);
    const pd = sim.pose(m.a), pw = sim.pose(m.b);
    if (D && W && pd && pw) out.set(m.b, { off: genevaOffset({ c: pd.pos, rot: D.rot || 0 }, { c: pw.pos, slots: W.props.slots }) });
  }
  return out;
}
