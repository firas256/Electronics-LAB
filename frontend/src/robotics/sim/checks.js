// Robotics Lab — static design checks (CONTRACTS.md §11). They read the wiring, the parts' datasheet ranges, the
// static power analysis (report.js) and the sketches (a light, code-aware scan: pin constants, pinMode, analogWrite,
// Servo.attach, Serial, Wi-Fi…). No simulation run is needed. Each finding: { level, dev, pin?, msg, fix }.

import { BOARDS, pinLabel } from './boards.js';
import { analyzePower, BATTERY_TYPES, shortOn, shortAdvice } from './report.js';
import { fmtV, fmtA, fmtHex } from '../shared/units.js';

// supply range at the part's supply pin: [pin, min, max, abs max]
const RANGE = {
  servo_sg90: ['VCC', 4.5, 6, 7.2], servo_mg90s: ['VCC', 4.5, 6, 7.2], servo_fs90r: ['VCC', 4.5, 6, 7.2],
  servo_mg996r: ['VCC', 4.5, 7.2, 8.4], servo_ds3218: ['VCC', 4.5, 6.8, 8.4],
  hcsr04: ['VCC', 4.5, 5.5, 7], dht11: ['VCC', 3, 5.5, 6], dht22: ['VCC', 3.3, 6, 7], mpu6050: ['VCC', 3, 5.5, 6],
  bmp280: ['VCC', 1.8, 3.6, 4.25], vl53l0x: ['VIN', 2.6, 5.5, 6], oled_ssd1306: ['VCC', 3, 5.5, 6], lcd_i2c: ['VCC', 4.5, 5.5, 7],
  tm1637: ['VCC', 3, 5.5, 7], max7219_matrix: ['VCC', 4, 5.5, 6], ws2812_strip: ['5V', 3.5, 5.3, 6], hc05: ['VCC', 3.6, 6, 7],
  hx711: ['VCC', 2.6, 5.5, 6], ir_line: ['VCC', 3.3, 5.5, 6], ir_obstacle: ['VCC', 3.3, 5.5, 6], pir: ['VCC', 4.5, 20, 24],
  mq2: ['VCC', 4.8, 5.2, 6], ds18b20: ['VDD', 3, 5.5, 6], lm35: ['VS', 4, 30, 35], acs712: ['VCC', 4.5, 5.5, 6], ina219: ['VCC', 3, 5.5, 6],
  touch_ttp223: ['VCC', 2, 5.5, 6], relay_1ch: ['DC+', 4.5, 5.5, 7], pca9685: ['VCC', 2.3, 5.5, 6], uln2003: ['VCC', 5, 12, 15],
  l298n: ['12V', 5, 35, 46], tb6612fng: ['VM', 4.5, 13.5, 15], drv8833: ['VCC', 2.7, 10.8, 11.8], l9110s: ['VCC', 2.5, 12, 13],
  a4988: ['VMOT', 8, 35, 35], drv8825: ['VMOT', 8.2, 45, 47], encoder_ky040: ['+', 3.3, 5.5, 6], vibration_motor: ['VCC', 3, 5.3, 6],
  lm2596: ['IN+', 4.5, 40, 45], mt3608: ['VIN+', 2, 24, 28], ams1117: ['VIN', 4.5, 12, 15], ubec: ['IN+', 6, 23, 26], tp4056: ['IN+', 4.5, 5.5, 8],
  sound_ky038: ['+', 3.3, 5.5, 6], soil_moisture: ['VCC', 3.3, 5.5, 6], flame: ['VCC', 3.3, 5.5, 6], ldr_module: ['VCC', 3.3, 5.5, 6],
  hall_a3144: ['VCC', 4.5, 24, 28], tilt_sw520d: ['VCC', 3.3, 5.5, 6], ir_receiver: ['VCC', 2.7, 5.5, 6], lcd_parallel: ['VDD', 4.5, 5.5, 7],
};
// external supply into a board pin (only checked when something else powers that pin)
const BOARD_RANGE = {
  uno: { VIN: [7, 12, 20], '5V': [4.75, 5.25, 5.5], '3V3': [3.2, 3.4, 3.6] }, mega: { VIN: [7, 12, 20], '5V1': [4.75, 5.25, 5.5] },
  // ESP32 / NodeMCU VIN feeds an AMS1117 3.3 V LDO with little copper to cool it: comfortable up to ~9 V
  nano: { VIN: [7, 12, 20], '5V': [4.75, 5.25, 5.5] }, esp32: { VIN: [4.5, 9, 15], '3V3': [3.0, 3.6, 3.6] },
  esp8266: { VIN: [4.5, 9, 15], '3V3_1': [3.0, 3.6, 3.6] }, esp32c3: { '5V': [3.5, 6, 6.5], '3V3': [3.0, 3.6, 3.6] },
  pico: { VSYS: [1.8, 5.5, 5.5], VBUS: [4.5, 5.5, 5.5], '3V3': [3.0, 3.6, 3.6] },
};
BOARD_RANGE.picow = BOARD_RANGE.pico;
// Uno and Mega: a comparator switches the USB supply off once VIN is above this (V); the VIN regulator feeds 5V then
const USB_OFF_VIN = { uno: 6.6, mega: 6.6 };
// the pin a part needs power on (default: its first 'pwr' pin)
const SUPPLY_PIN = {
  l298n: ['12V'], tb6612fng: ['VM', 'VCC'], a4988: ['VMOT', 'VDD'], drv8825: ['VMOT'], relay_1ch: ['DC+'], lm2596: ['IN+'], mt3608: ['VIN+'],
  ubec: ['IN+'], lcd_parallel: ['VDD'], pca9685: ['VCC'], hx711: ['VCC'], mosfet_irf520: [], tp4056: [], motor_n20_enc: [],
};
// + and − of batteries and supplies
const TERMINALS = { psu_5v: ['V+', 'V-'], bench_psu: ['+', '-'], ...Object.fromEntries([...BATTERY_TYPES].map(t => [t, ['+', '-']])) };
const PASSIVE = new Set(['resistor', 'capacitor', 'diode', 'led', 'pushbutton', 'toggle_switch', 'limit_switch', 'keypad_4x4', 'pot', 'fsr402',
  'power_switch', 'buzzer_active', 'buzzer_passive', 'load_cell', 'rgb_led', 'laser_ky008', 'psu_5v', 'bench_psu', ...BATTERY_TYPES]);
// outputs of 5 V-powered modules that reach the full supply voltage (push-pull: error, pulled up on the module: warning)
const PUSH_PULL_5V = { hcsr04: ['ECHO'], touch_ttp223: ['SIG'] };
const LOGIC_3V3_ALWAYS = new Set(['hc05', 'hc06', 'hm10', 'pir', 'mpu6050', 'bmp280', 'vl53l0x']);
// Bluetooth modules whose RXD is a 3.3 V input
const BT_UART = new Set(['hc05', 'hc06', 'hm10']);
// parts that pass current from one pin to another (a ground can lead through them): their current path, null = all pins
const PASS_THROUGH = { resistor: null, diode: null, pushbutton: null, toggle_switch: null, limit_switch: null, power_switch: null, ina219: ['VIN+', 'VIN-'], acs712: ['IP+', 'IP-'] };
// boot (strapping) pins: [level when the part on it is unknown, the level the pin needs at power-up, why it matters,
// level when the parts on it hold it the wrong way]. Parts that hold it the right way (the pull-ups of an I2C module
// on the C3's own SDA/SCL pins 8 and 9, a pull-up resistor) are fine and not reported.
const STRAP = {
  esp32: { 0: ['warn', 'high', 'if it is LOW at power-up the board starts in download mode instead of running your program', 'error'],
    2: ['info', 'low', 'it must be LOW or floating while you upload', 'warn'], 5: ['info', 'high', 'it is read at power-up and should be HIGH then', 'info'],
    12: ['warn', 'low', 'if it is HIGH at power-up the board picks 1.8 V flash and will not boot', 'error'],
    15: ['info', 'high', 'if it is LOW at power-up the boot messages are silenced', 'info'] },
  esp32c3: { 2: ['info', 'high', 'it must be HIGH at power-up', 'warn'], 8: ['warn', 'high', 'it must be HIGH at power-up (it also drives the on-board LED)', 'error'],
    9: ['warn', 'high', 'if it is LOW at power-up (that is what the BOOT button does) the board starts in download mode', 'error'] },
  esp8266: { 0: ['warn', 'high', 'if it is LOW at power-up the board starts in flash mode instead of running your program', 'error'],
    2: ['warn', 'high', 'it must be HIGH at power-up or the board will not boot', 'error'], 15: ['warn', 'low', 'it must be LOW at power-up or the board will not boot', 'error'] },
};

