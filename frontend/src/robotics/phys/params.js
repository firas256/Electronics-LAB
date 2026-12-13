// Robotics Lab — mechanics: units, small maths helpers and the actuator constants derived from the
// datasheet numbers in manifest.js (`spec`). R-sim-dev derives its electrical constants (winding R, kE,
// stall current) from the same spec with the same formulas, so both sides agree.
import { MODULE } from '../manifest.js';

export const G = 9.81;                       // m/s²
export const KGCM = 0.0980665;               // N·m per kg·cm
export const DEG = Math.PI / 180;
export const TAU = Math.PI * 2;
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const wrapPi = a => a - TAU * Math.floor((a + Math.PI) / TAU);
export const sech2 = x => { const c = Math.cosh(clamp(x, -30, 30)); return 1 / (c * c); };

// Plain-English number formatting for notes ("1.8 kg·cm", "4.8 V")
export const kgcm = nm => { const x = nm / KGCM; return `${x < 0.095 ? x.toFixed(2) : x.toFixed(1)} kg·cm`; };
export const volts = v => `${+v.toFixed(1)} V`;

// Gaussian elimination with partial pivoting for the small (≤ 4×4) implicit-integration systems.
// A is an array of rows, b a vector; both are overwritten (rows of A may be swapped). Returns x, written into `out`
// when given (no allocation).
export function solve(A, b, out) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (p !== c) { const row = A[p]; A[p] = A[c]; A[c] = row; const bp = b[p]; b[p] = b[c]; b[c] = bp; }
    const d = A[c][c] || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / d;
      if (!f) continue;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = out || new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / (A[r][r] || 1e-12);
  }
  return x;
}

