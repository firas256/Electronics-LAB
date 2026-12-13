// Mechanics Lab — where to draw a part that the simulation has no pose for (a ghost, a part off the wall), how a
// motor is mounted, and the extras a part's 3D view needs (axle direction, tooth phase, bevel apex…).
// Pure JavaScript, no three.js: tests/mech-app.test.mjs checks it in Node.
import { PARTS, WALL, layerZ, pointOf, dirOfRot, propsOf } from '../engine/index.js';
import { axleFor, partsOnAxle } from '../ui/logic.js';
import { AXV } from './phase.js';

export const WALL_T = 5;              // mm, thickness of the pegboard (its front face is z = 0)
const axisOf = p => (p?.axis === 'x' || p?.axis === 'y' ? p.axis : 'z');
const rad = d => (d * Math.PI) / 180;

// how far each part reaches along its axle from its point (mm, both ways); the rest take about 4.5
const REACH = { worm: 11, door: 6, drum: 5, bevel: 5, sprocket: 4 };
const BLOCK = 3.5;                    // half the length of a bearing block along its axle

// Where the two bearing blocks of an axle along the wall go: as close to its ends as they can be without cutting
// into a part riding on it (a block may sit right at the end, the axle ending inside it). → [s, s?] in mm from the
// axle's start; one block when there is no room for two.
export function bearingSpots(design, ax) {
  const a = AXV[axisOf(ax)], p0 = pointOf(ax.at), len = 8 * Math.max(1, Math.round(propsOf(ax).len)), busy = [];
  for (const id of partsOnAxle(design, ax.id)) {
    const p = design.parts.find(q => q.id === id), c = pointOf(p.at);
    if (p.type === 'motor') continue;                                  // motors sit past the axle's end
    const s = (c[0] - p0[0]) * a[0] + (c[1] - p0[1]) * a[1] + (c[2] - p0[2]) * a[2];
    busy.push(p.type === 'leadscrew' ? [s - 2, s + propsOf(p).len] : [s - (REACH[p.type] ?? 4.5), s + (REACH[p.type] ?? 4.5)]);
  }
  const free = s => busy.every(([lo, hi]) => s + BLOCK <= lo || s - BLOCK >= hi);
  // the free spot nearest to `pref` within [lo, hi], in half-millimetre steps
  const spot = (pref, lo, hi) => {
    for (let d = 0; d <= hi - lo; d += 0.5) for (const s of [pref + d, pref - d]) if (s >= lo && s <= hi && free(s)) return s;
    return null;
  };
  const s1 = spot(BLOCK, 0, len) ?? BLOCK;
  const s2 = spot(len - BLOCK, s1 + 2 * BLOCK + 1, len);
  return s2 === null ? [s1] : [s1, s2];
}

// the axle's ends, like the engine works them out
export function axleEnds(ax) {
  const a = axisOf(ax), L = Math.max(1, Math.round(propsOf(ax).len)), c = pointOf(ax.at);
  if (a === 'z') return { p0: [c[0], c[1], layerZ(ax.at.layer) - 4], p1: [c[0], c[1], layerZ(Math.min(WALL.layers - 1, ax.at.layer + L - 1)) + 4] };
  const u = AXV[a];
  return { p0: c, p1: [c[0] + u[0] * 8 * L, c[1] + u[1] * 8 * L, c[2]] };
}

// a pose for a part at rest, for parts the simulation doesn't place
export function restPose(design, part) {
  const c = pointOf(part.at), def = PARTS[part.type];
  if (part.type === 'axle') { const { p0, p1 } = axleEnds(part); return { kind: 'axle', pos: p0, p0, p1, axis: axisOf(part), angle: 0 }; }
  if (def?.mount === 'guide') {
    const u = part.type === 'weight' ? [0, 1, 0] : dirOfRot(part.rot || 0);
    return { kind: 'lin', pos: c, u, x: 0, home: c };
  }
  const ax = axleFor(design, part);
  return { kind: 'rot', pos: c, axis: axisOf(ax), angle: rad(part.rot || 0), spin: 0 };
}

// How a motor is mounted. On an axle through the wall it sits behind the wall with its shaft along +z; on an axle along
// the wall it sits at the nearer end of that axle, shaft pointing along the axle. → { origin, axis, flip, behind }
export function motorMount(design, part) {
  const ax = axleFor(design, part), c = pointOf(part.at);
  if (!ax || axisOf(ax) === 'z') return { origin: [c[0], c[1], -WALL_T], axis: 'z', flip: false, behind: true };
  const { p0, p1 } = axleEnds(ax), a = AXV[axisOf(ax)];
  const t = (c[0] - p0[0]) * a[0] + (c[1] - p0[1]) * a[1], L = (p1[0] - p0[0]) * a[0] + (p1[1] - p0[1]) * a[1];
  const flip = t > L / 2, end = flip ? p1 : p0, s = flip ? 1 : -1;
  return { origin: [end[0] + s * a[0] * 6, end[1] + s * a[1] * 6, end[2]], axis: axisOf(ax), flip, behind: false };
}

// what a part's view needs besides the part itself, and a key that changes when the view must be rebuilt
export function viewExtras(design, part, pose, phase, meshes = []) {
  const ex = {};
  if (part.type === 'axle') {
    ex.axis = pose.axis; ex.len = Math.hypot(...pose.p1.map((v, k) => v - pose.p0[k])); ex.p0 = pose.p0;
    if (pose.axis !== 'z') ex.blocks = bearingSpots(design, part);
  }
  else if (part.type === 'motor') Object.assign(ex, motorMount(design, part));
  else if (pose.kind === 'lin') { ex.u = pose.u; ex.home = pose.home; if (phase?.s0 !== undefined) { ex.s0 = phase.s0; ex.side = phase.side; } }
  else {
    ex.axis = pose.axis;
    if (phase?.off !== undefined) ex.off = phase.off;
    if (phase?.psi0 !== undefined) ex.psi0 = phase.psi0;
    if (part.type === 'bevel') {
      // the teeth face the crossing point of the two axles: its signed distance along this gear's axle
      const m = meshes.find(x => x.kind === 'bevel' && (x.a === part.id || x.b === part.id));
      const other = m && design.parts.find(p => p.id === (m.a === part.id ? m.b : m.a));
      if (other) {
        const c = pointOf(part.at), o = pointOf(other.at), a = AXV[pose.axis];
        ex.apex = (o[0] - c[0]) * a[0] + (o[1] - c[1]) * a[1] + (o[2] - c[2]) * a[2];
      }
    }
  }
  const r = v => (typeof v === 'number' ? +v.toFixed(3) : Array.isArray(v) ? v.map(r) : v);
  const key = JSON.stringify([part.type, part.props, part.rot || 0, Object.entries(ex).map(([k, v]) => [k, r(v)])]);
  return { ex, key };
}
