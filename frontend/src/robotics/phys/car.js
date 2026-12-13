// Robotics Lab — differential-drive robot cars (car_2wd with a caster, car_4wd skid-steer).
// Body: forward speed v and yaw rate Ω (no sideways sliding). Each side's wheels are driven by their TT motors
// (torque from drive.i, see motor.js) and touch the floor through a tyre whose grip saturates at μ·N
// (wheels spin when the motors push harder than the tyres can grip, e.g. against a wall). Rolling resistance
// and, for 4WD, the sideways scrubbing of skid steering resist the motion. Everything is solved together with
// one linearly-implicit Euler step (4×4), so stiff tyre/friction terms stay stable at dt = 1 ms.
// Geometry follows CONTRACTS §2: size[0] along X (the axle direction), size[1] along Z, forward = −Z;
// pose.heading is measured like the arm's ψ (0 = facing −Z, + = turned left / counter-clockwise from above).
import { MODULE } from '../manifest.js';
import { G, DEG, solve, sech2 } from './params.js';
import { outputTorqueInto, writeMotorPhys } from './motor.js';
import { solidBoxes, footX, footZ } from './world.js';
import { sonarRange, lineReadingInto } from './sensors.js';

const MU = 0.9, MU_SIDE = 0.6, CRR = 0.03, SLIP_V = 0.02;

export function carGeometry(kit) {
  const P = kit.props || {}, [W, D, H] = MODULE[kit.type].size, four = kit.type === 'car_4wd';
  return {
    four, W, D, H, r: (P.wheelD ?? 65) / 2, track: W - 26, mass: (P.mass ?? (four ? 900 : 600)) / 1000,
    sides: four ? { L: ['FL', 'RL'], R: ['FR', 'RR'] } : { L: ['ML'], R: ['MR'] },
    driveFrac: four ? 1 : 0.85,            // the 2WD caster carries ~15 % of the weight
    wheelbase: four ? D * 0.6 : 0,
    sonar: [0, 45, -D / 2 - 2],
    line: [-15, 0, 15].map(x => [x, 0, -D / 2 + 15]),
  };
}

// The car steps 1000 times per simulated second, so everything it needs per step is made once here and reused:
// the geometry (rebuilt only when the kit's props change), the motor lists, the 4×4 system, the sensor rays and
// the outputs it publishes (dev.phys.pose and dev.phys.wheels are the same objects every step, updated in place).
export function createCar(kit, pose) {
  return {
    x: pose.x, z: pose.z, heading: pose.rot, v: 0, Om: 0, w: { L: 0, R: 0 }, ang: {}, bumped: false, push: null,
    buf: {
      geo: null, geoKey: [null, undefined, undefined],
      mot: { L: [motorSlot(), motorSlot()], R: [motorSlot(), motorSlot()] }, n: { L: 0, R: 0 },
      y: [0, 0, 0, 0], b: [0, 0, 0, 0], dy: [0, 0, 0, 0], A: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]],
      heavy: [], origin: [0, 0, 0], dir: [0, 0, 0],
      pose: { x: 0, z: 0, heading: 0 }, wheels: null,
    },
  };
}
const motorSlot = () => ({ dev: null, ms: null, key: '' });
function geometryOf(kit, buf) {
  const P = kit.props || {}, k = buf.geoKey;
  if (buf.geo && k[0] === kit.type && k[1] === P.wheelD && k[2] === P.mass) return buf.geo;
  k[0] = kit.type; k[1] = P.wheelD; k[2] = P.mass;
  return (buf.geo = carGeometry(kit));
}
const SIDES = ['L', 'R'], OT = { tau: 0, dtau: 0, i: 0 }, NO_OTHERS = [];
// Σ output torque of one side's motors at wheel speed w, and its slope (into T)
function sideTorque(list, n, w, T) {
  let tau = 0, dtau = 0;
  for (let j = 0; j < n; j++) { const o = outputTorqueInto(list[j].ms.p, list[j].dev.drive, w, 0.01, OT); tau += o.tau; dtau += o.dtau; }
  T.tau = tau; T.dtau = dtau;
}
const TL = { tau: 0, dtau: 0 }, TR = { tau: 0, dtau: 0 };

