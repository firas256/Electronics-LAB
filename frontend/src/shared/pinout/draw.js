// A tiny display-list builder for the pinout drawings. Pure data (no DOM, no React) so the drawings can be tested in
// Node; Pinout.jsx turns the list into SVG. Coordinates are SVG user units (≈ px at 1:1).
//
// items: { t: 'line' | 'path' | 'rect' | 'circle' | 'text' | 'pin' | 'tag' | 'fn', c: class names (without 'po-'), … }
//   pin  a pin's hotspot: mode 'dot' (filled with the pin-kind colour) or 'hit' (invisible, outlined when active)
//   tag  a pin label chip coloured by the pin kind; fn an alternate-function badge

const GLYPH = { mono: 0.6, sans: 0.56 }; // average glyph advance ÷ font size (upper bound for the fonts in use)
export const TAG = { fs: 11, h: 16, pad: 4 };
export const textWidth = (s, fs = 11, mono = true) => String(s).length * fs * (mono ? GLYPH.mono : GLYPH.sans);
export const tagWidth = s => textWidth(s, TAG.fs) + TAG.pad * 2;
export const fnWidth = s => textWidth(s, 9) + 6;

export function canvas() {
  const items = [];
  const add = it => (items.push(it), it);
  let frame = null;
  return {
    items,
    line: (x1, y1, x2, y2, c = 'ln', st) => add({ t: 'line', x1, y1, x2, y2, c, ...st }),
    path: (d, c = 'ln', st) => add({ t: 'path', d, c, ...st }),
    rect: (x, y, w, h, c, st) => add({ t: 'rect', x, y, w, h, c, ...st }),
    circle: (x, y, r, c, st) => add({ t: 'circle', x, y, r, c, ...st }),
    text: (x, y, s, o = {}) => add({ t: 'text', x, y, s: String(s), c: 'tx', a: 'middle', fs: 11, rot: 0, mono: true, ...o }),
    pin: (id, x, y, o = {}) => add({ t: 'pin', id, x, y, w: 10, h: 10, shape: 'rect', mode: 'dot', ...o }),
    tag: (id, x, y, s, a = 'middle', rot = 0) => add({ t: 'tag', id, x, y, s: String(s), a, rot }),
    fn: (x, y, s, k, a = 'start', rot = 0) => add({ t: 'fn', x, y, s: String(s), k, a, rot }),
    // the area paths occupy (paths are not measured)
    frame(x0, y0, x1, y1) { frame = frame ? [Math.min(frame[0], x0), Math.min(frame[1], y0), Math.max(frame[2], x1), Math.max(frame[3], y1)] : [x0, y0, x1, y1]; },
    finish(pad = 10) {
      const b = bounds(items, frame);
      return { items, box: [b[0] - pad, b[1] - pad, b[2] - b[0] + 2 * pad, b[3] - b[1] + 2 * pad] };
    },
  };
}

// extent along the text direction for an anchor: [from, to] relative to x
const span = (w, a) => (a === 'start' ? [0, w] : a === 'end' ? [-w, 0] : [-w / 2, w / 2]);
function extent(it) {
  switch (it.t) {
    case 'line': return [Math.min(it.x1, it.x2), Math.min(it.y1, it.y2), Math.max(it.x1, it.x2), Math.max(it.y1, it.y2)];
    case 'rect': return [it.x, it.y, it.x + it.w, it.y + it.h];
    case 'circle': return [it.x - it.r, it.y - it.r, it.x + it.r, it.y + it.r];
    case 'pin': return it.shape === 'circle' ? [it.x - it.w / 2, it.y - it.w / 2, it.x + it.w / 2, it.y + it.w / 2] : [it.x - it.w / 2, it.y - it.h / 2, it.x + it.w / 2, it.y + it.h / 2];
    case 'text': case 'tag': case 'fn': {
      const w = it.t === 'tag' ? tagWidth(it.s) : it.t === 'fn' ? fnWidth(it.s) : textWidth(it.s, it.fs, it.mono);
      const h = it.t === 'tag' ? TAG.h : it.t === 'fn' ? 13 : it.fs;
      const [a, b] = span(w, it.a);
      if (Math.abs(it.rot) === 90) {
        const s = it.rot < 0 ? -1 : 1; // rotate(-90): local +x points up
        const y0 = it.y + s * a, y1 = it.y + s * b;
        return [it.x - h / 2, Math.min(y0, y1), it.x + h / 2, Math.max(y0, y1)];
      }
      return [it.x + a, it.y - h / 2, it.x + b, it.y + h / 2];
    }
    default: return null;
  }
}
export function bounds(items, frame) {
  let b = frame ? frame.slice() : [Infinity, Infinity, -Infinity, -Infinity];
  for (const it of items) {
    const e = extent(it);
    if (!e) continue;
    b = [Math.min(b[0], e[0]), Math.min(b[1], e[1]), Math.max(b[2], e[2]), Math.max(b[3], e[3])];
  }
  return Number.isFinite(b[0]) ? b : [0, 0, 1, 1];
}
