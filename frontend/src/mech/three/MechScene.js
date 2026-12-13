// Mechanics Lab — the 3D workshop: renderer and effects, the orbit camera, part and link views driven by the
// simulation, the ghost and mesh hints while placing, picking, outlines and the labels over axles.
// Units are millimetres; the build wall is the XY plane (front face z = 0), +y is up.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutlinePass } from 'three/examples/jsm/postprocessing/OutlinePass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { WALL, PITCH, layerZ, pointOf } from '../engine/index.js';
import { createView, applyPose, PICK_LAYER } from './models.js';
import { createLinkView, linkKey } from './links.js';
import { buildWorkshop, BOARD } from './wall.js';
import { phasesFor } from './phase.js';
import { restPose, viewExtras } from './rest.js';
import { frameBox, unionBox } from './frame.js';

const WALL_C = new THREE.Vector3(((WALL.cols - 1) * PITCH) / 2, ((WALL.rows - 1) * PITCH) / 2, 0);
const COL = { sel: 0x3fb6ff, hover: 0xd8e2ec, mesh: 0x3ddc84, err: 0xff5040 };

// ---------- orbit camera with damping: yaw about +y, pitch up from the wall's normal ----------
class CamCtl {
  constructor(cam) {
    this.cam = cam;
    this.goal = { target: WALL_C.clone(), r: 700, yaw: 0, pitch: 0.15 };
    this.cur = { target: WALL_C.clone(), r: 700, yaw: 0, pitch: 0.15 };
  }
  orbit(dx, dy) {
    this.goal.yaw -= dx * 0.005;
    this.goal.pitch = Math.max(-1.3, Math.min(1.35, this.goal.pitch + dy * 0.004));
  }
  pan(dx, dy, h) {
    const g = this.goal, k = (2 * g.r * Math.tan((this.cam.fov * Math.PI) / 360)) / h;
    const right = new THREE.Vector3(Math.cos(g.yaw), 0, -Math.sin(g.yaw));
    const up = new THREE.Vector3(-Math.sin(g.pitch) * Math.sin(g.yaw), Math.cos(g.pitch), -Math.sin(g.pitch) * Math.cos(g.yaw));
    g.target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
  }
  zoom(f, toward) {
    const g = this.goal, r1 = Math.max(45, Math.min(2600, g.r * f));
    if (toward) g.target.lerp(toward, 1 - r1 / g.r);
    g.r = r1;
  }
  set(target, r, yaw, pitch, snap = false) {
    const g = this.goal;
    g.target.copy(target); g.r = r; g.pitch = pitch;
    g.yaw = this.cur.yaw + Math.atan2(Math.sin(yaw - this.cur.yaw), Math.cos(yaw - this.cur.yaw));   // the short way round
    if (snap) { this.cur.target.copy(target); Object.assign(this.cur, { r, yaw: g.yaw, pitch }); }
  }
  // → true while the camera is still gliding
  update(dt) {
    const k = 1 - Math.exp(-dt * 12), c = this.cur, g = this.goal;
    const moving = c.target.distanceToSquared(g.target) > 1e-4 || Math.abs(g.r - c.r) > 0.01 || Math.abs(g.yaw - c.yaw) > 1e-5 || Math.abs(g.pitch - c.pitch) > 1e-5;
    c.target.lerp(g.target, k); c.r += (g.r - c.r) * k; c.yaw += (g.yaw - c.yaw) * k; c.pitch += (g.pitch - c.pitch) * k;
    const cp = Math.cos(c.pitch);
    this.cam.position.set(c.target.x + c.r * Math.sin(c.yaw) * cp, c.target.y + c.r * Math.sin(c.pitch), c.target.z + c.r * Math.cos(c.yaw) * cp);
    this.cam.lookAt(c.target);
    return moving;
  }
}

const tintMat = color => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.25, roughness: 0.5, metalness: 0.1, transparent: true, opacity: 0.55, depthWrite: false });

