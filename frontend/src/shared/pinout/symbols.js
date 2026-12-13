// Schematic tab drawings: the standard symbol of every part, the functional diagram of each chip wired to its real
// pin numbers, and a block symbol (pins grouped by function) for the Robotics Lab modules.
// drawSchematic(po) → { items, box } (see draw.js). Pure: no DOM, no React.
import { canvas, tagWidth } from './draw.js';
import { drawBreadboard } from './packages.js';

const pinOf = (po, id) => po.pins.find(p => p.id === id);
const byN = (po, n) => po.pins.find(p => p.n === n);

// a terminal: dot + label chip on the outer side (+ the pin number when it means something)
function term(c, po, id, x, y, side, num = false) {
  const p = pinOf(po, id);
  c.pin(id, x, y, { shape: 'circle', w: 9 });
  if (side === 'left') c.tag(id, x - 9, y, p.name, 'end');
  else if (side === 'right') c.tag(id, x + 9, y, p.name, 'start');
  else c.tag(id, x, y + (side === 'top' ? -17 : 17), p.name);
  if (num) {
    if (side === 'left' || side === 'right') c.text(x + (side === 'left' ? 16 : -16), y - 9, p.n, { c: 'snum', fs: 10 });
    else c.text(x + 10, y + (side === 'top' ? 16 : -16), p.n, { c: 'snum', fs: 10, a: 'start' });
  }
}
const wire = (c, pts) => c.path('M' + pts.map(p => p.join(',')).join(' L'), 'sl');
const node = (c, x, y) => c.circle(x, y, 3.2, 'snode');
const note = (c, x, y, s, a = 'middle') => c.text(x, y, s, { c: 'scap', fs: 10, a, mono: false });
function ground(c, x, y) {
  c.line(x, y, x, y + 8, 'sl');
  c.line(x - 10, y + 8, x + 10, y + 8, 'sl');
  c.line(x - 6, y + 12, x + 6, y + 12, 'sl');
  c.line(x - 2, y + 16, x + 2, y + 16, 'sl');
}
// filled arrow head at (x, y) pointing at angle a (radians)
function arrow(c, x, y, a, s = 7) {
  const p = (r, t) => [x + Math.cos(a + t) * r, y + Math.sin(a + t) * r];
  const [l, r] = [p(s, Math.PI - 0.42), p(s, Math.PI + 0.42)];
  c.path(`M${x},${y} L${l[0]},${l[1]} L${r[0]},${r[1]} Z`, 'sf');
}
// local frame: u along the direction, v across it
const FRAME = { right: (x, y, u, v) => [x + u, y + v], left: (x, y, u, v) => [x - u, y - v], down: (x, y, u, v) => [x - v, y + u], up: (x, y, u, v) => [x + v, y - u] };
// diode centred at (x, y), conducting towards dir; kind: diode | zener | schottky | led
function diodeAt(c, x, y, dir = 'right', kind = 'diode', o = {}) {
  const P = (u, v) => FRAME[dir](x, y, u, v).join(',');
  c.path(`M${P(-11, -11)} L${P(-11, 11)} L${P(11, 0)} Z`, o.ext ? 'extf' : 'sf', o.fill ? { fill: o.fill } : undefined);
  const bar = { diode: `M${P(11, -11)} L${P(11, 11)}`, zener: `M${P(6, -14)} L${P(11, -11)} L${P(11, 11)} L${P(16, 14)}`,
    schottky: `M${P(6, -7)} L${P(6, -11)} L${P(11, -11)} L${P(11, 11)} L${P(16, 11)} L${P(16, 7)}`, led: `M${P(11, -11)} L${P(11, 11)}` }[kind];
  c.path(bar, o.ext ? 'ext' : 'sl');
  c.frame(x - 16, y - 16, x + 16, y + 16);
  if (kind === 'led') for (const k of [0, 9]) {
    const [x0, y0] = FRAME[dir](x, y, 2 + k, -14), [x1, y1] = FRAME[dir](x, y, 12 + k, -26);
    c.line(x0, y0, x1, y1, 'sl');
    arrow(c, x1, y1, Math.atan2(y1 - y0, x1 - x0), 6);
  }
}
function zigzag(c, x0, y, x1, vertical = false, cls = 'sl') {
  const n = 6, step = (x1 - x0) / n, pts = [[x0, y]];
  for (let i = 0; i < n; i++) pts.push([x0 + step * (i + 0.5), y + (i % 2 ? 8 : -8)]);
  pts.push([x1, y]);
  const d = 'M' + pts.map(([a, b]) => (vertical ? `${y + (b - y)},${a}` : `${a},${b}`)).join(' L');
  c.path(d, cls);
  if (vertical) c.frame(y - 9, x0, y + 9, x1); else c.frame(x0, y - 9, x1, y + 9);
}
// NPN/PNP at (cx, cy): base on the left, collector up and emitter down (flip swaps them). Returns the lead ends.
function bjt(c, cx, cy, { pnp = false, flip = false } = {}) {
  const s = flip ? -1 : 1;
  c.circle(cx, cy, 19, 'sbody');
  c.line(cx - 8, cy - 12, cx - 8, cy + 12, 'slw');
  c.line(cx - 26, cy, cx - 8, cy, 'sl');
  const up = pnp ? s : -s; // the collector side
  c.path(`M${cx - 8},${cy + up * 5} L${cx + 9},${cy + up * 15} V${cy + up * 27}`, 'sl');
  c.path(`M${cx - 8},${cy - up * 5} L${cx + 9},${cy - up * 15} V${cy - up * 27}`, 'sl');
  const a = Math.atan2(-up * 10, 17);
  if (pnp) arrow(c, cx - 6, cy - up * 6, a + Math.PI);
  else arrow(c, cx + 7, cy - up * 14, a);
  c.frame(cx - 26, cy - 27, cx + 19, cy + 27);
  return { b: [cx - 26, cy], c: [cx + 9, cy + up * 27], e: [cx + 9, cy - up * 27] };
}

