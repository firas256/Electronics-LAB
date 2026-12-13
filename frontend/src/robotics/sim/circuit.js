// Robotics Lab — circuit element builder `E` and solved values `S` (CONTRACTS.md §6), built on the Electronics Lab
// MNA engine (src/sim/engine.js: Newton–Raphson, BDF2 capacitors).
//
// Device models stamp elements in build(dev, E). Endpoints are the device's own pin ids (strings) or private nodes
// from E.node(name). The circuit maps pins to nets, drops two-terminal elements that hang on a dangling pin (no
// current can flow there), gives every electrically separate island its own 0 V reference (its ground), and solves.
//
// Conventions for model authors:
//  - S.i(h) sign: R / SW / D / LOAD / MOTOR / C: current a → b through the element. V / SUPPLY: current out of p.
//    I: amps (from → to). REG: output current out of `out`. HB: current out of `out` into the load.
//    GPIO: current out of the pin into the external circuit (driver + clamps).
//  - S.get(h) gives element details, e.g. REG { vin, vout, iout, iin, p, dropout, limited, on },
//    GPIO { v, i, idrive, ivcc, iclampHi, iclampLo, iclamp }, HB { vs, v, i, iin, p, limited }, SUPPLY { v, i, cc }.
//    S.get(h, into) fills `into` instead of making a new object (GPIO), for a loop over every pin of a board.
//  - S.iin(h): input current of REG (from inp), HB (from vs) and GPIO (from vcc).
//  - PWM: a GPIO with 0 < duty < 1 is solved in its ON phase (pin HIGH). Currents fed by it are "while on": multiply
//    by S.duty(h) (or ctx.sig(dev, pin).duty) for averages such as LED brightness or heating. Half-bridges (HB) are
//    averaged instead (out = duty-weighted voltage), which is right for motors and coils — but not for an LED: 25 %
//    of 5 V is below its forward voltage, so an LED dimmed through a MOSFET module or a motor-driver channel stayed
//    dark until 100 %. A PWM half-bridge whose load has an LED and no motor is therefore solved in its ON phase like a
//    PWM pin, and its duty is carried along the load's series chain (S.duty), so LED models give duty × ON current.
//    The OFF phase matters too (a servo pin is LOW 92–97 % of the time: tied to a 5 V supply that is a dead short), so
//    every ~50 ms of simulated time — and at once for a pin that just started PWM — the same time point is solved
//    again with every PWM output LOW, without touching any state. S.get(h).off = { idrive, v } is what the pin
//    carries in that phase (only for PWM pins whose net has something else on it; null otherwise).
//  - Open grounds: a ground net with no way back to any source — the GND is unwired, wired only to empty breadboard
//    holes, or joined only to other parts' GND pins that go nowhere either (two modules whose grounds meet each other
//    but never the board's) — carries no current. The elements on it are left out (a part with a source of its own —
//    a board on USB, a battery — is never affected), its pins read NaN volts (S.vd → NaN, so util.vd reads 0 V across
//    the part: "not powered") and floating. C.openGround(key) tells. A ground net counts as returned when it reaches a
//    part with a source, or a part that touches it with a non-ground pin (an output pin LOW used as a ground, a
//    regulator's output), going through passive parts (resistors, diodes, switches) on the way. Left in, such a part's
//    regulator, LEDs and loads push current into a node nothing takes it out of: the level of the whole cluster is
//    then fixed by leakage alone, and Newton wandered off to hundreds of volts ("powered backwards (413 V)").
//  - E.LOAD draws nothing at 0 V (soft knee below ~0.2 V), so an unpowered module simply reads ~0 V across its supply.
//  - E.set(h, patch) may be called at any time (build, after, step, onLogic); a real change marks a re-solve.
//  - Capacitors use backward Euler, not the engine's BDF2: the robotics circuit is solved at fixed 1–5 ms steps, far
//    longer than a bulk capacitor's charging time constant, and BDF2 then rings (current flows back into a supply)
//    and does not hold the charge when no current flows (an unloaded regulator output drifts upwards).
//  - Inrush: a SUPPLY charges the bulk capacitors on its rail at its current limit, like a real adapter or bench
//    supply, for a millisecond or two at power-up (or when a switch closes). With `ccBlank` (seconds) S.get(h).cc only
//    reports a current limit that lasted that long (a short, a real overload), not such a surge. RoboticsSim uses
//    20 ms (new Circuit({ ccBlank: 0.02 })); createBench() reports the limit at once unless given { ccBlank }.
//
// `createBench()` at the bottom is a tiny stand-alone test bench (devices + wires, no sim) for model tests.

import { Engine, Resistor, Battery, PSU, Capacitor, Diode, Switch, Behav, Motor, VT } from '../../sim/engine.js';

const KNEE = 0.2;                                   // V: a LOAD ramps up from 0 A over its first ~0.2 V
const smin = (a, b, k = 0.02) => 0.5 * (a + b - Math.hypot(a - b, k));
const smax = (a, b, k = 0.02) => 0.5 * (a + b + Math.hypot(a - b, k));
const sig = x => (x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)));

// ---------- diode models ----------
const LED_VF = { red: 2.0, orange: 2.05, yellow: 2.1, green: 2.2, blue: 3.1, white: 3.2, pink: 3.2, purple: 3.3, uv: 3.4, ir: 1.3 };
const ledP = (vf, rs = 10) => ({ Is: 0.02 / Math.exp((vf - 0.02 * rs) / (2 * VT)), n: 2, Rs: rs, BV: 20, Ibv: 1e-5, nbv: 2 });
const DIODE_P = {
  si: { Is: 7.02e-9, n: 1.8, Rs: 0.034, BV: 1000, Ibv: 5e-6, nbv: 1 },        // 1N4007: 0.7–0.9 V at 0.1–1 A
  schottky: { Is: 7.7e-7, n: 1.1, Rs: 0.05, BV: 40, Ibv: 1e-4, nbv: 1 },     // 1N5819 / SS34: ~0.3–0.45 V
  esd: { Is: 1e-13, n: 1.1, Rs: 6 },                                         // MCU pin clamp: ~0.66 V at 1 mA, 0.78 V at 10 mA
};
export function diodeParams(model = 'si') {
  if (DIODE_P[model]) return DIODE_P[model];
  const [kind, arg] = String(model).split(':');
  if (kind === 'led') return ledP(LED_VF[arg] ?? (parseFloat(arg) || 2.0), arg === 'ir' ? 2 : 10);
  if (kind === 'zener') return { Is: 1e-11, n: 1.5, Rs: 5, BV: parseFloat(arg) || 5.1, Ibv: 1e-3, nbv: 1.5 };
  return DIODE_P.si;
}
export const LED_COLORS = Object.keys(LED_VF);

// ---------- element classes the engine does not have ----------
class ISrc {                                         // ideal current source from → to
  constructor(h) { this.h = h; this.i = 0; this.pw = 0; }
  stamp(E) { const [f, t] = this.h.idx, a = this.h.p.amps; E.I(t, a); E.I(f, -a); }
  post(E) { const [f, t] = this.h.idx; this.i = this.h.p.amps; this.pw = (E.x[f] - E.x[t]) * this.i; }
}

// MCU / module pin driver: output = resistor to the VCC rail (HIGH) or GND (LOW); pulls are resistors too. Linear.
class PinDrive {
  constructor(h) { this.h = h; this.gh = 0; this.gl = 0; this.i = 0; this.ivcc = 0; this.pw = 0; this.sync(); }
  // off = true: a PWM output in its OFF phase (LOW) — only for Circuit.probeOff()
  sync(off = false) {
    const p = this.h.p, go = 1 / p.rout;
    let gh = 0, gl = 0;
    if (p.pull === 'up') gh += 1 / p.rpull; else if (p.pull === 'down') gl += 1 / p.rpull;
    if (p.mode === 'output') { if (p.duty > 0 && !off) gh += go; else gl += go; }      // PWM: ON phase (see header)
    else if (p.mode === 'opendrain') { if (!(p.duty > 0)) gl += go; }
    else if (p.mode === 'analog') { gh += go * p.frac; gl += go * (1 - p.frac); }
    this.gh = gh; this.gl = gl;
  }
  stamp(E) { const [a, vc, g] = this.h.idx; if (this.gh) E.G(a, vc, this.gh); if (this.gl) E.G(a, g, this.gl); }
  post(E) {
    const [a, vc, g] = this.h.idx, x = E.x;
    this.ivcc = (x[vc] - x[a]) * this.gh;
    this.i = this.ivcc + (x[g] - x[a]) * this.gl;
    this.pw = this.ivcc * (x[vc] - x[a]) + (x[g] - x[a]) ** 2 * this.gl;
  }
}

