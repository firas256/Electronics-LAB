// Robotics Lab scene — Dupont jumper wires: a coloured PVC wire with a black connector housing at each end. On a
// header pin the housing is a female socket sliding over the pin; in a breadboard hole it is a male plug. The wire
// leaves along the pin's normal and arcs over to the other end; the arc grows with distance so long wires clear the
// boards between their ends, and its top flattens a little like a real wire sagging under its own weight. A wire
// pulled tight (a robot drove away from a part left on the bench) runs almost straight.
import * as THREE from 'three';
import { WIRE_HEX } from '../controller.js';

const UP = new THREE.Vector3(0, 1, 0);
const R_WIRE = 0.72;                 // 22 AWG jumper: ~1.45 mm over the insulation
const HOUSING = 2.54;                // square housing, one pitch wide
const MAX_HOUSINGS = 600;

const v3 = () => new THREE.Vector3();

// geometry of the path between two ends: { a: { p, n, plug }, b: { … } } → curve + housing transforms
export function wirePath(a, b, lift = 0, taut = false) {
  const ea = endOf(a), eb = endOf(b);
  const dist = ea.top.distanceTo(eb.top);
  const h = taut ? 4 : Math.min(170, Math.max(22, 18 + dist * 0.3)) + lift;
  const p1 = ea.top.clone().addScaledVector(ea.n, h * 0.45).addScaledVector(UP, h * 0.65);
  const p2 = eb.top.clone().addScaledVector(eb.n, h * 0.45).addScaledVector(UP, h * 0.65);
  // sag: pull the control points a little toward the middle so the top is a soft curve, not a hump
  const mid = ea.top.clone().add(eb.top).multiplyScalar(0.5);
  const k = Math.min(0.28, dist / 900);
  p1.lerp(new THREE.Vector3(mid.x, p1.y, mid.z), k);
  p2.lerp(new THREE.Vector3(mid.x, p2.y, mid.z), k);
  const curve = new THREE.CubicBezierCurve3(ea.top, p1, p2, eb.top);
  return { curve, ends: [ea, eb], length: curve.getLength() };
}

// where the housing sits on a pin end and where the wire leaves it
function endOf({ p, n, plug }) {
  const dir = (n && n.lengthSq() > 0 ? n.clone().normalize() : UP.clone());
  const len = plug ? 12 : 14;
  const start = plug ? p.clone().addScaledVector(dir, 0.2) : p.clone().addScaledVector(dir, -6);
  const top = start.clone().addScaledVector(dir, len);
  return { p, n: dir, plug, start, top, len };
}

