// Robotics Lab — display and light views: SSD1306 OLED, character LCDs (I2C backpack and parallel), TM1637, MAX7219
// matrix, WS2812 strip/ring, 5 mm LED, RGB LED module, laser module and buzzers.
// Framebuffers follow CONTRACTS §8 (dev.display); a view only redraws when `version` (or what it shows) changes.
import * as THREE from 'three';
import {
  M, PITCH, pcb, crow, hdr, maleHeader, soic, sot23, smds, trimpot, glowSprite, box, cyl, lathe, disc, planeUp, decal,
  dynCanvas, LED_RGB, evenGlow, FONT, SOLDER, shade,
} from './materials.js';
import { glyph } from '../shared/font5x7.js';

const on = dev => !!dev?.status?.powered;
const clamp01 = v => Math.max(0, Math.min(1, +v || 0));
// an unlit, never tone-mapped material owned by the view (screens and light that should bloom)
const lightMat = (b, o) => b.own(new THREE.MeshBasicMaterial({ toneMapped: false, ...o }));

// ---------- seven-segment drawing (TM1637 and the bench supply's meters) ----------
// mask bits: 0 a (top), 1 b (upper right), 2 c (lower right), 3 d (bottom), 4 e (lower left), 5 f (upper left), 6 g, 7 dp
export const SEG_CHARS = { 0: 0x3f, 1: 0x06, 2: 0x5b, 3: 0x4f, 4: 0x66, 5: 0x6d, 6: 0x7d, 7: 0x07, 8: 0x7f, 9: 0x6f, '-': 0x40, ' ': 0 };
function hexSeg(g, x0, y0, L, t, vertical) {
  g.beginPath();
  if (vertical) {
    g.moveTo(x0, y0); g.lineTo(x0 + t / 2, y0 + t / 2); g.lineTo(x0 + t / 2, y0 + L - t / 2);
    g.lineTo(x0, y0 + L); g.lineTo(x0 - t / 2, y0 + L - t / 2); g.lineTo(x0 - t / 2, y0 + t / 2);
  } else {
    g.moveTo(x0, y0); g.lineTo(x0 + t / 2, y0 - t / 2); g.lineTo(x0 + L - t / 2, y0 - t / 2);
    g.lineTo(x0 + L, y0); g.lineTo(x0 + L - t / 2, y0 + t / 2); g.lineTo(x0 + t / 2, y0 + t / 2);
  }
  g.closePath(); g.fill();
}
export function seg7(g, x, y, w, h, mask, onCol, offCol) {
  const t = w * 0.19, gap = t * 0.12, hh = h / 2;
  const segs = [
    [t / 2 + gap, t / 2, w - t - 2 * gap, false], [w - t / 2, t / 2 + gap, hh - t / 2 - 2 * gap, true],
    [w - t / 2, hh + gap, hh - t / 2 - 2 * gap, true], [t / 2 + gap, h - t / 2, w - t - 2 * gap, false],
    [t / 2, hh + gap, hh - t / 2 - 2 * gap, true], [t / 2, t / 2 + gap, hh - t / 2 - 2 * gap, true],
    [t / 2 + gap, hh, w - t - 2 * gap, false],
  ];
  g.save();
  g.translate(x, y);
  g.transform(1, 0, -0.09, 1, h * 0.09, 0);          // the usual forward slant
  segs.forEach(([sx, sy, L, v], i) => { g.fillStyle = mask & (1 << i) ? onCol : offCol; hexSeg(g, sx, sy, L, t, v); });
  g.restore();
}

