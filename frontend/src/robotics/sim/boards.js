// Robotics Lab — microcontroller boards (CONTRACTS.md §3): Arduino pin numbering, capabilities, and the electrical
// model of each board (USB port and fuse, barrel jack / VIN path, on-board regulators with dropout, current limit and
// heating, MCU supply current, Wi-Fi current peaks, GPIO pins with ESD clamps, on-board LEDs).
// Numbers come from the boards' schematics and the chips' datasheets (ATmega328P/2560, ESP32-WROOM-32, ESP32-C3,
// ESP8266EX, RP2040, CYW43439; NCP1117, LP2985, AMS1117, ME6211, RT6150; MF-MSMF050 polyfuse).
// Radios (phase 2, sim/net): dev.state.radio = { wifi, bt, ble, espnow, txUntil } set by the wireless libraries;
// radioA = { avg, peak } is what the radio adds to the chip's own current (average while on, transmit bursts: beacons
// every 102.4 ms plus every packet sent), so a weak supply browns out on the peaks like the real boards.

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const each = (nums, f) => Object.fromEntries(nums.map(n => [n, f(n)]));
const aConsts = (count, first) => Object.fromEntries(range(0, count - 1).map(i => [`A${i}`, first + i]));   // A0 = first…

// ---------- pin maps ----------
const UNO_PINS = { ...each(range(0, 13), n => `D${n}`), ...each(range(14, 19), n => `A${n - 14}`) };
const NANO_PINS = { ...UNO_PINS, 20: 'A6', 21: 'A7' };
const MEGA_PINS = { ...each(range(0, 53), n => `D${n}`), ...each(range(54, 69), n => `A${n - 54}`) };
const ESP32_HDR = [36, 39, 34, 35, 32, 33, 25, 26, 27, 14, 12, 13, 23, 22, 1, 3, 21, 19, 18, 5, 17, 16, 4, 2, 15];
const ESP32_PINS = each(ESP32_HDR, n => `GPIO${n}`);
const C3_NUMS = [...range(0, 10), 20, 21];
const C3_PINS = each(C3_NUMS, n => `GPIO${n}`);
const ESP8266_PINS = { 16: 'D0', 5: 'D1', 4: 'D2', 0: 'D3', 2: 'D4', 14: 'D5', 12: 'D6', 13: 'D7', 15: 'D8', 3: 'RX', 1: 'TX', 17: 'A0' };
const PICO_NUMS = [...range(0, 22), 26, 27, 28];
const PICO_PINS = each(PICO_NUMS, n => `GP${n}`);
const isPico = b => b.core === 'rp2040';

const AVR = {
  core: 'avr', cpuMHz: 16, intBits: 16, doubleBits: 32, adcBits: 10, adcMaxV: 5, vcc: 5, maxPinmA: 40, recPinmA: 20,
  vilF: 0.3, vihF: 0.6, rout: 25, rpull: 35e3, brownoutV: 2.7, minRunV: 3.8, absMaxV: 6.0, bootMs: 65,
  strapping: [], dac: [], adc2: [], touch: {}, totalmA: 200, pwmChannels: Infinity, adcUs: 112, ioUs: 4,
};
const ESP = {
  core: 'esp32', cpuMHz: 240, intBits: 32, doubleBits: 64, adcBits: 12, adcMaxV: 3.3, vcc: 3.3, maxPinmA: 40, recPinmA: 20,
  vilF: 0.25, vihF: 0.75, rout: 30, rpull: 45e3, brownoutV: 2.43, minRunV: 2.3, absMaxV: 3.6, bootMs: 300, totalmA: 1200,
  adcUs: 10, ioUs: 0.15,
};

