// Robotics Lab — mechanics (R-phys). See CONTRACTS.md §7 (actuator hand-off) and §8 (physics and world).
//
//   const phys = createPhysics(sim);   // sim.devices (Map id → runtime device), sim.project.world
//   phys.step(dt)   actuators first (servos, DC motors, steppers), then kits (arms, cars, pan-tilt, stage, balance bot)
//   phys.reset({ keepPose })   back to the start: servos at mid-travel, cars at their project pose, world objects
//                   where the design put them. keepPose (power-cycle): keep the angles/poses already in dev.phys
//                   and leave world objects where they are (anything gripped is let go).
//   phys.world      live world (objects with pos and heldBy, obstacles, track, floor)
//   phys.report()   torque table for the build sheet;  phys.reach(armId) arm workspace points
//   phys.warnings   ongoing problems [{ level, dev, msg, fix }] (recomputed every step)
//   phys.events     one-off happenings [{ t, level, dev, msg, fix }] newest last (capped at 50)
//
// Readings chosen where the contracts leave room (documented for the other areas):
// - Servos read drive.pulseUs/vSupply; without vSupply (a bare test fake) they run at the datasheet voltage.
// - A stand-alone servo, motor or stepper can be loaded by the user with env.loadKgCm (resists motion).
// - DC motors use drive.i when it is a number, otherwise i = (drive.v − kE·ω)/R; no drive → coasting.
// - Steppers derate the commanded coil current with speed (inductance and back-EMF) using drive.vSupply
//   (default 12 V for bipolar motors, 5 V for the 28BYJ-48).
// - Kit poses come from dev.pose or the project's device entry ({ x, z, rot }); cars and the balance bot start
//   there and then keep their own pose in dev.phys.pose.
// - The live world is rebuilt when sim.project.world is replaced by a different object with different content
//   (edit the world immutably, or call reset()); objects keep their live positions otherwise.
// - Motor polarity: drive.v = V(M+) − V(M−) and drive.i flowing M+ → M− turn the output shaft forward; in the
//   cars and the balance bot that rolls that wheel forward on both sides (the kits mirror the right motor).
// - Line sensors get env.reflect (0…1) and env.black (bool); limit switches env.pressed; sonars env.distanceMm
//   (10000 = no echo); the balance bot's MPU6050 gets { ax, ay, az, gx, gy, gz, tempC } (chip lying flat, +Y forward).
// - env.push on a car or the balance bot ({ mmps, degps }, see takePush) shoves it once, then reads null again.
import { MODULE } from '../manifest.js';
import { servoParams, KGCM, DEG, kgcm, volts } from './params.js';
import { createServo, stepServo } from './servo.js';
import { createMotor, stepMotor } from './motor.js';
import { createStepper, stepStepper } from './stepper.js';
import { buildWorld, settleObjects } from './world.js';
import { createArm, stepArm, armReport, armReach } from './arm.js';
import { createCar, stepCar } from './car.js';
import { stepPanTilt, panTiltReport } from './pantilt.js';
import { createStage, stepStage, stageReport } from './stage.js';
import { createBalance, stepBalance, balanceReport } from './balance.js';

// kits that integrate their own motors together with the vehicle
const OWNS_MOTORS = new Set(['car_2wd', 'car_4wd', 'balance_bot']);
const VEHICLES = OWNS_MOTORS;                    // kits that drive around and bump into each other
// floor footprint of a kit: centre (mm), unit axes (right, back) and half sizes, where it is now
function footprintInto(kit, pose, f) {
  const psi = (pose.heading ?? pose.rot ?? 0) * DEG, size = MODULE[kit.type].size;
  f.c[0] = pose.x; f.c[1] = pose.z;
  f.ax[0][0] = Math.cos(psi); f.ax[0][1] = -Math.sin(psi); f.ax[1][0] = Math.sin(psi); f.ax[1][1] = Math.cos(psi);
  f.half[0] = size[0] / 2; f.half[1] = size[1] / 2;
  return f;
}
const KIT_STEP = {
  arm_4dof: stepArm, arm_6dof: stepArm, car_2wd: stepCar, car_4wd: stepCar,
  pan_tilt: stepPanTilt, linear_stage: stepStage, balance_bot: stepBalance,
};
const MAX_EVENTS = 50;

