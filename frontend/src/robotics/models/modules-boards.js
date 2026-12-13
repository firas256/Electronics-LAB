// Robotics Lab — microcontroller board views: Uno, Nano, Mega, ESP32 DevKit, ESP32-C3 SuperMini, NodeMCU, Pico, Pico W.
// Header positions follow the real boards (Uno/Mega shield grid in inches, 2.54 mm rows on the dev boards).
// The on-board LEDs follow dev.state.leds = { power, builtin, tx, rx } (0…1, from sim/boards.js).
// Silkscreens are original drawings: pin names and generic markings only, no logos or brand names.
import * as THREE from 'three';
import {
  M, PITCH, SOLDER, pcb, row, hdr, maleHeader, femaleHeader, usbB, usbMini, usbMicro, usbC, barrelJack, qfp, qfn, soic, dip,
  sot223, sot23, crystal, smds, vcap, tact, smdLed, decal, planeUp, box, rbox, disc, geo, shade, FONT,
} from './materials.js';

const IN = 25.4;

// LEDs that follow dev.state.leds
function boardLeds(b, leds) {
  b.on(dev => {
    const L = dev.state?.leds || {};
    for (const k in leds) leds[k].set(L[k] || 0);
  });
}
// BOOT button (pressed while env.boot is true) and reset buttons (the app maps action 'reset' to a board reset)
function bootButton(b, cap, key = 'boot') {
  b.control(key, cap, { control: 'button', key: 'boot' });
  const y0 = cap.position.y;
  b.move(cap, dev => { cap.position.y = y0 - (dev.env?.boot ? 0.35 : 0); });
}
const resetButton = (b, cap) => b.control('reset', cap, { control: 'button', key: 'reset', action: 'reset' });
// label = the first word of the manifest label ('D22 SCL' → 'D22', 'GP26 A0' → 'GP26')
const firstWord = list => list.forEach(p => { p.label = String(p.label ?? '').split(' ')[0]; });