export function stepCar(kit, st, ctx) {
  const buf = st.buf, g = geometryOf(kit, buf), dt = ctx.dt;
  const motors = buf.mot, cnt = buf.n;
  for (let si = 0; si < 2; si++) {
    const s = SIDES[si], keys = g.sides[s], list = motors[s];
    let n = 0;
    for (let j = 0; j < keys.length; j++) {
      const k = keys[j], dev = ctx.sub(k), ms = dev && ctx.st(dev);
      if (ms) { const slot = list[n++]; slot.dev = dev; slot.ms = ms; slot.key = k; }
    }
    cnt[s] = n;
  }
  if (!cnt.L || !cnt.R) return;
  const m = g.mass, r = g.r / 1000, b = g.track / 1000;
  const Iz = m * (g.W * g.W + g.D * g.D) / 12e6;
  if (st.push) applyPush(st);
  const Fmax = MU * g.driveFrac * m * G / 2, kSlip = Fmax / SLIP_V;
  const p0 = motors.L[0].ms.p;
  const Jw = cnt.L * (p0.Jm * p0.gear * p0.gear + 0.5 * 0.025 * r * r);
  const Froll = CRR * m * G, tScrub = g.four ? MU_SIDE * m * G * g.wheelbase / 2000 : 0;

  const y = buf.y;
  y[0] = st.w.L; y[1] = st.w.R; y[2] = st.v; y[3] = st.Om;
  sideTorque(motors.L, cnt.L, y[0], TL); sideTorque(motors.R, cnt.R, y[1], TR);
  const sL = r * y[0] - (y[2] - y[3] * b / 2), sR = r * y[1] - (y[2] + y[3] * b / 2);
  const FL = Fmax * Math.tanh(sL / SLIP_V), FR = Fmax * Math.tanh(sR / SLIP_V);
  const kL = kSlip * sech2(sL / SLIP_V), kR = kSlip * sech2(sR / SLIP_V);
  const dRoll = Froll * sech2(y[2] / 0.002) / 0.002, dScrub = tScrub * sech2(y[3] / 0.02) / 0.02;
  // linearly-implicit Euler: (M − dt·J)·Δy = dt·f, with f the forces and J = ∂f/∂y (rows: wheel L, wheel R, v, Ω)
  const f = buf.b, A = buf.A;
  f[0] = (TL.tau - r * FL) * dt;
  f[1] = (TR.tau - r * FR) * dt;
  f[2] = (FL + FR - Froll * Math.tanh(y[2] / 0.002)) * dt;
  f[3] = ((FR - FL) * b / 2 - tScrub * Math.tanh(y[3] / 0.02)) * dt;
  let a = A[0];
  a[0] = Jw - dt * (TL.dtau - r * r * kL); a[1] = 0 - dt * 0; a[2] = 0 - dt * (r * kL); a[3] = 0 - dt * (-r * kL * b / 2);
  a = A[1];
  a[0] = 0 - dt * 0; a[1] = Jw - dt * (TR.dtau - r * r * kR); a[2] = 0 - dt * (r * kR); a[3] = 0 - dt * (r * kR * b / 2);
  a = A[2];
  a[0] = 0 - dt * (kL * r); a[1] = 0 - dt * (kR * r); a[2] = m - dt * (-kL - kR - dRoll); a[3] = 0 - dt * ((kL - kR) * b / 2);
  a = A[3];
  a[0] = 0 - dt * (-kL * r * b / 2); a[1] = 0 - dt * (kR * r * b / 2); a[2] = 0 - dt * ((kL - kR) * b / 2); a[3] = Iz - dt * (-(kL + kR) * b * b / 4 - dScrub);
  const dy = solve(A, f, buf.dy);
  for (let i = 0; i < 4; i++) y[i] += dy[i];
  st.w.L = y[0]; st.w.R = y[1]; st.v = y[2]; st.Om = y[3];

  // move, then resolve contacts with walls, obstacles and loose objects
  st.heading += st.Om * dt / DEG;
  const psi = st.heading * DEG, fx = -Math.sin(psi), fz = -Math.cos(psi);
  st.x += st.v * fx * dt * 1000;
  st.z += st.v * fz * dt * 1000;
  st.bumped = collide(st, g, ctx.world, m, Iz, ctx.others?.() || NO_OTHERS);

  // motors see their shaft speed (back-EMF) and the load each one carries
  for (let si = 0; si < 2; si++) {
    const s = SIDES[si], F = si === 0 ? FL : FR, list = motors[s], n = cnt[s];
    for (let j = 0; j < n; j++) {
      const { dev, ms, key } = list[j];
      ms.wm = st.w[s] * ms.p.gear;
      ms.thetaM += ms.wm * dt;
      writeMotorPhys(dev, ms, Math.abs(r * F) / n);
      st.ang[key] = ms.thetaM / ms.p.gear;
    }
  }
  senseCar(kit, st, g, ctx);

  const ph = kit.phys || (kit.phys = {}), pose = buf.pose;
  pose.x = st.x; pose.z = st.z; pose.heading = st.heading;
  ph.pose = pose;
  ph.v = st.v * 1000;
  let w = buf.wheels;
  if (g.four) {
    if (!w || !('FL' in w)) w = buf.wheels = { FL: 0, RL: 0, FR: 0, RR: 0 };
    w.FL = st.ang.FL; w.RL = st.ang.RL; w.FR = st.ang.FR; w.RR = st.ang.RR;
  } else {
    if (!w || !('L' in w)) w = buf.wheels = { L: 0, R: 0 };
    w.L = st.ang.ML; w.R = st.ang.MR;
  }
  ph.wheels = w;
  ph.bumped = st.bumped;
}