// ---------- two-terminal parts ----------
function twoTerm(po, body, o = {}) {
  const c = canvas(), [a, b] = po.pins;
  c.line(0, 0, o.x0 ?? 70, 0, 'sl');
  c.line(o.x1 ?? 130, 0, 200, 0, 'sl');
  body(c);
  term(c, po, a.id, 0, 0, 'left');
  term(c, po, b.id, 200, 0, 'right');
  return c;
}
const SYM = {
  wire: po => twoTerm(po, c => c.line(70, 0, 130, 0, 'sl')),
  testpoint: po => {
    const c = canvas(), p = po.pins[0];
    c.circle(100, 0, 9, 'sl');
    c.line(100, 9, 100, 50, 'sl');
    term(c, po, p.id, 100, 50, 'bottom');
    note(c, 100, -24, 'test point');
    return c;
  },
  resistor: po => twoTerm(po, c => zigzag(c, 70, 0, 130)),
  ldr: po => twoTerm(po, c => {
    zigzag(c, 70, 0, 130);
    for (const x of [74, 98]) { c.line(x, -40, x + 14, -18, 'sl'); arrow(c, x + 14, -18, Math.atan2(22, 14)); }
  }),
  ntc: po => twoTerm(po, c => {
    zigzag(c, 70, 0, 130);
    c.path('M76,22 L124,-22 H138', 'sl');
    c.text(144, -24, '−t°', { c: 'stx', fs: 11, a: 'start', mono: false });
  }),
  cap: po => twoTerm(po, c => { c.line(95, -16, 95, 16, 'slw'); c.line(105, -16, 105, 16, 'slw'); }, { x0: 95, x1: 105 }),
  elcap: po => twoTerm(po, c => {
    c.line(95, -16, 95, 16, 'slw');
    c.path('M111,-16 Q101,0 111,16', 'slw');
    c.frame(95, -16, 111, 16);
    c.text(84, -16, '+', { c: 'stx', fs: 13 });
  }, { x0: 95, x1: 105 }),
  inductor: po => twoTerm(po, c => { c.path('M70,0 A7.5,7.5 0 0 1 85,0 A7.5,7.5 0 0 1 100,0 A7.5,7.5 0 0 1 115,0 A7.5,7.5 0 0 1 130,0', 'sl'); c.frame(70, -8, 130, 0); }),
  diode: po => twoTerm(po, c => diodeAt(c, 100, 0, 'right'), { x0: 89, x1: 111 }),
  zener: po => twoTerm(po, c => diodeAt(c, 100, 0, 'right', 'zener'), { x0: 89, x1: 111 }),
  schottky: po => twoTerm(po, c => diodeAt(c, 100, 0, 'right', 'schottky'), { x0: 89, x1: 111 }),
  led: po => twoTerm(po, c => diodeAt(c, 100, 0, 'right', 'led', { fill: po.draw.glow }), { x0: 89, x1: 111 }),
  lamp: po => twoTerm(po, c => { c.circle(100, 0, 20, 'sbody'); c.line(86, -14, 114, 14, 'sl'); c.line(86, 14, 114, -14, 'sl'); }, { x0: 80, x1: 120 }),
  motor: po => twoTerm(po, c => { c.circle(100, 0, 22, 'sbody'); c.text(100, 1, 'M', { c: 'stxb', fs: 16, mono: false }); c.text(70, -14, '+', { c: 'stx', fs: 12 }); }, { x0: 78, x1: 122 }),
  buzzer: po => twoTerm(po, c => {
    c.path('M76,0 A24,24 0 0 1 124,0 Z', 'sbody');
    c.frame(76, -24, 124, 0);
    c.text(66, -12, '+', { c: 'stx', fs: 12 });
  }, { x0: 76, x1: 124 }),
  piezo: po => twoTerm(po, c => {
    c.line(88, -16, 88, 16, 'slw'); c.line(112, -16, 112, 16, 'slw');
    c.rect(93, -11, 14, 22, 'sbody');
  }, { x0: 88, x1: 112 }),
  speaker: po => {
    const c = canvas(), [a, b] = po.pins;
    c.rect(88, -20, 16, 40, 'sbody');
    c.path('M104,-20 L130,-42 V42 L104,20', 'sbody');
    c.frame(88, -42, 130, 42);
    wire(c, [[0, -30], [60, -30], [60, -10], [88, -10]]);
    wire(c, [[0, 30], [60, 30], [60, 10], [88, 10]]);
    c.text(74, -20, '+', { c: 'stx', fs: 12 });
    term(c, po, a.id, 0, -30, 'left');
    term(c, po, b.id, 0, 30, 'left');
    return c;
  },
  battery: po => {
    const n = Math.min(po.draw.look === 'nine' ? 3 : po.draw.cells, 4), c = canvas(), [a, b] = po.pins, w = n * 20, x0 = 100 - w / 2;
    c.line(0, 0, x0, 0, 'sl');
    c.line(x0 + w - 12, 0, 200, 0, 'sl');
    for (let i = 0; i < n; i++) {
      const x = x0 + i * 20;
      c.line(x, -18, x, 18, 'slw');
      c.line(x + 8, -9, x + 8, 9, 'slthick');
      if (i < n - 1) c.line(x + 8, 0, x + 20, 0, 'sl');
    }
    c.text(x0 - 10, -18, '+', { c: 'stx', fs: 13 });
    note(c, 100, 34, `${po.draw.V} V`);
    term(c, po, a.id, 0, 0, 'left');
    term(c, po, b.id, 200, 0, 'right');
    return c;
  },
  psu: po => twoTerm(po, c => {
    c.circle(100, 0, 24, 'sbody');
    c.text(90, 0, '+', { c: 'stx', fs: 13 });
    c.text(111, 0, '−', { c: 'stx', fs: 13 });
    note(c, 100, 40, `${(+po.draw.V).toFixed(1)} V, ≤ ${(+po.draw.I).toFixed(2)} A`);
  }, { x0: 76, x1: 124 }),

  // ---------- three-terminal parts ----------
  pot: po => {
    const c = canvas(), [p1, w, p3] = po.pins;
    c.line(0, 0, 70, 0, 'sl'); c.line(130, 0, 200, 0, 'sl');
    zigzag(c, 70, 0, 130);
    c.line(100, 60, 100, 14, 'sl');
    arrow(c, 100, 11, -Math.PI / 2);
    term(c, po, p1.id, 0, 0, 'left', true);
    term(c, po, w.id, 100, 60, 'bottom', true);
    term(c, po, p3.id, 200, 0, 'right', true);
    return c;
  },
  npn: po => transistor(po, false),
  pnp: po => transistor(po, true),
  nmos: po => mosfet(po, true),
  pmos: po => mosfet(po, false),
  reg: po => {
    const c = canvas();
    c.rect(66, -32, 68, 56, 'sbody', { rx: 3 });
    c.text(100, -16, '7805', { c: 'stxb', fs: 12 });
    c.text(72, 4, 'IN', { c: 'stx', fs: 10, a: 'start' });
    c.text(128, 4, 'OUT', { c: 'stx', fs: 10, a: 'end' });
    c.text(100, 18, 'GND', { c: 'stx', fs: 10 });
    c.line(0, 4, 66, 4, 'sl'); c.line(134, 4, 200, 4, 'sl'); c.line(100, 24, 100, 70, 'sl');
    term(c, po, 'IN', 0, 4, 'left', true);
    term(c, po, 'OUT', 200, 4, 'right', true);
    term(c, po, 'GND', 100, 70, 'bottom', true);
    note(c, 100, -48, '+5 V linear regulator');
    return c;
  },
  button: po => {
    const c = canvas();
    wire(c, [[0, -34], [40, -34], [40, 34], [0, 34]]);
    wire(c, [[200, -34], [160, -34], [160, 34], [200, 34]]);
    node(c, 40, 0); node(c, 160, 0);
    c.line(40, 0, 76, 0, 'sl'); c.line(124, 0, 160, 0, 'sl');
    c.circle(80, 0, 4, 'shole'); c.circle(120, 0, 4, 'shole');
    c.line(72, -14, 128, -14, 'slw');
    c.line(100, -14, 100, -32, 'sl'); c.line(90, -32, 110, -32, 'slw');
    for (const [id, x, y, side] of [['1', 0, -34, 'left'], ['1′', 0, 34, 'left'], ['2', 200, -34, 'right'], ['2′', 200, 34, 'right']]) term(c, po, id, x, y, side);
    note(c, 100, 56, 'pressing joins 1 to 2');
    return c;
  },
  slide: po => {
    const c = canvas();
    c.line(0, 0, 70, 0, 'sl');
    c.circle(74, 0, 4, 'shole');
    c.line(77, -2, 128, -22, 'slw');
    c.circle(132, -24, 4, 'shole'); c.circle(132, 24, 4, 'shole');
    wire(c, [[136, -24], [200, -24]]); wire(c, [[136, 24], [200, 24]]);
    term(c, po, 'COM', 0, 0, 'left', true);
    term(c, po, 'A', 200, -24, 'right', true);
    term(c, po, 'B', 200, 24, 'right', true);
    return c;
  },
  relay: po => {
    const c = canvas();
    c.rect(46, -28, 28, 56, 'sbody');
    c.line(46, 28, 74, -28, 'sl');
    wire(c, [[60, -90], [60, -28]]); wire(c, [[60, 28], [60, 90]]);
    // the contacts, drawn at rest: COM on NC
    wire(c, [[170, 90], [170, 26]]);
    c.circle(170, 22, 4, 'shole');
    c.line(168, 18, 151, -22, 'slw');
    c.circle(150, -28, 4, 'shole'); c.circle(190, -28, 4, 'shole');
    wire(c, [[150, -32], [150, -90]]); wire(c, [[190, -32], [190, -90]]);
    c.line(74, 0, 159, 0, 'mech');
    // the flyback diode the circuit needs (dashed: you add it)
    wire(c, [[60, -60], [14, -60], [14, -14]]); wire(c, [[14, 14], [14, 60], [60, 60]]);
    diodeAt(c, 14, 0, 'up', 'diode', { ext: true });
    note(c, 10, 76, 'add a flyback diode', 'end');
    term(c, po, 'COIL1', 60, -90, 'top', true);
    term(c, po, 'COIL2', 60, 90, 'bottom', true);
    term(c, po, 'NC', 150, -90, 'top', true);
    term(c, po, 'NO', 190, -90, 'top', true);
    term(c, po, 'COM', 170, 90, 'bottom', true);
    return c;
  },
  rgbled: po => {
    const c = canvas(), cols = { R: '#ff4a3a', G: '#3ddc84', B: '#4f8dff' };
    ['R', 'G', 'B'].forEach((id, i) => {
      const y = -50 + i * 50;
      c.line(0, y, 89, y, 'sl'); c.line(111, y, 150, y, 'sl');
      diodeAt(c, 100, y, 'right', 'led', { fill: cols[id] });
      term(c, po, id, 0, y, 'left', true);
    });
    wire(c, [[150, -50], [150, 50]]);
    node(c, 150, 0);
    wire(c, [[150, 0], [200, 0]]);
    term(c, po, 'K', 200, 0, 'right', true);
    return c;
  },
  sevenseg: po => {
    const c = canvas(), segs = po.draw.segs, keys = Object.keys(segs);
    keys.forEach((k, i) => {
      const x = i * 44, id = segs[k];
      c.line(x, 0, x, 39, 'sl'); c.line(x, 61, x, 90, 'sl');
      diodeAt(c, x, 50, 'down', 'led', { fill: '#ff4a3a' });
      term(c, po, id, x, 0, 'top', true);
    });
    wire(c, [[0, 90], [(keys.length - 1) * 44, 90]]);
    for (const [id, x] of [['CC3', 88], ['CC8', 220]]) { node(c, x, 90); c.line(x, 90, x, 130, 'sl'); term(c, po, id, x, 130, 'bottom', true); }
    // the digit, for reference
    const ox = 350, S = { a: 'M0,0 H34', b: 'M38,4 V34', c: 'M38,42 V72', d: 'M0,76 H34', e: 'M-4,42 V72', f: 'M-4,4 V34', g: 'M0,38 H34' };
    for (const [k, d] of Object.entries(S)) c.path(d.replace(/M(-?\d+),(\d+)/, (m, x, y) => `M${ox + +x},${+y + 4}`).replace(/H(\d+)/, (m, x) => `H${ox + +x}`), 'seg');
    const L = { a: [17, -6], b: [50, 22], c: [50, 60], d: [17, 92], e: [-16, 60], f: [-16, 22], g: [17, 32] };
    for (const [k, [x, y]] of Object.entries(L)) c.text(ox + x, y, k, { c: 'stx', fs: 10 });
    c.circle(ox + 46, 80, 3, 'segdot');
    c.text(ox + 56, 92, 'dp', { c: 'stx', fs: 9 });
    c.frame(ox - 6, 0, ox + 44, 84);
    return c;
  },

  // ---------- chips: functional diagrams on the real pin numbers ----------
  lm393: po => dualAmp(po, true),
  lm358: po => dualAmp(po, false),
  ne555,
  cd4017,
  gates,
  lm317,
  hc595,
  l293d,
  uln2003,
  block,
  breadboard: po => {
    const c = drawBreadboard(po, true);
    note(c, 224, -14, 'Lines show the holes joined inside the board: a–e and f–j of each column, and each rail along its length.');
    return c;
  },
};

