// Robotics Lab — power, basic parts and wiring views (the Bluetooth modules are in modules-comms.js).
// Batteries end in leads with tinned tips (or an XT60 plug); regulator modules have solder pads (attach on the pad);
// bare through-hole parts stand on their legs with the attach points at the feet, splayed to the 2.54 mm grid so they
// also fit a breadboard. Labels are generic: values and ratings only, no brands.
import * as THREE from 'three';
import {
  M, PITCH, pcb, crow, hdr, maleHeader, screwTerminal, termRow, soic, sot23, sot223, dpak, smds, ecap, trimpot,
  inductor, smdLed, powerLed, box, cyl, rbox, lathe, disc, planeUp, planeZ, decal, dynCanvas, canvasTex, mat, lead, sticker,
  xt60, usbC, stadium, geo, FONT,
} from './materials.js';
import { seg7, SEG_CHARS } from './modules-displays.js';
import { resBands } from '../../sim/look.js';

const DEG = Math.PI / 180;
const on = dev => !!dev?.status?.powered;
const RED = '#c8282d', BLACK = '#1e1f22';

// a solder pad with a hole; the wire attaches on the pad (normal +Y)
function pads(b, list) {
  for (const p of list) {
    b.add(cyl(1.5, 1.5, 0.08, 20), M.tin(), p.x, b.top + 0.04, p.z);
    b.add(disc(0.6, 14), M.dark(), p.x, b.top + 0.09, p.z);
    b.pin(p.id, p.x, b.top + 0.1, p.z);
  }
}
// battery lead ending in a tinned tip: from (x0, y0, z0) towards (dx, dz), attach point at the tip
function batLead(b, id, color, x0, y0, z0, dx, dz, len = 10) {
  const tip = lead(b, [[x0, y0, z0], [x0 + dx * len * 0.45, Math.max(1.2, y0 * 0.6), z0 + dz * len * 0.45], [x0 + dx * len, 1.2, z0 + dz * len]], color, { r: 0.75, tipLen: 3.5 });
  b.pin(id, tip.x, tip.y, tip.z, [dx, 0, dz]);
}

// ---------- 9 V block standing upright, snap terminals on top ----------
const battery_9v = {
  build(b) {
    const W = 26.5, D = 17.5, H = 46.4;
    b.add(rbox(W, H, D, 1.6), M.plastic('#26282c', 0.45), 0, 0, 0);
    const wrap = decal('bat9v', 512, 900, (g, w, h) => {
      g.fillStyle = '#26282c'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#e07a1f'; g.fillRect(0, h * 0.12, w, h * 0.2);
      g.fillStyle = '#f3f1ea'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `800 ${w * 0.42}px ${FONT}`; g.fillText('9V', w / 2, h * 0.55);
      g.font = `600 ${w * 0.09}px ${FONT}`; g.fillText('ALKALINE · 6LR61', w / 2, h * 0.78);
      g.fillStyle = '#26282c'; g.font = `700 ${w * 0.09}px ${FONT}`; g.fillText('+', w * 0.2, h * 0.22); g.fillText('−', w * 0.8, h * 0.22);
    }, { rough: 0.4 });
    b.add(planeZ(W - 2, H - 3), wrap, 0, H / 2, D / 2 + 0.02);
    b.add(planeZ(W - 2, H - 3), wrap, 0, H / 2, -D / 2 - 0.02, Math.PI);
    b.add(rbox(W - 0.6, 0.6, D - 0.6, 0.25), M.metal('#a7acb2', 0.35), 0, H - 0.1, 0);
    // + is the small round stud, − the larger hexagonal socket
    const [px, nx] = [-6.35, 6.35], y = H + 0.5;
    b.add(cyl(2.8, 2.8, 1.2, 20), M.metal('#b8bdc3', 0.3), px, y + 0.6, 0);
    b.add(cyl(2.4, 2.9, 1.6, 20), M.metal('#c8ccd1', 0.25), px, y + 2, 0);
    b.add(lathe('snapNeg', [[2.6, 0], [4.2, 0], [4.2, 2.6], [3.2, 2.6], [3.2, 0.6], [2.6, 0.6]], 6), M.metal('#b8bdc3', 0.3), nx, y, 0, Math.PI / 6);
    b.pin('+', px, y + 2.8, 0);
    b.pin('-', nx, y + 2.6, 0);
  },
};

