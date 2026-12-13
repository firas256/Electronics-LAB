// Robotics Lab — rigs: pan_tilt (two SG90s in the common two-axis bracket) and linear_stage (NEMA 17, T8 lead
// screw, two 8 mm rods, carriage, lever limit switches at both ends).
// pan_tilt follows phys/pantilt.js: pan = servo − 90 about +Y (+ = left), tilt = servo − 90 about +X (+ = up),
// tilt axis 60 mm above the base, payload on a plate ~15 mm above that axis.
// linear_stage follows phys/stage.js: carriage x (mm from the min end, + away from the motor), screwAngle (rad),
// atMin/atMax press the switch levers; props.travel sets the rail length, props.vertical stands it on a foot
// with the motor at the bottom (+x up). Extras: view.carriage, view.screw (turning parts), view.levers.MIN/MAX.
import * as THREE from 'three';
import {
  Kit, MAT, G, T, I4, basis, pt, rbox, cylX, slab, rrectShape, capsuleShape, pinStrip, headerGroups, wires,
  screw, standoff, serviceLoop, num, clamp, DEG, TAU,
} from './kits-common.js';
import { servoBody, servoHorn, servoDims } from './kits-servos.js';
import { nema17Body, nemaShaft } from './kits-motors.js';
import { sonar, laserHead, cameraHead, microSwitch } from './kits-parts.js';

const ORIGIN_Y = 60;
const subAngle = (k, dev, key) => k.ctx.device?.(`${dev.id}/${key}`)?.phys?.angle;

