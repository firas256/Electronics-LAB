// Robotics Lab — serial robot arms (arm_4dof, arm_6dof). Geometry per CONTRACTS §8:
//   base yaw ψ = servoBase − 90 (about +Y, + = left; ψ = 0 reaches along −Z), shoulder pivot at height h0,
//   upper-arm elevation α = servoShoulder, forearm elevation φ2 = α + servoElbow − 180,
//   4dof: tip = S + l1·dir(α) + (l2 + l3)·dir(φ2);  6dof: φ3 = φ2 + servoWrist − 90, tip = … + l2·dir(φ2) + l3·dir(φ3),
//   roll = servoRoll − 90, jaw gap = 50 mm · clamp((120 − grip) / 90, 0, 1).
// Statics: each pitch joint carries the weight of everything beyond it: τ = g · Σ m · (horizontal lever).
// Mass model: links (g per mm by material), each servo where it sits (elbow servo at the elbow, wrist servo at
// the wrist, roll and grip servos in the hand), payload at the tip.
// Memory: stepArm runs 1000 times per simulated second, so it allocates nothing in the usual case. Forward
// kinematics, loads, the collision sample points and the outputs in dev.phys are written into buffers kept in the
// arm's state (dev.phys.joints / tip / gripPoint / torques are the same objects every step: read them, don't keep
// them). Only rare events (a grab, a collision message, pushing a block) allocate.
import { MODULE } from '../manifest.js';
import { servoParams, SERVO_TYPES, LINK_G_PER_MM, G, DEG, KGCM, clamp, kgcm, volts } from './params.js';
import { pulseToCommand } from './servo.js';
import { halfHeight, width, solidBoxes } from './world.js';

const KEYS4 = ['BASE', 'SHOULDER', 'ELBOW', 'GRIP'];
const KEYS6 = ['BASE', 'SHOULDER', 'ELBOW', 'WRIST', 'ROLL', 'GRIP'];
const GRIP_LEVER = 0.015;          // m, servo horn to jaw contact (gear-driven jaws)
const GRIP_MU = 0.5;               // printed jaws on a plastic/wood block
const MARGIN = 1.25;               // 25 % extra for acceleration, friction and battery sag
const STEADY = 2;                  // a servo holding a weight for long should stay under half its stall torque (heat, sag)
const JAW_BACK = 15;               // mm from the tip back to the middle of the jaws (where objects sit)

export function armGeometry(kit) {
  const P = kit.props || {}, six = kit.type === 'arm_6dof';
  const keys = six ? KEYS6 : KEYS4;
  const servos = {};
  for (const k of keys) servos[k] = P['servo' + k[0] + k.slice(1).toLowerCase()] || 'servo_mg996r';
  return {
    six, keys, servos, h0: P.h0 ?? 70, l1: P.l1 ?? 105, l2: P.l2 ?? 100, l3: P.l3 ?? 70,
    lin: LINK_G_PER_MM[P.material] ?? LINK_G_PER_MM.pla, payloadG: P.payload ?? 0,
  };
}


const newFK = () => ({
  psi: 0, alpha: 0, phi2: 0, phi3: 0, roll: 0, plane: { S: [0, 0], E: [0, 0], W: [0, 0], T: [0, 0] },
  shoulder: [0, 0, 0], elbow: [0, 0, 0], wrist: [0, 0, 0], tip: [0, 0, 0], axis: [0, 0, 0], right: [0, 0, 0],
});
// p2 = p1 + (cos e, sin e)·k  (a point further along a link in the arm plane)
function along(out, p, e, k) { out[0] = p[0] + Math.cos(e) * k; out[1] = p[1] + Math.sin(e) * k; }
// plane point (reach r, height y) → kit-local 3-D point, with h = (−sin ψ, −cos ψ)
function to3(out, h0, h1, p) { out[0] = h0 * p[0]; out[1] = p[1]; out[2] = h1 * p[0]; }

