// Electronics Lab — parts catalog: pinouts, electrical models, thermal limits.
import { Resistor, Switch, Battery, PSU, Capacitor, Inductor, Diode, BJT, MOSFET, Behav, Motor, VT, softplus, sigmoid, DTMIN } from './engine.js';

// ---------- formatting ----------
const PFX = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
export function fmt(v, unit, digits = 3) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a < 1e-15) return '0 ' + unit;
  for (const [m, p] of PFX) {
    if (a >= m * 0.9995) {
      const s = (v / m).toPrecision(digits);
      return `${+s} ${p}${unit}`;
    }
  }
  return `${(v / 1e-12).toPrecision(digits)} p${unit}`;
}
export const fmtR = R => fmt(R, 'Ω', 3).replace(' ', '');
export const fmtC = C => fmt(C, 'F', 3).replace(' ', '');

const E12 = [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
export const RVALS = [];
for (let d = 1; d <= 6; d++) for (const m of E12) RVALS.push(Math.round(m * 10 ** d * 100) / 100);
RVALS.push(1e7);
export const CVALS_CER = [10e-12, 100e-12, 1e-9, 4.7e-9, 10e-9, 22e-9, 47e-9, 100e-9, 220e-9, 470e-9, 1e-6];
export const CVALS_EL = [1e-6, 2.2e-6, 4.7e-6, 10e-6, 22e-6, 47e-6, 100e-6, 220e-6, 470e-6, 1000e-6];
export const LVALS = [100e-6, 1e-3, 10e-3, 100e-3];

// ---------- semiconductor parameter sets ----------
const nvt2 = 2 * VT;
function ledParams(Vf, Rs = 10) {
  const vd0 = Vf - 0.02 * Rs;
  return { Is: 0.02 / Math.exp(vd0 / nvt2), n: 2, Rs, BV: 20, Ibv: 1e-5, nbv: 2 };
}
export const LEDS = {
  red: { Vf: 2.0, nm: 630, glow: [255, 40, 25], lens: 'rgba(235,40,30,0.78)', name: 'Red' },
  orange: { Vf: 2.05, nm: 605, glow: [255, 120, 20], lens: 'rgba(250,120,30,0.78)', name: 'Orange' },
  yellow: { Vf: 2.1, nm: 590, glow: [255, 210, 30], lens: 'rgba(245,205,40,0.75)', name: 'Yellow' },
  green: { Vf: 2.2, nm: 570, glow: [90, 255, 60], lens: 'rgba(70,200,60,0.75)', name: 'Green' },
  blue: { Vf: 3.1, nm: 465, glow: [50, 110, 255], lens: 'rgba(60,110,240,0.78)', name: 'Blue' },
  white: { Vf: 3.2, nm: 0, glow: [235, 240, 255], lens: 'rgba(235,240,250,0.75)', name: 'White' },
};
for (const k in LEDS) LEDS[k].P = ledParams(LEDS[k].Vf);
const TRUEGREEN = ledParams(3.0);
export const DIODES = {
  '1N4148': { P: { Is: 2.52e-9, n: 1.752, Rs: 0.568, BV: 100, Ibv: 1e-4, nbv: 1 }, th: { Rth: 350, Cth: 0.005, warn: 125, burn: 210 }, look: 'glass', desc: 'Small-signal switching diode' },
  '1N4007': { P: { Is: 7.02e-9, n: 1.8, Rs: 0.034, BV: 1000, Ibv: 5e-6, nbv: 1 }, th: { Rth: 100, Cth: 0.05, warn: 130, burn: 210 }, look: 'black', desc: '1 A rectifier diode' },
  '1N5819': { P: { Is: 7.7e-7, n: 1.1, Rs: 0.05, BV: 40, Ibv: 1e-4, nbv: 1 }, th: { Rth: 100, Cth: 0.05, warn: 110, burn: 180 }, look: 'black', desc: '1 A Schottky diode (low drop)' },
  'Zener 3.3V': { P: { Is: 1e-11, n: 1.5, Rs: 5, BV: 3.3, Ibv: 1e-3, nbv: 1.5 }, th: { Rth: 300, Cth: 0.01, warn: 130, burn: 210 }, look: 'glass', desc: '3.3 V Zener (1N4728A-style)' },
  'Zener 5.1V': { P: { Is: 1e-11, n: 1.5, Rs: 5, BV: 5.1, Ibv: 1e-3, nbv: 1.5 }, th: { Rth: 300, Cth: 0.01, warn: 130, burn: 210 }, look: 'glass', desc: '5.1 V Zener (1N4733A-style)' },
  'Zener 9.1V': { P: { Is: 1e-11, n: 1.5, Rs: 6, BV: 9.1, Ibv: 1e-3, nbv: 1.5 }, th: { Rth: 300, Cth: 0.01, warn: 130, burn: 210 }, look: 'glass', desc: '9.1 V Zener (1N4739A-style)' },
};
// pins: the leg order with the flat face towards you (2N parts are E B C, the European BC parts C B E)
export const BJTS = {
  '2N3904': { pol: 1, P: { Is: 6.734e-15, Bf: 300, Br: 4, Ikf: 0.07 }, BV: 40, pins: ['E', 'B', 'C'], desc: 'General-purpose NPN, 200 mA' },
  '2N2222': { pol: 1, P: { Is: 14.34e-15, Bf: 255.9, Br: 6.092, Ikf: 0.2847 }, BV: 40, pins: ['E', 'B', 'C'], desc: 'NPN switching transistor, 600 mA' },
  'BC547': { pol: 1, P: { Is: 2.39e-14, Bf: 294.3, Br: 7.946, Ikf: 0.1357 }, BV: 45, pins: ['C', 'B', 'E'], desc: 'General-purpose NPN, 100 mA · legs C B E' },
  '2N3906': { pol: -1, P: { Is: 1.41e-15, Bf: 180.7, Br: 4.977, Ikf: 0.08 }, BV: 40, pins: ['E', 'B', 'C'], desc: 'General-purpose PNP, 200 mA' },
};
const bjtPins = c => BJTS[c.props.model]?.pins || ['E', 'B', 'C'];
// [collector, base, emitter] nodes of a placed transistor, whatever its leg order
const bjtCBE = (c, N) => { const pn = bjtPins(c); return ['C', 'B', 'E'].map(k => N[pn.indexOf(k)]); };
export const FETS = {
  '2N7000': { pol: 1, P: { Vth: 2.1, K: 0.07, lambda: 0.02 }, Cgs: 60e-12, pins: ['S', 'G', 'D'], pkg: 'TO92', body: { Is: 1e-12, n: 1.2, Rs: 1 }, desc: 'Small N-channel MOSFET, 200 mA' },
  'IRLZ44N': { pol: 1, P: { Vth: 1.8, K: 14, lambda: 0.01 }, Cgs: 1.7e-9, pins: ['G', 'D', 'S'], pkg: 'TO220', body: { Is: 1e-10, n: 1.2, Rs: 0.02 }, desc: 'Logic-level power N-MOSFET, 47 A' },
  'IRF540N': { pol: 1, P: { Vth: 3.0, K: 3.25, lambda: 0.01 }, Cgs: 1.9e-9, pins: ['G', 'D', 'S'], pkg: 'TO220', body: { Is: 1e-10, n: 1.2, Rs: 0.02 }, desc: 'Power N-MOSFET, 33 A · needs a 10 V gate drive' },
  'BS250': { pol: -1, P: { Vth: 2.0, K: 0.06, lambda: 0.02 }, Cgs: 60e-12, pins: ['D', 'G', 'S'], pkg: 'TO92', body: { Is: 1e-12, n: 1.2, Rs: 1 }, desc: 'Small P-channel MOSFET, 180 mA' },
  'IRF4905': { pol: -1, P: { Vth: 3.0, K: 8, lambda: 0.01 }, Cgs: 3.5e-9, pins: ['G', 'D', 'S'], pkg: 'TO220', body: { Is: 1e-10, n: 1.2, Rs: 0.02 }, desc: 'Power P-MOSFET, 74 A · needs a 10 V gate drive' },
};
const SUBSTRATE = { Is: 1e-12, n: 1.3, Rs: 1.5 };
export const BATTS = {
  '9V': { V: 9, r: 1.7, name: '9 V battery', look: 'nine' },
  '2xAA': { V: 3, r: 0.3, name: '2×AA pack (3 V)', look: 'aa', cells: 2 },
  '3xAA': { V: 4.5, r: 0.45, name: '3×AA pack (4.5 V)', look: 'aa', cells: 3 },
  '4xAA': { V: 6, r: 0.6, name: '4×AA pack (6 V)', look: 'aa', cells: 4 },
  'CR2032': { V: 3, r: 15, name: 'CR2032 coin cell (3 V)', look: 'coin' },
};

const TH = {
  res: { Rth: 340, Cth: 0.02, warn: 160, burn: 350 },
  led: { Rth: 350, Cth: 0.0015, warn: 85, burn: 130 },
  to92: { Rth: 200, Cth: 0.02, warn: 110, burn: 200 },
  to92f: { Rth: 312, Cth: 0.02, warn: 110, burn: 200 },
  to220: { Rth: 62, Cth: 0.6, warn: 120, burn: 200 },
  dip: { Rth: 100, Cth: 0.2, warn: 110, burn: 170 },
  pot: { Rth: 150, Cth: 0.2, warn: 140, burn: 300 },
  batt: { Rth: 25, Cth: 15, warn: 55, burn: 90 },
  ldr: { Rth: 300, Cth: 0.05, warn: 140, burn: 250 },
  motor: { Rth: 30, Cth: 5, warn: 90, burn: 160 },
  coil: { Rth: 60, Cth: 2, warn: 100, burn: 155 },
  spk: { Rth: 50, Cth: 2, warn: 100, burn: 150 },
  buzz: { Rth: 200, Cth: 0.2, warn: 100, burn: 150 },
  ind: { Rth: 120, Cth: 0.1, warn: 120, burn: 200 },
};

// ---------- helpers ----------
const V = (sim, n) => sim.E.x[n];
const ema = (c, k, v, dt, tau = 0.03) => { c[k] = (c[k] || 0) + (v - (c[k] || 0)) * Math.min(1, dt / tau); };
function freqTrack(st, v, t, dt) {
  // zero-crossing frequency counter on a signal around its running mean
  st.fm = (st.fm ?? v) + (v - (st.fm ?? v)) * Math.min(1, dt / 0.05);
  st.fhi = Math.max(st.fhi ?? v, v); st.flo = Math.min(st.flo ?? v, v);
  const amp = (st.fhi - st.flo) / 2;
  const mid = (st.fhi + st.flo) / 2;
  const s = v > mid + amp * 0.1 ? 1 : v < mid - amp * 0.1 ? -1 : (st.fs || 0);
  if (s === 1 && st.fs === -1) { st.fn = (st.fn || 0) + 1; if (st.ft0 == null) { st.ft0 = t; st.fn = 0; } st.ft1 = t; }
  st.fs = s;
  st.fw = (st.fw || 0) + dt;
  if (st.fw >= 0.12) {
    const n = st.fn || 0;
    st.freq = (n >= 1 && st.ft1 > st.ft0) ? n / (st.ft1 - st.ft0) : 0;
    st.amp = amp; st.fw = 0; st.fn = 0; st.ft0 = null; st.fhi = v; st.flo = v;
  }
}
// The LM317 as a piecewise-linear device. In each mode its output current is a linear function of the pin voltages,
// so a solve never meets a kink; logic() picks the mode from each solution, the way the digital chips switch. (A
// smooth model with a 1.5 A limit and no way to pull its output down left the solver bouncing between 0 and 136 V:
// the 1.25 V it holds is measured from ADJ, which itself hangs on the output through R1 and R2.)
//   reg: OUT = ADJ + 1.25 V (2.5 mΩ)   drop: OUT = IN − 1.7 V (dropout)   lim: 1.5 A, less when hot   off: no output
// current (it can't pull its output down). While it has input headroom, 2 mA of its own bias leaves through OUT and
// 50 µA through ADJ.
const LM317_G = 400;
class LM317Dev {
  constructor(adj, out, inp, st) { this.adj = adj; this.out = out; this.inp = inp; this.st = st; this.i = 0; this.v = 0; this.pw = 0; this.joins = [inp, out]; }
  get limit() { return 1.5 * Math.max(0.02, Math.min(1, (165 - (this.st.T ?? 25)) / 15)); }
  // output current (not counting the bias) for the pin voltages in x, in the present mode
  io(x) {
    const { adj, out, inp, st } = this, G = LM317_G;
    return st.mode === 'reg' ? G * (x[adj] + 1.25 - x[out]) : st.mode === 'drop' ? G * (x[inp] - 1.7 - x[out]) : st.mode === 'lim' ? this.limit : 0;
  }
  stamp(E) {
    const { adj, out, inp, st } = this, G = LM317_G;
    if (st.pw) { E.I(out, 2e-3); E.I(adj, 50e-6); E.I(inp, -2e-3 - 50e-6); }
    if (st.mode === 'reg') {
      E.J(out, out, G); E.J(out, adj, -G); E.I(out, 1.25 * G);
      E.J(inp, out, -G); E.J(inp, adj, G); E.I(inp, -1.25 * G);
    } else if (st.mode === 'drop') { E.G(inp, out, G); E.I(out, -1.7 * G); E.I(inp, 1.7 * G); }
    else if (st.mode === 'lim') { const Il = this.limit; E.I(out, Il); E.I(inp, -Il); }
  }
  // the mode this solution calls for; true when it changed (then the same instant is solved again). Between off and
  // limiting it always passes through regulating, so a jump never skips the mode the answer is in; and a solution
  // that breaks its own mode's assumption (regulating above IN − 1.7 V) first moves to the neighbouring mode.
  pick(x) {
    const { adj, out, inp, st } = this, was = st.mode + st.pw, G = LM317_G;
    const tgt = x[adj] + 1.25, top = x[inp] - 1.7, lin = tgt <= top ? 'reg' : 'drop';
    if (st.mode === 'off') {
      st.pw = x[inp] - x[out] > (st.pw ? 0.6 : 1);
      if (st.pw && Math.min(tgt, top) > x[out]) st.mode = lin;
    } else if ((st.mode === 'reg' || st.mode === 'drop') && st.mode !== lin) st.mode = lin;
    else {
      const drive = G * (Math.min(tgt, top) - x[out]);   // what regulating gives here
      if (st.mode === 'lim') st.mode = drive < this.limit ? lin : 'lim';
      else if (drive > this.limit) st.mode = 'lim';
      else if (drive < 0) { st.mode = 'off'; st.pw = x[inp] - x[out] > 0.6; }
    }
    return was !== st.mode + st.pw;
  }
  post(E) {
    const x = E.x, { adj, out, inp, st } = this;
    this.i = this.io(x); this.v = x[inp] - x[out];
    this.pw = Math.max(0, this.i * this.v) + (st.pw ? 2e-3 * this.v + 50e-6 * (x[inp] - x[adj]) : 0);
  }
}

function vmaxStress(c, sim, vs, vmax, dt, what) {
  const st = c.state;
  if (vs > vmax) { st.ov = (st.ov || 0) + dt * (1 + (vs - vmax)); if (st.ov > 0.25) sim.burn(c, `${what} ${vs.toFixed(1)} V is above its ${vmax} V absolute maximum`); }
  else st.ov = Math.max(0, (st.ov || 0) - dt);
}
function readIn(sim, n, vg, vs, prev, lo, hi) {
  if (sim.E.floating(n)) return sim.noise(n);
  const v = sim.E.x[n] - vg;
  if (v > hi * vs) return true;
  if (v < lo * vs) return false;
  return prev;
}

// time until a node voltage (relative to vg) reaches a threshold, for breakpoint-accurate switching
function cross(sim, n, g, th, dt) {
  const E = sim.E, v = E.x[n] - E.x[g], vp = E.xp[n] - E.xp[g], r = (v - vp) / dt;
  if (!r || E.floating(n)) return Infinity;
  const T = (th - v) / r;
  if (T <= 0) return Infinity;
  return T > 4 * DTMIN ? 0.9 * T : T + DTMIN;
}

// ---------- logic IC factory ----------
const G2 = { NAND: (a, b) => !(a && b), AND: (a, b) => a && b, OR: (a, b) => a || b, NOR: (a, b) => !(a || b), XOR: (a, b) => a !== b };
function quad(f) {
  return [{ i: [1, 2], o: 3, f }, { i: [4, 5], o: 6, f }, { i: [9, 10], o: 8, f }, { i: [12, 13], o: 11, f }];
}
function hex(f) {
  return [[1, 2], [3, 4], [5, 6], [9, 8], [11, 10], [13, 12]].map(([i, o]) => ({ i: [i], o, f }));
}
function logicIC(spec) {
  return {
    cat: 'Chips', kind: 'fixed', dip: spec.pins, dyn: 3, thermal: TH.dip, prefix: 'U',
    build(c, N) {
      const st = c.state, vcc = N[spec.vcc - 1], gnd = N[spec.gnd - 1];
      st.o = st.o || spec.gates.map(() => false);
      st.in = st.in || {};
      const devs = [new Resistor(vcc, gnd, 1e6), new Diode(gnd, vcc, SUBSTRATE)];
      c._sw = [];
      spec.gates.forEach((gt, k) => {
        const o = N[gt.o - 1];
        const hs = new Switch(vcc, o, () => st.pw && st.o[k], 60);
        const ls = new Switch(o, gnd, () => st.pw && !st.o[k], 60);
        c._sw.push(hs, ls); devs.push(hs, ls);
      });
      return devs;
    },
    logic(c, sim) {
      const st = c.state, N = c._n, x = sim.E.x;
      const vg = x[N[spec.gnd - 1]], vs = x[N[spec.vcc - 1]] - vg;
      st.vs = vs;
      const pw = vs > 1.5;
      let ch = pw !== st.pw;
      st.pw = pw;
      const ron = spec.ron / Math.max(vs, 1);
      for (const s of c._sw) s.Ron = ron;
      if (!pw) return ch;
      const flt = [];
      const rd = p => {
        const n = N[p - 1];
        if (sim.E.floating(n)) flt.push(p);
        const r = readIn(sim, n, vg, vs, st.in[p] ?? false, spec.lo, spec.hi);
        st.in[p] = r; return r;
      };
      spec.gates.forEach((gt, k) => {
        const o = gt.i.length === 1 ? gt.f(rd(gt.i[0])) : gt.f(rd(gt.i[0]), rd(gt.i[1]));
        if (o !== st.o[k]) { st.o[k] = o; ch = true; }
      });
      st.flt = flt;
      return ch;
    },
    after(c, sim, dt) { vmaxStress(c, sim, c.state.vs || 0, spec.vmax, dt, 'Supply'); },
    hint(c, sim, dt) {
      const st = c.state, N = c._n, g = N[spec.gnd - 1];
      if (!st.pw) return Infinity;
      let h = Infinity;
      for (const gt of spec.gates) for (const p of gt.i) h = Math.min(h, cross(sim, N[p - 1], g, (st.in[p] ? spec.lo : spec.hi) * st.vs, dt));
      return h;
    },
    info(c) {
      const st = c.state;
      const r = [['Supply', st.pw ? `${(st.vs || 0).toFixed(2)} V` : 'unpowered']];
      if (st.flt && st.flt.length) r.push(['Floating inputs', 'pin ' + st.flt.join(', ')]);
      return r;
    },
    ...spec.def,
  };
}
const HC = (name, label, gates, what) => logicIC({
  pins: 14, vcc: 14, gnd: 7, vmax: 7, ron: 300, lo: 0.45, hi: 0.55, gates,
  def: { name, label, desc: `${what}. CMOS logic for 2–6 V: VCC on pin 14, GND on pin 7`, pinNames: DIPN(14, 7, 14) },
});
function DIPN(n, gnd, vcc, names) {
  const a = [];
  for (let i = 1; i <= n; i++) a.push(names && names[i] ? names[i] : i === gnd ? 'GND' : i === vcc ? 'VCC' : String(i));
  return a;
}

// ---------- driver chips ----------
// L293D output stage: a Darlington to VCC2 (≈ 1.4 V drop at 0.6 A), one to GND (≈ 1.2 V at 0.6 A) and the clamp diodes
const L293_HI = { Is: 5.5e-9, n: 2.5, Rs: 0.3 }, L293_LO = { Is: 8.3e-8, n: 2.5, Rs: 0.3 }, CLAMP = { Is: 1e-9, n: 1.7, Rs: 0.3 };
const L293_CH = [{ a: 2, y: 3 }, { a: 7, y: 6 }, { a: 10, y: 11 }, { a: 15, y: 14 }]; // channel k is enabled by pin 1 (k < 2) or pin 9
// ULN2003 channel: 2.7 kΩ into a Darlington (driver Q1, power Q2 with ≈ 0.6 Ω of emitter metal), 7.2 kΩ and 3 kΩ base
// resistors, a clamp diode from the output to COM. Gives ≈ 0.9 V at 100 mA and ≈ 1.1 V at 350 mA, as the datasheet.
const ULN_Q1 = { Is: 1e-14, Bf: 60, Br: 2, Ikf: 0.1 }, ULN_Q2 = { Is: 5e-14, Bf: 60, Br: 2, Ikf: 0.5 }, ULN_D = { Is: 1e-9, n: 1.7, Rs: 0.5 };
// 74HC595 outputs QA…QH (pins 15, 1–7) and the serial output QH′ (pin 9)
const HC595_OUT = [15, 1, 2, 3, 4, 5, 6, 7, 9];
const bits8 = v => Array.from({ length: 8 }, (_, k) => (v >> k) & 1).join('');

// pin geometry for a DIP: index k (0-based pin number-1) → [dx, dy] ; pin 1 bottom-left, counter-clockwise
export function dipFP(n) {
  const h = n / 2, fp = [];
  for (let i = 0; i < n; i++) fp.push(i < h ? [i, 3] : [n - 1 - i, 0]);
  return fp;
}

// ---------- the catalog ----------
export const PARTS = {
  wire: {
    name: 'Jumper wire', cat: 'Basics', kind: 'two', prefix: 'W', pinNames: ['A', 'B'],
    build: (c, N) => [new Resistor(N[0], N[1], 0.03)],
    after(c) { c._i = c._d[0].i; },
    info: c => [['Current', fmt(c._d?.[0]?.i || 0, 'A')]],
  },
  resistor: {
    name: 'Resistor', cat: 'Basics', kind: 'two', prefix: 'R', props: { R: 1000 }, pinNames: ['1', '2'],
    thermal: TH.res, desc: '¼ W carbon film resistor',
    edit: [{ k: 'R', label: 'Resistance', opts: RVALS, f: fmtR }],
    value: c => fmtR(c.props.R),
    build: (c, N) => [new Resistor(N[0], N[1], c.props.R)],
    after(c) { c._i = c._d[0].i; },
    info: c => { const d = c._d[0]; return [['Value', fmtR(c.props.R)], ['Voltage', fmt(Math.abs(d.v), 'V')], ['Current', fmt(Math.abs(d.i), 'A')], ['Power', fmt(d.pw, 'W') + ' of 250 mW']]; },
  },
  mystery: {
    name: 'Mystery resistor', cat: 'Basics', kind: 'two', prefix: 'RX', props: { R: 4700 }, pinNames: ['1', '2'],
    thermal: TH.res, desc: 'A resistor with its colour bands taped over',
    value: () => '?',
    build: (c, N) => [new Resistor(N[0], N[1], c.props.R)],
    after(c) { c._i = c._d[0].i; },
    info: c => [['Value', 'hidden — measure it'], ['Current', fmt(Math.abs(c._d[0].i), 'A')]],
  },
  led: {
    name: 'LED', cat: 'Basics', kind: 'two', prefix: 'D', props: { color: 'red' }, pinNames: ['A (+)', 'K (−)'],
    thermal: TH.led, desc: '5 mm LED · ~20 mA nominal, 30 mA max',
    edit: [{ k: 'color', label: 'Colour', opts: Object.keys(LEDS), f: k => LEDS[k].name }],
    value: c => LEDS[c.props.color].name,
    build: (c, N) => [new Diode(N[0], N[1], LEDS[c.props.color].P)],
    after(c, sim, dt) { const d = c._d[0]; c._i = d.i; ema(c, '_ai', Math.max(0, d.i), dt); },
    info: c => { const d = c._d[0]; return [['Forward voltage', fmt(d.v, 'V')], ['Current', fmt(d.i, 'A')], ['Junction', `${c.state.T.toFixed(0)} °C`]]; },
  },
  rgbled: {
    name: 'RGB LED', cat: 'Basics', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0], [3, 0]], prefix: 'D', pinNames: ['R', 'K (−)', 'G', 'B'],
    thermal: { ...TH.led, Cth: 0.003 }, desc: 'Common-cathode RGB LED: R, cathode, G, B',
    build(c, N) { return [new Diode(N[0], N[1], LEDS.red.P), new Diode(N[2], N[1], TRUEGREEN), new Diode(N[3], N[1], LEDS.blue.P)]; },
    after(c, sim, dt) { const d = c._d; ema(c, '_r', Math.max(0, d[0].i), dt); ema(c, '_g', Math.max(0, d[1].i), dt); ema(c, '_b', Math.max(0, d[2].i), dt); },
    info: c => [['Red', fmt(c._d[0].i, 'A')], ['Green', fmt(c._d[1].i, 'A')], ['Blue', fmt(c._d[2].i, 'A')]],
  },
  diode: {
    name: 'Diode', cat: 'Semis', kind: 'two', prefix: 'D', props: { model: '1N4148' }, pinNames: ['A (+)', 'K (−)'],
    edit: [{ k: 'model', label: 'Type', opts: Object.keys(DIODES) }],
    value: c => c.props.model,
    desc: 'Signal, rectifier, Schottky and Zener diodes',
    thermalOf: c => DIODES[c.props.model].th,
    build: (c, N) => [new Diode(N[0], N[1], DIODES[c.props.model].P)],
    after(c) { c._i = c._d[0].i; },
    info: c => { const d = c._d[0]; return [['Type', c.props.model], ['Voltage', fmt(d.v, 'V')], ['Current', fmt(d.i, 'A')]]; },
  },
  ceramic: {
    name: 'Ceramic capacitor', cat: 'Basics', kind: 'two', prefix: 'C', props: { C: 100e-9 }, pinNames: ['1', '2'], dyn: 2,
    desc: 'Non-polarised, 50 V', edit: [{ k: 'C', label: 'Capacitance', opts: CVALS_CER, f: fmtC }],
    value: c => fmtC(c.props.C),
    build: (c, N) => [new Capacitor(N[0], N[1], c.props.C, c.state)],
    after(c, sim) { c._i = c._d[0].i; const v = Math.abs(c._d[0].v); if (v > 60) sim.burn(c, `${v.toFixed(0)} V exceeded its 50 V rating`); },
    info: c => [['Value', fmtC(c.props.C)], ['Voltage', fmt(c._d[0].v, 'V')], ['Current', fmt(c._d[0].i, 'A')]],
  },
  elcap: {
    name: 'Electrolytic capacitor', cat: 'Basics', kind: 'two', prefix: 'C', props: { C: 100e-6, Vr: 16 }, pinNames: ['+', '−'], dyn: 2,
    desc: 'Polarised! Stripe marks the − lead. 16 V rating',
    edit: [{ k: 'C', label: 'Capacitance', opts: CVALS_EL, f: fmtC }],
    value: c => fmtC(c.props.C),
    build: (c, N) => [new Capacitor(N[0], N[1], c.props.C, c.state)],
    after(c, sim, dt) {
      const d = c._d[0], st = c.state, v = d.v;
      c._i = d.i;
      if (v < -1.5) st.rev = (st.rev || 0) + dt * (-v - 1.5);
      else st.rev = Math.max(0, (st.rev || 0) - dt * 0.05);
      if (v > c.props.Vr * 1.2) st.ovv = (st.ovv || 0) + dt * (v - c.props.Vr);
      if ((st.rev || 0) > 2) sim.burn(c, 'reverse-polarised: it vented and popped');
      else if ((st.ovv || 0) > 0.5) sim.burn(c, `${v.toFixed(1)} V exceeded its ${c.props.Vr} V rating`);
    },
    info: c => [['Value', `${fmtC(c.props.C)} ${c.props.Vr} V`], ['Voltage', fmt(c._d[0].v, 'V')], ['Current', fmt(c._d[0].i, 'A')]],
  },
  inductor: {
    name: 'Inductor', cat: 'Basics', kind: 'two', prefix: 'L', props: { L: 10e-3 }, pinNames: ['1', '2'], dyn: 2, thermal: TH.ind,
    desc: 'Wire-wound inductor', edit: [{ k: 'L', label: 'Inductance', opts: LVALS, f: v => fmt(v, 'H').replace(' ', '') }],
    value: c => fmt(c.props.L, 'H').replace(' ', ''),
    build: (c, N) => [new Inductor(N[0], N[1], c.props.L, { 1e-4: 0.3, 1e-3: 2, 1e-2: 20, 1e-1: 150 }[c.props.L] ?? 10, c.state)],
    after(c) { c._i = c._d[0].i; },
    info: c => [['Value', fmt(c.props.L, 'H')], ['Current', fmt(c._d[0].i, 'A')], ['Voltage', fmt(c._d[0].v, 'V')]],
  },
  pot: {
    name: 'Potentiometer', cat: 'Basics', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'VR', props: { R: 10000 }, pinNames: ['1', 'W', '3'],
    thermal: TH.pot, interact: 'knob', desc: 'Drag the knob up/down or scroll to turn it',
    edit: [{ k: 'R', label: 'Track', opts: [1000, 5000, 10000, 50000, 100000, 1e6], f: fmtR }],
    value: c => fmtR(c.props.R),
    build(c, N) { c.state.pos ??= 0.5; return [new Resistor(N[0], N[1], 1), new Resistor(N[1], N[2], 1)]; },
    update(c) { const p = c.state.pos, R = c.props.R; c._d[0].R = Math.max(R * p, 0.5); c._d[1].R = Math.max(R * (1 - p), 0.5); },
    info: c => [['Track', fmtR(c.props.R)], ['Wiper 1→W', fmtR(c.props.R * c.state.pos)], ['Wiper W→3', fmtR(c.props.R * (1 - c.state.pos))]],
  },
  ldr: {
    name: 'Photoresistor', cat: 'Sensors', kind: 'two', prefix: 'LDR', pinNames: ['1', '2'], thermal: TH.ldr,
    desc: 'Light-dependent resistor: ~10 kΩ at 10 lux, ~1 MΩ in the dark',
    build: (c, N) => [new Resistor(N[0], N[1], 1e4)],
    update(c, sim, dt) {
      const lux = Math.max(sim.env.lux, 0.01);
      const tgt = Math.log(Math.min(1e6, Math.max(80, 1e4 * Math.pow(lux / 10, -0.7))));
      const st = c.state; st.lr = st.lr ?? tgt;
      st.lr += (tgt - st.lr) * Math.min(1, dt / (tgt > st.lr ? 0.08 : 0.02));
      c._d[0].R = Math.exp(st.lr);
    },
    after(c) { c._i = c._d[0].i; },
    info: (c, sim) => [['Light', `${sim.env.lux.toFixed(sim.env.lux < 10 ? 1 : 0)} lux`], ['Resistance', fmtR(c._d[0].R)]],
  },
  ntc: {
    name: 'Thermistor (NTC)', cat: 'Sensors', kind: 'two', prefix: 'TH', pinNames: ['1', '2'], thermal: { Rth: 400, Cth: 0.005, warn: 150, burn: 250 },
    desc: '10 kΩ at 25 °C, B = 3950. Follows the room temperature',
    build: (c, N) => [new Resistor(N[0], N[1], 1e4)],
    update(c) { const T = c.state.T + 273.15; c._d[0].R = 1e4 * Math.exp(3950 * (1 / T - 1 / 298.15)); },
    after(c) { c._i = c._d[0].i; },
    info: c => [['Temperature', `${c.state.T.toFixed(1)} °C`], ['Resistance', fmtR(c._d[0].R)]],
  },
  button: {
    name: 'Push button', cat: 'Switches', kind: 'fixed', fp: [[0, 0], [2, 0], [0, 3], [2, 3]], prefix: 'SW', pinNames: ['1', '2', '1′', '2′'],
    interact: 'press', desc: '4-leg tactile switch: legs 1–1′ and 2–2′ are always joined; pressing joins 1 to 2. Rated 50 mA',
    build(c, N) {
      return [new Resistor(N[0], N[2], 0.02), new Resistor(N[1], N[3], 0.02), new Switch(N[0], N[1], () => c.state.pressed, 0.08)];
    },
    after(c) { c._i = c._d[2].i; c.state.imax = Math.max(c.state.imax || 0, Math.abs(c._i)); },
    info: c => [['State', c.state.pressed ? 'pressed' : 'released'], ['Current', fmt(Math.abs(c._d[2].i), 'A')]],
  },
  slide: {
    name: 'Slide switch', cat: 'Switches', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'S', pinNames: ['A', 'COM', 'B'],
    interact: 'toggle', desc: 'SPDT: the middle pin connects to A or B. Click to flip',
    build(c, N) { return [new Switch(N[0], N[1], () => !c.state.pos, 0.05), new Switch(N[1], N[2], () => !!c.state.pos, 0.05)]; },
    info: c => [['Position', c.state.pos ? 'COM–B' : 'A–COM']],
  },
  relay: {
    name: 'Relay 5 V', cat: 'Switches', kind: 'fixed', fp: [[0, 0], [4, 0], [0, 3], [2, 3], [4, 3]], prefix: 'K', pinNames: ['Coil', 'NC', 'Coil', 'COM', 'NO'],
    dyn: 2, thermal: TH.coil, desc: '5 V SPDT relay · 70 Ω coil, ~100 mH. Needs a flyback diode!',
    build(c, N) { return [new Inductor(N[0], N[2], 0.1, 70, c.state), new Switch(N[3], N[4], () => !!c.state.on, 0.05), new Switch(N[3], N[1], () => !c.state.on, 0.05)]; },
    after(c, sim, dt) {
      const st = c.state, i = Math.abs(c._d[0].i);
      const want = st.on ? i > 0.008 : i > 0.053;
      if (want !== !!st.on) { st.tt = (st.tt || 0) + dt; if (st.tt > 0.006) { st.on = want; st.tt = 0; sim.emit({ t: 'click', c }); } }
      else st.tt = 0;
    },
    info: c => [['Coil current', fmt(c._d[0].i, 'A')], ['Contacts', c.state.on ? 'COM→NO' : 'COM→NC']],
  },
  npn: {
    name: 'NPN transistor', cat: 'Semis', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'Q', props: { model: '2N3904' }, pinNamesOf: bjtPins,
    thermal: TH.to92, edit: [{ k: 'model', label: 'Type', opts: ['2N3904', '2N2222', 'BC547'] }], value: c => c.props.model,
    desc: 'Bipolar NPN: a small base current switches a larger collector current. The leg order depends on the model (2N3904: E B C, BC547: C B E)',
    build(c, N) {
      const m = BJTS[c.props.model], [C, B, E] = bjtCBE(c, N);
      return [new BJT(C, B, E, m.P, 1), new Diode(E, C, { Is: 0, n: 1, Rs: 2, BV: m.BV, Ibv: 1e-6, nbv: 1 })];
    },
    after(c) { const q = c._d[0]; c.state.vcemax = Math.max(c.state.vcemax || 0, q.vce); },
    info: c => { const q = c._d[0]; return [['Type', c.props.model], ['I collector', fmt(q.ic, 'A')], ['I base', fmt(q.ib, 'A')], ['V CE', fmt(q.vce, 'V')], ['V BE', fmt(q.vbe, 'V')], ['Temp', `${c.state.T.toFixed(0)} °C`]]; },
  },
  pnp: {
    name: 'PNP transistor', cat: 'Semis', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'Q', props: { model: '2N3906' }, pinNamesOf: bjtPins,
    thermal: TH.to92, value: c => c.props.model, desc: 'Bipolar PNP · pins E B C with the flat face toward you',
    build(c, N) {
      const m = BJTS[c.props.model], [C, B, E] = bjtCBE(c, N);
      return [new BJT(C, B, E, m.P, -1), new Diode(C, E, { Is: 0, n: 1, Rs: 2, BV: m.BV, Ibv: 1e-6, nbv: 1 })];
    },
    after(c) { const q = c._d[0]; c.state.vcemax = Math.max(c.state.vcemax || 0, q.vce); },
    info: c => { const q = c._d[0]; return [['Type', c.props.model], ['I collector', fmt(q.ic, 'A')], ['I base', fmt(q.ib, 'A')], ['V EC', fmt(q.vce, 'V')], ['Temp', `${c.state.T.toFixed(0)} °C`]]; },
  },
  nmos: {
    name: 'N-channel MOSFET', cat: 'Semis', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'Q', props: { model: '2N7000' }, dyn: 2,
    edit: [{ k: 'model', label: 'Type', opts: ['2N7000', 'IRLZ44N', 'IRF540N'] }], value: c => c.props.model,
    desc: 'Voltage-controlled switch. The gate draws no DC current — never leave it floating',
    pinNamesOf: c => FETS[c.props.model].pins,
    thermalOf: c => (FETS[c.props.model].pkg === 'TO220' ? TH.to220 : TH.to92f),
    build(c, N) { return fetBuild(c, N); },
    after(c, sim) { fetAfter(c, sim); },
    info: c => fetInfo(c),
  },
  pmos: {
    name: 'P-channel MOSFET', cat: 'Semis', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'Q', props: { model: 'BS250' }, dyn: 2,
    edit: [{ k: 'model', label: 'Type', opts: ['BS250', 'IRF4905'] }], value: c => c.props.model,
    desc: 'High-side switch: turns on when the gate is pulled below the source',
    pinNamesOf: c => FETS[c.props.model].pins,
    thermalOf: c => (FETS[c.props.model].pkg === 'TO220' ? TH.to220 : TH.to92f),
    build(c, N) { return fetBuild(c, N); },
    after(c, sim) { fetAfter(c, sim); },
    info: c => fetInfo(c),
  },
  reg7805: {
    name: '7805 regulator', cat: 'Chips', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'U', pinNames: ['IN', 'GND', 'OUT'], dyn: 0,
    thermal: { ...TH.to220, burn: 400 }, desc: 'Fixed +5 V linear regulator · needs ≥ 7 V in · thermal shutdown at 150 °C',
    build(c, N) {
      const st = c.state;
      return [new Behav([N[0], N[1], N[2]], (Vv, I) => {
        const vin = Vv[0] - Vv[1], w = 0.05;
        const tgt = 5.0 - w * softplus((5.0 - (vin - 2.0)) / w);
        const vt = Vv[1] + tgt;
        const k = Math.max(0.02, Math.min(1, (165 - (st.T ?? 25)) / 15));
        const Il = 1.5 * k, I0 = 1e-3;
        const raw = (vt - Vv[2]) / 0.02;
        const io = Il * Math.tanh(I0 * softplus(raw / I0) / Il);
        const iq = 5e-3 * sigmoid((vin - 1) / 0.2);
        I[0] = io + iq; I[1] = -iq; I[2] = -io;
      })];
    },
    after(c) { const d = c._d[0]; c.state.io = -d.cur[2]; },
    info: c => [['Output current', fmt(c.state.io || 0, 'A')], ['Temp', `${c.state.T.toFixed(0)} °C${c.state.T > 150 ? ' — thermal shutdown' : ''}`]],
  },
  lm317: {
    name: 'LM317 regulator', label: 'LM317', cat: 'Chips', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'U', pinNames: ['ADJ', 'OUT', 'IN'], dyn: 0,
    thermal: { ...TH.to220, burn: 400 },
    desc: 'Adjustable regulator: keeps OUT 1.25 V above ADJ. Set the output with two resistors: Vout = 1.25 V × (1 + R2 / R1). 1.25–37 V, 1.5 A',
    build(c, N) {
      const st = c.state;
      st.mode = st.mode || 'off';
      // ADJ can't rise above IN (a floating ADJ pin would otherwise take the 50 µA anywhere)
      return [new LM317Dev(N[0], N[1], N[2], st), new Diode(N[0], N[2], SUBSTRATE)];
    },
    logic(c, sim) { return c._d[0].pick(sim.E.x); },
    after(c, sim, dt) {
      const d = c._d[0], x = sim.E.x;
      c.state.io = d.i;
      vmaxStress(c, sim, x[d.inp] - x[d.out], 40, dt, 'Input–output difference');
    },
    info: (c, sim) => {
      const N = c._n, x = sim.E.x, st = c.state, vin = x[N[2]], vout = x[N[1]], vadj = x[N[0]], io = st.io || 0;
      const r = [['Output', fmt(vout - sim.refV(), 'V')], ['OUT − ADJ', fmt(vout - vadj, 'V')], ['Output current', fmt(io, 'A')],
        ['Temp', `${st.T.toFixed(0)} °C${st.T > 150 ? ' — thermal shutdown' : ''}`]];
      if (st.mode === 'lim') r.push(['Current limit', 'the load wants more than the chip can give: it is limiting']);
      else if (st.mode === 'drop' && vin - sim.refV() > 2.5) r.push(['Dropout', 'the input is too low: give it about 3 V more than the output']);
      else if (st.mode === 'off' && st.pw && vout - vadj > 1.3) r.push(['Too little load', 'the output creeps up: it needs 3.5 mA or more, so use R1 = 240 Ω']);
      return r;
    },
  },
  ne555: {
    name: '555 timer', label: 'NE555', cat: 'Chips', kind: 'fixed', dip: 8, prefix: 'U', dyn: 3, thermal: TH.dip,
    desc: 'Timer and oscillator: blinks LEDs, makes tones and timed pulses with a resistor and a capacitor. Runs on 4.5–16 V',
    pinNames: ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THR', 'DIS', 'VCC'],
    build(c, N) {
      const [gnd, trg, out, rst, ctl, thr, dis, vcc] = N, st = c.state;
      st.q = !!st.q;
      c._hs = new Diode(vcc, out, { Is: 1.2e-12, n: 2.2, Rs: 6 });
      return [new Resistor(vcc, ctl, 5000), new Resistor(ctl, gnd, 10000), new Resistor(vcc, gnd, 2000), new Diode(gnd, vcc, SUBSTRATE), c._hs,
        new Switch(out, gnd, () => st.pw && !st.q, 10), new Switch(dis, gnd, () => st.pw && !st.q, 15)];
    },
    after(c, sim, dt) { vmaxStress(c, sim, c.state.vs || 0, 18, dt, 'Supply'); },
    hint(c, sim, dt) {
      const st = c.state, N = c._n, x = sim.E.x;
      if (!st.pw) return Infinity;
      const vc = x[N[4]] - x[N[0]];
      return st.q ? cross(sim, N[5], N[0], vc, dt) : cross(sim, N[1], N[0], vc / 2, dt);
    },
    logic(c, sim) {
      const st = c.state, N = c._n, x = sim.E.x;
      const vg = x[N[0]], vs = x[N[7]] - vg;
      st.vs = vs; st.pw = vs > 3;
      const vc = x[N[4]] - vg;
      const flo = sim.E.floating.bind(sim.E);
      const vtr = flo(N[1]) ? (sim.noise(N[1]) ? vs : 0) : x[N[1]] - vg;
      const vth = flo(N[5]) ? (sim.noise(N[5]) ? vs : 0) : x[N[5]] - vg;
      const vr = flo(N[3]) ? vs : x[N[3]] - vg;
      const was = st.q;
      if (!st.pw || vr < 0.7) st.q = false;
      else if (vtr < vc / 2) st.q = true;
      else if (vth > vc) st.q = false;
      const en = st.pw && st.q, ch = st.q !== was || c._hs.en !== en;
      c._hs.en = en;
      st.flt = [2, 6].filter(p => flo(N[p - 1]));
      return ch;
    },
    info: c => { const st = c.state; const r = [['Supply', st.pw ? `${st.vs.toFixed(2)} V` : 'unpowered'], ['Output', !st.pw ? 'off (chip unpowered)' : st.q ? 'HIGH' : 'LOW']]; if (st.pw && st.flt?.length) r.push(['Floating', 'pin ' + st.flt.join(', ')]); return r; },
  },
  hc00: HC('74HC00 NAND', '74HC00', quad(G2.NAND), 'Four 2-input NAND gates'),
  hc02: HC('74HC02 NOR', '74HC02', [{ i: [2, 3], o: 1, f: G2.NOR }, { i: [5, 6], o: 4, f: G2.NOR }, { i: [8, 9], o: 10, f: G2.NOR }, { i: [11, 12], o: 13, f: G2.NOR }], 'Four 2-input NOR gates'),
  hc04: HC('74HC04 NOT', '74HC04', hex(a => !a), 'Six inverters (NOT gates)'),
  hc08: HC('74HC08 AND', '74HC08', quad(G2.AND), 'Four 2-input AND gates'),
  hc32: HC('74HC32 OR', '74HC32', quad(G2.OR), 'Four 2-input OR gates'),
  hc86: HC('74HC86 XOR', '74HC86', quad(G2.XOR), 'Four 2-input XOR gates'),
  cd4017: {
    name: '4017 decade counter', label: 'CD4017', cat: 'Chips', kind: 'fixed', dip: 16, prefix: 'U', dyn: 3, thermal: TH.dip,
    desc: 'Counts clock pulses: one of Q0–Q9 is high at a time. 3–15 V. Tie RESET and CLK-INH low',
    pinNames: ['Q5', 'Q1', 'Q0', 'Q2', 'Q6', 'Q7', 'Q3', 'VSS', 'Q8', 'Q4', 'Q9', 'CO', 'INH', 'CLK', 'RST', 'VDD'],
    build(c, N) {
      const st = c.state, vdd = N[15], vss = N[7];
      st.cnt = st.cnt || 0;
      const devs = [new Resistor(vdd, vss, 1e6), new Diode(vss, vdd, SUBSTRATE)];
      c._sw = [];
      const outs = [3, 2, 4, 7, 10, 1, 5, 6, 9, 11, 12];
      outs.forEach((p, k) => {
        const on = () => (k < 10 ? st.cnt === k : st.cnt < 5);
        const hs = new Switch(vdd, N[p - 1], () => st.pw && on(), 500);
        const ls = new Switch(N[p - 1], vss, () => st.pw && !on(), 500);
        c._sw.push(hs, ls); devs.push(hs, ls);
      });
      return devs;
    },
    after(c, sim, dt) { vmaxStress(c, sim, c.state.vs || 0, 18, dt, 'Supply'); },
    hint(c, sim, dt) { const st = c.state, N = c._n; return st.pw ? cross(sim, N[13], N[7], (st.clk ? 0.3 : 0.7) * st.vs, dt) : Infinity; },
    logic(c, sim) {
      const st = c.state, N = c._n, x = sim.E.x;
      const vg = x[N[7]], vs = x[N[15]] - vg;
      const was = st.cnt, wp = st.pw;
      st.vs = vs; st.pw = vs > 2.5;
      const ron = 4000 / Math.max(vs, 1);
      for (const s of c._sw) s.Ron = ron;
      if (!st.pw) return wp !== st.pw;
      const clk = readIn(sim, N[13], vg, vs, !!st.clk, 0.3, 0.7);
      const inh = readIn(sim, N[12], vg, vs, !!st.inh, 0.3, 0.7);
      const rst = readIn(sim, N[14], vg, vs, !!st.rst, 0.3, 0.7);
      if (rst) st.cnt = 0;
      else if (!inh && clk && !st.clk) st.cnt = (st.cnt + 1) % 10;
      st.clk = clk; st.inh = inh; st.rst = rst;
      st.flt = [13, 14, 15].filter(p => sim.E.floating(N[p - 1]));
      return st.cnt !== was || wp !== st.pw;
    },
    info: c => { const st = c.state; const r = [['Supply', st.pw ? `${st.vs.toFixed(2)} V` : 'unpowered'], ['Count', String(st.cnt)]]; if (st.flt?.length) r.push(['Floating', 'pin ' + st.flt.join(', ')]); return r; },
  },
  hc595: {
    name: '74HC595 shift register', label: '74HC595', cat: 'Chips', kind: 'fixed', dip: 16, prefix: 'U', dyn: 3, thermal: TH.dip,
    desc: '8-bit shift register with an output latch: clock 8 bits in on SER and SRCLK, then a pulse on RCLK puts them on QA–QH. 2–6 V CMOS',
    pinNames: ['QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', 'GND', 'QH′', 'SRCLR', 'SRCLK', 'RCLK', 'OE', 'SER', 'QA', 'VCC'],
    build(c, N) {
      const st = c.state, vcc = N[15], gnd = N[7];
      st.sr = st.sr || 0; st.q = st.q || 0; st.in = st.in || {};
      const devs = [new Resistor(vcc, gnd, 1e6), new Diode(gnd, vcc, SUBSTRATE)];
      c._sw = [];
      // QA–QH show the storage register and go high-impedance while OE is HIGH; QH′ (the shift register's last bit) always drives
      HC595_OUT.forEach((p, k) => {
        const bit = () => (k < 8 ? (st.q >> k) & 1 : (st.sr >> 7) & 1), en = () => st.pw && (k === 8 || !st.oe);
        const hs = new Switch(vcc, N[p - 1], () => en() && !!bit(), 60), ls = new Switch(N[p - 1], gnd, () => en() && !bit(), 60);
        c._sw.push(hs, ls); devs.push(hs, ls);
      });
      return devs;
    },
    after(c, sim, dt) { vmaxStress(c, sim, c.state.vs || 0, 7, dt, 'Supply'); },
    hint(c, sim, dt) {
      const st = c.state, N = c._n;
      if (!st.pw) return Infinity;
      return Math.min(...[11, 12].map(p => cross(sim, N[p - 1], N[7], (st.in[p] ? 0.3 : 0.7) * st.vs, dt)));
    },
    logic(c, sim) {
      const st = c.state, N = c._n, x = sim.E.x;
      const vg = x[N[7]], vs = x[N[15]] - vg, was = `${st.pw}${st.sr}/${st.q}/${st.oe}`;
      st.vs = vs; st.pw = vs > 1.5;
      const ron = 300 / Math.max(vs, 1);
      for (const s of c._sw) s.Ron = ron;
      if (!st.pw) { st.sr = 0; st.q = 0; st.flt = []; return was !== `${st.pw}${st.sr}/${st.q}/${st.oe}`; } // registers are lost without power
      const flt = [], prev = { 11: !!st.in[11], 12: !!st.in[12] };
      const rd = p => { const n = N[p - 1]; if (sim.E.floating(n)) flt.push(p); return (st.in[p] = readIn(sim, n, vg, vs, !!st.in[p], 0.3, 0.7)); };
      const ser = rd(14), sck = rd(11), rck = rd(12), clr = rd(10), oe = rd(13);
      // a latch pulse takes the shift register as it was before a shift on the same edge (clocks tied together: one behind)
      if (rck && !prev[12]) st.q = st.sr;
      if (!clr) st.sr = 0;                                            // SRCLR LOW clears the shift register (not the latch)
      else if (sck && !prev[11]) st.sr = ((st.sr << 1) | (ser ? 1 : 0)) & 0xff;
      st.oe = oe; st.flt = flt;
      return was !== `${st.pw}${st.sr}/${st.q}/${st.oe}`;
    },
    info: c => {
      const st = c.state;
      if (!st.pw) return [['Supply', 'unpowered'], ['Outputs', 'off (chip unpowered)']];
      const r = [['Supply', `${st.vs.toFixed(2)} V`], ['Shift register QA→QH', bits8(st.sr)], ['Outputs QA→QH', st.oe ? 'off: OE is HIGH' : bits8(st.q)]];
      if (st.flt?.length) r.push(['Floating inputs', 'pin ' + st.flt.join(', ')]);
      return r;
    },
  },
  l293d: {
    name: 'L293D motor driver', label: 'L293D', cat: 'Chips', kind: 'fixed', dip: 16, prefix: 'U', dyn: 3,
    thermal: { Rth: 60, Cth: 0.5, warn: 110, burn: 260 },
    desc: 'Dual H-bridge: drives two DC motors both ways, 600 mA per channel, with built-in flyback diodes. Logic power on VCC1 (5 V), motor power on VCC2 (4.5–36 V)',
    pinNames: ['1,2EN', '1A', '1Y', 'GND', 'GND', '2Y', '2A', 'VCC2', '3,4EN', '3A', '3Y', 'GND', 'GND', '4Y', '4A', 'VCC1'],
    build(c, N, ctx) {
      const st = c.state, g = N[3], v1 = N[15], v2 = N[7];
      st.hi = st.hi || [false, false, false, false]; st.lo = st.lo || [false, false, false, false]; st.in = st.in || {};
      // the four GND pins are one lead frame inside (it carries the heat away); 16 mA logic and 3 mA motor-side bias
      const devs = [new Resistor(g, N[4], 0.01), new Resistor(g, N[11], 0.01), new Resistor(g, N[12], 0.01),
        new Resistor(v1, g, 300), new Resistor(v2, g, 3000), new Diode(g, v1, SUBSTRATE), new Diode(g, v2, SUBSTRATE)];
      c._ch = L293_CH.map((ch, k) => {
        const y = N[ch.y - 1], h = ctx.node(), l = ctx.node();
        const dh = new Diode(h, y, L293_HI), dl = new Diode(l, g, L293_LO);
        devs.push(new Switch(v2, h, () => st.hi[k], 0.05), dh, new Switch(y, l, () => st.lo[k], 0.05), dl, new Diode(y, v2, CLAMP), new Diode(g, y, CLAMP));
        return { dh, dl };
      });
      return devs;
    },
    hint(c, sim, dt) {
      const st = c.state, N = c._n;
      if (!st.pw) return Infinity;
      return Math.min(...[1, 2, 7, 9, 10, 15].map(p => cross(sim, N[p - 1], N[3], st.in[p] ? 1.5 : 2.3, dt)));
    },
    logic(c, sim) {
      const st = c.state, N = c._n, x = sim.E.x, E = sim.E;
      const vg = x[N[3]], was = `${st.pw}${st.hi}${st.lo}`;
      st.v1 = x[N[15]] - vg; st.v2 = x[N[7]] - vg;
      st.pw = st.v1 > 4 && !st.tsd;                                   // logic needs 4.5–7 V on VCC1
      const flt = [];
      // TTL inputs: HIGH above 2.3 V, LOW below 1.5 V, so a 3.3 V pin drives them fine
      const rd = p => {
        const n = N[p - 1];
        if (E.floating(n)) { flt.push(p); return (st.in[p] = sim.noise(n)); }
        const v = x[n] - vg;
        return (st.in[p] = v > 2.3 ? true : v < 1.5 ? false : !!st.in[p]);
      };
      const en = st.pw ? [rd(1), rd(9)] : [false, false];
      L293_CH.forEach((ch, k) => { const a = st.pw ? rd(ch.a) : false, e = en[k >> 1]; st.hi[k] = e && a; st.lo[k] = e && !a; });
      st.flt = flt;
      return was !== `${st.pw}${st.hi}${st.lo}`;
    },
    after(c, sim, dt) {
      const st = c.state;
      c._io = c._ch.map(({ dh, dl }) => dh.i - dl.i);
      if ((st.v1 || 0) > 7) vmaxStress(c, sim, st.v1, 7, dt, 'Logic supply VCC1');
      else vmaxStress(c, sim, st.v2 || 0, 36, dt, 'Motor supply VCC2');
      // thermal shutdown near 150 °C, back on once it has cooled to about 125 °C
      const tsd = st.T > 150 ? true : st.T < 125 ? false : !!st.tsd;
      if (tsd !== !!st.tsd) { st.tsd = tsd; sim.kick(); }
    },
    info: c => {
      const st = c.state, v1 = st.v1 || 0;
      const r = [['Logic VCC1', v1 > 4 ? `${v1.toFixed(2)} V` : `${v1.toFixed(2)} V: too low, it needs 4.5–7 V`], ['Motor VCC2', `${(st.v2 || 0).toFixed(2)} V`]];
      if (st.tsd) r.push(['Thermal shutdown', 'too hot: the outputs are off until it cools']);
      ['1Y', '2Y', '3Y', '4Y'].forEach((nm, k) => {
        const i = c._io?.[k] || 0;
        r.push([nm, st.hi[k] ? `HIGH · ${fmt(Math.max(0, i), 'A')} out` : st.lo[k] ? `LOW · ${fmt(Math.max(0, -i), 'A')} in` : 'off (high impedance)']);
      });
      if (st.pw && st.flt?.length) r.push(['Floating inputs', 'pin ' + st.flt.join(', ')]);
      r.push(['Temp', `${st.T.toFixed(0)} °C`]);
      return r;
    },
  },
  uln2003: {
    name: 'ULN2003 Darlington array', label: 'ULN2003', cat: 'Chips', kind: 'fixed', dip: 16, prefix: 'U', dyn: 0,
    thermal: { Rth: 70, Cth: 0.3, warn: 110, burn: 175 },
    desc: 'Seven Darlington switches to ground, 500 mA and 50 V each. A HIGH input (3.3 V or 5 V) pulls its output LOW. Join COM to the load supply for the built-in flyback diodes',
    pinNames: ['1B', '2B', '3B', '4B', '5B', '6B', '7B', 'E', 'COM', '7C', '6C', '5C', '4C', '3C', '2C', '1C'],
    build(c, N, ctx) {
      const E = N[7], com = N[8], devs = [];
      c._ch = [];
      for (let k = 0; k < 7; k++) {
        const inp = N[k], out = N[15 - k], b1 = ctx.node(), b2 = ctx.node(), e2 = ctx.node();
        const q1 = new BJT(out, b1, b2, ULN_Q1, 1), q2 = new BJT(out, b2, e2, ULN_Q2, 1);
        devs.push(new Resistor(inp, b1, 2700), q1, q2, new Resistor(b1, b2, 7200), new Resistor(b2, E, 3000), new Resistor(e2, E, 0.6),
          new Diode(out, com, ULN_D), new Diode(E, out, SUBSTRATE));
        c._ch.push({ q1, q2 });
      }
      return devs;
    },
    info: c => {
      const r = [];
      (c._ch || []).forEach(({ q1, q2 }, k) => { const i = q1.ic + q2.ic; if (i > 1e-4) r.push([`Output ${k + 1}C (pin ${16 - k})`, `sinking ${fmt(i, 'A')}`]); });
      if (!r.length) r.push(['Outputs', 'all off']);
      r.push(['Temp', `${c.state.T.toFixed(0)} °C`]);
      return r;
    },
  },
  lm393: {
    name: 'LM393 comparator', label: 'LM393', cat: 'Chips', kind: 'fixed', dip: 8, prefix: 'U', dyn: 3, thermal: TH.dip,
    desc: 'Dual comparator with open-collector outputs: needs a pull-up resistor! 2–36 V',
    pinNames: ['OUT1', 'IN1−', 'IN1+', 'GND', 'IN2+', 'IN2−', 'OUT2', 'VCC'],
    build(c, N) {
      const st = c.state; st.lo = st.lo || [false, false];
      return [new Resistor(N[7], N[3], 30e3), new Diode(N[3], N[7], SUBSTRATE),
        new Switch(N[0], N[3], () => st.pw && st.lo[0], 60), new Switch(N[6], N[3], () => st.pw && st.lo[1], 60)];
    },
    after(c, sim, dt) { vmaxStress(c, sim, c.state.vs || 0, 36, dt, 'Supply'); },
    hint(c, sim, dt) {
      const N = c._n, E = sim.E, x = E.x, xp = E.xp;
      let h = Infinity;
      for (const [p, m] of [[2, 1], [4, 5]]) {
        const d = x[N[p]] - x[N[m]], dp = xp[N[p]] - xp[N[m]], r = (d - dp) / dt;
        if (r && d / r < 0) { const T = -d / r; h = Math.min(h, T > 4 * DTMIN ? 0.9 * T : T + DTMIN); }
      }
      return h;
    },
    logic(c, sim) {
      const st = c.state, N = c._n, x = sim.E.x, E = sim.E;
      const vg = x[N[3]], vs = x[N[7]] - vg;
      const w = [st.pw, st.lo[0], st.lo[1]];
      st.vs = vs; st.pw = vs > 1.8;
      if (!st.pw) {
        // no supply, no comparators: both open-collector output transistors are off, so the outputs are open (high-Z)
        st.lo[0] = st.lo[1] = false; st.flt = [];
      } else {
        // a floating input picks up noise, so its comparator chatters (a real LM393 does too)
        const rv = n => (E.floating(n) ? (sim.noise(n) ? 1e3 : -1e3) : x[n]);
        st.lo[0] = rv(N[1]) > rv(N[2]);
        st.lo[1] = rv(N[5]) > rv(N[4]);
        st.flt = [2, 3, 5, 6].filter(p => E.floating(N[p - 1]));
      }
      return w[0] !== st.pw || w[1] !== st.lo[0] || w[2] !== st.lo[1];
    },
    info: c => {
      const st = c.state, out = k => (!st.pw ? 'open (chip unpowered)' : st.lo[k] ? 'pulled LOW' : 'open');
      const r = [['Supply', st.pw ? `${st.vs.toFixed(2)} V` : 'unpowered'], ['OUT1', out(0)], ['OUT2', out(1)]];
      if (st.pw && st.flt?.length) r.push(['Floating inputs', 'pin ' + st.flt.join(', ')]);
      return r;
    },
  },
  lm358: {
    name: 'LM358 op-amp', label: 'LM358', cat: 'Chips', kind: 'fixed', dip: 8, prefix: 'U', dyn: 3, thermal: TH.dip,
    desc: 'Dual op-amp · 1 MHz GBW · output swings 0 V to VCC−1.5 V · 3–32 V',
    pinNames: ['OUT1', 'IN1−', 'IN1+', 'GND', 'IN2+', 'IN2−', 'OUT2', 'VCC'],
    build(c, N, ctx) {
      const st = c.state, vcc = N[7], gnd = N[3];
      st.a = st.a || [{}, {}];
      // the 1 MΩ is the chip's own leakage from VCC to GND: unpowered, VCC sits at GND instead of floating (the solver
      // used to wander off to kilovolts there, and the 'Supply' read and the overvoltage check followed it)
      const devs = [new Diode(gnd, vcc, SUBSTRATE), new Resistor(vcc, gnd, 1e6)];
      [[2, 1, 0], [4, 5, 6]].forEach(([ip, inn, o], k) => {
        const X = ctx.node();
        devs.push(new Resistor(X, gnd, 1.6e7), new Capacitor(X, gnd, 1e-9, st.a[k]));
        devs.push(new Behav([N[ip], N[inn], X, N[o], vcc, gnd], opamp));
      });
      return devs;
    },
    after(c, sim, dt) { const N = c._n, x = sim.E.x; vmaxStress(c, sim, x[N[7]] - x[N[3]], 32, dt, 'Supply'); c.state.vs = x[N[7]] - x[N[3]]; },
    info: c => ((c.state.vs || 0) < 2.5
      ? [['Supply', (c.state.vs || 0) < 0.5 ? 'unpowered' : `${c.state.vs.toFixed(2)} V: too low, it needs 3–32 V`], ['Outputs', 'off (chip unpowered)']]
      : [['Supply', `${c.state.vs.toFixed(2)} V`]]),
  },
  sevenseg: {
    name: '7-segment display', cat: 'Output', kind: 'fixed', prefix: 'DS', thermal: { ...TH.led, Cth: 0.01, Rth: 150 },
    fp: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [0, 6], [1, 6], [2, 6], [3, 6], [4, 6]],
    pinNames: ['G', 'F', 'CC', 'A', 'B', 'E', 'D', 'CC', 'C', 'DP'],
    desc: 'Common-cathode red display. Each segment is an LED: give it a resistor!',
    build(c, N) {
      const P = LEDS.red.P, cc = N[2];
      const seg = { A: 3, B: 4, C: 8, D: 6, E: 5, F: 1, G: 0, DP: 9 };
      c._segs = Object.keys(seg);
      return [new Resistor(N[2], N[7], 0.02), ...c._segs.map(k => new Diode(N[seg[k]], cc, P))];
    },
    after(c, sim, dt) { c._sb = c._sb || {}; c._segs.forEach((k, i) => ema(c._sb, k, Math.max(0, c._d[i + 1].i), dt)); },
    info: c => [['Segments lit', c._segs.filter((k, i) => c._d[i + 1].i > 1e-3).join(' ') || 'none'],
      ...c._segs.map((k, i) => [k, c._d[i + 1].i]).filter(r => r[1] > 1e-4).map(r => ['Segment ' + r[0], fmt(r[1], 'A')])],
  },
  lamp: {
    name: 'Incandescent bulb', cat: 'Output', kind: 'two', prefix: 'LP', pinNames: ['1', '2'], dyn: 1,
    desc: '6 V 100 mA miniature bulb · tungsten: ~4 Ω cold, 60 Ω hot',
    build(c, N) { c.state.Tf ??= 300; return [new Resistor(N[0], N[1], 4)]; },
    update(c) { c._d[0].R = 60 * Math.pow(Math.max(c.state.Tf, 290) / 2700, 1.2); },
    after(c, sim, dt) {
      const st = c.state, d = c._d[0];
      c._i = d.i;
      const T0 = sim.env.tempC + 273.15;
      const Pout = 8.6e-15 * (st.Tf ** 4 - T0 ** 4) + 6e-5 * (st.Tf - T0);
      st.Tf = Math.max(T0, st.Tf + (d.pw - Pout) / 2.7e-5 * dt);
      if (st.Tf > 3300) sim.burn(c, 'the filament melted (overvoltage)');
    },
    info: c => [['Current', fmt(Math.abs(c._d[0].i), 'A')], ['Filament', `${c.state.Tf.toFixed(0)} K`], ['Resistance', fmtR(c._d[0].R)]],
  },
  motor: {
    name: 'DC motor', cat: 'Output', kind: 'float', prefix: 'M', pinNames: ['+', '−'], dyn: 1, thermal: TH.motor,
    box: { w: 11, h: 8 }, term: [[-1.4, 4], [1.4, 4]], wires: ['#d63a2f', '#222'],
    desc: 'Hobby motor · 3 Ω winding · ~9000 rpm at 6 V · stall current is high',
    build(c, N) { return [new Motor(N[0], N[1], { R: 3, k: 0.006, J: 1.2e-6, Tf: 6e-4, b: 3e-7 }, c.state)]; },
    after(c) { c._i = c._d[0].i; },
    info: c => [['Speed', `${Math.round(Math.abs(c.state.w) * 60 / (2 * Math.PI))} rpm`], ['Current', fmt(c._d[0].i, 'A')], ['Winding', `${c.state.T.toFixed(0)} °C`]],
  },
  buzzer: {
    name: 'Active buzzer', cat: 'Output', kind: 'two', prefix: 'BZ', pinNames: ['+', '−'], thermal: TH.buzz,
    desc: 'Has its own oscillator: beeps at 2.4 kHz on 3–6 V DC. Polarised',
    build: (c, N) => [new Diode(N[0], N[1], { Is: 1e-9, n: 3, Rs: 120 })],
    after(c, sim, dt) { const d = c._d[0]; c._i = d.i; ema(c, '_ai', Math.max(0, d.i), dt); },
    info: c => [['Current', fmt(c._d[0].i, 'A')], ['Sound', c._ai > 5e-3 ? 'beeping' : 'silent']],
  },
  piezo: {
    name: 'Piezo speaker', cat: 'Output', kind: 'two', prefix: 'SPK', pinNames: ['1', '2'], dyn: 2,
    desc: 'Passive piezo: makes sound only from a changing voltage. Drive it with a square wave',
    build: (c, N) => [new Capacitor(N[0], N[1], 20e-9, c.state), new Resistor(N[0], N[1], 1e6)],
    after(c, sim, dt) { const v = c._d[0].v; c._i = c._d[0].i + c._d[1].i; freqTrack(c.state, v, sim.t, dt); },
    info: c => [['Tone', c.state.freq ? `${c.state.freq.toFixed(1)} Hz` : 'silent'], ['Amplitude', fmt(c.state.amp || 0, 'V')]],
  },
  speaker: {
    name: 'Speaker 8 Ω', cat: 'Output', kind: 'float', prefix: 'SPK', pinNames: ['+', '−'], thermal: TH.spk, dyn: 2,
    box: { w: 13, h: 13 }, term: [[-1.5, 6.6], [1.5, 6.6]], wires: ['#d63a2f', '#222'],
    desc: '8 Ω 0.5 W speaker. Plays the frequency of the current through it',
    build: (c, N) => [new Resistor(N[0], N[1], 8)],
    after(c, sim, dt) { c._i = c._d[0].i; freqTrack(c.state, c._d[0].i * 8, sim.t, dt); },
    info: c => [['Tone', c.state.freq ? `${c.state.freq.toFixed(1)} Hz` : 'silent'], ['Power', fmt(c._d[0].pw, 'W')]],
  },
  testpoint: {
    name: 'Test point', cat: 'Basics', kind: 'fixed', fp: [[0, 0]], prefix: 'TP', pinNames: ['TP'],
    desc: 'A labelled probe pin. The level checks the voltage here',
    build: () => [],
    info: (c, sim) => [['Voltage', fmt(sim.E.x[c._n[0]] - sim.refV(), 'V')]],
  },
};

