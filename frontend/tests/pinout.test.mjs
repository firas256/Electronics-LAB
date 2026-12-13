// Component pinout data and drawings (src/shared/pinout). Run: node tests/pinout.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PARTS, SANDBOX } from '../src/sim/parts.js';
import { MODULES } from '../src/robotics/manifest.js';
import { pinoutForPart, pinoutForModule, pinoutOf, findPin, kindsIn, drawExtras, PIN_KINDS, FN_KINDS } from '../src/shared/pinout/data.js';
import { drawPackage } from '../src/shared/pinout/packages.js';
import { drawSchematic } from '../src/shared/pinout/symbols.js';
import { bounds } from '../src/shared/pinout/draw.js';

const byN = (po, n) => po.pins.find(p => p.n === n);
const names = po => po.pins.map(p => p.name.replace('−', '-'));
const comp = (type, props = {}) => ({ type, props: { ...(PARTS[type].props || {}), ...props }, state: {} });

function checkPins(po, where) {
  assert.ok(po.title && po.subtitle && po.package && po.symbol, `${where}: title, subtitle, package and symbol`);
  const ns = po.pins.map(p => p.n), ids = po.pins.map(p => p.id);
  assert.equal(new Set(ns).size, ns.length, `${where}: pin numbers are unique`);
  assert.equal(new Set(ids).size, ids.length, `${where}: pin ids are unique`);
  assert.deepEqual(ns, [...ns].sort((a, b) => a - b), `${where}: pins sorted by number`);
  for (const p of po.pins) {
    assert.ok(PIN_KINDS[p.kind], `${where} ${p.id}: known kind ${p.kind}`);
    assert.ok(p.name && typeof p.name === 'string', `${where} ${p.id}: has a name`);
    assert.ok(p.desc && p.desc.length > 8 && !p.desc.includes('\n'), `${where} ${p.id}: one-line description`);
    for (const f of p.fn || []) assert.ok(FN_KINDS[f.k] && f.t, `${where} ${p.id}: known function badge ${f.k}`);
  }
}

function checkDrawing(d, po, where) {
  assert.ok(d && Array.isArray(d.items) && d.items.length, `${where}: has a drawing`);
  assert.ok(d.box.every(Number.isFinite) && d.box[2] > 0 && d.box[3] > 0, `${where}: finite view box`);
  for (const it of d.items) {
    for (const [k, v] of Object.entries(it)) if (typeof v === 'number') assert.ok(Number.isFinite(v), `${where}: ${it.t}.${k} is a number`);
  }
  const drawn = new Set(d.items.filter(i => i.t === 'pin').map(i => i.id));
  const missing = po.pins.filter(p => !drawn.has(p.id)).map(p => p.id);
  assert.deepEqual(missing, [], `${where}: every pin is drawn`);
  const known = new Set(po.pins.map(p => p.id));
  for (const it of d.items) if (it.t === 'pin' || it.t === 'tag') assert.ok(known.has(it.id), `${where}: ${it.t} ${it.id} is a real pin`);
}

test('every Electronics Lab part has a pinout whose pins match the part', () => {
  for (const [type, def] of Object.entries(PARTS)) {
    const po = pinoutForPart(type);
    assert.ok(po, `${type}: pinout`);
    const c = comp(type), want = def.fp ? def.fp.length : def.pinNamesOf(c).length;
    assert.equal(po.pins.length, want, `${type}: pin count`);
    assert.equal(po.pins.length, def.pinNamesOf(c).length || want, `${type}: matches pinNamesOf`);
    assert.deepEqual(po.pins.map(p => p.index).sort((a, b) => a - b), [...Array(want).keys()], `${type}: every lab pin is mapped once`);
    if (def.chip) po.pins.forEach(p => assert.equal(p.index, p.n - 1, `${type}: chip pin ${p.n} is lab pin ${p.n}`));
    checkPins(po, type);
  }
});

test('every sandbox variant (models, colours, values) has a pinout', () => {
  for (const [type, props] of SANDBOX) {
    const po = pinoutForPart(type, props);
    assert.equal(po.pins.length, PARTS[type].pinNamesOf(comp(type, props)).length || po.pins.length, `${type} ${JSON.stringify(props)}`);
    checkPins(po, `${type} ${JSON.stringify(props)}`);
    const words = po.title.toLowerCase().split(/\s+/);
    assert.equal(new Set(words).size, words.length, `${type} ${JSON.stringify(props)}: “${po.title}” repeats a word`);
  }
  assert.equal(pinoutForPart('diode', { model: 'Zener 5.1V' }).title, 'Zener diode 5.1V');
});

