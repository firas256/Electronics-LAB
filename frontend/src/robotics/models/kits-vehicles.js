// Robotics Lab — wheeled kits: car_2wd, car_4wd and balance_bot. The root never moves (the app places it from
// phys.pose); only the wheels turn (dev.phys.wheels, rad, + = rolling forward) and the balance bot's body tilts
// about the wheel axle (dev.phys.tilt, deg, + = top leaning forward → rotation.x = −tilt).
// Wheel and sensor positions follow phys/car.js and phys/balance.js: wheels at x = ±(W − 26)/2 (car) or
// ±(W − 20)/2 (balance bot), car_4wd axles at z = ±0.3·D, sonar face at (0, 45, −D/2 − 2), line sensors at
// x = −15, 0, 15 and z = −D/2 + 15, the IMU 30 mm above the balance bot's axle.
import * as THREE from 'three';
import {
  Kit, MAT, T, basis, pt, rbox, box, cyl, cylX, slab, rectHole, circleHole, pinStrip, headerGroups, wires, screw, nut,
  standoff, num, DEG,
} from './kits-common.js';
import { ttMotor, ttShaft, wheel, n20Motor, n20Shaft, n20Encoder } from './kits-motors.js';
import { sonar, lineSensor, imuBoard, caster } from './kits-parts.js';

const FLAT = basis([1, 0, 0], [0, 0, -1], [0, 1, 0]);                     // shape (u, v) → (x, −z), thickness → y
const alongZ = (x, y, z) => basis([0, 0, 1], [0, 1, 0], [-1, 0, 0], [x, y, z]); // pin strip running −Z → +Z
const headTo = dir => T(0, 0, 0, 0, 0, dir === '+x' ? -Math.PI / 2 : Math.PI / 2); // screw/nut axis +Y → ±X
const SONAR_Y = 45;

// Chassis plate outline (u = x, v = −z): rounded corners, optional front notch [width, depth], holes
// [u, v, r] or [u, v, w, h].
function plateShape(w, d, c, notch, holes) {
  const s = new THREE.Shape(), x = w / 2, y = d / 2;
  s.moveTo(-x + c, -y); s.lineTo(x - c, -y); s.absarc(x - c, -y + c, c, -Math.PI / 2, 0);
  s.lineTo(x, y - c); s.absarc(x - c, y - c, c, 0, Math.PI / 2);
  if (notch) { const [nw, nd] = notch; s.lineTo(nw / 2, y); s.lineTo(nw / 2, y - nd); s.lineTo(-nw / 2, y - nd); s.lineTo(-nw / 2, y); }
  s.lineTo(-x + c, y); s.absarc(-x + c, y - c, c, Math.PI / 2, Math.PI);
  s.lineTo(-x, -y + c); s.absarc(-x + c, -y + c, c, Math.PI, Math.PI * 1.5);
  for (const h of holes) s.holes.push(h.length === 4 ? rectHole(...h) : circleHole(...h));
  return s;
}
function plate(k, parent, mat, w, d, t, y, notch = null, holes = []) {
  const key = `chassis:${w}:${d}:${notch}:${holes.map(h => h.map(v => v.toFixed(1)).join(',')).join(';')}`;
  k.add(parent, slab(key, t, () => plateShape(w, d, 5, notch, holes), 0.4, 6), mat, T(0, y + t / 2, 0).multiply(FLAT));
}
// decorative mounting-hole grid of a laser-cut chassis, as plate holes (u, v)
const holeGrid = (xs, zs, r = 1.6) => xs.flatMap(x => zs.map(z => [x, -z, r]));