// Capacitor integrated with backward Euler (see the header): i = C·(v − v1)/dt. Charge is conserved exactly when no
// current flows, and an RC step response never overshoots, whatever the step.
class BECap extends Capacitor {
  pre(E, dt) { this.geq = this.C / dt; this.ieq = this.geq * this.v1; }
  post(E) {
    const v = E.x[this.a] - E.x[this.b];
    this.i = this.open ? 0 : this.geq * v - this.ieq;
    this.v1 = v; this.v = v; this.st.vc = v;
  }
}

// Motor winding with back-EMF from the mechanics (R-phys owns the rotor): engine Motor without its own rotor model.
class PhysMotor extends Motor {
  constructor(h) { super(h.idx[0], h.idx[1], { R: h.p.R, k: h.p.kE }, { w: 0 }); this.h = h; }
  stamp(E) { this.P.R = this.h.p.R; this.P.k = this.h.p.kE; this.st.w = +(this.h.p.phys?.motorOmega) || 0; super.stamp(E); }
  post(E) {
    const v = E.x[this.a] - E.x[this.b];
    this.v = v; this.i = (v - this.P.k * this.st.w) / this.P.R; this.pw = this.i * this.i * this.P.R;
  }
}

// Linear / switching regulator: pins [in, out, gnd]. Output is a stiff source at min(vout, vin − dropout) with a
// current limit; input current is Iout + Iq (linear) or Pout / (eff · Vin) + Iq (switching), so supplies sag honestly.
// Piecewise state, decided between Newton solves through the engine hook (each piece is smooth, so Newton is fast):
//   'on' regulating, 'limit' at its current limit, 'blocked' (output held higher by something else: a regulator cannot
//   sink current, it lets go). While regulating, a switcher's output power is taken at the target voltage
//   (Iout · Vtarget, off by only Iout² · rout): Iout · Vout would be a parabola in Vout whose tangent, from a cold start
//   (Vout = 0, Iout huge), predicts hundreds of amps at the input and threw Newton into a cycle (a charger feeding a
//   boost converter never settled).
// A switcher on a current-limited supply (a 5 V / 0.5 A adapter or a 12 V / 0.3 A bench supply feeding an LM2596 and a
// motor) used to have no answer at all ('could not settle', 25 V on a 5 V adapter, amps from a 0.3 A supply):
//  - constant power draws more current as the input falls (a negative resistance); against a supply that is itself
//    flat (in current limit) Newton was sent the wrong way. The input current is therefore taken as Pout / (eff · Vref)
//    with Vref the input voltage of the last solve (toggle() re-solves the time point when it moved), so within one
//    solve the converter's input is a plain current, and the time point settles where it is self-consistent.
//  - in dropout a buck passes its input straight through (Iin ≈ Iout, positive resistance): a supply that cannot give
//    the start-up power sits in its current limit with the input around Vout + dropout and the output following the
//    input down, until the motor speeds up and the converter starts regulating (one operating point, no jump).
//  - below its minimum input voltage the output fades out over UVLO_RAMP volts instead of a sigmoid's flat floor,
//    which threw Newton kilovolts away.
//  - when the step still fails, Circuit.rescue() walks to the answer (see there).
function regTarget(p, vi) {
  let vt, pass;                                      // target output; 0..1 = how much it is passing straight through
  if (p.kind === 'boost') { vt = smax(p.vout, vi - p.dropout); pass = sig((vi - p.dropout - p.vout) / 0.05); }
  else if (p.kind === 'buckboost') { vt = p.vout; pass = 0; }
  else { vt = smin(p.vout, vi - p.dropout); pass = sig((p.vout - (vi - p.dropout)) / 0.05); }
  if (!p.enabled) return [0, pass];
  if (p.kind === 'linear') return [vt * sig((vi - p.uvlo) / 0.05), pass];
  // a switcher: full output from its minimum input voltage up, fading out over the volt below it
  return [Math.max(vt, 0) * smin(1, smax(0, (vi - p.uvlo) / UVLO_RAMP + 1, 0.05), 0.05), pass];
}
const UVLO_RAMP = 1;                                 // V: a switcher's output fades out over this much below its minimum input
const VREF_MIN = 0.5;                                // V: lowest input voltage a switcher's input conductance is taken at
class RegEl extends Behav {
  constructor(h) {
    super(h.idx.slice(), (V, I) => {
      const p = h.p, vi = V[0] - V[2], vo = V[1] - V[2];
      const [vt, pass] = regTarget(p, vi);
      const on = this.mode === 'on';
      // at its limit it still cannot push the output above the target (a load that just went away)
      const io = on ? (vt - vo) / p.rout : this.mode === 'limit' ? smin((vt - vo) / p.rout, p.imax, 0.01 * p.imax) : 0;
      const iq = vi > 0 ? p.iq * (1 - Math.exp(-vi / 0.5)) : 0;
      let ii = io + iq;
      if (p.kind !== 'linear') {
        // switching: Pout / (eff · Vin) with Vin taken at Vref, the input voltage of the last solve (see toggle)
        const cp = io * (on ? vt : Math.max(vo, 0)) / (p.eff * this.vref);
        ii = pass * io + (1 - pass) * cp + iq;
      }
      I[0] = ii; I[1] = -io; I[2] = io - ii;
    }, Infinity);
    this.h = h; this.mode = 'on'; this.vref = VREF_MIN;
  }
  // engine hook: true when the state changed and the time point must be solved again
  toggle(x) {
    const p = this.h.p, [a, o, g] = this.h.idx, vi = x[a] - x[g], vo = x[o] - x[g];
    let changed = false;
    if (p.kind !== 'linear') {
      const vr = Math.max(vi, VREF_MIN);
      if (Math.abs(vr - this.vref) > 0.002 * vr + 0.002) changed = true;
      this.vref = vr;
    }
    const io = (regTarget(p, vi)[0] - vo) / p.rout;        // what it would deliver while regulating
    const m = this.mode;                                   // states only move to a neighbour: blocked ↔ on ↔ limit
    const next = m === 'on' ? (io > p.imax ? 'limit' : io < -1e-6 ? 'blocked' : 'on')
      : m === 'limit' ? (io < 0.97 * p.imax ? 'on' : 'limit') : (io > 1e-4 ? 'on' : 'blocked');
    if (next === m) return changed;
    this.mode = next;
    return true;
  }
}

