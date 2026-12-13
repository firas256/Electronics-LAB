// MPU6050 in its three popular library flavours, all on the real register map
// (WHO_AM_I 0x75, PWR_MGMT_1 0x6B, CONFIG 0x1A, GYRO_CONFIG 0x1B, ACCEL_CONFIG 0x1C, data 0x3B…0x48 big-endian):
//   Adafruit_MPU6050.h — begin() checks WHO_AM_I == 0x68, resets the chip, sets ±2 g / ±500 °/s / 260 Hz and
//     wakes it; getEvent() reads the 14 data bytes, then reads both range registers back to scale:
//     acceleration in m/s² (× 9.80665), rotation in rad/s, temperature in °C (raw / 340 + 36.53).
//   MPU6050.h (i2cdevlib) — initialize() wakes the chip at ±2 g / ±250 °/s; getters return raw int16 counts
//     through out-parameters; testConnection() compares WHO_AM_I bits 6..1 with 0x34.
//   MPU6050_light.h — begin() returns the I2C status of the first write; update() runs the complementary
//     filter (0.98 gyro / 0.02 accel) on millis(); calcOffsets() averages 500 readings 1 ms apart (~1.3 s).
import { Lib, def, deref, out, i16, sleep, millis, f32 } from './util.js';
import { getWire, I2CDevice } from './wire.js';
import { Adafruit_Sensor } from './unified.js';

const REG = { SMPLRT_DIV: 0x19, CONFIG: 0x1a, GYRO_CONFIG: 0x1b, ACCEL_CONFIG: 0x1c, MOT_THR: 0x1f, MOT_DUR: 0x20, INT_PIN_CONFIG: 0x37,
  INT_ENABLE: 0x38, INT_STATUS: 0x3a, ACCEL_OUT: 0x3b, TEMP_OUT: 0x41, GYRO_OUT: 0x43, SIGNAL_PATH_RESET: 0x68, PWR_MGMT_1: 0x6b,
  PWR_MGMT_2: 0x6c, WHO_AM_I: 0x75 };
const ACCEL_LSB = [16384, 8192, 4096, 2048];
const GYRO_LSB = [131, 65.5, 32.8, 16.4];
const G = 9.80665, DPS_TO_RADS = 0.017453293;

const noAnswer = addr => `The MPU6050 did not answer at address 0x${addr.toString(16)}. Check SDA/SCL, VCC and GND; the address is 0x68 (AD0 low) or 0x69 (AD0 high).`;