// Forward kinematics from servo angles (deg). Points are kit-local mm; `plane` holds (reach, height) pairs.
// `out` (an earlier result) is filled in place instead of allocating a new one.
export function armFK(geo, a, out = newFK()) {
  const psi = ((a.base ?? 90) - 90) * DEG, alpha = (a.shoulder ?? 90) * DEG;
  const phi2 = alpha + ((a.elbow ?? 90) - 180) * DEG;
  const phi3 = geo.six ? phi2 + ((a.wrist ?? 90) - 90) * DEG : phi2;
  const { S, E, W, T } = out.plane;
  S[0] = 0; S[1] = geo.h0;
  along(E, S, alpha, geo.l1);
  along(W, E, phi2, geo.l2);
  if (geo.six) along(T, W, phi3, geo.l3); else along(T, E, phi2, geo.l2 + geo.l3);
  const h0 = -Math.sin(psi), h1 = -Math.cos(psi);
  const end = geo.six ? phi3 : phi2;
  out.psi = psi; out.alpha = alpha; out.phi2 = phi2; out.phi3 = phi3;
  out.roll = geo.six ? ((a.roll ?? 90) - 90) * DEG : 0;
  to3(out.shoulder, h0, h1, S); to3(out.elbow, h0, h1, E); to3(out.wrist, h0, h1, W); to3(out.tip, h0, h1, T);
  const ax = out.axis, r = out.right;
  ax[0] = h0 * Math.cos(end); ax[1] = Math.sin(end); ax[2] = h1 * Math.cos(end);
  r[0] = Math.cos(psi); r[1] = 0; r[2] = -Math.sin(psi);
  return out;
}

// Gravity torque on each pitch joint (N·m, + = towards a larger servo angle) and the inertia (kg·m²) each
// joint servo has to swing. Point masses (kg) in the arm plane, each with the deepest joint it hangs from
// (1 shoulder, 2 elbow, 3 wrist): links (as rods), the elbow / wrist / roll / grip servos where they sit, the payload
// at the tip. `out` (an earlier result) is filled in place.
const servoMassKg = (geo, k) => servoParams(geo.servos[k])?.massG / 1000 || 0;
const newLoads = () => ({ shoulder: 0, elbow: 0, wrist: 0, J: { base: 0, shoulder: 0, elbow: 0, wrist: 0 } });
// scratch for one armLoads call: the point masses as columns (m, x, y, deepest joint, rod length)
const MAXM = 8, ACC = {
  m: new Float64Array(MAXM), x: new Float64Array(MAXM), y: new Float64Array(MAXM), lvl: new Uint8Array(MAXM), len: new Float64Array(MAXM),
  n: 0, px: new Float64Array(4), py: new Float64Array(4), tq: new Float64Array(4), J: new Float64Array(4),
};
function addMass(m, x, y, lvl, len) {
  const i = ACC.n++;
  ACC.m[i] = m; ACC.x[i] = x; ACC.y[i] = y; ACC.lvl[i] = lvl; ACC.len[i] = len;
}
export function armLoads(geo, fk, payloadKg, out = newLoads()) {
  const { S, E, W, T } = fk.plane, lin = geo.lin / 1000;
  ACC.n = 0;
  addMass(geo.l1 * lin, (S[0] + E[0]) / 2, (S[1] + E[1]) / 2, 1, geo.l1);
  addMass(servoMassKg(geo, 'ELBOW'), E[0], E[1], 1, 0);
  if (geo.six) {
    const c3 = Math.cos(fk.phi3), s3 = Math.sin(fk.phi3);
    addMass(geo.l2 * lin, (E[0] + W[0]) / 2, (E[1] + W[1]) / 2, 2, geo.l2);
    addMass(servoMassKg(geo, 'WRIST'), W[0], W[1], 2, 0);
    addMass(geo.l3 * lin, (W[0] + T[0]) / 2, (W[1] + T[1]) / 2, 3, geo.l3);
    addMass(servoMassKg(geo, 'ROLL'), W[0] + c3 * (geo.l3 * 0.25), W[1] + s3 * (geo.l3 * 0.25), 3, 0);
    addMass(servoMassKg(geo, 'GRIP'), W[0] + c3 * (geo.l3 * 0.6), W[1] + s3 * (geo.l3 * 0.6), 3, 0);
    addMass(payloadKg, T[0], T[1], 3, 0);
  } else {
    addMass(geo.l2 * lin, (E[0] + W[0]) / 2, (E[1] + W[1]) / 2, 2, geo.l2);
    addMass(geo.l3 * lin, (W[0] + T[0]) / 2, (W[1] + T[1]) / 2, 2, geo.l3);
    addMass(servoMassKg(geo, 'GRIP'), W[0], W[1], 2, 0);
    addMass(payloadKg, T[0], T[1], 2, 0);
  }
  const { px, py, tq, J } = ACC;
  px[1] = S[0]; py[1] = S[1]; px[2] = E[0]; py[2] = E[1]; px[3] = W[0]; py[3] = W[1];
  tq.fill(0); J.fill(0);
  let Jbase = 0;
  for (let i = 0; i < ACC.n; i++) {
    const m = ACC.m[i], x = ACC.x[i], y = ACC.y[i], len = ACC.len[i];
    const rodJ = len ? m * (len / 1000) ** 2 / 12 : 0;
    for (let l = 1; l <= ACC.lvl[i]; l++) {
      const dx = (x - px[l]) / 1000, dy = (y - py[l]) / 1000;
      tq[l] -= G * m * dx;
      J[l] += m * (dx * dx + dy * dy) + rodJ;
    }
    Jbase += m * (x / 1000) ** 2;
  }
  out.shoulder = tq[1]; out.elbow = tq[2]; out.wrist = tq[3];
  out.J.base = Jbase; out.J.shoulder = J[1]; out.J.elbow = J[2]; out.J.wrist = J[3];
  return out;
}

