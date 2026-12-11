// Canvas textures for part markings: colour bands, printed labels, displays.
// Every creator returns null outside a browser so the models can be built in Node.
import * as THREE from 'three';
import { resBands, capCode } from '../sim/look.js';

export const HAS_DOM = typeof document !== 'undefined' && typeof document.createElement === 'function';
export const FONT = '"Chakra Petch", "Inter", system-ui, sans-serif';

const cache = new Map();
const repaint = [];
let fontsHooked = false;

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function finish(t, o = {}) {
  t.colorSpace = o.data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (o.wrap) t.wrapS = THREE.RepeatWrapping;
  return t;
}
// Web fonts may arrive after the first textures were painted: repaint the text ones once they do.
function hookFonts() {
  if (fontsHooked || !document.fonts) return;
  fontsHooked = true;
  const want = ['600 32px "Chakra Petch"', '700 32px "Chakra Petch"', '500 32px "Inter"'];
  Promise.all(want.map(f => document.fonts.load(f).catch(() => null)))
    .then(() => document.fonts.ready)
    .then(() => { for (const f of repaint) f(); })
    .catch(() => {});
}

// A texture painted once and shared by every part that uses the same key.
export function cachedTex(key, w, h, draw, o = {}) {
  if (!HAS_DOM) return null;
  let t = cache.get(key);
  if (t) return t;
  const cv = canvas(w, h);
  const paint = () => { const g = cv.getContext('2d'); g.clearRect(0, 0, w, h); draw(g, w, h); };
  paint();
  t = finish(new THREE.CanvasTexture(cv), o);
  t.userData.shared = true;
  cache.set(key, t);
  if (o.text !== false) { hookFonts(); repaint.push(() => { paint(); t.needsUpdate = true; }); }
  return t;
}
// A texture owned by one part view (redrawn while it runs, disposed with it).
export function dynTex(w, h) {
  if (!HAS_DOM) return null;
  const cv = canvas(w, h);
  return { cv, g: cv.getContext('2d'), tex: finish(new THREE.CanvasTexture(cv)) };
}

export function txt(g, s, x, y, px, color, o = {}) {
  g.font = `${o.weight || 600} ${px}px ${o.font || FONT}`;
  g.fillStyle = color;
  g.textAlign = o.align || 'center';
  g.textBaseline = o.base || 'middle';
  g.fillText(s, x, y);
}
function rrect(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }

// ---------- glows and soot ----------
export const glowTex = () => cachedTex('glow', 128, 128, (g, w) => {
  const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.2, 'rgba(255,255,255,0.6)');
  r.addColorStop(0.5, 'rgba(255,255,255,0.16)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, w, w);
}, { text: false });
export const sootTex = () => cachedTex('soot', 128, 128, (g, w) => {
  const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  r.addColorStop(0, 'rgba(18,12,8,0.92)'); r.addColorStop(0.45, 'rgba(30,20,12,0.55)'); r.addColorStop(1, 'rgba(30,20,12,0)');
  g.fillStyle = r; g.fillRect(0, 0, w, w);
  g.fillStyle = 'rgba(10,8,6,0.5)';
  for (let i = 0; i < 40; i++) { const a = i * 2.39, d = (i % 7) * 7; g.beginPath(); g.arc(w / 2 + Math.cos(a) * d, w / 2 + Math.sin(a) * d, 2 + (i % 3), 0, 7); g.fill(); }
}, { text: false });