// ---------- sketch scan ----------
function stripCode(src) {
  return String(src || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])'/g, '0');
}
// split at the commas that are not inside brackets: "A = 5, B = max(1, 2)" → ["A = 5", " B = max(1, 2)"]
function splitTop(s) {
  const out = [];
  let depth = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out;
}
export function sketchFacts(src, board) {
  const code = stripCode(src);
  const k = { ...board.constants, HIGH: 1, LOW: 0, true: 1, false: 0 };
  const arrays = {};
  const num = e => {
    e = String(e).trim().replace(/^\(+|\)+$/g, '').replace(/^\(\s*(?:u?int\d*_t|int|byte|gpio_num_t)\s*\)\s*/, '');
    if (/^-?(0x[0-9a-f]+|\d+)[uUlL]*$/i.test(e)) return parseInt(e, /^-?0x/i.test(e) ? 16 : 10);
    if (/^GPIO_NUM_(\d+)$/.test(e)) return +e.slice(9);
    return k[e] ?? null;
  };
  for (const m of code.matchAll(/^[ \t]*#define[ \t]+(\w+)[ \t]+([^\n]+)/gm)) { const v = num(m[2]); if (v != null) k[m[1]] = v; }
  // every declarator of a declaration: const int TRIG = 9, ECHO = 10;
  for (const m of code.matchAll(/\b(?:const\s+|static\s+|constexpr\s+|volatile\s+)*(?:unsigned\s+)?(?:int|byte|uint8_t|int8_t|uint16_t|int16_t|short|long|char|gpio_num_t|size_t)\s+(\w+\s*=[^;{}]+);/g)) {
    for (const decl of splitTop(m[1])) {
      const d = /^\s*(\w+)\s*=\s*([\s\S]+?)\s*$/.exec(decl);
      if (d && k[d[1]] === undefined) { const v = num(d[2]); if (v != null) k[d[1]] = v; }
    }
  }
  for (const m of code.matchAll(/\b(?:const\s+|static\s+)*(?:unsigned\s+)?(?:int|byte|uint8_t|int8_t|short|long)\s+(\w+)\s*\[[^\]]*\]\s*=\s*\{([^}]*)\}/g)) {
    arrays[m[1]] = m[2].split(',').map(num).filter(v => v != null);
  }
  const pinsOf = e => {
    e = String(e).trim();
    const a = /^(\w+)\s*\[/.exec(e);
    if (a && arrays[a[1]]) return arrays[a[1]];
    const v = num(e);
    return v == null ? [] : [v];
  };
  const facts = {
    modes: {}, outputs: new Set(), inputs: new Set(), pullups: new Set(), pulldowns: new Set(), reads: new Set(), analogReads: new Set(),
    analogWrites: new Set(), servos: new Set(), tones: new Set(), serial: false, wifi: false, bt: false, wire: null, interrupts: new Set(),
    highs: new Set(),                       // pins the sketch sets HIGH (digitalWrite(pin, HIGH)): a weak supply for a module
  };
  const call = (name, f) => { for (const m of code.matchAll(new RegExp(`\\b${name}\\s*\\(([^;]*?)\\)\\s*[;)]`, 'g'))) f(m[1].split(',')); };
  call('pinMode', ([p, mode]) => {
    const md = String(mode || '').trim();
    for (const n of pinsOf(p)) {
      facts.modes[n] = md;
      if (md === 'OUTPUT') facts.outputs.add(n);
      else { facts.inputs.add(n); if (md === 'INPUT_PULLUP') facts.pullups.add(n); if (md === 'INPUT_PULLDOWN') facts.pulldowns.add(n); }
    }
  });
  call('digitalWrite', ([p, v]) => { for (const n of pinsOf(p)) { facts.outputs.add(n); if (num(v) === 1) facts.highs.add(n); } });
  call('digitalRead', ([p]) => { for (const n of pinsOf(p)) facts.reads.add(n); });
  call('analogRead', ([p]) => { for (const n of pinsOf(p)) facts.analogReads.add(board.core === 'avr' && n < Math.min(...board.analogPins) ? n + Math.min(...board.analogPins) : n); });
  call('analogWrite', ([p]) => { for (const n of pinsOf(p)) { facts.analogWrites.add(n); facts.outputs.add(n); } });
  call('tone', ([p]) => { for (const n of pinsOf(p)) { facts.tones.add(n); facts.outputs.add(n); } });
  // Servo objects (Servo.h / ESP32Servo.h: "Servo a, b;" "Servo arm[4];"); only their attach() takes a pin — a Ticker's
  // attach(seconds, fn) does not
  const servoVars = new Set();
  for (const m of code.matchAll(/\bServo\s+([^;(){}]+);/g)) for (const v of splitTop(m[1])) { const id = /^\s*(\w+)/.exec(v); if (id) servoVars.add(id[1]); }
  for (const m of code.matchAll(/\b(\w+)\s*(?:\[[^\]]*\])?\s*(?:\.|->)\s*attach\s*\(\s*([^,)]+)/g)) {
    if (!servoVars.has(m[1])) continue;
    for (const n of pinsOf(m[2])) { facts.servos.add(n); facts.outputs.add(n); }
  }
  call('ledcAttachPin', ([p]) => { for (const n of pinsOf(p)) facts.outputs.add(n); });
  call('ledcAttach', ([p]) => { for (const n of pinsOf(p)) facts.outputs.add(n); });
  call('attachInterrupt', ([p]) => { const m = /digitalPinToInterrupt\s*\(\s*(\w+)/.exec(p); for (const n of pinsOf(m ? m[1] : p)) facts.interrupts.add(n); });
  facts.serial = /\bSerial\s*\.\s*begin\s*\(/.test(code);
  facts.wifi = /\bWiFi\s*\.\s*(begin|mode|softAP)\s*\(/.test(code) || /#include\s*[<"]WiFi\.h/.test(code);
  facts.bt = /BluetoothSerial/.test(code);
  const w = /\bWire\s*\.\s*begin\s*\(\s*([^,)]+)\s*,\s*([^,)]+)/.exec(code);
  if (w) facts.wire = [num(w[1]), num(w[2])];
  return facts;
}

// ---------- the checks ----------
export function runChecks(sim) {
  const out = [], seen = new Set();
  const g = sim.graph;
  const add = (level, dev, msg, fix, pin) => {
    const key = level + (dev?.id || '') + msg;
    if (seen.has(key)) return;
    seen.add(key);
    const c = { level, dev: dev?.id ?? null, msg, fix: fix || '' };
    if (pin) c.pin = pin;
    out.push(c);
  };
  if (!sim.project) return out;
  const pa = analyzePower(sim);
  const devs = sim.all;
  const K = (d, pin) => (d.def.pinMap[pin] ? g.keyOf(d.id, pin) : null);
  const pl = (d, pin) => `${d.label} ${d.def.pinMap[pin]?.label || pin}`;
  const group = (d, pin) => g.group(K(d, pin))?.pins || [];
  const devsOn = (d, pin) => group(d, pin).filter(p => p.dev !== d.id).map(p => ({ d: sim.devices.get(p.dev), pin: p.pin })).filter(x => x.d && !x.d.def.wiring);
  const facts = new Map(sim.mcus.map(b => [b.id, sketchFacts(sim.project.code?.[b.id], BOARDS[b.type])]));
  // MCU pins on the same net as a device pin
  const mcuPinsOn = (d, pin) => devsOn(d, pin).filter(x => x.d.mcu).map(x => ({ board: x.d, b: BOARDS[x.d.type], n: BOARDS[x.d.type].pinIds[x.pin], id: x.pin })).filter(x => x.n !== undefined);
  const supplyPins = d => SUPPLY_PIN[d.type] ?? [d.def.pins.find(p => p.kind === 'pwr')?.id].filter(Boolean);
  // A module powered from an output pin set HIGH: it works while its current stays within what one pin may give
  // (40 mA absolute maximum on an Uno or ESP32 pin, 20 mA recommended); above that the pin wears out and the voltage sags.
  const pinSupply = (d, sp, { board, b, n, id }) => {
    const load = pa.loads.find(l => l.dev === d && l.key === K(d, sp));
    const typ = load ? load.live ?? load.typ : 0, lbl = `${pinLabel(b, n)} of the ${board.label}`, rail = board.def.pinMap[b.rails.vcc]?.label || b.rails.vcc;
    if (typ * 1000 > b.maxPinmA) {
      add('warn', d, `${pl(d, sp)} is powered from ${lbl} (an output set HIGH). The ${d.label} needs about ${fmtA(typ)}, more than the ${b.maxPinmA} mA a pin can give: the pin is overloaded and wears out, and the voltage sags.`,
        `Connect ${d.def.pinMap[sp].label} to the board's ${rail} pin instead (a pin can switch only small loads; use a transistor or MOSFET for more).`, sp);
    } else if (typ * 1000 > b.recPinmA) {
      add('info', d, `${pl(d, sp)} is powered from ${lbl} (an output set HIGH). About ${fmtA(typ)} is within the pin's ${b.maxPinmA} mA maximum but above the ${b.recPinmA} mA recommended, so the voltage sags a little.`,
        `For a steadier supply connect ${d.def.pinMap[sp].label} to the board's ${rail} pin.`, sp);
    }
  };
  const used = d => d.def.pins.some(p => g.wired(d.id, p.id));
  const onGnd = key => key != null && (g.group(key)?.pins || []).some(p => sim.devices.get(p.dev)?.def.pinMap[p.pin]?.kind === 'gnd');
  // what the parts on a boot pin do to it at power-up: I2C lines are held HIGH by the module's pull-ups, a UART line
  // idles HIGH, a resistor to + pulls up and one to GND pulls down, a module input leaves it alone ('free': the
  // chip's own boot pull keeps it right). Anything else (buttons, sensors, LEDs) is unknown.
  const heldAtBoot = ws => {
    const levels = new Set(), hows = new Set();
    for (const x of ws) {
      const kind = x.d.def.pinMap[x.pin]?.kind;
      if (x.d.type === 'resistor') {
        const far = K(x.d, x.pin === '1' ? '2' : '1');
        if (onGnd(far)) { levels.add('low'); hows.add('a pull-down resistor'); continue; }
        if ((pa.volts(far) ?? 0) > 2) { levels.add('high'); hows.add('a pull-up resistor'); continue; }
        return null;
      }
      if (kind === 'in' || kind === 'pwm') continue;     // a module input (servo signal, TRIG) leaves the pin alone
      if (kind === 'i2c') { levels.add('high'); hows.add('the I2C pull-ups on the module'); continue; }
      if (kind === 'uart') { levels.add('high'); hows.add('a serial line idles HIGH'); continue; }
      return null;
    }
    if (!levels.size) return { level: 'free' };
    if (levels.size !== 1) return null;
    const who = [...new Set(ws.map(x => x.d.label))];
    return { level: [...levels][0], who: who.join(' and '), many: who.length > 1, how: ` (${[...hows].join(', ')})` };
  };
  const hasResistor = (d, pin) => devsOn(d, pin).some(x => x.d.type === 'resistor' || x.d.type === 'pot' || x.d.type === 'fsr402');

  for (const p of g.problems) add('warn', sim.devices.get(p.dev), p.msg, 'Delete the wire and connect it again.');

  // 0. batteries and supplies shorted or wired backwards (+ on a GND pin, − on a power input of a board or module);
  //    electrolytic capacitors in backwards
  const kindsOn = (d, key) => (g.group(key)?.pins || []).map(p => [sim.devices.get(p.dev), p.pin])
    .filter(([x]) => x && x !== d && !PASSIVE.has(x.type)).map(([x, pin]) => x.def.pinMap[pin]?.kind);
  const badSupplyKeys = new Set();                   // terminals of a supply that is shorted or backwards
  for (const d of devs) {
    if (d.type === 'capacitor' && g.wired(d.id, '+') && g.wired(d.id, '-') && onGnd(K(d, '+')) && (pa.volts(K(d, '-')) ?? 0) > 0.5) {
      add('error', d, `${d.label} is in backwards: its + leg is on GND and its − leg on ${fmtV(pa.volts(K(d, '-')))}. An electrolytic capacitor heats up and can burst when reversed.`, 'Turn it around: the leg marked with the stripe (−) goes to GND, the other leg to +.', '+');
    }
    const t = TERMINALS[d.type];
    if (!t || !g.wired(d.id, t[0]) || !g.wired(d.id, t[1])) continue;
    const kp = K(d, t[0]), km = K(d, t[1]);
    if (kp === km) {
      badSupplyKeys.add(kp);
      add('error', d, `${d.label} is short-circuited: its + and − are wired together.`, 'Remove the wire that joins + and −. A shorted battery gets hot within seconds and can catch fire.', t[0]);
    } else if (kindsOn(d, kp).includes('gnd') && kindsOn(d, km).includes('pwr')) {
      badSupplyKeys.add(kp); badSupplyKeys.add(km);
      add('error', d, `${d.label} is connected backwards: its + goes to a GND pin and its − to a power input. Reversed polarity destroys most boards and modules.`, 'Swap the two wires: + (red) to the power input, − (black) to GND.', t[0]);
    }
  }
  // a board fed only by a supply that is backwards or shorted: that error says it all, "no power" would repeat it
  const onBadSupply = b => b.def.pins.some(p => (p.kind === 'pwr' || p.kind === 'gnd') && badSupplyKeys.has(K(b, p.id)));

  // 1. boards without power
  for (const b of sim.mcus) {
    const B = BOARDS[b.type], v = pa.volts(K(b, B.rails.vcc));
    if ((v == null || v < B.vcc * 0.8) && onBadSupply(b)) continue;
    if (v == null || v < B.vcc * 0.8) {
      add('error', b, v ? `The ${b.label} gets only ${fmtV(v)}: not enough to run.` : `The ${b.label} has no power.`,
        B.core === 'avr' ? 'Turn on its USB cable, plug a 7–12 V adapter into the barrel jack, or feed 7–12 V into VIN with − to GND.'
          : `Turn on its USB cable, or feed 5 V into ${B.rails.v5 || B.rails.vsys || '5V'} with − to GND.`);
    }
    const fed = pa.feederOf(K(b, B.rails.vcc));
    if (fed && fed.dev !== b && fed.gndKey && fed.gndKey !== K(b, B.rails.gnd)) {
      add('error', b, `The ${b.label} is fed from ${fed.label}, but that supply's − is not connected to the board's GND.`, `Connect the − of ${fed.label} to a GND pin of the ${b.label}.`);
    }
  }

  // parts with no wire at all are simply not in use yet (a kit's spare sensor, a part just dropped on the bench): one
  // note each, and no "no power" / "no ground" errors for them. A kit none of whose parts is wired gets one note.
  const unused = new Set();
  for (const d of devs) {
    if (d.mcu || d.def.kit || d.def.wiring || !d.def.pins.length || used(d)) continue;
    unused.add(d);
  }
  for (const d of sim.top) {
    if (!d.def.kit) continue;
    const subs = devs.filter(x => x.kitOf === d.id && !x.def.wiring && x.def.pins.length);
    if (subs.length && subs.every(x => unused.has(x))) add('info', d, `${d.label} is not wired to anything yet, so the simulation leaves it out.`, 'Wire it up when you need it, or delete it.');
    else for (const x of subs) if (unused.has(x)) add('info', x, `${x.label} is not wired, so the simulation leaves it out.`, 'Wire it up if your robot needs it; otherwise you can ignore this.');
  }
  for (const d of unused) if (!d.kitOf) add('info', d, `${d.label} is not wired to anything yet, so the simulation leaves it out.`, 'Wire it up when you need it, or delete it.');

  // 2. modules without power or ground; 13. supply voltage outside the part's range. Several parts of one kit
  //    missing the same pin (the four servos of an arm with no V+) are one finding on the kit, not one each.
  const noGround = new Set();                         // already told "has no ground": rule 3 doesn't repeat it per signal
  const kitMiss = new Map();
  // many(list, kit) → [level, msg, fix] for several parts of one kit (default: "… have no <what>: their <pin> pins are
  // not connected")
  const missing = (d, what, pin, single, range, many = null) => {
    if (!d.kitOf) { add(...single); return; }
    const k = `${d.kitOf}|${what}|${d.def.pinMap[pin].label}`;
    if (!kitMiss.has(k)) kitMiss.set(k, { what, pin: d.def.pinMap[pin].label, subs: [], ranges: [], single, many });
    const m = kitMiss.get(k);
    m.subs.push(d);
    if (range) m.ranges.push(range);
  };
  // Ground nets that lead back to a source: a board's GND, the − of a battery, adapter or regulator module, an output
  // pin the sketch drives (the "pin as ground" trick) — directly, through passive parts (resistor, switch, diode,
  // current sensor) or through a module's other ground pins (a TP4056's OUT− leads on to B−). A GND wired only to
  // empty breadboard holes, or to other parts' GND pins that go nowhere either, is not a ground.
  const groundSrc = new Set();
  for (const b of sim.mcus) groundSrc.add(K(b, BOARDS[b.type].rails.gnd));
  for (const d of devs) if (TERMINALS[d.type]) groundSrc.add(K(d, TERMINALS[d.type][1]));
  for (const r of [...pa.rails, ...pa.regs]) if (r.gndKey) groundSrc.add(r.gndKey);
  const gcache = new Map();
  const grounded = key => {
    if (key == null) return false;
    if (!gcache.has(key)) {
      const seen = new Set([key]), todo = [key];
      let ok = false;
      while (todo.length && !ok) {
        const k = todo.pop();
        if (groundSrc.has(k)) { ok = true; break; }
        for (const p of g.group(k)?.pins || []) {
          const x = sim.devices.get(p.dev);
          if (!x || x.def.wiring || x.def.kit) continue;
          const kind = x.def.pinMap[p.pin]?.kind;
          if (x.mcu) { const n = BOARDS[x.type].pinIds[p.pin]; if (n !== undefined && facts.get(x.id)?.outputs.has(n)) { ok = true; break; } continue; }
          if (kind === 'mot' && !(x.type in PASS_THROUGH)) { ok = true; break; }   // a switch/driver output sinks to its own −
          const path = PASS_THROUGH[x.type];
          const next = x.type in PASS_THROUGH ? (path ? (path.includes(p.pin) ? path : []) : x.def.pins.map(q => q.id))
            : kind === 'gnd' ? x.def.pins.filter(q => q.kind === 'gnd').map(q => q.id) : [];
          for (const q of next) { const k2 = K(x, q); if (k2 != null && !seen.has(k2)) { seen.add(k2); todo.push(k2); } }
        }
      }
      gcache.set(key, ok);
    }
    return gcache.get(key);
  };
  for (const d of devs) {
    if (d.mcu || d.def.kit || d.def.wiring || PASSIVE.has(d.type) || d.def.actuator === 'dc' || d.def.actuator === 'stepper') continue;
    if (unused.has(d)) continue;
    for (const sp of supplyPins(d)) {
      if (!g.wired(d.id, sp)) {
        const range = RANGE[d.type] && RANGE[d.type][0] === sp ? RANGE[d.type] : null;
        missing(d, 'power', sp, ['error', d, `${d.label} has no power: its ${d.def.pinMap[sp].label} pin is not connected.`, `Connect ${d.def.pinMap[sp].label} to a supply that suits it${range ? ` (${range[1]}–${range[2]} V)` : ''}.`, sp], range);
        continue;
      }
      if (pa.supplyOf(d, sp) == null && !badSupplyKeys.has(K(d, sp))) {
        // an output pin the sketch sets HIGH does power a small module (a weak supply: the pin's own current limit)
        const hi = mcuPinsOn(d, sp).find(x => facts.get(x.board.id)?.outputs.has(x.n) && facts.get(x.board.id)?.highs.has(x.n));
        if (hi) pinSupply(d, sp, hi);
        else add('warn', d, `${pl(d, sp)} is wired, but not to anything that supplies power.`, 'Follow that wire back to a battery, adapter, regulator or the board\'s 5V / 3V3 pin.', sp);
      }
    }
    const gnds = d.def.pins.filter(p => p.kind === 'gnd');
    if (gnds.length && !gnds.some(p => g.wired(d.id, p.id))) {
      noGround.add(d);
      missing(d, 'ground', gnds[0].id, ['error', d, `${d.label} has no ground: its GND is not connected.`, 'Connect its GND to the board\'s GND (or the − of its supply). Every part needs both + and −.', gnds[0].id]);
    } else if (gnds.length && !gnds.some(p => grounded(K(d, p.id)))) {
      // wired, but only to empty breadboard holes or to other parts' GND pins that go nowhere either
      noGround.add(d);
      const others = [...new Set(gnds.flatMap(p => devsOn(d, p.id)).map(x => (x.d.mcu ? `${x.d.def.pinMap[x.pin]?.label || x.pin} of the ${x.d.label} (a pin the sketch does not drive)`
        : x.d.kitOf ? sim.devices.get(x.d.kitOf)?.label || x.d.label : x.d.label)))]
        .filter(l => l !== (d.kitOf ? sim.devices.get(d.kitOf)?.label : d.label));
      const fix = `Run a wire from ${d.def.pinMap[gnds[0].id].label} to a GND pin of the board (or the − of its supply). Every part needs both + and −.`;
      missing(d, 'floating ground', gnds[0].id, ['error', d, `${d.label} is not powered: its GND ${others.length ? `only goes to ${others.join(' and ')}` : 'wire goes nowhere'}, not to the board's GND or the − of a supply.`, fix, gnds[0].id],
        null, list => ['error', `${list} are not powered: their GND wires don't lead to the board's GND or the − of a supply.`, 'Run a wire from each GND to a GND pin of the board (or the − of their supply). Every part needs both + and −.']);
    }
    const r = RANGE[d.type];
    const v = r && pa.supplyOf(d, r[0]);
    if (r && v != null && v > 0.5) {
      const [pin, min, max, abs] = r;
      if (v > abs) add('error', d, `${fmtV(v)} on ${pl(d, pin)} will destroy it: it survives at most ${abs} V.`, `Power it from ${min}–${max} V (use a regulator such as an LM2596 or UBEC).`, pin);
      else if (v > max) add('warn', d, `${fmtV(v)} on ${pl(d, pin)} is above its ${max} V rating: it may overheat or fail.`, `Power it from ${min}–${max} V.`, pin);
      else if (v < min) add('warn', d, `${pl(d, pin)} gets only ${fmtV(v)}; it needs ${min}–${max} V to work reliably.`, `Power it from ${min}–${max} V.`, pin);
    }
  }
  for (const { what, pin, subs, ranges, single, many } of kitMiss.values()) {
    if (subs.length === 1) { add(...single); continue; }
    const kit = sim.devices.get(subs[0].kitOf);
    const names = subs.map(x => (x.label.startsWith(kit.label + ' ') ? x.label.slice(kit.label.length + 1) : x.label));
    const list = `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    if (many) { const [level, msg, fix] = many(`${kit.label}: ${list}`, kit); add(level, kit, msg, fix); continue; }
    const lo = Math.max(...ranges.map(r => r[1])), hi = Math.min(...ranges.map(r => r[2]));
    add('error', kit, `${kit.label}: ${list} have no ${what}: their ${pin} pins are not connected.`,
      what === 'power' ? `Connect each ${pin} to a supply that suits them${ranges.length && lo < hi ? ` (${lo}–${hi} V)` : ''}.` : 'Connect each GND to the board\'s GND (or the − of their supply). Every part needs both + and −.');
  }
  for (const b of sim.mcus) {
    for (const [pin, [min, max, abs]] of Object.entries(BOARD_RANGE[b.type] || {})) {
      const fed = pa.feederOf(K(b, pin));
      const v = pa.volts(K(b, pin));
      if (!fed || fed.dev === b || v == null) continue;
      // the board's linear regulator fed from this pin turns (Vin − Vout) × current into heat
      const reg = pa.regs.find(r => r.board && r.dev === b && r.kind === 'linear' && r.inKey === K(b, pin) && r.v > 0.5);
      if (v > abs) add('error', b, `${fmtV(v)} into ${pl(b, pin)} will destroy the board (maximum ${abs} V).`, `Use ${min}–${max} V on ${pin}.`, pin);
      else if (v > max && reg) {
        const i = Math.max(reg.typ || 0, 0.05), heat = (v - reg.v) * i;
        add('warn', b, `${fmtV(v)} into ${pl(b, pin)} is a lot for the board's ${reg.name}: it has to burn (${fmtV(v)} − ${fmtV(reg.v)}) × about ${fmtA(i)} ≈ ${heat.toFixed(1)} W as heat, so it runs very hot and can shut down${BOARDS[b.type].wifi ? ' (the board then resets, typically when Wi-Fi transmits)' : ''}.`,
          `Use ${min}–${max} V on ${pin}, e.g. a buck converter (LM2596) set to ${BOARDS[b.type].vcc === 5 ? '7–9' : '5'} V.`, pin);
      } else if (v > max || v < min) add('warn', b, `${pl(b, pin)} gets ${fmtV(v)}; it wants ${min}–${max} V.`, `Use ${min}–${max} V on ${pin}.`, pin);
    }
  }

  // 18. pins the sketch drives (pinMode OUTPUT, digitalWrite, analogWrite, tone, Servo.attach) wired straight to a
  //     supply, to GND or to another output: the pin fights the supply and burns out. A servo pin is LOW 88–97 % of
  //     the time, so on a + rail it is shorted nearly all the time.
  const shorted = new Set();
  const isOut = (bd, m) => !!bd.mcu && !!facts.get(bd.id)?.outputs.has(m) && !BOARDS[bd.type].inputOnly.includes(m);
  for (const b of sim.mcus) {
    const B = BOARDS[b.type], f = facts.get(b.id);
    for (const n of [...f.outputs].sort((x, y) => x - y)) {
      const id = B.pins[n];
      if (!id || !g.wired(b.id, id) || B.inputOnly.includes(n)) continue;
      const s = shortOn(sim, pa, b.id, id, isOut);
      if (!s) continue;
      const lbl = pinLabel(B, n);
      const pair = s.kind === 'output' ? [`${b.id}:${n}`, `${s.board.id}:${s.n}`].sort().join('|') : null;
      if (pair && shorted.has(pair)) continue;
      shorted.add(pair || `${b.id}:${n}`);
      const what = f.servos.has(n) ? `sends servo pulses on ${lbl}` : f.analogWrites.has(n) ? `drives PWM on ${lbl}` : f.tones.has(n) ? `plays a tone on ${lbl}` : `uses ${lbl} as an output`;
      const when = s.kind === 'supply' ? `every time it is LOW${f.servos.has(n) ? ' (between the pulses: most of the time)' : ''} it shorts that supply`
        : s.kind === 'gnd' ? 'every time it is HIGH it shorts the supply to GND' : 'whenever one is HIGH and the other LOW they short each other';
      add('error', b, `The sketch ${what}, but ${lbl} is wired straight to ${s.name}: ${when}, and the pin burns out.`, shortAdvice(s, lbl), id);
    }
  }
  // 19. servos with power but no signal wire: no pulses, so they never move (a kit's servos are one finding)
  for (const d of devs) {
    if (d.def.actuator !== 'servo' || unused.has(d)) continue;
    const sig = d.def.pins.find(p => p.kind === 'pwm')?.id, vcc = supplyPins(d)[0];
    if (!sig || g.wired(d.id, sig) || !vcc || !g.wired(d.id, vcc)) continue;
    const sl = d.def.pinMap[sig].label;
    missing(d, 'signal', sig, ['warn', d, `${d.label} has power, but its signal wire (${sl}) is not connected: it gets no pulses, so it never moves.`,
      `Connect ${sl} to a PWM-capable pin of the board (or a PCA9685 channel) and attach it in the sketch.`, sig],
    null, list => ['warn', `${list} have power, but their signal wires are not connected: they get no pulses, so they never move.`,
      'Connect each signal wire to a PWM-capable pin of the board (or a PCA9685 channel) and attach it in the sketch.']);
  }
  for (const { subs, single, many, what } of kitMiss.values()) {
    if (what !== 'signal') continue;
    if (subs.length === 1) { add(...single); continue; }
    const kit = sim.devices.get(subs[0].kitOf);
    const names = subs.map(x => (x.label.startsWith(kit.label + ' ') ? x.label.slice(kit.label.length + 1) : x.label));
    const [level, msg, fix] = many(`${kit.label}: ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`, kit);
    add(level, kit, msg, fix);
  }

  // 3. signals without a common ground; 4. 5 V signals into a 3.3 V board
  // (a part whose GND is an output pin of the same board that the sketch drives — the "pin as ground" trick — has one)
  const gndViaOutput = (d, b) => {
    const gs = d.def.pins.filter(p => p.kind === 'gnd' && g.wired(d.id, p.id)), f = facts.get(b.id);
    return gs.length > 0 && gs.every(p => mcuPinsOn(d, p.id).some(x => x.board === b && f.outputs.has(x.n)));
  };
  for (const b of sim.mcus) {
    const B = BOARDS[b.type];
    for (const [n, id] of Object.entries(B.pins)) {
      if (!g.wired(b.id, id)) continue;
      let peers = devsOn(b, id);
      for (const x of peers.filter(x => x.d.type === 'resistor')) peers = peers.concat(devsOn(x.d, x.pin === '1' ? '2' : '1'));
      for (const { d, pin } of peers) {
        if (d === b || d.def.kit || d.type === 'resistor') continue;
        const kind = d.def.pinMap[pin]?.kind;
        if (!kind || kind === 'pwr' || kind === 'gnd' || kind === 'mot') continue;
        if (!noGround.has(d) && d.def.pins.some(p => p.kind === 'gnd') && !g.commonGround(b, d) && !gndViaOutput(d, b)) {
          add('error', d, `${d.label}'s GND is not connected to the ${b.label}'s GND, so the signal on ${pinLabel(B, +n)} means nothing to it.`, `Run a wire from a GND pin of the ${b.label} to ${d.label} GND (or to the − of its supply).`, pin);
        }
      }
      if (B.vcc > 4) continue;
      const vNet = pa.volts(K(b, id));
      if (vNet != null && vNet > 3.6) {
        if (!shorted.has(`${b.id}:${n}`)) add('error', b, `${pinLabel(B, +n)} is wired straight to a ${fmtV(vNet)} supply: the ${b.label} is a 3.3 V board and the pin will burn out.`, 'Signals into a 3.3 V board must stay below 3.6 V: use a divider (1 kΩ + 2 kΩ) or a level shifter.', id);
        continue;
      }
      for (const { d, pin } of devsOn(b, id)) {
        if (d.mcu || PASSIVE.has(d.type) || LOGIC_3V3_ALWAYS.has(d.type)) continue;
        const kind = d.def.pinMap[pin]?.kind;
        if (!['out', 'uart', 'i2c', 'io'].includes(kind)) continue;
        if (d.type === 'pca9685' && kind !== 'i2c') continue;
        const vs = pa.supplyOf(d, supplyPins(d)[0] || 'VCC');
        if (!(vs > 4)) continue;
        const pp = PUSH_PULL_5V[d.type]?.includes(pin);
        add(pp ? 'error' : 'warn', d, pp
          ? `${pl(d, pin)} outputs ${fmtV(vs)} into ${pinLabel(B, +n)} of the ${b.label}, a 3.3 V board: that pushes current through the pin's protection diodes and damages it.`
          : `${pl(d, pin)} is pulled up to ${fmtV(vs)} on the module and connects to ${pinLabel(B, +n)} of the 3.3 V ${b.label}: above the pin's 3.6 V limit.`,
        pp ? `Put a divider on ${d.def.pinMap[pin].label} (1 kΩ from the module, 2 kΩ to GND) or use a level shifter.` : `Power ${d.label} from 3.3 V if it supports it, or use a level shifter.`, pin);
      }
    }
  }

  // 5. servos/motors on a board's power pins; 15. supply current per rail
  const isHeavy = l => l.dev.def.actuator === 'servo' || /motors/.test(l.label);
  const isLeds = l => l.dev.type === 'ws2812_strip' || l.dev.type === 'max7219_matrix';
  // the loads on a rail, including those behind the regulators it feeds
  const allLoads = (o, depth = 0) => o.loads.flatMap(l => (l.reg && depth < 8 ? allLoads(l.reg, depth + 1) : [l]));
  // What really feeds a board's power rail o (an output of the power analysis that belongs to the board): a supply of
  // its own wired to the same pin (an external 5 V), the board's VIN regulator (fed on VIN; on an Uno or a Mega it also
  // switches the USB supply off once VIN is above 6.6 V), or the USB port → { out, what }: that output, and its name.
  const railSource = o => {
    const b = o.dev, vinKey = K(b, BOARDS[b.type].rails.vin || 'VIN');
    const ext = (o.parallel || []).filter(x => !x.dev.mcu && x.v >= o.v - 0.1).sort((x, y) => y.imaxEff - x.imaxEff)[0];
    if (ext) {
      const pin = Object.keys(b.def.pinMap).find(p => b.def.pinMap[p].kind === 'pwr' && K(b, p) === o.key);
      return { out: ext, ext: true, what: `the ${ext.label} ${pin ? `feeding its ${b.def.pinMap[pin].label || pin} pin` : 'on the same rail'}` };
    }
    const vinReg = x => x.board && x.dev === b && x.kind === 'linear' && vinKey != null && x.inKey === vinKey;
    const reg = vinReg(o) ? o : o.kind === 'usb' && USB_OFF_VIN[b.type] ? (o.parallel || []).find(x => vinReg(x) && x.vin > USB_OFF_VIN[b.type]) : null;
    if (reg) {
      const jack = pa.feederOf(vinKey);
      return { out: reg, what: `its ${reg.name} (fed from ${jack?.dev === b && jack.kind === 'supply' ? 'the barrel jack' : `${fmtV(reg.vin)} on VIN`})` };
    }
    return { out: o, what: o.kind === 'usb' ? 'the USB port' : `the ${o.label}` };
  };
  for (const o of pa.outs) {
    if (!o.loads.length) continue;
    const heavy = o.loads.filter(isHeavy);
    const onBoard = o.dev.mcu;
    if (onBoard && heavy.length) {
      const worst = heavy.reduce((a, l) => a + l.worst, 0), typ = heavy.reduce((a, l) => a + l.typ, 0);
      // "2 × SG90 micro servo, MG996R servo" rather than the same name over and over
      const counts = new Map();
      for (const l of heavy) counts.set(l.label, (counts.get(l.label) || 0) + 1);
      const names = [...counts].map(([l, c]) => (c > 1 ? `${c} × ${l}` : l)).join(', ');
      const many = heavy.length > 1;
      if (o.v < 4) add('error', o.dev, `${names} ${many ? 'are' : 'is'} powered from the ${o.dev.label}'s ${fmtV(o.v)} pin: servos and motors need 4.8–6 V and far more current.`, `Give ${many ? 'them their' : 'it its'} own 5–6 V supply and connect its − to GND.`);
      else {
        const src = railSource(o), imax = src.out.imaxEff;
        if (worst > imax) {
          add(typ > imax * 0.6 ? 'error' : 'warn', o.dev, `${names} ${many ? 'take their' : 'takes its'} power through the ${o.dev.label}: up to ${fmtA(worst)} when ${many ? 'they start or stall' : 'it starts or stalls'}, but ${src.what} gives only ${fmtA(imax)}. Expect brownouts and resets.`,
            src.ext ? `Use a 5–6 V supply rated for ${fmtA(worst)} and wire the servos and motors straight to it, with its − to the board's GND; keep only the signal wires on the board.`
              : 'Power servos and motors from their own 5–6 V supply (4×AA, UBEC, 5 V adapter), connect its − to the board\'s GND, and keep only the signal wires on the board.');
        }
      }
      continue;
    }
    const below = allLoads(o), heavyBelow = below.filter(isHeavy), leds = below.filter(isLeds);
    // what makes the peak: short surges (servos, motors) a bulk capacitor can bridge, or a steady draw (LEDs) it can't
    const why = [heavyBelow.some(l => l.dev.def.actuator === 'servo') && 'servos straining', heavyBelow.some(l => /motors/.test(l.label)) && 'motors starting',
      leds.length && 'LEDs at full brightness'].filter(Boolean).join(', ') || 'everything at full load';
    const surge = heavyBelow.length > 0 && !leds.length;
    const over = x => x > o.imaxEff * 1.001;
    if (over(o.typ)) add('error', o.dev, `${o.label} is overloaded: the parts on it need about ${fmtA(o.typ)}, it can give ${fmtA(o.imaxEff)}.`, 'Use a stronger supply or split the load over two supplies (with a common ground).');
    else if (over(o.peak) && surge && o.bulkF >= 470e-6) {
      add('info', o.dev, `${o.label} gives ${fmtA(o.imaxEff)}; when several parts start or strain together they can ask for up to ${fmtA(o.peak)}. The ${Math.round(o.bulkF * 1e6)} µF capacitor on the rail covers the short start-up spikes.`, `If the rail sags while they work hard together (boards resetting, servos twitching), use a supply rated for ${fmtA(o.peak)}.`);
    } else if (over(o.peak)) {
      add('warn', o.dev, `${o.label} can give ${fmtA(o.imaxEff)}, but the parts on it can draw up to ${fmtA(o.peak)} at once (${why}).`,
        surge ? `Use a supply rated for ${fmtA(o.peak)}, or add a 1000 µF capacitor across the rail for the short start-up spikes.`
          : leds.length ? `Feed the LEDs from their own 5 V supply rated for ${fmtA(o.peak)} (about 60 mA per LED at full white), or keep the brightness down in the sketch.`
            : `Use a supply rated for ${fmtA(o.peak)}.`);
    } else if (over(o.worst)) {
      add('info', o.dev, `${o.label} gives ${fmtA(o.imaxEff)}: enough for normal moves. Only if everything on it stalled at the same moment would it need ${fmtA(o.worst)}.`, 'Nothing to do unless the parts often jam together.');
    }
    if (o.dev.type === 'battery_9v' && heavyBelow.length) add('warn', o.dev, `A 9 V battery can't feed ${heavyBelow.map(l => l.label).join(', ')}: it collapses above a few hundred mA and lasts minutes.`, 'Use 4×AA, a 2S Li-ion pack or a LiPo with a buck converter.');
  }

  // 14. regulators without enough input voltage (or the wrong way round)
  for (const r of pa.regs) {
    if (!(r.vin > 0.5)) continue;
    if (r.kind === 'boost' && r.vin >= r.vout) add('warn', r.dev, `${r.label} is a step-up converter set to ${fmtV(r.vout)}, but it already gets ${fmtV(r.vin)}: it can't lower the voltage.`, 'Use a step-down (buck) converter such as an LM2596.');
    else if ((r.kind === 'linear' || r.kind === 'buck') && r.vin < r.vout + (r.dropout || 0) - 1e-9) {
      add('warn', r.dev, `${r.label} gets only ${fmtV(r.vin)}: it needs at least ${fmtV(r.vout + (r.dropout || 0))} to make ${fmtV(r.vout)}, so its output sags to about ${fmtV(Math.max(0, r.vin - (r.dropout || 0)))}.`,
        r.board ? 'Feed 7–12 V into VIN, or exactly 5 V into the 5V pin.' : `Use a supply of at least ${fmtV(r.vout + (r.dropout || 0))}, or a boost/buck-boost converter.`);
    } else if (r.vinMax && r.vin > r.vinMax) add('error', r.dev, `${r.label} gets ${fmtV(r.vin)}, more than its ${r.vinMax} V maximum.`, `Keep its input below ${r.vinMax} V.`);
  }

  // 6. motors straight on pins or rails; 7. LEDs without a resistor
  for (const d of devs) {
    if (d.def.actuator === 'dc' || d.def.actuator === 'stepper') {
      for (const p of d.def.pins.filter(p => p.kind === 'mot')) {
        for (const x of mcuPinsOn(d, p.id)) {
          add('error', d, `${d.label} is wired straight to ${pinLabel(x.b, x.n)} of the ${x.board.label}. A pin gives 20 mA; a motor needs hundreds, and its voltage spikes destroy the pin.`, 'Drive it through a motor driver (L298N, TB6612FNG, DRV8833 or ULN2003 for the 28BYJ-48) or a MOSFET module with a flyback diode.', p.id);
        }
      }
    }
    if (d.type === 'led') {
      const aKey = K(d, 'A'), kKey = K(d, 'K');
      const aDrive = mcuPinsOn(d, 'A').length > 0 || pa.volts(aKey) != null;
      const kSink = devsOn(d, 'K').some(x => x.d.def.pinMap[x.pin]?.kind === 'gnd') || mcuPinsOn(d, 'K').length > 0;
      if (aDrive && kSink && !hasResistor(d, 'A') && !hasResistor(d, 'K')) {
        // the same story the simulation tells: the LED overheats and burns out within seconds; the pin is pushed past its
        // absolute maximum and wears out (it does not die at once)
        const pin = mcuPinsOn(d, 'A')[0] || mcuPinsOn(d, 'K')[0];
        add('error', d, `${d.label} has no current-limiting resistor: it draws several times its 20 mA, so it overheats and burns out within seconds${pin ? `, and ${pinLabel(pin.b, pin.n)} is pushed past its ${pin.b.maxPinmA} mA absolute maximum: the pin is overloaded and wears out` : ''}.`, 'Put a 220–330 Ω resistor in series with the LED (between the pin and the long leg A).', 'A');
      }
      const reversed = devsOn(d, 'A').some(x => x.d.def.pinMap[x.pin]?.kind === 'gnd') && (mcuPinsOn(d, 'K').length > 0 || (pa.volts(kKey) ?? 0) > 1);
      if (reversed) add('warn', d, `${d.label} is in backwards: its long leg (A) is on GND, so it never lights.`, 'Turn it around: long leg (A) towards + / the pin, short leg (K) to GND.', 'A');
    }
    if (d.type === 'lcd_parallel' && pa.volts(K(d, 'A')) != null && !hasResistor(d, 'A')) {
      add('warn', d, `The backlight of ${d.label} is wired to ${fmtV(pa.volts(K(d, 'A')))} without a resistor.`, 'Put a 220 Ω resistor in series with the A pin.', 'A');
    }
  }

  // 8. same I2C address twice on one bus; 9. SDA/SCL swapped or on the wrong pins
  const busMap = new Map();
  for (const d of devs) {
    if (!d.def.pinMap.SDA || !d.def.pinMap.SCL || d.mcu || d.def.kit) continue;
    if (!g.wired(d.id, 'SDA') && !g.wired(d.id, 'SCL')) continue;
    const addr = i2cAddr(sim, d, pa);
    const bus = `${K(d, 'SDA')}|${K(d, 'SCL')}`;
    if (!busMap.has(bus)) busMap.set(bus, []);
    if (addr != null) busMap.get(bus).push({ d, addr });
    const sda = mcuPinsOn(d, 'SDA')[0], scl = mcuPinsOn(d, 'SCL')[0];
    if (!sda && !scl) continue;
    if (!sda || !scl) { add('error', d, `Only ${sda ? 'SDA' : 'SCL'} of ${d.label} reaches the board: I2C needs both SDA and SCL.`, 'Connect both SDA and SCL.', sda ? 'SCL' : 'SDA'); continue; }
    if (sda.board !== scl.board) continue;
    const B = sda.b, f = facts.get(sda.board.id);
    const def = B.i2c[0];
    if (sda.n === def.scl && scl.n === def.sda) {
      add('error', d, `SDA and SCL of ${d.label} are swapped: SDA must go to ${pinLabel(B, def.sda)} and SCL to ${pinLabel(B, def.scl)}.`, 'Swap the two wires.', 'SDA');
    } else if (B.core === 'avr') {
      if (sda.n !== def.sda || scl.n !== def.scl) add('error', d, `On the ${sda.board.label}, I2C only works on ${pinLabel(B, def.sda)} (SDA) and ${pinLabel(B, def.scl)} (SCL); ${d.label} is on ${pinLabel(B, sda.n)}/${pinLabel(B, scl.n)}.`, `Move SDA to ${pinLabel(B, def.sda)} and SCL to ${pinLabel(B, def.scl)}.`, 'SDA');
    } else {
      const want = f?.wire || [def.sda, def.scl];
      if (want[0] === scl.n && want[1] === sda.n) add('error', d, `SDA and SCL of ${d.label} are swapped compared with Wire.begin(${want[0]}, ${want[1]}).`, 'Swap the two wires (or the two numbers).', 'SDA');
      else if (want[0] !== sda.n || want[1] !== scl.n) add('warn', d, `${d.label} is on ${pinLabel(B, sda.n)}/${pinLabel(B, scl.n)}, but ${f?.wire ? `Wire.begin(${want[0]}, ${want[1]})` : `Wire.begin() uses ${pinLabel(B, def.sda)} (SDA) / ${pinLabel(B, def.scl)} (SCL)`}.`, `Call Wire.begin(${sda.n}, ${scl.n}) or move the wires.`, 'SDA');
    }
  }
  for (const list of busMap.values()) {
    const by = new Map();
    for (const x of list) for (const a of [].concat(x.addr)) { if (!by.has(a)) by.set(a, []); by.get(a).push(x.d); }
    for (const [a, ds] of by) {
      if (ds.length < 2) continue;
      add('error', ds[1], `${ds.map(d => d.label).join(' and ')} both answer at I2C address ${fmtHex(a)} on the same bus: neither will work properly.`, ds[0].type === 'mpu6050' ? 'Wire AD0 of one MPU6050 to 3.3 V (it becomes 0x69).' : 'Change one address (address jumpers/pads), or put one on a second I2C bus.');
    }
  }

  // 10–12 and 17: code-aware pin checks per board
  for (const b of sim.mcus) {
    const B = BOARDS[b.type], f = facts.get(b.id);
    const wiredTo = n => (B.pins[n] ? devsOn(b, B.pins[n]) : []);
    for (const n of f.outputs) {
      if (B.inputOnly.includes(n)) add('error', b, `The sketch uses ${pinLabel(B, n)} as an output, but it is input only on the ${b.label}.`, 'Use an output-capable pin.', B.pins[n]);
    }
    for (const [n, id] of Object.entries(B.pins)) {
      if (!B.inputOnly.includes(+n)) continue;
      for (const x of wiredTo(n)) if (x.d.def.pinMap[x.pin]?.kind === 'in' || x.d.def.pinMap[x.pin]?.kind === 'pwm') add('error', b, `${pinLabel(B, +n)} can't drive ${pl(x.d, x.pin)}: it is input only.`, 'Move that wire to an output-capable pin.', id);
    }
    for (const [n, [level, need, why, wrongLevel]] of Object.entries(STRAP[b.type] || {})) {
      const ws = wiredTo(n).filter(x => !x.d.mcu);
      if (!ws.length) continue;
      const held = heldAtBoot(ws);
      if (held && (held.level === need || held.level === 'free')) continue;
      const name = pinLabel(B, +n);
      if (held) {
        add(wrongLevel, b, `${name} is a boot pin: ${why}. ${held.who} hold${held.many ? '' : 's'} it ${held.level.toUpperCase()} at power-up${held.how}.`, `Move ${ws[0].d.label}'s wire from ${name} to a pin that is not a boot pin.`, B.pins[n]);
      } else {
        add(level, b, `${name} is a boot pin: ${why}. ${ws[0].d.label} is connected to it.`, 'Prefer another pin for buttons and sensors; if you keep it, make sure the part leaves it in the right state at power-up.', B.pins[n]);
      }
    }
    if (f.wifi || f.bt) {
      for (const n of f.analogReads) if (B.adc2?.includes(n)) add('error', b, `The sketch reads ${pinLabel(B, n)} with analogRead while Wi-Fi is on, but that pin is on ADC2, which Wi-Fi takes over: it will read 0.`, 'Move the sensor to an ADC1 pin (GPIO 32–39).', B.pins[n]);
    }
    const ser = B.serial[0];
    if (f.serial && ser.rx != null) {
      for (const n of [ser.rx, ser.tx]) {
        const ws = wiredTo(n);
        if (ws.length) add('warn', b, `${pinLabel(B, n)} is also the USB serial line, and the sketch uses Serial: ${ws[0].d.label} there garbles the Serial Monitor and can block uploads.`, `Move it to other pins (e.g. SoftwareSerial on 10/11) or stop using Serial.`, B.pins[n]);
      }
    }
    for (const n of f.analogWrites) {
      if (!B.pwm.includes(n) && B.pins[n]) add('warn', b, `analogWrite on ${pinLabel(B, n)}: that pin can't do PWM on the ${b.label}, so it only switches fully on or off.`, `Use a PWM pin: ${B.pwm.map(p => pinLabel(B, p)).join(', ')}.`, B.pins[n]);
      if (B.core === 'avr' && f.servos.size && B.timers.servo.includes(n)) add('warn', b, `analogWrite on ${pinLabel(B, n)} doesn't work while the Servo library runs (same timer as pins ${B.timers.servo.join(' and ')}).`, 'Use another PWM pin.', B.pins[n]);
    }
    // buttons: need a pull-up (or pull-down) resistor or INPUT_PULLUP in the code
    for (const d of devs) {
      if (!['pushbutton', 'limit_switch', 'toggle_switch'].includes(d.type)) continue;
      const sides = d.def.pins.map(p => p.id);
      for (const s of sides) {
        for (const x of mcuPinsOn(d, s).filter(x => x.board === b)) {
          const others = sides.filter(o => o !== s);
          const toGnd = others.some(o => devsOn(d, o).some(y => y.d.def.pinMap[y.pin]?.kind === 'gnd'));
          const toV = others.some(o => (pa.volts(K(d, o)) ?? 0) > 2);
          const pulled = hasResistor(b, x.id);
          if (toGnd && !pulled && !f.pullups.has(x.n) && !f.outputs.has(x.n)) {
            add('warn', d, `${d.label} connects ${pinLabel(B, x.n)} to GND, but nothing pulls the pin up: when released it floats and reads random values.`, `Use pinMode(${x.n}, INPUT_PULLUP) in setup() (pressed then reads LOW), or add a 10 kΩ pull-up resistor.`, s);
          }
          if (toV && !pulled && !f.pulldowns.has(x.n) && !f.outputs.has(x.n)) {
            add('warn', d, `${d.label} connects ${pinLabel(B, x.n)} to +, but nothing pulls the pin down: when released it floats and reads random values.`, `Add a 10 kΩ resistor from ${pinLabel(B, x.n)} to GND, or wire the button to GND and use INPUT_PULLUP.`, s);
          }
        }
      }
    }
  }
  // DS18B20 data line needs its 4.7 kΩ pull-up
  for (const d of devs) {
    if (d.type !== 'ds18b20' || !g.wired(d.id, 'DQ')) continue;
    const up = devsOn(d, 'DQ').some(x => x.d.type === 'resistor' && (pa.volts(K(x.d, x.pin === '1' ? '2' : '1')) ?? 0) > 2);
    if (!up) add('error', d, `${d.label} has no pull-up on its data line: the 1-Wire bus can't work without one.`, 'Put a 4.7 kΩ resistor between DQ and VDD (3.3 V or 5 V).', 'DQ');
  }
  // HC-05 / HC-06 / HM-10 RXD is a 3.3 V input
  for (const d of devs) {
    if (!BT_UART.has(d.type)) continue;
    for (const x of mcuPinsOn(d, 'RXD')) if (x.b.vcc > 4) add('warn', d, `${d.label} RXD is a 3.3 V input, but ${x.board.label} TX drives it with 5 V.`, 'Use a divider: 1 kΩ from the board\'s TX to RXD and 2 kΩ from RXD to GND.', 'RXD');
  }

  // 16. torque per joint (physics)
  try {
    for (const j of sim.phys?.report?.().joints || []) {
      if (j.ok !== false) continue;
      const d = sim.devices.get(j.dev), label = d?.label || j.dev;
      // the physics note already says what is needed and what there is (torque or, for wheels, speed)
      const tooSlow = +j.needMs > +j.haveMs;
      const msg = j.note ? `${label} (${j.joint}): ${String(j.note).trim().replace(/([^.!?])$/, '$1.')}`
        : `${label} (${j.joint}) needs ${(+j.needKgCm).toFixed(1)} kg·cm but its servo gives only ${(+j.haveKgCm).toFixed(1)} kg·cm.`;
      add('error', d, msg, tooSlow ? 'Use faster motors (see the note).'
        : /^motor_/.test(j.servo || '') ? 'Use stronger motors, make the robot lighter or lower its centre of mass (see the note).'
          : 'Use a stronger servo, shorter or lighter links, a lighter payload, or a higher (6 V) servo supply.');
    }
  } catch (err) {
    add('info', null, `The torque check could not run: ${err.message}`, '');
  }
  const rank = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

// I2C address of a part: its model's answer when it has one, otherwise the props / address pins
function i2cAddr(sim, d, pa) {
  const m = sim.modelOf(d);
  if (m?.i2c?.addr) { try { return m.i2c.addr(d); } catch { /* fall back to the table below */ } }
  const p = d.props || {};
  const hi = pin => (pa.volts(sim.graph.keyOf(d.id, pin)) ?? 0) > 1.5;
  switch (d.type) {
    case 'oled_ssd1306': return p.address ?? 0x3c;
    case 'lcd_i2c': return p.address ?? 0x27;
    case 'pca9685': return p.address ?? 0x40;
    case 'ina219': return p.address ?? 0x40;
    case 'mpu6050': return hi('AD0') ? 0x69 : 0x68;
    case 'bmp280': return hi('SDO') ? 0x77 : 0x76;
    case 'vl53l0x': return 0x29;
    default: return null;
  }
}
