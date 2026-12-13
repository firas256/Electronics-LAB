// R-lang — a small in-memory HAL (CONTRACTS.md §3) for tests: no circuit, no devices. Pins remember what the sketch
// did, inputs are set by the test, I2C devices are plain JS objects, UARTs collect text. Every call is logged so a
// test can check exact timing (digitalWrite log entries carry the virtual time in µs).
// MOCK_BOARDS follow the §3 pin numbering exactly (uno, nano, mega, esp32, esp32c3, esp8266, pico).

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const each = (nums, f) => Object.fromEntries(nums.map(n => [n, f(n)]));

const AVR = { core: 'avr', cpuMHz: 16, intBits: 16, doubleBits: 32, adcBits: 10, adcMaxV: 5, vcc: 5, inputOnly: [], strapping: [], maxPinmA: 40, recPinmA: 20 };
const ESP32_GPIO = [0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39];
const C3_GPIO = [...range(0, 10), 20, 21];
const ESP8266 = { D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15, RX: 3, TX: 1, A0: 17 };
const PICO_GPIO = [...range(0, 22), 26, 27, 28];

export const MOCK_BOARDS = {
  uno: {
    ...AVR, type: 'uno', pins: { ...each(range(0, 13), n => `D${n}`), ...each(range(14, 19), n => `A${n - 14}`) },
    pwm: [3, 5, 6, 9, 10, 11], analog: each(range(14, 19), n => n - 14), interrupts: { 2: 0, 3: 1 },
    constants: { LED_BUILTIN: 13, ...Object.fromEntries(range(0, 5).map(i => [`A${i}`, 14 + i])), SDA: 18, SCL: 19 },
    i2c: [{ sda: 18, scl: 19 }], serial: [{ name: 'Serial', rx: 0, tx: 1, usb: true }], flashKB: 32, ramKB: 2,
  },
  nano: {
    ...AVR, type: 'nano', pins: { ...each(range(0, 13), n => `D${n}`), ...each(range(14, 21), n => `A${n - 14}`) },
    pwm: [3, 5, 6, 9, 10, 11], inputOnly: [20, 21], analog: each(range(14, 21), n => n - 14), interrupts: { 2: 0, 3: 1 },
    constants: { LED_BUILTIN: 13, ...Object.fromEntries(range(0, 7).map(i => [`A${i}`, 14 + i])), SDA: 18, SCL: 19 },
    i2c: [{ sda: 18, scl: 19 }], serial: [{ name: 'Serial', rx: 0, tx: 1, usb: true }], flashKB: 32, ramKB: 2,
  },
  mega: {
    ...AVR, type: 'mega', pins: { ...each(range(0, 53), n => `D${n}`), ...each(range(54, 69), n => `A${n - 54}`) },
    pwm: [...range(2, 13), 44, 45, 46], analog: each(range(54, 69), n => n - 54), interrupts: { 2: 0, 3: 1, 21: 2, 20: 3, 19: 4, 18: 5 },
    constants: { LED_BUILTIN: 13, ...Object.fromEntries(range(0, 15).map(i => [`A${i}`, 54 + i])), SDA: 20, SCL: 21 },
    i2c: [{ sda: 20, scl: 21 }],
    serial: [{ name: 'Serial', rx: 0, tx: 1, usb: true }, { name: 'Serial1', rx: 19, tx: 18 }, { name: 'Serial2', rx: 17, tx: 16 }, { name: 'Serial3', rx: 15, tx: 14 }],
    flashKB: 256, ramKB: 8,
  },
  esp32: {
    type: 'esp32', core: 'esp32', cpuMHz: 240, intBits: 32, doubleBits: 64, adcBits: 12, adcMaxV: 3.3, vcc: 3.3,
    pins: each(ESP32_GPIO, n => `GPIO${n}`), pwm: ESP32_GPIO.filter(n => n < 34), inputOnly: [34, 35, 36, 39],
    analog: { 36: 0, 39: 3, 32: 4, 33: 5, 34: 6, 35: 7, 4: 10, 0: 11, 2: 12, 15: 13, 13: 14, 12: 15, 14: 16, 27: 17, 25: 18, 26: 19 },
    interrupts: each(ESP32_GPIO, n => n),
    constants: { LED_BUILTIN: 2, A0: 36, A3: 39, A4: 32, A5: 33, A6: 34, A7: 35, A10: 4, A11: 0, A12: 2, A13: 15, A14: 13, A15: 12, A16: 14, A17: 27, A18: 25, A19: 26, SDA: 21, SCL: 22 },
    i2c: [{ sda: 21, scl: 22 }], serial: [{ name: 'Serial', rx: 3, tx: 1, usb: true }, { name: 'Serial2', rx: 16, tx: 17 }],
    strapping: [0, 2, 5, 12, 15], flashKB: 4096, ramKB: 320, maxPinmA: 40, recPinmA: 20,
  },
  esp32c3: {
    type: 'esp32c3', core: 'esp32c3', cpuMHz: 160, intBits: 32, doubleBits: 64, adcBits: 12, adcMaxV: 3.3, vcc: 3.3,
    pins: each(C3_GPIO, n => `GPIO${n}`), pwm: C3_GPIO, inputOnly: [], analog: each(range(0, 5), n => n), interrupts: each(C3_GPIO, n => n),
    constants: { LED_BUILTIN: 8, A0: 0, A1: 1, A2: 2, A3: 3, A4: 4, A5: 5, SDA: 8, SCL: 9 },
    i2c: [{ sda: 8, scl: 9 }], serial: [{ name: 'Serial', usb: true }, { name: 'Serial1', rx: 20, tx: 21 }],
    strapping: [2, 8, 9], flashKB: 4096, ramKB: 400, maxPinmA: 40, recPinmA: 20,
  },
  esp8266: {
    type: 'esp8266', core: 'esp8266', cpuMHz: 80, intBits: 32, doubleBits: 64, adcBits: 10, adcMaxV: 3.3, vcc: 3.3,
    pins: Object.fromEntries(Object.entries(ESP8266).map(([id, n]) => [n, id])), pwm: [0, 1, 2, 3, 4, 5, 12, 13, 14, 15],
    inputOnly: [17], analog: { 17: 0 }, interrupts: each([0, 1, 2, 3, 4, 5, 12, 13, 14, 15], n => n),
    constants: { ...ESP8266, LED_BUILTIN: 2, SDA: 4, SCL: 5 },
    i2c: [{ sda: 4, scl: 5 }], serial: [{ name: 'Serial', rx: 3, tx: 1, usb: true }],
    strapping: [0, 2, 15], flashKB: 4096, ramKB: 80, maxPinmA: 12, recPinmA: 6,
  },
  pico: {
    type: 'pico', core: 'rp2040', cpuMHz: 133, intBits: 32, doubleBits: 64, adcBits: 10, adcMaxV: 3.3, vcc: 3.3,
    pins: each(PICO_GPIO, n => `GP${n}`), pwm: [...PICO_GPIO, 25], inputOnly: [], analog: { 26: 0, 27: 1, 28: 2 },
    interrupts: each([...PICO_GPIO, 25], n => n),
    constants: { LED_BUILTIN: 25, A0: 26, A1: 27, A2: 28, SDA: 4, SCL: 5 },
    i2c: [{ sda: 4, scl: 5 }], serial: [{ name: 'Serial', usb: true }, { name: 'Serial1', rx: 1, tx: 0 }],
    strapping: [], flashKB: 2048, ramKB: 264, maxPinmA: 12, recPinmA: 4,
  },
};
for (const b of Object.values(MOCK_BOARDS)) b.ramBytes = b.ramKB * 1024;

