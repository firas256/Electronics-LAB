// Robotics Lab — logic layer: digital levels on nets, without waiting for the analog solve.
//
// A net is either driven digitally (an MCU output pin, a PCA9685 channel, an encoder output… registered with
// setDriver) or left to the analog circuit (pull-ups, buttons, pots, sensor outputs). Readers see:
//  - a digital driver's level, only if the reader's ground is wired to the driver's ground (else null);
//  - otherwise the solved voltage against the reader's own GND with input thresholds and hysteresis
//    (null when nothing holds the net: a floating input).
// Level changes are pushed to listeners at once: device models' onLogic and MCU interrupt watchers.
// Signal descriptors { level, duty, freq, pulseUs, periodUs } describe PWM, servo pulses and tones without
// simulating every edge: device models see such a net as steadily active (level 1, with its duty in sig()), while an
// MCU's digitalRead samples the waveform at that instant. Two optional fields: `phase` (0…1 of a period, so two
// channels of a quadrature encoder sample a quarter period apart) and `edges: true` (a summary of edges that were also
// sent one by one: its `level` is the real level when it was set, which is what an interrupt replaying those edges
// reads — see levelAt).
//
// Fast edges: a device may send several edges within one 1 ms substep, each with its own time (an encoder at speed).
// Every driver remembers its last HIST changes, and the MCU's HAL replays its interrupt function once per edge in
// order; while it runs, digitalRead gives each pin's level at that edge's time (levelAt), so a quadrature decoder sees
// the real A/B sequence instead of the state at the end of the substep.

const PASSIVE_KINDS = new Set(['pwr', 'gnd', 'mot', 'nc']);
const HIST = 64;                                   // level changes each driver remembers (for interrupts replayed after their edge)
const NONE = Object.freeze([]);                    // an empty list to loop over (no new [] every call)
// steady levels are shared objects (descriptors are never changed once made: a new state is a new descriptor)
const STEADY = [
  { level: 0, duty: 0, freq: 0, periodUs: 0, pulseUs: 0, phase: 0, edges: false },
  { level: 1, duty: 1, freq: 0, periodUs: 0, pulseUs: 0, phase: 0, edges: false },
];

export function normDesc(d) {
  if (d == null) return null;
  if (typeof d === 'number' || typeof d === 'boolean') return STEADY[d ? 1 : 0];
  const freq = +d.freq || (d.periodUs ? 1e6 / d.periodUs : 0);
  if (!(freq > 0) && d.duty == null && !d.pulseUs) return STEADY[d.level ? 1 : 0];
  let duty = d.duty ?? (d.pulseUs && d.periodUs ? d.pulseUs / d.periodUs : d.level ? 1 : 0);
  duty = Math.min(1, Math.max(0, +duty || 0));
  const periodic = freq > 0 && duty > 0 && duty < 1;
  if (!periodic) return STEADY[(d.level ?? (duty > 0 ? 1 : 0)) ? 1 : 0];
  const periodUs = d.periodUs || 1e6 / freq, ph = +d.phase || 0;
  return {
    // an `edges` summary keeps the real level it was set with; any other periodic signal counts as active (1)
    level: d.edges ? (d.level ? 1 : 0) : 1, duty, freq, periodUs, pulseUs: d.pulseUs || duty * periodUs,
    phase: ph - Math.floor(ph), edges: !!d.edges,
  };
}
const sameDesc = (a, b) => a === b || (a.level === b.level && a.duty === b.duty && a.freq === b.freq && a.pulseUs === b.pulseUs && a.phase === b.phase && a.edges === b.edges);
// instantaneous level of a descriptor at time t (µs)
export const descLevel = (d, t) => {
  if (!(d.freq > 0)) return d.level;
  const x = t * 1e-6 * d.freq + d.phase;
  return x - Math.floor(x) < d.duty ? 1 : 0;
};
// the descriptor a driver had at time t (µs): each remembered change holds the descriptor that was in force before it
function descAt(d, t) {
  const h = d.hist;
  let desc = d.desc;
  if (!h) return desc;
  for (let k = 0, j = h.i; k < h.n; k++) {
    j = j === 0 ? HIST - 1 : j - 1;
    if (h.t[j] <= t) break;
    desc = h.d[j];
  }
  return desc;
}

