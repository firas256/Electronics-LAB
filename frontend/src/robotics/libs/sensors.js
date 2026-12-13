// Simple sensors:
//   DHT.h (Adafruit DHT 1.4) — start pulse on the data pin, then the 40-bit answer through
//     hal.protocol('dht'). The answer is turned into the sensor's 5 bytes and decoded with the
//     library's own maths (DHT11 whole %RH, DHT22 0.1 steps). Reads closer than 2 s apart return the
//     cached result, failures return NAN.
//   HX711.h (bogde 0.7) — waits for DOUT LOW, clocks 24 bits + 1/2/3 gain pulses through
//     hal.protocol('hx711'), sign-extends the 24-bit two's-complement value.
//   NewPing.h (1.9.7) — 12 µs trigger pulse, echo measured with hal.pulseIn(); distances truncate
//     (ROUNDING_ENABLED false): cm = µs / 57, in = µs / 146. Timer mode (AVR only, like the real library, which
//     drives it from Timer2): ping_timer(fn) triggers, waits for the echo to start, then calls fn every 24 µs;
//     check_timer() turns true once the echo has ended and sets ping_result (µs). timer_us / timer_ms / timer_stop.
//   Adafruit_BMP280.h — default address 0x77 (most purple modules are 0x76), Bosch integer
//     compensation (64-bit for pressure, done with BigInt).
//   Adafruit_INA219.h — 0.1 Ω shunt calibrations from the library (32 V/2 A by default).
import { Lib, def, micros, millis, nowUs, advance, cpu, sleep, f32, i16, isAVR, shared, OUTPUT, INPUT, INPUT_PULLUP, LOW, HIGH } from './util.js';
import { getWire, I2CDevice } from './wire.js';

// ---------- DHT ----------
const DHT_MIN_INTERVAL = 2000;

/** The 5 bytes the sensor sends for temperature t (°C) and humidity h (%RH). */
function dhtBytes(type, t, h) {
  const d = [0, 0, 0, 0, 0];
  if (type === 22 || type === 21) {
    const h10 = Math.round(h * 10), t10 = Math.round(Math.abs(t) * 10);
    d[0] = (h10 >> 8) & 0xff; d[1] = h10 & 0xff;
    d[2] = ((t10 >> 8) & 0x7f) | (t < 0 ? 0x80 : 0); d[3] = t10 & 0xff;
  } else {
    // DHT11 / DHT12: whole part, then tenths
    const hr = Math.round(h * 10) / 10;
    d[0] = Math.trunc(hr); d[1] = Math.round((hr - d[0]) * 10);
    const tr = Math.round(t * 10) / 10;
    if (tr >= 0 || type === 12) {
      const a = Math.abs(tr);
      d[2] = Math.trunc(a) | (type === 12 && tr < 0 ? 0x80 : 0);
      d[3] = Math.round((a - Math.trunc(a)) * 10);
    } else {
      // DHT11 negative format decoded by the library as -1 - int + tenths
      const a = Math.ceil(-tr) - 1;
      d[2] = a; d[3] = 0x80 | Math.round((a + 1 + tr) * 10);
    }
  }
  d[4] = (d[0] + d[1] + d[2] + d[3]) & 0xff;
  return d;
}

