// Robotics Lab — the 3D bench (APP.md "Scene (A)"): renderer and post-processing like src/three/Scene3D.js, module
// views from createModuleView, Dupont wires, picking and every pointer/keyboard interaction (place, move, wire,
// controls, breadboard mounting), the arena, damage effects and the camera. Renders on demand when idle and every
// frame while the simulation runs. Driven by the controller: robo.onFrame() each animation frame, robo.on(…) channels.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutlinePass } from 'three/examples/jsm/postprocessing/OutlinePass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createModuleView } from '../../models/index.js';
import { MODULE, defaultProps } from '../../manifest.js';
import { Environment } from './environment.js';
import { WireLayer } from './wires.js';
import { OrbitCam, R_MAX } from './camera.js';
import { BB_TOP, baseHeight, freeSpot, isBreadboard, isMovingKit, layoutOf, leanPoint, onChassis, ridersOf, snap, toLocal, toWorld, rotY, normRot } from './layout.js';
import { pinName, pinRef, shortName } from '../controller.js';

const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const PIN_PX = 13;                       // how close (CSS px) the pointer must be to a pin
const PIN_PX_ON_PART = 7;                // … when it is over a part's body, which stays free to grab and move
const DRAG_PX = 4;                       // movement that turns a press into a drag
const NEAR_SWITCH_PX = 14;               // a click this close to a small switch lever flips it
const CONTROL_HINT = {
  pot: 'drag or scroll to turn the knob', slider: 'drag or scroll to slide it', button: 'press and hold the button',
  switch: 'click to flip the switch, drag to move the part', joystick: 'drag to push the stick', encoder: 'drag or scroll to turn it, click to press it',
};
const ACCENT = 0x9b7bff;
// what a breadboard hole is joined to: "strip 5 (f–j)" for the terminal strips, the + or − rail for the edges
const holeKind = pin => {
  const m = /^([a-j])(\d+)$/.exec(pin);
  if (m) return `strip ${m[2]} (${m[1] <= 'e' ? 'a–e' : 'f–j'})`;
  return /^[TB]?N/.test(pin) ? '− rail' : /^[TB]?P/.test(pin) ? '+ rail' : 'hole';
};
const LED_HEX = { red: 0xff3020, orange: 0xff8020, yellow: 0xffd030, green: 0x50ff40, blue: 0x3070ff, white: 0xf0f4ff };
const MAX_PR = 1.5;                      // pixel-ratio cap: crisp on HiDPI screens, affordable with post-processing
const FREE_STEP = 5.08;                  // the free-spot search walks outward on this grid (two breadboard pitches)…
const FREE_MAX = 600;                    // …up to this far from where the part was aimed (mm)
const FOOT_H = 40;                       // a part's footprint: what of it is lower than this (an arm's base, not its reach)
const COVER_CHECK_MS = 250;              // how often to look for a full-screen dialog over the bench…
const COVERED_MS = 250;                  // …and how often to draw under one while the simulation runs
const ARENA_FIT_MM = 600;                // in the arena, 'fit' frames the robot and this much floor around it (a square
                                         // centred on it: a 20 cm car is then about 125 × 85 px in an 832 × 384 px view)
// the next task (lets the browser paint and handle input between two pieces of work)
const nextTask = () => new Promise(res => { const ch = new MessageChannel(); ch.port1.onmessage = () => res(); ch.port2.postMessage(0); });
const nextFrame = () => new Promise(res => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => res()) : setTimeout(res, 16)));
// after the page has painted what is on it now (a task after the next frame; a hidden tab has no frames: a timeout)
const afterPaint = () => new Promise(res => {
  let done = false;
  const go = () => { if (!done) { done = true; res(); } };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => nextTask().then(go));
  setTimeout(go, 150);
});