// HC-SR04 in a black acrylic holder: a face plate with two holes in front of the transducers and two
// 7-shaped side brackets screwed to the deck (works whether the deck is below the sonar or level with it).
// f = z of the transducer fronts. Returns the sonar's header pin tips (−X → +X).
function sonarMount(k, parent, f, yDeck, notched) {
  const mat = MAT.gloss(0x141518, 0.3), y0 = notched ? 31 : Math.min(31, yDeck), y1 = 59;
  const face = slab(`sonarface:${y0}`, 3, () => {
    const s = new THREE.Shape(), w = 50, h = y1 - y0, c = SONAR_Y - (y0 + y1) / 2;
    s.moveTo(-w / 2, -h / 2); s.lineTo(w / 2, -h / 2); s.lineTo(w / 2, h / 2); s.lineTo(-w / 2, h / 2); s.closePath();
    for (const x of [-13, 13]) s.holes.push(circleHole(x, c, 8.4));
    return s;
  }, 0.4, 10);
  k.add(parent, face, mat, T(0, (y0 + y1) / 2, f + 4.5));
  for (const s of [-1, 1]) {
    k.add(parent, rbox(4, 3, 16.5, 0.4), mat, T(s * 21, y1 - 3, f + 13.25));
    k.add(parent, rbox(4, y1 - yDeck, 3, 0.4), mat, T(s * 21, yDeck, f + 20));
    screw(k, parent, T(s * 21, y1, f + 20), 2);
    screw(k, parent, T(s * 21, SONAR_Y + 14, f + 2.8, -Math.PI / 2), 2);
  }
  return sonar(k, parent, T(0, SONAR_Y, f + 12.8)).tips;
}

// Wheel unit: mount group at the wheel centre (the right side is turned 180° about Y so its outside faces +X),
// spin group inside it turning about X. `inner` builds the shaft/encoder parts that turn with the wheel.
function wheelUnit(k, x, y, z, D, o, inner) {
  const mount = k.group(k.root, T(x, y, z, 0, x > 0 ? Math.PI : 0, 0));
  const spin = k.group(mount);
  wheel(k, spin, T(), D, o);
  inner?.(spin);
  return { spin, sign: x > 0 ? 1 : -1 };
}
const setWheel = (u, phi) => {
  const a = u.sign * num(phi, 0);
  if (u.spin.rotation.x === a) return false;
  u.spin.rotation.x = a;
  return true;
};
// wheel angles from dev.phys.wheels, else the motor sub-devices, into `out` (reused every frame)
function wheelAngles(k, dev, keys, out) {
  const w = dev.phys?.wheels;
  for (let i = 0; i < keys.length; i++) {
    const v = w?.[keys[i][0]];
    out[i] = Number.isFinite(v) ? v : k.ctx.device?.(`${dev.id}/${keys[i][1]}`)?.phys?.angle;
  }
  return out;
}

// TT gear motor in a car: long axis along Z (can toward the back), shaft along X at (xs, r, 0), outer face
// at |x| = outer. Returns the solder tab tips (M+, M−) in root space.
function carTT(k, side, outer, r, plateY0, plateY1, acrylic) {
  const s = side, ox = s * (outer - 18.8);
  const m = s < 0 ? basis([0, 0, -1], [-1, 0, 0], [0, 1, 0], [ox, r, 24]) : basis([0, 0, -1], [1, 0, 0], [0, -1, 0], [ox, r, 24]);
  const { tips } = ttMotor(k, k.root, m);
  // acrylic T-bracket on the inner face, through a slot in the plate; M3 bolts through the motor
  const y0 = Math.min(r - 11.25, plateY0) - 1, y1 = Math.max(r + 11.25, plateY1) + 2.5;
  k.add(k.root, rbox(3, y1 - y0, 40, 0.5), acrylic, T(ox - s * 1.5, y0, 11));
  motorBolts(k, k.root, s, outer, ox, r, 3);
  return tips;
}

// M3 bolts through a TT motor's two holes (heads on the outer face, nuts on the bracket's inner face); the right
// motor is the same part turned over, so its holes sit below the axle.
function motorBolts(k, parent, s, outer, ox, y, tab) {
  const hy = y + (s < 0 ? 6.5 : -6.5);
  for (const z of [12.5, 29.5]) {
    screw(k, parent, T(s * outer, hy, z).multiply(headTo(s < 0 ? '-x' : '+x')), 3);
    nut(k, parent, T(ox - s * tab, hy, z).multiply(headTo(s < 0 ? '+x' : '-x')), 3);
  }
}

