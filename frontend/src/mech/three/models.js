// Mechanics Lab — 3D models of every part. World units are millimetres, the wall is the XY plane, +z comes out of it.
// A view is built once per part (and rebuilt when its shape changes); each frame `update(pose)` places it from the
// engine's pose: rotating parts turn their `spin` group, linear parts slide their `mover`. Fixed bits (bushings,
// guides, pawls, bearing blocks) live in `fixed`, in world coordinates.
import * as THREE from 'three';
import { PARTS, MOTORS, HAND, GENEVA_PIN, pulleyR, sprocketR, propsOf, dirOfRot } from '../engine/index.js';
import { FRAME, AXV } from './phase.js';
import { WALL_T } from './rest.js';
import {
  spurGeometry, hubGeometry, bevelGeometry, wormGeometry, screwGeometry, rackGeometry, pulleyGeometry, sprocketGeometry,
  camGeometry, armGeometry, genevaWheelGeometry, genevaLockGeometry, ratchetGeometry, ratchetRadius, latheZ, cylZ, boxG,
  rboxG, cached,
} from './geometry.js';

const TAU = Math.PI * 2;
export const PICK_LAYER = 1;           // invisible pick shapes live on their own layer: the camera never draws them

// ---------- shared materials ----------
const MC = new Map();
function mat(key, make) { let m = MC.get(key); if (!m) { m = make(); m.userData.shared = true; MC.set(key, m); } return m; }
const std = p => new THREE.MeshStandardMaterial(p);
export const M = {
  pom: () => mat('pom', () => std({ color: 0xe6e0d2, roughness: 0.42, metalness: 0 })),
  pomBlack: () => mat('pomBlack', () => std({ color: 0x2a2c31, roughness: 0.42, metalness: 0 })),
  brass: () => mat('brass', () => std({ color: 0xd6ad5e, roughness: 0.28, metalness: 1 })),
  steel: () => mat('steel', () => std({ color: 0xc9cdd3, roughness: 0.26, metalness: 1 })),
  dark: () => mat('dark', () => std({ color: 0x45494f, roughness: 0.42, metalness: 0.85 })),
  alu: () => mat('alu', () => std({ color: 0xd9dce0, roughness: 0.34, metalness: 1 })),
  blue: () => mat('blue', () => std({ color: 0x2f86e0, roughness: 0.32, metalness: 0.65 })),
  purple: () => mat('purple', () => std({ color: 0x8a63e6, roughness: 0.34, metalness: 0.6 })),
  orange: () => mat('orange', () => std({ color: 0xee8a2a, roughness: 0.34, metalness: 0.55 })),
  red: () => mat('red', () => std({ color: 0xd2392d, roughness: 0.36, metalness: 0.55 })),
  green: () => mat('green', () => std({ color: 0x2fa86a, roughness: 0.38, metalness: 0.5 })),
  acrylic: () => mat('acrylic', () => new THREE.MeshPhysicalMaterial({ color: 0xcdeaff, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.34, clearcoat: 1, clearcoatRoughness: 0.05, depthWrite: false, side: THREE.DoubleSide })),
  rubber: () => mat('rubber', () => std({ color: 0x1e1f23, roughness: 0.82, metalness: 0 })),
  belt: () => mat('belt', () => std({ color: 0x222327, roughness: 0.78, metalness: 0, side: THREE.DoubleSide })),
  rope: () => mat('rope', () => std({ color: 0xd9c89c, roughness: 0.92, metalness: 0 })),
  iron: () => mat('iron', () => std({ color: 0x34373d, roughness: 0.55, metalness: 0.7 })),
  yellow: () => mat('yellow', () => std({ color: 0xf3c21a, roughness: 0.5, metalness: 0 })),
  black: () => mat('black', () => std({ color: 0x1b1c20, roughness: 0.55, metalness: 0.1 })),
  wireRed: () => mat('wireRed', () => std({ color: 0xd52a1e, roughness: 0.5 })),
  wireBlack: () => mat('wireBlack', () => std({ color: 0x141416, roughness: 0.5 })),
  handle: () => mat('handle', () => std({ color: 0xc8352a, roughness: 0.3, metalness: 0.1 })),
  needle: () => mat('needle', () => std({ color: 0xff4d3a, roughness: 0.35, metalness: 0.1, emissive: 0x501008 })),
  proxy: () => mat('proxy', () => new THREE.MeshBasicMaterial({ visible: false })),
};