// ---------- axial bodies (u = around, v = along the body from pins[0] to pins[1]) ----------
const band = (g, w, h, t, width, col) => { g.fillStyle = col; g.fillRect(0, (1 - t - width / 2) * h, w, width * h); };
export const resTex = R => cachedTex('res:' + R, 16, 256, (g, w, h) => {
  g.fillStyle = '#d8c39b'; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(120,90,50,0.08)'; for (let y = 0; y < h; y += 9) g.fillRect(0, y, w, 3);
  resBands(R).forEach((col, i) => band(g, w, h, [0.25, 0.37, 0.49, 0.75][i], 0.075, col));
}, { text: false });
export const inductorTex = L => cachedTex('ind:' + L, 16, 256, (g, w, h) => {
  g.fillStyle = '#5f9a6e'; g.fillRect(0, 0, w, h);
  resBands(Math.max(1, L * 1e6)).forEach((col, i) => band(g, w, h, [0.25, 0.37, 0.49, 0.75][i], 0.075, i === 3 ? '#b8bcc2' : col));
}, { text: false });
export const diodeTex = kind => cachedTex('diode:' + kind, 16, 256, (g, w, h) => {
  const base = { glass: '#d0501f', zener: '#e09a45', black: '#1c1c1f', schottky: '#1c1c1f' }[kind];
  const mark = { glass: '#141414', zener: '#1a1a1a', black: '#c9cdd3', schottky: '#9aa2ac' }[kind];
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  band(g, w, h, 0.84, 0.13, mark);
}, { text: false });
export const tapeTex = () => cachedTex('tape', 128, 256, (g, w, h) => {
  g.fillStyle = '#ece8dc'; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(0,0,0,0.05)'; for (let y = 0; y < h; y += 23) g.fillRect(0, y, w, 2);
  for (const u of [0.125, 0.375, 0.625, 0.875]) {
    g.save(); g.translate(u * w, h / 2); g.rotate(Math.PI / 2);
    txt(g, '?', 0, 0, 30, '#26272b', { weight: 700 });
    g.restore();
  }
});

// ---------- radial parts ----------
export const elcapTex = (C, Vr, label) => cachedTex(`elcap:${C}:${Vr}`, 512, 256, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#202b4a'); gr.addColorStop(1, '#161e36');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.fillStyle = '#c5cad4'; g.fillRect(0.17 * w, 0, 0.16 * w, h);           // the − stripe faces local +x (u = 0.25)
  for (let y = 26; y < h; y += 46) txt(g, '−', 0.25 * w, y, 40, '#1d2540', { weight: 700 });
  g.save(); g.translate(0.75 * w, h / 2); g.rotate(-Math.PI / 2);
  txt(g, label, 0, -14, 30, '#e3e7ef', { weight: 600 });
  txt(g, `${Vr}V  105°C`, 0, 20, 22, '#c3c9d6', { weight: 500 });
  g.restore();
});
export const ventTex = () => cachedTex('vent', 128, 128, (g, w) => {
  const r = g.createRadialGradient(w * 0.4, w * 0.35, 4, w / 2, w / 2, w / 2);
  r.addColorStop(0, '#f2f4f6'); r.addColorStop(1, '#aeb3ba');
  g.fillStyle = r; g.fillRect(0, 0, w, w);
  g.strokeStyle = 'rgba(70,74,80,0.7)'; g.lineWidth = 4;
  g.beginPath(); g.moveTo(w / 2, 10); g.lineTo(w / 2, w - 10); g.moveTo(10, w / 2); g.lineTo(w - 10, w / 2); g.stroke();
}, { text: false });
export const ceramicTex = C => cachedTex('cer:' + capCode(C), 128, 64, (g, w, h) => {
  txt(g, capCode(C), w / 2, h / 2 + 2, 40, '#2a1708', { weight: 700 });
});
export const ldrTex = () => cachedTex('ldr', 256, 256, (g, w) => {
  g.fillStyle = '#ece6d6'; g.fillRect(0, 0, w, w);
  g.save(); g.beginPath(); g.arc(w / 2, w / 2, w * 0.43, 0, 7); g.clip();
  g.fillStyle = '#c56a33'; g.fillRect(0, 0, w, w);
  g.fillStyle = '#d6dadf'; g.fillRect(0, 0, 44, w); g.fillRect(w - 44, 0, 44, w);   // the two electrodes
  g.strokeStyle = '#d6dadf'; g.lineWidth = 12;
  for (let i = 0; i < 9; i++) {                                                   // interleaved fingers
    const y = 30 + i * 25; g.beginPath();
    if (i % 2) { g.moveTo(40, y); g.lineTo(w - 70, y); } else { g.moveTo(w - 40, y); g.lineTo(70, y); }
    g.stroke();
  }
  g.restore();
  g.strokeStyle = 'rgba(0,0,0,0.15)'; g.lineWidth = 3; g.beginPath(); g.arc(w / 2, w / 2, w * 0.43, 0, 7); g.stroke();
}, { text: false });
export const plusTex = () => cachedTex('plus', 64, 64, (g, w) => txt(g, '+', w / 2, w / 2 + 3, 54, '#e8e8e8', { weight: 700 }));

