// Electronics Lab — breadboard geometry, netlist builder, simulation loop, instruments.
import { Engine, Resistor, Switch, Battery, PSU, Capacitor, Inductor, Diode, BJT, MOSFET, Behav, Motor, DTMIN, DTMAX } from './engine.js';
import { PARTS, pinsOf } from './parts.js';

// Grid unit = 0.1 inch (2.54 mm). Rows: rails 0,1 (top: +,−), a–e 3..7, f–j 10..14, rails 16,17 (bottom: +,−)
export const ROWNAME = { 3: 'a', 4: 'b', 5: 'c', 6: 'd', 7: 'e', 10: 'f', 11: 'g', 12: 'h', 13: 'i', 14: 'j' };
export const RAIL = { 0: '+', 1: '−', 16: '+', 17: '−' };
export function isHole(cols, x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= cols) return false;
  if (y in RAIL) return x % 6 !== 5;
  return (y >= 3 && y <= 7) || (y >= 10 && y <= 14);
}
export function stripOf(x, y) {
  if (y in RAIL) return 'R' + y;
  return (y <= 7 ? 'T' : 'B') + x;
}
export function holeName(x, y) {
  if (y in RAIL) return `${RAIL[y]} rail (${y < 8 ? 'top' : 'bottom'})`;
  return `${ROWNAME[y]}${x + 1}`;
}
export function stripHoles(cols, x, y) {
  const out = [];
  if (y in RAIL) { for (let i = 0; i < cols; i++) if (isHole(cols, i, y)) out.push([i, y]); }
  else { const ys = y <= 7 ? [3, 4, 5, 6, 7] : [10, 11, 12, 13, 14]; for (const yy of ys) out.push([x, yy]); }
  return out;
}


