// I2C modules with real register maps: MPU6050, PCA9685, BMP280, INA219, VL53L0X (simplified map, see below).
// The HAL finds a device by i2c.addr(dev) on the bus of its SDA/SCL pins and calls write(dev, bytes) / read(dev, n).
// A write's first byte is the register pointer; reads continue from the pointer (auto-increment where the chip does).
import {
  clamp, fin, fV, fA, fW, hex, keep, handles, setEl, vd, cur, rail, sink, ledTo, input, flag, damage, stress,
  powerEdge, supply, loadRow, envDefaults, rng, gauss, outPin, setOut,
} from './util.js';

const s16 = v => { v = Math.round(v); return v < -32768 ? -32768 : v > 32767 ? 32767 : v; };
const put16 = (regs, a, v) => { v &= 0xffff; regs[a] = v >> 8; regs[a + 1] = v & 0xff; };
const get16s = (regs, a) => { const v = (regs[a] << 8) | regs[a + 1]; return v & 0x8000 ? v - 0x10000 : v; };

// ---------------------------------------------------------------------------------------------------------------
// MPU6050 (GY-521 board: 3.3 V LDO, 4.7 kΩ pull-ups on SDA/SCL to 3.3 V, 4.7 kΩ pull-down on AD0, power LED).
// Registers: SMPLRT_DIV 0x19, CONFIG 0x1A (DLPF), GYRO_CONFIG 0x1B, ACCEL_CONFIG 0x1C, INT_ENABLE 0x38,
// INT_STATUS 0x3A, ACCEL_XOUT_H 0x3B…GYRO_ZOUT_L 0x48 (big-endian int16, temp = raw/340 + 36.53), PWR_MGMT_1 0x6B
// (reset 0x40: SLEEP set, data reads 0 until cleared), WHO_AM_I 0x75 = 0x68. User offset registers (i2cdevlib's
// set*Offset): XA/YA/ZA_OFFS 0x06–0x0B (1/2048 g per LSB, factory-trimmed values), XG/YG/ZG_OFFS_USR 0x13–0x18
// (1/32.8 °/s per LSB). FIFO and the DMP are not simulated (FIFO_COUNT reads 0).
// env: ax, ay, az (g), gx, gy, gz (°/s), tempC — or written by the physics when the IMU sits on a kit.
const ACCEL_LSB = [16384, 8192, 4096, 2048], GYRO_LSB = [131, 65.5, 32.8, 16.4];
const DLPF_BW = [260, 184, 94, 44, 21, 10, 5, 260];
function mpuReset(dev, ctx) {
  const st = dev.state, r = rng(dev, ctx);
  st.regs = new Uint8Array(128);
  st.regs[0x6b] = 0x40; st.regs[0x75] = 0x68;
  // factory accel trim (arbitrary per chip, reloaded on every reset) and the chip's real zero errors
  st.factory = st.factory || [0, 1, 2].map(() => Math.round((r() - 0.5) * 6000) & ~1);
  for (let k = 0; k < 3; k++) put16(st.regs, 0x06 + 2 * k, st.factory[k]);
  st.bias = st.bias || { a: [0, 1, 2].map(() => (r() - 0.5) * 0.08), g: [0, 1, 2].map(() => (r() - 0.5) * 4) };
  st.ptr = 0;
}
function mpuSample(dev) {
  const st = dev.state, R = st.regs, e = dev.env, r = st.noise;
  if (R[0x6b] & 0x40) return;                                    // asleep: data registers keep their old values
  const afs = (R[0x1c] >> 3) & 3, gfs = (R[0x1b] >> 3) & 3, bw = DLPF_BW[R[0x1a] & 7];
  const an = 400e-6 * Math.sqrt(bw), gn = 0.005 * Math.sqrt(bw);  // noise density × √bandwidth
  const acc = [fin(e.ax), fin(e.ay), fin(e.az)], gyr = [fin(e.gx), fin(e.gy), fin(e.gz)];
  for (let k = 0; k < 3; k++) {
    const user = (get16s(R, 0x06 + 2 * k) - st.factory[k]) / 2048;
    put16(R, 0x3b + 2 * k, s16((acc[k] + st.bias.a[k] + user + an * gauss(r)) * ACCEL_LSB[afs]));
    const guser = get16s(R, 0x13 + 2 * k) / 32.8;
    put16(R, 0x43 + 2 * k, s16((gyr[k] + st.bias.g[k] + guser + gn * gauss(r)) * GYRO_LSB[gfs]));
  }
  const tc = e.tempC ?? 25;
  put16(R, 0x41, (R[0x6b] & 0x08) ? 0 : s16((tc + 2 - 36.53) * 340));   // the die runs ~2 °C above ambient
  R[0x3a] |= 0x01;
}
const mpu6050 = {
  init(dev, ctx) {
    envDefaults(dev, { ax: 0, ay: 0, az: 1, gx: 0, gy: 0, gz: 0, tempC: 25 });
    dev.state.noise = rng(dev, ctx);
    mpuReset(dev, ctx);
    dev.state.addr = 0x68;
  },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    const v33 = E.node('v33');
    E.REG(vcc, v33, 'GND', { vout: 3.3, imax: 0.15, dropout: 0.2, iq: 1e-4, kind: 'linear' });
    E.R('SDA', v33, 4700); E.R('SCL', v33, 4700);
    E.R('AD0', 'GND', 4700);
    ledTo(E, v33, 'GND', 2200, 'red', 'pwr');
    const st = dev.state;
    E.LOAD(v33, 'GND', sink(() => (st.regs[0x6b] & 0x40 ? 6e-6 : 0.0039), 2));
    const INT = outPin(E, 'INT', v33, 'GND', { level: 0 });
    keep(dev, E, { sense, v33, INT });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense);
    st.v33 = fin(S.vd(h.v33, 'GND'));
    const ok = supply(dev, ctx, st.vcc, { min: 3.0, max: 5.5, abs: 6.5, on: 2.6, use: '3.3 V or 5 V' }) && st.v33 > 2.3;
    powerEdge(dev, ok, () => mpuReset(dev, ctx));
    st.addr = vd(S, 'AD0', 'GND') > 1.6 ? 0x69 : 0x68;
  },
  step(dev, dt, ctx) {
    // INT pulses (50 µs, active high) at the sample rate while INT_ENABLE.DATA_RDY_EN is set
    const st = dev.state, R = st.regs, on = dev.status.powered && (R[0x38] & 1) && !(R[0x6b] & 0x40);
    const rate = on ? ((R[0x1a] & 7) === 0 || (R[0x1a] & 7) === 7 ? 8000 : 1000) / (1 + R[0x19]) : 0;
    const key = dev.status.powered ? rate : -1;
    if (st.intKey === key) return;
    st.intKey = key;
    const duty = Math.min(0.5, 50e-6 * rate);
    setEl(dev, 'INT', { duty }, ctx);
    ctx.drive(dev, 'INT', !dev.status.powered ? null : on ? { level: 0, freq: rate, duty, pulseUs: 50, periodUs: 1e6 / rate } : { level: 0 });
  },
  i2c: {
    addr: dev => dev.state.addr ?? 0x68,
    write(dev, bytes) {
      if (!dev.status.powered) return false;
      const st = dev.state, R = st.regs;
      if (!bytes.length) return true;
      st.ptr = bytes[0] & 0x7f;
      for (let k = 1; k < bytes.length; k++) {
        const a = st.ptr, b = bytes[k] & 0xff;
        if (a === 0x6b && (b & 0x80)) mpuReset(dev);
        else if (a !== 0x75 && !(a >= 0x3a && a <= 0x60) && a !== 0x72 && a !== 0x73) R[a] = b;
        st.ptr = (st.ptr + 1) & 0x7f;
      }
      return true;
    },
    read(dev, n) {
      if (!dev.status.powered) return [];
      const st = dev.state, R = st.regs;
      if (st.ptr <= 0x48 && st.ptr + n > 0x3a) mpuSample(dev);   // a burst over the data registers is one snapshot
      const out = [];
      for (let k = 0; k < n; k++) {
        out.push(R[st.ptr]);
        if (st.ptr === 0x3a) R[0x3a] &= ~0x01;                     // INT_STATUS clears on read
        st.ptr = (st.ptr + 1) & 0x7f;
      }
      return out;
    },
  },
  info(dev) {
    const st = dev.state, R = st.regs, e = dev.env;
    return [['Address', hex(st.addr ?? 0x68)], ['Supply', fV(st.vcc)], ['State', !dev.status.powered ? 'no power' : R[0x6b] & 0x40 ? 'asleep (PWR_MGMT_1 bit 6)' : 'running'],
      ['Range', `±${2 << ((R[0x1c] >> 3) & 3)} g, ±${250 << ((R[0x1b] >> 3) & 3)} °/s`],
      ['Accel', `${fin(e.ax).toFixed(2)}, ${fin(e.ay).toFixed(2)}, ${fin(e.az).toFixed(2)} g`],
      ['Gyro', `${fin(e.gx).toFixed(1)}, ${fin(e.gy).toFixed(1)}, ${fin(e.gz).toFixed(1)} °/s`]];
  },
  power: dev => loadRow(dev, 'IMU ~4 mA + LED'),
};