// Averaged half-bridge: pins [vs, gnd, out]. The high switch conducts a fraction dH of the time; drops (bipolar
// bridges like the L298N) follow the current direction: high phase out = vs − dropHi·s(i), low phase out = −dropLo·s(i).
// Solves ron·i + k·tanh(i/i0) = dH·vs − vo for i (monotonic, so a bracketed Newton always converges).
// With a finite imax the bridge switches to a constant ±imax state (decided between solves, like the regulator).
const I0 = 0.01;
function hbCurrent(p, vs, vo, chop) {
  const dH = chop ? (p.mode === 'high' ? 1 : 0) : p.mode === 'high' ? p.duty : 1 - p.duty;     // chop: ON phase
  const k = dH * p.dropHi + (1 - dH) * p.dropLo, a = dH * vs - vo, r = p.ron;
  let lo = (a - k) / r, hi = (a + k) / r, i = Math.abs(a) > k ? (a - Math.sign(a) * k) / r : a / (r + k / I0);
  for (let n = 0; n < 40; n++) {
    const th = Math.tanh(i / I0), g = r * i + k * th - a;
    if (g > 0) hi = i; else lo = i;
    let ni = i - g / (r + k / I0 * (1 - th * th));
    if (!(ni > lo && ni < hi)) ni = 0.5 * (lo + hi);
    if (Math.abs(ni - i) < 1e-12 + 1e-9 * Math.abs(i)) { i = ni; break; }
    i = ni;
  }
  return [dH, i];
}
class HBEl extends Behav {
  constructor(h) {
    super(h.idx.slice(), (V, I) => {
      const p = h.p;
      if (p.mode === 'off') { I[0] = 0; I[1] = 0; I[2] = 0; return; }
      let [dH, i] = hbCurrent(p, V[0] - V[1], V[2] - V[1], this.chop);
      if (this.lim) i = this.lim * p.imax;
      I[0] = dH * i; I[1] = (1 - dH) * i; I[2] = -i;
    }, Infinity);
    this.h = h; this.lim = 0; this.chop = false;
  }
  toggle(x) {
    const p = this.h.p;
    if (p.imax === Infinity || p.mode === 'off') { const ch = this.lim !== 0; this.lim = 0; return ch; }
    const [vs, g, o] = this.h.idx, i = hbCurrent(p, x[vs] - x[g], x[o] - x[g], this.chop)[1];   // unlimited current
    const l = this.lim, next = l > 0 ? (i < p.imax ? 0 : 1) : l < 0 ? (i > -p.imax ? 0 : -1)
      : i > p.imax ? 1 : i < -p.imax ? -1 : 0;
    if (next === this.lim) return false;
    this.lim = next;
    return true;
  }
}

// Current sink p → n: constant amps or amps(v); multiplied by a soft knee so it draws nothing at 0 V. Reversed
// (v ≤ 0) it is a plain conductance sized by the load, so the current always rises with the voltage: a model's own
// negative-voltage branch (often v · 1e-6) times the knee would bend back and give Newton a false root at −64 kV
// (a 1.5 A USB port in current limit feeding 1.8 A of NeoPixels went there instead of sagging to ~2.4 V).
function loadFn(h) {
  const amps = x => { const a = h.p.amps; return typeof a === 'function' ? +a(x) || 0 : a; };
  return (V, I) => {
    const v = V[0] - V[1];
    const i = v > 0 ? amps(v) * (1 - Math.exp(-v / KNEE)) : Math.abs(amps(KNEE)) * v / KNEE;
    I[0] = i; I[1] = -i;
  };
}

// Every node tied by g siemens to x0 (Circuit.rescue(); g = 0 the rest of the time: no effect)
class Anchor {
  constructor(n) { this.g = 0; this.x0 = new Float64Array(n + 1); }
  stamp(E) {
    const g = this.g;
    if (!g) return;
    for (let i = 1; i <= E.n; i++) { E.G(i, 0, g); E.I(i, g * this.x0[i]); }
  }
}
const RESCUE_ITERS = 600;                            // Newton iterations a time point may spend on its rescue
const DAMP_V = 0.5;                                  // V: largest node move per iteration of the rescue's Newton
const BEMF_V = 1e-3;                                 // V: back-EMF change that makes a motor ask for a re-solve

// ---------- element kinds ----------
const GPIO_MODES = { 0: 'input', 1: 'output', 2: 'input', 3: 'input', in: 'input', input: 'input', out: 'output', output: 'output', od: 'opendrain', opendrain: 'opendrain', analog: 'analog' };
// patch → GPIO params. mode: 'input' | 'output' | 'opendrain' | 'analog' (DAC: give volts or frac) or the Arduino
// constants 0 INPUT, 1 OUTPUT, 2 INPUT_PULLUP, 3 INPUT_PULLDOWN. duty (0…1) wins over level; vcc = rail volts now.
const GPIO_KEYS = ['level', 'duty', 'pull', 'rpull', 'rout', 'frac'];
const isPwm = d => d > 0 && d < 1;
function gpioParams(p, q, vcc = 0) {
  for (const k of GPIO_KEYS) if (k in q) p[k] = q[k];
  if ('mode' in q) {
    p.mode = GPIO_MODES[q.mode] || 'input';
    if (q.mode === 2) p.pull = 'up'; else if (q.mode === 3) p.pull = 'down';
  }
  if ('level' in q && !('duty' in q)) p.duty = q.level ? 1 : 0;
  if ('volts' in q) p.frac = vcc > 0 ? Math.min(1, Math.max(0, q.volts / vcc)) : 0;
  p.rpull = Math.max(num(p.rpull, 35e3), 1); p.rout = Math.max(num(p.rout, 30), 0.1);
  return p;
}
const num = (v, d) => (Number.isFinite(+v) ? +v : d);

