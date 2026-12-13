// Arduino Stream/Print behaviour shared by SoftwareSerial and BluetoothSerial. Subclasses provide
// available(), read(), peek() and _put(byte). Reading functions wait up to setTimeout() ms
// (default 1000) of simulated time, so they are generators.
import { Lib, at, bytesOf, cstr, nowUs, sleep, put, chr } from './util.js';

const isDigit = c => c >= 48 && c <= 57;

export class StreamLib extends Lib {
  constructor(ctx) {
    super(ctx);
    this._timeoutMs = 1000;
  }
  // ---- Print ----
  write(data, len) {
    if (typeof data === 'number') return this._put(data & 0xff);
    const bytes = len !== undefined ? Array.from({ length: len }, (_, i) => at(data, i) & 0xff) : bytesOf(data);
    let n = 0;
    for (const b of bytes) n += this._put(b);
    return n;
  }
  print(s = '') { return this.write(cstr(s)); }
  println(s = '') { return this.write(cstr(s) + '\r\n'); }
  // ---- Stream ----
  setTimeout(ms) { this._timeoutMs = ms; }
  getTimeout() { return this._timeoutMs; }
  *_timed(op) {
    const end = nowUs(this._ctx) + this._timeoutMs * 1000;
    for (;;) {
      const c = op === 'peek' ? this.peek() : this.read();
      if (c >= 0) return c;
      if (nowUs(this._ctx) >= end) return -1;
      yield* sleep(this._ctx, 1000);
    }
  }
  *readString() {
    let s = '';
    for (let c = yield* this._timed('read'); c >= 0; c = yield* this._timed('read')) s += String.fromCharCode(c);
    return s;
  }
  *readStringUntil(term) {
    const t = chr(term);
    let s = '';
    for (let c = yield* this._timed('read'); c >= 0 && c !== t; c = yield* this._timed('read')) s += String.fromCharCode(c);
    return s;
  }
  *readBytes(buf, length) {
    let n = 0;
    while (n < length) {
      const c = yield* this._timed('read');
      if (c < 0) break;
      put(buf, n++, c);
    }
    return n;
  }
  *readBytesUntil(term, buf, length) {
    const t = chr(term);
    let n = 0;
    while (n < length) {
      const c = yield* this._timed('read');
      if (c < 0 || c === t) break;
      put(buf, n++, c);
    }
    return n;
  }
  /** Skips everything that cannot start a number, like Stream::peekNextDigit(SKIP_ALL). */
  *_nextDigit(decimal) {
    for (;;) {
      const c = yield* this._timed('peek');
      if (c < 0 || c === 45 || isDigit(c) || (decimal && c === 46)) return c;
      this.read();
    }
  }
  *parseInt() {
    let c = yield* this._nextDigit(false);
    if (c < 0) return 0;
    let neg = false, v = 0;
    do {
      if (c === 45) neg = true;
      else v = (v * 10 + c - 48) | 0;
      this.read();
      c = yield* this._timed('peek');
    } while (isDigit(c));
    return neg ? -v | 0 : v;
  }
  *parseFloat() {
    let c = yield* this._nextDigit(true);
    if (c < 0) return 0;
    let neg = false, frac = false, v = 0, scale = 1;
    do {
      if (c === 45) neg = true;
      else if (c === 46) frac = true;
      else { v = v * 10 + c - 48; if (frac) scale *= 0.1; }
      this.read();
      c = yield* this._timed('peek');
    } while (isDigit(c) || (c === 46 && !frac));
    return Math.fround((neg ? -v : v) * scale);
  }
  *find(target) {
    const want = bytesOf(target);
    if (!want.length) return true;
    let i = 0;
    for (;;) {
      const c = yield* this._timed('read');
      if (c < 0) return false;
      i = c === want[i] ? i + 1 : c === want[0] ? 1 : 0;
      if (i === want.length) return true;
    }
  }
}