// Straight-shaft TT gear motor (gearbox and can in line, output along −X): used crosswise under the 4WD deck.
// Local: output face at x = 0, section 18.8 (y) × 22.5 (z) centred on the axis. Returns the tab tips.
function ttStraight(k, parent, m) {
  const yel = MAT.plastic(0xf3c21a, 0.5), seg = k.seg(28), M = n => m.clone().multiply(n);
  k.add(parent, rbox(37, 9.2, 22.5, 1.2), yel, M(T(18.5, -9.4, 0)));
  k.add(parent, rbox(37, 9.2, 22.5, 1.2), yel, M(T(18.5, 0.2, 0)));
  k.add(parent, box(36.2, 0.5, 21.7), MAT.plastic(0xb88f0e, 0.6), M(T(18.5, 0, 0)));
  k.add(parent, cylX(5.4, 1.3, seg), yel, M(T(-0.6, 0, 0)));
  for (const [x, z] of [[6, -7], [30, 7]]) screw(k, parent, M(T(x, -9.4, z, Math.PI)), 2);
  const flat = [1, 0.75, 1];
  k.add(parent, cylX(10, 22, seg), MAT.can(), M(T(48, 0, 0, 0, 0, 0, flat)));
  k.add(parent, cylX(10.5, 3, seg), MAT.white(), M(T(48, 0, 0, 0, 0, 0, flat)));
  k.add(parent, cylX(9.4, 3, seg), MAT.plastic(0xe9e4d6, 0.5), M(T(60.5, 0, 0, 0, 0, 0, flat)));
  for (const s of [-1, 1]) k.add(parent, rbox(6, 16.5, 2.2, 0.6), yel, M(T(40, -9.4, s * 10.4)));
  const tips = [];
  for (const z of [-5, 5]) {
    k.add(parent, box(3.2, 2.6, 0.4), MAT.tin(), M(T(63.6, 0, z)));
    tips.push(pt(m, 65.2, 0, z));
  }
  return tips;
}

// slotted speed-encoder disc on the inner end of a TT shaft (spin-group space, disc in the YZ plane)
function encoderDisc(k, spin, x) {
  const disc = slab('encdisc20', 1.2, () => {
    const s = new THREE.Shape();
    s.absarc(0, 0, 11, 0, Math.PI * 2, false);
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), p = new THREE.Path();
      const pts = [[7.6, -0.8], [10, -0.8], [10, 0.8], [7.6, 0.8]].map(([u, v]) => [u * c - v * sn, u * sn + v * c]);
      p.moveTo(...pts[0]); for (const q of pts.slice(1).reverse()) p.lineTo(...q); p.closePath();
      s.holes.push(p);
    }
    s.holes.push(circleHole(0, 0, 1.8));
    return s;
  }, 0.15, 10);
  k.add(spin, disc, MAT.plastic(0x16171a, 0.5), T(x, 0, 0, 0, Math.PI / 2, 0));
}