// batteries & supply
for (const [k, b] of Object.entries(BATTS)) {
  const big = b.look === 'nine' ? { w: 19, h: 10.4 } : b.look === 'coin' ? { w: 9, h: 9 } : { w: 6 * b.cells + 2, h: 12 };
  PARTS['bat' + k] = {
    name: b.name, cat: 'Power', kind: 'float', prefix: 'B', pinNames: ['+', '−'], power: true, thermal: TH.batt, batt: b,
    box: big, term: b.look === 'nine' ? [[-big.w / 2 - 0.4, -1.4], [-big.w / 2 - 0.4, 1.4]] : [[-1.2, big.h / 2], [1.2, big.h / 2]],
    wires: ['#d63a2f', '#1d1d1d'],
    desc: `${b.V} V, internal resistance ${b.r} Ω`,
    build: (c, N) => [new Battery(N[0], N[1], b.V, b.r)],
    after(c) { c._i = -c._d[0].i; },
    info: c => { const d = c._d[0]; return [['Terminal voltage', fmt(d.v, 'V')], ['Current', fmt(d.i, 'A')], ['Temp', `${c.state.T.toFixed(0)} °C`]]; },
  };
}
PARTS.psu = {
  name: 'Bench power supply', cat: 'Power', kind: 'float', prefix: 'PS', pinNames: ['+', '−'], power: true, props: { V: 5, I: 0.5 },
  box: { w: 22, h: 14 }, term: [[6, 7.2], [9, 7.2]], wires: ['#d63a2f', '#1d1d1d'],
  desc: 'Adjustable 0–15 V with a current limit. The CC light means it is limiting',
  edit: [{ k: 'V', label: 'Voltage', range: [0, 15, 0.1], f: v => `${(+v).toFixed(1)} V` }, { k: 'I', label: 'Current limit', range: [0.01, 2, 0.01], f: v => `${(+v).toFixed(2)} A` }],
  build: (c, N) => [new PSU(N[0], N[1], c.props)],
  after(c) { c._i = -c._d[0].i; },
  info: c => { const d = c._d[0]; return [['Output', `${d.v.toFixed(2)} V`], ['Current', fmt(d.i, 'A')], ['Mode', d.cc ? 'current limited (CC)' : 'constant voltage']]; },
};