// ---------- Adafruit_MPU6050 ----------
class Adafruit_MPU6050 extends Lib {
  constructor(ctx) {
    super(ctx);
    this._dev = null;
    this._sensorId = 0;
    this._raw = { ax: 0, ay: 0, az: 0, t: 0, gx: 0, gy: 0, gz: 0 };
  }
  *begin(addr = 0x68, wire, sensorId = 0) {
    this._dev = new I2CDevice(getWire(this._ctx, wire), addr);
    yield* sleep(this._ctx, 10000);
    if (!this._dev.begin()) { this._hint(noAnswer(addr)); return false; }
    const id = this._dev.read8(REG.WHO_AM_I);
    if (id !== 0x68) {
      this._hint(`A chip answered at 0x${addr.toString(16)} but its WHO_AM_I is 0x${(id ?? 0).toString(16)}, not 0x68, so Adafruit_MPU6050 refuses it.`);
      return false;
    }
    this._sensorId = sensorId;
    yield* this.reset();
    this.setSampleRateDivisor(0);
    this.setFilterBandwidth(0);
    this.setGyroRange(1);
    this.setAccelerometerRange(0);
    this._dev.write8(REG.PWR_MGMT_1, 0x01); // clock = PLL with gyro X, also clears SLEEP
    yield* sleep(this._ctx, 100000);
    return true;
  }
  *reset() {
    this._dev.writeBits(REG.PWR_MGMT_1, 1, 7, 1);
    // the chip clears DEVICE_RESET when done
    for (let i = 0; i < 1000 && this._dev.readBits(REG.PWR_MGMT_1, 1, 7) === 1; i++) yield* sleep(this._ctx, 1000);
    yield* sleep(this._ctx, 100000);
    this._dev.writeBits(REG.SIGNAL_PATH_RESET, 3, 0, 0x07);
    yield* sleep(this._ctx, 100000);
  }
  _ok() { return !!this._dev; }
  _bits(reg, bits, shift) { return this._ok() ? this._dev.readBits(reg, bits, shift) : 0; }
  _setBits(reg, bits, shift, v) { if (this._ok()) this._dev.writeBits(reg, bits, shift, v); }
  getAccelerometerRange() { return this._bits(REG.ACCEL_CONFIG, 2, 3); }
  setAccelerometerRange(r) { this._setBits(REG.ACCEL_CONFIG, 2, 3, r); }
  getGyroRange() { return this._bits(REG.GYRO_CONFIG, 2, 3); }
  setGyroRange(r) { this._setBits(REG.GYRO_CONFIG, 2, 3, r); }
  getFilterBandwidth() { return this._bits(REG.CONFIG, 3, 0); }
  setFilterBandwidth(bw) { this._setBits(REG.CONFIG, 3, 0, bw); }
  getSampleRateDivisor() { return this._bits(REG.SMPLRT_DIV, 8, 0); }
  setSampleRateDivisor(d) { if (this._ok()) this._dev.write8(REG.SMPLRT_DIV, d); }
  getHighPassFilter() { return this._bits(REG.ACCEL_CONFIG, 3, 0); }
  setHighPassFilter(bw) { this._setBits(REG.ACCEL_CONFIG, 3, 0, bw); }
  setMotionInterrupt(active) { this._setBits(REG.INT_ENABLE, 1, 6, active ? 1 : 0); }
  setMotionDetectionThreshold(thr) { if (this._ok()) this._dev.write8(REG.MOT_THR, thr); }
  setMotionDetectionDuration(dur) { if (this._ok()) this._dev.write8(REG.MOT_DUR, dur); }
  getMotionInterruptStatus() { return this._bits(REG.INT_STATUS, 1, 6) === 1; }
  setInterruptPinLatch(held) { this._setBits(REG.INT_PIN_CONFIG, 1, 5, held ? 1 : 0); }
  setInterruptPinPolarity(activeLow) { this._setBits(REG.INT_PIN_CONFIG, 1, 7, activeLow ? 1 : 0); }
  enableSleep(enable) { this._setBits(REG.PWR_MGMT_1, 1, 6, enable ? 1 : 0); return true; }
  enableCycle(enable) { this._setBits(REG.PWR_MGMT_1, 1, 5, enable ? 1 : 0); return true; }
  setCycleRate(rate) { this._setBits(REG.PWR_MGMT_2, 2, 6, rate); }
  getCycleRate() { return this._bits(REG.PWR_MGMT_2, 2, 6); }
  setClock(clk) { this._setBits(REG.PWR_MGMT_1, 3, 0, clk); }
  getClock() { return this._bits(REG.PWR_MGMT_1, 3, 0); }
  setTemperatureStandby(enable) { this._setBits(REG.PWR_MGMT_1, 1, 3, enable ? 1 : 0); return true; }
  setGyroStandby(x, y, z) { this._setBits(REG.PWR_MGMT_2, 3, 0, (x ? 4 : 0) | (y ? 2 : 0) | (z ? 1 : 0)); return true; }
  setAccelerometerStandby(x, y, z) { this._setBits(REG.PWR_MGMT_2, 3, 3, (x ? 4 : 0) | (y ? 2 : 0) | (z ? 1 : 0)); return true; }
  _read() {
    const b = this._ok() ? this._dev.readReg(REG.ACCEL_OUT, 14) : null;
    if (b) {
      const w = i => i16((b[i] << 8) | b[i + 1]);
      this._raw = { ax: w(0), ay: w(2), az: w(4), t: w(6), gx: w(8), gy: w(10), gz: w(12) };
    }
    const aScale = ACCEL_LSB[this.getAccelerometerRange()];
    const gScale = GYRO_LSB[this.getGyroRange()];
    const r = this._raw;
    return {
      a: [r.ax, r.ay, r.az].map(v => f32(f32(f32(v) / aScale) * f32(G))),
      g: [r.gx, r.gy, r.gz].map(v => f32(f32(f32(v) / f32(gScale)) * f32(DPS_TO_RADS))),
      t: f32(f32(r.t / 340) + 36.53),
    };
  }
  getEvent(accel, gyro, temp) {
    const r = this._read();
    const ts = millis(this._ctx);
    this._fill('t', deref(temp), r, ts);
    this._fill('a', deref(accel), r, ts);
    this._fill('g', deref(gyro), r, ts);
    return true;
  }
  _fill(kind, e, { a, g, t }, ts) {
    if (!e) return;
    const k = UNIFIED[kind];
    Object.assign(e, { version: 36, sensor_id: this._sensorId + k.idOffset, type: k.type, timestamp: ts });
    if (kind === 't') e.temperature = t;
    else Object.assign((e[k.field] ||= {}), { x: (kind === 'a' ? a : g)[0], y: (kind === 'a' ? a : g)[1], z: (kind === 'a' ? a : g)[2] });
  }
  // the unified-sensor view of one part of the chip (Adafruit_Sensor *a = mpu.getAccelerometerSensor(); a->getEvent(&e))
  _unified(kind) {
    this._sensors ||= {};
    const self = this;
    return (this._sensors[kind] ||= new Adafruit_Sensor(this._ctx, {
      *event(e) { self._fill(kind, e, self._read(), millis(self._ctx)); },
      sensor: () => UNIFIED[kind].sensor,
    }));
  }
  getAccelerometerSensor() { return this._unified('a'); }
  getGyroSensor() { return this._unified('g'); }
  getTemperatureSensor() { return this._unified('t'); }
}
// the library's own sensor_t of each part: name, ±16 g / ±2000 °/s / -40…105 °C, and its fixed IDs 0x6000…0x6002
const UNIFIED = {
  a: { type: 1, idOffset: 0, field: 'acceleration', sensor: { name: 'MPU6050_A', version: 1, sensor_id: 0x6000, type: 1, min_value: -156.9064, max_value: 156.9064, resolution: 0.061, min_delay: 0 } },
  g: { type: 4, idOffset: 1, field: 'gyro', sensor: { name: 'MPU6050_G', version: 1, sensor_id: 0x6001, type: 4, min_value: -34.91, max_value: 34.91, resolution: 1.332e-4, min_delay: 0 } },
  t: { type: 13, idOffset: 2, field: 'temperature', sensor: { name: 'MPU6050_T', version: 1, sensor_id: 0x6002, type: 13, min_value: -40, max_value: 105, resolution: 0.00294, min_delay: 0 } },
};

