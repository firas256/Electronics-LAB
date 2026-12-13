// Component pinouts — pure data shared by the Electronics Lab and the Robotics Lab (no React, no DOM, runs in Node).
//
// pinoutForPart(type, props)   → pinout of an Electronics Lab part (src/sim/parts.js PARTS)
// pinoutForModule(type, props) → pinout of a Robotics Lab module (src/robotics/manifest.js MODULES)
// drawExtras(drawing, po)      → the Pinout-tab drawing with the extra artwork some modules get (Pico W radio, Bluetooth
//                                cores); every other drawing comes back unchanged
//
// A pinout is:
//   { source: 'part' | 'module', type, title, subtitle, desc, package, symbol, pins, notes, draw, ... }
//   pins: [{ n, id, name, kind, desc, fn?, index? }]
//     n     physical pin number shown to the user (datasheet number for chips, header order for modules,
//           1–40 for the Pico and Pico W)
//     id    unique pin id: the datasheet pin name for parts ('OUT1', 'CC3'…), the manifest pin id for modules
//     index parts only: position of the pin in the Electronics Lab part (pinsOf(c)[index])
//     kind  one of PIN_KINDS
//     fn    alternate functions shown as badges: [{ k: FN_KINDS key, t: text }]
//   package  drawing used on the Pinout tab, symbol drawing used on the Schematic tab (see packages.js, symbols.js)
import { partPinout } from './partdata.js';
import { modulePinout } from './moddata.js';
import { PIN_KINDS } from './kinds.js';
import { canvas } from './draw.js';
import { MODULE } from '../../robotics/manifest.js';

export { PIN_KINDS, FN_KINDS, MANIFEST_KIND } from './kinds.js';

export function pinoutForPart(type, props = {}) {
  return partPinout(type, props);
}

export function pinoutForModule(type, props = {}) {
  const po = type === 'picow' ? picoW(props) : modulePinout(type, props);
  return po && BT[type] ? bluetooth(po, BT[type]) : po;
}

// ---------- Raspberry Pi Pico W: the Pico's board and pins, plus the Wi‑Fi radio ----------
function picoW(props) {
  const m = MODULE.picow, base = modulePinout('pico', props);
  if (!m || !base) return null;
  return {
    ...base, type: 'picow', title: m.name, desc: m.desc,
    subtitle: `${m.group} · RP2040 + CYW43439 Wi‑Fi · ${m.pins.length} pins`,
    draw: { ...base.draw, radio: true },
    notes: [
      '3.3 V logic, not 5 V tolerant. 12 mA per pin recommended.',
      'Pin numbers 1–40 are the physical pins; in code use the GP number (GP15 is 15).',
      'PWM on every GPIO: 8 slices with channels A and B. Two pins on the same slice share one frequency.',
      'Only GP26–GP28 are analog inputs (A0–A2).',
      'The on-board LED is wired to the Wi‑Fi chip, not to a GPIO: digitalWrite(LED_BUILTIN, …) still works, but analogWrite() cannot dim it.',
      'GP23, GP24, GP25 and GP29 talk to the Wi‑Fi chip inside the board, so they are not on the header.',
      'Wi‑Fi is 2.4 GHz only: it cannot join a 5 GHz network. In code use WiFi.h from the Pico core (WiFi.begin, WiFi.softAP, WebServer).',
      'Keep the antenna end (away from the USB socket) clear of metal, wires and batteries for good range.',
      'Power from USB (VBUS) or 1.8–5.5 V on VSYS. Wi‑Fi adds current bursts: a weak battery can reset the board while it transmits.',
    ],
  };
}