function transistor(po, pnp) {
  const c = canvas(), t = bjt(c, 100, 0, { pnp });
  wire(c, [[30, 0], t.b]);
  wire(c, [t.c, [t.c[0], pnp ? 60 : -60]]);
  wire(c, [t.e, [t.e[0], pnp ? -60 : 60]]);
  term(c, po, 'B', 30, 0, 'left', true);
  term(c, po, 'C', t.c[0], pnp ? 60 : -60, pnp ? 'bottom' : 'top', true);
  term(c, po, 'E', t.e[0], pnp ? -60 : 60, pnp ? 'top' : 'bottom', true);
  note(c, 150, 0, pnp ? 'PNP' : 'NPN', 'start');
  return c;
}
// enhancement MOSFET with its body diode. N: drain up, source down; P: source up, drain down.
function mosfet(po, n) {
  const c = canvas(), top = n ? 'D' : 'S', bot = n ? 'S' : 'D';
  c.line(70, -18, 70, 18, 'slw');                        // gate plate
  for (const [a, b] of [[-22, -10], [-6, 6], [10, 22]]) c.line(80, a, 80, b, 'slw'); // broken channel = enhancement
  wire(c, [[80, -16], [110, -16], [110, -60]]);
  wire(c, [[80, 16], [110, 16], [110, 60]]);
  wire(c, [[80, 0], [110, 0], [110, 16]]);
  arrow(c, n ? 82 : 108, 0, n ? Math.PI : 0);            // N: arrow points into the channel
  node(c, 110, 16);
  wire(c, [[110, -40], [140, -40], [140, -12]]);
  wire(c, [[140, 12], [140, 40], [110, 40]]);
  node(c, 110, -40); node(c, 110, 40);
  diodeAt(c, 140, 0, 'up');
  const gy = n ? 14 : -14; // the gate lead sits next to the source
  c.line(20, gy, 70, gy, 'sl');
  term(c, po, 'G', 20, gy, 'left', true);
  term(c, po, top, 110, -60, 'top', true);
  term(c, po, bot, 110, 60, 'bottom', true);
  note(c, 152, -30, 'body diode', 'start');
  note(c, 152, 30, n ? 'N-channel' : 'P-channel', 'start');
  return c;
}