// ---------- i2cdevlib MPU6050 ----------
class MPU6050_I2Cdev extends Lib {
  constructor(ctx, addr = 0x68, wire) {
    super(ctx);
    this._addr = addr;
    this._wire = getWire(ctx, wire);
    this._buf = new Array(14).fill(0); // keeps old bytes when a read comes back short, like the real class buffer
  }
  _readBytes(reg, n) {
    const w = this._wire;
    w.beginTransmission(this._addr);
    w.write(reg);
    w.endTransmission();
    w.requestFrom(this._addr, n);
    for (let i = 0; i < n && w.available(); i++) this._buf[i] = w.read();
    return this._buf;
  }
  _writeBytes(reg, bytes) {
    const w = this._wire;
    w.beginTransmission(this._addr);
    w.write(reg);
    bytes.forEach(b => w.write(b & 0xff));
    return w.endTransmission() === 0;
  }
  // I2Cdev bit fields are given by their highest bit and length
  _readBits(reg, bitStart, length) {
    const b = this._readBytes(reg, 1)[0];
    return (b >> (bitStart - length + 1)) & ((1 << length) - 1);
  }
  _writeBits(reg, bitStart, length, data) {
    const b = this._readBytes(reg, 1)[0];
    const shift = bitStart - length + 1, mask = ((1 << length) - 1) << shift;
    return this._writeBytes(reg, [(b & ~mask) | ((data << shift) & mask)]);
  }
  _int16(reg) { const b = this._readBytes(reg, 2); return i16((b[0] << 8) | b[1]); }
  _triple(reg, x, y, z) {
    const b = this._readBytes(reg, 6);
    out(x, i16((b[0] << 8) | b[1]));
    out(y, i16((b[2] << 8) | b[3]));
    out(z, i16((b[4] << 8) | b[5]));
  }
  initialize() {
    this.setClockSource(1);
    this.setFullScaleGyroRange(0);
    this.setFullScaleAccelRange(0);
    this.setSleepEnabled(false);
  }
  testConnection() {
    const id = this.getDeviceID();
    if (id !== 0x34 && id !== 0x0c) this._hint(noAnswer(this._addr));
    return id === 0x34 || id === 0x0c;
  }
  getDeviceID() { return this._readBits(REG.WHO_AM_I, 6, 6); }
  reset() { this._writeBits(REG.PWR_MGMT_1, 7, 1, 1); }
  setClockSource(s) { this._writeBits(REG.PWR_MGMT_1, 2, 3, s); }
  getClockSource() { return this._readBits(REG.PWR_MGMT_1, 2, 3); }
  setSleepEnabled(on) { this._writeBits(REG.PWR_MGMT_1, 6, 1, on ? 1 : 0); }
  getSleepEnabled() { return this._readBits(REG.PWR_MGMT_1, 6, 1) === 1; }
  setFullScaleGyroRange(r) { this._writeBits(REG.GYRO_CONFIG, 4, 2, r); }
  getFullScaleGyroRange() { return this._readBits(REG.GYRO_CONFIG, 4, 2); }
  setFullScaleAccelRange(r) { this._writeBits(REG.ACCEL_CONFIG, 4, 2, r); }
  getFullScaleAccelRange() { return this._readBits(REG.ACCEL_CONFIG, 4, 2); }
  setDLPFMode(m) { this._writeBits(REG.CONFIG, 2, 3, m); }
  getDLPFMode() { return this._readBits(REG.CONFIG, 2, 3); }
  setRate(r) { this._writeBytes(REG.SMPLRT_DIV, [r]); }
  getRate() { return this._readBytes(REG.SMPLRT_DIV, 1)[0]; }
  getIntStatus() { return this._readBytes(REG.INT_STATUS, 1)[0]; }
  getMotion6(ax, ay, az, gx, gy, gz) {
    const b = this._readBytes(REG.ACCEL_OUT, 14);
    const w = i => i16((b[i] << 8) | b[i + 1]);
    out(ax, w(0)); out(ay, w(2)); out(az, w(4));
    out(gx, w(8)); out(gy, w(10)); out(gz, w(12));
  }
  getAcceleration(x, y, z) { this._triple(REG.ACCEL_OUT, x, y, z); }
  getRotation(x, y, z) { this._triple(REG.GYRO_OUT, x, y, z); }
  getAccelerationX() { return this._int16(0x3b); }
  getAccelerationY() { return this._int16(0x3d); }
  getAccelerationZ() { return this._int16(0x3f); }
  getRotationX() { return this._int16(0x43); }
  getRotationY() { return this._int16(0x45); }
  getRotationZ() { return this._int16(0x47); }
  getTemperature() { return this._int16(REG.TEMP_OUT); }
  // Offset registers: accel XA/YA/ZA_OFFS_H 0x06/0x08/0x0A, gyro XG/YG/ZG_OFFS_USRH 0x13/0x15/0x17
  _setWord(reg, v) { this._writeBytes(reg, [(v >> 8) & 0xff, v & 0xff]); }
  setXAccelOffset(v) { this._setWord(0x06, v); }
  setYAccelOffset(v) { this._setWord(0x08, v); }
  setZAccelOffset(v) { this._setWord(0x0a, v); }
  setXGyroOffset(v) { this._setWord(0x13, v); }
  setYGyroOffset(v) { this._setWord(0x15, v); }
  setZGyroOffset(v) { this._setWord(0x17, v); }
  getXAccelOffset() { return this._int16(0x06); }
  getYAccelOffset() { return this._int16(0x08); }
  getZAccelOffset() { return this._int16(0x0a); }
  getXGyroOffset() { return this._int16(0x13); }
  getYGyroOffset() { return this._int16(0x15); }
  getZGyroOffset() { return this._int16(0x17); }
}

