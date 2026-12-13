// Robotics Lab — DC gear motors, pump, vibration module and steppers (stand-alone views), plus the motor and
// wheel builders the robot kits reuse. Shafts turn from dev.phys (DC motors: angle in rad at the output shaft,
// steppers: angle in degrees). Datasheet outlines: TT 70 × 22.5 × 18.8 with a double-D shaft, N20 12 × 10
// with a 3 mm D shaft, 130 can 25 × 20 × 15, 28BYJ-48 Ø28 with 35 mm ear holes and an 8 mm offset shaft,
// NEMA 17 42.3 mm square with a Ø22 pilot and a 5 mm D shaft.
import * as THREE from 'three';
import {
  Kit, MAT, G, T, I4, mul, pt, rbox, box, cyl, cylX, cylZ, bcyl, slab, lathe, dShape, rrectShape, gearShape, planeUp, planeZ,
  texMat, txt, femaleHousing, wires, screw, holeMark, DEG, TAU, num,
} from './kits-common.js';
import { SOLDER } from './materials.js';

const YELLOW = () => MAT.plastic(0xf3c21a, 0.5);
const motorAngle = dev => num(dev.phys?.angle, 0);
const changed = (o, key, v) => { const before = o[key]; o[key] = v; return before !== v; };

// ---------- TT gear motor ----------
// Local frame: long axis X (motor can at −X, gearbox at +X), lying on its broad face (y = 0…18.8), output
// shaft axis vertical through (24, ·, 0). Returns the tab tips (M+, M−) in `parent` space.
export function ttMotor(k, parent, m) {
  const yel = YELLOW(), seg = k.seg(28);
  k.add(parent, rbox(47, 9.2, 22.5, 1.2), yel, mul(m, T(11.5, 0, 0)));
  k.add(parent, rbox(47, 9.2, 22.5, 1.2), yel, mul(m, T(11.5, 9.6, 0)));
  k.add(parent, box(46.2, 0.5, 21.7), MAT.plastic(0xb88f0e, 0.6), mul(m, T(11.5, 9.4, 0)));
  for (const [y, r] of [[18.8, 0], [0, Math.PI]]) {
    k.add(parent, bcyl(5.4, 1.3, 0.3, seg), yel, mul(m, T(24, y, 0, r)));
    for (const [x, z] of [[-5.5, 6.5], [11.5, 6.5]]) holeMark(k, parent, mul(m, T(x, y + (r ? -0.04 : 0.04), z)), 1.6);
  }
  for (const [x, z] of [[1.5, -8.6], [32, 8.4], [32, -8.4]]) screw(k, parent, mul(m, T(x, 18.8, z)), 2);
  // can held in a yellow cradle with a white strap, plastic end cap with the solder tabs
  const flat = [1, 0.75, 1];
  k.add(parent, cylX(10, 20.5, seg), MAT.can(), mul(m, T(-22.2, 9.4, 0, 0, 0, 0, flat)));
  for (const s of [-1, 1]) k.add(parent, rbox(11, 16.5, 2.2, 0.6), yel, mul(m, T(-17.2, 1.2, s * 10.4)));
  k.add(parent, cylX(10.5, 3, seg), MAT.white(), mul(m, T(-21.5, 9.4, 0, 0, 0, 0, flat)));
  k.add(parent, cylX(9.4, 3, seg), MAT.plastic(0xe9e4d6, 0.5), mul(m, T(-33.8, 9.4, 0, 0, 0, 0, flat)));
  k.add(parent, cylX(2.3, 1.2, 16), MAT.brass(), mul(m, T(-35.6, 9.4, 0)));
  k.add(parent, cyl(0.9, 0.5, 12), MAT.plastic(0xd02a22, 0.5), mul(m, T(-35.1, 14.6, -5, 0, 0, Math.PI / 2)));
  const tips = [];
  for (const z of [-5, 5]) {
    k.add(parent, box(3.2, 2.6, 0.4), MAT.tin(), mul(m, T(-36.6, 9.4, z)));
    tips.push(pt(m, -38.2, 9.4, z));
  }
  return { tips, shaft: pt(m, 24, 9.4, 0) };
}
// white double-D output shaft, centred on the origin, axis Y, 37.6 mm long
export function ttShaft(k, parent, m) {
  k.add(parent, slab('ttshaft', 37.6, () => dShape(2.7, 1.85), 0.2, 12), MAT.nylon(), mul(m, T(0, 0, 0, -Math.PI / 2)));
}

