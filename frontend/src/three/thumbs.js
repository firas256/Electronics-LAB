// Catalog thumbnails rendered from the same 3D models as the bench, one small offscreen renderer.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createPartView, thumbComp } from './models.js';

const W = 168, H = 120;
let R = null, scene, cam;
const cache = new Map(), waiting = new Map(), queue = [];
let busy = false;

function init() {
  const cv = document.createElement('canvas'); cv.width = W * 2; cv.height = H * 2;
  R = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, preserveDrawingBuffer: true });
  R.setPixelRatio(1); R.setSize(W * 2, H * 2, false);
  R.toneMapping = THREE.ACESFilmicToneMapping; R.outputColorSpace = THREE.SRGBColorSpace;
  scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(R);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.8;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 0.8));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(-4, 10, 7); scene.add(key);
  cam = new THREE.PerspectiveCamera(28, W / H, 0.1, 500);
}

function render(type, props) {
  if (!R) init();
  const c = thumbComp(type, props);
  const view = createPartView(c);
  view.update(c, { t: 0, dt: 0, simDt: 0, sim: null });
  scene.add(view.root);
  const box = new THREE.Box3().setFromObject(view.root), ctr = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const rad = Math.max(0.6, size.length() / 2);
  const dist = rad / Math.sin((cam.fov * Math.PI) / 360) * 0.82;
  const dir = new THREE.Vector3(0.0, 0.95, 1.0).normalize();
  cam.position.copy(ctr).addScaledVector(dir, dist); cam.lookAt(ctr);
  cam.near = dist / 20; cam.far = dist * 4; cam.updateProjectionMatrix();
  R.setClearColor(0x000000, 0); R.clear();
  R.render(scene, cam);
  const url = R.domElement.toDataURL('image/webp', 0.92); // browsers without WebP encoding fall back to PNG
  scene.remove(view.root); view.dispose();
  return url;
}

function pump() {
  if (busy) return;
  busy = true;
  const step = () => {
    const t0 = performance.now();
    while (queue.length && performance.now() - t0 < 12) {
      const [key, type, props] = queue.shift();
      let url = '';
      try { url = render(type, props); } catch (err) { console.warn('thumbnail', type, err); }
      cache.set(key, url);
      (waiting.get(key) || []).forEach(f => f(url)); waiting.delete(key);
    }
    // a timer, not requestAnimationFrame, so thumbnails still fill in while the tab is in the background
    if (queue.length) setTimeout(step, 4); else busy = false;
  };
  setTimeout(step, 0);
}

// resolves with a PNG data URL (cached per type + props)
export function thumb(type, props = {}) {
  const key = type + JSON.stringify(props);
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  return new Promise(res => {
    if (!waiting.has(key)) { waiting.set(key, []); queue.push([key, type, props]); pump(); }
    waiting.get(key).push(res);
  });
}
export function cachedThumb(type, props = {}) { return cache.get(type + JSON.stringify(props)); }
