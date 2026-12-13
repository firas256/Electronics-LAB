// Pinout tab drawings: the real part seen from the top (or front), pins in their true positions.
// drawPackage(po, { compact }) → { items, box } (see draw.js). Pure: no DOM, no React.
import { canvas, tagWidth, fnWidth } from './draw.js';

const pinOf = (po, id) => po.pins.find(p => p.id === id);

// a leg that leaves the body at xb, bends to xe and ends at yEnd, with its number and label chip below
function leg(c, po, id, xb, y0, xe, yEnd, o = {}) {
  const p = pinOf(po, id), bend = y0 + (o.bend ?? 12);
  c.path(xb === xe ? `M${xb},${y0} V${yEnd}` : `M${xb},${y0} V${bend} L${xe},${bend + 14} V${yEnd}`, o.cls || 'legw');
  c.frame(Math.min(xb, xe) - 3, y0, Math.max(xb, xe) + 3, yEnd);
  c.pin(id, xe, yEnd - 12, { mode: 'hit', w: 16, h: 28 });
  if (o.num !== false) c.text(xe, yEnd + 10, p.n, { c: 'num', fs: 10 });
  c.tag(id, xe, yEnd + (o.num === false ? 14 : 27), p.name);
}
const caption = (c, x, y, s) => c.text(x, y, s, { c: 'cap', fs: 10.5, mono: false });

// ---------- chips ----------
function dip(po) {
  const c = canvas(), n = po.pins.length, half = n / 2, P = 30, bw = 132, top = 10, bh = half * P + 2 * top;
  c.path(`M0,0 H${bw / 2 - 11} A11,11 0 0 0 ${bw / 2 + 11},0 H${bw} V${bh} H0 Z`, 'body');
  c.frame(0, 0, bw, bh);
  c.circle(29, 17, 4.5, 'dot1');
  c.text(bw / 2, bh / 2, po.draw.label, { c: 'mark', fs: 15 });
  for (const p of po.pins) {
    const left = p.n <= half, y = top + (left ? p.n - 1 : n - p.n) * P + P / 2;
    c.rect(left ? -16 : bw, y - 5, 16, 10, 'leg', { rx: 1.5 });
    c.text(left ? 8 : bw - 8, y, p.n, { c: 'num', fs: 10.5, a: left ? 'start' : 'end' });
    c.tag(p.id, left ? -22 : bw + 22, y, p.name, left ? 'end' : 'start');
    c.pin(p.id, left ? -8 : bw + 8, y, { mode: 'hit', w: 20, h: 18 });
  }
  caption(c, bw / 2, bh + 22, 'Top view · pin 1 is next to the notch and dot');
  return c;
}

function to92(po) {
  const c = canvas(), ids = po.pins.map(p => p.id);
  c.path('M0,26 C0,4 18,0 45,0 C72,0 90,4 90,26 V84 H0 Z', 'body92');
  c.frame(0, 0, 90, 84);
  c.text(45, 50, po.draw.text, { c: 'mark', fs: 12 });
  ids.forEach((id, i) => leg(c, po, id, 27 + i * 18, 84, 9 + i * 36, 150));
  // small top-view inset: the flat side faces you
  c.path('M128,58 A26,26 0 0 1 180,58 Z', 'body92');
  c.frame(128, 32, 180, 58);
  [140, 154, 168].forEach(x => c.circle(x, 50, 2.6, 'legdot'));
  c.text(154, 72, 'top view', { c: 'cap', fs: 9.5, mono: false });
  caption(c, 45, 205, 'Flat face towards you, legs down');
  return c;
}

function to220(po) {
  const c = canvas(), ids = po.pins.map(p => p.id);
  c.rect(0, 0, 100, 50, 'tab', { rx: 3 });
  c.circle(50, 20, 9, 'hole');
  c.rect(0, 42, 100, 82, 'body220', { rx: 2 });
  c.text(50, 84, po.draw.text, { c: 'mark', fs: 12 });
  ids.forEach((id, i) => {
    c.rect(15 + i * 30, 124, 10, 10, 'leg');
    leg(c, po, id, 20 + i * 30, 134, 14 + i * 36, 196, { bend: 8 });
  });
  if (po.draw.tab) { c.line(100, 20, 118, 20, 'ann'); c.text(122, 20, `Tab = ${po.draw.tab}`, { c: 'cap', fs: 10.5, a: 'start', mono: false }); }
  caption(c, 50, 250, 'Printed side towards you');
  return c;
}