export function createArm() {
  return {
    good: null, prevGap: 50, hold: null, warn: null, letGo: null, weakT: 0,
    // reused every step (see "Memory" above): sample points now and one step ago, and their world positions
    pts: pointBuf(), prevPts: pointBuf(), wpts: pointBuf(),
    geo: null, geoType: null, geoKey: null, subs: {}, sst: {}, ang: {}, fk: newFK(), frame: newFrame(),
    loads: newLoads(), gp: [0, 0, 0], torques: null,
  };
}

const jointName = k => k.toLowerCase();
const MOVING = ['BASE', 'SHOULDER', 'ELBOW', 'WRIST', 'ROLL'];   // joints a collision stops (the gripper has its own stops)
const JAW_LEN = 30;                // mm, length of the jaws back from the tip
const JAW_AT = [0, JAW_LEN / 2, JAW_LEN];   // jaw sample stations back from the tip
const STEP_MM = 12;                // spacing of the collision sample points along links
const PUSH_MU = 0.4;               // friction of a block sliding on the bench (for "can the arm shove it?")

// Kit geometry, rebuilt only when the kit's type or one of the props it depends on changes.
const GEO_PROPS = ['servoBase', 'servoShoulder', 'servoElbow', 'servoWrist', 'servoRoll', 'servoGrip', 'h0', 'l1', 'l2', 'l3', 'material', 'payload'];
function geometryOf(kit, st) {
  const P = kit.props || {};
  let same = st.geo !== null && st.geoType === kit.type;
  for (let i = 0; same && i < GEO_PROPS.length; i++) same = st.geoKey[i] === P[GEO_PROPS[i]];
  if (!same) {
    const geo = armGeometry(kit);
    geo.names = geo.keys.map(jointName);
    geo.moving = MOVING.filter(k => geo.keys.includes(k));
    st.geo = geo; st.geoType = kit.type; st.geoKey = GEO_PROPS.map(k => P[k]);
    st.torques = geo.six ? { shoulder: 0, elbow: 0, wrist: 0 } : { shoulder: 0, elbow: 0 };
  }
  return st.geo;
}

// Collision sample points: a growable structure of arrays (x, y, z, part) so a step adds no garbage.
const UPPER = 0, LINK = 1, PALM = 2, CENTRE = 3, JAW = 4;
function pointBuf(cap = 64) {
  return { n: 0, x: new Float64Array(cap), y: new Float64Array(cap), z: new Float64Array(cap), part: new Uint8Array(cap) };
}
function reserve(b, n) {
  if (n <= b.x.length) return;
  let cap = b.x.length * 2;
  while (cap < n) cap *= 2;
  for (const k of ['x', 'y', 'z']) { const a = new Float64Array(cap); a.set(b[k]); b[k] = a; }
  const p = new Uint8Array(cap); p.set(b.part); b.part = p;
}
function pushPt(b, x, y, z, part) {
  if (b.n === b.x.length) reserve(b, b.n + 1);
  b.x[b.n] = x; b.y[b.n] = y; b.z[b.n] = z; b.part[b.n] = part; b.n++;
}
// points every STEP_MM from (ax, ay, az) to (bx, by, bz), both ends included
function seg(b, ax, ay, az, bx, by, bz, part) {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay, bz - az) / STEP_MM));
  reserve(b, b.n + n + 1);
  const X = b.x, Y = b.y, Z = b.z, P = b.part;
  for (let i = 0, j = b.n; i <= n; i++, j++) {   // written in place (a call per point would box its numbers)
    X[j] = ax + (bx - ax) * i / n; Y[j] = ay + (by - ay) * i / n; Z[j] = az + (bz - az) * i / n; P[j] = part;
  }
  b.n += n + 1;
}