function fetBuild(c, N) {
  const m = FETS[c.props.model], pn = m.pins;
  const D = N[pn.indexOf('D')], G = N[pn.indexOf('G')], S = N[pn.indexOf('S')];
  const st = c.state; st.cg = st.cg || {};
  const body = m.pol > 0 ? new Diode(S, D, m.body) : new Diode(D, S, m.body);
  return [new MOSFET(D, G, S, m.P, m.pol), body, new Capacitor(G, S, m.Cgs, st.cg)];
}
function fetAfter(c, sim) {
  const q = c._d[0];
  if (Math.abs(q.vgs) > 20) sim.burn(c, `gate–source ${Math.abs(q.vgs).toFixed(0)} V punched through the 20 V gate oxide`);
}
function fetInfo(c) {
  const q = c._d[0], b = c._d[1];
  return [['Type', c.props.model], ['I drain', fmt(q.id - (q.pol > 0 ? b.i : -b.i), 'A')], ['V GS', fmt(q.vgs, 'V')], ['V DS', fmt(q.vds, 'V')], ['Temp', `${c.state.T.toFixed(0)} °C`]];
}
function opamp(Vv, I) {
  const vp = Vv[0], vn = Vv[1], vx = Vv[2], vo = Vv[3], vcc = Vv[4], vg = Vv[5];
  const Imax = 3e-4, gm = 6.28e-3;
  const ig = Imax * Math.tanh(gm * (vp - vn) / Imax);
  const hi = Math.max(vcc - vg - 1.5, 0.05), lo = 0.005, w = 0.02;
  const rel = vx - vg;
  const icl = 1e-2 * w * (softplus((rel - hi - 0.4) / w) - softplus((lo - 0.4 - rel) / w));
  const cl = lo + w * softplus((rel - lo) / w) - w * softplus((rel - hi) / w);
  const vt = vg + cl;
  // the output stage runs on the supply: with less than about 2 V across the chip it lets go of the output (high-Z),
  // so an unpowered op-amp no longer holds its outputs LOW
  const pw = sigmoid((vcc - vg - 2) / 0.15), Il = 0.04, io = pw * Il * Math.tanh((vt - vo) / (Il * 30));
  const src = 0.5 * (io + Math.sqrt(io * io + 1e-12 * pw * pw)), snk = io - src;   // the smoothing's 0.5 µA goes too
  const iq = 3.5e-4 * sigmoid((vcc - vg - 1.5) / 0.1);   // quiescent current: none to speak of below 1 V
  I[0] = 0; I[1] = 0;
  I[2] = -ig + icl;
  I[3] = -io;
  I[4] = src + iq;
  I[5] = ig - icl + snk - iq;
}