// ---------- Arduino-shield-style boards (Uno, Mega): female headers on the 0.1" shield grid ----------
// Positions are given like the official drawings: inches from the bottom-left corner, USB on the left.
const unoName = (b, id) => {
  const m = /^D(\d+)$/.exec(id);
  if (m) {
    const n = +m[1], pwm = b.def.pinMap[id].kind === 'pwm';
    return n === 0 ? 'RX◂0' : n === 1 ? 'TX▸1' : (pwm ? '~' : '') + n;
  }
  if (/^GND/.test(id)) return 'GND';
  if (/^5V/.test(id)) return '5V';
  return { '3V3': '3.3V' }[id] || id;
};
function shieldBoard(b, o) {
  const { w, d } = o, X = xin => xin * IN - w / 2, Z = yin => d / 2 - yin * IN;
  const top = hdr(b, 'top').map((id, k) => ({ id, x: X(o.topX[k]), z: Z(2.0) }));
  const bot = hdr(b, 'bottom').map((id, k) => ({ id, x: X(o.botX[k]), z: Z(0.1) }));
  for (const p of [...top, ...bot]) p.label = unoName(b, p.id);
  const right = o.right ? o.right(b, X, Z) : [];
  const y = pcb(b, {
    w, d, t: 1.6, y: 1.4, color: 'teal', r: 1.2, traces: 40,
    silk: p => {
      p.pinLabels(top, 'top', { off: 2.1, h: 0.85 });
      p.pinLabels(bot, 'bottom', { off: 2.1, h: 0.85 });
      for (const [hx, hy] of o.holes) p.hole(X(hx), Z(hy), 1.6);
      // legend bar right under the rotated pin names (they end about 0.19" below the header row)
      p.rect(X(o.digital[0]), Z(1.765), o.digital[1] * IN, 0.25, { fill: '#f2f1ec' });
      p.text('DIGITAL (PWM ~)', X(o.digital[0]), Z(1.71), 1.0);
      p.text('ANALOG IN', X(o.analog), Z(0.72), 0.9);
      p.text('L', X(1.13), Z(1.62), 0.9, { align: 'right' });
      p.text('TX', X(1.13), Z(1.52), 0.9, { align: 'right' });
      p.text('RX', X(1.13), Z(1.42), 0.9, { align: 'right' });
      p.text('ON', X(o.on[0] - 0.08), Z(o.on[1]), 0.9, { align: 'right' });
      p.text('RESET', X(0.5), Z(1.72), 0.85);
      p.text('ICSP', X(o.icsp[0] - 0.16), Z(o.icsp[1]), 0.9, { rot: -90 });
      p.text(o.title, X(o.titleAt[0]), Z(o.titleAt[1]), 2.4, { weight: 700 });
      p.text(o.subtitle, X(o.titleAt[0]), Z(o.titleAt[1] - 0.13), 1.1, { weight: 500 });
      o.silk?.(p, right, X, Z);
    },
  });
  // the board rests on its solder joints
  for (const [fx, fz] of [[-w / 2 + 4, -d / 2 + 4], [w / 2 - 4, -d / 2 + 4], [-w / 2 + 4, d / 2 - 4], [w / 2 - 4, d / 2 - 4]]) b.box(2.4, 1.4, 2.4, M.tin(), fx, 0, fz);
  femaleHeader(b, top);
  femaleHeader(b, bot);
  femaleHeader(b, [{ x: X(o.botX[0] - 0.1), z: Z(0.1) }]);          // the unlabelled spare pin next to IOREF
  femaleHeader(b, right);
  // USB-B and barrel jack overhanging the left edge, the 5 V regulator and its capacitors
  b.push(-w / 2 - 6.3, y, Z(1.5)); usbB(b); b.pop();
  b.push(-w / 2 - 1.8, y, Z(0.41)); barrelJack(b); b.pop();
  sot223(b, X(0.6), Z(0.21), { text: '1117\n5.0' });
  vcap(b, X(1.04), Z(0.62), { r: 3.1, h: 5.4 });
  vcap(b, X(0.74), Z(0.88), { r: 3.1, h: 5.4 });
  // USB-serial chip with its crystal, reset button, ICSP header (decorative: not a manifest pin)
  qfn(b, X(0.88), Z(1.45), 5, { ry: Math.PI / 4, text: '16U2' });
  crystal(b, X(0.95), Z(1.15));
  sot23(b, X(0.95), Z(1.75), 5);
  resetButton(b, tact(b, X(0.5), Z(1.9), { kind: '6', cap: '#c9473b' }));
  maleHeader(b, [0, 1, 2].flatMap(r => [0, 1].map(c => ({ x: X(o.icsp[0]) + (c - 0.5) * PITCH, z: Z(o.icsp[1]) + (r - 1) * PITCH }))));
  o.parts(b, X, Z);
  boardLeds(b, {
    builtin: smdLed(b, X(1.2), Z(1.62), 'yellow', { ry: Math.PI / 2 }),
    tx: smdLed(b, X(1.2), Z(1.52), 'yellow', { ry: Math.PI / 2 }),
    rx: smdLed(b, X(1.2), Z(1.42), 'yellow', { ry: Math.PI / 2 }),
    power: smdLed(b, X(o.on[0]), Z(o.on[1]), 'green'),
  });
}

const UNO_TOP = [0.84, 0.94, 1.04, 1.14, 1.24, 1.34, 1.44, 1.54, 1.64, 1.74, 1.9, 2.0, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6];
const UNO_BOT = [1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.0, 2.1, 2.2, 2.3, 2.4, 2.5];