// A shove from outside (sim.setEnv(carId, 'push', { mmps, degps }), see CONTRACTS §8): the body's forward speed
// jumps by mmps and its turn rate by degps (+ = to the left), as if hit by a hand or another robot. The wheels keep
// turning as they were, so the tyres then slip and drag the body back towards the wheel speed, and the motors and
// gearbox resist being back-driven, exactly as when a real car is pushed.
function applyPush(st) {
  const p = st.push;
  st.push = null;
  st.v += p.mmps / 1000;
  st.Om += p.degps * DEG;
}

// Collision scratch, in Float64Arrays so no number is boxed between the calls (they run for every wall, obstacle
// and object every step): CF = the car's frame (unit axes a0 = car right, a1 = car back, half sizes, mass, yaw
// inertia, heading), OB = the other rectangle (centre, unit axes, half sizes), HIT = the push-out of the last overlap.
const CF = new Float64Array(9), OB = new Float64Array(8), HIT = new Float64Array(3);   // HIT: n0, n1, depth
const A00 = 0, A01 = 1, A10 = 2, A11 = 3, H0 = 4, H1 = 5, MASS = 6, IZ = 7, PSI = 8;
// the other rectangle as an axis-aligned box with corners (min0, min1)–(max0, max1)
function aabb(min0, min1, max0, max1) {
  OB[0] = (min0 + max0) / 2; OB[1] = (min1 + max1) / 2; OB[2] = 1; OB[3] = 0; OB[4] = 0; OB[5] = 1;
  OB[6] = (max0 - min0) / 2; OB[7] = (max1 - min1) / 2;
}
// Separating-axis test of the car's footprint (centre st.x, st.z; frame CF) against OB in the floor plane. On
// overlap it writes the push-out that moves the car clear (normal and depth) into HIT and returns true.
function sat(st) {
  const a00 = CF[A00], a01 = CF[A01], a10 = CF[A10], a11 = CF[A11], h0 = CF[H0], h1 = CF[H1];
  const b00 = OB[2], b01 = OB[3], b10 = OB[4], b11 = OB[5], k0 = OB[6], k1 = OB[7];
  const d0 = st.x - OB[0], d1 = st.z - OB[1];
  let found = false;
  for (let k = 0; k < 4; k++) {                    // the other box's axes first, then the car's
    const n0 = k === 0 ? b00 : k === 1 ? b10 : k === 2 ? a00 : a10, n1 = k === 0 ? b01 : k === 1 ? b11 : k === 2 ? a01 : a11;
    const dist = d0 * n0 + d1 * n1;
    const depth = h0 * Math.abs(a00 * n0 + a01 * n1) + h1 * Math.abs(a10 * n0 + a11 * n1)
      + (k0 * Math.abs(b00 * n0 + b01 * n1) + k1 * Math.abs(b10 * n0 + b11 * n1)) - Math.abs(dist);
    if (depth <= 0) return false;
    if (!found || depth < HIT[2]) {
      found = true; HIT[2] = depth;
      if (dist >= 0) { HIT[0] = n0; HIT[1] = n1; } else { HIT[0] = -n0; HIT[1] = -n1; }
    }
  }
  return true;
}

