// Robotics Lab — brushed DC (gear) motors, pumps and vibration motors.
// Electrical side (R-sim-dev): the winding R plus back-EMF kE·phys.motorOmega sits in the circuit and the solve
// reports the winding current drive.i. Mechanical side (here): motor torque kT·i, Coulomb brush/gear friction
// kT·noLoadA at the motor shaft, gearbox ratio and efficiency, then the load. Without a circuit (Node tests,
// or before the first solve) the current is computed from drive.v and the speed: i = (v − kE·ω) / R.
import { motorParams, KGCM, TAU, clamp, sech2 } from './params.js';

// Winding current and its slope with motor speed (for implicit integration).
export function motorCurrent(p, drive, wm) {
  if (Number.isFinite(drive?.i)) return { i: drive.i, di: 0 };
  if (!Number.isFinite(drive?.v)) return { i: 0, di: 0 };    // not connected: no current, coasts
  return { i: (drive.v - p.kE * wm) / p.R, di: -p.kE / p.R };
}

// Output-shaft torque of a motor turning at output speed w (rad/s), with d(torque)/dw, for the kit
// integrators (car, balance bot). Friction is smoothed over ±eps rad/s so the implicit solve stays stiff-stable.
// The motor-side torque tm = kT·i − Tf (Tf = kT·I0, the no-load friction of motor AND gearbox) passes the
// gearbox with its efficiency η only while the motor drives the load (and at standstill, where η sets the stall
// torque). When the load drives the motor (coasting: the wheel turns the gears and rotor against their friction;
// braking: the shorted winding's back-EMF current) it reaches the output as gear·tm: the gearbox drag is already
// in Tf, so it must not be scaled down by η. (Before, a coasting TT wheel saw η·gear·Tf ≈ 0.011 N·m instead of
// gear·Tf ≈ 0.045 N·m, and a TT car rolled ~19 cm from 0.5 m/s instead of ~5 cm.) The switch is smooth: σ goes
// from 0 (driving or still) to 1 (back-driven) over BACK_EPS rad/s of output speed.
const BACK_EPS = 0.5;
export function outputTorque(p, drive, w, eps = 0.01) {
  return outputTorqueInto(p, drive, w, eps, { tau: 0, dtau: 0, i: 0 });
}
// the same into `out` (the cars call this for every motor every 1 ms step; no allocation)
export function outputTorqueInto(p, drive, w, eps, out) {
  let i = 0, di = 0;                                                 // motorCurrent() inline
  if (Number.isFinite(drive?.i)) i = drive.i;
  else if (Number.isFinite(drive?.v)) { i = (drive.v - p.kE * (w * p.gear)) / p.R; di = -p.kE / p.R; }
  const x = w / eps, fr = p.frictionNm;
  const tm = p.kT * i - fr * Math.tanh(x);                         // motor-side torque into the gearbox
  const dtm = p.gear * p.kT * di - fr * sech2(x) / eps;              // d tm / d w
  const sgn = tm >= 0 ? 1 : -1, y = w / BACK_EPS, q = -sgn * Math.tanh(y);
  const sig = q > 0 ? q : 0, dsig = q > 0 ? -sgn * sech2(y) / BACK_EPS : 0;
  const k = p.eta + (1 - p.eta) * sig;
  out.tau = p.gear * k * tm; out.dtau = p.gear * (k * dtm + (1 - p.eta) * dsig * tm); out.i = i;
  return out;
}

export function createMotor(dev, keepPose) {
  const p = motorParams(dev.type);
  const a = keepPose && Number.isFinite(dev.phys?.angle) ? dev.phys.angle : 0;
  return { kind: 'dc', p, wm: 0, thetaM: a * p.gear };
}

// Stand-alone motor: its own rotor, a load the user sets (env.loadKgCm at the output, resisting motion),
// pump impeller drag (∝ ω², about 30 mA extra at full speed) for the pump.
export function stepMotor(dev, st, dt) {
  const p = st.p;
  const envLoadOut = Math.max(0, +(dev.env?.loadKgCm) || 0) * KGCM;
  const cp = p.flowLph ? p.kT * 0.03 / (p.wNoLoad * p.wNoLoad) : 0;
  const w0 = st.wm, J = p.Jm;
  const { i, di } = motorCurrent(p, dev.drive, w0);
  const pump = cp * w0 * Math.abs(w0), dpump = 2 * cp * Math.abs(w0);
  // implicit Euler on the linear electrical + pump terms
  const A = J / dt - p.kT * di + dpump;
  let w = (J * w0 / dt + p.kT * (i - di * w0) - pump + dpump * w0) / A;
  // Coulomb friction + load (reflected through the gearbox), never reversing the motion
  const R = p.frictionNm + envLoadOut / (p.gear * p.eta);
  const dw = R / A;
  w = Math.abs(w) <= dw ? 0 : w - Math.sign(w) * dw;
  st.wm = w;
  st.thetaM += w * dt;
  writeMotorPhys(dev, st, envLoadOut + Math.abs(cp * w * w) * p.gear * p.eta);
}

export function writeMotorPhys(dev, st, loadNm) {
  const p = st.p, ph = dev.phys || (dev.phys = {});
  ph.motorOmega = st.wm;
  ph.omega = st.wm / p.gear;
  ph.angle = st.thetaM / p.gear;
  ph.rpm = ph.omega * 60 / TAU;
  ph.loadNm = loadNm;
  // N20 encoder: 7 magnet pulses per motor turn on each channel, 4 edges per pulse in quadrature (signed count;
  // count & 3 gives the A/B Gray-code state)
  if (p.encoderPpr) ph.encoderCount = Math.floor(st.thetaM / TAU * p.encoderPpr * 4);
  if (p.flowLph) ph.flowLph = p.flowLph * clamp(Math.abs(st.wm) / p.wNoLoad, 0, 1.2);
}
