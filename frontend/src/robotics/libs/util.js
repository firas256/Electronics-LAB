// Robotics Lab — helpers shared by the Arduino libraries (R-libs). Pure JS: no DOM, no three.js.
// See CONTRACTS.md §5 for how the compiler (R-lang) calls libraries.

export const INPUT = 0, OUTPUT = 1, INPUT_PULLUP = 2;
export const LOW = 0, HIGH = 1, CHANGE = 1, LSBFIRST = 0, MSBFIRST = 1;

// ---------- C integer casts ----------
export const u8 = v => v & 0xff;
export const i8 = v => (v << 24) >> 24;
export const u16 = v => v & 0xffff;
export const i16 = v => (v << 16) >> 16;
export const u32 = v => v >>> 0;
export const i32 = v => v | 0;
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Arduino map(): long maths, C division truncates toward zero. */
export function amap(x, inMin, inMax, outMin, outMax) {
  if (inMax === inMin) return outMin;
  return Math.trunc(((x - inMin) * (outMax - outMin)) / (inMax - inMin)) + outMin;
}

// ---------- board ----------
export const boardOf = ctx => ctx.board || ctx.hal.board || {};
export const isAVR = ctx => boardOf(ctx).core === 'avr';
/** `float` is always 32-bit; `double` is 32-bit on AVR too. */
export const f32 = Math.fround;
export const doubleOf = ctx => (boardOf(ctx).doubleBits === 32 ? Math.fround : x => x);

// ---------- virtual time ----------
export const nowUs = ctx => ctx.hal.now();
export const micros = ctx => Math.floor(ctx.hal.now()) >>> 0;
export const millis = ctx => Math.floor(ctx.hal.now() / 1000) >>> 0;
/** Busy-wait inside a call (delayMicroseconds, bit-banging): the clock moves, nothing else runs. */
export function advance(ctx, us) { if (us > 0) ctx.hal.advance(us); }
/** CPU time of library code, given as microseconds on a 16 MHz AVR and scaled to the board's clock. */
export function cpu(ctx, usAt16MHz) { advance(ctx, (usAt16MHz * 16) / (boardOf(ctx).cpuMHz || 16)); }
/** delay(): a generator that lets simulated time pass (other devices keep running). */
export function* sleep(ctx, us) { if (us > 0) yield* (ctx.rt || ctx.hal.rt).sleep(us); }

// ---------- values coming from compiled code ----------
const isRef = x => x != null && typeof x === 'object' && typeof x.get === 'function' && typeof x.set === 'function' && x.get.length === 0;
/** `&obj` / reference arguments arrive as ref objects `{ get(), set(v) }`; objects arrive as themselves. */
export const deref = x => (isRef(x) ? x.get() : x);
/** Write an out-parameter (`int16_t &ax`). */
export function out(ref, v) { if (ref && typeof ref.set === 'function') ref.set(v); }
/** Element i of a C array (JS array, typed array, or an object with get(i)/set(i, v)). */
export function at(a, i) {
  if (a == null) return 0;
  if (Array.isArray(a) || ArrayBuffer.isView(a) || typeof a === 'string') return typeof a === 'string' ? a.charCodeAt(i) || 0 : a[i];
  return typeof a.get === 'function' ? a.get(i) : a[i];
}
export function put(a, i, v) {
  if (a == null) return;
  if (Array.isArray(a) || ArrayBuffer.isView(a)) a[i] = v;
  else if (typeof a.set === 'function' && a.set.length >= 2) a.set(i, v);
  else a[i] = v;
}
export const lengthOf = a => (a == null ? 0 : typeof a.length === 'number' ? a.length : 0);
/** Character code from a number, a one-character string or a char. */
export const chr = c => (typeof c === 'string' ? c.charCodeAt(0) || 0 : Number(c) & 0xff);
/** JS string from a string, a char array (stops at '\0') or a String object. */
export function cstr(x) {
  if (x == null) return '';
  if (typeof x === 'string') return x;
  if (Array.isArray(x) || ArrayBuffer.isView(x)) {
    let s = '';
    for (const c of x) { const code = chr(c); if (!code) break; s += String.fromCharCode(code); }
    return s;
  }
  return String(x);
}
/** Bytes of a string as the board would send them (Latin-1, one byte per char). */
export const bytesOf = s => Array.from(cstr(s), ch => ch.charCodeAt(0) & 0xff);

/** Call a function from the user's sketch (callbacks). Generator results are run to completion. */
export function callUser(fn, ...args) {
  if (typeof fn !== 'function') return undefined;
  const r = fn(...args);
  if (r && typeof r.next === 'function' && typeof r[Symbol.iterator] === 'function') {
    let step = r.next();
    while (!step.done) step = r.next();
    return step.value;
  }
  return r;
}

// ---------- per-board shared state (survives library objects being re-created) ----------
const perHalState = new WeakMap();
export function shared(ctx, key, init) {
  let m = perHalState.get(ctx.hal);
  if (!m) perHalState.set(ctx.hal, (m = {}));
  if (!(key in m)) m[key] = init();
  return m[key];
}

// ---------- base class ----------
/** Base of every library object: keeps ctx, and prints each beginner hint only once. */
export class Lib {
  constructor(ctx) {
    this._ctx = ctx;
    this._hal = ctx.hal;
    this._said = new Set();
  }
  _hint(msg, level = 'warn') {
    if (this._said.has(msg)) return;
    this._said.add(msg);
    this._hal.log(level, msg);
  }
}

const GeneratorFunction = Object.getPrototypeOf(function* () {}).constructor;
/**
 * Class entry for LIBS (CONTRACTS §5): `create(ctx, args)` builds `new Impl(ctx, ...args)`.
 * `methods` maps every public method to its C return type. `blocking` lists the generator methods
 * (they let simulated time pass; the compiler must `yield*` into them). `fields` (optional) lists
 * public data members with their C types. `statics` holds Class::CONST values and Class::method
 * entries shaped `{ ret, fn(ctx, ...args) }`.
 */
export function def(Impl, methods, extra = {}) {
  const blocking = Object.keys(methods).filter(m => Impl.prototype[m] instanceof GeneratorFunction);
  return { create: (ctx, args = []) => new Impl(ctx, ...args), methods, blocking, impl: Impl, ...extra };
}
/** A library-level function entry: `{ ret, fn(ctx, ...args) }`. */
export const fn = (ret, f) => ({ ret, fn: f });
