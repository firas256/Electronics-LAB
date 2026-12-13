// Robotics Lab — hobby servo mechanics.
// A servo is a DC motor + gearbox + a position controller. The controller compares the pulse target with the
// potentiometer angle and drives the motor with u = error / proportional band (clamped to ±100 %). The motor
// follows the straight torque–speed line of a DC motor: τ = τ_stall(V)·(u − ω/ω₀(V)), so the datasheet stall
// torque and no-load speed (both scaling with supply volts) come out exactly. Current is proportional to the
// motor torque: idle + stall current × |τ| / τ_stall, plus the no-load running current while turning.
// Loads come from kits (st.load: gravity `active` torque, `reactive` friction-like torque, extra `inertia`,
// hard stops `lo`/`hi`) or, for a stand-alone servo, from the user: env.loadKgCm (a load resisting motion).
import { servoParams, SERVO_VMIN, SERVO_VJITTER, DEG, KGCM, clamp, rng } from './params.js';

export const freshLoad = () => ({ active: 0, reactive: 0, inertia: 0, lo: null, hi: null });

export function createServo(dev, keepPose) {
  const p = servoParams(dev.type);
  const keep = keepPose && Number.isFinite(dev.phys?.angle);
  const a0 = keep ? dev.phys.angle : p.continuous ? 0 : p.range / 2;
  return {
    kind: 'servo', p, angle: a0, omega: 0, cmd: null, lastPulseT: -Infinity, stallT: 0,
    rand: rng(dev.id), jitter: 0, jitterT: 0, load: freshLoad(), motorNm: 0, u: 0, holding: false,
  };
}

// Pulse (µs) → commanded angle (deg) for a positional servo, or speed command −1…1 for a continuous one.
export function pulseToCommand(p, us) {
  if (!p.continuous) return clamp((us - p.minUs) / (p.maxUs - p.minUs), 0, 1) * p.range;
  const d = us - p.stopUs, half = p.deadbandUs / 2;
  if (Math.abs(d) <= half) return 0;
  // the speed saturates about a quarter of the pulse span away from the stop pulse (±400 µs on an FS90R)
  return clamp((d - Math.sign(d) * half) / ((p.maxUs - p.minUs) / 4), -1, 1);
}

export function stepServo(dev, st, dt, t) {
  const p = st.p, d = dev.drive || {};
  const v = Number.isFinite(d.vSupply) ? d.vSupply : p.vRef;   // a fake without vSupply runs at the datasheet volts
  const brown = v < SERVO_VMIN;
  const pulse = Number.isFinite(d.pulseUs) && d.pulseUs >= 400 && d.pulseUs <= 2700 ? d.pulseUs : null;
  if (brown) st.cmd = null;                                   // the control chip resets and forgets its target
  else if (pulse !== null) { st.cmd = pulse; st.lastPulseT = t; }
  // Analog servos only drive while pulses arrive; digital ones keep holding ~1 s after the last pulse.
  const holding = !brown && st.cmd !== null && (pulse !== null || (p.digital && t - st.lastPulseT < 1.0));

  // Low supply: the controller twitches (a new random offset every 20 ms, larger the lower the voltage).
  if (!brown && v < SERVO_VJITTER) {
    if (t - st.jitterT >= 0.02) { st.jitterT = t; st.jitter = (st.rand() - 0.5) * 2 * (SERVO_VJITTER - v) * 6; }
  } else st.jitter = 0;

  let u = 0, target = null;
  if (holding) {
    const c = pulseToCommand(p, st.cmd);
    if (p.continuous) u = c;
    else {
      target = c;
      const err = c + st.jitter - st.angle;
      u = Math.abs(err) <= p.deadbandDeg / 2 ? 0 : clamp(err / p.bandDeg, -1, 1);
    }
  }

  const tauS = p.torqueNm(v), w0 = Math.max(p.speedRad(v), 1e-3);
  const L = st.load, envLoad = Math.max(0, +(dev.env?.loadKgCm) || 0) * KGCM;
  const J = p.J + L.inertia;
  const c = holding ? tauS / w0 : 0;                           // back-EMF braking of the driven motor
  // Implicit Euler on the linear part, then Coulomb friction (reactive load, and gear friction when the
  // motor is not pushing) applied as an impulse that can stop the horn but never reverse it.
  let w = (J * st.omega / dt + tauS * u + L.active) / (J / dt + c);
  const R = L.reactive + envLoad + (u === 0 ? p.backdriveNm : 0);
  const dw = R / (J / dt + c);
  w = Math.abs(w) <= dw ? 0 : w - Math.sign(w) * dw;

  let angle = st.angle + w * dt / DEG;
  const lo = L.lo ?? (p.continuous ? -Infinity : -2), hi = L.hi ?? (p.continuous ? Infinity : p.range + 2);
  if (angle < lo) { angle = lo; if (w < 0) w = 0; }
  if (angle > hi) { angle = hi; if (w > 0) w = 0; }
  st.angle = angle; st.omega = w; st.u = u; st.holding = holding;

  const motorNm = holding ? tauS * u - c * w : 0;
  st.motorNm = motorNm;
  const frac = tauS > 0 ? clamp(Math.abs(motorNm) / tauS, 0, 1) : 0;
  const pushing = p.continuous ? Math.abs(u) > 0.3 && Math.abs(w) < 0.1 * Math.abs(u) * w0
    : Math.abs(u) >= 0.999 && Math.abs(w) < 0.05 * w0;
  st.stallT = holding && pushing ? st.stallT + dt : 0;

  const ph = dev.phys || (dev.phys = {});
  ph.angle = angle;
  ph.target = target;
  ph.omega = w / DEG;
  ph.rpm = w * 60 / (2 * Math.PI);
  ph.speed = p.continuous ? clamp(w / w0, -1, 1) : 0;
  // running current: torque-producing part + the no-load current spent on gear friction while turning
  const iRun = p.stallAAt(v) * Math.min(1, frac + p.runFrac * Math.min(1, Math.abs(w) / w0));
  ph.iDemand = brown ? p.idleA : p.idleA + iRun;
  ph.stalled = st.stallT >= 0.1;
  ph.loadKgCm = (Math.abs(L.active) + L.reactive + envLoad) / KGCM;
  ph.brownout = brown;
  ph.limp = !holding;
}
