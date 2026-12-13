// Robotics Lab — robotic arm kits (arm_4dof, arm_6dof), built like the real servo arms: every joint servo sits
// in a servo bracket on the parent link and its horn drives a U-bracket (two side plates and a web) that carries
// the next servo. Materials per props.material: printed PLA, aluminium brackets or laser-cut acrylic.
//
// The joint chain follows CONTRACTS §8 exactly (the same maths as armFK in phys/arm.js):
//   turret  rotation.y = base − 90            (ψ, + = turn left; at 0 the arm reaches along −Z)
//   link 1  at (0, h0, 0), rotation.x = α = shoulder           (links point along their local −Z)
//   link 2  at (0, 0, −l1), rotation.x = elbow − 180           (φ2 = α + elbow − 180)
//   4dof:   gripper fixed at (0, 0, −l2) of link 2, tip at −l3 → tip = S + l1·dir(α) + (l2 + l3)·dir(φ2)
//   6dof:   wrist at (0, 0, −l2), rotation.x = wrist − 90; roll about the gripper axis (rotation.z = −(roll − 90),
//           right-handed about the forward axis like phys gripFrame); tip at −l3 of the wrist frame.
// Jaw gap = dev.phys.gapMm, else 50 mm · clamp((120 − grip) / 90, 0, 1); the jaws' middle is 15 mm behind the tip
// (phys JAW_BACK), where a held object sits. The rack-and-pinion gripper makes the gap linear in the servo angle:
// pinion pitch radius 50/π mm, so 90° of grip servo travel moves each jaw 25 mm.
// view.tip / view.grip: Object3D markers at the tip and between the jaws (they follow the joints); view.jaws.L/R:
// the jaw groups (their rubber rib tops are the gripping faces, exactly gapMm apart).
// A held object (dev.phys.holding) is drawn only when the app passes ctx.object(id) → { kind, size, color, pos?, rot? }:
// where phys holds it when pos/rot are given (phys.world.objects entries carry them), else at view.grip. An app that
// draws phys.world.objects itself leaves ctx.object out so nothing is drawn twice.
// Cables: each servo lead runs into a sleeve along its link, ties hold it, and a slack service loop crosses
// every joint (redrawn only when that joint moves), down to the pin strip on the base.
import * as THREE from 'three';
import {
  Kit, MAT, G, T, I4, basis, rbox, box, cyl, cylX, slab, rrectShape, gearShape, circleHole, linkMat,
  pinStrip, headerGroups, wires, tie, screw, standoff, sphere, serviceLoop, DEG, clamp, num,
} from './kits-common.js';
import { servoBody, servoHorn, servoDims } from './kits-servos.js';

const RACK_R = 50 / Math.PI;
const JAW_BACK = 15;
const JAW_FACE = 3.35;
const SLEEVE = () => MAT.plastic(0x1f2023, 0.72);
const STYLE = {
  pla: { t: 4, r: 13, bevel: 0.9, lighten: false, fast: 'pan', post: 'printed' },
  aluminium: { t: 2, r: 12, bevel: 0.3, lighten: true, fast: 'socket', post: 'standoff' },
  acrylic: { t: 3, r: 14, bevel: 0.35, lighten: true, fast: 'pan', post: 'standoff' },
};
const sleeveR = n => 1 + n * 0.55;

// joint servo placement: servo S-frame at the pivot with the shaft along +X and the body running back (+Z)
const servoAt = (d, y, z) => basis([0, 0, 1], [1, 0, 0], [0, 1, 0], [d.top / 2, y, z]);
// plate frame for link side plates: shape u along the link (−Z), v up (+Y), thickness along X
const SIDE = basis([0, 0, -1], [0, 1, 0], [1, 0, 0]);
// horizontal plate frame: shape u → +X, v → −Z, thickness along Y
const FLAT = basis([1, 0, 0], [0, 0, -1], [0, 1, 0]);
const headOut = s => T(0, 0, 0, 0, 0, -s * Math.PI / 2);         // screw head pointing ±X