// ---------- packages ----------
export const chipTex = (label, n, len) => cachedTex(`chip:${label}:${n}`, Math.round(len * 96), Math.round(2.3 * 96), (g, w, h) => {
  const u = 96;
  g.fillStyle = '#1c1d20'; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,255,255,0.025)'; for (let i = 0; i < 60; i++) g.fillRect((i * 97) % w, (i * 53) % h, 3, 3);
  g.fillStyle = '#0c0c0e'; g.beginPath(); g.arc(0, h / 2, 0.32 * u, -Math.PI / 2, Math.PI / 2); g.fill();      // notch at the pin-1 end
  g.fillStyle = '#121214'; g.beginPath(); g.arc(0.42 * u, h - 0.42 * u, 0.13 * u, 0, 7); g.fill();           // pin-1 dot
  g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 2; g.stroke();
  const fs = Math.min(0.62 * u, (w - 0.9 * u) / Math.max(4, label.length) * 1.55);
  txt(g, label, w / 2 + 0.12 * u, h / 2 - 0.12 * u, fs, '#d7dade', { weight: 600 });
  txt(g, n >= 14 ? '2614  E4' : '2614', w / 2 + 0.12 * u, h / 2 + 0.48 * u, 0.3 * u, '#8b9097', { weight: 500 });
});
export const to92Tex = model => cachedTex('to92:' + model, 160, 128, (g, w, h) => {
  const m = model.match(/^([A-Z]+\d?[A-Z]?)(\d.*)$/) || [0, model, ''];
  const [a, b] = model.startsWith('2N') ? ['2N', model.slice(2)] : model.startsWith('BS') ? ['BS', model.slice(2)] : [m[1], m[2]];
  txt(g, a, w / 2, h * 0.32, 40, '#c9ccd1', { weight: 600 });
  txt(g, b, w / 2, h * 0.7, 40, '#c9ccd1', { weight: 600 });
});
export const to220Tex = (a, b) => cachedTex(`to220:${a}:${b}`, 256, 180, (g, w, h) => {
  txt(g, a, w / 2, h * 0.38, a.length > 6 ? 38 : 48, '#d0d3d8', { weight: 600 });
  if (b) txt(g, b, w / 2, h * 0.72, 26, '#9aa0a7', { weight: 500 });
});
export const relayTex = () => cachedTex('relay', 372, 334, (g, w, h) => {
  g.fillStyle = '#2b60b2'; g.fillRect(0, 0, w, h);
  txt(g, '5V DC RELAY', w / 2, 52, 38, '#f2f5fa', { weight: 700 });
  txt(g, 'SPDT  ·  COIL 70 Ω', w / 2, 98, 22, '#d6e1f2', { weight: 500 });
  txt(g, '10A 250VAC   10A 30VDC', w / 2, 132, 20, '#d6e1f2', { weight: 500 });
  // little schematic: coil and changeover contact
  g.strokeStyle = '#eef3fb'; g.lineWidth = 4;
  g.strokeRect(70, 175, 70, 110);
  g.beginPath(); g.moveTo(85, 265); g.lineTo(125, 195); g.stroke();
  g.beginPath(); g.moveTo(230, 300); g.lineTo(230, 250); g.lineTo(290, 195); g.moveTo(275, 180); g.lineTo(310, 180); g.moveTo(275, 300); g.lineTo(310, 300); g.stroke();
});
export const segFaceTex = () => cachedTex('segface', 256, 272, (g, w, h) => {
  g.fillStyle = '#18181a'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#202023'; rrect(g, 10, 10, w - 20, h - 20, 10); g.fill();
}, { text: false });
export const flagTex = tag => cachedTex('flag:' + tag, 256, 96, (g, w, h) => {
  g.fillStyle = '#ffb02e'; rrect(g, 4, 4, w - 8, h - 8, 18); g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 3; g.stroke();
  txt(g, tag, w / 2, h / 2 + 2, tag.length > 4 ? 44 : 56, '#2a1a05', { weight: 700 });
});

