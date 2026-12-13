// Robotics Lab — linear stage: NEMA 17 → T8-style lead screw → carriage on two rods, limit switches at both ends.
// x = screw turns × lead (the stepper's real rotor angle, so missed steps show up as position error).
// Lead-screw efficiency from the thread: η = tan λ / tan(λ + φ), lead angle λ = atan(lead / (π·d_mean)),
// friction angle φ = atan(μ / cos 15°) for a 30° trapezoidal thread (greased brass nut on steel, μ ≈ 0.15).
// Mounted vertically the load pulls down with m·g·lead/2π and thread friction resists any motion; when
// η > 0.5 (the 8 mm lead) the friction is smaller than the pull and only the motor's detent torque stops a
// switched-off stage from sliding down — enough for a light carriage, not for a heavy one.
import { G, TAU, KGCM, kgcm, stepperParams } from './params.js';

const D_MEAN = 7.2, MU = 0.15, CARRIAGE_KG = 0.12, ROD_DRAG_N = 0.4, SCREW_J = 1.2e-6, SWITCH_MM = 0.5, OVERTRAVEL_MM = 1.5;

export function stageGeometry(kit) {
  const P = kit.props || {}, lead = P.lead ?? 8;
  const lam = Math.atan(lead / (Math.PI * D_MEAN)), phi = Math.atan(MU / Math.cos(15 * Math.PI / 180));
  return { lead, travel: P.travel ?? 200, loadKg: (P.load ?? 0) / 1000, vertical: !!P.vertical, eta: Math.tan(lam) / Math.tan(lam + phi) };
}

export function createStage(kit, keepPose) {
  const g = stageGeometry(kit);
  const x = keepPose && Number.isFinite(kit.phys?.x) ? kit.phys.x : g.travel / 2;
  return { x0: x, theta0: null };
}

export function stepStage(kit, st, ctx) {
  const mot = ctx.sub('MOT'), ms = mot && ctx.st(mot);
  if (!ms) return;
  const g = stageGeometry(kit), lead = g.lead / 1000;
  if (st.theta0 === null) st.theta0 = ms.theta;
  const toX = th => st.x0 + (th - st.theta0) / TAU * g.lead;
  const toTh = x => st.theta0 + (x - st.x0) / g.lead * TAU;
  const m = g.loadKg + CARRIAGE_KG, k = lead / TAU;          // N → N·m at the screw
  const L = ms.load;
  L.inertia = SCREW_J + m * k * k;
  L.lo = toTh(-OVERTRAVEL_MM);
  L.hi = toTh(g.travel + OVERTRAVEL_MM);
  if (g.vertical) {
    L.active = -m * G * k;                                   // + x is up
    L.reactive = m * G * k * (1 / g.eta - 1) + ROD_DRAG_N * k / g.eta;
  } else {
    L.active = 0;
    L.reactive = (0.01 * m * G + ROD_DRAG_N) * k / g.eta;
  }
  const x = toX(ms.theta);
  const atMin = x <= SWITCH_MM, atMax = x >= g.travel - SWITCH_MM;
  for (const [key, on] of [['MIN', atMin], ['MAX', atMax]]) {
    const sw = ctx.sub(key);
    if (sw) (sw.env || (sw.env = {})).pressed = on;
  }
  const ph = kit.phys || (kit.phys = {});
  ph.x = x;
  ph.atMin = atMin;
  ph.atMax = atMax;
  ph.screwAngle = ms.theta;
}

// Steppers are sized at about half their holding torque (the rest is lost to speed and resonance).
export function stageReport(kit, sub) {
  const g = stageGeometry(kit), mot = sub('MOT'), p = stepperParams(mot?.type || 'stepper_nema17');
  const m = g.loadKg + CARRIAGE_KG, k = g.lead / 1000 / TAU;
  const force = g.vertical ? m * G + ROD_DRAG_N : 0.01 * m * G + ROD_DRAG_N;
  const need = force * k / g.eta, have = p.holdNm / 2;
  const what = g.vertical ? `lift ${Math.round(g.loadKg * 1000)} g` : `push the carriage`;
  const notes = [];
  // unpowered: does the pull beat thread friction (back-driving efficiency ≈ 2 − 1/η), rod drag and the detent?
  const slip = m * G * k * (2 - 1 / g.eta) - ROD_DRAG_N * k - p.frictionNm - p.detentNm;
  if (g.vertical && slip > 0) notes.push(`${kit.label || kit.id}: with ${g.lead === 8 ? 'an' : 'a'} ${g.lead} mm lead the screw is not self-locking, so the ${Math.round(g.loadKg * 1000)} g load slides down whenever the driver is switched off. Keep the driver enabled or use a 2 mm lead.`);
  return {
    joints: [{
      dev: kit.id, joint: 'screw', servo: mot?.type || 'stepper_nema17', volts: null, needKgCm: need / KGCM, haveKgCm: have / KGCM, needNm: need, haveNm: have,
      ok: have >= need,
      note: `The lead screw needs ${kgcm(need)} to ${what}; the NEMA 17 gives about ${kgcm(have)} usable (half its holding torque).`,
    }],
    notes,
  };
}