const K = {
  R: {
    params: ([ohms]) => ({ ohms: Math.max(num(ohms, 1e3), 1e-4) }),
    make: h => [new Resistor(h.idx[0], h.idx[1], h.p.ohms)],
    apply(h) { h.els[0].R = h.p.ohms = Math.max(num(h.p.ohms, 1e3), 1e-4); },
    i: h => h.els[0].i, pw: h => h.els[0].pw,
  },
  V: {
    params: ([volts, rs = 0.01]) => ({ volts: num(volts, 0), rs: Math.max(num(rs, 0.01), 1e-4) }),
    make: h => [new Battery(h.idx[0], h.idx[1], h.p.volts, h.p.rs)],
    apply(h) { h.els[0].V = num(h.p.volts, 0); h.els[0].r = h.p.rs = Math.max(num(h.p.rs, 0.01), 1e-4); },
    i: h => h.els[0].i, pw: h => h.els[0].pw,
  },
  I: {
    params: ([amps]) => ({ amps: num(amps, 0) }),
    make: h => [new ISrc(h)],
    i: h => h.els[0].i, pw: h => h.els[0].pw,
  },
  D: {
    params: ([model = 'si']) => ({ model }),
    make: h => [new Diode(h.idx[0], h.idx[1], diodeParams(h.p.model))],
    apply(h) { h.els[0].P = diodeParams(h.p.model); },
    i: h => h.els[0].i, pw: h => h.els[0].pw,
  },
  SW: {
    params: ([on, ron = 0.05]) => ({ on: !!on, ron: Math.max(num(ron, 0.05), 1e-4) }),
    make: h => [new Switch(h.idx[0], h.idx[1], h.p.on, h.p.ron, 1e9)],
    apply(h) { h.els[0].on = h.p.on; h.els[0].Ron = h.p.ron = Math.max(num(h.p.ron, 0.05), 1e-4); },
    i: h => h.els[0].i, pw: h => h.els[0].pw,
  },
  SUPPLY: {
    params: ([volts, imax, rs = 0.005]) => ({ volts: num(volts, 0), imax: Math.max(num(imax, 1), 1e-4), rs: Math.max(num(rs, 0.005), 1e-4) }),
    make(h) { const s = new PSU(h.idx[0], h.idx[1], { V: h.p.volts, I: h.p.imax }); s.r = h.p.rs; return [s]; },
    apply(h) { const s = h.els[0], p = h.p; s.o.V = num(p.volts, 0); s.o.I = p.imax = Math.max(num(p.imax, 1), 1e-4); s.r = p.rs = Math.max(num(p.rs, 0.005), 1e-4); },
    i: h => h.els[0].i,
    pw: h => h.els[0].i * h.els[0].i * h.p.rs,
    get: h => ({ v: h.els[0].v, i: h.els[0].i, cc: h.els[0].cc && (h.ccT || 0) >= h.ccBlank }),
  },
  REG: {
    params: ([o = {}]) => {
      const kind = ['linear', 'buck', 'boost', 'buckboost'].includes(o.kind) ? o.kind : 'linear';
      return {
        kind, vout: num(o.vout, 5), imax: Math.max(num(o.imax, 1), 1e-3), iq: num(o.iq, kind === 'linear' ? 0.005 : 0.003),
        dropout: num(o.dropout, kind === 'boost' ? 0.4 : kind === 'linear' ? 1.1 : 1.5), eff: Math.min(Math.max(num(o.eff, 0.85), 0.05), 1),
        rout: Math.max(num(o.rout, 0.02), 1e-3), uvlo: num(o.uvlo, kind === 'linear' ? 0 : 2.5), enabled: o.enabled !== false,
      };
    },
    make: h => [new RegEl(h)],
    i: h => -h.els[0].cur[1],
    iin: h => h.els[0].cur[0],
    pw: h => h.els[0].pw,
    get(h) {
      const el = h.els[0], V = el.V, p = h.p, vin = V[0] - V[2], vout = V[1] - V[2], iout = -el.cur[1], iin = el.cur[0];
      return { vin, vout, iout, iin, p: Math.max(0, vin * iin - vout * iout), on: p.enabled && vin > p.uvlo,
        dropout: p.kind !== 'boost' && p.kind !== 'buckboost' && vin - p.dropout < p.vout - 0.05, limited: el.mode === 'limit' };
    },
  },
  HB: {
    params: ([o = {}]) => ({
      mode: ['high', 'low', 'off'].includes(o.mode) ? o.mode : 'off', duty: Math.min(Math.max(num(o.duty, 1), 0), 1),
      dropHi: num(o.dropHi, 0), dropLo: num(o.dropLo, 0), ron: Math.max(num(o.ron, 0.2), 1e-3), imax: num(o.imax, Infinity),
    }),
    make: h => [new HBEl(h)],
    i: h => -h.els[0].cur[2],
    iin: h => h.els[0].cur[0],
    pw: h => h.els[0].pw,
    get(h) {
      const el = h.els[0], V = el.V, vs = V[0] - V[1], v = V[2] - V[1], i = -el.cur[2], iin = el.cur[0];
      return { vs, v, i, iin, p: Math.max(0, vs * iin - v * i), limited: el.lim !== 0 };
    },
  },
  GPIO: {
    params: ([o = {}]) => gpioParams({ mode: 'input', level: 0, duty: 0, pull: null, rpull: 35e3, rout: 30, frac: 0 },
      { mode: 'input', ...o }),
    make(h) {
      const [a, vc, g] = h.idx, P = diodeParams('esd');
      return [new PinDrive(h), new Diode(a, vc, P), new Diode(g, a, P)];
    },
    apply(h) { h.els[0].sync(); },
    i: h => h.els[0].i - h.els[1].i + h.els[2].i,
    iin: h => h.els[0].ivcc,
    pw: h => h.els[0].pw + h.els[1].pw + h.els[2].pw,
    get(h, o = {}) {
      const d = h.els[0], hi = h.els[1], lo = h.els[2], x = d.h.idx;
      const iclampHi = Math.max(0, hi.i), iclampLo = Math.max(0, lo.i);
      o.v = h.c.x(x[0]) - h.c.x(x[2]); o.i = d.i - hi.i + lo.i; o.idrive = d.i; o.ivcc = d.ivcc;
      o.iclampHi = iclampHi; o.iclampLo = iclampLo; o.iclamp = Math.max(iclampHi, iclampLo);
      o.off = h.p.mode === 'output' && h.p.duty > 0 && h.p.duty < 1 ? h.off || null : null;
      return o;
    },
  },
  LOAD: {
    params: ([amps]) => ({ amps: typeof amps === 'function' ? amps : num(amps, 0) }),
    make: h => [new Behav(h.idx.slice(), loadFn(h), Infinity)],
    i: h => h.els[0].cur[0],
    pw: h => h.els[0].pw,
  },
  MOTOR: {
    params: ([o = {}, phys = null]) => ({ R: Math.max(num(o.R, 4), 1e-3), kE: num(o.kE, 0), phys }),
    make: h => [new PhysMotor(h)],
    i: h => h.els[0].i, pw: h => h.els[0].pw,
  },
  C: {
    params: ([farads, esr = 0.05]) => ({ farads: Math.max(num(farads, 1e-6), 1e-15), esr: Math.max(num(esr, 0.05), 1e-4) }),
    make(h) {
      const [a, b] = h.idx, st = h.c.capState(h.uid);
      if (h.p.esr > 1e-3) { const m = h.c.extra(); return [new BECap(a, m, h.p.farads, st), new Resistor(m, b, h.p.esr)]; }
      return [new BECap(a, b, h.p.farads, st)];
    },
    apply(h) { h.els[0].C = h.p.farads = Math.max(num(h.p.farads, 1e-6), 1e-15); if (h.els[1]) h.els[1].R = h.p.esr = Math.max(num(h.p.esr, 0.05), 1e-4); },
    i: h => h.els[0].i, pw: h => (h.els[1] ? h.els[1].pw : 0),
  },
};
const TWO = new Set(['R', 'V', 'I', 'D', 'SW', 'SUPPLY', 'LOAD', 'MOTOR', 'C']);
const SOURCES = new Set(['V', 'I', 'SUPPLY']);      // a part with one of these can drive current round its own ground
const PASSIVE_EL = new Set(['R', 'D', 'SW', 'C', 'MOTOR']);   // a part made only of these just passes current on
const GND_PIN = /^(GND\w*|-|V-|OUT-|IN-|VIN-|VOUT-|E-)$/;     // ground pin names (createBench / default)
const OFF_EVERY = 0.05;                              // s between two OFF-phase looks at the PWM pins (see the header)
const noOff = h => !h.off;
const NONE = Object.freeze([]);
// an element's own numbers and number arrays (what a Newton pass may change), for Circuit.probeOff()
function snapshot(d) {
  const o = [];
  for (const k of Object.keys(d)) {
    const v = d[k];
    if (typeof v === 'number' || typeof v === 'boolean') o.push([k, v]);
    else if (v instanceof Float64Array) o.push([k, v.slice()]);
    else if (Array.isArray(v) && v.every(e => typeof e === 'number')) o.push([k, v.slice()]);
  }
  return o;
}
function restore(d, o) {
  for (const [k, v] of o) {
    if (v instanceof Float64Array && d[k] instanceof Float64Array && d[k].length === v.length) d[k].set(v);
    else d[k] = v;
  }
}

class Handle {
  constructor(c, kind, dev, uid, keys, p) {
    this.c = c; this.kind = kind; this.dev = dev; this.uid = uid; this.keys = keys; this.p = p;
    this.idx = null; this.els = null; this.pruned = false; this.duty = 1;
  }
}

