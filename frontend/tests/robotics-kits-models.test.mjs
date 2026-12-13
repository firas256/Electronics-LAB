// R-models-kits tests: 3D views of the actuators and robot kits (models/kits.js) built in plain Node (no DOM, no
// canvas: textures are skipped). Checks that every actuator and kit has a view with every manifest pin on the right
// side in header order, that the arm's rendered joint chain lands on the CONTRACTS §8 forward kinematics (computed
// here straight from the contract formulas), that the jaws open per the §8 gap formula, that moving parts follow
// dev.phys where the physics puts them (wheel track, axle heights from phys/*.js), and that dispose() is safe.
// Usage: node tests/robotics-kits-models.test.mjs   (exits 0 when everything passes)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MODULES, MODULE, defaultProps } from '../src/robotics/manifest.js';
import { KIT_VIEWS } from '../src/robotics/models/kits.js';
import { carGeometry } from '../src/robotics/phys/car.js';
import { balanceGeometry } from '../src/robotics/phys/balance.js';

assert.equal(typeof document, 'undefined', 'these tests run without a DOM');

const TYPES = MODULES.filter(m => m.actuator || m.kit).map(m => m.type);
const DEG = Math.PI / 180;
const device = (type, props = {}, phys = {}) => ({ id: 'K1', type, props: { ...defaultProps(type), ...props }, phys, state: {}, env: {} });
const worldPos = (obj, local = [0, 0, 0]) => { obj.updateWorldMatrix(true, false); return new THREE.Vector3(...local).applyMatrix4(obj.matrixWorld); };
const meshes = root => { const out = []; root.traverse(o => o.isMesh && out.push(o)); return out; };
// Static parts in plain opaque materials share one PlainMaterial mesh per group, each part's colour, roughness and
// metalness riding on its vertices (materials.js). For checks that find parts by their material, such a mesh is split
// back into one stand-in per original material: same parent and transform, a MeshStandardMaterial with its values.
function parts(root) {
  const out = [];
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry, C = g.attributes.color, RM = g.attributes.plainRM;
    if (!RM) { out.push(o); return; }
    const P = g.attributes.position, N = g.attributes.normal, by = new Map();
    for (let t = 0; t < P.count; t += 3) {
      const key = [C.getX(t), C.getY(t), C.getZ(t), RM.getX(t), RM.getY(t)].join();
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(t);
    }
    for (const [key, tris] of by) {
      const [r, gr, b, rough, metal] = key.split(',').map(Number);
      const pos = new Float32Array(tris.length * 9), nor = new Float32Array(tris.length * 9);
      tris.forEach((t, i) => { pos.set(P.array.subarray(t * 3, t * 3 + 9), i * 9); nor.set(N.array.subarray(t * 3, t * 3 + 9), i * 9); });
      const sub = new THREE.BufferGeometry();
      sub.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sub.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      const f32 = x => Math.round(x * 1e6) / 1e6;                    // stored as 32-bit floats
      const m = new THREE.Mesh(sub, new THREE.MeshStandardMaterial({ roughness: f32(rough), metalness: f32(metal) }));
      m.material.color.setRGB(r, gr, b);
      m.matrixAutoUpdate = false; m.matrix.copy(o.matrix); m.matrixWorld.copy(o.matrixWorld); m.parent = o.parent; m.visible = o.visible;
      out.push(m);
    }
  });
  return out;
}
const v3 = a => new THREE.Vector3(...a);

// ---------- CONTRACTS §8 arm kinematics, written out from the contract text ----------
// ψ = base − 90 about +Y (+ = left, ψ = 0 reaches along −Z); shoulder pivot at (0, h0, 0); α = shoulder (from
// horizontal-forward); φ2 = α + elbow − 180; 4dof tip = S + l1·dir(α) + (l2 + l3)·dir(φ2);
// 6dof φ3 = φ2 + wrist − 90, tip = S + l1·dir(α) + l2·dir(φ2) + l3·dir(φ3). Jaw gap = 50·clamp((120 − grip)/90, 0, 1).
function contractFK(type, P, j) {
  const psi = (j.base - 90) * DEG, a = j.shoulder * DEG, p2 = a + (j.elbow - 180) * DEG;
  const six = type === 'arm_6dof', p3 = six ? p2 + (j.wrist - 90) * DEG : p2;
  const fwd = v3([-Math.sin(psi), 0, -Math.cos(psi)]);
  const dir = e => fwd.clone().multiplyScalar(Math.cos(e)).add(v3([0, Math.sin(e), 0]));
  const tip = v3([0, P.h0, 0]).addScaledVector(dir(a), P.l1);
  if (six) tip.addScaledVector(dir(p2), P.l2).addScaledVector(dir(p3), P.l3);
  else tip.addScaledVector(dir(p2), P.l2 + P.l3);
  return { tip, axis: dir(six ? p3 : p2) };
}
const contractGap = grip => 50 * Math.min(1, Math.max(0, (120 - grip) / 90));