class DHT extends Lib {
  constructor(ctx, pin, type) {
    super(ctx);
    this._pin = pin;
    this._type = type;
    this._data = [0, 0, 0, 0, 0];
    this._lastResult = false;
    this._lastRead = 0;
    this._pullTime = 55;
  }
  begin(usec = 55) {
    this._hal.pinMode(this._pin, INPUT_PULLUP);
    this._lastRead = (millis(this._ctx) - DHT_MIN_INTERVAL) >>> 0;
    this._pullTime = usec;
  }
  *read(force = false) {
    const now = millis(this._ctx);
    // closer than 2 s to the last read: the last result (without begin() also during the first 2 s after reset)
    if (!force && ((now - this._lastRead) >>> 0) < DHT_MIN_INTERVAL) return this._lastResult;
    this._lastRead = now;
    const hal = this._hal;
    hal.pinMode(this._pin, INPUT_PULLUP);
    yield* sleep(this._ctx, 1000);
    hal.pinMode(this._pin, OUTPUT);
    hal.digitalWrite(this._pin, LOW);
    if (this._type === 22 || this._type === 21) advance(this._ctx, 1100);
    else yield* sleep(this._ctx, 20000);
    hal.pinMode(this._pin, INPUT_PULLUP);
    advance(this._ctx, this._pullTime);
    const r = hal.protocol('dht', { data: this._pin }, { type: this._type });
    if (!r) {
      advance(this._ctx, 1000); // the library gives up after ~1 ms without the response pulse
      this._hint(`The DHT sensor on pin ${this._pin} did not answer. Check the data wire, power and GND, and that DHT(pin, DHT${this._type}) matches your sensor (blue = DHT11, white = DHT22).`);
      this._lastResult = false;
      return false;
    }
    this._data = dhtBytes(this._type, r.t, r.h);
    // 80 µs low + 80 µs high, then each bit: 50 µs low + 26 µs (0) or 70 µs (1) high; interrupts are off
    let us = 160;
    for (const b of this._data) for (let i = 7; i >= 0; i--) us += 50 + ((b >> i) & 1 ? 70 : 26);
    advance(this._ctx, us);
    this._lastResult = true;
    return true;
  }
  *readTemperature(S = false, force = false) {
    if (!(yield* this.read(force))) return NaN;
    const d = this._data;
    let f;
    if (this._type === 11) {
      f = d[2];
      if (d[3] & 0x80) f = -1 - f;
      f += (d[3] & 0x0f) * 0.1;
    } else if (this._type === 12) {
      f = d[2] & 0x7f;
      f += (d[3] & 0x0f) * 0.1;
      if (d[2] & 0x80) f *= -1;
    } else {
      f = (((d[2] & 0x7f) << 8) | d[3]) * 0.1;
      if (d[2] & 0x80) f *= -1;
    }
    f = f32(f);
    return S ? this.convertCtoF(f) : f;
  }
  *readHumidity(force = false) {
    if (!(yield* this.read(force))) return NaN;
    const d = this._data;
    return f32(this._type === 11 || this._type === 12 ? d[0] + d[1] * 0.1 : ((d[0] << 8) | d[1]) * 0.1);
  }
  convertCtoF(c) { return f32(c * 1.8 + 32); }
  convertFtoC(f) { return f32((f - 32) * 0.55555); }
  /** Rothfusz regression with the NWS adjustments, as in the library. */
  /** computeHeatIndex(isFahrenheit = true) reads the sensor; computeHeatIndex(t, h, isFahrenheit = true) does not. */
  *computeHeatIndex(...a) {
    if (a.length >= 2) return this._heat(a[0], a[1], a[2] ?? true);
    const isF = a.length ? !!a[0] : true;
    const t = yield* this.readTemperature(isF);
    const h = yield* this.readHumidity();
    return this._heat(t, h, isF);
  }
  _heat(temperature, rh, isF) {
    const T = isF ? temperature : temperature * 1.8 + 32;
    let hi = 0.5 * (T + 61.0 + (T - 68.0) * 1.2 + rh * 0.094);
    if (hi > 79) {
      hi = -42.379 + 2.04901523 * T + 10.14333127 * rh - 0.22475541 * T * rh - 0.00683783 * T * T - 0.05481717 * rh * rh +
        0.00122874 * T * T * rh + 0.00085282 * T * rh * rh - 0.00000199 * T * T * rh * rh;
      if (rh < 13 && T >= 80 && T <= 112) hi -= (13 - rh) * 0.25 * Math.sqrt((17 - Math.abs(T - 95)) * 0.05882);
      else if (rh > 85 && T >= 80 && T <= 87) hi += (rh - 85) * 0.1 * ((87 - T) * 0.2);
    }
    return f32(isF ? hi : (hi - 32) * 0.55555);
  }
}

// ---------- HX711 ----------
const HX_GAIN = { 128: 1, 64: 3, 32: 2 };
const HX_GAIN_OF = { 1: 128, 3: 64, 2: 32 };

