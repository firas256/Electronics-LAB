// R-phys tests: servos, DC motors, steppers, kits (arm, car, stage, pan-tilt, balance bot), world sensors.
// Usage: node tests/robotics-phys.test.mjs   (exits 0 when everything passes)
import test from 'node:test';
import assert from 'node:assert/strict';
import inspector from 'node:inspector/promises';
import { MODULE, defaultProps } from '../src/robotics/manifest.js';
import { createPhysics } from '../src/robotics/phys/index.js';
import { armFK, armGeometry, armReport } from '../src/robotics/phys/arm.js';
import { balanceReport } from '../src/robotics/phys/balance.js';
import { carGeometry } from '../src/robotics/phys/car.js';
import { raycast, toWorld } from '../src/robotics/phys/world.js';
import { servoParams, motorParams } from '../src/robotics/phys/params.js';
import { outputTorque } from '../src/robotics/phys/motor.js';

const DT = 0.001;

// A hand-made stand-in for RoboticsSim with the same shape: devices Map (kit sub-devices included) + project.
function makeSim(list, world = { kind: 'arena', objects: [], obstacles: [], track: null }) {
  const devices = new Map(), project = { version: 1, devices: [], world };
  const mk = (id, type, props, kitOf) => ({
    id, type, def: MODULE[type], props, label: MODULE[type].name, kitOf, state: {}, drive: {}, phys: {}, env: {}, display: null,
    status: { powered: true, damaged: null, warn: null },
  });
  for (const d of list) {
    const props = { ...defaultProps(d.type), ...(d.props || {}) };
    const dev = mk(d.id, d.type, props, null);
    Object.assign(dev.drive, d.drive || {});
    Object.assign(dev.env, d.env || {});
    devices.set(d.id, dev);
    project.devices.push({ id: d.id, type: d.type, props, pose: d.pose || { x: 0, z: 0, rot: 0 }, mount: null });
    if (MODULE[d.type].subs) for (const s of MODULE[d.type].subs(props)) devices.set(`${d.id}/${s.key}`, mk(`${d.id}/${s.key}`, s.type, defaultProps(s.type), d.id));
  }
  return { devices, project };
}
const run = (phys, seconds, each) => { const n = Math.round(seconds / DT); for (let i = 0; i < n; i++) { each?.(i * DT); phys.step(DT); } };
const pulseFor = (type, deg) => { const p = servoParams(type); return p.minUs + deg / p.range * (p.maxUs - p.minUs); };
const near = (v, want, tol, what) => assert.ok(Math.abs(v - want) <= tol, `${what}: got ${v}, want ${want} ± ${tol}`);

// ---------------------------------------------------------------- servos
function timeTo180(type, v) {
  const sim = makeSim([{ id: 's', type, drive: { pulseUs: pulseFor(type, 90), vSupply: v } }]);
  const phys = createPhysics(sim), s = sim.devices.get('s');
  run(phys, 0.5);
  assert.ok(Math.abs(s.phys.angle - 90) < 1, `starts at 90°, got ${s.phys.angle}`);
  s.drive.pulseUs = pulseFor(type, 180);
  for (let i = 1; i <= 2000; i++) { phys.step(DT); if (s.phys.angle >= 179) return i * DT; }
  return Infinity;
}

test('servo moves 90° → 180° in the datasheet time, slower at 4.8 V than at 6 V', () => {
  const t48 = timeTo180('servo_sg90', 4.8), t6 = timeTo180('servo_sg90', 6);
  // SG90: 0.10 s/60° at 4.8 V, 0.08 s/60° at 6 V → 0.15 s and 0.12 s for 90° (plus a little acceleration)
  assert.ok(t48 >= 0.15 * 0.95 && t48 <= 0.15 * 1.3, `4.8 V took ${t48} s`);
  assert.ok(t6 >= 0.12 * 0.95 && t6 <= 0.12 * 1.3, `6 V took ${t6} s`);
  assert.ok(t48 > t6 * 1.1);
  const tMg = timeTo180('servo_mg996r', 4.8);           // 0.17 s/60° → 0.255 s
  assert.ok(tMg >= 0.255 * 0.95 && tMg <= 0.255 * 1.3, `MG996R took ${tMg} s`);
});

test('servo current: idle, moving, stalled under a load above its torque', () => {
  const sim = makeSim([{ id: 's', type: 'servo_sg90', drive: { pulseUs: pulseFor('servo_sg90', 90), vSupply: 4.8 } }]);
  const phys = createPhysics(sim), s = sim.devices.get('s');
  run(phys, 0.5);
  assert.ok(s.phys.iDemand < 0.02, `idle current ${s.phys.iDemand}`);
  assert.equal(s.phys.stalled, false);
  s.drive.pulseUs = pulseFor('servo_sg90', 150);
  run(phys, 0.05);
  assert.ok(s.phys.iDemand > 0.05 && s.phys.iDemand < 0.66, `moving current ${s.phys.iDemand}`);
  // 3 kg·cm is more than the SG90's 1.8 kg·cm at 4.8 V: it cannot move and draws its stall current
  s.drive.pulseUs = pulseFor('servo_sg90', 30);
  run(phys, 0.3);
  const a0 = s.phys.angle;
  s.env.loadKgCm = 3;
  s.drive.pulseUs = pulseFor('servo_sg90', 170);
  run(phys, 0.5);
  assert.ok(Math.abs(s.phys.angle - a0) < 1, `moved ${s.phys.angle - a0}° under 3 kg·cm`);
  assert.equal(s.phys.stalled, true);
  assert.ok(Math.abs(s.phys.iDemand - 0.656) < 0.02, `stall current ${s.phys.iDemand}`);
  // a 1 kg·cm load is within its torque: it gets there, slower, and (like a real analog servo) stops a few
  // degrees short because its proportional drive needs some error to push against the load
  s.env.loadKgCm = 1;
  run(phys, 1);
  assert.ok(s.phys.angle > 165 && s.phys.angle < 170.5 && !s.phys.stalled, `with 1 kg·cm reached ${s.phys.angle}`);
  const rep = phys.report().joints.find(j => j.dev === 's');
  assert.equal(rep.ok, true, 'an SG90 (1.8 kg·cm at 4.8 V) has enough margin for 1 kg·cm');
});

test('digital servo goes limp ~1 s after the pulses stop; analog servo at once', () => {
  const sim = makeSim([
    { id: 'd', type: 'servo_mg996r', drive: { pulseUs: 1500, vSupply: 5 } },
    { id: 'a', type: 'servo_sg90', drive: { pulseUs: 1500, vSupply: 5 } },
  ]);
  const phys = createPhysics(sim), d = sim.devices.get('d'), a = sim.devices.get('a');
  run(phys, 0.3);
  d.drive.pulseUs = null; a.drive.pulseUs = null;
  run(phys, 0.5);
  assert.equal(d.phys.limp, false);
  assert.equal(a.phys.limp, true);
  run(phys, 0.6);
  assert.equal(d.phys.limp, true);
});

test('servo browns out below 3.5 V', () => {
  const sim = makeSim([{ id: 's', type: 'servo_sg90', drive: { pulseUs: pulseFor('servo_sg90', 150), vSupply: 3.2 } }]);
  const phys = createPhysics(sim), s = sim.devices.get('s');
  run(phys, 0.5);
  assert.equal(s.phys.brownout, true);
  assert.ok(Math.abs(s.phys.angle - 90) < 1);
});

test('continuous servo speed follows the pulse', () => {
  const sim = makeSim([{ id: 'c', type: 'servo_fs90r', drive: { pulseUs: 1500, vSupply: 4.8 } }]);
  const phys = createPhysics(sim), c = sim.devices.get('c');
  const rpmAt = us => { c.drive.pulseUs = us; run(phys, 0.4); return c.phys.rpm; };
  assert.ok(Math.abs(rpmAt(1500)) < 0.5);
  const half = rpmAt(1700), full = rpmAt(2000), back = rpmAt(1300);
  assert.ok(Math.abs(full - 110) < 5, `full speed ${full} rpm (datasheet 110 at 4.8 V)`);
  assert.ok(half > 0.3 * full && half < 0.7 * full, `1700 µs gives ${half} rpm`);
  assert.ok(Math.abs(back + half) < 2, `1300 µs gives ${back} rpm`);
});