// Robot wheel: axle along X through the origin, outer face (spokes, screw) toward −X, width w.
export function wheel(k, parent, m, D, o = {}) {
  const w = o.w ?? 26, R = D / 2, ri = R - Math.max(5, D * 0.11), hubCol = o.hub ?? 0xf3c21a, seg = k.seg(40);
  const hub = MAT.plastic(hubCol, 0.5), rub = MAT.rubber();
  const toX = T(0, 0, 0, 0, 0, -Math.PI / 2);                 // lathe axis Y → X
  // tread blocks stand 0.7 mm proud of the tyre body; their tops are the wheel radius (the floor contact)
  const Rb = k.low ? R : R - 0.7;
  k.add(parent, G(`tyre:${D}:${w}:${seg}:${Rb}`, () => lathe([[ri, -w / 2], [Rb - 2.2, -w / 2], [Rb - 0.4, -w / 2 + 1.6], [Rb, -w / 2 + 3.5], [Rb, w / 2 - 3.5], [Rb - 0.4, w / 2 - 1.6], [Rb - 2.2, w / 2], [ri, w / 2]], seg)), rub, mul(m, toX));
  if (!k.low) {
    const n = Math.round(D * 0.55);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      for (const s of [-1, 1]) k.add(parent, box(w * 0.34, 1.1, 2.2), rub, mul(m, T(s * w * 0.2, 0, 0, a + s * 0.15), T(0, R - 0.55, 0)));
    }
  }
  k.add(parent, G(`rim:${D}:${w}:${seg}`, () => lathe([[ri + 0.2, -w / 2 + 1], [ri - 2, -w / 2 + 1], [ri - 2, w / 2 - 1], [ri + 0.2, w / 2 - 1]], seg)), hub, mul(m, toX));
  const spokes = o.spokes ?? 6;
  for (let i = 0; i < spokes; i++) k.add(parent, box(3, ri - 6, 3.2), hub, mul(m, T(-w / 2 + 4.5, 0, 0, (i / spokes) * TAU), T(0, (ri + 4) / 2, 0)));
  k.add(parent, cylX(6.2, w - 6, k.seg(24)), hub, mul(m, T(-1, 0, 0)));
  k.add(parent, cylX(3.4, 1.2, k.seg(16)), MAT.black(), mul(m, T(-w / 2 + 2.3, 0, 0)));
  screw(k, parent, mul(m, T(-w / 2 + 2.8, 0, 0, 0, 0, Math.PI / 2)), 2);
}

