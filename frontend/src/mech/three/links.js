// Mechanics Lab — views of links: timing belts and roller chains that wrap their pulleys and run, connecting rods,
// and ropes from winch drums to weights. Placed every frame from the engine's linkPose().
import * as THREE from 'three';
import { M, PICK_LAYER } from './models.js';
import { linkGeometry, chainPlateGeometry, cached } from './geometry.js';

const TAU = Math.PI * 2;

// The closed path of a belt around two pulleys, in the plane of the pulleys: A at the origin, B at (d, 0).
// s runs the way A turns positively (counter-clockwise about the axle's +axis). Crossed belts turn B the other way,
// so their straight runs twist half a turn each: the belt's section is turned by an angle tw about the path.
export class BeltPath {
  constructor(d, ra, rb, crossed = false) {
    const seg = [];
    const arc = (cx, r, a0, a1, dir, tw) => seg.push({ arc: true, cx, r, a0, dir, tw0: tw, tw1: tw, len: r * Math.abs(a1 - a0) });
    const line = (p, q, tw0 = 0, tw1 = 0) => seg.push({ p, q, tw0, tw1, len: Math.hypot(q[0] - p[0], q[1] - p[1]) });
    const at = (cx, r, a) => [cx + r * Math.cos(a), r * Math.sin(a)];
    if (!crossed) {
      const b = Math.acos(Math.max(-1, Math.min(1, (ra - rb) / d)));
      arc(0, ra, b, TAU - b, 1, 0); line(at(0, ra, -b), at(d, rb, -b)); arc(d, rb, -b, b, 1, 0); line(at(d, rb, b), at(0, ra, b));
    } else {
      const b = Math.acos(Math.max(-1, Math.min(1, (ra + rb) / d)));
      arc(0, ra, b, TAU - b, 1, 0); line(at(0, ra, -b), at(d, rb, Math.PI - b), 0, Math.PI);
      arc(d, rb, Math.PI - b, -Math.PI + b, -1, Math.PI); line(at(d, rb, b - Math.PI), at(0, ra, b), Math.PI, TAU);
    }
    this.seg = seg; this.L = seg.reduce((t, x) => t + x.len, 0);
  }
  // → { x, y, tx, ty, nx, ny, tw }: point, unit tangent (direction of travel), the normal to the right of travel
  // (outward on a counter-clockwise wrap) and the section's twist angle
  at(s) {
    let u = ((s % this.L) + this.L) % this.L;
    const last = this.seg[this.seg.length - 1];
    for (const g of this.seg) {
      if (u > g.len && g !== last) { u -= g.len; continue; }
      const k = Math.min(1, u / (g.len || 1)), tw = g.tw0 + (g.tw1 - g.tw0) * k;
      if (g.arc) {
        const a = g.a0 + (g.dir * u) / g.r, c = Math.cos(a), sn = Math.sin(a), tx = -sn * g.dir, ty = c * g.dir;
        return { x: g.cx + g.r * c, y: g.r * sn, tx, ty, nx: ty, ny: -tx, tw };
      }
      const tx = (g.q[0] - g.p[0]) / (g.len || 1), ty = (g.q[1] - g.p[1]) / (g.len || 1);
      return { x: g.p[0] + (g.q[0] - g.p[0]) * k, y: g.p[1] + (g.q[1] - g.p[1]) * k, tx, ty, nx: ty, ny: -tx, tw };
    }
    return { x: 0, y: 0, tx: 1, ty: 0, nx: 0, ny: -1, tw: 0 };
  }
}
// the belt's section frame at a path point: n' (thickness, away from the pulley it wraps) and w' (width), i.e. the
// right-of-travel normal and the axle direction turned by tw about the tangent
function section(p) {
  const c = Math.cos(p.tw), s = Math.sin(p.tw);
  return { n: [p.nx * c, p.ny * c, -s], w: [p.nx * s, p.ny * s, c] };
}

