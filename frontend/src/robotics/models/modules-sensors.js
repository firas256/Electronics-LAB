// Robotics Lab — sensor and input views.
// Comparator modules (line, obstacle, LDR, hall, tilt, sound, flame, gas, soil) share one board style: right-angle
// header on the −X end, LM393, blue threshold trimmer (turns with env.threshold), red power LED and a green output LED
// that lights while the open-collector output is LOW (dev.state.read.out === 0), exactly like the real boards.
// Input controls carry userData for the app (CONTRACTS §9):
//   pot     { control: 'pot', key: 'pos', turn: 300 }            knob angle = (pos − 0.5) · 300°, clockwise = more
//   slider  { control: 'slider', key: 'pos', axis: 'x', travel }  travel in mm for pos 0 → 1
//   joystick{ control: 'joystick', key: 'x', keyY: 'y', press: 'pressed', tilt: 25 }  x → +X, y → −Z (away)
//   button  { control: 'button', key, value? }                    env[key] = value ?? true while held
//   switch  { control: 'switch', key: 'side', values: ['A', 'B'] } toggles env[key] between the values
//   encoder { control: 'encoder', key: 'position', press: 'pressed', step: 18 } one detent = 18°, clockwise = +1
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  M, PITCH, pcb, row, crow, hdr, maleHeader, screwTerminal, termRow, qfn, soic, sot23, smds, crystal, trimpot, tact,
  smdLed, powerLed, box, cyl, rbox, sphere, lathe, disc, planeUp, planeZ, decal, sticker, lead, canvasTex, mat, geo, ribbed, FONT,
} from './materials.js';

const DEG = Math.PI / 180;
const on = dev => !!dev?.status?.powered;

// ---------- generic LM393 comparator module ----------
function comparator(b, o) {
  const [w, d] = [b.def.size[0], o.d ?? b.def.size[1]];
  const ids = hdr(b, 'left'), pins = crow(b, ids, -w / 2 + 1.5, 0, 'z');
  pcb(b, {
    w, d, color: o.color || 'blue', r: 1, traces: 8,
    silk: p => {
      p.pinLabels(pins, 'left', { off: 2.0, h: 0.85 });
      if (o.hole !== false) p.hole(o.holeX ?? 0, 0, 1.5);
      o.silk?.(p);
    },
  });
  maleHeader(b, pins, { style: 'out', dir: [-1, 0] });
  const ox = o.chipX ?? -w / 2 + 9.5;
  soic(b, ox, 0, 8, { ry: Math.PI / 2, text: 'LM393' });
  smds(b, [[ox + 3.4, -3.6, 'r'], [ox + 3.4, 3.6, 'r'], [ox - 3.2, -4.2, 'c'], [ox + 5.6, 0, 'r', Math.PI / 2]]);
  if (o.trim !== false) {
    const rotor = trimpot(b, o.trimX ?? ox + 7.5, o.trimZ ?? 0, o.trimKind || '3362');
    if (rotor) b.move(rotor, dev => { rotor.rotation.y = -((dev.env?.threshold ?? 0.5) - 0.5) * 270 * DEG; });
  }
  const pwr = smdLed(b, o.ledX ?? ox, -d / 2 + 1.6, 'red'), out = o.outLed === false ? null : smdLed(b, o.ledX ?? ox, d / 2 - 1.6, 'green');
  b.on(dev => {
    pwr.set(on(dev) ? 1 : 0);
    out?.set(on(dev) && dev.state?.read?.out === 0 ? 1 : 0);
  });
  return b.top;
}
// 5 mm LED / photodiode lying on the board pointing +X (FC-51, flame sensor)
function lyingLed5(b, x, z, color, opacity = 0.85) {
  const y = b.top + 2.6, m = mat(`led5:${color}:${opacity}`, () => new THREE.MeshStandardMaterial({ color, roughness: 0.15, metalness: 0, transparent: opacity < 1, opacity }));
  b.add(lathe('led5', [[0, 0], [2.85, 0], [2.85, 1], [2.5, 1], [2.5, 6.5], ...Array.from({ length: 6 }, (_, i) => [2.5 * Math.cos(((i + 1) / 6) * Math.PI / 2), 6.5 + 2.5 * Math.sin(((i + 1) / 6) * Math.PI / 2)])], 24), m, x, y, z, 0, 0, -Math.PI / 2);
  for (const s of [-1, 1]) b.box(4, 0.5, 0.5, M.tin(), x - 2, y - 0.25 + s * 0, z + s * 1.27);
}