// ---------- the circuit ----------
export class Circuit {
  // keyOf(devId, pin) → net key (pins on one net share a key) or null for an unknown pin
  // isNet(key) → true when the key joins more than one pin (pins outside nets can dangle)
  // refScore(key) → preference for an island's 0 V reference (board GND > any GND > other)
  // ccBlank: how long a SUPPLY must stay in its current limit before S.get(h).cc says so (see the header)
  // isGround(key) → the key is a ground pin (default: refScore ≥ 1, i.e. a GND net or a pin named GND / − / V-)
  // isGroundPin(devId, pin) → that pin of that part is one of its ground pins (default: by name, GND… / − / V-…)
  constructor({ keyOf = (d, p) => d + ':' + p, isNet = () => false, refScore = () => 0, ccBlank = 0, isGround = null, isGroundPin = null } = {}) {
    this.keyOf = keyOf; this.isNet = isNet; this.refScore = refScore; this.ccBlank = Math.max(0, +ccBlank || 0);
    this.isGround = isGround || (k => refScore(k) >= 1);
    this.isGroundPin = isGroundPin || ((d, p) => GND_PIN.test(p));
    this.engine = new Engine();
    this.hs = []; this.devs = new Map(); this.gpioAt = new Map();
    this.node = new Map(); this.alias = new Map(); this.rAdj = new Map(); this.keyDuty = new Map();
    this.warm = new Map(); this.caps = new Map(); this.supplies = []; this.open = new Set(); this.deg = new Map();
    this.pwmPins = []; this.offAge = Infinity; this.probes = 0; this.motors = [];
    this.dirty = true; this.ok = true; this.solves = 0; this.n = 0; this.ready = false; this.modal = [];
  }
  // --- building ---
  begin() {
    this.hs = []; this.devs = new Map(); this.gpioAt = new Map(); this.ready = false; this.dirty = true;
  }
  builder(devId) {
    const C = this;
    let entry = this.devs.get(devId);
    if (!entry) { entry = { n: 0, E: null, S: null }; this.devs.set(devId, entry); }
    if (entry.E) return entry.E;
    const ep = x => {
      if (typeof x === 'string') {
        const k = C.keyOf(devId, x);
        if (k == null) throw new Error(`${devId}: there is no pin "${x}"`);
        return k;
      }
      if (x && x.key) return x.key;
      throw new Error(`${devId}: element endpoint must be a pin id or E.node()`);
    };
    const add = (kind, ends, args) => {
      const h = new Handle(C, kind, devId, `${devId}#${entry.n++}`, ends.map(ep), K[kind].params(args));
      h.ends = ends.map(x => (typeof x === 'string' ? x : null));       // pin names (null: a private node)
      if (kind === 'GPIO') { C.gpioAt.set(h.keys[0] + '|' + devId + '|' + ends[0], h); h.pin = typeof ends[0] === 'string' ? ends[0] : null; }
      C.hs.push(h); C.ready = false;
      return h;
    };
    entry.E = {
      node: name => ({ key: `${devId}#${name}` }),
      R: (a, b, ohms) => add('R', [a, b], [ohms]),
      V: (p, n, volts, rs) => add('V', [p, n], [volts, rs]),
      I: (from, to, amps) => add('I', [from, to], [amps]),
      D: (a, k, model) => add('D', [a, k], [model]),
      SW: (a, b, on, ron) => add('SW', [a, b], [on, ron]),
      SUPPLY: (p, n, volts, imax, rs) => add('SUPPLY', [p, n], [volts, imax, rs]),
      REG: (inp, out, gnd, o) => add('REG', [inp, out, gnd], [o]),
      HB: (vs, gnd, out, o) => add('HB', [vs, gnd, out], [o]),
      GPIO: (pin, vcc, gnd, o) => add('GPIO', [pin, vcc, gnd], [o]),
      LOAD: (p, n, amps) => add('LOAD', [p, n], [amps]),
      MOTOR: (a, b, o, phys) => add('MOTOR', [a, b], [o, phys]),
      C: (a, b, farads, esr) => add('C', [a, b], [farads, esr]),
      set: (h, patch) => C.set(h, patch),
    };
    return entry.E;
  }
  // The GPIO element a device stamped on one of its pins (ctx.drive keeps it in step), or null.
  gpioOf(devId, pin) {
    const k = this.keyOf(devId, pin);
    return k == null ? null : this.gpioAt.get(k + '|' + devId + '|' + pin) || null;
  }

  // prune dangling elements, find islands, number nodes, create engine devices, warm-start
  finish() {
    const hs = this.hs;
    const deg = new Map();
    const bump = (k, d) => deg.set(k, (deg.get(k) || 0) + d);
    for (const h of hs) { h.pruned = false; h.off = null; for (const k of h.keys) bump(k, 1); }
    // an element end that nothing else touches carries no current: drop the element (repeat, chains collapse)
    this.alias = new Map();
    const dangling = k => deg.get(k) === 1 && !this.isNet(k);
    const drop = h => { h.pruned = true; for (const k of h.keys) bump(k, -1); };
    const prune = () => {
      for (let changed = true; changed;) {
        changed = false;
        for (const h of hs) {
          if (h.pruned) continue;
          let gone = false;
          if (TWO.has(h.kind) && h.keys[0] !== h.keys[1]) {
            const d0 = dangling(h.keys[0]), d1 = dangling(h.keys[1]);
            if (d0 || d1) {
              gone = true;
              const off = h.kind === 'V' ? h.p.volts : 0;            // open-circuit source: + sits at − plus volts
              if (d0) this.alias.set(h.keys[0], { key: h.keys[1], off });
              else this.alias.set(h.keys[1], { key: h.keys[0], off: -off });
            }
          } else if (h.kind === 'GPIO' && dangling(h.keys[0])) gone = true;
          if (gone) { drop(h); changed = true; }
        }
      }
    };
    prune();
    // open grounds (see the header); leaving parts out can open further grounds, so look again until none is left
    this.open = new Set();
    for (let round = 0; round < 6; round++) {
      const found = this.openGrounds(hs);
      if (!found.length) break;
      for (const k of found) this.open.add(k);
      for (const h of hs) if (!h.pruned && h.keys.some(k => this.open.has(k))) drop(h);
      prune();
    }
    this.deg = deg;
    // islands (union-find over element terminals)
    const par = new Map();
    const find = k => { let r = k; while (par.get(r) !== r) r = par.get(r); while (par.get(k) !== r) { const n = par.get(k); par.set(k, r); k = n; } return r; };
    const live = hs.filter(h => !h.pruned);
    for (const h of live) for (const k of h.keys) if (!par.has(k)) par.set(k, k);
    for (const h of live) for (let i = 1; i < h.keys.length; i++) { const a = find(h.keys[0]), b = find(h.keys[i]); if (a !== b) par.set(a, b); }
    const best = new Map();
    for (const k of par.keys()) {
      const r = find(k), s = this.refScore(k), cur = best.get(r);
      if (!cur || s > cur.s) best.set(r, { k, s });
    }
    this.node = new Map();
    let n = 0;
    for (const { k } of best.values()) this.node.set(k, 0);
    for (const k of par.keys()) if (!this.node.has(k)) this.node.set(k, ++n);
    this.nExtra = n;
    // engine devices
    const devs = [];
    for (const h of hs) {
      h.els = null;
      if (h.pruned) continue;
      h.idx = h.keys.map(k => this.node.get(k));
      if (h.idx.every(i => i === h.idx[0])) { h.pruned = true; continue; }    // shorted onto itself: no effect
      h.els = K[h.kind].make(h);
      for (const e of h.els) devs.push(e);
    }
    this.n = this.nExtra;
    this.anchor = new Anchor(this.n);
    devs.push(this.anchor);
    this.engine = new Engine();
    this.engine.setup(this.n, devs);
    this.modal = devs.filter(d => d.toggle);
    const eng = this.engine;
    this.hook = () => { let ch = false; for (const d of this.modal) if (d.toggle(eng.x)) ch = true; return ch; };
    for (const [k, i] of this.node) if (i) { const v = this.warm.get(k); if (v !== undefined) this.engine.x[i] = v; }
    // capacitor charge outlives a rebuild; capacitors that are gone forget theirs
    const used = new Set(hs.filter(h => h.kind === 'C').map(h => h.uid));
    for (const k of this.caps.keys()) if (!used.has(k)) this.caps.delete(k);
    this.supplies = hs.filter(h => h.kind === 'SUPPLY' && h.els);
    this.motors = hs.filter(h => h.kind === 'MOTOR' && h.els);
    for (const h of this.supplies) { h.ccBlank = this.ccBlank; h.ccT = 0; }
    // live elements by net (a PWM half-bridge's load chain, refreshDuty)
    this.at = new Map();
    for (const h of hs) if (h.els) for (const k of h.keys) { const l = this.at.get(k); if (l) l.push(h); else this.at.set(k, [h]); }
    // resistor adjacency (for PWM duty / signal tracing through series resistors)
    this.rAdj = new Map();
    for (const h of hs) if (h.kind === 'R' && !h.pruned) {
      const [a, b] = h.keys;
      if (!this.rAdj.has(a)) this.rAdj.set(a, []);
      if (!this.rAdj.has(b)) this.rAdj.set(b, []);
      this.rAdj.get(a).push(b); this.rAdj.get(b).push(a);
    }
    this.refreshDuty();
    this.offAge = Infinity;
    this.ready = true; this.dirty = true;
  }
  // Ground keys (not yet pruned) with no way back to a source (see the header): from the ground net, walk through
  // passive parts (all their nets) and through an active part's other ground pins (a charger's OUT− behind its
  // protection switch leads on to B−); a part with a source, or an active part touching a net with one of its
  // non-ground pins, ends the walk as "returned". Active parts touching it only with their ground pins are the loads
  // hanging from it.
  openGrounds(hs) {
    const touch = new Map(), keysOf = new Map(), gndKeysOf = new Map(), sourced = new Set(), active = new Set();
    const addTo = (map, dev, k) => { let s = map.get(dev); if (!s) map.set(dev, (s = new Set())); s.add(k); };
    for (const h of hs) {
      if (h.pruned) continue;
      if (SOURCES.has(h.kind)) sourced.add(h.dev);
      if (!PASSIVE_EL.has(h.kind)) active.add(h.dev);
      h.keys.forEach((k, i) => {
        const viaGnd = h.ends?.[i] != null && this.isGroundPin(h.dev, h.ends[i]);
        addTo(keysOf, h.dev, k);
        if (viaGnd) addTo(gndKeysOf, h.dev, k);
        let m = touch.get(k);
        if (!m) touch.set(k, (m = new Map()));
        m.set(h.dev, (m.get(h.dev) ?? true) && viaGnd);
      });
    }
    const returned = g => {
      const seen = new Set([g]), todo = [g];
      const go = ks => { for (const k2 of ks || []) if (!seen.has(k2)) { seen.add(k2); todo.push(k2); } };
      while (todo.length) {
        const k = todo.pop();
        for (const [dev, viaGnd] of touch.get(k) || []) {
          if (sourced.has(dev)) return true;
          if (!active.has(dev)) go(keysOf.get(dev));
          else if (!viaGnd) return true;
          else go(gndKeysOf.get(dev));
        }
      }
      return false;
    };
    const out = [];
    for (const k of touch.keys()) if (!this.open.has(k) && this.isGround(k) && !returned(k)) out.push(k);
    return out;
  }
  // private node for an element (capacitor ESR midpoint); only valid inside finish()
  extra() { return ++this.nExtra; }
  capState(uid) { let s = this.caps.get(uid); if (!s) { s = { vc: 0 }; this.caps.set(uid, s); } return s; }
  // a power cycle or a new project: capacitors discharged, no warm start
  forget() { this.caps.clear(); this.warm.clear(); this.ready = false; this.dirty = true; }

