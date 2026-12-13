// VL53L0X time-of-flight distance sensor, Pololu (VL53L0X.h) and Adafruit (Adafruit_VL53L0X.h) APIs,
// on the simplified register model of CONTRACTS §7:
//   0xC0 IDENTIFICATION_MODEL_ID = 0xEE, write 0x01 to 0x00 SYSRANGE_START to start one measurement,
//   0x13 RESULT_INTERRUPT_STATUS & 0x07 ≠ 0 when it is done, 0x14 RESULT_RANGE_STATUS (12 bytes, range
//   big-endian at 0x1E), write 0x01 to 0x0B SYSTEM_INTERRUPT_CLEAR, 0x8A I2C_SLAVE_DEVICE_ADDRESS.
// A measurement takes the timing budget (33 ms by default); "no target" reads 8190 mm.
// Continuous modes are emulated by starting the next single measurement as soon as one is read, so
// the sensor model only has to know single-shot ranging. The ST tuning tables are not sent.
import { Lib, def, deref, millis, sleep, f32 } from './util.js';
import { getWire } from './wire.js';

const R = { SYSRANGE_START: 0x00, SYSTEM_INTERRUPT_CLEAR: 0x0b, RESULT_INTERRUPT_STATUS: 0x13, RESULT_RANGE_STATUS: 0x14,
  I2C_SLAVE_DEVICE_ADDRESS: 0x8a, IDENTIFICATION_MODEL_ID: 0xc0, VHV_CONFIG_PAD_SCL_SDA__EXTSUP_HV: 0x89 };
const NO_TARGET = 8190;
const POLL_US = 500;