// ---------------------------------------------------------------- DC motors
test('TT motor: no-load rpm at 6 V, slows under load, stalls above its stall torque', () => {
  const sim = makeSim([{ id: 'm', type: 'motor_tt', drive: { v: 6 } }]);
  const phys = createPhysics(sim), m = sim.devices.get('m');
  run(phys, 1);
  assert.ok(Math.abs(m.phys.rpm - 200) < 2, `no-load ${m.phys.rpm} rpm`);
  assert.ok(Math.abs(m.phys.motorOmega - m.phys.omega * 48) < 1e-9);
  m.env.loadKgCm = 0.4;                                   // half the 0.8 kg·cm stall torque → about half speed
  run(phys, 1);
  assert.ok(m.phys.rpm > 85 && m.phys.rpm < 115, `half load ${m.phys.rpm} rpm`);
  m.env.loadKgCm = 0.9;
  run(phys, 1);
  assert.equal(m.phys.rpm, 0);
  // stall current through the winding: 6 V / 4 Ω = 1.5 A when the shaft cannot turn
  const p = MODULE.motor_tt.spec;
  assert.ok(Math.abs((6 - 0) / (p.vNom / p.stallA) - 1.5) < 1e-9);
  // the electrical side's current drives the torque when it is given
  m.env.loadKgCm = 0; m.drive = { v: 6, i: 0 };
  run(phys, 1);
  assert.equal(m.phys.rpm, 0, 'no current, no torque');
});

test('N20 encoder counts 2800 per output turn', () => {
  const sim = makeSim([{ id: 'e', type: 'motor_n20_enc', drive: { v: 6 } }]);
  const phys = createPhysics(sim), e = sim.devices.get('e');
  run(phys, 2);
  const turns = e.phys.angle / (2 * Math.PI);
  assert.ok(Math.abs(e.phys.encoderCount - turns * 2800) <= 1);
  assert.ok(Math.abs(e.phys.rpm - 300) < 5, `${e.phys.rpm} rpm`);
});

// ---------------------------------------------------------------- steppers
const HALF = [[1, 0, 0, 0], [1, 1, 0, 0], [0, 1, 0, 0], [0, 1, 1, 0], [0, 0, 1, 0], [0, 0, 1, 1], [0, 0, 0, 1], [1, 0, 0, 1]];
function drive28(seq, rateHz, steps) {
  const sim = makeSim([{ id: 'st', type: 'stepper_28byj48' }]);
  const phys = createPhysics(sim), d = sim.devices.get('st');
  const per = Math.round(1 / rateHz / DT);
  for (let k = 0; k < steps; k++) {
    d.drive.coils = seq[k % seq.length].map(on => on * 0.1);  // 5 V / 50 Ω per energised coil
    run(phys, per * DT);
  }
  run(phys, 0.1);
  return d.phys;
}

test('28BYJ-48 follows half-step and full-step sequences; a wrong coil order buzzes in place', () => {
  const stepDeg = 360 / (32 * 63.684);
  const half = drive28(HALF, 500, 1024);
  assert.ok(Math.abs(half.angle - 1024 * stepDeg / 2) < 0.3, `half-step went ${half.angle}°`);
  assert.equal(half.missed, 0);
  const full = drive28([HALF[1], HALF[3], HALF[5], HALF[7]], 300, 512);
  assert.ok(Math.abs(full.angle - 512 * stepDeg) < 0.3, `full-step went ${full.angle}°`);
  // Stepper.h 4-wire pattern 1010, 0110, 0101, 1001 with the pins in IN1, IN2, IN3, IN4 order instead of IN1, IN3, IN2, IN4
  const wrong = drive28([[1, 0, 1, 0], [0, 1, 1, 0], [0, 1, 0, 1], [1, 0, 0, 1]], 300, 512);
  assert.ok(Math.abs(wrong.angle) < 2, `wrong order moved ${wrong.angle}°`);
  // the same pattern with the right pin order turns properly
  const right = drive28([[1, 1, 0, 0], [0, 1, 1, 0], [0, 0, 1, 1], [1, 0, 0, 1]], 300, 512);
  assert.ok(Math.abs(right.angle - 512 * stepDeg) < 0.3, `right order went ${right.angle}°`);
});

function nema(rate, fullSteps, { micro = 4, amps = 1.0, load = 0, dt = 1e-4 } = {}) {
  const sim = makeSim([{ id: 'n', type: 'stepper_nema17', env: { loadKgCm: load } }]);
  const phys = createPhysics(sim), d = sim.devices.get('n');
  const total = fullSteps * micro, perStep = 1 / (rate * micro);
  let acc = 0, k = 0;
  const set = () => { const a = k / micro * Math.PI / 2; d.drive = { ia: amps * Math.cos(a), ib: amps * Math.sin(a), vSupply: 12 }; };
  set();
  while (k < total) { phys.step(dt); acc += dt; while (acc >= perStep && k < total) { acc -= perStep; k++; set(); } }
  for (let i = 0; i < 2000; i++) phys.step(dt);
  return { ...d.phys, commanded: fullSteps * 1.8 };
}

test('NEMA 17 follows its steps, and misses steps above its pull-out rate or under too much load', () => {
  const ok = nema(400, 200);
  assert.ok(Math.abs(ok.angle - 360) < 1, `400 steps/s went ${ok.angle}°`);
  assert.equal(ok.missed, 0);
  const fast = nema(4000, 400);                            // 1200 rpm on 12 V: back-EMF and inductance win
  assert.ok(fast.missed > 0, 'missed steps at 4000 steps/s');
  assert.ok(Math.abs(fast.angle - fast.commanded) > 30, `fast run ended at ${fast.angle}° of ${fast.commanded}°`);
  const heavy = nema(200, 100, { load: 5 });               // 49 N·cm against 45 N·cm holding (and 1 A, not 1.7 A)
  assert.ok(heavy.missed > 0 || Math.abs(heavy.angle - heavy.commanded) > 10, 'a heavy load makes it lose steps');
});

// ---------------------------------------------------------------- arm
test('arm forward kinematics matches the §8 formulas', () => {
  const dir = (psi, e) => [-Math.sin(psi) * Math.cos(e), Math.sin(e), -Math.cos(psi) * Math.cos(e)];
  const D = Math.PI / 180;
  for (const type of ['arm_4dof', 'arm_6dof']) {
    const geo = armGeometry({ type, props: defaultProps(type) });
    const { h0, l1, l2, l3 } = geo;
    for (const a of [{ base: 90, shoulder: 90, elbow: 90, wrist: 90 }, { base: 30, shoulder: 45, elbow: 120, wrist: 60 },
      { base: 150, shoulder: 120, elbow: 40, wrist: 135 }, { base: 0, shoulder: 10, elbow: 180, wrist: 90 }]) {
      const psi = (a.base - 90) * D, al = a.shoulder * D, p2 = al + (a.elbow - 180) * D, p3 = p2 + (a.wrist - 90) * D;
      const parts = type === 'arm_4dof' ? [[l1, al], [l2 + l3, p2]] : [[l1, al], [l2, p2], [l3, p3]];
      const want = [0, h0, 0];
      for (const [len, e] of parts) dir(psi, e).forEach((v, i) => { want[i] += len * v; });
      const got = armFK(geo, a).tip;
      for (let i = 0; i < 3; i++) assert.ok(Math.abs(got[i] - want[i]) < 1e-9, `${type} ${JSON.stringify(a)} axis ${i}: ${got[i]} vs ${want[i]}`);
    }
  }
  // all servos at 90°: upper arm straight up, forearm horizontal forward (−Z)
  const g4 = armGeometry({ type: 'arm_4dof', props: defaultProps('arm_4dof') });
  const t = armFK(g4, { base: 90, shoulder: 90, elbow: 90 }).tip;
  assert.ok(Math.abs(t[0]) < 1e-9 && Math.abs(t[1] - (70 + 105)) < 1e-9 && Math.abs(t[2] + 170) < 1e-9);
});

