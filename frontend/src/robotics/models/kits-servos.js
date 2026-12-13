// Robotics Lab — hobby servo views (SG90, MG90S, MG996R, DS3218, FS90R) and the servo parts the kits reuse.
// Servo frame ("S-frame") used by every builder here: origin on the output shaft axis at the top of the spline
// (where the horn seats), +Y = out of the shaft, the body runs along +X from the shaft, bottom at y = −dims.top.
// Dimensions are the datasheet outlines (body L × W, case height, ear span, shaft offset from the near end).
import * as THREE from 'three';
import { MODULE } from '../manifest.js';
import {
  Kit, MAT, T, I4, mul, basis, pt, rbox, cyl, bcyl, box, slab, rrectShape, capsuleShape, planeZ, texMat, txt,
  femaleHousing, wires, screw, DEG, TAU, clamp, num,
} from './kits-common.js';

const SG = { L: 22.8, W: 12.2, box: 22.7, top: 29, shaft: 5.9, earSpan: 32.3, earY: 18.1, earT: 2.4, earHoles: 27.8, holeR: 1.0, bossR: 5.9, splR: 2.4, splH: 2.3, hornLen: 15.5, hornScale: 1 };
export const SERVO_DIMS = {
  servo_sg90: { ...SG, case: 'blue', horn: 'double', hornMat: 'nylon', spline: 'nylon', label: ['SG90', '9 g micro servo'], sticker: '#eef1f6', ink: '#1d4aa6' },
  servo_mg90s: { ...SG, case: 'black', horn: 'single', hornMat: 'alu', spline: 'brass', label: ['MG90S', 'metal gear'], sticker: '#d6d8dc', ink: '#15161a' },
  servo_fs90r: { ...SG, case: 'black', horn: 'disc', hornMat: 'nylon', spline: 'nylon', label: ['FS90R', '360° continuous'], sticker: '#2a2c31', ink: '#f0f0ea' },
  servo_mg996r: { L: 40.7, W: 19.7, box: 37.2, top: 42.9, shaft: 10.2, earSpan: 54.5, earY: 29.6, earT: 2.6, earHoles: 49.5, holeR: 2.3, bossR: 6.6, splR: 3.0, splH: 2.5, hornLen: 19, hornScale: 1.3,
    case: 'black', horn: 'cross', hornMat: 'nylon', spline: 'brass', label: ['MG996R', 'high torque · metal gear'], sticker: '#1f2126', ink: '#f2f2ec', accent: '#f08a1c', threePart: true },
  servo_ds3218: { L: 40, W: 20, box: 35.5, top: 40.5, shaft: 10, earSpan: 54.4, earY: 27.8, earT: 2.5, earHoles: 49.5, holeR: 2.3, bossR: 7.2, splR: 3.0, splH: 2.5, hornLen: 12, hornScale: 1.3,
    case: 'ds', horn: 'aluDisc', hornMat: 'alu', spline: 'brass', label: ['DS3218', '20 kg digital servo'], sticker: '#18191d', ink: '#d8dadf', accent: '#3fa0ff', threePart: true },
};
export const servoDims = type => SERVO_DIMS[type] || SERVO_DIMS.servo_mg996r;

function caseMats(d) {
  if (d.case === 'blue') return { lo: MAT.clear(0x2f6fe0, 0.82, 0.3), mid: MAT.clear(0x2f6fe0, 0.82, 0.3), top: MAT.clear(0x2f6fe0, 0.82, 0.3) };
  if (d.case === 'ds') return { lo: MAT.plastic(0x18191c, 0.45), mid: MAT.metal(0x2e3036, 0.38), top: MAT.plastic(0x18191c, 0.45) };
  const c = MAT.gloss(0x17181b, 0.4);
  return { lo: c, mid: c, top: c };
}
const labelMat = (type, d) => texMat('servo:' + type, 320, 112, (c, w, h) => {
  c.fillStyle = d.sticker; c.fillRect(0, 0, w, h);
  if (d.accent) { c.fillStyle = d.accent; c.fillRect(0, h - 14, w, 14); }
  txt(c, d.label[0], w / 2, h * 0.4, 52, d.ink, { weight: 700 });
  txt(c, d.label[1], w / 2, h * 0.75, 21, d.ink, { weight: 600 });
}, { rough: 0.45 });