export const BOARDS = {
  uno: {
    ...AVR, type: 'uno', name: 'Arduino Uno', mcuName: 'ATmega328P', pins: UNO_PINS,
    pwm: [3, 5, 6, 9, 10, 11], pwmFreq: { 5: 980, 6: 980 }, pwmHz: 490,
    inputOnly: [], analog: each(range(14, 19), n => n - 14), interrupts: { 2: 0, 3: 1 },
    constants: { LED_BUILTIN: 13, ...aConsts(6, 14), SDA: 18, SCL: 19, SS: 10, MOSI: 11, MISO: 12, SCK: 13, NUM_DIGITAL_PINS: 20, NUM_ANALOG_INPUTS: 6 },
    i2c: [{ sda: 18, scl: 19 }], serial: [{ name: 'Serial', rx: 0, tx: 1, usb: true, buf: 64 }],
    flashKB: 32, ramKB: 2, flashBytes: 32256, ramBytes: 2048, ledBuiltin: 13,
    timers: { servo: [9, 10], tone: [3, 11] },
    rails: { vcc: '5V', gnd: 'GND1', vin: 'VIN', v33: '3V3', reset: 'RESET', ioref: 'IOREF' }, coreA: 0.046,
  },
  nano: {
    ...AVR, type: 'nano', name: 'Arduino Nano', mcuName: 'ATmega328P', pins: NANO_PINS,
    pwm: [3, 5, 6, 9, 10, 11], pwmFreq: { 5: 980, 6: 980 }, pwmHz: 490,
    inputOnly: [20, 21], analogOnly: [20, 21], analog: each(range(14, 21), n => n - 14), interrupts: { 2: 0, 3: 1 },
    constants: { LED_BUILTIN: 13, ...aConsts(8, 14), SDA: 18, SCL: 19, SS: 10, MOSI: 11, MISO: 12, SCK: 13, NUM_DIGITAL_PINS: 20, NUM_ANALOG_INPUTS: 8 },
    i2c: [{ sda: 18, scl: 19 }], serial: [{ name: 'Serial', rx: 0, tx: 1, usb: true, buf: 64 }],
    flashKB: 32, ramKB: 2, flashBytes: 30720, ramBytes: 2048, ledBuiltin: 13,
    timers: { servo: [9, 10], tone: [3, 11] },
    rails: { vcc: '5V', gnd: 'GND1', vin: 'VIN', v33: '3V3', reset: 'RST1' }, coreA: 0.022,
  },
  mega: {
    ...AVR, type: 'mega', name: 'Arduino Mega 2560', mcuName: 'ATmega2560', pins: MEGA_PINS,
    pwm: [...range(2, 13), 44, 45, 46], pwmFreq: { 4: 980, 13: 980 }, pwmHz: 490,
    inputOnly: [], analog: each(range(54, 69), n => n - 54), interrupts: { 2: 0, 3: 1, 21: 2, 20: 3, 19: 4, 18: 5 },
    constants: { LED_BUILTIN: 13, ...aConsts(16, 54), SDA: 20, SCL: 21, SS: 53, MOSI: 51, MISO: 50, SCK: 52, NUM_DIGITAL_PINS: 70, NUM_ANALOG_INPUTS: 16 },
    i2c: [{ sda: 20, scl: 21 }],
    serial: [{ name: 'Serial', rx: 0, tx: 1, usb: true, buf: 64 }, { name: 'Serial1', rx: 19, tx: 18, buf: 64 }, { name: 'Serial2', rx: 17, tx: 16, buf: 64 }, { name: 'Serial3', rx: 15, tx: 14, buf: 64 }],
    flashKB: 256, ramKB: 8, flashBytes: 253952, ramBytes: 8192, ledBuiltin: 13,
    timers: { servo: [11, 12], tone: [9, 10] },
    rails: { vcc: '5V1', gnd: 'GND1', vin: 'VIN', v33: '3V3', reset: 'RESET', ioref: 'IOREF' }, coreA: 0.07,
  },
  esp32: {
    ...ESP, type: 'esp32', name: 'ESP32 DevKit', mcuName: 'ESP32', pins: ESP32_PINS,
    pwm: ESP32_HDR.filter(n => n < 34), pwmHz: 1000, pwmChannels: 16,
    inputOnly: [34, 35, 36, 39], noPullup: [34, 35, 36, 39],
    analog: { 36: 0, 39: 3, 32: 4, 33: 5, 34: 6, 35: 7, 4: 10, 0: 11, 2: 12, 15: 13, 13: 14, 12: 15, 14: 16, 27: 17, 25: 18, 26: 19 },
    adc2: [0, 2, 4, 12, 13, 14, 15, 25, 26, 27], dac: [25, 26],
    touch: { 4: 0, 0: 1, 2: 2, 15: 3, 13: 4, 12: 5, 14: 6, 27: 7, 33: 8, 32: 9 },
    interrupts: each(ESP32_HDR, n => n),
    constants: {
      LED_BUILTIN: 2, BUILTIN_LED: 2, A0: 36, A3: 39, A4: 32, A5: 33, A6: 34, A7: 35, A10: 4, A11: 0, A12: 2, A13: 15, A14: 13, A15: 12,
      A16: 14, A17: 27, A18: 25, A19: 26, SDA: 21, SCL: 22, SS: 5, MOSI: 23, MISO: 19, SCK: 18, TX: 1, RX: 3, DAC1: 25, DAC2: 26,
      T0: 4, T1: 0, T2: 2, T3: 15, T4: 13, T5: 12, T6: 14, T7: 27, T8: 33, T9: 32,
    },
    i2c: [{ sda: 21, scl: 22 }, { sda: null, scl: null }],
    serial: [{ name: 'Serial', rx: 3, tx: 1, usb: true, buf: 256 }, { name: 'Serial1', rx: 9, tx: 10, flashPins: true, buf: 256 }, { name: 'Serial2', rx: 16, tx: 17, buf: 256 }],
    strapping: [0, 2, 5, 12, 15], flashKB: 4096, ramKB: 320, flashBytes: 1310720, ramBytes: 327680,
    ledBuiltin: 2, bootPin: 0, wifi: true, radioA: { avg: 0.065, peak: 0.19 }, btA: { avg: 0.03, peak: 0.075 },
    rails: { vcc: '3V3', gnd: 'GND1', v5: 'VIN', en: 'EN' }, coreA: 0.055,
  },
  esp32c3: {
    ...ESP, type: 'esp32c3', name: 'ESP32-C3 SuperMini', mcuName: 'ESP32-C3', core: 'esp32c3', cpuMHz: 160, pins: C3_PINS,
    pwm: C3_NUMS, pwmHz: 1000, pwmChannels: 6, inputOnly: [], brownoutV: 2.5,
    analog: each(range(0, 5), n => n), adc2: [5], dac: [], touch: {},
    interrupts: each(C3_NUMS, n => n),
    constants: { LED_BUILTIN: 8, A0: 0, A1: 1, A2: 2, A3: 3, A4: 4, A5: 5, SDA: 8, SCL: 9, SS: 7, MOSI: 6, MISO: 5, SCK: 4, TX: 21, RX: 20 },
    i2c: [{ sda: 8, scl: 9 }],
    serial: [{ name: 'Serial', rx: null, tx: null, usb: true, buf: 256 }, { name: 'Serial1', rx: 20, tx: 21, buf: 256 }],
    strapping: [2, 8, 9], flashKB: 4096, ramKB: 400, flashBytes: 1310720, ramBytes: 327680,
    ledBuiltin: 8, ledActiveLow: true, bootPin: 9, wifi: true, radioA: { avg: 0.06, peak: 0.28 }, btA: { avg: 0.012, peak: 0.08 }, bootMs: 200,
    rails: { vcc: '3V3', gnd: 'GND', v5: '5V' }, coreA: 0.022,
  },
  esp8266: {
    ...ESP, type: 'esp8266', name: 'NodeMCU ESP8266', mcuName: 'ESP8266', core: 'esp8266', cpuMHz: 80, adcBits: 10, pins: ESP8266_PINS,
    pwm: [0, 1, 2, 3, 4, 5, 12, 13, 14, 15], pwmHz: 1000, pwmChannels: Infinity, maxPinmA: 20, recPinmA: 12, rout: 40, rpull: 50e3,
    inputOnly: [17], analogOnly: [17], analog: { 17: 0 }, adc2: [], dac: [], touch: {},
    interrupts: each([0, 1, 2, 3, 4, 5, 12, 13, 14, 15], n => n),
    constants: { D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15, RX: 3, TX: 1, A0: 17, LED_BUILTIN: 2, BUILTIN_LED: 2, SDA: 4, SCL: 5, SS: 15, MOSI: 13, MISO: 12, SCK: 14 },
    i2c: [{ sda: 4, scl: 5 }],
    serial: [{ name: 'Serial', rx: 3, tx: 1, usb: true, buf: 256 }, { name: 'Serial1', rx: null, tx: 2, buf: 256 }],
    strapping: [0, 2, 15], flashKB: 4096, ramKB: 80, flashBytes: 1044464, ramBytes: 81920,
    ledBuiltin: 2, ledActiveLow: true, wifi: true, radioA: { avg: 0.01, peak: 0.12 }, brownoutV: 2.5, bootMs: 150, adcUs: 90, ioUs: 0.5,
    rails: { vcc: '3V3_1', gnd: 'GND1', v5: 'VIN', en: 'EN', reset: 'RST' }, coreA: 0.075,
  },
  pico: {
    ...ESP, type: 'pico', name: 'Raspberry Pi Pico', mcuName: 'RP2040', core: 'rp2040', cpuMHz: 133, adcBits: 10, pins: PICO_PINS,
    pwm: [...PICO_NUMS, 25], pwmHz: 1000, pwmChannels: 16, maxPinmA: 25, recPinmA: 12, rout: 70, rpull: 60e3,
    vilF: 0.24, vihF: 0.61, brownoutV: 1.9, minRunV: 1.8, absMaxV: 3.63, bootMs: 40, adcUs: 4, ioUs: 0.1,
    inputOnly: [], analog: { 26: 0, 27: 1, 28: 2, 29: 3 }, adc2: [], dac: [], touch: {},
    interrupts: each([...PICO_NUMS, 25], n => n),
    constants: { LED_BUILTIN: 25, PIN_LED: 25, A0: 26, A1: 27, A2: 28, A3: 29, SDA: 4, SCL: 5, SS: 17, MOSI: 19, MISO: 16, SCK: 18 },
    i2c: [{ sda: 4, scl: 5 }, { sda: 26, scl: 27 }],
    serial: [{ name: 'Serial', rx: null, tx: null, usb: true, buf: 256 }, { name: 'Serial1', rx: 1, tx: 0, buf: 32 }, { name: 'Serial2', rx: 9, tx: 8, buf: 32 }],
    strapping: [], flashKB: 2048, ramKB: 264, flashBytes: 2093056, ramBytes: 262144, ledBuiltin: 25, wifi: false,
    rails: { vcc: '3V3', gnd: 'GND1', vsys: 'VSYS', vbus: 'VBUS', run: 'RUN', en3: '3V3_EN' }, coreA: 0.025,
  },
};
// Pico W (arduino-pico core, board "Raspberry Pi Pico W"): same pinout; GP23/24/25/29 talk to the CYW43439 Wi‑Fi chip
// inside, so GP25 and A3 are gone and the LED hangs off the Wi‑Fi chip as pin 64 (LED_BUILTIN). No Bluetooth here.
BOARDS.picow = {
  ...BOARDS.pico, type: 'picow', name: 'Raspberry Pi Pico W', mcuName: 'RP2040',
  pwm: [...PICO_NUMS], analog: { 26: 0, 27: 1, 28: 2 }, interrupts: each(PICO_NUMS, n => n),
  constants: { LED_BUILTIN: 64, PIN_LED: 64, A0: 26, A1: 27, A2: 28, SDA: 4, SCL: 5, SS: 17, MOSI: 19, MISO: 16, SCK: 18 },
  ledBuiltin: 64, wifi: true, radioA: { avg: 0.035, peak: 0.14 }, coreA: 0.028, bootMs: 300,
};
for (const b of Object.values(BOARDS)) {
  b.pinIds = Object.fromEntries(Object.entries(b.pins).map(([n, id]) => [id, +n]));
  b.analogPins = Object.keys(b.analog).map(Number);
}