test('arm torque check flags an SG90 shoulder on a long arm and passes an MG996R', () => {
  const long = { l1: 200, l2: 200 };
  const sim = makeSim([
    { id: 'weak', type: 'arm_4dof', props: { ...long, servoShoulder: 'servo_sg90' } },
    { id: 'strong', type: 'arm_4dof', props: { ...long, servoShoulder: 'servo_mg996r' } },
  ]);
  const rep = createPhysics(sim).report();
  const weak = rep.joints.find(j => j.dev === 'weak' && j.joint === 'shoulder');
  const strong = rep.joints.find(j => j.dev === 'strong' && j.joint === 'shoulder');
  assert.equal(weak.ok, false);
  assert.match(weak.note, /^Shoulder needs \d+\.\d kg·cm at full reach but the SG90 gives 1\.9 kg·cm at 5 V → use an MG996R$/);
  assert.equal(strong.ok, true);
  assert.ok(Math.abs(weak.needKgCm - strong.needKgCm) < 1e-9, 'a servo does not load its own joint');
  assert.ok(strong.needKgCm > 4 && strong.needKgCm < 7, `need ${strong.needKgCm}`);
  assert.ok(rep.notes.some(n => /draw about/.test(n)));
});

test('gripper picks up a cube, carries it and puts it down somewhere else', () => {
  const props = defaultProps('arm_4dof'), geo = armGeometry({ type: 'arm_4dof', props });
  const gripAt = (sh, el) => { const f = armFK(geo, { base: 90, shoulder: sh, elbow: el }); return f.tip.map((v, i) => v - 15 * f.axis[i]); };
  // find the elbow angle that puts the middle of the jaws 15 mm above the table with the shoulder at 30°
  let lo = 90, hi = 180;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (gripAt(30, m)[1] > 15) hi = m; else lo = m; }
  const elbow = (lo + hi) / 2, gp = gripAt(30, elbow);
  const pose = { x: 100, z: 50, rot: 20 };
  const cubePos = toWorld(pose, gp);
  const sim = makeSim([{ id: 'arm', type: 'arm_4dof', pose }], { kind: 'bench', objects: [{ id: 'c1', kind: 'cube', size: [30, 30, 30], mass: 20, pos: cubePos }], obstacles: [], track: null });
  const phys = createPhysics(sim), arm = sim.devices.get('arm');
  const set = (k, deg) => { const d = sim.devices.get(`arm/${k}`); d.drive = { pulseUs: pulseFor(d.type, deg), vSupply: 5 }; };
  set('BASE', 90); set('SHOULDER', 30); set('ELBOW', elbow); set('GRIP', 30);
  run(phys, 1.5);
  const cube = phys.world.objects[0];
  assert.equal(arm.phys.holding, null);
  assert.ok(Math.abs(cube.pos[1] - 15) < 1e-6, 'cube still on the table');
  set('GRIP', 110);                                        // close: the jaws stop on the 30 mm cube
  run(phys, 0.5);
  assert.equal(arm.phys.holding, 'c1');
  assert.ok(Math.abs(arm.phys.gapMm - 30) < 0.5, `gap ${arm.phys.gapMm}`);
  assert.equal(sim.devices.get('arm/GRIP').phys.stalled, true, 'squeezing the cube stalls the grip servo');
  set('SHOULDER', 80); set('BASE', 130);
  run(phys, 1.5);
  assert.equal(arm.phys.holding, 'c1');
  assert.ok(cube.pos[1] > 80, `cube lifted to ${cube.pos[1]}`);
  const carried = [cube.pos[0], cube.pos[2]];
  assert.ok(Math.hypot(carried[0] - cubePos[0], carried[1] - cubePos[2]) > 50, 'cube carried away');
  set('GRIP', 30);                                         // open: it drops onto the table
  run(phys, 0.6);
  assert.equal(arm.phys.holding, null);
  assert.ok(Math.abs(cube.pos[1] - 15) < 1e-6, `cube landed at y = ${cube.pos[1]}`);
  assert.ok(Math.hypot(cube.pos[0] - carried[0], cube.pos[2] - carried[1]) < 1);
});

test('arm cannot push the gripper through the table', () => {
  const sim = makeSim([{ id: 'arm', type: 'arm_4dof' }], { kind: 'bench', objects: [], obstacles: [], track: null });
  const phys = createPhysics(sim), arm = sim.devices.get('arm');
  const set = (k, deg) => { const d = sim.devices.get(`arm/${k}`); d.drive = { pulseUs: pulseFor(d.type, deg), vSupply: 5 }; };
  set('BASE', 90); set('SHOULDER', 20); set('ELBOW', 60); set('GRIP', 60);
  run(phys, 1.5);
  assert.equal(arm.phys.blocked, true);
  assert.ok(arm.phys.tip[1] > -1 && arm.phys.tip[1] < 3, `tip at y = ${arm.phys.tip[1]}`);
  assert.ok(phys.warnings.some(w => w.dev === 'arm' && /table/.test(w.msg)));
  const reach = phys.reach('arm');
  assert.ok(reach.points.length > 500 && reach.points.every(p => p[1] >= 0));
  assert.ok(Math.abs(reach.maxReachMm - (105 + 100 + 70)) < 15, `max reach ${reach.maxReachMm}`);
});

// ---------------------------------------------------------------- car
const ARENA = (extra = {}) => ({ kind: 'arena', objects: [], obstacles: [], track: null, ...extra });
function car(world, vL, vR, pose) {
  const sim = makeSim([{ id: 'car', type: 'car_2wd', pose }], world);
  const phys = createPhysics(sim);
  sim.devices.get('car/ML').drive = { v: vL };
  sim.devices.get('car/MR').drive = { v: vR };
  return { sim, phys, car: sim.devices.get('car') };
}

test('car drives straight with equal wheel speeds and turns with unequal ones', () => {
  const a = car(ARENA(), 6, 6);
  run(a.phys, 1.5);
  const p = a.car.phys.pose;
  assert.ok(Math.abs(p.heading) < 1e-6 && Math.abs(p.x) < 1e-6, `drifted: ${JSON.stringify(p)}`);
  // 200 rpm × π × 65 mm ≈ 680 mm/s with no load; rolling resistance takes a little
  assert.ok(a.car.phys.v > 560 && a.car.phys.v < 690, `speed ${a.car.phys.v} mm/s`);
  assert.ok(p.z < -700, `went to z = ${p.z}`);
  const b = car(ARENA(), 3, 6);
  run(b.phys, 1);
  assert.ok(b.car.phys.pose.heading > 30, `left turn heading ${b.car.phys.pose.heading}`);
  const c = car(ARENA(), 6, -6);
  run(c.phys, 1);
  assert.ok(c.car.phys.pose.heading < -90 && Math.hypot(c.car.phys.pose.x, c.car.phys.pose.z) < 20, 'spins on the spot to the right');
});

test('4WD car: skid steering drives straight but needs much more torque to turn', () => {
  const run4 = (vL, vR) => {
    const sim = makeSim([{ id: 'c4', type: 'car_4wd' }], ARENA());
    const phys = createPhysics(sim);
    for (const k of ['FL', 'RL']) sim.devices.get('c4/' + k).drive = { v: vL };
    for (const k of ['FR', 'RR']) sim.devices.get('c4/' + k).drive = { v: vR };
    run(phys, 1);
    return sim.devices.get('c4').phys;
  };
  const straight = run4(6, 6);
  assert.ok(Math.abs(straight.pose.heading) < 1e-6 && straight.v > 500, `4WD straight at ${straight.v} mm/s`);
  assert.ok(['FL', 'RL', 'FR', 'RR'].every(k => Number.isFinite(straight.wheels[k])));
  const turn4 = run4(3, 6).pose.heading, turn2 = (() => { const c = car(ARENA(), 3, 6); run(c.phys, 1); return c.car.phys.pose.heading; })();
  assert.ok(turn4 > 0 && turn4 < turn2, `4WD turned ${turn4}°, 2WD ${turn2}°`);
});