// orientation of a part's local frame: +z along the axle (x, y or z), local x/y as in phase.js
const BASIS = {};
export function axisQuat(axis) {
  if (!BASIS[axis]) {
    const [e1, e2] = FRAME[axis] || FRAME.z, a = AXV[axis] || AXV.z;
    BASIS[axis] = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...e1), new THREE.Vector3(...e2), new THREE.Vector3(...a)));
  }
  return BASIS[axis];
}
// orientation of a linear part: local x along u (in the wall plane), local z out of the wall
export function dirQuat(u) {
  const x = new THREE.Vector3(u[0], u[1], 0).normalize(), z = new THREE.Vector3(0, 0, 1), y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

// ---------- the view ----------
class View {
  constructor(part, ex) {
    this.part = part; this.q = propsOf(part); this.def = PARTS[part.type]; this.ex = ex;
    this.root = new THREE.Group(); this.root.name = `part:${part.id || 'ghost'}`;
    this.fixed = new THREE.Group(); this.root.add(this.fixed);   // world-space bits
    this.body = new THREE.Group(); this.root.add(this.body);     // moved to the pose
    this.spin = new THREE.Group(); this.body.add(this.spin);     // turned by the pose (rotating parts)
    this.base = 0; this.useRot = false; this.proxies = []; this.own = [];
  }
  mesh(geo, m, parent = this.spin, x = 0, y = 0, z = 0) {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true;
    parent.add(o);
    return o;
  }
  proxy(geo, parent = this.body, x = 0, y = 0, z = 0) {
    const o = new THREE.Mesh(geo, M.proxy());
    o.position.set(x, y, z); o.userData.pid = this.part.id; o.userData.proxy = true; o.layers.set(PICK_LAYER);
    parent.add(o); this.proxies.push(o);
    return o;
  }
  // a geometry owned by this view only (freed with it)
  owned(g) { this.own.push(g); return g; }
  dispose() { for (const g of this.own) g.dispose(); this.root.removeFromParent(); }
}

// ---------- rotating parts ----------
const ROT = {
  gear(v) {
    const { teeth: T, free } = v.q;
    v.mesh(spurGeometry(T), free ? M.pomBlack() : M.pom());
    if (T >= 20) v.mesh(hubGeometry(Math.min(6.5, T / 2 - 4.5), 7), free ? M.pomBlack() : M.pom());
    if (free) v.mesh(latheZ('bearing', [[2.05, -3.6], [3.6, -3.6], [3.6, 3.6], [2.05, 3.6]], 28), M.steel());
    v.proxy(cylZ(T / 2 + 1, 6.5, 20));
  },
  bevel(v) {
    const T = v.q.teeth, apex = v.ex.apex || -8;
    const g = new THREE.Group(); v.spin.add(g);
    if (apex < 0) g.rotation.x = Math.PI;                          // the teeth face the crossing point
    v.mesh(bevelGeometry(T, Math.abs(apex)), M.brass(), g);
    v.proxy(cylZ(T / 2 + 1, 8, 16));
  },
  worm(v) {
    v.mesh(wormGeometry(v.q.starts), M.steel());
    v.mesh(cylZ(3.2, 22, 20), M.steel());
    v.base = v.ex.psi0 || 0;
    v.proxy(cylZ(5.5, 17, 12));
  },
  ratchet(v) {
    v.mesh(ratchetGeometry(v.q.allow), M.dark());
    v.mesh(cylZ(4.5, 6, 20), M.dark());
    // spring pawl on a pin in the wall, riding on the teeth
    const side = v.q.allow === 'cw' ? 1 : -1;
    const pivot = new THREE.Group(); pivot.position.set(side * 11, 19, 1); v.body.add(pivot);
    const pawl = v.mesh(boxG(12, 2.6, 3), M.steel(), pivot, -side * 6, 0, 0);
    v.mesh(cylZ(1.6, 8, 12, -4), M.brass(), v.body, side * 11, 19, 0);
    v.pawl = { pivot, side, pawl };
    v.proxy(cylZ(14.5, 5, 16));
  },
  geneva_drive(v) {
    const n = v.q.slots;
    v.mesh(latheZ('gplate', [[2.05, -4], [20, -4], [20, -2], [2.05, -2]], 48), M.alu());
    v.mesh(genevaLockGeometry(n), M.alu(), v.spin, 0, 0, 1);
    v.mesh(cylZ(2.2, 6.5, 16, -2), M.steel(), v.spin, GENEVA_PIN, 0, 0);
    v.mesh(cylZ(4.8, 9, 20), M.alu());
    v.useRot = true;
    v.proxy(cylZ(20, 8, 20));
  },
  geneva_wheel(v) {
    v.mesh(genevaWheelGeometry(v.q.slots), M.pomBlack(), v.spin, 0, 0, 1);
    v.mesh(cylZ(4.5, 6, 20, -2), M.pomBlack());
    v.base = v.ex.off || 0;
    v.proxy(cylZ(PARTS.geneva_wheel.geo(v.q).ro, 5, 20, -1));
  },
  pulley(v) {
    v.mesh(pulleyGeometry(v.q.teeth), v.q.free ? M.dark() : M.alu());
    v.mesh(cylZ(1.1, 2.4, 8, -1.2), M.black(), v.spin, 0, pulleyR(v.q.teeth) + 1.8, 2.2);
    v.proxy(cylZ(pulleyR(v.q.teeth) + 2.5, 7, 20));
  },
  sprocket(v) {
    v.mesh(sprocketGeometry(v.q.teeth), v.q.free ? M.brass() : M.dark());
    v.mesh(latheZ('sphub', [[2.05, -4], [5.5, -4], [5.5, 4], [2.05, 4]], 24), M.dark());
    v.proxy(cylZ(sprocketR(v.q.teeth) + 3, 7, 20));
  },
  cam(v) {
    v.mesh(camGeometry(v.q.profile, v.q.lift), M.orange());
    v.mesh(cylZ(4.6, 8, 20), M.orange());
    v.useRot = true;
    v.proxy(cylZ(16 + v.q.lift, 7, 24));
  },
  crankarm(v) {
    pinArm(v, v.q.r, 0, M.blue());
    v.proxy(cylZ(5.5, 7, 12)); v.proxy(boxG(v.q.r + 4, 8, 7), v.spin, v.q.r / 2, 0, 0);
  },
  arm(v) {
    pinArm(v, v.q.r, 6, M.purple());
    v.proxy(cylZ(6, 7, 12)); v.proxy(boxG(v.q.r + 12, 9, 7), v.spin, v.q.r / 2 - 3, 0, 0);
  },
  door(v) {
    const { width, pin } = v.q;
    v.mesh(cylZ(4.2, 11, 20, -3.5), M.alu());                                       // hinge knuckle
    v.mesh(armGeometry(pin, 0, 3), M.alu(), v.spin, 0, 0, -1.75);                    // pin arm behind the panel
    v.mesh(cylZ(1.5, 8, 12, -3.2), M.steel(), v.spin, pin, 0, 0);
    const panel = cached(`door:${width}`, () => new THREE.BoxGeometry(width - 3, 40, 3).translate(width / 2 + 1.5, 0, 5.5));
    const p = v.mesh(panel, M.acrylic()); p.castShadow = false; p.renderOrder = 2;
    v.mesh(rboxG(14, 10, 2, 1), M.alu(), v.spin, pin, 0, 3.4);                      // pin bracket on the panel
    v.useRot = true;
    v.proxy(cylZ(5, 11, 12)); v.proxy(boxG(width, 40, 5), v.spin, width / 2, 0, 4.5);
  },
  drum(v) {
    const r = v.q.d / 2, ro = r + 3;
    v.mesh(latheZ(`drum:${r}`, [[2.05, -5], [ro, -5], [ro, -3.8], [r, -3.8], [r, 3.8], [ro, 3.8], [ro, 5], [2.05, 5]], 40), M.pomBlack());
    const coil = cached(`coil:${r}`, () => new THREE.TorusGeometry(r + 0.7, 0.7, 6, 32));
    for (let k = 0; k < 5; k++) v.mesh(coil, M.rope(), v.spin, 0, 0, -2.8 + k * 1.4);
    v.proxy(cylZ(ro, 10, 20));
  },
  dial(v) {
    const needle = cached('needle', () => {
      const s = new THREE.Shape();
      s.moveTo(-4, -1.4); s.lineTo(0, -1.1); s.lineTo(12, -0.25); s.lineTo(12.6, 0); s.lineTo(12, 0.25); s.lineTo(0, 1.1); s.lineTo(-4, 1.4); s.closePath();
      return new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false }).translate(0, 0, 1);
    });
    v.mesh(needle, M.needle());
    v.mesh(cylZ(2.8, 4, 20, -1), M.alu());
    v.useRot = true;
    v.proxy(cylZ(12.5, 4, 12));
  },
  handcrank(v) {
    pinArm(v, HAND.arm, 0, M.steel(), false);
    v.mesh(cylZ(1.6, 4, 12, -1), M.steel(), v.spin, HAND.arm, 0, 0);
    v.mesh(latheZ('grip', [[0, 2], [3, 2.2], [3.6, 6], [3.3, 14], [3.8, 19], [2.6, 21], [0, 21.2]], 24), M.handle(), v.spin, HAND.arm, 0, 0);
    v.useRot = true;
    v.proxy(cylZ(6, 7, 12)); v.proxy(boxG(HAND.arm + 6, 9, 7), v.spin, HAND.arm / 2, 0, 0); v.proxy(cylZ(4.5, 20, 10, 2), v.spin, HAND.arm, 0, 0);
  },
  leadscrew(v) {
    v.mesh(screwGeometry(v.q.lead, v.q.len), M.steel());
    v.mesh(latheZ('coupler', [[2, -2], [5.5, -2], [5.5, 5], [2, 5]], 24), M.alu());
    v.proxy(cylZ(4.5, v.q.len, 12, 0));
  },
};
// an arm from the axle to a pin (crank arms, levers, the hand crank): behind the rod plane, pin reaching forward
function pinArm(v, r, back, m, pin = true) {
  v.mesh(armGeometry(r, back, 3), m, v.spin, 0, 0, -1.75);
  v.mesh(cylZ(5, 7, 20, -3.5), m);
  if (pin) v.mesh(cylZ(1.5, 8, 12, -3.2), M.steel(), v.spin, r, 0, 0);
  v.useRot = true;
}