class HX711 extends Lib {
  constructor(ctx) {
    super(ctx);
    this._dout = -1; this._sck = -1;
    this._gain = 1;
    this._offset = 0;
    this._scale = 1;
  }
  begin(dout, sck, gain = 128) {
    this._dout = dout; this._sck = sck;
    this._hal.pinMode(sck, OUTPUT);
    this._hal.pinMode(dout, INPUT_PULLUP);
    this.set_gain(gain);
  }
  set_gain(gain) { if (HX_GAIN[gain]) this._gain = HX_GAIN[gain]; }
  is_ready() { return this._dout >= 0 && this._hal.digitalRead(this._dout) === LOW; }
  *wait_ready(delayMs = 0) {
    const start = millis(this._ctx);
    while (!this.is_ready()) {
      if (((millis(this._ctx) - start) >>> 0) > 1000) this._noData();
      yield* sleep(this._ctx, delayMs > 0 ? delayMs * 1000 : 100);
    }
  }
  *wait_ready_retry(retries = 3, delayMs = 0) {
    for (let count = 0; count < retries; count++) {
      if (this.is_ready()) return true;
      yield* sleep(this._ctx, delayMs > 0 ? delayMs * 1000 : 100);
    }
    return false;
  }
  *wait_ready_timeout(timeout = 1000, delayMs = 0) {
    const start = millis(this._ctx);
    while (((millis(this._ctx) - start) >>> 0) < timeout) {
      if (this.is_ready()) return true;
      yield* sleep(this._ctx, delayMs > 0 ? delayMs * 1000 : 100);
    }
    return false;
  }
  _noData() {
    this._hint(this._dout < 0
      ? 'scale.read() was called before scale.begin(DOUT, SCK). Call begin() in setup() first.'
      : `The HX711 never reports a reading (DOUT pin ${this._dout} stays HIGH), so read() waits forever. Check DT/SCK wiring, VCC and GND.`);
  }
  *read() {
    yield* this.wait_ready();
    // 24 data clocks + 1..3 gain clocks with interrupts off (shiftIn on a 16 MHz AVR: ~7 µs per clock)
    const v = this._hal.protocol('hx711', { dout: this._dout, sck: this._sck }, { gain: HX_GAIN_OF[this._gain] });
    cpu(this._ctx, 7 * (24 + this._gain));
    if (v === null || v === undefined) { this._noData(); return 0; }
    // replicate bit 23 into the top byte: 24-bit two's complement → 32-bit long
    return ((v & 0xffffff) << 8) >> 8;
  }
  *read_average(times = 10) {
    let sum = 0;
    for (let i = 0; i < times; i++) sum += yield* this.read();
    return Math.trunc(sum / times) | 0;
  }
  *get_value(times = 1) { return (yield* this.read_average(times)) - this._offset; }
  *get_units(times = 1) { return f32((yield* this.get_value(times)) / this._scale); }
  *tare(times = 10) { this.set_offset(yield* this.read_average(times)); }
  set_scale(scale = 1) { this._scale = f32(scale); }
  get_scale() { return this._scale; }
  set_offset(offset = 0) { this._offset = offset | 0; }
  get_offset() { return this._offset; }
  power_down() { this._hal.digitalWrite(this._sck, LOW); this._hal.digitalWrite(this._sck, HIGH); }
  power_up() { this._hal.digitalWrite(this._sck, LOW); }
}

// ---------- NewPing ----------
const NP = { MAX_SENSOR_DISTANCE: 500, US_ROUNDTRIP_CM: 57, US_ROUNDTRIP_IN: 146, TRIGGER_WIDTH: 12, MAX_SENSOR_DELAY: 5800, NO_ECHO: 0, PING_MEDIAN_DELAY: 30000, ECHO_TIMER_FREQ: 24 };
// Timer mode: the library has one timer (Timer2 on the Uno/Nano/Mega) for every NewPing object, so starting a timer
// replaces the one running. The real library only compiles it on AVR boards (TIMER_ENABLED is false elsewhere).
const npTimer = ctx => shared(ctx, 'NewPing.timer', () => ({ id: null }));
function npTimerStart(ctx, us, fn) {
  if (!isAVR(ctx)) {
    const T = npTimer(ctx);
    if (!T.said) {
      T.said = true;
      ctx.hal.log('error', "NewPing's timer mode (ping_timer, timer_us, timer_ms) only exists on AVR boards (Uno, Nano, Mega): on this board the real library does not have it, so the sketch would not compile. Measure in loop() instead: call sonar.ping_cm() every 50 ms, timed with millis().");
    }
    return;
  }
  const rt = ctx.rt || ctx.hal.rt, T = npTimer(ctx);
  if (T.id !== null) rt?.cancel(T.id);
  T.id = rt && typeof fn === 'function' ? rt.every(Math.max(1, us), fn) : null;
}
function npTimerStop(ctx) {
  const rt = ctx.rt || ctx.hal.rt, T = npTimer(ctx);
  if (T.id !== null) rt?.cancel(T.id);
  T.id = null;
}

