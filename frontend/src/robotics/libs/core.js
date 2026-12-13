// Core-ish headers: Arduino.h, Wire.h, SPI.h (stub), EEPROM.h, I2Cdev.h, Adafruit_Sensor.h (its class: unified.js).
import { Lib, def, boardOf, advance, deref, out, shared, at, lengthOf } from './util.js';
import { TwoWire, perRun } from './wire.js';
import { Adafruit_Sensor, SENSOR_METHODS } from './unified.js';

const WIRE_METHODS = {
  begin: 'bool', end: 'bool', setPins: 'bool', setSDA: 'bool', setSCL: 'bool', setClock: 'void', getClock: 'uint32_t',
  setWireTimeout: 'void', beginTransmission: 'void', write: 'size_t', print: 'size_t', println: 'size_t',
  endTransmission: 'uint8_t', requestFrom: 'uint8_t', available: 'int', read: 'int', peek: 'int', flush: 'void',
  onReceive: 'void', onRequest: 'void',
};

// ---------- SPI (stub) ----------
// No SPI device is modelled in this lab, so transfers read 0xFF, as if nothing answered on MISO.
const SPI_NOTE = 'SPI devices are not simulated in this lab: SPI.transfer() reads 0xFF as if nothing answered. Use the I2C or two-wire versions of modules here.';
class SPIClass extends Lib {
  begin() { this._hint(SPI_NOTE, 'info'); }
  end() {}
  beginTransaction() {}
  endTransaction() {}
  setBitOrder() {}
  setDataMode() {}
  setClockDivider() {}
  setFrequency() {}
  usingInterrupt() {}
  transfer(data, len) {
    this._hint(SPI_NOTE, 'info');
    if (typeof data === 'number') return 0xff;
    // transfer(buffer, size): the buffer is overwritten with what came back
    const n = len ?? lengthOf(data);
    const a = deref(data);
    if (Array.isArray(a) || ArrayBuffer.isView(a)) for (let i = 0; i < n; i++) a[i] = 0xff;
    return 0;
  }
  transfer16() { this._hint(SPI_NOTE, 'info'); return 0xffff; }
}
class SPISettings extends Lib {
  constructor(ctx, clock = 4000000, bitOrder = 1, dataMode = 0) {
    super(ctx);
    this.clock = clock; this.bitOrder = bitOrder; this.dataMode = dataMode;
  }
}

// ---------- EEPROM ----------
// AVR: real EEPROM (1 KB on the ATmega328P, 4 KB on the ATmega2560), ~3.3 ms per written byte,
// erased cells read 0xFF. ESP32/ESP8266/RP2040: emulated in flash — begin(size) copies the stored
// bytes to RAM, commit() writes them back; without commit() changes are lost at reset.
// The bytes survive resets of the board (kept in hal.nvm if the HAL provides one, else per HAL).
const C_SIZES = { bool: 1, boolean: 1, char: 1, byte: 1, uint8_t: 1, int8_t: 1, 'unsigned char': 1, short: 2, int16_t: 2, uint16_t: 2, word: 2,
  long: 4, 'unsigned long': 4, int32_t: 4, uint32_t: 4, float: 4, 'long long': 8, int64_t: 8, uint64_t: 8, 'unsigned long long': 8 };
const SIGNED = new Set(['char', 'int8_t', 'short', 'int16_t', 'int', 'long', 'int32_t', 'long long', 'int64_t']);

