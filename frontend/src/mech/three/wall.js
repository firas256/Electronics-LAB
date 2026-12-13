// Mechanics Lab — the workshop: a perforated pegboard build wall (holes every 8 mm, front face at z = 0), a ledge
// whose top is the floor (y = 0) that weights rest on, an aluminium frame, a wooden bench and a dim room.
import * as THREE from 'three';
import { WALL, PITCH } from '../engine/index.js';
import { WALL_T } from './rest.js';

// the board's extent (mm): a plain margin around the hole grid, wider at the bottom for the ledge and hole numbers
export const BOARD = { x0: -20, x1: (WALL.cols - 1) * PITCH + 20, y0: -32, y1: (WALL.rows - 1) * PITCH + 20 };
export const BENCH_Y = BOARD.y0 - 22;                  // the bench top the wall's frame stands on

function canvasTex(w, h, draw, { srgb = true, repeat = null, aniso = 8 } = {}) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.anisotropy = aniso;
  return t;
}

// One 8 × 8 mm tile of pegboard with a 4.2 mm hole in its centre: colour (a dark hole with a lit lower rim) and bump.
function holeTile(bump) {
  return canvasTex(64, 64, (g, w) => {
    const c = w / 2, r = (4.2 / 8) * w / 2;
    if (bump) {
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, w);
      const gr = g.createRadialGradient(c, c, r * 0.6, c, c, r * 1.35);
      gr.addColorStop(0, '#000'); gr.addColorStop(0.72, '#000'); gr.addColorStop(1, '#fff');
      g.fillStyle = gr; g.beginPath(); g.arc(c, c, r * 1.35, 0, Math.PI * 2); g.fill();
      return;
    }
    g.fillStyle = '#cfc9bc'; g.fillRect(0, 0, w, w);
    for (let k = 0; k < 220; k++) { g.fillStyle = `rgba(${k % 2 ? 255 : 120},${k % 2 ? 250 : 110},${k % 2 ? 240 : 95},0.05)`; g.fillRect(Math.random() * w, Math.random() * w, 2, 2); }
    g.fillStyle = '#857f72'; g.beginPath(); g.arc(c, c, r * 1.12, 0, Math.PI * 2); g.fill();
    const gr = g.createRadialGradient(c, c - r * 0.25, 0, c, c, r);
    gr.addColorStop(0, '#0d0e10'); gr.addColorStop(1, '#25262a');
    g.fillStyle = gr; g.beginPath(); g.arc(c, c, r, 0, Math.PI * 2); g.fill();
  }, { srgb: !bump, repeat: [1, 1] });
}

function woodTex() {
  return canvasTex(1024, 256, (g, w, h) => {
    g.fillStyle = '#8a5f3a'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 1) {
      const k = Math.sin(y * 0.21) * 0.5 + Math.sin(y * 0.047 + 1.3) * 0.8 + Math.sin(y * 0.9) * 0.15;
      g.fillStyle = `rgba(${k > 0 ? '60,34,16' : '180,130,85'},${Math.min(0.28, Math.abs(k) * 0.16)})`;
      g.fillRect(0, y, w, 1);
    }
    for (let k = 0; k < 70; k++) {
      const y = Math.random() * h, l = 80 + Math.random() * 400, x = Math.random() * w;
      g.strokeStyle = 'rgba(50,28,12,0.18)'; g.lineWidth = 0.8 + Math.random();
      g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + l / 3, y + 3, x + (2 * l) / 3, y - 3, x + l, y + Math.random() * 4 - 2); g.stroke();
    }
    for (let x = 0; x < w; x += 205) { g.fillStyle = 'rgba(30,16,6,0.5)'; g.fillRect(x, 0, 2, h); }
  });
}

// Hole numbers along the bottom and left margins (every 4 holes), so people can say "hole (12, 8)".
function marginLabels() {
  const group = new THREE.Group();
  const mk = (text, x, y, size = 6) => {
    const t = canvasTex(64, 32, (g, w, h) => {
      g.fillStyle = 'rgba(0,0,0,0)'; g.fillRect(0, 0, w, h);
      g.font = '600 22px system-ui, sans-serif'; g.fillStyle = '#6b665c'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(text, w / 2, h / 2 + 1);
    }, { aniso: 4 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size * 2, size), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.85 }));
    m.position.set(x, y, 0.05); m.renderOrder = 1;
    group.add(m);
  };
  for (let i = 0; i < WALL.cols; i += 4) mk(String(i), i * PITCH, -16);
  for (let j = 4; j < WALL.rows; j += 4) mk(String(j), -12, j * PITCH, 5);
  return group;
}