test('every actuator and kit type has a view with every manifest pin', () => {
  assert.ok(TYPES.length >= 20, 'manifest lists the actuators and kits');
  for (const type of TYPES) {
    for (const quality of ['high', 'low']) {
      const view = KIT_VIEWS[type]?.(device(type), { quality });
      assert.ok(view, `${type}: no view`);
      assert.ok(view.root?.isObject3D, `${type}: root is an Object3D`);
      assert.equal(view.root.userData.type, type, `${type}: root is tagged with its type`);
      assert.equal(view.root.userData.devId, 'K1', `${type}: root is tagged with the device id`);
      assert.ok(parts(view.root).length > 3, `${type}: has meshes`);
      for (const { id } of MODULE[type].pins) {
        const p = view.pins[id], n = view.pinNormals?.[id];
        assert.ok(p?.isVector3, `${type}: pin ${id} has a position`);
        assert.ok([p.x, p.y, p.z].every(Number.isFinite), `${type}: pin ${id} is finite`);
        assert.ok(n && Math.abs(n.length() - 1) < 1e-6, `${type}: pin ${id} has a unit normal`);
      }
      const box = new THREE.Box3().setFromObject(view.root);
      assert.ok([box.min.x, box.min.y, box.max.y].every(Number.isFinite), `${type}: finite geometry`);
      assert.ok(box.min.y > -0.6, `${type}: nothing below the floor (min y ${box.min.y.toFixed(2)})`);
      assert.equal(typeof view.update(device(type), 0.016), 'boolean', `${type}: update() returns whether it moved`);
      view.dispose();
    }
  }
});

// A zero-length normal lights to NaN in the shader and the bloom pass smears it into a white blob (servo horns with
// small holes used to leave zero-area triangles in their bevelled extrusion).
test('kit and actuator views have no zero-length vertex normals', () => {
  for (const type of TYPES) {
    const view = KIT_VIEWS[type](device(type), {});
    for (const m of meshes(view.root)) {
      const n = m.geometry.attributes.normal;
      if (!n) continue;
      let bad = 0;
      for (let i = 0; i < n.count; i++) if (!(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) > 1e-6)) bad++;
      assert.equal(bad, 0, `${type}: ${bad} zero normals in ${m.name || m.geometry.type}`);
    }
    view.dispose();
  }
});

test('header pins sit on their side of the part, in manifest order (CONTRACTS §2)', () => {
  for (const type of TYPES) {
    const view = KIT_VIEWS[type](device(type), {});
    for (const h of MODULE[type].headers) {
      const axis = h.side === 'left' || h.side === 'right' ? 'z' : 'x';
      const v = h.pins.map(id => view.pins[id][axis]);
      for (let i = 1; i < v.length; i++) assert.ok(v[i] > v[i - 1], `${type} ${h.side}: ${h.pins[i - 1]} before ${h.pins[i]}`);
      const side = { top: p => p.z < 0, bottom: p => p.z > 0, left: p => p.x < 0, right: p => p.x > 0 }[h.side];
      for (const id of h.pins) assert.ok(side(view.pins[id]), `${type}: pin ${id} is on the ${h.side} side`);
    }
    view.dispose();
  }
});

test('servo leads end in a 2.54 mm female connector: GND, VCC, SIG from left to right', () => {
  for (const type of TYPES.filter(t => MODULE[t].actuator === 'servo')) {
    const view = KIT_VIEWS[type](device(type), {});
    const [g, v, s] = ['GND', 'VCC', 'SIG'].map(id => view.pins[id]);
    assert.ok(Math.abs(v.x - g.x - 2.54) < 1e-6 && Math.abs(s.x - v.x - 2.54) < 1e-6, `${type}: 2.54 mm pitch`);
    assert.ok(Math.abs(g.z - s.z) < 1e-6 && view.pinNormals.SIG.z > 0.99, `${type}: openings face +Z`);
    view.dispose();
  }
});

const ARM_CASES = [
  ['arm_4dof', {}],
  ['arm_4dof', { material: 'aluminium', h0: 40, l1: 60, l2: 50, l3: 40, servoBase: 'servo_sg90', servoShoulder: 'servo_mg90s', servoElbow: 'servo_sg90' }],
  ['arm_4dof', { material: 'acrylic', h0: 150, l1: 250, l2: 250, l3: 120, servoShoulder: 'servo_ds3218' }],
  ['arm_6dof', {}],
  ['arm_6dof', { material: 'pla', h0: 60, l1: 80, l2: 70, l3: 60, servoWrist: 'servo_sg90', servoRoll: 'servo_sg90', servoGrip: 'servo_sg90' }],
  ['arm_6dof', { material: 'acrylic', h0: 120, l1: 200, l2: 180, l3: 200 }],
];
const JOINT_SETS = [
  { base: 90, shoulder: 90, elbow: 90, wrist: 90, roll: 90, grip: 75 },
  { base: 20, shoulder: 45, elbow: 135, wrist: 60, roll: 0, grip: 120 },
  { base: 170, shoulder: 130, elbow: 40, wrist: 160, roll: 180, grip: 30 },
  { base: 60, shoulder: 10, elbow: 170, wrist: 20, roll: 45, grip: 90 },
  { base: 0, shoulder: 180, elbow: 0, wrist: 180, roll: 135, grip: 0 },
];

test('arm tip marker equals the §8 forward kinematics within 1 mm', () => {
  for (const [type, props] of ARM_CASES) {
    const dev = device(type, props), view = KIT_VIEWS[type](dev, {});
    for (const joints of JOINT_SETS) {
      dev.phys = { joints };
      view.update(dev, 0.016);
      const fk = contractFK(type, dev.props, joints), tip = worldPos(view.tip);
      const err = tip.distanceTo(fk.tip);
      assert.ok(err < 1, `${type} ${JSON.stringify(props)} ${JSON.stringify(joints)}: tip off by ${err.toFixed(3)} mm`);
      // the jaws' middle (where a held object sits, phys JAW_BACK) is 15 mm back along the gripper axis
      const grip = worldPos(view.grip), want = fk.tip.clone().addScaledVector(fk.axis, -15);
      assert.ok(grip.distanceTo(want) < 1, `${type}: grip point off by ${grip.distanceTo(want).toFixed(3)} mm`);
    }
    view.dispose();
  }
});

