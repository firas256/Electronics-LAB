// Robotics Lab — stepper motors (bipolar NEMA 17, unipolar geared 28BYJ-48).
// The coil currents make a magnetic field vector; the rotor's electrical angle θe = N_e·θ (N_e = steps per
// turn / 4) is pulled towards it with τ = K·|I|·sin(θ_field − θe), plus a small detent torque. There is no
// step counter: the rotor simply follows the field if it can. A wrong 28BYJ-48 coil order gives a field that
// flips back and forth (it buzzes in place); a field that turns faster than the rotor can follow (too fast,
// too much load, too little current at speed) slips poles and every slip loses 4 full steps.
// The rotor's magnetic spring rings at a few hundred Hz, so each call integrates in 0.1 ms substeps.
import { stepperParams, DEG, KGCM, TAU, wrapPi } from './params.js';

export function createStepper(dev, keepPose) {
  const p = stepperParams(dev.type);
  const a = keepPose && Number.isFinite(dev.phys?.angle) ? dev.phys.angle * DEG : 0;
  return {
    kind: 'stepper', p, theta: a, w: 0, lastAng: 0, lastMag: 0, prevFa: 0, fieldUnwrap: 0, kPrev: 0, missed: 0, energized: false,
    load: { active: 0, reactive: 0, inertia: 0, lo: null, hi: null },   // output-shaft N·m, kg·m², rad
  };
}

// Field vector (A) from the drive: bipolar { ia, ib } or unipolar { coils: [A, B, C, D] }.
// 28BYJ-48 coils: A and C are the two halves of one winding, B and D of the other.
export function fieldOf(p, d) {
  if (p.kind === 'unipolar') {
    const c = d?.coils || [0, 0, 0, 0];
    return [(c[0] || 0) - (c[2] || 0), (c[1] || 0) - (c[3] || 0)];
  }
  return [d?.ia || 0, d?.ib || 0];
}

export function stepStepper(dev, st, dt) {
  const p = st.p, L = st.load;
  const [fx, fy] = fieldOf(p, dev.drive);
  const mag = Math.hypot(fx, fy), ang = Math.atan2(fy, fx);
  const Ne = p.Ne * p.gear;                       // electrical angle per output-shaft radian
  const V = Number.isFinite(dev.drive?.vSupply) ? dev.drive.vSupply : p.vDefault;
  const J = p.J + L.inertia;
  const kStiff = p.K * Math.SQRT2 * p.ratedA * Ne;
  const b = 2 * p.zeta * Math.sqrt(kStiff * J);
  const R = p.frictionNm + L.reactive + Math.max(0, +(dev.env?.loadKgCm) || 0) * KGCM;
  const n = Math.max(1, Math.ceil(dt / 1e-4)), h = dt / n;
  const interp = mag > 0 && st.lastMag > 0;
  const dAng = interp ? wrapPi(ang - st.lastAng) : 0;
  let scale = 1;

  for (let k = 1; k <= n; k++) {
    const fa = interp ? st.lastAng + dAng * k / n : ang;
    const fm = interp ? st.lastMag + (mag - st.lastMag) * k / n : mag;
    const te = Ne * st.theta;
    if (fm > 0) {
      if (!st.energized) { st.fieldUnwrap = te + wrapPi(fa - te); st.kPrev = 0; st.energized = true; }
      else st.fieldUnwrap += wrapPi(fa - st.prevFa);
      st.prevFa = fa;
    } else st.energized = false;
    // the current amplitude the driver can really push through the coils at this speed
    const wm = Math.abs(st.w) * p.gear, we = p.Ne * wm;
    if (fm <= 0) scale = 0;
    else if (p.kind === 'unipolar') scale = 1 / Math.sqrt(1 + (we * p.L / p.R) ** 2);
    else scale = Math.min(1, Math.max(0, V - p.kE * wm) / Math.hypot(p.R, we * p.L) / fm);
    const tau = p.K * fm * scale * Math.sin(fa - te) - p.detentNm * Math.sin(4 * te) + L.active;
    let w = (st.w + tau * h / J) / (1 + b * h / J);
    const dw = R * h / J;
    w = Math.abs(w) <= dw ? 0 : w - Math.sign(w) * dw;
    let th = st.theta + w * h;
    if (L.lo !== null && th < L.lo) { th = L.lo; if (w < 0) w = 0; }
    if (L.hi !== null && th > L.hi) { th = L.hi; if (w > 0) w = 0; }
    st.theta = th; st.w = w;
    if (st.energized) {
      const kk = Math.round((st.fieldUnwrap - Ne * th) / TAU);
      if (kk !== st.kPrev) { st.missed += 4 * Math.abs(kk - st.kPrev); st.kPrev = kk; }
    }
  }
  st.lastAng = ang; st.lastMag = mag;

  const ph = dev.phys || (dev.phys = {});
  ph.angle = st.theta / DEG;
  ph.steps = Math.round(ph.angle / p.stepDeg);
  ph.missed = st.missed;
  ph.holding = mag > 0 && scale > 0;
  ph.rpm = st.w * 60 / TAU;
}