class NewPing extends Lib {
  constructor(ctx, trigger, echo, maxCm = NP.MAX_SENSOR_DISTANCE) {
    super(ctx);
    this._trig = trigger;
    this._echo = echo;
    this._onePin = trigger === echo;
    this.ping_result = 0;
    this._maxTime = null; this._echoEnd = 0;
    this.set_max_distance(maxCm);
    ctx.hal.pinMode(echo, INPUT);
    ctx.hal.pinMode(trigger, OUTPUT);
  }
  set_max_distance(maxCm = NP.MAX_SENSOR_DISTANCE) {
    this._maxEchoTime = Math.min(maxCm + 1, NP.MAX_SENSOR_DISTANCE + 1) * NP.US_ROUNDTRIP_CM;
  }
  _overhead() { return isAVR(this._ctx) ? 5 : 1; }
  /** Trigger pulse, then measure the echo. Returns the echo time in µs, 0 when nothing came back. */
  ping(maxCm = 0) {
    if (maxCm > 0) this.set_max_distance(maxCm);
    const hal = this._hal;
    if (this._onePin) hal.pinMode(this._trig, OUTPUT);
    hal.digitalWrite(this._trig, LOW);
    advance(this._ctx, 4);
    hal.digitalWrite(this._trig, HIGH);
    advance(this._ctx, NP.TRIGGER_WIDTH);
    hal.digitalWrite(this._trig, LOW);
    if (this._onePin) hal.pinMode(this._trig, INPUT);
    if (hal.digitalRead(this._echo) === HIGH) return NP.NO_ECHO; // previous ping still echoing
    const width = hal.pulseIn(this._echo, HIGH, this._maxEchoTime + NP.MAX_SENSOR_DELAY);
    if (!width || width > this._maxEchoTime) return NP.NO_ECHO;
    return Math.max(0, Math.round(width) - this._overhead()) >>> 0;
  }
  ping_cm(maxCm = 0) { return Math.trunc(this.ping(maxCm) / NP.US_ROUNDTRIP_CM); }
  ping_in(maxCm = 0) { return Math.trunc(this.ping(maxCm) / NP.US_ROUNDTRIP_IN); }
  *ping_median(it = 5, maxCm = 0) {
    const uS = [NP.NO_ECHO];
    let i = 0;
    while (i < it) {
      const t = micros(this._ctx);
      const last = this.ping(maxCm);
      if (last !== NP.NO_ECHO) {
        let j = i;
        if (i > 0) for (; j > 0 && uS[j - 1] < last; j--) uS[j] = uS[j - 1];
        else j = 0;
        uS[j] = last;
        i++;
      } else it--;
      const spent = (micros(this._ctx) - t) >>> 0;
      if (i < it && spent < NP.PING_MEDIAN_DELAY) yield* sleep(this._ctx, Math.trunc((NP.PING_MEDIAN_DELAY - spent) / 1000) * 1000);
    }
    return uS[it >> 1] ?? NP.NO_ECHO;
  }
  convert_cm(echoTime) { return Math.trunc((echoTime >>> 0) / NP.US_ROUNDTRIP_CM); }
  convert_in(echoTime) { return Math.trunc((echoTime >>> 0) / NP.US_ROUNDTRIP_IN); }

