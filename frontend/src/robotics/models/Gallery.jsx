// Robotics Lab — development gallery (npm run dev → #/gallery): every module view side by side in one renderer,
// one row per manifest group, with animated fake states, pin labels to check header order, and click-to-focus.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MODULES, MODULE, GROUPS, defaultProps } from '../manifest.js';
import { FONT5X7 } from '../shared/font5x7.js';
import { createModuleView, hasView } from './index.js';

const GAP = 28, LINE_GAP = 26, ROW_GAP = 70, WRAP = 640;
const SIDE_COL = { top: '#2f6fd6', bottom: '#2a9a4a', left: '#d9731c', right: '#8a4fd6', none: '#555a62' };

// ---------- fake device states ----------
const BLINK = t => (Math.floor(t * 2) % 2 ? 1 : 0);
function monoText(d, s, x0, y0, scale) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i) & 0xff;
    for (let cx = 0; cx < 5; cx++) {
      const col = FONT5X7[c * 5 + cx];
      for (let ry = 0; ry < 7; ry++) if (col & (1 << ry)) for (let a = 0; a < scale; a++) for (let b2 = 0; b2 < scale; b2++) {
        const x = x0 + (i * 6 + cx) * scale + a, y = y0 + ry * scale + b2;
        if (x >= 0 && x < d.w && y >= 0 && y < d.h) d.data[y * d.w + x] = 1;
      }
    }
  }
}
const SEG = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
const SMILEY = [0x3c, 0x42, 0xa5, 0x81, 0xa5, 0x99, 0x42, 0x3c];
const ENV_SWEEP = {
  pot: (e, t) => { e.pos = 0.5 + 0.5 * Math.sin(t * 0.8); },
  slide_pot: (e, t) => { e.pos = 0.5 + 0.5 * Math.sin(t * 0.7); },
  joystick: (e, t) => { e.x = Math.cos(t * 1.2); e.y = Math.sin(t * 1.2); e.pressed = Math.floor(t / 3) % 2 === 1 && t % 3 < 0.4; },
  pushbutton: (e, t) => { e.pressed = t % 1.6 < 0.4; },
  toggle_switch: (e, t) => { e.side = Math.floor(t / 2) % 2 ? 'B' : 'A'; },
  limit_switch: (e, t) => { e.pressed = t % 2 < 0.8; },
  encoder_ky040: (e, t) => { e.position = Math.floor(t * 3); e.pressed = t % 4 < 0.3; },
  keypad_4x4: (e, t) => { e.key = '123A456B789C*0#D'[Math.floor(t * 1.5) % 16]; },
  touch_ttp223: (e, t) => { e.touch = t % 2 < 1; },
  fsr402: (e, t) => { e.forceN = t % 2 < 1 ? 10 : 0; },
};
function fakeDevice(type, id) {
  const def = MODULE[type], props = defaultProps(type);
  const dev = { id, type, props, state: {}, env: { threshold: 0.5 }, status: { powered: true }, display: null, phys: {} };
  if (type === 'oled_ssd1306') dev.display = { kind: 'mono', w: 128, h: props.height || 64, data: new Uint8Array(128 * (props.height || 64)), on: true, contrast: 0xcf, invert: false, color: props.color || 'white', version: 0 };
  if (type === 'lcd_i2c' || type === 'lcd_parallel') {
    const [cols, rows] = props.size === '20x4' ? [20, 4] : [16, 2], cgram = new Uint8Array(64);
    cgram.set([0x00, 0x0a, 0x1f, 0x1f, 0x0e, 0x04, 0x00, 0x00]);                 // custom character 0: a heart
    dev.display = { kind: 'chars', cols, rows, text: Array(rows).fill(' '.repeat(cols)), cgram, cursor: { col: 0, row: 0, on: false, blink: true }, backlight: true, on: true, contrast: 0.6, version: 0 };
  }
  if (type === 'tm1637') dev.display = { kind: 'seg', digits: [0, 0, 0, 0], brightness: 7, on: true, version: 0 };
  if (type === 'max7219_matrix') dev.display = { kind: 'matrix', data: new Uint8Array(64), intensity: 8, on: true, version: 0 };
  if (type === 'ws2812_strip') dev.display = { kind: 'rgb', n: props.count || 8, data: new Uint8Array((props.count || 8) * 3), on: true, dim: 1, version: 0 };
  if (def.kit) dev.subs = (def.subs?.(props) || []).map(s => ({ key: s.key, dev: { id: `${id}/${s.key}`, type: s.type, props: defaultProps(s.type), state: {}, env: {}, status: { powered: true }, phys: { angle: 90, speed: 0, rpm: 0 } } }));
  return dev;
}
function animate(dev, t) {
  const st = dev.state, P = dev.props, k = dev.type, d = dev.display;
  ENV_SWEEP[k]?.(dev.env, t);
  if (MODULE[k].mcu || MODULE[k].group === 'Boards') st.leds = { power: k === 'pico' || k === 'picow' ? 0 : 1, builtin: BLINK(t), tx: t % 0.5 < 0.1 ? 1 : 0, rx: t % 0.7 < 0.1 ? 1 : 0 };
  if (k === 'uln2003') st.leds = [0, 1, 2, 3].map(i => Math.floor(t * 4) % 4 === i);
  if (k === 'relay_1ch') { st.closed = !!BLINK(t * 0.5); st.drive = st.closed; }
  if (k === 'mosfet_irf520') { st.vg = 4.5; st.duty = 0.5 + 0.5 * Math.sin(t); }
  if (dev.env.threshold != null) { dev.env.threshold = 0.5 + 0.4 * Math.sin(t * 0.6); st.read = { out: BLINK(t * 0.7), ao: 0.5 }; }
  if (k === 'touch_ttp223') st.read = { out: dev.env.touch ? 1 : 0 };
  if (k === 'ir_receiver') st.sKey = t % 2 < 0.3 ? 2 : 1;
  if (k === 'led') st.brightness = 0.5 + 0.5 * Math.sin(t * 2);
  if (k === 'rgb_led') st.rgb = [0.5 + 0.5 * Math.sin(t), 0.5 + 0.5 * Math.sin(t + 2.1), 0.5 + 0.5 * Math.sin(t + 4.2)];
  if (k === 'laser_ky008') { st.on = t % 3 < 2; st.brightness = 1; }
  if (k === 'buzzer_active' || k === 'buzzer_passive') { st.on = t % 2 < 1.2; st.volume = 0.8; st.freq = k === 'buzzer_active' ? 2300 : 440 + 200 * Math.sin(t); }
  if (k === 'tp4056') st.phase = ['idle', 'cc', 'cv', 'done'][Math.floor(t / 2) % 4];
  if (k === 'bench_psu') { st.v = P.volts; st.i = 0.25 + 0.2 * Math.sin(t); st.cc = Math.floor(t / 4) % 3 === 2; }
  if (k === 'hc05' || k === 'hc06' || k === 'hm10') { st.connected = Math.floor(t / 6) % 2 === 1; st.at = false; }
  if (k === 'power_switch') st.on = Math.floor(t / 2) % 2 === 0;
  if (d?.kind === 'mono' && Math.floor(t * 10) !== d._f) {
    d._f = Math.floor(t * 10);
    d.data.fill(0);
    for (let x = 0; x < 128; x++) { d.data[x] = 1; d.data[(d.h - 1) * 128 + x] = 1; }
    for (let y = 0; y < d.h; y++) { d.data[y * 128] = 1; d.data[y * 128 + 127] = 1; }
    monoText(d, 'Hello!', 6, 4, 2);
    monoText(d, `t=${t.toFixed(1)}s`, 6, d.h > 32 ? 24 : 20, 1);
    if (d.h > 32) for (let x = 4; x < 124; x++) { const y = Math.round(48 + 9 * Math.sin(x / 8 + t * 3)); d.data[y * 128 + x] = 1; }
    d.version++;
  }
  if (d?.kind === 'chars' && Math.floor(t) !== d._f) {
    d._f = Math.floor(t);
    const pad = s => s.padEnd(d.cols).slice(0, d.cols);
    d.text = [pad('Hello, world!'), pad(`Robotics Lab ${String.fromCharCode(0)} ${d._f % 100}`), pad('Temp 23.5\xdfC'), pad('\xff\xff\xff\xff\xff\xff 60%')].slice(0, d.rows);
    d.cursor = { col: 13, row: 0, on: false, blink: true };
    d.version++;
  }
  if (d?.kind === 'seg' && Math.floor(t * 2) !== d._f) {
    d._f = Math.floor(t * 2);
    d.digits = [SEG[1], SEG[2] | (d._f % 2 ? 0x80 : 0), SEG[3], SEG[4]];
    d.version++;
  }
  if (d?.kind === 'matrix' && Math.floor(t) !== d._f) {
    d._f = Math.floor(t);
    const flip = d._f % 4 === 3;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) d.data[r * 8 + c] = (SMILEY[flip && r === 5 ? 4 : r] >> (7 - c)) & 1;
    d.version++;
  }
  if (d?.kind === 'rgb') {
    for (let i = 0; i < d.n; i++) {
      const c = new THREE.Color().setHSL((i / d.n + t * 0.25) % 1, 1, 0.5);
      d.data[i * 3] = c.r * 255; d.data[i * 3 + 1] = c.g * 255; d.data[i * 3 + 2] = c.b * 255;
    }
    d.version++;
  }
  // actuators and kits (R-models-kits views): servos sweep, motors spin, arms and cars move
  const sw = 90 + 60 * Math.sin(t * 0.9);
  dev.phys.angle = sw; dev.phys.speed = 0.7; dev.phys.rpm = 120;
  for (const [i, s] of (dev.subs || []).entries()) Object.assign(s.dev.phys, { angle: 90 + 50 * Math.sin(t * 0.8 + i), speed: 0.7, rpm: 120 });
  if (k.startsWith('arm_')) {
    const j = Object.fromEntries((dev.subs || []).map(s => [s.key.toLowerCase(), s.dev.phys.angle]));
    dev.phys.joints = j; dev.phys.gapMm = 50 * Math.min(1, Math.max(0, (120 - (j.grip ?? 90)) / 90));
  }
  const wa = t * 6;
  if (k.startsWith('car_') || k === 'balance_bot') dev.phys.wheels = { L: wa, R: wa, FL: wa, RL: wa, FR: wa, RR: wa };
  if (k === 'balance_bot') dev.phys.tilt = 8 * Math.sin(t * 1.3);
  if (k === 'pan_tilt') { dev.phys.pan = 40 * Math.sin(t * 0.7); dev.phys.tilt = 25 * Math.sin(t * 0.9); }
  if (k === 'linear_stage') { dev.phys.x = 50 + 45 * Math.sin(t * 0.5); dev.phys.screwAngle = t * 8; }
}