test('car stops at a wall and its motors stall', () => {
  const w = ARENA({ obstacles: [{ x: 0, z: -600, w: 400, d: 40, h: 120 }] });
  const a = car(w, 6, 6);
  run(a.phys, 2.5);
  const g = carGeometry(a.car);
  assert.equal(a.car.phys.bumped, true);
  assert.ok(Math.abs(a.car.phys.pose.z - (-580 + g.D / 2)) < 1, `front at ${a.car.phys.pose.z - g.D / 2}`);
  assert.ok(Math.abs(a.car.phys.v) < 1);
  assert.ok(Math.abs(a.sim.devices.get('car/ML').phys.rpm) < 40, 'wheels nearly stalled against the wall');
});

test('sonar distance equals the raycast, line sensors see the line', () => {
  const w = ARENA({ obstacles: [{ x: 0, z: -600, w: 400, d: 40, h: 120 }], track: { points: [[0, 300], [0, -400]], width: 18, closed: false } });
  const a = car(w, 0, 0, { x: 0, z: 0, rot: 0 });
  run(a.phys, 0.01);
  const g = carGeometry(a.car), o = toWorld({ x: 0, z: 0, rot: 0 }, g.sonar);
  const hit = raycast(a.phys.world, o, [0, 0, -1]);
  assert.ok(Math.abs(a.sim.devices.get('car/US').env.distanceMm - hit.dist) < 1e-9);
  assert.ok(Math.abs(hit.dist - (580 - g.D / 2 - 2)) < 1e-9);
  const ls = k => a.sim.devices.get('car/LS' + k).env;
  assert.equal(ls('C').black, true);
  assert.equal(ls('L').black, false);
  assert.equal(ls('R').black, false);
  assert.ok(ls('C').reflect < 0.1 && ls('L').reflect > 0.8);
  const b = car(w, 0, 0, { x: 15, z: 0, rot: 0 });
  run(b.phys, 0.01);
  assert.equal(b.sim.devices.get('car/LSL').env.black, true, 'left sensor over the line when the car is 15 mm to the right');
  assert.equal(b.sim.devices.get('car/LSC').env.black, false);
});

// ---------------------------------------------------------------- linear stage, pan-tilt
test('linear stage moves by the lead, presses its limit switch; a heavy load back-drives an 8 mm lead', () => {
  const sim = makeSim([{ id: 'ls', type: 'linear_stage', props: { lead: 8, travel: 200 } }]);
  const phys = createPhysics(sim), stage = sim.devices.get('ls'), mot = sim.devices.get('ls/MOT');
  let k = 0;
  const hold = () => { const a = k / 4 * Math.PI / 2; mot.drive = { ia: Math.cos(a), ib: Math.sin(a), vSupply: 12 }; };
  hold();
  run(phys, 0.1);
  const x0 = stage.phys.x;
  for (let i = 0; i < 800; i++) { k--; hold(); run(phys, 0.001); }        // 200 full steps back = 1 turn = 8 mm
  run(phys, 0.2);
  assert.ok(Math.abs(stage.phys.x - (x0 - 8)) < 0.05, `x = ${stage.phys.x}`);
  for (let i = 0; i < 40000 && !stage.phys.atMin; i++) { k--; hold(); run(phys, 0.0005); }
  assert.equal(stage.phys.atMin, true);
  assert.equal(sim.devices.get('ls/MIN').env.pressed, true);
  assert.equal(sim.devices.get('ls/MAX').env.pressed, false);
  // vertical, 5 kg, motor off: an 8 mm lead is not self-locking and beats the detent torque; a 2 mm lead holds
  for (const [lead, slides] of [[8, true], [2, false]]) {
    const s2 = makeSim([{ id: 'v', type: 'linear_stage', props: { lead, vertical: true, load: 5000 } }]);
    const p2 = createPhysics(s2), st2 = s2.devices.get('v');
    run(p2, 2);
    assert.equal(st2.phys.x < 90, slides, `lead ${lead}: x = ${st2.phys.x}`);
  }
});

test('pan-tilt follows its servos; its sonar hears the floor only when aimed steeply down', () => {
  const sim = makeSim([{ id: 'pt', type: 'pan_tilt', props: { payload: 'sonar' } }], ARENA());
  const phys = createPhysics(sim), pt = sim.devices.get('pt');
  sim.devices.get('pt/PAN').drive = { pulseUs: pulseFor('servo_sg90', 120), vSupply: 5 };
  sim.devices.get('pt/TILT').drive = { pulseUs: pulseFor('servo_sg90', 60), vSupply: 5 };
  run(phys, 1);
  assert.ok(Math.abs(pt.phys.pan - 30) < 1 && Math.abs(pt.phys.tilt + 30) < 1);
  assert.ok(pt.phys.ray.hit && Math.abs(pt.phys.ray.hit[1]) < 1e-6, 'aimed at the floor');
  assert.equal(pt.phys.rangeMm, 10000, 'sound hitting the floor at a grazing 30° bounces away: no echo');
  sim.devices.get('pt/TILT').drive = { pulseUs: pulseFor('servo_sg90', 20), vSupply: 5 };
  run(phys, 1);
  const h = pt.phys.ray.origin[1];
  assert.ok(Math.abs(pt.phys.rangeMm - h / Math.sin(-pt.phys.tilt * Math.PI / 180)) < 2, `steeply down: ${pt.phys.rangeMm} mm`);
});

// ---------------------------------------------------------------- balance bot
function balance(control) {
  const sim = makeSim([{ id: 'bb', type: 'balance_bot' }], ARENA());
  const phys = createPhysics(sim), bb = sim.devices.get('bb'), imu = sim.devices.get('bb/IMU');
  const ml = sim.devices.get('bb/ML'), mr = sim.devices.get('bb/MR');
  let maxTilt = 0, angle = null;
  run(phys, 4, t => {
    if (control) {
      // what a sketch computes from the MPU6050: a complementary filter (gyro integrated, slowly pulled towards
      // the accelerometer's pitch), then PD on that angle straight to the motor voltage
      const accAngle = Math.atan2(-imu.env.ay, imu.env.az) * 180 / Math.PI, rate = -imu.env.gx;
      angle = angle === null ? accAngle : 0.995 * (angle + rate * DT) + 0.005 * accAngle;
      const v = Math.max(-6, Math.min(6, 8 * angle + 0.1 * rate));
      ml.drive = { v }; mr.drive = { v };
    }
    if (t > 1) maxTilt = Math.max(maxTilt, Math.abs(bb.phys.tilt));
  });
  return { phys: bb.phys, maxTilt, events: phys.events };
}

test('balance bot falls without control and stays up with a simple PD loop', () => {
  const free = balance(false);
  assert.equal(free.phys.fallen, true);
  const fell = free.events.find(e => /fell over/.test(e.msg));
  assert.ok(fell);
  assert.match(fell.fix, /add Kd \(tilt rate\) so it reacts fast enough, and add a wheel-speed term using the encoders so it does not run away\.$/);
  const pd = balance(true);
  assert.equal(pd.phys.fallen, false);
  assert.ok(pd.maxTilt < 3, `max tilt ${pd.maxTilt}°`);
});

test('reset: full reset restores the design, keepPose keeps poses and loose objects', () => {
  const world = { kind: 'bench', objects: [{ id: 'b', kind: 'ball', size: [40, 40, 40], mass: 30, pos: [0, 100, 0] }], obstacles: [], track: null };
  const sim = makeSim([{ id: 's', type: 'servo_sg90', drive: { pulseUs: pulseFor('servo_sg90', 150), vSupply: 5 } }], world);
  const phys = createPhysics(sim);
  run(phys, 1);
  assert.ok(Math.abs(phys.world.objects[0].pos[1] - 20) < 1e-6, 'the ball fell onto the bench');
  phys.reset({ keepPose: true });
  assert.ok(Math.abs(sim.devices.get('s').phys.angle - 150) < 1 && Math.abs(phys.world.objects[0].pos[1] - 20) < 1e-6);
  phys.reset();
  assert.ok(Math.abs(sim.devices.get('s').phys.angle - 90) < 0.01 && Math.abs(phys.world.objects[0].pos[1] - 100) < 1e-6);
});

test('physics is deterministic', () => {
  const once = () => { const b = car(ARENA(), 5, 4); run(b.phys, 1); return JSON.stringify(b.car.phys.pose); };
  assert.equal(once(), once());
});