// Small deterministic PRNG (servo jitter at low supply) so runs repeat exactly.
export function rng(seedText) {
  let s = 2166136261;
  for (const ch of String(seedText)) s = Math.imul(s ^ ch.charCodeAt(0), 16777619);
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Value from a datasheet table [[volts, value], …]. Between points: linear. Below the first point a DC
// motor's stall torque and no-load speed both scale with voltage, so the value scales proportionally down
// to 0 V; above the last point it keeps the last slope but is capped at +15 % (overvolting does not help).
// (Indexed reads, not destructuring: this runs for every servo every physics step and must not allocate.)
export function atVolts(table, v) {
  const v0 = table[0][0], y0 = table[0][1];
  if (v <= v0) return Math.max(0, y0 * v / v0);
  for (let k = 1; k < table.length; k++) {
    const va = table[k - 1][0], ya = table[k - 1][1], vb = table[k][0], yb = table[k][1];
    if (v <= vb) return ya + (yb - ya) * (v - va) / (vb - va);
  }
  const n = table.length;
  if (n < 2) return y0 * Math.min(v / v0, 1.15);
  const va = table[n - 2][0], ya = table[n - 2][1], vb = table[n - 1][0], yb = table[n - 1][1];
  return Math.min(yb + (yb - ya) * (v - vb) / (vb - va), yb * 1.15);
}

export const shortName = type => (MODULE[type]?.name || type).split(' ')[0];

// ---------- servos ----------
// Below VMIN the servo's control chip browns out and resets; between VMIN and VJITTER it twitches.
export const SERVO_VMIN = 3.5, SERVO_VJITTER = 4.2;
export const SERVO_TYPES = ['servo_sg90', 'servo_mg90s', 'servo_mg996r', 'servo_ds3218'];
const servoCache = new Map();
export function servoParams(type) {
  if (servoCache.has(type)) return servoCache.get(type);
  const m = MODULE[type], s = m?.spec;
  if (!s) return null;
  const continuous = !!m.continuous;
  const vRef = s.torque[0][0];
  const torqueNm = v => atVolts(s.torque, v) * KGCM;
  // no-load output speed in rad/s: "0.1 s/60°" → 60°/0.1 s; continuous servos list rpm
  const speed = continuous ? s.rpm.map(([v, rpm]) => [v, rpm * TAU / 60]) : s.speed.map(([v, t60]) => [v, 60 * DEG / t60]);
  const speedRad = v => atVolts(speed, v);
  // Reflected motor+gear inertia at the horn, chosen so the unloaded servo reaches full speed in ~15 ms
  // (what a high-speed video of a hobby servo shows); arm links add their own inertia on top.
  const J = 0.015 * torqueNm(vRef) / speedRad(vRef);
  const p = {
    type, short: shortName(type), continuous, digital: !!s.digital, metal: s.gears === 'metal',
    range: s.range ?? 360, minUs: s.minUs, maxUs: s.maxUs, stopUs: s.stopUs ?? 1500, deadbandUs: s.deadbandUs ?? 8,
    stallA: s.stallA, idleA: s.idleA, massG: s.massG, vRef, torqueNm, speedRad, J,
    // proportional band: error (degrees) at which the drive is at 100 %; digital servos have a much higher gain
    bandDeg: s.digital ? 2.5 : 7,
    // torque needed to back-drive the unpowered gear train (metal gears hold a little better)
    backdriveNm: torqueNm(vRef) * (s.gears === 'metal' ? 0.3 : 0.22),
    // stall current ∝ supply volts (winding resistance); `stallV` is the voltage the datasheet quotes it at
    stallAAt: v => s.stallA * clamp(v / (s.stallV ?? vRef), 0, 1.3),
    runFrac: 0.18,                                       // no-load running current ≈ 18 % of stall (gear friction)
  };
  p.deadbandDeg = continuous ? 0 : p.deadbandUs / (p.maxUs - p.minUs) * p.range;
  servoCache.set(type, p);
  return p;
}

// ---------- DC gear motors ----------
// From the spec: R = vNom / stallA, kE = (vNom − R·noLoadA) / ω_noload(motor shaft), kT = kE (SI units).
// Brush + gear friction at the motor shaft = kT·noLoadA (what the no-load current is spent on).
// Output torque = η·gear·(kT·i − friction); η makes that equal the datasheet stall torque at the stall current
// (clamped to a sane 5–95 %: some small-motor datasheets are optimistic).
const motorCache = new Map();
export function motorParams(type) {
  if (motorCache.has(type)) return motorCache.get(type);
  const s = MODULE[type]?.spec;
  if (!s || s.kind) return null;
  const R = s.vNom / s.stallA, gear = s.gear;
  const wNoLoad = s.noLoadRpm * gear * TAU / 60;
  const kE = (s.vNom - R * s.noLoadA) / wNoLoad, kT = kE;
  const eta = clamp(s.stallKgCm * KGCM / (kT * (s.stallA - s.noLoadA) * gear), 0.05, 0.95);
  const tauM = 0.02;                                   // mechanical time constant of the bare motor (s)
  const p = {
    type, short: shortName(type), vNom: s.vNom, R, kE, kT, gear, eta, wNoLoad, noLoadA: s.noLoadA, stallA: s.stallA,
    frictionNm: kT * s.noLoadA, Jm: tauM * kT * kE / R, massG: s.massG,
    stallOutNm: kT * (s.stallA - s.noLoadA) * gear * eta, encoderPpr: s.encoderPpr || 0, flowLph: s.flowLph || 0,
  };
  motorCache.set(type, p);
  return p;
}

// ---------- steppers ----------
// Holding torque is the datasheet's two-phase-on figure at rated current, so the torque constant per amp of
// field vector is K = hold / (√2 · I_rated). The rotor's electrical angle is N_e × shaft angle (N_e = steps/4).
// At speed the coil current cannot follow: amplitude ≈ (V − kE·ω) / √(R² + (ω_e·L)²).
const stepCache = new Map();
export function stepperParams(type) {
  if (stepCache.has(type)) return stepCache.get(type);
  const s = MODULE[type]?.spec;
  if (!s?.kind) return null;
  let p;
  if (s.kind === 'bipolar') {
    const hold = s.holdingNcm / 100, Ia = s.ratedA;
    p = {
      type, kind: 'bipolar', Ne: s.stepsPerRev / 4, gear: 1, R: s.coilOhm, L: s.coilmH / 1000, ratedA: Ia,
      holdNm: hold, K: hold / (Math.SQRT2 * Ia), kE: hold / (Math.SQRT2 * Ia), J: s.rotorGcm2 * 1e-7,
      detentNm: hold * 0.05, frictionNm: hold * 0.01, zeta: 0.08, vDefault: 12, stepDeg: 360 / s.stepsPerRev, massG: s.massG,
    };
  } else {
    // 28BYJ-48: everything expressed at the OUTPUT shaft. Rotor inertia ≈ 5e-9 kg·m² (a ~1 g, 5 mm magnet)
    // reflected through the gear (×gear²). The plastic gear train adds Coulomb friction (~70 gf·cm at the output
    // when driven; the datasheet's 600–1200 gf·cm is the much larger back-driving figure) and heavy grease
    // damping. Inductance is not in the spec: it is calibrated so the motor still starts and runs at the
    // datasheet's max speed in full steps and fails not far above it (plain 5 V drive through the ULN2003).
    const hold = s.holdingKgCm * KGCM, Ia = s.vNom / s.coilOhm, Ne = s.fullStepsMotor / 4;
    const weMax = s.maxRpm / 60 * s.gear * TAU * Ne;
    p = {
      type, kind: 'unipolar', Ne, gear: s.gear, R: s.coilOhm, L: 0.8 * s.coilOhm / weMax, ratedA: Ia,
      holdNm: hold, K: hold / (Math.SQRT2 * Ia), kE: 0, J: 5e-9 * s.gear * s.gear,
      detentNm: hold * 0.03, frictionNm: hold * 0.2, zeta: 0.3, vDefault: s.vNom, stepDeg: 360 / (s.fullStepsMotor * s.gear), massG: s.massG,
    };
  }
  stepCache.set(type, p);
  return p;
}

// ---------- materials (arm links), grams per mm of link incl. brackets/screws ----------
export const LINK_G_PER_MM = { pla: 0.12, acrylic: 0.15, aluminium: 0.2 };
