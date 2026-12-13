// 1-Wire bus (OneWire.h 2.3) and DS18B20 thermometers (DallasTemperature.h 3.9).
// Bytes go through hal.protocol('onewire', { dq }, …): { op: 'reset' } → presence, { op: 'write', bytes },
// { op: 'read', n } → bytes. A reset slot takes 960 µs, a byte 8 × 70 µs, with interrupts off.
// DS18B20 commands used: 0xCC Skip ROM, 0x55 Match ROM, 0x33 Read ROM, 0x44 Convert T, 0xBE Read
// Scratchpad, 0x4E Write Scratchpad, 0x48 Copy Scratchpad, 0xB4 Read Power Supply.
// Device search uses the optional { op: 'search' } → [rom, …] answer from the bus model; when the model
// does not offer it, a single device is found with Read ROM (0x33), which is only valid alone on a bus.
// Temperatures: raw = int16 scratchpad × 8, °C = raw / 128, −127 when the sensor does not answer.
import { Lib, def, fn, at, put, deref, advance, millis, sleep, f32, INPUT } from './util.js';

const SLOT_US = 70, RESET_US = 960;

/** Dallas/Maxim CRC-8 (x^8 + x^5 + x^4 + 1, LSB first). */
export function crc8(data, len) {
  let crc = 0;
  for (let i = 0; i < len; i++) {
    let inbyte = at(data, i) & 0xff;
    for (let b = 0; b < 8; b++) {
      const mix = (crc ^ inbyte) & 0x01;
      crc >>= 1;
      if (mix) crc ^= 0x8c;
      inbyte >>= 1;
    }
  }
  return crc;
}
/** CRC-16 as used by 1-Wire devices with 16-bit CRCs (x^16 + x^15 + x^2 + 1). */
function crc16(data, len, crc = 0) {
  const oddparity = [0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0];
  for (let i = 0; i < len; i++) {
    let cdata = at(data, i) & 0xff;
    cdata = (cdata ^ crc) & 0xff;
    crc >>= 8;
    if (oddparity[cdata & 0x0f] ^ oddparity[cdata >> 4]) crc ^= 0xc001;
    cdata <<= 6;
    crc ^= cdata;
    cdata <<= 1;
    crc ^= cdata;
    crc &= 0xffff;
  }
  return crc;
}
const checkCrc16 = (data, len, invertedCrc, crc = 0) => {
  const c = ~crc16(data, len, crc) & 0xffff;
  return (c & 0xff) === at(invertedCrc, 0) && c >> 8 === at(invertedCrc, 1);
};
/** Order in which the real ROM search finds devices: by ROM bits, lowest bit first, 0 branch first. */
const romOrder = (a, b) => {
  for (let i = 0; i < 64; i++) {
    const x = (a[i >> 3] >> (i & 7)) & 1, y = (b[i >> 3] >> (i & 7)) & 1;
    if (x !== y) return x - y;
  }
  return 0;
};