  // ---- timer mode ----
  // When the echo starts and ends (absolute µs), asked of the sensor without letting time pass: pulseIn() returns the
  // pulse width after the wait, and the clock is wound back to where it was. null = no echo pulse at all.
  _echoWindow() {
    const ctx = this._ctx, rt = ctx.rt || this._hal.rt, t0 = nowUs(ctx);
    const width = this._hal.pulseIn(this._echo, HIGH, 100000);
    const t1 = nowUs(ctx);
    if (rt && t1 > t0) rt.advance(t0 - t1);
    return width > 0 ? { start: t1 - width, end: t1 } : null;
  }
  // ping_trigger(): the trigger pulse, then wait (blocking, like the library) until the echo starts
  _pingTrigger() {
    const hal = this._hal;
    if (this._onePin) hal.pinMode(this._trig, OUTPUT);
    hal.digitalWrite(this._trig, LOW);
    advance(this._ctx, 4);
    hal.digitalWrite(this._trig, HIGH);
    advance(this._ctx, NP.TRIGGER_WIDTH);
    hal.digitalWrite(this._trig, LOW);
    if (this._onePin) hal.pinMode(this._trig, INPUT);
    if (hal.digitalRead(this._echo) === HIGH) return false;           // the previous ping is still echoing
    const now = nowUs(this._ctx), startBy = now + this._maxEchoTime + NP.MAX_SENSOR_DELAY;
    const w = this._echoWindow();
    if (!w || w.start > startBy) { advance(this._ctx, startBy - now); return false; }   // took too long to start
    advance(this._ctx, w.start - now);
    this._echoEnd = w.end;
    this._maxTime = nowUs(this._ctx) + this._maxEchoTime;
    return true;
  }
  ping_timer(fn, maxCm = 0) {
    if (!isAVR(this._ctx)) return npTimerStart(this._ctx, 0, null);
    if (maxCm > 0) this.set_max_distance(maxCm);
    if (!this._pingTrigger()) return;
    npTimerStart(this._ctx, NP.ECHO_TIMER_FREQ, fn);
  }
  // called from the timer function: true once the echo has ended (ping_result = echo time in µs); false while it lasts
  check_timer() {
    const now = nowUs(this._ctx);
    if (this._maxTime == null || now > this._maxTime) { npTimerStop(this._ctx); return false; }   // out of range: give up
    if (now < this._echoEnd) return false;
    npTimerStop(this._ctx);
    this.ping_result = Math.max(0, Math.floor(now - (this._maxTime - this._maxEchoTime)) - (isAVR(this._ctx) ? 13 : 1)) >>> 0;
    this._maxTime = null;
    return true;
  }
  timer_us(us, fn) { npTimerStart(this._ctx, us >>> 0, fn); }
  timer_ms(ms, fn) { npTimerStart(this._ctx, (ms >>> 0) * 1000, fn); }
  timer_stop() { npTimerStop(this._ctx); }
}

// ---------- BMP280 ----------
const BMP = { DIG_T1: 0x88, CHIPID: 0xd0, SOFTRESET: 0xe0, STATUS: 0xf3, CONTROL: 0xf4, CONFIG: 0xf5, PRESSUREDATA: 0xf7, TEMPDATA: 0xfa };