const uno = {
  build(b) {
    shieldBoard(b, {
      w: 2.7 * IN, d: 2.1 * IN, topX: UNO_TOP, botX: UNO_BOT, holes: [[0.55, 0.1], [0.6, 2.0], [2.6, 0.3], [2.6, 1.4]],
      digital: [2.05, 1.0], analog: 2.25, on: [2.35, 1.38], icsp: [2.55, 1.05], title: 'R3', subtitle: '328P · 16 MHz · 5 V', titleAt: [1.55, 1.12],
      parts(b, X, Z) {
        dip(b, X(1.92), Z(0.6), 28, { socket: true, text: 'ATMEGA328P' });
        crystal(b, X(1.98), Z(1.08), { kind: 'smd' });
        smds(b, [[X(1.45), Z(1.25), 'r'], [X(1.5), Z(1.25), 'r'], [X(1.55), Z(1.25), 'c'], [X(2.2), Z(1.3), 'c', Math.PI / 2], [X(2.27), Z(1.3), 'r', Math.PI / 2],
          [X(0.25), Z(0.98), 'd'], [X(1.32), Z(0.84), 'r', Math.PI / 2]]);
      },
    });
  },
};

const mega = {
  build(b) {
    const topX = [...UNO_TOP, 2.8, 2.9, 3.0, 3.1, 3.2, 3.3, 3.4, 3.5];
    const botX = [...UNO_BOT.slice(0, 7), ...Array.from({ length: 8 }, (_, k) => 2.0 + k * 0.1), ...Array.from({ length: 8 }, (_, k) => 2.9 + k * 0.1)];
    shieldBoard(b, {
      w: 4.0 * IN, d: 2.1 * IN, topX, botX, holes: [[0.55, 0.1], [0.6, 2.0], [2.6, 0.3], [2.6, 1.4], [3.65, 2.0]],
      digital: [2.05, 1.0], analog: 2.8, on: [2.75, 1.4], icsp: [3.45, 1.05], title: 'MEGA', subtitle: '2560 · 16 MHz · 5 V', titleAt: [1.4, 0.5],
      // 2 × 18 double header at the right end: even pins on the inner column, odd ones on the edge column
      right: (b, X, Z) => hdr(b, 'right').map((id, k) => ({ id, x: X(3.8 + (k % 2) * 0.1), z: Z(1.95) + Math.floor(k / 2) * PITCH })),
      silk(p, right, X, Z) {
        right.forEach((q, k) => {
          const s = /^D(\d+)/.exec(q.id)?.[1] ?? (q.id.startsWith('GND') ? 'GND' : '5V');
          if (k % 2 === 0) p.text(s, q.x - 2.0, q.z, 0.85, { align: 'right' });
          else p.text(s, q.x + 1.55, q.z, 0.7, { align: 'left' });
        });
        p.rect(X(3.15), Z(1.765), 0.75 * IN, 0.25, { fill: '#f2f1ec' });
        p.text('COMMUNICATION', X(3.15), Z(1.71), 1.0);
      },
      parts(b, X, Z) {
        qfp(b, X(2.05), Z(1.0), 14, 25, { ry: Math.PI / 4, text: 'ATMEGA2560\n16AU' });
        crystal(b, X(2.85), Z(1.0), { kind: 'smd' });
        smds(b, [[X(1.5), Z(1.4), 'c'], [X(1.57), Z(1.4), 'c'], [X(2.6), Z(1.38), 'r'], [X(2.66), Z(1.38), 'r'], [X(2.6), Z(0.62), 'c', Math.PI / 2],
          [X(1.5), Z(0.6), 'r'], [X(3.1), Z(0.85), 'c'], [X(3.17), Z(0.85), 'r'], [X(0.25), Z(0.98), 'd']]);
      },
    });
  },
};