test('arm roll turns the gripper about its own axis without moving the tip', () => {
  const dev = device('arm_6dof'), view = KIT_VIEWS.arm_6dof(dev, {});
  const across = roll => {
    dev.phys = { joints: { base: 90, shoulder: 90, elbow: 90, wrist: 90, roll, grip: 75 } };
    view.update(dev, 0.016);
    return { tip: worldPos(view.tip), x: worldPos(view.jaws.R).sub(worldPos(view.jaws.L)).normalize() };
  };
  const a = across(90), b = across(180);
  assert.ok(a.tip.distanceTo(b.tip) < 1e-6, 'tip stays put');
  assert.ok(Math.abs(a.x.dot(b.x)) < 1e-6, '90° of roll turns the jaw line by 90°');
  view.dispose();
});

test('gripper faces are exactly the §8 jaw gap apart', () => {
  for (const [type, props] of [ARM_CASES[0], ARM_CASES[4]]) {
    const dev = device(type, props), view = KIT_VIEWS[type](dev, {});
    // inner face of a jaw = the rubber surface nearest the gripper axis, in the hand frame
    const face = (jaw, side) => {
      let best = side < 0 ? -Infinity : Infinity;
      for (const m of parts(jaw)) {
        if (m.material.roughness < 0.9) continue;                      // rubber pads only
        m.geometry.computeBoundingBox();
        const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrix);
        best = side < 0 ? Math.max(best, b.max.x) : Math.min(best, b.min.x);
      }
      return best + jaw.position.x;
    };
    for (const grip of [30, 60, 75, 100, 120, 150]) {
      dev.phys = { joints: { base: 90, shoulder: 90, elbow: 90, wrist: 90, roll: 90, grip } };
      view.update(dev, 0.016);
      const gap = face(view.jaws.R, 1) - face(view.jaws.L, -1);
      assert.ok(Math.abs(gap - contractGap(grip)) < 0.05, `${type} grip ${grip}°: gap ${gap.toFixed(2)} mm, want ${contractGap(grip).toFixed(2)}`);
    }
    // phys.gapMm wins when given (a squeezed object stops the jaws)
    dev.phys = { joints: { base: 90, shoulder: 90, elbow: 90, wrist: 90, roll: 90, grip: 120 }, gapMm: 24 };
    view.update(dev, 0.016);
    assert.ok(Math.abs(face(view.jaws.R, 1) - face(view.jaws.L, -1) - 24) < 0.05, `${type}: follows phys.gapMm`);
    view.dispose();
  }
});

test('a held object is drawn between the jaws when the app supplies ctx.object', () => {
  const objects = { o1: { kind: 'cube', size: [24, 24, 24], color: '#3080ff' } };
  const dev = device('arm_4dof', {}, { joints: { base: 90, shoulder: 90, elbow: 90, grip: 110 }, holding: null });
  const view = KIT_VIEWS.arm_4dof(dev, { object: id => objects[id] });
  const count = () => view.grip.children.filter(o => o.isMesh).length;
  assert.equal(count(), 0);
  dev.phys = { ...dev.phys, holding: 'o1' };
  assert.equal(view.update(dev, 0.016), true, 'picking up counts as motion');
  assert.equal(count(), 1);
  const cube = view.grip.children[0];
  cube.geometry.computeBoundingBox();
  assert.ok(Math.abs(cube.geometry.boundingBox.getSize(new THREE.Vector3()).x - 24) < 1e-6, 'object drawn at its size');
  dev.phys = { ...dev.phys, holding: null };
  view.update(dev, 0.016);
  assert.equal(count(), 0, 'released objects leave the gripper');
  view.dispose();
  // without ctx.object (the app draws world objects itself) nothing is drawn twice
  const plain = KIT_VIEWS.arm_4dof(device('arm_4dof', {}, { holding: 'o1' }), {});
  assert.equal(plain.grip.children.length, 0);
  plain.dispose();
});

// phys keeps a grabbed object where the jaws closed on it (a grab offset along and across the jaws) and upright,
// turning with the jaw line; phys.world.objects carries that pose (world pos of the centre, rot in degrees about +Y).
test('a held object with a world pose is drawn where phys holds it, upright, wherever the arm stands', () => {
  const dev = device('arm_6dof', {}, { joints: { base: 60, shoulder: 70, elbow: 120, wrist: 40, roll: 30, grip: 110 }, holding: null });
  const obj = { id: 'o1', kind: 'cube', size: [24, 20, 30], color: '#3080ff', pos: [0, 0, 0], rot: 0 };
  const view = KIT_VIEWS.arm_6dof(dev, { object: id => (id === 'o1' ? obj : null) });
  const scene = new THREE.Group();
  scene.add(view.root);
  view.root.position.set(300, 0, -120); view.root.rotation.y = 35 * DEG;          // the app places the kit
  view.update(dev, 0.016);
  // phys: the object's centre 6 mm off the jaws' middle, turned 20° from the kit's own frame
  const want = worldPos(view.grip).add(new THREE.Vector3(4, -3, 3));
  obj.pos = want.toArray(); obj.rot = 35 + 20;
  dev.phys = { ...dev.phys, holding: 'o1' };
  assert.equal(view.update(dev, 0.016), true);
  let held = null;
  view.root.traverse(o => { if (o.isMesh && o.geometry.type === 'BoxGeometry' && o.geometry.parameters.height === 30) held = o; });
  assert.ok(held, 'the held cube is drawn');
  assert.ok(worldPos(held).distanceTo(want) < 1e-6, `drawn at phys's position (off by ${worldPos(held).distanceTo(want).toFixed(3)} mm)`);
  const q = held.getWorldQuaternion(new THREE.Quaternion());
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q), across = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  assert.ok(up.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-6, 'upright, whatever the gripper pitch and roll');
  assert.ok(Math.abs(Math.atan2(-across.z, across.x) / DEG - 55) < 1e-6, 'turned to phys rot');
  // moving with the arm: phys moves the object, the view follows
  obj.pos = [want.x + 10, want.y + 5, want.z]; obj.rot = 70;
  assert.equal(view.update(dev, 0.016), true, 'a moved object counts as motion');
  assert.ok(worldPos(held).distanceTo(new THREE.Vector3(...obj.pos)) < 1e-6);
  assert.equal(view.update(dev, 0.016), false, 'nothing moves when phys does not');
  dev.phys = { ...dev.phys, holding: null };
  view.update(dev, 0.016);
  let left = 0;
  view.root.traverse(o => { if (o === held) left++; });
  assert.equal(left, 0, 'released objects are no longer drawn by the arm');
  view.dispose();
});