export class MechScene {
  constructor(el, lab) {
    this.el = el; this.lab = lab;
    const R = this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
    R.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFShadowMap;
    // shadows are re-rendered only when something moved, not every frame
    R.shadowMap.autoUpdate = false; this.shadowT = 0;
    R.toneMapping = THREE.NeutralToneMapping; R.toneMappingExposure = 1.0;
    R.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(R.domElement);
    R.domElement.className = 'mech-canvas';
    R.domElement.style.touchAction = 'none';
    R.domElement.setAttribute('aria-label', '3D build wall. Pick a part from the catalog, then click a hole to place it. Drag empty space to turn the view, scroll to zoom.');

    const S = this.scene = new THREE.Scene();
    S.background = new THREE.Color(0x1b1f24);
    S.fog = new THREE.Fog(0x1b1f24, 1600, 4200);
    const pm = new THREE.PMREMGenerator(R);
    S.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    S.environmentIntensity = 0.32;
    pm.dispose();

    this.cam = new THREE.PerspectiveCamera(34, 1, 2, 9000);
    this.ctl = new CamCtl(this.cam);

    // lights: a warm key from the upper left casting shadows onto the wall, a cool fill, and a rim behind the wall
    S.add(new THREE.HemisphereLight(0xe8eefc, 0x2a2622, 0.55));
    const key = this.key = new THREE.DirectionalLight(0xfff1e0, 1.9);
    key.position.set(WALL_C.x - 260, WALL_C.y + 420, 560); key.target.position.copy(WALL_C);
    key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
    const sc = key.shadow.camera, hw = (BOARD.x1 - BOARD.x0) / 2 + 60;
    Object.assign(sc, { left: -hw, right: hw, top: hw, bottom: -hw, near: 100, far: 1800 });
    sc.updateProjectionMatrix();
    key.shadow.bias = -0.0004; key.shadow.normalBias = 0.25; key.shadow.radius = 3;
    S.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xcfe0ff, 0.55); fill.position.set(WALL_C.x + 500, WALL_C.y + 100, 400); S.add(fill);
    const rim = new THREE.DirectionalLight(0xdfe8ff, 0.8); rim.position.set(WALL_C.x + 200, WALL_C.y + 300, -600); S.add(rim);

    S.add(buildWorkshop(R).group);
    this.partsG = new THREE.Group(); this.linksG = new THREE.Group(); S.add(this.partsG, this.linksG);
    this.views = new Map(); this.linkViews = new Map(); this.pickables = [];