// ---------- SSD1306 OLED ----------
const OLED_COL = { white: [232, 246, 255], blue: [70, 182, 255], yellow: [255, 212, 70] };
const oled_ssd1306 = {
  key: P => `${P.height}`,
  build(b, P) {
    const h = P.height === 32 ? 32 : 64, pins = crow(b, hdr(b, 'top'), 0, -12.4, 'x');
    // 0.96" panel (21.74 × 10.86 mm active) or 0.91" panel (22.38 × 5.58 mm) on the same board outline
    const [aw, ad] = h === 64 ? [21.74, 10.86] : [22.38, 5.58], [gw, gd] = h === 64 ? [26.7, 19.26] : [27, 11.5];
    const y = pcb(b, {
      w: 27.3, d: 27.8, color: 'blue', r: 1.2, traces: 4, key: `oled${h}`,
      silk: p => { pins.forEach(q => p.text(q.label, q.x, -9.8, 0.72, { weight: 700 })); for (const [hx, hz] of [[-11.5, -11.7], [11.5, -11.7], [-11.5, 11.7], [11.5, 11.7]]) p.hole(hx, hz, 1.0); },
    });
    maleHeader(b, pins, { style: 'out', dir: [0, -1] });
    const gz = 2.2;
    b.box(gw, 1.1, gd, M.plastic('#0b0c0e', 0.15), 0, y + 0.25, gz);
    b.box(12, 0.12, 3.5, M.plastic('#c8862a', 0.4), 0, y, gz + gd / 2 + 1.0);           // flex cable folding under
    const n = 128 * h, data = new Uint8Array(n * 4), gW = 32, gH = h / 4, gdata = new Uint8Array(gW * gH * 4);
    const tex = b.own(new THREE.DataTexture(data, 128, h, THREE.RGBAFormat));
    tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter; tex.colorSpace = THREE.SRGBColorSpace;
    const gtex = b.own(new THREE.DataTexture(gdata, gW, gH, THREE.RGBAFormat));
    gtex.magFilter = gtex.minFilter = THREE.LinearFilter; gtex.colorSpace = THREE.SRGBColorSpace;
    const screen = b.mesh(planeUp(aw, ad), lightMat(b, { map: tex }), 0, y + 1.37, gz - (h === 64 ? 1.2 : 0));
    const halo = b.mesh(planeUp(aw * 1.12, ad * 1.25), lightMat(b, { map: gtex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.3 }), 0, y + 1.45, screen.position.z);
    halo.castShadow = screen.castShadow = false; halo.renderOrder = 3;
    let sig = '';
    b.on(dev => {
      const d = dev.display, lit = !!(d && d.kind === 'mono' && d.on && on(dev));
      const s = lit ? `${d.version}|${d.invert}|${d.color}|${d.contrast}` : 'off';
      if (s === sig) return;
      sig = s;
      const col = d?.color || P.color || 'white';
      const k = lit ? 0.45 + 0.75 * clamp01((d.contrast ?? 127) / 255) : 0;
      screen.material.color.setScalar(0.5 + k * 0.12);   // stays under the bloom threshold so the pixels stay crisp; the halo plane glows
      halo.visible = lit && !b.low;
      // texture row 0 is the bottom of the plane: panel row 0 (next to the header, −Z) goes to the last texture row
      for (let r = 0; r < h; r++) {
        const rgb = col === 'yellow-blue' ? (r < 16 ? OLED_COL.yellow : OLED_COL.blue) : OLED_COL[col] || OLED_COL.white;
        for (let x = 0; x < 128; x++) {
          const px = lit && (d.data[r * 128 + x] ? 1 : 0) ^ (d.invert ? 1 : 0), o = ((h - 1 - r) * 128 + x) * 4;
          data[o] = px ? Math.min(255, rgb[0] * k) : 4; data[o + 1] = px ? Math.min(255, rgb[1] * k) : 5; data[o + 2] = px ? Math.min(255, rgb[2] * k) : 7; data[o + 3] = 255;
        }
      }
      // the glow texture: 4 × 4 averages of the lit pixels
      gdata.fill(0);
      if (lit) for (let gy = 0; gy < gH; gy++) for (let gx = 0; gx < gW; gx++) {
        let sr = 0, sg = 0, sb = 0;
        for (let yy = 0; yy < 4; yy++) for (let xx = 0; xx < 4; xx++) {
          const o = ((gy * 4 + yy) * 128 + gx * 4 + xx) * 4;
          if (data[o] > 8 || data[o + 2] > 8) { sr += data[o]; sg += data[o + 1]; sb += data[o + 2]; }
        }
        const o = (gy * gW + gx) * 4;
        gdata[o] = sr / 16; gdata[o + 1] = sg / 16; gdata[o + 2] = sb / 16; gdata[o + 3] = 255;
      }
      tex.needsUpdate = gtex.needsUpdate = true;
    });
  },
};