test('arm follows its sub-servos when dev.phys.joints is missing', () => {
  const joints = { base: 120, shoulder: 70, elbow: 110, grip: 100 };
  const ctx = { device: id => ({ phys: { angle: joints[id.split('/')[1].toLowerCase()] } }) };
  const dev = device('arm_4dof'), view = KIT_VIEWS.arm_4dof(dev, ctx);
  assert.ok(worldPos(view.tip).distanceTo(contractFK('arm_4dof', dev.props, joints).tip) < 1);
  view.dispose();
});

// World-space motion of the material point on top of a wheel when its angle grows by d (forward roll → −Z).
function topMotion(view, key, dev, d = 0.05) {
  const spin = view.wheels[key];
  dev.phys.wheels = { ...dev.phys.wheels, [key]: 0 };
  view.update(dev, 0.016);
  const axle = worldPos(spin), local = spin.worldToLocal(axle.clone().add(new THREE.Vector3(0, 30, 0))).toArray();
  const before = worldPos(spin, local);
  dev.phys.wheels = { ...dev.phys.wheels, [key]: d };
  const moved = view.update(dev, 0.016);
  return { moved, dz: worldPos(spin, local).z - before.z, axle };
}

test('car wheels turn with dev.phys.wheels (positive = rolling forward) where phys puts them', () => {
  for (const [type, props] of [['car_2wd', {}], ['car_2wd', { wheelD: 43 }], ['car_2wd', { wheelD: 85 }], ['car_4wd', {}], ['car_4wd', { wheelD: 85 }]]) {
    const dev = device(type, props, { wheels: {} }), view = KIT_VIEWS[type](dev, {}), g = carGeometry(dev);
    const keys = type === 'car_2wd' ? ['L', 'R'] : ['FL', 'RL', 'FR', 'RR'];
    for (const key of keys) {
      const { moved, dz, axle } = topMotion(view, key, dev);
      assert.equal(moved, true, `${type} ${key}: update reports motion`);
      assert.ok(dz < -0.5, `${type} ${key}: wheel top moves forward (dz ${dz.toFixed(2)})`);
      assert.ok(Math.abs(Math.abs(axle.x) - g.track / 2) < 0.5, `${type} ${key}: track`);
      assert.ok(Math.abs(axle.y - g.r) < 0.01, `${type} ${key}: axle height = wheel radius`);
      if (type === 'car_4wd') assert.ok(Math.abs(Math.abs(axle.z) - g.wheelbase / 2) < 0.5, `${type} ${key}: wheelbase`);
    }
    assert.equal(view.update(dev, 0.016), false, `${type}: nothing moves when the phys state is unchanged`);
    assert.deepEqual(worldPos(view.root).toArray(), [0, 0, 0], `${type}: the root never moves`);
    view.dispose();
  }
});

// The 2WD kit hangs its TT motors under the acrylic plate on T-brackets for every wheel size; the plate (and the pin
// strips on it) sits on top of the gearboxes, never below them.
test('car_2wd hangs its TT gear motors under the plate for every wheel size', () => {
  for (const wheelD of [43, 65, 85]) {
    const dev = device('car_2wd', { wheelD }, { wheels: {} }), view = KIT_VIEWS.car_2wd(dev, {});
    const yellow = parts(view.root).filter(m => m.parent === view.root && m.material.color?.getHex() === 0xf3c21a);
    assert.ok(yellow.length, 'gearbox shells found');
    const top = Math.max(...yellow.map(m => new THREE.Box3().setFromObject(m).max.y));
    const pinY = Math.min(...Object.values(view.pins).map(p => p.y));
    assert.ok(top <= pinY - 3, `wheelD ${wheelD}: gearbox top ${top.toFixed(1)} mm reaches the plate (pins at ${pinY.toFixed(1)} mm)`);
    assert.ok(Math.abs(top - (wheelD / 2 + 11.25)) < 0.6, `wheelD ${wheelD}: the plate rests on the gearboxes (top ${top.toFixed(1)})`);
    view.dispose();
  }
});

// car_4wd: the two decks are see-through acrylic, so the four motors, their leads and the standoffs under them show
// (black decks hid all of it).
test('car_4wd: see-through decks over the motors', () => {
  const view = KIT_VIEWS.car_4wd(device('car_4wd', {}, { wheels: {} }), {});
  view.root.updateMatrixWorld(true);
  const top = new THREE.Box3().setFromObject(view.root).max.y;
  // looking straight down beside the middle (clear of the strips and posts): the upper deck, then the lower one
  for (const [x, z] of [[-20, 15], [25, -10], [0, 30]]) {
    const hits = new THREE.Raycaster(new THREE.Vector3(x, top + 50, z), new THREE.Vector3(0, -1, 0)).intersectObject(view.root, true);
    const decks = [];
    for (const h of hits) { if (!h.object.material.transparent) break; if (!decks.length || decks.at(-1).point.y - h.point.y > 10) decks.push(h); }
    assert.ok(decks.length >= 2, `(${x}, ${z}): two see-through decks before anything solid (${decks.length})`);
    assert.ok(decks.every(h => h.object.material.opacity <= 0.6), `(${x}, ${z}): clear acrylic`);
  }
  view.dispose();
});