function jointGeom(type, st) {
  const d = servoDims(type), h = d.top / 2;
  // horn-side plate sits on the horn; the bearing side clears the servo bracket (2 mm plate + 1 mm gap);
  // the cable sleeve runs outside the bearing side, clear of the bearing screw head
  return { d, type, xH: h + 2 + st.t / 2, xB: h + 3.5 + st.t / 2, xc: -(h + 3.5 + st.t + 6.5) };
}
// distance from a pivot back to the far end wall of its servo bracket (+ room for the parent link's web)
const reachBack = (jg, st) => jg.d.L - jg.d.shaft + (jg.d.earSpan - jg.d.L) / 2 + 3.5 + st.t / 2;

// Bracket holding a joint servo in the parent frame (pivot at (0, y, z)): the servo, a plate on its −X face,
// end walls with flanges under the ears (screwed through the ears), a bearing boss on the pivot axis.
// Returns the servo's cable exit (parent coords).
function bracket(k, parent, jg, y, z, mat, st) {
  const { d } = jg, h = d.top / 2;
  const { exit } = servoBody(k, parent, servoAt(d, y, z), jg.type);
  const zc = z + d.L / 2 - d.shaft, xEar = h - (d.top - d.earY), yb = y - d.W / 2;
  k.add(parent, rbox(2, d.W + 2, d.earSpan + 5, 0.4), mat, T(-h - 1.5, yb - 1, zc));
  const wx = xEar + h + 2.5, fz0 = d.earHoles / 2 - 2, fz1 = d.earSpan / 2 + 0.5;
  for (const s of [-1, 1]) {
    k.add(parent, rbox(wx, d.W, 2, 0.4), mat, T(-h - 2.5 + wx / 2, yb, zc + s * (d.earSpan / 2 + 1.5)));
    k.add(parent, rbox(2.5, d.W, fz1 - fz0, 0.4), mat, T(xEar - d.earT - 1.25, yb, zc + s * (fz0 + fz1) / 2));
    screw(k, parent, T(xEar, y, zc + s * d.earHoles / 2).multiply(headOut(1)), d.holeR > 1.5 ? 3 : 2, st.fast);
  }
  k.add(parent, cylX(4, 2.2, k.seg(20)), MAT.brass(), T(-h - 3.6, y, z));
  return exit;
}

// U-bracket link in the child frame: horn, two side plates from the pivot to the web at z = −a, the web.
function link(k, child, jg, a, mat, st) {
  const { d } = jg, r = st.r, t = st.t;
  servoHorn(k, child, basis([0, -1, 0], [1, 0, 0], [0, 0, 1], [d.top / 2, 0, 0]), jg.type);
  const holes = [];
  if (st.lighten) for (let u = r + 10; u < a - 9; u += 15) holes.push(u);
  const plate = slab(`link:${a.toFixed(1)}:${r}:${holes.length}`, t, () => {
    const s = new THREE.Shape();
    s.moveTo(0, r); s.absarc(0, 0, r, Math.PI / 2, Math.PI * 1.5, false); s.lineTo(a, -r); s.lineTo(a, r); s.closePath();
    s.holes.push(circleHole(0, 0, 3.2));
    for (const u of holes) s.holes.push(circleHole(u, 0, Math.min(4, r * 0.35)));
    return s;
  }, st.bevel, 8);
  k.add(child, plate, mat, T(jg.xH, 0, 0).multiply(SIDE));
  k.add(child, plate, mat, T(-jg.xB, 0, 0).multiply(SIDE));
  k.add(child, rbox(jg.xH + jg.xB + t, 2 * r, t, st.bevel), mat, T((jg.xH - jg.xB) / 2, -r, -a));
  for (const zz of [-0.55, 0.55]) screw(k, child, T(jg.xH + t / 2, 0, zz * d.hornLen * d.hornScale).multiply(headOut(1)), 2, st.fast);
  screw(k, child, T(-jg.xB - t / 2, 0, 0).multiply(headOut(-1)), 3, 'socket');
}