export class Logic {
  // host: { graph (nets), circuit, devices: Map, modelOf(dev), thresholds(dev) → [vil, vih], ctx() }
  constructor(host) {
    this.host = host;
    this.drivers = new Map();         // 'dev|pin' → { dev, pin, key, desc, analog, override }
    this.watchers = new Map();        // 'dev|pin' → { dev, pin, cb(level, old, tUs) } (MCU interrupts)
    this.byKey = new Map();
    this.last = new Map();            // 'dev|pin' → last level a listener was told
    this.hyst = new WeakMap();        // dev → { pin: last analog reading } (Schmitt trigger memory)
    this.depth = 0;
    this.out = { level: 0, duty: 0, freq: 0, pulseUs: 0, periodUs: 0, via: null, src: null };   // sig()'s answer
    this.afterT = 0;
    this.afterNet = this.afterNet.bind(this);
  }
  entry(k) {
    let e = this.byKey.get(k);
    if (!e) { e = { drivers: [], listeners: [], srcs: null }; this.byKey.set(k, e); }
    return e;
  }
  // after nets / circuit change: re-key drivers and listeners; tell listeners about levels that changed
  rebuild(tUs) {
    const { graph, devices, modelOf } = this.host;
    this.byKey = new Map();
    for (const [rk, d] of this.drivers) {
      if (!devices.has(d.dev.id) || devices.get(d.dev.id) !== d.dev) { this.drivers.delete(rk); continue; }
      d.key = graph.keyOf(d.dev.id, d.pin); d.override = null;
      if (d.key != null) this.entry(d.key).drivers.push(d);
    }
    for (const dev of devices.values()) {
      const model = modelOf(dev);
      if (!model?.onLogic) continue;
      for (const p of dev.def.pins) {
        if (PASSIVE_KINDS.has(p.kind)) continue;
        const k = graph.keyOf(dev.id, p.id);
        if (graph.isNet(k)) this.entry(k).listeners.push({ dev, pin: p.id, model, rk: dev.id + '|' + p.id });
      }
    }
    for (const [rk, w] of this.watchers) {
      if (devices.get(w.dev.id) !== w.dev) { this.watchers.delete(rk); continue; }
      const k = graph.keyOf(w.dev.id, w.pin);
      if (graph.isNet(k)) this.entry(k).listeners.push(w);
    }
    for (const k of this.byKey.keys()) this.notify(k, tUs, true);
  }
  // sources with their own ground on this net (the ground rule for analog nets)
  srcs(k, e) {
    if (e.srcs) return e.srcs;
    const net = this.host.graph.net(k), out = [];
    for (const { dev } of net?.pins || []) {
      const d = this.host.devices.get(dev);
      if (!d || d.def.wiring || d.def.kit || out.includes(d)) continue;
      if (d.def.pins.some(p => p.kind === 'gnd')) out.push(d);
    }
    return (e.srcs = out);
  }
  active(e) {
    let drv = null;
    for (const d of e.drivers) if (d.desc) { if (drv) return 'many'; drv = d; }
    return drv;
  }

  // ---- drivers ----
  setDriver(dev, pin, desc, { analog = false, t = 0 } = {}) {
    const rk = dev.id + '|' + pin;
    let d = this.drivers.get(rk);
    const nd = normDesc(desc);
    if (!nd) {
      if (!d || !d.desc) return;
      this.remember(d, t);
      d.desc = null; d.override = null;
      if (d.key != null) this.notify(d.key, t);
      return;
    }
    if (!d) {
      d = { dev, pin, key: this.host.graph.keyOf(dev.id, pin), desc: null, analog, override: null };
      this.drivers.set(rk, d);
      if (d.key != null) this.entry(d.key).drivers.push(d);
    }
    d.analog = analog;
    if (d.desc && sameDesc(d.desc, nd)) return;
    this.remember(d, t);
    d.desc = nd; d.override = null;
    if (d.key != null && this.host.graph.isNet(d.key)) this.notify(d.key, t);
  }
  driverOf(dev, pin) { const d = this.drivers.get(dev.id + '|' + pin); return d && d.desc ? d : null; }
  // remember the descriptor that was in force until time t (a ring of the last HIST changes)
  remember(d, t) {
    let h = d.hist;
    if (!h) h = d.hist = { t: new Float64Array(HIST), d: new Array(HIST).fill(null), i: 0, n: 0 };
    h.t[h.i] = t; h.d[h.i] = d.desc;
    h.i = h.i === HIST - 1 ? 0 : h.i + 1;
    if (h.n < HIST) h.n++;
  }
  // listener lists are replaced, never changed in place, so notify() can walk them while a callback (un)watches
  watch(dev, pin, cb) {
    const rk = dev.id + '|' + pin, w = { dev, pin, cb, rk };
    const old = this.watchers.get(rk);
    if (old) this.unwatch(dev, pin);
    this.watchers.set(rk, w);
    const k = this.host.graph.keyOf(dev.id, pin);
    this.last.set(rk, this.level(dev, pin, 0));
    if (this.host.graph.isNet(k)) { const e = this.entry(k); e.listeners = e.listeners.concat(w); }
  }
  unwatch(dev, pin) {
    const rk = dev.id + '|' + pin, w = this.watchers.get(rk);
    if (!w) return;
    this.watchers.delete(rk);
    for (const e of this.byKey.values()) if (e.listeners.includes(w)) e.listeners = e.listeners.filter(x => x !== w);
  }

