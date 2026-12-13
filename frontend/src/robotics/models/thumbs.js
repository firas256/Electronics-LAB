// Robotics Lab — catalog thumbnails: a 128 × 96 WebP data URL per module type + props, rendered from the real 3D
// views by one small offscreen renderer.
//
// A thumbnail costs a view build, shader compiles, a render and a GPU read-back, so:
//   - Lazy: only what is asked for is rendered. A request can be withdrawn before its turn (thumb(…, { signal })), and
//     watchThumb() asks only while its element is on screen and withdraws when it scrolls away.
//   - After the bench: nothing is rendered until the lab's 3D bench has drawn its first frame (benchReady()), so the
//     two never compete for the GPU on a cold load. Stored thumbnails paint at once regardless.
//   - Idle time: one thumbnail per idle slice (requestIdleCallback, with a timeout so they still fill in on a busy or
//     hidden page), shaders linked without blocking where the browser can (compileAsync), and the image is encoded off
//     the main thread (toBlob).
//   - Cached: in memory, and in IndexedDB under a version of the model code (the dev server: a hash of the model
//     sources; a build: its hashed chunk URL), so a reload paints from the cache without rendering anything, and a
//     changed model re-renders. Old versions are dropped when the cache loads.
// API: thumb(type, props?, { signal }?) → Promise<url>, cachedThumb(type, props?) → url | null,
//      watchThumb(el, type, props, onUrl) → stop(), thumbsReady (Promise: the stored thumbnails are loaded),
//      clearThumbCache(), setThumbRenderer(fn) (tests), frameView(root, camera) and demoState(type, props) (the framing
//      and the demo frame, also used by tests), benchReady() / benchState() (the bench gate).
// The cache key is type + JSON of the props (keyOf); the stored copies are also tagged with THUMB_VERSION and the
// model-code version. A thumbnail is only ever handed to the requests made for its own key. (A row that shows another
// part's picture is a component that kept its old url when its type changed: key such state by keyOf.)
// In Node (tests) nothing touches the DOM, WebGL or IndexedDB: thumb() resolves '' and cachedThumb() gives null.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createModuleView } from './index.js';

export const THUMB_W = 128, THUMB_H = 96;
// Bump when the lighting, framing or encoding below changes (the model code is versioned automatically).
export const THUMB_VERSION = 6;
const SS = 2;                                  // rendered at 2× and scaled down for clean edges
const HAS_DOM = typeof document !== 'undefined' && typeof document.createElement === 'function';
const HAS_IDB = HAS_DOM && typeof indexedDB !== 'undefined';
const DB_NAME = 'robotics-thumbs', STORE = 'thumbs', KEEP = 600;
const FONTS = ['600 32px "Inter"', '700 32px "Inter"', '32px "Share Tech Mono"', '600 32px "Chakra Petch"', '700 32px "Chakra Petch"'];

// On the dev server the cache version is a hash of the model sources (raw text, only fetched there), so editing a model
// re-renders its thumbnails on the next load. A production build uses its own hashed chunk URL instead.
const DEV_SOURCES = typeof import.meta.env !== 'undefined' && import.meta.env.DEV
  ? import.meta.glob(['./*.js', '../manifest.js', '../shared/*.js', '../../three/textures.js', '../../sim/look.js'], { query: '?raw', import: 'default' })
  : null;

export const keyOf = (type, props) => type + JSON.stringify(props || {});
const mem = new Map();                         // key → data URL ('' = rendering failed, not retried this session)

// FNV-1a over a string, as 8 hex digits
export function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
async function versionTag() {
  if (DEV_SOURCES) {
    const paths = Object.keys(DEV_SOURCES).sort();
    const texts = await Promise.all(paths.map(p => DEV_SOURCES[p]().catch(() => p)));
    return `v${THUMB_VERSION}:dev:${hash32(paths.map((p, i) => p + '\n' + texts[i]).join('\n'))}`;
  }
  return `v${THUMB_VERSION}:${hash32(String(import.meta.url).replace(/[?#].*$/, ''))}`;
}

// ---------- persistent cache (IndexedDB) ----------
// record { k: `${tag}\n${key}`, tag, key, url, t }
let tag = '', db = null;
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
function openDb() {
  return new Promise(res => {
    try {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'k' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
      r.onblocked = () => res(null);
    } catch { res(null); }
  });
}
// read this version's thumbnails into memory, drop other versions and the oldest beyond KEEP
async function load() {
  tag = await versionTag();
  db = await openDb();
  if (!db) return;
  const tx = db.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE), mine = [];
  await new Promise(res => {
    const c = st.openCursor();
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) { res(); return; }
      const v = cur.value;
      if (v && v.tag === tag && typeof v.url === 'string' && v.url) { mine.push(v); if (!mem.has(v.key)) mem.set(v.key, v.url); }
      else cur.delete();
      cur.continue();
    };
    c.onerror = () => res();
  });
  if (mine.length > KEEP) for (const v of mine.sort((a, b) => a.t - b.t).slice(0, mine.length - KEEP)) st.delete(v.k);
}
export const thumbsReady = HAS_IDB ? load().catch(() => {}) : Promise.resolve();

const toSave = new Map();
let saveTimer = 0;
function persist(key, url) {
  if (!HAS_IDB) return;
  toSave.set(key, url);
  if (!saveTimer) saveTimer = setTimeout(flush, 500);
}
async function flush() {
  saveTimer = 0;
  await thumbsReady;
  if (!db || !toSave.size) return;
  const t = Date.now();
  try {
    const st = db.transaction(STORE, 'readwrite').objectStore(STORE);
    for (const [key, url] of toSave) st.put({ k: `${tag}\n${key}`, tag, key, url, t });
  } catch { /* storage full or closed: the memory cache still works */ }
  toSave.clear();
}
// forget every stored thumbnail (all versions) and the ones in memory
export async function clearThumbCache() {
  mem.clear(); toSave.clear();
  await thumbsReady;
  if (db) await req(db.transaction(STORE, 'readwrite').objectStore(STORE).clear()).catch(() => {});
}

// ---------- renderer ----------
let R = null, scene, cam, out, outCtx;
function init() {
  const cv = document.createElement('canvas');
  R = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, preserveDrawingBuffer: true });
  R.setPixelRatio(1); R.setSize(THUMB_W * SS, THUMB_H * SS, false);
  R.toneMapping = THREE.NeutralToneMapping; R.toneMappingExposure = 1.45; R.outputColorSpace = THREE.SRGBColorSpace;
  scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(R);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  pm.dispose();
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2420, 0.6));
  const key = new THREE.DirectionalLight(0xfff3e4, 1.6); key.position.set(-40, 100, 70); scene.add(key);
  const fill = new THREE.DirectionalLight(0xcfe0ff, 0.35); fill.position.set(60, 40, -50); scene.add(fill);
  cam = new THREE.PerspectiveCamera(26, THUMB_W / THUMB_H, 1, 5000);
  out = document.createElement('canvas'); out.width = THUMB_W; out.height = THUMB_H;
  outCtx = out.getContext('2d');
  outCtx.imageSmoothingQuality = 'high';
}

// bounds of what is visible (hidden glows, beams and pin helpers do not count)
function visibleBox(root) {
  const box = new THREE.Box3(), b = new THREE.Box3();
  root.updateWorldMatrix(true, true);
  root.traverse(o => {
    if (!o.isMesh || o.isSprite) return;
    for (let p = o; p; p = p.parent) if (!p.visible) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    box.union(b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
  });
  return box.isEmpty() ? box.setFromObject(root) : box;
}

// Three-quarter view from the front right. Long flat parts (an LED strip) are seen more from above, their long axis
// across the picture's diagonal, so they read as more than a line.
export function viewDir(size) {
  const long = Math.max(size.x, size.z), short = Math.min(size.x, size.z);
  if (size.y < 0.25 * long && long > 3 * short) return (size.x >= size.z ? new THREE.Vector3(0.62, 1.5, 1) : new THREE.Vector3(1, 1.5, 0.62)).normalize();
  return new THREE.Vector3(0.38, 0.9, 1).normalize();
}
// Framed tightly on the corners of what is visible (not its bounding sphere, which cut off tall parts like the arms and
// left long ones small): the camera backs off until every corner is inside `fill` of the picture, then shifts so the
// part sits in the middle.
export function frameView(root, camera, fill = 0.9) {
  const box = visibleBox(root), ctr = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const dir = viewDir(size), fwd = dir.clone().negate();
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize(), up = new THREE.Vector3().crossVectors(right, fwd);
  const tv = Math.tan((camera.fov * Math.PI) / 360), th = tv * camera.aspect;
  const corners = [];
  for (let i = 0; i < 8; i++) corners.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
  const c = ctr.clone(), q = new THREE.Vector3();
  let dist = 1;
  for (let pass = 0; pass < 3; pass++) {
    dist = 1e-3;
    for (const p of corners) {
      q.subVectors(p, c);
      dist = Math.max(dist, q.dot(dir) + Math.abs(q.dot(right)) / (th * fill), q.dot(dir) + Math.abs(q.dot(up)) / (tv * fill));
    }
    // centre the projected corners (perspective: a few passes settle it)
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of corners) {
      q.subVectors(p, c);
      const z = dist - q.dot(dir), x = q.dot(right) / z, y = q.dot(up) / z;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    c.addScaledVector(right, ((x0 + x1) / 2) * dist).addScaledVector(up, ((y0 + y1) / 2) * dist);
  }
  const rad = Math.max(4, size.length() / 2);
  camera.up.set(0, 1, 0);
  camera.position.copy(c).addScaledVector(dir, dist); camera.lookAt(c);
  camera.near = Math.max(dist / 50, dist - rad * 1.5); camera.far = dist + rad * 2; camera.updateProjectionMatrix();
  return { ctr: c, size, dist };
}

// What a thumbnail shows beyond the bare part: { dev: fields for the device, quality }. A white LED strip is only
// recognisable lit, so it gets a rainbow demo frame, drawn with its glows (quality 'high').
export function demoState(type, props = {}) {
  if (type === 'ws2812_strip') {
    const n = Math.max(1, Math.round(props.count || 8)), data = new Uint8Array(n * 3), c = new THREE.Color();
    for (let i = 0; i < n; i++) { c.setHSL(i / Math.max(n, 6), 1, 0.5); data.set([c.r * 255, c.g * 255, c.b * 255].map(Math.round), i * 3); }
    return { dev: { status: { powered: true }, display: { kind: 'rgb', data, version: 1, dim: 0.8 } }, quality: 'high' };
  }
  return { dev: {}, quality: 'low' };
}

// ---------- the bench goes first ----------
// The bench's first frame compiles every shader it needs; thumbnails rendered meanwhile compete with it for the GPU and
// the main thread. So nothing is rendered (stored thumbnails still paint at once) until the bench says it is ready:
// the window event 'robotics-bench-ready' (RoboScene.firstFrame), or data-ready on its .rbs-gl element for a bench that
// was ready before anyone asked. The gate is checked again before every render, so re-entering the lab waits for the
// new bench too. A page without a bench renders at once, and a bench that never gets ready (no WebGL) holds the
// thumbnails back BENCH_WAIT_MS at most.
export const BENCH_WAIT_MS = 12000;
export function benchState() {
  if (!HAS_DOM || typeof document.querySelector !== 'function') return 'none';
  const el = document.querySelector('.rbs-gl');
  return !el ? 'none' : el.dataset?.ready ? 'ready' : 'starting';
}
let gate = null;
export function benchReady() {
  if (benchState() !== 'starting') return Promise.resolve();
  return (gate ||= new Promise(res => {
    const on = typeof addEventListener === 'function';
    const done = () => {
      clearTimeout(cap); clearInterval(poll);
      if (on) removeEventListener('robotics-bench-ready', done);
      gate = null; res();
    };
    if (on) addEventListener('robotics-bench-ready', done);
    const cap = setTimeout(done, BENCH_WAIT_MS);
    const poll = setInterval(() => { if (benchState() !== 'starting') done(); }, 1000);   // ready, or the bench went away
  }));
}

const idle = () => new Promise(res => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => res(), { timeout: 700 }) : setTimeout(res, 16)));
let fontsP = null;
const fontsLoaded = () => (fontsP ||= !document.fonts ? Promise.resolve() : Promise.race([
  Promise.all(FONTS.map(f => document.fonts.load(f).catch(() => null))).then(() => document.fonts.ready),
  new Promise(r => setTimeout(r, 3000)),
]).catch(() => {}));

function encode(cv) {
  return new Promise(res => {
    const sync = () => { try { res(cv.toDataURL('image/webp', 0.9)); } catch { res(''); } };   // browsers without WebP encoding give PNG
    if (typeof cv.toBlob !== 'function' || typeof FileReader !== 'function') { sync(); return; }
    cv.toBlob(blob => {
      if (!blob) { res(''); return; }
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result || ''));
      fr.onerror = () => res('');
      fr.readAsDataURL(blob);
    }, 'image/webp', 0.9);
  });
}

async function render(type, props) {
  if (!R) { init(); await idle(); }
  const demo = demoState(type, props);
  const view = createModuleView({ type, id: 'thumb', props: { ...props }, state: {}, env: {}, status: {}, ...demo.dev }, { quality: demo.quality });
  let snap = null;
  try {
    scene.add(view.root);
    frameView(view.root, cam);
    // link the new shaders without blocking where the browser can (asking three otherwise only logs a warning)
    if (R.extensions?.has?.('KHR_parallel_shader_compile')) { await R.compileAsync(view.root, cam, scene); await idle(); }
    R.setClearColor(0x000000, 0); R.clear();
    R.render(scene, cam);
    // copy the frame at once (the next render reuses the canvas); scaled down on the 2D canvas below
    snap = typeof createImageBitmap === 'function' ? await createImageBitmap(R.domElement).catch(() => null) : null;
    outCtx.clearRect(0, 0, THUMB_W, THUMB_H);
    if (!snap) outCtx.drawImage(R.domElement, 0, 0, THUMB_W, THUMB_H);
  } finally {
    scene.remove(view.root); view.dispose();
  }
  if (snap) { await idle(); outCtx.drawImage(snap, 0, 0, THUMB_W, THUMB_H); snap.close?.(); }
  return encode(out);
}

// The renderer used for every thumbnail: (type, props) → Promise<data URL>. Tests and tools may swap it (null restores
// the WebGL one).
let renderFn = render;
export function setThumbRenderer(fn) { renderFn = typeof fn === 'function' ? fn : render; }

// ---------- request queue: one thumbnail per idle slice ----------
const queue = [], jobs = new Map();            // jobs: key → { key, type, props, waiters: Set }
let pumping = false;
function settle(job, url) {
  jobs.delete(job.key);
  for (const w of job.waiters) w(url ?? '');
}
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    await thumbsReady;
    while (queue.length) {
      // stored (or already rendered) thumbnails and withdrawn requests are settled at once: they never wait for the
      // bench or an idle slice behind a thumbnail that still has to be drawn
      for (let i = 0; i < queue.length;) {
        const job = queue[i], url = mem.get(job.key);
        if (url !== undefined || !job.waiters.size) { queue.splice(i, 1); settle(job, url); } else i++;
      }
      if (!queue.length) break;
      await benchReady();
      await fontsLoaded();
      await idle();
      const job = queue.shift();
      let url = mem.get(job.key);
      if (url === undefined && job.waiters.size) {                      // still wanted after the wait
        try { url = await renderFn(job.type, job.props); } catch (err) { console.warn('Robotics thumbnail failed:', job.type, err); url = ''; }
        mem.set(job.key, url);
        if (url) persist(job.key, url);
      }
      settle(job, url);
    }
  } finally { pumping = false; }
}

// Resolves with a data URL (WebP, or PNG where WebP encoding is missing; '' if rendering failed or the request was
// withdrawn through opts.signal before its turn). Cached per type + props.
export function thumb(type, props = {}, opts = {}) {
  const key = keyOf(type, props), hit = mem.get(key);
  if (hit !== undefined) return Promise.resolve(hit);
  if (!HAS_DOM) return Promise.resolve('');
  const { signal } = opts || {};
  if (signal?.aborted) return Promise.resolve('');
  return new Promise(res => {
    let job = jobs.get(key);
    if (!job) { job = { key, type, props: { ...(props || {}) }, waiters: new Set() }; jobs.set(key, job); queue.push(job); }
    const w = url => res(url);
    job.waiters.add(w);
    signal?.addEventListener('abort', () => { if (job.waiters.delete(w)) res(''); }, { once: true });
    pump();
  });
}
// the finished thumbnail if it is ready (rendered this session or stored by an earlier one), else null
export const cachedThumb = (type, props = {}) => mem.get(keyOf(type, props)) || null;

// IntersectionObserver-friendly: calls onUrl(url) once the thumbnail is ready, asking for it only while `el` is on
// screen (or within 160 px of it) and withdrawing the request when it scrolls away before its turn. A cached
// thumbnail is handed over at once. Returns stop() (call it on unmount).
let io = null;
const watched = new Map();                     // element → { type, props, onUrl, ac, done }
function onSight(entries) {
  for (const e of entries) {
    const w = watched.get(e.target);
    if (!w || w.done) continue;
    if (e.isIntersecting && !w.ac) {
      const ac = (w.ac = new AbortController());
      thumb(w.type, w.props, { signal: ac.signal }).then(url => {
        if (!url || w.done || w.ac !== ac) return;
        w.done = true; watched.delete(e.target); io?.unobserve(e.target);
        w.onUrl(url);
      });
    } else if (!e.isIntersecting && w.ac) { w.ac.abort(); w.ac = null; }
  }
}
export function watchThumb(el, type, props, onUrl) {
  const hit = cachedThumb(type, props);
  if (hit) { onUrl(hit); return () => {}; }
  const w = { type, props: props || {}, onUrl, ac: null, done: false };
  if (!el || typeof IntersectionObserver !== 'function') {
    const ac = (w.ac = new AbortController());
    thumb(type, props, { signal: ac.signal }).then(url => { if (url && !w.done) { w.done = true; onUrl(url); } });
    return () => { w.done = true; ac.abort(); };
  }
  io ||= new IntersectionObserver(onSight, { rootMargin: '160px' });
  watched.set(el, w);
  io.observe(el);
  // the stored copy may still be loading: hand it over as soon as it is there
  thumbsReady.then(() => { const url = !w.done && cachedThumb(type, props); if (url) { w.done = true; w.ac?.abort(); watched.delete(el); io.unobserve(el); onUrl(url); } });
  return () => { w.done = true; w.ac?.abort(); watched.delete(el); io?.unobserve(el); };
}