// Servo body in the S-frame placed by matrix m under `parent`. Returns the cable exit point and direction
// (in `parent` space) and the dims.
export function servoBody(k, parent, m, type) {
  const d = servoDims(type), cm = caseMats(d), seg = k.seg(28);
  const yb = -d.top, xc = d.L / 2 - d.shaft, yt = yb + d.box;
  // case: bottom cover, middle (with the ears), top cover; thin dark seams between them
  const cuts = d.threePart ? [0, 0.17, 0.74, 1] : [0, 0.2, 1];
  const parts = d.threePart ? [cm.lo, cm.mid, cm.top] : [cm.lo, cm.top];
  for (let i = 0; i < parts.length; i++) {
    const y0 = yb + d.box * cuts[i] + (i ? 0.2 : 0), y1 = yb + d.box * cuts[i + 1] - (i < parts.length - 1 ? 0.2 : 0);
    k.add(parent, rbox(d.L, y1 - y0, d.W, 0.7), parts[i], mul(m, T(xc, y0, 0)));
  }
  for (let i = 1; i < parts.length; i++) k.add(parent, box(d.L - 0.6, 0.45, d.W - 0.6), MAT.black(), mul(m, T(xc, yb + d.box * cuts[i], 0)));
  // mounting ears with their holes
  const ears = slab(`ears:${type}`, d.earT, () => rrectShape(d.earSpan, d.W, 1.4, [[-d.earHoles / 2, 0, d.holeR], [d.earHoles / 2, 0, d.holeR]]), 0.25, 8);
  k.add(parent, ears, cm.mid, mul(m, T(xc, yb + d.earY - d.earT / 2, 0, -Math.PI / 2)));
  // shaft boss, the second-gear hump and the output spline
  const bossH = d.top - d.box - d.splH;
  k.add(parent, bcyl(d.bossR, bossH, 0.5, seg), cm.top, mul(m, T(0, yt - 0.05, 0)));
  k.add(parent, bcyl(d.bossR * 0.55, bossH * 0.55, 0.4, seg), cm.top, mul(m, T(d.bossR * 1.25, yt - 0.05, 0)));
  k.add(parent, cyl(d.splR, d.splH, k.seg(21)), d.spline === 'brass' ? MAT.brass() : MAT.nylon(), mul(m, T(0, -d.splH / 2, 0)));
  // see-through SG90: white nylon gear train and the little motor inside
  if (d.case === 'blue') {
    k.add(parent, cyl(5.2, 1.3, seg), MAT.nylon(), mul(m, T(0, yt - 3.2, 0)));
    k.add(parent, cyl(3.9, 1.3, seg), MAT.nylon(), mul(m, T(7.5, yt - 5.0, 0)));
    k.add(parent, cyl(3.2, 11, seg), MAT.can(), mul(m, T(11.5, yb + 9, 0)));
  }
  // side sticker (+Z face)
  const lm = labelMat(type, d);
  if (lm) k.add(parent, planeZ(d.L * 0.8, d.box * 0.33), lm, mul(m, T(xc, yb + d.box * 0.5, d.W / 2 + 0.03)));
  // cable strain relief at the far end, low down
  const ey = yb + (d.threePart ? 4.2 : 2.6);
  k.add(parent, rbox(3.2, 2.6, 4.2, 0.5), MAT.black(), mul(m, T(d.L - d.shaft + 1.2, ey - 1.3, 0)));
  const dir = new THREE.Vector3(1, 0, 0).transformDirection(m);
  return { exit: pt(m, d.L - d.shaft + 2.8, ey, 0), dir, dims: d };
}