export function buildWorkshop(renderer) {
  const g = new THREE.Group();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const W = BOARD.x1 - BOARD.x0, H = BOARD.y1 - BOARD.y0;

  // the pegboard: a slab with a plain margin, and the perforated grid on its front (one tile per hole, so the holes
  // sit exactly at x = 8i, y = 8j)
  const boardMat = new THREE.MeshStandardMaterial({ color: 0xcfc9bc, roughness: 0.74, metalness: 0.05 });
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0xb9b3a6, roughness: 0.8 });
  const board = new THREE.Mesh(new THREE.BoxGeometry(W, H, WALL_T), [edgeMat, edgeMat, edgeMat, edgeMat, boardMat, edgeMat]);
  board.position.set(BOARD.x0 + W / 2, BOARD.y0 + H / 2, -WALL_T / 2);
  board.receiveShadow = true;
  const map = holeTile(false), bump = holeTile(true);
  for (const t of [map, bump]) { t.repeat.set(WALL.cols, WALL.rows); t.anisotropy = aniso; }
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(WALL.cols * PITCH, WALL.rows * PITCH),
    new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 0.6, roughness: 0.72, metalness: 0.05 }));
  grid.position.set(((WALL.cols - 1) * PITCH) / 2, ((WALL.rows - 1) * PITCH) / 2, 0.02);
  grid.receiveShadow = true;
  g.add(board, grid, marginLabels());

  // the floor ledge: weights rest on its top at y = 0
  const ledgeMat = new THREE.MeshStandardMaterial({ color: 0x4c5560, roughness: 0.45, metalness: 0.8 });
  const ledge = new THREE.Mesh(new THREE.BoxGeometry(W - 4, 3, 52), ledgeMat);
  ledge.position.set(BOARD.x0 + W / 2, -1.5, 26); ledge.receiveShadow = true; ledge.castShadow = true;
  const lip = new THREE.Mesh(new THREE.BoxGeometry(W - 4, 6, 2), ledgeMat);
  lip.position.set(BOARD.x0 + W / 2, 0, 51); lip.castShadow = true;
  for (const x of [BOARD.x0 + 30, BOARD.x0 + W / 2, BOARD.x1 - 30]) {
    const brace = new THREE.Mesh(new THREE.BoxGeometry(3, 18, 40), ledgeMat);
    brace.position.set(x, -12, 20); brace.castShadow = true; g.add(brace);
  }
  g.add(ledge, lip);

  // aluminium extrusion frame around the board, standing on the bench
  const alu = new THREE.MeshStandardMaterial({ color: 0xc9ced4, roughness: 0.3, metalness: 1 });
  const bar = (w, h, x, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 20), alu); m.position.set(x, y, -WALL_T - 6); m.castShadow = m.receiveShadow = true; g.add(m); };
  bar(W + 40, 20, BOARD.x0 + W / 2, BOARD.y1 + 10);
  bar(W + 40, 20, BOARD.x0 + W / 2, BOARD.y0 - 10);
  for (const x of [BOARD.x0 - 10, BOARD.x1 + 10]) bar(20, BOARD.y1 + 20 - BENCH_Y, x, (BOARD.y1 + 20 + BENCH_Y) / 2);
  for (const x of [BOARD.x0 - 10, BOARD.x1 + 10]) {
    const foot = new THREE.Mesh(new THREE.BoxGeometry(24, 8, 160), alu);
    foot.position.set(x, BENCH_Y + 4, 20); foot.castShadow = foot.receiveShadow = true; g.add(foot);
  }

  // the bench
  const wood = woodTex(); wood.wrapS = wood.wrapT = THREE.RepeatWrapping; wood.repeat.set(1.4, 1); wood.anisotropy = aniso;
  const top = new THREE.Mesh(new THREE.BoxGeometry(W + 400, 36, 420), [
    new THREE.MeshStandardMaterial({ color: 0x6e4a2c, roughness: 0.7 }), new THREE.MeshStandardMaterial({ color: 0x6e4a2c, roughness: 0.7 }),
    new THREE.MeshStandardMaterial({ map: wood, roughness: 0.62, metalness: 0 }), new THREE.MeshStandardMaterial({ color: 0x5a3c23, roughness: 0.7 }),
    new THREE.MeshStandardMaterial({ color: 0x6e4a2c, roughness: 0.7 }), new THREE.MeshStandardMaterial({ color: 0x6e4a2c, roughness: 0.7 }),
  ]);
  top.position.set(BOARD.x0 + W / 2, BENCH_Y - 18, 60); top.receiveShadow = true;
  g.add(top);

  // the room: a back wall and a floor far below, lost in fog
  const room = new THREE.MeshStandardMaterial({ color: 0x2b3036, roughness: 0.95 });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(6000, 3000), room);
  back.position.set(BOARD.x0 + W / 2, 600, -420); g.add(back);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.9 }));
  floor.position.y = BENCH_Y - 760; g.add(floor);

  g.traverse(o => { o.userData.noPick = true; });
  return { group: g };
}
