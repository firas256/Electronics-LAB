// Robotics Lab — where things are on the bench, without a renderer: pin positions of every module (taken from its
// real 3D view, so they match the wires the scene draws), poses, grid snapping and breadboard mounting.
// Used by the controller (Node-testable) and the scene. Units mm; poses { x, z, rot } with rot in degrees about +Y
// (counter-clockwise seen from above, the same convention as phys/world.js and three.js rotation.y).
import { createModuleView } from '../../models/index.js';
import { MODULE, defaultProps } from '../../manifest.js';

export const PITCH = 2.54;
export const BB_TOP = 8.5;              // a half breadboard's top surface (models/modules-power.js BB.H)
const HOLE_TOL = 0.7;                   // a pin within this distance of a hole goes into it (mm)
const MOVING = new Set(['car_2wd', 'car_4wd', 'balance_bot']);

export const isMovingKit = type => MOVING.has(type);
export const isBreadboard = type => type === 'breadboard_half';

// ---------- poses ----------
export function rotY(deg, x, z) {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [x * c + z * s, -x * s + z * c];
}
export function toWorld(pose, x, z) {
  const [wx, wz] = rotY(pose.rot || 0, x, z);
  return [pose.x + wx, pose.z + wz];
}
export function toLocal(pose, x, z) {
  return rotY(-(pose.rot || 0), x - pose.x, z - pose.z);
}
export const snap = v => Math.round(v / PITCH) * PITCH;
export const normRot = r => ((Math.round(r) % 360) + 360) % 360;

// ---------- pin layout per type (cached) ----------
const cache = new Map();
// local pin attach points { pinId: [x, y, z] } and the module's footprint, from its 3D view
export function layoutOf(type, props) {
  const P = { ...defaultProps(type), ...(props || {}) };
  const key = type + '|' + JSON.stringify(P);
  let L = cache.get(key);
  if (L) return L;
  const def = MODULE[type];
  const size = def?.size || [20, 20, 10];
  let pins = {};
  try {
    const view = createModuleView({ id: '_layout', type, props: P, state: {}, phys: {}, env: {}, status: {} }, { quality: 'low', device: () => null });
    for (const [id, v] of Object.entries(view.pins || {})) pins[id] = [v.x, v.y, v.z];
    view.dispose();
  } catch {
    pins = headerPins(def);
  }
  L = { type, pins, w: size[0], d: size[1], h: size[2] };
  if (cache.size > 400) cache.clear();
  cache.set(key, L);
  return L;
}
// fallback: pins spread along the manifest header sides at 2.54 mm
function headerPins(def) {
  const out = {};
  if (!def) return out;
  const [w, d] = def.size;
  for (const h of def.headers || []) {
    const n = h.pins.length;
    h.pins.forEach((id, i) => {
      const t = (i - (n - 1) / 2) * PITCH;
      if (h.side === 'top') out[id] = [t, 2, -d / 2 + 1.5];
      else if (h.side === 'bottom') out[id] = [t, 2, d / 2 - 1.5];
      else if (h.side === 'left') out[id] = [-w / 2 + 1.5, 2, t];
      else out[id] = [w / 2 - 1.5, 2, t];
    });
  }
  return out;
}

// ---------- breadboards ----------
// holes of a breadboard in its own frame: [{ id, x, z }]
function holesOf(type) {
  const L = layoutOf(type, {});
  return (L.holes ||= Object.entries(L.pins).map(([id, p]) => ({ id, x: p[0], z: p[2] })));
}
function nearestHole(holes, x, z) {
  let best = null, bd = Infinity;
  for (const h of holes) {
    const d = (h.x - x) ** 2 + (h.z - z) ** 2;
    if (d < bd) { bd = d; best = h; }
  }
  return best ? { hole: best, dist: Math.sqrt(bd) } : null;
}
// Can this module be plugged into a breadboard at all? (boards with female headers, kits, actuators on cables and
// wiring parts can't; everything else is decided by whether its pins land on holes)
export function mountable(type) {
  const def = MODULE[type];
  if (!def || def.kit || def.wiring || def.actuator) return false;
  return !['uno', 'mega'].includes(type);
}

