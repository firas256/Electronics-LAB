// Wire.h (TwoWire) on top of hal.i2c, plus the small I2C device helper the Adafruit-style libraries
// use (the role Adafruit_BusIO plays in the real libraries).
//
// Buffer sizes match the real cores: 32 bytes on AVR (BUFFER_LENGTH), 128 on ESP32/ESP8266/RP2040.
// Bytes written past the buffer are dropped and write() returns 0, exactly like the AVR core.
// endTransmission() codes: 0 ok, 2 address NACK, 3 data NACK, 4 other error (bus not begun, no power).
import { Lib, isAVR, deref, at, bytesOf, cstr } from './util.js';

const runState = new WeakMap();
/** One object per program run (ctx), e.g. the global `Wire`. */
export function perRun(ctx, key, init) {
  let m = runState.get(ctx);
  if (!m) runState.set(ctx, (m = {}));
  if (!(key in m)) m[key] = init();
  return m[key];
}

export class TwoWire extends Lib {
  constructor(ctx, bus = 0) {
    super(ctx);
    this._bus = bus;
    this._max = isAVR(ctx) ? 32 : 128;
    this._sda = undefined;
    this._scl = undefined;
    this._clock = 100000;
    this._begun = false;
    this._tx = null;
    this._txAddr = 0;
    this._rx = [];
    this._rxPos = 0;
  }
  begin(...a) {
    if (a.length === 1) {
      this._hint(`Wire.begin(${a[0]}) starts I2C slave (peripheral) mode, which is not simulated here. Use Wire.begin() to be the I2C controller.`);
      return false;
    }
    if (a.length >= 2 && a[0] >= 0 && a[1] >= 0) { this._sda = a[0]; this._scl = a[1]; }
    this._hal.i2c.begin(this._sda, this._scl, this._bus);
    this._begun = true;
    if (a[2]) this.setClock(a[2]);
    return true;
  }
  end() { this._begun = false; return true; }
  setPins(sda, scl) { this._sda = sda; this._scl = scl; return true; }
  setSDA(pin) { this._sda = pin; return true; }
  setSCL(pin) { this._scl = pin; return true; }
  setClock(hz) { this._clock = hz; this._hal.i2c.setClock(hz, this._bus); }
  getClock() { return this._clock; }
  setWireTimeout() {}
  beginTransmission(addr) { this._txAddr = Number(addr) & 0x7f; this._tx = []; }
  write(data, len) {
    if (!this._tx) return 0;
    let bytes;
    if (typeof data === 'number') bytes = [data & 0xff];
    else if (len !== undefined) bytes = Array.from({ length: len }, (_, i) => at(data, i) & 0xff);
    else bytes = bytesOf(cstr(data));
    let n = 0;
    for (const b of bytes) {
      if (this._tx.length >= this._max) break;
      this._tx.push(b);
      n++;
    }
    return n;
  }
  print(s = '') { return this.write(cstr(s)); }
  println(s = '') { return this.write(cstr(s) + '\r\n'); }
  endTransmission() {
    if (!this._tx) return 4;
    const status = this._write(this._txAddr, this._tx);
    this._tx = null;
    return status;
  }
  requestFrom(addr, qty, ...rest) {
    // AVR also has requestFrom(addr, qty, iaddress, isize, sendStop): the register address is written first.
    if (rest.length >= 2 && rest[1] > 0) {
      const iaddr = [];
      for (let i = Math.min(rest[1], 4) - 1; i >= 0; i--) iaddr.push((rest[0] >> (8 * i)) & 0xff);
      this._write(Number(addr) & 0x7f, iaddr);
    }
    const n = Math.min(Math.max(0, qty | 0), this._max);
    this._rx = n ? this._read(Number(addr) & 0x7f, n) : [];
    this._rxPos = 0;
    return this._rx.length;
  }
  available() { return this._rx.length - this._rxPos; }
  read() { return this._rxPos < this._rx.length ? this._rx[this._rxPos++] : -1; }
  peek() { return this._rxPos < this._rx.length ? this._rx[this._rxPos] : -1; }
  flush() {}
  onReceive() { this._hint('Wire.onReceive() is for I2C slave mode, which is not simulated here.'); }
  onRequest() { this._hint('Wire.onRequest() is for I2C slave mode, which is not simulated here.'); }

  // ---- used by the libraries: one complete transfer each ----
  _write(addr, bytes) {
    const status = this._hal.i2c.write(addr, bytes, this._bus);
    if (status === 4 && !this._begun) {
      this._hint('An I2C device was used before I2C was started. Add Wire.begin(); near the top of setup() (some libraries do not start it for you).');
    }
    return status;
  }
  _read(addr, n) { return this._hal.i2c.read(addr, n, this._bus) || []; }
}

/** The TwoWire a library should use: the one passed in (`&Wire`, `Wire1`) or the global Wire. */
export function getWire(ctx, arg) {
  const w = deref(arg);
  if (w instanceof TwoWire) return w;
  const g = ctx.globals && ctx.globals.Wire;
  if (g instanceof TwoWire) return g;
  return perRun(ctx, 'Wire', () => new TwoWire(ctx, 0));
}

/** Register access in the style of Adafruit_I2CDevice / Adafruit_BusIO_Register. */
export class I2CDevice {
  constructor(wire, addr) { this.wire = wire; this.addr = addr; }
  /** Starts the bus and probes the address with an empty write (like the real begin()). */
  begin(detect = true) { this.wire.begin(); return !detect || this.detected(); }
  detected() { return this.wire._write(this.addr, []) === 0; }
  write(bytes) { return this.wire._write(this.addr, bytes) === 0; }
  read(n) { const r = this.wire._read(this.addr, n); return r.length === n ? r : null; }
  writeThenRead(w, n) { return this.write(w) ? this.read(n) : null; }
  /** Read `n` bytes starting at register `reg`; null on a bus error. */
  readReg(reg, n = 1) { return this.writeThenRead([reg], n); }
  read8(reg) { const r = this.readReg(reg, 1); return r ? r[0] : null; }
  write8(reg, v) { return this.write([reg, v & 0xff]); }
  /** Read-modify-write of a bit field (Adafruit_BusIO_RegisterBits). */
  writeBits(reg, bits, shift, value) {
    const old = this.read8(reg);
    if (old === null) return false;
    const mask = ((1 << bits) - 1) << shift;
    return this.write8(reg, (old & ~mask) | ((value << shift) & mask));
  }
  readBits(reg, bits, shift) {
    const v = this.read8(reg);
    return v === null ? 0 : (v >> shift) & ((1 << bits) - 1);
  }
}