// Collision sample points (kit-local mm) of the arm in pose fk, into `b`: links from the elbow outwards, the
// gripper body, its palm (the 15 mm behind the jaws) and the jaws (centre line and both jaw faces).
function armPoints(geo, fk, gap, frame, b) {
  b.n = 0;
  const t = fk.tip, a = fk.axis, r = frame.r, S = fk.shoulder, E = fk.elbow, W = fk.wrist;
  seg(b, S[0], S[1], S[2], E[0], E[1], E[2], UPPER);
  if (geo.six) seg(b, E[0], E[1], E[2], W[0], W[1], W[2], LINK);
  const B = geo.six ? W : E, bodyLen = Math.hypot(t[0] - B[0], t[1] - B[1], t[2] - B[2]);
  const palm = Math.min(JAW_LEN + 15, bodyLen);
  // a point l mm back from the tip along the gripper axis is t − a·l
  seg(b, B[0], B[1], B[2], t[0] - a[0] * palm, t[1] - a[1] * palm, t[2] - a[2] * palm, LINK);
  if (palm > JAW_LEN) {
    seg(b, t[0] - a[0] * palm, t[1] - a[1] * palm, t[2] - a[2] * palm,
      t[0] - a[0] * JAW_LEN, t[1] - a[1] * JAW_LEN, t[2] - a[2] * JAW_LEN, PALM);
  }
  for (let k = 0; k < JAW_AT.length; k++) {
    const l = JAW_AT[k], cx = t[0] - a[0] * l, cy = t[1] - a[1] * l, cz = t[2] - a[2] * l;
    pushPt(b, cx, cy, cz, CENTRE);
    for (let sg = -1; sg <= 1; sg += 2) {
      const o = sg * (gap / 2 + 2);
      pushPt(b, cx + o * r[0], cy + o * r[1], cz + o * r[2], JAW);
    }
  }
}
// kit-local points → world (same as world.js toWorld, without allocating)
function pointsToWorld(pose, from, to) {
  const c = Math.cos(pose.rot * DEG), s = Math.sin(pose.rot * DEG);
  reserve(to, from.n);
  to.n = from.n;
  for (let i = 0; i < from.n; i++) {
    const x = from.x[i], z = from.z[i];
    to.x[i] = pose.x + (x * c + z * s); to.y[i] = from.y[i]; to.z[i] = pose.z + (-x * s + z * c);
  }
}

const TABLE_HIT = Object.freeze({ kind: 'table', msg: 'The arm is pressing on the table and cannot go lower.', fix: 'Raise the shoulder or elbow target so the gripper stays above the table.' });
const BASE_HIT = Object.freeze({ kind: 'base', msg: 'The arm is hitting its own base.', fix: 'Keep the forearm and gripper away from the base: raise the shoulder or open the elbow.' });