// pin number → name people see ("D9", "A0", "GPIO21", "D4 (GPIO2)")
export function pinLabel(board, n) {
  if (board.type === 'esp8266') { const id = board.pins[n]; return id ? (id === 'A0' || id === 'RX' || id === 'TX' ? id : `${id} (GPIO${n})`) : `GPIO${n}`; }
  if (board.core === 'avr') return board.pins[n] || `pin ${n}`;
  if (isPico(board)) return n === 64 ? 'LED (on the Wi‑Fi chip)' : `GP${n}`;
  return `GPIO${n}`;
}

// ---------- electrical models ----------
// Each board stamps its power tree, then one E.GPIO per pin that is wired to something (unwired pins cost nothing).
// hal.pins[n] = { mode, pull, duty, frac, dead } is the pin state the HAL keeps; the handles go to dev.mcu.hs.
const POWER = {
  // USB → polyfuse MF-MSMF050 (500 mA hold) → FDN340P switch (off when VIN > 6.6 V) → 5 V rail.
  // Barrel jack → M7 diode → VIN → NCP1117-5.0 (1 A, ~1.1 V dropout). 3V3 from LP2985-33 (150 mA).
  uno: { usbFuse: true, usbFet: true, jack: true, reg5: { vout: 5, imax: 1.0, dropout: 1.1, iq: 0.006, rout: 0.05, name: 'NCP1117 5 V regulator', theta: 65, cth: 0.3, vinMax: 20 },
    reg33: { vout: 3.3, imax: 0.15, dropout: 0.3, iq: 0.0009, rout: 0.1 } },
  mega: { usbFuse: true, usbFet: true, jack: true, reg5: { vout: 5, imax: 1.0, dropout: 1.1, iq: 0.006, rout: 0.05, name: 'NCP1117 5 V regulator', theta: 60, cth: 0.35, vinMax: 20 },
    reg33: { vout: 3.3, imax: 0.15, dropout: 0.3, iq: 0.0009, rout: 0.1 } },
  // USB → MBR0520 Schottky → 5 V. VIN → LM1117-5. 3V3 from the USB chip (50 mA).
  nano: { usbDiode: true, reg5: { vout: 5, imax: 0.8, dropout: 1.1, iq: 0.005, rout: 0.05, name: '5 V regulator', theta: 90, cth: 0.15, vinMax: 20 },
    reg33: { vout: 3.3, imax: 0.05, dropout: 0.3, iq: 0.0005, rout: 0.5 } },
  // USB → Schottky → VIN (5 V net) → AMS1117-3.3 (1 A, 1.1 V dropout) → 3V3 = ESP32 supply.
  esp32: { usbDiode: true, reg33: { vout: 3.3, imax: 1.0, dropout: 1.1, iq: 0.005, rout: 0.05, name: 'AMS1117 3.3 V regulator', theta: 90, cth: 0.15, vinMax: 15 } },
  esp8266: { usbDiode: true, reg33: { vout: 3.3, imax: 0.8, dropout: 1.1, iq: 0.005, rout: 0.05, name: 'AMS1117 3.3 V regulator', theta: 90, cth: 0.15, vinMax: 15 } },
  // USB-C straight to the 5V pin → ME6211 3.3 V LDO (500 mA, ~0.2 V dropout, 6.5 V max input).
  esp32c3: { usbDirect: true, reg33: { vout: 3.3, imax: 0.5, dropout: 0.2, iq: 0.0001, rout: 0.4, name: 'ME6211 3.3 V regulator', theta: 250, cth: 0.02, vinMax: 6.5 } },
  // VBUS → MBR120 Schottky → VSYS → RT6150 buck-boost 3.3 V (works from 1.8 to 5.5 V on VSYS).
  pico: { usbDiode: true, reg33: { vout: 3.3, imax: 0.8, kind: 'buckboost', eff: 0.9, uvlo: 1.8, iq: 0.0001, rout: 0.03, name: 'RT6150 3.3 V buck-boost', vinMax: 6 } },
};
POWER.picow = POWER.pico;