// ---------- two-leg parts ----------
function axial(po, body) {
  const c = canvas(), [a, b] = po.pins;
  c.line(0, 30, 60, 30, 'lead');
  c.line(140, 30, 200, 30, 'lead');
  body(c);
  c.pin(a.id, 16, 30, { mode: 'hit', w: 32, h: 16 });
  c.pin(b.id, 184, 30, { mode: 'hit', w: 32, h: 16 });
  c.tag(a.id, 16, 54, a.name);
  c.tag(b.id, 184, 54, b.name);
  return c;
}
function resistor(po) {
  return axial(po, c => {
    c.path('M60,22 Q60,15 68,15 H78 Q82,19 87,19 H113 Q118,19 122,15 H132 Q140,15 140,22 V38 Q140,45 132,45 H122 Q118,41 113,41 H87 Q82,41 78,45 H68 Q60,45 60,38 Z',
      'res', { fill: po.draw.taped ? '#c9b48a' : '#d6be92' });
    c.frame(60, 15, 140, 45);
    if (po.draw.taped) {
      c.rect(74, 17, 52, 26, 'tape', { rx: 2 });
      c.text(100, 30, '?', { c: 'tapeq', fs: 15 });
      caption(c, 100, 80, 'Bands taped over: measure it');
    } else {
      const [b1, b2, m, t] = po.draw.bands;
      [[68, b1], [84, b2], [96, m], [124, t]].forEach(([x, b]) => c.rect(x, x === 68 || x === 124 ? 15 : 19, 7, x === 68 || x === 124 ? 30 : 22, 'band', { fill: b.color }));
      caption(c, 100, 80, po.draw.bands.map(b => b.name).join(' · '));
    }
  });
}
function diode(po) {
  const glass = po.draw.glass;
  const c = axial(po, cc => {
    cc.rect(60, 19, 80, 22, glass ? 'glass' : 'blk', { rx: 6 });
    cc.rect(121, 19, 9, 22, 'stripe', { fill: glass ? '#1b1b1b' : '#cfd4da' });
    cc.text(90, 30, po.draw.text, { c: glass ? 'markdark' : 'mark', fs: 9.5 });
  });
  c.text(16, 74, 'anode', { c: 'cap', fs: 10, mono: false });
  c.text(184, 74, 'cathode (stripe)', { c: 'cap', fs: 10, mono: false });
  return c;
}
// radial part: body drawn by fn, two legs out of the bottom at x 48/72 bending to 36/84
function radial(po, body, o = {}) {
  const c = canvas(), [a, b] = po.pins, y0 = o.y0 ?? 60;
  body(c);
  leg(c, po, a.id, o.xa ?? 52, y0, o.ea ?? 36, o.la ?? 140, { num: false });
  leg(c, po, b.id, o.xb ?? 68, y0, o.eb ?? 84, o.lb ?? 140, { num: false });
  return c;
}
const ceramic = po => radial(po, c => {
  c.circle(60, 32, 28, 'disc');
  c.text(60, 32, po.draw.code, { c: 'markdark', fs: 13 });
});
function elcap(po) {
  const c = radial(po, cc => {
    cc.rect(26, 0, 68, 120, 'elcan', { rx: 9 });
    cc.rect(72, 2, 15, 116, 'elstripe');
    [28, 60, 92].forEach(y => cc.text(79.5, y, '−', { c: 'elminus', fs: 15 }));
    cc.text(48, 60, po.draw.text, { c: 'mark', fs: 10.5, rot: -90 });
  }, { y0: 120, xa: 48, xb: 72, ea: 36, eb: 84, la: 214, lb: 192 });
  c.text(10, 200, 'long leg +', { c: 'cap', fs: 10, a: 'end', mono: false });
  c.text(108, 160, 'stripe = −', { c: 'cap', fs: 10, a: 'start', mono: false });
  return c;
}
const inductor = po => radial(po, c => {
  c.rect(20, 0, 80, 9, 'drumcap', { rx: 2 });
  c.rect(24, 9, 72, 46, 'copper');
  c.path(Array.from({ length: 10 }, (_, i) => `M24,${13 + i * 4.4} H96`).join(' '), 'winding');
  c.rect(20, 55, 80, 9, 'drumcap', { rx: 2 });
  c.frame(20, 0, 100, 64);
  c.text(60, -12, po.draw.text, { c: 'cap', fs: 10.5 });
}, { y0: 64 });
const ldr = po => radial(po, c => {
  c.circle(60, 32, 28, 'ldrbody');
  c.path('M44,18 H76 M76,18 V24 M76,24 H44 M44,24 V30 M44,30 H76 M76,30 V36 M76,36 H44 M44,36 V42 M44,42 H76 M76,42 V46', 'cds');
  c.circle(60, 32, 28, 'ldrrim');
});
const ntc = po => radial(po, c => {
  c.path('M60,6 C76,6 80,24 74,40 C70,50 64,56 60,56 C56,56 50,50 46,40 C40,24 44,6 60,6 Z', 'bead');
  c.frame(44, 6, 76, 56);
}, { y0: 52, xa: 56, xb: 64 });
const lamp = po => radial(po, c => {
  c.circle(60, 40, 36, 'bulb');
  c.path('M50,72 V46 L54,38 L58,46 L62,38 L66,46 L70,38 V72', 'filament');
  c.rect(42, 74, 36, 22, 'lampbase', { rx: 3 });
  c.frame(24, 4, 96, 96);
}, { y0: 96 });
function buzzer(po) {
  const c = radial(po, cc => {
    cc.rect(10, 0, 100, 52, 'buzzbody', { rx: 10 });
    cc.circle(60, 14, 5, 'buzzhole');
    cc.text(34, 32, '+', { c: 'plus', fs: 18 });
  }, { y0: 52, xa: 46, xb: 74, la: 150, lb: 128 });
  c.text(16, 136, 'long leg +', { c: 'cap', fs: 10, a: 'end', mono: false });
  return c;
}
function piezo(po) {
  const c = canvas(), [a, b] = po.pins;
  c.circle(70, 60, 56, 'brass');
  c.circle(70, 60, 38, 'ceramicd');
  c.circle(70, 60, 32, 'electrode');
  c.path('M70,60 C66,100 52,120 50,150', 'wire', { stroke: '#d8322a' });
  c.path('M106,100 C104,120 92,130 90,150', 'wire', { stroke: '#2a2a2a' });
  c.circle(70, 60, 4, 'solder');
  c.circle(106, 100, 4, 'solder');
  c.frame(14, 4, 126, 150);
  [[a, 50], [b, 90]].forEach(([p, x]) => { c.pin(p.id, x, 146, { mode: 'hit', w: 16, h: 20 }); c.tag(p.id, x, 166, p.name); });
  return c;
}
function speaker(po) {
  const c = canvas(), [a, b] = po.pins;
  c.circle(80, 74, 70, 'spkframe');
  c.circle(80, 74, 56, 'cone');
  c.circle(80, 74, 40, 'conering');
  c.circle(80, 74, 18, 'dustcap');
  c.rect(44, 142, 72, 16, 'tstrip', { rx: 3 });
  c.text(50, 132, '+', { c: 'plusred', fs: 15 });
  [[a, 58], [b, 102]].forEach(([p, x]) => {
    c.rect(x - 5, 144, 10, 26, 'tab');
    c.pin(p.id, x, 160, { mode: 'hit', w: 16, h: 24 });
    c.tag(p.id, x, 186, p.name);
  });
  return c;
}
function motor(po) {
  const c = canvas(), [a, b] = po.pins;
  c.circle(70, 70, 62, 'can');
  c.circle(70, 70, 46, 'endcap');
  c.circle(70, 70, 10, 'bearing');
  c.circle(36, 98, 5, 'reddot');
  [[a, 32], [b, 108]].forEach(([p, x]) => {
    c.rect(x - 8, 56, 16, 28, 'brasstab', { rx: 2 });
    c.circle(x, 66, 3, 'hole');
    c.line(x, 84, x, 150, 'leadw');
    c.pin(p.id, x, 140, { mode: 'hit', w: 16, h: 24 });
    c.tag(p.id, x, 166, p.name);
  });
  caption(c, 70, 190, 'Back of the motor · red dot marks +');
  return c;
}
function testpoint(po) {
  const c = canvas(), p = po.pins[0];
  c.circle(30, 24, 14, 'tploop');
  c.line(30, 38, 30, 100, 'legw');
  c.pin(p.id, 30, 30, { mode: 'hit', w: 34, h: 34 });
  c.tag(p.id, 30, 118, p.name);
  return c;
}
function wire(po) {
  const c = canvas(), [a, b] = po.pins;
  c.path('M14,60 C70,-10 130,130 186,60', 'wire', { stroke: '#2f6ed8' });
  c.frame(0, 30, 200, 90);
  c.rect(0, 57, 16, 6, 'tip');
  c.rect(184, 57, 16, 6, 'tip');
  c.pin(a.id, 8, 60, { mode: 'hit', w: 22, h: 18 });
  c.pin(b.id, 192, 60, { mode: 'hit', w: 22, h: 18 });
  c.tag(a.id, 8, 84, a.name);
  c.tag(b.id, 192, 84, b.name);
  return c;
}