// First thing the arm runs into in pose fk: the table, its own base, or a loose object (light ones resting on the
// table are shoved aside when the base servo can push them). Returns { kind, obj?, msg, fix } or null.
// Leaves the sample points of pose fk in st.pts.
function armCollision(kit, st, geo, fk, gap, frame, ctx, held, heldBottom, baseNm) {
  const pose = ctx.pose, world = ctx.world, pts = st.pts;
  armPoints(geo, fk, gap, frame, pts);
  // 1. the table (y = 0); a carried object's bottom counts too
  let minY = Infinity;
  for (let i = 0; i < pts.n; i++) { const y = pts.y[i]; if (y < minY || y !== y) minY = y; }
  if (minY < -0.01 || heldBottom < -0.01) return TABLE_HIT;
  // 2. its own base: the plate (0.72 × the kit width square) up to the turntable, everything beyond the elbow
  const baseHalf = 0.36 * MODULE[kit.type].size[0], baseTop = Math.min(geo.h0 - 20, 40);
  for (let i = 0; i < pts.n; i++) {
    if (pts.part[i] === UPPER) continue;
    const x = pts.x[i], z = pts.z[i];
    if (Math.sqrt(x * x + z * z) < baseHalf && pts.y[i] < baseTop) return BASE_HIT;   // (sqrt: Math.hypot allocates)
  }
  // 3. loose objects (not the one in the gripper); an object standing between open jaws is being grasped, not hit.
  // A sample point that came down through the top face presses on the object: the arm stops. One that came in from
  // the side pushes it along its own motion if the base servo can overcome the friction, else the arm stops.
  const objs = world.objects;
  if (!objs.length) return null;
  const wp = st.wpts, prev = st.prevPts;
  pointsToWorld(pose, pts, wp);
  const t = fk.tip, a = fk.axis, r = frame.r;
  const jx = t[0] - a[0] * JAW_BACK, jy = t[1] - a[1] * JAW_BACK, jz = t[2] - a[2] * JAW_BACK;   // middle of the jaws
  const c = Math.cos(pose.rot * DEG), s = Math.sin(pose.rot * DEG);          // kit → world
  const cl = Math.cos(-pose.rot * DEG), sl = Math.sin(-pose.rot * DEG);      // world → kit
  for (let oi = 0; oi < objs.length; oi++) {
    const ob = objs[oi];
    if (ob === held || ob.heldBy) continue;
    const px = ob.pos[0], py = ob.pos[1], pz = ob.pos[2];
    const hx = ob.size[0] / 2, hz = ob.kind === 'cube' ? ob.size[1] / 2 : ob.size[0] / 2, hh = halfHeight(ob);   // footprint(ob)
    const dx = px - pose.x, dz = pz - pose.z;
    const lx = dx * cl + dz * sl, ly = py, lz = -dx * sl + dz * cl;           // toLocal(pose, ob.pos)
    const across = (lx - jx) * r[0] + (ly - jy) * r[1] + (lz - jz) * r[2];
    const between = (width(ob) <= gap + 1 || ob.id === st.letGo) && Math.abs(across) < Math.max(gap, width(ob)) / 2;
    let found = false, above = false, hwx = 0, hwz = 0, mx = 0, mz = 0;
    for (let i = 0; i < wp.n; i++) {
      if (above || (between && pts.part[i] !== UPPER && pts.part[i] !== LINK)) continue;   // jaws and palm around what they grasp
      const wx = wp.x[i], wy = wp.y[i], wz = wp.z[i];
      if (!(Math.abs(wx - px) < hx && Math.abs(wz - pz) < hz && Math.abs(wy - py) < hh)) continue;
      let qx = wx, qy = wy, qz = wz;                                           // where this point was a step ago
      if (i < prev.n) {
        const x = prev.x[i], z = prev.z[i];
        qx = pose.x + (x * c + z * s); qy = prev.y[i]; qz = pose.z + (-x * s + z * c);
      }
      found = true; hwx = wx; hwz = wz; mx = wx - qx; mz = wz - qz; above = qy - py >= hh - 0.5;
    }
    if (!found) continue;
    const name = ob.kind;
    const resting = py - hh < 0.5;
    const pushNm = PUSH_MU * ob.mass / 1000 * G * Math.hypot(lx, lz) / 1000;
    if (above) return { kind: 'object', obj: ob, msg: `The gripper is pressing on the ${name}.`, fix: `Open the gripper before lowering it over the ${name}, or raise the arm.` };
    if (!resting || pushNm > baseNm) return { kind: 'object', obj: ob, msg: `The arm is pushing against the ${name} and cannot move it.`, fix: `Lift the arm over the ${name} or move around it.` };
    // slide it along the pusher's motion until the point is just outside its footprint (shallower axis if not moving)
    const d0 = hwx - px, d1 = hwz - pz;
    let sx, sz;
    if (Math.hypot(mx, mz) > 1e-6) {
      const m0 = mx / Math.hypot(mx, mz), m1 = mz / Math.hypot(mx, mz);
      let k = Infinity;
      if (Math.abs(m0) > 1e-6) k = Math.min(k, (hx + Math.sign(m0) * d0) / Math.abs(m0));
      if (Math.abs(m1) > 1e-6) k = Math.min(k, (hz + Math.sign(m1) * d1) / Math.abs(m1));
      sx = m0 * (k + 0.5); sz = m1 * (k + 0.5);
    } else if (hx - Math.abs(d0) < hz - Math.abs(d1)) {
      sx = -Math.sign(d0 || 1) * (hx - Math.abs(d0) + 0.5); sz = 0;
    } else {
      sx = 0; sz = -Math.sign(d1 || 1) * (hz - Math.abs(d1) + 0.5);
    }
    const tx = px + sx, tz = pz + sz;
    const blocked = solidBoxes(world).some(b => tx + hx > b.min[0] && tx - hx < b.max[0] && tz + hz > b.min[2] && tz - hz < b.max[2] && b.max[1] > 0.5);
    if (blocked) return { kind: 'object', obj: ob, msg: `The arm is pushing the ${name} against something solid.`, fix: `Lift the arm over the ${name} or move around it.` };
    ob.pos[0] = tx; ob.pos[2] = tz;
  }
  return null;
}

const findObj = (world, id) => {
  for (let i = 0; i < world.objects.length; i++) if (world.objects[i].id === id) return world.objects[i];
  return null;
};
const contactAngle = w => 120 - 90 * w / 50;       // grip servo angle at which the jaws touch an object of width w
function readAngles(geo, sst, out) {
  for (let i = 0; i < geo.keys.length; i++) out[geo.names[i]] = sst[geo.keys[i]].angle;
  return out;
}
// height (kit-local y) of a carried object's centre: jaw middle + its offset in the gripper frame
const heldY = (fk, fr, off) => (fk.tip[1] - fk.axis[1] * JAW_BACK) + off[0] * fr.a[1] + off[2] * fr.u[1];