export class WireLayer {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group(); this.group.name = 'wires';
    scene.add(this.group);
    this.pickGroup = new THREE.Group();            // fat invisible tubes for easier clicking (not rendered)
    this.items = new Map();
    this.mats = {}; this.lit = {};
    for (const [k, hex] of Object.entries(WIRE_HEX)) {
      this.mats[k] = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.42, metalness: 0 });
      this.lit[k] = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.42, emissive: new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), 0.35), emissiveIntensity: 0.55 });
    }
    this.pickMat = new THREE.MeshBasicMaterial();
    const hg = new THREE.BoxGeometry(HOUSING, 1, HOUSING).translate(0, 0.5, 0);
    this.housings = new THREE.InstancedMesh(hg, new THREE.MeshStandardMaterial({ color: '#141517', roughness: 0.48 }), MAX_HOUSINGS);
    this.housings.castShadow = true; this.housings.receiveShadow = true; this.housings.count = 0;
    this.housings.frustumCulled = false; this.housings.userData.noPick = true;
    this.group.add(this.housings);
    // the live wire that follows the pointer while wiring
    this.live = null; this.liveHousing = null;
    this.tmpM = new THREE.Matrix4(); this.tmpQ = new THREE.Quaternion(); this.tmpS = v3();
  }

  // list: [{ id, a: { p, n, plug }, b: { … }, color, lift, taut }] in world coordinates: the whole set of wires.
  // Rebuilds only what changed and removes wires that are not in the list.
  sync(list) {
    const seen = new Set();
    let changed = false;
    for (const w of list) { seen.add(w.id); if (this.put(w)) changed = true; }
    for (const it of [...this.items.values()]) if (!seen.has(it.id)) { this.drop(it); changed = true; }
    if (changed) this.commit();
    return changed;
  }
  // one wire (added or moved) → true when it was rebuilt; call commit() after a batch of puts
  put(w) {
    const key = keyOf(w);
    let it = this.items.get(w.id);
    if (it && it.key === key) return false;
    if (it) this.drop(it);
    const path = wirePath(w.a, w.b, w.lift || 0, !!w.taut);
    const segs = Math.min(72, Math.max(18, Math.round(path.length / 5)));
    const geo = new THREE.TubeGeometry(path.curve, segs, R_WIRE, 7, false);
    const mesh = new THREE.Mesh(geo, (this.hot?.has(w.id) ? this.lit : this.mats)[w.color] || this.mats.blue);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.userData.wireId = w.id;
    this.group.add(mesh);
    const pick = new THREE.Mesh(new THREE.TubeGeometry(path.curve, Math.max(10, segs >> 1), 2.6, 5, false), this.pickMat);
    pick.userData.wireId = w.id;
    this.pickGroup.add(pick);
    it = { id: w.id, key, mesh, pick, ends: path.ends, color: w.color };
    this.items.set(w.id, it);
    return true;
  }
  commit() { this.pickGroup.updateMatrixWorld(true); this.layoutHousings(); }
  drop(it) {
    this.group.remove(it.mesh); it.mesh.geometry.dispose();
    this.pickGroup.remove(it.pick); it.pick.geometry.dispose();
    this.items.delete(it.id);
  }
  layoutHousings() {
    let n = 0;
    const put = e => {
      if (n >= MAX_HOUSINGS) return;
      this.tmpQ.setFromUnitVectors(UP, e.n);
      this.tmpS.set(1, e.len, 1);
      this.tmpM.compose(e.start, this.tmpQ, this.tmpS);
      this.housings.setMatrixAt(n++, this.tmpM);
    };
    for (const it of this.items.values()) { put(it.ends[0]); put(it.ends[1]); }
    if (this.liveEnd) put(this.liveEnd);
    this.housings.count = n;
    this.housings.instanceMatrix.needsUpdate = true;
  }
  // highlight: Set of wire ids drawn brighter (hovered wire, the net of a hovered pin)
  highlight(ids) {
    this.hot = ids;
    for (const it of this.items.values()) {
      const m = ids?.has(it.id) ? this.lit[it.color] || this.lit.blue : this.mats[it.color] || this.mats.blue;
      if (it.mesh.material !== m) it.mesh.material = m;
    }
  }
  mesh(id) { return this.items.get(id)?.mesh || null; }
  pickables() { return this.pickGroup.children; }

  // live wire from a pin end to a free point (or another pin end); null clears it
  setLive(a, b, color) {
    if (this.live) { this.group.remove(this.live); this.live.geometry.dispose(); this.live = null; }
    this.liveEnd = null;
    if (a && b) {
      const path = wirePath(a, b);
      this.live = new THREE.Mesh(new THREE.TubeGeometry(path.curve, 40, R_WIRE, 7, false), this.lit[color] || this.lit.red);
      this.live.userData.noPick = true;
      this.group.add(this.live);
      this.liveEnd = path.ends[0];
    }
    this.layoutHousings();
  }

  dispose() {
    for (const it of [...this.items.values()]) this.drop(it);
    this.setLive(null);
    this.housings.geometry.dispose(); this.housings.material.dispose();
    for (const m of [...Object.values(this.mats), ...Object.values(this.lit), this.pickMat]) m.dispose();
    this.scene.remove(this.group);
  }
}

const r1 = v => v.toFixed(1);
function keyOf(w) {
  const e = x => `${r1(x.p.x)},${r1(x.p.y)},${r1(x.p.z)},${r1(x.n?.x ?? 0)},${r1(x.n?.y ?? 1)},${r1(x.n?.z ?? 0)},${x.plug ? 1 : 0}`;
  return `${e(w.a)}|${e(w.b)}|${w.color}|${w.lift || 0}|${w.taut ? 1 : 0}`;
}
