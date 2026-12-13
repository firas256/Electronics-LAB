// Serial links:
//   SoftwareSerial.h — UART on any two pins through hal.uart({ rx, tx }). Like the AVR library: a
//     64-byte receive buffer (63 usable, newer bytes dropped when full → overflow()), only the
//     listening port receives, and each sent byte blocks the CPU for 10 bit times.
// The radio libraries (Wi‑Fi, web servers, Bluetooth, BLE, ESP‑NOW) live in wifi.js, web.js, bluetooth.js, ble.js
// and espnow.js.
import { def, advance, boardOf, isAVR } from './util.js';
import { StreamLib } from './stream.js';
import { perRun } from './wire.js';

// ---------- SoftwareSerial ----------
// Mega 2560 pins with pin-change interrupts (the only ones SoftwareSerial can receive on)
const MEGA_RX = [10, 11, 12, 13, 14, 15, 50, 51, 52, 53, 62, 63, 64, 65, 66, 67, 68, 69];
const SS_BUFFER = 64;

class SoftwareSerial extends StreamLib {
  constructor(ctx, rx, tx, inverse = false) {
    super(ctx);
    this._rx = rx; this._tx = tx;
    if (inverse) this._hint('Inverted SoftwareSerial logic is not simulated: the port works as normal (idle-high) serial.', 'info');
    this._port = null;
    this._baud = 0;
    this._buf = [];
    this._overflow = false;
    if (boardOf(ctx).type === 'mega' && !MEGA_RX.includes(rx)) {
      this._hint(`On the Mega, SoftwareSerial can only receive on pins 10–15, 50–53 and A8–A15, so nothing will arrive on pin ${rx}. Move RX, or use Serial1/Serial2/Serial3.`);
    }
  }
  begin(baud) {
    this._baud = baud;
    if (isAVR(this._ctx) && baud > 57600) {
      this._hint(`SoftwareSerial at ${baud} baud is unreliable on a 16 MHz board (bytes get corrupted). Use 9600–38400, or a hardware Serial port.`, 'info');
    }
    this._port = this._hal.uart({ rx: this._rx, tx: this._tx });
    this._port.begin(baud, this._rx, this._tx);
    this.listen();
  }
  end() { this.stopListening(); if (this._port) this._port.end(); }
  _active() { return perRun(this._ctx, 'softSerial', () => ({ port: null })); }
  listen() {
    if (!this._port) return false;
    const active = this._active();
    if (active.port === this) return false;
    if (active.port) active.port._pump(); // the old port keeps what it received so far
    active.port = this;
    this._buf = []; // the library empties the buffer when a port starts listening
    this._discardIncoming();
    this._overflow = false;
    return true;
  }
  isListening() { return this._active().port === this; }
  stopListening() {
    const active = this._active();
    if (active.port !== this) return false;
    this._pump();
    active.port = null;
    return true;
  }
  overflow() { this._pump(); const o = this._overflow; this._overflow = false; return o; }
  _discardIncoming() { if (this._port) while (this._port.available() > 0) this._port.read(); }
  /** Moves received bytes into the 64-byte ring buffer; bytes arriving while not listening are lost. */
  _pump() {
    if (!this._port) return;
    if (!this.isListening()) { this._discardIncoming(); return; }
    while (this._port.available() > 0) {
      const b = this._port.read();
      if (this._buf.length < SS_BUFFER - 1) this._buf.push(b);
      else this._overflow = true;
    }
  }
  available() { this._pump(); return this._buf.length; }
  read() { this._pump(); return this._buf.length ? this._buf.shift() : -1; }
  peek() { this._pump(); return this._buf.length ? this._buf[0] : -1; }
  flush() {}
  _put(byte) {
    if (!this._port) {
      this._hint('SoftwareSerial was used before begin(). Add mySerial.begin(9600); to setup().');
      return 0;
    }
    this._port.write(byte & 0xff);
    advance(this._ctx, 10e6 / this._baud); // start + 8 data + stop bits, interrupts off
    return 1;
  }
}

const SERIAL_METHODS = {
  begin: 'void', end: 'void', available: 'int', read: 'int', peek: 'int', flush: 'void', write: 'size_t', print: 'size_t',
  println: 'size_t', setTimeout: 'void', getTimeout: 'unsigned long', readString: 'String', readStringUntil: 'String',
  readBytes: 'size_t', readBytesUntil: 'size_t', parseInt: 'long', parseFloat: 'float', find: 'bool',
};

export const COMMS_LIBS = {
  'SoftwareSerial.h': {
    classes: {
      SoftwareSerial: def(SoftwareSerial, { ...SERIAL_METHODS, listen: 'bool', isListening: 'bool', stopListening: 'bool', overflow: 'bool' }),
    },
    doc: 'Extra serial port on any two pins: SoftwareSerial bt(10, 11); // RX, TX  then bt.begin(9600); bt.read(); bt.print("hi");',
  },
};