// ---------- N20 micro gear motor ----------
// Local frame: axis along +Z (output shaft toward +Z), centre of the 12 × 10 section on the axis; z0 = the
// back end of the motor can. Returns the solder tab tips at the back.
export function n20Motor(k, parent, m, z0 = -14) {
  const seg = k.seg(24);
  k.add(parent, slab('n20can', 15, () => dShape(6, 5), 0.3, 16), MAT.can(), mul(m, T(0, 0, z0 + 7.5)));
  k.add(parent, slab('n20cap', 1.8, () => dShape(5.6, 4.6), 0.25, 14), MAT.black(), mul(m, T(0, 0, z0 - 0.9)));
  for (const [z, t] of [[z0 + 15.4, 0.8], [z0 + 19.4, 0.8], [z0 + 23.4, 0.8]]) k.add(parent, rbox(12, t, 10, 0.2), MAT.metal(0xd8dadd, 0.3), mul(m, T(0, 0, z, Math.PI / 2), T(0, -t / 2, 0)));
  for (const [x, y] of [[-4.6, -3.6], [4.6, -3.6], [-4.6, 3.6], [4.6, 3.6]]) k.add(parent, cylZ(0.5, 8.4, 8), MAT.steel(), mul(m, T(x, y, z0 + 19.4)));
  for (const [x, y, r, z] of [[1.5, 1, 4.4, z0 + 17.4], [-1.8, -0.8, 3.6, z0 + 21.4]]) {
    k.add(parent, slab(`n20g:${r}`, 1, () => gearShape(Math.round(r * 3.2), 0.6), 0.1, 6), MAT.brass(), mul(m, T(x, y, z)));
  }
  k.add(parent, cylZ(2, 1.1, seg), MAT.brass(), mul(m, T(0, 0, z0 + 24.4)));
  const tips = [];
  for (const x of [-3.2, 3.2]) {
    k.add(parent, box(1.6, 0.3, 2.4), MAT.tin(), mul(m, T(x, 2.6, z0 - 2.4)));
    tips.push(pt(m, x, 2.6, z0 - 3.6));
  }
  return { tips, shaftZ: z0 + 25 };
}
// The magnetic encoder on the back of an n20Motor (same frame and z0): its round PCB with the two Hall sensors, the
// magnet disc on the motor shaft, and the shrouded 1.5 mm six-pin socket (M1, GND, C1, C2, VCC, M2), as on the
// stand-alone motor_n20_enc. The motor's own tabs are soldered to the PCB, so its wires leave from the socket.
// Returns the socket contacts { M1, GND, C1, C2, VCC, M2 } (in parent space) and the way they face (unit vector).
export const N20_ENC_PINS = ['M1', 'GND', 'C1', 'C2', 'VCC', 'M2'];
export function n20Encoder(k, parent, m, z0 = -14) {
  k.add(parent, rbox(12, 12, 1.2, 0.2), MAT.pcb('green'), mul(m, T(0, -5, z0 - 2.6)));
  for (const x of [-3.4, 3.4]) k.add(parent, box(1.4, 1.1, 0.4), MAT.black(), mul(m, T(x, -0.8, z0 - 3.4)));
  k.add(parent, cylZ(3.3, 1.6, k.seg(24)), MAT.plastic(0x232428, 0.4), mul(m, T(0, 0, z0 - 4.2)));
  const zf = z0 - 8.4, p = 1.5, out = {};
  k.add(parent, rbox(10.2, 3.2, 5.2, 0.25), MAT.nylon(), mul(m, T(0, 3.4, zf + 2.6)));
  N20_ENC_PINS.forEach((id, i) => {
    const x = -(i - 2.5) * p;
    k.add(parent, box(0.9, 1.4, 0.2), MAT.hole(), mul(m, T(x, 5.0, zf - 0.02)));
    k.add(parent, box(0.4, 0.4, 4.2), MAT.gold(), mul(m, T(x, 5.0, zf + 2.3)));
    out[id] = pt(m, x, 5.0, zf);
  });
  return { contacts: out, out: pt(m, 0, 0, -1).sub(pt(m, 0, 0, 0)).normalize() };
}

// 3 mm D output shaft from z = 0 to z = len, axis Z
export function n20Shaft(k, parent, m, len = 6.2) {
  k.add(parent, slab(`n20shaft:${len}`, len, () => dShape(1.5, 1.0, false), 0.1, 10), MAT.steel(), mul(m, T(0, 0, len / 2)));
}