  refreshDuty() {
    // one map and two arrays, reused: this runs whenever a PWM output changes
    const kd = this.keyDuty, pins = this.pwmPins, first = this._kdKeys || (this._kdKeys = []);
    kd.clear(); pins.length = 0; first.length = 0;
    // PWM outputs with something else on their net: the ones the OFF-phase look is for
    for (const h of this.hs) {
      if (h.kind !== 'GPIO' || h.p.mode !== 'output' || !isPwm(h.p.duty)) continue;
      if (h.els && (this.deg.get(h.keys[0]) || 0) > 1) pins.push(h);
      kd.set(h.keys[0], h.p.duty);
    }
    // and one resistor further (only from the pins' own nets, not on from there)
    for (const k of kd.keys()) first.push(k);
    for (const k of first) { const d = kd.get(k); for (const o of this.rAdj.get(k) || NONE) if (!kd.has(o)) kd.set(o, d); }
    // PWM half-bridges driving an LED (see the header): ON phase, duty along the load's chain
    for (const h of this.hs) {
      if (h.kind !== 'HB' || !h.els) continue;
      const p = h.p, el = h.els[0], chain = (p.mode === 'high' || p.mode === 'low') && p.duty > 0 && p.duty < 1 ? this.loadChain(h) : null;
      const chop = !!chain && chain.led && !chain.motor;
      if (chop !== el.chop) { el.chop = chop; this.dirty = true; }
      if (chop) for (const k of chain.keys) if (!(kd.get(k) <= p.duty)) kd.set(k, p.duty);
    }
    for (const h of this.hs) {
      let d = 1;
      for (const k of h.keys) { const v = kd.get(k); if (v !== undefined && v < d) d = v; }
      h.duty = d;
    }
    this.dutyDirty = false;
  }

  // The load a half-bridge output feeds: its net, then on through two-terminal parts into nets that only carry the
  // chain (exactly two element ends), e.g. OUT → 220 Ω → LED → V+ or AO1 → LED → AO2. Says whether an LED or a motor
  // is on it.
  loadChain(hb) {
    const k0 = hb.keys[2], keys = new Set([k0]), todo = [k0];
    let led = false, motor = false;
    while (todo.length) {
      const k = todo.pop();
      for (const e of this.at.get(k) || []) {
        if (e === hb) continue;
        if (e.kind === 'MOTOR') motor = true;
        else if (e.kind === 'D' && /^led/.test(e.p.model)) led = true;
        if (!TWO.has(e.kind) || e.kind === 'V' || e.kind === 'SUPPLY' || e.kind === 'C') continue;
        const o = e.keys[0] === k ? e.keys[1] : e.keys[0];
        if (!keys.has(o) && this.deg.get(o) === 2) { keys.add(o); todo.push(o); }
      }
    }
    return { keys, led, motor };
  }

  // --- changing parameters between solves ---
  // Returns true when something really changed. Only a real change asks for a re-solve (dirty), and not even then
  // for an output pin alone on its net (see isolatedOut).
  set(h, patch) {
    if (!h || !patch) return false;
    const p = h.p;
    let changed = false;
    if (h.kind === 'GPIO') {
      const { mode, duty, pull, rpull, rout, frac } = p;
      gpioParams(p, patch, h.idx ? this.x(h.idx[1]) - this.x(h.idx[2]) : 0);
      changed = mode !== p.mode || duty !== p.duty || pull !== p.pull || rpull !== p.rpull || rout !== p.rout || frac !== p.frac;
      if (changed) {
        // the duty marks (refreshDuty) only follow PWM outputs: a plain level change (0 ↔ 1) leaves them as they are
        if (mode !== p.mode || isPwm(duty) || isPwm(p.duty)) this.dutyDirty = true;
        if (mode === 'output' && p.mode === 'output' && pull === p.pull && rpull === p.rpull && rout === p.rout && this.isolatedOut(h)) return true;
      }
    } else {
      for (const k in patch) {
        let v = patch[k];
        if (k === 'on' || k === 'enabled') v = !!v;
        if (p[k] !== v) { p[k] = v; changed = true; if (h.kind === 'HB' && (k === 'mode' || k === 'duty')) this.dutyDirty = true; }
      }
    }
    if (!changed) return false;
    if (h.els && K[h.kind].apply) K[h.kind].apply(h);
    this.dirty = true;
    return true;
  }
  // A push-pull output that is the only element on its net (an MCU pin into a stepper driver's STEP or DIR input, or
  // any logic input that has no element of its own): a new level moves only that node, and no current flows, so the
  // node is set to its new voltage here instead of re-solving the whole circuit for every step pulse. The logic layer
  // gives readers the level at once anyway. Returns false (re-solve as usual) for anything else.
  isolatedOut(h) {
    if (!this.ready || !h.els || this.dirty) return false;
    const on = this.at.get(h.keys[0]), a = h.idx[0];
    if (!on || on.length !== 1 || !a) return false;
    const d = h.els[0], x = this.engine.x;
    d.sync();
    if (!(d.gh + d.gl > 0)) return false;
    x[a] = (d.gh * this.x(h.idx[1]) + d.gl * this.x(h.idx[2])) / (d.gh + d.gl);
    return true;
  }
  // A motor whose speed moved since the last solve has a different back-EMF: the winding current the mechanics read
  // (drive.i) is stale. True once that is worth more than BEMF_V of back-EMF (a re-solve then keeps the current
  // within ~BEMF_V / R of the truth while the motor speeds up or slows down, and lets a steady motor rest).
  motorsMoved() {
    for (const h of this.motors) {
      const el = h.els[0];
      if (Math.abs((+(h.p.phys?.motorOmega) || 0) - el.st.w) * Math.abs(el.P.k) > BEMF_V) return true;
    }
    return false;
  }