function dotTexture() {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.62, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function ringTexture() {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  g.strokeStyle = 'rgba(255,255,255,1)'; g.lineWidth = 7;
  g.beginPath(); g.arc(32, 32, 22, 0, Math.PI * 2); g.stroke();
  const gr = g.createRadialGradient(32, 32, 8, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function smokeTexture() {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(210,210,210,0.85)'); gr.addColorStop(1, 'rgba(110,110,110,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// a cloud of screen-sized dots (pin markers, breadboard hole previews)
class Dots {
  constructor(scene, tex, size, max = 2048) {
    this.max = max;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setDrawRange(0, 0);
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size, sizeAttenuation: false, map: tex, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, alphaTest: 0.02 }));
    this.points.frustumCulled = false; this.points.renderOrder = 10; this.points.userData.noPick = true;
    scene.add(this.points);
    this.n = 0; this.c = new THREE.Color();
  }
  set(list) {           // [{ p: Vector3 | [x,y,z], color }]
    let n = 0;
    for (const d of list) {
      if (n >= this.max) break;
      const p = d.p, k = n * 3;
      if (Array.isArray(p)) { this.pos[k] = p[0]; this.pos[k + 1] = p[1]; this.pos[k + 2] = p[2]; } else { this.pos[k] = p.x; this.pos[k + 1] = p.y; this.pos[k + 2] = p.z; }
      this.c.set(d.color); this.col[k] = this.c.r; this.col[k + 1] = this.c.g; this.col[k + 2] = this.c.b;
      n++;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
    g.setDrawRange(0, n);
    const changed = n !== this.n || n > 0;
    this.n = n;
    return changed;
  }
  dispose() { this.points.geometry.dispose(); this.points.material.dispose(); this.points.removeFromParent(); }
}

export class RoboScene {
  constructor(el, robo) {
    this.el = el; this.robo = robo;
    const R = this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
    R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFShadowMap;   // soft-filtered in this three.js (PCFSoft was folded into it)
    R.shadowMap.autoUpdate = false;
    R.toneMapping = THREE.NeutralToneMapping; R.toneMappingExposure = 1.9;
    R.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(R.domElement);
    const cv = R.domElement;
    // the canvas gets its size once, before any GPU work: resizing a canvas waits for everything queued on the GPU
    // (the environment map below, shader links) and throws its drawing buffer away
    this.sizeCanvas();
    cv.style.touchAction = 'none'; cv.style.display = 'block';
    cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', '3D workbench. Pick a module from the catalog and click to place it; click a pin, then another pin, to wire them.');

    const S = this.scene = new THREE.Scene();
    S.background = new THREE.Color(0x15181c);
    S.fog = new THREE.Fog(0x15181c, 5000, 14000);
    // the environment light (a room, blurred into an environment map), made while the GPU has nothing else to do
    const pm = new THREE.PMREMGenerator(R);
    S.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    S.environmentIntensity = 0.2;
    pm.dispose();

    this.cam = new THREE.PerspectiveCamera(32, 1, 1, 12000);
    this.ctl = new OrbitCam(this.cam);

    S.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2420, 0.2));
    const key = this.key = new THREE.DirectionalLight(0xfff3e4, 0.9);
    key.castShadow = true; key.shadow.mapSize.set(4096, 4096);
    key.shadow.bias = -0.0004; key.shadow.normalBias = 0.6; key.shadow.radius = 4;
    S.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xcfe0ff, 0.22); fill.position.set(900, 600, -700); S.add(fill);
    this.ledLights = Array.from({ length: 4 }, () => { const l = new THREE.PointLight(0xffffff, 0, 70, 1.6); S.add(l); return l; });

    this.env = new Environment(S);
    this.devGroup = new THREE.Group(); this.devGroup.name = 'devices'; S.add(this.devGroup);
    this.wires = new WireLayer(S);
    this.views = new Map();
    this.pickables = []; this.pickDirty = true;

    // markers
    this.dotTex = dotTexture(); this.ringTex = ringTexture(); this.smokeTex = smokeTexture();
    this.netDots = new Dots(S, this.dotTex, 11);
    this.targetDots = new Dots(S, this.dotTex, 7);
    this.holeDots = new Dots(S, this.dotTex, 9);
    this.hoverRing = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.ringTex, color: 0xffe08a, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }));
    this.hoverRing.visible = false; this.hoverRing.renderOrder = 12; this.hoverRing.userData.noPick = true;
    S.add(this.hoverRing);
    this.particles = [];

    // post-processing (as in the Electronics Lab)
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    const C = this.composer = new EffectComposer(R, rt);
    this.cpr = R.getPixelRatio();
    C.addPass(new RenderPass(S, this.cam));
    this.outline = new OutlinePass(new THREE.Vector2(4, 4), S, this.cam);
    Object.assign(this.outline, { edgeStrength: 4, edgeGlow: 0.2, edgeThickness: 1.4, pulsePeriod: 0 });
    this.outline.visibleEdgeColor.set(ACCENT); this.outline.hiddenEdgeColor.set(0x3a2d70);
    C.addPass(this.outline);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.9, 0.55, 0.78);
    const bloomSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => bloomSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    C.addPass(this.bloom);
    C.addPass(new OutputPass());

    // pin label (DOM, so it is crisp and readable by assistive tech)
    this.label = document.createElement('div');
    this.label.className = 'rbs-label'; this.label.setAttribute('role', 'status'); this.label.setAttribute('aria-live', 'polite');
    this.label.hidden = true;
    el.appendChild(this.label);

    this.ray = new THREE.Raycaster();
    this.ground = new THREE.Plane(UP, 0);
    this.ptrs = new Map(); this.pinch = null; this.press = null; this.drag = null;
    this.hover = null; this.mouse = null; this.ghost = null;
    this.dirty = true; this.shadowDirty = true; this.shadowT = 0; this.camAuto = true; this.camN = -1;
    this.riders = new Map(); this.projectRef = null; this.wireList = [];
    // reused every frame (the per-frame path allocates nothing)
    this.tmpV = new THREE.Vector3(); this.tmpC = new THREE.Color(); this.hurt = new Set(); this.glow = [];
    this.tmpQ = new THREE.Quaternion(); this.tmpAxis = new THREE.Vector3();
    // nothing is drawn until every shader is compiled (warmUp); `ready` resolves after the first frame
    this.warm = false;
    this.bind();
    // redraw at once whenever the bench changes size (window, dock dragged, layout switch): a resized canvas is
    // blank until it is drawn again. A move to a screen with another pixel density is caught by frame().
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el);
    this.resize();
    this.offs = [
      // a finished wire, a renamed part…: the label of the pin under the pointer says what it is wired to now
      robo.on('project', () => { this.sync(); if (robo.hoverPin) this.showHover(); }),
      robo.on('sel', () => { this.dirty = true; }),
      robo.on('tool', () => this.onTool()),
      robo.on('hover', () => { if (!this.hoverFromScene) this.showHover(); this.hoverFromScene = false; }),
      robo.on('view', () => this.onView()),
      robo.on('tick', () => { this.dirty = true; }),
      robo.on('run', () => { this.dirty = true; this.shadowDirty = true; }),
      robo.onFrame(dt => this.frame(dt)),
    ];
    this.sync();
    this.onView(true);
    this.live = true;
    this.ready = this.warmUp().catch(() => {}).then(() => this.firstFrame());
  }

  // ---------------- first frame ----------------
  // Every shader the bench needs is compiled before its first frame shows (Stage keeps "Setting up the bench…" up
  // meanwhile), with renderer.compileAsync: all programs are handed to the GPU at once, and where the browser links
  // them in the background (KHR_parallel_shader_compile) the page only checks now and then whether they are done, so
  // it does not block. Elsewhere (software GL, older GPUs) a link can only be waited for, and here they are waited for
  // in one go: the GPU process links them in order, so the first wait lasts until nearly all are done anyway, and
  // yielding between them only made the bench show later (measured). The scene's materials are compiled for the
  // render target RenderPass draws into, like the passes' own (compileFlat, compileVariants, compileOutput). Parts
  // added later, and the ghost of a part being placed, get the same treatment (prepare()): they show once their
  // shaders are ready, and without the extension their links are waited for one per task.
  async warmUp() {
    await afterPaint();                             // the page shows "Setting up the bench…" first
    if (!this.live) return;
    const R = this.renderer, t0 = performance.now();
    this.par = R.extensions.has('KHR_parallel_shader_compile');
    const before = new Set(R.info.programs || []), keep = R.getRenderTarget(), waits = [];
    try {
      R.setRenderTarget(this.composer.readBuffer);
      waits.push(R.compileAsync(this.scene, this.cam), this.compileFlat(), this.compileVariants(this.scene), this.compileOutput());
    } catch { /* anything missed is compiled by the first frame */ } finally { R.setRenderTarget(keep); }
    this.compiledOnce = true;                       // parts made from now on are prepared on their own (makeView)
    const fresh = (R.info.programs || []).filter(p => !before.has(p));
    await this.link(fresh, waits, false);
    this.warmMs = Math.round(performance.now() - t0);
    this.warmN = fresh.length;
  }
  // Wait until these programs are linked: in the background where the browser can (the compileAsync promises), else
  // by asking for each (that blocks until it is linked), one per task when `spread`, so the page can paint and take
  // input between them.
  async link(progs, waits = [], spread = true) {
    if (!this.par) {
      for (const p of progs) {
        if (!this.live) return;
        // (a program whose material went away meanwhile is deleted: nothing to wait for)
        if ((this.renderer.info.programs || []).includes(p)) { try { p.getUniforms(); } catch { /* compiled at its first draw */ } }
        if (spread) await nextTask();
      }
    }
    await Promise.all(waits).catch(() => {});
  }
  // The shader programs `root` needs (with `variants`, also its outline and shadow-depth versions), compiled without
  // blocking → null when they all existed already (it can be drawn now), else a Promise that resolves once the new
  // ones are linked
  prepare(root, variants = true) {
    if (!this.live || !this.compiledOnce) return null;
    const R = this.renderer, before = new Set(R.info.programs || []), keep = R.getRenderTarget(), waits = [];
    try {
      R.setRenderTarget(this.composer.readBuffer);
      waits.push(R.compileAsync(root, this.cam, this.scene));
      if (variants) waits.push(this.compileVariants(root));
    } catch { return null; } finally { R.setRenderTarget(keep); }
    const fresh = (R.info.programs || []).filter(p => !before.has(p));
    return fresh.length ? this.link(fresh, waits) : null;
  }
  // the passes draw a full-screen triangle with positions and uvs only (FullScreenQuad)
  quadGeometry() {
    if (this.quad) return this.quad;
    const q = this.quad = new THREE.BufferGeometry();
    q.setAttribute('position', new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
    q.setAttribute('uv', new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
    return q;
  }
  // The post-processing passes' materials, compiled as the passes will draw them (into render targets). Call with a
  // render target bound. Each variant must match what three builds when it draws (same attributes, fog, lights,
  // target), or the first frame compiles it again. → Promise (compileAsync)
  compileFlat() {
    const O = this.outline, B = this.bloom, quad = this.quadGeometry(), flat = new THREE.Scene();
    for (const m of [O.materialCopy, O.edgeDetectionMaterial, O.separableBlurMaterial1, O.separableBlurMaterial2, O.overlayMaterial,
      B.materialHighPassFilter, ...(B.separableBlurMaterials || []), B.compositeMaterial, B.blendMaterial, B._basic]) if (m?.isMaterial) flat.add(new THREE.Mesh(quad, m));
    return this.renderer.compileAsync(flat, this.cam);
  }
  // The depth materials the outline and the shadow map draw the meshes of `root` with, for each kind of mesh not met
  // before (the kinds seen are remembered, so a new part only adds what is new). Call with a render target bound.
  // → Promise (compileAsync)
  compileVariants(root) {
    const R = this.renderer, O = this.outline, seen = this.variantKeys || (this.variantKeys = new Set()), out = [];
    // like the scene's mesh `o`, drawn with material m
    const like = (o, m) => {
      const mesh = o.isInstancedMesh ? new THREE.InstancedMesh(o.geometry, m, 1) : new THREE.Mesh(o.geometry, m);
      if (o.instanceColor) mesh.instanceColor = o.instanceColor;
      return mesh;
    };
    const group = new THREE.Group();
    // the outline draws the scene again with two override materials: once per kind of mesh (plain or instanced)
    root.traverse(o => {
      if (!o.isMesh) return;
      const k = `outline|${!!o.isInstancedMesh}|${!!o.instanceColor}`;
      if (seen.has(k)) return;
      seen.add(k);
      for (const m of [O.depthMaterial, O.prepareMaskMaterial]) if (m) group.add(like(o, m));
    });
    if (group.children.length) out.push(R.compileAsync(group, this.cam, this.scene));
    // the shadow map draws each shadow caster with a depth material set up as WebGLShadowMap's getDepthMaterial does
    // (the far side, alpha-tested textures), without the scene (no fog)
    const SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
    const casters = new THREE.Group(), fog = this.scene.fog;
    root.traverseVisible(o => {
      if (!o.isMesh || !o.castShadow) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!m?.visible) continue;
        const cut = m.alphaTest > 0 || m.alphaToCoverage, side = m.shadowSide ?? SIDE[m.side];
        const k = ['shadow', !!o.isInstancedMesh, !!o.instanceColor, side, cut && !!m.map, cut && !!m.alphaMap, !!m.wireframe, !!(m.displacementMap && m.displacementScale)].join();
        if (seen.has(k)) continue;
        seen.add(k);
        const dm = Object.assign(new THREE.MeshDepthMaterial(), { side, wireframe: m.wireframe, map: m.map, alphaMap: m.alphaMap, alphaTest: m.alphaToCoverage ? 0.5 : m.alphaTest, displacementMap: m.displacementMap, displacementScale: m.displacementScale });
        casters.add(like(o, dm));
      }
    });
    if (casters.children.length) {
      this.scene.fog = null;
      try { out.push(R.compileAsync(casters, this.cam, this.scene)); } finally { this.scene.fog = fog; }
    }
    return Promise.all(out);
  }
  // OutputPass draws to the screen with defines for the renderer's tone mapping and colour space (as its render sets).
  // → Promise (compileAsync); leaves the screen as the render target
  compileOutput() {
    const R = this.renderer, op = this.composer.passes.find(p => p.material?.isRawShaderMaterial && p.uniforms?.toneMappingExposure);
    if (!op) return Promise.resolve();
    const defs = {};
    if (THREE.ColorManagement.getTransfer(R.outputColorSpace) === THREE.SRGBTransfer) defs.SRGB_TRANSFER = '';
    if (R.toneMapping === THREE.NeutralToneMapping) defs.NEUTRAL_TONE_MAPPING = '';
    op.material.defines = defs; op.material.needsUpdate = true;
    R.setRenderTarget(null);
    return R.compileAsync(new THREE.Mesh(this.quadGeometry(), op.material), this.cam);
  }
  firstFrame() {
    if (!this.live) return;
    this.warm = true; this.dirty = true; this.shadowDirty = true;
    this.ctl.update(0); this.positionLabel(); this.draw();
    this.firstAt = Math.round(performance.now());
    // anything else that needs the GPU (the catalog thumbnails) can start now: window 'robotics-bench-ready', and
    // data-ready on the bench element for whoever looks later
    this.el.dataset.ready = '1';
    try { dispatchEvent(new Event('robotics-bench-ready')); } catch { /* not in a browser */ }
  }

  dispose() {
    this.live = false;
    delete this.el.dataset.ready;
    this.offs.forEach(off => off());
    this.ro.disconnect();
    this.el.removeEventListener('keydown', this.handlers.key);
    this.clearGhost();
    for (const v of this.views.values()) v.view.dispose();
    this.views.clear();
    this.wires.dispose(); this.env.dispose();
    for (const d of [this.netDots, this.targetDots, this.holeDots]) d.dispose();
    for (const p of this.particles) p.s.material.dispose();
    for (const t of [this.dotTex, this.ringTex, this.smokeTex]) t?.dispose();
    this.hoverRing.material.dispose();
    this.quad?.dispose();
    this.composer.dispose?.();
    this.scene.environment?.dispose();
    this.renderer.dispose(); this.renderer.domElement.remove(); this.label.remove();
  }
  // the canvas's drawing buffer for the element's size (only when it changed: setting a canvas size, even the same
  // one, reallocates the buffer and waits for the GPU) → true when it changed
  sizeCanvas() {
    const R = this.renderer, w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    const pr = Math.min(devicePixelRatio || 1, MAX_PR), cv = R.domElement;
    if (w === this.w && h === this.h && pr === this.pr) return false;
    this.w = w; this.h = h; this.pr = pr;
    // one call sets size and pixel ratio (setPixelRatio + setSize would size the canvas twice)
    R.setDrawingBufferSize(w, h, pr);
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    return true;
  }
  resize() {
    const first = !this.sized;
    if (!this.sizeCanvas() && !first) return;
    this.sized = true;
    const { w, h, pr } = this;
    if (this.cpr !== pr) { this.cpr = pr; this.composer.setPixelRatio(pr); }   // (that also resizes every pass)
    this.composer.setSize(w, h);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    if (this.camAuto) this.fit(true);
    this.dirty = true;
    // draw now: waiting for the next animation frame leaves the cleared canvas blank (for a long time in a
    // background tab, where frames are throttled)
    if (this.live && this.warm) { this.ctl.update(0); this.positionLabel(); this.draw(); }
  }

  // ---------------- project → views, wires, world ----------------
  rt(id) { return this.robo.sim?.devices?.get(id) || null; }
  sync() {
    const p = this.robo.project, was = this.projectRef;
    this.projectRef = p;
    // a turned knob or an edited sketch replaces the project but nothing drawn from it (parts, wires, world)
    if (was && p.devices === was.devices && p.wires === was.wires && p.world === was.world) return;
    const seen = new Set();
    for (const d of p.devices) {
      seen.add(d.id);
      const key = d.type + '|' + JSON.stringify(d.props);
      let v = this.views.get(d.id);
      if (v && v.key !== key) { this.disposeView(v); v = null; }
      if (!v) v = this.makeView(d, key);
      v.pd = d;
      v.baseY = baseHeight(p, d);
    }
    for (const v of [...this.views.values()]) if (!seen.has(v.id)) this.disposeView(v);
    this.riders = ridersOf(p);
    this.placeAll();
    this.syncWorld();
    this.syncWires();
    this.wireTargets();
    this.dirty = true; this.shadowDirty = true;
  }
  makeView(d, key) {
    const robo = this.robo;
    const rt = this.rt(d.id) || { id: d.id, type: d.type, props: d.props, state: {}, phys: {}, env: {}, status: {} };
    let view;
    try { view = createModuleView(rt, { quality: 'high', device: id => robo.sim?.devices?.get(id) }); }
    catch (err) { robo.reportBug(`drawing the ${d.label}`, err); view = createModuleView({ id: d.id, type: '_unknown_', props: {} }, {}); }
    view.root.traverse(o => { if ((o.isMesh || o.isInstancedMesh) && !o.userData.noPick) o.userData.devId = d.id; });
    view.root.userData.devId = d.id;
    this.devGroup.add(view.root);
    view.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(view.root), foot = footprintOf(view.root, box);
    const v = { id: d.id, type: d.type, key, view, pd: d, local: box, world: box.clone(), foot, footW: foot.clone(), pins: {}, pinsVer: -1, deck: null, ver: 0, pose: { x: 0, y: 0, z: 0, rot: 0 } };
    this.views.set(d.id, v);
    this.pickDirty = true;
    // a kind of part the bench has not drawn before needs new shaders: it shows once they are ready, so the page never
    // stalls while they link (parts the bench already knows show at once)
    const ready = this.prepare(view.root);
    if (ready) {
      view.root.visible = false; v.pending = true;
      ready.then(() => {
        if (!this.live || this.views.get(d.id) !== v) return;
        view.root.visible = true; v.pending = false;
        this.pickDirty = true; this.dirty = true; this.shadowDirty = true;
      });
    }
    return v;
  }
  disposeView(v) { v.view.dispose(); this.views.delete(v.id); this.pickDirty = true; }

  // The pose a device is drawn at right now: { x, y, z, rot }, written into the view's own object (valid until the
  // next call for that view). Parts on a driving robot's chassis ride along (scene/layout.js ridersOf).
  poseOf(v) {
    const d = v.pd, P = v.pose;
    const set = (x, y, z, rot) => { P.x = x; P.y = y; P.z = z; P.rot = rot; return P; };
    if (this.drag?.kind === 'move') {
      if (this.drag.id === d.id && this.drag.fit) { const f = this.drag.fit.pose; return set(f.x, this.drag.y, f.z, f.rot); }
      const c = this.drag.carry?.get(d.id);
      if (c) return set(c.x, c.y, c.z, c.rot);
    }
    if (isMovingKit(d.type)) {
      const ph = this.rt(d.id)?.phys?.pose;
      return ph && Number.isFinite(ph.x) ? set(ph.x, 0, ph.z, ph.heading || 0) : set(d.pose.x, 0, d.pose.z, d.pose.rot || 0);
    }
    const y = v.baseY;
    const kitId = this.riders.get(d.id), kv = kitId && this.views.get(kitId);
    if (kv) {
      const kp = kv.pd.pose, now = this.poseOf(kv);
      // on the chassis deck; a part plugged into a breadboard that rides sits on that breadboard
      const bb = d.mount?.dev && this.views.get(d.mount.dev);
      const deck = bb ? (this.deckOf(bb, kv) ?? 0) + y : this.deckOf(v, kv) ?? y;
      const [lx, lz] = toLocal(kp, d.pose.x, d.pose.z);
      const [rx, rz] = rotY(now.rot, lx, lz);
      return set(now.x + rx, deck, now.z + rz, normRot(d.pose.rot - kp.rot + now.rot));
    }
    return set(d.pose.x, y, d.pose.z, d.pose.rot || 0);
  }
  // height of the kit's top surface under a rider (it sits on the chassis) or null when it is beside the kit; never
  // below the deck (deckTop): a hole in the plate under the part's centre does not let it sink through
  deckOf(v, kv) {
    const k = `${v.pd.pose.x},${v.pd.pose.z}|${kv.pd.pose.x},${kv.pd.pose.z},${kv.pd.pose.rot}|${kv.key}`;
    if (v.deckKey === k) return v.deck;
    v.deckKey = k; v.deck = null;
    const [lx, lz] = toLocal(kv.pd.pose, v.pd.pose.x, v.pd.pose.z);
    const b = kv.local;
    if (lx < b.min.x || lx > b.max.x || lz < b.min.z || lz > b.max.z) return null;
    const top = this.deckTop(kv);
    // cast down onto the kit drawn at the origin (its local frame)
    const hit = this.atOrigin(kv, root => new THREE.Raycaster(new THREE.Vector3(lx, b.max.y + 50, lz), new THREE.Vector3(0, -1, 0))
      .intersectObject(root, true).find(h => h.object.isMesh && h.object.visible));
    const y = hit ? hit.point.y + 0.5 : null;
    v.deck = top != null && (y == null || y < top) ? top : y;
    return v.deck;
  }
  // fn(root) with the kit drawn upright at the origin (its local frame; a balance bot's tilt is applied to its riders
  // separately) → what fn returns
  atOrigin(kv, fn) {
    const root = kv.view.root, body = kv.view.body, save = [root.position.clone(), root.quaternion.clone(), body?.rotation.x || 0];
    root.position.set(0, 0, 0); root.rotation.set(0, 0, 0); if (body) body.rotation.x = 0; root.updateMatrixWorld(true);
    try { return fn(root); } finally {
      root.position.copy(save[0]); root.quaternion.copy(save[1]); if (body) body.rotation.x = save[2]; root.updateMatrixWorld(true);
    }
  }
  // The height of a driving robot's main deck in its own frame (the plate parts are put on): the commonest height that
  // rays straight down over its chassis meet first (not a wheel, a sensor or a pin strip on it; a hole lets a ray
  // through to what is under the plate). Cached per kind of robot. → mm | null
  deckTop(kv) {
    if (kv.deckTopKey === kv.key) return kv.deckTop;
    kv.deckTopKey = kv.key; kv.deckTop = null;
    const [w, d] = MODULE[kv.type]?.size || [0, 0];
    if (!(w > 0 && d > 0)) return null;
    const count = new Map(), top = kv.local.max.y + 50;
    this.atOrigin(kv, root => {
      const r = new THREE.Raycaster(), o = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0);
      for (let i = 0; i <= 8; i++) {
        for (let j = 0; j <= 6; j++) {
          r.set(o.set((i / 8 - 0.5) * w * 0.8, top, (j / 6 - 0.5) * d * 0.8), down);
          const h = r.intersectObject(root, true).find(x => x.object.isMesh && x.object.visible);
          if (h) { const y = Math.round(h.point.y * 2) / 2; count.set(y, (count.get(y) || 0) + 1); }
        }
      }
    });
    let best = null, n = 0;
    for (const [y, c] of count) if (c > n || (c === n && y > best)) { best = y; n = c; }
    kv.deckTop = best != null ? best + 0.5 : null;
    return kv.deckTop;
  }
  // Puts every view where poseOf says. What rides a balance bot also leans with its body: turned by the body's pitch
  // about the wheel axle (the body's pivot), as if bolted to it. → true when something moved
  placeAll() {
    let moved = false;
    const q = this.tmpQ, axis = this.tmpAxis;
    for (const v of this.views.values()) {
      const P = this.poseOf(v), r = v.view.root;
      const ry = (P.rot || 0) * DEG;
      const kv = this.drag?.id === v.id ? null : this.views.get(this.riders.get(v.id)), body = kv?.view.body;
      const lean = body && kv.type === 'balance_bot' ? body.rotation.x : 0;
      const L = v.placed || (v.placed = [NaN, NaN, NaN, NaN, NaN]);
      if (L[0] === P.x && L[1] === P.y && L[2] === P.z && L[3] === ry && L[4] === lean) continue;
      L[0] = P.x; L[1] = P.y; L[2] = P.z; L[3] = ry; L[4] = lean;
      r.rotation.set(0, ry, 0);
      if (lean) {
        // turned about the body's x axis, (cos h, 0, −sin h) for a robot heading h, through the axle
        const K = this.poseOf(kv), h = (K.rot || 0) * DEG, ay = K.y + body.position.y;
        const [x, y, z] = leanPoint(K, ay, lean, [P.x, P.y, P.z]);
        r.position.set(x, y, z);
        r.quaternion.premultiply(q.setFromAxisAngle(axis.set(Math.cos(h), 0, -Math.sin(h)), lean));
      } else r.position.set(P.x, P.y, P.z);
      r.updateMatrixWorld(true);
      v.world.copy(v.local).applyMatrix4(r.matrixWorld);
      v.footW.copy(v.foot).applyMatrix4(r.matrixWorld);
      v.pinsVer = -1; v.ver++;
      moved = true;
    }
    return moved;
  }
  // world pin positions/normals of a view, cached until it moves (balance-bot pins move with its tilting body);
  // updated in place, so a robot driving around allocates nothing
  pinsOf(v) {
    if (v.pinsVer === 1) return v.pins;
    const m = v.view.root.matrixWorld, nm = this.nm || (this.nm = new THREE.Matrix3());
    nm.getNormalMatrix(m);
    for (const id in v.view.pins || {}) {
      const p = v.view.pins[id], n = v.view.pinNormals?.[id];
      const e = v.pins[id] || (v.pins[id] = { p: new THREE.Vector3(), n: new THREE.Vector3() });
      e.p.copy(p).applyMatrix4(m);
      if (n) e.n.copy(n).applyMatrix3(nm).normalize(); else e.n.copy(UP);
    }
    v.pinsVer = 1;
    return v.pins;
  }
  pinEnd(devId, pin) {
    const v = this.views.get(devId.split('/')[0]);
    const e = v && this.pinsOf(v)[pin];
    return e ? { p: e.p, n: e.n, plug: isBreadboard(v.type) } : null;
  }
  // Wires follow their pins. After a design change every wire is listed again (full); on other frames only the
  // wires whose end parts moved are rebuilt. A wire from a robot to a part left on the bench is drawn pulled tight
  // once the robot is further away than the wire is long. → true when a wire was rebuilt
  syncWires(full = true) {
    const W = this.wires;
    if (full) {
      const limits = new Map();
      for (const t of this.robo.tethers?.().list || []) limits.set(t.w.id, t.limit);
      const byPair = new Map();
      this.wireList = [];
      for (const w of this.robo.project.wires) {
        const va = this.views.get(w.a.dev.split('/')[0]), vb = this.views.get(w.b.dev.split('/')[0]);
        const pa = va && this.pinsOf(va)[w.a.pin], pb = vb && this.pinsOf(vb)[w.b.pin];
        if (!pa || !pb) continue;
        // wires between the same two parts fan out a little so they read as a neat bundle
        const pk = [w.a.dev, w.b.dev].sort().join('|');
        const k = byPair.get(pk) || 0; byPair.set(pk, k + 1);
        const e = {
          id: w.id, color: w.color, lift: (k % 6) * 1.6, va, vb, verA: va.ver, verB: vb.ver, limit: limits.get(w.id) || 0,
          a: { p: pa.p, n: pa.n, plug: isBreadboard(va.type) }, b: { p: pb.p, n: pb.n, plug: isBreadboard(vb.type) }, taut: false,
        };
        e.taut = e.limit > 0 && e.a.p.distanceTo(e.b.p) > e.limit;
        this.wireList.push(e);
      }
      return W.sync(this.wireList);
    }
    let changed = false;
    for (const e of this.wireList) {
      if (e.va.ver === e.verA && e.vb.ver === e.verB) continue;
      e.verA = e.va.ver; e.verB = e.vb.ver;
      this.pinsOf(e.va); this.pinsOf(e.vb);
      e.taut = e.limit > 0 && e.a.p.distanceTo(e.b.p) > e.limit;
      if (W.put(e)) changed = true;
    }
    if (changed) W.commit();
    return changed;
  }
  // The physics world is synced from the design only while the simulation steps: draw it while running, or when
  // paused with nothing edited since; otherwise draw the design's own world (what the next run starts from).
  liveWorld() {
    const robo = this.robo, w = robo.sim?.phys?.world;
    if (!w) return null;
    if (robo.running) { this.worldAtRun = robo.project.world; return w; }
    return robo.sim.time > 0 && robo.project.world === this.worldAtRun ? w : null;
  }
  syncWorld() {
    const live = this.liveWorld();
    const env = live || this.designWorld();
    const rebuilt = this.env.sync(env);
    const moved = this.env.syncObjects(env);
    if (rebuilt) { this.pickDirty = true; this.shadowDirty = true; if (this.camAuto) this.fit(); }
    return rebuilt || moved;
  }

  // the design's own world in the shape of phys.world (made once per design world)
  designWorld() {
    const pw = this.robo.project.world;
    if (this.dw?.ref !== pw) {
      const arena = pw.kind === 'arena';
      this.dw = { ref: pw, floor: { kind: arena ? 'arena' : 'bench', ...(arena ? { w: 2400, d: 2400, wallH: 150 } : { w: 1600, d: 900, wallH: 40 }) }, obstacles: pw.obstacles || [], track: pw.track?.points?.length > 1 ? pw.track : null, objects: pw.objects || [] };
    }
    return this.dw;
  }

  // ---------------- camera ----------------
  onView(first = false) {
    const c = this.robo.view.cam;
    if (c.n !== this.camN) {
      this.camN = c.n;
      if (c.kind === 'top') this.fit(first, 'top');
      else if (c.kind === 'focus' && this.robo.sel?.kind === 'device') this.focus(this.robo.sel.id);
      else if (c.kind === 'follow' && this.robo.view.follow && this.views.has(this.robo.view.follow)) this.focus(this.robo.view.follow, 3.2);
      else this.fit(first);
    }
    this.dirty = true;
  }
  // the robot 'fit' is centred on in the arena (the followed one, else the first): its view, or null
  fitKit() {
    const f = this.robo.view.follow && this.views.get(this.robo.view.follow);
    if (f && isMovingKit(f.type)) return f;
    for (const v of this.views.values()) if (isMovingKit(v.type)) return v;
    return null;
  }
  // What 'fit' frames: every part; in the arena, with a robot, the robot and a square of ARENA_FIT_MM (60 cm) of floor
  // centred on it, with whatever stands there (the whole 2.4 m arena would make the robot a few dozen pixels big; what
  // stands further away is left out), else (or for the 'top' view) the whole arena (its floor up to the walls,
  // obstacles, the track)
  contentBox(kind = 'fit') {
    const b = new THREE.Box3(), arena = this.robo.view.mode === 'arena' || this.env.kind === 'arena';
    const kit = arena && kind !== 'top' ? this.fitKit() : null;
    if (kit) {
      const p = this.poseOf(kit), h = ARENA_FIT_MM / 2, c = new THREE.Vector3();
      b.set(new THREE.Vector3(p.x - h, 0, p.z - h), new THREE.Vector3(p.x + h, 0, p.z + h));
      for (const v of this.views.values()) {
        v.world.getCenter(c);
        if (v === kit || (Math.abs(c.x - p.x) <= h && Math.abs(c.z - p.z) <= h)) b.union(v.world);
      }
      return b;
    }
    for (const v of this.views.values()) b.union(v.world);
    if (arena) {
      const w = this.designWorld(), F = w.floor, H = F.wallH || 0;
      const e = this.env.kind === 'arena' ? this.env.bounds : { x0: -F.w / 2, x1: F.w / 2, z0: -F.d / 2, z1: F.d / 2 };
      b.expandByPoint(this.tmpV.set(e.x0, 0, e.z0)).expandByPoint(this.tmpV.set(e.x1, H, e.z1));
      for (const o of w.obstacles || []) b.expandByPoint(this.tmpV.set(o.x - o.w / 2, o.h || 120, o.z - o.d / 2)).expandByPoint(this.tmpV.set(o.x + o.w / 2, 0, o.z + o.d / 2));
      for (const [x, z] of w.track?.points || []) b.expandByPoint(this.tmpV.set(x, 0, z));
    }
    if (b.isEmpty()) b.set(new THREE.Vector3(-150, 0, -100), new THREE.Vector3(150, 40, 100));
    return b;
  }
  fit(snap = false, kind = 'fit') {
    this.camAuto = true;
    const b = this.contentBox(kind).expandByScalar(18);
    const c = b.getCenter(new THREE.Vector3());
    // a tall phone screen looks down more steeply, so the bench fills it instead of the sky over the bench
    const phi = kind === 'top' ? 0.001 : Math.min(0.82, Math.max(0.6, 0.38 + 0.36 * this.cam.aspect));
    const theta = kind === 'top' ? 0 : this.ctl.goal.theta;
    // camera axes for this view; the distance is the smallest that keeps all 8 box corners inside the frustum
    const back = new THREE.Vector3(Math.sin(phi) * Math.sin(theta), Math.cos(phi), Math.sin(phi) * Math.cos(theta));
    const right = new THREE.Vector3(Math.cos(theta), 0, -Math.sin(theta)), up = new THREE.Vector3().crossVectors(back, right);
    const tv = Math.tan((this.cam.fov * DEG) / 2), th = tv * this.cam.aspect;
    let r = 120;
    const p = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).sub(c);
      const z = p.dot(back);
      r = Math.max(r, z + Math.abs(p.dot(right)) / th, z + Math.abs(p.dot(up)) / tv);
    }
    this.ctl.set(c, Math.min(R_MAX, r * 1.04), phi, theta, snap);
    // in the arena the view then moves with the robot it is centred on (frame()), until the camera is moved by hand
    const kit = kind !== 'top' && (this.robo.view.mode === 'arena' || this.env.kind === 'arena') ? this.fitKit() : null, kp = kit && this.poseOf(kit);
    this.fitTrack = kit ? { id: kit.id, dx: c.x - kp.x, dz: c.z - kp.z, y: c.y } : null;
    this.fitShadow();
  }
  // close to one part (zoom: distance in sizes of the part; a followed robot gets some room to drive)
  focus(id, zoom = 2.4) {
    const v = this.views.get(id);
    if (!v) return;
    this.camAuto = false;
    const ctr = v.world.getCenter(new THREE.Vector3()), size = v.world.getSize(new THREE.Vector3()).length();
    this.ctl.goal.target.copy(ctr); this.ctl.goal.r = Math.min(R_MAX, Math.max(90, size * zoom));
  }
  fitShadow() {
    const k = this.key;
    let b;
    if (this.env.kind === 'arena') { const e = this.env.bounds; b = new THREE.Box3(new THREE.Vector3(e.x0 - 60, 0, e.z0 - 60), new THREE.Vector3(e.x1 + 60, 200, e.z1 + 60)); }
    else { b = this.contentBox('top').expandByScalar(120); }   // (the whole arena, not only what 'fit' frames)
    const c = b.getCenter(new THREE.Vector3()), s = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2 + 40;
    const dir = new THREE.Vector3(-0.42, 1, 0.52).normalize();
    k.position.copy(c).addScaledVector(dir, 2500); k.target.position.copy(c);
    Object.assign(k.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 100, far: 5000 });
    k.shadow.camera.updateProjectionMatrix();
    k.target.updateMatrixWorld();
    this.shadowDirty = true;
  }

  // ---------------- picking ----------------
  ndc(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top, v: new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1) };
  }
  rebuildPickables() {
    this.pickables = [];
    for (const v of this.views.values()) v.view.root.traverse(o => { if (o.isMesh && !o.userData.noPick && o.userData.devId) this.pickables.push(o); });
    this.pickDirty = false;
  }
  // what is under the pointer: { px, py, ground: Vector3|null, hit, dev, control, pin, wire }
  pick(e, { pins = true } = {}) {
    if (this.pickDirty) this.rebuildPickables();
    const { px, py, v } = this.ndc(e);
    this.ray.setFromCamera(v, this.cam);
    const out = { px, py, ground: null, dev: null, control: null, pin: null, wire: null, hitDist: Infinity, object: null };
    const g = new THREE.Vector3();
    if (this.ray.ray.intersectPlane(this.ground, g)) out.ground = g;
    const hits = this.ray.intersectObjects(this.pickables, false);
    const h = hits.find(x => x.object.visible !== false && visibleUp(x.object));
    if (h) {
      out.hitDist = h.distance; out.dev = h.object.userData.devId; out.point = h.point;
      if (h.object.userData.control) out.control = { dev: out.dev, data: h.object.userData, object: h.object };
    }
    if (!out.control) out.control = this.nearSwitch(out.dev, px, py);
    const wh = this.ray.intersectObjects(this.wires.pickables(), false)[0];
    if (wh && wh.distance < out.hitDist + 2) { out.wire = wh.object.userData.wireId; out.wireDist = wh.distance; }
    const objs = this.ray.intersectObjects(this.env.objects.children, false)[0];
    if (objs && objs.distance < out.hitDist) out.object = objs.object.userData.objectId;
    if (pins) out.pin = this.nearestPin(px, py, out);
    return out;
  }
  // Switch levers and jumpers are a few pixels wide: a pointer this close to one (on its part, or beside it over
  // the bench) counts as on it. A click flips it; a drag still moves the part (or the camera).
  nearSwitch(devId, px, py) {
    let best = null, bd = NEAR_SWITCH_PX * NEAR_SWITCH_PX;
    const box = this.tmpBox || (this.tmpBox = new THREE.Box3());
    for (const v of devId ? [this.views.get(devId)] : this.views.values()) {
      const C = v?.view.controls;
      if (!C) continue;
      for (const name in C) {
        const o = C[name];
        if (o.userData.control !== 'switch' || !visibleUp(o)) continue;
        const c = box.setFromObject(o).getCenter(this.tmpV).project(this.cam);
        const d = ((c.x + 1) / 2 * this.w - px) ** 2 + ((1 - c.y) / 2 * this.h - py) ** 2;
        if (d < bd) { bd = d; best = { dev: v.id, data: o.userData, object: o, near: true }; }
      }
    }
    return best;
  }
  // the pin closest to the pointer on screen that is not hidden behind something. Over a part's body pins need a
  // closer aim and breadboard holes don't count (the part covers them), so small parts (an LED, a resistor, a pot
  // on a breadboard) can still be grabbed and moved. A breadboard is all holes: there a click starts a wire and a
  // drag moves the board.
  nearestPin(px, py, hit) {
    const cam = this.cam, tmp = this.tmpPin || (this.tmpPin = new THREE.Vector3());
    const onPart = hit.dev && !isBreadboard(this.views.get(hit.dev)?.pd.type);
    let best = null, bd = (onPart ? PIN_PX_ON_PART : PIN_PX) ** 2;
    for (const v of this.views.values()) {
      if (!v.view.root.visible) continue;
      const sameDev = hit.dev === v.id;
      if (onPart && !sameDev && isBreadboard(v.pd.type)) continue;
      const P = this.pinsOf(v);
      for (const id in P) {
        const e = P[id];
        tmp.copy(e.p).project(cam);
        if (tmp.z > 1) continue;
        const sx = (tmp.x + 1) / 2 * this.w, sy = (1 - tmp.y) / 2 * this.h;
        const d = (sx - px) ** 2 + (sy - py) ** 2;
        if (d >= bd) continue;
        if (!sameDev && hit.hitDist < Infinity && cam.position.distanceTo(e.p) > hit.hitDist + 4) continue;
        bd = d; best = { dev: v.id, pin: id };
      }
    }
    return best;
  }

  // ---------------- input ----------------
  bind() {
    const el = this.renderer.domElement;
    this.handlers = {
      down: e => this.onDown(e), move: e => this.onMove(e), up: e => this.onUp(e),
      cancel: e => { this.ptrs.delete(e.pointerId); this.pinch = null; this.endDrag(true); },
      leave: () => { if (!this.drag && !this.press) { this.setHover(null); this.mouse = null; this.updateGhost(); } },
      wheel: e => this.onWheel(e),
      menu: e => e.preventDefault(),
      dbl: e => { const pk = this.pick(e, { pins: false }); if (pk.dev) this.focus(pk.dev); },
      key: e => this.onKey(e),
    };
    el.addEventListener('pointerdown', this.handlers.down);
    el.addEventListener('pointermove', this.handlers.move);
    el.addEventListener('pointerup', this.handlers.up);
    el.addEventListener('pointercancel', this.handlers.cancel);
    el.addEventListener('pointerleave', this.handlers.leave);
    el.addEventListener('wheel', this.handlers.wheel, { passive: false });
    el.addEventListener('contextmenu', this.handlers.menu);
    el.addEventListener('dblclick', this.handlers.dbl);
    this.el.addEventListener('keydown', this.handlers.key);
  }
  onDown(e) {
    const el = this.renderer.domElement;
    el.setPointerCapture?.(e.pointerId);
    this.el.focus?.({ preventScroll: true });
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.ptrs.size === 2) {
      this.endDrag(true); this.press = null;
      const [a, b] = [...this.ptrs.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return;
    }
    const pk = this.pick(e);
    this.press = { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey, pk, moved: false, lx: e.clientX, ly: e.clientY };
    const robo = this.robo;
    if (e.button === 0 && pk.control && !robo.tool && !(pk.control.near && pk.pin)) {
      if (pk.control.near) this.press.flip = pk;              // flipped on click; a drag moves the part
      else { this.startControl(pk, e); return; }
    }
    if (e.button === 0 && pk.pin && robo.tool?.kind !== 'place') {
      // start a wire here (or finish one); a drag from a pin to another pin also works
      if (robo.tool?.kind === 'wire') { this.press.finishOnUp = true; return; }
      // a breadboard is nearly all holes: there a click starts the wire and a drag moves the board
      if (isBreadboard(robo.dev(pk.pin.dev)?.type)) { this.press.holeClick = pk.pin; return; }
      robo.startWire(pk.pin.dev, pk.pin.pin);
      this.press.wireFrom = true;
      return;
    }
  }
  onMove(e) {
    if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch && this.ptrs.size === 2) {
      const [a, b] = [...this.ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      this.ctl.zoom(this.pinch.d / Math.max(1, d)); this.ctl.pan(x - this.pinch.x, y - this.pinch.y, this.h);
      this.pinch = { d, x, y }; this.camAuto = false; this.dirty = true;
      return;
    }
    const P = this.press, robo = this.robo;
    if (P) {
      const dx = e.clientX - P.lx, dy = e.clientY - P.ly;
      P.lx = e.clientX; P.ly = e.clientY;
      if (!P.moved && Math.hypot(e.clientX - P.x, e.clientY - P.y) > DRAG_PX) {
        P.moved = true;
        if (!this.drag) this.beginDrag(e, P);
      }
      if (this.drag) {
        const D = this.drag;
        if (D.kind === 'camera') {
          if (D.pan || e.shiftKey) this.ctl.pan(dx, dy, this.h); else this.ctl.orbit(dx, dy);
          this.camAuto = false; this.dirty = true;
        } else if (D.kind === 'move') this.dragMove(e);
        else if (D.kind === 'control') this.dragControl(e, dx, dy);
      }
    }
    if (this.drag?.kind === 'camera' || this.drag?.kind === 'control') return;
    // a part picked from the catalog leaves focus on its button: bring it to the bench so R and Esc work here
    if (robo.tool && !this.el.contains(document.activeElement) && !isEditable(document.activeElement)) this.el.focus({ preventScroll: true });
    // hover, ghost and live wire
    const pk = this.pick(e, { pins: this.drag?.kind !== 'move' && robo.tool?.kind !== 'place' });
    this.mouse = pk;
    this.setHover(pk);
    if (robo.tool?.kind === 'place') this.updateGhost();
    if (robo.tool?.kind === 'wire') this.updateLiveWire();
    this.cursor();
  }
  onUp(e) {
    this.ptrs.delete(e.pointerId);
    if (this.pinch) { if (this.ptrs.size < 2) this.pinch = null; return; }
    const P = this.press, robo = this.robo;
    this.press = null;
    if (!P) return;
    if (this.drag) {
      const D = this.drag;
      if (D.kind === 'control') { this.endControl(); return; }
      if (D.kind === 'move') { this.finishMove(e); return; }
      if (D.kind === 'camera') { this.drag = null; this.cursor(); return; }
    }
    // a click
    const pk = this.pick(e);
    if (P.button === 2) { if (robo.tool) robo.cancel(); return; }
    if (P.button !== 0) return;
    if (P.finishOnUp || (robo.tool?.kind === 'wire' && pk.pin && !P.wireFrom)) {
      if (pk.pin) robo.finishWire(pk.pin.dev, pk.pin.pin);
      this.updateLiveWire();
      return;
    }
    if (P.holeClick) { robo.startWire(P.holeClick.dev, P.holeClick.pin); this.updateLiveWire(); return; }
    if (P.wireFrom) {
      // released on another pin after a drag → finish; a plain click leaves the wire following the pointer
      if (P.moved && pk.pin && (pk.pin.dev !== robo.tool?.from?.dev || pk.pin.pin !== robo.tool?.from?.pin)) robo.finishWire(pk.pin.dev, pk.pin.pin);
      return;
    }
    if (P.flip && !robo.tool) { this.startControl(P.flip, e); this.endControl(); return; }
    if (robo.tool?.kind === 'place') { this.placeGhost(e.shiftKey || P.shift); return; }
    if (robo.tool?.kind === 'wire') return;
    if (pk.wire && (!pk.dev || pk.wireDist <= pk.hitDist)) robo.select({ kind: 'wire', id: pk.wire });
    else if (pk.dev) robo.select({ kind: 'device', id: pk.dev });
    else robo.select(null);
  }
  beginDrag(e, P) {
    const robo = this.robo, pk = P.pk;
    if (P.wireFrom) { this.drag = { kind: 'wire' }; return; }
    const pan = P.button === 1 || P.button === 2 || P.shift;
    if (P.button === 0 && !pan && pk.dev && !robo.tool) {
      const v = this.views.get(pk.dev);
      if (v && pk.ground) {
        robo.select({ kind: 'device', id: pk.dev });
        const pose = this.poseOf(v), d = v.pd;
        // the part keeps its offset from the pointer where it was pressed (the drag starts a few pixels later),
        // measured on the plane of its base. A kit (an arm, a robot) is grabbed where the pointer met it, high up on
        // its body: that point stays under the pointer.
        const lift = MODULE[d.type]?.kit && pk.point ? pk.point.y : null;
        const g = this.groundAt({ clientX: P.x, clientY: P.y }, lift ?? pose.y) || pk.ground;
        // what moves along (a breadboard's plugged-in parts, what rides a robot) is not a surface to drop onto
        const ignore = new Set([d.id]);
        for (const m of robo.project.devices) if (m.mount?.dev === d.id || (isMovingKit(d.type) && this.riders.get(m.id) === d.id)) ignore.add(m.id);
        this.drag = { kind: 'move', id: d.id, v, off: { x: pose.x - g.x, z: pose.z - g.z }, lift, y: pose.y, rot: d.pose.rot, fit: null, carry: new Map(), from: { ...d.pose }, ignore };
        this.dragMove(e);
        return;
      }
    }
    this.drag = { kind: 'camera', pan };
    this.cursor();
  }
  groundAt(e, y = 0) {
    const { v } = this.ndc(e);
    this.ray.setFromCamera(v, this.cam);
    const g = new THREE.Vector3();
    return this.ray.ray.intersectPlane(new THREE.Plane(UP, -y), g) ? g : null;
  }
  rayAt(px, py) {
    this.tmpNdc ||= new THREE.Vector2();
    this.ray.setFromCamera(this.tmpNdc.set((px / this.w) * 2 - 1, -(py / this.h) * 2 + 1), this.cam);
    return this.ray.ray;
  }
  // The point under the pointer (canvas px, py) on the surface a part of `type` is put down on: the top of a breadboard
  // (parts and modules sit on it), the deck of a driving robot (anything but a kit can ride one) or the bench / arena
  // floor. Aiming at a breadboard hole therefore puts the part in that hole: the floor point under the pointer would be
  // a few rows further back at a slanted view. ignore: devices that are not surfaces now (the part being moved and what
  // moves with it). → { p: Vector3, y, on: devId | null } | null (reused object)
  surfaceAt(px, py, type, ignore = null) {
    const ray = this.rayAt(px, py), o = ray.origin, dir = ray.direction;
    const S = this.surf || (this.surf = { p: new THREE.Vector3(), y: 0, on: null });
    const kit = !!MODULE[type]?.kit, onBoard = !kit && !isBreadboard(type);
    let best = Infinity;
    const take = (t, x, y, z, on) => { best = t; S.p.set(x, y, z); S.y = y; S.on = on; };
    if (Math.abs(dir.y) > 1e-9) {
      for (const v of this.views.values()) {
        if (ignore?.has(v.id) || !v.view.root.visible) continue;
        if (onBoard && isBreadboard(v.type)) {
          const P = this.poseOf(v), y = P.y + BB_TOP, t = (y - o.y) / dir.y;
          if (!(t > 0) || t >= best) continue;
          const x = o.x + dir.x * t, z = o.z + dir.z * t, [lx, lz] = toLocal(P, x, z), L = layoutOf(v.type, v.pd.props);
          if (Math.abs(lx) <= L.w / 2 && Math.abs(lz) <= L.d / 2) take(t, x, y, z, v.id);
        } else if (!kit && isMovingKit(v.type)) {
          // the deck, like a breadboard's top: its plane inside the chassis footprint, so a part aimed anywhere over
          // the chassis lands on it, even where the pointer first meets a wheel, a wire or a sensor (from far away, at
          // the arena's zoom, that is most of the robot)
          const top = this.deckTop(v);
          if (top == null) continue;
          const P = this.poseOf(v), y = P.y + top, t = (y - o.y) / dir.y;
          if (!(t > 0) || t >= best) continue;
          const x = o.x + dir.x * t, z = o.z + dir.z * t;
          if (onChassis({ type: v.type, pose: P }, x, z)) take(t, x, y, z, v.id);
        }
      }
      const t = -o.y / dir.y;
      if (t > 0 && t < best) take(t, o.x + dir.x * t, 0, o.z + dir.z * t, null);
    }
    return best < Infinity ? S : null;
  }
  // A pose on a robot's deck (or on a breadboard riding it) where the robot is drawn now → the same spot in the design.
  // After a run the robot may stand somewhere else than the design has it; what rides it is kept relative to its
  // chassis, so the part lands where it was aimed (and rides there) instead of falling to the floor. Other poses stay
  // as they are.
  designPose(pose, onId) {
    let kv = onId && this.views.get(onId);
    const board = kv && !isMovingKit(kv.type);
    if (board) { const k = this.riders.get(kv.id); kv = k ? this.views.get(k) : null; }
    if (!kv || !isMovingKit(kv.type)) return pose;
    const P = this.poseOf(kv), now = { x: P.x, z: P.z, rot: P.rot || 0 }, kp = kv.pd.pose;
    if (!board && !onChassis({ type: kv.type, pose: now }, pose.x, pose.z)) return pose;
    if (now.x === kp.x && now.z === kp.z && now.rot === (kp.rot || 0)) return pose;
    const [lx, lz] = toLocal(now, pose.x, pose.z), [x, z] = toWorld(kp, lx, lz);
    return { x, z, rot: normRot((pose.rot || 0) - now.rot + (kp.rot || 0)) };
  }
  // how high a part dropped at `pose` sits: on a breadboard's top when plugged in, on a robot's deck when it lands on
  // the chassis it was aimed at, else on the bench (or a breadboard it stands over)
  dropHeight(type, fit, surf) {
    const robo = this.robo;
    if (fit.ok && fit.bb) { const bv = this.views.get(fit.bb); return (bv ? this.poseOf(bv).y : 0) + BB_TOP; }
    const kv = surf?.on && this.views.get(surf.on);
    if (kv && isMovingKit(kv.type) && onChassis({ type: kv.type, pose: this.poseOf(kv) }, fit.pose.x, fit.pose.z)) return surf.y;
    return baseHeight(robo.project, { type, pose: fit.pose, mount: null });
  }
  // Where a part aimed at `want` goes: the snapped / plugged-in drop, moved to the nearest free place when it would
  // overlap another part. Aimed at a driving robot's deck (onId: the surface it was aimed at, surfaceAt), it stays on
  // that deck: the free place is looked for only there (its centre on the chassis, so it rides the robot), and when the
  // deck has no room it is blocked (deck: the robot's label, for the message) instead of falling to the floor beside
  // the robot. → { fit, blocked: label | null, moved, deck: label | null }
  settleDrop(type, props, local, want, ignoreId, onId = null) {
    const robo = this.robo, kv = onId && this.views.get(onId);
    let deck = null;
    if (kv && isMovingKit(kv.type)) { const P = this.poseOf(kv); deck = { type: kv.type, pose: { x: P.x, z: P.z, rot: P.rot || 0 }, label: kv.pd.label }; }
    // (snapping to the 2.54 mm grid can move a part aimed at the deck's very edge off it: that counts as off the deck)
    const onDeck = f => !deck || !!f.bb || onChassis(deck, f.pose.x, f.pose.z);
    const fit = robo.dropAt(type, props, want, ignoreId);
    const hit = this.overlap(local, fit.pose, ignoreId, type);
    if (!hit && onDeck(fit)) return { fit, blocked: null, moved: false, deck: null };
    const spot = this.freeSpot(local, fit.pose, ignoreId, type, deck);
    if (spot) {
      const f2 = robo.dropAt(type, props, spot, ignoreId);
      if (!this.overlap(local, f2.pose, ignoreId, type) && onDeck(f2)) return { fit: f2, blocked: null, moved: true, deck: null };
    }
    if (!hit) return { fit, blocked: null, moved: false, deck: null };
    return { fit, blocked: hit, moved: false, deck: deck?.label || null };
  }
  dragMove(e) {
    const D = this.drag, robo = this.robo, d = D.v.pd;
    const { px, py } = this.ndc(e);
    const surf = D.lift != null ? null : this.surfaceAt(px, py, d.type, D.ignore);
    const at = surf ? surf.p : D.lift != null ? this.groundAt(e, D.lift) : null;
    if (!at) return;
    const want = { x: at.x + D.off.x, z: at.z + D.off.z, rot: d.pose.rot };
    const { fit, blocked, deck } = this.settleDrop(d.type, d.props, D.v.foot, want, d.id, surf?.on);
    D.fit = fit; D.blocked = blocked; D.deck = deck; D.on = surf?.on || null;
    D.y = this.dropHeight(d.type, fit, surf);
    // a breadboard carries what is plugged into it, a robot what sits on its chassis (as moveDevice will)
    D.carry.clear();
    const kit = isMovingKit(d.type);
    if (kit || isBreadboard(d.type)) {
      for (const m of robo.project.devices) {
        if (kit ? this.riders.get(m.id) !== d.id : m.mount?.dev !== d.id) continue;
        const [lx, lz] = toLocal(d.pose, m.pose.x, m.pose.z), [rx, rz] = rotY(fit.pose.rot, lx, lz);
        const y = kit ? this.views.get(m.id)?.pose.y ?? 0 : D.y + BB_TOP;
        D.carry.set(m.id, { x: fit.pose.x + rx, y, z: fit.pose.z + rz, rot: normRot(m.pose.rot + fit.pose.rot - d.pose.rot) });
      }
    }
    this.holePreview(fit);
    this.placeAll();
    this.syncWires(false);
    this.dirty = true; this.shadowDirty = true;
  }
  finishMove() {
    const D = this.drag, robo = this.robo;
    this.drag = null;
    this.holeDots.set([]);
    if (D.blocked) {
      robo.toast(D.deck
        ? `There's no room left for the ${D.v.pd.label} on the ${D.deck}: it would overlap the ${D.blocked}. Move a part on the deck out of the way, or put the ${D.v.pd.label} somewhere else.`
        : `There's no free room near there for the ${D.v.pd.label}: it would overlap the ${D.blocked}. Drop it on an empty part of the bench.`, 'warn');
    } else if (D.fit) robo.moveDevice(D.id, this.designPose(D.fit.pose, D.on));
    this.placeAll(); this.syncWires(false);
    this.dirty = true; this.shadowDirty = true;
    this.cursor();
  }
  endDrag(cancel) {
    if (this.drag?.kind === 'control') this.endControl();
    else if (this.drag?.kind === 'move' && cancel) { this.drag = null; this.holeDots.set([]); this.placeAll(); this.syncWires(false); }
    this.drag = null;
    this.dirty = true;
  }
  // the parts a footprint must not overlap: not breadboards, not what is plugged into the part being moved, not
  // what rides it; modules may sit on a robot's deck (a robot is only in the way of another robot)
  blockers(ignoreId, type) {
    const out = [], carrier = isMovingKit(type);
    if (isBreadboard(type)) return out;
    for (const v of this.views.values()) {
      if (v.id === ignoreId || isBreadboard(v.type)) continue;
      if (ignoreId && v.pd.mount?.dev === ignoreId) continue;
      if (carrier && this.riders.get(v.id) === ignoreId) continue;
      if (isMovingKit(v.type) && !carrier) continue;
      out.push(v);
    }
    return out;
  }
  // a footprint box (footprintOf) turned by `rot`, relative to the part's pose: [x0, x1, z0, z1] (grown by `pad` mm)
  footprint(localBox, rot, pad = 0) {
    const b = (this.tmpBox2 ||= new THREE.Box3()).copy(localBox);
    b.applyMatrix4((this.tmpM ||= new THREE.Matrix4()).makeRotationY((rot || 0) * DEG));
    return [b.min.x - pad, b.max.x + pad, b.min.z - pad, b.max.z + pad];
  }
  // other parts the footprint (footprintOf, local) would overlap at `pose` → label | null
  overlap(localBox, pose, ignoreId, type) {
    const [x0, x1, z0, z1] = this.footprint(localBox, pose.rot, -0.8);
    for (const v of this.blockers(ignoreId, type)) {
      const w = v.footW;
      if (pose.x + x0 <= w.max.x && pose.x + x1 >= w.min.x && pose.z + z0 <= w.max.z && pose.z + z1 >= w.min.z) return v.pd.label;
    }
    return null;
  }
  // The free place nearest to `pose` (on a 5.08 mm grid, up to 60 cm away; on the bench or arena floor when it was
  // aimed there) where the footprint overlaps nothing, with a little room to spare for snapping. On a robot's deck
  // (deck: { type, pose } where the robot stands) only places whose snapped centre is on its chassis count → pose | null
  freeSpot(localBox, pose, ignoreId, type, deck = null) {
    const boxes = this.blockers(ignoreId, type).map(v => [v.footW.min.x, v.footW.max.x, v.footW.min.z, v.footW.max.z]);
    const e = this.env.bounds, inside = !deck && pose.x >= e.x0 && pose.x <= e.x1 && pose.z >= e.z0 && pose.z <= e.z1;
    const size = deck && MODULE[deck.type]?.size;
    const opts = deck
      ? { step: FREE_STEP, max: Math.hypot(size?.[0] || 0, size?.[1] || 0) || FREE_MAX, keep: (x, z) => onChassis(deck, snap(x), snap(z)) }
      : { bounds: inside ? e : null, step: FREE_STEP, max: FREE_MAX };
    const at = freeSpot(this.footprint(localBox, pose.rot, 0.5), pose.x, pose.z, boxes, opts);
    return at && { x: at.x, z: at.z, rot: pose.rot };
  }
  holePreview(fit) {
    if (!fit?.bb) { this.holeDots.set([]); return; }
    const bv = this.views.get(fit.bb), y = (bv ? this.poseOf(bv).y : 0) + BB_TOP + 0.15;
    this.holeDots.set(fit.holes.map(h => ({ p: [h.x, y, h.z], color: h.ok ? '#3ee08a' : '#ff5a4a' })));
  }

  // ---------------- interactive controls (pots, sliders, buttons, switches, joystick, encoder) ----------------
  startControl(pk, e) {
    const robo = this.robo, c = pk.control, data = c.data, id = c.dev;
    robo.select({ kind: 'device', id });
    const rt = this.rt(id), d = robo.dev(id);
    this.drag = { kind: 'control', id, data, start: { x: e.clientX, y: e.clientY }, object: c.object };
    if (data.control === 'button') {
      if (data.action === 'reset') robo.setEnv(id, 'reset', true);
      else robo.setEnv(id, data.key, data.value ?? true);
      this.drag.release = () => robo.setEnv(id, data.action === 'reset' ? 'reset' : data.key, releaseValue(data.value));
    } else if (data.control === 'switch') {
      if (data.prop) robo.setProp(id, data.key, !(d.props[data.key] ?? defaultProps(d.type)[data.key]));
      else {
        const vals = data.values || [false, true], cur = rt?.env?.[data.key] ?? vals[0];
        robo.setEnv(id, data.key, cur === vals[1] ? vals[0] : vals[1]);
      }
    } else if (data.control === 'encoder') {
      this.drag.acc = 0;
      if (data.press) { robo.setEnv(id, data.press, true); this.drag.release = () => robo.setEnv(id, data.press, false); }
    } else if (data.control === 'joystick') {
      this.drag.release = () => { robo.setEnv(id, data.key, 0); robo.setEnv(id, data.keyY || 'y', 0); };
      this.dragControl(e, 0, 0);
    }
    this.dirty = true;
    this.cursor();
  }
  dragControl(e, dx, dy) {
    const D = this.drag, robo = this.robo, data = D.data, id = D.id, d = robo.dev(id), rt = this.rt(id);
    if (!d) return;
    if (data.control === 'pot') {
      const delta = (dx - dy) / 220;
      if (data.prop) {
        const ed = MODULE[d.type].edit?.find(x => x.k === data.key) || {};
        const lo = data.min ?? ed.min ?? 0, hi = data.max ?? ed.max ?? 1, step = ed.step || (hi - lo) / 100;
        const cur = +(d.props[data.key] ?? defaultProps(d.type)[data.key] ?? lo);
        D.accP = (D.accP ?? cur) + delta * (hi - lo);
        const v = Math.round(Math.min(hi, Math.max(lo, D.accP)) / step) * step;
        robo.setProp(id, data.key, +v.toFixed(4));
      } else robo.setEnv(id, data.key, clamp01((rt?.env?.[data.key] ?? 0.5) + delta));
    } else if (data.control === 'slider') {
      const g = this.groundAt(e, this.poseOf(this.views.get(id)).y + 5);
      if (!g) return;
      const v = this.views.get(id), [lx, lz] = toLocal(this.poseOf(v), g.x, g.z);
      const along = data.axis === 'z' ? lz : lx, travel = data.travel || 30;
      robo.setEnv(id, data.key, clamp01(along / travel + 0.5));
    } else if (data.control === 'joystick') {
      const k = 1 / 70;
      const jx = Math.max(-1, Math.min(1, (e.clientX - D.start.x) * k)), jy = Math.max(-1, Math.min(1, -(e.clientY - D.start.y) * k));
      // screen drag → the joystick's own axes (x → +X of the module, y → −Z)
      const v = this.views.get(id), rot = this.poseOf(v).rot * DEG - this.ctl.cur.theta;
      const c = Math.cos(rot), s = Math.sin(rot);
      robo.setEnv(id, data.key, +(jx * c + jy * s).toFixed(3));
      robo.setEnv(id, data.keyY || 'y', +(-jx * s + jy * c).toFixed(3));
    } else if (data.control === 'encoder') {
      D.acc += dx - dy;
      const steps = Math.trunc(D.acc / 16);
      if (steps) {
        D.acc -= steps * 16;
        if (D.release && data.press) { robo.setEnv(id, data.press, false); D.release = null; }
        robo.setEnv(id, data.key, Math.round(rt?.env?.[data.key] ?? 0) + steps);
      }
    }
    this.dirty = true;
  }
  endControl() {
    const D = this.drag;
    this.drag = null;
    D?.release?.();
    this.dirty = true;
    this.cursor();
  }
  onWheel(e) {
    e.preventDefault();
    const pk = this.pick(e, { pins: false });
    const c = pk.control?.data, robo = this.robo;
    if (c && !e.ctrlKey && (c.control === 'pot' || c.control === 'slider' || c.control === 'encoder')) {
      const id = pk.control.dev, rt = this.rt(id), d = robo.dev(id), sgn = e.deltaY < 0 ? 1 : -1;
      if (c.control === 'encoder') robo.setEnv(id, c.key, Math.round(rt?.env?.[c.key] ?? 0) + sgn);
      else if (c.prop) {
        const ed = MODULE[d.type].edit?.find(x => x.k === c.key) || {}, lo = c.min ?? ed.min ?? 0, hi = c.max ?? ed.max ?? 1, step = ed.step || (hi - lo) / 50;
        robo.setProp(id, c.key, +Math.min(hi, Math.max(lo, +(d.props[c.key] ?? lo) + sgn * step)).toFixed(4));
      } else robo.setEnv(id, c.key, clamp01((rt?.env?.[c.key] ?? 0.5) + sgn * (e.shiftKey ? 0.01 : 0.04)));
      this.dirty = true;
      return;
    }
    const toward = pk.point || pk.ground;
    this.ctl.zoom(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0012)), toward);
    this.camAuto = false; this.dirty = true;
  }
  onKey(e) {
    const t = e.target;
    if (t && t !== this.el && t !== this.renderer.domElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName))) return;
    const robo = this.robo, mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    let done = true;
    if (k === 'escape') {
      if (this.drag?.kind === 'move') this.endDrag(true);
      else if (robo.tool?.kind === 'wire') robo.cancelWire();
      else robo.cancel();
    } else if (k === 'r' && !mod) {
      if (robo.tool?.kind === 'place') { robo.rotateTool(e.shiftKey ? -90 : 90); }
      else if (robo.sel?.kind === 'device') robo.rotateDevice(robo.sel.id, e.shiftKey ? -90 : 90);
      else done = false;
    } else if ((k === 'delete' || k === 'backspace') && robo.sel) {
      if (robo.sel.kind === 'wire') robo.removeWire(robo.sel.id); else robo.removeDevice(robo.sel.id);
    } else if (mod && k === 'z') { if (e.shiftKey) robo.redo(); else robo.undo(); }
    else if (mod && k === 'y') robo.redo();
    else if (mod && k === 'd' && robo.sel?.kind === 'device') robo.duplicate(robo.sel.id);
    else if (!mod && k === 'f') robo.camera('fit');
    else if (!mod && k === 't') robo.camera('top');
    else done = false;
    if (done) { e.preventDefault(); e.stopPropagation(); }
  }
  cursor() {
    const robo = this.robo, d = this.drag, h = this.hover;
    this.renderer.domElement.style.cursor = d?.kind === 'camera' || d?.kind === 'move' ? 'grabbing'
      : d?.kind === 'control' ? 'grabbing'
        : robo.tool?.kind === 'place' ? 'copy'
          : h?.pin ? 'crosshair' : robo.tool?.kind === 'wire' ? 'crosshair'
            : h?.control ? 'pointer' : h?.dev ? 'grab' : h?.wire ? 'pointer' : 'default';
  }

  // ---------------- hover, labels, markers ----------------
  setHover(pk) {
    const h = pk ? { dev: pk.dev, pin: pk.pin, wire: pk.wire && (!pk.dev || pk.wireDist <= pk.hitDist) ? pk.wire : null, control: pk.control?.data.control || null, px: pk.px, py: pk.py } : null;
    const same = JSON.stringify([h?.dev, h?.pin, h?.wire, h?.control]) === JSON.stringify([this.hover?.dev, this.hover?.pin, this.hover?.wire, this.hover?.control]);
    this.hover = h;
    if (!same) {
      this.hoverFromScene = true;
      this.robo.setHover(h?.pin || null);
      this.hoverFromScene = false;
      this.showHover();
    } else if (h) this.positionLabel();
  }
  // markers for the hovered pin (from the scene or from the UI) and its whole net; the label text
  showHover() {
    const robo = this.robo, hp = robo.hoverPin;
    let netIds = null;
    const dots = [];
    if (hp) {
      const info = robo.pinInfo(hp.dev, hp.pin);
      const end = this.pinEnd(hp.dev, hp.pin);
      this.hoverRing.visible = !!end;
      if (end) this.hoverRing.position.copy(end.p);
      if (info) {
        for (const q of info.peers) { const e = this.pinEnd(q.dev, q.pin); if (e && !(q.dev === hp.dev && q.pin === hp.pin)) dots.push({ p: e.p, color: '#ffd166' }); }
        const keys = new Set(info.peers.map(q => q.dev + '.' + q.pin).concat(hp.dev + '.' + hp.pin));
        netIds = new Set(robo.project.wires.filter(w => keys.has(w.a.dev + '.' + w.a.pin) || keys.has(w.b.dev + '.' + w.b.pin)).map(w => w.id));
      }
      this.labelInfo = info;
    } else {
      this.hoverRing.visible = false; this.labelInfo = null;
    }
    if (this.hover?.wire && !hp) netIds = new Set([this.hover.wire]);
    if (robo.sel?.kind === 'wire') (netIds ||= new Set()).add(robo.sel.id);
    this.wires.highlight(netIds);
    this.netDots.set(dots);
    this.renderLabel();
    this.cursor();
    this.dirty = true;
  }
  renderLabel() {
    const L = this.label, info = this.labelInfo, robo = this.robo, h = this.hover;
    if (info) {
      const kind = isBreadboard(robo.dev(info.dev)?.type) ? holeKind(info.pin)
        : { pwr: 'power', gnd: 'ground', io: 'digital I/O', an: 'analog', pwm: 'PWM', i2c: 'I²C', spi: 'SPI', uart: 'serial', in: 'input', out: 'output', mot: 'motor', ctl: 'control', nc: 'not connected' }[info.kind] || info.kind;
      const to = [...new Set(info.net.map(q => pinRef(q.devLabel, q.label)))];
      const v = info.v != null && robo.running ? `<span class="rbs-v">${info.v.toFixed(2)} V</span>` : '';
      L.innerHTML = `<b>${esc(pinName(info.label))}</b>${info.gpio && !info.label.startsWith(info.gpio) ? ` <span class="rbs-dim">${esc(info.gpio)}</span>` : ''} <span class="rbs-dim">· ${esc(kind)} · ${esc(info.devLabel)}</span>${v}`
        + `<div class="rbs-to">${to.length ? '→ ' + esc(to.slice(0, 4).join(', ')) + (to.length > 4 ? ` +${to.length - 4}` : '') : robo.tool?.kind === 'wire' ? 'Click to connect here' : 'Not connected · click to start a wire'}</div>`;
      L.hidden = false;
    } else if (h?.wire && !robo.tool) {
      const w = robo.wire(h.wire);
      const a = w && robo.pinInfo(w.a.dev, w.a.pin), b = w && robo.pinInfo(w.b.dev, w.b.pin);
      if (a && b) { L.innerHTML = `<b>Wire</b> <span class="rbs-dim">· ${esc(pinRef(a.devLabel, a.label))} → ${esc(pinRef(b.devLabel, b.label))}</span>`; L.hidden = false; }
      else L.hidden = true;
    } else if (h?.dev && !robo.tool && !this.drag) {
      const d = robo.dev(h.dev), rt = this.rt(h.dev);
      if (d) {
        const bad = rt?.status?.damaged ? `<div class="rbs-bad">${esc(rt.status.damaged)}</div>` : '';
        L.innerHTML = `<b>${esc(d.label)}</b> <span class="rbs-dim">· ${CONTROL_HINT[h.control] || 'drag to move'}</span>${bad}`;
        L.hidden = false;
      } else L.hidden = true;
    } else L.hidden = true;
    this.positionLabel();
  }
  positionLabel() {
    const L = this.label;
    if (L.hidden) return;
    let x = this.hover?.px, y = this.hover?.py;
    const hp = this.robo.hoverPin;
    if (hp) {
      const e = this.pinEnd(hp.dev, hp.pin);
      if (e) { const s = e.p.clone().project(this.cam); x = (s.x + 1) / 2 * this.w; y = (1 - s.y) / 2 * this.h; }
    }
    if (x == null) { L.hidden = true; return; }
    const lw = L.offsetWidth || 200, lh = L.offsetHeight || 40;
    const lx = Math.min(this.w - lw - 6, Math.max(6, x + 16)), ly = Math.min(this.h - lh - 6, Math.max(6, y - lh - 14));
    L.style.transform = `translate(${Math.round(lx)}px, ${Math.round(ly)}px)`;
  }
  // while wiring: dots on every pin a wire may go to
  wireTargets() {
    const robo = this.robo, t = robo.tool;
    if (t?.kind !== 'wire') { this.targetDots.set([]); return; }
    const list = [];
    for (const v of this.views.values()) {
      if (isBreadboard(v.type)) continue;
      for (const [id, e] of Object.entries(this.pinsOf(v))) {
        if (v.id === t.from.dev && id === t.from.pin) continue;
        if (robo.wireProblem(t.from, { dev: v.id, pin: id })) continue;
        list.push({ p: e.p, color: '#6ee7b7' });
      }
    }
    this.targetDots.set(list);
  }
  updateLiveWire() {
    const robo = this.robo, t = robo.tool;
    if (t?.kind !== 'wire') { this.wires.setLive(null); this.dirty = true; return; }
    const a = this.pinEnd(t.from.dev, t.from.pin);
    let b = null;
    const m = this.mouse;
    if (m?.pin && !(m.pin.dev === t.from.dev && m.pin.pin === t.from.pin)) b = this.pinEnd(m.pin.dev, m.pin.pin);
    else if (m) {
      // a loose end follows the pointer on whatever it is over (a part, a breadboard's top, a robot's deck, the floor)
      const s = m.point ? null : this.surfaceAt(m.px, m.py, '');
      const p = m.point || s?.p || m.ground;
      if (p) b = { p: p.clone().add(this.tmpV.set(0, 1, 0)), n: UP, plug: true };
    }
    this.wires.setLive(a, b, t.color);
    this.dirty = true;
  }
  onTool() {
    const robo = this.robo, t = robo.tool;
    if (t?.kind !== 'place') this.clearGhost();
    else this.updateGhost();
    this.wireTargets();
    this.updateLiveWire();
    if (t?.kind !== 'place' || !this.ghost?.fit) this.holeDots.set([]);
    this.renderLabel();
    this.cursor();
    this.dirty = true;
  }

  // ---------------- ghost (click-to-place) ----------------
  clearGhost() {
    if (!this.ghost) return;
    this.ghost.view.dispose();
    this.ghost.mats.forEach(m => m.dispose());
    this.ghost = null;
    this.holeDots.set([]);
    this.dirty = true;
  }
  updateGhost() {
    const robo = this.robo, t = robo.tool;
    if (t?.kind !== 'place') { this.clearGhost(); return; }
    const key = t.type + '|' + JSON.stringify(t.props);
    if (this.ghost && this.ghost.key !== key) this.clearGhost();
    if (!this.ghost) {
      const dev = { id: '_ghost', type: t.type, props: { ...defaultProps(t.type), ...t.props }, state: {}, phys: {}, env: {}, status: {} };
      let view;
      try { view = createModuleView(dev, { quality: 'high', device: () => null }); } catch (err) { robo.reportBug('previewing a part', err); return; }
      const mats = [];
      view.root.traverse(o => {
        o.userData.noPick = true;
        if (!o.material) return;
        const list = Array.isArray(o.material) ? o.material : [o.material];
        const nm = list.map(m => { const n = m.clone(); n.transparent = true; n.opacity = Math.min(n.opacity ?? 1, 0.6); n.depthWrite = false; mats.push(n); return n; });
        o.material = Array.isArray(o.material) ? nm : nm[0];
        o.castShadow = false;
      });
      view.update(dev, 0);
      view.root.updateMatrixWorld(true);
      const local = new THREE.Box3().setFromObject(view.root);
      const NG = this.ghost = { key, view, mats, local, foot: footprintOf(view.root, local), fit: null, bad: false, ready: true };
      this.scene.add(view.root);
      // its see-through materials may need shaders of their own: it shows once they are linked (no stall meanwhile)
      const ready = this.prepare(view.root, false);
      if (ready) {
        NG.ready = false;
        ready.then(() => { if (this.ghost !== NG) return; NG.ready = true; this.updateGhost(); });
      }
    }
    const G = this.ghost, m = this.mouse;
    // the part goes where the pointer meets the surface it lands on (a breadboard's top, a robot's deck, the floor)
    const surf = m && this.surfaceAt(m.px, m.py, t.type);
    G.view.root.visible = !!surf && G.ready;
    G.fit = null;
    if (!surf) { this.holeDots.set([]); this.dirty = true; return; }
    // centred under the pointer, or at the nearest free place when that spot is taken (the ghost shows where)
    const { fit, blocked, moved, deck } = this.settleDrop(t.type, t.props, G.foot, { x: surf.p.x, z: surf.p.z, rot: t.rot || 0 }, null, surf.on);
    G.fit = fit; G.blocked = blocked; G.moved = moved; G.deck = deck; G.on = surf.on;
    const y = this.dropHeight(t.type, fit, surf);
    G.view.root.position.set(fit.pose.x, y, fit.pose.z);
    G.view.root.rotation.set(0, fit.pose.rot * DEG, 0);
    const bad = !!G.blocked;
    if (bad !== G.bad) {
      G.bad = bad;
      for (const mm of G.mats) if (mm.emissive) { mm.emissive.set(bad ? 0xff2a1a : 0x000000); mm.emissiveIntensity = bad ? 0.6 : 1; }
    }
    this.holePreview(fit);
    this.dirty = true;
  }
  placeGhost(keep) {
    const robo = this.robo, t = robo.tool, G = this.ghost;
    if (!t || !G?.fit) return;
    if (G.blocked) {
      robo.toast(G.deck
        ? `There's no room left for the ${shortName(t.type)} on the ${G.deck}: it would overlap the ${G.blocked}. Move a part on the deck out of the way, or put the ${shortName(t.type)} somewhere else.`
        : `There's no free room near there: it would overlap the ${G.blocked}. Aim at an empty part of the bench (zoom out to see more of it).`, 'warn');
      return;
    }
    const { type, props } = t;
    robo.addDevice(type, props, this.designPose(G.fit.pose, G.on));
    if (keep) { robo.tool = { ...t }; robo.emit('tool'); }
    else { robo.tool = null; robo.emit('tool', 'ui'); }
  }

  // ---------------- effects ----------------
  smoke(pos, big = 1) {
    if (!this.smokeTex) return;
    const mat = new THREE.SpriteMaterial({ map: this.smokeTex, transparent: true, depthWrite: false, color: 0x8f8f8f });
    const s = new THREE.Sprite(mat); s.position.copy(pos); s.userData.noPick = true;
    const vel = new THREE.Vector3((Math.random() - 0.5) * 6, 18 + Math.random() * 14, (Math.random() - 0.5) * 6);
    s.scale.setScalar(6 * big);
    this.scene.add(s);
    this.particles.push({ s, vel, life: 2.4 + Math.random() * 1.4, age: 0, big });
  }
  damageFx(dt) {
    let any = false;
    const now = performance.now(), hurt = this.hurt;
    hurt.clear();
    const devs = this.robo.sim?.devices;
    if (devs) for (const s of devs.values()) if (s.status?.damaged) hurt.add(s.kitOf || s.id);
    for (const v of this.views.values()) {
      const dmg = hurt.has(v.id);
      if (dmg && !v.tint) {
        // a red glow over the part, and a puff of smoke when it fails
        const size = v.local.getSize(new THREE.Vector3());
        const m = new THREE.Mesh(new THREE.BoxGeometry(size.x + 2, size.y + 2, size.z + 2), new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.16, depthWrite: false, toneMapped: false }));
        m.position.copy(v.local.getCenter(new THREE.Vector3())); m.userData.noPick = true;
        v.view.root.add(m);
        v.tint = m; v.smokeUntil = now + 9000; v.nextPuff = 0;
        const top = v.world.getCenter(new THREE.Vector3()); top.y = v.world.max.y;
        for (let i = 0; i < 8; i++) this.smoke(top, 1.2);
      } else if (!dmg && v.tint) {
        v.view.root.remove(v.tint); v.tint.geometry.dispose(); v.tint.material.dispose(); v.tint = null;
      }
      if (v.tint) {
        any = true;
        v.tint.material.opacity = 0.12 + 0.06 * Math.sin(now / 260);
        if (now < v.smokeUntil && now > v.nextPuff) {
          v.nextPuff = now + 260;
          const top = v.world.getCenter(new THREE.Vector3()); top.y = v.world.max.y;
          this.smoke(top, 0.7);
        }
      }
    }
    for (const p of this.particles) {
      p.age += dt;
      const k = p.age / p.life;
      p.vel.multiplyScalar(1 - dt * 0.5);
      p.s.position.addScaledVector(p.vel, dt);
      p.s.scale.setScalar((6 + k * 26) * p.big);
      p.s.material.opacity = 0.5 * (1 - k) * Math.min(1, p.age * 4);
    }
    if (this.particles.some(p => p.age >= p.life)) {
      for (const p of this.particles) if (p.age >= p.life) { this.scene.remove(p.s); p.s.material.dispose(); }
      this.particles = this.particles.filter(p => p.age < p.life);
    }
    return any || this.particles.length > 0;
  }
  // light from the brightest LEDs and lasers onto what is around them (a few point lights, reused)
  glowLights() {
    const G = this.glow;
    let n = 0;
    for (const v of this.views.values()) {
      const rt = this.rt(v.id), st = rt?.state;
      if (!st || rt.status?.damaged) continue;
      let b = 0, col = 0;
      if (v.type === 'led') { b = +st.brightness || 0; col = LED_HEX[rt.props?.color] || LED_HEX.red; }
      else if (v.type === 'rgb_led' && Array.isArray(st.rgb)) { const c = this.tmpC.setRGB(clamp01(st.rgb[0]), clamp01(st.rgb[1]), clamp01(st.rgb[2])); b = Math.max(c.r, c.g, c.b); col = c.getHex(); }
      else if (v.type === 'laser_ky008') { b = st.on ? (st.brightness ?? 1) : 0; col = 0xff2010; }
      if (b <= 0.05) continue;
      const g = G[n] || (G[n] = { b: 0, col: 0, v: null });
      g.b = b; g.col = col; g.v = v; n++;
    }
    for (let i = n; i < G.length; i++) G[i].b = -1;
    if (n > 1) G.sort((a, b) => b.b - a.b);
    this.ledLights.forEach((l, i) => {
      const c = i < n ? G[i] : null;
      if (!c) { l.intensity = 0; return; }
      const w = c.v.world;
      l.position.set((w.min.x + w.max.x) / 2, w.max.y + 4, (w.min.z + w.max.z) / 2); l.color.setHex(c.col); l.intensity = Math.min(1.4, c.b) * 9;
    });
  }

  // ---------------- per frame ----------------
  // One animation frame (robo.onFrame). dt is real time; the views animate by the simulated time that passed
  // (robo.simDt), so a simulation running slower than real time moves them slower too. Nothing here allocates on
  // an ordinary frame.
  frame(rawDt) {
    if (!this.warm) return;                     // shaders still compiling (warmUp): nothing is drawn yet
    const robo = this.robo, running = robo.running, dt = Math.min(rawDt, 0.1);
    if (Math.min(devicePixelRatio || 1, MAX_PR) !== this.pr) this.resize();   // another screen
    if (robo.project !== this.projectRef) this.sync();
    let moved = false;
    if (running || this.dirty) {
      // animate views from the runtime devices (LEDs, servo horns, displays, kits)
      for (const v of this.views.values()) {
        const rt = this.rt(v.id);
        if (!rt) continue;
        try {
          if (v.view.update(rt, running ? robo.simDt : 0)) {
            moved = true;
            if (v.type === 'balance_bot') { v.pinsVer = -1; v.ver++; }   // its pins tilt with the body
          }
        } catch (err) { if (!v.warned) { v.warned = true; robo.reportBug(`animating the ${v.pd.label}`, err); } }
      }
      if (this.placeAll()) moved = true;
      if (this.syncWires(false)) moved = true;
      if (this.syncWorld()) moved = true;
      this.glowLights();
    }
    if (this.damageFx(dt)) this.dirty = true;
    // camera follows a driving robot; the arena's 'fit' view keeps its robot where it framed it (unless the user turned
    // following off)
    const f = robo.view.follow && this.views.get(robo.view.follow);
    if (f) { const p = this.poseOf(f); this.ctl.goal.target.lerp(this.tmpV.set(p.x, 30, p.z), 1 - Math.exp(-dt * 6)); }
    else if (this.camAuto && this.fitTrack && robo.followPref !== false) {
      const T = this.fitTrack, v = this.views.get(T.id);
      if (v) { const p = this.poseOf(v); this.ctl.goal.target.lerp(this.tmpV.set(p.x + T.dx, T.y, p.z + T.dz), 1 - Math.exp(-dt * 6)); }
    }
    const camMoving = this.ctl.update(Math.min(dt, 0.05));
    if (robo.hoverPin && (running || camMoving)) {
      // the live reading in the pin label refreshes about ten times a second
      const t = performance.now();
      if (running && t - (this.labelT || 0) > 100) { this.labelT = t; this.labelInfo = robo.pinInfo(robo.hoverPin.dev, robo.hoverPin.pin); this.renderLabel(); }
      else this.positionLabel();
    }
    if (this.hoverRing.visible) {
      const d = this.cam.position.distanceTo(this.hoverRing.position);
      this.hoverRing.scale.setScalar(Math.max(2.4, d * 0.018));
    }
    this.outlineTarget();
    if (moved) this.shadowDirty = true;
    if (!(running || this.dirty || camMoving || this.drag)) return;
    // under a full-screen dialog nothing shows: no drawing while idle, a few frames a second while running
    if (this.covered() && (!running || performance.now() - (this.drawnAt || 0) < COVERED_MS)) return;
    this.draw(running);
  }
  // Is a full-screen dialog (aria-modal, on an overlay that covers the whole bench) open? Checked a few times a second.
  covered() {
    const t = performance.now();
    if (t - (this.coverT || 0) < COVER_CHECK_MS) return this.isCovered;
    this.coverT = t;
    this.isCovered = false;
    if (typeof document === 'undefined') return false;
    const r = this.el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    for (const m of document.querySelectorAll('[aria-modal="true"]')) {
      // the dialog's overlay (its parent) when it has one: a phone app's own sheet covers only the phone
      const o = m.parentElement && m.parentElement !== document.body ? m.parentElement : m, b = o.getBoundingClientRect();
      if (b.left <= r.left + 1 && b.top <= r.top + 1 && b.right >= r.right - 1 && b.bottom >= r.bottom - 1) { this.isCovered = true; break; }
    }
    return this.isCovered;
  }
  // the selection's outline (or a soft one on the part under the pointer)
  outlineTarget() {
    const robo = this.robo, O = this.outline;
    const sel = robo.sel?.kind === 'device' ? this.views.get(robo.sel.id) : null;
    const selWire = robo.sel?.kind === 'wire' ? this.wires.mesh(robo.sel.id) : null;
    const hov = !sel && !selWire && this.hover?.dev && !this.hover.pin && !robo.tool ? this.views.get(this.hover.dev) : null;
    const want = sel ? sel.view.root : selWire || (hov ? hov.view.root : null);
    if ((O.selectedObjects[0] || null) !== want || O.selectedObjects.length > 1) { O.selectedObjects = want ? [want] : []; this.dirty = true; }
    O.visibleEdgeColor.set(sel || selWire ? ACCENT : 0xd8dde3);
    O.edgeStrength = sel || selWire ? 4 : 2.2;
  }
  // render now (shadows are redrawn at most every 40 ms while running)
  draw(running = false) {
    const now = performance.now();
    if (this.shadowDirty && now - this.shadowT > (running ? 40 : 0)) { this.renderer.shadowMap.needsUpdate = true; this.shadowDirty = false; this.shadowT = now; }
    this.composer.render();
    this.dirty = false; this.drawnAt = now;
  }
}

function isEditable(el) {
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}
function clamp01(v) { return Math.min(1, Math.max(0, +v || 0)); }
function releaseValue(v) { return typeof v === 'string' ? '' : typeof v === 'number' ? 0 : false; }
// The floor footprint of a view built at the origin: the box of its meshes that come lower than FOOT_H. Parts collide
// there; an arm reaching over the bench, or a servo's raised tabs, leave room for other parts underneath. → Box3
function footprintOf(root, all) {
  const foot = new THREE.Box3(), b = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse(o => { if (o.isMesh && visibleUp(o)) { b.setFromObject(o); if (b.min.y < FOOT_H) foot.union(b); } });
  return foot.isEmpty() ? all.clone() : foot;
}
function visibleUp(o) { for (let x = o; x; x = x.parent) if (x.visible === false) return false; return true; }
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }
