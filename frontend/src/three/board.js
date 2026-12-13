// The breadboard, the ESD mat and the bench it sits on.
// World units: 1 = 0.1 inch (one hole pitch). Hole (x, y) sits at (x, 0, y); the board top is y = 0.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { isHole, ROWNAME, RAIL } from '../sim/sim.js';

export const BOARD_H = 3.4;
export function boardExtent(cols) { return { x0: -2.2, x1: cols + 1.2, z0: -1.9, z1: 18.9 }; }

const PX = 40; // texture pixels per hole pitch

function drawTop(cols, kind) {
  const { x0, x1, z0, z1 } = boardExtent(cols);
  const W = Math.round((x1 - x0) * PX), H = Math.round((z1 - z0) * PX);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const X = x => (x - x0) * PX, Z = z => (z - z0) * PX;
  if (kind === 'bump') {
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  } else {
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#f6f4ee'); grad.addColorStop(1, '#efece4');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    // fine plastic speckle
    const rnd = mulberry(7);
    for (let i = 0; i < W * H / 60; i++) { g.fillStyle = `rgba(120,110,95,${0.025 + rnd() * 0.03})`; g.fillRect(rnd() * W, rnd() * H, 1, 1); }
  }
  // grooves: centre channel and the cuts between rails and terminal strips
  const groove = (z, w) => {
    if (kind === 'bump') { g.fillStyle = '#000'; g.fillRect(0, Z(z - w / 2), W, w * PX); return; }
    const gr = g.createLinearGradient(0, Z(z - w / 2), 0, Z(z + w / 2));
    gr.addColorStop(0, 'rgba(70,64,56,0.55)'); gr.addColorStop(0.5, 'rgba(40,36,32,0.75)'); gr.addColorStop(1, 'rgba(255,255,255,0.4)');
    g.fillStyle = gr; g.fillRect(0, Z(z - w / 2), W, w * PX);
  };
  groove(8.5, 0.32); groove(2.05, 0.1); groove(14.95, 0.1);
  // rail stripes
  const stripe = (z, col) => { if (kind === 'bump') return; g.fillStyle = col; g.fillRect(X(-0.6), Z(z) - 0.06 * PX, X(cols - 0.4) - X(-0.6), 0.12 * PX); };
  stripe(-0.75, '#d8432f'); stripe(1.75, '#2f6fd1'); stripe(15.25, '#d8432f'); stripe(17.75, '#2f6fd1');
  // holes
  const hs = 0.44 * PX;
  for (let y = 0; y <= 17; y++) for (let x = 0; x < cols; x++) {
    if (!isHole(cols, x, y)) continue;
    const cx = X(x), cy = Z(y);
    if (kind === 'bump') { g.fillStyle = '#000'; g.fillRect(cx - hs / 2, cy - hs / 2, hs, hs); continue; }
    g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillRect(cx - hs / 2 - 1, cy + hs / 2 - 1, hs + 2, 2.5);
    g.fillStyle = '#3a3733'; g.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
    const ig = g.createLinearGradient(0, cy - hs / 2, 0, cy + hs / 2);
    ig.addColorStop(0, '#0d0c0b'); ig.addColorStop(0.7, '#1d1b19'); ig.addColorStop(1, '#4a4640');
    g.fillStyle = ig; g.fillRect(cx - hs / 2 + 2, cy - hs / 2 + 2, hs - 4, hs - 4);
    g.fillStyle = 'rgba(170,160,140,0.35)'; g.fillRect(cx - hs * 0.18, cy - hs * 0.05, hs * 0.36, hs * 0.1); // spring contact glint
  }
  if (kind === 'bump') return cv;
  // labels
  g.fillStyle = '#8f8a80'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `600 ${0.62 * PX}px "Chakra Petch", "Inter", sans-serif`;
  for (const [y, n] of Object.entries(ROWNAME)) { g.fillText(n, X(-1.25), Z(+y)); g.fillText(n, X(cols + 0.35), Z(+y)); }
  g.font = `600 ${0.55 * PX}px "Chakra Petch", "Inter", sans-serif`;
  for (let x = 0; x < cols; x++) {
    if (x !== 0 && (x + 1) % 5) continue;
    g.fillText(String(x + 1), X(x), Z(2.5)); g.fillText(String(x + 1), X(x), Z(14.5));
  }
  g.font = `700 ${0.85 * PX}px "Inter", sans-serif`;
  for (const [y, s] of Object.entries(RAIL)) {
    g.fillStyle = s === '+' ? '#d8432f' : '#2f6fd1';
    g.fillText(s, X(-1.3), Z(+y)); g.fillText(s, X(cols + 0.4), Z(+y));
  }
  return cv;
}
function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function matTexture() {
  const S = 1024, cv = document.createElement('canvas'); cv.width = S; cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#1e5482'; g.fillRect(0, 0, S, S);
  const rnd = mulberry(3);
  for (let i = 0; i < 26000; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '0,10,30'},${0.02 + rnd() * 0.03})`; g.fillRect(rnd() * S, rnd() * S, 2, 2); }
  g.strokeStyle = 'rgba(190,220,255,0.16)'; g.lineWidth = 2;
  for (let i = 0; i <= 8; i++) { const p = (i / 8) * S; g.beginPath(); g.moveTo(p, 0); g.lineTo(p, S); g.moveTo(0, p); g.lineTo(S, p); g.stroke(); }
  g.strokeStyle = 'rgba(190,220,255,0.07)'; g.lineWidth = 1;
  for (let i = 0; i < 40; i++) { const p = (i / 40) * S; g.beginPath(); g.moveTo(p, 0); g.lineTo(p, S); g.moveTo(0, p); g.lineTo(S, p); g.stroke(); }
  return cv;
}

export function buildBench(renderer) {
  const group = new THREE.Group();
  const aniso = renderer.capabilities.getMaxAnisotropy();
  // ESD mat
  const mt = new THREE.CanvasTexture(matTexture());
  mt.colorSpace = THREE.SRGBColorSpace; mt.wrapS = mt.wrapT = THREE.RepeatWrapping; mt.repeat.set(4, 3); mt.anisotropy = aniso;
  const mat = new THREE.Mesh(new RoundedBoxGeometry(200, 0.35, 150, 2, 0.15), new THREE.MeshStandardMaterial({ map: mt, roughness: 0.92, metalness: 0 }));
  mat.position.set(0, -BOARD_H - 0.175, 0); mat.receiveShadow = true; mat.userData.noPick = true;
  group.add(mat);
  // bench top
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.85 }));
  desk.rotation.x = -Math.PI / 2; desk.position.y = -BOARD_H - 0.36; desk.receiveShadow = true; desk.userData.noPick = true;
  group.add(desk);
  return { group, mat };
}

export class Board {
  constructor(renderer) { this.renderer = renderer; this.group = new THREE.Group(); this.cols = 0; }
  build(cols) {
    if (cols === this.cols) return;
    this.dispose();
    this.cols = cols;
    const { x0, x1, z0, z1 } = boardExtent(cols);
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    const top = new THREE.CanvasTexture(drawTop(cols, 'color'));
    top.colorSpace = THREE.SRGBColorSpace; top.anisotropy = aniso;
    const bump = new THREE.CanvasTexture(drawTop(cols, 'bump'));
    bump.anisotropy = aniso;
    const side = new THREE.MeshStandardMaterial({ color: 0xece9e1, roughness: 0.5, metalness: 0 });
    const topM = new THREE.MeshStandardMaterial({ map: top, bumpMap: bump, bumpScale: 2.5, roughness: 0.48, metalness: 0 });
    const geo = new RoundedBoxGeometry(x1 - x0, BOARD_H, z1 - z0, 3, 0.35);
    const mesh = new THREE.Mesh(geo, [side, side, topM, side, side, side]);
    mesh.position.set((x0 + x1) / 2, -BOARD_H / 2, (z0 + z1) / 2);
    mesh.receiveShadow = true; mesh.castShadow = true; mesh.userData.noPick = true;
    this.group.add(mesh);
    this.mesh = mesh; this.mats = [side, topM]; this.texs = [top, bump];
  }
  dispose() {
    if (!this.mesh) return;
    this.group.remove(this.mesh);
    this.mesh.geometry.dispose(); this.mats.forEach(m => m.dispose()); this.texs.forEach(t => t.dispose());
    this.mesh = null;
  }
}

// translucent per-strip voltage colouring laid over the board top
export class VoltOverlay {
  constructor() {
    this.cv = document.createElement('canvas');
    this.tex = new THREE.CanvasTexture(this.cv); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false, toneMapped: false }));
    this.mesh.rotation.x = -Math.PI / 2; this.mesh.position.y = 0.02; this.mesh.renderOrder = 2; this.mesh.userData.noPick = true;
    this.mesh.visible = false; this.cols = 0; this.vmax = 9;
  }
  layout(cols) {
    if (cols === this.cols) return;
    this.cols = cols;
    const { x0, x1, z0, z1 } = boardExtent(cols);
    this.cv.width = Math.round((x1 - x0) * 12); this.cv.height = Math.round((z1 - z0) * 12);
    this.mesh.scale.set(x1 - x0, z1 - z0, 1);
    this.mesh.position.x = (x0 + x1) / 2; this.mesh.position.z = (z0 + z1) / 2;
    this.ext = { x0, z0 };
  }
  update(sim) {
    this.layout(sim.cols);
    const g = this.cv.getContext('2d'), P = 12, { x0, z0 } = this.ext;
    g.clearRect(0, 0, this.cv.width, this.cv.height);
    const strips = [];
    let vmax = 1;
    for (const y of [0, 1, 16, 17]) { const v = firstV(sim, y); if (v !== null) { strips.push([-0.5, sim.cols - 0.5, y - 0.42, y + 0.42, v]); vmax = Math.max(vmax, Math.abs(v)); } }
    for (let x = 0; x < sim.cols; x++) for (const [ya, yb] of [[3, 7], [10, 14]]) {
      const v = sim.vAt(x, ya);
      if (v === null || !Number.isFinite(v) || sim.floatingAt(x, ya)) continue; // nothing sets a floating strip's voltage: leave it uncoloured
      strips.push([x - 0.42, x + 0.42, ya - 0.45, yb + 0.45, v]); vmax = Math.max(vmax, Math.abs(v));
    }
    this.vmax = vmax;
    for (const [xa, xb, za, zb, v] of strips) {
      g.fillStyle = voltColor(v / vmax, 0.5);
      const rx = (xa - x0) * P, rz = (za - z0) * P;
      g.beginPath(); g.roundRect(rx, rz, (xb - xa) * P, (zb - za) * P, 3); g.fill();
    }
    this.tex.needsUpdate = true;
  }
}
function firstV(sim, y) { for (let x = 0; x < sim.cols; x++) if (isHole(sim.cols, x, y)) { const v = sim.vAt(x, y); return v === null || !Number.isFinite(v) ? null : v; } return null; }
// −1 … 1 → blue (negative/0 V) … green … yellow … red (max)
export function voltColor(k, a = 1) {
  k = Math.max(-1, Math.min(1, k));
  if (k < 0) return `rgba(150,90,255,${a})`;
  const stops = [[0, [40, 110, 255]], [0.35, [30, 200, 140]], [0.7, [250, 205, 40]], [1, [255, 70, 50]]];
  for (let i = 1; i < stops.length; i++) if (k <= stops[i][0]) {
    const [ka, ca] = stops[i - 1], [kb, cb] = stops[i], t = (k - ka) / (kb - ka);
    return `rgba(${ca.map((c, j) => Math.round(c + (cb[j] - c) * t)).join(',')},${a})`;
  }
  return `rgba(255,70,50,${a})`;
}