class EEPROMClass extends Lib {
  constructor(ctx) {
    super(ctx);
    const b = boardOf(ctx);
    this._avr = b.core === 'avr';
    this._avrSize = b.type === 'mega' ? 4096 : 1024;
    this._nvm = ctx.hal.nvm instanceof Uint8Array ? ctx.hal.nvm : shared(ctx, 'eeprom', () => new Uint8Array(4096).fill(0xff));
    this._ram = null; // flash emulation buffer (non-AVR) after begin()
  }
  _type(t) {
    const b = boardOf(this._ctx);
    if (t === 'int' || t === 'unsigned' || t === 'unsigned int') return b.intBits === 16 ? 2 : 4;
    if (t === 'double') return b.doubleBits === 32 ? 4 : 8;
    return C_SIZES[t] || 0;
  }
  _cell() {
    if (this._avr) return this._nvm.subarray(0, this._avrSize);
    if (!this._ram) {
      this._hint('Call EEPROM.begin(size) in setup() before using EEPROM on this board (for example EEPROM.begin(512)), then EEPROM.commit() to save.');
      return null;
    }
    return this._ram;
  }
  begin(size) {
    if (this._avr) return true;
    const n = Math.max(0, Math.min(size | 0, 4096));
    if (!n) return false;
    this._ram = this._nvm.slice(0, n);
    return true;
  }
  length() { return this._avr ? this._avrSize : this._ram ? this._ram.length : 0; }
  read(addr) {
    const m = this._cell();
    return m && addr >= 0 && addr < m.length ? m[addr] : 0;
  }
  write(addr, value) {
    const m = this._cell();
    if (!m || addr < 0 || addr >= m.length) return;
    m[addr] = value & 0xff;
    if (this._avr) advance(this._ctx, 3300);
  }
  update(addr, value) { if (this.read(addr) !== (value & 0xff)) this.write(addr, value); }
  commit() {
    if (this._avr) return true;
    if (!this._ram) return false;
    this._nvm.set(this._ram, 0);
    advance(this._ctx, 20000 + this._ram.length * 10); // erase + program one flash sector
    return true;
  }
  end() { if (!this._avr && this._ram) { this.commit(); this._ram = null; } }
  /** EEPROM.put(addr, value): stores the value's bytes (little-endian), writing only changed cells. */
  put(addr, value) {
    addr = Number(deref(addr)); // a variable address arrives as a ref, like every variable passed to put/get
    const bytes = this._encode(value);
    bytes.forEach((b, i) => this.update(addr + i, b));
    return deref(value);
  }
  /** EEPROM.get(addr, var): fills the variable from its bytes. */
  get(addr, ref) {
    addr = Number(deref(addr));
    const cur = deref(ref);
    // structs (and arrays of structs) from the compiler know their exact bytes: padding and field types of the board
    if (cur && typeof cur.$load === 'function') {
      const n = cur.$bytes().length;
      const bytes = new Uint8Array(n);
      for (let i = 0; i < n; i++) bytes[i] = this.read(addr + i);
      return cur.$load(bytes);
    }
    const v = this._decode(addr, cur, ref && ref.type).value;
    if (ref && typeof ref.set === 'function' && typeof cur !== 'object') out(ref, v);
    return v;
  }
  // Values carry no C type in JS: refs from the compiler may name it in `ref.type`; otherwise whole
  // numbers are stored as `int` and other numbers as `float`.
  _guess(v, type) {
    if (type && this._type(type)) return type;
    if (typeof v === 'boolean') return 'bool';
    return Number.isInteger(v) ? 'int' : 'float';
  }
  _encode(v, type) {
    if (v && typeof v.$bytes === 'function') return Array.from(v.$bytes());
    if (v && typeof v === 'object' && typeof v.get === 'function' && typeof v.set === 'function') return this._encode(v.get(), v.type);
    if (typeof v === 'string') return [...Array.from(v, c => c.charCodeAt(0) & 0xff), 0];
    if (Array.isArray(v) || ArrayBuffer.isView(v)) return Array.from(v).flatMap(x => this._encode(x, type));
    if (v && typeof v === 'object') return Object.keys(v).filter(k => !k.startsWith('_')).flatMap(k => this._encode(v[k]));
    const t = this._guess(v, type), n = this._type(t);
    const dv = new DataView(new ArrayBuffer(8));
    if (t === 'float' || (t === 'double' && n === 4)) dv.setFloat32(0, v, true);
    else if (t === 'double') dv.setFloat64(0, v, true);
    else if (n === 8) dv.setBigInt64(0, BigInt(Math.trunc(v)), true);
    else dv.setInt32(0, Math.trunc(Number(v)) | 0, true);
    return Array.from(new Uint8Array(dv.buffer, 0, n));
  }
  _decode(addr, like, type) {
    if (typeof like === 'string') {
      let s = '', i = 0;
      for (let c = this.read(addr); c && i < 256; c = this.read(addr + ++i)) s += String.fromCharCode(c);
      return { value: s, size: i + 1 };
    }
    if (Array.isArray(like) || ArrayBuffer.isView(like)) {
      let size = 0;
      for (let i = 0; i < like.length; i++) { const r = this._decode(addr + size, at(like, i), type); like[i] = r.value; size += r.size; }
      return { value: like, size };
    }
    if (like && typeof like.$load === 'function') {
      const size = like.$bytes().length, bytes = new Uint8Array(size);
      for (let i = 0; i < size; i++) bytes[i] = this.read(addr + i);
      return { value: like.$load(bytes), size };
    }
    if (like && typeof like === 'object') {
      let size = 0;
      for (const k of Object.keys(like).filter(k => !k.startsWith('_'))) { const r = this._decode(addr + size, like[k]); like[k] = r.value; size += r.size; }
      return { value: like, size };
    }
    const t = this._guess(like ?? 0, type), n = this._type(t);
    const dv = new DataView(new ArrayBuffer(8));
    for (let i = 0; i < n; i++) dv.setUint8(i, this.read(addr + i));
    let value;
    if (t === 'float' || (t === 'double' && n === 4)) value = dv.getFloat32(0, true);
    else if (t === 'double') value = dv.getFloat64(0, true);
    else if (t === 'bool' || t === 'boolean') value = dv.getUint8(0) !== 0;
    else if (n === 8) value = Number(SIGNED.has(t) ? dv.getBigInt64(0, true) : dv.getBigUint64(0, true));
    else if (n === 4) value = SIGNED.has(t) ? dv.getInt32(0, true) : dv.getUint32(0, true);
    else if (n === 2) value = SIGNED.has(t) ? dv.getInt16(0, true) : dv.getUint16(0, true);
    else value = SIGNED.has(t) ? dv.getInt8(0) : dv.getUint8(0);
    return { value, size: n };
  }
}