// ---------- breadboard-friendly dev boards: two rows of male pins pointing up ----------
function devBoard(b, o) {
  const L = hdr(b, 'left'), R = hdr(b, 'right'), n = Math.max(L.length, R.length);
  const z0 = o.zc - ((n - 1) * PITCH) / 2;
  const left = row(b, L, -o.rowX, z0, 0, PITCH), right = row(b, R, o.rowX, z0, 0, PITCH);
  firstWord(left); firstWord(right);
  if (o.names) for (const p of [...left, ...right]) if (o.names[p.id]) p.label = o.names[p.id];
  const y = pcb(b, {
    w: o.w, d: o.d, t: o.t ?? 1.6, y: 0, z: o.pz || 0, color: o.color, r: o.r ?? 1, traces: o.traces ?? 18, key: b.type,
    silk: p => {
      const lo = { off: o.labelOff ?? 2.0, h: o.labelH ?? 1.0 };
      p.pinLabels(left.map(q => ({ ...q, z: q.z - (o.pz || 0) })), 'left', lo);
      p.pinLabels(right.map(q => ({ ...q, z: q.z - (o.pz || 0) })), 'right', lo);
      o.silk?.(p);
    },
  });
  maleHeader(b, left);
  maleHeader(b, right);
  return y;
}

const nano = {
  build(b) {
    const y = devBoard(b, {
      w: 18, d: 43.2, pz: 0.9, zc: 0.9, rowX: 0.3 * IN, color: 'blue', labelH: 0.85, labelOff: 1.6,
      names: { RST1: 'RST', RST2: 'RST', D0: 'RX0', D1: 'TX1', AREF: 'REF' },
      silk: p => {
        p.text('RESET', 0, -6.2, 0.8);
        for (const x of [-2.54, 0, 2.54]) for (const z of [17.6, 20.1]) p.pad(x, z - 0.9, 1.3, 1.3, { round: true });
        p.text('ICSP', 0, 15.6, 0.75);
      },
    });
    b.push(0, y, -21.6 - 0.7, -Math.PI / 2); usbMini(b); b.pop();
    qfp(b, 0, 5.5, 7, 8, { pitch: 0.8, ry: Math.PI / 4, text: '328P' });
    crystal(b, 0, 12, { kind: 'smd' });
    const cap = tact(b, 0, -4.2, { kind: 'smd', ry: Math.PI / 2, cap: '#e8e8e4' });
    resetButton(b, cap);
    sot23(b, -3.2, 10.6);
    smds(b, [[-3.4, 1, 'c'], [3.4, 1, 'c'], [-3.6, -1, 'r', Math.PI / 2], [3.6, -1.2, 'r', Math.PI / 2], [3.3, 9.5, 'c'], [-3.3, 13.5, 'r']]);
    const leds = {
      tx: smdLed(b, -3, -10.5, 'red', { ry: Math.PI / 2 }), rx: smdLed(b, -1, -10.5, 'red', { ry: Math.PI / 2 }),
      power: smdLed(b, 1, -10.5, 'blue', { ry: Math.PI / 2 }), builtin: smdLed(b, 3, -10.5, 'orange', { ry: Math.PI / 2 }),
    };
    boardLeds(b, leds);
  },
};