// The mini submersible pump: a moulded housing with the outlet on top; water shows in the outlet tube only while
// phys reports a flow.
test('pump outlet points up and shows water only while it pumps', () => {
  const dev = device('pump_5v', {}, { flowLph: 0 }), view = KIT_VIEWS.pump_5v(dev, {});
  view.update(dev, 0.016);
  const water = parts(view.root).filter(m => m.material.transparent && m.material.color?.getHex() === 0x3d8fe0);
  assert.equal(water.length, 1, 'one water column');
  const box = new THREE.Box3().setFromObject(view.root), wb = new THREE.Box3().setFromObject(water[0]);
  assert.ok(wb.max.y > box.max.y - 2, 'the water column is at the top of the outlet');
  assert.equal(water[0].visible, false, 'no water while stopped');
  dev.phys = { flowLph: 90 };
  assert.equal(view.update(dev, 0.016), true, 'starting the flow redraws');
  assert.equal(water[0].visible, true, 'water while pumping');
  dev.phys = { flowLph: 0 };
  view.update(dev, 0.016);
  assert.equal(water[0].visible, false);
  const colours = new Set(parts(view.root).map(m => m.material.color?.getHex()));
  assert.ok(colours.size >= 5, 'housing, head, rubber boss, clear tube and leads: not a plain cylinder');
  view.dispose();
});

test('car wheels fall back to the motor sub-devices', () => {
  const angles = { ML: 0.4, MR: -0.2 };
  const dev = device('car_2wd'), view = KIT_VIEWS.car_2wd(dev, { device: id => ({ phys: { angle: angles[id.split('/')[1]] } }) });
  assert.ok(Math.abs(view.wheels.L.rotation.x - -0.4) < 1e-9 && Math.abs(view.wheels.R.rotation.x - -0.2) < 1e-9);
  view.dispose();
});

test('balance bot tilts about the wheel axle and its pins follow', () => {
  for (const motor of ['motor_n20', 'motor_tt']) {
    const dev = device('balance_bot', { motor }, { tilt: 0, wheels: { L: 0, R: 0 } }), view = KIT_VIEWS.balance_bot(dev, {});
    const g = balanceGeometry(dev), pin = view.pins.IMU_SDA, y0 = pin.y, z0 = pin.z;
    dev.phys = { tilt: 20, wheels: { L: 0.3, R: 0.3 } };
    assert.equal(view.update(dev, 0.016), true);
    assert.strictEqual(view.pins.IMU_SDA, pin, 'pin vectors are updated in place');
    assert.ok(pin.z < z0 - 5 && pin.y < y0, `${motor}: leaning forward moves the top toward −Z`);
    const axle = worldPos(view.body);
    assert.ok(Math.abs(axle.y - g.r * 1000) < 1e-6 && Math.abs(axle.z) < 1e-6, `${motor}: body pivots on the wheel axle`);
    for (const [key, s] of [['L', -1], ['R', 1]]) {
      const w = worldPos(view.wheels[key]);
      assert.ok(Math.abs(w.x - s * g.b * 500) < 0.5 && Math.abs(w.y - g.r * 1000) < 1e-6, `${motor} ${key}: wheel where phys has it`);
    }
    assert.deepEqual(worldPos(view.root).toArray(), [0, 0, 0]);
    view.dispose();
  }
});

// The kit has no battery of its own (no battery pins in the manifest): the user's 2S pack rides on its top deck, so
// the model must not draw a second, unwireable pack there.
test('balance bot: a bare top deck for the user\'s battery pack, no pack of its own', () => {
  assert.ok(!MODULE.balance_bot.pins.some(p => /^BAT|VBAT|BATT/i.test(p.id)), 'the manifest gives the kit no battery pins');
  for (const motor of ['motor_n20_enc', 'motor_tt']) {
    for (const height of [120, 180, 300]) {
      const view = KIT_VIEWS.balance_bot(device('balance_bot', { motor, height }, { tilt: 0 }), {});
      view.root.updateMatrixWorld(true);
      const top = new THREE.Box3().setFromObject(view.root).max.y;
      // where a part dropped on the middle of the kit lands (the app casts down the same way)
      const hit = new THREE.Raycaster(new THREE.Vector3(0, top + 50, 0), new THREE.Vector3(0, -1, 0)).intersectObject(view.root, true)[0];
      assert.ok(hit && hit.point.y <= top - 3, `${motor}/${height}: the middle of the top deck is bare (lands at ${hit?.point.y.toFixed(1)}, top ${top.toFixed(1)})`);
      const colours = new Set(parts(view.root).map(m => m.material.color?.getHex()));
      assert.ok(!colours.has(0x2d8a4e) && !colours.has(0x2b62c9), `${motor}/${height}: no 18650 cells drawn`);
      view.dispose();
    }
  }
});