// DIP footprints
for (const def of Object.values(PARTS)) {
  if (def.dip) { def.fp = dipFP(def.dip); def.chip = true; }
  if (!def.pinNamesOf) def.pinNamesOf = () => def.pinNames || [];
  if (!def.thermalOf) def.thermalOf = () => def.thermal;
  def.dyn = def.dyn || 0;
}

export const CATS = ['Power', 'Basics', 'Semis', 'Switches', 'Sensors', 'Chips', 'Output'];

// variants offered in the sandbox drawer: [type, props, display name]
export const SANDBOX = [
  ['wire', {}, 'Jumper wire'],
  ['bat9V', {}], ['bat2xAA', {}], ['bat3xAA', {}], ['bat4xAA', {}], ['batCR2032', {}], ['psu', { V: 5, I: 0.5 }],
  ['resistor', { R: 220 }], ['resistor', { R: 1000 }], ['resistor', { R: 10000 }], ['pot', { R: 10000 }],
  ['led', { color: 'red' }], ['led', { color: 'yellow' }], ['led', { color: 'green' }], ['led', { color: 'blue' }], ['led', { color: 'white' }], ['rgbled', {}],
  ['ceramic', { C: 100e-9 }], ['elcap', { C: 100e-6, Vr: 16 }], ['inductor', { L: 10e-3 }],
  ['diode', { model: '1N4148' }], ['diode', { model: '1N4007' }], ['diode', { model: '1N5819' }], ['diode', { model: 'Zener 5.1V' }],
  ['npn', { model: '2N3904' }], ['npn', { model: '2N2222' }], ['npn', { model: 'BC547' }], ['pnp', { model: '2N3906' }],
  ['nmos', { model: '2N7000' }], ['nmos', { model: 'IRLZ44N' }], ['nmos', { model: 'IRF540N' }], ['pmos', { model: 'BS250' }], ['pmos', { model: 'IRF4905' }],
  ['button', {}], ['slide', {}], ['relay', {}],
  ['ldr', {}], ['ntc', {}],
  ['ne555', {}], ['hc00', {}], ['hc02', {}], ['hc04', {}], ['hc08', {}], ['hc32', {}], ['hc86', {}], ['cd4017', {}], ['hc595', {}], ['lm393', {}], ['lm358', {}],
  ['l293d', {}], ['uln2003', {}], ['reg7805', {}], ['lm317', {}],
  ['lamp', {}], ['motor', {}], ['buzzer', {}], ['piezo', {}], ['speaker', {}], ['sevenseg', {}],
];

// geometry
export function rotXY(dx, dy, r) {
  for (let i = 0; i < (r & 3); i++) [dx, dy] = [-dy, dx];
  return [dx, dy];
}
export function pinsOf(c) {
  const def = PARTS[c.type];
  if (def.kind === 'fixed') return def.fp.map(([dx, dy]) => { const [a, b] = rotXY(dx, dy, c.rot || 0); return { x: c.at.x + a, y: c.at.y + b }; });
  return c.pins;
}
export function displayName(c) {
  const def = PARTS[c.type];
  const v = def.value ? def.value(c) : '';
  return v && v !== '?' ? `${def.label || def.name} ${v}` : def.label || def.name;
}