// ---------- linear parts (local x = direction of travel) ----------
const LIN = {
  rack(v) {
    const len = v.q.len, s0 = v.ex.s0 ?? 0;
    const g = new THREE.Group(); v.body.add(g);
    if ((v.ex.side ?? 1) < 0) g.rotation.x = Math.PI;              // teeth toward the pinion
    v.mesh(v.owned(rackGeometry(len, s0).clone()), M.pom(), g);
    // two guide shoes fixed to the wall at the rack's starting place
    for (const s of [len * 0.2, len * 0.8]) v.mesh(rboxG(8, 3, 9, 0.8), M.dark(), v.fixed, s, (v.ex.side ?? 1) < 0 ? 8.5 : -8.5, -1);
    v.proxy(boxG(len, 9, 7), v.body, len / 2, 0, 0);
  },
  slider(v) {
    const t = v.q.travel;
    for (const y of [-4.5, 4.5]) v.mesh(cached(`rail:${t}`, () => new THREE.CylinderGeometry(1.5, 1.5, t + 20, 12).rotateZ(Math.PI / 2).translate(t / 2, 0, 0)), M.steel(), v.fixed, 0, y, -3);
    for (const s of [-10, t + 10]) v.mesh(rboxG(4, 16, 9, 0.8), M.dark(), v.fixed, s, 0, -3.5);
    v.mesh(rboxG(16, 13, 6.4, 1.6), M.alu(), v.body, 0, 0, -2.8);
    v.mesh(cylZ(1.6, 7.6, 12, -1), M.steel(), v.body);
    v.proxy(boxG(17, 14, 8), v.body, 0, 0, -2);
  },
  follower(v) {
    const t = v.q.travel, L = t + 24;                               // the push rod always passes through its guide
    v.mesh(cached(`frod:${L}`, () => new THREE.CylinderGeometry(1.8, 1.8, L, 16).rotateZ(Math.PI / 2).translate(L / 2, 0, 0)), M.steel(), v.body);
    v.mesh(cached('ftip', () => new THREE.SphereGeometry(1.8, 16, 8, 0, TAU, 0, Math.PI / 2).rotateZ(Math.PI / 2)), M.steel(), v.body);
    v.mesh(cached('fcollar', () => new THREE.CylinderGeometry(3.6, 3.6, 2, 18).rotateZ(Math.PI / 2)), M.brass(), v.body, 6, 0, 0);
    // guide bushing fixed to the wall and the spring between it and the collar
    v.mesh(rboxG(5, 14, 12, 1), M.dark(), v.fixed, t + 10, 0, -2);
    v.spring = v.mesh(springGeometry(), M.steel(), v.fixed, 6, 0, 0);
    v.springTop = t + 10 - 2.5;
    v.proxy(boxG(L, 7, 7), v.body, L / 2, 0, 0);
  },
  nut(v) {
    const load = v.q.load || 0;
    v.mesh(cached('nutbody', () => new THREE.CylinderGeometry(5.5, 5.5, 14, 24).rotateZ(Math.PI / 2)), M.brass(), v.body);
    v.mesh(cached('nutflange', () => new THREE.CylinderGeometry(11, 11, 3, 28).rotateZ(Math.PI / 2)), M.brass(), v.body, -5.5, 0, 0);
    v.mesh(rboxG(20, 60, 6, 2), M.red(), v.body, 0, 0, 8);
    if (load > 0) {
      const side = Math.cbrt(load / 7850) * 1000;                  // a steel block of that mass, mm
      v.mesh(rboxG(side, side, side, 1.2), M.iron(), v.body, 0, 0, 11 + side / 2);
    }
    v.proxy(boxG(20, 60, 14), v.body, 0, 0, 4);
  },
  weight(v) {
    const h = PARTS.weight.geo(v.q).h, r = h / 2;
    // A weight wider than its rope is far from the wall rests against the wall: the body sits forward so its back
    // touches the wall face, the eye stays on the rope's line (still on the weight's top).
    const dz = Math.max(0, r + 0.5 - (v.ex.home?.[2] ?? r));
    const body = v.mesh(latheZ(`wt:${h.toFixed(1)}`, [[0, -r], [r - 1.5, -r], [r, -r + 1.5], [r, r - 1.5], [r - 1.5, r], [3, r], [0, r]], 40), M.iron(), v.body, 0, 0, dz);
    body.rotation.x = -Math.PI / 2;                                 // lathe axis → up
    v.mesh(cached('eye', () => new THREE.TorusGeometry(2.4, 0.8, 8, 20)), M.steel(), v.body, 0, r + 2.6, 0);
    v.proxy(boxG(h, h + 6, h), v.body, 0, 3, dz);
  },
};
// a compression spring of unit length along +x (scaled each frame)
function springGeometry() {
  return cached('spring', () => {
    const pts = [];
    for (let k = 0; k <= 160; k++) { const t = k / 160, a = t * TAU * 8; pts.push(new THREE.Vector3(t, 3.2 * Math.cos(a), 3.2 * Math.sin(a))); }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 320, 0.45, 6, false);
  });
}