export const CORE_LIBS = {
  'Arduino.h': { doc: 'The Arduino core. Included automatically, so this line changes nothing.' },
  'Wire.h': {
    classes: { TwoWire: def(TwoWire, WIRE_METHODS) },
    globals: {
      Wire: { cls: 'TwoWire', create: ctx => perRun(ctx, 'Wire', () => new TwoWire(ctx, 0)) },
      Wire1: { cls: 'TwoWire', create: ctx => perRun(ctx, 'Wire1', () => new TwoWire(ctx, 1)), boards: ['esp32', 'esp32c3', 'rp2040', 'pico'] },
    },
    constants: { BUFFER_LENGTH: 32, I2C_BUFFER_LENGTH: 128 },
    doc: 'I2C bus (SDA/SCL) as the controller: Wire.begin(), beginTransmission(), write(), endTransmission(), requestFrom(), read().',
  },
  'SPI.h': {
    classes: {
      SPIClass: def(SPIClass, { begin: 'void', end: 'void', beginTransaction: 'void', endTransaction: 'void', setBitOrder: 'void', setDataMode: 'void',
        setClockDivider: 'void', setFrequency: 'void', usingInterrupt: 'void', transfer: 'uint8_t', transfer16: 'uint16_t' }),
      SPISettings: def(SPISettings, {}),
    },
    globals: { SPI: { cls: 'SPIClass', create: ctx => perRun(ctx, 'SPI', () => new SPIClass(ctx)) } },
    constants: {
      SPI_MODE0: 0x00, SPI_MODE1: 0x04, SPI_MODE2: 0x08, SPI_MODE3: 0x0c,
      SPI_CLOCK_DIV4: 0x00, SPI_CLOCK_DIV16: 0x01, SPI_CLOCK_DIV64: 0x02, SPI_CLOCK_DIV128: 0x03,
      SPI_CLOCK_DIV2: 0x04, SPI_CLOCK_DIV8: 0x05, SPI_CLOCK_DIV32: 0x06,
    },
    doc: 'SPI bus. Present so sketches compile, but SPI devices are not simulated here (transfers read 0xFF).',
  },
  'EEPROM.h': {
    classes: {
      EEPROMClass: def(EEPROMClass, { begin: 'bool', length: 'uint16_t', read: 'uint8_t', write: 'void', update: 'void', commit: 'bool', end: 'void', put: 'auto', get: 'auto' }),
    },
    globals: { EEPROM: { cls: 'EEPROMClass', create: ctx => perRun(ctx, 'EEPROM', () => new EEPROMClass(ctx)) } },
    doc: 'Memory that keeps its bytes when the power is off. AVR: 1 KB (Mega 4 KB). ESP32/ESP8266/Pico: EEPROM.begin(size) first, EEPROM.commit() to save.',
  },
  'I2Cdev.h': {
    constants: { I2CDEV_IMPLEMENTATION: 1, I2CDEV_ARDUINO_WIRE: 1, I2CDEV_BUILTIN_FASTWIRE: 2, I2CDEV_DEFAULT_READ_TIMEOUT: 1000 },
    requires: ['Wire.h'],
    doc: 'Helper used by the i2cdevlib sensor libraries such as MPU6050.h.',
  },
  'Adafruit_Sensor.h': {
    classes: { Adafruit_Sensor: def(Adafruit_Sensor, SENSOR_METHODS) },
    types: {
      sensors_event_t: () => ({
        version: 0, sensor_id: 0, type: 0, timestamp: 0,
        acceleration: { x: 0, y: 0, z: 0 }, gyro: { x: 0, y: 0, z: 0 }, magnetic: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0 },
        temperature: 0, distance: 0, light: 0, pressure: 0, relative_humidity: 0, current: 0, voltage: 0,
      }),
      sensor_t: () => ({ name: '', version: 0, sensor_id: 0, type: 0, max_value: 0, min_value: 0, resolution: 0, min_delay: 0 }),
    },
    constants: {
      SENSORS_GRAVITY_EARTH: 9.80665, SENSORS_GRAVITY_STANDARD: 9.80665, SENSORS_GRAVITY_MOON: 1.6, SENSORS_GRAVITY_SUN: 275.0,
      SENSORS_DPS_TO_RADS: 0.017453293, SENSORS_RADS_TO_DPS: 57.29577793, SENSORS_PRESSURE_SEALEVELHPA: 1013.25,
      SENSOR_TYPE_ACCELEROMETER: 1, SENSOR_TYPE_MAGNETIC_FIELD: 2, SENSOR_TYPE_ORIENTATION: 3, SENSOR_TYPE_GYROSCOPE: 4,
      SENSOR_TYPE_LIGHT: 5, SENSOR_TYPE_PRESSURE: 6, SENSOR_TYPE_PROXIMITY: 8, SENSOR_TYPE_RELATIVE_HUMIDITY: 12,
      SENSOR_TYPE_AMBIENT_TEMPERATURE: 13, SENSOR_TYPE_VOLTAGE: 15, SENSOR_TYPE_CURRENT: 16,
    },
    doc: 'Common sensor event types (sensors_event_t) used by Adafruit sensor libraries.',
  },
};