// ---------------------------------------------------------------- review fixes (R2)
// A 4-axis arm at `pose` whose open jaws stand around a 30 mm cube, 15 mm above the table (shoulder 30°).
const ARM_POSE = { x: 100, z: 50, rot: 20 };
function armWithCube(cube = {}) {
  const props = defaultProps('arm_4dof'), geo = armGeometry({ type: 'arm_4dof', props });
  const gripAt = (sh, el) => { const f = armFK(geo, { base: 90, shoulder: sh, elbow: el }); return f.tip.map((v, i) => v - 15 * f.axis[i]); };
  let lo = 90, hi = 180;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (gripAt(30, m)[1] > 15) hi = m; else lo = m; }
  const elbow = (lo + hi) / 2;
  const sim = makeSim([{ id: 'arm', type: 'arm_4dof', pose: ARM_POSE }], { kind: 'bench', objects: [{ id: 'c1', kind: 'cube', size: [30, 30, 30], mass: 20, pos: toWorld(ARM_POSE, gripAt(30, elbow)), ...cube }], obstacles: [], track: null });
  const phys = createPhysics(sim);
  const set = (k, deg) => { const d = sim.devices.get(`arm/${k}`); d.drive = { pulseUs: pulseFor(d.type, deg), vSupply: 5 }; };
  set('BASE', 90); set('SHOULDER', 30); set('ELBOW', elbow); set('GRIP', 30);
  run(phys, 1.5);
  return {
    sim, phys, set, arm: sim.devices.get('arm'), cube: phys.world.objects[0], joint: k => sim.devices.get(`arm/${k}`).phys.angle,
    slips: () => phys.events.filter(e => /slipped|dropped/.test(e.msg)),
  };
}

test('gripper: closing just past the cube holds it without a false slip; opening lets go quietly and does not grab again', () => {
  // before: the grab happened while the servo was still braking onto the cube (negative torque read as "slipped"), and
  // every opening was reported as a slip and grabbed the cube again on the way out
  const b = armWithCube();
  assert.equal(b.arm.phys.blocked, false, 'open jaws (and the palm) around the cube do not count as a collision');
  b.set('GRIP', 67);                                       // the jaws touch the 30 mm cube at 66°: 1° more squeezes it
  run(b.phys, 0.5);
  assert.equal(b.arm.phys.holding, 'c1');
  assert.deepEqual(b.slips(), []);
  b.set('SHOULDER', 80); b.set('BASE', 130);
  run(b.phys, 1.5);
  assert.equal(b.arm.phys.holding, 'c1');
  assert.ok(b.cube.pos[1] > 80, `lifted to ${b.cube.pos[1]}`);
  b.set('GRIP', 30);
  let released = false, grabbedAgain = false;
  run(b.phys, 1, () => { if (b.arm.phys.holding === null) released = true; else if (released) grabbedAgain = true; });
  assert.ok(released && !grabbedAgain, 'the opening jaws let go once and do not pick the cube up again');
  assert.deepEqual(b.slips(), [], 'opening on purpose is not a slip');
  assert.ok(Math.abs(b.cube.pos[1] - 15) < 1e-6, 'the cube dropped onto the table');
});

test('gripper: a heavy block slips out of a light squeeze but is held when squeezed hard', () => {
  // squeeze needed = m·g / (2 µ) · lever = 0.3 kg · 9.81 / (2 · 0.5) · 0.015 m = 0.044 N·m; an SG90 at 5 V gives
  // 0.183 N·m at full drive but only 1/7 of it (0.026 N·m) 1° past contact with its 7° proportional band
  const weak = armWithCube({ mass: 300 });
  weak.set('GRIP', 67);
  run(weak.phys, 0.5);
  assert.equal(weak.arm.phys.holding, null);
  assert.equal(weak.slips().length, 1);
  assert.match(weak.slips()[0].msg, /slipped out of the gripper/);
  const firm = armWithCube({ mass: 300 });
  firm.set('GRIP', 110);
  run(firm.phys, 0.5);
  assert.equal(firm.arm.phys.holding, 'c1');
  assert.deepEqual(firm.slips(), []);
});

test('a carried block turns with the base', () => {
  const b = armWithCube();
  b.set('GRIP', 110);
  run(b.phys, 0.5);
  b.set('SHOULDER', 80); b.set('BASE', 130);
  run(b.phys, 1.5);
  assert.equal(b.arm.phys.holding, 'c1');
  const turned = b.joint('BASE') - 90;
  assert.ok(turned > 35 && Math.abs(b.cube.rot - turned) < 0.5, `the cube turned ${b.cube.rot}° with the base (${turned}°)`);
});

test('arm stops at its own base instead of folding through it', () => {
  // upper arm straight up, elbow folding to 0°: the forearm would swing down through the base plate
  const sim = makeSim([{ id: 'arm', type: 'arm_4dof' }], { kind: 'bench', objects: [], obstacles: [], track: null });
  const phys = createPhysics(sim), arm = sim.devices.get('arm');
  const set = (k, deg) => { const d = sim.devices.get(`arm/${k}`); d.drive = { pulseUs: pulseFor(d.type, deg), vSupply: 5 }; };
  set('BASE', 90); set('SHOULDER', 90); set('ELBOW', 0); set('GRIP', 60);
  run(phys, 1.5);
  assert.equal(arm.phys.blocked, true);
  assert.ok(phys.warnings.some(w => w.dev === 'arm' && /own base/.test(w.msg)));
  assert.ok(!phys.warnings.some(w => /table/.test(w.msg)), 'it meets the base before the table');
  const half = 0.36 * MODULE.arm_4dof.size[0], tip = arm.phys.tip;
  assert.ok(Math.hypot(tip[0], tip[2]) >= half || tip[1] >= 40, `the gripper stays out of the base (${tip.map(Math.round)})`);
  assert.ok(arm.phys.joints.elbow > 10, `elbow stopped at ${arm.phys.joints.elbow}°`);
});

test('arm presses on a block from above and stops; swept sideways it pushes a light block along but not a 3 kg one', () => {
  const top = armWithCube();
  top.set('GRIP', 110); top.set('SHOULDER', 80);
  run(top.phys, 0.8);
  const c0 = [...top.cube.pos];
  top.set('SHOULDER', 25);                                 // closed jaws lowered onto the cube
  run(top.phys, 1);
  assert.equal(top.arm.phys.blocked, true);
  assert.ok(top.phys.warnings.some(w => /pressing on the cube/.test(w.msg)));
  assert.deepEqual(top.cube.pos, c0, 'pressed from above, the cube stays put');
  assert.ok(top.joint('SHOULDER') > 30, `the arm stopped on top of it (shoulder ${top.joint('SHOULDER')}°)`);
  // closed jaws at the cube's height 25° to the side, then swept through it: a 20 g cube is pushed along; a 3 kg block
  // needs μ·m·g·r = 0.4 · 3 kg · 9.81 · 0.15 m = 1.8 N·m of base torque, the MG996R base gives ~0.95 N·m
  for (const mass of [20, 3000]) {
    const b = armWithCube({ mass });
    b.set('SHOULDER', 60); run(b.phys, 0.6);
    b.set('GRIP', 110); b.set('BASE', 65); run(b.phys, 0.6);
    b.set('SHOULDER', 30); run(b.phys, 0.8);
    const before = [...b.cube.pos];
    b.set('BASE', 115); run(b.phys, 1.5);
    const moved = Math.hypot(b.cube.pos[0] - before[0], b.cube.pos[2] - before[2]);
    if (mass === 20) {
      assert.ok(Math.abs(b.joint('BASE') - 115) < 1 && !b.arm.phys.blocked, 'a light cube does not stop the arm');
      assert.ok(moved > 50, `the light cube was pushed along (${moved.toFixed(0)} mm)`);
      assert.ok(Math.abs(b.cube.pos[1] - 15) < 1e-6, 'and stays on the table');
    } else {
      assert.equal(b.arm.phys.blocked, true, 'a 3 kg block stops the arm');
      assert.ok(b.joint('BASE') < 90, `base stopped at ${b.joint('BASE')}°`);
      assert.ok(b.phys.warnings.some(w => /pushing against the cube and cannot move it/.test(w.msg)));
      assert.equal(moved, 0);
    }
  }
});