// frame of the belt plane: origin at A, e1 toward B, e3 = the axle's axis
function planeFrame(a, b, axis) {
  const ax = new THREE.Vector3(...({ x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[axis] || [0, 0, 1]));
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  d.addScaledVector(ax, -d.dot(ax));
  const dist = d.length(), e1 = d.normalize(), e2 = new THREE.Vector3().crossVectors(ax, e1);
  const m = new THREE.Matrix4().makeBasis(e1, e2, ax).setPosition(a[0], a[1], a[2]);
  return { m, dist };
}

class LinkView {
  constructor(link) { this.link = link; this.root = new THREE.Group(); this.proxies = []; this.own = []; }
  owned(g) { this.own.push(g); return g; }
  mesh(geo, m, parent = this.root) { const o = new THREE.Mesh(geo, m); o.castShadow = true; o.receiveShadow = true; o.userData.lid = this.link.id; parent.add(o); return o; }
  proxy(geo, parent = this.root) {
    const o = new THREE.Mesh(geo, M.proxy());
    o.userData.lid = this.link.id; o.userData.proxy = true; o.layers.set(PICK_LAYER);
    parent.add(o); this.proxies.push(o);
    return o;
  }
  dispose() { for (const g of this.own) g.dispose(); for (const o of this.inst || []) o.dispose(); this.root.removeFromParent(); }
}

// ---------- belts and chains ----------
const TOOTH = 2;                      // GT2 pitch, mm
// a closed band (rectangular section: thickness along the outward normal, width along the axle) following the path
function bandGeometry(path, inner, outer, width) {
  const n = Math.max(48, Math.ceil(path.L / 1.5)), pos = [], idx = [];
  for (let k = 0; k <= n; k++) {
    const p = path.at((k / n) * path.L), { n: N, w: W } = section(p);
    for (const [o, w] of [[outer, -width / 2], [outer, width / 2], [inner, width / 2], [inner, -width / 2]]) {
      pos.push(p.x + N[0] * o + W[0] * w, p.y + N[1] * o + W[1] * w, N[2] * o + W[2] * w);
    }
  }
  for (let k = 0; k < n; k++) for (let f = 0; f < 4; f++) {
    const a = k * 4 + f, b = k * 4 + ((f + 1) % 4), c = a + 4, d = b + 4;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function beltView(link, lp) {
  const v = new LinkView(link), { m, dist } = planeFrame(lp.a, lp.b, lp.axis);
  const g = new THREE.Group(); g.matrixAutoUpdate = false; g.matrix.copy(m); v.root.add(g);
  const path = new BeltPath(dist, lp.ra, lp.rb, lp.crossed);
  v.path = path;
  if (link.type === 'belt') {
    v.mesh(v.owned(bandGeometry(path, -0.4, 0.6, 6)), M.belt(), g);
    const n = Math.floor(path.L / TOOTH);
    const teeth = new THREE.InstancedMesh(cached('gt2tooth', () => new THREE.BoxGeometry(1.1, 0.75, 6)), M.rubber(), n);
    teeth.castShadow = true; teeth.userData.lid = link.id; teeth.frustumCulled = false;
    g.add(teeth); v.inst = [teeth]; v.teeth = teeth;
    v.proxy(v.owned(bandGeometry(path, -1.5, 1.6, 7)), g);
  } else {
    const n = Math.max(2, lp.length || Math.round(path.L / 6.35));
    const rollers = new THREE.InstancedMesh(cached('roller', () => new THREE.CylinderGeometry(1.65, 1.65, 3.2, 12).rotateX(Math.PI / 2)), M.steel(), n);
    const pins = new THREE.InstancedMesh(cached('chainpin', () => new THREE.CylinderGeometry(0.9, 0.9, 7.4, 8).rotateX(Math.PI / 2)), M.steel(), n);
    const plates = new THREE.InstancedMesh(chainPlateGeometry(), M.dark(), 2 * n);
    for (const o of [rollers, pins, plates]) { o.castShadow = true; o.userData.lid = link.id; o.frustumCulled = false; g.add(o); }
    v.inst = [rollers, pins, plates]; Object.assign(v, { rollers, pins, plates, links: n });
    v.proxy(v.owned(bandGeometry(path, -3, 3, 7)), g);
  }
  v.update = p => placeBelt(v, p.run || 0);
  v.update(lp);
  return v;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(0, 0, 1), _w = new THREE.Vector3();
// a right-handed frame at a path point (x along travel, y across the belt's thickness), `off` mm along y
function frameAt(p, off) {
  const { n } = section(p);
  _x.set(p.tx, p.ty, 0); _y.set(n[0], n[1], n[2]); _w.crossVectors(_x, _y);
  _m.makeBasis(_x, _y, _w);
  _m.setPosition(p.x + n[0] * off, p.y + n[1] * off, n[2] * off);
  return _m;
}
function placeBelt(v, run) {
  const path = v.path;
  if (v.teeth) {
    const n = v.teeth.count, off = ((run % TOOTH) + TOOTH) % TOOTH;
    for (let k = 0; k < n; k++) v.teeth.setMatrixAt(k, frameAt(path.at(off + k * TOOTH), -0.78));
    v.teeth.instanceMatrix.needsUpdate = true;
    return;
  }
  const n = v.links, step = path.L / n, off = ((run % (2 * step)) + 2 * step) % (2 * step);
  for (let k = 0; k < n; k++) {
    const p = path.at(off + k * step), q = path.at(off + (k + 1) * step);
    v.rollers.setMatrixAt(k, frameAt(p, 0)); v.pins.setMatrixAt(k, frameAt(p, 0));
    // plates join this pin to the next one; inner and outer pairs alternate
    _p.set((p.x + q.x) / 2, (p.y + q.y) / 2, 0);
    _q.setFromAxisAngle(_z, Math.atan2(q.y - p.y, q.x - p.x));
    const w = k % 2 ? 2.75 : 1.95;
    for (const [j, s] of [[0, -1], [1, 1]]) { _p.z = s * w - 0.375; _m.compose(_p, _q, _s); v.plates.setMatrixAt(2 * k + j, _m); }
  }
  for (const o of v.inst) o.instanceMatrix.needsUpdate = true;
}

// ---------- rods and ropes ----------
// the rod sits in front of the crank arms, joined to their pins (see the arm models)
const ROD_Z = 2;
function rodView(link, lp) {
  const v = new LinkView(link);
  const g = new THREE.Group(); v.root.add(g);
  v.mesh(linkGeometry(lp.len), M.alu(), g);
  v.proxy(cached(`rodpx:${lp.len.toFixed(1)}`, () => new THREE.BoxGeometry(lp.len + 8, 8, 5).translate(lp.len / 2, 0, 0)), g);
  v.update = p => { g.position.set(p.a[0], p.a[1], p.a[2] + ROD_Z); g.rotation.z = Math.atan2(p.b[1] - p.a[1], p.b[0] - p.a[0]); };
  v.update(lp);
  return v;
}
const UP = new THREE.Vector3(0, 1, 0);
// a taut rope is a straight line from the drum to the hook; a slack one (weight resting on the floor) bows out to
// the side it hangs on, by as much as the extra rope needs (a parabola of sag s over chord L is ≈ L + 8s²/3L long)
function ropeView(link, lp) {
  const v = new LinkView(link);
  const rope = v.mesh(cached('rope', () => new THREE.CylinderGeometry(0.75, 0.75, 1, 8).translate(0, 0.5, 0)), M.rope());
  const px = v.proxy(cached('ropepx', () => new THREE.CylinderGeometry(3, 3, 1, 6).translate(0, 0.5, 0)));
  const loose = v.mesh(new THREE.BufferGeometry(), M.rope());
  const dir = new THREE.Vector3();
  let shown = -1;
  v.update = p => {
    dir.set(p.hook[0] - p.top[0], p.hook[1] - p.top[1], p.hook[2] - p.top[2]);
    const L = Math.max(0.5, dir.length()), slack = p.slack > 0.5 ? p.slack : 0;
    for (const o of [rope, px]) { o.position.set(...p.top); o.quaternion.setFromUnitVectors(UP, dir.clone().normalize()); o.scale.set(1, L, 1); }
    rope.visible = !slack; loose.visible = !!slack;
    if (!slack || Math.abs(slack - shown) < 0.2) return;
    shown = slack;
    const sag = Math.min(0.45 * L, Math.sqrt((3 * L * slack) / 8)), a = new THREE.Vector3(...p.top), b = new THREE.Vector3(...p.hook);
    const mid = a.clone().lerp(b, 0.5).add(new THREE.Vector3(p.side * 2 * sag, 0, 0));
    loose.geometry.dispose();
    loose.geometry = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, mid, b), 24, 0.75, 6, false);
  };
  const dispose = v.dispose.bind(v);
  v.dispose = () => { loose.geometry.dispose(); dispose(); };
  v.update(lp);
  return v;
}

// key: rebuild a link's view when this changes
export function linkKey(link, lp) {
  if (!lp) return '';
  const r = v => v.map(x => x.toFixed(2)).join(',');
  if (lp.kind === 'rod') return `rod:${lp.len.toFixed(2)}`;
  if (lp.kind === 'rope') return 'rope';
  return `${lp.kind}:${r(lp.a)}:${r(lp.b)}:${lp.ra.toFixed(2)}:${lp.rb.toFixed(2)}:${lp.crossed}:${lp.axis}:${lp.length}`;
}
export function createLinkView(link, lp) {
  if (!lp) return null;
  if (lp.kind === 'rod') return rodView(link, lp);
  if (lp.kind === 'rope') return ropeView(link, lp);
  return beltView(link, lp);
}