// ---------- multi-leg parts ----------
function led5(po) {
  const c = canvas(), [a, k] = po.pins, fill = po.draw.lens;
  c.path('M-26,74 V30 A26,26 0 0 1 26,30 V74 Z', 'lens', { fill });
  c.path('M-31,74 H26 V82 H-31 Z', 'lens', { fill });
  c.frame(-31, 4, 26, 82);
  c.rect(-11, 42, 5, 32, 'die');
  c.path('M5,74 V46 H17 L13,54 V74 Z', 'die');
  c.path('M-8.5,42 Q0,30 9,46', 'bond');
  leg(c, po, a.id, -8, 82, -8, 182, { num: false });
  leg(c, po, k.id, 8, 82, 8, 158, { num: false });
  c.text(-22, 150, 'long leg = anode +', { c: 'cap', fs: 10, a: 'end', mono: false });
  c.line(27, 78, 40, 78, 'ann');
  c.text(44, 78, 'flat rim = cathode −', { c: 'cap', fs: 10, a: 'start', mono: false });
  return c;
}
function rgbled(po) {
  const c = canvas();
  c.path('M-26,74 V30 A26,26 0 0 1 26,30 V74 Z', 'lens', { fill: 'rgba(232,236,244,0.55)' });
  c.path('M-31,74 H31 V82 H-31 Z', 'lens', { fill: 'rgba(232,236,244,0.55)' });
  c.frame(-31, 4, 31, 82);
  [['#ff4a3a', -10], ['#3ddc84', 0], ['#4f8dff', 10]].forEach(([f, x]) => c.rect(x - 3, 50, 6, 6, 'chipdie', { fill: f }));
  const ends = { R: 170, K: 188, G: 170, B: 160 };
  po.pins.forEach((p, i) => leg(c, po, p.id, -12 + i * 8, 82, -42 + i * 28, ends[p.id], { num: false }));
  c.text(56, 150, 'longest leg = common cathode', { c: 'cap', fs: 10, a: 'start', mono: false });
  return c;
}
function pot(po) {
  const c = canvas();
  c.rect(0, 0, 96, 96, 'potbody', { rx: 6 });
  c.circle(48, 44, 28, 'knob');
  c.line(48 - 15, 44 + 15, 48 + 15, 44 - 15, 'slot');
  c.path('M18,22 A38,38 0 0 1 72,10', 'turn');
  c.path('M66,5 L74,10 L66,15', 'turnhead');
  c.text(48, 84, po.draw.text, { c: 'mark', fs: 10 });
  c.text(102, 10, 'clockwise:', { c: 'cap', fs: 10, a: 'start', mono: false });
  c.text(102, 24, 'wiper moves to 3', { c: 'cap', fs: 10, a: 'start', mono: false });
  po.pins.forEach((p, i) => leg(c, po, p.id, 18 + i * 30, 96, 12 + i * 36, 152, { bend: 8 }));
  return c;
}
function button4(po) {
  const c = canvas(), S = 110;
  c.rect(0, 0, S, S, 'swbody', { rx: 8 });
  c.circle(S / 2, S / 2, 30, 'actuator');
  // legs 1 and 2 leave the top edge, 1′ and 2′ the bottom edge (the lab footprint: 1–1′ and 2–2′ in columns)
  const at = { 1: [20, -1], 2: [90, -1], '1′': [20, 1], '2′': [90, 1] };
  for (const p of po.pins) {
    const [x, dir] = at[p.id], y0 = dir < 0 ? 0 : S, y1 = y0 + dir * 22;
    c.rect(x - 5, Math.min(y0, y1), 10, 22, 'leg');
    c.pin(p.id, x, (y0 + y1) / 2, { mode: 'hit', w: 18, h: 24 });
    c.tag(p.id, x, y1 + dir * 14, p.name);
  }
  c.line(20, 8, 20, S - 8, 'join');
  c.line(90, 8, 90, S - 8, 'join');
  c.text(S + 14, S / 2 - 16, 'Dashed: always joined', { c: 'cap', fs: 10, a: 'start', mono: false });
  c.text(S + 14, S / 2, '(1–1′ and 2–2′)', { c: 'cap', fs: 10, a: 'start', mono: false });
  c.text(S + 14, S / 2 + 16, 'Pressing joins 1 to 2', { c: 'cap', fs: 10, a: 'start', mono: false });
  return c;
}
function slide3(po) {
  const c = canvas();
  c.rect(0, 0, 130, 46, 'swbody', { rx: 4 });
  c.rect(28, 14, 74, 18, 'slot', { rx: 3 });
  c.rect(31, 16, 30, 14, 'slider', { rx: 2 });
  po.pins.forEach((p, i) => leg(c, po, p.id, 25 + i * 40, 46, 25 + i * 40, 104, { num: false }));
  c.text(140, 23, 'slider at A: A–COM joined', { c: 'cap', fs: 10, a: 'start', mono: false });
  return c;
}
function relay5(po) {
  const c = canvas(), u = 30, at = { COIL1: [0, 0], NC: [4, 0], COIL2: [0, 3], COM: [2, 3], NO: [4, 3] };
  c.rect(-22, -16, 4 * u + 44, 3 * u + 32, 'relay', { rx: 4 });
  // the switching diagram printed on the case
  c.rect(-8, 24, 16, 42, 'print');
  c.line(0, 6, 0, 24, 'print');
  c.line(0, 66, 0, 84, 'print');
  c.line(2 * u, 3 * u - 6, 2 * u, 52, 'print');
  c.line(2 * u, 52, 4 * u - 6, 14, 'print');
  c.line(4 * u, 6, 4 * u, 14, 'print');
  c.line(4 * u, 3 * u - 6, 4 * u, 50, 'print');
  c.line(4 * u - 10, 50, 4 * u, 50, 'print');
  c.text(2 * u, 20, '5 V DC', { c: 'printtx', fs: 10 });
  for (const p of po.pins) {
    const [x, y] = at[p.id].map(v => v * u);
    c.pin(p.id, x, y, { shape: 'circle', w: 12 });
    c.tag(p.id, x, y === 0 ? -32 : 3 * u + 32, p.name);
  }
  caption(c, 2 * u, 3 * u + 58, 'Top view, pins as on the board footprint');
  return c;
}
function sevenseg(po) {
  const c = canvas(), W = 130, H = 180;
  c.rect(0, 0, W, H, 'segbody', { rx: 4 });
  const S = { a: [38, 30, 54, 12], d: [38, 138, 54, 12], g: [38, 84, 54, 12], f: [26, 42, 12, 42], b: [92, 42, 12, 42], e: [26, 96, 12, 42], c: [92, 96, 12, 42] };
  for (const [k, [x, y, w, h]] of Object.entries(S)) {
    c.rect(x, y, w, h, 'seg', { rx: 4 });
    c.text(x + w / 2, y + h / 2, k, { c: 'seglabel', fs: 10 });
  }
  c.circle(114, 146, 6, 'seg');
  c.text(114, 162, 'dp', { c: 'seglabel', fs: 9 });
  for (const p of po.pins) {
    const top = p.n > 5, x = 21 + (top ? 10 - p.n : p.n - 1) * 22, y0 = top ? 0 : H, y1 = top ? -26 : H + 26;
    c.rect(x - 3, Math.min(y0, y1), 6, 26, 'leg');
    c.text(x, top ? 10 : H - 10, p.n, { c: 'num', fs: 9 });
    c.pin(p.id, x, (y0 + y1) / 2, { mode: 'hit', w: 16, h: 26 });
    c.tag(p.id, x, top ? -36 : H + 36, p.name);
  }
  c.text(-10, H / 2, 'front view', { c: 'cap', fs: 10, rot: -90, mono: false });
  return c;
}
function battery(po) {
  const c = canvas(), [plus, minus] = po.pins, d = po.draw;
  if (d.look === 'nine') {
    c.rect(0, 30, 110, 160, 'bat9', { rx: 8 });
    c.rect(0, 30, 110, 34, 'bat9top', { rx: 8 });
    c.text(55, 120, '9V', { c: 'batlabel', fs: 28 });
    c.circle(32, 20, 9, 'snap');
    c.path('M78,7 L89,13.5 V26.5 L78,33 L67,26.5 V13.5 Z', 'snap');
    c.frame(0, 7, 110, 190);
    c.pin(plus.id, 32, 20, { mode: 'hit', w: 22, h: 22 });
    c.pin(minus.id, 78, 20, { mode: 'hit', w: 26, h: 28 });
    c.tag(plus.id, 32, -8, plus.name);
    c.tag(minus.id, 78, -8, minus.name);
    caption(c, 55, 212, 'Small round snap = +, large hexagonal snap = −');
    return c;
  }
  if (d.look === 'coin') {
    c.circle(70, 60, 50, 'coin');
    c.circle(70, 60, 42, 'coinface');
    c.text(70, 50, '+', { c: 'coinplus', fs: 20 });
    c.text(70, 74, 'CR2032', { c: 'coinmark', fs: 11 });
    c.path('M96,96 C104,110 100,124 96,150', 'tabw');
    c.path('M44,96 C36,110 40,124 44,150', 'tabw');
    c.frame(20, 10, 120, 150);
    [[plus, 96], [minus, 44]].forEach(([p, x]) => { c.pin(p.id, x, 142, { mode: 'hit', w: 16, h: 22 }); c.tag(p.id, x, 166, p.name); });
    caption(c, 70, 190, 'Flat + face up, − on the underside');
    return c;
  }
  const n = d.cells, W = n * 34 + 16;
  c.rect(0, 0, W, 92, 'holder', { rx: 6 });
  for (let i = 0; i < n; i++) {
    const x = 8 + i * 34, up = i % 2 === 0;
    c.rect(x, 10, 30, 72, 'aacell', { rx: 4 });
    c.rect(x + 10, up ? 6 : 82, 10, 4, 'aanub');
    c.text(x + 15, up ? 22 : 70, '+', { c: 'aaplus', fs: 13 });
  }
  c.path(`M${W - 14},92 C${W - 14},120 ${W / 2 + 26},126 ${W / 2 + 26},150`, 'wire', { stroke: '#d8322a' });
  c.path(`M14,92 C14,120 ${W / 2 - 26},126 ${W / 2 - 26},150`, 'wire', { stroke: '#2a2a2a' });
  c.frame(0, 0, W, 150);
  [[plus, W / 2 + 26], [minus, W / 2 - 26]].forEach(([p, x]) => { c.pin(p.id, x, 144, { mode: 'hit', w: 16, h: 20 }); c.tag(p.id, x, 166, p.name); });
  caption(c, W / 2, 190, `${n} × AA in series · red lead +, black lead −`);
  return c;
}
function psu(po) {
  const c = canvas(), [plus, minus] = po.pins, d = po.draw;
  c.rect(0, 0, 220, 140, 'psubody', { rx: 8 });
  c.rect(14, 14, 110, 46, 'psulcd', { rx: 4 });
  c.text(68, 28, `${(+d.V).toFixed(1)} V`, { c: 'lcdv', fs: 14 });
  c.text(68, 47, `${(+d.I).toFixed(2)} A`, { c: 'lcda', fs: 12 });
  [[154, 'V'], [196, 'A']].forEach(([x, t]) => { c.circle(x, 34, 15, 'knob2'); c.line(x, 34, x + 8, 22, 'slot'); c.text(x, 62, t, { c: 'cap', fs: 10 }); });
  [[plus, 154, 'postred'], [minus, 196, 'postblk']].forEach(([p, x, k]) => {
    c.circle(x, 104, 15, k);
    c.circle(x, 104, 5, 'posthole');
    c.pin(p.id, x, 104, { mode: 'hit', w: 32, h: 32 });
    c.tag(p.id, x, 156, p.name);
  });
  return c;
}