// Where would this module go if dropped at `pose`? Snaps to the 2.54 mm grid, or — over a breadboard — to the
// breadboard's holes, and says which holes its pins would go into.
// → { pose, bb: id | null, ok, pins: { pinId: holeId } | null, holes: [{ x, z, ok }] (world), why }
export function fitDrop(project, type, props, pose, ignoreId = null) {
  const L = layoutOf(type, props);
  const rot = normRot(pose.rot || 0);
  const base = { x: snap(pose.x), z: snap(pose.z), rot };
  const bbs = (project?.devices || []).filter(d => isBreadboard(d.type) && d.id !== ignoreId);
  if (!mountable(type) || !bbs.length) return { pose: base, bb: null, ok: false, pins: null, holes: [], why: null };
  const pinIds = Object.keys(L.pins);
  for (const bb of bbs) {
    const bp = { x: bb.pose?.x || 0, z: bb.pose?.z || 0, rot: bb.pose?.rot || 0 };
    const bl = layoutOf(bb.type, bb.props);
    const [cx, cz] = toLocal(bp, pose.x, pose.z);
    if (Math.abs(cx) > bl.w / 2 + 2 || Math.abs(cz) > bl.d / 2 + 2 || !pinIds.length) continue;
    const holes = holesOf(bb.type);
    // pin positions in the breadboard's frame for the unsnapped pose
    const rel = { x: cx, z: cz, rot: rot - bp.rot };
    const local = pinIds.map(id => { const p = L.pins[id]; return toWorld(rel, p[0], p[2]); });
    // shift so the first pin sits exactly in its nearest hole
    const n0 = nearestHole(holes, local[0][0], local[0][1]);
    const dx = n0 ? n0.hole.x - local[0][0] : 0, dz = n0 ? n0.hole.z - local[0][1] : 0;
    const used = new Set();
    for (const d of project.devices) {
      if (d.id === ignoreId || d.mount?.dev !== bb.id) continue;
      for (const h of Object.values(d.mount.pins || {})) used.add(h);
    }
    const pins = {}, out = [];
    let ok = true, why = null;
    local.forEach(([x, z], i) => {
      const n = nearestHole(holes, x + dx, z + dz);
      const good = !!n && n.dist <= HOLE_TOL && !used.has(n.hole.id) && !Object.values(pins).includes(n.hole.id);
      if (good) pins[pinIds[i]] = n.hole.id;
      else { ok = false; why ||= !n || n.dist > HOLE_TOL ? 'Its pins do not line up with the breadboard holes here.' : 'Some of those holes are already taken by another part.'; }
      const [wx, wz] = toWorld(bp, n && n.dist <= HOLE_TOL ? n.hole.x : x + dx, n && n.dist <= HOLE_TOL ? n.hole.z : z + dz);
      out.push({ x: wx, z: wz, ok: good });
    });
    const [wx, wz] = toWorld(bp, cx + dx, cz + dz);
    return { pose: { x: wx, z: wz, rot }, bb: bb.id, ok, pins: ok ? pins : null, holes: out, why };
  }
  return { pose: base, bb: null, ok: false, pins: null, holes: [], why: null };
}

// ---------- what sits on what ----------
// height of a device's base above the bench: on a breadboard it sits on the breadboard's top
export function baseHeight(project, d) {
  if (d.mount?.dev) return BB_TOP;
  if (isBreadboard(d.type) || MODULE[d.type]?.kit) return 0;
  for (const bb of project?.devices || []) {
    if (!isBreadboard(bb.type) || bb.id === d.id) continue;
    const [x, z] = toLocal(bb.pose || { x: 0, z: 0, rot: 0 }, d.pose?.x || 0, d.pose?.z || 0);
    if (Math.abs(x) < 41 && Math.abs(z) < 27.5) return BB_TOP;
  }
  return 0;
}

// ---------- robots that drive: what rides on them ----------
export const JUMPER_MM = 200;           // a standard Dupont jumper wire is about 20 cm long