test('every Robotics Lab module has a pinout matching the manifest', () => {
  for (const m of MODULES) {
    const po = pinoutForModule(m.type);
    assert.ok(po, `${m.type}: pinout`);
    assert.equal(po.pins.length, m.pins.length, `${m.type}: pin count`);
    assert.deepEqual(new Set(po.pins.map(p => p.id)), new Set(m.pins.map(p => p.id)), `${m.type}: same pin ids`);
    checkPins(po, m.type);
  }
});

test('LM393 pinout: pin 1 = OUT1 … pin 8 = VCC', () => {
  const po = pinoutForPart('lm393');
  assert.deepEqual(names(po), ['OUT1', 'IN1-', 'IN1+', 'GND', 'IN2+', 'IN2-', 'OUT2', 'VCC']);
  assert.equal(po.package, 'dip8');
  assert.equal(byN(po, 1).kind, 'output');
  assert.equal(byN(po, 8).kind, 'power');
  assert.match(byN(po, 1).desc, /open.collector/i);
});

test('NE555 pin 3 is the output', () => {
  const po = pinoutForPart('ne555');
  assert.equal(byN(po, 3).name, 'OUT');
  assert.deepEqual(names(po), ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THR', 'DIS', 'VCC']);
});

test('transistor leg order per model, flat face towards you', () => {
  assert.deepEqual(names(pinoutForPart('nmos', { model: '2N7000' })), ['S', 'G', 'D']);
  assert.deepEqual(names(pinoutForPart('npn', { model: '2N3904' })), ['E', 'B', 'C']);
  assert.deepEqual(names(pinoutForPart('pnp', { model: '2N3906' })), ['E', 'B', 'C']);
  const irf = pinoutForPart('pmos', { model: 'IRF4905' });
  assert.deepEqual(names(irf), ['G', 'D', 'S']);
  assert.equal(irf.package, 'to220');
  assert.equal(pinoutForPart('nmos', { model: '2N7000' }).package, 'to92');
});

test('74HC gates sit on their datasheet pins', () => {
  const gates = t => pinoutForPart(t).gates.map(g => [g.ins, g.out]);
  const quad = [[[1, 2], 3], [[4, 5], 6], [[9, 10], 8], [[12, 13], 11]];
  for (const t of ['hc00', 'hc08', 'hc32', 'hc86']) assert.deepEqual(gates(t), quad, t);
  assert.deepEqual(gates('hc02'), [[[2, 3], 1], [[5, 6], 4], [[8, 9], 10], [[11, 12], 13]]);
  assert.deepEqual(gates('hc04'), [[[1], 2], [[3], 4], [[5], 6], [[9], 8], [[11], 10], [[13], 12]]);
  for (const t of ['hc00', 'hc02', 'hc04', 'hc08', 'hc32', 'hc86']) {
    const po = pinoutForPart(t);
    assert.equal(byN(po, 7).name, 'GND', t);
    assert.equal(byN(po, 14).name, 'VCC', t);
  }
});

test('7-segment display: segments a–g and dp on the usual common-cathode pins', () => {
  const po = pinoutForPart('sevenseg'), at = { a: 7, b: 6, c: 4, d: 2, e: 1, f: 9, g: 10, dp: 5 };
  for (const [seg, n] of Object.entries(at)) assert.equal(byN(po, n).name, seg, `segment ${seg}`);
  assert.equal(byN(po, 3).kind, 'ground');
  assert.equal(byN(po, 8).kind, 'ground');
});

test('CD4017 and relay pin maps', () => {
  const cd = pinoutForPart('cd4017');
  assert.equal(byN(cd, 3).name, 'Q0');
  assert.equal(byN(cd, 14).name, 'CLK');
  assert.equal(byN(cd, 15).name, 'RST');
  assert.equal(byN(cd, 16).name, 'VDD');
  assert.deepEqual(pinoutForPart('relay').pins.map(p => p.id), ['COIL1', 'NC', 'COIL2', 'COM', 'NO']);
});

test('new parts on their datasheet pins: 74HC595, L293D, ULN2003, LM317, BC547', () => {
  const hc = pinoutForPart('hc595');
  assert.deepEqual(names(hc), ['QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', 'GND', 'QH′', 'SRCLR', 'SRCLK', 'RCLK', 'OE', 'SER', 'QA', 'VCC']);
  assert.equal(hc.package, 'dip16');
  for (const n of [10, 13]) assert.match(byN(hc, n).desc, /LOW|low/, `74HC595 pin ${n} is active LOW`);
  const l2 = pinoutForPart('l293d');
  assert.deepEqual([1, 2, 3, 8, 9, 16].map(n => byN(l2, n).name), ['1,2EN', '1A', '1Y', 'VCC2', '3,4EN', 'VCC1']);
  assert.deepEqual([4, 5, 12, 13].map(n => byN(l2, n).kind), ['ground', 'ground', 'ground', 'ground']);
  const ul = pinoutForPart('uln2003');
  assert.deepEqual([1, 7, 8, 9, 10, 16].map(n => byN(ul, n).name), ['1B', '7B', 'E', 'COM', '7C', '1C']);
  const lm = pinoutForPart('lm317');
  assert.deepEqual(names(lm), ['ADJ', 'OUT', 'IN']);
  assert.equal(lm.package, 'to220');
  assert.deepEqual(names(pinoutForPart('npn', { model: 'BC547' })), ['C', 'B', 'E']);
  // and each sits on the matching leg of the part on the board
  for (const [t, props] of [['hc595'], ['l293d'], ['uln2003'], ['lm317'], ['npn', { model: 'BC547' }]]) {
    assert.deepEqual(pinoutForPart(t, props).pins.map(p => p.name), PARTS[t].pinNamesOf(comp(t, props)), t);
  }
});

test('Arduino Uno: top header from SCL down to D0, PWM pins marked', () => {
  const po = pinoutForModule('uno');
  const top = po.headers.find(h => h.side === 'top').pins.map(id => findPin(po, id).name);
  assert.deepEqual(top, ['SCL', 'SDA', 'AREF', 'GND', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0']);
  assert.deepEqual(po.pins.slice(0, 18).map(p => p.name), top, 'pins numbered along the header');
  const pwm = po.pins.filter(p => p.fn.some(f => f.k === 'pwm')).map(p => p.id).sort();
  assert.deepEqual(pwm, ['D10', 'D11', 'D3', 'D5', 'D6', 'D9']);
});

test('board badges: ESP32 input-only and strapping pins, Pico physical numbering', () => {
  const esp = pinoutForModule('esp32');
  for (const id of ['GPIO34', 'GPIO35', 'GPIO36', 'GPIO39']) assert.ok(findPin(esp, id).fn.some(f => f.k === 'inonly'), id);
  for (const id of ['GPIO2', 'GPIO12', 'GPIO15']) assert.ok(findPin(esp, id).fn.some(f => f.k === 'boot'), id);
  const pico = pinoutForModule('pico');
  assert.deepEqual(pico.pins.map(p => p.n), [...Array(40)].map((_, i) => i + 1));
  assert.equal(byN(pico, 1).name, 'GP0');
  assert.equal(byN(pico, 40).name, 'VBUS');
});

test('kits label their connectors by the device behind them', () => {
  for (const m of MODULES.filter(m => m.kit)) {
    const po = pinoutForModule(m.type);
    for (const h of po.headers) assert.ok(h.label, `${m.type}: ${h.side} header label`);
  }
});

test('findPin, pinoutOf and kindsIn', () => {
  const po = pinoutForPart('lm393');
  assert.equal(findPin(po, 'VCC').n, 8);
  assert.equal(findPin(po, 3).name, 'IN1+');
  assert.equal(findPin(po, 'nope'), null);
  assert.equal(pinoutOf({ part: { type: 'ne555' } }).title, pinoutForPart('ne555').title);
  assert.equal(pinoutOf({ module: 'uno' }).pins.length, pinoutForModule('uno').pins.length);
  assert.equal(pinoutOf({}), null);
  assert.deepEqual(kindsIn(po), ['power', 'ground', 'input', 'output']);
});

// the L293D's supply captions sat on its VCC1/VCC2 pin tags, and its name ran into the VCC1 label inside the box
test('no two labels of a drawing overlap (captions, pin tags, pin functions), on both tabs', () => {
  const hit = (a, b) => a[0] < b[2] - 1 && b[0] < a[2] - 1 && a[1] < b[3] - 1 && b[1] < a[3] - 1;
  const clashes = [];
  for (const type of Object.keys(PARTS)) for (const [tab, draw] of [['pinout', drawPackage], ['schematic', drawSchematic]]) {
    const T = draw(pinoutForPart(type)).items.filter(i => i.t === 'text' || i.t === 'tag' || i.t === 'fn');
    for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++)
      if (hit(bounds([T[i]]), bounds([T[j]]))) clashes.push(`${type} ${tab}: “${T[i].s}” × “${T[j].s}”`);
  }
  assert.deepEqual(clashes, []);
});

test('every part is drawn with all its pins, on both tabs', () => {
  for (const type of Object.keys(PARTS)) {
    const po = pinoutForPart(type);
    checkDrawing(drawPackage(po), po, `${type} package`);
    checkDrawing(drawSchematic(po), po, `${type} schematic`);
  }
  for (const [type, props] of SANDBOX) {
    const po = pinoutForPart(type, props);
    checkDrawing(drawPackage(po), po, `${type} ${JSON.stringify(props)} package`);
    checkDrawing(drawSchematic(po), po, `${type} ${JSON.stringify(props)} schematic`);
  }
});

test('every module is drawn with all its pins, on both tabs and in compact form', () => {
  for (const m of MODULES) {
    const po = pinoutForModule(m.type);
    checkDrawing(drawPackage(po), po, `${m.type} package`);
    checkDrawing(drawExtras(drawPackage(po), po), po, `${m.type} package with its artwork`);
    checkDrawing(drawPackage(po, { compact: true }), po, `${m.type} compact`);
    checkDrawing(drawSchematic(po), po, `${m.type} schematic`);
  }
});

test('chip schematics show every pin number', () => {
  for (const [type, def] of Object.entries(PARTS)) {
    if (!def.chip) continue;
    const po = pinoutForPart(type), d = drawSchematic(po);
    const texts = new Set(d.items.filter(i => i.t === 'text').map(i => i.s));
    for (const p of po.pins) assert.ok(texts.has(String(p.n)), `${type}: pin ${p.n} numbered on the schematic`);
  }
});

test('74HC schematics wire every gate input from its pin to the gate', () => {
  for (const t of ['hc00', 'hc02', 'hc04', 'hc08', 'hc32', 'hc86']) {
    const po = pinoutForPart(t), d = drawSchematic(po);
    const pinY = n => d.items.find(i => i.t === 'pin' && i.id === byN(po, n).id).y;
    for (const g of po.gates) for (const n of g.ins) {
      const y = pinY(n);
      assert.ok(d.items.some(i => i.t === 'line' && i.y1 === y && i.y2 === y && i.x1 !== i.x2 && (i.x1 === 0 || i.x1 === 240) && Math.abs(i.x2 - i.x1) >= 20), `${t}: input pin ${n} reaches gate ${g.g}`);
    }
  }
});

test('DIP drawings put pin 1 at the top left and count anticlockwise', () => {
  for (const type of ['lm393', 'ne555', 'hc00', 'cd4017']) {
    const po = pinoutForPart(type), d = drawPackage(po), n = po.pins.length;
    const at = id => d.items.find(i => i.t === 'pin' && i.id === id);
    const p1 = at(byN(po, 1).id), pHalf = at(byN(po, n / 2).id), pHalf1 = at(byN(po, n / 2 + 1).id), pLast = at(byN(po, n).id);
    assert.ok(p1.x < pLast.x && Math.abs(p1.y - pLast.y) < 1e-9, `${type}: pin 1 faces pin ${n}`);
    assert.ok(pHalf.y > p1.y && Math.abs(pHalf.y - pHalf1.y) < 1e-9, `${type}: pins ${n / 2} and ${n / 2 + 1} at the bottom`);
  }
});

test('the data and drawing modules stay free of React, three.js and the DOM', () => {
  for (const f of ['data.js', 'kinds.js', 'partdata.js', 'moddata.js', 'draw.js', 'packages.js', 'symbols.js']) {
    const src = readFileSync(new URL(`../src/shared/pinout/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /from ['"](react|react-dom|three)['"/]/, f);
    assert.doesNotMatch(src, /\b(document|window)\./, f);
  }
});

test('Pico W: the Pico\'s board drawing and pins, plus the radio, its antenna and the debug header', () => {
  const pico = pinoutForModule('pico'), w = pinoutForModule('picow');
  assert.equal(w.type, 'picow');
  assert.equal(w.title, MODULES.find(m => m.type === 'picow').name);
  assert.equal(w.package, 'board');
  assert.deepEqual(w.pins.map(p => [p.n, p.id, p.name, p.kind, p.desc]), pico.pins.map(p => [p.n, p.id, p.name, p.kind, p.desc]));
  assert.deepEqual(w.headers, pico.headers);
  assert.match(w.subtitle, /CYW43439/);
  assert.ok(w.notes.some(n => /LED_BUILTIN/.test(n) && /Wi.Fi chip/.test(n)), 'LED note');
  assert.ok(w.notes.some(n => /2\.4 GHz/.test(n)), '2.4 GHz note');
  assert.ok(!w.notes.some(n => /GP25/.test(n) && /LED/.test(n) && !/Wi.Fi/.test(n)), 'no Pico-only LED note');
  // the artwork sits right after the board outline, inside it, and leaves the Pico's own drawing untouched
  const base = drawPackage(w), d = drawExtras(base, w), pcb = d.items.find(i => i.c === 'pcb');
  const added = d.items.filter(i => !base.items.includes(i));
  assert.ok(added.some(i => i.t === 'rect' && i.c === 'can') && added.some(i => i.t === 'path' && i.c === 'trace'), 'can and antenna');
  assert.equal(added.filter(i => i.t === 'circle' && i.c === 'hole').length, 3, 'three debug holes');
  assert.ok(added.some(i => i.t === 'text' && i.s === 'SWDIO') && added.some(i => i.t === 'text' && i.s === 'SWCLK'));
  for (const i of added.filter(i => i.t === 'rect')) assert.ok(i.x >= pcb.x && i.y >= pcb.y && i.x + i.w <= pcb.x + pcb.w && i.y + i.h <= pcb.y + pcb.h, 'inside the board');
  assert.ok(d.items.indexOf(added[0]) === d.items.indexOf(pcb) + 1, 'drawn under the pins');
  assert.deepEqual(d.box, base.box);
  assert.equal(drawExtras(drawPackage(pico), pico).items.length, drawPackage(pico).items.length, 'the plain Pico has no extras');
  const uno = drawPackage(pinoutForModule('uno'));
  assert.equal(drawExtras(uno, pinoutForModule('uno')), uno, 'other drawings come back as they are');
  assert.equal(drawExtras(null, w), null);
});

test('HC-06 and HM-10: every pin explained, the 3.3 V RXD warning, serial badges and the right phone notes', () => {
  for (const type of ['hc06', 'hm10']) {
    const po = pinoutForModule(type);
    for (const p of po.pins) assert.doesNotMatch(p.desc, /^(Serial line|Power input: see|Input: driven|Output: read it)/, `${type} ${p.id}: specific description`);
    const rxd = findPin(po, 'RXD'), txd = findPin(po, 'TXD');
    assert.match(rxd.desc, /3\.3 V/); assert.match(rxd.desc, /divider/);
    assert.match(txd.desc, /RX/);
    assert.deepEqual(rxd.fn.map(f => f.k), ['uart']); assert.deepEqual(txd.fn.map(f => f.k), ['uart']);
    assert.match(po.notes[0], /RXD takes 3\.3 V/);
    assert.ok(po.notes.some(n => /SoftwareSerial/.test(n)));
    assert.equal(po.package, 'module');
    // the artwork names the board and carries the level marking; the generic centred title is gone
    const d = drawExtras(drawPackage(po), po), texts = d.items.filter(i => i.t === 'text').map(i => i.s);
    assert.ok(texts.includes(type === 'hc06' ? 'HC-06' : 'HM-10') && texts.includes('LEVEL 3.3V'));
    assert.ok(!d.items.some(i => i.t === 'text' && i.c === 'silk' && /Bluetooth|BLE module/.test(i.s)));
  }
  const hc06 = pinoutForModule('hc06'), hm10 = pinoutForModule('hm10');
  assert.ok(hc06.notes.some(n => /iPhone/.test(n) && /cannot/.test(n)), 'HC-06: not for iPhones');
  assert.ok(hc06.notes.some(n => /1234/.test(n)), 'HC-06: PIN');
  assert.ok(hm10.notes.some(n => /FFE0/.test(n) && /FFE1/.test(n) && /iPhone/.test(n)), 'HM-10: service and iPhone');
  assert.match(findPin(hm10, 'BRK').desc, /LOW/);
  assert.match(findPin(hm10, 'STATE').desc, /connected/);
});