// ---------- stepper bodies ----------
const chamfer = (s, c) => { const h = s / 2, sh = new THREE.Shape(); sh.moveTo(-h + c, -h); sh.lineTo(h - c, -h); sh.lineTo(h, -h + c); sh.lineTo(h, h - c); sh.lineTo(h - c, h); sh.lineTo(-h + c, h); sh.lineTo(-h, h - c); sh.lineTo(-h, -h + c); sh.closePath(); return sh; };
const nemaLabel = () => texMat('nema17', 320, 160, (c, w, h) => {
  c.fillStyle = '#e9e7e1'; c.fillRect(0, 0, w, h);
  txt(c, 'NEMA 17', w / 2, h * 0.3, 44, '#16171a', { weight: 700 });
  txt(c, '1.8° · 1.7 A/phase', w / 2, h * 0.62, 24, '#16171a');
  txt(c, '45 N·cm', w / 2, h * 0.84, 22, '#16171a');
});
// NEMA 17 lying on its back (y = 0…40), shaft up through the origin's axis. Returns the side connector point.
export function nema17Body(k, parent, m) {
  const sq = 42.3, up = T(0, 0, 0, -Math.PI / 2);
  const cap = MAT.metal(0x1c1d21, 0.45);
  k.add(parent, slab('nemacapR', 8, () => chamfer(sq, 4.4), 0.5), cap, mul(m, T(0, 4, 0), up));
  k.add(parent, slab('nemastack', 23.6, () => chamfer(sq - 0.5, 4.6), 0.15), MAT.metal(0xb8bcc3, 0.5), mul(m, T(0, 20, 0), up));
  for (const y of [12, 16, 20, 24, 28]) k.add(parent, slab('nemaline', 0.35, () => chamfer(sq - 0.3, 4.5), 0), MAT.metal(0x6f737a, 0.5), mul(m, T(0, y, 0), up));
  k.add(parent, slab('nemacapF', 8, () => chamfer(sq, 4.4), 0.5), cap, mul(m, T(0, 36, 0), up));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) holeMark(k, parent, mul(m, T(sx * 15.5, 40.03, sz * 15.5)), 1.5);
  k.add(parent, bcyl(11, 2, 0.4, k.seg(36)), cap, mul(m, T(0, 39.9, 0)));
  const lm = nemaLabel();
  if (lm) k.add(parent, planeZ(30, 15), lm, mul(m, T(0, 20, sq / 2 + 0.05)));
  // 6-pin side socket on the −Z face, near the back
  k.add(parent, rbox(12.5, 5, 5.2, 0.3), MAT.nylon(), mul(m, T(0, 2.4, -sq / 2 - 2)));
  return { socket: pt(m, 0, 4.9, -sq / 2 - 4.6) };
}
export function nemaShaft(k, parent, m, len = 24) {
  k.add(parent, slab(`nemashaft:${len}`, len, () => dShape(2.5, 2.0, false), 0.15, 14), MAT.chrome(), mul(m, T(0, len / 2, 0, -Math.PI / 2)));
}

// ---------- stand-alone views ----------
// The double shaft sticks out 9.4 mm under the gearbox, so the loose motor sits on a small printed stand.
function ttView(dev, ctx) {
  const k = new Kit(dev, ctx), lift = 12.4, stand = MAT.plastic(0x3a3d42, 0.7);
  k.add(k.root, rbox(66, 3, 24, 0.8), stand, T(-1, 0, 0));
  for (const x of [4, -27]) k.add(k.root, rbox(8, lift - 3, 20, 0.6), stand, T(x, 3, 0));
  holeMark(k, k.root, T(24, 3.02, 0), 3.4);
  const { tips } = ttMotor(k, k.root, T(0, lift, 0));
  ['M+', 'M-'].forEach((id, i) => k.pin(id, k.root, tips[i].toArray(), [-1, 0, 0]));
  const shaft = k.group(k.root, T(24, lift + 9.4, 0));
  ttShaft(k, shaft, I4());
  k.on(d => changed(shaft.rotation, 'y', motorAngle(d)));
  return k.build();
}