// ---------------------------------------------------------------- 2WD car
function car2wd(dev, ctx) {
  const k = new Kit(dev, ctx), P = k.P, [W, D] = k.def.size;
  const r = num(P.wheelD, 65) / 2, xw = (W - 26) / 2, inner = xw - 13, outer = inner - 2;
  // the motors hang under the plate on acrylic T-brackets (as in the real kit), so the plate sits on top of them
  const t = 3, yP = r + 11.25, yT = yP + t;
  const acrylic = MAT.clear(0xd9eefc, 0.45, 0.06), f = -D / 2 - 2;
  const pw = 2 * outer - 2, sonarOn = !!P.sonar, linesOn = !!P.lineSensors;
  const notched = sonarOn && yT > SONAR_Y - 10;
  const holes = [
    ...holeGrid([-24, 24], [-30, -15, 0, 15, 30]), [-22, 10, 3.2, 20], [22, 10, 3.2, 20], [0, -6, 14, 7],
    ...[-1, 1].map(s => [s * (outer - 18.8 - 1.5), -11, 3.4, 40]),
  ];
  plate(k, k.root, acrylic, pw, D, t, yP, notched ? [48, 16] : null, holes);

  // motors, wheels (with the shaft and a slotted encoder disc turning with them)
  const tipsL = carTT(k, -1, outer, r, yP, yT, acrylic), tipsR = carTT(k, 1, outer, r, yP, yT, acrylic);
  const shaftParts = spin => { ttShaft(k, spin, T(xw - outer + 9.4, 0, 0, 0, 0, Math.PI / 2)); encoderDisc(k, spin, xw - outer + 18.8 + 9.4 - 1.5); };
  const wL = wheelUnit(k, -xw, r, 0, 2 * r, { w: 26 }, shaftParts), wR = wheelUnit(k, xw, r, 0, 2 * r, { w: 26 }, shaftParts);

  caster(k, k.root, T(0, 0, D / 2 - 19.5), yP);

  // pin strips: motors at the sides, sonar at the front, line sensors at the back
  const sL = alongZ(-40, yT, 46), sR = alongZ(40, yT, 46), sF = T(0, yT, -34), sB = T(0, yT, 54);
  const left = pinStrip(k, k.root, sL, headerGroups(k.def, 'left', ['LEFT']));
  const right = pinStrip(k, k.root, sR, headerGroups(k.def, 'right', ['RIGHT']));
  const front = pinStrip(k, k.root, sF, headerGroups(k.def, 'top', ['SONAR']));
  const back = pinStrip(k, k.root, sB, headerGroups(k.def, 'bottom', ['LINE']));
  const pad = (m, x, dz) => pt(m, x, 1.7, dz).toArray();

  // motor leads from the tabs at the back of each motor, over the plate to the side strips
  for (const [tips, m, strip, s, ids] of [[tipsL, sL, left, -1, ['ML+', 'ML-']], [tipsR, sR, right, 1, ['MR+', 'MR-']]]) {
    const tx = tips[0].x, back0 = tips[0].z + 1.5;
    const path = [[tx, r, back0], [tx, yT - 2, D / 2 + 2.5], [tx - s * 4, yT + 3, D / 2 + 1], [s * 46, yT + 2.5, 54], [s * 42, yT + 2, 47]];
    wires(k, k.root, path, ['red', 'black'], { starts: tips.map(p => p.toArray()), ends: ids.map(id => pad(m, strip.x[id], 4)) });
  }
  if (sonarOn) {
    const tips = sonarMount(k, k.root, f, yT, notched);
    const ids = ['US_VCC', 'US_TRIG', 'US_ECHO', 'US_GND'];              // sonar tips run GND … VCC from −X
    wires(k, k.root, [[0, tips[0].y, tips[0].z + 1], [0, tips[0].y + 2, f + 27], [0, yT + 3, -43], [0, yT + 2, -39]], ['red', 'yellow', 'green', 'black'],
      { starts: [...tips].reverse().map(p => p.toArray()), ends: ids.map(id => pad(sF, front.x[id], -4)) });
  }
  if (linesOn) {
    const ids = [['LS_L', 'blue'], ['LS_C', 'white'], ['LS_R', 'purple']];
    [-15, 0, 15].forEach((x, i) => {
      const { tips } = lineSensor(k, k.root, T(x, 6, -D / 2 + 15));
      const top = Math.max(16, tips[0].y), hs = yP - 14.6;
      if (hs > 0.4) standoff(k, k.root, T(x + 3.5, 14.6, -D / 2 + 27), hs, 4.5);
      const hx = (i - 1) * 3;
      const ends = [pad(sB, back.x.LS_VCC, -4 - i), pad(sB, back.x.LS_GND, -4 - i), pad(sB, back.x[ids[i][0]], -4)];
      wires(k, k.root, [[x, top, tips[0].z + 2], [x * 0.6 + hx, Math.min(top + 2, yP - 1.5), -6], [hx, yP - 2, 6], [hx, yT + 3, 6], [hx * 2, yT + 2.5, 40], [back.x.LS_GND, yT + 2, 48]],
        ['red', 'black', ids[i][1]], { pitch: 1.1, r: 0.5, starts: [tips[0], tips[1], tips[2]].map(p => p.toArray()), ends });
    });
  }

  const LR = [['L', 'ML'], ['R', 'MR']], ang = [0, 0];
  k.on(d => {
    wheelAngles(k, d, LR, ang);
    const a = setWheel(wL, ang[0]), b = setWheel(wR, ang[1]);
    return a || b;
  });
  return k.build({ wheels: { L: wL.spin, R: wR.spin } });
}

