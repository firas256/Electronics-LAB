// R-lang — HardwareSerial / USB serial ports. Bytes go to and come from hal.uart(port).
// Transmit timing is real: a UART sends one byte per 10 bit times (start + 8 data + stop), the core keeps a small
// transmit buffer (64 bytes on AVR, 128 in the ESP32 FIFO) and print() only blocks when that buffer is full —
// so printing a lot at 9600 baud really slows loop() down. Native USB ports (ESP32-C3, RP2040) have no baud limit.
// Reading follows Arduino's Stream class: parseInt/parseFloat/readString… wait up to setTimeout() ms (1000 by default).

export class SerialPort {
  constructor(R, index, info) {
    this.R = R;
    this.index = index;
    this.name = info.name;
    const core = R.board.core;
    this.native = index === 0 && (core === 'esp32c3' || core === 'rp2040');
    this.bufSize = info.buf ? Math.min(info.buf, R.avr ? 64 : 128) : R.avr ? 64 : 128;
    this.baud = 0;
    this.timeout = 1000;
    this.txFree = 0;          // virtual µs when the transmitter will have sent everything queued so far
    this.u = null;
    this.warned = false;
    this.halTimed = false;    // the HAL's UART charges its own buffer waits (rt.advance): then this port only keeps count
  }
  uart() { return this.u || (this.u = this.R.hal.uart(this.index)); }
  get byteUs() { return this.native ? 1 : 1e7 / (this.baud || 9600); }
  get ready() { return this.baud > 0 || this.native; }

  // ---- plain methods (used by libraries that are handed a Serial object, e.g. a player.begin(Serial1)) ----
  begin(baud = 9600, config, rx, tx) {
    this.baud = baud || 9600;
    this.uart().begin(this.baud, rx, tx);
    this.txFree = this.R.S.t;
  }
  end() { if (this.baud) this.uart().end(); this.baud = 0; }
  available() { return this.ready ? this.uart().available() : 0; }
  read() { return this.ready ? this.uart().read() : -1; }
  peek() { return this.ready ? this.uart().peek() : -1; }
  availableForWrite() { return Math.max(0, this.bufSize - Math.ceil(Math.max(0, this.txFree - this.R.S.t) / this.byteUs)); }
  setTimeout(ms) { this.timeout = ms; }
  getTimeout() { return this.timeout; }
  baudRate() { return this.baud; }
  updateBaudRate(b) { if (this.baud) this.begin(b); }
  setRxBufferSize() {}
  setTxBufferSize(n) { if (n > 0) this.bufSize = n; }
  flush() {}
  write(x) {
    const s = typeof x === 'number' ? String.fromCharCode(x & 255) : String(x);
    this.send(s);
    return s.length;
  }
  print(s = '') { return this.write(String(s)); }
  println(s = '') { return this.write(String(s) + '\r\n'); }

  // queue bytes for transmission; returns µs the caller must wait for buffer space
  send(s) {
    const S = this.R.S;
    if (!this.ready) {
      if (!this.warned) {
        this.warned = true;
        this.R.warn(`${this.name}.print() was called before ${this.name}.begin(): nothing is sent. Add ${this.name}.begin(9600); at the start of setup().`);
      }
      return 0;
    }
    const u = this.uart(), bt = this.byteUs;
    let wait = 0;
    for (let i = 0; i < s.length; i++) {
      const now = S.t + wait;
      const queued = (this.txFree - now) / bt;
      if (queued > this.bufSize && !this.halTimed) wait += (queued - this.bufSize) * bt;
      this.txFree = Math.max(S.t + wait, this.txFree) + bt;
      const t0 = S.t;
      u.write(s.charCodeAt(i));
      if (S.t !== t0) { this.halTimed = true; wait = 0; }
    }
    return wait;
  }

  // ---- generator versions used by compiled sketches (they can block and let virtual time pass) ----
  *$print(s) {
    const R = this.R;
    R.S.t += (R.avr ? 4 + 3 * s.length : 0.5 + 0.1 * s.length);
    const wait = this.send(s);
    if (wait > 0) yield* R.sleep(wait);
    return s.length;
  }
  *$flush() {
    const w = this.txFree - this.R.S.t;
    if (w > 0) yield* this.R.sleep(w);
  }
  *$timed(peek) {
    const R = this.R, S = R.S;
    const end = S.t + this.timeout * 1000;
    for (;;) {
      const c = peek ? this.peek() : this.read();
      if (c >= 0) return c;
      if (S.t >= end) return -1;
      yield* R.sleep(Math.min(1000, end - S.t));
    }
  }
  // Stream::peekNextDigit with SKIP_ALL
  *$nextDigit(decimal) {
    for (;;) {
      const c = yield* this.$timed(true);
      if (c < 0 || c === 45 || (c >= 48 && c <= 57) || (decimal && c === 46)) return c;
      this.read();
    }
  }
  *$parseInt() {
    let c = yield* this.$nextDigit(false);
    if (c < 0) return 0;
    let neg = false, v = 0;
    do {
      if (c === 45) neg = true;
      else if (c >= 48 && c <= 57) v = (Math.imul(v, 10) + c - 48) | 0;
      this.read();
      c = yield* this.$timed(true);
    } while (c >= 48 && c <= 57);
    return neg ? -v | 0 : v;
  }
  *$parseFloat() {
    let c = yield* this.$nextDigit(true);
    if (c < 0) return 0;
    let neg = false, frac = false, v = 0, f = 1;
    do {
      if (c === 45) neg = true;
      else if (c === 46) frac = true;
      else if (c >= 48 && c <= 57) {
        if (frac) { f *= 0.1; v += f * (c - 48); } else v = v * 10 + c - 48;
      }
      this.read();
      c = yield* this.$timed(true);
    } while ((c >= 48 && c <= 57) || (c === 46 && !frac));
    return Math.fround(neg ? -v : v);
  }
  // readString() is readStringUntil(-1): it always waits the full timeout after the last character
  *$readStringUntil(term) {
    let s = '';
    for (;;) {
      const c = yield* this.$timed(false);
      if (c < 0 || c === term) return s;
      s += String.fromCharCode(c);
    }
  }
  *$readBytes(term, buf, n) {
    let k = 0;
    while (k < n) {
      const c = yield* this.$timed(false);
      if (c < 0 || c === term) break;
      buf.s(k++, c);
    }
    return k;
  }
  *$find(target, stop) {
    let i = 0, j = 0;
    for (;;) {
      const c = yield* this.$timed(false);
      if (c < 0) return 0;
      i = c === target.charCodeAt(i) ? i + 1 : c === target.charCodeAt(0) ? 1 : 0;
      if (i === target.length) return 1;
      if (stop) { j = c === stop.charCodeAt(j) ? j + 1 : 0; if (j === stop.length) return 0; }
    }
  }
}