function n20View(dev, ctx) {
  const k = new Kit(dev, ctx), enc = k.type === 'motor_n20_enc';
  if (!enc) {
    const { tips } = n20Motor(k, k.root, T(0, 5, 0), -15);
    ['M+', 'M-'].forEach((id, i) => k.pin(id, k.root, tips[i].toArray(), [0, 0, -1]));
    const shaft = k.group(k.root, T(0, 5, 10.8));
    n20Shaft(k, shaft, I4());
    k.on(d => changed(shaft.rotation, 'z', motorAngle(d)));
    return k.build();
  }
  // encoder version: shaft toward −Z, encoder board and its 6-pin socket at +Z (header side 'bottom')
  const flip = T(0, 5, 0, 0, Math.PI);
  n20Motor(k, k.root, flip, -10);
  const shaft = k.group(k.root, T(0, 5, -15.4, 0, Math.PI));
  n20Shaft(k, shaft, I4());
  k.add(k.root, rbox(12, 12, 1.2, 0.2), MAT.pcb('green'), T(0, 0, 12.6));
  k.add(k.root, box(1.4, 1.1, 0.4), MAT.black(), T(3.4, 4.2, 13.4));
  k.add(k.root, box(1.4, 1.1, 0.4), MAT.black(), T(-3.4, 4.2, 13.4));
  const disc = k.group(k.root, T(0, 5, 14.2));
  k.add(disc, cylZ(3.3, 1.6, k.seg(24)), MAT.plastic(0x232428, 0.4), I4());
  k.add(disc, box(0.8, 2.6, 1.7), MAT.plastic(0xd8d2c0, 0.5), T(0, 1.8, 0));
  // shrouded 1.5 mm header: contacts in a row at the open (+Z) face
  const ids = ['M1', 'GND', 'C1', 'C2', 'VCC', 'M2'], p = 1.5, zf = 18.4;
  k.add(k.root, rbox(10.2, 3.2, 5.2, 0.25), MAT.nylon(), T(0, 8.4, zf - 2.6));
  ids.forEach((id, i) => {
    const x = (i - 2.5) * p;
    k.add(k.root, box(0.9, 1.4, 0.2), MAT.hole(), T(x, 10.0, zf + 0.02));
    k.add(k.root, box(0.4, 0.4, 4.2), MAT.gold(), T(x, 10.0, zf - 2.3));
    k.pin(id, k.root, [x, 10.0, zf], [0, 0, 1]);
  });
  k.on(d => {
    const a = motorAngle(d), g = d.def?.spec?.gear ?? k.def.spec.gear;
    const m1 = changed(shaft.rotation, 'z', -a);
    return changed(disc.rotation, 'z', (a * g) % TAU) || m1;
  });
  return k.build();
}

function m130View(dev, ctx) {
  const k = new Kit(dev, ctx), seg = k.seg(28), flat = [1, 0.75, 1];
  k.add(k.root, cylX(10, 21, seg), MAT.can(), T(-2, 7.5, 0, 0, 0, 0, flat));
  // the two vent windows in the can's flats, the copper rotor winding showing through
  for (const s of [-1, 1]) {
    k.add(k.root, box(5, 0.1, 2.2), MAT.hole(), T(-6, 7.5 + s * 7.52, s * 3.5));
    k.add(k.root, box(4.2, 0.12, 0.9), MAT.metal(0x8a4a26, 0.45), T(-6, 7.5 + s * 7.53, s * 3.5));
  }
  k.add(k.root, cylX(9.4, 4, seg), MAT.plastic(0xece6d6, 0.5), T(10.5, 7.5, 0, 0, 0, 0, flat));
  k.add(k.root, cylX(3, 1.2, 16), MAT.steel(), T(-13.1, 7.5, 0));
  k.add(k.root, cylX(2.2, 1.1, 16), MAT.brass(), T(12.9, 7.5, 0));
  ['M+', 'M-'].forEach((id, i) => {
    const z = i ? 4.5 : -4.5;
    k.add(k.root, box(2.6, 2.4, 0.4), MAT.tin(), T(13.6, 7.5, z));
    k.pin(id, k.root, [14.9, 7.5, z], [1, 0, 0]);
  });
  k.add(k.root, cyl(0.9, 0.5, 12), MAT.plastic(0xd02a22, 0.5), T(12.6, 7.5, -7.4, Math.PI / 2));
  const shaft = k.group(k.root, T(-13.5, 7.5, 0));
  k.add(shaft, cylX(1, 8, 10), MAT.chrome(), T(-4, 0, 0));
  k.add(shaft, slab('pinion8', 3, () => gearShape(8, 0.5, 0), 0.1, 4), MAT.plastic(0xd8352a, 0.45), T(-6.5, 0, 0, 0, Math.PI / 2));
  k.on(d => changed(shaft.rotation, 'x', motorAngle(d) % TAU));
  return k.build();
}