export class Sim {
  constructor(cols = 30) {
    this.cols = cols; this.comps = []; this.E = new Engine(); this.t = 0; this.target = 0;
    this.dirty = true; this.env = { lux: 300, tempC: 25 }; this.events = [];
    this.nodeV = new Map(); this.flt = new Map(); this.seed = 20261211; this.k = 0; this.nid = 1;
    this.dmm = { mode: 'V', red: null, black: null, fuse: true, sum: 0, n: 0, st: {}, over: 0 };
    this.scope = { ch: [null, null], gnd: null };
    this.onStep = null; this.refNode = 0; this.dt = 1e-3; this.lag = false; this.logicComps = [];
    this.hook = () => { let ch = false; for (const c of this.logicComps) if (PARTS[c.type].logic(c, this)) ch = true; if (ch) this.evt = true; return ch; };
  }
  rand() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }
  noise(n) {
    let s = this.flt.get(n);
    if (!s) { s = { v: this.rand() < 0.5, k: this.k }; this.flt.set(n, s); }
    else if (s.k !== this.k) { s.k = this.k; if (this.rand() < 1 - Math.exp(-this.dt * 150)) s.v = !s.v; }
    return s.v;
  }
  emit(e) { this.events.push(e); this.evt = true; }
  kick() { this.evt = true; if (this.adaptive) this.dt = DTMIN; }
  burn(c, why) {
    if (c.burned) return;
    c.burned = true; c.why = why; this.dirty = true;
    this.events.push({ t: 'burn', c, why });
  }
  byId(id) { return this.comps.find(c => c.id === id); }
  add(c) {
    c.id = c.id || 'c' + this.nid++;
    const def = PARTS[c.type];
    c.props = { ...(def.props || {}), ...(c.props || {}) };
    c.state = c.state || {};
    c.state.T ??= this.env.tempC;
    this.comps.push(c); this.dirty = true;
    return c;
  }
  remove(c) { this.comps = this.comps.filter(x => x !== c); this.dirty = true; }
  occupancy(ignore) {
    const m = new Map();
    for (const c of this.comps) {
      if (c === ignore) continue;
      for (const p of pinsOf(c)) m.set(p.x + ',' + p.y, c);
    }
    return m;
  }
  refV() { return this.E.x[this.refNode] || 0; }
  nodeAt(x, y) { return this.s2n ? this.s2n.get(stripOf(x, y)) || 0 : 0; }
  vAt(x, y) { const n = this.nodeAt(x, y); return n ? this.E.x[n] - this.refV() : null; }
  // A strip is floating when no DC path joins it to a supply terminal: then nothing sets its voltage (the solver's
  // nanovolts there are only its tiny leak to earth). Open switches, MOSFET gates, outputs switched off (high-Z) and the
  // inputs of behavioural parts (op-amp inputs) do not count as a path; closed switches, resistors, coils, junctions
  // and the meter's own input resistance do. A capacitor part does too: the charge it holds sets the voltage there.
  floatingAt(x, y) { const n = this.nodeAt(x, y); return n ? this.floatingNodes().has(n) : false; }
  floatingNodes() {
    const E = this.E;
    if (this._flt && this._fltK === this.k && this._fltD === E.devs) return this._flt;
    const up = Array.from({ length: (this.N || 0) + 1 }, (_, i) => i);
    const find = a => { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; } return a; };
    const join = (...ns) => { for (let i = 1; i < ns.length; i++) { const a = find(ns[0]), b = find(ns[i]); if (a !== b) up[b] = a; } };
    const src = [0];
    for (const c of this.comps) if ((c.type === 'ceramic' || c.type === 'elcap') && !c.burned && c._n) join(...c._n);
    for (const d of E.devs || []) {
      if (d.joins) join(...d.joins);                                  // a part's own device that says which pins it links
      else if (d instanceof Battery || d instanceof PSU) { join(d.p, d.n); src.push(d.p, d.n); }
      else if (d instanceof Switch) { if (d.R < 1e9) join(d.a, d.b); }
      else if (d instanceof Resistor) { if (d.R < 1e12) join(d.a, d.b); }
      else if (d instanceof Capacitor) continue;
      else if (d instanceof Inductor || d instanceof Motor) join(d.a, d.b);
      else if (d instanceof Diode) { if (d.en !== false) join(d.a, d.k); }
      else if (d instanceof BJT) join(d.c, d.b, d.e);
      else if (d instanceof MOSFET) join(d.d, d.s);
      else if (d instanceof Behav) {
        // pins whose current depends on some voltage (the last Jacobian) are joined; pure inputs draw nothing
        const m = d.pins.length, live = d.pins.filter((n, k) => { for (let l = 0; l < m; l++) if (Math.abs(d.Jm[k * m + l]) > 1e-12) return true; return false; });
        if (live.length) join(...live);
      }
    }
    const fed = new Set(src.map(find)), out = new Set();
    for (let n = 1; n < up.length; n++) if (!fed.has(find(n))) out.add(n);
    this._flt = out; this._fltK = this.k; this._fltD = E.devs;
    return out;
  }

  rebuild() {
    // remember strip voltages for warm start
    if (this.s2n) for (const [s, k] of this.s2n) this.nodeV.set(s, this.E.x[k]);
    const s2n = new Map(); let n = 0;
    const node = (x, y) => { const s = stripOf(x, y); let k = s2n.get(s); if (!k) { k = ++n; s2n.set(s, k); } return k; };
    const ctx = { node: () => ++n };
    const devs = [];
    let ref = 0, dyn = 0;
    for (const c of this.comps) {
      const def = PARTS[c.type];
      c._n = pinsOf(c).map(p => node(p.x, p.y));
      c._d = c.burned ? [] : (def.build(c, c._n, ctx) || []);
      for (const d of c._d) devs.push(d);
      if (!c.burned) dyn = Math.max(dyn, def.dyn);
      if (!ref && def.power && !c.burned) ref = c._n[1];
    }
    // multimeter
    const D = this.dmm; D.dev = null;
    if (D.red && D.black && D.mode !== 'OFF') {
      const a = node(D.red.x, D.red.y), b = node(D.black.x, D.black.y);
      let d = null;
      if (D.mode === 'V' || D.mode === 'Hz') d = new Resistor(a, b, 10e6);
      else if (D.mode === 'mA') d = D.fuse ? new Resistor(a, b, 1.0) : null;
      else if (D.mode === 'A') d = new Resistor(a, b, 0.05);
      else if (D.mode === 'Ω' || D.mode === 'beep') d = new Battery(a, b, 3, 1e4);
      else if (D.mode === 'diode') d = new Battery(a, b, 3, 2200);
      if (d) { devs.push(d); D.dev = d; }
      D.na = a; D.nb = b;
    }
    // oscilloscope (10x probes, 10 MΩ)
    const S = this.scope;
    S.n = S.ch.map(p => (p ? node(p.x, p.y) : 0));
    S.ng = S.gnd ? node(S.gnd.x, S.gnd.y) : 0;
    S.n.forEach(k => { if (k) devs.push(new Resistor(k, S.ng || ref || 0, 10e6)); });
    if (ref) devs.push(new Resistor(ref, 0, 1));
    this.logicComps = this.comps.filter(c => !c.burned && PARTS[c.type].logic);
    this.refNode = ref; this.s2n = s2n; this.N = n;
    this.E.setup(n, devs);
    for (const [s, k] of s2n) { const v = this.nodeV.get(s); if (v !== undefined) this.E.x[k] = v; }
    this.adaptive = dyn >= 2;
    this.dt = this.adaptive ? DTMIN * 4 : DTMAX;
    this.dirty = false;
  }

  step() {
    if (this.dirty) this.rebuild();
    const dt = this.dt, E = this.E;
    for (const c of this.comps) { if (c.burned) continue; const def = PARTS[c.type]; if (def.update) def.update(c, this, dt); }
    E.step(dt, this.logicComps.length ? this.hook : null);
    this.t += dt; this.k++;
    const Ta = this.env.tempC;
    for (const c of this.comps) {
      if (c.burned) continue;
      const def = PARTS[c.type];
      let P = 0; for (const d of c._d) P += d.pw || 0;
      c._P = P;
      if (def.after) def.after(c, this, dt);
      const th = def.thermalOf(c);
      if (th) {
        const st = c.state;
        st.T += dt * (P - (st.T - Ta) / th.Rth) / th.Cth;
        c._hot = st.T > th.warn ? Math.min(1, (st.T - th.warn) / Math.max(1, th.burn - th.warn)) : 0;
        if (st.T > th.burn) this.burn(c, burnWhy(c, P));
      } else if (c.type === 'ntc' || c.type === 'ldr') c.state.T = Ta;
    }
    if (this.adaptive) {
      let h = Math.min(E.sug, dt * 2, DTMAX);
      for (const c of this.logicComps) { const def = PARTS[c.type]; if (def.hint) h = Math.min(h, def.hint(c, this, dt)); }
      if (this.evt) { h = DTMIN; this.evt = false; }
      this.dt = Math.max(DTMIN, h);
    }
    this.dmmStep(dt);
    if (this.onStep) this.onStep(this, dt);
  }
  dmmStep(dt) {
    const D = this.dmm;
    if (!D.dev && !(D.mode === 'mA' && !D.fuse)) return;
    const x = this.E.x, v = D.na !== undefined ? x[D.na] - x[D.nb] : 0;
    let r = 0;
    if (D.mode === 'V' || D.mode === 'Hz') r = v;
    else if (D.mode === 'mA' || D.mode === 'A') {
      r = D.dev ? v / D.dev.R : 0;
      const rating = D.mode === 'mA' ? 0.4 : 10;
      if (Math.abs(r) > rating) { D.over += dt * (r / rating) ** 2; if (D.over > 0.25 && D.mode === 'mA') { D.fuse = false; this.dirty = true; this.events.push({ t: 'fuse' }); } }
      else D.over = Math.max(0, D.over - dt);
    } else if (D.mode === 'Ω' || D.mode === 'beep') { const i = (3 - v) / 1e4; r = v > 2.97 ? Infinity : v / i; }
    else if (D.mode === 'diode') r = v > 2.9 ? Infinity : v;
    D.last = r;
    if (Number.isFinite(r)) { D.sum += r; D.n++; } else { D.ol = true; }
    if (D.mode === 'Hz') hzTrack(D.st, v, this.t, dt);
  }
  dmmRead() {
    const D = this.dmm;
    const r = D.n ? D.sum / D.n : D.ol ? Infinity : (D.last ?? 0);
    D.sum = 0; D.n = 0; D.ol = false;
    if (D.mode === 'Hz') return D.st.freq || 0;
    return r;
  }
  advance(realDt, speed, budgetMs) {
    this.target += Math.min(realDt, 0.1) * speed;
    if (this.target - this.t > 0.25 * speed) this.target = this.t + 0.25 * speed;
    const t0 = performance.now();
    let i = 0;
    this.lag = false;
    while (this.t < this.target) {
      this.step();
      if ((++i & 15) === 0 && performance.now() - t0 > budgetMs) { this.lag = true; this.target = this.t; break; }
    }
  }
  toJSON() {
    const clean = o => JSON.parse(JSON.stringify(o, (k, v) => (k[0] === '_' ? undefined : v === Infinity ? 1e300 : v)));
    return {
      cols: this.cols, comps: this.comps.map(clean), env: { ...this.env }, nid: this.nid,
      dmm: { mode: this.dmm.mode, red: this.dmm.red, black: this.dmm.black, fuse: this.dmm.fuse },
      scope: { ch: this.scope.ch, gnd: this.scope.gnd },
    };
  }
  static fromJSON(o) {
    const s = new Sim(o.cols);
    s.env = { ...s.env, ...(o.env || {}) };
    for (const c of o.comps || []) s.add(c);
    s.nid = Math.max(o.nid || 1, ...s.comps.map(c => +String(c.id).replace(/\D/g, '') + 1 || 1));
    if (o.dmm) Object.assign(s.dmm, o.dmm);
    if (o.scope) Object.assign(s.scope, o.scope);
    return s;
  }
}

