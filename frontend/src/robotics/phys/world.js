// Robotics Lab — the world the robots live in: floor with walls, obstacle boxes, loose objects and the line
// track. Units mm, +Y up, poses on the bench/arena floor (XZ plane), rotation in degrees about +Y
// (positive = counter-clockwise seen from above). Forward for a kit at rotation 0 is −Z.
import { DEG } from './params.js';

// Floor sizes (centred on the origin). Both have a rim the robots bump into instead of driving off the edge.
export const FLOORS = {
  arena: { w: 2400, d: 2400, wallH: 150 },
  bench: { w: 1600, d: 900, wallH: 40 },
};
const WALL_T = 50;
export const NO_ECHO = 10000;                     // "nothing in range" distance for range sensors (mm)

export function buildWorld(spec) {
  const kind = spec?.kind === 'arena' ? 'arena' : 'bench';
  const floor = { kind, ...FLOORS[kind] };
  const objects = (spec?.objects || []).map(o => ({
    id: o.id, kind: o.kind || 'cube', size: [...(o.size || [30, 30, 30])], mass: o.mass ?? 20,
    pos: [...(o.pos || [0, 15, 0])], rot: +o.rot || 0, color: o.color, heldBy: null, vy: 0,   // rot: degrees about +Y
  }));
  const obstacles = (spec?.obstacles || []).map(b => ({ ...b }));
  const track = spec?.track?.points?.length > 1 ? { ...spec.track, points: spec.track.points.map(p => [...p]) } : null;
  return { kind, floor, objects, obstacles, track };
}

// ---------- poses ----------
// local (x, z) of a kit rotated by `deg` about +Y → world offset
export function rotY(deg, x, z) {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  return [x * c + z * s, -x * s + z * c];
}
export function toWorld(pose, [x, y, z]) {
  const [wx, wz] = rotY(pose.rot, x, z);
  return [pose.x + wx, y, pose.z + wz];
}
export function dirToWorld(pose, [x, y, z]) {
  const [wx, wz] = rotY(pose.rot, x, z);
  return [wx, y, wz];
}
export function toLocal(pose, [x, y, z]) {
  const [lx, lz] = rotY(-pose.rot, x - pose.x, z - pose.z);
  return [lx, y, lz];
}

// ---------- shapes ----------
export function halfHeight(o) { return o.kind === 'cube' ? o.size[2] / 2 : o.kind === 'ball' ? o.size[0] / 2 : o.size[2] / 2; }
export function width(o) { return o.size[0]; }                    // what the gripper jaws close on
export function footprint(o) {                                    // half extents in x and z
  return o.kind === 'cube' ? [o.size[0] / 2, o.size[1] / 2] : [o.size[0] / 2, o.size[0] / 2];
}
// the same half extents one at a time (no array: the per-step physics uses these)
export const footX = o => o.size[0] / 2;
export const footZ = o => (o.kind === 'cube' ? o.size[1] / 2 : o.size[0] / 2);

// Axis-aligned boxes that block robots and sensors: obstacles plus the floor's rim. Sonars and cars ask for them
// every physics step, so the list is kept per world and rebuilt only when an obstacle or the floor changes.
// The returned array is shared: read it, never change it.
const solidCache = new WeakMap();
function solidKey(world, key) {
  const obs = world.obstacles, f = world.floor;
  if (!key || key.length !== obs.length * 5 + 3) return false;
  if (key[0] !== f.w || key[1] !== f.d || key[2] !== f.wallH) return false;
  for (let i = 0, j = 3; i < obs.length; i++, j += 5) {
    const b = obs[i];
    if (key[j] !== b.x || key[j + 1] !== b.z || key[j + 2] !== b.w || key[j + 3] !== b.d || key[j + 4] !== b.h) return false;
  }
  return true;
}
export function solidBoxes(world) {
  const c = solidCache.get(world);
  if (c && c.obstacles === world.obstacles && c.floor === world.floor && solidKey(world, c.key)) return c.boxes;
  const boxes = buildSolidBoxes(world);
  const key = new Float64Array(world.obstacles.length * 5 + 3);
  key[0] = world.floor.w; key[1] = world.floor.d; key[2] = world.floor.wallH;
  world.obstacles.forEach((b, i) => key.set([b.x, b.z, b.w, b.d, b.h], 3 + i * 5));
  solidCache.set(world, { obstacles: world.obstacles, floor: world.floor, key, boxes });
  return boxes;
}
function buildSolidBoxes(world) {
  const out = world.obstacles.map((b, i) => ({
    min: [b.x - b.w / 2, 0, b.z - b.d / 2], max: [b.x + b.w / 2, b.h, b.z + b.d / 2], kind: 'obstacle', id: i,
  }));
  const { w, d, wallH: h } = world.floor, W = w / 2, D = d / 2, T = WALL_T;
  out.push(
    { min: [-W - T, 0, -D - T], max: [W + T, h, -D], kind: 'wall', id: 'north' },
    { min: [-W - T, 0, D], max: [W + T, h, D + T], kind: 'wall', id: 'south' },
    { min: [-W - T, 0, -D], max: [-W, h, D], kind: 'wall', id: 'west' },
    { min: [W, 0, -D], max: [W + T, h, D], kind: 'wall', id: 'east' },
  );
  return out;
}