// ---------------------------------------------------------------- 4WD car
function car4wd(dev, ctx) {
  const k = new Kit(dev, ctx), P = k.P, [W, D] = k.def.size;
  const r = num(P.wheelD, 65) / 2, xw = (W - 26) / 2, zw = 0.3 * D, outer = xw - 13 - 1, f = -D / 2 - 2;
  // smoke-tinted clear acrylic decks (black ones hid the motors, wiring and standoffs under them)
  const deck = MAT.clear(0x9aaabb, 0.5, 0.08), t = 3, yA = r + 9.4, yAt = yA + t, yB = yAt + 30, yBt = yB + t, pw = 2 * outer;
  const sonarOn = !!P.sonar, notched = sonarOn && yAt > SONAR_Y - 10;
  const posts = [[-70, -60], [70, -60], [-70, 0], [70, 0], [-70, 60], [70, 60]];
  const holeA = [...holeGrid([-40, -20, 20, 40], [-25, 25]), [-30, 0, 8, 10], [30, 0, 8, 10], [0, 55, 8, 6], ...posts.map(([x, z]) => [x, -z, 1.6])];
  plate(k, k.root, deck, pw, D, t, yA, notched ? [48, 16] : null, holeA);
  const holeB = [...holeGrid([-40, 0, 40], [-20, 20]), [-66, 0, 6, 10], [66, 0, 6, 10], [0, 44, 10, 6], ...posts.map(([x, z]) => [x, -z, 1.6])];
  plate(k, k.root, deck, pw - 20, D - 20, t, yB, null, holeB);
  for (const [x, z] of posts) {
    standoff(k, k.root, T(x, yAt, z), yB - yAt, 5);
    screw(k, k.root, T(x, yBt, z), 3);
    screw(k, k.root, T(x, yA, z, Math.PI), 3);
  }

  // four straight TT motors crosswise under the lower deck, wheels on their shafts
  const units = {}, tips = {};
  for (const [key, sx, sz] of [['FL', -1, -1], ['RL', -1, 1], ['FR', 1, -1], ['RR', 1, 1]]) {
    const m = sx < 0 ? T(-outer, r, sz * zw) : T(outer, r, sz * zw, 0, Math.PI, 0);
    tips[key] = ttStraight(k, k.root, m);
    for (const x of [11, 25]) screw(k, k.root, T(sx * (outer - x), yAt, sz * zw), 2.5);
    units[key] = wheelUnit(k, sx * xw, r, sz * zw, 2 * r, { w: 26 }, spin => ttShaft(k, spin, T(xw - outer + 8.8, 0, 0, 0, 0, Math.PI / 2)));
  }

  // strips on the upper deck: left/right motor pairs, sonar at the front
  const sL = alongZ(-80, yBt, 0), sR = alongZ(80, yBt, 0), sF = T(0, yBt, -58);
  const left = pinStrip(k, k.root, sL, headerGroups(k.def, 'left', ['LEFT']));
  const right = pinStrip(k, k.root, sR, headerGroups(k.def, 'right', ['RIGHT']));
  const front = pinStrip(k, k.root, sF, headerGroups(k.def, 'top', ['SONAR']));
  const pad = (m, x, dz) => pt(m, x, 1.7, dz).toArray();
  for (const [key, strip, m, s] of [['FL', left, sL, -1], ['RL', left, sL, -1], ['FR', right, sR, 1], ['RR', right, sR, 1]]) {
    const tp = tips[key], zc = (tp[0].z + tp[1].z) / 2, hz = zc < 0 ? -1 : 1;
    const path = [[tp[0].x - s * 1.5, r, zc], [s * 30, r + 3, zc * 0.7], [s * 30, yA - 3, hz * 3], [s * 30, yAt + 4, hz * 3], [s * 52, yB - 6, hz * 3],
      [s * 66, yB - 2, hz * 3], [s * 66, yBt + 3, hz * 3], [s * 73, yBt + 2, hz * 2.5]];
    wires(k, k.root, path, ['red', 'black'], { starts: tp.map(p => p.toArray()), ends: [`${key}+`, `${key}-`].map(id => pad(m, strip.x[id], -4)) });
  }
  if (sonarOn) {
    const st = sonarMount(k, k.root, f, yAt, notched);
    const ids = ['US_VCC', 'US_TRIG', 'US_ECHO', 'US_GND'];
    wires(k, k.root, [[0, st[0].y, st[0].z + 1], [0, yA - 3, -55], [0, yAt + 5, -53], [0, yB - 3, -45], [0, yBt + 3, -44], [0, yBt + 2, -50]], ['red', 'yellow', 'green', 'black'],
      { starts: [...st].reverse().map(p => p.toArray()), ends: ids.map(id => pad(sF, front.x[id], 4)) });
  }

  const KEYS = ['FL', 'RL', 'FR', 'RR'].map(x => [x, x]), ang = [0, 0, 0, 0], order = KEYS.map(([key]) => units[key]);
  k.on(d => {
    wheelAngles(k, d, KEYS, ang);
    let moved = false;
    for (let i = 0; i < 4; i++) if (setWheel(order[i], ang[i])) moved = true;
    return moved;
  });
  return k.build({ wheels: Object.fromEntries(Object.entries(units).map(([key, u]) => [key, u.spin])) });
}