// Horn in the horn frame (axis +Y, origin on the spline top, arm(s) pointing −Z at angle 0).
export function servoHorn(k, parent, m, type, kind) {
  const d = servoDims(type), s = d.hornScale, seg = k.seg(24);
  kind ||= d.horn;
  const mat = d.hornMat === 'alu' ? MAT.alu() : MAT.nylon();
  const armFrame = basis([0, 0, -1], [-1, 0, 0], [0, 1, 0]);      // shape u → −Z, extrusion → +Y
  const arm = (len, r0, r1, n) => slab(`horn:${len}:${r0}:${r1}:${n}`, 1.5 * s, () => capsuleShape(len, r0, r1,
    Array.from({ length: n }, (_, i) => [len - i * 2.3 * s, 0.5 * s])), 0.3, 5);
  const plateY = 0.55 * s;
  if (kind === 'disc' || kind === 'aluDisc') {
    const R = kind === 'aluDisc' ? d.hornLen : 10.5, t = kind === 'aluDisc' ? 3 : 1.6;
    const holes = [];
    for (let i = 0; i < 8; i++) holes.push([Math.cos(i * TAU / 8) * R * 0.72, Math.sin(i * TAU / 8) * R * 0.72, kind === 'aluDisc' ? (i % 2 ? 0.9 : 1.6) : 0.7]);
    for (let i = 0; i < 4; i++) holes.push([Math.cos(i * TAU / 4 + 0.4) * R * 0.42, Math.sin(i * TAU / 4 + 0.4) * R * 0.42, 0.55]);
    const disc = slab(`disc:${R}:${t}`, t, () => rrectShape(2 * R, 2 * R, R, holes), 0.35, 8);
    k.add(parent, disc, mat, mul(m, T(0, t / 2 - 0.2, 0), armFrame));
    // a moulded rib on the underside shows the disc turning
    k.add(parent, box(1.2, 1, R * 0.85), mat, mul(m, T(0, -0.6, -R * 0.45)));
    const hubR = kind === 'aluDisc' ? 5 : 3.4, hubH = kind === 'aluDisc' ? 6.5 : 3.6;
    k.add(parent, bcyl(hubR, hubH, 0.4, seg), mat, mul(m, T(0, -d.splH + 0.3, 0)));
    if (kind === 'aluDisc') {
      k.add(parent, box(0.5, hubH - 1, hubR * 2.1), MAT.hole(), mul(m, T(hubR * 0.4, -d.splH + 0.3 + hubH / 2, 0)));
      screw(k, parent, mul(m, T(hubR + 0.1, -d.splH + 0.3 + hubH * 0.55, 0, 0, 0, -Math.PI / 2)), 2, 'socket');
    }
    screw(k, parent, mul(m, T(0, Math.max(t, hubH - d.splH + 0.3), 0)), 2, kind === 'aluDisc' ? 'socket' : 'pan');
    return;
  }
  const L = d.hornLen;
  k.add(parent, arm(L, 3.4 * s, 1.9 * s, 5), mat, mul(m, T(0, plateY, 0), armFrame));
  if (kind === 'double' || kind === 'cross') k.add(parent, arm(L, 3.4 * s, 1.9 * s, 5), mat, mul(m, T(0, plateY, 0, 0, Math.PI), armFrame));
  if (kind === 'cross') for (const a of [Math.PI / 2, -Math.PI / 2]) k.add(parent, arm(L * 0.72, 3.4 * s, 1.9 * s, 3), mat, mul(m, T(0, plateY, 0, 0, a), armFrame));
  k.add(parent, bcyl(3.3 * s, d.splH + 1.6 * s, 0.35, seg), mat, mul(m, T(0, -d.splH + 0.2, 0)));
  screw(k, parent, mul(m, T(0, 1.8 * s, 0)), 2, 'pan');
}

// The 3-wire lead from the body's exit to a female 3-pin connector lying on the bench in front (+Z) of the
// servo; registers the GND/VCC/SIG pins at the connector openings (CONTRACTS §2: header side 'bottom').
function servoLead(k, exit, d) {
  const zc = d.W / 2 + 22, back = zc - 14, ex = exit.x, ey = exit.y;
  const contacts = femaleHousing(k, k.root, T(0, 0, zc), 3);
  ['GND', 'VCC', 'SIG'].forEach((id, i) => k.pin(id, k.root, [contacts[i][0], contacts[i][1], zc], [0, 0, 1]));
  const path = [[ex, ey, 0], [ex + 3.5, Math.max(0.6, ey - 1.2), 0], [ex + 6.5, 0.6, 3.5], [ex + 6, 0.6, d.W / 2 + 6],
    [ex * 0.45, 0.6, back - 5], [0, 1.0, back - 2], [0, 1.27, back + 0.5]];
  wires(k, k.root, path, ['brown', 'red', 'orange'], { ends: contacts.map(c => [c[0], c[1], back + 0.5]) });
}

// Continuous-rotation output speed in deg/s for phys.speed (−1…1) at the supply voltage (datasheet rpm table).
function contDegPerS(def, dev) {
  const tab = def.spec?.rpm || [[4.8, 110]], v = num(dev.drive?.vSupply, tab[0][0]);
  let rpm = tab[0][1];
  for (let i = 1; i < tab.length; i++) {
    const [va, ra] = tab[i - 1], [vb, rb] = tab[i];
    if (v >= va) rpm = ra + (rb - ra) * clamp((v - va) / (vb - va), 0, 1.15);
  }
  if (v < tab[0][0]) rpm = tab[0][1] * Math.max(0, v / tab[0][0]);
  return rpm * 6;
}

function servoView(dev, ctx) {
  const k = new Kit(dev, ctx), d = servoDims(k.type), cont = !!k.def.continuous;
  const S = T(-d.L / 2 + d.shaft, d.top, 0);
  const body = servoBody(k, k.root, S, k.type);
  const horn = k.group(k.root, S);
  servoHorn(k, horn, I4(), k.type);
  servoLead(k, body.exit, d);
  let ang = cont ? 0 : 90;
  k.on((dv, dt) => {
    const ph = dv.phys || {}, before = horn.rotation.y;
    if (cont) ang += num(ph.speed, 0) * contDegPerS(k.def, dv) * dt;
    else ang = num(ph.angle, 90);
    horn.rotation.y = ((ang - 90) * DEG) % TAU;
    return horn.rotation.y !== before;
  });
  return k.build({ horn });
}

export const SERVO_VIEWS = Object.fromEntries(Object.keys(SERVO_DIMS).filter(t => MODULE[t]).map(t => [t, servoView]));