class OneWire extends Lib {
  constructor(ctx, pin = -1) {
    super(ctx);
    this._pin = -1;
    this._found = null;
    this._next = 0;
    this._family = -1;
    if (pin >= 0) this.begin(pin);
  }
  begin(pin) {
    this._pin = pin;
    this._hal.pinMode(pin, INPUT); // released bus: INPUT, the 4.7 kΩ pull-up holds it high
    this.reset_search();
  }
  _bus(payload) { return this._hal.protocol('onewire', { dq: this._pin }, payload); }
  reset() {
    advance(this._ctx, RESET_US);
    return this._bus({ op: 'reset' }) ? 1 : 0;
  }
  write(v, power = 0) {
    advance(this._ctx, 8 * SLOT_US);
    this._bus({ op: 'write', bytes: [v & 0xff], power: !!power });
  }
  write_bytes(buf, count, power = 0) {
    const bytes = Array.from({ length: count }, (_, i) => at(buf, i) & 0xff);
    advance(this._ctx, 8 * SLOT_US * count);
    this._bus({ op: 'write', bytes, power: !!power });
  }
  read() {
    advance(this._ctx, 8 * SLOT_US);
    const r = this._bus({ op: 'read', n: 1 });
    return r && r.length ? r[0] & 0xff : 0xff;
  }
  read_bytes(buf, count) {
    advance(this._ctx, 8 * SLOT_US * count);
    const r = this._bus({ op: 'read', n: count }) || [];
    for (let i = 0; i < count; i++) put(buf, i, (r[i] ?? 0xff) & 0xff);
  }
  /** One read slot. The bus model works in bytes, so this reads one byte and keeps its first bit. */
  read_bit() {
    const r = this._bus({ op: 'read', n: 1 });
    advance(this._ctx, SLOT_US);
    return r && r.length ? r[0] & 1 : 1;
  }
  select(rom) {
    const bytes = [0x55];
    for (let i = 0; i < 8; i++) bytes.push(at(rom, i) & 0xff);
    advance(this._ctx, 8 * SLOT_US * 9);
    this._bus({ op: 'write', bytes });
  }
  skip() { this.write(0xcc); }
  depower() {}
  reset_search() { this._found = null; this._next = 0; this._family = -1; }
  target_search(family) { this.reset_search(); this._family = family & 0xff; }
  _enumerate() {
    if (!this.reset()) return [];
    const list = this._bus({ op: 'search' });
    advance(this._ctx, 64 * 3 * SLOT_US); // the search walks 64 bits, three slots each
    if (Array.isArray(list)) return list.map(r => Array.from(r, b => b & 0xff)).sort(romOrder);
    // no search support in the model: Read ROM, which works for a single device on the bus
    this.reset();
    this.write(0x33);
    const rom = [];
    for (let i = 0; i < 8; i++) rom.push(this.read());
    return rom.every(b => b === 0xff) ? [] : [rom];
  }
  search(newAddr, searchMode = true) {
    if (!searchMode) this._hint('Alarm search (search(addr, false)) is not simulated: it finds every device.', 'info');
    if (this._found === null) {
      this._found = this._enumerate();
      if (this._family >= 0) this._found = this._found.filter(r => r[0] === this._family);
    }
    if (this._next >= this._found.length) { this.reset_search(); return false; }
    const rom = this._found[this._next++];
    for (let i = 0; i < 8; i++) put(newAddr, i, rom[i]);
    return true;
  }
  crc8(addr, len) { return crc8(addr, len); }
  crc16(input, len, crc = 0) { return crc16(input, len, crc); }
  check_crc16(input, len, invertedCrc, crc = 0) { return checkCrc16(input, len, invertedCrc, crc); }
}

// ---------- DallasTemperature ----------
const CMD = { STARTCONVO: 0x44, COPYSCRATCH: 0x48, READSCRATCH: 0xbe, WRITESCRATCH: 0x4e, READPOWERSUPPLY: 0xb4 };
const SP = { TEMP_LSB: 0, TEMP_MSB: 1, HIGH_ALARM: 2, LOW_ALARM: 3, CONFIGURATION: 4, COUNT_REMAIN: 6, COUNT_PER_C: 7, CRC: 8 };
const MODEL = { DS18S20: 0x10, DS18B20: 0x28, DS1822: 0x22, DS1825: 0x3b, DS28EA00: 0x42 };
const RES_CONFIG = { 9: 0x1f, 10: 0x3f, 11: 0x5f, 12: 0x7f };
const DISCONNECTED = { C: -127, F: -196.6, RAW: -7040 };
const conversionMs = bits => (bits === 9 ? 94 : bits === 10 ? 188 : bits === 11 ? 375 : 750);
const rawToC = raw => (raw <= DISCONNECTED.RAW ? DISCONNECTED.C : f32(raw * 0.0078125));
const rawToF = raw => (raw <= DISCONNECTED.RAW ? f32(DISCONNECTED.F) : f32(raw * 0.0140625 + 32));