// ---------- raycasts ----------
// Sonars cast five rays per kit every 1 ms physics step, so the ray tests write into module scratch instead of
// returning objects: `hitT` and `HN` hold the last primitive hit (distance and unit normal).
let hitT = 0;
const HN = [0, 0, 0], BMIN = [0, 0, 0], BMAX = [0, 0, 0];
function rayBox(o, d, min, max) {
  let tn = -Infinity, tf = Infinity, axis = -1, sgn = 0;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) { if (o[i] < min[i] || o[i] > max[i]) return false; continue; }
    let t1 = (min[i] - o[i]) / d[i], t2 = (max[i] - o[i]) / d[i], s = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
    if (t1 > tn) { tn = t1; axis = i; sgn = s; }
    if (t2 < tf) tf = t2;
    if (tn > tf) return false;
  }
  if (tn < 0 || axis < 0) return false;                  // behind, or the ray starts inside the box
  HN[0] = 0; HN[1] = 0; HN[2] = 0; HN[axis] = sgn;
  hitT = tn;
  return true;
}
function raySphere(o, d, c, r) {
  const ox = o[0] - c[0], oy = o[1] - c[1], oz = o[2] - c[2];
  const b = ox * d[0] + oy * d[1] + oz * d[2], cc = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - cc;
  if (disc < 0) return false;
  const t = -b - Math.sqrt(disc);
  if (t < 0) return false;
  hitT = t; HN[0] = (ox + t * d[0]) / r; HN[1] = (oy + t * d[1]) / r; HN[2] = (oz + t * d[2]) / r;
  return true;
}
function rayCylinder(o, d, c, r, hh) {
  let found = false;
  const ox = o[0] - c[0], oz = o[2] - c[2], a = d[0] * d[0] + d[2] * d[2];
  if (a > 1e-12) {
    const b = ox * d[0] + oz * d[2], cc = ox * ox + oz * oz - r * r, disc = b * b - a * cc;
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / a, y = o[1] + t * d[1];
      if (t >= 0 && Math.abs(y - c[1]) <= hh) { found = true; hitT = t; HN[0] = (ox + t * d[0]) / r; HN[1] = 0; HN[2] = (oz + t * d[2]) / r; }
    }
  }
  if (Math.abs(d[1]) > 1e-12) {
    for (let s = 1; s >= -1; s -= 2) {
      const t = (c[1] + s * hh - o[1]) / d[1];
      if (t < 0 || (found && t >= hitT)) continue;
      const x = ox + t * d[0], z = oz + t * d[2];
      if (x * x + z * z <= r * r) { found = true; hitT = t; HN[0] = 0; HN[1] = s; HN[2] = 0; }
    }
  }
  return found;
}