const ir_line = {
  build(b) {
    const y = comparator(b, { color: 'blue', holeX: -1, silk: p => p.text('TCRT5000', 10.8, -5.6, 0.75) });
    // TCRT5000: emitter (blue) and phototransistor (black) halves of one moulded block
    b.box(5.1, 7, 5.8, M.plastic('#1f3f8f', 0.35), 8.6, y, 0);
    b.box(5.1, 7, 5.8, M.plastic('#141416', 0.35), 13.7, y, 0);
    b.add(disc(1.6, 20), M.plastic('#2c4f9f', 0.1), 8.6, y + 7.01, 0);
    b.add(disc(1.6, 20), M.plastic('#06070a', 0.1), 13.7, y + 7.01, 0);
  },
};
const ir_obstacle = {
  build(b) {
    comparator(b, { color: 'black', holeX: 0, chipX: -6.5, trimX: 2.5 });
    lyingLed5(b, 10.5, -2.9, '#dfe9ff', 0.55);
    lyingLed5(b, 10.5, 2.9, '#0d0d10', 1);
  },
};
const ldr_module = {
  build(b) {
    const y = comparator(b, { color: 'blue', holeX: 1, chipX: -6.5, trimX: 2.2 });
    b.cyl(2.6, 1.8, M.plastic('#e8e2d2', 0.55), 12.5, y + 1.2, 0, 24);
    b.add(disc(2.5, 24), decal('ldr', 128, 128, (g, w) => {
      g.fillStyle = '#d9a33a'; g.beginPath(); g.arc(w / 2, w / 2, w / 2, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#8b2a12'; g.lineWidth = w * 0.05; g.beginPath();
      for (let i = 0; i < 6; i++) { const z = w * (0.22 + i * 0.11); g.moveTo(w * 0.22, z); g.lineTo(w * 0.78, z); }
      g.stroke();
    }, { rough: 0.2 }), 12.5, y + 3.02, 0);
    for (const s of [-1, 1]) b.box(0.5, 1.2, 0.5, M.tin(), 12.5, y, s * 1.7);
  },
};
// TO-92 package: D-shaped body standing on y = 0, flat (marked) face towards +Z at z = 1.4
const to92 = () => geo('to92', () => {
  const half = new THREE.CylinderGeometry(2.4, 2.4, 4.6, 20, 1, false, Math.PI / 2, Math.PI).translate(0, 2.3, 0);
  const front = new THREE.BoxGeometry(4.8, 4.6, 1.4).translate(0, 2.3, 0.7);
  const g = mergeGeometries([half.toNonIndexed(), front.toNonIndexed()]);
  half.dispose(); front.dispose();
  return g;
});
// TO-92 lying on the board with its marked face up, legs towards −X (hall sensor)
function to92Lying(b, x, z, text) {
  const y = b.top;
  b.add(to92(), M.epoxy(), x, y + 2.4, z, 0, -Math.PI / 2, -Math.PI / 2);
  b.add(planeUp(3.6, 3.2), decal(`to92:${text}`, 128, 112, g => { g.fillStyle = 'rgba(210,210,205,0.9)'; g.font = `600 34px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 64, 56); }, { transparent: true }), x + 2.3, y + 3.82, z, Math.PI / 2);
  for (const s of [-1, 0, 1]) b.box(4.5, 0.4, 0.45, M.tin(), x - 2.25, y + 1.8, z + s * 1.27);
}
const hall_a3144 = {
  build(b) {
    comparator(b, { color: 'black', holeX: 2, chipX: -6.5, trimX: 2.5, trim: false });
    to92Lying(b, 11.5, 0, '3144');
  },
};
const tilt_sw520d = {
  build(b) {
    const y = comparator(b, { color: 'blue', holeX: 1, chipX: -6.5, trim: false });
    b.cyl(3.0, 11, M.metal('#c8cbcf', 0.3), 11.5, y + 0.4, 0, 28);
    b.cyl(2.2, 0.4, M.plastic('#26272a', 0.6), 11.5, y, 0, 20);
  },
};
const sound_ky038 = {
  build(b) {
    const y = comparator(b, { color: 'red', holeX: -1, chipX: -10, trimKind: '3296', trimX: 2, outLed: true, ledX: -14.5 });
    // electret capsule: aluminium can with a black felt face
    b.cyl(4.85, 6.7, M.alu(), 14.2, y, 0, 32);
    b.add(disc(4.4, 32), M.plastic('#1a1a1c', 0.95), 14.2, y + 6.72, 0);
    b.add(disc(1.6, 20), M.plastic('#2b2b2e', 0.95), 14.2, y + 6.73, 0);
  },
};
const flame = {
  build(b) {
    comparator(b, { color: 'blue', holeX: 0, chipX: -6.5, trimX: 2.5 });
    lyingLed5(b, 10.5, 0, '#0a0a0c', 1);
  },
};
const mq2 = {
  build(b) {
    const y = comparator(b, { color: 'blue', hole: false, chipX: -6.5, trimX: -6.5, trimZ: -5.8, ledX: -11.6 });
    // MQ-2 head: bakelite base and a double stainless mesh dome
    const cx = 6.5;
    b.add(lathe('mqbase', [[0, 0], [9.5, 0], [9.5, 2.0], [8.6, 3.2], [0, 3.2]], 40), M.plastic('#3a2a1e', 0.6), cx, y, 0);
    // soft dots at about 0.8 mm pitch: finer hard-edged cells shimmer on screen
    const gauze = (key, ru, rv) => mat(key, () => {
      const map = canvasTex(key, 128, 128, (g, w) => {
        g.fillStyle = '#a3a7ac'; g.fillRect(0, 0, w, w);
        for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) {
          const r = g.createRadialGradient(i * 8 + 4, j * 8 + 4, 0, i * 8 + 4, j * 8 + 4, 3.6);
          r.addColorStop(0, 'rgba(60,63,67,0.45)'); r.addColorStop(1, 'rgba(60,63,67,0)');
          g.fillStyle = r; g.fillRect(i * 8, j * 8, 8, 8);
        }
      }, { repeat: true });
      if (map) map.repeat.set(ru, rv);
      return new THREE.MeshStandardMaterial({ color: map ? 0xffffff : '#a3a7ac', map, metalness: 0.85, roughness: 0.5 });
    });
    b.add(lathe('mqside', [[8.2, 0], [8.2, 8.5], [7.6, 9.4]], 40), gauze('mqmesh', 4, 0.75), cx, y + 3.2, 0);
    b.add(disc(7.6, 40), gauze('mqmeshTop', 1.2, 1.2), cx, y + 12.6, 0);
    b.cyl(9.6, 0.5, M.metal('#c2c5c9', 0.35), cx, y + 3.2, 0, 40);
  },
};
const soil_moisture = {
  build(b) {
    // electronics on the left 22 mm, a two-prong probe with exposed (gold-plated) electrodes to the right
    const w = 60, d = 20, ids = hdr(b, 'left'), pins = crow(b, ids, -w / 2 + 1.5, 0, 'z');
    pcb(b, {
      w: 22, d, x: -19, color: 'red', r: 1, key: 'soil-board',
      silk: p => { p.pinLabels(pins.map(q => ({ ...q, x: q.x + 19 })), 'left', { off: 2.0, h: 0.85 }); },
    });
    maleHeader(b, pins, { style: 'out', dir: [-1, 0] });
    for (const s of [-1, 1]) {
      pcb(b, {
        w: 38, d: 5.5, x: 11, z: s * 5.25, color: 'red', r: 1.2, key: 'soil-prong',
        silk: p => { p.rect(2, 0, 30, 2.6, { fill: '#d6b25c', r: 1.3 }); },
      });
    }
    soic(b, -17, 0, 8, { ry: Math.PI / 2, text: 'LM393' });
    const rotor = trimpot(b, -11, 0, '3362');
    b.move(rotor, dev => { rotor.rotation.y = -((dev.env?.threshold ?? 0.5) - 0.5) * 270 * DEG; });
    smds(b, [[-13.5, -6, 'r'], [-13.5, 6, 'r'], [-20.5, -6.5, 'c']]);
    const pwr = smdLed(b, -22.5, -7.5, 'red'), out = smdLed(b, -22.5, 7.5, 'green');
    b.on(dev => { pwr.set(on(dev) ? 1 : 0); out.set(on(dev) && dev.state?.read?.out === 0 ? 1 : 0); });
  },
};
const water_level = {
  build(b) {
    const w = 20, d = 62, pins = crow(b, hdr(b, 'top'), 0, -d / 2 + 1.5, 'x');
    pcb(b, {
      w, d, color: 'red', r: 1.2,
      silk: p => {
        pins.forEach(q => p.text(q.label, q.x, q.z + 2.6, 1.0));
        // interleaved exposed traces: every other one ties to ground, the rest to the sensing transistor
        for (let i = 0; i < 10; i++) p.rect(i % 2 ? 0.8 : -0.8, -3 + i * 3.2, 16.4, 1.2, { fill: '#d0c9b6' });
        p.line([[-8.2, -3], [-8.2, 25.8]], { color: '#d0c9b6', lw: 1.2 }); p.line([[8.2, 0.2], [8.2, 29]], { color: '#d0c9b6', lw: 1.2 });
        p.text('WATER LEVEL', 0, -11.5, 1.1, { weight: 700 });
      },
    });
    maleHeader(b, pins, { style: 'out', dir: [0, -1] });
    sot23(b, 3.5, -20);
    smds(b, [[-3.5, -20, 'r'], [-3.5, -17.5, 'r'], [3.5, -16.8, 'r']]);
    powerLed(b, -4.5, -24.2, 'red');
  },
};

// ---------- breakouts with straight pins (pointing up) ----------
function breakout(b, o) {
  const side = o.side || 'bottom', ids = hdr(b, side);
  const pins = side === 'bottom' || side === 'top'
    ? crow(b, ids, o.px || 0, side === 'bottom' ? o.d / 2 - 1.5 : -o.d / 2 + 1.5, 'x')
    : crow(b, ids, side === 'left' ? -o.w / 2 + 1.5 : o.w / 2 - 1.5, o.pz || 0, 'z');
  const y = pcb(b, {
    w: o.w, d: o.d, color: o.color, r: 0.8, traces: o.traces ?? 8,
    silk: p => { p.pinLabels(pins, side, { off: 2.0, h: o.labelH ?? 0.85 }); for (const [hx, hz] of o.holes || []) p.hole(hx, hz, 1.4); o.silk?.(p); },
  });
  maleHeader(b, pins, o.out ? { style: 'out', dir: o.out } : {});
  return { y, pins };
}
// straight-pin breakouts keep their parts above the pin names (the names run ~2–5 mm in from the pin edge)
const mpu6050 = {
  build(b) {
    breakout(b, {
      w: 21, d: 16, color: 'blue', holes: [[-8, -5], [8, -5]],
      silk: p => {
        p.text('GY-521', 0, -5.4, 1.0, { weight: 700 });
        // axis arrows next to the chip, as on the real board
        p.line([[-5, 1.6], [-2.7, 1.6]], { lw: 0.22 }); p.line([[-3.3, 1.0], [-2.7, 1.6], [-3.3, 2.2]], { lw: 0.22 }); p.text('X', -2.1, 1.6, 0.8);
        p.line([[-5, 1.6], [-5, -1.2]], { lw: 0.22 }); p.line([[-5.6, -0.6], [-5, -1.2], [-4.4, -0.6]], { lw: 0.22 }); p.text('Y', -5, -1.9, 0.8);
      },
    });
    qfn(b, 0.5, -1.0, 4, { text: 'MPU\n6050' });
    sot23(b, 6.2, -0.6, 5);
    smds(b, [[-2.7, -3.0, 'c'], [3.6, -2.4, 'c'], [3.4, 1.6, 'r'], [8.4, 1.9, 'r']]);
    powerLed(b, -8.0, -0.8, 'green');
  },
};
const bmp280 = {
  // the 6 pins need 15.2 mm, so the board is 15.5 mm wide along its pin edge (the manifest lists 11.5 × 15)
  build(b) {
    breakout(b, { w: 15.5, d: 11.5, color: 'purple', holes: [[-5.8, -3.2]], silk: p => p.text('BMP280', 3.2, -4.6, 0.8, { weight: 700 }) });
    const y = b.top;
    // 2.0 × 2.5 mm metal lid with its vent hole
    b.box(2.0, 0.95, 2.5, M.metal('#c9ccd0', 0.35), -1.4, y, -2.2);
    b.add(disc(0.25, 12), M.dark(), -1.9, y + 0.96, -3.0);
    smds(b, [[1.4, -2.2, 'c'], [3.6, -2.2, 'r'], [5.8, -2.2, 'r'], [-1.4, -4.6, 'c']]);
  },
};
const vl53l0x = {
  build(b) {
    breakout(b, { w: 25, d: 10.7, color: 'purple', holes: [[-10, -1.6], [10, -1.6]], silk: p => p.text('VL53L0X', -4.4, -4.3, 0.75, { weight: 700 }) });
    const y = b.top;
    // the sensor: black module with the emitter and receiver windows
    b.box(4.4, 1.0, 2.4, M.plastic('#121315', 0.35), 1.2, y, -2.9);
    b.add(disc(0.45, 14), M.plastic('#5b3a6b', 0.05), 0.1, y + 1.01, -2.9);
    b.add(disc(0.45, 14), M.plastic('#5b3a6b', 0.05), 2.3, y + 1.01, -2.9);
    sot23(b, 5.6, -3.3, 5);
    smds(b, [[-5.6, -2.4, 'c'], [-3.2, -2.4, 'r'], [7.9, -4.3, 'c']]);
  },
};
const hx711 = {
  build(b) {
    const L = crow(b, hdr(b, 'left'), -10.5, 0, 'z'), R = crow(b, hdr(b, 'right'), 10.5, 0, 'z');
    pcb(b, {
      w: 24, d: 16, color: 'green', r: 0.8, traces: 8,
      silk: p => { p.pinLabels(L, 'left', { off: 2.0, h: 0.8 }); p.pinLabels(R, 'right', { off: 2.0, h: 0.8 }); p.text('HX711', 0, -6.6, 0.85, { weight: 700 }); },
    });
    maleHeader(b, L);
    maleHeader(b, R);
    soic(b, 0.5, -0.5, 16, { text: 'HX711', ry: Math.PI / 2 });
    sot23(b, 4.8, 4.8);
    smds(b, [[-4.6, -4.8, 'c'], [-4.6, 4.8, 'r'], [4.8, -4.6, 'c'], [-3.8, 6.3, 'r', Math.PI / 2]]);
  },
};
const acs712 = {
  key: P => String(P.range),
  build(b, P) {
    const L = crow(b, hdr(b, 'left'), -13.6, 0, 'z'), R = termRow(b, hdr(b, 'right'), 11, -2.5, 'z');
    pcb(b, {
      w: 31, d: 13, color: 'red', r: 1, traces: 6,
      silk: p => { p.pinLabels(L, 'left', { off: 2.0, h: 0.85 }); p.text('IP+', 5.6, -2.5, 0.8, { align: 'right' }); p.text('IP−', 5.6, 2.5, 0.8, { align: 'right' }); },
    });
    maleHeader(b, L);
    screwTerminal(b, R, { face: [1, 0] });
    soic(b, -2, 0, 8, { text: `ACS712\n${P.range}A`, ry: Math.PI / 2 });
    smds(b, [[-7, -3.6, 'c'], [-7, 3.6, 'r'], [2.6, 3.6, 'c']]);
    powerLed(b, -9.2, 4.5, 'red');
  },
};
const ina219 = {
  build(b) {
    breakout(b, {
      w: 25.5, d: 22.5, color: 'purple', holes: [[-10, -8], [10, -8]],
      silk: p => { p.text('INA219', 0, -8.6, 1.0, { weight: 700 }); p.text('R100', 0, -1.4, 0.8); },
    });
    const y = b.top;
    b.box(6.3, 0.6, 3.2, M.epoxy(), 0, y, -4);
    for (const s of [-1, 1]) b.box(1.0, 0.62, 3.2, M.tin(), s * 3.0, y, -4);
    soic(b, -5.5, 3, 8, { pitch: 0.65, w: 1.6, h: 1.0, text: '219' });
    smds(b, [[3.5, 2.5, 'c'], [6, 2.5, 'r'], [6, 0.5, 'r'], [-8.6, 3, 'c', Math.PI / 2]]);
  },
};
const hcsr04 = {
  build(b) {
    const { y } = breakout(b, {
      w: 45, d: 20, color: 'blue', out: [0, 1], holes: [[-20.5, -7.5], [20.5, -7.5], [-20.5, 7.5], [20.5, 7.5]],
      silk: p => { p.text('T', -13, 6.8, 1.3, { weight: 700 }); p.text('R', 13, 6.8, 1.3, { weight: 700 }); p.text('HC-SR04', 0, -8.2, 0.9, { weight: 700 }); },
    });
    const mesh = mat('sonarMesh', () => {
      const map = canvasTex('sonarMesh', 128, 128, (g, w) => {
        g.fillStyle = '#1a1b1e'; g.fillRect(0, 0, w, w);
        g.strokeStyle = '#5d6168'; g.lineWidth = 1.2;
        for (let i = 0; i < w; i += 5) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, w); g.moveTo(0, i); g.lineTo(w, i); g.stroke(); }
      });
      return new THREE.MeshStandardMaterial({ color: map ? 0xffffff : '#2a2c30', map, roughness: 0.7, metalness: 0.3 });
    });
    for (const s of [-1, 1]) {
      b.add(lathe('sonar', [[0, 0], [8, 0], [8, 11.6], [7.6, 12], [6.9, 12], [6.9, 11.4], [0, 11.4]], 40), M.alu(), s * 13, y, -1.5);
      b.add(disc(6.9, 36), mesh, s * 13, y + 11.45, -1.5);
    }
    crystal(b, 0, -4.6);
    smds(b, [[-3, 2.5, 'r'], [3, 2.5, 'r'], [0, 4.2, 'c']]);
  },
};
const pir = {
  build(b) {
    const { y } = breakout(b, {
      w: 32, d: 24, color: 'green', out: [0, 1], holes: [[-14, -10], [14, -10]],
      silk: p => { p.text('VCC  OUT  GND', 0, 6.2, 0.9); },
    });
    b.box(24, 2.2, 24 - 4, M.plastic('#f2f1ea', 0.6), 0, y, -1.2);
    // faceted Fresnel dome
    b.add(lathe('pirDome', Array.from({ length: 9 }, (_, i) => { const a = (i / 8) * Math.PI / 2; return [11.2 * Math.cos(a), 11.2 * Math.sin(a)]; }), 10), M.plastic('#f6f5ef', 0.38), 0, y + 2.2, -1.2);
  },
};
// DHT grille face (canvas) on the front (+Z) of the sensor body: a recessed panel with a grid of small square
// openings (lit lower lips so they read as holes, not windows) and the part name moulded small underneath
function dhtFace(b, o, x, y, z) {
  const W = 160, H = Math.round((W * o.bh) / o.bw);
  const m = mat(`dhtgrille:${o.text}`, () => {
    const map = canvasTex(`dhtgrille:${o.text}`, W, H, g => {
      g.fillStyle = o.col; g.fillRect(0, 0, W, H);
      const gx = W * 0.12, gy = H * o.grille[0], gw = W * 0.76, gh = H * (o.grille[1] - o.grille[0]);
      g.fillStyle = 'rgba(0,0,0,0.1)'; g.fillRect(gx, gy, gw, gh);
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(gx, gy, gw, 2); g.fillRect(gx, gy, 2, gh);
      g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(gx, gy + gh - 2, gw, 2); g.fillRect(gx + gw - 2, gy, 2, gh);
      const cw = gw / o.cols, rh = gh / o.rows;
      for (let r = 0; r < o.rows; r++) for (let c = 0; c < o.cols; c++) {
        const hx = gx + (c + 0.22) * cw, hy = gy + (r + 0.22) * rh, hw = cw * 0.56, hh = rh * 0.56;
        g.fillStyle = 'rgba(12,13,15,0.72)'; g.beginPath(); g.roundRect(hx, hy, hw, hh, Math.min(hw, hh) * 0.18); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(hx + 1, hy + hh - 1.5, hw - 2, 1.5);
      }
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.font = `600 ${W * 0.1}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(o.text, W / 2, H * 0.93);
    });
    return new THREE.MeshStandardMaterial({ color: map ? 0xffffff : o.col, map, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  });
  b.add(planeZ(o.bw * 0.94, o.bh * 0.94), m, x, y + o.bh / 2, z);
}
// DHT11 module: the sensor stands on a small blue board, three right-angle pins out of the +Z edge
const dht11 = {
  build(b) {
    const o = { bw: 12, bh: 15.5, t: 5.5, col: '#4a8fd8', text: 'DHT11', cols: 5, rows: 6, grille: [0.08, 0.8] }, d = 12;
    const pins = crow(b, hdr(b, 'bottom'), 0, d / 2 - 1.3, 'x');
    const y = pcb(b, { w: 15.5, d, color: 'blue', r: 0.6, traces: 2, silk: p => p.pinLabels(pins, 'bottom', { off: 1.9, h: 0.75, t: { rot: 0, align: 'center' } }) });
    maleHeader(b, pins, { style: 'out', dir: [0, 1] });
    const bz = -d / 2 + o.t / 2 + 0.6;
    b.add(rbox(o.bw, o.bh, o.t, 0.35), M.plastic(o.col, 0.55), 0, y + 1.6, bz);
    dhtFace(b, o, 0, y + 1.6, bz + o.t / 2 + 0.02);
    smds(b, [[-5, 1.6, 'r'], [5, 1.6, 'c']]);
  },
};
// DHT22 (bare sensor): standing on its four legs (pin 3 is not connected), legs into the bench / breadboard;
// the mounting hole goes through the top of the case, above the grille
const dht22 = {
  build(b) {
    const o = { bw: 15.1, bh: 22, t: 7.7, col: '#f1f0ea', text: 'DHT22', cols: 6, rows: 8, grille: [0.27, 0.86] }, lift = 3.2;
    b.add(rbox(o.bw, o.bh, o.t, 0.4), M.plastic(o.col, 0.55), 0, lift, 0);
    dhtFace(b, o, 0, lift, o.t / 2 + 0.02);
    b.add(cyl(1.5, 1.5, o.t + 0.1, 20), M.dark(), 0, lift + o.bh - 3.3, 0, 0, Math.PI / 2);
    const ids = hdr(b, 'bottom'), xs = [-3.81, -1.27, 3.81];
    for (const x of [-3.81, -1.27, 1.27, 3.81]) b.box(0.5, lift + 0.4, 0.3, M.tin(), x, 0, 0);
    ids.forEach((id, k) => b.pin(id, xs[k], 0.3, 0.2, [0, 0, 1]));
  },
};

// waterproof DS18B20 probe: steel tube, black cable, three coloured leads ending in tinned tips
const ds18b20 = {
  build(b) {
    b.add(lathe('probe', [[0, 0], [3, 0], [3, 27], [2.6, 29.6], [1.4, 30.4], [0, 30.6]], 28), M.steel(), 0, 3, -4.8, 0, Math.PI / 2);
    b.add(cyl(3.2, 3.2, 6, 24), M.plastic('#1b1c1f', 0.4), 0, 3, -6.6, 0, Math.PI / 2);
    b.add(cyl(2.1, 2.1, 9, 20), M.plastic('#1d1e21', 0.5), 0, 3, -14, 0, Math.PI / 2);
    const cols = ['#202124', '#e8c21c', '#c8282d'];
    hdr(b, 'top').forEach((id, k) => {
      const x = (k - 1) * PITCH;
      const tip = lead(b, [[x * 0.25, 3, -18], [x * 0.7, 3, -20.5], [x, 3, -22.5]], cols[k], { r: 0.55, tipLen: 3 });
      b.pin(id, tip.x, tip.y, tip.z, [0, 0, -1]);
    });
  },
};
// LM35 in TO-92 standing on its legs (flat face towards +Z); the legs splay from 1.27 to 2.54 mm for a breadboard
const lm35 = {
  build(b) {
    const lift = 4.4, top = lift - 1.4, foot = 0.8;
    b.add(to92(), M.epoxy(), 0, lift, 0);   // flat face towards +Z, legs on the centre line
    b.add(planeZ(4.0, 3.4), decal('lm35face', 128, 112, g => {
      g.fillStyle = 'rgba(210,210,205,0.9)'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `600 30px ${FONT}`; g.fillText('LM35', 64, 40); g.font = `500 22px ${FONT}`; g.fillText('DZ', 64, 80);
    }, { transparent: true }), 0, lift + 2.3, 1.42);
    hdr(b, 'bottom').forEach((id, k) => {
      const x = (k - 1) * PITCH, xi = (k - 1) * 1.27, dx = xi - x, dy = top - foot, L = Math.hypot(dx, dy);
      b.box(0.42, lift - top, 0.4, M.tin(), xi, top, 0);
      b.add(box(0.42, L, 0.4), M.tin(), (x + xi) / 2, (top + foot) / 2, 0, 0, 0, -Math.atan2(dx, dy));
      b.box(0.42, foot, 0.4, M.tin(), x, 0, 0);
      b.pin(id, x, 0.3, 0.2, [0, 0, 1]);
    });
  },
};
// FSR 402: round sensing head, flat tail, two crimped male pins
const fsr402 = {
  build(b) {
    const head = decal('fsr', 256, 256, (g, w) => {
      g.fillStyle = '#c9b48a'; g.beginPath(); g.arc(w / 2, w / 2, w / 2, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#1d1d20'; g.beginPath(); g.arc(w / 2, w / 2, w * 0.4, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#8f8a80'; g.lineWidth = w * 0.012;
      for (let i = -9; i <= 9; i++) { g.beginPath(); g.moveTo(w / 2 + i * w * 0.04, w * 0.14); g.lineTo(w / 2 + i * w * 0.04, w * 0.86); g.stroke(); }
    }, { rough: 0.35 });
    const R = 9.15, hz = -30 + R;
    b.cyl(R, 0.35, M.plastic('#cdb98f', 0.4), 0, 0, hz, 40);
    b.add(disc(R, 40), head, 0, 0.36, hz);
    b.box(7, 0.3, 37, M.plastic('#cdb98f', 0.4), 0, 0, 7.5);
    b.box(5, 0.31, 36, M.plastic('#2a2723', 0.6), 0, 0, 7.5);
    const pad = b.group(0, 0.4, hz);
    b.mesh(cyl(R * 0.82, R * 0.82, 0.05, 30), M.plastic('#1d1d20', 0.4), 0, 0, 0, pad).visible = false;
    b.control('press', pad, { control: 'button', key: 'forceN', value: 10 });
    hdr(b, 'bottom').forEach((id, k) => {
      const x = (k - 0.5) * PITCH;
      b.box(1.8, 1.0, 4, M.tin(), x, 0, 27);
      b.add(box(0.64, 0.64, 3.5), M.gold(), x, 0.5, 30.2);
      b.pin(id, x, 0.5, 31.95, [0, 0, 1]);
    });
  },
};
// 5 kg bar load cell: aluminium bar with the strain-gauge window and four coloured leads
const load_cell = {
  key: P => String(P.capacityKg),
  build(b, P) {
    const bar = M.alu();
    b.box(80, 12.7, 12.7, bar, 0, 0, 0);
    const side = decal('loadcellSide', 512, 82, (g, W, H) => {
      g.fillStyle = 'rgba(25,26,28,0.92)';
      g.beginPath(); g.arc(W * 0.43, H / 2, H * 0.36, 0, Math.PI * 2); g.arc(W * 0.57, H / 2, H * 0.36, 0, Math.PI * 2); g.fill();
      g.fillRect(W * 0.43, H / 2 - H * 0.08, W * 0.14, H * 0.16);
    }, { transparent: true });
    b.add(planeZ(80, 12.7), side, 0, 6.35, 6.37);
    b.add(rbox(14, 1.6, 6, 0.6), M.plastic('#f1efe7', 0.55), 0, 12.7, 0);
    for (const x of [-34, -24, 24, 34]) b.add(disc(2.1, 20), M.dark(), x, 12.72, 0);
    sticker(b, `loadcell:${P.capacityKg}`, 22, 8, 16, 12.72, 0, p => {
      p.rect(0, 0, 22, 8, { fill: '#f4f3ee' });
      p.text(`${P.capacityKg} kg`, 0, -1.4, 2.2, { weight: 700, color: '#202124' });
      p.text('1.0 mV/V ±10 %', 0, 2.2, 1.2, { weight: 500, color: '#404247' });
    });
    const cols = { RED: '#c8282d', BLK: '#1e1f22', WHT: '#ecebe6', GRN: '#2a9a4a' };
    hdr(b, 'left').forEach((id, k) => {
      const z = (k - 1.5) * PITCH;
      const tip = lead(b, [[-39, 7, z * 0.3], [-44, 5.5, z * 0.7], [-48, 4.2, z]], cols[id], { r: 0.6, tipLen: 3 });
      b.pin(id, tip.x, tip.y, tip.z, [-1, 0, 0]);
    });
  },
};

// ---------- input devices ----------
// 16 mm panel pot lying on its back (as it sits on a breadboard): phenolic back, steel can stamped "B10K", threaded
// bushing with its washer and nut, and a fluted knob with a pointer line on the knurled shaft; lugs out of the front
const POT_Z = -1.6;
const potDecal = () => decal('potB10K', 128, 48, (g, W, H) => {
  g.fillStyle = 'rgba(36,38,42,0.8)'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 ${H * 0.66}px ${FONT}`; g.fillText('B10K', W / 2, H / 2);
}, { transparent: true });
function knobOnShaft(b, parent, r, h, y0) {
  b.mesh(ribbed(r, h, 18, 0.3), M.plastic('#26282c', 0.5), 0, y0, 0, parent);
  b.mesh(cyl(r * 0.8, r * 0.82, 0.5, 28), M.plastic('#33363b', 0.45), 0, y0 + h + 0.25, 0, parent);
  b.mesh(box(0.7, 0.12, r * 0.75), M.plastic('#f1efe8', 0.4), 0, y0 + h + 0.53, -r * 0.42, parent);
}
const pot = {
  build(b) {
    const z = POT_Z, steel = M.metal('#b9bdc2', 0.45);
    b.cyl(8.2, 2, M.plastic('#3a2f26', 0.7), 0, 0, z, 36);
    b.add(lathe('potcan', [[0, 0], [8.2, 0], [8.2, 4.6], [7.8, 5], [0, 5]], 36), steel, 0, 2, z);
    for (const a of [0.6, 2.7, 4.8]) b.box(1.6, 1.4, 0.4, steel, Math.sin(a) * 8.3, 1.2, z + Math.cos(a) * 8.3, a);   // crimp tabs
    b.box(1.2, 1.4, 2.4, steel, 0, 7, z - 6.4);                                                                       // anti-rotation lug
    b.add(planeUp(5.6, 2.1), potDecal(), 0, 7.02, z + 5.4);
    b.add(lathe('potbush', [[0, 0], ...[0, 1, 2, 3, 4].flatMap(i => [[3.5, i + 0.2], [3.2, i + 0.6], [3.5, i + 1]]), [0, 5]], 20), M.metal('#c9ccd0', 0.4), 0, 7, z);
    b.cyl(5.2, 0.5, M.metal('#c3c7cc', 0.45), 0, 7, z, 28);
    b.add(cyl(5.6, 5.6, 2, 6), M.metal('#bfc3c8', 0.42), 0, 8.5, z, Math.PI / 6);
    hdr(b, 'bottom').forEach((id, k) => {
      const x = (k - 1) * 2 * PITCH;
      b.box(2.2, 0.4, 5.2, M.tin(), x, 0.8, 7.8);
      b.pin(id, x, 1.2, 10.4, [0, 0, 1]);
    });
    // the knurled shaft and the knob turn together
    const knob = b.group(0, 12, z);
    b.mesh(ribbed(3, 2.4, 9, 0.2, 1), M.metal('#d0d3d7', 0.35), 0, 0, 0, knob);
    knobOnShaft(b, knob, 6, 6.4, 1.6);
    b.control('knob', knob, { control: 'pot', key: 'pos', turn: 300 });
    b.move(knob, dev => { knob.rotation.y = -((dev.env?.pos ?? 0.5) - 0.5) * 300 * DEG; });
  },
};
// 60 mm slide potentiometer on its board: steel frame over a black base, slot with the fader, "B10K" stamped on the side
const slide_pot = {
  build(b) {
    const travel = 45, cx = 2, pins = crow(b, hdr(b, 'left'), -35.2, 0, 'z');
    const y = pcb(b, {
      w: 75, d: 22, color: 'black', r: 1.2,
      silk: p => {
        p.pinLabels(pins, 'left', { off: 2.0, h: 0.9 });
        for (const x of [-30, 30]) p.hole(x, -7.5, 1.4);
        // travel scale above the frame: 0 at the left end, 10 at the right
        for (let i = 0; i <= 10; i++) { const x = cx + (i / 10 - 0.5) * travel; p.line([[x, -5.4], [x, i % 5 ? -6.2 : -6.8]], { lw: 0.22 }); }
        p.text('0', cx - travel / 2, -7.7, 1.0); p.text('10', cx + travel / 2, -7.7, 1.0);
        p.text('10 kΩ LINEAR', 18, 7.6, 1.0, { weight: 700 });
      },
    });
    maleHeader(b, pins);
    const steel = M.metal('#b4b9bf', 0.42);
    b.box(60, 1.6, 9, M.plastic('#1c1d20', 0.55), cx, y, 0);
    b.box(60, 5.4, 9, steel, cx, y + 1.6, 0);
    b.box(54, 0.2, 1.6, M.dark(), cx, y + 7, 0);
    for (const s of [-1, 1]) b.add(disc(1.1, 16), M.dark(), cx + s * 28, y + 7.01, 0);
    b.add(planeZ(16, 3), decal('slidePotSide', 256, 48, (g, W, H) => {
      g.fillStyle = 'rgba(38,40,44,0.7)'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `700 ${H * 0.62}px ${FONT}`; g.fillText('B10K', W / 2, H / 2);
    }, { transparent: true }), cx + 18, y + 4.1, 4.51);
    const sl = b.group(cx, y + 7, 0);
    b.mesh(box(2, 4, 1.2), M.steel(), 0, 2, 0, sl);
    b.mesh(rbox(8, 7, 12, 1), M.plastic('#1f2023', 0.5), 0, 3.4, 0, sl);
    for (const x of [-2.6, 2.6]) b.mesh(box(0.7, 0.3, 10.6), M.plastic('#2a2b2f', 0.6), x, 10.5, 0, sl);
    b.mesh(box(0.8, 0.1, 10), M.plastic('#f0eee7', 0.4), 0, 10.42, 0, sl);
    b.control('slider', sl, { control: 'slider', key: 'pos', axis: 'x', travel });
    b.move(sl, dev => { sl.position.x = cx + ((dev.env?.pos ?? 0.5) - 0.5) * travel; });
  },
};
// KY-023: the two-axis thumbstick on its board: plastic base, stamped-steel frame round the gimbal ball, the X and Y
// pots on two sides, the push switch under it, and a dished thumb cap on a short stem that tilts about the ball's centre
export const JS_PIVOT = 5.4;                     // gimbal centre above the board top (mm)
const joystick = {
  build(b) {
    const pins = crow(b, hdr(b, 'left'), -15.5, 0, 'z');
    const y = pcb(b, { w: 34, d: 26, color: 'black', r: 1.2, silk: p => { p.pinLabels(pins, 'left', { off: 2.1, h: 0.85 }); for (const [x, z] of [[-13, -10], [13, -10], [-13, 10], [13, 10]]) p.hole(x, z, 1.4); } });
    maleHeader(b, pins, { style: 'out', dir: [-1, 0] });
    const cx = 3, steel = M.metal('#b7bcc2', 0.45), base = M.plastic('#2a2c30', 0.55), potBody = M.plastic('#2d3f57', 0.5);
    b.box(16, 3.4, 16, base, cx, y, 0);
    // X pot behind the gimbal (−Z), Y pot on its right (+X), each with its steel clip; push switch on the left
    b.box(11, 7.4, 2.6, potBody, cx, y + 0.4, -9.3);
    b.box(2.6, 7.4, 11, potBody, cx + 9.3, y + 0.4, 0);
    b.box(7, 0.4, 3, steel, cx, y + 7.8, -9.3);
    b.box(3, 0.4, 7, steel, cx + 9.3, y + 7.8, 0);
    b.box(2.4, 4, 6, M.plastic('#e9e7e1', 0.5), cx - 9.2, y, 3);
    // frame: four walls with the top band, the ball showing through a round opening
    for (const s of [-1, 1]) {
      b.box(15.4, 6.2, 0.5, steel, cx, y + 3.4, s * 7.45);
      b.box(0.5, 6.2, 14.4, steel, cx + s * 7.45, y + 3.4, 0);
    }
    b.add(lathe('jsframe', [[6.4, 0], [7.7, 0], [7.7, 0.5], [6.4, 0.5]], 32), steel, cx, y + 9.6, 0);
    // the gimbal ball (centre JS_PIVOT above the board): the stick tilts about its centre, as on the real part
    b.add(lathe('jsball', Array.from({ length: 9 }, (_, i) => [6.3 * Math.cos((i / 8) * Math.PI / 2), 6.3 * Math.sin((i / 8) * Math.PI / 2)]), 28), M.plastic('#202226', 0.45), cx, y + JS_PIVOT, 0);
    const stick = b.group(cx, y + JS_PIVOT, 0);
    const lift = b.group(0, 0, 0, stick);
    b.mesh(cyl(1.7, 2, 13.2, 16), M.plastic('#2b2d31', 0.5), 0, 6.6, 0, lift);        // stem from the ball's centre up to the cap
    // dished thumb cap with a raised rim and a ring of grip bumps
    b.mesh(lathe('thumbcap2', [[0, 3.6], [5.6, 4.2], [7.4, 5.2], [8.6, 5.4], [8.8, 4.6], [8.6, 2.2], [7.4, 0.6], [3.6, 0], [0, 0]], 36), M.plastic('#33363c', 0.6), 0, 13.2, 0, lift);
    b.mesh(lathe('thumbring', [[7.2, 0], [8.4, 0], [8.4, 0.35], [7.2, 0.35]], 36), M.plastic('#4a4d54', 0.55), 0, 13.2 + 5.2, 0, lift);
    b.control('stick', stick, { control: 'joystick', key: 'x', keyY: 'y', press: 'pressed', tilt: 25 });
    b.move(stick, dev => { const e = dev.env || {}; stick.rotation.set(-(e.y ?? 0) * 25 * DEG, 0, -(e.x ?? 0) * 25 * DEG); });
    b.move(lift, dev => { lift.position.y = dev.env?.pressed ? -0.8 : 0; });
  },
};
const CAPS = { red: '#d8352a', blue: '#2a62d6', yellow: '#f0c419', green: '#2f9e4a', black: '#202124', white: '#efeee8' };
const pushbutton = {
  build(b) {
    const cap = tact(b, 0, -1.5, { kind: 'big', y: 0.6, cap: CAPS[b.P.cap] || CAPS.red });
    b.box(12, 0.6, 12, M.plastic('#202124', 0.6), 0, 0, -1.5);
    hdr(b, 'bottom').forEach((id, k) => {
      const x = (k - 0.5) * 2 * PITCH;
      b.box(0.9, 0.35, 4.5, M.tin(), x, 0.15, 6.5);
      b.pin(id, x, 0.4, 8.75, [0, 0, 1]);
    });
    b.control('cap', cap, { control: 'button', key: 'pressed' });
    const y0 = cap.position.y;
    b.move(cap, dev => { cap.position.y = y0 - (dev.env?.pressed ? 0.6 : 0); });
  },
  key: P => P.cap,
};
const toggle_switch = {
  build(b) {
    b.box(13, 9, 8, M.plastic('#1c1d20', 0.55), 0, 0, -0.5);
    b.add(lathe('hexnut', [[3.1, 0], [5.2, 0], [5.2, 2], [3.1, 2]], 6), M.metal('#b9bcc0', 0.52), 0, 9, -0.5);
    b.cyl(3.0, 5, M.metal('#b4b7bb', 0.55), 0, 11, -0.5, 20);
    hdr(b, 'bottom').forEach((id, k) => {
      const x = (k - 1) * 4.7;
      b.box(2.2, 0.4, 4.2, M.tin(), x, 1.2, 5.5);
      b.pin(id, x, 1.6, 7.6, [0, 0, 1]);
    });
    const lever = b.group(0, 15.5, -0.5);
    b.mesh(lathe('bat', [[0, 0], [1.3, 0], [1.0, 9], [1.4, 10.2], [0, 10.6]], 16), M.metal('#c9ccd0', 0.42), 0, 0, 0, lever);
    b.control('lever', lever, { control: 'switch', key: 'side', values: ['A', 'B'] });
    // the lever points away from the terminal it connects COM to
    b.move(lever, dev => { lever.rotation.z = (dev.env?.side === 'B' ? 1 : -1) * 18 * DEG; });
  },
};
// micro limit switch (20 × 6.4 × 10 mm): two through mounting holes, red plunger, hinged steel lever with a curled
// tip, moulded terminal names on the front and three solder tabs (with their holes) bent forward
const limit_switch = {
  build(b) {
    const body = M.plastic('#1c1d20', 0.5), zc = -1.8;
    b.add(rbox(20, 10, 6.4, 0.45), body, 0, 0, zc);
    b.box(19.2, 0.2, 0.3, M.plastic('#26272b', 0.6), 0, 6.6, zc + 3.12);   // cover seam
    for (const x of [-4.75, 4.75]) {
      b.add(cyl(1.15, 1.15, 6.5, 18), M.dark(), x, 5, zc, 0, Math.PI / 2);
      b.add(cyl(1.55, 1.55, 6.44, 18), M.plastic('#232428', 0.45), x, 5, zc, 0, Math.PI / 2);
    }
    b.add(planeZ(19, 4.2), decal('limitFace', 384, 84, (g, W, H) => {
      g.fillStyle = 'rgba(200,202,206,0.5)'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `700 ${H * 0.42}px ${FONT}`;
      [['C', -7.6], ['NO', 0], ['NC', 7.6]].forEach(([t, x]) => g.fillText(t, W / 2 + (x / 19) * W, H * 0.62));
      g.font = `600 ${H * 0.3}px ${FONT}`; g.fillText('5A 250V~', W / 2, H * 0.18);
    }, { transparent: true }), 0, 3.0, zc + 3.23);
    b.add(rbox(2.2, 1.4, 2.6, 0.4), M.plastic('#c8282d', 0.45), -3.5, 9.6, zc);
    hdr(b, 'bottom').forEach((id, k) => {
      const x = (k - 1) * 7.6;
      b.box(3.2, 0.5, 4.6, M.tin(), x, 1.2, 3.6);
      b.add(disc(0.65, 14), M.dark(), x, 1.71, 4.3);
      b.pin(id, x, 1.7, 5.9, [0, 0, 1]);
    });
    // lever: hooked into the end of the body, pressing the plunger; the free end is curled up
    b.box(1.6, 1.0, 3.2, M.plastic('#26272b', 0.5), -8.9, 9.6, zc);
    const lever = b.group(-8.6, 10.4, zc);
    b.mesh(box(17.5, 0.35, 4), M.steel(), 8.75, 0, 0, lever);
    b.mesh(box(0.35, 1.6, 4), M.steel(), -0.05, -0.65, 0, lever);
    const curl = b.mesh(cyl(0.75, 0.75, 4, 14), M.steel(), 17.45, 0.6, 0, lever);
    curl.rotation.x = Math.PI / 2;
    b.control('lever', lever, { control: 'button', key: 'pressed' });
    b.move(lever, dev => { lever.rotation.z = (dev.env?.pressed ? 2 : 11) * DEG; });
  },
};
const encoder_ky040 = {
  build(b) {
    const pins = crow(b, hdr(b, 'left'), -14.5, 0, 'z');
    const y = pcb(b, { w: 32, d: 19, color: 'blue', r: 1, silk: p => { p.pinLabels(pins, 'left', { off: 2.0, h: 0.85 }); p.hole(13.5, -7, 1.3); } });
    maleHeader(b, pins, { style: 'out', dir: [-1, 0] });
    smds(b, [[-6.5, -5.5, 'r', Math.PI / 2], [-4.5, -5.5, 'r', Math.PI / 2], [-6.5, 5.5, 'r', Math.PI / 2]]);
    const cx = 5;
    b.box(13.2, 5.5, 12.4, M.plastic('#1e1f22', 0.6), cx, y, 0);
    b.box(12.4, 1, 12.4, M.metal('#bcc0c5', 0.4), cx, y + 5.5, 0);
    b.add(lathe('encbush', [[0, 0], ...[0, 1, 2, 3, 4].flatMap(i => [[3.5, i + 0.2], [3.2, i + 0.6], [3.5, i + 1]]), [0, 5]], 20), M.metal('#c7cacf', 0.4), cx, y + 6.5, 0);
    const knob = b.group(cx, y + 11.5, 0);
    b.mesh(ribbed(3, 2.4, 10, 0.2, 1), M.metal('#d0d3d7', 0.35), 0, 0, 0, knob);
    knobOnShaft(b, knob, 6.5, 7.4, 1.6);
    b.control('knob', knob, { control: 'encoder', key: 'position', press: 'pressed', step: 18 });
    b.move(knob, dev => {
      knob.rotation.y = -(dev.env?.position ?? 0) * 18 * DEG;
      knob.position.y = y + 11.5 - (dev.env?.pressed ? 0.6 : 0);
    });
  },
};
const KEYS = [['1', '2', '3', 'A'], ['4', '5', '6', 'B'], ['7', '8', '9', 'C'], ['*', '0', '#', 'D']];
const keypad_4x4 = {
  build(b) {
    const kx = c => (c - 1.5) * 16.5, kz = r => -31 + 8 + r * 14.5;
    const face = decal('keypad', 552, 496, (g, W, H) => {
      const k = W / 69;
      g.fillStyle = '#2a2b2f'; g.fillRect(0, 0, W, H);
      KEYS.forEach((rowK, r) => rowK.forEach((s, c) => {
        const x = (kx(c) + 34.5) * k, z = (kz(r) + 31) * k, letter = /[A-D]/.test(s), sym = /[*#]/.test(s);
        g.fillStyle = letter ? '#c33b33' : sym ? '#3e6cc4' : '#efeee8';
        g.beginPath(); g.roundRect(x - 6.5 * k, z - 5.8 * k, 13 * k, 11.6 * k, 1.6 * k); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x - 6 * k, z - 5.4 * k, 12 * k, 1.4 * k);
        g.fillStyle = letter || sym ? '#ffffff' : '#25262a'; g.font = `700 ${6 * k}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(s, x, z + 0.3 * k);
      }));
    }, { rough: 0.55 });
    b.box(69, 0.8, 62, M.plastic('#2a2b2f', 0.6), 0, 0, -7);
    b.add(planeUp(69, 62), face, 0, 0.82, -7);
    // ribbon tail and the 8-way female connector (wires plug into its +Z face)
    b.box(20, 0.3, 10, M.plastic('#3a2f23', 0.5), 0, 0, 29);
    for (let k = 0; k < 8; k++) b.box(0.8, 0.31, 10, M.metal('#b8bcc2', 0.4), (k - 3.5) * PITCH, 0, 29);
    b.box(20.6, 2.6, 6, M.plastic('#18191b', 0.5), 0, 0, 35);
    hdr(b, 'bottom').forEach((id, k) => {
      const x = (k - 3.5) * PITCH;
      b.add(box(1.2, 1.2, 0.1), M.dark(), x, 1.3, 38.02);
      b.pin(id, x, 1.3, 38, [0, 0, 1]);
    });
    // invisible hit pads for every key and one shadow that shows the held key pressed in
    const hitMat = M.plastic('#000000', 1);
    KEYS.forEach((rowK, r) => rowK.forEach((s, c) => {
      const hit = b.mesh(box(13, 1, 11.6), hitMat, kx(c), 1.1, kz(r));
      hit.visible = false; hit.castShadow = false;
      b.control('key' + s, hit, { control: 'button', key: 'key', value: s });
    }));
    const pressMat = b.own(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
    const pressed = b.mesh(planeUp(13, 11.6), pressMat, 0, 0.86, 0);
    pressed.castShadow = false; pressed.visible = false;
    b.on(dev => {
      const k = dev.env?.key;
      const r = KEYS.findIndex(rr => rr.includes(k));
      pressed.visible = r >= 0;
      if (r >= 0) pressed.position.set(kx(KEYS[r].indexOf(k)), 0.86, kz(r));
    });
  },
};
const touch_ttp223 = {
  build(b) {
    const { y } = breakout(b, {
      w: 24, d: 15, color: 'red',
      silk: p => {
        p.circle(2.5, -1.6, 5.2, { fill: 'rgba(255,190,170,0.18)' }); p.circle(2.5, -1.6, 5.2, { lw: 0.25 });
        p.text('TOUCH', 2.5, -1.6, 1.0, { weight: 700 });
      },
    });
    const led = smdLed(b, -8.5, -3.5, 'red');
    sot23(b, -8.5, 1, 6);
    const pad = b.group(2.5, y + 0.05, -1.6);
    const hit = b.mesh(cyl(5.2, 5.2, 0.1, 28), M.plastic('#000000', 1), 0, 0, 0, pad);
    hit.visible = false;
    b.control('pad', pad, { control: 'button', key: 'touch' });
    b.on(dev => led.set(on(dev) && dev.state?.read?.out ? 1 : 0));
  },
};
const ir_receiver = {
  build(b) {
    const { y } = breakout(b, { w: 20, d: 15, color: 'black', out: [0, 1], silk: p => { p.text('S', -2.54, 2.6, 0.9); p.text('−', 2.54, 2.6, 1.0); p.hole(-7.2, -4.5, 1.2); } });
    b.add(rbox(6.4, 5, 7, 0.8), M.plastic('#131416', 0.3), 1, y, -2.5);
    b.add(sphere(2.3, 20, 12), M.plastic('#17181a', 0.15), 1, y + 5, -2.5);
    for (const u of [-1.27, 0, 1.27]) b.box(0.45, 2, 0.45, M.tin(), 1 + u, y, 1.2);
    // the module's LED hangs off the S line: it flickers while a remote frame comes in
    const led = smdLed(b, 6.5, -4.5, 'red');
    b.on((dev, dt, t) => led.set(on(dev) && dev.state?.sKey === 2 ? 0.55 + 0.45 * Math.sin(t * 90) : 0));
  },
};

export const SENSOR_VIEWS = {
  mpu6050, hcsr04, ir_line, ir_obstacle, ldr_module, dht11, dht22, bmp280, vl53l0x, hx711, load_cell, hall_a3144, pir,
  acs712, ina219, tilt_sw520d, sound_ky038, soil_moisture, water_level, mq2, flame, ds18b20, lm35, fsr402,
};
export const INPUT_VIEWS = { pot, slide_pot, joystick, pushbutton, toggle_switch, limit_switch, encoder_ky040, keypad_4x4, touch_ttp223, ir_receiver };
export { breakout };