// LM393 (comparators, open-collector outputs) / LM358 (op-amps): two amplifiers, pins on their real numbers
function dualAmp(po, comparator) {
  const c = canvas(), N = (n, x, y, side) => term(c, po, byN(po, n).id, x, y, side, true);
  c.rect(60, 0, 280, 260, 'icbox', { rx: 6 });
  c.text(70, 14, comparator ? 'LM393' : 'LM358', { c: 'stxb', fs: 11, a: 'start' });
  [[0, 3, 2], [120, 5, 6]].forEach(([dy, plus, minus], k) => {
    c.path(`M110,${30 + dy} L110,${110 + dy} L180,${70 + dy} Z`, 'sbody');
    c.text(120, 50 + dy, '+', { c: 'stx', fs: 13 });
    c.text(120, 90 + dy, '−', { c: 'stx', fs: 13 });
    wire(c, [[20, 50 + dy], [110, 50 + dy]]);
    wire(c, [[20, 90 + dy], [110, 90 + dy]]);
    N(plus, 20, 50 + dy, 'left');
    N(minus, 20, 90 + dy, 'left');
    if (!comparator) {
      wire(c, [[180, 70 + dy], [380, 70 + dy]]);
      N(k ? 7 : 1, 380, 70 + dy, 'right');
    }
  });
  if (comparator) {
    // each output is a bare NPN collector: it can only pull LOW
    const t1 = bjt(c, 242, 70), t2 = bjt(c, 242, 190, { flip: true });
    wire(c, [[180, 70], t1.b]); wire(c, [[180, 190], t2.b]);
    wire(c, [t1.c, [t1.c[0], 30], [380, 30]]);
    wire(c, [t2.c, [t2.c[0], 230], [380, 230]]);
    wire(c, [t1.e, [t1.e[0], 130], [380, 130]]);
    wire(c, [t2.e, [t2.e[0], 130]]);
    node(c, t1.e[0], 130);
    N(1, 380, 30, 'right'); N(7, 380, 230, 'right'); N(4, 380, 130, 'right');
    note(c, 300, 120, 'GND', 'middle');
    // the pull-up resistor the outputs need (dashed: you add it)
    c.line(380, 30, 380, -10, 'ext');
    zigzag(c, -70, 380, -10, true, 'ext');
    c.line(380, -70, 380, -82, 'ext'); c.line(370, -82, 390, -82, 'ext');
    note(c, 394, -82, '+V', 'start');
    note(c, 394, -46, 'pull-up', 'start');
    note(c, 394, -33, '(you add it)', 'start');
  } else {
    wire(c, [[200, 260], [200, 300]]);
    c.line(200, 260, 200, 236, 'sl');
    note(c, 200, 228, 'GND', 'middle');
    N(4, 200, 300, 'bottom');
  }
  wire(c, [[200, -40], [200, 0]]);
  note(c, 208, 14, comparator ? 'VCC powers both comparators' : 'VCC powers both op-amps', 'start');
  N(8, 200, -40, 'top');
  return c;
}

