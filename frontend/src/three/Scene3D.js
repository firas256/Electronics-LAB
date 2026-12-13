// The 3D bench: renderer, camera, picking, part views, ghosts, current flow, probes and effects.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutlinePass } from 'three/examples/jsm/postprocessing/OutlinePass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { PARTS, pinsOf } from '../sim/parts.js';
import { isHole, stripHoles } from '../sim/sim.js';
import { bright } from '../sim/look.js';
import { createPartView, geomKey } from './models.js';
import { Board, buildBench, VoltOverlay, boardExtent, BOARD_H } from './board.js';
import { PROBES, PIN_PEEK_LINGER } from '../game/Game.js';

const HOVER = 0xff6a55, PIN_HL = 0x29c7e6; // hovered hole · hole of the pin pointed at in the pinout drawing

const MATY = -BOARD_H;
const UP = new THREE.Vector3(0, 1, 0);
// Height of a DIP chip's top face above the board (models.js dip(): body from 0.32, 1.25 tall). People aim a chip by
// the body they see, which stands this high: taking the board plane under the pointer instead put the chip up to a
// hole away from the pointer (more towards the sides of the view), so it showed red over holes that looked free.
export const CHIP_TOP = 1.57;
const PLANES = { board: new THREE.Plane(UP, 0), mat: new THREE.Plane(UP, -MATY), chip: new THREE.Plane(UP, -CHIP_TOP) };

// Where a pointer ray meets the board (wx, wy: holes), the mat (mx, my: parts lying on it) and the plane of a chip's top
// face (bx, by). Board units, y = row.
export function rayPoints(ray) {
  const out = { wx: 0, wy: 0, mx: 0, my: 0, bx: undefined, by: undefined }, p = new THREE.Vector3();
  if (ray.intersectPlane(PLANES.board, p)) { out.wx = p.x; out.wy = p.z; }
  if (ray.intersectPlane(PLANES.mat, p)) { out.mx = p.x; out.my = p.z; }
  if (ray.intersectPlane(PLANES.chip, p)) { out.bx = p.x; out.by = p.z; }
  return out;
}

// what the camera frames: the board and any part lying on the mat beside it
export function sceneBounds(sim) {
  const e = boardExtent(sim.cols), b = { x0: e.x0, x1: e.x1, z0: e.z0, z1: e.z1 };
  for (const c of sim.comps) if (c.body) { const box = PARTS[c.type].box; b.x0 = Math.min(b.x0, c.body.x - box.w / 2); b.x1 = Math.max(b.x1, c.body.x + box.w / 2); b.z0 = Math.min(b.z0, c.body.y - box.h / 2); b.z1 = Math.max(b.z1, c.body.y + box.h / 2); }
  return b;
}
// camera preset ('top', or the default 3D view) that fits bounds b → { target, r, phi }
export function framing(b, kind, fovDeg, aspect) {
  const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, W = b.x1 - b.x0 + 3, D = b.z1 - b.z0 + 3;
  const vf = (fovDeg * Math.PI) / 180, hf = 2 * Math.atan(Math.tan(vf / 2) * aspect);
  if (kind === 'top') return { target: new THREE.Vector3(cx, 0, cz), r: Math.max(D / 2 / Math.tan(vf / 2), W / 2 / Math.tan(hf / 2)) * 1.04, phi: 0.001 };
  const phi = 0.7;
  return { target: new THREE.Vector3(cx, -0.5, cz + 0.8), r: Math.max((D * Math.cos(phi) + 6 * Math.sin(phi)) / 2 / Math.tan(vf / 2), W / 2 / Math.tan(hf / 2)) * 1.08, phi };
}