class Adafruit_BMP280 extends Lib {
  constructor(ctx, wire) {
    super(ctx);
    if (typeof wire === 'number') this._hint('This simulator wires the BMP280 over I2C only. Use Adafruit_BMP280 bmp; (no SPI pins).');
    this._wire = getWire(ctx, typeof wire === 'number' ? undefined : wire);
    this._dev = null;
    this._sensorID = 0;
    this._cal = null;
    this._tFine = 0;
    this._meas = 0; this._config = 0;
  }
  *begin(addr = 0x77, chipid = 0x58) {
    this._dev = new I2CDevice(this._wire, addr);
    if (!this._dev.begin()) {
      this._hint(addr === 0x77
        ? 'No BMP280 answered at 0x77. Most BMP280 modules use 0x76: try bmp.begin(0x76).'
        : `No BMP280 answered at 0x${addr.toString(16)}. Check SDA/SCL, power (3.3 V) and GND.`);
      return false;
    }
    this._sensorID = this._dev.read8(BMP.CHIPID) ?? 0;
    if (this._sensorID !== chipid) {
      this._hint(this._sensorID === 0x60
        ? 'This chip is a BME280 (chip id 0x60), not a BMP280. Use a BME280 library, or begin(addr, 0x60) to read it as a BMP280.'
        : `The chip at 0x${addr.toString(16)} has id 0x${this._sensorID.toString(16)}, not 0x58, so it is not a BMP280.`);
      return false;
    }
    this._readCoefficients();
    this.setSampling();
    yield* sleep(this._ctx, 100000);
    return true;
  }
  _readCoefficients() {
    const b = this._dev.readReg(BMP.DIG_T1, 24) || new Array(24).fill(0);
    const u = i => b[i] | (b[i + 1] << 8), s = i => i16(u(i));
    this._cal = { T1: u(0), T2: s(2), T3: s(4), P1: u(6), P2: s(8), P3: s(10), P4: s(12), P5: s(14), P6: s(16), P7: s(18), P8: s(20), P9: s(22) };
  }
  setSampling(mode = 3, tempSampling = 5, pressSampling = 5, filter = 0, duration = 0) {
    if (!this._dev) return;
    this._mode = mode;
    this._meas = ((tempSampling & 7) << 5) | ((pressSampling & 7) << 2) | (mode & 3);
    this._config = ((duration & 7) << 5) | ((filter & 7) << 2);
    this._dev.write8(BMP.CONFIG, this._config);
    this._dev.write8(BMP.CONTROL, this._meas);
  }
  _read24(reg) {
    const b = this._dev.readReg(reg, 3);
    return b ? (b[0] << 16) | (b[1] << 8) | b[2] : 0x800000;
  }
  /** Bosch's integer compensation, °C. Also refreshes t_fine for the pressure formula. */
  readTemperature() {
    if (!this._sensorID || !this._cal) return NaN;
    const c = this._cal;
    const adcT = this._read24(BMP.TEMPDATA) >> 4;
    const var1 = Math.imul((adcT >> 3) - (c.T1 << 1), c.T2) >> 11;
    const d = (adcT >> 4) - c.T1;
    const var2 = Math.imul(Math.imul(d, d) >> 12, c.T3) >> 14;
    this._tFine = (var1 + var2) | 0;
    const T = (Math.imul(this._tFine, 5) + 128) >> 8;
    return f32(f32(T) / 100);
  }
  /** Bosch's 64-bit integer compensation, Pa. */
  readPressure() {
    if (!this._sensorID || !this._cal) return NaN;
    this.readTemperature();
    const c = this._cal, B = BigInt;
    const adcP = B(this._read24(BMP.PRESSUREDATA) >> 4);
    let var1 = B(this._tFine) - 128000n;
    let var2 = var1 * var1 * B(c.P6);
    var2 += (var1 * B(c.P5)) << 17n;
    var2 += B(c.P4) << 35n;
    var1 = ((var1 * var1 * B(c.P3)) >> 8n) + ((var1 * B(c.P2)) << 12n);
    var1 = (((1n << 47n) + var1) * B(c.P1)) >> 33n;
    if (var1 === 0n) return 0;
    let p = 1048576n - adcP;
    p = (((p << 31n) - var2) * 3125n) / var1;
    var1 = (B(c.P9) * (p >> 13n) * (p >> 13n)) >> 25n;
    var2 = (B(c.P8) * p) >> 19n;
    p = ((p + var1 + var2) >> 8n) + (B(c.P7) << 4n);
    return f32(f32(Number(p)) / 256);
  }
  readAltitude(seaLevelhPa = 1013.25) {
    const pressure = f32(this.readPressure() / 100);
    return f32(44330 * (1.0 - Math.pow(pressure / seaLevelhPa, 0.1903)));
  }
  seaLevelForAltitude(altitude, atmospheric) { return f32(atmospheric / Math.pow(1.0 - altitude / 44330.0, 5.255)); }
  waterBoilingPoint(pressure) { return f32((234.175 * Math.log(pressure / 6.1078)) / (17.08085 - Math.log(pressure / 6.1078))); }
  *takeForcedMeasurement() {
    if (!this._dev || this._mode !== 1) return false;
    this._dev.write8(BMP.CONTROL, this._meas);
    for (let i = 0; i < 1000 && (this._dev.read8(BMP.STATUS) ?? 0) & 0x08; i++) yield* sleep(this._ctx, 1000);
    return true;
  }
  getStatus() { return this._dev ? this._dev.read8(BMP.STATUS) ?? 0 : 0; }
  sensorID() { return this._sensorID; }
  reset() { if (this._dev) this._dev.write8(BMP.SOFTRESET, 0xb6); }
}