// The encoder N20s' Hall encoders come out on the manifest's 'bottom' header (ENCODERS): a strip at the back of the
// middle deck, beside the motor and IMU strips, wired from each motor's six-pin socket. Adding it moved no other pin.
test('balance bot: the ENCODERS strip sits at the back of the middle deck, wired from the motors\' encoder sockets', () => {
  const def = MODULE.balance_bot, ENC = def.headers.find(h => h.side === 'bottom')?.pins || [];
  assert.deepEqual([...ENC].sort(), ['EL_A', 'EL_B', 'ENC_GND', 'ENC_VCC', 'ER_A', 'ER_B'], 'the manifest brings the encoders out on the bottom header');
  const others = def.pins.map(p => p.id).filter(id => !ENC.includes(id));
  // wire-insulation vertices near a point (the leads end on the strip's pads, 4 mm in front of each pin)
  const leadsNear = (view, p) => {
    let hit = false;
    view.root.updateMatrixWorld(true);
    view.root.traverse(o => {
      if (hit || !o.isMesh || !o.material.vertexColors || !o.material.clearcoat) return;
      const pos = o.geometry.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < pos.count && !hit; i++) if (v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).distanceTo(p) < 1.2) hit = true;
    });
    return hit;
  };
  for (const motor of ['motor_n20_enc', 'motor_n20', 'motor_tt']) {
    const view = KIT_VIEWS.balance_bot(device('balance_bot', { motor }, { tilt: 0 }), {});
    // the same kit drawn without the bottom header: every other pin is exactly where it was
    const saved = def.headers;
    let bare;
    try { def.headers = saved.filter(h => h.side !== 'bottom'); bare = KIT_VIEWS.balance_bot(device('balance_bot', { motor }, { tilt: 0 }), {}); } finally { def.headers = saved; }
    for (const id of others) assert.ok(view.pins[id].distanceTo(bare.pins[id]) < 1e-9, `${motor}: ${id} has not moved`);
    bare.dispose();
    const y = view.pins['IMU_SDA'].y;
    for (const id of ENC) {
      const p = view.pins[id];
      assert.ok(Math.abs(p.y - y) < 1e-6 && p.z > 20 && p.z < 35, `${motor}: ${id} on the back edge of the middle deck (${p.toArray().map(v => v.toFixed(1))})`);
      assert.deepEqual(view.pinNormals[id].toArray(), [0, 1, 0], `${motor}: ${id} points up`);
      const pad = p.clone().add(new THREE.Vector3(0, 1.7 - 8.5, -4));
      const wired = leadsNear(view, pad) || leadsNear(view, pad.clone().add(new THREE.Vector3(0, 0, -1.6)));
      assert.equal(wired, motor === 'motor_n20_enc', `${motor}: ${id} ${motor === 'motor_n20_enc' ? 'is wired from the encoder sockets' : 'stays free (no encoders on these motors)'}`);
    }
    // the strip leans with the body like the other pins
    const dev = device('balance_bot', { motor }, { tilt: 12, wheels: { L: 0, R: 0 } }), z0 = view.pins.EL_A.z;
    view.update(dev, 0.016);
    assert.ok(view.pins.EL_A.z < z0 - 5, `${motor}: the encoder pins follow the tilt`);
    view.dispose();
  }
});

test('pan-tilt aims like phys (pan + = left, tilt + = up, axis 60 mm up)', () => {
  for (const payload of ['none', 'sonar', 'laser', 'camera']) {
    const dev = device('pan_tilt', { payload }), view = KIT_VIEWS.pan_tilt(dev, {});
    for (const [pan, tilt] of [[0, 0], [40, 20], [-70, -30]]) {
      dev.phys = { pan, tilt };
      view.update(dev, 0.016);
      view.root.updateMatrixWorld(true);
      const dir = new THREE.Vector3(0, 0, -1).transformDirection(view.tilt.matrixWorld);
      const p = pan * DEG, t = tilt * DEG, want = new THREE.Vector3(-Math.sin(p) * Math.cos(t), Math.sin(t), -Math.cos(p) * Math.cos(t));
      assert.ok(dir.distanceTo(want) < 1e-6, `${payload}: aim at pan ${pan} tilt ${tilt}`);
      assert.ok(Math.abs(worldPos(view.tilt).y - 60) < 1e-6);
    }
    view.dispose();
  }
});

test('linear stage carriage follows phys.x and the switches click at the ends', () => {
  for (const vertical of [false, true]) {
    const dev = device('linear_stage', { vertical, travel: 150 }), view = KIT_VIEWS.linear_stage(dev, {});
    const at = x => { dev.phys = { x, screwAngle: x / 8 * 2 * Math.PI, atMin: x <= 0.5, atMax: x >= 149.5 }; view.update(dev, 0.016); return worldPos(view.carriage); };
    const a = at(20), b = at(70);
    const d = b.clone().sub(a);
    assert.ok(Math.abs(d.length() - 50) < 1e-6, 'carriage moves 50 mm for 50 mm');
    assert.ok(vertical ? d.y > 49.9 : d.x > 49.9, vertical ? 'vertical: +x is up' : 'horizontal: +x away from the motor');
    // a pressed lever lies (almost) flat on the switch body; an open one stands off at an angle
    const lever = () => [view.levers.MIN.rotation.z, view.levers.MAX.rotation.z];
    const [minOpen, maxOpen] = lever();
    assert.equal(minOpen, maxOpen, 'both open mid-travel');
    at(0);
    assert.ok(lever()[0] > minOpen && lever()[1] === maxOpen, 'at x = 0 only the MIN lever is pressed');
    at(150);
    assert.ok(lever()[1] > maxOpen && lever()[0] === minOpen, 'at the far end only the MAX lever is pressed');
    // the screw turns with phys.screwAngle
    const s0 = view.screw.rotation.x;
    dev.phys = { ...dev.phys, screwAngle: dev.phys.screwAngle + 1 };
    view.update(dev, 0.016);
    assert.ok(Math.abs(Math.abs(view.screw.rotation.x - s0) - 1) < 1e-9, 'lead screw turns');
    view.dispose();
  }
});