// frequency counter: measures the period between rising edges (works from ~0.3 Hz upward)
function hzTrack(st, v, t, dt) {
  if (st.hi === undefined) { st.hi = v; st.lo = v; }
  const span = st.hi - st.lo;
  st.hi = Math.max(v, st.hi - span * Math.min(1, dt * 0.3));
  st.lo = Math.min(v, st.lo + span * Math.min(1, dt * 0.3));
  const amp = (st.hi - st.lo) / 2, mid = (st.hi + st.lo) / 2;
  const s = amp < 0.05 ? 0 : v > mid + amp * 0.2 ? 1 : v < mid - amp * 0.2 ? -1 : st.s || 0;
  if (s === 1 && st.s === -1) {
    if (st.te != null) { const p = t - st.te; st.per = st.per ? st.per * 0.5 + p * 0.5 : p; }
    st.te = t;
  }
  st.s = s;
  if (st.te != null && t - st.te > Math.max(3.5, 3 * (st.per || 0))) { st.per = 0; st.te = null; }
  st.freq = st.per ? 1 / st.per : 0;
}

function burnWhy(c, P) {
  const def = PARTS[c.type];
  const w = P >= 1 ? `${P.toFixed(1)} W` : `${(P * 1000).toFixed(0)} mW`;
  switch (c.type) {
    case 'led': case 'rgbled': case 'sevenseg': return `overcurrent (${(Math.abs(c._d[0]?.i || 0) * 1000).toFixed(0)} mA) cooked the LED die — use a series resistor`;
    case 'resistor': case 'mystery': return `dissipated ${w}, far above its ¼ W rating`;
    case 'motor': return 'the windings overheated (stalled or overvolted too long)';
    default:
      if (def.power) return 'short circuit: the battery overheated and leaked';
      return `overheated while dissipating ${w}`;
  }
}