class DallasTemperature extends Lib {
  constructor(ctx, wire) {
    super(ctx);
    this._wire = deref(wire);
    this._devices = 0;
    this._ds18Count = 0;
    this._parasite = false;
    this._bitResolution = 9;
    this._waitForConversion = true;
    this._checkForConversion = true;
  }
  _ok() {
    if (this._wire instanceof OneWire) return true;
    this._hint('DallasTemperature needs a OneWire bus: OneWire oneWire(PIN); DallasTemperature sensors(&oneWire);', 'error');
    return false;
  }
  begin() {
    if (!this._ok()) return;
    const addr = new Uint8Array(8);
    this._wire.reset_search();
    this._devices = 0;
    this._ds18Count = 0;
    while (this._wire.search(addr)) {
      if (!this.validAddress(addr)) continue;
      this._devices++;
      if (this.validFamily(addr)) {
        this._ds18Count++;
        if (!this._parasite && this.readPowerSupply(addr)) this._parasite = true;
        const b = this.getResolution(addr);
        if (b > this._bitResolution) this._bitResolution = b;
      }
    }
    if (!this._devices) this._noSensor();
  }
  _noSensor() {
    this._hint(`No DS18B20 answered on pin ${this._wire._pin}. Check the wiring and the 4.7 kΩ pull-up resistor between DQ and VCC (without it the bus never works).`);
  }
  getDeviceCount() { return this._devices; }
  getDS18Count() { return this._ds18Count; }
  validAddress(addr) { return crc8(addr, 7) === at(addr, 7); }
  validFamily(addr) { return Object.values(MODEL).includes(at(addr, 0)); }
  getAddress(addr, index) {
    if (!this._ok()) return false;
    let depth = 0;
    this._wire.reset_search();
    while (depth <= index && this._wire.search(addr)) {
      if (depth === index && this.validAddress(addr)) return true;
      depth++;
    }
    return false;
  }
  readScratchPad(addr, sp) {
    const w = this._wire;
    if (!w.reset()) return false;
    w.select(addr);
    w.write(CMD.READSCRATCH);
    for (let i = 0; i < 9; i++) put(sp, i, w.read());
    return w.reset() === 1;
  }
  isConnected(addr, sp = new Uint8Array(9)) {
    if (!this._ok()) return false;
    const ok = this.readScratchPad(addr, sp);
    const allZero = Array.from({ length: 9 }, (_, i) => at(sp, i)).every(b => !b);
    return ok && !allZero && crc8(sp, 8) === at(sp, SP.CRC);
  }
  readPowerSupply(addr) {
    const w = this._wire;
    if (!w.reset()) return false;
    if (addr) w.select(addr); else w.skip();
    w.write(CMD.READPOWERSUPPLY);
    const parasite = w.read_bit() === 0;
    w.reset();
    return parasite;
  }
  *writeScratchPad(addr, sp) {
    const w = this._wire;
    w.reset();
    w.select(addr);
    w.write(CMD.WRITESCRATCH);
    w.write(at(sp, SP.HIGH_ALARM));
    w.write(at(sp, SP.LOW_ALARM));
    if (at(addr, 0) !== MODEL.DS18S20) w.write(at(sp, SP.CONFIGURATION));
    w.reset();
    w.select(addr);
    w.write(CMD.COPYSCRATCH, this._parasite ? 1 : 0);
    yield* sleep(this._ctx, 20000); // EEPROM write: 10 ms max, the library waits 20
    w.reset();
  }
  getResolution(addr) {
    if (addr === undefined) return this._bitResolution;
    if (at(addr, 0) === MODEL.DS18S20) return 12;
    const sp = new Uint8Array(9);
    if (!this.isConnected(addr, sp)) return 0;
    switch (sp[SP.CONFIGURATION]) {
      case 0x7f: return 12;
      case 0x5f: return 11;
      case 0x3f: return 10;
      case 0x1f: return 9;
      default: return 0;
    }
  }
  /** setResolution(bits) for every sensor, or setResolution(addr, bits, skipGlobalCalc = false). */
  *setResolution(...a) {
    if (!this._ok()) return false;
    if (typeof a[0] === 'number') {
      const bits = Math.min(12, Math.max(9, a[0]));
      this._bitResolution = bits;
      const addr = new Uint8Array(8);
      let ok = true;
      for (let i = 0; i < this._devices; i++) if (this.getAddress(addr, i)) ok = (yield* this._setRes(addr, bits)) && ok;
      return ok;
    }
    const [addr, bits0, skipGlobal = false] = a;
    const bits = Math.min(12, Math.max(9, bits0));
    const ok = yield* this._setRes(addr, bits);
    if (ok && !skipGlobal) this._bitResolution = Math.max(this._bitResolution, bits);
    return ok;
  }
  *_setRes(addr, bits) {
    if (at(addr, 0) === MODEL.DS18S20) return true;
    const sp = new Uint8Array(9);
    if (!this.isConnected(addr, sp)) return false;
    if (sp[SP.CONFIGURATION] !== RES_CONFIG[bits]) {
      sp[SP.CONFIGURATION] = RES_CONFIG[bits];
      yield* this.writeScratchPad(addr, sp);
    }
    return true;
  }
  setWaitForConversion(flag) { this._waitForConversion = !!flag; }
  getWaitForConversion() { return this._waitForConversion; }
  setCheckForConversion(flag) { this._checkForConversion = !!flag; }
  getCheckForConversion() { return this._checkForConversion; }
  isParasitePowerMode() { return this._parasite; }
  isConversionComplete() { return this._wire.read_bit() === 1; }
  millisToWaitForConversion(bits = this._bitResolution) { return conversionMs(bits); }
  *_block(bits) {
    const max = conversionMs(bits);
    if (this._checkForConversion && !this._parasite) {
      const start = millis(this._ctx);
      while (!this.isConversionComplete() && ((millis(this._ctx) - start) >>> 0) < max) yield* sleep(this._ctx, 1000);
    } else {
      yield* sleep(this._ctx, max * 1000);
    }
  }
  *requestTemperatures() {
    if (!this._ok()) return;
    this._wire.reset();
    this._wire.skip();
    this._wire.write(CMD.STARTCONVO, this._parasite ? 1 : 0);
    if (this._waitForConversion) yield* this._block(this._bitResolution);
  }
  *requestTemperaturesByAddress(addr) {
    if (!this._ok()) return false;
    const bits = this.getResolution(addr);
    if (!bits) return false;
    this._wire.reset();
    this._wire.select(addr);
    this._wire.write(CMD.STARTCONVO, this._parasite ? 1 : 0);
    if (this._waitForConversion) yield* this._block(bits);
    return true;
  }
  *requestTemperaturesByIndex(index) {
    const addr = new Uint8Array(8);
    if (!this.getAddress(addr, index)) return false;
    return yield* this.requestTemperaturesByAddress(addr);
  }
  /** Raw temperature in 1/128 °C: the 16-bit register × 8 (DS18S20 uses COUNT_REMAIN for extra bits). */
  _calc(addr, sp) {
    const neg = sp[SP.TEMP_MSB] & 0x80 ? 0xfff80000 | 0 : 0;
    let t = ((sp[SP.TEMP_MSB] << 11) | (sp[SP.TEMP_LSB] << 3) | neg) | 0;
    if (at(addr, 0) === MODEL.DS18S20 && sp[SP.COUNT_PER_C] !== 0) {
      t = ((t & 0xfff0) << 3) - 32 + Math.trunc(((sp[SP.COUNT_PER_C] - sp[SP.COUNT_REMAIN]) << 7) / sp[SP.COUNT_PER_C]);
    }
    return t;
  }
  getTemp(addr) {
    if (!this._ok()) return DISCONNECTED.RAW;
    const sp = new Uint8Array(9);
    if (this.isConnected(addr, sp)) return this._calc(addr, sp);
    return DISCONNECTED.RAW;
  }
  getTempC(addr) {
    const raw = this.getTemp(addr);
    if (raw === DISCONNECTED.RAW) this._noSensor();
    return rawToC(raw);
  }
  getTempF(addr) { return rawToF(this.getTemp(addr)); }
  getTempCByIndex(index) {
    if (!this._ok()) return DISCONNECTED.C;
    const addr = new Uint8Array(8);
    if (!this.getAddress(addr, index)) { this._noSensor(); return DISCONNECTED.C; }
    return this.getTempC(addr);
  }
  getTempFByIndex(index) {
    if (!this._ok()) return f32(DISCONNECTED.F);
    const addr = new Uint8Array(8);
    if (!this.getAddress(addr, index)) return f32(DISCONNECTED.F);
    return this.getTempF(addr);
  }
  rawToCelsius(raw) { return rawToC(raw); }
  rawToFahrenheit(raw) { return rawToF(raw); }
  toFahrenheit(c) { return f32(c * 1.8 + 32); }
  toCelsius(f) { return f32((f - 32) * 0.555555556); }
}