// ---------- axles and motors ----------
function axleView(v) {
  const ax = v.ex.axis || 'z', len = v.ex.len;
  v.mesh(cylZ(2, len, 16, 0), M.steel());
  v.mesh(cached(`flat:${len}`, () => new THREE.BoxGeometry(0.6, 1.4, len - 1).translate(1.75, 0, len / 2)), M.dark());   // the D-flat shows it turning
  const p0 = v.ex.p0 || [0, 0, 0];
  if (ax === 'z') {
    v.mesh(latheZ('bush', [[2.05, 0], [5, 0], [5, 1.2], [3.4, 1.6], [3.4, 3], [2.05, 3]], 28), M.brass(), v.body);
    if (p0[2] > 0.5) v.mesh(latheZ(`post:${p0[2]}`, [[2.05, -p0[2]], [3.6, -p0[2]], [3.6, 0], [2.05, 0]], 20), M.alu(), v.body);   // stand-off to the wall
    v.mesh(latheZ('collar', [[2, -2.6], [3.8, -2.6], [3.8, 0], [2, 0]], 24), M.steel(), v.spin, 0, 0, len - 0.4);
  } else {
    // pillow blocks fixed to the wall near both ends, clear of the parts on the axle (rest.js bearingSpots)
    const z = p0[2], a = AXV[ax];
    for (const s of v.ex.blocks || [4, len - 4]) {
      const g = new THREE.Group(); g.position.set(p0[0] + a[0] * s, p0[1] + a[1] * s, z); v.fixed.add(g);
      v.mesh(rboxG(ax === 'x' ? 6 : 12, ax === 'x' ? 12 : 6, z + 3, 1.2), M.dark(), g, 0, 0, -(z + 3) / 2 + 3);
      v.mesh(cached(`pillow:${ax}`, () => { const c = new THREE.CylinderGeometry(4.6, 4.6, 6.4, 20); return ax === 'x' ? c.rotateZ(Math.PI / 2) : c; }), M.brass(), g);
    }
  }
  v.proxy(cylZ(3, len, 8, 0));
}