export function createPhysics(sim) {
  const states = new Map();
  let t = 0, gen = 0, world = null, worldRef, worldSig = null, projRef, poses = new Map();
  const events = [];
  const phys = { world: null, warnings: [], events, t: 0, reset, step, report, reach };

  const defOf = dev => dev.def || MODULE[dev.type];
  const devices = () => sim.devices?.values() ?? [];   // the sim may create us before it has loaded a project
  function role(dev) {
    const def = defOf(dev);
    if (!def) return null;
    if (def.kit) return KIT_STEP[dev.type] ? 'kit' : null;
    return def.actuator === 'servo' ? 'servo' : def.actuator === 'dc' ? 'dc' : def.actuator === 'stepper' ? 'stepper' : null;
  }

  // a kit's pose { x, z, rot } from dev.pose or the project, written into `out`
  function poseInto(dev, out) {
    let p = dev.pose;
    if (!p) {
      if (sim.project !== projRef) {
        projRef = sim.project;
        poses = new Map((sim.project?.devices || []).map(d => [d.id, d.pose]));
      }
      p = poses.get(dev.id);
    }
    out.x = p?.x || 0; out.z = p?.z || 0; out.rot = p?.rot || 0;
    return out;
  }
  const poseOf = dev => poseInto(dev, { x: 0, z: 0, rot: 0 });

  function create(dev, keepPose) {
    switch (role(dev)) {
      case 'servo': return createServo(dev, keepPose);
      case 'dc': return createMotor(dev, keepPose);
      case 'stepper': return createStepper(dev, keepPose);
      case 'kit':
        if (dev.type.startsWith('arm_')) return createArm();
        if (dev.type.startsWith('car_')) {
          const p = keepPose && dev.phys?.pose ? { x: dev.phys.pose.x, z: dev.phys.pose.z, rot: dev.phys.pose.heading } : poseOf(dev);
          return createCar(dev, p);
        }
        if (dev.type === 'linear_stage') return createStage(dev, keepPose);
        if (dev.type === 'balance_bot') return createBalance(dev, poseOf(dev), keepPose);
        return {};
      default: return null;
    }
  }
  function ensure(dev, keepPose = true) {
    let s = states.get(dev.id);
    if (!s || s.type !== dev.type) {
      s = create(dev, keepPose);
      if (!s) return null;
      s.type = dev.type;
      states.set(dev.id, s);
    }
    return s;
  }

  // The live world is rebuilt only when the design's world really changed (not on every project edit).
  function syncWorld() {
    const spec = sim.project?.world;
    if (world && spec === worldRef) return;
    worldRef = spec;
    const sig = JSON.stringify(spec ?? null);
    if (world && sig === worldSig) return;
    worldSig = sig;
    world = buildWorld(spec);
    phys.world = world;
    for (const s of states.values()) if (s.hold) s.hold = null;
  }

  function event(level, dev, msg, fix) {
    events.push({ t, level, dev, msg, fix });
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  }

  // Per-step work allocates nothing in the usual case (it runs 1000 times per simulated second): devices are
  // visited with Map.forEach (no iterator objects), each kit keeps one context object whose pose is updated in
  // place, and phys.warnings stays the same array while the warnings do not change.
  const kits = [], kitCtx = new Map(), warnBuf = [];
  let stepDt = 0;
  function visit(dev) {
    const r = role(dev);
    if (!r) return;
    const s = ensure(dev);
    s.gen = gen;
    if (r === 'kit') { kits.push(dev); return; }
    if (dev.kitOf && OWNS_MOTORS.has(sim.devices.get(dev.kitOf)?.type)) return;
    if (r === 'servo') stepServo(dev, s, stepDt, t);
    else if (r === 'dc') stepMotor(dev, s, stepDt);
    else stepStepper(dev, s, stepDt);
  }
  function sweep(s, id) { if (s.gen !== gen) states.delete(id); }
  function dropCtx(c, id) { if (!states.has(id)) kitCtx.delete(id); }
  // the context a kit's step function gets (CONTRACTS §8); one per kit, refreshed every step
  function contextOf(kit) {
    let c = kitCtx.get(kit.id);
    if (c && c.kit === kit) return c;
    const ids = new Map(), fps = [], list = [];
    c = {
      kit, dt: 0, t: 0, world: null, pose: { x: 0, z: 0, rot: 0 }, warning: null, warnFrom: null,
      sub: key => {
        let id = ids.get(key);
        if (id === undefined) ids.set(key, id = `${kit.id}/${key}`);
        return sim.devices.get(id);
      },
      st: dev => { const x = ensure(dev); if (x) x.gen = gen; return x; },
      event: (level, msg, fix) => event(level, kit.id, msg, fix),
      // footprints of the other vehicles (the same array and objects every call: read them, don't keep them)
      others: () => {
        list.length = 0;
        for (let i = 0; i < kits.length; i++) {
          const k = kits[i];
          if (k === kit || !VEHICLES.has(k.type)) continue;
          const f = fps[list.length] || (fps[list.length] = { c: [0, 0], ax: [[0, 0], [0, 0]], half: [0, 0] });
          list.push(footprintInto(k, k.phys?.pose || poseOf(k), f));
        }
        return list;
      },
    };
    kitCtx.set(kit.id, c);
    return c;
  }

  function step(dt) {
    if (!(dt > 0)) return;
    syncWorld();
    t += dt; phys.t = t; gen++;
    stepDt = dt;
    kits.length = 0;
    sim.devices?.forEach(visit);
    warnBuf.length = 0;
    for (let i = 0; i < kits.length; i++) {
      const kit = kits[i], s = states.get(kit.id), ctx = contextOf(kit);
      ctx.dt = dt; ctx.t = t; ctx.world = world; poseInto(kit, ctx.pose);
      if (kit.env?.push && VEHICLES.has(kit.type)) takePush(kit, s);
      KIT_STEP[kit.type](kit, s, ctx);
      if (s.warn) {
        if (ctx.warnFrom !== s.warn) { ctx.warnFrom = s.warn; ctx.warning = { level: 'warn', dev: kit.id, ...s.warn }; }
        warnBuf.push(ctx.warning);
      }
    }
    let same = warnBuf.length === phys.warnings.length;
    for (let i = 0; same && i < warnBuf.length; i++) same = warnBuf[i] === phys.warnings[i];
    if (!same) phys.warnings = warnBuf.slice();
    states.forEach(sweep);
    kitCtx.forEach(dropCtx);
    for (const o of world.objects) if (o.heldBy && !states.has(o.heldBy)) o.heldBy = null;   // its arm was removed
    settleObjects(world, dt);
  }

  function reset({ keepPose = false } = {}) {
    states.clear();
    events.length = 0;
    if (keepPose && world) for (const o of world.objects) o.heldBy = null;   // grippers restart and let go
    else { world = null; worldRef = undefined; worldSig = null; }
    syncWorld();
    for (const dev of devices()) ensure(dev, keepPose);
    // one 1 µs step fills every dev.phys so views show the starting pose before the simulation runs
    step(1e-6);
    t = 0; phys.t = 0;
  }

  function report() {
    const joints = [], notes = [];
    for (const dev of devices()) {
      const sub = key => sim.devices.get(`${dev.id}/${key}`);
      let r = null;
      if (dev.type === 'arm_4dof' || dev.type === 'arm_6dof') r = armReport(dev, sub);
      else if (dev.type === 'pan_tilt') r = panTiltReport(dev, sub);
      else if (dev.type === 'linear_stage') r = stageReport(dev, sub);
      else if (dev.type === 'balance_bot') r = balanceReport(dev);
      else if (!dev.kitOf && role(dev) === 'servo' && +dev.env?.loadKgCm > 0) r = hornReport(dev);
      if (r) { joints.push(...r.joints); notes.push(...r.notes); }
    }
    return { joints, notes };
  }

  function reach(devId) {
    const dev = sim.devices?.get(devId);
    return dev && (dev.type === 'arm_4dof' || dev.type === 'arm_6dof') ? armReach(dev) : { points: [], maxReachMm: 0 };
  }

  reset();
  return phys;
}