// ---------- labels ----------
function textTexture(lines, w, h, bg, fg = '#f2f1ec') {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  if (bg) { g.fillStyle = bg; g.beginPath(); g.roundRect(0, 0, w, h, h * 0.2); g.fill(); }
  g.fillStyle = fg; g.textBaseline = 'middle';
  lines.forEach(([s, size, weight, x = 8], i) => { g.font = `${weight} ${size}px "Chakra Petch", "Inter", sans-serif`; g.fillText(s, x, (h * (i + 0.5)) / lines.length); });
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
// all pin labels of one view in one draw: an atlas of 128 × 32 cells and a billboarded instanced quad per pin
const LABEL_VS = `
  attribute vec2 cell;
  uniform vec2 cellSize; uniform vec2 size;
  varying vec2 vUv;
  void main() {
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    mv.xy += position.xy * size;
    gl_Position = projectionMatrix * mv;
    vUv = cell + uv * cellSize;
  }`;
// scaled under the bloom threshold (exposure brings it back up) so the labels stay sharp instead of glowing
const LABEL_FS = `
  uniform sampler2D map; varying vec2 vUv;
  void main() { vec4 c = texture2D(map, vUv); if (c.a < 0.2) discard; gl_FragColor = vec4(c.rgb * 0.6, c.a); }`;
function pinLabels(view, def) {
  const sideOf = {}, order = {};
  for (const h of def.headers || []) h.pins.forEach((id, i) => { sideOf[id] = h.side; order[id] = i + 1; });
  const ids = Object.keys(view.pins), cols = 8, rows = Math.ceil(ids.length / cols);
  const cv = document.createElement('canvas'); cv.width = cols * 128; cv.height = Math.max(1, rows) * 32;
  const g = cv.getContext('2d');
  g.textBaseline = 'middle'; g.textAlign = 'center';
  ids.forEach((id, i) => {
    const x = (i % cols) * 128, y = Math.floor(i / cols) * 32;
    g.fillStyle = SIDE_COL[sideOf[id] || 'none']; g.beginPath(); g.roundRect(x + 2, y + 2, 124, 28, 7); g.fill();
    g.fillStyle = '#ffffff'; g.font = '600 19px "Inter", sans-serif';
    g.fillText(order[id] ? `${order[id]}·${id}` : id, x + 64, y + 16, 118);
  });
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.PlaneGeometry(1, 1), cell = new Float32Array(ids.length * 2);
  ids.forEach((id, i) => { cell[i * 2] = (i % cols) / cols; cell[i * 2 + 1] = 1 - (Math.floor(i / cols) + 1) / Math.max(1, rows); });
  geo.setAttribute('cell', new THREE.InstancedBufferAttribute(cell, 2));
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: tex }, cellSize: { value: new THREE.Vector2(1 / cols, 1 / Math.max(1, rows)) }, size: { value: new THREE.Vector2(6.4, 1.6) } },
    vertexShader: LABEL_VS, fragmentShader: LABEL_FS, depthTest: false, transparent: true,
  });
  const inst = new THREE.InstancedMesh(geo, mat, ids.length), m = new THREE.Matrix4();
  ids.forEach((id, i) => { const p = view.pins[id]; inst.setMatrixAt(i, m.makeTranslation(p.x, p.y + 2.2, p.z)); });
  inst.renderOrder = 10; inst.frustumCulled = false;
  inst.raycast = () => {};
  return { obj: inst, dispose() { geo.dispose(); mat.dispose(); tex.dispose(); } };
}