// ---------------------------------------------------------------------------------------------------------------
// PCA9685 16-channel PWM (Adafruit-style board: 10 kΩ I2C pull-ups to VCC, 220 Ω in series with every output,
// OE pulled low, separate V+ servo rail). MODE1 0x00 (RESTART 7, AI 5, SLEEP 4; reset 0x11), MODE2 0x01 (INVRT 4,
// OUTDRV 2; reset 0x04), LEDn_ON_L 0x06 + 4n … OFF_H, ALL_LED 0xFA–0xFD, PRE_SCALE 0xFE (writable only while SLEEP,
// minimum 3). freq = 25 MHz / (4096 · (prescale + 1)). Without AI every byte of a write lands in the same register.
function pcaReset(dev) {
  const st = dev.state;
  st.regs = new Uint8Array(256);
  const R = st.regs;
  R[0x00] = 0x11; R[0x01] = 0x04; R[0x02] = 0xe2; R[0x03] = 0xe4; R[0x04] = 0xe8; R[0x05] = 0xe0; R[0xfe] = 0x1e;
  for (let c = 0; c < 16; c++) R[0x09 + 4 * c] = 0x10;           // LEDn_OFF_H: full off
  st.ptr = 0; st.restart = false;
  st.ch = Array.from({ length: 16 }, () => null);
}
function pcaDuty(st, c, oe) {
  const R = st.regs, b = 0x06 + 4 * c;
  const on = ((R[b + 1] & 0x0f) << 8) | R[b], off = ((R[b + 3] & 0x0f) << 8) | R[b + 2];
  const fullOn = R[b + 1] & 0x10, fullOff = R[b + 3] & 0x10;
  let duty = fullOff ? 0 : fullOn ? 1 : on === off ? 0 : ((off - on + 4096) % 4096) / 4096;
  if (R[0x00] & 0x10) duty = 0;                                  // oscillator stopped: outputs low
  if (R[0x01] & 0x10) duty = 1 - duty;                           // INVRT
  if (oe) duty = (R[0x01] & 0x03) === 1 ? 1 : 0;                 // OE high: OUTNE decides
  return duty;
}
const pcaFreq = R => 25e6 / (4096 * (R[0xfe] + 1));
function pcaChannel(duty, freq) {
  const periodUs = 1e6 / freq;
  return { level: duty >= 0.5 ? 1 : 0, duty, freq, periodUs, pulseUs: duty > 0 && duty < 1 ? duty * periodUs : 0 };
}
const PCA_PINS = Array.from({ length: 16 }, (_, c) => 'PWM' + c), PCA_OFF = { duty: 0 };
// every write ends here: only a channel whose duty or frequency really changed gets a new signal (no garbage for the
// fifteen that stayed the same)
function pcaUpdate(dev, ctx) {
  const st = dev.state, h = handles(dev);
  const oe = st.oe === 1, on = !!dev.status.powered, freq = on ? pcaFreq(st.regs) : 0;
  for (let c = 0; c < 16; c++) {
    const prev = st.ch[c];
    let s = null;
    if (on) {
      const duty = pcaDuty(st, c, oe);
      if (prev && prev.duty === duty && prev.freq === freq) continue;
      s = pcaChannel(duty, freq);
    } else if (prev === null) continue;
    st.ch[c] = s;
    if (h) setEl(dev, PCA_PINS[c], s ? { duty: s.duty } : PCA_OFF, ctx);
    ctx?.drive?.(dev, PCA_PINS[c], s);
  }
}
const pca9685 = {
  init(dev) { pcaReset(dev); dev.state.oe = 0; },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    E.R('SDA', vcc, 10000); E.R('SCL', vcc, 10000);
    E.R('OE', 'GND', 10000);
    ledTo(E, vcc, 'GND', 1000, 'red', 'pwr');
    E.LOAD(vcc, 'GND', sink(0.006, 2));
    const h = { sense };
    for (let c = 0; c < 16; c++) h['PWM' + c] = E.GPIO('PWM' + c, vcc, 'GND', { mode: 'output', duty: dev.state.ch?.[c]?.duty || 0, rout: 220 });
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense);
    st.vplus = vd(S, 'V+', 'GND');
    const ok = supply(dev, ctx, st.vcc, { min: 2.3, max: 5.5, abs: 6.5, on: 2.3, use: '3.3 V or 5 V logic' });
    powerEdge(dev, ok, () => pcaReset(dev));
    const oe = input(ctx, dev, 'OE', 0).on;
    if (oe !== st.oe || !ok) { st.oe = oe; pcaUpdate(dev, ctx); }
    flag(dev, ctx, 'noVplus', ok && st.vplus < 3.5 && Object.values(st.ch).some(c => c && c.duty > 0), 'Servo pulses are running but the V+ servo terminal has no power.', 'Connect a 5–6 V supply (rated for all your servos) to the V+ / GND terminal block.', 'V+');
    flag(dev, ctx, 'vplusHigh', st.vplus > 6.5, st.vplus > 6.5 ? `V+ is ${fV(st.vplus)}: most hobby servos are rated 4.8–6 V.` : '', 'Feed V+ from a 5 V or 6 V supply (a UBEC or a 5 V adapter).', 'V+');
  },
  i2c: {
    addr: dev => dev.props.address ?? 0x40,
    write(dev, bytes, ctx) {
      if (!dev.status.powered) return false;
      const st = dev.state, R = st.regs;
      if (!bytes.length) return true;
      st.ptr = bytes[0];
      for (let k = 1; k < bytes.length; k++) {
        const a = st.ptr, b = bytes[k] & 0xff;
        if (a === 0x00) {
          if ((R[0] & 0x10) === 0 && (b & 0x10)) st.restart = st.ch.some(c => c && c.duty > 0);
          if (b & 0x80) st.restart = false;
          R[0] = (b & 0x7f) | (st.restart ? 0x80 : 0);
        } else if (a === 0xfe) { if (R[0] & 0x10) R[0xfe] = Math.max(3, b); }
        else if (a >= 0xfa && a <= 0xfd) { for (let c = 0; c < 16; c++) R[0x06 + 4 * c + (a - 0xfa)] = b; }
        else if (a <= 0x45) R[a] = b;
        if (R[0] & 0x20) st.ptr = a === 0x45 ? 0 : (a + 1) & 0xff;   // auto-increment only with MODE1.AI
      }
      pcaUpdate(dev, ctx);                                         // outputs change on the STOP condition
      return true;
    },
    read(dev, n) {
      if (!dev.status.powered) return [];
      const st = dev.state, out = [];
      for (let k = 0; k < n; k++) {
        const a = st.ptr;
        out.push(a >= 0xfa && a <= 0xfd ? 0 : st.regs[a]);
        if (st.regs[0] & 0x20) st.ptr = a === 0x45 ? 0 : (a + 1) & 0xff;
      }
      return out;
    },
  },
  info(dev) {
    const st = dev.state, R = st.regs;
    const rows = [['Address', hex(dev.props.address ?? 0x40)], ['Logic VCC', fV(st.vcc)], ['Servo V+', fV(st.vplus)],
      ['Oscillator', R[0] & 0x10 ? 'asleep (MODE1 SLEEP)' : `${(25e6 / (4096 * (R[0xfe] + 1))).toFixed(1)} Hz`]];
    for (let c = 0; c < 16; c++) {
      const s = st.ch[c];
      if (s && s.duty > 0) rows.push([`Channel ${c}`, s.duty >= 1 ? 'full on' : `${Math.round(s.pulseUs)} µs`]);
    }
    return rows;
  },
  power: dev => loadRow(dev, 'Logic only — servos draw from V+'),
};