// ---------- boards: drawn to scale (6 px per mm), headers at 2.54 mm pitch ----------
const MM = 6, PITCH = 2.54;
function headerSlots(h, along, layout = {}) {
  // position of each pin along its side, in mm from the left/top end
  const gaps = layout.gaps || {}, pos = [];
  let x = 0;
  h.pins.forEach((id, i) => { if (i) x += PITCH + (gaps[id] || 0); pos.push(x); });
  const len = pos[pos.length - 1];
  const start = layout.end != null ? along - layout.end - len : (along - len) / 2;
  return pos.map(p => p + start);
}
// label chip (and function badges) outside a side, running away from the board
function sideLabel(c, p, side, x, y, compact) {
  const out = side === 'left' || side === 'top' ? -1 : 1, vertical = side === 'top' || side === 'bottom';
  const runs = [[p.name, 'tag'], ...(compact ? [] : (p.fn || []).map(f => [f.t, f.k]))];
  let d = 8;
  for (const [s, k] of runs) {
    const w = k === 'tag' ? tagWidth(s) : fnWidth(s);
    const a = out < 0 ? 'end' : 'start';
    if (vertical) {
      const yy = y + out * d;
      if (k === 'tag') c.tag(p.id, x, yy, s, side === 'top' ? 'start' : 'end', -90); else c.fn(x, yy, s, k, side === 'top' ? 'start' : 'end', -90);
    } else if (k === 'tag') c.tag(p.id, x + out * d, y, s, a); else c.fn(x + out * d, y, s, k, a);
    d += w + 4;
  }
}
function board(po, compact) {
  const c = canvas(), d = po.draw, [wmm, hmm] = po.size, W = wmm * MM, H = hmm * MM;
  c.rect(0, 0, W, H, 'pcb', { rx: 12, fill: d.pcb });
  // connectors and chips
  const usb = { w: 12 * MM, h: 9 * MM };
  if (d.usb === 'left') { c.rect(-6 * MM, H * 0.18, 16 * MM, usb.w, 'usb', { rx: 2 }); if (d.jack) c.rect(-2 * MM, H * 0.7, 14 * MM, 9 * MM, 'jack', { rx: 3 }); }
  if (d.usb === 'top') c.rect(W / 2 - 4.5 * MM, -1.5 * MM, 9 * MM, 6 * MM, 'usb', { rx: 2 });
  if (d.usb === 'bottom') c.rect(W / 2 - 4.5 * MM, H - 4.5 * MM, 9 * MM, 6 * MM, 'usb', { rx: 2 });
  if (d.antenna === 'top') {
    const mw = Math.min(18, wmm - 9) * MM;
    c.rect(W / 2 - mw / 2, 1.5 * MM, mw, 7 * MM, 'antenna', { rx: 2 });
    c.path(`M${W / 2 - mw / 2 + 8},${5 * MM} h10 v-12 h10 v12 h10 v-12 h10 v12 h10 v-12 h10 v12 h10`, 'trace');
    c.rect(W / 2 - mw / 2, 9 * MM, mw, 15 * MM, 'can', { rx: 2 });
    c.text(W / 2, 16.5 * MM, d.chip, { c: 'markdark', fs: 10 });
  } else {
    const cw = Math.min(14, wmm * 0.42) * MM;
    c.rect(W / 2 - cw / 2, H / 2 - cw / 2, cw, cw, 'mcu', { rx: 3 });
    c.text(W / 2, H / 2, d.chip, { c: 'mark', fs: Math.min(10, cw / d.chip.length / 0.62) });
  }
  // headers
  const posById = {};
  for (const h of po.headers) {
    const lay = d.layout[h.side] || {}, horiz = h.side === 'top' || h.side === 'bottom';
    const along = horiz ? wmm : hmm, slots = headerSlots(h, along, lay);
    if (lay.dual) {
      // a 2-row header: pins listed in pairs, first of each pair on the inner row
      const rows = h.pins.length / 2, first = (along - (rows - 1) * PITCH) / 2;
      h.pins.forEach((id, i) => { const r = Math.floor(i / 2); posById[id] = { side: h.side, x: wmm - 2 - (i % 2 ? 0 : PITCH), y: first + r * PITCH, outer: i % 2 === 1 }; });
      c.rect((wmm - 2 - PITCH - 1.27) * MM, (first - 1.27) * MM, 2 * PITCH * MM, rows * PITCH * MM, 'housing');
      continue;
    }
    const inset = 2;
    h.pins.forEach((id, i) => {
      const a = slots[i];
      posById[id] = horiz ? { side: h.side, x: a, y: h.side === 'top' ? inset : hmm - inset } : { side: h.side, x: h.side === 'left' ? inset : wmm - inset, y: a };
    });
    // housings: one per run of evenly spaced pins
    let run = [slots[0]];
    const flush = () => {
      const a0 = run[0] - 1.27, len = run[run.length - 1] - run[0] + PITCH;
      if (horiz) c.rect(a0 * MM, ((h.side === 'top' ? inset : hmm - inset) - 1.27) * MM, len * MM, PITCH * MM, 'housing');
      else c.rect(((h.side === 'left' ? inset : wmm - inset) - 1.27) * MM, a0 * MM, PITCH * MM, len * MM, 'housing');
    };
    for (let i = 1; i < slots.length; i++) { if (slots[i] - slots[i - 1] > PITCH + 0.01) { flush(); run = []; } run.push(slots[i]); }
    flush();
  }
  for (const p of po.pins) {
    const q = posById[p.id];
    if (!q) continue;
    const x = q.x * MM, y = q.y * MM;
    c.pin(p.id, x, y, { w: 9, h: 9 });
    if (q.side === 'right' && !q.outer && d.layout.right?.dual) sideLabel(c, p, 'left', x - 1, y, compact);
    else if (q.side === 'left') sideLabel(c, p, 'left', 0, y, compact);
    else if (q.side === 'right') sideLabel(c, p, 'right', W, y, compact);
    else if (q.side === 'top') sideLabel(c, p, 'top', x, 0, compact);
    else sideLabel(c, p, 'bottom', x, H, compact);
  }
  return c;
}

