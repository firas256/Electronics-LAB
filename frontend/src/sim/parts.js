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
export const BJTS = {
  '2N3904': { pol: 1, P: { Is: 6.734e-15, Bf: 300, Br: 4, Ikf: 0.07 }, BV: 40, desc: 'General-purpose NPN, 200 mA' },
  '2N2222': { pol: 1, P: { Is: 14.34e-15, Bf: 255.9, Br: 6.092, Ikf: 0.2847 }, BV: 40, desc: 'NPN switching transistor, 600 mA' },
  '2N3906': { pol: -1, P: { Is: 1.41e-15, Bf: 180.7, Br: 4.977, Ikf: 0.08 }, BV: 40, desc: 'General-purpose PNP, 200 mA' },
};
export const FETS = {
  '2N7000': { pol: 1, P: { Vth: 2.1, K: 0.07, lambda: 0.02 }, Cgs: 60e-12, pins: ['S', 'G', 'D'], pkg: 'TO92', body: { Is: 1e-12, n: 1.2, Rs: 1 }, desc: 'Small N-channel MOSFET, 200 mA' },
  'IRLZ44N': { pol: 1, P: { Vth: 1.8, K: 14, lambda: 0.01 }, Cgs: 1.7e-9, pins: ['G', 'D', 'S'], pkg: 'TO220', body: { Is: 1e-10, n: 1.2, Rs: 0.02 }, desc: 'Logic-level power N-MOSFET, 47 A' },
  'BS250': { pol: -1, P: { Vth: 2.0, K: 0.06, lambda: 0.02 }, Cgs: 60e-12, pins: ['D', 'G', 'S'], pkg: 'TO92', body: { Is: 1e-12, n: 1.2, Rs: 1 }, desc: 'Small P-channel MOSFET, 180 mA' },
  'IRF4905': { pol: -1, P: { Vth: 3.0, K: 8, lambda: 0.01 }, Cgs: 3.5e-9, pins: ['G', 'D', 'S'], pkg: 'TO220', body: { Is: 1e-10, n: 1.2, Rs: 0.02 }, desc: 'Power P-channel MOSFET, 74 A (needs ~10 V gate drive)' },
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
const HC = (name, label, gates, extra = {}) => logicIC({
  pins: 14, vcc: 14, gnd: 7, vmax: 7, ron: 300, lo: 0.45, hi: 0.55, gates,
  def: { name, label, desc: `${label} · 2–6 V CMOS · pin 7 GND, pin 14 VCC`, pinNames: DIPN(14, 7, 14), ...extra },
});
function DIPN(n, gnd, vcc, names) {
  const a = [];
  for (let i = 1; i <= n; i++) a.push(names && names[i] ? names[i] : i === gnd ? 'GND' : i === vcc ? 'VCC' : String(i));
  return a;
}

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
    name: 'NPN transistor', cat: 'Semis', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'Q', props: { model: '2N3904' }, pinNames: ['E', 'B', 'C'],
    thermal: TH.to92, edit: [{ k: 'model', label: 'Type', opts: ['2N3904', '2N2222'] }], value: c => c.props.model,
    desc: 'Bipolar NPN · pins E B C with the flat face toward you',
    build(c, N) {
      const m = BJTS[c.props.model];
      return [new BJT(N[2], N[1], N[0], m.P, 1), new Diode(N[0], N[2], { Is: 0, n: 1, Rs: 2, BV: m.BV, Ibv: 1e-6, nbv: 1 })];
    },
    after(c) { const q = c._d[0]; c.state.vcemax = Math.max(c.state.vcemax || 0, q.vce); },
    info: c => { const q = c._d[0]; return [['Type', c.props.model], ['I collector', fmt(q.ic, 'A')], ['I base', fmt(q.ib, 'A')], ['V CE', fmt(q.vce, 'V')], ['V BE', fmt(q.vbe, 'V')], ['Temp', `${c.state.T.toFixed(0)} °C`]]; },
  },
  pnp: {
    name: 'PNP transistor', cat: 'Semis', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'Q', props: { model: '2N3906' }, pinNames: ['E', 'B', 'C'],
    thermal: TH.to92, value: c => c.props.model, desc: 'Bipolar PNP · pins E B C with the flat face toward you',
    build(c, N) {
      const m = BJTS[c.props.model];
      return [new BJT(N[2], N[1], N[0], m.P, -1), new Diode(N[2], N[0], { Is: 0, n: 1, Rs: 2, BV: m.BV, Ibv: 1e-6, nbv: 1 })];
    },
    after(c) { const q = c._d[0]; c.state.vcemax = Math.max(c.state.vcemax || 0, q.vce); },
    info: c => { const q = c._d[0]; return [['Type', c.props.model], ['I collector', fmt(q.ic, 'A')], ['I base', fmt(q.ib, 'A')], ['V EC', fmt(q.vce, 'V')], ['Temp', `${c.state.T.toFixed(0)} °C`]]; },
  },
  nmos: {
    name: 'N-channel MOSFET', cat: 'Semis', kind: 'fixed', fp: [[0, 0], [1, 0], [2, 0]], prefix: 'Q', props: { model: '2N7000' }, dyn: 2,
    edit: [{ k: 'model', label: 'Type', opts: ['2N7000', 'IRLZ44N'] }], value: c => c.props.model,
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
  ne555: {
    name: '555 timer', label: 'NE555', cat: 'Chips', kind: 'fixed', dip: 8, prefix: 'U', dyn: 3, thermal: TH.dip,
    desc: 'Timer: 1 GND · 2 TRIG · 3 OUT · 4 RESET · 5 CTRL · 6 THR · 7 DIS · 8 VCC (4.5–16 V)',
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
    info: c => { const st = c.state; const r = [['Supply', st.pw ? `${st.vs.toFixed(2)} V` : 'unpowered'], ['Output', st.q ? 'HIGH' : 'LOW']]; if (st.flt?.length) r.push(['Floating', 'pin ' + st.flt.join(', ')]); return r; },
  },
  hc00: HC('74HC00 NAND', '74HC00', quad(G2.NAND)),
  hc02: HC('74HC02 NOR', '74HC02', [{ i: [2, 3], o: 1, f: G2.NOR }, { i: [5, 6], o: 4, f: G2.NOR }, { i: [8, 9], o: 10, f: G2.NOR }, { i: [11, 12], o: 13, f: G2.NOR }]),
  hc04: HC('74HC04 NOT', '74HC04', hex(a => !a)),
  hc08: HC('74HC08 AND', '74HC08', quad(G2.AND)),
  hc32: HC('74HC32 OR', '74HC32', quad(G2.OR)),
  hc86: HC('74HC86 XOR', '74HC86', quad(G2.XOR)),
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
      const rv = n => (E.floating(n) ? (sim.noise(n) ? 1e3 : -1e3) : x[n]);
      st.lo[0] = rv(N[1]) > rv(N[2]);
      st.lo[1] = rv(N[5]) > rv(N[4]);
      return w[0] !== st.pw || w[1] !== st.lo[0] || w[2] !== st.lo[1];
    },
    info: c => [['Supply', c.state.pw ? `${c.state.vs.toFixed(2)} V` : 'unpowered'], ['OUT1', c.state.lo[0] ? 'pulled LOW' : 'open'], ['OUT2', c.state.lo[1] ? 'pulled LOW' : 'open']],
  },
  lm358: {
    name: 'LM358 op-amp', label: 'LM358', cat: 'Chips', kind: 'fixed', dip: 8, prefix: 'U', dyn: 3, thermal: TH.dip,
    desc: 'Dual op-amp · 1 MHz GBW · output swings 0 V to VCC−1.5 V · 3–32 V',
    pinNames: ['OUT1', 'IN1−', 'IN1+', 'GND', 'IN2+', 'IN2−', 'OUT2', 'VCC'],
    build(c, N, ctx) {
      const st = c.state, vcc = N[7], gnd = N[3];
      st.a = st.a || [{}, {}];
      const devs = [new Diode(gnd, vcc, SUBSTRATE)];
      [[2, 1, 0], [4, 5, 6]].forEach(([ip, inn, o], k) => {
        const X = ctx.node();
        devs.push(new Resistor(X, gnd, 1.6e7), new Capacitor(X, gnd, 1e-9, st.a[k]));
        devs.push(new Behav([N[ip], N[inn], X, N[o], vcc, gnd], opamp));
      });
      return devs;
    },
    after(c, sim, dt) { const N = c._n, x = sim.E.x; vmaxStress(c, sim, x[N[7]] - x[N[3]], 32, dt, 'Supply'); c.state.vs = x[N[7]] - x[N[3]]; },
    info: c => [['Supply', `${(c.state.vs || 0).toFixed(2)} V`]],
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
  const Il = 0.04, io = Il * Math.tanh((vt - vo) / (Il * 30));
  const src = 0.5 * (io + Math.sqrt(io * io + 1e-12)), snk = io - src;
  const iq = 3.5e-4 * sigmoid((vcc - vg - 1) / 0.2);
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
  ['npn', { model: '2N3904' }], ['npn', { model: '2N2222' }], ['pnp', { model: '2N3906' }],
  ['nmos', { model: '2N7000' }], ['nmos', { model: 'IRLZ44N' }], ['pmos', { model: 'BS250' }], ['pmos', { model: 'IRF4905' }],
  ['button', {}], ['slide', {}], ['relay', {}],
  ['ldr', {}], ['ntc', {}],
  ['ne555', {}], ['hc00', {}], ['hc02', {}], ['hc04', {}], ['hc08', {}], ['hc32', {}], ['hc86', {}], ['cd4017', {}], ['lm393', {}], ['lm358', {}], ['reg7805', {}],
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