export function buildBoard(dev, E, isWired) {
  const board = BOARDS[dev.type], pw = POWER[dev.type], r = board.rails, st = dev.state, m = dev.mcu;
  const hs = { gpio: {} };
  const gnd = r.gnd, vcc = r.vcc;
  // USB from a computer port: 5.0 V, ~0.25 Ω of cable and connector; the port itself gives up beyond ~1.5 A.
  // A tripped fuse (or a port that shut down) removes USB power until the board is power-cycled.
  if (dev.props.usb !== false && !st.fuseTripped) {
    const port = isPico(board) ? r.vbus : E.node('usb');
    hs.usb = E.SUPPLY(port, gnd, 5.0, 1.5, 0.25);
    if (pw.usbFuse) {
      const f = E.node('fuse');
      hs.fuse = E.SW(port, f, true, 0.15);                     // polyfuse, cold resistance
      hs.usbFet = E.SW(f, vcc, !st.vinHigh, 0.08);
    } else if (pw.usbDiode) hs.usbDiode = E.D(port, isPico(board) ? r.vsys : r.v5 || vcc, 'schottky');
    else hs.usbDirect = E.R(port, r.v5, 0.05);
  }
  if (pw.jack && +dev.props.jackV > 0) {
    const j = E.node('jack');
    hs.jack = E.V(j, gnd, +dev.props.jackV, 0.3);                // wall adapter
    hs.jackDiode = E.D(j, r.vin, 'si');                         // M7 reverse-polarity diode
  }
  // the VIN regulator only matters when something feeds VIN; a 3.3 V output regulator only when its pin is used
  if (pw.reg5 && (hs.jack || isWired(r.vin))) hs.reg5 = E.REG(r.vin, vcc, gnd, { kind: 'linear', ...pw.reg5, enabled: !st.reg5Hot });
  if (pw.reg33 && (r.v33 ? isWired(r.v33) : true)) {
    const from = isPico(board) ? r.vsys : pw.reg5 ? vcc : r.v5;
    hs.reg33 = E.REG(from, r.v33 || vcc, gnd, { kind: 'linear', ...pw.reg33, enabled: !st.reg33Hot && !st.en3Low });
  }
  if (isPico(board)) hs.en3 = E.R(r.en3, r.vsys, 100e3);   // 3V3_EN pull-up: pull it low to switch 3V3 off
  hs.core = E.LOAD(vcc, gnd, st.coreA ?? board.coreA);
  if (r.reset && isWired(r.reset)) hs.reset = E.R(r.reset, vcc, 10e3);
  if (r.en && isWired(r.en)) hs.en = E.R(r.en, vcc, 10e3);
  if (r.run && isWired(r.run)) hs.run = E.R(r.run, vcc, 50e3);
  if (r.ioref && isWired(r.ioref)) hs.ioref = E.R(r.ioref, vcc, 0.05);
  // on-board BOOT button (ESP32-C3: GPIO9 on the header)
  const bootId = board.bootPin != null ? board.pins[board.bootPin] : null;
  if (bootId) hs.boot = E.SW(bootId, gnd, !!dev.env.boot, 100);
  // GPIO pins that are wired (or have something on the board)
  for (const [n, id] of Object.entries(board.pins)) {
    if (!isWired(id) && id !== bootId) continue;
    const p = m.hal.pins[n] || {};
    if (board.analogOnly?.includes(+n)) continue;              // A6/A7, ESP8266 A0: analog input only, no driver
    hs.gpio[n] = E.GPIO(id, vcc, gnd, {
      mode: p.dead ? 'input' : p.mode || 'input', duty: p.duty || 0, pull: p.dead ? null : p.pull || null,
      frac: p.frac || 0, rpull: board.rpull, rout: board.rout,
    });
  }
  m.hs = hs;
  return hs;
}