// ---------- orbit camera with damping ----------
export class CamCtl {
  constructor(cam) {
    this.cam = cam;
    this.goal = { target: new THREE.Vector3(15, 0, 8.5), r: 60, theta: 0, phi: 0.72 };
    this.cur = { target: this.goal.target.clone(), r: 60, theta: 0, phi: 0.72 };
  }
  orbit(dx, dy) {
    this.goal.theta -= dx * 0.0055;
    this.goal.phi = Math.max(0.02, Math.min(1.38, this.goal.phi - dy * 0.0045));
  }
  pan(dx, dy, h) {
    const g = this.goal, k = (2 * g.r * Math.tan((this.cam.fov * Math.PI) / 360)) / h;
    const right = new THREE.Vector3(Math.cos(g.theta), 0, -Math.sin(g.theta));
    const fwd = new THREE.Vector3(-Math.sin(g.theta), 0, -Math.cos(g.theta));
    g.target.addScaledVector(right, -dx * k).addScaledVector(fwd, dy * k * (g.phi < 0.3 ? 1 : 1 / Math.max(0.35, Math.cos(g.phi))));
  }
  zoom(f, toward) {
    const g = this.goal, r1 = Math.max(6, Math.min(320, g.r * f));
    if (toward) g.target.lerp(toward, 1 - r1 / g.r);
    g.r = r1;
  }
  set(target, r, phi, theta = 0, snap = false) {
    this.goal.target.copy(target); this.goal.r = r; this.goal.phi = phi; this.goal.theta = theta;
    if (snap) { this.cur.target.copy(target); Object.assign(this.cur, { r, phi, theta }); }
  }
  update(dt) {
    const k = 1 - Math.exp(-dt * 14), c = this.cur, g = this.goal;
    c.target.lerp(g.target, k); c.r += (g.r - c.r) * k; c.phi += (g.phi - c.phi) * k; c.theta += (g.theta - c.theta) * k;
    CamCtl.place(this.cam, c);
  }
  // put a camera where the orbit state s = { target, r, phi, theta } says
  static place(cam, s) {
    const sn = Math.sin(s.phi);
    cam.position.set(s.target.x + s.r * sn * Math.sin(s.theta), s.target.y + s.r * Math.cos(s.phi), s.target.z + s.r * sn * Math.cos(s.theta));
    cam.up.set(s.phi < 0.05 ? -Math.sin(s.theta) : 0, s.phi < 0.05 ? 0 : 1, s.phi < 0.05 ? -Math.cos(s.theta) : 0);
    cam.lookAt(s.target);
    cam.updateMatrixWorld();
  }
}