// ---------- Bluetooth serial modules: what each pin does, and what to know before wiring ----------
const F = (k, t) => ({ k, t });
const GROUND = 'Ground: join it to the board’s GND (common ground).';
const RXD = 'Serial (UART) input, 3.3 V only: from the board’s TX pin. From a 5 V board (Uno, Nano, Mega) put a divider on it: 1 kΩ from TX to RXD and 2 kΩ from RXD to GND.';
const TXD = 'Serial (UART) output, 3.3 V, 9600 baud by default: to the board’s RX pin. A 5 V board reads it fine.';
const SERIAL_FN = { TXD: [F('uart', 'to RX')], RXD: [F('uart', 'from TX')] };
const DIVIDER = 'RXD takes 3.3 V: from a 5 V board’s TX use a 1 kΩ / 2 kΩ divider. TXD → the board’s RX works directly (3.3 V reads as HIGH).';
const SOFT = 'On an Uno or Nano wire it to two free pins with SoftwareSerial: on D0/D1 it blocks uploads and the serial monitor.';
const BT = {
  hc06: {
    pins: {
      VCC: 'Power: 3.6–6 V (5 V from the board is fine); a regulator on the module makes the 3.3 V the radio needs.',
      GND: GROUND,
      TXD,
      RXD,
    },
    fn: SERIAL_FN,
    notes: [
      DIVIDER,
      'Slave only: an Android phone finds it as “HC-06” and pairs with PIN 1234. It cannot connect to another module by itself.',
      'iPhones cannot use it: they only talk to Bluetooth Low Energy modules such as the HM-10.',
      'The LED blinks while it waits for a phone and stays on once one is connected.',
      'AT commands work only while no phone is connected, at the data baud and without line endings: AT, AT+NAMEmybot, AT+PIN4321, AT+BAUD4 (9600).',
      SOFT,
    ],
  },
  hm10: {
    pins: {
      STATE: 'Output (3.3 V): blinks while the module advertises, HIGH while a phone is connected. Optional.',
      VCC: 'Power: 3.6–6 V on this breakout (5 V from the board is fine); a regulator makes 3.3 V for the CC2541 chip.',
      GND: GROUND,
      TXD,
      RXD,
      BRK: 'Input: pull it LOW to break (drop) the phone’s connection. Leave it unconnected when you don’t need it.',
    },
    fn: SERIAL_FN,
    notes: [
      DIVIDER,
      'Bluetooth Low Energy: works with iPhones and Android phones. It shows up as “HMSoft” with service FFE0; your data travels on characteristic FFE1.',
      'There is no pairing: connect from a BLE app (the phone’s Terminal or BLE Explorer), not from the phone’s Bluetooth settings.',
      'A phone receives your text in chunks of up to 20 bytes: end each message with a newline so the app can join them up.',
      'AT commands work only while no phone is connected, without line endings: AT, AT+NAMEmybot, AT+BAUD0 (9600).',
      SOFT,
    ],
  },
};
function bluetooth(po, info) {
  return {
    ...po,
    pins: po.pins.map(p => ({ ...p, desc: info.pins[p.id] || p.desc, fn: info.fn[p.id] || p.fn || [] })),
    notes: [...info.notes, ...po.notes.filter(n => !info.notes.includes(n))],
  };
}

// One entry point for the React components: { part: { type, props } } or { module, props }.
export function pinoutOf({ part, module, props } = {}) {
  if (part) return pinoutForPart(part.type, part.props || {});
  if (module) return pinoutForModule(module, props || {});
  return null;
}

// Find a pin by id (string or number id) or, failing that, by physical number n.
export function findPin(po, ref) {
  if (!po || ref == null) return null;
  return po.pins.find(p => p.id === ref) || po.pins.find(p => p.n === ref) || po.pins.find(p => String(p.id) === String(ref)) || null;
}

// Kinds that appear on a pinout, in legend order.
export function kindsIn(po) {
  const used = new Set(po.pins.map(p => p.kind));
  return Object.keys(PIN_KINDS).filter(k => used.has(k));
}

