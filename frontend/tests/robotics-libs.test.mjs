// Robotics Lab Arduino libraries (src/robotics/libs): exact bytes, pin sequences and timing against a
// recording mock HAL with small device fakes. Run: node tests/robotics-libs.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { LIBS } from '../src/robotics/libs/index.js';
import { crc8 } from '../src/robotics/libs/onewire.js';
import { FONT5X7, glyph } from '../src/robotics/shared/font5x7.js';

// ---------------------------------------------------------------- mock HAL
const BOARDS = {
  uno: { type: 'uno', core: 'avr', cpuMHz: 16, intBits: 16, doubleBits: 32, pwm: [3, 5, 6, 9, 10, 11], interrupts: { 2: 0, 3: 1 }, inputOnly: [] },
  esp32: { type: 'esp32', core: 'esp32', cpuMHz: 240, intBits: 32, doubleBits: 64, inputOnly: [34, 35, 36, 37, 38, 39], interrupts: {} },
};

/**
 * A HAL that records everything (`ev`), with I2C device fakes (`i2c[addr] = { write(bytes) → status?, read(n) → bytes }`),
 * protocol handlers (`protocols[kind](pins, payload, t)`), pin inputs (`inputs[pin]` = level or fn(t, levels, modes)),
 * pulseIn(pin, level, timeout) and UART fakes. Time only moves through advance(), rt.sleep() and bus transfers.
 */
function makeEnv(boardName = 'uno', opts = {}) {
  let t = 0;
  let clock = 100000;
  let i2cBegun = false;
  const ev = [];
  const levels = {}, modes = {}, irq = {}, uarts = [];
  const messages = [];
  const i2c = { ...(opts.i2c || {}) };
  const inputs = { ...(opts.inputs || {}) };
  const protocols = opts.protocols || {};
  const busTime = n => { t += ((n + 1) * 9 * 1e6) / clock; };
  const hal = {
    board: BOARDS[boardName],
    rt: null,
    now: () => t,
    advance: us => { t += us; },
    pinMode: (pin, mode) => { modes[pin] = mode; ev.push({ t, op: 'mode', pin, mode }); },
    digitalWrite: (pin, v) => { levels[pin] = v ? 1 : 0; ev.push({ t, op: 'dw', pin, v: v ? 1 : 0 }); },
    digitalRead: pin => {
      const x = inputs[pin];
      if (typeof x === 'function') return x(t, levels, modes) ? 1 : 0;
      if (x !== undefined) return x ? 1 : 0;
      return modes[pin] === 2 ? 1 : levels[pin] ?? 0;
    },
    servo: (pin, us, periodUs = 20000) => ev.push({ t, op: 'servo', pin, us, periodUs }),
    pulseIn: (pin, level, timeout = 1e6) => {
      const w = opts.pulseIn ? opts.pulseIn(pin, level, timeout) : 0;
      t += w ? w + 200 : timeout;
      ev.push({ t, op: 'pulseIn', pin, level, timeout, w });
      return w;
    },
    attachInterrupt: (pin, fn, mode) => { irq[pin] = fn; ev.push({ t, op: 'attach', pin, mode }); },
    detachInterrupt: pin => { delete irq[pin]; },
    i2c: {
      begin: () => { i2cBegun = true; ev.push({ t, op: 'i2cBegin' }); },
      setClock: hz => { clock = hz; ev.push({ t, op: 'clock', hz }); },
      write: (addr, bytes) => {
        if (!i2cBegun) return 4;
        busTime(bytes.length);
        ev.push({ t, op: 'i2cw', addr, bytes: [...bytes] });
        const d = i2c[addr];
        if (!d) return 2;
        return d.write([...bytes]) || 0;
      },
      read: (addr, n) => {
        if (!i2cBegun) return [];
        busTime(n);
        const d = i2c[addr];
        const r = d ? d.read(n) : [];
        ev.push({ t, op: 'i2cr', addr, n, bytes: r });
        return r;
      },
    },
    uart: port => {
      const u = { port, rx: [], tx: [], baud: 0, begin(b) { u.baud = b; }, end() {}, write(b) { u.tx.push(b); }, available: () => u.rx.length,
        read: () => (u.rx.length ? u.rx.shift() : -1), peek: () => (u.rx.length ? u.rx[0] : -1), flush() {} };
      uarts.push(u);
      return u;
    },
    protocol: (kind, pins, payload) => {
      ev.push({ t, op: 'proto', kind, pins, payload });
      const h = protocols[kind];
      return h ? h(pins, payload, t) : null;
    },
    log: (level, msg) => messages.push({ level, msg }),
    restart() {},
  };
  hal.rt = { *sleep(us) { t += us; yield us; } };
  const ctx = { hal, rt: hal.rt, board: hal.board, libs: LIBS, globals: {} };
  const wire = LIBS['Wire.h'].globals.Wire.create(ctx);
  ctx.globals.Wire = wire;
  return {
    hal, ctx, wire, ev, irq, levels, modes, inputs, i2c, uarts, messages,
    now: () => t,
    clear: () => { ev.length = 0; },
    i2cWrites: addr => ev.filter(e => e.op === 'i2cw' && e.addr === addr).map(e => e.bytes),
    proto: kind => ev.filter(e => e.op === 'proto' && e.kind === kind),
    writes: pins => ev.filter(e => e.op === 'dw' && pins.includes(e.pin)),
  };
}