function softSprite(inner, outer) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, inner); gr.addColorStop(1, outer);
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Scene3D {
  constructor(el, game) {
    this.el = el; this.game = game;
    const R = this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
    R.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFShadowMap; // soft-filtered in this three.js (PCFSoft was folded into it)
    // shadows are re-rendered only when something moved (see loop), not every frame
    R.shadowMap.autoUpdate = false; this.shadowDirty = true; this.shadowT = 0;
    R.toneMapping = THREE.NeutralToneMapping; R.toneMappingExposure = 1.9;
    R.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(R.domElement);
    R.domElement.style.touchAction = 'none';
    R.domElement.setAttribute('aria-label', '3D breadboard. Pick a part from the catalog, then click holes to place it.');

    const S = this.scene = new THREE.Scene();
    S.background = new THREE.Color(0x15181c);
    S.fog = new THREE.Fog(0x15181c, 220, 520);
    const pm = new THREE.PMREMGenerator(R);
    S.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    S.environmentIntensity = 0.2;

    this.cam = new THREE.PerspectiveCamera(32, 1, 0.5, 1200);
    this.ctl = new CamCtl(this.cam);

    // lights
    S.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2420, 0.2));
    const key = this.key = new THREE.DirectionalLight(0xfff3e4, 0.9);
    key.castShadow = true; key.shadow.mapSize.set(4096, 4096);
    key.shadow.bias = -0.0003; key.shadow.normalBias = 0.03; key.shadow.radius = 4;
    S.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xcfe0ff, 0.22); fill.position.set(60, 40, -50); S.add(fill);
    this.ledLights = Array.from({ length: 4 }, () => { const l = new THREE.PointLight(0xffffff, 0, 9, 2); S.add(l); return l; });

    // bench & board
    const bench = buildBench(R); S.add(bench.group); this.bench = bench;
    this.board = new Board(R); S.add(this.board.group);
    this.volt = new VoltOverlay(); S.add(this.volt.mesh);
    this.parts = new THREE.Group(); S.add(this.parts);
    this.views = new Map(); this.pickables = [];

    // markers
    const ringG = new THREE.RingGeometry(0.3, 0.42, 28).rotateX(-Math.PI / 2);
    const mk = (col, op = 0.95) => new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, depthWrite: false, toneMapped: false });
    this.hoverRing = new THREE.Mesh(ringG, mk(HOVER)); this.hoverRing.renderOrder = 5;
    this.pendRing = new THREE.Mesh(ringG, mk(0xffd640)); this.pendRing.renderOrder = 5;
    S.add(this.hoverRing, this.pendRing);
    // the hole of the pin pointed at in the inspector's pinout: a ring and a bobbing arrow, drawn over everything so
    // they show through a chip body
    const pinMat = mk(PIN_HL, 1); pinMat.depthTest = false;
    this.pinRing = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.56, 32).rotateX(-Math.PI / 2), pinMat);
    this.pinArrow = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.1, 20).rotateX(Math.PI).translate(0, 0.55, 0), pinMat);
    for (const o of [this.pinRing, this.pinArrow]) { o.renderOrder = 8; o.visible = false; S.add(o); }
    const sq = new THREE.PlaneGeometry(0.62, 0.62).rotateX(-Math.PI / 2);
    this.strip = new THREE.InstancedMesh(sq, mk(HOVER, 0.26), 64); this.strip.renderOrder = 3; this.strip.count = 0;
    const dot = new THREE.CircleGeometry(0.24, 20).rotateX(-Math.PI / 2);
    this.goodM = new THREE.InstancedMesh(dot, mk(0x34d17a), 32); this.badM = new THREE.InstancedMesh(dot, mk(0xff4a3a), 32);
    this.goodM.count = this.badM.count = 0; this.goodM.renderOrder = this.badM.renderOrder = 6;
    S.add(this.strip, this.goodM, this.badM);
    [this.hoverRing, this.pendRing, this.pinRing, this.pinArrow, this.strip, this.goodM, this.badM].forEach(o => { o.userData.noPick = true; o.frustumCulled = false; });

    // current-flow dots
    this.flowMax = 5000;
    this.flow = new THREE.InstancedMesh(new THREE.SphereGeometry(0.25, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffc93a }), this.flowMax);
    this.flow.count = 0; this.flow.frustumCulled = false; this.flow.userData.noPick = true; S.add(this.flow);

    // particles
    this.smokeTex = softSprite('rgba(220,220,220,0.85)', 'rgba(120,120,120,0)');
    this.sparkTex = softSprite('rgba(255,240,200,1)', 'rgba(255,120,20,0)');
    this.particles = [];
    this.burning = [];

    // probes
    this.probes = {};
    for (const k of Object.keys(PROBES)) { const p = this.makeProbe(k); this.probes[k] = p; S.add(p.group); }

    // post-processing
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    const C = this.composer = new EffectComposer(R, rt);
    C.addPass(new RenderPass(S, this.cam));
    this.outline = new OutlinePass(new THREE.Vector2(4, 4), S, this.cam);
    Object.assign(this.outline, { edgeStrength: 4, edgeGlow: 0.2, edgeThickness: 1.4, pulsePeriod: 0 });
    this.outline.visibleEdgeColor.set(0xff6a55); this.outline.hiddenEdgeColor.set(0x7a2a20);
    C.addPass(this.outline);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.9, 0.55, 0.78);
    // the glow is soft anyway, so bloom runs at half resolution: about 4x cheaper
    const bloomSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => bloomSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    C.addPass(this.bloom);
    C.addPass(new OutputPass());

    this.ray = new THREE.Raycaster();
    this.ptrs = new Map(); this.pinch = null; this.last = performance.now(); this.camN = -1; this.boardKey = '';
    this.voltT = 0;
    this.bind();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el);
    this.resize();
    this.offCam = game.subscribe('cam', () => this.applyCam());
    this.raf = requestAnimationFrame(t => this.loop(t));
  }

  dispose() {
    cancelAnimationFrame(this.raf); this.ro.disconnect(); this.offCam();
    for (const v of this.views.values()) v.view.dispose();
    this.renderer.dispose(); this.renderer.domElement.remove();
  }
  resize() {
    const w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px'; this.renderer.domElement.style.height = h + 'px';
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    if (this.camAuto && this.game.sim) this.applyCam(true);
  }

  // ---------- camera presets ----------
  bounds() { return sceneBounds(this.game.sim); }
  applyCam(snap = false) {
    this.camAuto = true; // until the user moves the camera, resizing the window refits the board
    this.peek = null;
    const b = this.bounds(), f = framing(b, this.game.cam.kind, this.cam.fov, this.cam.aspect);
    this.ctl.set(f.target, f.r, f.phi, 0, snap);
    this.fitShadow(b);
  }
  fitShadow(b) {
    const k = this.key, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, s = Math.max(b.x1 - b.x0, b.z1 - b.z0) / 2 + 10;
    k.position.set(cx - 30, 70, cz + 38); k.target.position.set(cx, 0, cz);
    Object.assign(k.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 10, far: 180 });
    k.shadow.camera.updateProjectionMatrix();
    this.shadowDirty = true;
  }
  focusOn(c) {
    const v = this.views.get(c.id); if (!v) return;
    const box = new THREE.Box3().setFromObject(v.view.root), ctr = box.getCenter(new THREE.Vector3());
    this.ctl.goal.target.copy(ctr); this.ctl.goal.r = Math.max(14, box.getSize(new THREE.Vector3()).length() * 3);
  }

  // The hole of a pin pointed at in the inspector's pinout must be seen. On a narrow screen the inspector drawer covers
  // the board (its pinout card stays, the rest of it turns see-through: ElectronicsApp), so when the hole is under the
  // card, or off the view, the board slides until the hole sits in the middle of the clear part of the view (and, beside
  // the card, comes close enough to see the part around it). When the pin is let go the camera goes back, unless it was
  // moved meanwhile.
  keepPinInView(pin, now = 0) {
    const G = this.game, goal = this.ctl.goal;
    if (!pin) {
      // a moment's grace when the pointer just slips between pins of the drawing; none after a tap beside the card
      if (this.peek && (G.peekEnded || (this.peek.lost ??= now) < now - PIN_PEEK_LINGER)) { goal.target.copy(this.peek.target); goal.r = this.peek.r; this.peek = null; }
      return;
    }
    if (this.peek) this.peek.lost = null;
    const r = this.renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const cam = this.peekCam || (this.peekCam = new THREE.PerspectiveCamera());
    cam.copy(this.cam); CamCtl.place(cam, this.ctl.goal);   // where the camera is heading, so a glide isn't chased
    const p = new THREE.Vector3(pin.x, 0, pin.y).project(cam);
    const sx = r.left + ((p.x + 1) / 2) * r.width, sy = r.top + ((1 - p.y) / 2) * r.height, m = 30;
    const card = G.pinPeek && G.pinCard ? G.pinCard.getBoundingClientRect() : null;
    const covered = card && sx > card.left - m && sx < card.right + m && sy > card.top - m && sy < card.bottom + m;
    const off = sx < r.left + m || sx > r.right - m || sy < r.top + m || sy > r.bottom - m;
    if (!covered && !off) return;
    // the clear part: above or below the card, whichever is taller
    let tx = r.left + r.width / 2, ty = r.top + r.height / 2;
    if (card) {
      const above = Math.max(0, card.top - m - r.top), below = Math.max(0, r.bottom - card.bottom - m);
      ty = above >= below ? r.top + above / 2 : r.bottom - below / 2;
    }
    const ray = this.peekRay || (this.peekRay = new THREE.Raycaster()), q = new THREE.Vector3();
    ray.setFromCamera(new THREE.Vector2(((tx - r.left) / r.width) * 2 - 1, -((ty - r.top) / r.height) * 2 + 1), cam);
    if (!ray.ray.intersectPlane(PLANES.board, q)) return;
    if (Math.hypot(pin.x - q.x, pin.y - q.z) < 0.05) return;
    if (!this.peek) {
      this.peek = { target: goal.target.clone(), r: goal.r };
      // about 26 columns across the view, so the lit hole and the part it belongs to are big enough to see
      if (card) { goal.r = Math.min(goal.r, 13 / (Math.tan((this.cam.fov * Math.PI) / 360) * this.cam.aspect)); return; }
    }
    goal.target.x += pin.x - q.x; goal.target.z += pin.y - q.z;
  }

  // ---------- picking ----------
  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    this.ray.setFromCamera(new THREE.Vector2((px / r.width) * 2 - 1, -(py / r.height) * 2 + 1), this.cam);
    const out = { px, py, ...rayPoints(this.ray.ray), hole: null, comp: null, probe: null, knobZone: false };
    const sim = this.game.sim, hx = Math.round(out.wx), hy = Math.round(out.wy);
    if (isHole(sim.cols, hx, hy) && Math.hypot(hx - out.wx, hy - out.wy) < 0.6) out.hole = { x: hx, y: hy };
    const hits = this.ray.intersectObjects(this.pickables, false);
    for (const h of hits) {
      const u = h.object.userData;
      if (!h.object.visible) continue;
      if (u.probe) { out.probe = u.probe; break; }
      if (u.cid) {
        const c = sim.byId(u.cid); if (!c) continue;
        out.comp = c;
        for (let o = h.object; o; o = o.parent) if (o.userData.part === 'knob') { out.knobZone = true; break; }
        break;
      }
    }
    return out;
  }
  bind() {
    const el = this.renderer.domElement, G = this.game;
    el.addEventListener('pointerdown', e => {
      el.setPointerCapture(e.pointerId);
      this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.ptrs.size === 2) {
        G.pointerCancel();
        const [a, b] = [...this.ptrs.values()];
        this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        return;
      }
      this.lastPtr = { x: e.clientX, y: e.clientY, button: e.button };
      G.pointerDown(this.pick(e), e);
      this.cursor();
    });
    el.addEventListener('pointermove', e => {
      if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch && this.ptrs.size === 2) {
        const [a, b] = [...this.ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
        this.ctl.zoom(this.pinch.d / Math.max(1, d)); this.camAuto = false; this.peek = null;
        this.ctl.pan(x - this.pinch.x, y - this.pinch.y, this.h);
        this.pinch = { d, x, y };
        return;
      }
      const pk = this.pick(e);
      G.pointerMove(pk);
      const d = G.drag;
      if (d && d.kind === 'camera' && this.lastPtr) {
        const dx = e.clientX - this.lastPtr.x, dy = e.clientY - this.lastPtr.y;
        if (d.mode === 'pan' || e.shiftKey) this.ctl.pan(dx, dy, this.h); else this.ctl.orbit(dx, dy);
        this.camAuto = false; this.peek = null;
      }
      if (this.lastPtr) { this.lastPtr.x = e.clientX; this.lastPtr.y = e.clientY; }
      this.cursor();
    });
    const up = e => {
      this.ptrs.delete(e.pointerId);
      if (this.pinch) { if (this.ptrs.size < 2) this.pinch = null; return; }
      const d = G.drag;
      if (d && d.kind === 'camera' && !d.moved && this.lastPtr?.button === 2) { G.drag = null; G.cancel(); return; }
      G.pointerUp(this.pick(e));
      this.lastPtr = null;
      this.cursor();
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', e => { this.ptrs.delete(e.pointerId); this.pinch = null; G.pointerCancel(); });
    el.addEventListener('pointerleave', () => { if (!G.drag) G.pointerLeave(); });
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('dblclick', e => { const pk = this.pick(e); if (pk.comp) this.focusOn(pk.comp); });
    el.addEventListener('wheel', e => {
      e.preventDefault();
      const pk = this.pick(e);
      if (!e.ctrlKey && G.wheelKnob(pk, e.deltaY, e.shiftKey)) return;
      const toward = new THREE.Vector3(pk.wx, 0, pk.wy);
      this.ctl.zoom(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0012)), toward); this.camAuto = false; this.peek = null;
    }, { passive: false });
  }
  cursor() {
    const G = this.game, d = G.drag;
    this.renderer.domElement.style.cursor = d && (d.kind === 'camera' || d.kind === 'move') ? 'grabbing' : G.selectHint ? 'pointer' : G.tool || G.probe ? 'crosshair'
      : G.hoverComp ? (PARTS[G.hoverComp.type].interact ? 'pointer' : 'grab') : 'default';
  }

  // ---------- part views ----------
  makeView(c, key) {
    const view = createPartView(c);
    view.root.traverse(o => { if (o.isMesh || o.isSprite) { if (!o.userData.noPick) { o.userData.cid = c.id; } } });
    this.parts.add(view.root);
    view.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(view.root);
    const flow = (view.paths || []).map(pts => {
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
      return { pts, cum, L: cum[cum.length - 1], ph: Math.random() };
    });
    const v = { view, key, comp: c, box, flow };
    this.views.set(c.id, v);
    this.pickDirty = true;
    return v;
  }
  disposeView(v) { this.parts.remove(v.view.root); v.view.dispose(); this.views.delete(v.comp.id); this.pickDirty = true; }
  syncViews() {
    const sim = this.game.sim, seen = new Set();
    for (const c of sim.comps) {
      seen.add(c.id);
      const key = geomKey(c);
      let v = this.views.get(c.id);
      if (!v || v.key !== key || v.comp !== c) { if (v) this.disposeView(v); this.makeView(c, key); }
    }
    for (const v of [...this.views.values()]) if (!seen.has(v.comp.id)) this.disposeView(v);
    if (this.pickDirty) {
      this.pickDirty = false; this.shadowDirty = true;
      this.pickables = [];
      for (const v of this.views.values()) v.view.root.traverse(o => { if ((o.isMesh) && !o.userData.noPick) this.pickables.push(o); });
      for (const p of Object.values(this.probes)) p.group.traverse(o => { if (o.isMesh) this.pickables.push(o); });
    }
  }
  ghostView() {
    const gh = this.game.ghost;
    const want = gh && gh.c ? geomKey(gh.c) + (gh.ok ? '1' : '0') : '';
    if (want === this.ghostKey) return;
    if (this.ghost) { this.scene.remove(this.ghost.root); this.ghost.dispose(); this.ghostMats.forEach(m => m.dispose()); this.ghost = null; }
    this.ghostKey = want;
    if (!want) return;
    const view = createPartView(gh.c);
    this.ghostMats = [];
    view.root.traverse(o => {
      if (!o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const nm = mats.map(m => {
        const n = m.clone(); n.transparent = true; n.opacity = Math.min(n.opacity ?? 1, 0.62); n.depthWrite = false;
        if (!gh.ok && n.emissive) { n.emissive.set(0xff2a1a); n.emissiveIntensity = 0.6; }
        this.ghostMats.push(n); return n;
      });
      o.material = Array.isArray(o.material) ? nm : nm[0];
      o.castShadow = false; o.userData.noPick = true;
    });
    view.update(gh.c, { t: 0, dt: 0, simDt: 0, sim: null });
    this.ghost = view; this.scene.add(view.root);
  }

  // ---------- probes ----------
  makeProbe(k) {
    const P = PROBES[k], group = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 1, roughness: 0.28 });
    const body = new THREE.MeshStandardMaterial({ color: P.col, roughness: 0.42, metalness: 0.05 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.6 });
    const tilt = new THREE.Group(); group.add(tilt);
    const add = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.castShadow = true; m.userData.probe = k; tilt.add(m); return m; };
    add(new THREE.CylinderGeometry(0.05, 0.03, 1.5, 10), metal, 0.45);
    add(new THREE.CylinderGeometry(0.34, 0.2, 0.5, 20), body, 1.4);
    add(new THREE.CylinderGeometry(0.3, 0.3, 3.6, 20), body, 3.4);
    add(new THREE.CylinderGeometry(0.24, 0.3, 0.9, 20), dark, 5.6);
    for (let i = 0; i < 4; i++) add(new THREE.TorusGeometry(0.31, 0.03, 6, 20).rotateX(Math.PI / 2), dark, 2.3 + i * 0.35);
    group.visible = false;
    const cableMat = new THREE.MeshStandardMaterial({ color: k === 'black' || k === 'gnd' ? 0x1d1e21 : P.col, roughness: 0.55 });
    return { group, tilt, cableMat, cable: null, at: null, mats: [metal, body, dark, cableMat] };
  }
  updateProbes() {
    const G = this.game, sim = G.sim, keys = Object.keys(PROBES);
    const lean = { red: [-0.28, 0.42], black: [0.28, 0.42], ch1: [-0.5, 0.3], ch2: [0.5, 0.3], gnd: [0, 0.55] };
    for (const k of keys) {
      const p = this.probes[k];
      let at = G.getProbe(k), ghost = false;
      if (G.probe === k && G.mouse) { at = G.mouse.hole || { x: G.mouse.wx, y: G.mouse.wy }; ghost = true; }
      p.group.visible = !!at;
      if (!at) { if (p.cable) { p.group.remove(p.cable); p.cable.geometry.dispose(); p.cable = null; p.at = null; } continue; }
      const [rz, rx] = lean[k];
      p.group.position.set(at.x, ghost ? 0.9 : 0.05, at.y);
      p.tilt.rotation.set(rx, 0, rz);
      p.mats.forEach(m => { m.transparent = ghost; m.opacity = ghost ? 0.6 : 1; });
      const key = `${at.x},${at.y},${ghost}`;
      if (p.at !== key) {
        p.at = key;
        if (p.cable) { p.group.remove(p.cable); p.cable.geometry.dispose(); }
        p.tilt.updateMatrixWorld(true);
        const top = new THREE.Vector3(0, 6.1, 0).applyEuler(p.tilt.rotation);
        const dir = new THREE.Vector3(rz < 0 ? -0.4 : rz > 0 ? 0.4 : 0, 0, 1).normalize();
        const far = 21 - at.y + 12;
        const pts = [top, top.clone().add(new THREE.Vector3(0, 2.2, 0)).addScaledVector(dir, 2), top.clone().addScaledVector(dir, far * 0.5).setY(2), top.clone().addScaledVector(dir, far).setY(MATY + 0.3 - (ghost ? 0.9 : 0)), top.clone().addScaledVector(dir, far + 30).setY(MATY + 0.25 - (ghost ? 0.9 : 0))];
        p.cable = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.16, 8), p.cableMat);
        p.cable.castShadow = true; p.cable.userData.probe = k;
        p.group.add(p.cable);
        this.pickDirty = true;
      }
    }
  }

  // ---------- effects ----------
  burst(x, y, float, big = 1, c) {
    const v = c && this.views.get(c.id), pos = v ? v.box.getCenter(new THREE.Vector3()) : new THREE.Vector3(x, float ? MATY + 2 : 1, y);
    for (let i = 0; i < 26 * big; i++) this.spawn('spark', pos, big);
    for (let i = 0; i < 10 * big; i++) this.spawn('smoke', pos, big);
    if (c) this.burning.push({ c, until: performance.now() + 9000, next: 0 });
  }
  spawn(kind, pos, big = 1) {
    const mat = new THREE.SpriteMaterial({ map: kind === 'spark' ? this.sparkTex : this.smokeTex, transparent: true, depthWrite: false, blending: kind === 'spark' ? THREE.AdditiveBlending : THREE.NormalBlending, color: kind === 'spark' ? 0xffffff : 0x9a9a9a });
    const s = new THREE.Sprite(mat); s.position.copy(pos); s.userData.noPick = true;
    const a = Math.random() * Math.PI * 2, sp = kind === 'spark' ? 4 + Math.random() * 9 * big : 0.6 + Math.random();
    const vel = kind === 'spark' ? new THREE.Vector3(Math.cos(a) * sp, 3 + Math.random() * 7, Math.sin(a) * sp) : new THREE.Vector3((Math.random() - 0.5) * 0.8, 1.6 + Math.random() * 1.4, (Math.random() - 0.5) * 0.8);
    const life = kind === 'spark' ? 0.35 + Math.random() * 0.4 : 2.2 + Math.random() * 1.6;
    s.scale.setScalar(kind === 'spark' ? 0.35 : 1.2 * big);
    this.scene.add(s);
    this.particles.push({ s, vel, life, age: 0, kind, big });
  }
  updateParticles(dt) {
    const now = performance.now();
    for (const b of this.burning) {
      if (now > b.until || !this.game.sim.comps.includes(b.c)) { b.dead = true; continue; }
      if (now > b.next) { b.next = now + 220; const v = this.views.get(b.c.id); if (v) { const p = v.box.getCenter(new THREE.Vector3()); p.y = v.box.max.y; this.spawn('smoke', p, 0.6); } }
    }
    this.burning = this.burning.filter(b => !b.dead);
    for (const p of this.particles) {
      p.age += dt;
      const k = p.age / p.life;
      if (p.kind === 'spark') { p.vel.y -= 22 * dt; p.s.material.opacity = 1 - k; }
      else { p.vel.multiplyScalar(1 - dt * 0.4); p.s.scale.setScalar((1.2 + k * 5) * p.big); p.s.material.opacity = 0.55 * (1 - k) * Math.min(1, p.age * 4); }
      p.s.position.addScaledVector(p.vel, dt);
    }
    for (const p of this.particles) if (p.age >= p.life) { this.scene.remove(p.s); p.s.material.dispose(); }
    this.particles = this.particles.filter(p => p.age < p.life);
  }

  // ---------- per-frame ----------
  markers(now) {
    const G = this.game, m = new THREE.Matrix4();
    const hole = G.drag && G.drag.kind !== 'click' ? null : G.selectHint || G.tool && PARTS[G.tool.type].kind === 'fixed' ? null : G.hoverComp && !G.tool && !G.probe ? null : G.hoverHole;
    this.hoverRing.visible = !!hole;
    if (hole) this.hoverRing.position.set(hole.x, 0.03, hole.y);
    const pin = hole || G.drag ? null : G.pinHole();
    this.pinShown = pin;
    this.pinRing.visible = this.pinArrow.visible = !!pin;
    if (pin) {
      const k = 1 + 0.2 * Math.sin(now / 160);
      this.pinRing.position.set(pin.x, 0.05, pin.y); this.pinRing.scale.set(k, 1, k);
      this.pinArrow.position.set(pin.x, 2.6 + 0.35 * Math.sin(now / 160), pin.y);
    }
    const strip = hole ? G.stripOfHover() : pin ? stripHoles(G.sim.cols, pin.x, pin.y) : null;
    this.strip.material.color.setHex(hole ? HOVER : PIN_HL); this.strip.material.opacity = hole ? 0.26 : 0.5;
    this.strip.count = 0;
    if (strip) for (const [x, y] of strip.slice(0, 64)) { m.makeTranslation(x, 0.025, y); this.strip.setMatrixAt(this.strip.count++, m); }
    this.strip.instanceMatrix.needsUpdate = true;
    this.pendRing.visible = !!G.pending;
    if (G.pending) this.pendRing.position.set(G.pending.x, 0.04, G.pending.y);
    const gh = G.ghost;
    for (const [mesh, list] of [[this.goodM, gh?.good || []], [this.badM, gh?.bad || []]]) {
      mesh.count = 0;
      for (const p of list.slice(0, 32)) { m.makeTranslation(p.x, 0.035, p.y); mesh.setMatrixAt(mesh.count++, m); }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  flowDots(dt) {
    const G = this.game, m = new THREE.Matrix4(), p = new THREE.Vector3();
    let n = 0;
    const on = G.showFlow;
    if (on) for (const v of this.views.values()) {
      const c = v.comp, def = PARTS[c.type];
      if (!v.flow.length || c.burned || def.kind === 'fixed') continue;
      let I, signs;
      if (def.kind === 'float') { const d = c._d?.[0]; if (!d) continue; const out0 = def.power ? d.i : -d.i; I = out0; signs = [1, -1]; }
      else { I = c._i ?? 0; signs = [1]; }
      if (!Number.isFinite(I) || Math.abs(I) < 3e-5) continue;
      const speed = Math.sign(I) * Math.min(7, Math.max(0.35, (Math.log10(Math.abs(I)) + 4.6) * 1.5));
      v.flow.forEach((f, i) => {
        if (f.L < 0.2) return;
        if (!G.paused) f.ph = (f.ph + (speed * (signs[i] ?? 1) * dt * G.speed) / 1.1) % 1;
        const gap = 1.1, k = Math.max(1, Math.floor(f.L / gap));
        for (let j = 0; j < k && n < this.flowMax; j++) {
          let s = (((j + f.ph) / k) % 1 + 1) % 1 * f.L;
          let a = 1;
          while (a < f.cum.length - 1 && f.cum[a] < s) a++;
          const t = (s - f.cum[a - 1]) / Math.max(1e-6, f.cum[a] - f.cum[a - 1]);
          p.lerpVectors(f.pts[a - 1], f.pts[a], t);
          m.makeTranslation(p.x, p.y, p.z); this.flow.setMatrixAt(n++, m);
        }
      });
    }
    this.flow.count = n;
    this.flow.instanceMatrix.needsUpdate = true;
  }
  glowLights() {
    const cands = [];
    for (const v of this.views.values()) {
      const c = v.comp;
      if (c.burned) continue;
      let b = 0, col = null;
      if (c.type === 'led') { b = bright(c._ai || 0); col = { red: 0xff3020, orange: 0xff8020, yellow: 0xffd030, green: 0x50ff40, blue: 0x3070ff, white: 0xf0f4ff }[c.props.color]; }
      else if (c.type === 'lamp') { const T = c.state.Tf || 300; b = Math.max(0, Math.min(1.4, (T - 1100) / 1500)); col = 0xffb060; }
      if (b > 0.05) cands.push({ b, col, v });
    }
    cands.sort((a, b) => b.b - a.b);
    this.ledLights.forEach((l, i) => {
      const c = cands[i];
      if (!c) { l.intensity = 0; return; }
      const ctr = c.v.box.getCenter(new THREE.Vector3());
      l.position.set(ctr.x, c.v.box.max.y + 0.6, ctr.z); l.color.setHex(c.col); l.intensity = c.b * 1.1;
    });
  }
  loop(now) {
    this.raf = requestAnimationFrame(t => this.loop(t));
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    const G = this.game;
    if (!G.sim) return;
    if (this.board.cols !== G.sim.cols) { this.board.build(G.sim.cols); this.applyCam(true); this.shadowDirty = true; }
    const simDt = G.frame(dt);
    for (const e of G.fx.splice(0)) if (e.kind === 'burn') this.burst(e.x, e.y, e.float, e.big, e.c);
    this.syncViews();
    const f = { t: now / 1000, dt: G.paused ? 0 : dt, simDt, sim: G.sim };
    const moving = G.drag?.kind === 'move' ? G.drag.c : null;
    for (const v of this.views.values()) {
      v.view.root.visible = v.comp !== moving;
      try { v.view.update(v.comp, f); } catch (err) { if (!v.warned) { console.warn('view update', v.comp.type, err); v.warned = true; } }
    }
    this.ghostView();
    if (this.ghost && G.ghost?.c) this.ghost.update(G.ghost.c, { ...f, sim: null });
    this.markers(now);
    this.keepPinInView(this.pinShown, now);
    this.flowDots(dt);
    this.glowLights();
    this.updateProbes();
    this.updateParticles(dt);
    this.volt.mesh.visible = G.showVolt;
    if (G.showVolt && now - this.voltT > 150) { this.voltT = now; this.volt.update(G.sim); G.voltMax = this.volt.vmax; }
    // the selected part, else the part under the pointer (with a part in hand: the one a click would select)
    const sel = G.sel && this.views.get(G.sel.id), over = G.selectHint || G.hoverComp, hov = !sel && over && this.views.get(over.id);
    this.outline.selectedObjects = sel ? [sel.view.root] : hov ? [hov.view.root] : [];
    this.outline.visibleEdgeColor.set(sel ? 0xff6a55 : 0xd8dde3);
    this.outline.edgeStrength = sel ? 4 : 2.2;
    this.ctl.update(dt);
    if (this.pickDirty || this.ghost || G.drag || G.probe) this.shadowDirty = true;
    if (this.shadowDirty || now - this.shadowT > 250) { this.renderer.shadowMap.needsUpdate = true; this.shadowDirty = false; this.shadowT = now; }
    this.composer.render(dt);
  }
}