function ne555(po) {
  const c = canvas(), N = (n, x, y, side) => term(c, po, byN(po, n).id, x, y, side, true);
  c.rect(60, 0, 380, 300, 'icbox', { rx: 6 });
  c.text(70, 14, 'NE555', { c: 'stxb', fs: 11, a: 'start' });
  // resistor divider: 2/3 VCC and 1/3 VCC
  wire(c, [[100, -40], [100, 30]]);
  zigzag(c, 30, 100, 90, true);
  wire(c, [[100, 90], [100, 125]]);
  zigzag(c, 125, 100, 175, true);
  wire(c, [[100, 175], [100, 205]]);
  zigzag(c, 205, 100, 255, true);
  wire(c, [[100, 255], [100, 340]]);
  for (const y of [60, 150, 230]) note(c, 116, y, '5 kΩ', 'start');
  node(c, 100, 110); node(c, 100, 190);
  wire(c, [[20, 110], [190, 110]]);
  wire(c, [[100, 190], [190, 190]]);
  // comparators
  for (const [y0, top, bot] of [[50, '+', '−'], [170, '+', '−']]) {
    c.path(`M190,${y0} L190,${y0 + 80} L250,${y0 + 40} Z`, 'sbody');
    c.text(200, y0 + 20, top, { c: 'stx', fs: 13 });
    c.text(200, y0 + 60, bot, { c: 'stx', fs: 13 });
  }
  wire(c, [[165, -40], [165, 70], [190, 70]]);          // THR → upper comparator +
  wire(c, [[165, 340], [165, 230], [190, 230]]);        // TRIG → lower comparator −
  // flip-flop
  c.rect(290, 70, 60, 160, 'sbody', { rx: 3 });
  c.text(298, 90, 'R', { c: 'stx', fs: 11, a: 'start' });
  c.text(298, 210, 'S', { c: 'stx', fs: 11, a: 'start' });
  c.text(343, 150, 'Q̄', { c: 'stx', fs: 12, a: 'end' });
  c.text(320, 120, 'flip-', { c: 'scap', fs: 9.5, mono: false });
  c.text(320, 132, 'flop', { c: 'scap', fs: 9.5, mono: false });
  wire(c, [[250, 90], [290, 90]]);
  wire(c, [[250, 210], [290, 210]]);
  wire(c, [[320, -40], [320, 70]]);
  c.circle(320, 74, 4, 'shole');
  c.text(326, 56, 'reset', { c: 'scap', fs: 9.5, a: 'start', mono: false });
  // output stage (inverting buffer) and discharge transistor
  wire(c, [[350, 150], [370, 150]]);
  node(c, 362, 150);
  c.path('M370,136 L370,164 L394,150 Z', 'sbody');
  c.circle(398, 150, 4, 'shole');
  wire(c, [[402, 150], [480, 150]]);
  note(c, 384, 128, 'output stage');
  const t = bjt(c, 395, 236);
  wire(c, [[362, 150], [362, 236], t.b]);
  wire(c, [t.c, [t.c[0], 200], [480, 200]]);
  wire(c, [t.e, [t.e[0], 274]]);
  ground(c, t.e[0], 274);
  note(c, 356, 254, 'discharge', 'end');
  N(8, 100, -40, 'top'); N(6, 165, -40, 'top'); N(4, 320, -40, 'top');
  N(5, 20, 110, 'left');
  N(1, 100, 340, 'bottom'); N(2, 165, 340, 'bottom');
  N(3, 480, 150, 'right'); N(7, 480, 200, 'right');
  note(c, 152, 104, '⅔ VCC', 'end');
  note(c, 152, 184, '⅓ VCC', 'end');
  return c;
}