// ---------- HD44780 character LCDs ----------
// 16×2: 80 × 36 board, 71 × 24 bezel, 5×8 dots per character (2.95 × 5.55 mm cells, 3.55 × 5.95 mm pitch).
// 20×4: 98 × 60 board, 97 × 40 bezel (2.95 × 4.75 mm cells, 3.55 × 5.35 mm pitch).
const LCD = {
  '16x2': { cols: 16, rows: 2, w: 80, d: 36, bw: 71.2, bd: 24.2, vw: 64.5, vd: 16.4, cw: 2.95, ch: 5.55, px: 3.55, pz: 5.95, hole: 2.5 },
  '20x4': { cols: 20, rows: 4, w: 98, d: 60, bw: 97, bd: 40, vw: 76, vd: 25.2, cw: 2.95, ch: 4.75, px: 3.55, pz: 5.35, hole: 2.5 },
};
const LCD_STYLE = {
  // em: backlight emissive; dif: how much room light the glass reflects. The blue panel's white dots are mostly backlight,
  // kept under the bloom threshold so they stay crisp; the yellow-green panel is far brighter to the eye, so it needs less.
  blue: { bl: '#2d63e8', dark: '#0d1c4a', dotOn: '#eef4ff', dotOff: 'rgba(120,160,255,0.10)', em: 0.5, dif: 0.35 },
  green: { bl: '#b6d23a', dark: '#5d6b22', dotOn: '#1d2a0c', dotOff: 'rgba(40,60,10,0.09)', em: 0.38, dif: 1 },
};
// glyph rows of a character code: CGRAM for 0–15, the 5×7 ROM font otherwise (0xFF = all 8 rows)
export function lcdRows(code, cgram) {
  const rows = new Uint8Array(8);
  if (code < 16) { for (let r = 0; r < 8; r++) rows[r] = (cgram?.[(code & 7) * 8 + r] ?? 0) & 0x1f; return rows; }
  if (code === 0xff) return rows.fill(0x1f);
  const cols = glyph(code);
  for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (cols[c] & (1 << r)) rows[r] |= 0x10 >> c;
  return rows;
}
function lcdPanel(b, S, style, y, z) {
  const k = 14, W = Math.round(S.vw * k), H = Math.round(S.vd * k), dc = dynCanvas(b, W, H), st = LCD_STYLE[style];
  b.box(S.bw, 7, S.bd, M.metal('#2a2c30', 0.5), 0, y, z);
  b.box(S.vw + 3, 0.2, S.vd + 3, M.plastic('#101113', 0.6), 0, y + 7, z);
  const m = b.own(new THREE.MeshStandardMaterial({
    color: dc ? new THREE.Color().setScalar(st.dif) : st.dark, map: dc?.tex || null, emissive: 0xffffff, emissiveMap: dc?.tex || null, emissiveIntensity: 0, roughness: 0.25, metalness: 0,
  }));
  const screen = b.mesh(planeUp(S.vw, S.vd), m, 0, y + 7.22, z);
  screen.castShadow = false;
  // character area centred in the viewing window
  const ax = (S.vw - (S.cols * S.px - (S.px - S.cw))) / 2, az = (S.vd - (S.rows * S.pz - (S.pz - S.ch))) / 2;
  let sig = '';
  b.on((dev, dt, t) => {
    const d = dev.display, live = !!(d && d.kind === 'chars' && on(dev));
    const bl = live && d.backlight, show = live && d.on, blinkOn = Math.floor(t / 0.41) % 2 === 0;
    const s = `${live}|${bl}|${show}|${d?.version}|${show && d.cursor?.blink ? blinkOn : ''}|${Math.round((d?.contrast ?? 0) * 20)}`;
    if (s === sig) return;
    sig = s;
    m.emissiveIntensity = bl ? st.em : 0;
    if (!dc) { m.color.set(bl ? st.bl : st.dark); return; }
    const g = dc.g, ctr = clamp01(d?.contrast ?? 0.6);
    g.fillStyle = bl ? st.bl : st.dark; g.fillRect(0, 0, W, H);
    if (bl) { const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(255,255,255,0.10)'); gr.addColorStop(1, 'rgba(0,0,0,0.10)'); g.fillStyle = gr; g.fillRect(0, 0, W, H); }
    // too much contrast shows every dot as a faint block, as on the real glass
    const ghost = show ? Math.max(0, (ctr - 0.8) * 2.5) : 0;
    const dotW = (S.cw / 5) * k * 0.9, dotH = (S.ch / 8) * k * 0.9;
    for (let r = 0; r < S.rows; r++) for (let c = 0; c < S.cols; c++) {
      const code = show ? (d.text?.[r]?.charCodeAt(c) ?? 32) : 32, rows = lcdRows(code, d?.cgram);
      if (show && d.cursor?.on && d.cursor.row === r && d.cursor.col === c) rows[7] = 0x1f;
      if (show && d.cursor?.blink && blinkOn && d.cursor.row === r && d.cursor.col === c) rows.fill(0x1f);
      const x0 = (ax + c * S.px) * k, y0 = (az + r * S.pz) * k;
      for (let yy = 0; yy < 8; yy++) for (let xx = 0; xx < 5; xx++) {
        const lit = rows[yy] & (0x10 >> xx);
        g.globalAlpha = lit ? 0.35 + 0.65 * Math.min(1, ctr * 1.6) : 1;
        g.fillStyle = lit ? st.dotOn : ghost > 0 ? `rgba(${style === 'blue' ? '230,240,255' : '30,45,10'},${ghost * 0.6})` : st.dotOff;
        g.fillRect(x0 + (xx * S.cw * k) / 5, y0 + (yy * S.ch * k) / 8, dotW, dotH);
      }
    }
    g.globalAlpha = 1;
    dc.tex.needsUpdate = true;
  });
}
function lcdBoard(b, S, silk) {
  return pcb(b, {
    w: S.w, d: S.d, y: b.top, color: 'green', r: 1.2, traces: 10, key: `${b.type}:${S.cols}`,
    silk: p => {
      for (const [hx, hz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) p.hole(hx * (S.w / 2 - S.hole), hz * (S.d / 2 - S.hole), 1.5);
      silk?.(p);
    },
  });
}
const lcd_i2c = {
  key: P => P.size,
  build(b, P) {
    const S = LCD[P.size] || LCD['16x2'];
    // The I2C backpack is soldered under the LCD's 16-pin header (pin 1 is 8 mm from the left edge) with its parts facing
    // the bench; its 4-pin header sits on the short end next to pin 1 and points out past the LCD's left edge.
    const lift = 10.6, hz = -S.d / 2 + 2.5, x1 = -S.w / 2 + 8, bx = x1 - 2.5 + 20.8, bz = hz + 7.5;
    b.push(bx, lift - 2.54, bz, 0, Math.PI);                       // underside of the backpack: local +Y points down
    pcb(b, { w: 41.6, d: 19, color: 'black', r: 0.6, key: 'lcd-backpack', silk: p => { p.text('I2C LCD', 6, -4.5, 1.2, { weight: 700 }); p.text('A0 A1 A2', 13, 1.5, 0.8); } });
    soic(b, 5, -0.5, 16, { text: 'PCF8574T' });
    trimpot(b, -9, 1.5, '3362');
    sot23(b, 13, -4);
    smds(b, [[10, 5, 'r'], [12, 5, 'r'], [14, 5, 'r'], [-2, -6, 'r'], [0, -6, 'c']]);
    const pins = hdr(b, 'left').map((id, k) => ({ id, x: -19.55, z: bz - (hz + 4 + k * PITCH) }));
    maleHeader(b, pins, { style: 'out', dir: [-1, 0], len: 8 });
    b.pop();
    for (let i = 0; i < 16; i++) b.box(0.64, 4.4, 0.64, M.gold(), x1 + i * PITCH, lift - 4.2, hz);
    b.top = lift;
    const y = lcdBoard(b, S, p => { for (let i = 0; i < 16; i++) p.pad(x1 + i * PITCH, hz, 1.6, 1.6, { round: true }); });
    lcdPanel(b, S, 'blue', y, 1.2);
  },
};
const lcd_parallel = {
  build(b) {
    const S = LCD['16x2'];
    const pins = hdr(b, 'top').map((id, k) => ({ id, x: -S.w / 2 + 8 + k * PITCH, z: -S.d / 2 + 2.5, label: id }));
    b.top = 0;
    const y = lcdBoard(b, S, p => pins.forEach((q, k) => p.text(k === 0 || k === 15 ? `${k + 1} ${q.id}` : q.id, q.x, q.z + 2.2, 0.75, { rot: -90, align: 'right' })));
    maleHeader(b, pins);
    lcdPanel(b, S, 'green', y, 1.2);
  },
};

// ---------- TM1637 4-digit display ----------
const TM_LEVEL = [1, 2, 4, 10, 11, 12, 13, 14];
const tm1637 = {
  build(b) {
    const pins = crow(b, hdr(b, 'right'), 19.5, 0, 'z');
    const y = pcb(b, { w: 42, d: 24, color: 'blue', r: 1, traces: 6, silk: p => { p.pinLabels(pins, 'right', { off: 2.0, h: 0.9 }); for (const [hx, hz] of [[-19, -9.5], [-19, 9.5], [14.5, -9.5], [14.5, 9.5]]) p.hole(hx, hz, 1.1); } });
    maleHeader(b, pins, { style: 'out', dir: [1, 0] });
    const W = 30.1, D = 14, dx = -2.5;
    b.box(W, 7.6, D, M.plastic('#e9e8e3', 0.5), dx, y, 0);
    const k = 24, dc = dynCanvas(b, Math.round(W * k), Math.round(D * k));
    const m = b.own(new THREE.MeshStandardMaterial({ color: dc ? 0x707070 : '#161616', map: dc?.tex || null, emissive: 0xffffff, emissiveMap: dc?.tex || null, emissiveIntensity: 0, roughness: 0.6 }));
    b.mesh(planeUp(W - 0.6, D - 0.6), m, dx, y + 7.62, 0).castShadow = false;
    let sig = '';
    b.on(dev => {
      const d = dev.display, lit = !!(d && d.kind === 'seg' && d.on && on(dev));
      const s = lit ? `${d.version}|${d.brightness}|${d.digits.join(',')}` : 'off';
      if (s === sig) return;
      sig = s;
      // kept under about 1 so the red stays saturated after tone mapping; the bloom pass adds the glow
      m.emissiveIntensity = lit ? 0.3 + 0.7 * (TM_LEVEL[d.brightness & 7] / 14) : 0;
      if (!dc) return;
      const g = dc.g, Wp = dc.cv.width, Hp = dc.cv.height;
      // dark segments show their pale diffuser like a real unlit display; kept dimmer while lit (the map also drives
      // the emissive glow)
      const dim = lit ? '#2c2525' : '#4a4343';
      g.fillStyle = '#141414'; g.fillRect(0, 0, Wp, Hp);
      for (let i = 0; i < 4; i++) {
        const mask = lit ? d.digits[i] & 0x7f : 0;
        seg7(g, (2.6 + i * 6.6 + (i > 1 ? 1.5 : 0)) * k, 2.4 * k, 4.6 * k, 9.14 * k, mask, '#ff3020', dim);
      }
      const colon = lit && d.digits[1] & 0x80;
      g.fillStyle = colon ? '#ff3020' : dim;
      for (const cz of [5.4, 9.0]) { g.beginPath(); g.arc(15.4 * k, cz * k, 0.55 * k, 0, Math.PI * 2); g.fill(); }
      dc.tex.needsUpdate = true;
    });
  },
};

// ---------- MAX7219 8×8 LED matrix ----------
const max7219_matrix = {
  build(b) {
    const pins = crow(b, hdr(b, 'bottom'), 0, 14.6, 'x');
    const y = pcb(b, { w: 32, d: 32, color: 'blue', r: 0.8, traces: 6, silk: p => pins.forEach(q => p.text(q.label, q.x, 11.2, 0.75, { rot: -90 })) });
    maleHeader(b, pins, { style: 'out', dir: [0, 1] });
    maleHeader(b, crow(b, ['', '', '', '', ''], 0, -14.6, 'x'), { style: 'out', dir: [0, -1] });   // chain output
    b.box(30, 3.4, 22, M.plastic('#1b1c1f', 0.6), 0, y, 0);                                           // sockets
    const yy = y + 3.4, k = 8, dc = dynCanvas(b, 256, 256);
    b.box(32, 7.2, 32, M.plastic('#1a1a1c', 0.45), 0, yy, 0);
    const m = b.own(new THREE.MeshStandardMaterial({ color: dc ? 0x707070 : '#2a2223', map: dc?.tex || null, emissive: 0xffffff, emissiveMap: dc?.tex || null, emissiveIntensity: 0, roughness: 0.6 }));
    b.mesh(planeUp(31.6, 31.6), m, 0, yy + 7.22, 0).castShadow = false;
    let sig = '';
    b.on(dev => {
      const d = dev.display, lit = !!(d && d.kind === 'matrix' && d.on && on(dev));
      const s = lit ? `${d.version}|${d.intensity}` : 'off';
      if (s === sig) return;
      sig = s;
      m.emissiveIntensity = lit ? 0.25 + 0.75 * ((d.intensity + 1) / 16) : 0;
      if (!dc) return;
      const g = dc.g;
      g.fillStyle = '#121213'; g.fillRect(0, 0, 256, 256);
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
        const px = lit && d.data[r * 8 + c];
        g.fillStyle = px ? '#ff2a1a' : '#2a2020';
        g.beginPath(); g.arc((c + 0.5) * 32, (r + 0.5) * 32, 1.5 * k * 1.33, 0, Math.PI * 2); g.fill();
      }
      dc.tex.needsUpdate = true;
    });
  },
};

// ---------- WS2812B strip (10 mm pitch) or ring ----------
const RING_OD = { 1: 12, 8: 32, 12: 37, 16: 44.5, 24: 66, 30: 80, 60: 158 };
const ws2812_strip = {
  key: P => `${P.count}:${P.shape}`,
  build(b, P) {
    const n = Math.max(1, Math.round(P.count || 8)), ring = P.shape === 'ring' && n > 1;
    const ids = hdr(b, 'left'), spots = [];
    if (ring) {
      const od = RING_OD[n] || Math.max(30, n * 2.9), r = od / 2 - 3.6;
      const g = b.own(new THREE.RingGeometry(od / 2 - 7.2, od / 2, Math.max(32, n * 4), 1).rotateX(-Math.PI / 2));
      b.mesh(g, M.plastic(SOLDER.black, 0.5), 0, 1.6, 0);
      b.mesh(b.own(new THREE.CylinderGeometry(od / 2, od / 2, 1.6, Math.max(32, n * 4), 1, true)), M.plastic(shade(SOLDER.black, 0.6), 0.7), 0, 0.8, 0);
      for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI * 2; spots.push([r * Math.cos(a), r * Math.sin(a), a + Math.PI / 2]); }
      // the input pads carry a short right-angle header pointing −X
      b.box(4.4, 1.6, 8.6, M.plastic(SOLDER.black, 0.5), -od / 2 - 1.2, 0, 0);
      maleHeader(b, crow(b, ids, -od / 2 - 2.2, 0, 'z'), { style: 'out', dir: [-1, 0], y: 0 });
    } else {
      const L = n * 10;
      b.top = 0;
      pcb(b, { w: L, d: 10, t: 0.3, y: 0, color: '#f3f2ee', r: 0.4, key: `ws-strip:${n}`, silk: p => { for (let i = 0; i <= n; i++) { const x = -L / 2 + i * 10; p.line([[x, -4], [x, 4]], { color: '#c9a061', lw: 0.25 }); } p.text('5V DIN GND', -L / 2 + 5, 4.1, 0.6, { color: '#555' }); } });
      for (let i = 0; i < n; i++) spots.push([-L / 2 + 5 + i * 10, 0, 0]);
      maleHeader(b, crow(b, ids, -L / 2 - 1.3, 0, 'z'), { style: 'out', dir: [-1, 0], y: 0 });
    }
    // 5050 LED bodies (white frame), a die window per LED (instanced, lit by the room) and one additive light instance
    // per LED over it. A lit LED's pale window takes the LED's hue, so its colour reads saturated (added to the bright
    // window alone it washed out to white or pastel).
    const y = ring ? 1.6 : 0.3;
    for (const [x, z, a] of spots) b.add(box(5, 1.5, 5), M.white(), x, y + 0.75, z, a);
    const mtx = new THREE.Matrix4(), col = new THREE.Color(0, 0, 0), DIE = new THREE.Color('#efe6c4'), die = new THREE.Color(), hue = new THREE.Color();
    const dies = new THREE.InstancedMesh(disc(1.9, 20), b.own(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0 })), spots.length);
    spots.forEach(([x, z], i) => { dies.setMatrixAt(i, mtx.makeTranslation(x, y + 1.52, z)); dies.setColorAt(i, DIE); });
    dies.castShadow = false; dies.receiveShadow = true;
    b.root.add(b.own(dies));                 // owned: dispose() frees its per-instance buffers
    const lightGeo = b.own(new THREE.CircleGeometry(2.0, 20).rotateX(-Math.PI / 2));
    const inst = new THREE.InstancedMesh(lightGeo, lightMat(b, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), spots.length);
    spots.forEach(([x, z], i) => { inst.setMatrixAt(i, mtx.makeTranslation(x, y + 1.56, z)); inst.setColorAt(i, col); });
    inst.castShadow = false; inst.renderOrder = 4;
    b.root.add(b.own(inst));
    const halos = b.low ? [] : spots.map(([x, z]) => glowSprite(b, x, y + 2.6, z));
    let sig = -1;
    b.on(dev => {
      const d = dev.display, lit = !!(d && d.kind === 'rgb' && on(dev));
      const s = lit ? d.version * 7 + (d.dim ?? 1) : -1;
      if (s === sig) return;
      sig = s;
      // kept moderate so neighbouring LEDs (10 mm apart) still read as separate colours through the bloom
      for (let i = 0; i < spots.length; i++) {
        const r = lit ? d.data[i * 3] / 255 : 0, g = lit ? d.data[i * 3 + 1] / 255 : 0, bl = lit ? d.data[i * 3 + 2] / 255 : 0;
        const e = evenGlow(r, g, bl), k = (d?.dim ?? 1) * 1.5 * e;
        inst.setColorAt(i, col.setRGB(r * k, g * k, bl * k));
        // the die window takes the LED's hue (it is lit by the room, so this reads as colour, not as more glow); even a
        // dim LED shows its colour on the die
        const v = Math.max(r, g, bl), vd = v * (d?.dim ?? 1);
        die.copy(DIE);
        if (vd > 0.004) die.lerp(hue.setRGB((0.9 * r) / v, (0.9 * g) / v, (0.9 * bl) / v), Math.min(1, 0.6 + vd * 3));
        dies.setColorAt(i, die);
        const hs = halos[i];
        if (hs) {
          hs.visible = v > 0.02;
          hs.material.color.setRGB(r, g, bl).multiplyScalar(1 / Math.max(v, 1e-3));
          hs.material.opacity = Math.min(0.75, 0.15 + v * 0.55) * Math.sqrt(e);
          hs.scale.setScalar(5 + v * 6);
        }
      }
      inst.instanceColor.needsUpdate = true; dies.instanceColor.needsUpdate = true;
    });
  },
};