// after every solve: rails, power LED, fuse, regulator heat, over-voltage, pin damage. dt = s since the last solve.
const PIN_G = {};                                   // S.get's answer for one pin at a time (read at once)
const REGS = [['reg5', 'reg5T', 'reg5Hot'], ['reg33', 'reg33T', 'reg33Hot']];   // on-board regulators and their state keys
export function boardAfter(dev, S, ctx, dt) {
  const board = BOARDS[dev.type], pw = POWER[dev.type], r = board.rails, st = dev.state, hs = dev.mcu.hs, name = dev.label;
  if (!hs) return;
  // a board whose GND leads back to no source (on battery with its − not wired, USB off) reads NaN: 0 V, unpowered
  const vd = (a, b) => { const v = S.vd(a, b); return Number.isFinite(v) ? v : 0; };
  const vcc = vd(r.vcc, r.gnd);
  st.vcc = vcc;
  const vinPin = r.vin || r.v5 || r.vsys;                     // the pin a supply feeds: VIN, 5V or VSYS
  st.vin = vd(vinPin, r.gnd);
  st.usbA = hs.usb ? S.i(hs.usb) : 0;
  dev.status.powered = vcc >= board.brownoutV && !dev.status.damaged;
  st.leds = st.leds || { power: 0, builtin: 0, tx: 0, rx: 0 };
  st.leds.power = isPico(board) ? 0 : Math.max(0, Math.min(1, (vcc - 1.8) / (board.vcc - 1.8)));
  if (dev.status.damaged) return;

  // Uno/Mega: comparator turns the USB path off when VIN > 6.6 V
  if (pw.usbFet) {
    const hi = st.vin > 6.6;
    if (hi !== !!st.vinHigh) { st.vinHigh = hi; ctx.set(hs.usbFet, { on: !hi }); }
  }
  // Pico: 3V3_EN pulled low switches the regulator off
  if (r.en3) {
    const low = vd(r.en3, r.gnd) < 0.8;
    if (low !== !!st.en3Low) { st.en3Low = low; ctx.set(hs.reg33, { enabled: !low }); }
  }
  // USB over-current: on-board polyfuse (500 mA hold, trips in ~1 s at 600 mA, ~0.2 s at 1 A) or the computer's port
  if (hs.usb) {
    const i = st.usbA, x = i / 0.5;
    st.fuseHeat = Math.max(0, (st.fuseHeat || 0) + dt * (x > 1 ? x * x - 1 : -0.5));
    if (st.fuseHeat > 0.5) {
      st.fuseTripped = true;
      ctx.rebuild();
      const what = pw.usbFuse ? `The USB fuse on the ${name} tripped` : `Your computer's USB port cut the power to the ${name}`;
      ctx.event('error', dev, `${what}: the board drew ${fmtmA(i)} from USB for too long (500 mA is the limit). USB power stays off until you press Reset.`,
        { fix: 'Power servos, motors and LED strips from their own supply (4×AA, UBEC, 5 V adapter) and connect its − to GND.' });
    }
  }
  // on-board regulators: current limit and heating (thermal shutdown ~165 °C, back on below ~135 °C)
  for (let j = 0; j < REGS.length; j++) {
    const k = REGS[j][0], tKey = REGS[j][1], hotKey = REGS[j][2];
    const h = hs[k], spec = pw[k];
    if (!h || !spec) continue;
    const g = S.get(h);
    if (!g) continue;
    if (spec.theta) {
      const T = (st[tKey] ?? 25), P = g.p;
      st[tKey] = T + dt * (P - (T - 25) / spec.theta) / spec.cth;
      if (!st[hotKey] && st[tKey] > 165) {
        st[hotKey] = true; ctx.set(h, { enabled: false });
        ctx.warn(dev, `The ${name}'s ${spec.name} overheated and shut down: ${fmtV(g.vin)} in, ${fmtmA(g.iout)} out turns ${(P).toFixed(1)} W into heat. The board will keep resetting.`,
          { fix: 'Use a lower input voltage (7–9 V), take the servos/motors off the board\'s 5 V pin, or feed 5 V from a buck converter (LM2596).' });
      } else if (st[hotKey] && st[tKey] < 135) { st[hotKey] = false; ctx.set(h, { enabled: true }); }
    }
    if (g.limited) ctx.warn(dev, `The ${name}'s ${spec.name || '3.3 V regulator'} is at its current limit (${fmtmA(spec.imax)}): the rail sags.`,
      { fix: 'Power the heavy load from its own supply.' });
  }
  // over-voltage and reverse polarity (a part survives a few milliseconds of it)
  const stress = (key, on, secs) => (st[key] = on ? (st[key] || 0) + dt : 0) > secs;
  if (stress('ovT', vcc > board.absMaxV, 0.02)) {
    return ctx.damage(dev, `${fmtV(vcc)} reached the ${name}'s ${board.vcc === 5 ? '5 V' : '3.3 V'} supply: the ${board.mcuName} dies above ${board.absMaxV} V.`,
      { pin: r.vcc, fix: board.vcc === 5 ? 'Feed 7–12 V into VIN (or the barrel jack), or exactly 5 V into the 5V pin.' : 'Feed 5 V into the 5V/VIN pin (the board regulates it), or exactly 3.3 V into 3V3.' });
  }
  const vinMax = (pw.reg5 || pw.reg33)?.vinMax;
  if (vinMax && stress('vinT', st.vin > vinMax, 0.05)) {
    return ctx.damage(dev, `${fmtV(st.vin)} on ${vinPin} is more than the ${name}'s regulator can take (${vinMax} V max). It burnt out.`,
      { pin: vinPin, fix: board.vcc === 5 ? 'Use a 7–12 V supply on VIN.' : `Use 5 V on ${vinPin}.` });
  }
  if (stress('revT', vcc < -0.5 || st.vin < -0.5, 0.01)) {
    return ctx.damage(dev, `The ${name} got its supply backwards (${fmtV(Math.min(vcc, st.vin))}): no protection on that pin, the board is dead.`,
      { pin: vcc < -0.5 ? r.vcc : vinPin, fix: 'Red (+) goes to VIN/5V, black (−) to GND. Double-check before powering up.' });
  }
  // pins: over-current wears the output stage out (see pinWear) and ESD clamp current (too much voltage on a pin).
  // A PWM pin (servo pulses, analogWrite, tone) is solved in both phases: the circuit's ON phase (HIGH) and its OFF
  // phase (LOW, S.get(h).off), each weighted by the time it lasts. A servo pin is LOW 88–97 % of the time: tied to a
  // stiff 5 V supply that is a dead short, and it burns like any digitalWrite(LOW) pin wired the same way.
  // (every solve, every pin: no garbage — the pin list is made once per build, S.get fills one scratch object, and a
  // pin's label is only formatted for a message)
  let src = 0, sink = 0;
  const list = hs.gpioList || (hs.gpioList = Object.entries(hs.gpio)), imax = board.maxPinmA / 1000;
  for (let j = 0; j < list.length; j++) {
    const n = list[j][0], h = list[j][1];
    const p = dev.mcu.hal.pins[n];
    if (!p || p.dead) continue;
    const g = S.get(h, PIN_G);
    if (!g) continue;
    const id = board.pins[n];
    // a PWM pin: the HIGH phase (p.duty of the time) and the LOW phase; else one steady phase
    const pwm = p.mode === 'output' && p.duty > 0 && p.duty < 1;
    const w1 = pwm ? p.duty : 1, i1 = g.idrive, w2 = pwm ? 1 - p.duty : 0, i2 = pwm && g.off ? g.off.idrive : 0;
    let rate = w1 * pinWear(Math.abs(i1) / imax), iavg = w1 * Math.abs(i1);
    if (i1 > 0) src += w1 * i1; else sink -= w1 * i1;
    if (pwm) {
      rate += w2 * pinWear(Math.abs(i2) / imax); iavg += w2 * Math.abs(i2);
      if (i2 > 0) src += w2 * i2; else sink -= w2 * i2;
    }
    const low = pwm && Math.abs(i2) > Math.abs(i1);          // the worse phase
    p.heat = Math.max(0, (p.heat || 0) + dt * rate);
    p.overT = rate > 0 ? (p.overT || 0) + dt : 0;
    const lbl = p.heat >= PIN_WEAR_DEAD || iavg > board.recPinmA / 1000 * 1.05 || g.iclamp > 0.01 || p.clamp || p.clampHi ? pinLabel(board, +n) : '';
    if (p.heat >= PIN_WEAR_DEAD) {
      const iw = Math.abs(low ? i2 : i1), when = pwm ? ` whenever it was ${low ? 'LOW' : 'HIGH'} (${Math.round((low ? w2 : w1) * 100)} % of the time)` : '';
      ctx.killPin(dev, +n, `${lbl} of the ${name} had to carry ${fmtmA(iw)}${when}; its limit is ${board.maxPinmA} mA. It overheated and burnt out after ${fmtS(p.overT)}, and no longer works.`,
        { pin: id, fix: ctx.pinAdvice?.(dev, +n) || 'Add a resistor (220 Ω–1 kΩ for an LED), or switch big loads with a transistor, MOSFET module or motor driver.' });
      continue;
    }
    if (iavg > board.recPinmA / 1000 * 1.05) {
      p.over = (p.over || 0) + dt;
      if (p.over > 2) ctx.warn(dev, `${lbl} carries ${fmtmA(iavg)}, more than the recommended ${board.recPinmA} mA per pin (${board.maxPinmA} mA absolute maximum): it heats up and wears out.`, { pin: id, fix: ctx.pinAdvice?.(dev, +n) || 'Use a bigger resistor or a transistor.' });
    } else p.over = 0;
    // clamp current: > 10 mA for ~50 ms burns the pin, > 50 mA for ~20 ms destroys the chip
    const ic = g.iclamp;
    if (ic > 0.05) p.clampHi = (p.clampHi || 0) + dt; else p.clampHi = Math.max(0, (p.clampHi || 0) - dt);
    if (ic > 0.01) p.clamp = (p.clamp || 0) + dt; else p.clamp = Math.max(0, (p.clamp || 0) - dt);
    const fix = board.vcc < 4 ? 'This is a 3.3 V board: 5 V signals need a divider (1 kΩ + 2 kΩ) or a level shifter.' : 'Keep every signal between 0 V and the board\'s 5 V.';
    if (p.clampHi > 0.02) return ctx.damage(dev, `${fmtV(g.v)} on ${lbl} pushed ${fmtmA(ic)} into the ${board.mcuName}'s protection diodes. The chip is destroyed.`, { pin: id, fix });
    if (p.clamp > 0.05 && ic <= 0.05) {
      ctx.killPin(dev, +n, `${fmtV(g.v)} on ${lbl} is above the ${name}'s ${fmtV(vcc)} supply: ${fmtmA(ic)} flowed into the pin's protection diode and burnt the pin.`, { pin: id, fix });
    }
  }
  // the chip's own VCC and GND pins carry everything its outputs source and sink (ATmega328P: 200 mA absolute
  // maximum each): past that they wear out the same way, and then the whole chip is gone
  const total = Math.max(src, sink), what = src >= sink ? 'supply' : 'sink';
  st.pinWear = Math.max(0, (st.pinWear || 0) + dt * pinWear(total / (board.totalmA / 1000)));
  if (st.pinWear >= PIN_WEAR_DEAD) {
    return ctx.damage(dev, `All pins of the ${name} together had to ${what} ${fmtmA(total)} for too long (the ${board.mcuName}'s ${what === 'supply' ? 'VCC' : 'GND'} pins allow ${board.totalmA} mA): the chip burnt out.`,
      { fix: 'Drive LEDs and loads through transistors or a driver module, and give every LED its own resistor.' });
  }
  if (total > board.totalmA / 1000) {
    ctx.warn(dev, `All pins of the ${name} together ${what} ${fmtmA(total)}; the ${board.mcuName} allows ${board.totalmA} mA in total.`,
      { fix: 'Drive LEDs and loads through transistors or a driver module.' });
  }
}