// ESP-WROOM-32 / ESP-12 style module: thin module PCB, tin shield, printed antenna meander at the top (−Z) end
function rfModule(b, cx, cz, o) {
  const y = b.top, w = o.w, d = o.d;
  b.box(w, 0.8, d, M.plastic(o.pcb || '#1a1d24', 0.5), cx, y, cz);
  const ant = decal(`ant:${o.text}`, 256, Math.round((256 * o.antD) / w), (g, W, H) => {
    g.fillStyle = o.pcb || '#1a1d24'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#c9a85a'; g.lineWidth = W * 0.022; g.beginPath();
    const n = 7, x0 = W * 0.1, x1 = W * 0.9;
    g.moveTo(x0, H * 0.92);
    for (let i = 0; i < n; i++) { const x = x0 + ((x1 - x0) * i) / (n - 1); g.lineTo(x, H * 0.15); if (i < n - 1) { g.lineTo(x + (x1 - x0) / (n - 1) / 2, H * 0.15); g.lineTo(x + (x1 - x0) / (n - 1) / 2, H * 0.8); g.lineTo(x + (x1 - x0) / (n - 1), H * 0.8); } }
    g.stroke();
  }, { rough: 0.45 });
  b.add(planeUp(w, o.antD), ant, cx, y + 0.82, cz - d / 2 + o.antD / 2);
  const sd = d - o.antD - 1.2, sz = cz - d / 2 + o.antD + 0.6 + sd / 2;
  b.box(w - 2, o.h ?? 2.4, sd, M.metal('#c4c8cd', 0.38), cx, y + 0.8, sz);
  const lbl = decal(`can:${o.text}`, 256, Math.round((256 * sd) / (w - 2)), (g, W, H) => {
    g.fillStyle = 'rgba(40,44,50,0.75)'; g.textAlign = 'center'; g.textBaseline = 'middle';
    o.text.split('\n').forEach((s, i, a) => { g.font = `${i ? 500 : 700} ${W * (i ? 0.075 : 0.105)}px ${FONT}`; g.fillText(s, W / 2, H / 2 + (i - (a.length - 1) / 2) * W * 0.13); });
  }, { transparent: true, rough: 0.4, metal: 0.6 });
  b.add(planeUp(w - 2.4, sd - 0.4), lbl, cx, y + 0.8 + (o.h ?? 2.4) + 0.02, sz);
  // castellated pads along both long sides
  for (let k = 0; k < Math.floor((d - o.antD) / 1.27) - 1; k++) for (const s of [-1, 1]) b.box(0.7, 0.85, 0.9, M.gold(), cx + s * (w / 2 - 0.3), y, sz - sd / 2 + 0.8 + k * 1.27);
}

const esp32 = {
  build(b) {
    const y = devBoard(b, {
      w: 28, d: 51.5, zc: 4.5, rowX: 0.45 * IN, color: 'black', traces: 24,
      silk: p => {
        p.text('ESP32', 0, 7.6, 1.2, { weight: 700 });
      },
    });
    rfModule(b, 0, -12.75, { w: 18, d: 25.5, antD: 6.2, text: 'ESP32-WROOM-32\nWi-Fi + BT · 4 MB' });
    b.push(0, y, 25.75 + 1.0, Math.PI / 2); usbMicro(b); b.pop();
    sot223(b, -2.6, 13.5, { text: '1117\n3.3', ry: Math.PI / 2 });
    qfn(b, 2.6, 13.5, 4.4, { text: 'UART' });
    const en = tact(b, -6.5, 21.5, { kind: 'smd', cap: '#d9d9d4' });
    const boot = tact(b, 6.5, 21.5, { kind: 'smd', cap: '#d9d9d4' });
    resetButton(b, en);
    bootButton(b, boot);
    smds(b, [[-1.5, 16.5, 'r'], [1.5, 16.5, 'r'], [-8.5, 10, 'c', Math.PI / 2], [8.5, 9.5, 'c', Math.PI / 2], [0, 10, 'd']]);
    boardLeds(b, { power: smdLed(b, -2.2, 19, 'red'), builtin: smdLed(b, 2.2, 19, 'blue') });
  },
};

const esp32c3 = {
  build(b) {
    const y = devBoard(b, {
      w: 18, d: 22.5, zc: 0.8, rowX: 0.3 * IN, color: 'navy', t: 1.2, labelH: 0.9, traces: 8,
      silk: p => { p.text('B', -3, -5.2, 0.7); p.text('R', 3, -5.2, 0.7); },
    });
    b.push(0, y, -11.25 - 1.0, -Math.PI / 2); usbC(b); b.pop();
    qfn(b, 0, 1.6, 5, { text: 'C3' });
    crystal(b, -2.6, 5.6, { kind: 'smd' });
    b.box(3.2, 1.0, 1.6, M.plastic('#e6e2d6', 0.5), 1.8, y, 9.6);        // ceramic chip antenna
    const boot = tact(b, -3, -3.2, { kind: 'smd', cap: '#d9d9d4' });
    const rst = tact(b, 3, -3.2, { kind: 'smd', cap: '#d9d9d4' });
    bootButton(b, boot);
    resetButton(b, rst);
    smds(b, [[3.6, 4.2, 'c', Math.PI / 2], [-4, 8.6, 'r'], [4, 6.8, 'c']]);
    boardLeds(b, { power: smdLed(b, -4.1, 1.6, 'red', { ry: Math.PI / 2 }), builtin: smdLed(b, 4.1, 1.6, 'blue', { ry: Math.PI / 2 }) });
  },
};