// opts: { analog: { pin: value }, inputs: { pin: 0|1 }, i2c: { addr: { write(bytes), read(n) } }, pulse(pin, level) → µs,
//         protocol(kind, pins, payload) → result, touch: { pin: value } }
export function createMockHal(board = MOCK_BOARDS.uno, opts = {}) {
  const avr = board.core === 'avr';
  const pins = {};
  const ints = {};
  const ports = new Map();
  const buses = [];
  const pin = n => pins[n] || (pins[n] = { mode: 0, level: 0, duty: 0, servoUs: null, pwm: null });
  const analogPin = n => (avr && n < 8 ? +Object.keys(board.analog).find(p => board.analog[p] === n) : n);

  const hal = {
    board,
    rt: null,
    pins,
    analog: { ...(opts.analog || {}) },
    inputs: { ...(opts.inputs || {}) },
    writes: [],               // digitalWrite log: { t, pin, v }
    servos: {},               // pin → pulse µs (null = stopped)
    tones: [],                // { t, pin, freq, ms } (freq 0 = noTone)
    shifted: [],              // bytes sent with shiftOut
    i2cLog: [],               // { t, addr, bytes } / { t, addr, read: n }
    logs: [],                 // { level, msg, line }
    restarts: 0,
    devices: { ...(opts.i2c || {}) },
    pinMode(n, mode) { pin(n).mode = mode; },
    digitalWrite(n, v) {
      const p = pin(n);
      const old = p.level;
      p.level = v ? 1 : 0;
      p.duty = p.level;
      hal.writes.push({ t: hal.now(), pin: n, v: p.level });
      if (old !== p.level && ints[n]) hal.edge(n, p.level);
    },
    digitalRead(n) {
      if (n in hal.inputs) return hal.inputs[n] ? 1 : 0;
      const p = pin(n);
      if (p.mode === 1) return p.level;
      return p.mode === 2 ? 1 : 0;
    },
    analogRead(n) { const v = hal.analog[analogPin(n)] ?? 0; return Math.max(0, Math.min((1 << board.adcBits) - 1, Math.round(v))); },
    analogReadMilliVolts(n) { return Math.round((hal.analogRead(n) * board.adcMaxV * 1000) / ((1 << board.adcBits) - 1)); },
    analogWrite(n, value, bits = 8) {
      const max = 2 ** bits - 1;
      if (avr && !board.pwm.includes(n)) { hal.digitalWrite(n, value >= 128 ? 1 : 0); return; }
      pin(n).duty = Math.max(0, Math.min(1, value / max));
    },
    pwm(n, freq, duty) { pin(n).pwm = { freq, duty }; pin(n).duty = duty; },
    servo(n, us) { hal.servos[n] = us; pin(n).servoUs = us; },
    tone(n, freq, ms = 0) { hal.tones.push({ t: hal.now(), pin: n, freq, ms }); },
    noTone(n) { hal.tones.push({ t: hal.now(), pin: n, freq: 0, ms: 0 }); },
    pulseIn(n, level, timeout = 1e6) {
      const us = opts.pulse ? opts.pulse(n, level) : 0;
      const wait = us > 0 && us < timeout ? us + 50 : timeout;
      hal.advance(wait);
      return us > 0 && us < timeout ? Math.round(us) : 0;
    },
    shiftOut(d, c, order, byte) { hal.shifted.push(byte & 255); },
    shiftIn() { return opts.shiftIn ?? 0; },
    attachInterrupt(n, fn, mode) { ints[n] = { fn, mode, level: hal.digitalRead(n) }; },
    detachInterrupt(n) { delete ints[n]; },
    // test helper: drive an input pin; fires the interrupt like the edge detector of the sim
    edge(n, level) {
      hal.inputs[n] = level ? 1 : 0;
      const it = ints[n];
      if (!it) return;
      const old = it.level;
      it.level = level ? 1 : 0;
      const m = it.mode;
      if ((m === 1 && old !== it.level) || (m === 3 && !old && it.level) || (m === 2 && old && !it.level) || (m === 0 && !it.level)) hal.rt?.interrupt(it.fn);
    },
    i2c: {
      begin(sda, scl, bus = 0) { buses[bus] = { clock: 100000 }; },
      setClock(hz, bus = 0) { if (buses[bus]) buses[bus].clock = hz; },
      write(addr, bytes, bus = 0) {
        const b = buses[bus];
        if (!b) return 4;
        hal.advance(((bytes.length + 1) * 9e6) / b.clock);
        hal.i2cLog.push({ t: hal.now(), addr, bytes: [...bytes] });
        const dev = hal.devices[addr];
        if (!dev) return 2;
        return dev.write ? dev.write([...bytes]) ?? 0 : 0;
      },
      read(addr, n, bus = 0) {
        const b = buses[bus];
        if (!b) return [];
        hal.advance(((n + 1) * 9e6) / b.clock);
        hal.i2cLog.push({ t: hal.now(), addr, read: n });
        const dev = hal.devices[addr];
        return dev && dev.read ? dev.read(n) : [];
      },
    },
    uart(port) {
      const key = typeof port === 'object' ? `${port.rx}/${port.tx}` : port;
      if (!ports.has(key)) {
        const u = {
          baud: 0, out: '', rx: [],
          begin(baud) { u.baud = baud; },
          end() { u.baud = 0; },
          write(byte) { u.out += String.fromCharCode(byte & 255); return 1; },
          available() { return u.rx.length; },
          read() { return u.rx.length ? u.rx.shift() : -1; },
          peek() { return u.rx.length ? u.rx[0] : -1; },
          flush() {},
        };
        ports.set(key, u);
      }
      return ports.get(key);
    },
    // test helpers for serial ports
    serialOut: (port = 0) => hal.uart(port).out,
    serialIn(text, port = 0) { const u = hal.uart(port); for (const ch of text) u.rx.push(ch.charCodeAt(0) & 255); },
    protocol(kind, p, payload) { return opts.protocol ? opts.protocol(kind, p, payload) : null; },
    touchRead(n) { return opts.touch?.[n] ?? 70; },
    now() { return hal.rt ? hal.rt.now : 0; },
    advance(us) { if (hal.rt) hal.rt.advance(us); },
    restart() { hal.restarts++; },
    log(level, msg, line) { hal.logs.push({ level, msg, line }); },
  };
  return hal;
}