// ---------- extra artwork on the Pinout-tab drawings ----------
// Painted inside the board outline (the drawing's 'pcb' rectangle) right after it, so pins and labels stay on top.
// X(u) and Y(v) map fractions of the outline (u across from the left, v down from the top) to drawing units.
// The Pico W outline is to scale (21 × 51 mm, USB at the top); the module outlines are not, so their art is laid out in
// fractions and their generic centred title is replaced by the name printed on the real board.
const GOLD = '#d8b25e';
function meander(c, x0, y0, x1, y1, n) {
  const step = (x1 - x0) / n;
  let d = `M${x0},${y1}`;
  for (let i = 0; i < n; i++) { const x = x0 + i * step; d += ` V${y0} H${x + step / 2} V${y1 - (y1 - y0) * 0.12} H${x + step}`; }
  c.path(d, 'trace');
}
const ART = {
  picow(c, X, Y) {
    const mm = (X(1) - X(0)) / 21, at = (xmm, ymm) => [X(xmm / 21), Y(ymm / 51)];
    // SWD debug header in the middle of the board: three plated holes, their names under them
    const [dx, dy] = at(10.5, 35.7);
    c.text(dx, dy - 2.2 * mm, 'DEBUG', { c: 'silksm', fs: 7 });
    [['SWCLK', -2.54], ['GND', 0], ['SWDIO', 2.54]].forEach(([s, o]) => {
      c.circle(dx + o * mm, dy, 0.82 * mm, 'pad', { fill: GOLD });
      c.circle(dx + o * mm, dy, 0.45 * mm, 'hole');
      c.text(dx + o * mm, dy + 1.9 * mm, s, { c: 'silksm', fs: 5.8 });
    });
    // the radio under its shield can, the PCB antenna at the far end
    const [cx, cy] = at(10.5, 42);
    c.rect(cx - 3.7 * mm, cy - 3.6 * mm, 7.4 * mm, 7.2 * mm, 'can', { rx: 2 });
    c.text(cx, cy - 1.1 * mm, 'CYW43439', { c: 'markdark', fs: 6.5 });
    c.text(cx, cy + 1.3 * mm, 'Wi-Fi', { c: 'markdark', fs: 7.5, mono: false });
    const [ax, ay] = at(10.5, 48.5);
    c.rect(ax - 3.8 * mm, ay - 2.25 * mm, 7.6 * mm, 4.5 * mm, 'antenna', { rx: 2 });
    meander(c, ax - 3.2 * mm, ay - 1.7 * mm, ax + 3.2 * mm, ay + 1.6 * mm, 5);
  },
  hc06: (c, X, Y) => btArt(c, X, Y, { name: 'HC-06', core: '#2468c0', chip: ['BT', 'SPP'], ant: 'meander', power: '3.6–6 V' }),
  hm10: (c, X, Y) => btArt(c, X, Y, { name: 'HM-10', core: '#1d1f23', chip: ['CC2541', 'BLE'], ant: 'ifa', power: 'BLE 4.0' }),
};
// a Bluetooth module: the radio core with its antenna on the left, the carrier's name and level marking on the right
function btArt(c, X, Y, o) {
  const x0 = X(0.03), x1 = X(0.6), y0 = Y(0.08), y1 = Y(0.58), h = y1 - y0;
  c.rect(x0, y0, x1 - x0, h, 'pcb', { rx: 3, fill: o.core });
  const ax1 = x0 + h * 0.8;
  c.rect(x0 + 3, y0 + 3, ax1 - x0 - 3, h - 6, 'antenna', { rx: 2 });
  if (o.ant === 'meander') meander(c, x0 + 7, y0 + 7, ax1 - 4, y1 - 6, 3);
  else c.path(`M${ax1 - 6},${y1 - 5} V${y0 + 7} H${x0 + 7} V${y0 + h * 0.6} M${ax1 - 13},${y1 - 5} V${y0 + 7}`, 'trace');   // inverted-F
  const s = Math.min(h - 10, 26), cx = (ax1 + x1) / 2 + 4, cy = (y0 + y1) / 2;
  c.rect(cx - s / 2, cy - s / 2, s, s, 'mcu', { rx: 2 });
  o.chip.forEach((t, i) => c.text(cx, cy + (i - 0.5) * 9, t, { c: 'mark', fs: 7 }));
  const rx = (X(0.6) + X(1)) / 2;
  c.text(rx, Y(0.17), o.name, { c: 'silk', fs: 11, mono: false });
  c.text(rx, Y(0.36), 'LEVEL 3.3V', { c: 'silksm', fs: 7 });
  c.text(rx, Y(0.5), o.power, { c: 'silksm', fs: 7 });
}

export function drawExtras(drawing, po) {
  const art = drawing && ART[po?.type];
  if (!art) return drawing;
  const i = drawing.items.findIndex(it => it.t === 'rect' && it.c === 'pcb');
  if (i < 0) return drawing;
  const { x, y, w, h } = drawing.items[i], c = canvas();
  art(c, u => x + u * w, v => y + v * h);
  const keep = po.package === 'module' ? it => !(it.t === 'text' && it.c === 'silk') : () => true;
  return { ...drawing, items: [...drawing.items.slice(0, i + 1).filter(keep), ...c.items, ...drawing.items.slice(i + 1).filter(keep)] };
}