/** Register access shared by both APIs. */
class VLBase extends Lib {
  constructor(ctx, wire) {
    super(ctx);
    this._wire = getWire(ctx, wire);
    this._address = 0x29;
    this.last_status = 0;
  }
  _wr(reg, value) { this.last_status = this._wire._write(this._address, [reg, value & 0xff]); }
  _wr16(reg, value) { this.last_status = this._wire._write(this._address, [reg, (value >> 8) & 0xff, value & 0xff]); }
  _wr32(reg, value) {
    this.last_status = this._wire._write(this._address, [reg, (value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]);
  }
  _readN(reg, n) {
    this.last_status = this._wire._write(this._address, [reg]);
    const b = this.last_status === 0 ? this._wire._read(this._address, n) : [];
    return b.length === n ? b : null;
  }
  _rd(reg) { const b = this._readN(reg, 1); return b ? b[0] : 0; }
  _rd16(reg) { const b = this._readN(reg, 2); return b ? (b[0] << 8) | b[1] : 0; }
  _rd32(reg) { const b = this._readN(reg, 4); return b ? ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0 : 0; }
  _identify() {
    const id = this._readN(R.IDENTIFICATION_MODEL_ID, 1);
    if (!id) {
      this._hint(`The VL53L0X did not answer at 0x${this._address.toString(16)}. Check SDA/SCL, VIN and GND (XSHUT must not be pulled LOW).`);
      return false;
    }
    if (id[0] !== 0xee) {
      this._hint(`The chip at 0x${this._address.toString(16)} reports model id 0x${id[0].toString(16)}, not 0xEE, so it is not a VL53L0X.`);
      return false;
    }
    return true;
  }
  _setAddress(newAddr) {
    this._wr(R.I2C_SLAVE_DEVICE_ADDRESS, newAddr & 0x7f);
    if (this.last_status === 0) this._address = newAddr & 0x7f;
    return this.last_status === 0;
  }
  _start() { this._wr(R.SYSRANGE_START, 0x01); }
  _ready() { return (this._rd(R.RESULT_INTERRUPT_STATUS) & 0x07) !== 0; }
  _clear() { this._wr(R.SYSTEM_INTERRUPT_CLEAR, 0x01); }
}

// ---------- Pololu VL53L0X ----------
class VL53L0X extends VLBase {
  constructor(ctx) {
    super(ctx);
    this._ioTimeout = 0;
    this._didTimeout = false;
    this._continuous = false;
    this._budget = 33000;
    this._signalLimit = f32(0.25);
    this._vcsel = [14, 10];
  }
  writeReg(reg, value) { this._wr(reg, value); }
  writeReg16Bit(reg, value) { this._wr16(reg, value); }
  writeReg32Bit(reg, value) { this._wr32(reg, value); }
  readReg(reg) { return this._rd(reg); }
  readReg16Bit(reg) { return this._rd16(reg); }
  readReg32Bit(reg) { return this._rd32(reg); }
  setBus(wire) { this._wire = getWire(this._ctx, wire); }
  getBus() { return this._wire; }
  setAddress(newAddr) { this._setAddress(newAddr); }
  getAddress() { return this._address; }
  /** Checks the model id, sets 2.8 V I/O and runs the (~30 ms) reference calibration. */
  *init(io2v8 = true) {
    if (!this._identify()) return false;
    if (io2v8) this._wr(R.VHV_CONFIG_PAD_SCL_SDA__EXTSUP_HV, this._rd(R.VHV_CONFIG_PAD_SCL_SDA__EXTSUP_HV) | 0x01);
    this._wr(0x88, 0x00); // standard I2C mode
    yield* sleep(this._ctx, 30000);
    return this.last_status === 0;
  }
  setTimeout(ms) { this._ioTimeout = ms & 0xffff; }
  getTimeout() { return this._ioTimeout; }
  timeoutOccurred() { const t = this._didTimeout; this._didTimeout = false; return t; }
  setSignalRateLimit(limit) {
    if (limit < 0 || limit > 511.99) return false;
    this._signalLimit = f32(limit);
    return true;
  }
  getSignalRateLimit() { return this._signalLimit; }
  setMeasurementTimingBudget(us) {
    if (us < 20000) return false;
    this._budget = us >>> 0;
    return true;
  }
  getMeasurementTimingBudget() { return this._budget; }
  setVcselPulsePeriod(type, period) {
    const ok = type === 0 ? [12, 14, 16, 18].includes(period) : type === 1 ? [8, 10, 12, 14].includes(period) : false;
    if (ok) this._vcsel[type] = period;
    return ok;
  }
  getVcselPulsePeriod(type) { return this._vcsel[type] ?? 255; }
  startContinuous() { this._continuous = true; this._start(); }
  stopContinuous() { this._continuous = false; }
  /** Waits for the measurement in progress; 65535 on timeout. */
  *readRangeContinuousMillimeters() {
    const start = millis(this._ctx);
    while (!this._ready()) {
      const waited = (millis(this._ctx) - start) >>> 0;
      if (this._ioTimeout > 0 && waited > this._ioTimeout) { this._didTimeout = true; return 65535; }
      if (waited > 1000 && !this._ioTimeout) {
        this._hint(this._continuous || this.last_status
          ? 'The VL53L0X never finished a measurement, so this read waits forever. Check the wiring; sensor.setTimeout(500) makes it give up instead.'
          : 'readRangeContinuousMillimeters() waits for a measurement that was never started. Call sensor.startContinuous() in setup(), or use readRangeSingleMillimeters().');
      }
      yield* sleep(this._ctx, POLL_US);
    }
    const range = this._rd16(R.RESULT_RANGE_STATUS + 10);
    this._clear();
    if (this._continuous) this._start();
    return range;
  }
  *readRangeSingleMillimeters() {
    this._start();
    const keep = this._continuous;
    this._continuous = false;
    const range = yield* this.readRangeContinuousMillimeters();
    this._continuous = keep;
    return range;
  }
}

// ---------- Adafruit_VL53L0X ----------
const ERR = { NONE: 0, TIME_OUT: -7, CONTROL_INTERFACE: -20 };
const SENSE = { DEFAULT: 0, LONG_RANGE: 1, HIGH_SPEED: 2, HIGH_ACCURACY: 3 };
const BUDGET = { 0: 33000, 1: 33000, 2: 20000, 3: 200000 };

const newMeasurement = () => ({
  TimeStamp: 0, MeasurementTimeUsec: 0, RangeMilliMeter: 0, RangeDMaxMilliMeter: 0, SignalRateRtnMegaCps: 0,
  AmbientRateRtnMegaCps: 0, EffectiveSpadRtnCount: 0, ZoneId: 0, RangeFractionalPart: 0, RangeStatus: 0,
});

class Adafruit_VL53L0X extends VLBase {
  constructor(ctx) {
    super(ctx);
    this.Status = ERR.NONE;
    this._rangeStatus = 0;
    this._budget = 33000;
    this._continuous = false;
  }
  /** begin(addr = 0x29, debug = false, &Wire, config): probes 0x29, then moves the sensor to addr if asked. */
  *begin(addr = 0x29, debug = false, wire, config = SENSE.DEFAULT) {
    this._wire = getWire(this._ctx, wire);
    this._wire.begin();
    this._address = 0x29;
    if (!this._identify()) { this.Status = ERR.CONTROL_INTERFACE; return false; }
    yield* sleep(this._ctx, 40000); // data init, static init, SPAD and reference calibration
    if (addr !== 0x29 && !this._setAddress(addr)) { this.Status = ERR.CONTROL_INTERFACE; return false; }
    this.configSensor(config);
    this.Status = ERR.NONE;
    return true;
  }
  setAddress(newAddr) { return this._setAddress(newAddr); }
  configSensor(config) {
    if (!(config in BUDGET)) return false;
    this._budget = BUDGET[config];
    return true;
  }
  setMeasurementTimingBudgetMicroSeconds(us) { if (us < 20000) return false; this._budget = us >>> 0; return true; }
  getMeasurementTimingBudgetMicroSeconds() { return this._budget; }
  *_wait() {
    const start = millis(this._ctx);
    while (!this._ready()) {
      if (this.last_status) return ERR.CONTROL_INTERFACE;
      if (((millis(this._ctx) - start) >>> 0) > 2000) return ERR.TIME_OUT; // the ST API gives up after 2 s
      yield* sleep(this._ctx, POLL_US);
    }
    return ERR.NONE;
  }
  /** Reads the 12 result bytes into the measurement struct (as the ST API does) and clears the interrupt. */
  _fill(m) {
    const b = this._readN(R.RESULT_RANGE_STATUS, 12);
    if (!b) return ERR.CONTROL_INTERFACE;
    m.TimeStamp = 0;
    m.MeasurementTimeUsec = 0;
    m.RangeMilliMeter = (b[10] << 8) | b[11];
    m.RangeDMaxMilliMeter = 0;
    m.SignalRateRtnMegaCps = ((b[6] << 8) | b[7]) << 9;   // 9.7 fixed point → 16.16
    m.AmbientRateRtnMegaCps = ((b[8] << 8) | b[9]) << 9;
    m.EffectiveSpadRtnCount = (b[2] << 8) | b[3];
    m.ZoneId = 0;
    m.RangeFractionalPart = 0;
    m.RangeStatus = m.RangeMilliMeter >= NO_TARGET ? 4 : 0; // 4 = phase fail: nothing in range
    this._rangeStatus = m.RangeStatus;
    this._clear();
    return ERR.NONE;
  }
  *getSingleRangingMeasurement(measure) {
    this._start();
    let st = yield* this._wait();
    if (st === ERR.NONE) st = this._fill(deref(measure));
    this.Status = st;
    return st;
  }
  *rangingTest(measure) { return yield* this.getSingleRangingMeasurement(measure); }
  *readRange() {
    const m = newMeasurement();
    const st = yield* this.getSingleRangingMeasurement(m);
    return st === ERR.NONE ? m.RangeMilliMeter : 0xffff;
  }
  readRangeStatus() { return this._rangeStatus; }
  startRange() { this._start(); return true; }
  isRangeComplete() { return this._ready(); }
  *waitRangeComplete() { return (yield* this._wait()) === ERR.NONE; }
  readRangeResult() {
    const m = newMeasurement();
    if (this._fill(m) !== ERR.NONE) return 0xffff;
    if (this._continuous) this._start();
    return m.RangeMilliMeter;
  }
  startRangeContinuous() { this._continuous = true; this._start(); return true; }
  stopRangeContinuous() { this._continuous = false; }
  timeoutOccurred() { return false; }
}

const VL_REG_METHODS = { writeReg: 'void', writeReg16Bit: 'void', writeReg32Bit: 'void', readReg: 'uint8_t', readReg16Bit: 'uint16_t', readReg32Bit: 'uint32_t' };

export const VL_LIBS = {
  'VL53L0X.h': {
    classes: {
      VL53L0X: def(VL53L0X, {
        ...VL_REG_METHODS, setBus: 'void', getBus: 'TwoWire*', setAddress: 'void', getAddress: 'uint8_t', init: 'bool', setTimeout: 'void',
        getTimeout: 'uint16_t', timeoutOccurred: 'bool', setSignalRateLimit: 'bool', getSignalRateLimit: 'float',
        setMeasurementTimingBudget: 'bool', getMeasurementTimingBudget: 'uint32_t', setVcselPulsePeriod: 'bool',
        getVcselPulsePeriod: 'uint8_t', startContinuous: 'void', stopContinuous: 'void', readRangeContinuousMillimeters: 'uint16_t',
        readRangeSingleMillimeters: 'uint16_t',
      }, { fields: { last_status: 'uint8_t' }, statics: { VcselPeriodPreRange: 0, VcselPeriodFinalRange: 1 } }),
    },
    requires: ['Wire.h'],
    doc: 'VL53L0X laser distance (Pololu): Wire.begin(); sensor.setTimeout(500); sensor.init(); sensor.readRangeSingleMillimeters() (mm, 8190 = nothing in range).',
  },
  'Adafruit_VL53L0X.h': {
    classes: {
      Adafruit_VL53L0X: def(Adafruit_VL53L0X, {
        begin: 'bool', setAddress: 'bool', configSensor: 'bool', setMeasurementTimingBudgetMicroSeconds: 'bool',
        getMeasurementTimingBudgetMicroSeconds: 'uint32_t', getSingleRangingMeasurement: 'VL53L0X_Error', rangingTest: 'VL53L0X_Error',
        readRange: 'uint16_t', readRangeStatus: 'uint8_t', startRange: 'bool', isRangeComplete: 'bool', waitRangeComplete: 'bool',
        readRangeResult: 'uint16_t', startRangeContinuous: 'bool', stopRangeContinuous: 'void', timeoutOccurred: 'bool',
      }, {
        fields: { Status: 'VL53L0X_Error' },
        statics: { VL53L0X_SENSE_DEFAULT: 0, VL53L0X_SENSE_LONG_RANGE: 1, VL53L0X_SENSE_HIGH_SPEED: 2, VL53L0X_SENSE_HIGH_ACCURACY: 3 },
      }),
    },
    types: { VL53L0X_RangingMeasurementData_t: newMeasurement },
    constants: {
      VL53L0X_I2C_ADDR: 0x29, VL53L0X_ERROR_NONE: 0, VL53L0X_ERROR_TIME_OUT: -7, VL53L0X_ERROR_CONTROL_INTERFACE: -20,
    },
    requires: ['Wire.h'],
    doc: 'VL53L0X laser distance (Adafruit): lox.begin(); VL53L0X_RangingMeasurementData_t m; lox.rangingTest(&m); if (m.RangeStatus != 4) use m.RangeMilliMeter.',
  },
};
