// Helpers shared by the wireless libraries (wifi.js, web.js, bluetooth.js, ble.js, espnow.js): the board's radios
// (ctx.hal.net, a RadioPort of sim/net — null under a bare test HAL), calling back into the sketch, IPAddress and bytes.
//
// Calling the sketch back. A callback arrives as
//   - a function: a function pointer or a lambda (a plain function, or a generator function the library drives), or
//   - an object: an instance of a sketch class deriving from a library callback class (BLEServerCallbacks …); the
//     library calls its override as obj[name](...args) (this = obj); an override may be a generator.
// Callbacks of asynchronous events (async web requests, BLE writes, ESP‑NOW frames, Wi‑Fi events) run between two
// statements of the sketch like a task of the real core (rt.callback), so delay() inside them lets time pass;
// callbacks of polled libraries (WebServer.handleClient(), webSocket.loop()) run inside that call.
import { Lib, at, cstr, micros } from './util.js';

export const portOf = ctx => ctx.hal?.net || null;

const isIter = r => r != null && typeof r.next === 'function' && typeof r[Symbol.iterator] === 'function';

function target(t, name) {
  if (t == null) return null;
  if (typeof t === 'function') return { f: t, self: undefined };
  if (typeof t !== 'object') return null;
  if (name && typeof t[name] === 'function') return { f: t[name], self: t };
  const vt = t.$vt || t.constructor?.$vt;
  if (name && vt && typeof vt[name] === 'function') return { f: vt[name], self: undefined, first: t };
  return null;
}
/** Does the callback (function or object) provide `name`? */
export const hasUser = (t, name) => !!target(t, name);

/** Run a sketch callback inside a library generator: `yield* runUser(fn, null, args)`. */
export function* runUser(t, name, args = []) {
  const u = target(t, name);
  if (!u) return undefined;
  const r = u.first !== undefined ? u.f.call(u.self, u.first, ...args) : u.f.apply(u.self, args);
  if (isIter(r)) return yield* r;
  return r;
}
/** Run a sketch callback right now, start to end (no time passes). */
export function callNow(t, name, args = []) {
  const g = runUser(t, name, args);
  let x = g.next();
  while (!x.done) x = g.next();
  return x.value;
}
/** Queue a sketch callback to run between two statements of the sketch (only while the program runs). */
export function queueUser(ctx, t, name, args = [], then = null) {
  if (!hasUser(t, name) && !then) return false;
  const fn = function* userCallback() { const r = yield* runUser(t, name, args); if (then) then(r); return r; };
  const port = portOf(ctx);
  if (port) return port.call(fn);
  const rt = ctx.rt || ctx.hal?.rt;
  if (rt?.callback) { rt.callback(fn); return true; }
  callNow(t, name, args);
  then?.();
  return true;
}