const esp8266 = {
  build(b) {
    const y = devBoard(b, {
      w: 31, d: 58, zc: 5, rowX: 0.55 * IN, color: 'black', traces: 26,
      silk: p => {
        p.text('RST', -8, 19.8, 1.0); p.text('FLASH', 8, 19.8, 1.0);
        p.text('ESP8266', 0, 2.6, 1.3, { weight: 700 });
      },
    });
    rfModule(b, 0, -17.5, { w: 16, d: 24, antD: 7, pcb: '#1f3c86', text: 'ESP-12E\n802.11 b/g/n' });
    b.push(0, y, 29 + 1.0, Math.PI / 2); usbMicro(b); b.pop();
    soic(b, 0, 10.5, 16, { text: 'CH340G' });
    sot223(b, -6.5, 17, { text: '1117\n3.3' });
    crystal(b, 7.5, 13, { kind: 'smd' });
    const rst = tact(b, -8, 23.5, { kind: '6', cap: '#2a2b2e' });
    const flash = tact(b, 8, 23.5, { kind: '6', cap: '#2a2b2e' });
    resetButton(b, rst);
    b.control('flash', flash, { control: 'button', key: 'flash' });
    smds(b, [[-4, 5.5, 'r'], [4, 5.5, 'r'], [-1, 17, 'c'], [1.5, 17, 'c'], [5, 20, 'd', Math.PI / 2]]);
    boardLeds(b, { builtin: smdLed(b, 5.4, -4.2, 'blue') });
  },
};