test('cars bump into each other instead of driving through', () => {
  const sim = makeSim([{ id: 'a', type: 'car_2wd', pose: { x: 0, z: 300, rot: 0 } }, { id: 'b', type: 'car_2wd', pose: { x: 0, z: -100, rot: 90 } }], ARENA());
  const phys = createPhysics(sim);
  sim.devices.get('a/ML').drive = { v: 6 }; sim.devices.get('a/MR').drive = { v: 6 };
  run(phys, 3);
  const a = sim.devices.get('a').phys, [W, D] = MODULE.car_2wd.size;
  assert.equal(a.bumped, true);
  // car b is turned 90°, so its width lies along z: car a's nose stops at b's side
  assert.ok(Math.abs(a.pose.z - D / 2 - (-100 + W / 2)) < 2, `car a stopped at z = ${a.pose.z}`);
  assert.ok(Math.abs(sim.devices.get('b').phys.pose.z + 100) < 1e-6, 'the parked car stays where it is');
});

test('SG90 arm, hand calculation: 50 g at the default kit\'s full reach is too much; a 15 cm arm holds it only above half the stall torque', () => {
  // Shoulder torque with the arm stretched out level = Σ mass × lever from the shoulder axis (g·mm / 10 000 = kg·cm).
  // PLA links weigh 0.12 g/mm, every servo 9 g. Default kit: upper arm 105, forearm 100, gripper 70 mm.
  //   upper arm 12.6 g @ 52.5 = 661.5   elbow servo 9 g @ 105 = 945   forearm 12 g @ 155 = 1860
  //   gripper link 8.4 g @ 240 = 2016   grip servo 9 g @ 205 = 1845   cube 50 g @ 275 = 13 750   → 2.108 kg·cm
  // SG90 datasheet: 1.8 kg·cm at 4.8 V, 2.2 kg·cm at 6 V → 1.867 kg·cm at 5 V: it cannot even hold, let alone move.
  const SG = { servoBase: 'servo_sg90', servoShoulder: 'servo_sg90', servoElbow: 'servo_sg90', servoGrip: 'servo_sg90', payload: 50 };
  const sg90At5 = 1.8 + (2.2 - 1.8) * (5 - 4.8) / (6 - 4.8);
  const shoulder = props => armReport({ id: 'arm', type: 'arm_4dof', props: { ...defaultProps('arm_4dof'), ...SG, ...props } }, () => null).joints.find(j => j.joint === 'shoulder');
  const full = shoulder({});
  near(full.needKgCm, (661.5 + 945 + 1860 + 2016 + 1845 + 13750) / 1e4, 0.001, 'default kit, shoulder kg·cm');
  near(full.haveKgCm, sg90At5, 0.001, 'SG90 at 5 V');
  assert.equal(full.ok, false);
  assert.match(full.note, /use an MG996R/);
  // A 15 cm arm (80 + 50 + 20 mm): 9.6 g @ 40 + 9 g @ 80 + 6 g @ 105 + 2.4 g @ 140 + 9 g @ 130 + 50 g @ 150
  //   = 384 + 720 + 630 + 336 + 1170 + 7500 = 10 740 g·mm = 1.074 kg·cm, 58 % of the SG90's stall torque.
  // It clears the 1.25× check, but a hobby servo loaded above half its stall torque all the time runs hot and sags
  // (its analog loop needs a 4° error to push that hard), so the report says to keep holds short or use an MG996R.
  const short = shoulder({ l1: 80, l2: 50, l3: 20 });
  near(short.needKgCm, 10740 / 1e4, 0.001, '15 cm arm, shoulder kg·cm');
  assert.ok(short.needKgCm > sg90At5 / 2, 'more than half the stall torque');
  assert.equal(short.ok, true);
  assert.match(short.note, /runs hot and sags: keep holds short or use an MG996R/);
});

function balanceFrom(motor, tiltDeg, kp = 20, kd = 0.5) {
  const sim = makeSim([{ id: 'bb', type: 'balance_bot', props: { motor } }], ARENA());
  const phys = createPhysics(sim), bb = sim.devices.get('bb'), imu = sim.devices.get('bb/IMU');
  const ml = sim.devices.get('bb/ML'), mr = sim.devices.get('bb/MR');
  bb.phys.tilt = tiltDeg;
  phys.reset({ keepPose: true });                         // start leaning
  let angle = null;
  run(phys, 4, () => {
    const accAngle = Math.atan2(-imu.env.ay, imu.env.az) * 180 / Math.PI, rate = -imu.env.gx;
    angle = angle === null ? accAngle : 0.995 * (angle + rate * DT) + 0.005 * accAngle;
    const v = Math.max(-6, Math.min(6, kp * angle + kd * rate));
    ml.drive = { v }; mr.drive = { v };
  });
  return bb.phys;
}

test('balance bot: the 100 rpm N20 (1:298) is too slow to catch a lean; the 300 rpm N20 and the TT are fast enough', () => {
  // Hand calculation for the default bot (450 g, centre of mass 180 mm up, 42 mm wheels): l = 0.180 − 0.021 = 0.159 m.
  // The lean grows like a capture point, ė = ω·e − v with ω = √(g/l), e = l·sin θ, so the wheels must roll faster than
  // √(g·l)·sin 10° = √(9.81 · 0.159) · 0.174 = 0.217 m/s just to keep up; the report asks for twice that, 0.43 m/s.
  //   N20 1:298: 100 rpm · π · 0.042 m / 60 = 0.22 m/s → too slow
  //   N20 1:100: 300 rpm → 0.66 m/s;  TT 1:48 on 65 mm wheels: 200 rpm → 0.68 m/s
  assert.equal(defaultProps('balance_bot').motor, 'motor_n20_enc', 'the kit comes with motors that can balance it');
  const rep = motor => balanceReport({ id: 'bb', type: 'balance_bot', props: { ...defaultProps('balance_bot'), motor } }).joints[0];
  const slow = rep('motor_n20');
  near(slow.needMs, 2 * Math.sqrt(9.81 * 0.159) * Math.sin(10 * Math.PI / 180), 0.002, 'speed needed (m/s)');
  near(slow.haveMs, 100 * Math.PI * 0.042 / 60, 0.002, 'N20 1:298 top speed (m/s)');
  assert.equal(slow.ok, false);
  assert.match(slow.note, /must reach about 0\.43 m\/s, but N20 \(100 rpm\) motors top out at 0\.22 m\/s at 6 V → use the 300 rpm N20 \(1:100\) or the TT motors\.$/);
  for (const [motor, v] of [['motor_n20_enc', 300 * Math.PI * 0.042 / 60], ['motor_tt', 200 * Math.PI * 0.065 / 60]]) {
    const r = rep(motor);
    assert.equal(r.ok, true, motor);
    near(r.haveMs, v, 0.002, `${motor} top speed (m/s)`);
    assert.ok(r.haveKgCm >= 1.25 * r.needKgCm, `${motor} torque`);
  }
  assert.equal(motorParams('motor_n20_enc').gear, 100);
  // the same saturated PD loop (20 V per degree, 0.5 V per °/s, ±6 V) on the simulated robot agrees
  for (const motor of ['motor_n20_enc', 'motor_tt']) assert.equal(balanceFrom(motor, 10).fallen, false, `${motor} catches a 10° lean`);
  assert.equal(balanceFrom('motor_n20', 5).fallen, true, 'the 100 rpm N20 cannot even catch a 5° lean');
});

test('MG996R draws its datasheet 2.5 A stall current at 6 V (2.0 A at 4.8 V), not 2.5 A scaled up from 4.8 V', () => {
  // before: the stall current was taken as quoted at the first torque-table voltage (4.8 V), giving 3.1 A at 6 V
  const stallAt = v => {
    const sim = makeSim([{ id: 's', type: 'servo_mg996r', drive: { pulseUs: pulseFor('servo_mg996r', 30), vSupply: v } }]);
    const phys = createPhysics(sim), s = sim.devices.get('s');
    run(phys, 0.5);
    s.env.loadKgCm = 15;                                   // more than its 11 kg·cm at 6 V
    s.drive.pulseUs = pulseFor('servo_mg996r', 170);
    run(phys, 0.5);
    assert.equal(s.phys.stalled, true);
    return s.phys.iDemand - servoParams('servo_mg996r').idleA;
  };
  near(stallAt(6), 2.5, 0.02, 'stall current at 6 V (A)');
  near(stallAt(4.8), 2.0, 0.02, 'stall current at 4.8 V (A)');
});