test('servo horns follow dev.phys.angle; continuous servos spin from speed', () => {
  for (const type of ['servo_sg90', 'servo_mg90s', 'servo_mg996r', 'servo_ds3218']) {
    const dev = device(type, {}, { angle: 90 }), view = KIT_VIEWS[type](dev, {});
    const r0 = view.horn.rotation.y;
    dev.phys.angle = 120;
    assert.equal(view.update(dev, 0.016), true);
    assert.ok(Math.abs(view.horn.rotation.y - r0 - 30 * DEG) < 1e-9, `${type}: horn turns 30°`);
    assert.equal(view.update(dev, 0.016), false, `${type}: no motion without a change`);
    view.dispose();
  }
  // FS90R: 110 rpm at 4.8 V (manifest spec) = 660°/s at full speed
  const fs = device('servo_fs90r', {}, { speed: 1 }), cv = KIT_VIEWS.servo_fs90r(fs, {});
  fs.drive = { vSupply: 4.8 };
  const c0 = cv.horn.rotation.y;
  cv.update(fs, 0.1);
  assert.ok(Math.abs(cv.horn.rotation.y - c0 - 66 * DEG) < 1e-9, 'FS90R horn turns 66° in 0.1 s at full speed');
  fs.phys.speed = 0;
  assert.equal(cv.update(fs, 0.1), false, 'stopped at speed 0');
  cv.dispose();
});

test('motor and stepper shafts turn from dev.phys.angle', () => {
  for (const type of ['motor_tt', 'motor_n20', 'motor_n20_enc', 'motor_130', 'stepper_28byj48', 'stepper_nema17']) {
    const dev = device(type, {}, { angle: 0 }), view = KIT_VIEWS[type](dev, {});
    const snap = () => { const out = []; view.root.traverse(o => o.isGroup && out.push(o.rotation.toArray().slice(0, 3).join())); return out.join('|'); };
    const before = snap();
    dev.phys.angle = 1.2;
    assert.equal(view.update(dev, 0.016), true, `${type}: reports motion`);
    assert.notEqual(snap(), before, `${type}: a shaft turned`);
    view.dispose();
  }
});

test('dispose() is safe, detaches the root and leaves other views of the same type intact', () => {
  for (const type of TYPES) {
    const parent = new THREE.Group();
    const a = KIT_VIEWS[type](device(type), {}), b = KIT_VIEWS[type](device(type), {});
    parent.add(a.root);
    let hurt = 0;
    for (const m of meshes(b.root)) m.geometry.addEventListener('dispose', () => hurt++);
    a.dispose();
    a.dispose();
    assert.equal(a.root.parent, null, `${type}: root removed from the scene`);
    assert.equal(a.update(device(type), 0.016), false, `${type}: update after dispose does nothing`);
    assert.equal(hurt, 0, `${type}: disposing one view must not free geometry shared with another`);
    b.dispose();
  }
});

// The arm's and pan-tilt's slack cables used to build a new TubeGeometry on every frame a joint moved (about 40 MB/s of
// garbage and new GPU buffers with a six-axis arm). They now reshape one fixed-size tube in place.
const MOTION = {
  arm_4dof: i => ({ joints: { base: 90 + 40 * Math.sin(i / 5), shoulder: 90 + 30 * Math.sin(i / 4), elbow: 120 + 20 * Math.sin(i / 3), grip: 75 } }),
  arm_6dof: i => ({ joints: { base: 90 + 40 * Math.sin(i / 5), shoulder: 90 + 30 * Math.sin(i / 4), elbow: 120 + 20 * Math.sin(i / 3), wrist: 90 + 30 * Math.sin(i / 2), roll: 90 + 40 * Math.sin(i / 2.5), grip: 75 + 20 * Math.sin(i) } }),
  pan_tilt: i => ({ pan: 40 * Math.sin(i / 3), tilt: 20 * Math.sin(i / 2) }),
  car_2wd: i => ({ wheels: { L: i * 0.3, R: i * 0.2 } }),
  car_4wd: i => ({ wheels: { FL: i * 0.3, RL: i * 0.3, FR: i * 0.2, RR: i * 0.2 } }),
  balance_bot: i => ({ tilt: 10 * Math.sin(i / 3), wheels: { L: i * 0.3, R: i * 0.3 } }),
  linear_stage: i => ({ x: 50 + 40 * Math.sin(i / 5), screwAngle: i }),
  servo_sg90: i => ({ angle: 90 + 60 * Math.sin(i / 2) }),
  servo_fs90r: () => ({ speed: 0.8 }),
  stepper_28byj48: i => ({ angle: i * 20 }),
};
test('moving kits reuse their geometry: no new geometry or vertex buffers per frame, cables reshape in place', () => {
  for (const [type, f] of Object.entries(MOTION)) {
    const dev = device(type, {}, f(0)), view = KIT_VIEWS[type](dev, {});
    const ids = () => meshes(view.root).map(m => [m.geometry, ...Object.values(m.geometry.attributes).map(a => a.array)]).flat();
    const before = ids(), loops = meshes(view.root).filter(m => m.geometry.attributes.position.usage === THREE.DynamicDrawUsage);
    const shape = () => loops.map(m => Array.from(m.geometry.attributes.position.array.slice(0, 30)).join()).join('|');
    let s0 = shape(), reshaped = 0;
    for (let i = 1; i <= 40; i++) {
      dev.phys = f(i);
      assert.equal(view.update(dev, 1 / 60), true, `${type}: frame ${i} moves`);
      if (shape() !== s0) { reshaped++; s0 = shape(); }
    }
    const after = ids();
    assert.equal(after.length, before.length, `${type}: same number of meshes and buffers`);
    assert.ok(after.every((x, i) => x === before[i]), `${type}: every geometry and vertex buffer is the one built at the start`);
    if (/^arm_|pan_tilt/.test(type)) {
      assert.equal(loops.length, { arm_4dof: 3, arm_6dof: 5, pan_tilt: 1 }[type], `${type}: one live cable per joint loop`);
      assert.ok(reshaped >= 39, `${type}: the cables follow the joints (${reshaped} of 40 frames)`);
      for (const m of loops) {
        const g = m.geometry, p = g.attributes.position, v = new THREE.Vector3();
        for (let i = 0; i < p.count; i++) assert.ok(v.fromBufferAttribute(p, i).distanceTo(g.boundingSphere.center) <= g.boundingSphere.radius + 1e-3, `${type}: bounds follow the reshaped cable`);
      }
    }
    view.dispose();
  }
});

