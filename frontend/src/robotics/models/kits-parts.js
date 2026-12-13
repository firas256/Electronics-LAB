// Robotics Lab — small modules built into the robot kits (drawn here so a kit is one self-contained view):
// HC-SR04 sonar, TCRT5000 line sensor, GY-521 (MPU6050) board, lever micro switch,
// ball caster, laser and camera payloads. Each builder takes (kit, parent, matrix) and returns useful points.
import * as THREE from 'three';
import { MAT, G, T, mul, pt, setFrom, rbox, box, cyl, cylZ, sphere, lathe, planeUp, planeZ, texMat, txt, screw, standoff } from './kits-common.js';
import { SOLDER } from './materials.js';


// HC-SR04: PCB standing in the local XY plane (45 × 20, centred), transducers facing −Z with their fronts at
// z = −12.8, header on the back at the bottom edge pointing +Z. Returns the header pin tips from −X to +X,
// which on the real board (VCC TRIG ECHO GND read from the front) are GND, ECHO, TRIG, VCC.
const sonarFace = () => texMat('hcsr04', 360, 160, (c, w, h) => {
  c.fillStyle = SOLDER.blue; c.fillRect(0, 0, w, h);
  txt(c, 'HC-SR04', w / 2, h * 0.14, 20, '#f2f2ea', { weight: 700 });
  txt(c, 'T', w * 0.21, h * 0.92, 18, '#f2f2ea', { weight: 700 });
  txt(c, 'R', w * 0.79, h * 0.92, 18, '#f2f2ea', { weight: 700 });
}, { pcb: true });
export function sonar(k, parent, m) {
  const seg = k.seg(32);
  k.add(parent, rbox(45, 20, 1.6, 0.3), MAT.pcb('blue'), mul(m, T(0, -10, 0)));
  const face = sonarFace();
  if (face) k.add(parent, planeZ(44.6, 19.6), face, mul(m, T(0, 0, -0.82, 0, Math.PI)));
  for (const x of [-13, 13]) {
    k.add(parent, G(`sonarcan:${seg}`, () => lathe([[0, 0], [8, 0], [8, 11.4], [7.4, 12], [0, 12]], seg).rotateX(-Math.PI / 2)), MAT.metal(0xd5d7da, 0.42), mul(m, T(x, 0, -0.8)));
    k.add(parent, cylZ(6.8, 0.2, seg), MAT.plastic(0x2a2b2f, 0.85), mul(m, T(x, 0, -12.85)));
  }
  k.add(parent, rbox(10, 4, 3.6, 1.8), MAT.metal(0xd5d7da, 0.25), mul(m, T(0, 5.2, -2.6)));        // crystal
  for (const x of [-9, 0, 9]) k.add(parent, box(5, 4, 1.4), MAT.black(), mul(m, T(x, -1, 1.5)));   // driver chips on the back
  const tips = [];
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 2.54;
    k.add(parent, box(0.64, 0.64, 9), MAT.gold(), mul(m, T(x, -8.6, 5.2)));
    tips.push(pt(m, x, -8.6, 9.6));
  }
  k.add(parent, rbox(10.16, 2.5, 2.54, 0.2), MAT.black(), mul(m, T(0, -9.85, 2.1, Math.PI / 2)));
  return { tips };
}

// TCRT5000 module lying flat, sensor facing down at the local origin (the point that reads the floor), board
// running back toward +Z; right-angle header (VCC GND DO AO, −X → +X) pointing +Z off the back edge.
// Returns the header pin tips.
export function lineSensor(k, parent, m) {
  const t = 1.6, yb = 7 + t;
  k.add(parent, rbox(14, t, 32, 0.3), MAT.pcb('blue'), mul(m, T(0, 7, 13)));
  k.add(parent, rbox(10.2, 7, 5.8, 0.4), MAT.plastic(0x121315, 0.4), m);
  for (const x of [-2.6, 2.6]) k.add(parent, cyl(1.5, 0.4, 14), MAT.plastic(x < 0 ? 0x1c2f6a : 0x101010, 0.15), mul(m, T(x, -0.15, 0)));
  k.add(parent, rbox(6.6, 4.6, 6.6, 0.4), MAT.plastic(0x2a5bd7, 0.45), mul(m, T(-1.5, yb, 9)));      // trimmer
  k.add(parent, cyl(1.6, 0.5, 12), MAT.white(), mul(m, T(-1.5, yb + 4.7, 9)));
  k.add(parent, box(4.9, 1.5, 3.9), MAT.black(), mul(m, T(3.4, yb + 0.75, 17)));                     // LM393
  for (const z of [6, 9]) k.add(parent, box(1.6, 0.6, 0.8), MAT.plastic(z < 8 ? 0xd23a2a : 0x2fbf4a, 0.3), mul(m, T(4.6, yb + 0.3, z)));
  k.add(parent, rbox(10.16, 2.54, 2.5, 0.2), MAT.black(), mul(m, T(0, yb, 26.5)));
  const tips = [];
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 2.54;
    k.add(parent, box(0.64, 0.64, 8), MAT.gold(), mul(m, T(x, yb + 1.27, 30)));
    k.add(parent, box(0.64, 2.6, 0.64), MAT.gold(), mul(m, T(x, yb, 26.5)));
    tips.push(pt(m, x, yb + 1.27, 34));
  }
  return { tips };
}