// ---------- 5 mm LED: coloured epoxy dome standing on its legs (anode longer, flat on the cathode side) ----------
const led5Geo = () => lathe('led5up', [[0, 0], [2.9, 0], [2.9, 1], [2.5, 1], [2.5, 5.9], ...Array.from({ length: 8 }, (_, i) => [2.5 * Math.cos(((i + 1) / 8) * Math.PI / 2), 5.9 + 2.5 * Math.sin(((i + 1) / 8) * Math.PI / 2)])], 28);
function led5(b, x, y, z, color, diffused = false) {
  const c = new THREE.Color(LED_RGB[color] || color);
  const m = b.own(new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff).lerp(c, diffused ? 0.35 : 0.7), roughness: diffused ? 0.55 : 0.08, metalness: 0,
    transparent: true, opacity: diffused ? 0.95 : 0.82, emissive: c, emissiveIntensity: 0,
  }));
  const body = b.mesh(led5Geo(), m, x, y, z);
  const halo = glowSprite(b, x, y + 6.2, z);
  halo.material.color.copy(c);
  return {
    set(v, rgb) {
      v = clamp01(v);
      if (rgb) { c.setRGB(rgb[0], rgb[1], rgb[2]); m.emissive.copy(c); halo.material.color.copy(c); }
      const e = evenGlow(c.r, c.g, c.b);
      m.emissiveIntensity = v * 1.5 * e;   // higher washes the colour out to white after tone mapping
      halo.visible = v > 0.02 && !b.low;
      halo.material.opacity = Math.min(0.7, v * 0.6) * Math.sqrt(e);
      halo.scale.setScalar(6 + v * 9);
    },
    body,
  };
}
const led = {
  key: P => P.color,
  build(b, P) {
    const lift = 2.2, l = led5(b, 0, lift, 0, P.color || 'red');
    // anode (A, −X) and cathode (K, +X) legs, splayed to 2.54 mm, feet on the bench
    for (const [id, x] of [['A', -1.27], ['K', 1.27]]) {
      b.box(0.5, lift, 0.5, M.tin(), x, 0, 0);
      b.pin(id, x, 0.3, 0, [0, 0, 1]);
    }
    b.on(dev => l.set(dev.state?.brightness || 0));
  },
};
const rgb_led = {
  build(b) {
    const pins = crow(b, hdr(b, 'bottom'), 0, 6.2, 'x');
    const y = pcb(b, { w: 19, d: 15, color: 'black', r: 0.8, traces: 3, silk: p => { pins.forEach(q => p.text(q.id === 'GND' ? '−' : q.id, q.x, 3.6, 0.9)); p.hole(-7.2, -5, 1.2); } });
    maleHeader(b, pins, { style: 'out', dir: [0, 1] });
    const l = led5(b, 1.5, y + 0.6, -1.5, '#ffffff', true);
    for (const x of [-1.9, -0.63, 0.63, 1.9]) b.box(0.5, 0.6, 0.5, M.tin(), 1.5 + x, y, -1.5);
    b.on(dev => {
      const c = dev.state?.rgb || [0, 0, 0], v = Math.max(c[0], c[1], c[2]);
      l.set(v, v > 0 ? c.map(x => x / v) : null);
    });
  },
};