// ---------- other modules: a PCB with its connectors, not to scale ----------
const GROUP_PCB = { 'Servos & motors': '#2c3a52', 'Motor drivers': '#1f4f8f', Sensors: '#1f4f8f', Input: '#1f4f8f', 'Displays & LEDs': '#1f4f8f', Power: '#2a3d33', Communication: '#1f4f8f', 'Basic parts': '#3a3f47', Wiring: '#3a3f47', 'Robot kits': '#363b43' };
const TYPE_PCB = { l298n: '#9c2529', servo_sg90: '#2a5bb8', servo_mg90s: '#232529', servo_mg996r: '#232529', servo_ds3218: '#232529', servo_fs90r: '#2a5bb8', pca9685: '#1d4f9c', tp4056: '#1d4f9c', lm2596: '#1d4f9c', mpu6050: '#1d4f9c', relay_1ch: '#1d4f9c', battery_9v: '#2b2f35', psu_5v: '#8d949c', bench_psu: '#2c3036' };
function wrapTitle(s, max) {
  const words = s.replace(/\s*\(.*?\)/g, '').split(' '), lines = [];
  for (const w of words) { const l = lines[lines.length - 1]; if (l && (l + ' ' + w).length <= max) lines[lines.length - 1] = l + ' ' + w; else lines.push(w); }
  return lines.slice(0, 3);
}
function moduleDrawing(po, compact) {
  const c = canvas(), P = 22, G = 16, SIDES = ['top', 'right', 'bottom', 'left'];
  const bySide = Object.fromEntries(SIDES.map(s => [s, po.headers.filter(h => h.side === s)]));
  // a long top/bottom header made of 3-pin groups (servo outputs) is drawn as columns of 3: signal, V+, GND
  const stacked = h => (h.side === 'top' || h.side === 'bottom') && h.pins.length > 24 && h.pins.length % 3 === 0;
  const cols = h => (stacked(h) ? h.pins.length / 3 : h.pins.length);
  const need = s => bySide[s].reduce((a, h) => a + cols(h) * P, 0) + Math.max(0, bySide[s].length - 1) * G;
  const deep = s => (bySide[s].some(stacked) ? 52 : 0), [sx, sy] = po.size, k = Math.min(4, 300 / Math.max(sx, sy));
  const W = Math.max(110, sx * k, need('top') + 24, need('bottom') + 24);
  const H = Math.max(70, sy * k, ...['left', 'right'].map(s => need(s) + 24 + deep('top') + deep('bottom')));
  c.rect(0, 0, W, H, 'pcb', { rx: po.kit ? 14 : 8, fill: TYPE_PCB[po.type] || GROUP_PCB[po.group] || '#1f4f8f' });
  const lines = wrapTitle(po.title, Math.max(8, Math.floor((W - 30) / 7)));
  lines.forEach((l, i) => c.text(W / 2, H / 2 + (i - (lines.length - 1) / 2) * 15, l, { c: 'silk', fs: 11.5, mono: false }));
  for (const side of SIDES) {
    const horiz = side === 'top' || side === 'bottom', out = side === 'top' || side === 'left' ? -1 : 1;
    const edge = { top: 0, bottom: H, left: 0, right: W }[side];
    // centre of the next pin along the side (left/right headers keep clear of stacked servo headers)
    let a = horiz ? (W - need(side)) / 2 + P / 2 : deep('top') + (H - deep('top') - deep('bottom') - need(side)) / 2 + P / 2;
    for (const h of bySide[side]) {
      if (stacked(h)) { a = stackedHeader(c, po, h, a, edge, out, P) + G; continue; }
      const mid = a + (h.pins.length - 1) * P / 2;
      if (h.label && horiz) c.text(mid, side === 'top' ? 28 : H - 28, h.label, { c: 'silksm', fs: 9.5, mono: false });
      if (h.label && !horiz) c.text(side === 'left' ? 26 : W - 26, mid, h.label, { c: 'silksm', fs: 9.5, mono: false, rot: -90 });
      if (h.pins.every(id => !pinOf(po, id).conn)) {
        const from = a - P / 2 + 2, len = h.pins.length * P - 4;
        if (horiz) c.rect(from, side === 'top' ? 0 : H - 14, len, 14, 'housing');
        else c.rect(side === 'left' ? 0 : W - 14, from, 14, len, 'housing');
      }
      for (const id of h.pins) {
        const p = pinOf(po, id), style = p.conn || 'pin', ex = horiz ? a : edge, ey = horiz ? edge : a;
        let px, py;
        if (style === 'wire') {
          // a flying lead in its own colour, ending in a connector
          px = horiz ? ex : ex + out * 30; py = horiz ? ey + out * 30 : ey;
          c.line(ex, ey, px, py, 'lead4', { stroke: p.wire });
          c.rect(px - 6, py - 6, 12, 12, 'housing');
        } else {
          const inset = style === 'screw' ? 10 : 7;
          px = horiz ? ex : ex - out * inset; py = horiz ? ey - out * inset : ey;
          if (style === 'screw') c.rect(horiz ? px - (P - 2) / 2 : px - 10, horiz ? py - 10 : py - (P - 2) / 2, horiz ? P - 2 : 20, horiz ? 20 : P - 2, 'screwblock', { rx: 2 });
        }
        c.pin(id, px, py, { shape: style === 'screw' ? 'circle' : 'rect', w: style === 'screw' ? 11 : 9, h: 9 });
        const wire = style === 'wire';
        sideLabel(c, p, side, horiz || wire ? px : edge, !horiz || wire ? py : edge, compact);
        a += P;
      }
      a += G;
    }
  }
  return c;
}

