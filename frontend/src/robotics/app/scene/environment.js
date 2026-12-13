// Robotics Lab scene — the surroundings, built from the live physics world (phys.world) so what you see is what the
// robots bump into: the workbench with a self-healing cutting mat (procedural mm grid that stays crisp at any zoom)
// and its 40 mm rim, or the arena floor with walls, the black line track, obstacle boxes and loose objects.
// Units mm, mat / floor top at y = 0.
import * as THREE from 'three';

const OBJ_MATS = new Map();
function plasticMat(color) {
  let m = OBJ_MATS.get(color);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0 }); OBJ_MATS.set(color, m); }
  return m;
}

// MeshStandardMaterial plus grid lines drawn in world space: 1 mm (faint, only up close), 10 mm and 100 mm
function gridMaterial({ base, minor, major, mm = true }) {
  const m = new THREE.MeshStandardMaterial({ color: base, roughness: 0.86, metalness: 0 });
  m.onBeforeCompile = sh => {
    sh.uniforms.gMinor = { value: new THREE.Color(minor) };
    sh.uniforms.gMajor = { value: new THREE.Color(major) };
    sh.uniforms.gMm = { value: mm ? 1 : 0 };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGridPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvGridPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vGridPos;
uniform vec3 gMinor; uniform vec3 gMajor; uniform float gMm;
float gridLine(vec2 p, float step, float width) {
  vec2 q = p / step;
  vec2 w = fwidth(q);
  vec2 d = abs(fract(q - 0.5) - 0.5) / max(w, vec2(1e-5));
  float l = 1.0 - min(min(d.x, d.y) / width, 1.0);
  return l * clamp(1.0 - max(w.x, w.y) * 2.5, 0.0, 1.0);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 gp = vGridPos.xz;
  float g1 = gridLine(gp, 1.0, 0.6) * 0.22 * gMm;
  float g10 = gridLine(gp, 10.0, 0.9) * 0.55;
  float g100 = gridLine(gp, 100.0, 1.3);
  diffuseColor.rgb = mix(diffuseColor.rgb, gMinor, max(g1, g10));
  diffuseColor.rgb = mix(diffuseColor.rgb, gMajor, g100 * 0.9);
}`);
  };
  m.customProgramCacheKey = () => `grid:${minor}:${major}:${mm}`;
  return m;
}

function canvasTexture(w, h, draw) {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
// soft wood grain for the bench top and rim
function woodTexture() {
  return canvasTexture(1024, 256, (g, w, h) => {
    g.fillStyle = '#9a7650'; g.fillRect(0, 0, w, h);
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 140; i++) {
      const y = rnd() * h, a = 0.04 + rnd() * 0.07;
      g.strokeStyle = rnd() > 0.5 ? `rgba(60,38,18,${a})` : `rgba(255,236,200,${a * 0.6})`;
      g.lineWidth = 1 + rnd() * 3;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x / 90 + i) * (2 + rnd() * 3));
      g.stroke();
    }
  });
}

function box(w, h, d, mat, x, y, z, { cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = receive;
  return m;
}

// ---------- the line track: a flat ribbon of the given width ----------
function trackMesh(track, mat) {
  const pts = track.points.map(([x, z]) => new THREE.Vector2(x, z));
  if (pts.length < 2) return null;
  // smooth the polyline so corners look like tape laid in curves
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p.x, 0, p.y)), !!track.closed, 'centripetal', 0.2);
  const len = curve.getLength(), n = Math.max(8, Math.ceil(len / 6));
  const half = (track.width || 18) / 2;
  const pos = [], idx = [];
  const P = curve.getSpacedPoints(n);
  for (let i = 0; i <= n; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(n, i + 1)];
    const t = new THREE.Vector3().subVectors(b, a).setY(0).normalize();
    const nx = -t.z, nz = t.x, p = P[i];
    pos.push(p.x + nx * half, 0.25, p.z + nz * half, p.x - nx * half, 0.25, p.z - nz * half);
    // the left edge (+normal side) comes first, so this winding faces up (+Y) whichever way the track runs
    if (i < n) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  return m;
}

// put an object's mesh where the object is (pos in mm, rot in degrees about +Y) → true when it moved
function place(mesh, o) {
  const m = mesh.position, ry = ((o.rot || 0) * Math.PI) / 180;
  if (Math.abs(m.x - o.pos[0]) < 0.005 && Math.abs(m.y - o.pos[1]) < 0.005 && Math.abs(m.z - o.pos[2]) < 0.005 && Math.abs(mesh.rotation.y - ry) < 1e-4) return false;
  m.set(o.pos[0], o.pos[1], o.pos[2]); mesh.rotation.y = ry;
  return true;
}

export class Environment {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group(); this.group.name = 'environment';
    scene.add(this.group);
    this.objects = new THREE.Group(); this.objects.name = 'world-objects';
    scene.add(this.objects);
    this.key = ''; this.objKey = '';
    this.objMeshes = new Map();
    this.wood = woodTexture();
    this.mats = {
      mat: gridMaterial({ base: '#2f5f4f', minor: '#7fb3a0', major: '#d9efe4' }),
      floor: gridMaterial({ base: '#e9e8e3', minor: '#c9c8c2', major: '#b3b2ac', mm: false }),
      wood: new THREE.MeshStandardMaterial({ color: this.wood ? 0xffffff : '#9a7650', map: this.wood, roughness: 0.72 }),
      woodDark: new THREE.MeshStandardMaterial({ color: this.wood ? 0x8a7a68 : '#6e5638', map: this.wood, roughness: 0.78 }),
      wall: new THREE.MeshStandardMaterial({ color: '#d8d4cb', roughness: 0.8 }),
      wallTop: new THREE.MeshStandardMaterial({ color: '#4b4f57', roughness: 0.6 }),
      tape: new THREE.MeshStandardMaterial({ color: '#141518', roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      carton: new THREE.MeshStandardMaterial({ color: '#b88a5a', roughness: 0.85 }),
      cartonTape: new THREE.MeshStandardMaterial({ color: '#d9c39b', roughness: 0.5 }),
      ground: new THREE.MeshStandardMaterial({ color: '#1d2024', roughness: 0.95 }),
    };
    this.bounds = { x0: -800, x1: 800, z0: -450, z1: 450 };
  }

  // rebuild when the world's floor, obstacles or track changed (the same objects as last time: nothing to compare)
  sync(world) {
    if (!world) return false;
    const R = this.refs;
    if (R && R[0] === world.floor && R[1] === world.obstacles && R[2] === world.track) return false;
    this.refs = [world.floor, world.obstacles, world.track];
    const key = JSON.stringify(this.refs);
    if (key === this.key) return false;
    this.key = key;
    for (const c of [...this.group.children]) { this.group.remove(c); c.traverse(o => { if (o.isMesh && o.geometry) o.geometry.dispose(); }); }
    const f = world.floor || { kind: 'bench', w: 1600, d: 900, wallH: 40 };
    const W = f.w, D = f.d, H = f.wallH, T = 50, M = this.mats;
    this.kind = f.kind;
    this.bounds = { x0: -W / 2, x1: W / 2, z0: -D / 2, z1: D / 2 };
    const g = this.group;
    if (f.kind === 'arena') {
      const floor = box(W, 6, D, M.floor, 0, -3, 0, { cast: false });
      g.add(floor);
      for (const [w, d, x, z] of [[W + 2 * T, T, 0, -D / 2 - T / 2], [W + 2 * T, T, 0, D / 2 + T / 2], [T, D, -W / 2 - T / 2, 0], [T, D, W / 2 + T / 2, 0]]) {
        g.add(box(w, H, d, M.wall, x, H / 2, z));
        g.add(box(w + 0.5, 4, d + 0.5, M.wallTop, x, H + 2, z, { cast: false }));
      }
      g.add(box(W + 2 * T + 400, 10, D + 2 * T + 400, M.ground, 0, -11, 0, { cast: false }));
    } else {
      // bench top (wood) with the mat on it and a raised rim all round
      const B = 160;
      g.add(box(W + 2 * T + 2 * B, 36, D + 2 * T + 2 * B, M.woodDark, 0, -2 - 18, 0, { cast: false }));
      g.add(box(W, 2, D, M.mat, 0, -1, 0, { cast: false }));
      for (const [w, d, x, z] of [[W + 2 * T, T, 0, -D / 2 - T / 2], [W + 2 * T, T, 0, D / 2 + T / 2], [T, D, -W / 2 - T / 2, 0], [T, D, W / 2 + T / 2, 0]]) {
        g.add(box(w, H + 2, d, M.wood, x, (H + 2) / 2 - 2, z));
      }
    }
    for (const ob of world.obstacles || []) {
      const h = ob.h || 120;
      g.add(box(ob.w, h, ob.d, M.carton, ob.x, h / 2, ob.z));
      g.add(box(ob.w + 0.4, Math.min(30, h * 0.25), ob.d * 0.25, M.cartonTape, ob.x, h - Math.min(30, h * 0.25) / 2 + 0.2, ob.z, { cast: false }));
    }
    if (world.track) { const t = trackMesh(world.track, M.tape); if (t) g.add(t); }
    return true;
  }

  // loose objects (cubes, balls, cylinders): they move and turn while an arm carries them. The live world keeps
  // one array of objects and moves them in place, so most frames only copy positions.
  syncObjects(world) {
    const list = world?.objects || [];
    let moved = false;
    if (list === this.objList && list.length === this.objN) {
      for (let i = 0; i < list.length; i++) { const e = this.objMeshes.get(list[i].id); if (e && place(e.mesh, list[i])) moved = true; }
      return moved;
    }
    this.objList = list; this.objN = list.length;
    const seen = new Set();
    for (const o of list) {
      seen.add(o.id);
      const key = `${o.kind}|${o.size.join(',')}|${o.color}`;
      let e = this.objMeshes.get(o.id);
      if (!e || e.key !== key) {
        if (e) { this.objects.remove(e.mesh); e.mesh.geometry.dispose(); }
        const [a, b, c] = o.size;
        const geo = o.kind === 'ball' ? new THREE.SphereGeometry(a / 2, 32, 20)
          : o.kind === 'cylinder' ? new THREE.CylinderGeometry(a / 2, a / 2, c, 32)
            : new THREE.BoxGeometry(a, c, b);
        const mesh = new THREE.Mesh(geo, plasticMat(o.color || '#e0533d'));
        mesh.castShadow = true; mesh.receiveShadow = true;
        mesh.userData.objectId = o.id;
        this.objects.add(mesh);
        e = { mesh, key };
        this.objMeshes.set(o.id, e);
        place(mesh, o);
        moved = true;
      }
      if (place(e.mesh, o)) moved = true;
    }
    for (const [id, e] of this.objMeshes) {
      if (seen.has(id)) continue;
      this.objects.remove(e.mesh); e.mesh.geometry.dispose(); this.objMeshes.delete(id); moved = true;
    }
    return moved;
  }

  dispose() {
    for (const grp of [this.group, this.objects]) {
      grp.traverse(o => { if (o.isMesh) o.geometry.dispose(); });
      this.scene.remove(grp);
    }
    for (const m of Object.values(this.mats)) m.dispose();
    this.wood?.dispose();
  }
}