function cd4017(po) {
  const c = canvas(), N = (n, x, y, side) => term(c, po, byN(po, n).id, x, y, side, true);
  c.rect(60, 0, 220, 300, 'icbox', { rx: 6 });
  c.text(70, 14, 'CD4017', { c: 'stxb', fs: 11, a: 'start' });
  c.rect(90, 70, 80, 160, 'sbody', { rx: 3 });
  c.rect(196, 30, 54, 240, 'sbody', { rx: 3 });
  ['Johnson', 'counter', '(5 stages)'].forEach((s, i) => c.text(130, 180 + i * 13, s, { c: 'scap', fs: 9.5, mono: false }));
  c.text(212, 150, '1-of-10 decoder', { c: 'scap', fs: 9.5, mono: false, rot: -90 });
  for (const y of [110, 130, 150]) c.line(170, y, 196, y, 'sl');
  // inputs: the clock counts on its rising edge (the triangle), INH high freezes it, RST high goes back to Q0
  [[14, 90, 'CLK'], [13, 120, 'INH'], [15, 150, 'RST']].forEach(([n, y, nm]) => {
    wire(c, [[20, y], [90, y]]);
    N(n, 20, y, 'left');
    c.text(nm === 'CLK' ? 102 : 96, y, nm, { c: 'stx', fs: 9.5, a: 'start' });
  });
  c.path('M90,83 L97,90 L90,97', 'sl');
  // decoded outputs Q0–Q9 and carry out
  const outs = ['Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8', 'Q9', 'CO'];
  outs.forEach((id, i) => {
    const y = 42 + i * 21.6;
    wire(c, [[250, y], [320, y]]);
    term(c, po, id, 320, y, 'right', true);
    c.text(246, y, id, { c: 'stx', fs: 9, a: 'end' });
  });
  wire(c, [[170, -40], [170, 0]]); note(c, 170, 12, 'VDD');
  wire(c, [[170, 300], [170, 340]]); note(c, 170, 288, 'VSS');
  N(16, 170, -40, 'top'); N(8, 170, 340, 'bottom');
  note(c, 170, 360 + 18, 'One output HIGH at a time; each rising clock edge moves to the next.');
  return c;
}

// LM317: OUT is held 1.25 V above ADJ; the two resistors you add (dashed) set the output voltage
function lm317(po) {
  const c = canvas();
  c.rect(66, -32, 68, 56, 'sbody', { rx: 3 });
  c.text(100, -16, 'LM317', { c: 'stxb', fs: 12 });
  c.text(72, 4, 'IN', { c: 'stx', fs: 10, a: 'start' });
  c.text(128, 4, 'OUT', { c: 'stx', fs: 10, a: 'end' });
  c.text(100, 18, 'ADJ', { c: 'stx', fs: 10 });
  c.line(0, 4, 66, 4, 'sl'); c.line(134, 4, 260, 4, 'sl'); c.line(100, 24, 100, 90, 'sl');
  term(c, po, 'IN', 0, 4, 'left', true);
  term(c, po, 'OUT', 260, 4, 'right', true);
  term(c, po, 'ADJ', 100, 56, 'left', true);
  // R1 from OUT to ADJ, R2 from ADJ to ground
  node(c, 200, 4);
  c.line(200, 4, 200, 26, 'ext'); zigzag(c, 26, 200, 70, true, 'ext'); c.path('M200,70 V90 H100', 'ext');
  node(c, 100, 90);
  c.path('M100,90 V104', 'ext'); zigzag(c, 104, 100, 148, true, 'ext'); c.line(100, 148, 100, 158, 'ext');
  ground(c, 100, 158);
  note(c, 212, 48, 'R1 = 240 Ω', 'start');
  note(c, 112, 126, 'R2', 'start');
  note(c, 130, 188, 'Vout = 1.25 V × (1 + R2 / R1)');
  note(c, 100, -48, 'adjustable regulator (you add R1 and R2)');
  return c;
}

// a driver triangle pointing right, its tip at x + 48
const driver = (c, x, y, bubble = false) => {
  c.path(`M${x},${y - 16} L${x},${y + 16} L${x + 44},${y} Z`, 'sbody');
  c.frame(x, y - 16, x + 52, y + 16);
  if (bubble) c.circle(x + 48, y, 4, 'shole');
  return x + (bubble ? 52 : 44);
};

// 74HC595: shift register → latch → output buffers, on the real pins
function hc595(po) {
  const c = canvas(), N = (n, x, y, side) => term(c, po, byN(po, n).id, x, y, side, true);
  c.rect(60, 0, 250, 320, 'icbox', { rx: 6 });
  c.text(70, 14, '74HC595', { c: 'stxb', fs: 11, a: 'start' });
  c.rect(95, 30, 60, 150, 'sbody', { rx: 3 });
  c.rect(180, 30, 46, 150, 'sbody', { rx: 3 });
  c.text(125, 105, '8-bit shift register', { c: 'scap', fs: 9.5, mono: false, rot: -90 });
  c.text(203, 105, '8-bit latch', { c: 'scap', fs: 9.5, mono: false, rot: -90 });
  const outs = ['QA', 'QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH'];
  outs.forEach((id, k) => {
    const y = 40 + k * 18.5;
    c.line(155, y, 180, y, 'sl');
    c.line(226, y, 240, y, 'sl');
    c.path(`M240,${y - 6} L240,${y + 6} L254,${y} Z`, 'sbody');
    wire(c, [[254, y], [350, y]]);
    term(c, po, id, 350, y, 'right', true);
  });
  // inputs: SER, the shift clock (rising edge), clear (active LOW), the latch clock and output enable (active LOW)
  wire(c, [[20, 50], [95, 50]]); N(14, 20, 50, 'left');
  wire(c, [[20, 90], [95, 90]]); c.path('M95,83 L102,90 L95,97', 'sl'); N(11, 20, 90, 'left');
  wire(c, [[20, 130], [87, 130]]); c.circle(91, 130, 4, 'shole'); N(10, 20, 130, 'left');
  wire(c, [[20, 220], [203, 220], [203, 180]]); c.path('M196,180 L203,173 L210,180', 'sl'); N(12, 20, 220, 'left');
  wire(c, [[20, 260], [247, 260], [247, 180]]); c.circle(247, 176, 4, 'shole'); c.line(247, 172, 247, 46, 'sl'); N(13, 20, 260, 'left');
  // serial out: the shift register's last bit, before the latch
  wire(c, [[125, 180], [125, 296], [350, 296]]); N(9, 350, 296, 'right');
  wire(c, [[185, -40], [185, 0]]); note(c, 185, 12, 'VCC'); N(16, 185, -40, 'top');
  wire(c, [[275, 320], [275, 360]]); note(c, 275, 308, 'GND'); N(8, 275, 360, 'bottom');
  note(c, 185, 392, 'SRCLK shifts SER in; RCLK copies all 8 bits to the outputs at once.');
  return c;
}