// ---------- INA219 ----------
const INA = { CONFIG: 0x00, SHUNTVOLTAGE: 0x01, BUSVOLTAGE: 0x02, POWER: 0x03, CURRENT: 0x04, CALIBRATION: 0x05 };
const INA_CAL = {
  '32V_2A': { cal: 4096, config: 0x399f, divider: 10, power: 2 },
  '32V_1A': { cal: 10240, config: 0x399f, divider: 25, power: 0.8 },
  '16V_400mA': { cal: 8192, config: 0x019f, divider: 20, power: 1 },
};

class Adafruit_INA219 extends Lib {
  constructor(ctx, addr = 0x40) {
    super(ctx);
    this._addr = addr;
    this._dev = null;
    this._calValue = 0; this._divider = 0; this._powerMul = 0;
    this._success = false;
  }
  begin(wire) {
    this._dev = new I2CDevice(getWire(this._ctx, wire), this._addr);
    if (!this._dev.begin()) {
      this._hint(`No INA219 answered at 0x${this._addr.toString(16)}. Check SDA/SCL, VCC and GND; with A0/A1 open the address is 0x40.`);
      return false;
    }
    this._setCal(INA_CAL['32V_2A']);
    return true;
  }
  _write16(reg, v) { this._success = !!this._dev && this._dev.write([reg, (v >> 8) & 0xff, v & 0xff]); }
  _read16(reg) {
    const b = this._dev ? this._dev.readReg(reg, 2) : null;
    this._success = !!b;
    return b ? (b[0] << 8) | b[1] : 0;
  }
  _setCal(c) {
    this._calValue = c.cal; this._divider = c.divider; this._powerMul = c.power;
    this._write16(INA.CALIBRATION, c.cal);
    this._write16(INA.CONFIG, c.config);
  }
  setCalibration_32V_2A() { this._setCal(INA_CAL['32V_2A']); }
  setCalibration_32V_1A() { this._setCal(INA_CAL['32V_1A']); }
  setCalibration_16V_400mA() { this._setCal(INA_CAL['16V_400mA']); }
  getBusVoltage_raw() { return i16((this._read16(INA.BUSVOLTAGE) >> 3) * 4); }
  getShuntVoltage_raw() { return i16(this._read16(INA.SHUNTVOLTAGE)); }
  getCurrent_raw() {
    // the library rewrites calibration first, in case a current spike reset the chip
    this._write16(INA.CALIBRATION, this._calValue);
    return i16(this._read16(INA.CURRENT));
  }
  getPower_raw() {
    this._write16(INA.CALIBRATION, this._calValue);
    return i16(this._read16(INA.POWER));
  }
  getShuntVoltage_mV() { return f32(this.getShuntVoltage_raw() * 0.01); }
  getBusVoltage_V() { return f32(this.getBusVoltage_raw() * 0.001); }
  getCurrent_mA() { return f32(this.getCurrent_raw() / this._divider); }
  getPower_mW() { return f32(this.getPower_raw() * this._powerMul); }
  powerSave(on) {
    const v = this._read16(INA.CONFIG);
    this._write16(INA.CONFIG, (v & ~0x07) | (on ? 0x00 : 0x07));
  }
  success() { return this._success; }
}