// ---------- KY-008 laser module: brass laser head pointing −Z, beam drawn while it is on ----------
const laser_ky008 = {
  build(b) {
    const pins = crow(b, hdr(b, 'bottom'), 0, 6.2, 'x');
    const y = pcb(b, { w: 24, d: 15, color: 'black', r: 0.8, traces: 3, silk: p => { p.text('S', pins[0].x, 3.4, 0.9); p.text('−', pins[2].x, 3.4, 1.0); p.hole(9, 4.5, 1.2); } });
    maleHeader(b, pins, { style: 'out', dir: [0, 1] });
    const hy = y + 3.4, z0 = -1.5;
    b.add(cyl(3, 3, 10, 24), M.brass(), 0, hy, z0 - 3.5, 0, Math.PI / 2);
    b.add(cyl(2.4, 2.4, 3, 20), M.metal('#d1b56d', 0.25), 0, hy, z0 - 10, 0, Math.PI / 2);
    b.add(cyl(1.0, 1.0, 0.2, 16), M.plastic('#5a1010', 0.05), 0, hy, z0 - 11.55, 0, Math.PI / 2);
    b.box(6, 0.8, 6, M.plastic('#1c1d20', 0.5), 0, y, z0 + 2);
    const L = 160;
    const beam = b.mesh(b.own(new THREE.CylinderGeometry(0.35, 0.5, L, 10, 1, true).rotateX(Math.PI / 2)), lightMat(b, {
      color: '#ff2418', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    }), 0, hy, z0 - 11.6 - L / 2);
    beam.castShadow = false; beam.renderOrder = 4;
    const dot = glowSprite(b, 0, hy, z0 - 11.8);
    dot.material.color.set('#ff2418');
    b.on(dev => {
      const v = dev.state?.on ? clamp01(dev.state.brightness ?? 1) : 0;
      beam.visible = v > 0.02;
      beam.material.opacity = 0.35 * v;
      dot.visible = v > 0.02;
      dot.material.opacity = 0.9 * v;
      dot.scale.setScalar(5 + 5 * v);
    });
  },
};