  // --- solving ---
  solve(dt) {
    if (!this.ready) this.finish();
    if (this.dutyDirty) this.refreshDuty();
    dt = Math.max(dt, 1e-6);
    // piecewise parts start from the state that matches the last solution (a regulator whose input has no supply
    // starts 'blocked' instead of trying to regulate from nothing)
    if (this.modal.length) this.hook();
    this.ok = this.n === 0 ? true : this.step(dt);
    for (const h of this.supplies) h.ccT = h.els[0].cc ? (h.ccT || 0) + dt : 0;
    this.dirty = false; this.solves++;
    if (this.n) this.node.forEach(this.keepWarm || (this.keepWarm = (i, k) => { if (i) this.warm.set(k, this.engine.x[i]); }));
    this.offAge += dt;
    if (this.ok && this.pwmPins.length && (this.offAge >= OFF_EVERY || this.pwmPins.some(noOff))) this.probeOff();
    return this.ok;
  }
  // One time point: the engine's step (Newton, then gmin stepping, then the piecewise parts' re-solves) with a last
  // resort before giving up — continuation from the previous solution (see rescue()). When even that fails, the
  // previous solution is kept (and the capacitors' charge with it): what Newton was left holding can be kilovolts
  // away, and it would also be the next time point's starting guess.
  step(dt) {
    const e = this.engine, hook = this.modal.length ? this.hook : null;
    e.dt = dt; e.xp.set(e.x);
    for (const d of e.devs) if (d.pre) d.pre(e, dt);
    this.budget = e.iters + RESCUE_ITERS;
    let ok = e.newton(100) || e.gminStep() || this.rescue(e.xp);
    if (ok && hook) {
      const good = e.x.slice();
      for (let r = 0; r < 4 && hook(); r++) {
        if (!e.newton(100) && !e.gminStep() && !this.rescue(good)) { ok = false; break; }
        good.set(e.x);
      }
    }
    if (!ok) { e.fails++; e.x.set(e.xp); }
    e.sug = Infinity;
    for (const d of e.devs) if (d.post) d.post(e, dt);
    return ok;
  }
  // Pseudo-transient continuation: every node is tied by g siemens to where it was (the last solution), which keeps
  // the first solve next to a point that is known to work; g then shrinks step by step, each solve starting from the
  // one before and tied to it, until it is gone. A circuit whose answer lies far away across a region where Newton is
  // lost (a current-limited supply that cannot start a converter's load: the input collapses from 12 V to the
  // converter's undervoltage edge) gets there along a path of small, easy solves.
  rescue(from) {
    const e = this.engine, a = this.anchor;
    if (!a || e.iters >= this.budget) return false;
    e.x.set(from);
    if (this.damped(200)) return true;
    const keep = new Float64Array(e.x.length);
    e.x.set(from); a.x0.set(from);
    let g = 10, f = 0.1, done = null;
    while (e.iters < this.budget) {
      a.g = g; keep.set(e.x);
      if (this.damped(60)) {
        a.x0.set(e.x); done = g;
        if (g < 1e-7) break;
        g *= f;
      } else {
        e.x.set(keep);
        if (done === null) { if ((g *= 10) > 1e4) break; continue; }
        if ((f = Math.sqrt(f)) > 0.9) break;
        g = done * f;
      }
    }
    a.g = 0;
    return done !== null && done < 1e-7 && this.damped(100);
  }
  // Newton with every update scaled down so that no node moves more than DAMP_V volts at once (the engine's own
  // Newton takes full steps, which from a flat stretch of a characteristic can throw a node kilovolts away)
  damped(maxIt) {
    const e = this.engine, x = e.x, xn = e.xn, n = e.n;
    for (let it = 0; it < maxIt && e.iters < this.budget; it++) {
      e.iterate(); e.iters++;
      let big = 0, vconv = true;
      for (let i = 1; i <= n; i++) {
        const v = xn[i], d = Math.abs(v - x[i]);
        if (!Number.isFinite(v)) return false;
        if (d > big) big = d;
        if (d > 1e-6 + 1e-5 * Math.abs(v)) vconv = false;
      }
      const s = big > DAMP_V ? DAMP_V / big : 1;
      let conv = s === 1 && !e.lim;
      if (conv && !vconv) for (const d of e.nld) if (d.conv && !d.conv(xn)) { conv = false; break; }
      for (let i = 1; i <= n; i++) x[i] += s * (xn[i] - x[i]);
      if (conv) return true;
    }
    return false;
  }
  // The same time point once more with every PWM output in its OFF phase (LOW): h.off = { idrive, v } per PWM pin.
  // The capacitors keep the companion values of this step and nothing calls pre() or post(), so no state moves:
  // x, the node diagonal (floating test) and every element's Newton memory (limiters, warm starts) are put back.
  probeOff() {
    const pins = this.pwmPins, eng = this.engine;
    this.offAge = 0;
    if (!pins.length || !this.n) return;
    const x0 = eng.x.slice(), diag0 = eng.diag.slice(), mem = eng.devs.map(snapshot);
    for (const h of pins) h.els[0].sync(true);
    let ok = false;
    try { ok = eng.newton(60) || eng.gminStep(); } catch { ok = false; }
    for (const h of pins) {
      const d = h.els[0], [a, vc, g] = h.idx, x = eng.x;
      h.off = ok ? { idrive: (x[vc] - x[a]) * d.gh + (x[g] - x[a]) * d.gl, v: x[a] - x[g] } : h.off || { idrive: 0, v: 0 };
      d.sync();
    }
    eng.x.set(x0); eng.diag.set(diag0);
    eng.devs.forEach((d, i) => restore(d, mem[i]));
    this.probes++;
  }
  x(i) { return i ? this.engine.x[i] : 0; }
  // follow the aliases of dropped elements: { k, off } with k a solved node, an open ground or an unknown key
  // (one object reused by every call: read it at once)
  resolve(k) {
    const r = this._res || (this._res = { k: null, off: 0 });
    let off = 0;
    for (let d = 0; d < 32; d++) {
      if (this.node.has(k) || this.open.has(k)) { r.k = k; r.off = off; return r; }
      const a = this.alias.get(k);
      if (!a) { r.k = k; r.off = off; return r; }
      off += a.off; k = a.key;
    }
    r.k = null; r.off = 0;
    return r;
  }
  // volts of a net key (aliases follow dropped elements; unknown keys read 0 V; an open ground reads NaN)
  vKey(k) {
    const r = this.resolve(k);
    if (r.k == null) return 0;
    if (this.open.has(r.k)) return NaN;
    const i = this.node.get(r.k);
    return i === undefined ? r.off : this.x(i) + r.off;
  }
  hasNode(k) { return (this.node.has(k) || this.alias.has(k)) && !this.openGround(k); }
  // a ground pin nothing reaches but the part's own elements (see the header)
  openGround(k) { const r = this.resolve(k); return r.k != null && this.open.has(r.k); }
  // nothing but leakage connects this net (an input pin with no pull-up and nothing driving it), or an open ground
  floatingKey(k) {
    const i = this.node.get(k);
    if (i === undefined) return true;
    return i > 0 && this.engine.floating(i);
  }

  // --- reading results (S) ---
  view(devId) {
    let entry = this.devs.get(devId);
    if (!entry) { entry = { n: 0, E: null, S: null }; this.devs.set(devId, entry); }
    if (entry.S) return entry.S;
    const C = this, keys = new Map();   // pin name → net key (fixed until the next rebuild)
    const key = x => {
      if (typeof x !== 'string') return x && x.key;
      let k = keys.get(x);
      if (k === undefined) keys.set(x, (k = C.keyOf(devId, x)));
      return k;
    };
    entry.S = {
      v: x => { const k = key(x); return k == null ? 0 : C.vKey(k); },
      vd: (a, b) => entry.S.v(a) - entry.S.v(b),
      i: h => (h && h.els ? K[h.kind].i(h) : 0),
      p: h => (h && h.els ? Math.max(0, K[h.kind].pw(h)) : 0),
      iin: h => (h && h.els && K[h.kind].iin ? K[h.kind].iin(h) : 0),
      get: (h, into) => (h && h.els ? (K[h.kind].get ? K[h.kind].get(h, into) : { i: K[h.kind].i(h), p: K[h.kind].pw(h) }) : null),
      duty: h => (h ? h.duty : 1),
      floating: x => { const k = key(x); return k == null || C.floatingKey(k); },
    };
    return entry.S;
  }
  handles(devId) { return this.hs.filter(h => h.dev === devId); }
}

