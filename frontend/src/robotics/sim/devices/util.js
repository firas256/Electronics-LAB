// Robotics Lab — helpers shared by the device models (R-sim-dev).
// Pure JS: no three.js, React or DOM, so every model runs in Node tests.
//
// Conventions used by every model file in this folder:
// - `build(dev, E)` stamps elements and keeps their handles with `keep(dev, E, {...})`; models change them later with
//   `setEl(dev, name, patch, ctx)` (E.set, which asks for a re-solve only when the element really changed) instead of
//   asking for a rebuild. Calling it every substep with the same values costs nothing.
// - Each module's supply current enters through a 10 mΩ sense resistor (`rail`), so `state.i` is the real current the
//   module draws from its VCC pin, pull-ups and LEDs included.
// - Warnings are edge-triggered (`flag`): one event when a problem starts, `status.warn` while it lasts.
// - A continuous rating (a regulator's 3 A, a driver's 1.2 A per channel) is a heating limit: compare it with
//   `rmsAvg()` (the current that heats the part over the last second or so), never with one 1 ms sample, so a
//   capacitor's inrush or a motor's start-up surge does not count as an overload.
import { BOARDS } from '../boards.js';

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const fin = v => (Number.isFinite(v) ? v : 0);

// piecewise-linear lookup in [[x, y], …] sorted by x
export function lerpTable(tbl, x) {
  if (x <= tbl[0][0]) return tbl[0][1];
  for (let k = 1; k < tbl.length; k++) {
    const [x1, y1] = tbl[k];
    if (x <= x1) { const [x0, y0] = tbl[k - 1]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
  }
  return tbl[tbl.length - 1][1];
}

// ---------- formatting for info rows ----------
const trim = (v, d) => String(+v.toFixed(d));
export const fV = v => `${trim(fin(v), Math.abs(v) < 10 ? 2 : 1)} V`;
export function fA(i) {
  const a = Math.abs(fin(i));
  if (a < 1e-3) return `${trim(i * 1e6, 0)} µA`;
  if (a < 1) return `${trim(i * 1e3, a < 0.01 ? 1 : 0)} mA`;
  return `${trim(i, 2)} A`;
}
export const fW = p => (Math.abs(p) < 1 ? `${trim(p * 1e3, 0)} mW` : `${trim(p, 2)} W`);
export const fPct = x => `${Math.round(fin(x) * 100)} %`;
export const fC = t => `${trim(fin(t), 1)} °C`;
export const hex = (n, w = 2) => '0x' + n.toString(16).toUpperCase().padStart(w, '0');

// ---------- element handles ----------
const HANDLES = new WeakMap();
export function keep(dev, E, handles) { HANDLES.set(dev, { E, ...handles }); return handles; }
export const handles = dev => HANDLES.get(dev) || null;
export function setEl(dev, name, patch, ctx) {   // ctx: kept for callers (the change itself marks the re-solve)
  const h = HANDLES.get(dev);
  if (!h || h[name] == null) return false;
  return !!h.E.set(h[name], patch);
}
// change a switch only when it really changes (avoids needless re-solves)
export function setSw(dev, name, on, ctx) {
  const st = dev.state, key = '_sw_' + name;
  if (st[key] === on) return;
  st[key] = on;
  setEl(dev, name, { on }, ctx);
}

// ---------- reading a solve ----------
export const vd = (S, a, b) => fin(S.vd(a, b));
export const cur = (S, h) => (h == null ? 0 : fin(S.i(h)));
// average current of an element fed by a PWM pin (the circuit solves PWM nets in their ON phase)
export const avgCur = (S, h) => (h == null ? 0 : fin(S.i(h)) * (S.duty ? S.duty(h) : 1));
// PWM duty seen by a chain of elements in series (pin → fuse → diode, pin → resistor → diode): the circuit only carries
// a pin's duty one resistor away from the pin, so take the smallest duty along the chain
export function dutyOf(S, ...hs) {
  let d = 1;
  if (S.duty) for (const h of hs) if (h != null) { const x = S.duty(h); if (x < d) d = x; }
  return d;
}

// Supply rail with a current sense resistor: everything the module draws flows pin → node.
export function rail(E, pin = 'VCC', name = 'vcc') {
  const n = E.node(name);
  return { n, sense: E.R(pin, n, 0.01) };
}

// A current sink that fades out below `vOn` volts (constant sinks would drag an unpowered node negative).
export function sink(amps, vOn = 1.5) {
  return v => {
    const a = typeof amps === 'function' ? amps(v) : amps;
    if (!(v > 0)) return v * 1e-6;
    return a * (v >= vOn ? 1 : v / vOn);
  };
}

// Power LED / indicator LED: R from the rail to the LED, LED to ground.
export function ledTo(E, from, to, R, color = 'red', name = 'led') {
  const n = E.node(name);
  E.R(from, n, R);
  return E.D(n, to, 'led:' + color);
}

// Digital output stage of a module: a GPIO element on its own rails, so the HIGH level follows the module's supply
// (a 5 V module's output into a 3.3 V board shows real clamp current). `od` = open-drain/open-collector (add the
// board's pull-up resistor separately). The handle is stored under the pin name.
export function outPin(E, pin, vcc, gnd, { od = false, level = od ? 1 : 0, rout = 50 } = {}) {
  return E.GPIO(pin, vcc, gnd, { mode: od ? 'opendrain' : 'output', level, rout });
}
// Set an output level: updates the element and tells the logic layer at once (ctx.drive), so edges are seen
// without waiting for the next analog solve. A released open-drain output with a pull-up on the module reports 1;
// with `float: true` (no pull-up on the module) releasing it leaves the level to the analog solve.
// `powered` overrides dev.status.powered when the output stage has its own supply (an encoder on a motor).
export function setOut(dev, pin, level, ctx, { float = false, powered = dev.status.powered } = {}) {
  const st = dev.state, o = st._out || (st._out = {});
  level = level ? 1 : 0;
  powered = !!powered;
  if (o[pin] === level && o[pin + '#p'] === powered) return;
  o[pin] = level; o[pin + '#p'] = powered;
  setEl(dev, pin, { level }, ctx);
  ctx?.drive?.(dev, pin, powered && !(float && level) ? { level } : null);
}

// ---------- digital inputs ----------
// Signal on an input pin: { on (logic level or null when floating), duty 0…1 }. `def` is used when the pin floats
// (the module's own pull-up/pull-down decides, like on the real board).
export function input(ctx, dev, pin, def = 0) {
  const l = ctx.level(dev, pin);
  if (l === null || l === undefined) return { on: def, duty: def, floating: true };
  const s = ctx.sig(dev, pin);
  let duty = l;
  if (s && Number.isFinite(s.duty)) duty = s.duty;
  else if (s && s.pulseUs > 0 && s.periodUs > 0) duty = s.pulseUs / s.periodUs;
  return { on: l, duty: clamp(duty, 0, 1), floating: false };
}

// ---------- warnings, damage, events ----------
// Edge-triggered condition: one ctx.warn/info event when it starts, status.warn while active.
export function flag(dev, ctx, key, active, msg, fix, pin, level = 'warn') {
  const f = dev.state._flags || (dev.state._flags = {});
  if (active && !f[key]) {
    f[key] = msg;
    if (level === 'info') ctx?.info?.(dev, msg);
    else ctx?.warn?.(dev, msg, { pin, fix });
  } else if (!active && f[key]) delete f[key];
  let last = null;                                  // the newest warning shows (no Object.keys: this runs every step)
  for (const k in f) last = f[k];
  dev.status.warn = last;
  return active;
}
export function damage(dev, ctx, msg, fix, pin) {
  if (dev.status.damaged) return;
  dev.status.damaged = msg;
  dev.state.dead = true;
  ctx?.damage?.(dev, msg, { pin, fix });
  ctx?.dirty?.();
}
// RMS of a current over roughly the last `tau` seconds (exponential average of i²): the current that heats a part.
// running mean of x over about tau seconds (a diode's average-current rating IF(AV) is compared with this)
export function meanAvg(st, key, x, dt, tau = 1) {
  const k = '_avg_' + key, m = st[k] || 0;
  return (st[k] = m + (x - m) * Math.min(1, dt / tau));
}
export function rmsAvg(st, key, i, dt, tau = 1) {
  const k = '_rms_' + key, m = st[k] || 0;
  st[k] = m + (i * i - m) * Math.min(1, dt / tau);
  return Math.sqrt(st[k]);
}
// accumulate a stress condition for `secs` before it becomes damage (parts survive short overloads)
export function stress(dev, key, active, dt, secs) {
  const s = dev.state._stress || (dev.state._stress = {});
  s[key] = active ? (s[key] || 0) + dt : Math.max(0, (s[key] || 0) - dt * 0.5);
  return s[key] >= secs;
}

// First-order thermal model: T relaxes toward amb + P·Rth with time constant tau (s).
export function heat(st, P, dt, Rth, tau, amb = 25) {
  const T = st.tempC ?? amb;
  st.tempC = T + (amb + P * Rth - T) * Math.min(1, dt / tau);
  return st.tempC;
}

// Power-on edge: calls reset() once each time the module gets power back.
export function powerEdge(dev, on, reset) {
  const st = dev.state;
  if (on && !st._on) reset();
  st._on = !!on;
  dev.status.powered = !!on;
}

// default env values: only fill keys the user/physics have not set yet
export function envDefaults(dev, values) {
  dev.env = dev.env || {};
  for (const k in values) if (dev.env[k] === undefined) dev.env[k] = values[k];
}

// deterministic per-device pseudo-random generator (seeded from ctx.rand once at init)
export function rng(dev, ctx) {
  const st = dev.state;
  if (st._seed === undefined) st._seed = Math.floor((ctx?.rand ? ctx.rand() : 0.5) * 2 ** 31) || 1;
  return () => {
    let x = st._seed;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    st._seed = x || 1;
    return x / 2 ** 32;
  };
}
// standard normal from a uniform generator (Box–Muller)
export function gauss(r) {
  const u = Math.max(r(), 1e-12), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Devices on the same net as one of this device's pins (other than itself).
export function peerDevs(ctx, dev, pin) {
  const out = [];
  for (const p of ctx?.peers?.(dev, pin) || []) {
    const d = p.dev && typeof p.dev === 'object' ? p.dev : ctx.sim?.devices?.get(p.dev);
    if (d && d !== dev && !out.includes(d)) out.push(d);
  }
  return out;
}
// boards whose I/O runs at 3.3 V (a 5 V module output into them needs a divider / level shifter): every board in
// boards.js with a 3.3 V core (ESP32, ESP32-C3, ESP8266, Pico, Pico W…)
export const logic3v3 = type => (BOARDS[type]?.vcc ?? 5) < 4;
export const from3v3 = (ctx, dev, pin) => peerDevs(ctx, dev, pin).some(d => logic3v3(d.type));

// standard power-budget row for a module that only consumes
export const loadRow = (dev, note) => ({ role: 'load', v: dev.state.vcc || 0, i: dev.state.i || 0, note });

// Supply check shared by modules: reverse polarity and over-voltage destroy the module, out-of-range warns.
// spec = { min, max, abs, on = min, use: 'a 5 V supply' }. Returns true when the module has enough voltage to work.
// (every solve for every module: the messages are only written when a warning starts)
const useOf = spec => spec.use || `${spec.min}–${spec.max} V`;
export function supply(dev, ctx, v, spec, pin = 'VCC') {
  const dt = ctx?.dt ?? 0.001;
  if (dev.status.damaged) return false;
  if (stress(dev, 'reverse', v < -1, dt, 0.05)) {
    damage(dev, ctx, `Powered backwards (${fV(-v)} the wrong way round) — the module is destroyed.`, `Swap the + and − wires and replace the module.`, pin);
    return false;
  }
  if (stress(dev, 'overV', v > spec.abs, dt, 0.2)) {
    damage(dev, ctx, `${fV(v)} on its supply burnt it out: it survives at most ${spec.abs} V.`, `Power it from ${useOf(spec)}.`, pin);
    return false;
  }
  const high = v > spec.max && v <= spec.abs;
  flag(dev, ctx, 'highV', high, high ? `Supply is ${fV(v)}, above its ${spec.max} V rating — it may overheat or fail.` : '', high ? `Power it from ${useOf(spec)}.` : '', pin);
  // a supply ramping up at power-on passes through the low range: only a supply that stays low for 20 ms counts
  const st = dev.state;
  st._lowT = v > 0.8 && v < spec.min ? (st._lowT || 0) + dt : 0;
  const low = st._lowT >= 0.02;
  flag(dev, ctx, 'lowV', low, low ? `Only ${fV(v)} on its supply; it needs at least ${spec.min} V to work reliably.` : '', low ? `Power it from ${useOf(spec)}.` : '', pin);
  return v >= (spec.on ?? spec.min);
}