// AA / 18650 cell lying along an axis; wrap colours and text are generic
// wrap texture: u runs round the cell, v along it (v = 1 at the + end); the text runs along the cell on both sides
function cellMat(kind) {
  return decal(`cell:${kind}`, 256, 512, (g, w, h) => {
    const k = kind === 'aa' ? { bg: '#1f7a46', band: '#d9b84a', text: 'AA  1.5 V' } : { bg: '#2f62c8', band: '#e9e6dc', text: '18650  3.7 V  2600 mAh' };
    g.fillStyle = k.bg; g.fillRect(0, 0, w, h);
    g.fillStyle = k.band; g.fillRect(0, 0, w, h * 0.1);
    g.fillStyle = '#f5f3ec'; g.font = `700 ${w * 0.075}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const u of [0.25, 0.75]) { g.save(); g.translate(w * u, h * 0.52); g.rotate(-Math.PI / 2); g.fillText(`+  ${k.text}`, 0, 0); g.restore(); }
  }, { rough: 0.35 });
}
// a cell along X (+ end towards +X when dir = 1) with its axis at height y
function cellX(b, kind, x, y, z, len, r, dir = 1) {
  const g = geoCell(len, r);
  b.add(g, cellMat(kind), x, y, z, 0, 0, dir > 0 ? -Math.PI / 2 : Math.PI / 2);
  b.add(cyl(r * 0.32, r * 0.32, 1.2, 16), M.metal('#c9cdd2', 0.3), x + dir * (len / 2 + 0.5), y, z, 0, 0, Math.PI / 2);
}
// v follows the axial position (a plain lathe spreads v evenly over the profile points and squeezes the wrap)
const geoCell = (len, r) => geo(`cell:${len}:${r}`, () => {
  const g = new THREE.LatheGeometry([[0, -len / 2], [r * 0.9, -len / 2], [r, -len / 2 + 0.6], [r, len / 2 - 0.6], [r * 0.9, len / 2], [0, len / 2]].map(([a, c]) => new THREE.Vector2(a, c)), 32);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setY(i, p.getY(i) / len + 0.5);
  return g;
});
const battery_aa4 = {
  build(b) {
    // 4 × AA side by side, in series (alternating directions), in an open black holder; leads leave the −Z end
    const W = 62, D = 58, H = 15, r = 7.25;
    b.box(W, 1.6, D, M.plastic('#1a1b1d', 0.6), 0, 0, 0);
    for (const s of [-1, 1]) { b.box(W, H - 3, 1.6, M.plastic('#1a1b1d', 0.6), 0, 0, s * (D / 2 - 0.8)); b.box(1.6, H - 3, D, M.plastic('#1a1b1d', 0.6), s * (W / 2 - 0.8), 0, 0); }
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 14.6, dir = i % 2 ? 1 : -1;
      b.push(x, 1.6 + r, 0, Math.PI / 2);
      cellX(b, 'aa', 0, 0, 0, 50.5, r, dir);
      b.pop();
      b.add(cyl(3.2, 3.2, 3, 12), M.steel(), x, 1.6 + r, dir * 26.7, 0, Math.PI / 2);     // spring on the − end
    }
    batLead(b, '+', RED, -3, 4, -D / 2, 0, -1, 12);
    batLead(b, '-', BLACK, 3, 4, -D / 2, 0, -1, 12);
  },
};
function cellHolder(b, n) {
  const L = 77, r = 9.25, pitch = 21;
  for (let k = 0; k < n; k++) {
    const z = (k - (n - 1) / 2) * pitch;
    b.box(L, 3, 20.5, M.plastic('#1a1b1d', 0.6), 0, 0, z);
    for (const s of [-1, 1]) b.box(2, 14, 20.5, M.plastic('#1a1b1d', 0.6), s * (L / 2 - 1), 0, z);
    for (const s of [-1, 1]) b.box(L - 4, 7, 1.2, M.plastic('#1a1b1d', 0.6), 0, 3, z + s * 9.6);
    cellX(b, '18650', 0, 3 + r, z, 65, r, k % 2 ? -1 : 1);
  }
  const zs = n === 1 ? [-3, 3] : [-pitch / 2 - 3, pitch / 2 + 3];
  batLead(b, '+', RED, -L / 2, 5, zs[0], -1, 0, 12);
  batLead(b, '-', BLACK, -L / 2, 5, zs[1], -1, 0, 12);
}
const cell_18650 = { build: b => cellHolder(b, 1) };
const pack_18650_2s = { build: b => cellHolder(b, 2) };

// LiPo pack: soft wrapped pack, thick main leads to an XT60 plug at −X, thin balance lead with a white JST-XH plug
function lipo(b, cells) {
  const W = 105, D = 34, H = cells === 3 ? 25 : 18;
  b.add(rbox(W, H, D, 2.5), M.plastic('#1d2c5a', 0.4), 0, 0, 0);
  sticker(b, `lipo${cells}`, W - 10, D - 6, 0, H + 0.02, 0, p => {
    p.rect(0, 0, W - 10, D - 6, { fill: '#1d2c5a' });
    p.rect(-W / 2 + 22, 0, 26, D - 6, { fill: '#f0c419' });
    p.text(`${cells}S`, -W / 2 + 22, -4, 8, { weight: 800, color: '#1d2c5a' });
    p.text('LiPo', -W / 2 + 22, 6, 4, { weight: 700, color: '#1d2c5a' });
    p.text(`${(cells * 3.7).toFixed(1)} V  2200 mAh  25C`, 14, -5, 3.2, { weight: 700, color: '#f2f1ec' });
    p.text(`${(cells * 4.2).toFixed(1)} V max · do not discharge below ${(cells * 3.3).toFixed(1)} V`, 14, 3, 1.9, { weight: 500, color: '#c9d0e6' });
  });
  const y = H / 2, xp = -W / 2 - 30;
  lead(b, [[-W / 2, y, -3.6], [-W / 2 - 10, y * 0.7, -4], [-W / 2 - 22, 4, -3.6], [xp + 16, 4, -3.6]], RED, { r: 1.6, tip: false });
  lead(b, [[-W / 2, y, 3.6], [-W / 2 - 10, y * 0.7, 4.2], [-W / 2 - 22, 4, 3.6], [xp + 16, 4, 3.6]], BLACK, { r: 1.6, tip: false });
  b.push(xp, 0, 0); xt60(b); b.pop();
  b.pin('+', xp, 4, -3.6, [-1, 0, 0]);
  b.pin('-', xp, 4, 3.6, [-1, 0, 0]);
  // balance lead: one black plus one red per cell
  const cols = [BLACK, ...Array(cells).fill(RED)], bz = D / 2 - 6;
  cols.forEach((c, k) => lead(b, [[-W / 2, y, bz - k * 2.5 + 2], [-W / 2 - 8, 2, bz + 6 - k * 2.5], [-W / 2 + 6, 1.2, D / 2 + 10 - k * 2.5]], c, { r: 0.6, tip: false }));
  b.box((cells + 1) * 2.5 + 2, 5, 5.6, M.plastic('#efede6', 0.5), -W / 2 + 10, 0, D / 2 + 12);
}
const lipo_2s = { build: b => lipo(b, 2) };
const lipo_3s = { build: b => lipo(b, 3) };

// ---------- TP4056 charger with protection: USB-C in, red = charging, blue = charged ----------
const tp4056 = {
  key: P => String(!!P.usb),
  build(b, P) {
    const L = [{ id: 'IN+', x: -10.6, z: -6.6 }, { id: 'IN-', x: -10.6, z: 6.6 }];
    const R = hdr(b, 'right').map((id, k) => ({ id, x: 11.2, z: [-6.6, -2.2, 2.2, 6.6][k] }));
    const y = pcb(b, {
      w: 26, d: 17, color: 'blue', r: 0.8, traces: 8,
      silk: p => {
        p.text('IN+', -8, -6.6, 0.75, { align: 'left' }); p.text('IN−', -8, 6.6, 0.75, { align: 'left' });
        R.forEach(q => p.text(q.id.replace('-', '−'), 9.2, q.z, 0.65, { align: 'right' }));
      },
    });
    pads(b, [...L, ...R]);
    b.push(-14.2, y, 0); usbC(b); b.pop();
    soic(b, -1, 0, 8, { text: 'TP4056', ry: Math.PI / 2 });
    sot23(b, 3.8, -3.5, 6);
    soic(b, 3.8, 2.5, 8, { pitch: 0.65, w: 3, h: 1, text: '8205A' });
    smds(b, [[-5.6, -2.4, 'r', Math.PI / 2], [-5.6, 2.4, 'r', Math.PI / 2], [1.6, -6, 'c'], [1.6, 6, 'r']]);
    if (P.usb) {
      // a USB-C charger cable plugged in
      b.push(-14.2, y, 0, Math.PI);
      b.add(stadium(7, 8.2, 2.5), M.metal('#aeb3b9', 0.55), 1.2, 1.6, 0);   // satin shell, like the socket
      b.add(rbox(14, 6.4, 12, 1.6), M.plastic('#2b2c30', 0.5), 11.5, -1.6, 0);
      b.add(cyl(2, 2, 16, 14), M.plastic('#202124', 0.6), 26, 1.6, 0, 0, 0, Math.PI / 2);
      b.pop();
    }
    const red = smdLed(b, -4.2, -6.3, 'red'), blue = smdLed(b, -4.2, 6.3, 'blue');
    b.on(dev => {
      const ph = dev.state?.phase;
      red.set(ph === 'pre' || ph === 'cc' || ph === 'cv' ? 1 : 0);
      blue.set(ph === 'done' ? 1 : 0);
    });
  },
};

// ---------- DC-DC and linear regulator modules ----------
const lm2596 = {
  build(b) {
    const pl = [{ id: 'IN+', x: -19, z: -7.4 }, { id: 'IN-', x: -19, z: 7.4 }, { id: 'OUT+', x: 19, z: -7.4 }, { id: 'OUT-', x: 19, z: 7.4 }];
    pcb(b, { w: 43, d: 21, color: 'blue', r: 1, traces: 10, silk: p => { pl.forEach(q => p.text(q.id.replace('-', '−'), q.x, q.z * 0.58, 0.85)); p.text('LM2596 DC-DC', 0, -9.6, 0.85); } });
    pads(b, pl);
    dpak(b, -7, -2.5, { w: 10, d: 8.5, leads: [-3.4, -1.7, 0, 1.7, 3.4], text: 'LM2596S\nADJ' });
    inductor(b, 3.2, -3, 10, 7, { text: '330' });
    ecap(b, -11.5, 6.4, { r: 4, h: 10 });
    ecap(b, 13.5, 5.2, { r: 4, h: 10 });
    trimpot(b, 2.5, 7.5, '3296');
    smds(b, [[-3.6, 5.6, 'd', 0]], { size: 'big' });
    powerLed(b, 15, -7.8, 'red');
  },
};
const mt3608 = {
  build(b) {
    const pl = [{ id: 'VIN+', x: -16, z: -5.5 }, { id: 'VIN-', x: -16, z: 5.5 }, { id: 'VOUT+', x: 16, z: -5.5 }, { id: 'VOUT-', x: 16, z: 5.5 }];
    pcb(b, { w: 36, d: 17, color: 'blue', r: 1, traces: 6, silk: p => { pl.forEach(q => p.text(q.id.replace('-', '−'), q.x + (q.x < 0 ? 2.6 : -2.6), q.z, 0.75, { align: q.x < 0 ? 'left' : 'right' })); } });
    pads(b, pl);
    sot23(b, -2, 2.5, 6);
    inductor(b, -6.5, -2.5, 5.8, 3, { text: '220' });
    trimpot(b, 5, -2.2, '3296');
    smds(b, [[3, 4.5, 'd'], [-8.6, 2.6, 'c', Math.PI / 2], [9.5, 3.5, 'c', Math.PI / 2], [0, 6, 'r']], { size: 'big' });
  },
};
const ams1117 = {
  build(b) {
    const pins = crow(b, hdr(b, 'left'), -9.5, 0, 'z');
    pcb(b, { w: 22, d: 11, color: 'blue', r: 0.6, traces: 3, silk: p => p.pinLabels(pins, 'left', { off: 1.8, h: 0.8 }) });
    maleHeader(b, pins);
    sot223(b, 2.5, -0.5, { text: 'AMS1117\n3.3', ry: Math.PI / 2 });
    smds(b, [[7.6, -3, 'c'], [7.6, 3, 'c'], [-1.6, 3.9, 'r']], { size: 'big' });
    powerLed(b, -1.6, -3.9, 'red');
  },
};
const ubec = {
  build(b) {
    b.add(rbox(36, 8, 18, 2.5), M.plastic('#26282c', 0.45), 0, 0, 0);
    sticker(b, 'ubec', 26, 12, 0, 8.02, 0, p => {
      p.rect(0, 0, 26, 12, { fill: '#e9e7e0', r: 1 });
      p.text('UBEC', 0, -2.6, 3, { weight: 800, color: '#26282c' });
      p.text('IN 6–25 V · OUT 5 V 3 A', 0, 2.6, 1.6, { weight: 600, color: '#26282c' });
    });
    batLead(b, 'IN+', RED, -18, 4, -2, -1, 0, 12);
    batLead(b, 'IN-', BLACK, -18, 4, 2, -1, 0, 12);
    batLead(b, 'OUT+', RED, 18, 4, -2, 1, 0, 12);
    batLead(b, 'OUT-', BLACK, 18, 4, 2, 1, 0, 12);
  },
};

// ---------- enclosed 5 V mains supply: perforated case, barrier strip on the +X end ----------
const perforated = () => mat('perforated', () => {
  const map = canvasTex('perforated', 128, 128, (g, w) => {
    g.fillStyle = '#b9bdc2'; g.fillRect(0, 0, w, w); g.fillStyle = '#2a2c30';
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { g.beginPath(); g.arc((i + 0.5 + (j % 2) * 0.5) * 16, (j + 0.5) * 16, 4.2, 0, Math.PI * 2); g.fill(); }
  }, { repeat: true });
  if (map) map.repeat.set(9, 6);
  return new THREE.MeshStandardMaterial({ color: map ? 0xffffff : '#b9bdc2', map, metalness: 0.8, roughness: 0.4 });
});
const psu_5v = {
  key: P => String(P.amps),
  build(b, P) {
    const W = 110, D = 78, H = 36, step = 16, bodyW = W - step;
    b.box(bodyW, H, D, M.metal('#b9bdc2', 0.42), -step / 2, 0, 0);
    b.add(planeUp(bodyW - 4, D - 4), perforated(), -step / 2, H + 0.02, 0);
    b.box(step, 6, D, M.metal('#b9bdc2', 0.42), W / 2 - step / 2, 0, 0);
    // barrier strip: +V +V −V −V ⏚ N L from −Z to +Z (that is left to right seen from the +X end)
    const names = ['+V', '+V', '−V', '−V', '⏚', 'N', 'L'], pitch = 9.5, x = W / 2 - step / 2;
    b.box(step - 3, 12, names.length * pitch + 2, M.plastic('#1b1c1f', 0.5), x - 0.5, 6, 0);
    names.forEach((_, k) => {
      const z = (k - (names.length - 1) / 2) * pitch;
      if (k) b.box(step - 3, 15, 1.2, M.plastic('#1b1c1f', 0.5), x - 0.5, 6, z - pitch / 2);
      b.add(cyl(2.6, 2.6, 1.6, 18), M.steel(), x, 18.8, z);
      b.add(box(0.5, 0.4, 3.8), M.dark(), x, 19.7, z, Math.PI / 4);
      b.add(box(0.5, 0.4, 3.8), M.dark(), x, 19.7, z, -Math.PI / 4);
      if (k === 0) b.pin('V+', x, 19.8, z);
      if (k === 2) b.pin('V-', x, 19.8, z);
    });
    sticker(b, 'psu-strip', 9, names.length * pitch, x - step / 2 - 12, H + 0.04, 0, p => {
      p.rect(0, 0, 9, names.length * pitch, { fill: '#eceae3' });
      names.forEach((s, k) => p.text(s, 0, (k - 3) * pitch, 2.4, { weight: 700, color: '#1b1c1f' }));
    });
    sticker(b, `psu-label:${P.amps}`, 60, 34, -step / 2 - 10, H + 0.04, 0, p => {
      p.rect(0, 0, 60, 34, { fill: '#eceae3', r: 1.5 });
      p.text('SWITCHING POWER SUPPLY', 0, -11, 2.6, { weight: 700, color: '#202124' });
      p.text(`OUTPUT  5 V ⎓ ${P.amps} A  (${5 * P.amps} W)`, 0, -4, 2.4, { weight: 600, color: '#202124' });
      p.text('INPUT  100–240 V ~ 50/60 Hz', 0, 2, 2.0, { weight: 500, color: '#202124' });
      p.text('Mains side: keep covered, never touch', 0, 9, 1.9, { weight: 600, color: '#a8222b' });
    });
    const led = smdLed(b, W / 2 - step - 3.5, -D / 2 + 6, 'green', { y: H, kind: 'dome' });
    trimpot(b, W / 2 - step - 3.5, -D / 2 + 14, 'smd', { y: H });
    b.on(dev => led.set(on(dev) ? 1 : 0));
  },
};

// ---------- bench supply: front panel with volt and amp meters, knobs and binding posts ----------
const bench_psu = {
  build(b) {
    const W = 130, D = 95, H = 60, fz = D / 2 + 0.1, cy = H / 2;
    b.add(rbox(W, H, D, 3), M.plastic('#2c3e5c', 0.45), 0, 0, 0);
    b.add(rbox(W - 6, H - 6, 3, 1), M.plastic('#1d1e22', 0.55), 0, 3, D / 2 - 2.9);
    // front panel print (painter z is "down" on a standing sticker: z = cy − y)
    sticker(b, 'bench-front', W - 8, H - 8, 0, cy, fz + 0.02, p => {
      p.rect(0, 0, W - 8, H - 8, { fill: '#202226' });
      p.text('DC POWER SUPPLY  0–30 V  0–5 A', 0, -23, 2.3, { weight: 700, color: '#d8dbe0' });
      p.text('VOLTS', -26, 4.6, 1.8, { weight: 700, color: '#ff6a5a' }); p.text('AMPS', 26, 4.6, 1.8, { weight: 700, color: '#6aff9a' });
      p.text('VOLTAGE', -40, 23.4, 1.6, { color: '#c0c4cb' }); p.text('CURRENT', -16, 23.4, 1.6, { color: '#c0c4cb' });
      p.text('CV', 6, 19, 1.5, { color: '#c0c4cb' }); p.text('CC', 14, 19, 1.5, { color: '#c0c4cb' });
      p.text('+', 26, 8.6, 2.6, { weight: 700, color: '#ff6a5a' }); p.text('−', 44, 8.6, 2.6, { weight: 700, color: '#d8dbe0' });
    }, { up: false });
    // meters: four 7-segment digits each, volts in red, amps in green (green looks about three times as bright as red,
    // so its meter glows less to match)
    const k = 20, dcV = dynCanvas(b, 44 * k, 14 * k), dcA = dynCanvas(b, 44 * k, 14 * k);
    const meter = (dc, x, em) => {
      b.box(46, 16, 1.4, M.plastic('#0b0c0e', 0.2), x, cy - 2, fz);
      const m = b.own(new THREE.MeshStandardMaterial({ color: dc ? 0xffffff : '#111', map: dc?.tex || null, emissive: 0xffffff, emissiveMap: dc?.tex || null, emissiveIntensity: em, roughness: 0.25 }));
      b.mesh(planeZ(44, 14), m, x, cy + 6, fz + 1.42).castShadow = false;
    };
    meter(dcV, -26, 1.3); meter(dcA, 26, 0.55);
    // set-point knobs (props volts / amps) and binding posts
    const knob = (name, x, key, max) => {
      const g = b.group(x, cy - 14, fz);
      g.rotation.x = Math.PI / 2;
      b.mesh(lathe('benchKnob', [[0, 0], [7.5, 0], [7.5, 9], [6.8, 11], [0, 11]], 28), M.plastic('#17181b', 0.5), 0, 0, 0, g);
      b.mesh(box(1, 0.2, 5), M.plastic('#e8e6df', 0.4), 0, 11.02, -3.6, g);
      b.control(name, g, { control: 'pot', key, prop: true, min: 0, max, turn: 300 });
      b.move(g, dev => { g.rotation.y = -((dev.props?.[key] ?? b.P[key]) / max - 0.5) * 300 * DEG; });
    };
    knob('volts', -40, 'volts', 30);
    knob('amps', -16, 'amps', 5);
    const post = (id, x, col) => {
      b.add(lathe('bindingPost', [[0, 0], [5.5, 0], [5.5, 2], [4.2, 2.6], [4.2, 9], [5, 9.5], [5, 13], [0, 13]], 24), M.plastic(col, 0.4), x, cy - 17, fz, 0, Math.PI / 2);
      b.add(cyl(1.6, 1.6, 4, 12), M.brass(), x, cy - 17, fz + 14.1, 0, Math.PI / 2);
      b.pin(id, x, cy - 17, fz + 16.1, [0, 0, 1]);
    };
    const [pId, nId] = hdr(b, 'bottom');
    post(pId, 26, '#c8282d');
    post(nId, 44, '#1b1c1f');
    const ledAt = (x, col) => { b.push(x, cy - 14, fz, 0, Math.PI / 2); const l = smdLed(b, 0, 0, col, { y: 0, kind: 'dome', glow: 0.5 }); b.pop(); return l; };
    const cv = ledAt(6, 'green'), cc = ledAt(14, 'red');
    let sig = '';
    b.on(dev => {
      const st = dev.state || {}, p = dev.props || b.P;
      const v = Math.max(0, st.v ?? p.volts ?? 0), i = Math.max(0, st.i ?? 0);
      // the volt meter blanks its leading zero (" 5.00"), the amp meter shows "0.250"
      const sv = Math.min(v, 99.99).toFixed(2).padStart(5, ' '), si = Math.min(i, 9.999).toFixed(3);
      cv.set(st.cc ? 0 : 1); cc.set(st.cc ? 1 : 0);
      if (`${sv}|${si}` === sig) return;
      sig = `${sv}|${si}`;
      const draw = (dc, txt, col) => {
        if (!dc) return;
        const g = dc.g, digits = txt.replace('.', ''), dot = txt.indexOf('.') - 1;
        g.fillStyle = '#0d0e10'; g.fillRect(0, 0, dc.cv.width, dc.cv.height);
        for (let n = 0; n < 4; n++) seg7(g, (3 + n * 10) * k, 2 * k, 7 * k, 10 * k, SEG_CHARS[digits[n]] ?? 0, col, 'rgba(255,255,255,0.05)');
        g.fillStyle = col;
        g.beginPath(); g.arc((3 + dot * 10 + 8.6) * k, 11.6 * k, 0.75 * k, 0, Math.PI * 2); g.fill();
        dc.tex.needsUpdate = true;
      };
      draw(dcV, sv, '#ff4a36');
      draw(dcA, si, '#45ff7a');
    });
  },
};

// ---------- rocker switch (KCD1 style): I / O rocker, blade terminals bent forward ----------
const power_switch = {
  build(b) {
    b.box(19, 10, 13, M.plastic('#1b1c1f', 0.55), 0, 0, 0);
    b.add(rbox(21, 2.2, 15, 0.6), M.plastic('#1b1c1f', 0.45), 0, 10, 0);
    hdr(b, 'bottom').forEach((id, k) => {
      const x = (k - 0.5) * 2 * PITCH;
      b.box(4.8, 0.5, 8, M.tin(), x, 0.9, 10);
      b.pin(id, x, 1.15, 14, [0, 0, 1]);
    });
    const rock = b.group(0, 12.2, 0);
    b.mesh(rbox(15, 4, 11, 1.2), M.plastic('#1f2023', 0.4), 0, -1.2, 0, rock);
    b.mesh(planeUp(13, 9.5), decal('rocker', 256, 192, (g, w, h) => {
      g.fillStyle = '#1f2023'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#e9e7e0'; g.lineWidth = w * 0.035; g.beginPath(); g.moveTo(w * 0.5, h * 0.12); g.lineTo(w * 0.5, h * 0.38); g.stroke();
      g.beginPath(); g.arc(w * 0.5, h * 0.74, h * 0.12, 0, Math.PI * 2); g.stroke();
    }, { transparent: false, rough: 0.45 }), 0, 2.82, 0, rock);
    b.control('rocker', rock, { control: 'switch', key: 'on', prop: true });
    // pressing the "I" half (−Z) switches it on
    b.move(rock, dev => { const v = dev.state?.on ?? dev.props?.on ?? b.P.on; rock.rotation.x = (v ? -1 : 1) * 9 * DEG; });
  },
};

// ---------- basic parts ----------
// lathe profile with evenly spaced points so the texture's v runs linearly along the part
const evenLathe = (key, len, radius, n = 33) => lathe(key, [[0, 0], ...Array.from({ length: n }, (_, i) => { const t = i / (n - 1); return [radius(t), t * len]; }), [0, len]], 24);
const resistor = {
  key: P => String(P.R),
  build(b, P) {
    const L = 6.3, R0 = 1.25, y = 1.5;
    const g = evenLathe('resistorBody', L, t => {
      if (t < 0.02 || t > 0.98) return 0.6;
      const e = Math.min(t, 1 - t);
      return e < 0.18 ? R0 : R0 * 0.86 + (e < 0.22 ? (0.22 - e) / 0.04 * R0 * 0.14 : 0);
    });
    const bands = resBands(P.R || 220);
    const m = decal(`resistor:${P.R}`, 8, 256, (c, w, h) => {
      c.fillStyle = '#d9c49b'; c.fillRect(0, 0, w, h);
      [0.12, 0.3, 0.42, 0.86].forEach((v, k) => { c.fillStyle = bands[k]; c.fillRect(0, (1 - v - 0.045) * h, w, 0.09 * h); });
    }, { rough: 0.5, fallback: '#d9c49b' });
    b.add(g, m, -L / 2, y, 0, 0, 0, -Math.PI / 2);
    for (const [id, s] of [['1', -1], ['2', 1]]) {
      b.add(box(5.08 - L / 2 + 0.3, 0.5, 0.5), M.tin(), s * ((5.08 + L / 2) / 2 - 0.1), y, 0);
      b.box(0.5, y + 0.2, 0.5, M.tin(), s * 5.08, 0, 0);
      b.pin(id, s * 5.08, 0.3, 0, [s, 0, 0]);
    }
  },
};
// 1N4007 and 1N5819 share the DO-41 package: black body, grey band on the cathode
const diode = {
  build(b) {
    const L = 5.2, r = 1.35, y = 1.6;
    b.add(cyl(r, r, L, 20), M.plastic('#1b1c1f', 0.4), 0, y, 0, 0, 0, Math.PI / 2);
    b.add(cyl(r + 0.01, r + 0.01, 0.8, 20), M.plastic('#b9bdc2', 0.4), L / 2 - 0.8, y, 0, 0, 0, Math.PI / 2);
    for (const [id, s] of [['A', -1], ['K', 1]]) {
      b.add(box(3.81 - L / 2 + 0.3, 0.5, 0.5), M.tin(), s * ((3.81 + L / 2) / 2), y, 0);
      b.box(0.5, y + 0.25, 0.5, M.tin(), s * 3.81, 0, 0);
      b.pin(id, s * 3.81, 0.3, 0, [s, 0, 0]);
    }
  },
};
// can size of an aluminium electrolytic from C × V
function capSize(C, V) {
  const cv = C * V;
  return cv <= 3e-4 ? [5, 11] : cv <= 2e-3 ? [6.3, 11] : cv <= 5e-3 ? [8, 11.5] : cv <= 1.2e-2 ? [10, 16] : cv <= 3e-2 ? [12.5, 20] : [16, 25];
}
const fmtUF = C => { const u = C * 1e6; return u >= 1 ? `${+u.toPrecision(3)}µF` : `${+(u * 1000).toPrecision(3)}nF`; };
const capacitor = {
  key: P => `${P.C}:${P.V}`,
  build(b, P) {
    const [dia, h] = capSize(P.C, P.V), r = dia / 2, lift = 1.5, pitch = dia < 8 ? PITCH : dia < 12.5 ? 2 * PITCH : 3 * PITCH;
    const txt = `${fmtUF(P.C)}  ${P.V}V`;
    // sleeve: lathe u = 0 faces +Z; the − stripe faces the − leg (+X, u = 0.25)
    const m = decal(`capsleeve:${txt}`, 512, 256, (g, w, hh) => {
      g.fillStyle = '#1d2954'; g.fillRect(0, 0, w, hh);
      g.fillStyle = '#b9c1d6'; g.fillRect(w * 0.17, 0, w * 0.16, hh);
      g.fillStyle = '#1d2954'; g.font = `800 ${w * 0.05}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (let i = 0; i < 4; i++) g.fillText('−', w * 0.25, hh * (0.18 + i * 0.22));
      g.fillStyle = '#e8ebf2'; g.font = `700 ${w * 0.045}px ${FONT}`;
      for (const cx of [0, w]) { g.save(); g.translate(cx, hh * 0.5); g.rotate(-Math.PI / 2); g.fillText(txt, 0, 0); g.restore(); }
      g.fillStyle = '#c9cdd6'; g.fillRect(0, 0, w, hh * 0.04);
    }, { rough: 0.38 });
    const pts = Array.from({ length: 21 }, (_, i) => {
      const t = i / 20, yy = t * h;
      const rr = t > 0.985 ? r * 0.94 : t > 0.8 && t < 0.84 ? r * 0.93 : r;
      return [rr, yy];
    });
    b.add(lathe(`capcan:${dia}:${h}`, [[0, 0], ...pts, [0, h]], 32), m, 0, lift, 0);
    b.add(disc(r * 0.9, 28), M.alu(), 0, lift + h + 0.01, 0);
    b.add(box(r * 1.2, 0.05, 0.2), M.dark(), 0, lift + h + 0.03, 0);
    b.add(box(0.2, 0.05, r * 1.2), M.dark(), 0, lift + h + 0.03, 0);
    b.add(disc(r * 0.98, 28), M.plastic('#202124', 0.7), 0, lift - 0.01, 0, 0, Math.PI);
    hdr(b, 'bottom').forEach((id, k) => {
      const x = (k - 0.5) * pitch;
      b.box(0.55, lift + 0.2, 0.55, M.tin(), x, 0, 0);
      b.pin(id, x, 0.3, 0, [0, 0, 1]);
    });
  },
};