export const SENSOR_LIBS = {
  'DHT.h': {
    classes: {
      DHT: def(DHT, {
        begin: 'void', read: 'bool', readTemperature: 'float', readHumidity: 'float', convertCtoF: 'float', convertFtoC: 'float',
        computeHeatIndex: 'float',
      }),
    },
    constants: { DHT11: 11, DHT12: 12, DHT21: 21, DHT22: 22, AM2301: 21 },
    doc: 'DHT11 / DHT22 temperature + humidity: DHT dht(2, DHT22); dht.begin(); dht.readTemperature() (°C), dht.readHumidity() (%). NAN means no answer.',
  },
  'HX711.h': {
    classes: {
      HX711: def(HX711, {
        begin: 'void', set_gain: 'void', is_ready: 'bool', wait_ready: 'void', wait_ready_retry: 'bool', wait_ready_timeout: 'bool',
        read: 'long', read_average: 'long', get_value: 'double', get_units: 'float', tare: 'void', set_scale: 'void',
        get_scale: 'float', set_offset: 'void', get_offset: 'long', power_down: 'void', power_up: 'void',
      }),
    },
    doc: 'Load-cell amplifier: HX711 scale; scale.begin(DOUT, SCK); scale.set_scale(factor); scale.tare(); scale.get_units(10).',
  },
  'NewPing.h': {
    classes: {
      NewPing: def(NewPing, {
        ping: 'unsigned long', ping_cm: 'unsigned long', ping_in: 'unsigned long', ping_median: 'unsigned long',
        convert_cm: 'unsigned int', convert_in: 'unsigned int', set_max_distance: 'void',
        ping_timer: 'void', check_timer: 'bool', timer_us: 'void', timer_ms: 'void', timer_stop: 'void',
      }, {
        fields: { ping_result: 'unsigned long' },
        statics: {
          convert_cm: { ret: 'unsigned int', fn: (ctx, us) => Math.trunc((us >>> 0) / NP.US_ROUNDTRIP_CM) },
          convert_in: { ret: 'unsigned int', fn: (ctx, us) => Math.trunc((us >>> 0) / NP.US_ROUNDTRIP_IN) },
          timer_us: { ret: 'void', fn: (ctx, us, f) => npTimerStart(ctx, us >>> 0, f) },
          timer_ms: { ret: 'void', fn: (ctx, ms, f) => npTimerStart(ctx, (ms >>> 0) * 1000, f) },
          timer_stop: { ret: 'void', fn: ctx => npTimerStop(ctx) },
        },
      }),
    },
    constants: { ...NP },
    doc: 'HC-SR04 ultrasonic: NewPing sonar(TRIG, ECHO, 200); sonar.ping_cm() returns whole cm, 0 = no echo in range. Timer mode (Uno/Nano/Mega): sonar.ping_timer(echoCheck); in echoCheck() if (sonar.check_timer()) use sonar.ping_result / US_ROUNDTRIP_CM.',
  },
  'Adafruit_BMP280.h': {
    classes: {
      Adafruit_BMP280: def(Adafruit_BMP280, {
        begin: 'bool', setSampling: 'void', readTemperature: 'float', readPressure: 'float', readAltitude: 'float',
        seaLevelForAltitude: 'float', waterBoilingPoint: 'float', takeForcedMeasurement: 'bool', getStatus: 'uint8_t',
        sensorID: 'uint8_t', reset: 'void',
      }, {
        statics: {
          SAMPLING_NONE: 0, SAMPLING_X1: 1, SAMPLING_X2: 2, SAMPLING_X4: 3, SAMPLING_X8: 4, SAMPLING_X16: 5,
          MODE_SLEEP: 0, MODE_FORCED: 1, MODE_NORMAL: 3, MODE_SOFT_RESET_CODE: 0xb6,
          FILTER_OFF: 0, FILTER_X2: 1, FILTER_X4: 2, FILTER_X8: 3, FILTER_X16: 4,
          STANDBY_MS_1: 0, STANDBY_MS_63: 1, STANDBY_MS_125: 2, STANDBY_MS_250: 3, STANDBY_MS_500: 4, STANDBY_MS_1000: 5,
          STANDBY_MS_2000: 6, STANDBY_MS_4000: 7,
        },
      }),
    },
    constants: { BMP280_ADDRESS: 0x77, BMP280_ADDRESS_ALT: 0x76, BMP280_CHIPID: 0x58 },
    requires: ['Wire.h', 'Adafruit_Sensor.h'],
    doc: 'BMP280 pressure + temperature: if (!bmp.begin(0x76)) …; bmp.readTemperature() (°C), bmp.readPressure() (Pa), bmp.readAltitude(1013.25) (m).',
  },
  'Adafruit_INA219.h': {
    classes: {
      Adafruit_INA219: def(Adafruit_INA219, {
        begin: 'bool', setCalibration_32V_2A: 'void', setCalibration_32V_1A: 'void', setCalibration_16V_400mA: 'void',
        getBusVoltage_raw: 'int16_t', getShuntVoltage_raw: 'int16_t', getCurrent_raw: 'int16_t', getPower_raw: 'int16_t',
        getShuntVoltage_mV: 'float', getBusVoltage_V: 'float', getCurrent_mA: 'float', getPower_mW: 'float', powerSave: 'void',
        success: 'bool',
      }),
    },
    constants: { INA219_ADDRESS: 0x40 },
    requires: ['Wire.h'],
    doc: 'INA219 current / voltage monitor: ina219.begin(); ina219.getBusVoltage_V(), getCurrent_mA(), getPower_mW().',
  },
};