// Mini submersible pump (3–6 V), lying on its side: motor housing along X with its rating printed on it, the pump head at +X
// with the inlet grille on its end face and the barbed outlet on top. A short clear silicone tube is pushed onto the
// outlet; it fills with water while the pump delivers (dev.phys.flowLph), and the body hums while it runs.
// rating printed on the housing, 16 px/mm: u runs round the body (canvas x, 18.8 mm of arc), v along it (canvas y,
// 18 mm, top = the back end)
const pumpPrint = () => texMat('pumpprint', 300, 288, (c, w, h) => {
  c.save(); c.translate(w / 2, h / 2); c.rotate(Math.PI / 2);          // restored: the texture is redrawn once fonts load
  txt(c, 'DC 3–6 V', 0, -30, 56, 'rgba(233,231,225,0.85)', { weight: 700 });
  txt(c, '120 L/h', 0, 36, 44, 'rgba(233,231,225,0.7)');
  c.restore();
}, { alpha: true, rough: 0.5 });
const WATER = () => MAT.clear(0x3d8fe0, 0.75, 0.1);
function pumpView(dev, ctx) {
  const k = new Kit(dev, ctx), seg = k.seg(32), body = k.group(k.root), y = 12.6, top = y + 12;   // resting on the flange ring
  const shell = MAT.plastic(0x2a2c31, 0.42), head = MAT.plastic(0x33363c, 0.45), toX = T(0, y, 0, 0, 0, -Math.PI / 2);
  // housing: rounded back cap, motor body with two moulded grooves, a flange ring, then the pump head (x −22.5 … 22.5)
  k.add(body, G(`pumpbody:${seg}`, () => lathe([[0, -22.5], [9.6, -22.5], [11.2, -21.8], [11.9, -20.4], [12, -19], [12, -13.2], [11.6, -12.8],
    [11.6, -12.2], [12, -11.8], [12, 2.6], [11.6, 3], [11.6, 3.6], [12, 4], [12, 10], [0, 10]], seg)), shell, toX);
  k.add(body, G(`pumpflange:${seg}`, () => lathe([[0, 10], [12.6, 10], [12.6, 11.6], [0, 11.6]], seg)), shell, toX);
  k.add(body, G(`pumphead:${seg}`, () => lathe([[0, 11.6], [12, 11.6], [12, 21.6], [11.1, 22.5], [0, 22.5]], seg)), head, toX);
  // inlet on the end face: dark eye with six radial ribs and the impeller hub behind them
  k.add(body, cylX(8, 0.3, seg), MAT.hole(), T(22.5, y, 0));
  for (let i = 0; i < 6; i++) k.add(body, box(0.6, 16, 1.3), head, T(22.55, y, 0, (i / 6) * Math.PI));
  k.add(body, cylX(3, 0.8, k.seg(20)), head, T(22.6, y, 0));
  // rating printed on the side (canvas texture; skipped outside a browser)
  const print = pumpPrint();
  if (print) k.add(body, G('pumpprint', () => new THREE.CylinderGeometry(12.03, 12.03, 18, 24, 1, true, -Math.PI * 0.25, Math.PI * 0.5).rotateZ(Math.PI / 2)), print, T(-4, y, 0, -Math.PI / 5));
  // cable boss at the back
  k.add(body, cylX(3.2, 3, k.seg(18)), MAT.rubber(), T(-24, y, 0));
  // barbed outlet on top of the pump head, the silicone tube pushed over it and the water inside
  const ox = 16.8;
  k.add(body, G('pumpboss', () => lathe([[0, 0], [5, 0], [5, 0.6], [3.9, 1.6], [0, 1.6]], 24)), head, T(ox, top - 0.6, 0));
  k.add(body, G('nozzle', () => lathe([[2.4, 0], [3.9, 0], [3.9, 3.4], [3.4, 3.8], [3.8, 5.4], [3.3, 5.8], [3.7, 7.6], [2.4, 7.6]], 24)), head, T(ox, top + 1, 0));
  k.add(body, G('pumptube', () => lathe([[3.1, 0], [4.6, 0], [4.6, 6], [3.1, 6]], 28)), MAT.clear(0xdde8ee, 0.42, 0.18), T(ox, top + 2.4, 0));
  k.add(body, cyl(3.05, 0.1, 18), MAT.hole(), T(ox, top + 2.4, 0));
  const water = k.mesh(body, cyl(3.05, 5.8, 18), WATER(), T(ox, top + 5.3, 0));
  water.visible = false; water.castShadow = false;
  // red/black lead from the back to stripped, tinned ends lying in front (−Z) of the pump
  const ends = [[-2.54, 0.6, -20], [2.54, 0.6, -20]];
  wires(k, body, [[-25.4, y, 0], [-27.4, 9, 0], [-28, 3.4, -3], [-24, 1, -10], [-10, 0.6, -15], [0, 0.6, -17], [0, 0.6, -16.2]], ['red', 'black'], { pitch: 2, r: 0.75, ends: ends.map(e => [e[0], 0.6, -16.2]) });
  ends.forEach(([x, yy, z], i) => {
    k.add(body, cylZ(0.45, 3.8, 8), MAT.tin(), T(x, yy, z + 1.9));
    k.pin(i ? 'M-' : 'M+', body, [x, yy, z], [0, 0, -1]);
  });
  k.on(d => {
    const flowing = num(d.phys?.flowLph, 0) > 1, was = water.visible;
    water.visible = flowing;
    return vibrate(body, d, 0.06) || was !== flowing;
  });
  return k.build();
}