// ---------- MPU6050_light ----------
const RAD_2_DEG = 57.29578;
const wrap = (angle, limit) => {
  while (angle > limit) angle -= 2 * limit;
  while (angle < -limit) angle += 2 * limit;
  return angle;
};

class MPU6050_light extends Lib {
  constructor(ctx, wire) {
    super(ctx);
    this._wire = getWire(ctx, wire);
    this._addr = 0x68;
    this._gyroCoef = 0.98;
    this._accLsb = 16384; this._gyroLsb = 65.5;
    this._gOff = [0, 0, 0]; this._aOff = [0, 0, 0];
    this._acc = [0, 0, 0]; this._gyro = [0, 0, 0]; this._temp = 0;
    this._accAngle = [0, 0]; this._angle = [0, 0, 0];
    this._pre = 0;
    this.upsideDownMounting = false;
  }
  writeData(reg, data) {
    const w = this._wire;
    w.beginTransmission(this._addr);
    w.write(reg);
    w.write(data);
    return w.endTransmission();
  }
  readData(reg) {
    const w = this._wire;
    w.beginTransmission(this._addr);
    w.write(reg);
    w.endTransmission(true);
    w.requestFrom(this._addr, 1);
    return w.read() & 0xff;
  }
  begin(gyroConfig = 1, accConfig = 0) {
    const status = this.writeData(REG.PWR_MGMT_1, 0x01);
    if (status) this._hint(noAnswer(this._addr));
    this.writeData(REG.SMPLRT_DIV, 0x00);
    this.writeData(REG.CONFIG, 0x00);
    this.setGyroConfig(gyroConfig);
    this.setAccConfig(accConfig);
    this.update();
    this._angle[0] = this._accAngle[0];
    this._angle[1] = this._accAngle[1];
    this._pre = millis(this._ctx);
    return status;
  }
  setGyroConfig(n) {
    if (n < 0 || n > 3) return 1;
    this._gyroLsb = GYRO_LSB[n];
    return this.writeData(REG.GYRO_CONFIG, n << 3);
  }
  setAccConfig(n) {
    if (n < 0 || n > 3) return 1;
    this._accLsb = ACCEL_LSB[n];
    return this.writeData(REG.ACCEL_CONFIG, n << 3);
  }
  setAddress(a) { this._addr = a; }
  getAddress() { return this._addr; }
  setGyroOffsets(x, y, z) { this._gOff = [x, y, z].map(f32); }
  setAccOffsets(x, y, z) { this._aOff = [x, y, z].map(f32); }
  setFilterGyroCoef(c) { this._gyroCoef = f32(c < 0 || c > 1 ? 0.98 : c); }
  setFilterAccCoef(c) { this.setFilterGyroCoef(1 - c); }
  getFilterGyroCoef() { return this._gyroCoef; }
  getFilterAccCoef() { return f32(1 - this._gyroCoef); }
  getGyroXoffset() { return this._gOff[0]; }
  getGyroYoffset() { return this._gOff[1]; }
  getGyroZoffset() { return this._gOff[2]; }
  getAccXoffset() { return this._aOff[0]; }
  getAccYoffset() { return this._aOff[1]; }
  getAccZoffset() { return this._aOff[2]; }
  getTemp() { return this._temp; }
  getAccX() { return this._acc[0]; }
  getAccY() { return this._acc[1]; }
  getAccZ() { return this._acc[2]; }
  getGyroX() { return this._gyro[0]; }
  getGyroY() { return this._gyro[1]; }
  getGyroZ() { return this._gyro[2]; }
  getAccAngleX() { return this._accAngle[0]; }
  getAccAngleY() { return this._accAngle[1]; }
  getAngleX() { return this._angle[0]; }
  getAngleY() { return this._angle[1]; }
  getAngleZ() { return this._angle[2]; }
  fetchData() {
    const w = this._wire;
    w.beginTransmission(this._addr);
    w.write(REG.ACCEL_OUT);
    w.endTransmission(false);
    w.requestFrom(this._addr, 14);
    const raw = [];
    for (let i = 0; i < 7; i++) { const hi = w.read(); const lo = w.read(); raw.push(i16((hi << 8) | lo)); }
    const sign = this.upsideDownMounting ? -1 : 1;
    this._acc = [
      f32(f32(raw[0] / this._accLsb) - this._aOff[0]),
      f32(f32(raw[1] / this._accLsb) - this._aOff[1]),
      f32(f32((sign * raw[2]) / this._accLsb) - this._aOff[2]),
    ];
    this._temp = f32((raw[3] + 12412.0) / 340.0);
    this._gyro = [4, 5, 6].map((k, i) => f32(f32(raw[k] / this._gyroLsb) - this._gOff[i]));
  }
  update() {
    this.fetchData();
    const [ax, ay, az] = this._acc;
    const sgZ = az < 0 ? -1 : 1;
    this._accAngle = [
      f32(Math.atan2(ay, sgZ * Math.sqrt(az * az + ax * ax)) * RAD_2_DEG),
      f32(-Math.atan2(ax, Math.sqrt(az * az + ay * ay)) * RAD_2_DEG),
    ];
    const t = millis(this._ctx);
    const dt = ((t - this._pre) >>> 0) * 1e-3;
    this._pre = t;
    const k = this._gyroCoef, [accX, accY] = this._accAngle;
    this._angle[0] = f32(wrap(k * (accX + wrap(this._angle[0] + this._gyro[0] * dt - accX, 180)) + (1 - k) * accX, 180));
    this._angle[1] = f32(wrap(k * (accY + wrap(this._angle[1] + sgZ * this._gyro[1] * dt - accY, 90)) + (1 - k) * accY, 90));
    this._angle[2] = f32(this._angle[2] + this._gyro[2] * dt);
  }
  *calcOffsets(calcGyro = true, calcAcc = true) {
    if (calcGyro) this.setGyroOffsets(0, 0, 0);
    if (calcAcc) this.setAccOffsets(0, 0, 0);
    const sum = [0, 0, 0, 0, 0, 0];
    const N = 500;
    for (let i = 0; i < N; i++) {
      this.fetchData();
      sum[0] += this._acc[0]; sum[1] += this._acc[1]; sum[2] += this._acc[2] - 1.0;
      sum[3] += this._gyro[0]; sum[4] += this._gyro[1]; sum[5] += this._gyro[2];
      yield* sleep(this._ctx, 1000);
    }
    if (calcAcc) this._aOff = sum.slice(0, 3).map(s => f32(s / N));
    if (calcGyro) this._gOff = sum.slice(3).map(s => f32(s / N));
  }
  *calcGyroOffsets() { yield* this.calcOffsets(true, false); }
  *calcAccOffsets() { yield* this.calcOffsets(false, true); }
}