export function stepArm(kit, st, ctx) {
  const geo = geometryOf(kit, st), keys = geo.keys, subs = st.subs, sst = st.sst;
  for (let i = 0; i < keys.length; i++) { const k = keys[i], d = ctx.sub(k); subs[k] = d; sst[k] = d && ctx.st(d); }
  for (let i = 0; i < keys.length; i++) if (!sst[keys[i]]) return;
  const world = ctx.world, pose = ctx.pose;
  const held = st.hold ? findObj(world, st.hold.id) : null;
  const heldHalf = held ? halfHeight(held) : 0;
  const grip = sst.GRIP, gap = 50 * clamp((120 - grip.angle) / 90, 0, 1);
  const moving = geo.moving;

  // 1. collisions: the table, the arm's own base and loose objects stop the joints where they were last free
  const vBase = Number.isFinite(subs.BASE.drive?.vSupply) ? subs.BASE.drive.vSupply : sst.BASE.p.vRef;
  const baseNm = sst.BASE.p.torqueNm(vBase);
  const ang = readAngles(geo, sst, st.ang);
  const fk = armFK(geo, ang, st.fk), frame = gripFrame(fk, st.frame);
  const hit = armCollision(kit, st, geo, fk, gap, frame, ctx, held, held ? heldY(fk, frame, st.hold.off) - heldHalf : Infinity, baseNm);
  let moved = false;
  if (hit && st.good) {
    for (let i = 0; i < moving.length; i++) { const k = moving[i]; sst[k].angle = st.good[k]; sst[k].omega = 0; }
    readAngles(geo, sst, ang); armFK(geo, ang, fk); gripFrame(fk, frame);
    moved = true;
  }
  st.blocked = !!hit;
  if (!hit) {
    const good = st.good || (st.good = {});
    for (let i = 0; i < moving.length; i++) good[moving[i]] = sst[moving[i]].angle;
  }

  // 2. gripper: jaw gap, picking up, squeezing, slipping, releasing. `cmd` is where the grip servo is told to go
  // (null while it is limp); contactAngle(w) is the servo angle at which the jaws touch an object of width w.
  const gp = st.gp;                                        // middle of the jaws, kit-local
  for (let i = 0; i < 3; i++) gp[i] = fk.tip[i] - fk.axis[i] * JAW_BACK;
  const cmd = grip.holding && grip.cmd !== null ? pulseToCommand(grip.p, grip.cmd) : null;
  grip.load.hi = null;
  if (held) {
    const w = width(held);
    grip.load.hi = contactAngle(w);                        // jaws stop on the object
    const needNm = held.mass / 1000 * G / (2 * GRIP_MU) * GRIP_LEVER;
    // squeeze: what the servo pushes with once the jaws rest on the object (while they are still closing in, the
    // servo is braking towards its target and the object is not loaded yet). A grip that stays too weak for 50 ms
    // lets the object slide out.
    const resting = grip.angle >= grip.load.hi - 0.05;
    st.weakT = resting && cmd !== null && Math.max(0, grip.motorNm) < needNm * 0.9 ? st.weakT + ctx.dt : 0;
    if (gap > w + 2 || (cmd !== null && cmd < contactAngle(w) - 0.5)) release(st, held, null);   // opened on purpose
    else if (cmd === null) release(st, held, ctx, `The ${held.kind} dropped out of the gripper: the grip servo stopped holding (no signal or no power).`, 'Keep sending servo pulses and keep the servo supply up while carrying something.');
    else if (st.weakT > 0.05) release(st, held, ctx);
    else {                                                 // carried along: its centre follows the jaws
      const o = st.hold.off, c = Math.cos(pose.rot * DEG), s = Math.sin(pose.rot * DEG);
      const x = gp[0] + o[0] * frame.a[0] + o[2] * frame.u[0], y = gp[1] + o[0] * frame.a[1] + o[2] * frame.u[1];
      const z = gp[2] + o[0] * frame.a[2] + o[2] * frame.u[2];
      held.pos[0] = pose.x + (x * c + z * s); held.pos[1] = y; held.pos[2] = pose.z + (-x * s + z * c);
    }
  } else {
    if (st.letGo) {                                         // after a release, the jaws must open past it first
      const ob = findObj(world, st.letGo);
      if (!ob || gap > width(ob) + 2) st.letGo = null;
    }
    const cl = Math.cos(-pose.rot * DEG), sl = Math.sin(-pose.rot * DEG);
    for (let oi = 0; oi < world.objects.length; oi++) {
      const ob = world.objects[oi];
      if (ob.heldBy || ob.id === st.letGo) continue;
      const w = width(ob);
      if (w > 49) continue;
      const dx = ob.pos[0] - pose.x, dz = ob.pos[2] - pose.z;
      const r0 = (dx * cl + dz * sl) - gp[0], r1 = ob.pos[1] - gp[1], r2 = (-dx * sl + dz * cl) - gp[2];   // toLocal − jaws
      const reach = Math.max(halfHeight(ob), w / 2) + 6;
      if (Math.hypot(r0, r1, r2) > reach) continue;
      if (st.prevGap < w) continue;                          // jaws were already shut: they push on it, no grip
      grip.load.hi = contactAngle(w);
      if (gap <= w + 0.5 && cmd !== null && cmd > contactAngle(w)) {   // closing on it
        ob.heldBy = kit.id;
        const a = frame.a, u = frame.u;
        st.hold = { id: ob.id, off: [r0 * a[0] + r1 * a[1] + r2 * a[2], 0, r0 * u[0] + r1 * u[1] + r2 * u[2]], rot: (ob.rot || 0) - yawOf(frame) - pose.rot };
      }
      break;
    }
  }
  if (grip.load.hi !== null && grip.angle > grip.load.hi + 1) grip.load.hi = null;   // never snap through
  st.prevGap = gap;
  const nowHeld = st.hold ? findObj(world, st.hold.id) : null;
  if (nowHeld) nowHeld.rot = wrapDeg(st.hold.rot + yawOf(frame) + pose.rot);

  // 3. loads for the next step: gravity and inertia on every joint servo
  const L = armLoads(geo, fk, nowHeld ? nowHeld.mass / 1000 : 0, st.loads);
  sst.BASE.load.inertia = L.J.base;
  sst.SHOULDER.load.active = L.shoulder; sst.SHOULDER.load.inertia = L.J.shoulder;
  sst.ELBOW.load.active = L.elbow; sst.ELBOW.load.inertia = L.J.elbow;
  if (sst.WRIST) { sst.WRIST.load.active = L.wrist; sst.WRIST.load.inertia = L.J.wrist; }

  // this step's sample points become "a step ago" for the next one
  if (moved) armPoints(geo, fk, gap, frame, st.pts);
  const pts = st.pts; st.pts = st.prevPts; st.prevPts = pts;
  if (!hit) st.warn = null;
  else if (st.warn?.msg !== hit.msg || st.warn?.fix !== hit.fix) st.warn = { msg: hit.msg, fix: hit.fix };
  const ph = kit.phys || (kit.phys = {});
  ph.joints = ang;
  ph.tip = fk.tip;
  ph.gripPoint = gp;
  ph.gapMm = gap;
  ph.holding = st.hold ? st.hold.id : null;
  ph.blocked = st.blocked;
  const tq = st.torques;
  tq.shoulder = L.shoulder / KGCM; tq.elbow = L.elbow / KGCM;
  if (geo.six) tq.wrist = L.wrist / KGCM;
  ph.torques = tq;
}