// ---------- stand-alone bench for device-model tests ----------
// const b = createBench();
// const hs = b.add('bat', E => E.V('+', '-', 9, 1.5)); b.add('r', E => E.R('1', '2', 220));
// b.wire('bat:+', 'r:1'); b.wire('r:2', 'bat:-'); b.solve(); b.S('r').v('1')
// opts.ccBlank: report a supply's current limit only once it lasted that long (RoboticsSim: 20 ms; see the header)
export function createBench({ ccBlank = 0 } = {}) {
  const par = new Map(), size = new Map(), gnd = new Map(), built = new Map(), fns = new Map();
  const find = k => {
    if (!par.has(k)) { par.set(k, k); size.set(k, 1); gnd.set(k, /:(GND\d*|-|V-|OUT-|IN-|VIN-|VOUT-)$/.test(k)); }
    let r = k; while (par.get(r) !== r) r = par.get(r); par.set(k, r); return r;
  };
  const C = new Circuit({
    keyOf: (d, p) => find(d + ':' + p),
    isNet: k => (size.get(find(k)) || 1) > 1,
    refScore: k => (gnd.get(find(k)) ? 2 : 0),
    ccBlank,
  });
  let stale = true;
  const bench = {
    circuit: C,
    add(id, build) { fns.set(id, build); stale = true; return bench; },
    wire(a, b) {
      const x = find(a), y = find(b);
      if (x !== y) { par.set(x, y); size.set(y, size.get(x) + size.get(y)); gnd.set(y, gnd.get(x) || gnd.get(y)); }
      stale = true; return bench;
    },
    h: id => built.get(id),
    solve(dt = 1e-3) {
      if (stale) { C.begin(); for (const [id, fn] of fns) built.set(id, fn(C.builder(id))); C.finish(); stale = false; }
      C.solve(dt);
      return bench;
    },
    S: id => C.view(id),
    set: (h, patch) => C.set(h, patch),
  };
  return bench;
}

// ---------- self-test (node -e "import('./src/robotics/sim/circuit.js').then(m => console.log(m.selfTest()))") ----------
export function selfTest() {
  const fails = [];
  const near = (name, v, want, tol) => { if (!(Math.abs(v - want) <= tol)) fails.push(`${name}: got ${v}, want ${want} ± ${tol}`); };
  // divider
  let b = createBench().add('s', E => E.V('+', '-', 9)).add('r1', E => E.R('1', '2', 1000)).add('r2', E => E.R('1', '2', 2000))
    .wire('s:+', 'r1:1').wire('r1:2', 'r2:1').wire('r2:2', 's:-').solve();
  near('divider', b.S('r2').vd('1', '2'), 6, 0.01);
  // red LED + 220 Ω from 5 V
  b = createBench().add('s', E => E.V('+', '-', 5)).add('r', E => E.R('1', '2', 220)).add('led', E => ({ d: E.D('A', 'K', 'led:red') }))
    .wire('s:+', 'r:1').wire('r:2', 'led:A').wire('led:K', 's:-').solve();
  near('LED current', b.S('led').i(b.h('led').d), 0.0138, 0.002);
  // linear regulator 12 V → 5 V, 0.5 A load: P = 7 V · 0.5 A
  b = createBench().add('s', E => E.V('+', '-', 12)).add('u', E => ({ r: E.REG('IN', 'OUT', 'GND', { vout: 5, imax: 1, iq: 0.005 }) }))
    .add('l', E => E.R('1', '2', 10)).wire('s:+', 'u:IN').wire('s:-', 'u:GND').wire('u:OUT', 'l:1').wire('l:2', 'u:GND').solve();
  let g = b.S('u').get(b.h('u').r);
  near('reg vout', g.vout, 5, 0.02); near('reg iin', g.iin, 0.505, 0.005); near('reg heat', g.p, 3.56, 0.05);
  // the same regulator from 5.5 V is in dropout
  b.set(b.h('s'), { volts: 5.5 }); b.solve();
  g = b.S('u').get(b.h('u').r);
  if (!g.dropout) fails.push('reg: should report dropout at 5.5 V in'); near('reg dropout vout', g.vout, 4.4, 0.05);
  // bench supply current limit: 5 V / 1 A into 1 Ω → ~1 V
  b = createBench().add('p', E => ({ s: E.SUPPLY('+', '-', 5, 1) })).add('l', E => E.R('1', '2', 1)).wire('p:+', 'l:1').wire('l:2', 'p:-').solve();
  near('supply limit', b.S('p').i(b.h('p').s), 1, 0.01);
  // GPIO HIGH into 100 Ω, and 5 V through 100 Ω into a 3.3 V pin (clamp current)
  b = createBench().add('rail', E => E.V('+', '-', 5)).add('mcu', E => ({ g: E.GPIO('P', 'VCC', 'GND', { mode: 'output', level: 1, rout: 30 }) }))
    .add('l', E => E.R('1', '2', 100)).wire('rail:+', 'mcu:VCC').wire('rail:-', 'mcu:GND').wire('mcu:P', 'l:1').wire('l:2', 'mcu:GND').solve();
  near('gpio source', b.S('mcu').i(b.h('mcu').g), 5 / 130, 0.001);
  b = createBench().add('r3', E => E.V('+', '-', 3.3)).add('r5', E => E.V('+', '-', 5)).add('mcu', E => ({ g: E.GPIO('P', 'VCC', 'GND', {}) }))
    .add('l', E => E.R('1', '2', 100)).wire('r3:+', 'mcu:VCC').wire('r3:-', 'mcu:GND').wire('r5:-', 'mcu:GND').wire('r5:+', 'l:1').wire('l:2', 'mcu:P').solve();
  near('gpio clamp', b.S('mcu').get(b.h('mcu').g).iclampHi, 0.0095, 0.0015);
  // floating input vs pulled-up input
  b = createBench().add('r3', E => E.V('+', '-', 3.3)).add('mcu', E => ({ g: E.GPIO('P', 'VCC', 'GND', {}) })).add('w', E => E.SW('1', '2', false))
    .wire('r3:+', 'mcu:VCC').wire('r3:-', 'mcu:GND').wire('mcu:P', 'w:1').wire('w:2', 'mcu:GND').solve();
  if (!b.S('mcu').floating('P')) fails.push('input with an open switch should float');
  b.set(b.h('mcu').g, { mode: 2 }); b.solve();
  if (b.S('mcu').floating('P') || b.S('mcu').v('P') < 3.2) fails.push('INPUT_PULLUP should pull the pin to 3.3 V');
  // half-bridge at 50 % into 10 Ω from 12 V with L298N-like drops
  b = createBench().add('s', E => E.V('+', '-', 12)).add('hb', E => ({ h: E.HB('VS', 'GND', 'OUT', { mode: 'high', duty: 0.5, dropHi: 1.2, dropLo: 0.8, ron: 0.2 }) }))
    .add('l', E => E.R('1', '2', 10)).wire('s:+', 'hb:VS').wire('s:-', 'hb:GND').wire('hb:OUT', 'l:1').wire('l:2', 'hb:GND').solve();
  g = b.S('hb').get(b.h('hb').h);
  near('hb current', g.i, 0.49, 0.01); near('hb supply current', g.iin, 0.245, 0.006);
  // constant load sags a soft supply
  b = createBench().add('s', E => E.V('+', '-', 5, 0.5)).add('l', E => ({ l: E.LOAD('V', 'G', 0.2) })).wire('s:+', 'l:V').wire('s:-', 'l:G').solve();
  near('load sag', b.S('l').vd('V', 'G'), 4.9, 0.01); near('load current', b.S('l').i(b.h('l').l), 0.2, 0.001);
  // unconnected load reads 0 V (element dropped)
  b = createBench().add('l', E => E.LOAD('V', 'G', 0.2)).solve();
  near('dangling load', b.S('l').vd('V', 'G'), 0, 1e-9);
  return fails;
}