// ----- test harness used by levels -----
export class Tester {
  constructor(sim) { this.sim = sim; this.lines = []; this.pass = true; this.burnSeen = new Set(); }
  c(label) {
    const s = this.sim;
    return s.comps.find(c => c.label === label) || s.comps.find(c => c.type === label);
  }
  all(type) { return this.sim.comps.filter(c => c.type === type); }
  press(label, on) { const c = this.c(label); if (c) { c.state.pressed = !!on; this.sim.kick(); } return this; }
  slide(label, pos) { const c = this.c(label); if (c) { c.state.pos = pos ? 1 : 0; this.sim.kick(); } return this; }
  light(lux) { this.sim.env.lux = lux; return this; }
  // current through an LED-like part (A)
  I(label) {
    const c = typeof label === 'string' ? this.c(label) : label;
    if (!c || c.burned || !c._d?.length) return 0;
    return c._d[0].i;
  }
  V(label) { const c = this.c(label); if (!c || !c._n) return NaN; return this.sim.E.x[c._n[0]] - this.sim.refV(); }
  async run(sec, each, every = 1e-3) {
    const s = this.sim, end = s.t + sec;
    let nextS = s.t, t0 = performance.now();
    while (s.t < end) {
      s.step();
      if (each && s.t >= nextS) { each(s.t); nextS += every; }
      if (performance.now() - t0 > 12) { await new Promise(r => setTimeout(r, 0)); t0 = performance.now(); if (this.onProgress) this.onProgress(); }
    }
    for (const e of s.events) if (e.t === 'burn' && !this.burnSeen.has(e.c.id)) { this.burnSeen.add(e.c.id); this.fail(`${e.c.label || PARTS[e.c.type].name} burned out: ${e.why}`); }
  }
  ok(cond, msg, failMsg) { if (cond) this.lines.push({ ok: true, msg }); else this.fail(failMsg || msg); return cond; }
  fail(msg) { this.pass = false; this.lines.push({ ok: false, msg }); }
  note(msg) { this.lines.push({ ok: null, msg }); }
}