// ---------------------------------------------------------------- pan-tilt
function panTilt(dev, ctx) {
  const k = new Kit(dev, ctx), P = k.P, d = servoDims('servo_sg90');
  const pa6 = MAT.plastic(0x18191c, 0.62), ys = 3 + d.top, xs = d.top / 2;
  const earLo = ys - d.top + d.earY - d.earT, xc = d.L / 2 - d.shaft;

  // base plate, pan servo upright (body toward −Z) on two pillars under its ears
  k.add(k.root, rbox(44, 3, 48, 0.8), pa6, T(0, 0, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) screw(k, k.root, T(sx * 18, 3, sz * 20), 2);
  const panS = basis([0, 0, -1], [0, 1, 0], [1, 0, 0], [0, ys, 0]);
  const exPan = servoBody(k, k.root, panS, 'servo_sg90').exit;
  for (const s of [-1, 1]) {
    const z = -xc + s * d.earHoles / 2;
    k.add(k.root, rbox(8, earLo - 3, 5, 0.6), pa6, T(0, 3, z));
    screw(k, k.root, T(0, earLo + d.earT, z), 2);
  }

  // pan group: horn, bracket plate with a window plate holding the tilt servo (shaft along +X at y = 60)
  const pan = k.group(k.root);
  servoHorn(k, pan, T(0, ys, 0), 'servo_sg90');
  const yBp = ys + 2.2;
  k.add(pan, rbox(24, 2, 22, 0.5), pa6, T(0, yBp, 0));
  const tiltS = basis([0, -1, 0], [1, 0, 0], [0, 0, 1], [xs, ORIGIN_Y, 0]);
  const exTilt = servoBody(k, pan, tiltS, 'servo_sg90').exit;
  const yMid = ORIGIN_Y - xc, earX = xs - (d.top - d.earY) - d.earT;
  const winTop = ORIGIN_Y + 10.8, winH = winTop - (yBp + 2);
  const win = slab(`ptwin:${winH.toFixed(1)}`, 2, () => rrectShape(15, winH, 1.5, [[0, yMid - (yBp + 2 + winH / 2), d.W + 1, d.L + 1]]), 0.3, 6);
  k.add(pan, win, pa6, T(earX - 1, yBp + 2 + winH / 2, 0, 0, Math.PI / 2, 0));
  for (const s of [-1, 1]) screw(k, pan, T(earX + d.earT, yMid + s * d.earHoles / 2, 0).multiply(T(0, 0, 0, 0, 0, -Math.PI / 2)), 2);
  k.add(pan, cylX(2, 2.2, 14), MAT.brass(), T(xs - d.top - 1.1, ORIGIN_Y, 0));

  // tilt group: horn, U-bracket around the tilt servo, payload plate 15 mm above the axis
  const tilt = k.group(pan, T(0, ORIGIN_Y, 0));
  servoHorn(k, tilt, basis([0, -1, 0], [1, 0, 0], [0, 0, 1], [xs, 0, 0]), 'servo_sg90');
  const arm = slab('ptarm', 1.5, () => capsuleShape(15, 6, 6), 0.3, 8);
  const up = basis([0, 1, 0], [0, 0, 1], [1, 0, 0]);
  const xA = xs + 2.9, xB = -(xs + 2.9);
  for (const x of [xA, xB]) k.add(tilt, arm, pa6, T(x, 0, 0).multiply(up));
  k.add(tilt, rbox(2 * xA + 1.5, 2, 26, 0.5), pa6, T(0, 14, 0));
  for (const x of [xA + 0.75, xB - 0.75]) screw(k, tilt, T(x, 0, 0).multiply(T(0, 0, 0, 0, 0, x > 0 ? -Math.PI / 2 : Math.PI / 2)), 2);
  const top = 16, payload = P.payload || 'none';
  if (payload === 'sonar') {
    k.add(tilt, rbox(47, 4, 6, 0.4), pa6, T(0, top, -1));
    sonar(k, tilt, T(0, top + 3 + 10, 0));
  } else if (payload === 'laser') {
    for (const x of [-5, 5]) standoff(k, tilt, T(x, top, -1), 3, 3.5);
    laserHead(k, tilt, T(0, top + 3 + 4.6, -10));
  } else if (payload === 'camera') {
    k.add(tilt, rbox(26, 4, 6, 0.4), pa6, T(0, top, 6));
    cameraHead(k, tilt, T(0, top + 3 + 12, -3));
  }

  // pin strip at the back (+Z) of the base; servo leads, the tilt lead in a slack loop around the pan axis
  const sB = T(0, 3, 17.5);
  const strip = pinStrip(k, k.root, sB, headerGroups(k.def, 'bottom', ['PAN', 'TILT']));
  const pads = key => ['GND', 'VCC', 'SIG'].map(p => pt(sB, strip.x[`${key}_${p}`], 1.7, -4).toArray());
  const cols = ['brown', 'red', 'orange'];
  wires(k, k.root, [exPan.toArray(), [-9, exPan.y + 1, exPan.z - 2], [-10, 5, -6], [-9, 4.5, 6], [pads('PAN')[1][0], 4.7, 11.5]], cols, { r: 0.5, ends: pads('PAN') });
  const A = [-9, 27, 2], B = [-14, 30, 0];
  wires(k, pan, [exTilt.toArray(), [-13.5, exTilt.y - 4, 0], [-14, yBp - 1, 0], B], cols, { r: 0.5, up: [0, 0, 1] });
  wires(k, k.root, [A, [-9.5, 20, 4], [-10, 6, 8], [pads('TILT')[1][0], 4.7, 11.5]], cols, { r: 0.5, up: [0, 0, 1], ends: pads('TILT') });
  const loop = serviceLoop(k, k.root, pan, A, B, [0, 28, 0], [0, 1, 0], 1.3, 'around');

  k.on(d => {
    const ph = d.phys || {};
    const p = num(ph.pan, num(subAngle(k, d, 'PAN'), 90) - 90) * DEG, t = num(ph.tilt, num(subAngle(k, d, 'TILT'), 90) - 90) * DEG;
    const moved = pan.rotation.y !== p || tilt.rotation.x !== t;
    pan.rotation.y = p; tilt.rotation.x = t;
    return loop(p) || moved;
  });
  return k.build({ pan, tilt });
}

// ---------------------------------------------------------------- linear stage
// Helix along +X (right-handed), radius r, pitch p, from x = 0 to len, starting at angle a0.
class Helix extends THREE.Curve {
  constructor(r, p, len, a0) { super(); this.r = r; this.p = p; this.len = len; this.a0 = a0; }
  getPoint(u, out = new THREE.Vector3()) {
    const x = u * this.len, a = this.a0 + (x / this.p) * TAU;
    return out.set(x, this.r * Math.cos(a), this.r * Math.sin(a));
  }
}
// T8 lead screw: 8 mm core with `lead / 2` thread starts of 2 mm pitch (a T8×8 has four, as on real screws)
function leadScrew(k, parent, len, lead) {
  k.add(parent, G(`t8core:${len}`, () => new THREE.CylinderGeometry(3.4, 3.4, len, 16).rotateZ(Math.PI / 2).translate(len / 2, 0, 0)), MAT.steel(), I4());
  if (k.low) return;
  const starts = Math.max(1, Math.round(lead / 2));
  for (let i = 0; i < starts; i++) {
    const geo = G(`t8thread:${len}:${lead}:${i}`, () => new THREE.TubeGeometry(new Helix(3.55, lead, len, (i / starts) * TAU), Math.ceil(len / lead * 10), 0.55, 4, false));
    k.add(parent, geo, MAT.steel(), I4());
  }
}

function linearStage(dev, ctx) {
  const k = new Kit(dev, ctx), P = k.P;
  const lead = num(P.lead, 8), travel = num(P.travel, 200), vertical = !!P.vertical;
  const Cl = 40, ay = 30, rz = 20, alu = MAT.alu(), dark = MAT.aluDark();
  // stations along the rail (x): motor back 0 … motor plate … coupler … travel … far plate
  const xPlate = 40, xIn = xPlate + 6, xMin = xIn + 28 + Cl / 2, xMax = xMin + travel, xFar = xMax + Cl / 2 + 7, xEnd = xFar + 10;
  const xBase0 = vertical ? 0 : -24;
  const frame = k.group(k.root, vertical ? T(ay, 6, 0, 0, 0, Math.PI / 2) : T(-(xBase0 + xEnd) / 2, 0, 0));
  frame.updateMatrix();
  const toFrame = new THREE.Matrix4().copy(frame.matrix).invert();

  // base (a back plate when vertical), end plates, rods, motor
  k.add(frame, rbox(xEnd - xBase0, 6, 80, 0.6), alu, T((xBase0 + xEnd) / 2, 0, 0));
  for (const x of [xBase0 + 6, xEnd - 6]) for (const z of [-34, 34]) screw(k, frame, T(x, 6, z), 3, 'socket');
  k.add(frame, rbox(6, 54, 60, 0.6), alu, T(xPlate + 3, 6, 0));
  k.add(frame, rbox(10, 48, 60, 0.6), alu, T(xFar + 5, 6, 0));
  k.add(frame, cylX(11, 10.4, k.seg(28)), MAT.steel(), T(xFar + 5, ay, 0));
  for (const z of [-rz, rz]) k.add(frame, cylX(4, xEnd - xIn + 6, k.seg(18)), MAT.chrome(), T((xIn - 6 + xEnd) / 2, ay, z));
  for (const [y, z] of [[-15.5, -15.5], [-15.5, 15.5], [15.5, -15.5], [15.5, 15.5]]) screw(k, frame, T(xIn, ay + y, z).multiply(T(0, 0, 0, 0, 0, -Math.PI / 2)), 3, 'socket');
  const { socket } = nema17Body(k, frame, basis([0, -1, 0], [1, 0, 0], [0, 0, 1], [0, ay, 0]));

  // turning parts: motor shaft, coupler, lead screw (rotation.x = −screwAngle moves the nut toward +x)
  const spin = k.group(frame, T(0, ay, 0));
  nemaShaft(k, spin, T(41.9, 0, 0, 0, 0, -Math.PI / 2));
  k.add(spin, G('coupler', () => new THREE.CylinderGeometry(9.5, 9.5, 25, 28).rotateZ(Math.PI / 2)), alu, T(xIn + 13.5, 0, 0));
  for (const x of [xIn + 5, xIn + 22]) screw(k, spin, T(x, 9.4, 0), 3, 'socket');
  for (let i = 0; i < 3; i++) k.add(spin, G('couplerSlot', () => new THREE.TorusGeometry(9.55, 0.5, 4, 28).rotateY(Math.PI / 2)), dark, T(xIn + 10 + i * 2.5, 0, 0));
  k.add(spin, cylX(3, 2, 10), MAT.black(), T(xIn + 13.5, 0, 0));
  const screwG = k.group(spin, T(xIn + 14, 0, 0));
  leadScrew(k, screwG, xEnd + 2 - (xIn + 14), lead);

  // carriage on two LM8UU bearings, brass flange nut on its +x face, trigger arms for the switches, load block
  const car = k.group(frame);
  k.add(car, rbox(Cl, 18, 58, 0.8), alu, T(0, ay - 9, 0));
  for (const z of [-rz, rz]) for (const s of [-1, 1]) k.add(car, cylX(7.5, 0.8, k.seg(24)), MAT.steel(), T(s * (Cl / 2 + 0.3), ay, z));
  for (const x of [-12, 12]) for (const z of [-20, 20]) screw(k, car, T(x, ay + 9, z), 3, 'socket');
  k.add(car, cylX(11, 3.5, k.seg(28)), MAT.brass(), T(Cl / 2 + 1.75, ay, 0));
  k.add(car, cylX(5.1, 6, k.seg(20)), MAT.brass(), T(Cl / 2 + 6.5, ay, 0));
  for (let i = 0; i < 4; i++) screw(k, car, T(Cl / 2 + 3.5, ay + Math.cos(i * TAU / 4 + 0.785) * 8, Math.sin(i * TAU / 4 + 0.785) * 8).multiply(T(0, 0, 0, 0, 0, -Math.PI / 2)), 2.5, 'socket');
  const yArm = 25.6;
  for (const s of [-1, 1]) k.add(car, rbox(4, 2.4, 9, 0.3), dark, T(s * (Cl / 2 - 2), yArm, -33));
  const loadG = num(P.load, 0);
  if (loadG > 0) {
    const h = clamp(loadG / 7.85 / (36 * 46) * 1000, 2, 60);
    k.add(car, rbox(36, h, 46, 0.6), MAT.metal(0x8a8f96, 0.45), T(0, ay + 9, 0));
  }

  // limit switches on angle brackets beside the rail; the trigger arm rolls the lever down at either end
  const sw = {};
  for (const [key, s] of [['MIN', -1], ['MAX', 1]]) {
    const xr = s < 0 ? xMin - Cl / 2 + 2 - 3.3 : xMax + Cl / 2 - 2 + 3.3;
    const sx = s < 0 ? xr - 9.4 : xr + 9.4, m = T(sx, 11, -33, 0, s < 0 ? Math.PI : 0, 0);
    const { lever, tabs } = microSwitch(k, frame, m);
    k.add(frame, rbox(22, 15, 1.6, 0.3), dark, T(sx, 6, -37));
    k.add(frame, rbox(22, 1.6, 8, 0.3), dark, T(sx, 6, -33.8));
    for (const x of [-5.5, 5.5]) screw(k, frame, T(sx + x, 16, -29.8, Math.PI / 2), 2);
    sw[key] = { lever, tabs, xr };
  }

  // pin strips: motor at the left (−x) end, switches along the +z edge (on the foot when vertical)
  const sL = vertical ? basis([0, 0, 1], [0, 1, 0], [-1, 0, 0], [-34, 6, 0]) : frame.matrix.clone().multiply(basis([0, 0, 1], [0, 1, 0], [-1, 0, 0], [-12, 6, 0]));
  const sB = vertical ? T(0, 6, 30) : frame.matrix.clone().multiply(T(xMin, 6, 32));
  if (vertical) {
    k.add(k.root, rbox(84, 6, 84, 0.8), alu, T(0, 0, 0));
    for (const z of [-30, 30]) k.add(k.root, G('gusset', () => new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(16, 0), new THREE.Vector2(0, 30)]), { depth: 4, bevelEnabled: false }).translate(0, 0, -2)), alu, T(24, 6, z, 0, Math.PI, 0));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) screw(k, k.root, T(sx * 36, 6, sz * 36), 3, 'socket');
  }
  const left = pinStrip(k, k.root, sL, headerGroups(k.def, 'left', ['MOTOR']));
  const bottom = pinStrip(k, k.root, sB, headerGroups(k.def, 'bottom', ['MIN', 'MAX']));
  const inFrame = (m, x, dz) => pt(m, x, 1.7, dz).applyMatrix4(toFrame).toArray();

  // motor lead from the side socket to the strip
  const mPads = ['A+', 'A-', 'B+', 'B-'].map(id => inFrame(sL, left.x[id], -4));
  const mid = vertical ? [[socket.x, ay, socket.z - 4], [2.5, 40, -22], [2, 55, -8]] : [[socket.x, ay, socket.z - 4], [-4, 9, -26], [-8, 8, -8]];
  wires(k, frame, [socket.toArray(), ...mid], ['black', 'green', 'red', 'blue'], { pitch: 1.3, r: 0.6, up: vertical ? [1, 0, 0] : [0, 1, 0], ends: mPads });
  // switch leads (COM, NO) along the base under the carriage to the strip
  for (const key of ['MIN', 'MAX']) {
    const { tabs } = sw[key], ends = ['COM', 'NO'].map(p => inFrame(sB, bottom.x[`${key}_${p}`], -4));
    const t0 = tabs.COM.clone().add(tabs.NO).multiplyScalar(0.5), e = ends[0];
    const path = vertical
      ? [[t0.x, 8.5, t0.z + 1], [t0.x * 0.5, 9, -20], [6, 9, 4], [e[0] + 3, e[1], e[2] - 6]]
      : [[t0.x, 8.5, t0.z + 1], [t0.x, 8, -22], [(t0.x + e[0]) / 2, 7.6, 0], [e[0], 7.6, e[2] - 6]];
    wires(k, frame, path, ['black', 'yellow'], { r: 0.5, starts: [tabs.COM, tabs.NO].map(p => p.toArray()), ends });
  }

  const pressed = (s, xArm) => Math.abs(xArm - s.xr) < 3.8;
  k.on(d => {
    const ph = d.phys || {}, motorDeg = subAngle(k, d, 'MOT');
    const x = clamp(num(ph.x, travel / 2), -1.5, travel + 1.5);
    const a = -num(ph.screwAngle, Number.isFinite(motorDeg) ? motorDeg * DEG : 0);
    const cx = xMin + x;
    const lo = pressed(sw.MIN, cx - Cl / 2 + 2) || !!ph.atMin, hi = pressed(sw.MAX, cx + Cl / 2 - 2) || !!ph.atMax;
    const moved = car.position.x !== cx || spin.rotation.x !== a || sw.MIN.on !== lo || sw.MAX.on !== hi;
    car.position.x = cx; spin.rotation.x = a;
    sw.MIN.on = lo; sw.MIN.lever.rotation.z = -(lo ? 0.027 : 0.22);
    sw.MAX.on = hi; sw.MAX.lever.rotation.z = -(hi ? 0.027 : 0.22);
    return moved;
  });
  return k.build({ carriage: car, screw: spin, levers: { MIN: sw.MIN.lever, MAX: sw.MAX.lever } });
}

export const RIG_VIEWS = { pan_tilt: panTilt, linear_stage: linearStage };