// gear motors: shaft along local +z from z = 0, the body behind (local −z)
function motorView(v) {
  const model = v.q.model, m = MOTORS[model];
  const g = v.body;
  if (model === 'TT 1:48') {
    v.mesh(rboxG(37, 22.5, 18.8, 2), M.yellow(), g, 11, 0, -9.4);
    const can = v.mesh(latheZ('ttcan', [[0, 0], [10, 0], [10, 24], [9, 26], [0, 26]], 28), M.steel(), g, -7.5, 0, -9.4);
    can.rotation.y = -Math.PI / 2;                                 // the motor can sticks out sideways, along −x
    v.mesh(rboxG(4, 16, 13, 1), M.black(), g, -33.5, 0, -9.4);
    wires(v, g, [-35.5, 4, -9.4], [-35.5, -4, -9.4], [-1, 0, 0]);
  } else if (model === 'N20 1:100') {
    v.mesh(rboxG(12, 10, 9.5, 0.8), M.steel(), g, 0, 0, -4.75);
    v.mesh(cached('n20can', () => { const s = new THREE.Shape(); s.absarc(0, 0, 6, -0.98, 0.98, false); s.absarc(0, 0, 6, Math.PI - 0.98, Math.PI + 0.98, false); s.closePath(); return new THREE.ExtrudeGeometry(s, { depth: 15, bevelEnabled: false }).translate(0, 0, -24.5); }), M.alu(), g);
    v.mesh(rboxG(12, 10, 2, 0.5), M.black(), g, 0, 0, -25.5);
    wires(v, g, [2.5, 0, -27], [-2.5, 0, -27], [0, 0, -1]);
  } else if (model === '37 mm 1:30') {
    v.mesh(latheZ('m37', [[0, 0], [17.5, 0], [18.5, -1.5], [18.5, -22], [17.5, -23], [17.5, -68], [15, -70], [0, -70]], 40), M.steel(), g);
    v.mesh(latheZ('m37band', [[18.6, -23.5], [18.8, -23.5], [18.8, -30], [18.6, -30]], 40), M.black(), g);
    wires(v, g, [5, 0, -70], [-5, 0, -70], [0, 0, -1]);
  } else {                                                          // NEMA 17
    v.mesh(rboxG(42, 42, 9, 3), M.black(), g, 0, 0, -4.5);
    v.mesh(rboxG(41.6, 41.6, 22, 3), M.dark(), g, 0, 0, -20);
    v.mesh(rboxG(42, 42, 9, 3), M.black(), g, 0, 0, -35.5);
    v.mesh(cylZ(11, 2, 32, -0.5), M.black(), g);
    v.mesh(rboxG(16, 7, 10, 1), M.pom(), g, 0, 23, -34);
  }
  // round mounting plate showing where it is (in front of the wall when the motor is behind it)
  const tint = { 'TT 1:48': M.yellow(), 'N20 1:100': M.steel(), '37 mm 1:30': M.dark(), 'NEMA 17': M.black() }[model] || M.dark();
  if (v.ex.behind) {
    // the shaft comes through the wall; a ring and three screw heads on the front show where the motor is
    v.mesh(cylZ(2, WALL_T + 0.5, 12, 0), M.steel());
    v.mesh(latheZ('mplate', [[2.4, 0], [9, 0], [9.6, 0.6], [9.6, 1.2], [2.4, 1.2]], 32), tint, g, 0, 0, WALL_T);
    for (let k = 0; k < 3; k++) { const a = (k * TAU) / 3 + 0.5; v.mesh(cylZ(1.1, 0.6, 10, 0), M.steel(), g, 6.8 * Math.cos(a), 6.8 * Math.sin(a), WALL_T + 1.2); }
    v.proxy(cylZ(9.6, 2.4, 16, WALL_T), g);                         // clickable from the front
  } else v.mesh(latheZ('coupling', [[2, 0], [5, 0], [5, 7], [2, 7]], 24), M.alu());
  // the box a click picks it by: the TT's can sticks out sideways, so its box lies across the shaft, not along it
  if (model === 'TT 1:48') v.proxy(boxG(65, 22.5, 20), g, -3, 0, -9.4);
  else v.proxy(boxG(m?.size[1] ?? 30, m?.size[2] ?? 30, Math.min(70, m?.size[0] ?? 40)), g, 0, 0, -(Math.min(70, m?.size[0] ?? 40)) / 2);
  v.useRot = false;
}
function wires(v, g, a, b, dir) {
  for (const [p, m] of [[a, M.wireRed()], [b, M.wireBlack()]]) {
    const pts = [new THREE.Vector3(...p), new THREE.Vector3(p[0] + dir[0] * 8, p[1] + dir[1] * 8 + 2, p[2] + dir[2] * 8), new THREE.Vector3(p[0] + dir[0] * 18, p[1] + dir[1] * 18 + 10, p[2] + dir[2] * 18)];
    v.mesh(v.owned(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.7, 6, false)), m, g);
  }
}

const FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);

// ---------- factory ----------
// part: design part; ex: extras the scene works out from the simulation —
//   axis ('x'|'y'|'z'), off / psi0 (tooth phase), apex (bevel), s0 + side (rack), len + p0 (axles),
//   origin + axis + flip + behind (motors), u + home (linear parts) — see rest.js viewExtras()
export function createView(part, ex = {}) {
  const v = new View(part, ex);
  if (part.type === 'axle') axleView(v);
  else if (part.type === 'motor') motorView(v);
  else if (LIN[part.type]) LIN[part.type](v);
  else if (ROT[part.type]) { ROT[part.type](v); if (part.type === 'gear' || part.type === 'bevel') v.base = ex.off || 0; }
  v.kind = part.type === 'axle' ? 'axle' : part.type === 'motor' ? 'motor' : LIN[part.type] ? 'lin' : 'rot';
  // orientation
  if (v.kind === 'lin') {
    if (part.type !== 'weight') {                                   // weights hang square, whatever their rot
      const q = dirQuat(ex.u || dirOfRot(part.rot || 0));
      v.body.quaternion.copy(q); v.fixed.quaternion.copy(q); v.fixed.position.set(...(ex.home || [0, 0, 0]));
    }
  } else if (v.kind === 'motor') {
    v.body.quaternion.copy(axisQuat(ex.axis || 'z'));
    if (ex.flip) v.body.quaternion.multiply(FLIP);                // shaft pointing along −axis
    if (ex.origin) v.body.position.set(...ex.origin);
  }
  else v.body.quaternion.copy(axisQuat(ex.axis || 'z'));
  v.root.traverse(o => { if (o.isMesh && !o.userData.proxy) o.userData.pid = part.id; });
  return v;
}

// place a view from the engine's pose
export function applyPose(v, pose) {
  if (!pose) return;
  if (v.kind === 'lin') {
    v.body.position.set(...pose.pos);
    if (v.spring) { const x = pose.x || 0, L = Math.max(1, v.springTop - (x + 6)); v.spring.position.x = x + 6; v.spring.scale.set(L, 1, 1); }
    return;
  }
  if (v.kind === 'axle') { v.body.position.set(...pose.p0); v.spin.rotation.z = pose.angle; return; }
  if (v.kind === 'motor') { v.spin.rotation.z = (v.ex.flip ? -1 : 1) * (pose.spin || 0); return; }
  v.body.position.set(...pose.pos);
  v.spin.rotation.z = v.base + (v.useRot ? pose.angle : pose.spin ?? 0);
  if (v.pawl) {
    // the pawl's tip rides on the tooth under it (at the top of the wheel)
    const { pivot, side } = v.pawl, a = Math.PI / 2 - (pose.spin || 0);
    const rho = ratchetRadius(v.q.allow, a) + 0.3;
    pivot.rotation.z = Math.atan2(rho - 19, -side * 11) - (side > 0 ? Math.PI : 0);
  }
}