// columns of three pins from the board edge inwards (GND at the edge, then V+, then the signal); returns the next free position
function stackedHeader(c, po, h, a, edge, out, P) {
  const n = h.pins.length / 3, R = 14;
  c.rect(a - P / 2 + 2, out > 0 ? edge - 3 * R - 2 : edge, n * P - 4, 3 * R + 2, 'housing');
  for (let j = 0; j < n; j++) {
    const x = a + j * P;
    h.pins.slice(j * 3, j * 3 + 3).forEach((id, r) => c.pin(id, x, edge - out * (7 + (2 - r) * R), { w: 9, h: 9 }));
    c.text(x, edge + out * 10, j, { c: 'num', fs: 10 });
  }
  const names = h.pins.slice(0, 3).map(id => pinOf(po, id).name.replace(/\d+$/, ''));
  names.forEach((nm, r) => c.text(a - P / 2 - 4, edge - out * (7 + (2 - r) * R), nm, { c: 'silksm', fs: 9, a: 'end', mono: true }));
  return a + n * P;
}

// ---------- breadboard (strips: also draw which holes are joined inside, for the schematic tab) ----------
export function drawBreadboard(po, strips = false) {
  const c = canvas(), P = 14, cols = 30, W = cols * P + 2 * P;
  const rowY = { TP: 0, TN: 1, a: 3, b: 4, c: 5, d: 6, e: 7, f: 9.4, g: 10.4, h: 11.4, i: 12.4, j: 13.4, BP: 15.4, BN: 16.4 };
  const y = r => (rowY[r] + 1) * P, H = (rowY.BN + 2) * P;
  c.rect(0, 0, W, H, 'bb', { rx: 8 });
  c.rect(P, (rowY.e + 1.6) * P, W - 2 * P, 1.2 * P, 'bbgap', { rx: 3 });
  // red and blue lines on the outside of each pair of rails (+ outermost at the top, − outermost at the bottom)
  for (const r of ['TP', 'TN', 'BP', 'BN']) {
    const plus = r.endsWith('P'), yy = y(r) + (r === 'TP' || r === 'BP' ? -0.55 : 0.55) * P;
    c.line(P, yy, W - P, yy, plus ? 'railred' : 'railblue');
    c.text(P / 2, y(r), plus ? '+' : '−', { c: plus ? 'plusred' : 'minusblue', fs: 12 });
  }
  for (const r of 'abcdefghij') { c.text(P / 2, y(r), r, { c: 'bbtx', fs: 9 }); c.text(W - P / 2, y(r), r, { c: 'bbtx', fs: 9 }); }
  for (let col = 1; col <= cols; col++) if (col === 1 || col % 5 === 0) { c.text(col * P + P / 2, y('a') - P * 0.9, col, { c: 'bbtx', fs: 8.5 }); c.text(col * P + P / 2, y('j') + P * 0.9, col, { c: 'bbtx', fs: 8.5 }); }
  for (const p of po.pins) {
    const rail = p.id.match(/^(TP|TN|BP|BN)(\d+)$/);
    let x, yy;
    if (rail) { const i = +rail[2] - 1; x = P + (i + Math.floor(i / 5) + 1) * P; yy = y(rail[1]); }
    else { const m = p.id.match(/^([a-j])(\d+)$/); x = +m[2] * P + P / 2; yy = y(m[1]); }
    c.rect(x - 3, yy - 3, 6, 6, 'hole');
    c.pin(p.id, x, yy, { mode: 'hit', w: P - 2, h: P - 2 });
  }
  if (strips) {
    for (let col = 1; col <= cols; col++) {
      const x = col * P + P / 2;
      c.line(x, y('a'), x, y('e'), 'strip');
      c.line(x, y('f'), x, y('j'), 'strip');
    }
    for (const r of ['TP', 'TN', 'BP', 'BN']) c.line(2 * P, y(r), W - 2 * P, y(r), 'strip');
  }
  return c;
}

const DRAW = {
  dip8: dip, dip14: dip, dip16: dip, to92, to220, resistor, diode, ceramic, elcap, inductor, ldr, ntc, lamp, buzzer, piezo, speaker, motor, testpoint, wire,
  led5, rgbled, pot, button4, slide3, relay5, '7seg10': sevenseg, battery, psu, breadboard: po => drawBreadboard(po),
};

export function drawPackage(po, { compact = false } = {}) {
  if (!po) return null;
  const c = po.package === 'board' ? board(po, compact) : po.package === 'module' ? moduleDrawing(po, compact) : DRAW[po.package]?.(po);
  return c ? c.finish(12) : null;
}