// Walls, obstacles, heavy objects and other vehicles (`others`: [{ c, ax, half }] footprints) stop the car; light
// objects are shoved along.
function collide(st, g, world, m, Iz, others) {
  const psi = st.heading * DEG;
  CF[A00] = Math.cos(psi); CF[A01] = -Math.sin(psi); CF[A10] = Math.sin(psi); CF[A11] = Math.cos(psi);   // car right, car back
  CF[H0] = g.W / 2; CF[H1] = g.D / 2; CF[MASS] = m; CF[IZ] = Iz; CF[PSI] = psi;
  let hit = false;
  // loose objects where the car is now: light ones are shoved, heavy ones become boxes (after the walls)
  const heavy = st.buf.heavy, objs = world.objects;
  let nHeavy = 0;
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i];
    if (o.heldBy) continue;
    const hx = footX(o), hz = footZ(o);
    aabb(o.pos[0] - hx, o.pos[2] - hz, o.pos[0] + hx, o.pos[2] + hz);
    if (!sat(st)) continue;
    if (o.mass / 1000 < 0.3 * m) { o.pos[0] -= HIT[0] * HIT[2]; o.pos[2] -= HIT[1] * HIT[2]; }   // light: shove it
    else heavy[nHeavy++] = o;
  }
  const boxes = solidBoxes(world);
  for (let i = 0; i < boxes.length; i++) {
    const bx = boxes[i];
    if (!(bx.max[1] > 12)) continue;
    aabb(bx.min[0], bx.min[2], bx.max[0], bx.max[2]);
    if (sat(st)) { hit = true; resolve(st); }
  }
  for (let i = 0; i < nHeavy; i++) {
    const o = heavy[i], hx = footX(o), hz = footZ(o);
    heavy[i] = null;
    aabb(o.pos[0] - hx, o.pos[2] - hz, o.pos[0] + hx, o.pos[2] + hz);
    if (sat(st)) { hit = true; resolve(st); }
  }
  for (let i = 0; i < others.length; i++) {
    const o = others[i], ax = o.ax;
    OB[0] = o.c[0]; OB[1] = o.c[1]; OB[2] = ax[0][0]; OB[3] = ax[0][1]; OB[4] = ax[1][0]; OB[5] = ax[1][1]; OB[6] = o.half[0]; OB[7] = o.half[1];
    if (sat(st)) { hit = true; resolve(st); }
  }
  return hit;
}
// Push the car out along HIT, then remove the approaching speed at the contact point: the corner deepest into the
// box (the middle of the face when a whole face is flush). No bounce.
const CRX = new Float64Array(4), CRZ = new Float64Array(4), CDN = new Float64Array(4);
function resolve(st) {
  const n0 = HIT[0], n1 = HIT[1], a00 = CF[A00], a01 = CF[A01], a10 = CF[A10], a11 = CF[A11], h0 = CF[H0], h1 = CF[H1];
  const m = CF[MASS], Iz = CF[IZ], psi = CF[PSI];
  st.x += n0 * HIT[2]; st.z += n1 * HIT[2];
  let k = 0;
  for (let sx = -1; sx <= 1; sx += 2) for (let sz = -1; sz <= 1; sz += 2, k++) {
    const rx = (a00 * h0 * sx + a10 * h1 * sz) / 1000, rz = (a01 * h0 * sx + a11 * h1 * sz) / 1000;
    CRX[k] = rx; CRZ[k] = rz; CDN[k] = rx * n0 + rz * n1;
  }
  const deepest = Math.min(CDN[0], CDN[1], CDN[2], CDN[3]);
  let sumX = 0, sumZ = 0, cnt = 0;
  for (k = 0; k < 4; k++) if (CDN[k] < deepest + 0.001) { sumX += CRX[k]; sumZ += CRZ[k]; cnt++; }
  const rc0 = sumX / cnt, rc1 = sumZ / cnt;
  const f0 = -Math.sin(psi), f1 = -Math.cos(psi);
  const a = f0 * n0 + f1 * n1, bq = rc1 * n0 - rc0 * n1;
  const un = st.v * a + st.Om * bq;
  if (un < 0) {
    const lam = -un / (a * a / m + bq * bq / Iz);
    st.v += lam * a / m; st.Om += lam * bq / Iz;
  }
}

// kit-local point (x, y, z) of a car at (px, pz) turned by `rot` degrees → world, into out (as world.js toWorld)
function toWorldInto(px, pz, rot, x, y, z, out) {
  const c = Math.cos(rot * DEG), s = Math.sin(rot * DEG);
  out[0] = px + (x * c + z * s); out[1] = y; out[2] = pz + (-x * s + z * c);
  return out;
}
const NO_FLOOR = { floor: false }, LINE_KEYS = ['LSL', 'LSC', 'LSR'];
function senseCar(kit, st, g, ctx) {
  const psi = st.heading * DEG, buf = st.buf;
  const us = ctx.sub('US');
  if (us) {
    const env = us.env || (us.env = {}), o = buf.origin, d = buf.dir;
    toWorldInto(st.x, st.z, st.heading, g.sonar[0], g.sonar[1], g.sonar[2], o);
    d[0] = -Math.sin(psi); d[1] = 0; d[2] = -Math.cos(psi);
    env.distanceMm = sonarRange(ctx.world, o, d, NO_FLOOR);
  }
  for (let i = 0; i < 3; i++) {
    const ls = ctx.sub(LINE_KEYS[i]);
    if (!ls) continue;
    const p = g.line[i], w = toWorldInto(st.x, st.z, st.heading, p[0], p[1], p[2], buf.origin);
    lineReadingInto(ctx.world, w[0], w[2], ls.env || (ls.env = {}));
  }
}