// ---------------------------------------------------------------- coasting and braking (TT 1:48)
test('a TT car coasts to a stop in about 5 cm from 0.5 m/s; a shorted motor (brake) stops it much sooner', () => {
  // TT 1:48: kT = (6 − 4 Ω · 0.18 A) / 1005 rad/s = 5.25 mN·m/A, no-load friction Tf = kT · 0.18 A = 0.95 mN·m at the
  // motor shaft (that no-load current already includes the gearbox's drag). Back-driven by a coasting wheel the
  // gearbox passes that straight through: gear · Tf = 48 · 0.95 mN·m = 0.045 N·m per wheel, 1.4 N of drag on a
  // 32.5 mm wheel. Before, it was scaled by the gearbox efficiency (η ≈ 0.24, fitted to the 0.8 kg·cm stall torque)
  // a second time, 0.011 N·m, and the car rolled ~19 cm.
  const p = motorParams('motor_tt'), w = 15;                               // rad/s at the wheel (0.49 m/s)
  near(-outputTorque(p, {}, w).tau, p.gear * p.frictionNm, 1e-6, 'coasting drag at the wheel (N·m)');
  near(p.gear * p.frictionNm, 0.0454, 0.0005, 'gear · Tf (N·m)');
  // driving and at standstill the gearbox efficiency still applies: stall torque 0.8 kg·cm at 6 V, no-load 200 rpm
  near(outputTorque(p, { v: 6 }, 0.05).tau, 0.8 * 0.0980665, 0.002, 'stall torque at 6 V (N·m), just turning');
  near(outputTorque(p, { v: 6 }, 200 * 2 * Math.PI / 60).tau, 0, 0.002, 'torque at the no-load speed (N·m)');
  const stopFrom = (type, motorDrive) => {
    const sim = makeSim([{ id: 'c', type, pose: { x: 0, z: 800, rot: 0 } }], ARENA());
    const phys = createPhysics(sim), c = sim.devices.get('c');
    const motors = [...sim.devices.values()].filter(d => d.kitOf === 'c' && MODULE[d.type].actuator === 'dc');
    for (const m of motors) m.drive = { v: 4.5 };
    run(phys, 1.5);
    const v0 = c.phys.v, z0 = c.phys.pose.z;
    for (const m of motors) m.drive = motorDrive;
    let n = 0;
    while (Math.abs(c.phys.v) >= 1 && n < 3000) { phys.step(DT); n++; }
    return { v0, t: n * DT, mm: z0 - c.phys.pose.z };
  };
  for (const type of ['car_2wd', 'car_4wd']) {
    const coast = stopFrom(type, {}), brake = stopFrom(type, { v: 0 });   // {}: driver off; v = 0: motor shorted
    near(coast.v0, 465, 15, `${type} speed before stopping (mm/s)`);
    assert.ok(coast.t > 0.12 && coast.t < 0.3 && coast.mm > 25 && coast.mm < 70, `${type} coasts ${coast.t} s, ${coast.mm} mm`);
    assert.ok(brake.t < coast.t / 2 && brake.mm < coast.mm / 2, `${type} brakes in ${brake.t} s / ${brake.mm} mm vs coasting ${coast.t} s / ${coast.mm} mm`);
  }
});