// ---------- buzzers: sealed (active) and open-back (passive); a faint ring pulses while they sound ----------
function buzzer(b, active) {
  const lift = 0.8, h = active ? 8.7 : 7.2;
  b.add(cyl(6, 6, h, 36), M.plastic('#17181a', 0.5), 0, lift + h / 2, 0);
  if (active) {
    b.add(disc(5.2, 30), decal('buzzerSeal', 128, 128, (g, w) => {
      g.fillStyle = '#f1f0ea'; g.beginPath(); g.arc(w / 2, w / 2, w / 2, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#2a2b2e'; g.font = `700 ${w * 0.13}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('REMOVE', w / 2, w * 0.38); g.fillText('SEAL', w / 2, w * 0.54); g.font = `600 ${w * 0.11}px ${FONT}`; g.fillText('+', w * 0.22, w * 0.5);
    }, { rough: 0.6 }), 0, lift + h + 0.01, 0);
  } else {
    b.add(disc(1.1, 16), M.dark(), 0, lift + h + 0.01, 0);
    b.add(cyl(5.6, 5.6, 0.2, 30), M.plastic('#1c6638', 0.5), 0, lift + 0.1, 0);
  }
  hdr(b, 'bottom').forEach((id, k) => {
    const x = (k - 0.5) * 3 * PITCH;
    b.box(0.55, lift + 0.2, 0.55, M.tin(), x, 0, 0);
    b.pin(id, x, 0.3, 0, [0, 0, 1]);
  });
  const ringMat = lightMat(b, { color: '#9fd0ff', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const ring = b.mesh(b.own(new THREE.RingGeometry(6.2, 6.8, 40).rotateX(-Math.PI / 2)), ringMat, 0, lift + h + 0.3, 0);
  ring.castShadow = false;
  b.on((dev, dt, t) => {
    const s = dev.state || {}, v = s.on ? clamp01(s.volume ?? 1) : 0;
    ring.visible = v > 0.01 && !b.low;
    if (!ring.visible) return;
    // pulse rate follows the pitch (scaled down so it reads as "sound", not flicker)
    const ph = (t * (1.2 + Math.log2(Math.max(100, s.freq || 2300) / 100) * 0.35)) % 1;
    ring.scale.setScalar(1 + ph * 0.9);
    ringMat.opacity = (1 - ph) * 0.5 * v;
  });
}
const buzzer_active = { build: b => buzzer(b, true) };
const buzzer_passive = { build: b => buzzer(b, false) };

export const DISPLAY_VIEWS = {
  oled_ssd1306, lcd_i2c, lcd_parallel, tm1637, max7219_matrix, ws2812_strip, led, rgb_led, laser_ky008, buzzer_active, buzzer_passive,
};