// ---------------------------------------------------------------------------------------------------------------
// BMP280 (purple 3.3 V breakout: no regulator, 10 kΩ pull-ups to VCC, CSB pulled up (I2C), SDO pulled down → 0x76).
// id 0xD0 = 0x58, reset 0xE0 (0xB6), status 0xF3 (bit 3 measuring), ctrl_meas 0xF4 (osrs_t 7:5, osrs_p 4:2, mode 1:0),
// config 0xF5, data 0xF7–0xFC (20-bit, MSB first), calibration 0x88–0x9F (little-endian). The device inverts Bosch's
// integer compensation so a library's compensation returns env.tempC / env.pressurePa. The IIR filter is not
// modelled. Pulling CSB low latches the chip into SPI mode until power is cycled (I2C stops answering).
const BMP_CAL = { T1: 27504, T2: 26435, T3: -1000, P1: 36477, P2: -10685, P3: 3024, P4: 2855, P5: 140, P6: -7, P7: 15500, P8: -14600, P9: 6000 };
function bmpT(adc) {
  const { T1, T2, T3 } = BMP_CAL;
  const var1 = ((((adc >> 3) - (T1 << 1))) * T2) >> 11;
  const d = (adc >> 4) - T1;
  const var2 = (((d * d) >> 12) * T3) >> 14;
  const tFine = var1 + var2;
  return { t: ((tFine * 5 + 128) >> 8) / 100, tFine };
}
function bmpP(adc, tFine) {
  const c = BMP_CAL, B = BigInt;
  let var1 = B(tFine) - 128000n;
  let var2 = var1 * var1 * B(c.P6);
  var2 += (var1 * B(c.P5)) << 17n;
  var2 += B(c.P4) << 35n;
  var1 = ((var1 * var1 * B(c.P3)) >> 8n) + ((var1 * B(c.P2)) << 12n);
  var1 = (((1n << 47n) + var1) * B(c.P1)) >> 33n;
  if (var1 === 0n) return 0;
  let p = 1048576n - B(adc);
  p = (((p << 31n) - var2) * 3125n) / var1;
  var1 = (B(c.P9) * (p >> 13n) * (p >> 13n)) >> 25n;
  var2 = (B(c.P8) * p) >> 19n;
  p = ((p + var1 + var2) >> 8n) + (B(c.P7) << 4n);
  return Number(p) / 256;
}
// smallest 20-bit adc whose compensated value reaches the target (f increasing) / largest (f decreasing)
function invert(f, target, increasing) {
  let lo = 0, hi = 0xfffff;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (increasing ? f(mid) < target : f(mid) > target) lo = mid + 1; else hi = mid;
  }
  return lo;
}
const OSRS = [0, 1, 2, 4, 8, 16, 16, 16];
function bmpReset(dev) {
  const st = dev.state, R = (st.regs = new Uint8Array(256));
  const cal = [BMP_CAL.T1, BMP_CAL.T2, BMP_CAL.T3, BMP_CAL.P1, BMP_CAL.P2, BMP_CAL.P3, BMP_CAL.P4, BMP_CAL.P5, BMP_CAL.P6, BMP_CAL.P7, BMP_CAL.P8, BMP_CAL.P9];
  cal.forEach((v, k) => { R[0x88 + 2 * k] = v & 0xff; R[0x89 + 2 * k] = (v >> 8) & 0xff; });
  R[0xd0] = 0x58;
  for (const a of [0xf7, 0xfa]) { R[a] = 0x80; R[a + 1] = 0; R[a + 2] = 0; }
  st.ptr = 0; st.busyUntil = 0; st.pending = false;
}
function bmpConvert(dev) {
  const st = dev.state, R = st.regs, e = dev.env, r = st.noise;
  const codeT = R[0xf4] >> 5, codeP = (R[0xf4] >> 2) & 7, op = OSRS[codeP];
  // resolution: 16 bits at ×1 oversampling … 20 bits at ×16 (the unused low bits read 0)
  const res = code => ~((1 << (5 - Math.min(code, 5))) - 1);
  let tFine = 0;
  if (codeT) {
    const tc = fin(e.tempC ?? 22) + 0.003 * gauss(r);
    const adcT = invert(a => bmpT(a).t, tc, true) & res(codeT);
    tFine = bmpT(adcT).tFine;
    R[0xfa] = adcT >> 12; R[0xfb] = (adcT >> 4) & 0xff; R[0xfc] = (adcT & 0x0f) << 4;
  } else { R[0xfa] = 0x80; R[0xfb] = 0; R[0xfc] = 0; }
  if (codeT && codeP) {
    const pa = fin(e.pressurePa ?? 101325) + 1.3 * gauss(r) * Math.sqrt(16 / op);
    const adcP = invert(a => bmpP(a, tFine), pa, false) & res(codeP);
    R[0xf7] = adcP >> 12; R[0xf8] = (adcP >> 4) & 0xff; R[0xf9] = (adcP & 0x0f) << 4;
  } else { R[0xf7] = 0x80; R[0xf8] = 0; R[0xf9] = 0; }
}
function bmpMeasureUs(R) {
  const ot = OSRS[R[0xf4] >> 5], op = OSRS[(R[0xf4] >> 2) & 7];
  return 1000 + 2000 * ot + (op ? 2000 * op + 500 : 0);
}
function bmpTick(dev, t) {
  const st = dev.state, R = st.regs, mode = R[0xf4] & 3;
  if (st.pending && t >= st.busyUntil) {
    bmpConvert(dev);
    st.pending = false;
    if (mode === 1 || mode === 2) R[0xf4] &= ~3;                  // forced mode returns to sleep
  }
  if ((R[0xf4] & 3) === 3 && !st.pending) {                      // normal mode: measure, stand by, repeat
    const tsb = [0.5, 62.5, 125, 250, 500, 1000, 2000, 4000][R[0xf5] >> 5] * 1000;
    if (t >= (st.nextAt || 0)) { st.pending = true; st.busyUntil = t + bmpMeasureUs(R); st.nextAt = st.busyUntil + tsb; }
  }
  R[0xf3] = st.pending ? 0x08 : 0;
}
const bmp280 = {
  init(dev, ctx) {
    envDefaults(dev, { tempC: 22, pressurePa: 101325 });
    dev.state.noise = rng(dev, ctx);
    bmpReset(dev);
    dev.state.addr = 0x76; dev.state.spi = false;
  },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    E.R('SDA', vcc, 10000); E.R('SCL', vcc, 10000);
    E.R('CSB', vcc, 10000); E.R('SDO', 'GND', 10000);
    const st = dev.state;
    E.LOAD(vcc, 'GND', sink(() => (st.pending ? 7e-4 : 3e-6), 1.5));
    keep(dev, E, { sense });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense);
    const ok = supply(dev, ctx, st.vcc, { min: 1.8, max: 3.6, abs: 4.25, on: 1.71, use: '3.3 V (this breakout has no regulator)' });
    powerEdge(dev, ok, () => { bmpReset(dev); st.spi = false; });
    st.addr = vd(S, 'SDO', 'GND') > 0.7 * st.vcc ? 0x77 : 0x76;
    if (ok && vd(S, 'CSB', 'GND') < 0.3 * st.vcc) st.spi = true;
    flag(dev, ctx, 'spi', ok && st.spi, 'CSB was pulled low, so the BMP280 switched to SPI mode and stopped answering on I2C.', 'Leave CSB unconnected (or tie it to VCC) and power-cycle the sensor.', 'CSB');
  },
  step(dev, dt, ctx) { if (dev.status.powered) bmpTick(dev, ctx.t || 0); },
  i2c: {
    addr: dev => dev.state.addr ?? 0x76,
    write(dev, bytes, ctx) {
      const st = dev.state, R = st.regs;
      if (!dev.status.powered || st.spi) return false;
      if (!bytes.length) return true;
      bmpTick(dev, ctx?.t || 0);
      // I2C writes are register/value pairs
      for (let k = 0; k + 1 < bytes.length; k += 2) {
        const a = bytes[k], b = bytes[k + 1] & 0xff;
        if (a === 0xe0) { if (b === 0xb6) bmpReset(dev); }
        else if (a === 0xf4) {
          R[0xf4] = b;
          if ((b & 3) === 1 || (b & 3) === 2) { st.pending = true; st.busyUntil = (ctx?.t || 0) + bmpMeasureUs(R); }
          else if ((b & 3) === 3) st.nextAt = ctx?.t || 0;
        } else if (a === 0xf5) R[0xf5] = b;
      }
      if (bytes.length % 2 === 1) st.ptr = bytes[bytes.length - 1];
      return true;
    },
    read(dev, n, ctx) {
      const st = dev.state;
      if (!dev.status.powered || st.spi) return [];
      bmpTick(dev, ctx?.t || 0);
      const out = [];
      for (let k = 0; k < n; k++) out.push(st.regs[(st.ptr + k) & 0xff]);
      st.ptr = (st.ptr + n) & 0xff;
      return out;
    },
  },
  info(dev) {
    const st = dev.state, R = st.regs;
    return [['Address', hex(st.addr ?? 0x76)], ['Supply', fV(st.vcc)], ['Mode', ['sleep', 'forced', 'forced', 'normal'][R[0xf4] & 3]],
      ['Air', `${fin(dev.env.tempC).toFixed(1)} °C, ${(fin(dev.env.pressurePa) / 100).toFixed(1)} hPa`]];
  },
  power: dev => loadRow(dev, 'Barometer: microamps'),
};