// First thing a ray hits, written into `out` ({ dist, normal: [x, y, z], kind, id }); returns out, or null when the
// ray hits nothing. Allocates nothing. d must be a unit vector. opts: { maxMm, floor (default true), skip: Set of
// object ids to ignore }.
let rFound = false, rMax = 0, rOut = null;
function take(kind, id) {
  if (hitT <= rMax && (!rFound || hitT < rOut.dist)) {
    rFound = true; rOut.dist = hitT; rOut.normal[0] = HN[0]; rOut.normal[1] = HN[1]; rOut.normal[2] = HN[2]; rOut.kind = kind; rOut.id = id;
  }
}
export function raycastInto(world, o, d, opts, out) {
  const skip = opts?.skip;
  rFound = false; rMax = opts?.maxMm ?? NO_ECHO; rOut = out;
  const boxes = solidBoxes(world);
  for (let i = 0; i < boxes.length; i++) { const b = boxes[i]; if (rayBox(o, d, b.min, b.max)) take(b.kind, b.id); }
  const objs = world.objects;
  for (let i = 0; i < objs.length; i++) {
    const ob = objs[i];
    if (skip?.has(ob.id)) continue;
    const hh = halfHeight(ob);
    let hit;
    if (ob.kind === 'ball') hit = raySphere(o, d, ob.pos, ob.size[0] / 2);
    else if (ob.kind === 'cylinder') hit = rayCylinder(o, d, ob.pos, ob.size[0] / 2, hh);
    else {
      const hx = footX(ob), hz = footZ(ob);
      BMIN[0] = ob.pos[0] - hx; BMIN[1] = ob.pos[1] - hh; BMIN[2] = ob.pos[2] - hz;
      BMAX[0] = ob.pos[0] + hx; BMAX[1] = ob.pos[1] + hh; BMAX[2] = ob.pos[2] + hz;
      hit = rayBox(o, d, BMIN, BMAX);
    }
    if (hit) take('object', ob.id);
  }
  if (opts?.floor !== false && d[1] < -1e-9 && o[1] > 0) { hitT = -o[1] / d[1]; HN[0] = 0; HN[1] = 1; HN[2] = 0; take('floor', null); }
  rOut = null;
  return rFound ? out : null;
}
// First thing a ray hits: { dist, point, normal, kind: 'wall'|'obstacle'|'object'|'floor', id } or null (a new
// object each call; the per-step sensors use raycastInto).
const RAY = { dist: 0, normal: [0, 0, 0], kind: null, id: null };
export function raycast(world, o, d, opts = {}) {
  if (!raycastInto(world, o, d, opts, RAY)) return null;
  const best = { dist: RAY.dist, normal: [RAY.normal[0], RAY.normal[1], RAY.normal[2]], kind: RAY.kind, id: RAY.id };
  best.point = [o[0] + d[0] * best.dist, o[1] + d[1] * best.dist, o[2] + d[2] * best.dist];
  return best;
}

// ---------- line track ----------
// Distance (mm) from a floor point to the centre line of the track polyline.
export function trackDistance(track, x, z) {
  if (!track) return Infinity;
  // nearest segment by squared distance, then one Math.hypot (it allocates; three line sensors call this every step)
  const P = track.points, n = P.length, segs = track.closed ? n : n - 1;
  let best = Infinity, bx = 0, bz = 0;
  for (let i = 0; i < segs; i++) {
    const p = P[i], q = P[(i + 1) % n], ax = p[0], az = p[1];
    const dx = q[0] - ax, dz = q[1] - az, l2 = dx * dx + dz * dz;
    const u = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    const ex = ax + u * dx - x, ez = az + u * dz - z, e2 = ex * ex + ez * ez;
    if (e2 < best) { best = e2; bx = ex; bz = ez; }
  }
  return best === Infinity ? Infinity : Math.hypot(bx, bz);
}

// ---------- loose objects ----------
// Height of the centre of `o` when resting on the floor or on top of another loose object below it.
export function restY(world, o) {
  const hx = footX(o), hz = footZ(o), objs = world.objects;
  let top = 0;
  for (let i = 0; i < objs.length; i++) {
    const q = objs[i];
    if (q === o || q.heldBy) continue;
    const qx = footX(q), qz = footZ(q);
    if (Math.abs(q.pos[0] - o.pos[0]) >= hx + qx - 1 || Math.abs(q.pos[2] - o.pos[2]) >= hz + qz - 1) continue;
    const qTop = q.pos[1] + halfHeight(q);
    if (qTop <= o.pos[1] + 0.5) top = Math.max(top, qTop);
  }
  return top + halfHeight(o);
}

// Released objects fall under gravity and come to rest on whatever is below them.
export function settleObjects(world, dt) {
  const objs = world.objects;
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i];
    if (o.heldBy) { o.vy = 0; continue; }
    const y0 = restY(world, o);
    if (o.pos[1] > y0 + 0.01) {
      o.vy -= 9810 * dt;
      o.pos[1] += o.vy * dt;
      if (o.pos[1] <= y0) { o.pos[1] = y0; o.vy = 0; }
    } else { o.pos[1] = Math.max(o.pos[1], y0); o.vy = 0; }
  }
}