// Parallel rack-and-pinion gripper in the hand frame (origin on the gripper axis at the hand's back, −Z
// forward, +Y up), lh long: palm with the grip servo lying on its side above it (shaft down into the pinion),
// two racks under the palm, a jaw hanging from each rack with a rubber pad over its last `pl` mm.
function gripper(k, hand, gripType, lh, mat, st) {
  const d = servoDims(gripType), pl = clamp(lh - 39, 12, 30), zg = -(lh - pl - 21);
  const zA = zg - RACK_R - 2, zB = zg + RACK_R + 2, yRack = 13, yPalm = 13.5, t = st.t;
  const x0 = -32, x1 = Math.max(32, d.L / 2 - d.shaft + d.earSpan / 2 + 3), z0 = zA - 4, z1 = 0;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const palm = slab(`palm:${x1.toFixed(1)}:${z0.toFixed(1)}:${gripType}`, t, () => rrectShape(x1 - x0, z1 - z0, 3,
    [[d.L / 2 - d.shaft - cx, -(zg - cz), d.L + 2, d.W + 2]]), st.bevel);
  k.add(hand, palm, mat, T(cx, yPalm + t / 2, cz).multiply(FLAT));
  for (const zr of [zA, zB]) k.add(hand, box(x1 - x0 - 6, 1.2, 5), MAT.dark(), T(cx, yPalm - 0.6, zr));
  const S = basis([1, 0, 0], [0, -1, 0], [0, 0, -1], [0, yRack + 0.4, zg]);
  const { exit } = servoBody(k, hand, S, gripType);
  const earLow = yRack + 0.4 + d.top - d.earY, spacer = earLow - (yPalm + t);
  for (const s of [-1, 1]) {
    const ex = d.L / 2 - d.shaft + s * d.earHoles / 2;
    if (spacer > 0.4) standoff(k, hand, T(ex, yPalm + t, zg), spacer, d.holeR > 1.5 ? 5.5 : 4);
    screw(k, hand, T(ex, earLow + d.earT, zg), d.holeR > 1.5 ? 3 : 2, st.fast);
  }
  const pinion = k.group(hand, T(0, yRack, zg));
  k.add(pinion, slab('pinion32', 3.5, () => gearShape(32, 1, 2.4), 0.2, 4), mat, T(0, -1.75, 0, -Math.PI / 2));
  k.add(pinion, cyl(4, 4.6, k.seg(18)), mat, T(0, 0.5, 0));
  screw(k, pinion, T(0, -3.5, 0, Math.PI), 2);
  // rack: bar plus teeth on the side facing the pinion; rack A (front) moves the left jaw, rack B the right
  const rack = side => {
    const g = k.group(hand, T(0, yRack, side < 0 ? zA : zB));
    k.add(g, rbox(45, 3.5, 3, 0.3), mat, T(-side * 22.5, -3.5, side * 0.5));
    for (let i = 0; i < 14; i++) k.add(g, box(1.2, 3.5, 1.6), mat, T(-side * (2.5 + i * Math.PI), -1.75, -side * 1.8));
    return g;
  };
  const rackA = rack(-1), rackB = rack(1);
  // jaw: 4 mm plate, rubber pad with ribs on the inner face; the rib tops (JAW_FACE from the plate's centre)
  // are the gripping surfaces, so the two of them are exactly `gap` apart
  const jaw = (side, zr) => {
    const g = k.group(hand), len = zr + 2 + lh;
    k.add(g, rbox(4, 21, len, 0.6), mat, T(0, -12, (zr + 2 - lh) / 2));
    k.add(g, rbox(4, 1.6, 6, 0.4), mat, T(0, 8.4, zr));
    k.add(g, rbox(1.2, 19, pl, 0.4), MAT.rubber(), T(-side * 2.4, -11, -lh + pl / 2));
    for (let i = 0; i < 4; i++) k.add(g, box(0.5, 18, 0.8), MAT.rubber(), T(-side * (JAW_FACE - 0.25), -1.5, -lh + 3 + i * (pl - 6) / 3));
    return g;
  };
  const jawL = jaw(-1, zA), jawR = jaw(1, zB);
  const tip = new THREE.Object3D(); tip.position.set(0, 0, -lh); hand.add(tip);
  const grip = new THREE.Object3D(); grip.position.set(0, 0, -lh + JAW_BACK); hand.add(grip);
  return {
    exit, tip, grip, jaws: { L: jawL, R: jawR },
    set(gap) {
      const g = clamp(gap, 0, 50), o = g / 2 + JAW_FACE;
      rackA.position.x = -o - 2; rackB.position.x = o + 2;
      jawL.position.x = -o; jawR.position.x = o;
      pinion.rotation.y = g / (2 * RACK_R);
    },
  };
}