// ---------- wiring ----------
// half breadboard: 30 columns × a–j plus two rails on each side (25 holes in groups of 5)
export const BB = {
  colX: c => (c - 15.5) * PITCH,
  rowZ: { a: -13.97, b: -11.43, c: -8.89, d: -6.35, e: -3.81, f: 3.81, g: 6.35, h: 8.89, i: 11.43, j: 13.97 },
  railZ: { TP: -24.13, TN: -21.59, BN: 21.59, BP: 24.13 },
  railX: i => (i - 1 + Math.floor((i - 1) / 5) - 14) * PITCH,       // i = 1…25
  H: 8.5,
};
const bbTex = () => mat('breadboardTop', () => {
  const W = 82, D = 55, k = 14;
  const map = canvasTex('breadboardTop', W * k, D * k, g => {
    const X = x => (x + W / 2) * k, Z = z => (z + D / 2) * k;
    g.fillStyle = '#f2f1ec'; g.fillRect(0, 0, W * k, D * k);
    // centre channel
    const gr = g.createLinearGradient(0, Z(-1.3), 0, Z(1.3));
    gr.addColorStop(0, '#c9c7c0'); gr.addColorStop(0.5, '#e6e4dd'); gr.addColorStop(1, '#c9c7c0');
    g.fillStyle = gr; g.fillRect(0, Z(-1.3), W * k, 2.6 * k);
    const hole = (x, z) => {
      g.fillStyle = '#d7d5ce'; g.fillRect(X(x) - 0.75 * k, Z(z) - 0.75 * k, 1.5 * k, 1.5 * k);
      g.fillStyle = '#2b2b2e'; g.fillRect(X(x) - 0.5 * k, Z(z) - 0.5 * k, 1.0 * k, 1.0 * k);
    };
    for (let c = 1; c <= 30; c++) for (const z of Object.values(BB.rowZ)) hole(BB.colX(c), z);
    for (const z of Object.values(BB.railZ)) for (let i = 1; i <= 25; i++) hole(BB.railX(i), z);
    const line = (z, col) => { g.fillStyle = col; g.fillRect(X(-37), Z(z) - 0.2 * k, 74 * k, 0.4 * k); };
    line(-26.0, '#d43a30'); line(-19.7, '#2e5fd0'); line(19.7, '#2e5fd0'); line(26.0, '#d43a30');
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${1.9 * k}px ${FONT}`;
    for (const [z, s, col] of [[-24.13, '+', '#d43a30'], [-21.59, '−', '#2e5fd0'], [21.59, '−', '#2e5fd0'], [24.13, '+', '#d43a30']]) {
      g.fillStyle = col; g.fillText(s, X(-39.3), Z(z)); g.fillText(s, X(39.3), Z(z));
    }
    g.fillStyle = '#6d6f74'; g.font = `600 ${1.25 * k}px ${FONT}`;
    for (const [r, z] of Object.entries(BB.rowZ)) { g.fillText(r, X(-39.2), Z(z)); g.fillText(r, X(39.2), Z(z)); }
    for (let c = 1; c <= 30; c++) if (c === 1 || c % 5 === 0) { g.fillText(String(c), X(BB.colX(c)), Z(-16.4)); g.fillText(String(c), X(BB.colX(c)), Z(16.4)); }
  }, { text: true });
  return new THREE.MeshStandardMaterial({ color: map ? 0xffffff : '#f2f1ec', map, roughness: 0.55 });
});
const breadboard_half = {
  build(b) {
    const W = 82, D = 55, H = BB.H;
    b.add(rbox(W, H - 0.05, D, 0.6), M.plastic('#eeede7', 0.6), 0, 0, 0);
    b.add(planeUp(W - 0.4, D - 0.4), bbTex(), 0, H, 0);
    for (let c = 1; c <= 30; c++) for (const [r, z] of Object.entries(BB.rowZ)) b.pin(`${r}${c}`, BB.colX(c), H, z);
    for (const [rail, z] of Object.entries(BB.railZ)) for (let i = 1; i <= 25; i++) b.pin(`${rail}${i}`, BB.railX(i), H, z);
  },
};
const power_rail = {
  build(b) {
    const V = termRow(b, hdr(b, 'top'), -17.5, -9.2, 'x'), G = termRow(b, hdr(b, 'bottom'), -17.5, 9.2, 'x');
    const y = pcb(b, {
      w: 60, d: 30, color: 'black', r: 1.2, traces: 0,
      silk: p => {
        p.rect(0, -2.4, 44, 2.6, { fill: '#b76a3a' }); p.rect(0, 2.4, 44, 2.6, { fill: '#b76a3a' });
        p.text('V+', -26, -9.2, 1.6, { weight: 700, color: '#ff6a5a' }); p.text('GND', -26, 9.2, 1.4, { weight: 700 });
        V.forEach((q, k) => p.text(String(k + 1), q.x, -3.2 - 1.6, 0.9)); G.forEach((q, k) => p.text(String(k + 1), q.x, 3.2 + 1.6, 0.9));
        for (const [hx, hz] of [[-27, -12], [27, -12], [-27, 12], [27, 12]]) p.hole(hx, hz, 1.4);
      },
    });
    screwTerminal(b, V, { face: [0, -1], color: 'green', y });
    screwTerminal(b, G, { face: [0, 1], color: 'green', y });
  },
};

export const POWER_VIEWS = {
  battery_9v, battery_aa4, cell_18650, pack_18650_2s, lipo_2s, lipo_3s, tp4056, lm2596, mt3608, ams1117, ubec, psu_5v, bench_psu, power_switch,
};
export const BASIC_VIEWS = { resistor, capacitor, diode };
export const WIRING_VIEWS = { breadboard_half, power_rail };