// L293D: four half-H drivers; EN pins switch them in pairs; all four GND pins are one
function l293d(po) {
  const c = canvas(), N = (n, x, y, side) => term(c, po, byN(po, n).id, x, y, side, true);
  c.rect(60, 0, 240, 300, 'icbox', { rx: 6 });
  c.text(70, 290, 'L293D', { c: 'stxb', fs: 11, a: 'start' });   // the top edge has the VCC1 and VCC2 labels
  [[2, 3, 40], [7, 6, 100], [10, 11, 200], [15, 14, 260]].forEach(([a, y, yy]) => {
    wire(c, [[20, yy], [120, yy]]); N(a, 20, yy, 'left');
    const xo = driver(c, 120, yy);
    wire(c, [[xo, yy], [340, yy]]); N(y, 340, yy, 'right');
  });
  // each enable reaches the two drivers it controls
  [[1, 70, 40, 100], [9, 230, 200, 260]].forEach(([n, y, ya, yb]) => {
    wire(c, [[20, y], [142, y]]); N(n, 20, y, 'left');
    c.line(142, ya + 6, 142, yb - 6, 'sl');
    node(c, 142, y);
  });
  wire(c, [[110, -40], [110, 0]]); note(c, 110, 12, 'VCC1'); N(16, 110, -40, 'top');
  wire(c, [[240, -40], [240, 0]]); note(c, 240, 12, 'VCC2'); N(8, 240, -40, 'top');
  // beside the supply wires, under their pin tags (the pin numbers are on the right of the wires)
  note(c, 104, -18, 'logic 5 V', 'end');
  note(c, 234, -18, 'motor supply', 'end');
  wire(c, [[180, 300], [180, 320]]); node(c, 180, 320);
  wire(c, [[90, 320], [270, 320]]);
  [[4, 90], [5, 150], [12, 210], [13, 270]].forEach(([n, x]) => { c.line(x, 320, x, 350, 'sl'); N(n, x, 350, 'bottom'); });
  note(c, 180, 150, 'outputs clamped to VCC2 and GND inside');
  return c;
}

// ULN2003: seven inverting Darlington switches; a HIGH input pulls its output to E
function uln2003(po) {
  const c = canvas(), N = (n, x, y, side) => term(c, po, byN(po, n).id, x, y, side, true);
  c.rect(60, 0, 240, 300, 'icbox', { rx: 6 });
  c.text(70, 14, 'ULN2003', { c: 'stxb', fs: 11, a: 'start' });
  for (let k = 1; k <= 7; k++) {
    const y = 34 + (k - 1) * 38;
    wire(c, [[20, y], [130, y]]); N(k, 20, y, 'left');
    const xo = driver(c, 130, y, true);
    wire(c, [[xo, y], [340, y]]); N(17 - k, 340, y, 'right');
  }
  wire(c, [[120, 300], [120, 340]]); note(c, 120, 288, 'E'); N(8, 120, 340, 'bottom');
  wire(c, [[240, 300], [240, 340]]); note(c, 240, 288, 'COM'); N(9, 240, 340, 'bottom');
  note(c, 180, 372, 'Each output: a Darlington to E and a flyback diode to COM. Outputs only pull LOW.');
  return c;
}

// 74HC logic: the DIP-14 seen from the top with its gates inside, wired to the real pins
const GATE_W = { not: 30, and: 44, nand: 44, or: 46, nor: 46, xor: 46 };
function gateShape(c, type, x, y, dir) {
  const X = u => x + dir * u, sw = dir > 0 ? 1 : 0;
  let d, w = GATE_W[type];
  if (type === 'not') d = `M${X(0)},${y - 12} L${X(0)},${y + 12} L${X(24)},${y} Z`;
  else if (type === 'and' || type === 'nand') d = `M${X(0)},${y - 22} H${X(22)} A22,22 0 0 ${sw} ${X(22)},${y + 22} H${X(0)} Z`;
  else {
    const o = type === 'xor' ? 6 : 0;
    d = `M${X(o)},${y - 22} Q${X(o + 18)},${y - 22} ${X(o + 30)},${y - 12} Q${X(o + 40)},${y - 4} ${X(o + 46)},${y} Q${X(o + 40)},${y + 4} ${X(o + 30)},${y + 12} Q${X(o + 18)},${y + 22} ${X(o)},${y + 22} Q${X(o + 10)},${y} ${X(o)},${y - 22} Z`;
    if (type === 'xor') c.path(`M${X(0)},${y - 22} Q${X(10)},${y} ${X(0)},${y + 22}`, 'sl');
    w = 46 + o;
  }
  c.path(d, 'sbody');
  c.frame(Math.min(X(0), X(w)), y - 22, Math.max(X(0), X(w)), y + 22);
  const bub = type === 'not' || type === 'nand' || type === 'nor';
  if (bub) { const bx = type === 'not' ? 28 : w + 4; c.circle(X(bx), y, 4, 'shole'); return X(bx + 4); }
  return X(w);
}
function gates(po) {
  const c = canvas(), P = 36, W = 240, H = 7 * P;
  const yOf = n => (n <= 7 ? n - 1 : 14 - n) * P + P / 2;
  c.path(`M0,0 H${W / 2 - 12} A12,12 0 0 0 ${W / 2 + 12},0 H${W} V${H} H0 Z`, 'icbox');
  c.frame(0, 0, W, H);
  c.text(W / 2, H + 18, `${po.draw.label} · top view`, { c: 'scap', fs: 10, mono: false });
  for (const p of po.pins) {
    const left = p.n <= 7, y = yOf(p.n), x = left ? -30 : W + 30;
    c.line(x, y, left ? 0 : W, y, 'sl');
    term(c, po, p.id, x, y, left ? 'left' : 'right', true);
  }
  for (const g of po.gates) {
    const left = g.out <= 7, dir = left ? 1 : -1, edge = left ? 0 : W;
    const ys = g.ins.map(yOf), yo = yOf(g.out), ym = ys.reduce((a, b) => a + b) / ys.length;
    const gx = edge + dir * 30, gy = g.ins.length > 1 ? ym : ys[0];
    ys.forEach(y => c.line(edge, y, gx + dir * (g.type === 'or' || g.type === 'nor' ? 3 : g.type === 'xor' ? 1 : 0), y, 'sl'));
    const xo = gateShape(c, g.type, gx, gy, dir), xt = xo + dir * 12;
    wire(c, [[xo, gy], [xt, gy], [xt, yo], [edge, yo]]);
  }
  // supply pins
  c.line(W, yOf(14), W - 22, yOf(14), 'sl'); c.text(W - 26, yOf(14), 'VCC', { c: 'stx', fs: 9.5, a: 'end' });
  c.line(0, yOf(7), 22, yOf(7), 'sl'); ground(c, 22, yOf(7));
  return c;
}

