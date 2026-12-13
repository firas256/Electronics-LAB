// Mechanics Lab — catalog thumbnails rendered from the same 3D models as the workshop, by one small offscreen
// renderer. Links get simple drawings of their own.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { PARTS } from '../engine/index.js';
import { createView, applyPose } from './models.js';
import { createLinkView } from './links.js';

const W = 120, H = 96;
let R = null, scene, cam;
const cache = new Map(), waiting = new Map(), queue = [];
let busy = false;

function init() {
  const cv = document.createElement('canvas'); cv.width = W * 2; cv.height = H * 2;
  R = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, preserveDrawingBuffer: true });
  R.setPixelRatio(1); R.setSize(W * 2, H * 2, false);
  R.toneMapping = THREE.NeutralToneMapping; R.toneMappingExposure = 1.2; R.outputColorSpace = THREE.SRGBColorSpace;
  scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(R);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.7;
  pm.dispose();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1));
  const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.set(-40, 80, 90); scene.add(key);
  cam = new THREE.PerspectiveCamera(28, W / H, 1, 3000);
}

// a stand-in pair of pulleys or sprockets for a belt or chain picture
function linkPicture(type) {
  const g = new THREE.Group(), parts = [];
  if (type === 'belt' || type === 'chain') {
    const t = type === 'belt' ? 'pulley' : 'sprocket', teeth = type === 'belt' ? 20 : 15;
    const a = createView({ id: 'a', type: t, props: { ...PARTS[t].props, teeth }, at: { i: 0, j: 0, layer: 0 } });
    const b = createView({ id: 'b', type: t, props: { ...PARTS[t].props, teeth }, at: { i: 0, j: 0, layer: 0 } });
    b.body.position.set(48, 0, 0);
    const r = type === 'belt' ? (teeth * 2) / (2 * Math.PI) : 6.35 / (2 * Math.sin(Math.PI / teeth));
    const l = createLinkView({ id: 'l', type, props: {} }, { kind: type, a: [0, 0, 0], b: [48, 0, 0], ra: r, rb: r, crossed: false, run: 0, axis: 'z', length: type === 'chain' ? 30 : 160 });
    parts.push(a, b, l); g.add(a.root, b.root, l.root);
  } else if (type === 'rod') {
    const l = createLinkView({ id: 'l', type, props: {} }, { kind: 'rod', a: [0, 0, 0], b: [60, 0, 0], len: 60 });
    parts.push(l); g.add(l.root);
  } else {
    const l = createLinkView({ id: 'l', type, props: {} }, { kind: 'rope', top: [0, 40, 0], hook: [0, -20, 0], side: 1 });
    const w = createView({ id: 'w', type: 'weight', props: { kg: 0.2 }, at: { i: 0, j: 0, layer: 0 } });
    applyPose(w, { kind: 'lin', pos: [0, -36, 0], u: [0, 1, 0], x: 0 });
    parts.push(l, w); g.add(l.root, w.root);
  }
  return { root: g, dispose: () => parts.forEach(p => p.dispose()) };
}

function render(kind, type, props) {
  if (!R) init();
  let view;
  if (kind === 'link') view = linkPicture(type);
  else {
    const part = { id: 'thumb', type, props: { ...PARTS[type].props, ...props }, at: { i: 0, j: 0, layer: 0 } };
    const ex = type === 'axle' ? { axis: 'z', len: 24, p0: [0, 0, 0] } : type === 'motor' ? { origin: [0, 0, 0], axis: 'z', behind: false } : { axis: 'z' };
    view = createView(part, ex);
    if (type === 'axle') applyPose(view, { kind: 'axle', p0: [0, 0, 0], p1: [0, 0, 24], angle: 0 });
  }
  scene.add(view.root);
  view.root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  view.root.traverse(o => { if (o.isMesh && o.material.visible !== false && o.layers.isEnabled(0)) box.expandByObject(o); });
  const ctr = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const rad = Math.max(4, size.length() / 2), dist = (rad / Math.sin((cam.fov * Math.PI) / 360)) * 0.8;
  const dir = new THREE.Vector3(0.45, 0.5, 1).normalize();
  cam.position.copy(ctr).addScaledVector(dir, dist); cam.lookAt(ctr);
  cam.near = dist / 20; cam.far = dist * 4; cam.updateProjectionMatrix();
  R.setClearColor(0x000000, 0); R.clear();
  R.render(scene, cam);
  const url = R.domElement.toDataURL('image/webp', 0.9);   // browsers without WebP encoding fall back to PNG
  scene.remove(view.root); view.dispose();
  return url;
}

function pump() {
  if (busy) return;
  busy = true;
  const step = () => {
    const t0 = performance.now();
    while (queue.length && performance.now() - t0 < 12) {
      const [key, kind, type, props] = queue.shift();
      let url = '';
      try { url = render(kind, type, props); } catch { url = ''; }      // a missing picture just shows the name
      cache.set(key, url);
      (waiting.get(key) || []).forEach(f => f(url)); waiting.delete(key);
    }
    if (queue.length) setTimeout(step, 4); else busy = false;
  };
  setTimeout(step, 0);
}

// → Promise of an image data URL for a catalog entry (cached per kind + type + props)
export function thumb(kind, type, props = {}) {
  const key = kind + type + JSON.stringify(props);
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  return new Promise(res => {
    if (!waiting.has(key)) { waiting.set(key, []); queue.push([key, kind, type, props]); pump(); }
    waiting.get(key).push(res);
  });
}
export const cachedThumb = (kind, type, props = {}) => cache.get(kind + type + JSON.stringify(props));