// Held object, drawn when the app supplies ctx.object(id) → { kind, size, color, pos?, rot? }. With pos (world mm, the
// centre) and rot (deg about +Y), as phys.world.objects carries them, it is drawn exactly where phys holds it: with the
// grab offset phys keeps and upright, turning with the jaw line. Without them it sits between the jaws.
function heldObject(k, grip) {
  let id = null, mesh = null;
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
  return holding => {
    let moved = false;
    if ((holding ?? null) !== id) {
      id = holding ?? null; moved = true;
      if (mesh) { mesh.removeFromParent(); mesh = null; }
      const o = id !== null ? k.ctx.object?.(id) : null;
      if (o) {
        const [a, b, c] = o.size || [30, 30, 30];
        const geo = o.kind === 'ball' ? sphere(a / 2, 24) : o.kind === 'cylinder' ? cyl(a / 2, c, 28) : box(a, c, b);
        mesh = k.mesh(grip, geo, MAT.plastic(new THREE.Color(o.color || '#e74c3c').getHex(), 0.5));
      }
    }
    const o = mesh ? k.ctx.object?.(id) : null;
    if (o && Array.isArray(o.pos)) {
      const root = k.root;
      if (mesh.parent !== root) root.add(mesh);
      root.updateWorldMatrix(true, false);
      root.worldToLocal(p.fromArray(o.pos));
      const yaw = num(o.rot, 0) * DEG - e.setFromQuaternion(root.getWorldQuaternion(q), 'YXZ').y;
      if (!mesh.position.equals(p) || mesh.rotation.y !== yaw) { mesh.position.copy(p); mesh.rotation.set(0, yaw, 0); moved = true; }
    }
    return moved;
  };
}

// joint angles (deg) from dev.phys.joints, else the sub-servos, into `out` (reused every frame)
function jointAngles(k, dev, keys, names, out) {
  const j = dev.phys?.joints;
  for (let i = 0; i < keys.length; i++) {
    const name = names[i];
    let a = j?.[name];
    if (!Number.isFinite(a)) a = k.ctx.device?.(`${dev.id}/${keys[i]}`)?.phys?.angle;
    out[name] = num(a, name === 'grip' ? 75 : 90);
  }
  return out;
}