// ---------- modules: a block with the pins grouped by function ----------
const GROUPS = [['Power', ['power']], ['Ground', ['ground']], ['Control', ['control']], ['Inputs', ['input']], ['I2C', ['i2c']], ['SPI', ['spi']], ['Serial', ['uart']],
  ['Outputs', ['output']], ['Analog', ['analog']], ['PWM', ['pwm']], ['Digital I/O', ['io']], ['Motor / load', ['motor']], ['Passive', ['passive']], ['Not connected', ['nc']]];
const gpioNum = id => +(id.match(/(\d+)$/) || [0, 0])[1];
function blockGroups(po) {
  if (po.kit) return po.headers.map(h => [h.label, h.pins.map(id => pinOf(po, id))]);
  if (po.mcu) {
    const dig = po.pins.filter(p => /^(D\d+|GPIO\d+|GP\d+|RX|TX)$/.test(p.id)).sort((a, b) => gpioNum(a.id) - gpioNum(b.id));
    const ana = po.pins.filter(p => /^A\d+$/.test(p.id));
    const rest = po.pins.filter(p => !dig.includes(p) && !ana.includes(p));
    return [['Power', rest.filter(p => p.kind === 'power')], ['Ground', rest.filter(p => p.kind === 'ground')], ['Control', rest.filter(p => p.kind === 'control')],
      ['Analog', [...ana, ...rest.filter(p => p.kind === 'analog')]], ['I2C', rest.filter(p => p.kind === 'i2c')], ['Not connected', rest.filter(p => p.kind === 'nc')],
      [/^GPIO|^GP/.test(dig[0]?.id) ? 'GPIO' : 'Digital pins', dig]].filter(([, l]) => l.length);
  }
  return GROUPS.map(([name, kinds]) => [name, po.pins.filter(p => kinds.includes(p.kind))]).filter(([, l]) => l.length);
}
function block(po) {
  const c = canvas(), R = 20, groups = blockGroups(po);
  // fill the left side up to half the rows, splitting a long group over both sides when needed
  const rows = g => g[1].length + 1, half = Math.ceil(groups.reduce((a, g) => a + rows(g), 0) / 2), left = [], right = [];
  let acc = 0;
  for (const g of groups) {
    const room = half - acc - 1;
    if (rows(g) <= half - acc) { left.push(g); acc += rows(g); }
    else if (room >= 3) { left.push([g[0], g[1].slice(0, room)]); right.push([g[0], g[1].slice(room)]); acc = half; }
    else if (!left.length) { left.push(g); acc += rows(g); }
    else right.push(g);
  }
  const sideW = list => Math.max(0, ...list.flatMap(([n, l]) => [n.length * 5.6 + 8, ...l.map(p => tagWidth(p.name))]));
  const title = po.title.replace(/\s*\(.*\)$/, '');
  const W = Math.max(sideW(left) + sideW(right) + 40, title.length * 7 + 30, 150);
  const H = Math.max(left.reduce((a, g) => a + rows(g), 0), right.reduce((a, g) => a + rows(g), 0)) * R + 46;
  c.rect(0, 0, W, H, 'sbody', { rx: 6 });
  c.text(W / 2, 16, title, { c: 'stxb', fs: 11.5, mono: false });
  const place = (list, isLeft) => {
    let y = 36;
    for (const [name, pins] of list) {
      c.text(isLeft ? 8 : W - 8, y, name.toUpperCase(), { c: 'sgroup', fs: 8.5, a: isLeft ? 'start' : 'end', mono: false });
      y += R;
      for (const p of pins) {
        const x = isLeft ? -30 : W + 30;
        c.line(x, y, isLeft ? 0 : W, y, 'sl');
        c.pin(p.id, x, y, { shape: 'circle', w: 9 });
        c.text(x + (isLeft ? 15 : -15), y - 8, p.n, { c: 'snum', fs: 9.5 });
        c.tag(p.id, isLeft ? 6 : W - 6, y, p.name, isLeft ? 'start' : 'end');
        y += R;
      }
    }
  };
  place(left, true);
  place(right, false);
  return c;
}

export function drawSchematic(po) {
  if (!po) return null;
  const f = SYM[po.symbol];
  return f ? f(po).finish(14) : null;
}