// Is the bench point (x, z) on a driving robot's chassis? (inside its footprint, in the robot's own frame)
export function onChassis(kit, x, z) {
  const [w, d] = MODULE[kit.type]?.size || [0, 0];
  const [lx, lz] = toLocal(kit.pose || { x: 0, z: 0, rot: 0 }, x, z);
  return Math.abs(lx) <= w / 2 && Math.abs(lz) <= d / 2;
}
// What rides a robot car or balance bot when it drives, as on a real robot: a part rides only when it sits on the
// chassis (its centre inside the robot's footprint) or is plugged into a breadboard that does. Parts elsewhere on
// the bench stay put, even when they are wired to the robot (those wires stretch). → Map(devId → kitId)
export function ridersOf(project) {
  const out = new Map(), devs = project?.devices || [];
  const kits = devs.filter(d => isMovingKit(d.type));
  if (!kits.length) return out;
  for (const d of devs) {
    if (MODULE[d.type]?.kit || d.mount?.dev) continue;
    const k = kits.find(kit => onChassis(kit, d.pose?.x || 0, d.pose?.z || 0));
    if (k) out.set(d.id, k.id);
  }
  for (const d of devs) if (d.mount?.dev && out.has(d.mount.dev)) out.set(d.id, out.get(d.mount.dev));
  return out;
}
// where a bench point carried by a robot ends up when the robot moves from pose `from` to pose `to`
export function carried(from, to, x, z) {
  const [lx, lz] = toLocal(from, x, z);
  return toWorld(to, lx, lz);
}

// world pin positions of a project device: { pinId: [x, y, z] }
export function worldPins(project, d) {
  const L = layoutOf(d.type, d.props), pose = d.pose || { x: 0, z: 0, rot: 0 }, y0 = baseHeight(project, d), out = {};
  for (const [id, p] of Object.entries(L.pins)) {
    const [x, z] = toWorld(pose, p[0], p[2]);
    out[id] = [x, p[1] + y0, z];
  }
  return out;
}

// A balance bot's body pitches about its wheel axle; what rides on it leans with it. The point p ([x, y, z], where it
// would be with the body upright) of a robot at `kit` ({ x, z, rot } degrees) whose axle is at height `axleY`, with the
// body pitched by `lean` radians (its rotation about its own x axis) → [x, y, z]
export function leanPoint(kit, axleY, lean, p) {
  const h = ((kit.rot || 0) * Math.PI) / 180, ax = Math.cos(h), az = -Math.sin(h);      // the body's x axis
  const vx = p[0] - (kit.x || 0), vy = p[1] - axleY, vz = p[2] - (kit.z || 0);
  // Rodrigues: v cos a + (k × v) sin a + k (k · v)(1 − cos a), with k = (ax, 0, az)
  const c = Math.cos(lean), s = Math.sin(lean), dot = ax * vx + az * vz;
  const cx = -az * vy, cy = az * vx - ax * vz, cz = ax * vy;
  return [
    (kit.x || 0) + vx * c + cx * s + ax * dot * (1 - c),
    axleY + vy * c + cy * s,
    (kit.z || 0) + vz * c + cz * s + az * dot * (1 - c),
  ];
}

// The free place nearest to (x, z) for a part whose footprint is [x0, x1, z0, z1] around its centre: no overlap with
// any of `boxes` ([minX, maxX, minZ, maxZ] each), searched ring by ring on a `step` grid up to `max` mm away and kept
// inside `bounds` ({ x0, x1, z0, z1 }) when given, and only where keep(x, z) says yes when given (a robot's deck: the
// part's centre stays on its chassis) → { x, z } | null
export function freeSpot(foot, x, z, boxes, { bounds = null, step = 5.08, max = 600, keep = null } = {}) {
  const [x0, x1, z0, z1] = foot, e = bounds;
  const clear = (px, pz) => {
    if (e && (px + x0 < e.x0 || px + x1 > e.x1 || pz + z0 < e.z0 || pz + z1 > e.z1)) return false;
    if (keep && !keep(px, pz)) return false;
    for (const o of boxes) if (px + x0 <= o[1] && px + x1 >= o[0] && pz + z0 <= o[3] && pz + z1 >= o[2]) return false;
    return true;
  };
  if (clear(x, z)) return { x, z };
  const n = Math.ceil(max / step);
  let best = null, bd = Infinity, last = n;
  const at = (i, j) => { const d = i * i + j * j; if (d < bd && clear(x + i * step, z + j * step)) { bd = d; best = [i, j]; } };
  for (let r = 1; r <= last; r++) {
    for (let i = -r; i <= r; i++) { at(i, -r); at(i, r); }
    for (let j = -r + 1; j < r; j++) { at(-r, j); at(r, j); }
    // a spot on a later ring can still be nearer than this ring's corners
    if (best && last === n) last = Math.min(n, Math.ceil(r * Math.SQRT2));
  }
  return best ? { x: x + best[0] * step, z: z + best[1] * step } : null;
}