function armView(dev, ctx) {
  const k = new Kit(dev, ctx), P = k.P, six = k.type === 'arm_6dof';
  const keys = six ? ['BASE', 'SHOULDER', 'ELBOW', 'WRIST', 'ROLL', 'GRIP'] : ['BASE', 'SHOULDER', 'ELBOW', 'GRIP'];
  const sType = key => P['servo' + key[0] + key.slice(1).toLowerCase()] || 'servo_mg996r';
  const st = STYLE[P.material] || STYLE.pla, mat = linkMat(P.material);
  const h0 = num(P.h0, 70), l1 = num(P.l1, 105), l2 = num(P.l2, 100), l3 = num(P.l3, 70);
  const tp = st.t + 1, r = st.r;
  const cables = [], loops = [];

  // ---- base: plate on rubber feet, pillars, upper plate holding the base servo, bearing ring, turntable
  const dB = servoDims(sType('BASE')), dS = servoDims(sType('SHOULDER'));
  const U = Math.max(k.def.size[0] * 0.45, 2 * (dB.L - dB.shaft + (dB.earSpan - dB.L) / 2 + 5));
  const B = Math.max(Math.round(k.def.size[0] * 0.72), Math.ceil(U + 32));
  const yl = 2.5 + tp;
  // the base servo hangs by its ears from the upper plate, 1 mm above the lower plate; when h0 leaves no room
  // for the shoulder it sinks into a window in the lower plate (down to 0.5 mm above the table at most)
  const spline = Math.max(0.5 + dB.top, Math.min(yl + 1 + dB.top, h0 - dS.W / 2 - 5 - 5.6));
  const yU0 = spline - dB.top + dB.earY, ttTop = spline + 5.6, Rt = B * 0.36;
  const lower = slab(`armbase:${B}:${sType('BASE')}:${tp}`, tp, () => rrectShape(B, B, 8, [[0, -(dB.L / 2 - dB.shaft), dB.W + 2, dB.L + 2]]), Math.min(1.5, tp / 3));
  k.add(k.root, lower, mat, T(0, 2.5 + tp / 2, 0).multiply(FLAT));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.add(k.root, cyl(5, 2.5, 16), MAT.rubber(), T(sx * (B / 2 - 9), 1.25, sz * (B / 2 - 9)));
  const upper = slab(`armtop:${U.toFixed(1)}:${sType('BASE')}:${tp}`, tp, () => rrectShape(U, U, 6, [[0, -(dB.L / 2 - dB.shaft), dB.W + 1, dB.L + 1]]), Math.min(1, tp / 4));
  k.add(k.root, upper, mat, T(0, yU0 + tp / 2, 0).multiply(FLAT));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (U / 2 - 6), z = sz * (U / 2 - 6), hgt = yU0 - yl;
    if (hgt > 0.5) {
      if (st.post === 'standoff') standoff(k, k.root, T(x, yl, z), hgt, 6);
      else k.add(k.root, rbox(9, hgt, 9, 1), mat, T(x, yl, z));
    }
    screw(k, k.root, T(x, yU0 + tp, z), 3, st.fast);
  }
  servoBody(k, k.root, basis([0, 0, 1], [0, 1, 0], [-1, 0, 0], [0, spline, 0]), sType('BASE'));
  for (const s of [-1, 1]) screw(k, k.root, T(0, yU0 + tp, dB.L / 2 - dB.shaft + s * dB.earHoles / 2), dB.holeR > 1.5 ? 3 : 2, st.fast);
  const ringH = ttTop - 4 - (yU0 + tp);
  if (ringH > 0.3) k.add(k.root, cyl(Rt * 0.72, ringH, k.seg(40)), MAT.steel(), T(0, yU0 + tp + ringH / 2, 0));

  const turret = k.group(k.root);
  servoHorn(k, turret, T(0, spline, 0), sType('BASE'));
  k.add(turret, G(`turntable:${Rt}`, () => new THREE.CylinderGeometry(Rt, Rt, 4, 48).translate(0, 2, 0)), mat, T(0, ttTop - 4, 0));
  for (let i = 0; i < 4; i++) screw(k, turret, T(Math.cos((i + 0.5) * Math.PI / 2) * 8, ttTop, Math.sin((i + 0.5) * Math.PI / 2) * 8), 2, st.fast);

  // ---- shoulder: bracket on a pedestal standing on the turntable
  const jS = jointGeom(sType('SHOULDER'), st), jE = jointGeom(sType('ELBOW'), st);
  const exS = bracket(k, turret, jS, h0, 0, mat, st);
  const pedH = h0 - dS.W / 2 - 1 - ttTop, hS = dS.top / 2;
  if (pedH > 0.5) k.add(turret, rbox(2 * hS - 1, pedH, dS.earSpan + 5, Math.min(1, pedH / 3)), mat, T(-3, ttTop, dS.L / 2 - dS.shaft));

  // ---- upper arm (link 1) carrying the elbow servo
  const g1 = k.group(turret, T(0, h0, 0));
  link(k, g1, jS, Math.max(r + 3, l1 - reachBack(jE, st)), mat, st);
  const exE = bracket(k, g1, jE, 0, -l1, mat, st);
  const g2 = k.group(g1, T(0, 0, -l1));
  let grip, gW = null, gR = null;
  const nArm = keys.length - 2;                      // leads beyond the shoulder (elbow … grip)
  if (!six) {
    link(k, g2, jE, Math.max(r + 3, l2 - 4), mat, st);
    const hand = k.group(g2, T(0, 0, -l2));
    k.add(hand, rbox(42, 28, st.t, st.bevel), mat, T(0, -10, 3 - st.t / 2));
    grip = gripper(k, hand, sType('GRIP'), l3, mat, st);
    cables.push({ frame: g2, a: [jE.xc, 0, -(r + 8)], b: [jE.xc, 0, -l2 + 6], n: 1, leads: [grip.exit.clone().setZ(grip.exit.z - l2)] });
  } else {
    const jW = jointGeom(sType('WRIST'), st), dR = servoDims(sType('ROLL'));
    link(k, g2, jE, Math.max(r + 3, l2 - reachBack(jW, st)), mat, st);
    const exW = bracket(k, g2, jW, 0, -l2, mat, st);
    gW = k.group(g2, T(0, 0, -l2));
    // roll servo: shaft forward on the gripper axis, body standing up against the wrist bracket's web
    const zr = Math.max(dR.top + r + 8, 0.25 * l3 + dR.top / 2), aW = zr - dR.top - 1 - st.t / 2;
    link(k, gW, jW, aW, mat, st);
    const exR = servoBody(k, gW, basis([0, 1, 0], [0, 0, -1], [-1, 0, 0], [0, 0, -zr]), sType('ROLL')).exit;
    const zEar = -zr + dR.top - dR.earY + dR.earT, len = -aW - st.t / 2 - zEar;
    if (len > 0.5) for (const s of [-1, 1]) {
      k.add(gW, G(`hexz:${len.toFixed(2)}`, () => new THREE.CylinderGeometry(2.9, 2.9, len, 6).rotateX(Math.PI / 2)), MAT.brass(), T(0, dR.L / 2 - dR.shaft + s * dR.earHoles / 2, zEar + len / 2));
    }
    gR = k.group(gW, T(0, 0, -zr));
    servoHorn(k, gR, basis([-1, 0, 0], [0, 0, -1], [0, -1, 0]), sType('ROLL'));
    const zm = -2.6 - st.t;
    k.add(gR, rbox(46, 30, st.t, st.bevel), mat, T(0, -12, zm + st.t / 2));
    const hand = k.group(gR, T(0, 0, zm));
    grip = gripper(k, hand, sType('GRIP'), l3 - zr + zm, mat, st);
    const wA = [-dR.W / 2 - 5, 4, -zr + dR.top * 0.6], rB = [-14, 16, zm + 1];
    cables.push({ frame: g2, a: [jE.xc, 0, -(r + 8)], b: [jE.xc, 0, -l2 + r + 8], n: 3, leads: [exW] });
    cables.push({ frame: gW, a: [jW.xc, 0, -(r + 8)], b: wA, n: 2, leads: [exR] });
    cables.push({ frame: gR, a: rB, b: rB, n: 1, leads: [grip.exit.clone().setZ(grip.exit.z + zm)] });
    loops.push({ frame: g2, child: gW, A: [jE.xc, 0, -l2 + r + 8], B: [jW.xc, 0, -(r + 8)], P: [0, 0, -l2], axis: [1, 0, 0], n: 3, mode: 'bend', key: 'wrist' });
    loops.push({ frame: gW, child: gR, A: wA, B: rB, P: [0, 0, -zr], axis: [0, 0, -1], n: 1, mode: 'around', key: 'roll' });
  }
  cables.push({ frame: g1, a: [jS.xc, 0, -(r + 8)], b: [jS.xc, 0, -l1 + r + 8], n: nArm, leads: [exE] });
  loops.push({ frame: g1, child: g2, A: [jS.xc, 0, -l1 + r + 8], B: [jE.xc, 0, -(r + 8)], P: [0, 0, -l1], axis: [1, 0, 0], n: nArm - 1, mode: 'bend', key: 'elbow' });
  // turret: from below the shoulder down the outside of the bracket to the left edge of the turntable
  const tA = [jS.xc, h0 - r - 8, 6], tB = [-(Rt - 8), ttTop + 5, 4];
  cables.push({ frame: turret, a: tA, b: tB, mid: [jS.xc, (h0 - r - 8 + ttTop + 5) / 2, dS.L - dS.shaft + 2], n: nArm + 1, leads: [exS] });
  loops.push({ frame: turret, child: g1, A: tA, B: [jS.xc, 0, -(r + 8)], P: [0, h0, 0], axis: [1, 0, 0], n: nArm, mode: 'bend', key: 'shoulder' });
  // base: yaw loop from the turntable edge to the left side of the upper plate, then a sleeve to the pin strip
  const baseA = [-U / 2 - 4, yU0 - 2, 0];
  loops.push({ frame: k.root, child: turret, A: baseA, B: tB, P: [0, (yU0 + ttTop) / 2, 0], axis: [0, 1, 0], n: nArm + 1, mode: 'around', key: 'base' });

  // ---- pin strip on the base plate's +Z edge (BASE, SHOULDER, … headers in manifest order)
  const zs = B / 2 - 9;
  const strip = pinStrip(k, k.root, T(0, yl, zs), headerGroups(k.def, 'bottom', keys.map(s => s[0] + s.slice(1).toLowerCase())));
  const fan = [-4, yl + 5, zs - 11];
  const sleeve = new THREE.CatmullRomCurve3([baseA, [-U / 2 - 8, yl + 9, U / 2 - 8], fan].map(p => new THREE.Vector3(...p)));
  k.add(k.root, new THREE.TubeGeometry(sleeve, 20, sleeveR(keys.length), 8, false), SLEEVE(), I4(), true);
  tie(k, k.root, basis([0, 0, 1], [0, 1, 0], [-1, 0, 0], [-U / 2 - 4.5, yU0 - 6, 0]), sleeveR(keys.length));
  keys.forEach((key, i) => {
    const xs = ['GND', 'VCC', 'SIG'].map(p => strip.x[`${key}_${p}`]);
    wires(k, k.root, [[fan[0] + (i - (keys.length - 1) / 2) * 1.3, fan[1], fan[2] + 0.5], [(fan[0] + xs[1]) / 2, yl + 3.4, zs - 8.5], [xs[1], yl + 2.2, zs - 6.2]],
      ['brown', 'red', 'orange'], { pitch: 1.1, r: 0.5, ends: xs.map(x => [x, yl + 2.0, zs - 4.6]) });
  });

  // ---- in-link sleeves with two cable ties each, and each servo's own lead into its sleeve
  for (const c of cables) {
    const a = new THREE.Vector3(...c.a), b = new THREE.Vector3(...c.b), rad = sleeveR(c.n);
    if (a.distanceTo(b) > 2) {
      const curve = new THREE.CatmullRomCurve3(c.mid ? [a, new THREE.Vector3(...c.mid), b] : [a, b]);
      k.add(c.frame, new THREE.TubeGeometry(curve, c.mid ? 20 : 6, rad, 8, false), SLEEVE(), I4(), true);
      for (const f of [0.3, 0.72]) {
        const p = curve.getPointAt(f), z = curve.getTangentAt(f);
        const y = new THREE.Vector3(1, 0, 0).cross(z);
        if (y.lengthSq() < 0.1) y.set(0, 1, 0).cross(z).cross(z).negate();
        y.normalize();
        tie(k, c.frame, basis(y.clone().cross(z).normalize().toArray(), y.toArray(), z.toArray(), p.toArray()), rad);
      }
    }
    for (const e of c.leads) {
      const mid = [(e.x + c.b[0]) / 2 - 2, (e.y + c.b[1]) / 2 + 1, (e.z + c.b[2]) / 2];
      wires(k, c.frame, [e.toArray(), mid, c.b], ['brown', 'red', 'orange'], { pitch: 1.05, r: 0.5, up: [1, 0, 0] });
    }
  }
  const loopFns = loops.map(L => [L.key, serviceLoop(k, L.frame, L.child, L.A, L.B, L.P, L.axis, sleeveR(L.n), L.mode)]);

  // ---- animation from dev.phys.joints (or the sub-servos), CONTRACTS §8
  // per frame: nothing is allocated (the angle records are reused, the service loops reshape in place)
  const held = heldObject(k, grip.grip);
  const names = keys.map(s => s.toLowerCase()), a = {}, ang = {};
  const now = new Float64Array(6), last = new Float64Array(6).fill(NaN);
  k.on(d => {
    jointAngles(k, d, keys, names, a);
    const gap = Number.isFinite(d.phys?.gapMm) ? d.phys.gapMm : 50 * clamp((120 - a.grip) / 90, 0, 1);
    now[0] = (a.base - 90) * DEG; now[1] = a.shoulder * DEG; now[2] = (a.elbow - 180) * DEG;
    now[3] = six ? (a.wrist - 90) * DEG : 0; now[4] = six ? -(a.roll - 90) * DEG : 0; now[5] = gap;
    let moved = false;
    for (let i = 0; i < 6; i++) if (now[i] !== last[i]) { moved = true; last[i] = now[i]; }
    turret.rotation.y = now[0]; g1.rotation.x = now[1]; g2.rotation.x = now[2];
    if (six) { gW.rotation.x = now[3]; gR.rotation.z = now[4]; }
    grip.set(gap);
    ang.base = now[0]; ang.shoulder = now[1]; ang.elbow = now[2]; ang.wrist = now[3]; ang.roll = now[4];
    for (let i = 0; i < loopFns.length; i++) if (loopFns[i][1](ang[loopFns[i][0]])) moved = true;
    if (held(d.phys?.holding)) moved = true;
    return moved;
  });
  return k.build({ tip: grip.tip, grip: grip.grip, jaws: grip.jaws });
}

export const ARM_VIEWS = { arm_4dof: armView, arm_6dof: armView };