export const MPU_LIBS = {
  'Adafruit_MPU6050.h': {
    classes: {
      Adafruit_MPU6050: def(Adafruit_MPU6050, {
        begin: 'bool', reset: 'void', getEvent: 'bool', getAccelerometerRange: 'mpu6050_accel_range_t', setAccelerometerRange: 'void',
        getGyroRange: 'mpu6050_gyro_range_t', setGyroRange: 'void', getFilterBandwidth: 'mpu6050_bandwidth_t', setFilterBandwidth: 'void',
        getSampleRateDivisor: 'uint8_t', setSampleRateDivisor: 'void', getHighPassFilter: 'mpu6050_highpass_t', setHighPassFilter: 'void',
        setMotionInterrupt: 'void', setMotionDetectionThreshold: 'void', setMotionDetectionDuration: 'void',
        getMotionInterruptStatus: 'bool', setInterruptPinLatch: 'void', setInterruptPinPolarity: 'void', enableSleep: 'bool',
        enableCycle: 'bool', setCycleRate: 'void', getCycleRate: 'mpu6050_cycle_rate_t', setClock: 'void', getClock: 'mpu6050_clock_select_t',
        setTemperatureStandby: 'bool', setGyroStandby: 'bool', setAccelerometerStandby: 'bool',
        getAccelerometerSensor: 'Adafruit_Sensor*', getGyroSensor: 'Adafruit_Sensor*', getTemperatureSensor: 'Adafruit_Sensor*',
      }),
    },
    constants: {
      MPU6050_I2CADDR_DEFAULT: 0x68, MPU6050_DEVICE_ID: 0x68,
      MPU6050_RANGE_2_G: 0, MPU6050_RANGE_4_G: 1, MPU6050_RANGE_8_G: 2, MPU6050_RANGE_16_G: 3,
      MPU6050_RANGE_250_DEG: 0, MPU6050_RANGE_500_DEG: 1, MPU6050_RANGE_1000_DEG: 2, MPU6050_RANGE_2000_DEG: 3,
      MPU6050_BAND_260_HZ: 0, MPU6050_BAND_184_HZ: 1, MPU6050_BAND_94_HZ: 2, MPU6050_BAND_44_HZ: 3, MPU6050_BAND_21_HZ: 4,
      MPU6050_BAND_10_HZ: 5, MPU6050_BAND_5_HZ: 6,
      MPU6050_HIGHPASS_DISABLE: 0, MPU6050_HIGHPASS_5_HZ: 1, MPU6050_HIGHPASS_2_5_HZ: 2, MPU6050_HIGHPASS_1_25_HZ: 3,
      MPU6050_HIGHPASS_0_63_HZ: 4, MPU6050_HIGHPASS_UNUSED: 5, MPU6050_HIGHPASS_HOLD: 7,
      MPU6050_CYCLE_1_25_HZ: 0, MPU6050_CYCLE_5_HZ: 1, MPU6050_CYCLE_20_HZ: 2, MPU6050_CYCLE_40_HZ: 3,
      MPU6050_INTR_8MHz: 0, MPU6050_PLL_GYROX: 1, MPU6050_PLL_GYROY: 2, MPU6050_PLL_GYROZ: 3, MPU6050_PLL_EXT_32K: 4,
      MPU6050_PLL_EXT_19MHZ: 5, MPU6050_STOP: 7,
    },
    requires: ['Wire.h', 'Adafruit_Sensor.h'],
    doc: 'MPU6050 accelerometer + gyro, Adafruit style: mpu.begin(), then mpu.getEvent(&a, &g, &temp) in m/s², rad/s and °C.',
  },
  'MPU6050.h': {
    classes: {
      MPU6050: def(MPU6050_I2Cdev, {
        initialize: 'void', testConnection: 'bool', getDeviceID: 'uint8_t', reset: 'void', setClockSource: 'void', getClockSource: 'uint8_t',
        setSleepEnabled: 'void', getSleepEnabled: 'bool', setFullScaleGyroRange: 'void', getFullScaleGyroRange: 'uint8_t',
        setFullScaleAccelRange: 'void', getFullScaleAccelRange: 'uint8_t', setDLPFMode: 'void', getDLPFMode: 'uint8_t', setRate: 'void',
        getRate: 'uint8_t', getIntStatus: 'uint8_t', getMotion6: 'void', getAcceleration: 'void', getRotation: 'void',
        getAccelerationX: 'int16_t', getAccelerationY: 'int16_t', getAccelerationZ: 'int16_t', getRotationX: 'int16_t',
        getRotationY: 'int16_t', getRotationZ: 'int16_t', getTemperature: 'int16_t',
        setXAccelOffset: 'void', setYAccelOffset: 'void', setZAccelOffset: 'void', setXGyroOffset: 'void', setYGyroOffset: 'void',
        setZGyroOffset: 'void', getXAccelOffset: 'int16_t', getYAccelOffset: 'int16_t', getZAccelOffset: 'int16_t',
        getXGyroOffset: 'int16_t', getYGyroOffset: 'int16_t', getZGyroOffset: 'int16_t',
      }),
    },
    constants: {
      MPU6050_ADDRESS_AD0_LOW: 0x68, MPU6050_ADDRESS_AD0_HIGH: 0x69, MPU6050_DEFAULT_ADDRESS: 0x68,
      MPU6050_GYRO_FS_250: 0, MPU6050_GYRO_FS_500: 1, MPU6050_GYRO_FS_1000: 2, MPU6050_GYRO_FS_2000: 3,
      MPU6050_ACCEL_FS_2: 0, MPU6050_ACCEL_FS_4: 1, MPU6050_ACCEL_FS_8: 2, MPU6050_ACCEL_FS_16: 3,
      MPU6050_CLOCK_INTERNAL: 0, MPU6050_CLOCK_PLL_XGYRO: 1, MPU6050_CLOCK_PLL_YGYRO: 2, MPU6050_CLOCK_PLL_ZGYRO: 3,
      MPU6050_DLPF_BW_256: 0, MPU6050_DLPF_BW_188: 1, MPU6050_DLPF_BW_98: 2, MPU6050_DLPF_BW_42: 3, MPU6050_DLPF_BW_20: 4,
      MPU6050_DLPF_BW_10: 5, MPU6050_DLPF_BW_5: 6,
      MPU6050_RA_SMPLRT_DIV: 0x19, MPU6050_RA_CONFIG: 0x1a, MPU6050_RA_GYRO_CONFIG: 0x1b, MPU6050_RA_ACCEL_CONFIG: 0x1c,
      MPU6050_RA_ACCEL_XOUT_H: 0x3b, MPU6050_RA_TEMP_OUT_H: 0x41, MPU6050_RA_GYRO_XOUT_H: 0x43, MPU6050_RA_PWR_MGMT_1: 0x6b,
      MPU6050_RA_WHO_AM_I: 0x75,
    },
    requires: ['Wire.h', 'I2Cdev.h'],
    doc: 'MPU6050, i2cdevlib style: mpu.initialize(), mpu.testConnection(), mpu.getMotion6(&ax, &ay, &az, &gx, &gy, &gz) in raw counts.',
  },
  'MPU6050_light.h': {
    classes: {
      MPU6050: def(MPU6050_light, {
        begin: 'byte', writeData: 'byte', readData: 'byte', calcOffsets: 'void', calcGyroOffsets: 'void', calcAccOffsets: 'void',
        setAddress: 'void', getAddress: 'uint8_t', setGyroConfig: 'byte', setAccConfig: 'byte', setGyroOffsets: 'void',
        setAccOffsets: 'void', setFilterGyroCoef: 'void', setFilterAccCoef: 'void', getFilterGyroCoef: 'float', getFilterAccCoef: 'float',
        getGyroXoffset: 'float', getGyroYoffset: 'float', getGyroZoffset: 'float', getAccXoffset: 'float', getAccYoffset: 'float',
        getAccZoffset: 'float', getTemp: 'float', getAccX: 'float', getAccY: 'float', getAccZ: 'float', getGyroX: 'float',
        getGyroY: 'float', getGyroZ: 'float', getAccAngleX: 'float', getAccAngleY: 'float', getAngleX: 'float', getAngleY: 'float',
        getAngleZ: 'float', fetchData: 'void', update: 'void',
      }, { fields: { upsideDownMounting: 'bool' } }),
    },
    constants: { MPU6050_ADDR: 0x68, DEFAULT_GYRO_COEFF: 0.98, CALIB_OFFSET_NB_MES: 500, RAD_2_DEG: 57.29578 },
    requires: ['Wire.h'],
    doc: 'MPU6050 with ready-made tilt angles: Wire.begin(); mpu.begin(); mpu.calcOffsets(); then mpu.update() and mpu.getAngleX().',
  },
};