    // placing aids: the active layer's plane, the snap ring, mesh-hint dots, the link being drawn
    const flat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    this.layerPlane = new THREE.Mesh(new THREE.PlaneGeometry(WALL.cols * PITCH, WALL.rows * PITCH), flat(0x3fb6ff, 0.06));
    this.layerPlane.position.copy(WALL_C);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(2.6, 3.6, 32), flat(0x3fb6ff, 0.95));
    this.dots = new THREE.InstancedMesh(new THREE.CircleGeometry(1.7, 20), flat(COL.mesh, 0.9), 96); this.dots.count = 0;
    const lg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]);
    this.linkLine = new THREE.Line(lg, new THREE.LineDashedMaterial({ color: 0xffd640, dashSize: 4, gapSize: 3, transparent: true, depthTest: false, toneMapped: false }));
    this.linkLine.renderOrder = 9;
    for (const o of [this.layerPlane, this.ring, this.dots, this.linkLine]) { o.visible = false; o.frustumCulled = false; o.renderOrder = o.renderOrder || 4; S.add(o); }
    this.ghost = null; this.ghostKey = '';
    this.ghostMats = { ok: tintMat(COL.mesh), bad: tintMat(COL.err), plain: tintMat(0xb8d8f0) };

    // labels over axles (plain DOM, positioned every frame)
    this.labelsEl = document.createElement('div'); this.labelsEl.className = 'mech-labels'; el.appendChild(this.labelsEl);
    this.labels = new Map();

    // post-processing: MSAA target → render → outlines (selection, problems) → soft bloom → tone mapping
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    const C = this.composer = new EffectComposer(R, rt);
    C.addPass(new RenderPass(S, this.cam));
    const outline = (color, strength) => {
      const o = new OutlinePass(new THREE.Vector2(4, 4), S, this.cam);
      Object.assign(o, { edgeStrength: strength, edgeGlow: 0.15, edgeThickness: 1.2, pulsePeriod: 0, enabled: false });
      o.visibleEdgeColor.set(color); o.hiddenEdgeColor.set(new THREE.Color(color).multiplyScalar(0.35));
      C.addPass(o);
      return o;
    };
    this.outline = outline(COL.sel, 4);
    this.errOutline = outline(COL.err, 3);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.2, 0.35, 2.4);
    const bloomSize = this.bloom.setSize.bind(this.bloom);   // the glow is soft anyway: half resolution
    this.bloom.setSize = (w, h) => bloomSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    C.addPass(this.bloom);
    C.addPass(new OutputPass());

    this.ray = new THREE.Raycaster(); this.ray.layers.set(PICK_LAYER);
    this.ptrs = new Map(); this.pinch = null; this.down = null; this.moveEv = null;
    this.last = performance.now(); this.dirty = true; this.designDirty = true; this.hoverDirty = true; this.tickDirty = true;
    this.offs = [
      lab.subscribe('design', () => { this.designDirty = true; this.dirty = true; }),
      lab.subscribe('hover', () => { this.hoverDirty = true; this.dirty = true; }),
      lab.subscribe('ui', () => { this.hoverDirty = true; this.dirty = true; }),
      lab.subscribe('tick', () => { this.tickDirty = true; this.dirty = true; }),
      lab.subscribe('cam', () => this.applyCam(lab.camReq?.kind)),
    ];
    this.bind();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el);
    this.resize();
    this.syncViews();
    this.applyCam('fit', true);
    this.raf = requestAnimationFrame(t => this.loop(t));
  }

  dispose() {
    cancelAnimationFrame(this.raf); this.ro.disconnect(); this.offs.forEach(f => f());
    for (const v of this.views.values()) v.view.dispose();
    for (const v of this.linkViews.values()) v.view.dispose();
    if (this.ghost) this.ghost.dispose();
    this.composer.dispose?.();
    this.renderer.dispose(); this.renderer.domElement.remove(); this.labelsEl.remove();
  }
  resize() {
    const w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px'; this.renderer.domElement.style.height = h + 'px';
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    if (this.camAuto) this.applyCam(this.camAuto, true);
    this.dirty = true;
  }

  // ---------- camera presets ----------
  // the box around what is drawn of some parts (default: every part and link). The invisible pick boxes are left
  // out: a motor's reaches 70 mm along its shaft, past the motor itself. With `front`, only what shows in front of the
  // wall (unionBox).
  bounds(ids, { front = false } = {}) {
    const boxes = [], b = new THREE.Box3();
    const views = ids ? ids.map(id => this.views.get(id) || this.linkViews.get(id)).filter(Boolean) : [...this.views.values(), ...this.linkViews.values()];
    for (const v of views) {
      v.view.root.updateWorldMatrix(true, true);
      v.view.root.traverseVisible(o => {
        if (!o.isMesh || o.material?.visible === false || !o.geometry) return;
        b.setFromObject(o); if (!b.isEmpty()) boxes.push([b.min.toArray(), b.max.toArray()]);
      });
    }
    const u = unionBox(boxes, { front });
    return u ? new THREE.Box3(new THREE.Vector3(...u[0]), new THREE.Vector3(...u[1])) : new THREE.Box3();
  }
  applyCam(kind = 'fit', snap = false) {
    this.syncDesign();                        // a request right after a design change must measure the new parts
    const lab = this.lab, vf = (this.cam.fov * Math.PI) / 180, hf = 2 * Math.atan(Math.tan(vf / 2) * this.cam.aspect);
    const fitR = (w, h) => Math.max(h / 2 / Math.tan(vf / 2), w / 2 / Math.tan(hf / 2));
    if (kind === 'focus') {
      const ids = lab.focus ? lab.focus.parts : lab.sel ? [lab.sel] : [];
      const box = this.bounds(ids);
      if (box.isEmpty()) return;
      const s = box.getSize(new THREE.Vector3());
      this.ctl.set(box.getCenter(new THREE.Vector3()), Math.max(140, fitR(s.x, s.y) * 1.8), this.ctl.goal.yaw, this.ctl.goal.pitch, snap);
      this.camAuto = null; this.dirty = true;
      return;
    }
    let box = kind === 'front' ? new THREE.Box3() : this.bounds(undefined, { front: true });
    if (kind !== 'front' && box.isEmpty()) box = this.bounds();   // everything is behind the wall
    if (box.isEmpty()) box = new THREE.Box3(new THREE.Vector3(BOARD.x0, BOARD.y0, 0), new THREE.Vector3(BOARD.x1, BOARD.y1, 30));
    if (kind === 'front') {
      box.expandByScalar(18);
      const s = box.getSize(new THREE.Vector3());
      this.ctl.set(box.getCenter(new THREE.Vector3()), fitR(s.x, s.y) * 1.04 + s.z, 0, 0, snap);
    } else {
      // what shows in front of the wall just fits as seen from this angle, with a margin; a small design still shows a
      // little wall around it to build on (at least 64 mm across on a phone held upright: 8 holes, each about 40 px
      // there, big enough to tap), and as little as possible past the board's edge
      const [yaw, pitch] = [0.3, 0.2], [minW, minH] = this.cam.aspect < 0.8 ? [64, 96] : [96, 64];
      const f = frameBox(box.min.toArray(), box.max.toArray(), { yaw, pitch, fov: this.cam.fov, aspect: this.cam.aspect, fill: 0.84, minW, minH });
      const r = Math.max(120, f.r), c = new THREE.Vector3(...f.target);
      const hw = r * Math.tan(hf / 2) * 0.85, hh = r * Math.tan(vf / 2) * 0.85;
      const clamp = (v, lo, hi) => (lo < hi ? Math.min(hi, Math.max(lo, v)) : v);
      c.set(clamp(c.x, BOARD.x0 + hw, BOARD.x1 - hw), clamp(c.y, BOARD.y0 + hh, BOARD.y1 - hh), Math.max(0, c.z));
      this.ctl.set(c, r, yaw, pitch, snap);
    }
    this.camAuto = kind;                    // until the user moves the camera, resizing refits the view
    this.dirty = true;
  }

  // ---------- views of parts and links ----------
  syncDesign() {
    if (this.designDirty) { this.syncViews(); this.syncLabels(); this.tickDirty = true; }
  }
  syncViews() {
    const lab = this.lab, sim = lab.sim, design = lab.design;
    const phases = phasesFor(sim), meshes = sim.analysis.meshes, seen = new Set();
    for (const p of design.parts) {
      const pose = sim.pose(p.id) || restPose(design, p);
      const { ex, key } = viewExtras(design, p, pose, phases.get(p.id), meshes);
      let v = this.views.get(p.id);
      if (!v || v.key !== key) {
        if (v) v.view.dispose();
        v = { view: createView(p, ex), key, id: p.id };
        this.partsG.add(v.view.root); this.views.set(p.id, v);
      }
      v.rest = sim.pose(p.id) ? null : pose;
      seen.add(p.id);
    }
    for (const [id, v] of this.views) if (!seen.has(id)) { v.view.dispose(); this.views.delete(id); }
    seen.clear();
    for (const l of design.links || []) {
      const lp = sim.linkPose(l.id), key = lp ? linkKey(l, lp) : `broken:${l.a}:${l.b}:${JSON.stringify([this.part(l.a)?.at, this.part(l.b)?.at])}`;
      let v = this.linkViews.get(l.id);
      if (!v || v.key !== key) {
        if (v) v.view.dispose();
        v = { view: lp ? createLinkView(l, lp) : this.brokenLink(l), key, id: l.id, live: !!lp };
        this.linksG.add(v.view.root); this.linkViews.set(l.id, v);
      }
      seen.add(l.id);
    }
    for (const [id, v] of this.linkViews) if (!seen.has(id)) { v.view.dispose(); this.linkViews.delete(id); }
    this.pickables = [...this.views.values(), ...this.linkViews.values()].flatMap(v => v.view.proxies);
    this.errIds = new Set(lab.problems.filter(p => p.level === 'error').flatMap(p => p.parts));
    this.designDirty = false; this.shadowDirty = true;
    this.updatePoses();
  }
  part(id) { return this.lab.part(id); }
  // a link the engine couldn't use (wrong parts, not lined up): a red line between its ends, so it can be found
  brokenLink(l) {
    const a = this.part(l.a), b = this.part(l.b), root = new THREE.Group();
    const view = { root, proxies: [], dispose: () => { root.removeFromParent(); geo.dispose(); } };
    const pa = a ? new THREE.Vector3(...pointOf(a.at)) : new THREE.Vector3(), pb = b ? new THREE.Vector3(...pointOf(b.at)) : pa.clone();
    const d = pb.clone().sub(pa), L = Math.max(1, d.length());
    const geo = new THREE.CylinderGeometry(0.8, 0.8, L, 8).translate(0, L / 2, 0);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: COL.err, toneMapped: false }));
    const px = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, L, 6).translate(0, L / 2, 0), new THREE.MeshBasicMaterial({ visible: false }));
    for (const o of [m, px]) { o.position.copy(pa); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); o.userData.lid = l.id; root.add(o); }
    px.layers.set(PICK_LAYER); px.userData.proxy = true; view.proxies.push(px);
    const g0 = view.dispose; view.dispose = () => { g0(); px.geometry.dispose(); m.material.dispose(); };
    return view;
  }
  updatePoses() {
    const sim = this.lab.sim;
    for (const v of this.views.values()) applyPose(v.view, v.rest || sim.pose(v.id));
    for (const v of this.linkViews.values()) if (v.live) { const lp = sim.linkPose(v.id); if (lp) v.view.update(lp); }
  }

  // ---------- the ghost, placing aids and outlines ----------
  syncGhost() {
    const lab = this.lab, g = lab.ghost;
    const key = g ? JSON.stringify([g.part, g.ok, g.meshes.length > 0]) : '';
    if (key !== this.ghostKey) {
      this.ghostKey = key;
      if (this.ghost) { this.ghost.dispose(); this.ghost = null; }
      if (g) {
        const pose = restPose(lab.design, g.part);
        const view = createView({ ...g.part, id: g.part.id || '' }, viewExtras(lab.design, g.part, pose).ex);
        const mat = !g.ok ? this.ghostMats.bad : g.meshes.length ? this.ghostMats.ok : this.ghostMats.plain;
        view.root.traverse(o => { if (o.isMesh && !o.userData.proxy) { o.material = mat; o.castShadow = false; o.renderOrder = 6; } });
        for (const px of view.proxies) px.layers.disable(PICK_LAYER);
        applyPose(view, pose);
        this.scene.add(view.root);
        this.ghost = view;
      }
    }
    // hide a part while it is being dragged to a new spot
    const moving = g?.move ? g.part.id : null;
    for (const v of this.views.values()) v.view.root.visible = v.id !== moving;
  }
  markers() {
    const lab = this.lab, t = lab.tool, g = lab.ghost;
    const placing = t?.kind === 'part' && !(t.type === 'axle' && (t.axis || 'z') === 'z');
    const z = layerZ(lab.layer);
    this.layerPlane.visible = placing;
    this.layerPlane.position.z = z - 0.05;
    this.ring.visible = !!g;
    if (g) { const p = pointOf(g.part.at); this.ring.position.set(p[0], p[1], (t?.type === 'axle' && (t.axis || 'z') === 'z') || g.move ? p[2] + 4.2 : z + 4.2); }
    const m = new THREE.Matrix4();
    this.dots.count = 0;
    if (t?.kind === 'part') for (const s of lab.spots.slice(0, 96)) { m.makeTranslation(s.i * PITCH, s.j * PITCH, z + 4.4); this.dots.setMatrixAt(this.dots.count++, m); }
    this.dots.instanceMatrix.needsUpdate = true;
    this.dots.visible = this.dots.count > 0;
    // the link being drawn: from its first part to the pointer
    const first = t?.kind === 'link' && t.first ? this.views.get(t.first) : null;
    const hit = lab.hover?.hit;
    this.linkLine.visible = false;
    if (first && hit) {
      const a = new THREE.Box3().setFromObject(first.view.body).getCenter(new THREE.Vector3());
      const hv = lab.hover.partId && this.views.get(lab.hover.partId);
      let b = hv ? new THREE.Box3().setFromObject(hv.view.body).getCenter(new THREE.Vector3()) : null;
      if (!b) {
        const o = new THREE.Vector3(...hit.ray.o), d = new THREE.Vector3(...hit.ray.d), tt = d.z ? (a.z - o.z) / d.z : -1;
        if (tt > 0) b = o.addScaledVector(d, tt);
      }
      if (b) {
        this.linkLine.geometry.setFromPoints([a, b]); this.linkLine.computeLineDistances();
        this.linkLine.visible = true;
      }
    }
  }
  outlines() {
    const lab = this.lab, g = lab.ghost, roots = ids => ids.map(id => (this.views.get(id) || this.linkViews.get(id))?.view.root).filter(Boolean);
    let sel = [], color = COL.sel, strength = 4;
    if (g?.meshes.length) { sel = roots(g.meshes.map(m => m.with)); color = COL.mesh; strength = 3; }
    else if (lab.sel) sel = roots([lab.sel]);
    else if (!lab.tool && (lab.hover?.partId || lab.hover?.linkId)) { sel = roots([lab.hover.partId || lab.hover.linkId]); color = COL.hover; strength = 2.2; }
    else if (lab.tool?.kind === 'link' && lab.tool.first) sel = roots([lab.tool.first]);
    this.outline.selectedObjects = sel; this.outline.enabled = sel.length > 0;
    this.outline.visibleEdgeColor.set(color); this.outline.edgeStrength = strength;
    const err = lab.focus ? lab.focus.parts : [...(this.errIds || [])];
    const errRoots = roots(err.filter(id => id !== lab.sel));
    this.errOutline.selectedObjects = errRoots; this.errOutline.enabled = errRoots.length > 0;
    this.errOutline.edgeStrength = lab.focus ? 5 : 2.4;
  }

  // ---------- labels over axles: "A1 · 30 rpm" (this.labels: id → { el, turning, w, h }) ----------
  syncLabels() {
    const lab = this.lab, show = lab.labels, seen = new Set();
    if (show) for (const p of lab.design.parts) {
      if (p.type !== 'axle') continue;
      if (!this.labels.has(p.id)) {
        const el = document.createElement('div'); el.className = 'mech-label'; this.labelsEl.appendChild(el);
        this.labels.set(p.id, { el, turning: false, w: 0, h: 0 });
      }
      seen.add(p.id);
    }
    for (const [id, l] of this.labels) if (!seen.has(id)) { l.el.remove(); this.labels.delete(id); }
  }
  labelText() {
    const sim = this.lab.sim;
    for (const [id, l] of this.labels) {
      const s = sim.state(id), rpm = s ? Math.abs(s.rpm) : 0;
      const txt = s && rpm >= 0.05 ? `${id} · ${rpm < 10 ? rpm.toFixed(1) : Math.round(rpm)} rpm` : id;
      if (l.el.textContent !== txt) { l.el.textContent = txt; l.w = 0; }      // measured again when next placed
      l.turning = rpm >= 0.05;
      l.el.classList.toggle('mech-label-on', l.turning);
      l.el.classList.toggle('mech-label-sel', id === this.lab.sel);
    }
  }
  placeLabels() {
    const v = new THREE.Vector3(), sel = this.lab.sel, placed = [];
    // the selected axle's label first, then turning ones; a label that would cover one already shown is hidden,
    // so close axles don't pile their labels up
    const rank = ([id, l]) => (id === sel ? 0 : l.turning ? 1 : 2);
    for (const [id, l] of [...this.labels].sort((a, b) => rank(a) - rank(b))) {
      const el = l.el, pv = this.views.get(id), ps = pv && (pv.rest || this.lab.sim.pose(id));
      if (!ps) { el.style.display = 'none'; continue; }
      // the front end of an axle through the wall, the middle of one along it, a little above
      if (ps.axis === 'z') v.set(ps.p1[0], ps.p1[1] + 5, ps.p1[2] + 2);
      else v.set((ps.p0[0] + ps.p1[0]) / 2, (ps.p0[1] + ps.p1[1]) / 2 + 8, ps.p0[2] + 2);
      v.project(this.cam);
      if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) { el.style.display = 'none'; continue; }
      if (!l.w) { el.style.display = ''; l.w = el.offsetWidth || 60; l.h = el.offsetHeight || 18; }
      const x = ((v.x + 1) / 2) * this.w, y = ((1 - v.y) / 2) * this.h, r = [x - l.w / 2, y - l.h, x + l.w / 2, y];
      const covers = placed.some(b => r[0] < b[2] + 2 && r[2] > b[0] - 2 && r[1] < b[3] + 1 && r[3] > b[1] - 1);
      el.style.display = covers ? 'none' : '';
      if (covers) continue;
      placed.push(r);
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    }
  }

  // ---------- pointer ----------
  hitAt(cx, cy) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), this.cam);
    const o = this.ray.ray.origin, d = this.ray.ray.direction;
    const hit = { ray: { o: [o.x, o.y, o.z], d: [d.x, d.y, d.z] }, part: null, link: null, point: null };
    const h = this.ray.intersectObjects(this.pickables, false)[0];
    if (h) { hit.part = h.object.userData.pid || null; hit.link = h.object.userData.lid || null; hit.point = h.point; }
    return hit;
  }
  bind() {
    const el = this.renderer.domElement, lab = this.lab;
    el.addEventListener('pointerdown', e => {
      el.setPointerCapture(e.pointerId);
      this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.ptrs.size === 2) {
        if (this.down?.mode === 'part') lab.pointerUp(null, { moved: true });
        const [a, b] = [...this.ptrs.values()];
        this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        this.down = null;
        return;
      }
      const hit = this.hitAt(e.clientX, e.clientY);
      const pan = e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey && !lab.tool);
      const mode = pan ? 'pan' : lab.pointerDown(hit, e.button);
      this.down = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, mode, moved: false };
      this.dirty = true;
    });
    el.addEventListener('pointermove', e => {
      if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch && this.ptrs.size === 2) {
        const [a, b] = [...this.ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
        this.ctl.zoom(this.pinch.d / Math.max(1, d)); this.ctl.pan(x - this.pinch.x, y - this.pinch.y, this.h);
        this.pinch = { d, x, y }; this.camAuto = null; this.dirty = true;
        return;
      }
      const D = this.down;
      if (D) {
        if (!D.moved && Math.hypot(e.clientX - D.x, e.clientY - D.y) > 4) D.moved = true;
        const dx = e.clientX - D.lx, dy = e.clientY - D.ly;
        D.lx = e.clientX; D.ly = e.clientY;
        if (D.mode === 'part') { this.moveEv = e; return; }
        if (D.moved) {
          if (D.mode === 'pan') this.ctl.pan(dx, dy, this.h); else this.ctl.orbit(dx, dy);
          this.camAuto = null; this.dirty = true;
          return;
        }
      }
      this.moveEv = e;                                  // hover: handled once per frame in the loop
    });
    const up = e => {
      this.ptrs.delete(e.pointerId);
      if (this.pinch) { if (this.ptrs.size < 2) this.pinch = null; return; }
      const D = this.down; this.down = null;
      if (!D) return;
      const hit = this.hitAt(e.clientX, e.clientY);
      if (D.mode === 'pan') return;
      lab.pointerUp(hit, { moved: D.mode !== 'part' && D.moved });
      this.dirty = true;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', e => { this.ptrs.delete(e.pointerId); this.pinch = null; if (this.down?.mode === 'part') lab.pointerUp(null, { moved: true }); this.down = null; });
    el.addEventListener('pointerleave', () => { if (!this.down) { this.moveEv = null; lab.pointerLeave(); } });
    // coming back over the wall (after a dialog or a panel) shows the ghost again without waiting for a move
    el.addEventListener('pointerenter', e => { if (!this.down) this.moveEv = e; });
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('dblclick', e => {
      const hit = this.hitAt(e.clientX, e.clientY), id = hit.part || hit.link;
      if (id && !lab.tool) { lab.select(id); lab.camera('focus'); }
    });
    el.addEventListener('wheel', e => {
      e.preventDefault();
      const hit = this.hitAt(e.clientX, e.clientY);
      // zoom toward what is under the pointer (a part, else the wall)
      let toward = hit.point;
      if (!toward) {
        const o = new THREE.Vector3(...hit.ray.o), d = new THREE.Vector3(...hit.ray.d), t = Math.abs(d.z) > 1e-6 ? -o.z / d.z : -1;
        toward = t > 0 ? o.addScaledVector(d, t) : null;
      }
      this.ctl.zoom(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0012)), toward); this.camAuto = null; this.dirty = true;
    }, { passive: false });
  }
  cursor() {
    const lab = this.lab, D = this.down;
    const c = D && D.moved && D.mode !== 'click' ? 'grabbing' : lab.tool ? 'crosshair' : lab.hover?.partId ? (lab.part(lab.hover.partId)?.fixed ? 'pointer' : 'grab') : lab.hover?.linkId ? 'pointer' : 'default';
    if (this.renderer.domElement.style.cursor !== c) this.renderer.domElement.style.cursor = c;
  }

  // ---------- frame ----------
  loop(now) {
    this.raf = requestAnimationFrame(t => this.loop(t));
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    const lab = this.lab;
    if (this.moveEv) { const e = this.moveEv; this.moveEv = null; lab.pointerMove(this.hitAt(e.clientX, e.clientY)); }
    lab.frame(dt);
    this.syncDesign();
    const running = lab.playing;
    if (running) this.updatePoses();
    if (this.hoverDirty) { this.syncGhost(); this.markers(); this.outlines(); this.syncLabels(); this.labelText(); this.hoverDirty = false; }
    if (this.tickDirty) { this.labelText(); this.tickDirty = false; if (!running) this.updatePoses(); }
    this.cursor();
    const gliding = this.ctl.update(dt);
    if (!(running || gliding || this.dirty)) return;   // nothing changed: skip the render (saves battery)
    this.dirty = false;
    if (this.labels.size) this.placeLabels();
    if (this.shadowDirty || (running && now - this.shadowT > 33)) { this.renderer.shadowMap.needsUpdate = true; this.shadowDirty = false; this.shadowT = now; }
    this.composer.render(dt);
  }
}