// Pin wear: overloading an output wears it out like a fuse that takes its time — the output transistor and its metal
// heat up and electromigrate (Black's law, with the self-heating that comes with the current). Wear grows at
// x⁶ − 1 per second at x times the absolute maximum (40 mA on an ATmega328P or ESP32 pin, 200 mA through the chip's
// VCC/GND pins) and recovers slowly at or below it; at PIN_WEAR_DEAD the output fails. Calibrated to the bench:
// an LED with no resistor on an Uno pin (~87 mA, 2.2×) survives about half a minute, a dead short against a stiff
// 5 V supply (~200 mA, 5×) dies in about 0.2 s, 60 mA (1.5×) takes about 5 minutes, 44 mA over an hour.
export const PIN_WEAR_DEAD = 3000;
export function pinWear(x) { return x > 1 ? x ** 6 - 1 : -1; }

// every substep: Wi-Fi current peaks, on-board LEDs
export function boardStep(dev, tUs, ctx) {
  const board = BOARDS[dev.type], st = dev.state, m = dev.mcu;
  const running = m.state === 'running';
  // MCU current: booting/running, or stopped (held in reset, halted, no program: about a third). The LOAD element
  // draws nothing without a supply. Radios add short TX peaks (beacons every ~100 ms, every packet sent) that can
  // sag a weak 3.3 V rail into a brownout.
  let a = running || m.state === 'boot' ? board.coreA : board.coreA * 0.35;
  if (running) a += radioCurrent(board, st.radio, m.radio, tUs);
  if (a !== st.coreA) { st.coreA = a; if (m.hs?.core) ctx.set(m.hs.core, { amps: a }); }
  const leds = st.leds || (st.leds = { power: 0, builtin: 0, tx: 0, rx: 0 });
  const p = m.hal.pins[board.ledBuiltin];
  let on = 0;
  if (dev.status.powered && p && !p.dead) {
    on = p.mode === 'output' ? p.duty : p.pull === 'up' ? 1 : 0;
    if (board.ledActiveLow) on = p.mode === 'output' ? 1 - p.duty : 0;
  }
  leds.builtin = on;
  leds.tx = tUs - (m.txAt ?? -1e9) < 30000 ? 1 : 0;
  leds.rx = tUs - (m.rxAt ?? -1e9) < 30000 ? 1 : 0;
}

// what the radios add to the chip's current right now (A)
export function radioCurrent(board, radio, wifiOn, tUs) {
  if (!board.radioA) return 0;
  const wifi = !!(radio?.wifi || radio?.espnow || wifiOn), bt = !!(radio?.bt || radio?.ble);
  if (!wifi && !bt) return 0;
  const burst = (tUs % 102400) < 1500 || (radio?.txUntil || 0) > tUs;
  const w = wifi ? (burst ? board.radioA.peak : board.radioA.avg) : 0;
  const b = bt && board.btA ? (burst ? board.btA.peak : board.btA.avg) : 0;
  return wifi && bt ? Math.max(w, b) + Math.min(w, b) * 0.5 : w + b;
}

const fmtmA = a => (Math.abs(a) >= 1 ? `${(+a).toFixed(2)} A` : `${Math.round(a * 1000)} mA`);
const fmtV = v => `${(+v).toFixed(v < 10 ? 2 : 1)} V`;
const fmtS = s => (s < 1 ? `${(+s).toFixed(2)} s` : s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} minutes`);