// ---------- power ----------
export const nineTex = () => cachedTex('nine', 720, 384, (g, w, h) => {
  g.fillStyle = '#1f252b'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#ff5b45'; g.fillRect(0, h * 0.62, w, h * 0.16);
  g.fillStyle = '#e7ebef'; g.fillRect(0, h * 0.78, w, h * 0.05);
  txt(g, '9V', w * 0.72, h * 0.34, 150, '#f4f6f8', { weight: 700 });
  txt(g, 'ALKALINE', w * 0.3, h * 0.3, 52, '#c9d0d7', { weight: 600 });
  txt(g, 'BATTERY · 6LR61', w * 0.3, h * 0.44, 28, '#8f99a3', { weight: 500 });
  txt(g, '+', 40, h * 0.18, 44, '#c9d0d7', { weight: 700 });
});
export const aaTex = cells => cachedTex('aa:' + cells, cells * 120 + 40, 340, (g, w, h) => {
  g.fillStyle = '#202023'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < cells; i++) {                     // embossed cell outlines on the lid
    const x = 20 + i * 120 + 14;
    g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 3; rrect(g, x, 26, 92, h - 52, 30); g.stroke();
    txt(g, i % 2 ? '−' : '+', x + 46, 60, 34, 'rgba(255,255,255,0.22)', { weight: 700 });
  }
  g.fillStyle = 'rgba(15,15,17,0.8)'; rrect(g, w / 2 - 110, h / 2 - 38, 220, 76, 12); g.fill();
  txt(g, `${cells} × AA`, w / 2, h / 2 - 10, 34, '#e8eaed', { weight: 700 });
  txt(g, `${(cells * 1.5).toFixed(1)} V`, w / 2, h / 2 + 22, 24, '#ff8a6e', { weight: 600 });
});
export const coinTex = () => cachedTex('coin', 256, 256, (g, w) => {
  const r = g.createRadialGradient(w * 0.38, w * 0.35, 10, w / 2, w / 2, w / 2);
  r.addColorStop(0, '#f1f3f5'); r.addColorStop(1, '#a9aeb5');
  g.fillStyle = r; g.beginPath(); g.arc(w / 2, w / 2, w / 2, 0, 7); g.fill();
  txt(g, '+', w / 2, w * 0.28, 52, '#4a4f56', { weight: 700 });
  txt(g, 'CR2032', w / 2, w * 0.55, 40, '#3d4249', { weight: 700 });
  txt(g, '3V LITHIUM', w / 2, w * 0.72, 22, '#555b63', { weight: 600 });
});
export const psuPanelTex = () => cachedTex('psupanel', 1024, 448, (g, w, h) => {
  g.fillStyle = '#24272c'; g.fillRect(0, 0, w, h);
  const u = w / 21;                                        // panel units (the panel is 21 × 9.4)
  txt(g, 'BENCH SUPPLY', 0.9 * u, 0.85 * u, 30, '#e6e9ed', { weight: 700, align: 'left' });
  txt(g, '0–15 V · 0–2 A', 0.9 * u, 1.55 * u, 20, '#8f98a2', { weight: 500, align: 'left' });
  txt(g, 'VOLTAGE', 3.3 * u, h - 0.75 * u, 22, '#c4cad1', { weight: 600 });
  txt(g, 'CURRENT', 7.9 * u, h - 0.75 * u, 22, '#c4cad1', { weight: 600 });
  txt(g, 'CV', 13.0 * u, 1.55 * u, 20, '#c4cad1', { weight: 600 });
  txt(g, 'CC', 13.0 * u, 2.75 * u, 20, '#c4cad1', { weight: 600 });
  txt(g, '+', 16.5 * u, h - 0.75 * u, 34, '#ff6a5a', { weight: 700 });
  txt(g, '−', 19.5 * u, h - 0.75 * u, 34, '#d7dbe0', { weight: 700 });
  txt(g, 'OUTPUT', 18.0 * u, 3.9 * u, 20, '#8f98a2', { weight: 600 });
  g.strokeStyle = 'rgba(255,255,255,0.1)'; g.lineWidth = 2; g.strokeRect(14.8 * u, 4.3 * u, 6.0 * u, 4.6 * u);
});
// the bench supply's two readouts (redrawn on a per-view canvas)
export function drawPsuDisplay(g, w, h, V, I, cc) {
  g.fillStyle = '#0a0c0b'; g.fillRect(0, 0, w, h);
  const box = (x, col, s, unit) => {
    g.fillStyle = '#121513'; rrect(g, x, 8, w / 2 - 16, h - 16, 8); g.fill();
    g.save(); g.shadowColor = col; g.shadowBlur = 14;
    txt(g, s, x + w / 2 - 70, h / 2 + 4, 74, col, { weight: 700, align: 'right' });
    g.restore();
    txt(g, unit, x + w / 2 - 44, h / 2 + 10, 34, col, { weight: 700 });
  };
  box(8, '#ff4b2f', V, 'V');
  box(w / 2 + 8, cc ? '#ff4b2f' : '#5bf07c', I, 'A');
}