// GY-521 board lying flat (21 × 16), header along the +Z edge (VCC GND SCL SDA XDA XCL AD0 INT).
const imuFace = () => texMat('gy521', 252, 192, (c, w, h) => {
  c.fillStyle = SOLDER.blue; c.fillRect(0, 0, w, h);
  txt(c, 'GY-521', w * 0.3, h * 0.16, 22, '#f2f2ea', { weight: 700 });
  c.strokeStyle = '#f2f2ea'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(w * 0.72, h * 0.6); c.lineTo(w * 0.92, h * 0.6); c.moveTo(w * 0.72, h * 0.6); c.lineTo(w * 0.72, h * 0.25); c.stroke();
  txt(c, 'X', w * 0.95, h * 0.6, 16, '#f2f2ea', { weight: 700 }); txt(c, 'Y', w * 0.72, h * 0.18, 16, '#f2f2ea', { weight: 700 });
}, { pcb: true });
export function imuBoard(k, parent, m) {
  const t = 1.6;
  k.add(parent, rbox(21, t, 16, 0.3), MAT.pcb('blue'), m);
  const face = imuFace();
  if (face) k.add(parent, planeUp(20.6, 15.6), face, mul(m, T(0, t + 0.02, 0)));
  k.add(parent, box(4, 0.9, 4), MAT.black(), mul(m, T(0, t + 0.45, -1.5)));
  k.add(parent, box(3, 1.1, 1.6), MAT.black(), mul(m, T(-6.5, t + 0.55, -3.5)));
  for (const x of [-8.5, 8.5]) k.add(parent, cyl(1.5, 0.06, 14), MAT.hole(), mul(m, T(x, t + 0.03, -5.5)));
  k.add(parent, rbox(20.32, 2.5, 2.54, 0.2), MAT.black(), mul(m, T(0, t, 6.4)));
  for (let i = 0; i < 8; i++) k.add(parent, box(0.64, 9.1, 0.64), MAT.gold(), mul(m, T((i - 3.5) * 2.54, t + 3.95, 6.4)));
}

// Lever micro switch (20 × 10 × 6.4) standing on the local XZ plane, lever pivot at the +X top corner, roller
// toward −X; solder tabs (NO, NC, COM from −X) under the body. Returns the lever group (rotation.z = −θ lifts the
// roller: open θ ≈ 0.22 rad, pressed ≈ 0.03) and the tab ends.
export function microSwitch(k, parent, m, color = 0x1d1f23) {
  k.add(parent, rbox(20, 10, 6.4, 0.5), MAT.plastic(color, 0.45), m);
  for (const x of [-5.5, 5.5]) k.add(parent, cylZ(1.25, 6.5, 12), MAT.hole(), mul(m, T(x, 5, 0)));
  k.add(parent, box(1.4, 1.2, 1.6), MAT.plastic(0xd23a2a, 0.4), mul(m, T(3, 10.4, 0)));       // plunger
  const tabs = [-8, 0, 8].map(x => {
    k.add(parent, box(0.5, 3.6, 3.2), MAT.tin(), mul(m, T(x, -1.6, 0)));
    return pt(m, x, -3, 0);
  });
  const piv = setFrom(new THREE.Group(), mul(m, T(9, 10.5, 0)));
  parent.add(piv);
  const lever = new THREE.Group();
  piv.add(lever);
  k.add(lever, box(19, 0.4, 4), MAT.steel(), T(-9.5, 0, 0));
  k.add(lever, cylZ(1.8, 3, 14), MAT.plastic(0xefeee8, 0.5), T(-18.4, 1.8, 0));
  return { lever, tabs: { NO: tabs[0], NC: tabs[1], COM: tabs[2] } };
}

// Ball caster hanging under a plate: plate underside at local y = h, ball touching y = 0.
export function caster(k, parent, m, h) {
  const r = 7.5;
  k.add(parent, sphere(r, k.seg(20)), MAT.chrome(), mul(m, T(0, r, 0)));
  k.add(parent, G('casterCup', () => lathe([[6, 0], [9.5, 0.8], [10.5, 3], [10.5, 6], [0, 6]], 28)), MAT.black(), mul(m, T(0, r + 1.5, 0)));
  const top = r + 7.5;
  k.add(parent, rbox(30, 2, 14, 0.4), MAT.black(), mul(m, T(0, top, 0)));
  for (const x of [-11, 11]) {
    if (h - top - 2 > 0.5) standoff(k, parent, mul(m, T(x, top + 2, 0)), h - top - 2);
    screw(k, parent, mul(m, T(x, top, 0, Math.PI)), 3);
  }
}

// KY-008 style laser: small PCB with a brass laser head pointing −Z (origin at the head's front centre).
export function laserHead(k, parent, m) {
  k.add(parent, rbox(15, 1.6, 18.5, 0.3), MAT.pcb('black'), mul(m, T(0, -4.6, 9)));
  k.add(parent, cylZ(3, 12, k.seg(20)), MAT.brass(), mul(m, T(0, 0, 6)));
  k.add(parent, cylZ(1.4, 0.3, 14), MAT.plastic(0x3a1010, 0.2), mul(m, T(0, 0, -0.1)));
}
// Small camera board: square PCB in the XY plane with a lens barrel facing −Z (origin at the lens front).
export function cameraHead(k, parent, m) {
  k.add(parent, rbox(24, 24, 1.6, 0.3), MAT.pcb('black'), mul(m, T(0, -12, 9)));
  k.add(parent, rbox(9, 9, 4, 0.6), MAT.black(), mul(m, T(0, -4.5, 6.2)));
  k.add(parent, cylZ(4, 6, k.seg(24)), MAT.black(), mul(m, T(0, 0, 3)));
  k.add(parent, cylZ(2.6, 0.3, k.seg(20)), MAT.clear(0x3050a0, 0.85, 0.02), mul(m, T(0, 0, -0.1)));
}