// Raspberry Pi Pico and Pico W: the same 21 × 51 mm board and 40 pins. The W moves the RP2040 up a little, puts the
// CYW43439 radio under a shield can with the PCB antenna at the far end, and moves the 3-pin SWD debug header from that
// end to the middle of the board. The real boards print the GP names on the back; here they are on the front, where a
// builder looks for them, and the parts keep clear of the two label columns (|x| < 3.9 mm).
const DEBUG = [['SWCLK', -2.54], ['GND', 0], ['SWDIO', 2.54]];
const thPad = () => geo('thPad', () => new THREE.RingGeometry(0.5, 0.82, 20).rotateX(-Math.PI / 2));
function rp2040Board(b, wifi) {
  const dz = wifi ? 10.2 : 24.0, chipZ = wifi ? 0.6 : 2.2, names = wifi ? 1.85 : -1.75;
  const y = devBoard(b, {
    w: 21, d: 51, zc: 0, rowX: 0.35 * IN, color: 'green', traces: wifi ? 16 : 22, labelH: 0.72, names: { ADC_VREF: 'VREF' },
    silk: p => {
      p.text('BOOTSEL', -1.2, -12.9, 0.65); p.text('LED', 4.0, -20, 0.65, { align: 'right' });
      // the debug header: a white outline, the signal name next to each through-hole pad
      p.rect(0, dz, 3 * PITCH + 0.5, 2.3, { r: 0.4 });
      for (const [s, x] of DEBUG) p.text(s, x, dz + names, 0.46);
      p.text('DEBUG', 0, wifi ? dz - 1.75 : dz - 2.85, 0.6);
      if (!wifi) { p.text('RP2040', 0, 12.5, 1.1, { weight: 700 }); return; }
      // PCB trace antenna at the far end: a meander under the solder mask inside its keep-out outline
      const tc = shade(SOLDER.green, 1.5);
      p.rect(0, 23.0, 7.6, 4.5, { r: 0.3, stroke: shade(SOLDER.green, 1.3), lw: 0.14 });
      const pts = [[-3.4, 25.0]];
      for (let i = 0; i < 5; i++) { const x = -3.4 + i * 1.5; pts.push([x, 21.3], [x + 0.75, 21.3], [x + 0.75, 24.5], [x + 1.5, 24.5]); }
      p.line(pts.slice(0, -2), { color: tc, lw: 0.34 });
    },
  });
  b.push(0, y, -25.5 - 1.3, -Math.PI / 2); usbMicro(b); b.pop();
  qfn(b, 0, chipZ, 7, { text: 'RP2\n2040' });
  soic(b, 0, -7.6, 8, { text: 'FLASH' });
  const bootsel = tact(b, -1.2, -15.6, { kind: 'smd', cap: '#f0f0ec', ry: Math.PI / 2 });
  b.control('bootsel', bootsel, { control: 'button', key: 'bootsel' });
  boardLeds(b, { builtin: smdLed(b, 5.4, -20, 'green') });
  // SWD debug header: three plated through-holes (no pins fitted, as shipped)
  for (const [, x] of DEBUG) {
    b.add(thPad(), M.gold(), x, y + 0.03, dz);
    b.add(disc(0.5, 16), M.dark(), x, y + 0.02, dz);
  }
  if (!wifi) {
    crystal(b, -1.6, 9.6, { kind: 'smd' });
    qfn(b, 2.6, 15, 2.4);
    smds(b, [[3.2, 9.5, 'c'], [-3.2, 7.2, 'c'], [3.0, -3, 'r', Math.PI / 2], [-3.0, -2.5, 'c', Math.PI / 2], [2, 17.6, 'd'], [-2, 17.6, 'c']]);
    return;
  }
  crystal(b, -2.0, 6.3, { kind: 'smd' });
  qfn(b, 2.3, 6.3, 2.0);                                                    // buck-boost regulator
  smds(b, [[3.2, -3.6, 'r', Math.PI / 2], [-3.0, -3.2, 'c', Math.PI / 2], [0.4, 6.4, 'c', Math.PI / 2], [-3.3, 1.6, 'c', Math.PI / 2], [3.3, 1.4, 'c', Math.PI / 2]]);
  // the radio under its shield can: drawn tin-plate lid on a soldered fence, pick-up dimple, faint etched marking
  const cz = 16.5, cw = 7.4, cd = 7.2, ch = 1.15;
  b.add(box(cw + 0.3, 0.2, cd + 0.3), M.tin(), 0, y + 0.1, cz);
  b.add(rbox(cw, ch, cd, 0.22), M.metal('#c6cacf', 0.56), 0, y, cz);                 // satin: no glint on the rounded edge
  b.add(disc(0.8, 20), M.metal('#b2b7bd', 0.3), 0, y + ch + 0.015, cz + 2.2);
  b.add(planeUp(cw - 1.4, 3.0), decal('picowCan', 256, 140, (g, W, H) => {
    g.fillStyle = 'rgba(70,76,84,0.55)'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${W * 0.17}px ${FONT}`; g.fillText('2.4 GHz', W / 2, H * 0.34);
    g.font = `600 ${W * 0.115}px ${FONT}`; g.fillText('WIRELESS', W / 2, H * 0.74);
  }, { transparent: true, rough: 0.45, metal: 0.6 }), 0, y + ch + 0.02, cz - 1.2);
}
const pico = { build: b => rp2040Board(b, false) };
const picow = { build: b => rp2040Board(b, true) };

export const BOARD_VIEWS = { uno, nano, mega, esp32, esp32c3, esp8266, pico, picow };
// Uno header x positions in inches from the left edge (the tests check the views against them)
export const UNO_GRID = { top: UNO_TOP, bottom: UNO_BOT };