// sim.setEnv(kitId, 'push', { mmps, degps }) on a car or the balance bot: a one-off shove applied at the next step
// (a bare number means mmps). The kit step applies it from state.push; env.push is cleared so it acts once. Time,
// events and everything else carry on.
function takePush(kit, s) {
  const p = kit.env.push;
  kit.env.push = null;
  const push = typeof p === 'number' ? { mmps: p, degps: 0 } : { mmps: +p.mmps || 0, degps: +p.degps || 0 };
  if (Number.isFinite(push.mmps) && Number.isFinite(push.degps) && (push.mmps || push.degps)) s.push = push;
}

// A stand-alone servo the user has loaded through env.loadKgCm.
function hornReport(dev) {
  const p = servoParams(dev.type), vs = dev.drive?.vSupply;
  const v = Number.isFinite(vs) && vs > 0.5 ? vs : 5;
  const need = +dev.env.loadKgCm * KGCM, have = p.torqueNm(v), ok = have >= need * 1.25;
  return {
    joints: [{
      dev: dev.id, joint: 'horn', servo: dev.type, volts: v, needKgCm: need / KGCM, haveKgCm: have / KGCM, needNm: need, haveNm: have, ok,
      note: ok ? `The ${p.short} gives ${kgcm(have)} at ${volts(v)}, enough for the ${kgcm(need)} load.`
        : `The load needs ${kgcm(need)} but the ${p.short} gives ${kgcm(have)} at ${volts(v)} → use a stronger servo or a shorter horn.`,
    }],
    notes: [],
  };
}