const wrapDeg = d => d - 360 * Math.floor((d + 180) / 360);
// gripper frame: a along the jaws, r across the jaws (turned by the wrist roll), u = a × r; into `out`
const newFrame = () => ({ a: null, r: [0, 0, 0], u: [0, 0, 0] });
function crossInto(o, a, b) {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  o[0] = x; o[1] = y; o[2] = z;
}
function gripFrame(fk, out = newFrame()) {
  const a = fk.axis, r0 = fk.right, u0 = out.u;
  crossInto(u0, a, r0);
  const c = Math.cos(fk.roll), s = Math.sin(fk.roll), r = out.r;
  for (let i = 0; i < 3; i++) r[i] = r0[i] * c + u0[i] * s;
  crossInto(out.u, a, r);
  out.a = a;
  return out;
}
// yaw (deg about +Y, kit-local) of the line across the jaws: a gripped block turns with it
const yawOf = fr => Math.atan2(-fr.r[2], fr.r[0]) / DEG;

function release(st, obj, ctx, msg, fix) {
  obj.heldBy = null; obj.vy = 0;
  st.hold = null; st.letGo = obj.id; st.weakT = 0;
  if (ctx) ctx.event('warn', msg || `The ${obj.kind} slipped out of the gripper: it was not squeezed hard enough.`,
    fix || 'Command the gripper a little more closed than the object, or use a stronger grip servo.');
}