test('a live tube matches THREE.TubeGeometry along the same curve, and reshapes without new buffers', async () => {
  const { liveTube } = await import('../src/robotics/models/kits-common.js');
  for (const [a, c, b] of [[[0, 0, 0], [10, 25, -5], [30, 4, 2]], [[-12, 30, 6], [-20, 8, -40], [-12, 0, -70]], [[0, 0, 0], [0, 0, -10], [0, 0, -20]]]) {
    const segs = 22, radial = 8, r = 1.6, t = liveTube(segs, radial, r);
    const arrays = [t.geo.attributes.position.array, t.geo.attributes.normal.array], bounds = [t.geo.boundingBox, t.geo.boundingSphere];
    t.set(v3(a), v3(c), v3(b));
    assert.strictEqual(t.geo.attributes.position.array, arrays[0]); assert.strictEqual(t.geo.attributes.normal.array, arrays[1]);
    // bounds come from the curve's control points (no walk over the vertices): they hold the whole tube, reasonably tight
    assert.strictEqual(t.geo.boundingBox, bounds[0]); assert.strictEqual(t.geo.boundingSphere, bounds[1]);
    const exact = new THREE.Box3().setFromBufferAttribute(t.geo.attributes.position);
    assert.ok(t.geo.boundingBox.containsBox(exact), 'the box holds the tube');
    const slack = t.geo.boundingBox.getSize(new THREE.Vector3()).sub(exact.getSize(new THREE.Vector3()));
    assert.ok(Math.max(slack.x, slack.y, slack.z) < 0.5 * Math.max(...exact.getSize(new THREE.Vector3()).toArray()) + 0.1, `and is not far bigger (${slack.toArray().map(v => v.toFixed(1))})`);
    for (let i = 0; i < t.geo.attributes.position.count; i++) assert.ok(new THREE.Vector3().fromBufferAttribute(t.geo.attributes.position, i).distanceTo(t.geo.boundingSphere.center) <= t.geo.boundingSphere.radius + 1e-6);
    const curve = new THREE.QuadraticBezierCurve3(v3(a), v3(c), v3(b)), ref = new THREE.TubeGeometry(curve, segs, r, radial, false);
    assert.deepEqual(Array.from(t.geo.index.array), Array.from(ref.index.array), 'same triangles');
    assert.deepEqual(Array.from(t.geo.attributes.uv.array), Array.from(ref.attributes.uv.array), 'same uvs');
    const P = t.geo.attributes.position, N = t.geo.attributes.normal, Q = ref.attributes.position, p = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i <= segs; i++) {
      const ctr = new THREE.Vector3(), cref = new THREE.Vector3();
      for (let j = 0; j < radial; j++) { ctr.add(p.fromBufferAttribute(P, i * (radial + 1) + j)); cref.add(p.fromBufferAttribute(Q, i * (radial + 1) + j)); }
      ctr.divideScalar(radial); cref.divideScalar(radial);
      assert.ok(ctr.distanceTo(cref) < 0.05, `ring ${i} sits where TubeGeometry puts it (off by ${ctr.distanceTo(cref).toFixed(3)} mm)`);
      const tan = curve.getTangentAt(i / segs);
      for (let j = 0; j <= radial; j++) {
        const k = i * (radial + 1) + j;
        p.fromBufferAttribute(P, k); n.fromBufferAttribute(N, k);
        assert.ok(Math.abs(n.length() - 1) < 1e-5 && Math.abs(n.dot(tan)) < 0.02, `ring ${i}: unit normals across the tube`);
        assert.ok(Math.abs(p.distanceTo(ctr) - r) < 0.02, `ring ${i}: radius ${r}`);
      }
    }
    ref.dispose(); t.geo.dispose();
  }
});

// Draw calls: the 6-DOF arm used to be 72–74 meshes here (one per material in each of its 12 moving groups). Its plain
// opaque parts (links, screws, brackets, sleeves, rubber, brass) now share one PlainMaterial mesh per group; see-through
// acrylic links keep their own.
test('the 6-DOF arm draws each moving group\'s plain parts as one mesh', async () => {
  const { PlainMaterial } = await import('../src/robotics/models/materials.js');
  for (const material of ['pla', 'aluminium', 'acrylic']) {
    const view = KIT_VIEWS.arm_6dof(device('arm_6dof', { material }), {});
    const all = meshes(view.root), perGroup = new Map();
    for (const m of all) if (m.material instanceof PlainMaterial) perGroup.set(m.parent, (perGroup.get(m.parent) || 0) + 1);
    assert.ok(all.length <= (material === 'acrylic' ? 40 : 30), `${material}: ${all.length} meshes`);
    assert.ok(perGroup.size >= 8 && [...perGroup.values()].every(n => n === 1), `${material}: one plain mesh per group (${perGroup.size} groups)`);
    view.dispose();
  }
});