  // ---- reading ----
  // sample = true: a periodic signal reads as its instantaneous level at time t (µs)
  level(dev, pin, t, sample = false) {
    const { graph } = this.host;
    const k = graph.keyOf(dev.id, pin);
    if (k == null) return null;
    const e = this.byKey.get(k);
    const drv = e && this.active(e);
    if (drv && drv !== 'many') {
      if (drv.dev !== dev && !graph.commonGround(drv.dev, dev)) return null;
      return drv.override ?? (sample ? descLevel(drv.desc, t) : drv.desc.level);
    }
    if (drv === 'many') {                               // several outputs on one net: agree, or the solve decides
      let first = null, agree = true, analog = false;
      for (const d of e.drivers) {
        if (!d.desc) continue;
        const l = d.override ?? (sample ? descLevel(d.desc, t) : d.desc.level);
        if (first === null) first = l; else if (l !== first) agree = false;
        if (d.analog) analog = true;
      }
      if (agree) return first;
      if (!analog) return null;
    }
    return this.analogLevel(dev, pin, k, e);
  }
  // The level a pin had at time t (µs), for an interrupt replayed after its edge (the HAL): a digital driver's
  // recent changes are remembered, so the interrupt function reads the pins as they were at its edge, not as they
  // are now. Anything else reads as digitalRead would now.
  levelAt(dev, pin, t) {
    const { graph } = this.host;
    const k = graph.keyOf(dev.id, pin);
    if (k == null) return null;
    const e = this.byKey.get(k), drv = e && this.active(e);
    if (drv && drv !== 'many' && drv.hist) {
      if (drv.dev !== dev && !graph.commonGround(drv.dev, dev)) return null;
      const d = descAt(drv, t);
      if (d) return drv.override ?? (d.edges ? d.level : descLevel(d, t));
    }
    return this.level(dev, pin, t, true);
  }
  // why a pin reads null: { why: 'ground', from } (the signal's source has no common ground with the reader) or
  // { why: 'float' } (nothing drives the net); null when the level is valid
  nullReason(dev, pin) {
    const { graph, circuit } = this.host;
    const k = graph.keyOf(dev.id, pin);
    if (k == null) return { why: 'float' };
    const e = this.byKey.get(k), drv = e && this.active(e);
    if (drv && drv !== 'many') return drv.dev === dev || graph.commonGround(drv.dev, dev) ? null : { why: 'ground', from: drv.dev.label };
    if (e && circuit.hasNode(k)) {
      const s = this.srcs(k, e);
      if (s.length && !s.some(d => d === dev || graph.commonGround(d, dev))) return { why: 'ground', from: s[0].label };
    }
    if (!circuit.hasNode(k) || circuit.floatingKey(k)) return { why: 'float' };
    return this.groundV(dev) == null ? { why: 'ground', from: null } : null;
  }
  // reader's own ground volts (null when its GND is not wired)
  groundV(dev) {
    const { graph, circuit } = this.host;
    const gk = graph.groundKeys(dev);
    if (!gk.length) return 0;
    for (const k of gk) if (circuit.hasNode(k)) return circuit.vKey(k);
    return null;
  }
  analogLevel(dev, pin, k, e) {
    const { graph, circuit } = this.host;
    if (!circuit.hasNode(k) || circuit.floatingKey(k)) return null;
    if (e) {
      const s = this.srcs(k, e);
      if (s.length && !s.some(d => d === dev || graph.commonGround(d, dev))) return null;
    }
    const vg = this.groundV(dev);
    if (vg == null) return null;
    const th = this.host.thresholds(dev), vil = th[0], vih = th[1], v = circuit.vKey(k) - vg;
    let hs = this.hyst.get(dev);
    if (!hs) this.hyst.set(dev, (hs = {}));
    const lv = v >= vih ? 1 : v <= vil ? 0 : hs[pin] ?? (v > (vil + vih) / 2 ? 1 : 0);
    hs[pin] = lv;
    return lv;
  }
  // signal descriptor of the pin's net (through one series resistor if the net itself has no driver). The answer is
  // one object reused by every call: read it at once, copy what you want to keep.
  sig(dev, pin, t) {
    const { graph, circuit } = this.host;
    const k = graph.keyOf(dev.id, pin);
    if (k == null) return null;
    let e = this.byKey.get(k), drv = e && this.active(e), via = null;
    if (!drv) {
      for (const o of circuit.rAdj.get(k) || NONE) {
        const e2 = this.byKey.get(o), d2 = e2 && this.active(e2);
        if (d2 && d2 !== 'many') { drv = d2; via = 'R'; break; }
      }
    }
    const o = this.out;
    if (drv && drv !== 'many') {
      if (drv.dev !== dev && !graph.commonGround(drv.dev, dev)) return null;
      const d = drv.desc;
      o.level = drv.override ?? d.level; o.duty = drv.override != null ? drv.override : d.duty;
      o.freq = d.freq; o.pulseUs = d.pulseUs; o.periodUs = d.periodUs; o.via = via; o.src = drv.dev.id;
      return o;
    }
    const L = this.level(dev, pin, t);
    if (L == null) return null;
    o.level = L; o.duty = L; o.freq = 0; o.pulseUs = 0; o.periodUs = 0; o.via = null; o.src = null;
    return o;
  }