// ---------------------------------------------------------------------------------------------------------------
// INA219 high-side monitor: 0.1 Ω shunt between VIN+ and VIN−, bus voltage measured at VIN− (to GND).
// Registers (16-bit, MSB first): 0x00 config (reset 0x399F: 32 V range, PGA /8 = ±320 mV, 12-bit, continuous),
// 0x01 shunt voltage (10 µV LSB, signed), 0x02 bus voltage (bits 15–3, 4 mV LSB; CNVR bit 1, OVF bit 0),
// 0x03 power, 0x04 current, 0x05 calibration (bit 0 reads 0). Current = shunt × cal / 4096, power = current × bus / 5000.
const PGA_MV = [40, 80, 160, 320];
function inaReset(dev) { const st = dev.state; st.config = 0x399f; st.cal = 0; st.ptr = 0; }
function inaRegs(dev) {
  const st = dev.state, r = st.noise;
  const pga = PGA_MV[(st.config >> 11) & 3] * 1e-3, fsr = st.config & 0x2000 ? 32 : 16;
  const mode = st.config & 7;
  if (mode === 0 || mode === 4) return st.last || { shunt: 0, bus: 0, cur: 0, pow: 0 };
  let shunt = Math.round(st.vshunt / 10e-6 + (r() - 0.5));
  let ovf = 0;
  const lim = Math.round(pga / 10e-6);
  if (Math.abs(shunt) > lim) { shunt = Math.sign(shunt) * lim; ovf = 1; }
  const busRaw = clamp(Math.round(Math.max(0, st.vbus) / 0.004), 0, Math.round(fsr / 0.004));
  const current = s16(Math.trunc(shunt * st.cal / 4096));
  const pw = Math.min(65535, Math.trunc(Math.abs(current) * busRaw / 5000));
  if (Math.abs(shunt * st.cal / 4096) > 32767) ovf = 1;
  st.last = { shunt, bus: (busRaw << 3) | 0x02 | ovf, cur: current, pow: pw };
  return st.last;
}
const ina219 = {
  init(dev, ctx) { dev.state.noise = rng(dev, ctx); inaReset(dev); Object.assign(dev.state, { vshunt: 0, vbus: 0, iload: 0 }); },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    E.R('SDA', vcc, 10000); E.R('SCL', vcc, 10000);
    E.LOAD(vcc, 'GND', sink(0.001, 1.5));
    const shunt = E.R('VIN+', 'VIN-', 0.1);
    E.R('VIN-', 'GND', 320e3);                                    // bus-voltage input of the chip
    keep(dev, E, { sense, shunt });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense);
    st.iload = cur(S, h.shunt); st.vshunt = vd(S, 'VIN+', 'VIN-'); st.vbus = vd(S, 'VIN-', 'GND');
    const ok = supply(dev, ctx, st.vcc, { min: 3.0, max: 5.5, abs: 6.5, on: 2.7, use: '3.3 V or 5 V' });
    powerEdge(dev, ok, () => inaReset(dev));
    flag(dev, ctx, 'range', Math.abs(st.iload) > 3.2, `${fA(st.iload)} flows through the shunt: the INA219 only measures up to ±3.2 A.`, 'Keep the load under 3.2 A, or use a module with a smaller shunt.', 'VIN+');
    if (stress(dev, 'shuntBurn', Math.abs(st.iload) > 5, dt, 1)) damage(dev, ctx, `The 0.1 Ω shunt burnt out carrying ${fA(st.iload)} (${fW(st.iload ** 2 * 0.1)}).`, 'Measure currents under 3.2 A with this module.', 'VIN+');
    if (stress(dev, 'busHigh', st.vbus > 26 || vd(S, 'VIN+', 'GND') > 26, dt, 0.1)) damage(dev, ctx, 'More than 26 V on VIN+/VIN− destroyed the INA219.', 'Only measure circuits up to 26 V.', 'VIN+');
  },
  i2c: {
    addr: dev => dev.props.address ?? 0x40,
    write(dev, bytes) {
      if (!dev.status.powered) return false;
      const st = dev.state;
      if (!bytes.length) return true;
      st.ptr = bytes[0] & 7;
      if (bytes.length >= 3) {
        const v = ((bytes[1] & 0xff) << 8) | (bytes[2] & 0xff);
        if (st.ptr === 0) { if (v & 0x8000) inaReset(dev); else st.config = v; }
        else if (st.ptr === 5) st.cal = v & 0xfffe;
      }
      return true;
    },
    read(dev, n) {
      if (!dev.status.powered) return [];
      const st = dev.state, r = inaRegs(dev);
      const v = [st.config, r.shunt, r.bus, r.pow, r.cur, st.cal][st.ptr] ?? 0;
      const out = [];
      for (let k = 0; k < n; k++) out.push(k % 2 === 0 ? (v >> 8) & 0xff : v & 0xff);
      return out;
    },
  },
  info(dev) {
    const st = dev.state;
    return [['Address', hex(dev.props.address ?? 0x40)], ['Load current', fA(st.iload)], ['Bus voltage', fV(st.vbus)],
      ['Shunt voltage', `${(st.vshunt * 1e3).toFixed(2)} mV`], ['Calibration', st.cal ? String(st.cal) : 'not set (current reads 0)']];
  },
  power: dev => loadRow(dev, 'Current monitor'),
};