// ---------------------------------------------------------------- memory
// The physics runs 1000 steps per simulated second. Measured with the sampling heap profiler (counts objects the GC
// already collected too) on a 6-axis arm sweeping all its joints: before the buffers were reused it allocated about
// 65 MB per simulated second (sample points, forward kinematics, world transforms, iterators, closures), now ~2.
async function allocatedMBps(stepN, warm = 1500, n = 3000) {
  stepN(warm);                                        // let the JIT settle first
  const session = new inspector.Session();
  session.connect();
  try {
    await session.post('HeapProfiler.startSampling', { samplingInterval: 512, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    stepN(n);
    const { profile } = await session.post('HeapProfiler.stopSampling');
    let bytes = 0;
    const walk = node => { bytes += node.selfSize; node.children.forEach(walk); };
    walk(profile.head);
    return bytes / 1e6 / (n * DT);
  } finally { session.disconnect(); }
}
test('arm physics allocates almost nothing per step (buffers are reused)', async () => {
  const sim = makeSim([{ id: 'arm', type: 'arm_6dof' }], { kind: 'bench', objects: [{ id: 'c', kind: 'cube', size: [25, 25, 25], mass: 20, pos: [0, 12.5, -170] }], obstacles: [], track: null });
  const phys = createPhysics(sim);
  const servos = [...sim.devices.values()].filter(d => d.kitOf === 'arm');
  const pulses = servos.map(d => [d, ...Array.from({ length: 64 }, (_, k) => pulseFor(d.type, 90 + 40 * Math.sin(k / 10 + d.id.length)))]);
  const stepN = n => {
    for (let i = 0; i < n; i++) {
      if (i % 50 === 0) for (const [d, ...ps] of pulses) d.drive = { pulseUs: ps[(i / 50) % 64], vSupply: 6 };
      phys.step(DT);
    }
  };
  const mbps = await allocatedMBps(stepN);
  assert.ok(mbps < 8, `the arm allocated ${mbps.toFixed(1)} MB per simulated second (was ~65 before the buffers were reused)`);
  // the reused outputs still read right
  const arm = sim.devices.get('arm');
  assert.equal(arm.phys.joints, arm.phys.joints);
  assert.ok(Number.isFinite(arm.phys.tip[1]) && Number.isFinite(arm.phys.torques.wrist));
});

// ---------------------------------------------------------------- pushes (R5)
// sim.setEnv(kitId, 'push', { mmps, degps }) sets env.push; the physics applies it once at its next step and clears it.
test('push: a parked car shoved forward jumps to that speed, then its tyres and back-driven gearbox stop it; time and events carry on', () => {
  const a = car(ARENA(), 0, 0);
  for (const k of ['ML', 'MR']) a.sim.devices.get('car/' + k).drive = {};          // driver off: the motors coast
  run(a.phys, 0.2);
  const t0 = a.phys.t, ev = a.phys.events, z0 = a.car.phys.pose.z;
  a.phys.events.push({ t: t0, level: 'info', dev: 'x', msg: 'marker' });
  a.car.env.push = { mmps: 300 };
  a.phys.step(DT);
  assert.equal(a.car.env.push, null, 'the push is used once');
  assert.ok(a.car.phys.v > 250 && a.car.phys.v <= 300, `right after the shove: ${a.car.phys.v} mm/s`);
  near(a.phys.t, t0 + DT, 1e-12, 'physics time carries on');
  assert.equal(a.phys.events, ev);
  assert.ok(ev.some(e => e.msg === 'marker'), 'events are kept');
  run(a.phys, 0.5);
  assert.ok(Math.abs(a.car.phys.v) < 1, `stopped again: ${a.car.phys.v} mm/s`);
  const rolled = z0 - a.car.phys.pose.z;
  assert.ok(rolled > 5 && rolled < 60, `rolled ${rolled} mm forward`);
  // a turn shove (+ = to the left) and the shorthand number (mm/s)
  // a twist (+ = to the left): the wheels must turn against each other through their gearboxes, so the tyres slip and
  // the car stops turning within a few hundredths of a second
  a.car.env.push = { degps: 300 };
  const h0 = a.car.phys.pose.heading;
  run(a.phys, 0.3);
  const turned = a.car.phys.pose.heading - h0;
  assert.ok(turned > 1 && turned < 15, `turned left by ${turned}°`);
  a.car.env.push = -200;
  a.phys.step(DT);
  assert.ok(a.car.phys.v < -150, `a number pushes along: ${a.car.phys.v} mm/s`);
  // a car under power returns to its driving speed
  const b = car(ARENA(), 5, 5);
  run(b.phys, 1);
  const cruise = b.car.phys.v;
  b.car.env.push = { mmps: -300 };
  run(b.phys, 0.01);
  assert.ok(b.car.phys.v < cruise - 100, `knocked back to ${b.car.phys.v} mm/s`);
  run(b.phys, 1);
  near(b.car.phys.v, cruise, 5, 'back at its driving speed (mm/s)');
});

test('push: a balance bot catches a shove; with tilt alone it then runs away and falls, a wheel-speed term from the encoders holds it', () => {
  // the PD loop of the tests above (8 V per degree, 0.1 V per °/s), plus kv volts per m/s of wheel speed measured
  // with the N20 encoders (2800 counts per wheel turn, 21 mm wheel radius)
  const shove = kv => {
    const sim = makeSim([{ id: 'bb', type: 'balance_bot' }], ARENA());
    const phys = createPhysics(sim), bb = sim.devices.get('bb'), imu = sim.devices.get('bb/IMU');
    const ml = sim.devices.get('bb/ML'), mr = sim.devices.get('bb/MR');
    let angle = null, last = null, speed = 0;
    const control = () => {
      const accAngle = Math.atan2(-imu.env.ay, imu.env.az) * 180 / Math.PI, rate = -imu.env.gx;
      angle = angle === null ? accAngle : 0.995 * (angle + rate * DT) + 0.005 * accAngle;
      const c = (ml.phys.encoderCount + mr.phys.encoderCount) / 2;
      if (last !== null) speed += ((c - last) / DT / 2800 * 2 * Math.PI * 0.021 - speed) * 0.05;
      last = c;
      const v = Math.max(-6, Math.min(6, 8 * angle + 0.1 * rate + kv * speed));
      ml.drive = { v }; mr.drive = { v };
    };
    run(phys, 2, control);
    const r = { bb, phys, rate0: bb.phys.tiltRate, t0: phys.t, ev: phys.events.length };
    assert.ok(Math.abs(bb.phys.tilt) < 1 && !bb.phys.fallen, 'balancing before the push');
    bb.env.push = { mmps: 150 };                                  // a poke forward at the centre of mass
    control(); phys.step(DT);
    r.jump = bb.phys.tiltRate - r.rate0;
    r.dt = phys.t - r.t0;
    run(phys, 0.5, control);
    r.caught = !bb.phys.fallen && Math.abs(bb.phys.tiltRate) < 5;
    run(phys, 3.5, control);
    return r;
  };
  const pd = shove(0);
  // The geared rotors (2·Jm·gear²/r², about 4 kg of reflected mass) make the wheels hard to turn: the body mostly
  // pivots about the axle, so the tilt rate jumps by roughly 0.15 m/s ÷ l (0.159 m) ≈ 54 °/s.
  assert.ok(pd.jump > 30 && pd.jump < 60, `tilt rate jumped by ${pd.jump} °/s`);
  near(pd.dt, DT, 1e-12, 'physics time carries on (one step)');
  assert.ok(pd.caught, 'the PD loop catches the lean');
  assert.equal(pd.bb.phys.fallen, true, 'but holding a lean it accelerates away and falls');
  const fell = pd.phys.events.find(e => /fell over/.test(e.msg));
  assert.match(fell.fix, /add a wheel-speed term using the encoders/);
  const kv = shove(8);
  assert.ok(kv.caught);
  assert.equal(kv.bb.phys.fallen, false, 'with the encoders’ wheel speed in the loop it stays up');
  assert.ok(Math.abs(kv.bb.phys.tilt) < 1, `upright again (${kv.bb.phys.tilt}°)`);
  // lying on the floor it ignores pushes
  const pose = { ...pd.bb.phys.pose };
  pd.bb.env.push = { mmps: 500, degps: 90 };
  run(pd.phys, 0.5);
  assert.equal(pd.bb.env.push, null);
  assert.deepEqual(pd.bb.phys.pose, pose, 'a robot lying on the floor stays put');
});

test('balance bot encoders: each N20 counts 2800 per wheel turn relative to the body, both count up rolling forward', () => {
  const sim = makeSim([{ id: 'bb', type: 'balance_bot' }], ARENA());
  const phys = createPhysics(sim), bb = sim.devices.get('bb');
  const ml = sim.devices.get('bb/ML'), mr = sim.devices.get('bb/MR');
  assert.deepEqual(MODULE.balance_bot.subs(defaultProps('balance_bot')).map(s => s.map.C1), ['EL_A', 'ER_A', undefined]);
  run(phys, 0.02);
  const c0 = [ml.phys.encoderCount, mr.phys.encoderCount];
  ml.drive = { v: 3 }; mr.drive = { v: 3 };                       // both wheels forward for 60 ms
  run(phys, 0.06);
  assert.ok(bb.phys.pose.z < 0, 'rolled forward (towards −Z)');
  assert.ok(ml.phys.encoderCount > c0[0] + 50 && mr.phys.encoderCount > c0[1] + 50, `counts ${c0} → ${ml.phys.encoderCount}, ${mr.phys.encoderCount}`);
  for (const [m, k] of [[ml, 'L'], [mr, 'R']]) {
    const want = (bb.phys.wheels[k] - bb.phys.tilt * Math.PI / 180) * 2800 / (2 * Math.PI);   // wheel turned relative to the body
    assert.ok(Math.abs(m.phys.encoderCount - want) <= 1, `${k}: ${m.phys.encoderCount} vs ${want}`);
  }
});

// The car allocated ~19 MB per simulated second (one 2WD car), ~50 MB with three cars, loose objects and a line track:
// fresh arrays and objects in every contact test, the 4×4 solve, each sonar ray and each line-sensor sample. The
// buffers are made once now (measured: about 2.5 and 5 MB per simulated second).
test('car physics allocates little per step (contacts, rays and the solve reuse their buffers)', async () => {
  const world = {
    kind: 'arena', obstacles: [{ x: 0, z: -700, w: 400, d: 40, h: 120 }, { x: 600, z: 0, w: 40, d: 400, h: 120 }],
    objects: [{ id: 'c', kind: 'cube', size: [30, 30, 30], mass: 20, pos: [0, 15, 100] }, { id: 'b', kind: 'ball', size: [40, 40, 40], mass: 2000, pos: [-300, 20, 200] }, { id: 'y', kind: 'cylinder', size: [40, 40, 60], mass: 50, pos: [200, 30, -200] }],
    track: { width: 18, closed: true, points: [[-400, -400], [400, -400], [400, 400], [-400, 400]] },
  };
  const sim = makeSim([{ id: 'car', type: 'car_2wd', pose: { x: 0, z: 300, rot: 0 } }, { id: 'c4', type: 'car_4wd', pose: { x: 300, z: 300, rot: 20 } }, { id: 'p', type: 'car_2wd', pose: { x: -600, z: -600, rot: 30 } }], world);
  const phys = createPhysics(sim);
  const motors = [...sim.devices.values()].filter(d => d.kitOf && MODULE[d.type].actuator === 'dc');
  const drives = [{ v: 5 }, { v: -5 }, { v: 2 }];
  let bumps = 0;
  const stepN = n => {
    for (let i = 0; i < n; i++) {
      if (i % 700 === 0) for (const m of motors) m.drive = /L/.test(m.id.split('/')[1]) ? drives[0] : drives[(i / 700) % 3];
      phys.step(DT);
      if (sim.devices.get('car').phys.bumped) bumps++;
    }
  };
  const mbps = await allocatedMBps(stepN);
  assert.ok(mbps < 15, `three cars allocated ${mbps.toFixed(1)} MB per simulated second (was ~50 before the buffers were reused)`);
  assert.ok(bumps > 0, 'the test drove into things');
  // the reused outputs still read right
  const c = sim.devices.get('car'), pose = c.phys.pose;
  phys.step(DT);
  assert.equal(c.phys.pose, pose, 'dev.phys.pose is updated in place');
  assert.ok(Number.isFinite(pose.x) && Number.isFinite(c.phys.wheels.L) && Number.isFinite(sim.devices.get('car/US').env.distanceMm));
  assert.equal(typeof sim.devices.get('car/LSC').env.black, 'boolean');
});