  // ---- change propagation ----
  notify(k, t, silentNew = false) {
    const e = this.byKey.get(k);
    if (!e || !e.listeners.length || this.depth > 24) return;
    this.depth++;
    try {
      const ls = e.listeners;                            // replaced (not changed) when someone (un)watches meanwhile
      for (let i = 0; i < ls.length; i++) {
        const L = ls[i], rk = L.rk;
        const own = this.drivers.get(rk);
        if (own && own.desc && !L.cb) continue;            // a device is not told about its own output
        const lv = this.level(L.dev, L.pin, t);
        const old = this.last.get(rk);
        if (lv === old) continue;
        this.last.set(rk, lv);
        if (old === undefined && silentNew) continue;
        if (L.cb) L.cb(lv, old ?? null, t);
        else L.model.onLogic(L.dev, L.pin, lv, t, this.host.ctx(t));
      }
    } finally { this.depth--; }
  }
  // after an analog solve: overloaded outputs (voltage disagrees with the driver) and analog nets with listeners
  afterSolve(t) {
    this.afterT = t;
    this.byKey.forEach(this.afterNet);
  }
  // one net of afterSolve (a bound method: walking the nets allocates nothing)
  afterNet(e, k) {
    const { circuit } = this.host;
    let changed = false;
    const ds = e.drivers;
    for (let i = 0; i < ds.length; i++) {
      const d = ds[i];
      if (!d.desc || !d.analog || d.desc.freq > 0 || !circuit.hasNode(k)) continue;
      const vg = this.groundV(d.dev);
      if (vg == null) continue;
      const th = this.host.thresholds(d.dev), v = circuit.vKey(k) - vg;
      const ov = d.desc.level && v < th[0] ? 0 : !d.desc.level && v > th[1] ? 1 : null;
      if (ov !== d.override) { d.override = ov; changed = true; }
    }
    if (e.listeners.length) {
      const a = changed ? null : this.active(e);
      if (changed || !a || a === 'many') this.notify(k, this.afterT);
    }
  }
}