// ---------------------------------------------------------------------------------------------------------------
// VL53L0X time-of-flight, simplified register map shared with the libraries (R-libs):
//   0xC0 model id = 0xEE (0xC1 = 0xAA, 0xC2 = 0x10 revision)
//   0x00 SYSRANGE_START: write 0x01 = one measurement, 0x02 = back-to-back continuous, 0x04 = timed continuous;
//        writing 0x01 while continuous stops it. Reads back 0 once the measurement has started.
//   0x13 RESULT_INTERRUPT_STATUS: & 0x07 ≠ 0 when a result is ready (0x04 = new sample)
//   0x14 RESULT_RANGE_STATUS: bits 6:3 = 11 for a valid range, 4 = out of range (phase fail)
//   0x1E–0x1F range in mm (big-endian, i.e. 0x14 + 10); 8190 when nothing is in range
//   0x0B SYSTEM_INTERRUPT_CLEAR: write 0x01 clears the ready flag
//   0x8A I2C_SLAVE_DEVICE_ADDRESS (extra, as on the real chip): write a new 7-bit address; lost when XSHUT goes
//        low or power is removed — how several sensors share one bus.
//   Any other register just stores what is written. One measurement takes the 33 ms default timing budget.
// Board: 2.8 V regulator, 10 kΩ pull-ups to VIN on SDA/SCL and XSHUT, GPIO1 open-drain interrupt (low = ready).
function vlReset(dev) {
  const st = dev.state, R = (st.regs = new Uint8Array(256));
  R[0xc0] = 0xee; R[0xc1] = 0xaa; R[0xc2] = 0x10; R[0x8a] = 0x29;
  st.addr = 0x29; st.ptr = 0; st.busyUntil = 0; st.measuring = false; st.continuous = false;
}
function vlTick(dev, t) {
  const st = dev.state, R = st.regs;
  if (!st.measuring || t < st.busyUntil) return;
  const d = fin(dev.env.distanceMm ?? 500), r = st.noise;
  let mm, status = 11;
  if (d > 2000) { mm = 8190; status = 4; }
  else mm = Math.round(clamp(d + gauss(r) * (d > 1200 ? 0.03 * d : 0.012 * d + 1), 20, 2000));
  R[0x14] = status << 3; R[0x1e] = mm >> 8; R[0x1f] = mm & 0xff;
  R[0x13] = 0x04;
  st.lastMm = mm;
  if (st.continuous) st.busyUntil = t + 33000; else st.measuring = false;
}
const vl53l0x = {
  init(dev, ctx) { envDefaults(dev, { distanceMm: 500 }); dev.state.noise = rng(dev, ctx); vlReset(dev); },
  build(dev, E) {
    const { n: vin, sense } = rail(E, 'VIN');
    E.R('SDA', vin, 10000); E.R('SCL', vin, 10000); E.R('XSHUT', vin, 10000); E.R('GPIO1', vin, 10000);
    const st = dev.state;
    E.LOAD(vin, 'GND', sink(() => (st.measuring ? 0.019 : 5e-6), 2));
    const GPIO1 = outPin(E, 'GPIO1', vin, 'GND', { od: true });
    keep(dev, E, { sense, GPIO1 });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VIN', 'GND'); st.i = cur(S, h.sense);
    const on = input(ctx, dev, 'XSHUT', 1).on;
    const ok = supply(dev, ctx, st.vcc, { min: 2.6, max: 5.5, abs: 6.5, on: 2.6, use: '3.3 V or 5 V' }, 'VIN') && on === 1;
    powerEdge(dev, ok, () => vlReset(dev));
  },
  step(dev, dt, ctx) {
    if (!dev.status.powered) return;
    vlTick(dev, ctx.t || 0);
    setOut(dev, 'GPIO1', dev.state.regs[0x13] & 0x07 ? 0 : 1, ctx);
  },
  i2c: {
    addr: dev => dev.state.addr ?? 0x29,
    write(dev, bytes, ctx) {
      if (!dev.status.powered) return false;
      const st = dev.state, R = st.regs, t = ctx?.t || 0;
      if (!bytes.length) return true;
      vlTick(dev, t);
      st.ptr = bytes[0];
      for (let k = 1; k < bytes.length; k++) {
        const a = st.ptr, b = bytes[k] & 0xff;
        if (a === 0x00) {
          if (st.continuous && b === 0x01) { st.continuous = false; st.measuring = false; }
          else if (b & 0x06) { st.continuous = true; st.measuring = true; st.busyUntil = t + 33000; }
          else if (b & 0x01) { st.measuring = true; st.busyUntil = t + 33000; }
          R[0x00] = 0;
        } else if (a === 0x0b) { if (b & 0x01) R[0x13] = 0; R[0x0b] = b; }
        else if (a === 0x8a) { R[0x8a] = b & 0x7f; st.addr = b & 0x7f; }
        else if (a !== 0xc0 && a !== 0xc1 && a !== 0xc2) R[a] = b;
        st.ptr = (st.ptr + 1) & 0xff;
      }
      return true;
    },
    read(dev, n, ctx) {
      if (!dev.status.powered) return [];
      const st = dev.state;
      vlTick(dev, ctx?.t || 0);
      const out = [];
      for (let k = 0; k < n; k++) out.push(st.regs[(st.ptr + k) & 0xff]);
      st.ptr = (st.ptr + n) & 0xff;
      return out;
    },
  },
  info(dev) {
    const st = dev.state;
    return [['Address', hex(st.addr ?? 0x29)], ['Supply', fV(st.vcc)], ['State', !dev.status.powered ? 'off (no power or XSHUT low)' : st.continuous ? 'continuous' : st.measuring ? 'measuring' : 'idle'],
      ['Target', `${Math.round(fin(dev.env.distanceMm))} mm`], ['Last reading', st.lastMm != null ? `${st.lastMm} mm` : '—']];
  },
  power: dev => loadRow(dev, 'ToF sensor: ~19 mA while ranging'),
};

export const I2C_DEVICES = { mpu6050, pca9685, bmp280, ina219, vl53l0x };