export const ONEWIRE_LIBS = {
  'OneWire.h': {
    classes: {
      OneWire: def(OneWire, {
        begin: 'void', reset: 'uint8_t', write: 'void', write_bytes: 'void', read: 'uint8_t', read_bytes: 'void', read_bit: 'uint8_t',
        select: 'void', skip: 'void', depower: 'void', reset_search: 'void', target_search: 'void', search: 'bool',
        crc8: 'uint8_t', crc16: 'uint16_t', check_crc16: 'bool',
      }, {
        statics: {
          crc8: fn('uint8_t', (ctx, addr, len) => crc8(addr, len)),
          crc16: fn('uint16_t', (ctx, input, len, crc = 0) => crc16(input, len, crc)),
          check_crc16: fn('bool', (ctx, input, len, inv, crc = 0) => checkCrc16(input, len, inv, crc)),
        },
      }),
    },
    doc: '1-Wire bus: OneWire oneWire(4); (needs a 4.7 kΩ pull-up from the data pin to VCC). Usually used through DallasTemperature.',
  },
  'DallasTemperature.h': {
    classes: {
      DallasTemperature: def(DallasTemperature, {
        begin: 'void', getDeviceCount: 'uint8_t', getDS18Count: 'uint8_t', validAddress: 'bool', validFamily: 'bool', getAddress: 'bool',
        isConnected: 'bool', readScratchPad: 'bool', writeScratchPad: 'void', readPowerSupply: 'bool', getResolution: 'uint8_t',
        setResolution: 'bool', setWaitForConversion: 'void', getWaitForConversion: 'bool', setCheckForConversion: 'void',
        getCheckForConversion: 'bool', isParasitePowerMode: 'bool', isConversionComplete: 'bool', millisToWaitForConversion: 'int16_t',
        requestTemperatures: 'void', requestTemperaturesByAddress: 'bool', requestTemperaturesByIndex: 'bool', getTemp: 'int32_t',
        getTempC: 'float', getTempF: 'float', getTempCByIndex: 'float', getTempFByIndex: 'float', rawToCelsius: 'float',
        rawToFahrenheit: 'float', toFahrenheit: 'float', toCelsius: 'float',
      }),
    },
    types: { DeviceAddress: () => new Uint8Array(8), ScratchPad: () => new Uint8Array(9) },
    constants: {
      DEVICE_DISCONNECTED_C: DISCONNECTED.C, DEVICE_DISCONNECTED_F: DISCONNECTED.F, DEVICE_DISCONNECTED_RAW: DISCONNECTED.RAW,
      DS18S20MODEL: MODEL.DS18S20, DS18B20MODEL: MODEL.DS18B20, DS1822MODEL: MODEL.DS1822, DS1825MODEL: MODEL.DS1825,
      DS28EA00MODEL: MODEL.DS28EA00, TEMP_9_BIT: 0x1f, TEMP_10_BIT: 0x3f, TEMP_11_BIT: 0x5f, TEMP_12_BIT: 0x7f,
    },
    requires: ['OneWire.h'],
    doc: 'DS18B20 thermometers: OneWire oneWire(4); DallasTemperature sensors(&oneWire); sensors.begin(); sensors.requestTemperatures(); sensors.getTempCByIndex(0); (−127 = not found).',
  },
};