// ---------- bytes from sketch values ----------
/** Bytes of (data, len): a typed array / array / byte view, or a string (Latin‑1, like the C string's bytes). */
export function bytesArg(data, len) {
  if (data == null) return new Uint8Array(0);
  if (typeof data === 'number' && len === undefined) return Uint8Array.of(data & 0xff);
  if (typeof data === 'string') { const s = len === undefined ? data : data.slice(0, len); return Uint8Array.from(s, c => c.charCodeAt(0) & 0xff); }
  if (typeof data.get === 'function' && typeof data.set === 'function' && data.get.length === 0 && !ArrayBuffer.isView(data)) {
    const v = data.get();
    return typeof v === 'number' || typeof v === 'boolean' ? scalarBytes(Number(v), len) : bytesArg(v, len);
  }
  const n = len === undefined ? (typeof data.length === 'number' ? data.length : 0) : Math.max(0, Math.trunc(len));
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Number(at(data, i)) & 0xff;
  return out;
}
// the memory of one variable given by address (&value, len): little-endian like the ESP32, a float as IEEE bytes
function scalarBytes(v, len = 1) {
  const n = Math.max(0, Math.trunc(len));
  const out = new Uint8Array(n);
  if (!Number.isInteger(v) && (n === 4 || n === 8)) {
    const dv = new DataView(out.buffer);
    if (n === 4) dv.setFloat32(0, v, true); else dv.setFloat64(0, v, true);
    return out;
  }
  let x = BigInt.asUintN(64, BigInt(Math.trunc(v)));
  for (let i = 0; i < Math.min(n, 8); i++) { out[i] = Number(x & 0xffn); x >>= 8n; }
  return out;
}
export const text = b => { let s = ''; for (const x of b || []) s += String.fromCharCode(x & 0xff); return s; };
/** A received buffer for the sketch: the bytes plus a trailing 0, so (char*)data reads as text. */
export function sketchBuf(bytes) {
  const out = new Uint8Array(bytes.length + 1);
  out.set(bytes);
  return out;
}
/** MAC address argument (uint8_t[6] or "AA:BB:…") → 6 bytes, or null. */
export function macArg(x) {
  if (x == null || x === 0) return null;
  if (typeof x === 'string') {
    const p = x.split(/[:-]/).map(h => parseInt(h, 16));
    return p.length === 6 && p.every(v => v >= 0 && v <= 255) ? Uint8Array.from(p) : null;
  }
  return bytesArg(x, 6);
}
export const macText = b => Array.from(b || [], v => (v & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(':');

// ---------- IPAddress ----------
export class IPAddress {
  constructor(_ctx, a = 0, b, c, d) {
    this[0] = 0; this[1] = 0; this[2] = 0; this[3] = 0;
    if (a instanceof IPAddress) { for (let i = 0; i < 4; i++) this[i] = a[i]; return; }
    if (typeof a === 'string') { this.fromString(a); return; }
    const bytes = b === undefined ? [a & 0xff, (a >>> 8) & 0xff, (a >>> 16) & 0xff, (a >>> 24) & 0xff] : [a, b, c, d];
    bytes.forEach((v, i) => { this[i] = Number(v) & 0xff; });
  }
  toString() { return `${this[0]}.${this[1]}.${this[2]}.${this[3]}`; }
  fromString(s) {
    const p = cstr(s).trim().split('.');
    if (p.length !== 4 || p.some(x => !/^\d{1,3}$/.test(x) || +x > 255)) return false;
    p.forEach((v, i) => { this[i] = +v; });
    return true;
  }
  isSet() { return !!(this[0] | this[1] | this[2] | this[3]); }
  get valid() { return this.isSet(); }
  valueOf() { return (this[0] | (this[1] << 8) | (this[2] << 16) | (this[3] << 24)) >>> 0; }
  clone() { return new IPAddress(null, this); }
}
export const IP_METHODS = { toString: 'String', fromString: 'bool', isSet: 'bool', clone: 'IPAddress' };
export const ipOf = s => new IPAddress(null, String(s || '0.0.0.0'));
/** IPAddress, "1.2.3.4" or a uint32 → "1.2.3.4" (empty for 0.0.0.0) */
export function ipText(x) {
  if (x == null) return '';
  if (x instanceof IPAddress) return x.isSet() ? x.toString() : '';
  if (typeof x === 'number') { const ip = new IPAddress(null, x); return ip.isSet() ? ip.toString() : ''; }
  if (typeof x === 'object' && typeof x.toString === 'function' && 0 in x) return String(x);
  return cstr(x).trim();
}

/** A library object that only has to remember its ctx and give each hint once. */
export class NetLib extends Lib {
  get _port() { return portOf(this._ctx); }
  get _net() { return this._port?.net || null; }
  // a radio library used on a bench without the simulated radio world (unit tests): say what is missing once
  _noRadio(what) {
    this._hint(`${what} needs the simulated radio world, which is not available here: nothing is sent or received.`, 'info');
  }
}

// a request picked up long after it arrived: loop() polls the server too rarely (said once per server object)
export function slowPoll(lib, arrivedUs, call) {
  if (arrivedUs === undefined || lib._slowSaid) return;
  const ms = Math.round(((micros(lib._ctx) - arrivedUs) >>> 0) / 1000);
  if (ms < 300) return;
  lib._slowSaid = true;
  lib._hint(`The phone waited ${ms} ms for an answer because loop() calls ${call} only that often: a delay() in loop() makes the web page slow. Keep loop() quick and time other jobs with millis() instead of delay().`, 'info');
}