// ---------------------------------------------------------------- self-balancing robot
// Three decks on threaded rods pivot about the axle; motors under the bottom deck, the IMU and the pin strips
// on the middle deck (IMU 30 mm above the axle, as phys assumes), a bare top deck near the centre of mass height
// (props.height) for the user's battery pack (the kit has none of its own). With the encoder N20s each motor carries
// its encoder board, and the encoder signals and supply come out on a strip at the back of the middle deck (the
// manifest's 'bottom' header, + Z), wired from the motors' six-pin sockets.
function balanceBot(dev, ctx) {
  const k = new Kit(dev, ctx), P = k.P, [W] = k.def.size, tt = P.motor === 'motor_tt', enc = P.motor === 'motor_n20_enc';
  const r = tt ? 32.5 : 21, ww = tt ? 26 : 18, xw = (W - 20) / 2, innerFace = xw - ww / 2;
  const deckW = 2 * (innerFace - 2), deckD = 70, t = 3;
  const yA = tt ? 11.75 : 6.5, yB = 26 - t, yC = Math.max(yB + 45, num(P.height, 180) - r - 22);
  const deck = MAT.pcb('green');

  const body = k.group(k.root, T(0, r, 0));
  const rods = [-1, 1].flatMap(sx => [-1, 1].map(sz => [sx * (deckW / 2 - 5), sz * (deckD / 2 - 5)]));
  const holes = [...rods.map(([x, z]) => [x, -z, 1.6]), [-14, 0, 6, 8], [14, 0, 6, 8]];
  plate(k, body, deck, deckW, deckD, t, yA, null, holes);
  plate(k, body, deck, deckW, deckD, t, yB, null, [...rods.map(([x, z]) => [x, -z, 1.6]), [-26, 0, 5, 8], [26, 0, 5, 8]]);
  plate(k, body, deck, deckW, deckD, t, yC, null, rods.map(([x, z]) => [x, -z, 1.6]));
  for (const [x, z] of rods) {
    k.add(body, cyl(1.5, yC + t + 4 - (yA - 3), 10), MAT.steel(), T(x, (yC + t + 4 + yA - 3) / 2, z));
    for (const y of [yA - 2.4, yA + t, yB - 2.4, yB + t, yC - 2.4, yC + t]) nut(k, body, T(x, y, z), 3);
  }

  // motors (body-mounted) and wheels (in the root, turning about the fixed axle)
  const tips = {}, units = {}, encs = {};
  for (const s of [-1, 1]) {
    if (tt) {
      const ox = s * (innerFace - 1 - 18.8);
      const m = s < 0 ? basis([0, 0, -1], [-1, 0, 0], [0, 1, 0], [ox, 0, 24]) : basis([0, 0, -1], [1, 0, 0], [0, -1, 0], [ox, 0, 24]);
      tips[s] = ttMotor(k, body, m).tips;
      k.add(body, rbox(3, yA + 11.25, 36, 0.5), MAT.black(), T(ox - s * 1.5, -11.25, 12));
      motorBolts(k, body, s, innerFace - 1, ox, 0, 3);
    } else {
      const gx = s * (innerFace - 2), ox = gx - s * 11;
      const m = s < 0 ? basis([0, 0, 1], [0, 1, 0], [-1, 0, 0], [ox, 0, 0]) : basis([0, 0, -1], [0, 1, 0], [1, 0, 0], [ox, 0, 0]);
      tips[s] = n20Motor(k, body, m, -14).tips;
      if (enc) encs[s] = n20Encoder(k, body, m, -14).contacts;
      // omega bracket clamping the gearbox to the bottom deck
      const bx = gx - s * 5;
      k.add(body, rbox(9, 0.8, 18, 0.2), MAT.aluDark(), T(bx, yA - 0.8, 0));
      for (const z of [-6.4, 6.4]) k.add(body, rbox(9, yA - 0.8 + 5.5, 0.8, 0.2), MAT.aluDark(), T(bx, -5.5, z));
      for (const z of [-7.5, 7.5]) screw(k, body, T(bx, yA + t, z), 2);
    }
    const D = 2 * r;
    units[s] = wheelUnit(k, s * xw, r, 0, D, { w: ww, hub: tt ? 0xf3c21a : 0xf0efea, spokes: tt ? 6 : 5 },
      spin => (tt ? ttShaft(k, spin, T(xw - innerFace + 1 + 9.4, 0, 0, 0, 0, Math.PI / 2)) : n20Shaft(k, spin, T(xw - innerFace + 2, 0, 0, 0, -Math.PI / 2, 0), 10)));
  }

  // middle deck: IMU (header toward the front strip), pin strips
  imuBoard(k, body, T(0, yB + t + 4, 10, 0, Math.PI, 0));
  for (const [x, z] of [[-8.5, 15.5], [8.5, 15.5]]) standoff(k, body, T(x, yB + t, z), 4, 4);
  const sL = alongZ(-(deckW / 2 - 9), yB + t, 0), sR = alongZ(deckW / 2 - 9, yB + t, 0), sF = T(0, yB + t, -deckD / 2 + 9);
  const left = pinStrip(k, body, sL, headerGroups(k.def, 'left', ['LEFT']));
  const right = pinStrip(k, body, sR, headerGroups(k.def, 'right', ['RIGHT']));
  const front = pinStrip(k, body, sF, headerGroups(k.def, 'top', ['IMU']));
  const pad = (m, x, dz) => pt(m, x, 1.7, dz).toArray();

  // From an encoder socket (facing the middle) the leads bend up through the bottom deck's slot and the middle deck's
  // hole beside it: the motor pair on the front half of the holes (z0 −2), the encoder leads on the back half (+2).
  const fromSocket = (s, z0) => [[s * 8.6, 5.4, z0], [s * 11.8, 7.8, z0 * 0.6], [s * 14, yA + t + 3, z0], [s * 26, yB - 3, z0], [s * 26, yB + t + 3, z0]];
  for (const [s, strip, m, ids] of [[-1, left, sL, ['ML+', 'ML-']], [1, right, sR, ['MR+', 'MR-']]]) {
    const tp = enc ? [encs[s].M1, encs[s].M2] : tips[s], c = tp[0].clone().add(tp[1]).multiplyScalar(0.5);
    const path = tt
      ? [[c.x, c.y, c.z + 1.5], [c.x, yA + 6, deckD / 2 + 6], [s * 26, yB - 2, deckD / 2 + 4], [s * 26, yB + t + 3, deckD / 2 + 3], [s * 27, yB + t + 2.5, 20], [s * 29, yB + t + 2, 6]]
      : enc ? [c.toArray(), ...fromSocket(s, -2), [s * (deckW / 2 - 14), yB + t + 2, -1]]
        : [[c.x - s * 1.5, c.y, c.z], [s * 12, 3.5, 0], [s * 14, yA + t + 3, 0], [s * 26, yB - 3, 0], [s * 26, yB + t + 3, 0], [s * (deckW / 2 - 14), yB + t + 2, 0]];
    // the encoder motors' cable: red M1, white M2 (blue VCC, black GND, yellow A, green B below)
    wires(k, body, path, ['red', enc ? 'white' : 'black'], { starts: tp.map(p => p.toArray()), ends: ids.map(id => pad(m, strip.x[id], -4)) });
  }
  // encoder strip at the back of the middle deck: whatever the manifest puts on the 'bottom' header, wired from the
  // sockets as the kit's sub-devices map them (motor C1/C2/VCC/GND → kit pins)
  const back = headerGroups(k.def, 'bottom', ['ENCODERS']);
  if (back.length) {
    const sE = T(0, yB + t, deckD / 2 - 9), strip = pinStrip(k, body, sE, back);
    if (enc) {
      const subs = k.def.subs ? k.def.subs(P) : [], cols = { VCC: 'blue', GND: 'black', C1: 'yellow', C2: 'green' };
      for (const [s, key] of [[-1, 'ML'], [1, 'MR']]) {
        const map = subs.find(x => x.key === key)?.map || {};
        const ids = ['GND', 'C1', 'C2', 'VCC'].filter(id => strip.x[map[id]] != null);
        if (!ids.length) continue;
        // both motors share the supply pins: the right motor's leads land just behind the left's
        const ends = ids.map(id => pad(sE, strip.x[map[id]], s < 0 ? -4 : -5.6));
        const ex = ends.reduce((a, e) => a + e[0], 0) / ends.length;
        wires(k, body, [encs[s][ids[0]].toArray(), ...fromSocket(s, 2), [s * 21, yB + t + 3.2, 11], [(s * 13 + ex) / 2, yB + t + 3, 19], ends[0]],
          ids.map(id => cols[id]), { starts: ids.map(id => encs[s][id].toArray()), ends, r: 0.5 });
      }
    }
  }
  // jumper wires from the IMU header (pin tops, Dupont housings) to the strip
  const imuPins = { IMU_VCC: 0, IMU_GND: 1, IMU_SCL: 2, IMU_SDA: 3, IMU_INT: 7 };
  const cols = { IMU_VCC: 'red', IMU_GND: 'black', IMU_SCL: 'yellow', IMU_SDA: 'green', IMU_INT: 'blue' };
  const yTop = yB + t + 4 + 1.6 + 9;
  Object.entries(imuPins).forEach(([id, i], n) => {
    const x = -(i - 3.5) * 2.54, z = 10 - 6.4;
    k.add(body, rbox(2.5, 14, 2.5, 0.25), MAT.black(), T(x, yTop - 6, z));
    const e = pad(sF, front.x[id], 4);
    wires(k, body, [[x, yTop + 8, z], [x, yTop + 13 + n * 1.6, z - 4], [(x + e[0]) / 2, yTop + 8 + n * 1.6, (z + e[2]) / 2], [e[0], yB + t + 5, e[2] + 2], e], [cols[id]], { r: 0.55 });
  });
  // The top deck stays bare: the kit has no battery of its own (manifest), the user's 2S pack rides there, near the
  // centre of mass, and is wired like any other part.

  k.livePins = true;
  const LR = [['L', 'ML'], ['R', 'MR']], ang = [0, 0];
  k.on(d => {
    wheelAngles(k, d, LR, ang);
    const a = -num(d.phys?.tilt, 0) * DEG;
    let moved = setWheel(units[-1], ang[0]);
    if (setWheel(units[1], ang[1])) moved = true;
    if (body.rotation.x !== a) { body.rotation.x = a; moved = true; }
    return moved;
  });
  return k.build({ body, wheels: { L: units[-1].spin, R: units[1].spin } });
}

export const VEHICLE_VIEWS = { car_2wd: car2wd, car_4wd: car4wd, balance_bot: balanceBot };