/** Runs a generator method to completion (simulated time passes inside rt.sleep). */
function run(r) {
  if (r && typeof r.next === 'function') {
    let s = r.next();
    while (!s.done) s = r.next();
    return s.value;
  }
  return r;
}
const make = (env, header, cls, ...args) => LIBS[header].classes[cls].create(env.ctx, args);
const ref = (obj, key) => ({ get: () => obj[key], set: v => { obj[key] = v; } });
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} expected ${b} ± ${eps}, got ${a}`);

/** 8-bit register file with an auto-incrementing pointer (most I2C chips). */
function regDevice(init = {}, hooks = {}) {
  const regs = new Uint8Array(256);
  for (const [k, v] of Object.entries(init)) regs[k] = v;
  let ptr = 0;
  return {
    regs,
    write(bytes) {
      if (!bytes.length) return 0;
      ptr = bytes[0];
      for (const v of bytes.slice(1)) {
        if (!hooks.onWrite || hooks.onWrite(ptr, v, regs) !== false) regs[ptr] = v;
        ptr = (ptr + 1) & 0xff;
      }
      return 0;
    },
    read(n) {
      const out = [];
      for (let i = 0; i < n; i++) { out.push(hooks.onRead ? hooks.onRead(ptr, regs[ptr]) : regs[ptr]); ptr = (ptr + 1) & 0xff; }
      return out;
    },
  };
}
const sink = () => ({ write: () => 0, read: n => new Array(n).fill(0) });

// ---------------------------------------------------------------- structure
test('every library entry declares its API consistently', () => {
  const GeneratorFunction = Object.getPrototypeOf(function* () {}).constructor;
  const env = makeEnv('esp32');
  for (const [header, lib] of Object.entries(LIBS)) {
    assert.equal(typeof lib.doc, 'string', `${header}: doc`);
    for (const [name, c] of Object.entries(lib.classes || {})) {
      const where = `${header} ${name}`;
      assert.equal(typeof c.create, 'function', where);
      const proto = c.impl.prototype;
      const pub = new Set();
      for (let p = proto; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
        for (const k of Object.getOwnPropertyNames(p)) {
          const d = Object.getOwnPropertyDescriptor(p, k);
          if (k !== 'constructor' && !k.startsWith('_') && typeof d.value === 'function') pub.add(k);
        }
      }
      for (const [m, type] of Object.entries(c.methods)) {
        assert.ok(pub.has(m), `${where}.${m} has a return type but no implementation`);
        assert.equal(typeof type, 'string', `${where}.${m} type`);
      }
      for (const m of pub) assert.ok(m in c.methods, `${where}.${m} is implemented but missing from methods`);
      const gens = [...pub].filter(m => proto[m] instanceof GeneratorFunction).sort();
      assert.deepEqual([...c.blocking].sort(), gens, `${where}: blocking list`);
      for (const [s, v] of Object.entries(c.statics || {})) {
        if (v && typeof v === 'object') assert.equal(typeof v.fn, 'function', `${where}::${s}`);
      }
    }
    for (const [g, e] of Object.entries(lib.globals || {})) {
      const c = lib.classes[e.cls];
      assert.ok(c, `${header}: global ${g} names unknown class ${e.cls}`);
      assert.ok(e.create(env.ctx) instanceof c.impl, `${header}: global ${g}`);
    }
    for (const [f, e] of Object.entries(lib.functions || {})) {
      assert.equal(typeof e.fn, 'function', `${header}: ${f}()`);
      assert.equal(typeof e.ret, 'string', `${header}: ${f}() return type`);
    }
    for (const [ty, f] of Object.entries(lib.types || {})) assert.equal(typeof f(), 'object', `${header}: type ${ty}`);
    for (const r of lib.requires || []) assert.ok(LIBS[r], `${header} requires missing ${r}`);
  }
});

test('the 5×7 font covers printable ASCII with distinct glyphs', () => {
  assert.equal(FONT5X7.length, 256 * 5);
  assert.deepEqual(glyph(32), [0, 0, 0, 0, 0]);
  const seen = new Set();
  for (let c = 33; c <= 126; c++) {
    const g = glyph(c);
    assert.ok(g.some(Boolean), `glyph ${String.fromCharCode(c)} is empty`);
    assert.ok(g.every(col => col < 0x80), 'glyphs use rows 0–6 only');
    seen.add(g.join(','));
  }
  assert.equal(seen.size, 94);
});

// ---------------------------------------------------------------- I2C displays
test('SSD1306: begin() command list and display() data stream (Uno: 32-byte Wire buffer)', () => {
  const env = makeEnv('uno', { i2c: { 0x3c: sink() } });
  const oled = make(env, 'Adafruit_SSD1306.h', 'Adafruit_SSD1306', 128, 64, env.wire, -1);
  assert.equal(run(oled.begin(2, 0x3c)), true);
  assert.deepEqual(env.i2cWrites(0x3c), [
    [0x00, 0xae, 0xd5, 0x80, 0xa8], [0x00, 0x3f], [0x00, 0xd3, 0x00, 0x40, 0x8d], [0x00, 0x14],
    [0x00, 0x20, 0x00, 0xa1, 0xc8], [0x00, 0xda], [0x00, 0x12], [0x00, 0x81], [0x00, 0xcf], [0x00, 0xd9], [0x00, 0xf1],
    [0x00, 0xdb, 0x40, 0xa4, 0xa6, 0x2e, 0xaf],
  ]);
  assert.deepEqual(env.ev.filter(e => e.op === 'clock').map(e => e.hz), [400000, 100000]);

  env.clear();
  oled.drawPixel(0, 0, 1);
  oled.drawPixel(127, 63, 1);
  oled.display();
  const w = env.i2cWrites(0x3c);
  assert.deepEqual(w.slice(0, 2), [[0x00, 0x22, 0x00, 0xff, 0x21, 0x00], [0x00, 0x7f]]);
  const chunks = w.slice(2);
  assert.equal(chunks.length, 34); // ceil(1024 / 31)
  assert.ok(chunks.every(c => c[0] === 0x40 && c.length <= 32));
  const data = chunks.flatMap(c => c.slice(1));
  assert.equal(data.length, 1024);
  assert.equal(data[0], 0x01);
  assert.equal(data[1023], 0x80);
  assert.equal(data.filter(Boolean).length, 2);
});

test('SSD1306: 128-byte chunks on ESP32, text drawn with the 5×7 font, nothing sent before display()', () => {
  const env = makeEnv('esp32', { i2c: { 0x3c: sink() } });
  const oled = make(env, 'Adafruit_SSD1306.h', 'Adafruit_SSD1306', 128, 64, env.wire, -1);
  run(oled.begin(2, 0x3c));
  oled.setTextSize(1);
  oled.setTextColor(1);
  oled.setCursor(0, 0);
  env.clear();
  oled.print('A');
  assert.equal(env.i2cWrites(0x3c).length, 0);
  assert.deepEqual(Array.from(oled.getBuffer().slice(0, 5)), glyph(65));
  oled.display();
  assert.equal(env.i2cWrites(0x3c).length, 2 + 9); // ceil(1024 / 127) data transmissions
});

test('LiquidCrystal_I2C: init() 4-bit sequence and print("Hi") through the PCF8574 backpack', () => {
  const env = makeEnv('uno', { i2c: { 0x27: sink() } });
  const lcd = make(env, 'LiquidCrystal_I2C.h', 'LiquidCrystal_I2C', 0x27, 16, 2);
  run(lcd.init());
  // each nibble: data, data | EN, data (the HD44780 latches on the EN falling edge); backlight off after init()
  const nib = n => [[n], [n | 0x04], [n]];
  const cmd = c => [...nib(c & 0xf0), ...nib((c << 4) & 0xf0)];
  assert.deepEqual(env.i2cWrites(0x27), [
    [0x00],
    ...nib(0x30), ...nib(0x30), ...nib(0x30), ...nib(0x20),
    ...cmd(0x28), // function set: 4-bit, 2 lines, 5×8
    ...cmd(0x0c), // display on, cursor off
    ...cmd(0x01), // clear
    ...cmd(0x06), // entry mode: left to right
    ...cmd(0x02), // home
  ]);
  assert.ok(env.now() >= 1_050_000, 'init waits 50 ms + 1 s');

  env.clear();
  lcd.print('Hi');
  assert.deepEqual(env.i2cWrites(0x27), [
    [0x41], [0x45], [0x41], [0x81], [0x85], [0x81], // 'H' = 0x48 with RS
    [0x61], [0x65], [0x61], [0x91], [0x95], [0x91], // 'i' = 0x69 with RS
  ]);

  env.clear();
  lcd.backlight();
  lcd.setCursor(0, 1);
  assert.deepEqual(env.i2cWrites(0x27), [[0x08], [0xc8], [0xcc], [0xc8], [0x08], [0x0c], [0x08]]);
});

test('LiquidCrystal_I2C: a missing backpack and a missing Wire.begin() give clear hints', () => {
  const env = makeEnv('uno');
  const lcd = make(env, 'LiquidCrystal_I2C.h', 'LiquidCrystal_I2C', 0x27, 16, 2);
  run(lcd.init());
  assert.ok(env.messages.some(m => /0x27/.test(m.msg) && /0x3F/.test(m.msg)));
  const env2 = makeEnv('uno', { i2c: { 0x27: sink() } });
  run(make(env2, 'LiquidCrystal_I2C.h', 'LiquidCrystal_I2C', 0x27, 16, 2).begin(16, 2));
  assert.ok(env2.messages.some(m => /lcd\.init\(\)/.test(m.msg)));
});

test('LiquidCrystal (parallel): 4-bit init nibbles on D4–D7 with the enable pulse', () => {
  const env = makeEnv('uno');
  const lcd = make(env, 'LiquidCrystal.h', 'LiquidCrystal', 12, 11, 5, 4, 3, 2);
  run(lcd.begin(16, 2));
  const dw = env.writes([12, 11, 5, 4, 3, 2]);
  // the nibble on D4..D7 at every enable falling edge
  const latched = [];
  for (let i = 1; i < dw.length; i++) {
    if (dw[i].pin === 11 && dw[i].v === 0 && dw[i - 1].pin === 11 && dw[i - 1].v === 1) {
      latched.push([5, 4, 3, 2].reduce((n, p, k) => n | (env.levels[p] !== undefined ? lastLevel(dw, i, p) << k : 0), 0));
    }
  }
  assert.deepEqual(latched.slice(0, 4), [0x3, 0x3, 0x3, 0x2]);
  // then function set 0x28 as two nibbles
  assert.deepEqual(latched.slice(4, 6), [0x2, 0x8]);
  assert.ok(env.now() >= 50_000);
});
function lastLevel(dw, before, pin) {
  for (let i = before; i >= 0; i--) if (dw[i].pin === pin) return dw[i].v;
  return 0;
}

// ---------------------------------------------------------------- PCA9685
test('PCA9685: setPWMFreq(50) writes prescale 121 while asleep, setPWM sends the ON/OFF counts', () => {
  // MODE1 powers up as 0x11 (SLEEP | ALLCALL); RESTART reads back as 0
  const pca = regDevice({ 0x00: 0x11, 0xfe: 0x1e }, { onWrite(r, v, regs) { if (r === 0) { regs[0] = v & 0x7f; return false; } return true; } });
  const env = makeEnv('uno', { i2c: { 0x40: pca } });
  const drv = make(env, 'Adafruit_PWMServoDriver.h', 'Adafruit_PWMServoDriver');
  assert.equal(run(drv.begin()), true);
  assert.equal(pca.regs[0xfe], 5, 'begin() sets 1 kHz: 25 MHz / (4096 × 1000) − 1 → 5');

  env.clear();
  const old = pca.regs[0];
  const t0 = env.now();
  run(drv.setPWMFreq(50));
  assert.deepEqual(env.i2cWrites(0x40), [[0x00], [0x00, (old & 0x7f) | 0x10], [0xfe, 121], [0x00, old], [0x00, old | 0xa0]]);
  assert.equal(pca.regs[0xfe], 121);
  assert.ok(env.now() - t0 >= 5000, 'waits 5 ms for the oscillator');
  assert.equal(drv.readPrescale(), 121);

  env.clear();
  assert.equal(drv.setPWM(0, 0, 307), 0);
  drv.setPWM(15, 1024, 3072);
  assert.deepEqual(env.i2cWrites(0x40), [[0x06, 0x00, 0x00, 0x33, 0x01], [0x42, 0x00, 0x04, 0x00, 0x0c]]);
});

test('PCA9685: no chip → begin() is false with a wiring hint', () => {
  const env = makeEnv('uno');
  const drv = make(env, 'Adafruit_PWMServoDriver.h', 'Adafruit_PWMServoDriver', 0x41);
  assert.equal(run(drv.begin()), false);
  assert.ok(env.messages.some(m => /0x41/.test(m.msg)));
});

// ---------------------------------------------------------------- MPU6050
function mpuDevice() {
  // WHO_AM_I 0x68, PWR_MGMT_1 = 0x40 (asleep) at reset; DEVICE_RESET clears itself
  return regDevice({ 0x75: 0x68, 0x6b: 0x40 }, {
    onWrite(r, v, regs) { if (r === 0x6b && v & 0x80) { regs[0x6b] = 0x40; return false; } return true; },
  });
}
// ax = +0.5 g, ay = −0.5 g, az = +1 g, temp raw 340, gx = +131, gy = −131, gz = 0
const MPU_DATA = [0x20, 0x00, 0xe0, 0x00, 0x40, 0x00, 0x01, 0x54, 0x00, 0x83, 0xff, 0x7d, 0x00, 0x00];

test('Adafruit_MPU6050: begin() setup writes and getEvent() decoding', () => {
  const mpu = mpuDevice();
  const env = makeEnv('uno', { i2c: { 0x68: mpu } });
  const m = make(env, 'Adafruit_MPU6050.h', 'Adafruit_MPU6050');
  assert.equal(run(m.begin()), true);
  assert.deepEqual(env.i2cWrites(0x68).filter(w => w.length === 2), [
    [0x6b, 0xc0], // DEVICE_RESET (read-modify-write)
    [0x68, 0x07], // signal path reset
    [0x19, 0x00], // sample rate divider
    [0x1a, 0x00], // DLPF 260 Hz
    [0x1b, 0x08], // ±500 °/s
    [0x1c, 0x00], // ±2 g
    [0x6b, 0x01], // wake, PLL with X gyro
  ]);
  assert.ok(env.now() >= 300_000, 'begin() takes its reset delays');

  mpu.regs.set(MPU_DATA, 0x3b);
  env.clear();
  const ev = LIBS['Adafruit_Sensor.h'].types.sensors_event_t;
  const a = ev(), g = ev(), t = ev();
  assert.equal(m.getEvent(a, g, t), true);
  near(a.acceleration.x, 4.903325, 1e-5, 'ax');
  near(a.acceleration.y, -4.903325, 1e-5, 'ay');
  near(a.acceleration.z, 9.80665, 1e-5, 'az');
  near(g.gyro.x, 2 * 0.017453293, 1e-7, 'gx');
  near(g.gyro.y, -2 * 0.017453293, 1e-7, 'gy');
  near(t.temperature, 37.53, 1e-4, 'temp');
  assert.equal(a.type, 1);
  assert.equal(g.type, 4);
  const burst = env.ev.filter(e => e.op === 'i2cr' && e.addr === 0x68 && e.n === 14);
  assert.equal(burst.length, 1, 'one 14-byte burst from 0x3B');
});

test('MPU6050 (i2cdevlib): initialize(), testConnection(), getMotion6() raw counts', () => {
  const mpu = mpuDevice();
  const env = makeEnv('uno', { i2c: { 0x68: mpu } });
  env.wire.begin();
  const dev = make(env, 'MPU6050.h', 'MPU6050');
  dev.initialize();
  assert.equal(mpu.regs[0x6b], 0x01, 'awake with PLL clock');
  assert.equal(dev.testConnection(), true);
  assert.equal(dev.getDeviceID(), 0x34);
  mpu.regs.set(MPU_DATA, 0x3b);
  const o = {};
  dev.getMotion6(ref(o, 'ax'), ref(o, 'ay'), ref(o, 'az'), ref(o, 'gx'), ref(o, 'gy'), ref(o, 'gz'));
  assert.deepEqual(o, { ax: 8192, ay: -8192, az: 16384, gx: 131, gy: -131, gz: 0 });
  assert.equal(dev.getTemperature(), 340);
  dev.setXAccelOffset(-1200);
  assert.deepEqual([mpu.regs[0x06], mpu.regs[0x07]], [0xfb, 0x50]);
});

test('MPU6050_light: begin() returns the I2C status, angles from the accelerometer', () => {
  const mpu = mpuDevice();
  // tilted 30° about X: ay = sin 30° g, az = cos 30° g
  mpu.regs.set([0x00, 0x00, 0x20, 0x00, 0x37, 0x6d, 0x01, 0x54, 0, 0, 0, 0, 0, 0], 0x3b);
  const env = makeEnv('uno', { i2c: { 0x68: mpu } });
  env.wire.begin();
  const L = make(env, 'MPU6050_light.h', 'MPU6050', env.wire);
  assert.equal(L.begin(), 0);
  assert.deepEqual(env.i2cWrites(0x68).filter(w => w.length === 2).slice(0, 5), [[0x6b, 0x01], [0x19, 0x00], [0x1a, 0x00], [0x1b, 0x08], [0x1c, 0x00]]);
  near(L.getAccAngleX(), 30, 0.01, 'accAngleX');
  near(L.getAngleX(), 30, 0.01, 'angleX starts at the accelerometer angle');
  near(L.getTemp(), (340 + 12412) / 340, 1e-4);
  const t0 = env.now();
  run(L.calcOffsets());
  assert.ok(env.now() - t0 >= 500_000, '500 samples 1 ms apart');
  near(L.getAccYoffset(), 0.5, 1e-6);
  const nobody = makeEnv('uno');
  nobody.wire.begin();
  assert.equal(make(nobody, 'MPU6050_light.h', 'MPU6050').begin(), 2);
});

// ---------------------------------------------------------------- LED displays
test('TM1637: showNumberDec(1234) sends the three frames; brightness is 0 (off) until setBrightness()', () => {
  const env = makeEnv('uno', { protocols: { tm1637: () => true } });
  const d = make(env, 'TM1637Display.h', 'TM1637Display', 2, 3);
  const t0 = env.now();
  run(d.showNumberDec(1234));
  const frames = env.proto('tm1637');
  assert.deepEqual(frames.map(f => f.payload), [[0x40], [0xc0, 0x06, 0x5b, 0x4f, 0x66], [0x80]]);
  assert.deepEqual(frames[0].pins, { clk: 2, dio: 3 });
  near(env.now() - t0, 208 * 100, 1, 'bit-banged at 100 µs per bit delay');

  env.clear();
  d.setBrightness(7);
  run(d.showNumberDec(-12));
  assert.deepEqual(env.proto('tm1637').map(f => f.payload), [[0x40], [0xc0, 0x00, 0x40, 0x06, 0x5b], [0x8f]]);
  env.clear();
  run(d.showNumberDecEx(1234, 0b01000000, true));
  assert.deepEqual(env.proto('tm1637')[1].payload, [0xc0, 0x06, 0xdb, 0x4f, 0x66]);
  env.clear();
  run(d.showNumberDec(7, true));
  assert.deepEqual(env.proto('tm1637')[1].payload, [0xc0, 0x3f, 0x3f, 0x3f, 0x07]);
});

test('LedControl: constructor init words, setRow / setLed with the chained-device word order', () => {
  const env = makeEnv('uno', { protocols: { max7219: () => true } });
  const lc = make(env, 'LedControl.h', 'LedControl', 12, 11, 10, 2);
  const init = env.proto('max7219').map(f => f.payload);
  assert.equal(init.length, 24);
  // device 0 is set up first; its word goes out last (after a no-op for device 1)
  assert.deepEqual(init.slice(0, 3), [[0x0000, 0x0f00], [0x0000, 0x0b07], [0x0000, 0x0900]]);
  assert.deepEqual(init[11], [0x0000, 0x0c00]);
  assert.deepEqual(init[23], [0x0c00, 0x0000]);
  assert.deepEqual(env.proto('max7219')[0].pins, { din: 12, clk: 11, cs: 10 });

  env.clear();
  lc.shutdown(0, false);
  lc.setRow(0, 2, 0b10110000);
  lc.setRow(1, 0, 0xff);
  lc.setLed(0, 2, 7, true);
  lc.setIntensity(1, 8);
  assert.deepEqual(env.proto('max7219').map(f => f.payload), [
    [0x0000, 0x0c01], [0x0000, 0x03b0], [0x01ff, 0x0000], [0x0000, 0x03b1], [0x0a08, 0x0000],
  ]);
});

// ---------------------------------------------------------------- addressable LEDs
test('NeoPixel: show() sends GRB bytes scaled by setBrightness()', () => {
  const env = makeEnv('uno', { protocols: { ws2812: () => true } });
  const s = make(env, 'Adafruit_NeoPixel.h', 'Adafruit_NeoPixel', 3, 6, 0x52); // NEO_GRB + NEO_KHZ800
  s.begin();
  s.setBrightness(50);
  s.setPixelColor(0, 255, 0, 0);
  s.setPixelColor(1, s.Color(0, 255, 0));
  s.setPixelColor(2, 0x0000ff);
  env.hal.advance(1000);
  const t0 = env.now();
  s.show();
  const [f] = env.proto('ws2812');
  assert.deepEqual(f.pins, { din: 6 });
  assert.deepEqual([...f.payload], [0x00, 0x32, 0x00, 0x32, 0x00, 0x00, 0x00, 0x00, 0x32]);
  near(env.now() - t0, 90, 0.01, '3 LEDs × 24 bits × 1.25 µs');
  assert.equal(s.getPixelColor(0), 0xfa0000, 'scaling is lossy: (50 << 8) / 51 = 250');

  // brightness set after the colours rescales the stored bytes the same way
  const s2 = make(env, 'Adafruit_NeoPixel.h', 'Adafruit_NeoPixel', 1, 7, 0x52);
  s2.begin();
  s2.setPixelColor(0, 255, 128, 0);
  s2.setBrightness(50);
  env.clear();
  s2.show();
  assert.deepEqual([...env.proto('ws2812')[0].payload], [25, 50, 0]);
  assert.equal(LIBS['Adafruit_NeoPixel.h'].classes.Adafruit_NeoPixel.statics.ColorHSV.fn(null, 0), 0xff0000);
});

test('NeoPixel: show() without begin() sends nothing and explains why', () => {
  const env = makeEnv('uno', { protocols: { ws2812: () => true } });
  const s = make(env, 'Adafruit_NeoPixel.h', 'Adafruit_NeoPixel', 8, 6);
  s.setPixelColor(0, 0xffffff);
  s.show();
  assert.equal(env.proto('ws2812').length, 0);
  assert.ok(env.messages.some(m => /begin\(\)/.test(m.msg)));
});

test('FastLED: addLeds<WS2812B, 6, GRB>, brightness scaling, CHSV and fill helpers', () => {
  const env = makeEnv('uno', { protocols: { ws2812: () => true } });
  const F = LIBS['FastLED.h'];
  const FastLED = F.globals.FastLED.create(env.ctx);
  const leds = Array.from({ length: 3 }, () => F.classes.CRGB.create(env.ctx, []));
  FastLED.addLeds(['WS2812B', 6, F.constants.GRB], leds, 3);
  leds[0] = F.classes.CRGB.statics.Red;
  leds[1] = F.classes.CHSV.create(env.ctx, [F.constants.HUE_GREEN, 255, 255]);
  leds[2].setRGB(0, 0, 255);
  FastLED.setBrightness(128);
  FastLED.show();
  const [f] = env.proto('ws2812');
  assert.deepEqual(f.pins, { din: 6 });
  assert.deepEqual([...f.payload], [0x00, 0x80, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x80]);

  env.clear();
  F.functions.fill_solid.fn(env.ctx, leds, 3, F.classes.CRGB.statics.Blue);
  FastLED.setBrightness(255);
  FastLED.show();
  assert.deepEqual([...env.proto('ws2812')[0].payload], [0, 0, 255, 0, 0, 255, 0, 0, 255]);
  assert.ok(leds[2] instanceof F.classes.CRGB.impl);

  F.functions.fill_rainbow.fn(env.ctx, leds, 3, 0, 96);
  assert.deepEqual([leds[0].r, leds[0].g, leds[0].b], [255, 1, 1], 'fill_rainbow uses saturation 240');
  assert.deepEqual([leds[1].r, leds[1].g, leds[1].b], [1, 255, 1]);
  assert.equal(F.functions.sin8.fn(env.ctx, 64), 255);
  assert.equal(F.functions.scale8.fn(env.ctx, 255, 128), 128);
  FastLED.clear(true);
  assert.deepEqual([...env.proto('ws2812').at(-1).payload], new Array(9).fill(0));
});

// ---------------------------------------------------------------- steppers
test('Stepper: 4-wire full-step sequence 1010 → 0110 → 0101 → 1001 at the set speed', () => {
  const env = makeEnv('uno');
  const st = make(env, 'Stepper.h', 'Stepper', 200, 8, 9, 10, 11);
  st.setSpeed(60); // 5 ms per step
  env.clear();
  run(st.step(4));
  const dw = env.writes([8, 9, 10, 11]);
  const steps = [];
  for (let i = 0; i < dw.length; i += 4) steps.push({ t: dw[i].t, bits: dw.slice(i, i + 4).map(e => e.v).join('') });
  assert.deepEqual(steps.map(s => s.bits), ['0110', '0101', '1001', '1010']);
  assert.deepEqual(steps.map(s => s.t), [5000, 10000, 15000, 20000]);
  env.clear();
  run(st.step(-2));
  const back = env.writes([8, 9, 10, 11]).map(e => e.v).join('');
  assert.equal(back, '1001' + '0101');
});

test('AccelStepper: DRIVER interface accelerates with the library profile', () => {
  const env = makeEnv('uno');
  const s = make(env, 'AccelStepper.h', 'AccelStepper', 1, 2, 3); // DRIVER, STEP 2, DIR 3
  s.setMaxSpeed(1000);
  s.setAcceleration(500);
  s.moveTo(100);
  env.clear();
  let guard = 0;
  while (s.run() && guard++ < 1e6) env.hal.advance(20); // loop() doing a little other work
  assert.equal(s.currentPosition(), 100);
  assert.equal(s.isRunning(), false);
  const dw = env.ev.filter(e => e.op === 'dw');
  const rises = dw.filter((e, i) => e.pin === 2 && e.v === 1).map(e => e.t);
  assert.equal(rises.length, 100);
  assert.ok(dw.findIndex(e => e.pin === 3 && e.v === 1) < dw.findIndex(e => e.pin === 2 && e.v === 1), 'DIR set before the first STEP');
  // first step after c0 = 0.676·√(2/a)·1e6 µs; second interval c1 = c0 − 2·c0/5
  const c0 = 0.676 * Math.sqrt(2 / 500) * 1e6;
  assert.ok(rises[0] >= Math.trunc(c0) && rises[0] < c0 + 400, `first step at ${rises[0]}`);
  near(rises[1] - rises[0], c0 * 0.6, 400, 'second interval');
  const gaps = rises.slice(1).map((r, i) => r - rises[i]);
  near(Math.min(...gaps), 1e6 / Math.sqrt(2 * 500 * 50), 400, 'peak speed at the midpoint (triangle profile)');
  for (let i = 1; i < 10; i++) assert.ok(gaps[i] < gaps[i - 1], 'accelerating');
  for (let i = gaps.length - 9; i < gaps.length; i++) assert.ok(gaps[i] > gaps[i - 1], 'decelerating');
  // ideal triangle profile from step 1 to step 100: 2·√(100/a) − √(2/a) = 0.83 s; the library's
  // step-interval approximation (c0 corrected by 0.676) runs a little quicker
  const total = rises[99] - rises[0];
  assert.ok(total > 0.72e6 && total < 0.86e6, `move time ${total} µs`);

  run(s.runToNewPosition(0));
  assert.equal(s.currentPosition(), 0);
});

// ---------------------------------------------------------------- sensors
test('HX711: 24-bit two’s-complement values are sign-extended', () => {
  let raw = 0x800000;
  const env = makeEnv('uno', { inputs: { 4: 0 }, protocols: { hx711: () => raw } });
  const sc = make(env, 'HX711.h', 'HX711');
  sc.begin(4, 5);
  assert.equal(run(sc.read()), -8388608);
  raw = 0xffffff;
  assert.equal(run(sc.read()), -1);
  raw = 0x7fffff;
  assert.equal(run(sc.read()), 8388607);
  raw = -5; // a model that already returns signed values
  assert.equal(run(sc.read()), -5);
  const calls = env.proto('hx711');
  assert.deepEqual(calls[0].pins, { dout: 4, sck: 5 });
  assert.deepEqual(calls[0].payload, { gain: 128 });
  sc.set_gain(64);
  run(sc.read());
  assert.deepEqual(env.proto('hx711').at(-1).payload, { gain: 64 });

  raw = 1000;
  run(sc.tare(10));
  assert.equal(sc.get_offset(), 1000);
  raw = 3000;
  sc.set_scale(2);
  assert.equal(run(sc.get_units(1)), 1000);
});

test('HX711: DOUT stuck HIGH → read() keeps waiting and says why', () => {
  const env = makeEnv('uno', { inputs: { 4: 1 }, protocols: { hx711: () => null } });
  const sc = make(env, 'HX711.h', 'HX711');
  sc.begin(4, 5);
  const it = sc.read();
  for (let i = 0; i < 20000; i++) it.next();
  assert.ok(env.now() > 1e6);
  assert.ok(env.messages.some(m => /DOUT/.test(m.msg)));
  assert.equal(run(sc.wait_ready_timeout(100)), false);
});

test('OneWire CRC-8 matches the Maxim AN27 example; DallasTemperature reads a DS18B20', () => {
  assert.equal(LIBS['OneWire.h'].classes.OneWire.statics.crc8.fn(null, [0x02, 0x1c, 0xb8, 0x01, 0x00, 0x00, 0x00], 7), 0xa2);
  const rom = [0x28, 0xff, 0x64, 0x1e, 0x0f, 0x00, 0x00];
  rom.push(crc8(rom, 7));
  const sp = [0x91, 0x01, 0x4b, 0x46, 0x7f, 0xff, 0x0f, 0x10]; // 0x0191 = 25.0625 °C, 12-bit
  sp.push(crc8(sp, 8));

  for (const search of [true, false]) {
    const bus = ds18b20(rom, sp, { search, conversionUs: 600_000 });
    const env = makeEnv('uno', { protocols: { onewire: bus.handler } });
    const ow = make(env, 'OneWire.h', 'OneWire', 4);
    const ds = make(env, 'DallasTemperature.h', 'DallasTemperature', ow);
    ds.begin();
    assert.equal(ds.getDeviceCount(), 1, `search=${search}`);
    assert.equal(ds.getResolution(), 12);
    const addr = LIBS['DallasTemperature.h'].types.DeviceAddress();
    assert.equal(ds.getAddress(addr, 0), true);
    assert.deepEqual([...addr], rom);
    bus.log.length = 0;
    const t0 = env.now();
    run(ds.requestTemperatures());
    assert.deepEqual(bus.log, [0xcc, 0x44]);
    const waited = env.now() - t0;
    assert.ok(waited >= 600_000 && waited < 620_000, `waits until the sensor reports done (${waited} µs)`);
    assert.equal(ds.getTempCByIndex(0), 25.0625);
    near(ds.getTempFByIndex(0), 77.1125, 1e-4);
  }
});

test('DallasTemperature: no answer → −127 and a pull-up hint', () => {
  const bus = ds18b20([], [], { present: false });
  const env = makeEnv('uno', { protocols: { onewire: bus.handler } });
  const ow = make(env, 'OneWire.h', 'OneWire', 4);
  const ds = make(env, 'DallasTemperature.h', 'DallasTemperature', ow);
  ds.begin();
  assert.equal(ds.getDeviceCount(), 0);
  run(ds.requestTemperatures());
  assert.equal(ds.getTempCByIndex(0), -127);
  assert.ok(env.messages.some(m => /4\.7 kΩ/.test(m.msg)));
});

/** DS18B20 bus model: ROM commands, Convert T (reads 0 until done), Read Scratchpad, Read Power Supply. */
function ds18b20(rom, scratch, { search = true, present = true, conversionUs = 750_000 } = {}) {
  let state = 'idle', queue = [], match = [], convertUntil = 0;
  const log = [];
  const handler = (pins, p, t) => {
    if (p.op === 'reset') { state = 'rom'; queue = []; return present; }
    if (p.op === 'search') return search && present ? [rom] : undefined;
    if (p.op === 'write') {
      for (const b of p.bytes) {
        log.push(b);
        if (state === 'rom') {
          if (b === 0xcc) state = 'fn';
          else if (b === 0x33) { queue = [...rom]; state = 'idle'; }
          else if (b === 0x55) { state = 'match'; match = []; }
        } else if (state === 'match') {
          match.push(b);
          if (match.length === 8) state = match.every((x, i) => x === rom[i]) ? 'fn' : 'idle';
        } else if (state === 'fn') {
          if (b === 0x44) convertUntil = t + conversionUs;
          else if (b === 0xbe) queue = [...scratch];
          else if (b === 0xb4) queue = [0xff];
          state = 'idle';
        }
      }
      return true;
    }
    if (p.op === 'read') {
      if (!present) return new Array(p.n).fill(0xff);
      return Array.from({ length: p.n }, () => (queue.length ? queue.shift() : t < convertUntil ? 0x00 : 0xff));
    }
    return null;
  };
  return { handler, log };
}

test('BMP280: Bosch compensation gives the datasheet example (25.08 °C, 100653.27 Pa)', () => {
  const cal = [27504, 26435, -1000, 36477, -10685, 3024, 2855, 140, -7, 15500, -14600, 6000];
  const init = { 0xd0: 0x58 };
  cal.forEach((v, i) => { init[0x88 + 2 * i] = v & 0xff; init[0x89 + 2 * i] = (v >> 8) & 0xff; });
  const P = 415148 << 4, T = 519888 << 4;
  Object.assign(init, { 0xf7: (P >> 16) & 0xff, 0xf8: (P >> 8) & 0xff, 0xf9: P & 0xff, 0xfa: (T >> 16) & 0xff, 0xfb: (T >> 8) & 0xff, 0xfc: T & 0xff });
  const env = makeEnv('uno', { i2c: { 0x76: regDevice(init) } });
  const bmp = make(env, 'Adafruit_BMP280.h', 'Adafruit_BMP280');
  assert.ok(Number.isNaN(bmp.readTemperature()), 'NAN before begin()');
  assert.equal(run(bmp.begin()), false, 'nothing at the default 0x77');
  assert.ok(env.messages.some(m => /0x76/.test(m.msg)));
  env.clear();
  assert.equal(run(bmp.begin(0x76)), true);
  assert.deepEqual(env.i2cWrites(0x76).filter(w => w.length === 2), [[0xf5, 0x00], [0xf4, 0xb7]]);
  near(bmp.readTemperature(), 25.08, 1e-4, 'temperature');
  // the library's 64-bit integer formula gives 25767233 / 256 Pa; the datasheet's 100653.27 Pa is the
  // floating-point formula — they agree within the integer version's 0.02 Pa
  assert.equal(bmp.readPressure(), Math.fround(25767233 / 256));
  near(bmp.readPressure(), 100653.27, 0.03, 'pressure');
  near(bmp.readAltitude(1013.25), 44330 * (1 - Math.pow(1006.5327 / 1013.25, 0.1903)), 0.01, 'altitude');
});

test('INA219: 32 V / 2 A calibration and scaled readings', () => {
  const regs = { 0x01: 1000, 0x02: (5000 / 4) << 3, 0x03: 250, 0x04: 1000 };
  let ptr = 0;
  const ina = {
    write(b) { if (b.length) ptr = b[0]; if (b.length === 3) regs[ptr] = (b[1] << 8) | b[2]; return 0; },
    read: n => [((regs[ptr] ?? 0) >> 8) & 0xff, (regs[ptr] ?? 0) & 0xff].slice(0, n),
  };
  const env = makeEnv('uno', { i2c: { 0x40: ina } });
  const s = make(env, 'Adafruit_INA219.h', 'Adafruit_INA219');
  assert.equal(s.begin(), true);
  assert.deepEqual(env.i2cWrites(0x40).slice(1), [[0x05, 0x10, 0x00], [0x00, 0x39, 0x9f]]);
  near(s.getBusVoltage_V(), 5.0, 1e-6);
  near(s.getShuntVoltage_mV(), 10.0, 1e-5);
  env.clear();
  near(s.getCurrent_mA(), 100.0, 1e-5);
  assert.deepEqual(env.i2cWrites(0x40)[0], [0x05, 0x10, 0x00], 'calibration rewritten before reading current');
  near(s.getPower_mW(), 500.0, 1e-4);
  s.setCalibration_16V_400mA();
  assert.equal(regs[0x00], 0x019f);
  near(s.getCurrent_mA(), 50.0, 1e-5);
});

test('NewPing: 12 µs trigger, echo time minus overhead, truncating conversions, NO_ECHO beyond range', () => {
  let echo = 1000;
  const env = makeEnv('uno', { pulseIn: () => echo });
  const sonar = make(env, 'NewPing.h', 'NewPing', 12, 11, 200);
  env.clear();
  assert.equal(sonar.ping(), 995);
  const trig = env.writes([12]);
  assert.deepEqual(trig.map(e => e.v), [0, 1, 0]);
  assert.equal(trig[2].t - trig[1].t, 12);
  assert.equal(env.ev.find(e => e.op === 'pulseIn').timeout, 201 * 57 + 5800);
  assert.equal(sonar.ping_cm(), 17); // 995 / 57 = 17.46
  assert.equal(sonar.ping_in(), 6);
  assert.equal(sonar.convert_cm(1140), 20);
  echo = 12000; // farther than 200 cm
  assert.equal(sonar.ping_cm(), 0);
  echo = 0;
  assert.equal(sonar.ping(), 0);
  const seq = [1000, 0, 2000, 1500, 1200];
  const env2 = makeEnv('uno', { pulseIn: () => seq.shift() ?? 0 });
  const s2 = make(env2, 'NewPing.h', 'NewPing', 12, 11, 200);
  // the missed ping lowers the count to 4; sorted high → low 1995, 1495, 1195, 995 and the library returns uS[4 >> 1]
  assert.equal(run(s2.ping_median(5)), 1195);
});

test('DHT: start pulse, decoding, 2 s caching, NAN with a hint on failure', () => {
  let reading = { t: 23.4, h: 45.6 };
  const env = makeEnv('uno', { protocols: { dht: () => reading } });
  const dht = make(env, 'DHT.h', 'DHT', 2, 22);
  dht.begin();
  env.clear();
  near(run(dht.readTemperature()), 23.4, 1e-5);
  const low = env.ev.find(e => e.op === 'dw' && e.pin === 2 && e.v === 0);
  const release = env.ev.find(e => e.op === 'mode' && e.pin === 2 && e.mode === 2 && e.t > low.t);
  assert.equal(release.t - low.t, 1100, 'DHT22 start pulse: 1.1 ms low');
  near(run(dht.readHumidity()), 45.6, 1e-5);
  assert.equal(env.proto('dht').length, 1, 'second read within 2 s uses the cached frame');
  assert.deepEqual(env.proto('dht')[0].payload, { type: 22 });
  env.hal.advance(2_000_000);
  reading = { t: -5.3, h: 80 };
  near(run(dht.readTemperature()), -5.3, 1e-5);
  near(run(dht.readTemperature(true)), -5.3 * 1.8 + 32, 1e-4);
  near(run(dht.computeHeatIndex(86, 70)), 95, 1, 'NWS table: 86 °F at 70 % ≈ 95 °F');
  env.hal.advance(2_000_000);
  reading = null;
  assert.ok(Number.isNaN(run(dht.readHumidity())));
  assert.ok(env.messages.some(m => /DHT/.test(m.msg)));

  const env11 = makeEnv('uno', { protocols: { dht: () => ({ t: 21.7, h: 40 }) } });
  const d11 = make(env11, 'DHT.h', 'DHT', 2, 11);
  d11.begin();
  near(run(d11.readTemperature()), 21.7, 1e-5);
  assert.equal(run(d11.readHumidity()), 40);
});

test('VL53L0X (Pololu): single-shot measurement, timeout; Adafruit rangingTest()', () => {
  let range = 300, readyAt = Infinity;
  let env;
  const dev = regDevice({ 0xc0: 0xee }, {
    onWrite(r, v) { if (r === 0x00 && v & 1) readyAt = env.now() + 33000; if (r === 0x0b) readyAt = Infinity; return true; },
    onRead(r, v) {
      if (r === 0x13) return env.now() >= readyAt ? 0x07 : 0x00;
      if (r === 0x1e) return range >> 8;
      if (r === 0x1f) return range & 0xff;
      return v;
    },
  });
  env = makeEnv('uno', { i2c: { 0x29: dev } });
  env.wire.begin();
  const s = make(env, 'VL53L0X.h', 'VL53L0X');
  assert.equal(run(s.init()), true);
  env.clear();
  const t0 = env.now();
  assert.equal(run(s.readRangeSingleMillimeters()), 300);
  assert.ok(env.now() - t0 >= 33000);
  const w = env.i2cWrites(0x29);
  assert.deepEqual(w[0], [0x00, 0x01]);
  assert.deepEqual(w.at(-1), [0x0b, 0x01]);
  s.setTimeout(100);
  assert.equal(run(s.readRangeContinuousMillimeters()), 65535);
  assert.equal(s.timeoutOccurred(), true);
  assert.equal(s.timeoutOccurred(), false);
  s.startContinuous();
  assert.equal(run(s.readRangeContinuousMillimeters()), 300);
  assert.equal(run(s.readRangeContinuousMillimeters()), 300, 'continuous mode keeps measuring');

  const lox = make(env, 'Adafruit_VL53L0X.h', 'Adafruit_VL53L0X');
  assert.equal(run(lox.begin()), true);
  const m = LIBS['Adafruit_VL53L0X.h'].types.VL53L0X_RangingMeasurementData_t();
  assert.equal(run(lox.rangingTest(m)), 0);
  assert.equal(m.RangeMilliMeter, 300);
  assert.equal(m.RangeStatus, 0);
  range = 8190;
  run(lox.rangingTest(m));
  assert.equal(m.RangeStatus, 4, 'out of range');
});

// ---------------------------------------------------------------- servos
test('Servo (Uno): 1500 µs on attach, write(90) → 1472 µs, read() round-trips', () => {
  const env = makeEnv('uno');
  const s = make(env, 'Servo.h', 'Servo');
  assert.equal(s.attach(9), 0);
  s.write(90);
  s.write(2000);
  assert.deepEqual(env.ev.filter(e => e.op === 'servo').map(e => [e.pin, e.us, e.periodUs]), [[9, 1500, 20000], [9, 1472, 20000], [9, 2000, 20000]]);
  s.write(90);
  assert.equal(s.read(), 90);
  s.detach();
  assert.deepEqual(env.ev.filter(e => e.op === 'servo').at(-1).us, null);
});

test('ESP32Servo: nothing until the first write, 10-bit LEDC steps', () => {
  const env = makeEnv('esp32');
  const s = make(env, 'ESP32Servo.h', 'Servo');
  s.attach(13);
  assert.equal(env.ev.filter(e => e.op === 'servo').length, 0);
  s.write(90); // 1472 µs → 75 ticks of 19.53 µs
  const [e] = env.ev.filter(x => x.op === 'servo');
  near(e.us, (75 * 20000) / 1024, 1e-9);
  assert.equal(s.readMicroseconds(), 1464);
  assert.equal(s.attach(34), 0, 'input-only pin refused');
  assert.ok(env.messages.some(m => /input-only/.test(m.msg)));
});

// ---------------------------------------------------------------- core
test('Wire: status codes, buffer limit and a hint when Wire.begin() is missing', () => {
  const env = makeEnv('uno', { i2c: { 0x50: regDevice({ 0x10: 0xab, 0x11: 0xcd }) } });
  const w = env.wire;
  w.beginTransmission(0x50);
  assert.equal(w.endTransmission(), 4);
  assert.ok(env.messages.some(m => /Wire\.begin\(\)/.test(m.msg)));
  w.begin();
  w.beginTransmission(0x51);
  assert.equal(w.endTransmission(), 2);
  w.beginTransmission(0x50);
  assert.equal(w.write(new Array(40).fill(0), 40), 32, 'AVR buffer is 32 bytes');
  w.beginTransmission(0x50);
  w.write(0x10);
  assert.equal(w.endTransmission(), 0);
  assert.equal(w.requestFrom(0x50, 2), 2);
  assert.deepEqual([w.read(), w.read(), w.read()], [0xab, 0xcd, -1]);
});

test('EEPROM: AVR cells persist with 3.3 ms writes; ESP32 needs begin() and commit()', () => {
  const env = makeEnv('uno');
  const E = LIBS['EEPROM.h'].globals.EEPROM.create(env.ctx);
  assert.equal(E.length(), 1024);
  const t0 = env.now();
  E.write(10, 300);
  near(env.now() - t0, 3300, 1);
  assert.equal(E.read(10), 44);
  E.update(10, 44);
  near(env.now() - t0, 3300, 1, 'update() skips unchanged cells');

  const env2 = makeEnv('esp32');
  const E2 = LIBS['EEPROM.h'].globals.EEPROM.create(env2.ctx);
  E2.write(0, 1);
  assert.ok(env2.messages.some(m => /EEPROM\.begin/.test(m.msg)));
  assert.equal(E2.begin(64), true);
  E2.write(0, 7);
  assert.equal(E2.commit(), true);
  const again = LIBS['EEPROM.h'].classes.EEPROMClass.create({ ...env2.ctx }, []);
  again.begin(64);
  assert.equal(again.read(0), 7, 'committed data survives a restart of the program');
});

// ---------------------------------------------------------------- serial, radio
test('SoftwareSerial: TX bytes with bit time, 64-byte RX buffer, one listening port', () => {
  const env = makeEnv('uno');
  const a = make(env, 'SoftwareSerial.h', 'SoftwareSerial', 10, 11);
  a.begin(9600);
  const port = env.uarts[0];
  assert.deepEqual(port.port, { rx: 10, tx: 11 });
  const t0 = env.now();
  a.print('ok');
  assert.deepEqual(port.tx, [0x6f, 0x6b]);
  near(env.now() - t0, 2 * (10e6 / 9600), 0.01);
  port.rx.push(...new Array(70).fill(65));
  assert.equal(a.available(), 63);
  assert.equal(a.overflow(), true);
  assert.equal(a.read(), 65);

  const b = make(env, 'SoftwareSerial.h', 'SoftwareSerial', 8, 9);
  b.begin(9600);
  assert.equal(a.isListening(), false);
  port.rx.push(66);
  // bytes received while listening stay readable; the byte that arrived afterwards is lost
  assert.equal(a.available(), 62);
  const rest = [];
  while (a.available()) rest.push(a.read());
  assert.ok(rest.every(c => c === 65));
  a.listen();
  assert.equal(b.isListening(), false);
});

test('WiFi: short passwords fail at once, joining takes about 2 s, IP as IPAddress', () => {
  const env = makeEnv('esp32');
  const W = LIBS['WiFi.h'];
  const WiFi = W.globals.WiFi.create(env.ctx);
  assert.equal(WiFi.begin('lab', 'short'), W.constants.WL_CONNECT_FAILED);
  assert.equal(WiFi.begin('lab', 'longenough'), W.constants.WL_DISCONNECTED);
  assert.equal(WiFi.status(), W.constants.WL_DISCONNECTED);
  env.hal.advance(2_100_000);
  assert.equal(WiFi.status(), W.constants.WL_CONNECTED);
  assert.equal(WiFi.localIP().toString(), '192.168.1.23');
  assert.equal(WiFi.SSID(), 'lab');
  env.hal.wifiAP = { ssid: 'LabNet', password: 'secret123' };
  WiFi.begin('Other', 'whatever1');
  env.hal.advance(2_100_000);
  assert.equal(WiFi.status(), W.constants.WL_NO_SSID_AVAIL);
  assert.ok(env.messages.some(m => /LabNet/.test(m.msg)));
});

// ---------------------------------------------------------------- input
test('Keypad: column scan finds the pressed key, then HOLD and RELEASED states', () => {
  const rows = [9, 8, 7, 6], cols = [5, 4, 3, 2];
  let pressed = true; // key '6' = row 1, column 2
  const inputs = {};
  rows.forEach((r, ri) => {
    inputs[r] = (t, levels, modes) => !(pressed && ri === 1 && modes[3] === 1 && levels[3] === 0);
  });
  const env = makeEnv('uno', { inputs });
  const keys = [['1', '2', '3', 'A'], ['4', '5', '6', 'B'], ['7', '8', '9', 'C'], ['*', '0', '#', 'D']];
  const km = LIBS['Keypad.h'].functions.makeKeymap.fn(env.ctx, keys);
  const kp = make(env, 'Keypad.h', 'Keypad', km, rows, cols, 4, 4);
  env.hal.advance(11_000);
  assert.equal(kp.getKey(), '6'.charCodeAt(0));
  env.hal.advance(11_000);
  assert.equal(kp.getKey(), 0, 'a held key is reported once');
  env.hal.advance(600_000);
  kp.getKeys();
  assert.equal(kp.key[0].kstate, LIBS['Keypad.h'].constants.HOLD);
  pressed = false;
  env.hal.advance(11_000);
  kp.getKeys();
  assert.equal(kp.key[0].kstate, LIBS['Keypad.h'].constants.RELEASED);
  // the scan drives one column LOW at a time and releases it again
  const colWrites = env.writes(cols).slice(0, 8).map(e => `${e.pin}:${e.v}`);
  assert.deepEqual(colWrites, ['5:0', '5:1', '4:0', '4:1', '3:0', '3:1', '2:0', '2:1']);
});

test('Encoder: interrupts on both Uno pins, four counts per quadrature cycle', () => {
  const env = makeEnv('uno', { inputs: { 2: 1, 3: 1 } });
  const enc = make(env, 'Encoder.h', 'Encoder', 2, 3);
  assert.ok(env.irq[2] && env.irq[3]);
  const step = (a, b) => {
    const changed = env.inputs[2] !== a ? 2 : 3;
    env.inputs[2] = a; env.inputs[3] = b;
    env.irq[changed]();
  };
  [[1, 0], [0, 0], [0, 1], [1, 1]].forEach(([a, b]) => step(a, b));
  assert.equal(enc.read(), 4);
  [[0, 1], [0, 0], [1, 0], [1, 1]].forEach(([a, b]) => step(a, b));
  assert.equal(enc.readAndReset(), 0);
  enc.write(100);
  assert.equal(enc.read(), 100);
  const slow = make(makeEnv('uno', { inputs: { 7: 1, 8: 1 } }), 'Encoder.h', 'Encoder', 7, 8);
  assert.equal(slow.read(), 0, 'polled when the pins have no interrupt');
});

test('IRremote: IrReceiver (new API) and IRrecv + decode_results (classic API)', () => {
  const frames = [{ protocol: 'NEC', address: 0x00, command: 0x45, raw: 0xba45ff00, repeat: false }];
  const env = makeEnv('uno', { protocols: { ir: () => frames.shift() ?? null } });
  const ir = LIBS['IRremote.hpp'].globals.IrReceiver.create(env.ctx);
  assert.equal(ir.decode(), false);
  assert.ok(env.messages.some(m => /IrReceiver\.begin/.test(m.msg)));
  ir.begin(11);
  assert.equal(ir.decode(), true);
  assert.deepEqual(env.proto('ir').at(-1).payload, { op: 'poll' });
  const d = ir.decodedIRData;
  assert.equal(d.protocol, LIBS['IRremote.hpp'].constants.NEC);
  assert.equal(d.command, 0x45);
  assert.equal(d.decodedRawData, 0xba45ff00);
  assert.equal(ir.getProtocolString(), 'NEC');
  assert.equal(ir.decode(), true, 'without resume() the same frame decodes again');
  ir.resume();
  frames.push({ protocol: 'NEC', address: 0x00, command: 0x45, repeat: true });
  assert.equal(ir.decode(), true);
  assert.equal(d.flags & 0x01, 1);
  assert.equal(d.decodedRawData, 0);
  const lines = [];
  ir.printIRResultShort({ println: s => lines.push(s) });
  assert.match(lines[0], /Protocol=NEC Address=0x0 Command=0x45 Repeat/);

  const env2 = makeEnv('uno', { protocols: { ir: () => frames.shift() ?? null } });
  const old = make(env2, 'IRremote.h', 'IRrecv', 11);
  old.enableIRIn();
  const results = LIBS['IRremote.h'].types.decode_results();
  frames.push({ protocol: 'NEC', address: 0x00, command: 0x45, repeat: false });
  assert.equal(old.decode(results), true);
  assert.equal(results.value, 0x00ffa25d);
  assert.equal(results.bits, 32);
  old.resume();
  frames.push({ protocol: 'NEC', address: 0x00, command: 0x45, repeat: true });
  old.decode(ref({ r: results }, 'r'));
  assert.equal(results.value, 0xffffffff);
});

// ---------------------------------------------------------------- R3 additions
test('ESP32Servo: read() comes back from the 10-bit ticks, so write(45) reads 43 as on the real board', () => {
  const env = makeEnv('esp32');
  const s = make(env, 'ESP32Servo.h', 'Servo');
  s.attach(13, 500, 2400);
  s.write(45);            // map → 975 µs → 49 ticks → 957 µs → map(958, 500, 2400, 0, 180) = 43
  assert.equal(s.readMicroseconds(), 957);
  assert.equal(s.read(), 43);
});

test('Adafruit unified sensors: DHT_Unified describes and reads the DHT, MPU6050 hands out one sensor per part', () => {
  const env = makeEnv('uno', { protocols: { dht: () => ({ t: 21.3, h: 40.2 }) } });
  const dht = make(env, 'DHT_U.h', 'DHT_Unified', 2, 11);
  dht.begin();
  const s = {};
  dht.temperature().getSensor(ref({ s }, 's'));
  assert.deepEqual([s.name, s.type, s.min_value, s.max_value, s.resolution, s.min_delay, s.sensor_id], ['DHT11', 13, 0, 50, 2, 1000000, -1]);
  dht.humidity().getSensor(ref({ s }, 's'));
  assert.deepEqual([s.type, s.min_value, s.max_value, s.resolution], [12, 20, 80, 5]);
  env.hal.advance(2_000_000);
  const e = {};
  assert.equal(run(dht.temperature().getEvent(ref({ e }, 'e'))), true);
  assert.equal(e.type, 13);
  near(e.temperature, 21.3, 0.11);
  run(dht.humidity().getEvent(ref({ e }, 'e')));
  near(e.relative_humidity, 40, 1);

  const env2 = makeEnv('uno', { i2c: { 0x68: regDevice({ 0x75: 0x68, 0x3f: 0x40 }) } });
  const mpu = make(env2, 'Adafruit_MPU6050.h', 'Adafruit_MPU6050');
  assert.equal(run(mpu.begin()), true);
  const a = mpu.getAccelerometerSensor();
  assert.equal(a, mpu.getAccelerometerSensor(), 'the same object every time');
  const sa = {};
  mpu.getGyroSensor().getSensor(ref({ sa }, 'sa'));
  assert.deepEqual([sa.name, sa.type, sa.sensor_id, sa.max_value], ['MPU6050_G', 4, 0x6001, 34.91]);
  const ev = {};
  assert.equal(run(a.getEvent(ref({ ev }, 'ev'))), true);
  assert.deepEqual([ev.type, ev.sensor_id], [1, 0]);
  near(ev.acceleration.z, 9.80665, 0.01);
});

test('SSD1306: a sketch set up for a 64-pixel-wide panel is told the lab panels are 128 wide', () => {
  const env = makeEnv('uno', { i2c: { 0x3c: sink() } });
  const d = make(env, 'Adafruit_SSD1306.h', 'Adafruit_SSD1306', 64, 48, env.wire, -1);
  assert.equal(run(d.begin(2, 0x3c)), true);
  assert.ok(env.messages.some(m => /128×64 and 128×32/.test(m.msg) && /left 64 columns/.test(m.msg)));
});

test('FastLED EVERY_N timers: first true after one period, then once per period; trigger() and setPeriod()', () => {
  const env = makeEnv('uno');
  const t = make(env, 'FastLED.h', 'CEveryNMillis', 100);
  const step = ms => env.hal.advance(ms * 1000);
  assert.equal(t['operator bool'](), false);
  step(99); assert.equal(t.ready(), false);
  assert.equal(t.getRemaining(), 1);
  step(1); assert.equal(t['operator bool'](), true);
  assert.equal(t.ready(), false, 'resets when it fires');
  t.trigger(); assert.equal(t.ready(), true);
  t.setPeriod(10); step(10); assert.equal(t.ready(), true);
  // EVERY_N_SECONDS counts whole seconds of millis() / 1000, like FastLED's seconds16()
  step(1000 - (Math.floor(env.now() / 1000) % 1000));
  const sec = make(env, 'FastLED.h', 'CEveryNSeconds', 2);
  step(1999); assert.equal(sec.ready(), false);
  step(1); assert.equal(sec.ready(), true);
});