// ---------- torque check (build sheet) ----------
const article = name => (/^[AEFHILMNORSX]/i.test(name) ? 'an' : 'a');
export function armReport(kit, sub) {
  const geo = armGeometry(kit);
  const reachFk = armFK(geo, { base: 90, shoulder: 0, elbow: 180, wrist: 90, roll: 90 });
  const payloadKg = geo.payloadG / 1000;
  const L = armLoads(geo, reachFk, payloadKg);
  const joints = [], notes = [];
  let assumed = false, stallSum = 0;
  for (const k of geo.keys) {
    const dev = sub(k);
    const type = dev?.type || geo.servos[k];
    const p = servoParams(type);
    if (!p) continue;
    const vs = dev?.drive?.vSupply;
    const v = Number.isFinite(vs) && vs > 0.5 ? vs : (assumed = true, 5);
    stallSum += p.stallAAt(v);
    let need, why;
    if (k === 'BASE') { need = L.J.base * 15; why = 'to swing the arm'; }
    else if (k === 'GRIP') { need = payloadKg * G / (2 * GRIP_MU) * GRIP_LEVER; why = `to hold ${geo.payloadG} g`; }
    else if (k === 'ROLL') { need = (payloadKg + (servoParams(geo.servos.GRIP)?.massG || 0) / 1000) * G * 0.01; why = 'to turn the gripper'; }
    else { need = Math.abs(L[jointName(k)]); why = 'at full reach'; }
    const have = p.torqueNm(v), ok = have >= need * MARGIN;
    const J = k[0] + k.slice(1).toLowerCase();
    let note;
    if (ok) {
      note = `${J} needs ${kgcm(need)} ${why}; the ${p.short} gives ${kgcm(have)} at ${volts(v)} (${(have / Math.max(need, 1e-9)).toFixed(1)}× margin).`;
      // joints that hold a weight: above half the stall torque a hobby servo heats up and sags under a steady load
      if (k !== 'BASE' && k !== 'ROLL' && have < need * STEADY) {
        const steady = SERVO_TYPES.map(servoParams).filter(q => q.torqueNm(v) >= need * STEADY).sort((a, b) => a.torqueNm(v) - b.torqueNm(v))[0];
        note += ` Holding it there for long keeps the servo above half its stall torque, so it runs hot and sags: keep holds short${steady && steady.type !== type ? ` or use ${article(steady.short)} ${steady.short}` : ''}.`;
      }
    }
    else {
      const better = SERVO_TYPES.map(servoParams).filter(q => q.torqueNm(v) >= need * MARGIN).sort((a, b) => a.torqueNm(v) - b.torqueNm(v))[0];
      const fix = better ? `use ${article(better.short)} ${better.short}` : 'no hobby servo here is strong enough: shorten the links, use lighter links or a smaller payload';
      note = have >= need
        ? `${J} needs ${kgcm(need)} ${why} and the ${p.short} gives only ${kgcm(have)} at ${volts(v)}, less than 25 % spare → ${fix}`
        : `${J} needs ${kgcm(need)} ${why} but the ${p.short} gives ${kgcm(have)} at ${volts(v)} → ${fix}`;
    }
    joints.push({ dev: kit.id, joint: jointName(k), servo: type, volts: v, needKgCm: need / KGCM, haveKgCm: have / KGCM, needNm: need, haveNm: have, ok, note });
  }
  if (assumed) notes.push(`${kit.label || kit.id}: the servo supply voltage is not known yet (run the simulation), so torques assume 5 V.`);
  notes.push(`${kit.label || kit.id}: if all ${geo.keys.length} servos stall together they draw about ${stallSum.toFixed(1)} A. Power them from a supply rated for at least ${Math.ceil(stallSum * 2) / 2} A, never from the board's 5 V pin.`);
  return { joints, notes };
}

// ---------- workspace (for the app overlay) ----------
export function armReach(kit) {
  const geo = armGeometry(kit), points = [];
  let maxReachMm = 0;
  for (let b = 0; b <= 180; b += 20) {
    for (let s = 0; s <= 180; s += 12) {
      for (let e = 0; e <= 180; e += 12) {
        const fk = armFK(geo, { base: b, shoulder: s, elbow: e, wrist: 90, roll: 90 });
        if (Math.min(fk.elbow[1], fk.wrist[1], fk.tip[1]) < 0) continue;
        points.push(fk.tip);
        maxReachMm = Math.max(maxReachMm, Math.hypot(fk.tip[0], fk.tip[2]));
      }
    }
  }
  return { points, maxReachMm };
}