// ---------- the gallery ----------
// Deep links: #/gallery?focus=g:boards (a whole row; any start of the row name, any case) or ?focus=m:uno (one module),
// plus &labels=1 to show pin labels, and for one module &angle=iso|top|front|back|left|right|low and &zoom=0.2…4
// (camera distance factor). Changing the link re-frames at once.
const query = () => new URLSearchParams(location.hash.split('?')[1] || '');
const ANGLES = { iso: [0.25, 0.9, 0.8], top: [0, 1, 0.02], front: [0, 0.45, 1], back: [0, 0.45, -1], left: [-1, 0.45, 0], right: [1, 0.45, 0], low: [0.7, 0.28, 0.8] };

export default function Gallery() {
  const host = useRef(null), api = useRef({});
  const [labels, setLabels] = useState(() => query().get('labels') === '1');
  const [running, setRunning] = useState(true);
  const [info, setInfo] = useState(null);

  useEffect(() => {
    const el = host.current;
    const R = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    R.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFShadowMap; R.shadowMap.autoUpdate = false;
    R.toneMapping = THREE.NeutralToneMapping; R.toneMappingExposure = 1.9;
    el.appendChild(R.domElement);
    const S = new THREE.Scene();
    S.background = new THREE.Color(0x15181c);
    const pm = new THREE.PMREMGenerator(R);
    S.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    S.environmentIntensity = 0.2;
    pm.dispose();
    S.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2420, 0.2));
    const key = new THREE.DirectionalLight(0xfff3e4, 0.9);
    key.castShadow = true; key.shadow.mapSize.set(4096, 4096); key.shadow.bias = -0.0003; key.shadow.normalBias = 0.6; key.shadow.radius = 4;
    S.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xcfe0ff, 0.22); fill.position.set(600, 400, -500); S.add(fill);
    const cam = new THREE.PerspectiveCamera(35, 1, 2, 20000);
    const controls = new OrbitControls(cam, R.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.12; controls.maxPolarAngle = Math.PI * 0.49;

    // build every view: one block per group, wrapped into lines of at most WRAP mm, back edges aligned
    const items = [], own = [];
    const ctxFor = dev => ({ quality: 'high', device: id => dev.subs?.find(s => s.dev.id === id)?.dev });
    let z = 0, maxX = 0;
    for (const group of GROUPS) {
      const mods = MODULES.filter(m => m.group === group);
      if (!mods.length) continue;
      const groupZ = z;
      let x = 0, depth = 0;
      for (const m of mods) {
        const dev = fakeDevice(m.type, `g_${m.type}`);
        const view = createModuleView(dev, ctxFor(dev));
        // footprint of the visible meshes (hidden beams and glows do not count)
        const box = new THREE.Box3();
        view.root.updateWorldMatrix(true, true);
        view.root.traverse(o => { if (o.isMesh && o.visible) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); } });
        const bw = Math.max(10, box.max.x - box.min.x), lw = Math.max(bw, 60), lh = lw * 96 / 512;
        if (x > 0 && x + lw > WRAP) { z += depth + LINE_GAP; x = 0; depth = 0; }
        view.root.position.set(x - box.min.x, 0, z - box.min.z);
        S.add(view.root);
        const tex = textTexture([[m.name, 30, 700], [`${m.type}${hasView(m.type) ? '' : '  (fallback box)'}`, 22, 500]], 512, 96, null, hasView(m.type) ? '#e9ecf1' : '#ff8a7a');
        const lm = new THREE.MeshBasicMaterial({ map: tex, color: 0x6f747c, transparent: true, depthWrite: false });
        const lab = new THREE.Mesh(new THREE.PlaneGeometry(lw, lh).rotateX(-Math.PI / 2), lm);
        const front = z + box.max.z - box.min.z;
        lab.position.set(x + lw / 2, 0.1, front + 6 + lh / 2);
        lab.raycast = () => {};
        S.add(lab); own.push(tex, lm, lab.geometry);
        items.push({ dev, view, def: m, row: group, box: box.clone().translate(view.root.position), labels: null });
        x += lw + GAP;
        maxX = Math.max(maxX, x);
        depth = Math.max(depth, front - z + 6 + lh);
      }
      const gt = textTexture([[group.toUpperCase(), 64, 700]], 1024, 96, null, '#ff5b45');
      const gm = new THREE.MeshBasicMaterial({ map: gt, color: 0x9a9a9a, transparent: true, depthWrite: false });
      const glab = new THREE.Mesh(new THREE.PlaneGeometry(240, 22.5).rotateX(-Math.PI / 2), gm);
      glab.position.set(-140, 0.1, groupZ + 12); glab.raycast = () => {};
      S.add(glab); own.push(gt, gm, glab.geometry);
      z += depth + ROW_GAP;
    }
    // bench under everything
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(maxX + 4000, z + 4000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1b1f25, roughness: 0.92 }));
    floor.position.set(maxX / 2 - 100, -0.05, z / 2 - 60); floor.receiveShadow = true; floor.raycast = () => {};
    S.add(floor); own.push(floor.geometry, floor.material);
    const span = Math.max(maxX, z);
    key.position.set(maxX / 2 - 400, 1400, z / 2 + 700); key.target.position.set(maxX / 2, 0, z / 2);
    Object.assign(key.shadow.camera, { left: -span * 0.75, right: span * 0.75, top: span * 0.75, bottom: -span * 0.75, near: 200, far: 4000 });
    key.shadow.camera.updateProjectionMatrix();
    controls.target.set(maxX / 2, 0, z / 2 - 80);
    cam.position.set(maxX / 2, span * 0.9, z / 2 + span * 0.55);

    // post-processing like the Electronics Lab: MSAA half-float target, half-resolution bloom, output pass
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    const C = new EffectComposer(R, rt);
    C.addPass(new RenderPass(S, cam));
    const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.9, 0.55, 0.78);
    const bloomSize = bloom.setSize.bind(bloom);
    bloom.setSize = (w, h) => bloomSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    C.addPass(bloom); C.addPass(new OutputPass());
    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1;
      R.setSize(w, h); C.setPixelRatio(R.getPixelRatio()); C.setSize(w, h);
      cam.aspect = w / h; cam.updateProjectionMatrix();
    };
    // a deep-link focus is framed at once and again whenever the page changes size, until the user takes over
    let deepLink = query();
    const ro = new ResizeObserver(() => {
      resize();
      if (deepLink?.get('focus')) frame(deepLink.get('focus'), linkOpts(deepLink));
    });
    ro.observe(el); resize();

    // click to focus: pick a module, frame it, show what was hit (control tags included)
    const infoOf = (it, hit = null) => ({ name: it.def.name, type: it.def.type, pins: Object.keys(it.view.pins).length, controls: Object.keys(it.view.controls || {}), hit });
    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
    let down = null, fly = null;
    // frame a box: a module from the front right and above (or from a named side), a whole row straight from the front.
    // A deep link lands at once; a click or the "Go to…" list flies there.
    const focus = (box, row = false, o = {}) => {
      const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
      const tanV = Math.tan((cam.fov * Math.PI) / 360), tanH = tanV * cam.aspect;
      const dist = (row ? Math.max(size.x / 2 / tanH, size.z / 2 / tanV) * 1.15 + size.y : Math.max(30, size.length() * 0.75) * 2.2) * (o.zoom || 1);
      const dir = new THREE.Vector3(...(row ? [0, 0.95, 0.55] : ANGLES[o.angle] || ANGLES.iso)).normalize();
      const toP = c.clone().addScaledVector(dir, dist);
      controls.update();                         // settle any damping left from a drag before the move starts
      if (o.instant) { fly = null; controls.target.copy(c); cam.position.copy(toP); return; }
      fly = { start: performance.now(), fromT: controls.target.clone(), toT: c, fromP: cam.position.clone(), toP };
    };
    // 'g:<row name or its start>' frames a whole row, 'm:<type>' one module
    const frame = (v, o) => {
      const [kind, name] = [v.slice(0, 1), v.slice(2)], start = name.trim().toLowerCase();
      const pick = items.filter(i => (kind === 'g' ? i.row.toLowerCase().startsWith(start) : i.def.type === name));
      if (!pick.length) return;
      const box = new THREE.Box3();
      pick.forEach(i => box.union(i.box));
      focus(box, kind === 'g', o);
      if (kind === 'm') setInfo(infoOf(pick[0]));
    };
    const linkOpts = q => ({ instant: true, angle: q.get('angle') || 'iso', zoom: Math.min(4, Math.max(0.2, +q.get('zoom') || 1)) });
    const onDown = e => { down = [e.clientX, e.clientY]; deepLink = null; };
    const onUp = e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      const rc = R.domElement.getBoundingClientRect();
      ptr.set(((e.clientX - rc.left) / rc.width) * 2 - 1, -((e.clientY - rc.top) / rc.height) * 2 + 1);
      ray.setFromCamera(ptr, cam);
      const hit = ray.intersectObjects(items.map(i => i.view.root), true)[0];
      if (!hit) return;
      let o = hit.object;
      while (o && !o.userData?.type) o = o.parent;
      const it = items.find(i => i.view.root === o);
      if (!it) return;
      focus(it.box);
      setInfo(infoOf(it, hit.object.userData?.control ? { ...hit.object.userData } : null));
    };
    const onWheel = () => { deepLink = null; };
    R.domElement.addEventListener('pointerdown', onDown);
    R.domElement.addEventListener('pointerup', onUp);
    R.domElement.addEventListener('wheel', onWheel, { passive: true });

    api.current = {
      setLabels(on) {
        for (const it of items) {
          if (on && !it.labels) { it.labels = pinLabels(it.view, it.def); it.view.root.add(it.labels.obj); }
          if (it.labels) it.labels.obj.visible = on;
        }
      },
      running: true,
      goTo(v) { deepLink = null; frame(v); },
    };
    if (deepLink.get('focus')) frame(deepLink.get('focus'), linkOpts(deepLink));
    // editing the link (another module, angle or zoom) re-frames without a reload
    const onHash = () => {
      if (!location.hash.startsWith('#/gallery')) return;
      deepLink = query();
      if (deepLink.get('focus')) frame(deepLink.get('focus'), linkOpts(deepLink));
      setLabels(deepLink.get('labels') === '1');
    };
    addEventListener('hashchange', onHash);

    let raf = 0, last = performance.now(), t = 0, shadowT = 0;
    R.shadowMap.needsUpdate = true;
    const loop = now => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (fly) {
        // timed by the clock, not by frames: a throttled (hidden) tab still lands on the target after 0.45 s
        const k = Math.min(1, Math.max(0, (now - fly.start) / 450)), e = 1 - (1 - k) ** 3;
        controls.target.lerpVectors(fly.fromT, fly.toT, e); cam.position.lerpVectors(fly.fromP, fly.toP, e);
        if (k >= 1) fly = null;
      }
      controls.update();
      let moved = false;
      if (api.current.running) {
        t += dt;
        for (const it of items) { animate(it.dev, t); if (it.view.update(it.dev, dt)) moved = true; }
      }
      if (moved && now - shadowT > 250) { R.shadowMap.needsUpdate = true; shadowT = now; }
      C.render();
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      removeEventListener('hashchange', onHash);
      R.domElement.removeEventListener('pointerdown', onDown);
      R.domElement.removeEventListener('pointerup', onUp);
      R.domElement.removeEventListener('wheel', onWheel);
      for (const it of items) { it.labels?.dispose(); it.view.dispose(); }
      for (const o of own) o.dispose();
      S.environment?.dispose();
      controls.dispose(); C.dispose(); rt.dispose(); R.dispose();
      R.domElement.remove();
    };
  }, []);

  useEffect(() => { api.current.setLabels?.(labels); }, [labels]);
  useEffect(() => { api.current.running = running; }, [running]);

  const btn = { font: '600 13px var(--f-b, Inter, sans-serif)', padding: '6px 12px', borderRadius: 6, border: '1px solid #3a3f47', background: '#20242b', color: '#e9ecf1', cursor: 'pointer' };
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#15181c' }}>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
      <div style={{ position: 'absolute', left: 12, top: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', maxWidth: 'calc(100% - 24px)' }}>
        <strong style={{ font: '700 16px var(--f-h, sans-serif)', color: '#ff5b45', marginRight: 6 }}>Robotics models</strong>
        <button style={btn} onClick={() => setLabels(v => !v)}>{labels ? 'Hide pin labels' : 'Show pin labels'}</button>
        <button style={btn} onClick={() => setRunning(v => !v)}>{running ? 'Pause' : 'Animate'}</button>
        <select style={btn} defaultValue="" onChange={e => api.current.goTo?.(e.target.value)}>
          <option value="" disabled>Go to…</option>
          {GROUPS.map(g => (
            <optgroup key={g} label={g}>
              <option value={`g:${g}`}>All {g.toLowerCase()}</option>
              {MODULES.filter(m => m.group === g).map(m => <option key={m.type} value={`m:${m.type}`}>{m.name}</option>)}
            </optgroup>
          ))}
        </select>
        <span style={{ font: '12px var(--f-b, sans-serif)', color: '#9aa3ae' }}>Click a module to focus it. Pin label colours: top blue, bottom green, left orange, right purple.</span>
      </div>
      {info && (
        <div style={{ position: 'absolute', right: 12, top: 12, width: 280, padding: 12, borderRadius: 8, background: 'rgba(24,27,32,0.92)', border: '1px solid #343a42', color: '#e9ecf1', font: '13px var(--f-b, sans-serif)' }}>
          <div style={{ font: '700 15px var(--f-h, sans-serif)' }}>{info.name}</div>
          <div style={{ color: '#9aa3ae', marginBottom: 6 }}>{info.type} · {info.pins} pins</div>
          <div>Controls: {info.controls.length ? info.controls.join(', ') : 'none'}</div>
          {info.hit && <div style={{ marginTop: 6, font: '12px var(--f-m, monospace)', color: '#ffd27a' }}>{JSON.stringify(info.hit)}</div>}
        </div>
      )}
    </div>
  );
}