// running motors shake their body a little (phase taken from the real shaft angle, so it is deterministic)
function vibrate(g, d, amp) {
  const a = motorAngle(d), on = Math.abs(num(d.phys?.rpm, 0)) > 30;
  const x = on ? Math.sin(a * 7.3) * amp : 0, z = on ? Math.cos(a * 5.1) * amp : 0;
  const m = g.position.x !== x || g.position.z !== z;
  g.position.x = x; g.position.z = z;
  return m;
}

const vibLabel = () => texMat('vibmod', 360, 252, (c, w, h) => {
  c.fillStyle = SOLDER.blue; c.fillRect(0, 0, w, h);
  txt(c, 'IN', 40, h / 2 - 30, 20, '#f2f2ea', { weight: 700 });
  txt(c, 'VCC', 40, h / 2, 20, '#f2f2ea', { weight: 700 });
  txt(c, 'GND', 40, h / 2 + 30, 20, '#f2f2ea', { weight: 700 });
  txt(c, 'VIBRATION', w * 0.62, h * 0.9, 22, '#f2f2ea', { weight: 700 });
}, { pcb: true });
function vibrationView(dev, ctx) {
  const k = new Kit(dev, ctx), t = 1.6;
  k.add(k.root, rbox(30, t, 21, 0.3), MAT.pcb('blue'), I4());
  const lab = vibLabel();
  if (lab) k.add(k.root, planeUp(29.4, 20.4), lab, T(0, t + 0.02, 0));
  for (const [x, z] of [[11.5, -7], [11.5, 7]]) holeMark(k, k.root, T(x, t + 0.03, z), 1.5);
  k.add(k.root, box(2.9, 1.1, 1.6), MAT.black(), T(-3, t + 0.55, 6.5));                // SOT-23 transistor
  k.add(k.root, box(2, 0.5, 1.25), MAT.black(), T(-3, t + 0.25, 2));                    // resistor
  k.add(k.root, box(2.6, 0.9, 1.4), MAT.black(), T(-3, t + 0.45, -3));                  // flyback diode
  k.add(k.root, box(1.6, 0.6, 0.8), MAT.plastic(0xd23a2a, 0.3), T(-6.5, t + 0.3, -7));  // power LED
  const motor = k.group(k.root, T(5, t, 0));
  k.add(motor, bcyl(5, 2.7, 0.35, k.seg(32)), MAT.can(), I4());
  k.add(motor, cyl(3, 0.05, 20), MAT.plastic(0xf0efe8, 0.6), T(0, 2.72, 0));
  wires(k, k.root, [[5, t + 1.2, -4.6], [4, t + 0.6, -6.5], [1, t + 0.5, -7.5]], ['red', 'blue'], { pitch: 1.4, r: 0.4 });
  // right-angle header on the −X edge: IN, VCC, GND from −Z to +Z, pins pointing −X
  ['IN', 'VCC', 'GND'].forEach((id, i) => {
    const z = (i - 1) * 2.54;
    k.add(k.root, box(8.6, 0.64, 0.64), MAT.gold(), T(-16.3, t + 1.27, z));
    k.add(k.root, box(0.64, 2.6, 0.64), MAT.gold(), T(-12.5, t + 0.1, z));
    k.pin(id, k.root, [-20.6, t + 1.27, z], [-1, 0, 0]);
  });
  k.add(k.root, rbox(2.5, 2.54, 7.62, 0.2), MAT.black(), T(-13.6, t, 0));
  k.on(d => vibrate(motor, d, 0.12));
  return k.build();
}

function byjView(dev, ctx) {
  const k = new Kit(dev, ctx), seg = k.seg(40), st = MAT.metal(0xc5c8cd, 0.45);
  k.add(k.root, G(`byjcan:${seg}`, () => lathe([[0, 0], [13.4, 0], [14, 0.6], [14, 16.8], [13.6, 17.2], [0, 17.2]], seg)), st, I4());
  k.add(k.root, cyl(14.05, 0.5, seg), MAT.metal(0x8d9198, 0.45), T(0, 10, 0));
  k.add(k.root, slab('byjears', 0.9, () => {
    const s = rrectShape(42, 7, 3.5, [[-17.5, 0, 2.1], [17.5, 0, 2.1]]);
    return s;
  }, 0.15), st, T(0, 17.6, 0, -Math.PI / 2));
  k.add(k.root, cyl(13.6, 1.0, seg), st, T(0, 17.7, 0));
  k.add(k.root, bcyl(4.6, 1.6, 0.3, k.seg(24)), MAT.metal(0xb0a37c, 0.35), T(0, 18.2, 8));
  k.add(k.root, rbox(17, 13, 6.2, 0.8), MAT.plastic(0x2563c9, 0.45), T(0, 1.5, -14.4));
  // five-wire lead into a white 2.5 mm crimp housing lying in front (−Z) of the motor
  const zc = -40, M = T(0, 0, zc, 0, Math.PI), cols = ['blue', 'pink', 'yellow', 'orange', 'red'];
  const contacts = femaleHousing(k, k.root, M, 5, 2.5, { len: 10, h: 4.6, color: 0xf1eee4 }).map(c => pt(M, ...c)).sort((a, b) => a.x - b.x);
  ['A', 'B', 'C', 'D', 'COM'].forEach((id, i) => k.pin(id, k.root, contacts[i].toArray(), [0, 0, -1]));
  const back = zc + 10;
  wires(k, k.root, [[0, 5, -17.4], [0, 3.6, -21], [0, 2.3, -25.5], [0, 2.3, back - 0.5]], cols, { pitch: 1.2, r: 0.5, ends: contacts.map(c => [c.x, 2.3, back - 0.5]) });
  const shaft = k.group(k.root, T(0, 19.8, 8));
  k.add(shaft, slab('byjshaft', 9, () => dShape(2.5, 1.5), 0.15, 12), MAT.metal(0xb0a37c, 0.35), T(0, 4.5, 0, -Math.PI / 2));
  k.on(d => changed(shaft.rotation, 'y', num(d.phys?.angle, 0) * DEG));
  return k.build();
}

function nemaView(dev, ctx) {
  const k = new Kit(dev, ctx);
  const { socket } = nema17Body(k, k.root, I4());
  const zc = -54, M = T(0, 0, zc, 0, Math.PI);
  const contacts = femaleHousing(k, k.root, M, 4).map(c => pt(M, ...c)).sort((a, b) => a.x - b.x);
  ['A+', 'A-', 'B+', 'B-'].forEach((id, i) => k.pin(id, k.root, contacts[i].toArray(), [0, 0, -1]));
  const back = zc + 14;
  wires(k, k.root, [socket.toArray(), [0, 3.6, socket.z - 3.5], [0, 1.6, socket.z - 8.5], [0, 1.27, back - 0.5]], ['black', 'green', 'red', 'blue'], { pitch: 1.3, r: 0.6, ends: contacts.map(c => [c.x, 1.27, back - 0.5]) });
  const shaft = k.group(k.root, T(0, 41.9, 0));
  nemaShaft(k, shaft, I4());
  k.on(d => changed(shaft.rotation, 'y', num(d.phys?.angle, 0) * DEG));
  return k.build();
}

export const MOTOR_VIEWS = {
  motor_tt: ttView, motor_n20: n20View, motor_n20_enc: n20View, motor_130: m130View, pump_5v: pumpView,
  vibration_motor: vibrationView, stepper_28byj48: byjView, stepper_nema17: nemaView,
};
