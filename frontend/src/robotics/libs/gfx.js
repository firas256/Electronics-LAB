// Adafruit_GFX: drawing primitives and the classic 6×8 text cell (5×7 glyphs from shared/font5x7.js).
// Same algorithms and pixel order as the real library, so INVERSE drawing and clipping match.
// Quirks kept: text colour starts as 0xFFFF (on a mono display nothing shows until setTextColor()),
// setTextColor(c) draws transparent text, setTextColor(c, bg) opaque; in the default "classic" mode
// character codes ≥ 176 are shifted by one (so write(247) prints °), cp437(true) turns that off.
import { Lib, at, out, cstr, bytesOf } from './util.js';
import { FONT5X7 } from '../shared/font5x7.js';

const tr = Math.trunc;

export class GFX extends Lib {
  constructor(ctx, w, h) {
    super(ctx);
    this._W = w; this._H = h; this._width = w; this._height = h;
    this._rotation = 0;
    this._cursorX = 0; this._cursorY = 0;
    this._sizeX = 1; this._sizeY = 1;
    this._color = 0xffff; this._bg = 0xffff;
    this._wrap = true; this._cp437 = false;
  }
  drawPixel() {}
  // ---- low level (the real library batches these between startWrite/endWrite) ----
  startWrite() {}
  endWrite() {}
  writePixel(x, y, c) { this.drawPixel(x, y, c); }
  drawFastVLine(x, y, h, c) { for (let i = 0; i < h; i++) this.drawPixel(x, y + i, c); }
  drawFastHLine(x, y, w, c) { for (let i = 0; i < w; i++) this.drawPixel(x + i, y, c); }
  fillRect(x, y, w, h, c) { for (let i = x; i < x + w; i++) this.drawFastVLine(i, y, h, c); }
  fillScreen(c) { this.fillRect(0, 0, this._width, this._height, c); }
  drawLine(x0, y0, x1, y1, c) {
    if (x0 === x1) { if (y0 > y1) [y0, y1] = [y1, y0]; this.drawFastVLine(x0, y0, y1 - y0 + 1, c); return; }
    if (y0 === y1) { if (x0 > x1) [x0, x1] = [x1, x0]; this.drawFastHLine(x0, y0, x1 - x0 + 1, c); return; }
    // Bresenham
    const steep = Math.abs(y1 - y0) > Math.abs(x1 - x0);
    if (steep) { [x0, y0] = [y0, x0]; [x1, y1] = [y1, x1]; }
    if (x0 > x1) { [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
    const dx = x1 - x0, dy = Math.abs(y1 - y0), ystep = y0 < y1 ? 1 : -1;
    let err = tr(dx / 2);
    for (; x0 <= x1; x0++) {
      if (steep) this.drawPixel(y0, x0, c); else this.drawPixel(x0, y0, c);
      err -= dy;
      if (err < 0) { y0 += ystep; err += dx; }
    }
  }
  drawRect(x, y, w, h, c) {
    this.drawFastHLine(x, y, w, c);
    this.drawFastHLine(x, y + h - 1, w, c);
    this.drawFastVLine(x, y, h, c);
    this.drawFastVLine(x + w - 1, y, h, c);
  }
  // Midpoint circle
  drawCircle(x0, y0, r, c) {
    let f = 1 - r, ddx = 1, ddy = -2 * r, x = 0, y = r;
    this.drawPixel(x0, y0 + r, c); this.drawPixel(x0, y0 - r, c); this.drawPixel(x0 + r, y0, c); this.drawPixel(x0 - r, y0, c);
    while (x < y) {
      if (f >= 0) { y--; ddy += 2; f += ddy; }
      x++; ddx += 2; f += ddx;
      for (const [px, py] of [[x, y], [-x, y], [x, -y], [-x, -y], [y, x], [-y, x], [y, -x], [-y, -x]]) this.drawPixel(x0 + px, y0 + py, c);
    }
  }
  drawCircleHelper(x0, y0, r, corners, c) {
    let f = 1 - r, ddx = 1, ddy = -2 * r, x = 0, y = r;
    while (x < y) {
      if (f >= 0) { y--; ddy += 2; f += ddy; }
      x++; ddx += 2; f += ddx;
      if (corners & 4) { this.drawPixel(x0 + x, y0 + y, c); this.drawPixel(x0 + y, y0 + x, c); }
      if (corners & 2) { this.drawPixel(x0 + x, y0 - y, c); this.drawPixel(x0 + y, y0 - x, c); }
      if (corners & 8) { this.drawPixel(x0 - y, y0 + x, c); this.drawPixel(x0 - x, y0 + y, c); }
      if (corners & 1) { this.drawPixel(x0 - y, y0 - x, c); this.drawPixel(x0 - x, y0 - y, c); }
    }
  }
  fillCircle(x0, y0, r, c) {
    this.drawFastVLine(x0, y0 - r, 2 * r + 1, c);
    this.fillCircleHelper(x0, y0, r, 3, 0, c);
  }
  // The px/py bookkeeping avoids drawing a column twice (matters for INVERSE).
  fillCircleHelper(x0, y0, r, corners, delta, c) {
    let f = 1 - r, ddx = 1, ddy = -2 * r, x = 0, y = r, px = x, py = y;
    delta++;
    while (x < y) {
      if (f >= 0) { y--; ddy += 2; f += ddy; }
      x++; ddx += 2; f += ddx;
      if (x < y + 1) {
        if (corners & 1) this.drawFastVLine(x0 + x, y0 - y, 2 * y + delta, c);
        if (corners & 2) this.drawFastVLine(x0 - x, y0 - y, 2 * y + delta, c);
      }
      if (y !== py) {
        if (corners & 1) this.drawFastVLine(x0 + py, y0 - px, 2 * px + delta, c);
        if (corners & 2) this.drawFastVLine(x0 - py, y0 - px, 2 * px + delta, c);
        py = y;
      }
      px = x;
    }
  }
  drawTriangle(x0, y0, x1, y1, x2, y2, c) {
    this.drawLine(x0, y0, x1, y1, c);
    this.drawLine(x1, y1, x2, y2, c);
    this.drawLine(x2, y2, x0, y0, c);
  }
  fillTriangle(x0, y0, x1, y1, x2, y2, c) {
    if (y0 > y1) { [y0, y1] = [y1, y0]; [x0, x1] = [x1, x0]; }
    if (y1 > y2) { [y2, y1] = [y1, y2]; [x2, x1] = [x1, x2]; }
    if (y0 > y1) { [y0, y1] = [y1, y0]; [x0, x1] = [x1, x0]; }
    if (y0 === y2) {
      const a = Math.min(x0, x1, x2), b = Math.max(x0, x1, x2);
      this.drawFastHLine(a, y0, b - a + 1, c);
      return;
    }
    const dx01 = x1 - x0, dy01 = y1 - y0, dx02 = x2 - x0, dy02 = y2 - y0, dx12 = x2 - x1, dy12 = y2 - y1;
    let sa = 0, sb = 0, y;
    const last = y1 === y2 ? y1 : y1 - 1;
    for (y = y0; y <= last; y++) {
      let a = x0 + tr(sa / dy01), b = x0 + tr(sb / dy02);
      sa += dx01; sb += dx02;
      if (a > b) [a, b] = [b, a];
      this.drawFastHLine(a, y, b - a + 1, c);
    }
    sa = dx12 * (y - y1);
    sb = dx02 * (y - y0);
    for (; y <= y2; y++) {
      let a = x1 + tr(sa / dy12), b = x0 + tr(sb / dy02);
      sa += dx12; sb += dx02;
      if (a > b) [a, b] = [b, a];
      this.drawFastHLine(a, y, b - a + 1, c);
    }
  }
  drawRoundRect(x, y, w, h, r, c) {
    r = Math.min(r, tr(Math.min(w, h) / 2));
    this.drawFastHLine(x + r, y, w - 2 * r, c);
    this.drawFastHLine(x + r, y + h - 1, w - 2 * r, c);
    this.drawFastVLine(x, y + r, h - 2 * r, c);
    this.drawFastVLine(x + w - 1, y + r, h - 2 * r, c);
    this.drawCircleHelper(x + r, y + r, r, 1, c);
    this.drawCircleHelper(x + w - r - 1, y + r, r, 2, c);
    this.drawCircleHelper(x + w - r - 1, y + h - r - 1, r, 4, c);
    this.drawCircleHelper(x + r, y + h - r - 1, r, 8, c);
  }
  fillRoundRect(x, y, w, h, r, c) {
    r = Math.min(r, tr(Math.min(w, h) / 2));
    this.fillRect(x + r, y, w - 2 * r, h, c);
    this.fillCircleHelper(x + w - r - 1, y + r, r, 1, h - 2 * r - 1, c);
    this.fillCircleHelper(x + r, y + r, r, 2, h - 2 * r - 1, c);
  }
  /** Bitmap rows padded to whole bytes, MSB = leftmost pixel. With `bg`, 0 bits are painted too. */
  drawBitmap(x, y, bitmap, w, h, c, bg) {
    const bytesPerRow = tr((w + 7) / 8);
    for (let j = 0; j < h; j++) {
      let b = 0;
      for (let i = 0; i < w; i++) {
        if (i & 7) b = (b << 1) & 0xff;
        else b = at(bitmap, j * bytesPerRow + (i >> 3)) & 0xff;
        if (b & 0x80) this.drawPixel(x + i, y + j, c);
        else if (bg !== undefined) this.drawPixel(x + i, y + j, bg);
      }
    }
  }
  /** XBM bitmaps: LSB = leftmost pixel. */
  drawXBitmap(x, y, bitmap, w, h, c) {
    const bytesPerRow = tr((w + 7) / 8);
    for (let j = 0; j < h; j++) {
      let b = 0;
      for (let i = 0; i < w; i++) {
        if (i & 7) b >>= 1;
        else b = at(bitmap, j * bytesPerRow + (i >> 3)) & 0xff;
        if (b & 1) this.drawPixel(x + i, y + j, c);
      }
    }
  }
  // ---- text ----
  drawChar(x, y, ch, c, bg, sizeX = 1, sizeY = sizeX) {
    if (x >= this._width || y >= this._height || x + 6 * sizeX - 1 < 0 || y + 8 * sizeY - 1 < 0) return;
    let code = ch & 0xff;
    // classic mode: our table is indexed by the code a classic-mode sketch writes; cp437 mode is one higher
    if (this._cp437 && code >= 177) code -= 1;
    else if (this._cp437 && code === 176) code = 0;
    for (let i = 0; i < 5; i++) {
      let line = FONT5X7[code * 5 + i];
      for (let j = 0; j < 8; j++, line >>= 1) {
        if (line & 1) {
          if (sizeX === 1 && sizeY === 1) this.drawPixel(x + i, y + j, c);
          else this.fillRect(x + i * sizeX, y + j * sizeY, sizeX, sizeY, c);
        } else if (bg !== c) {
          if (sizeX === 1 && sizeY === 1) this.drawPixel(x + i, y + j, bg);
          else this.fillRect(x + i * sizeX, y + j * sizeY, sizeX, sizeY, bg);
        }
      }
    }
    if (bg !== c) {
      if (sizeX === 1 && sizeY === 1) this.drawFastVLine(x + 5, y, 8, bg);
      else this.fillRect(x + 5 * sizeX, y, sizeX, 8 * sizeY, bg);
    }
  }
  write(data, len) {
    if (typeof data !== 'number') {
      const bytes = len !== undefined ? Array.from({ length: len }, (_, i) => at(data, i) & 0xff) : bytesOf(data);
      bytes.forEach(b => this._writeChar(b));
      return bytes.length;
    }
    this._writeChar(data & 0xff);
    return 1;
  }
  _writeChar(c) {
    if (c === 10) { this._cursorX = 0; this._cursorY += this._sizeY * 8; return; }
    if (c === 13) return;
    if (this._wrap && this._cursorX + this._sizeX * 6 > this._width) { this._cursorX = 0; this._cursorY += this._sizeY * 8; }
    this.drawChar(this._cursorX, this._cursorY, c, this._color, this._bg, this._sizeX, this._sizeY);
    this._cursorX += this._sizeX * 6;
  }
  print(s = '') { return this.write(cstr(s)); }
  println(s = '') { return this.write(cstr(s) + '\r\n'); }
  setCursor(x, y) { this._cursorX = x; this._cursorY = y; }
  getCursorX() { return this._cursorX; }
  getCursorY() { return this._cursorY; }
  setTextSize(sx, sy = sx) { this._sizeX = sx > 0 ? sx & 0xff : 1; this._sizeY = sy > 0 ? sy & 0xff : 1; }
  setTextColor(c, bg) { this._color = c; this._bg = bg === undefined ? c : bg; }
  setTextWrap(w) { this._wrap = !!w; }
  cp437(x = true) { this._cp437 = !!x; }
  setFont(f) {
    if (f) this._hint('Custom fonts are not available here, so the built-in 5×7 font is used instead.', 'info');
  }
  /** Size of a string printed at (x, y) with the current text size and wrap, through out-parameters. */
  getTextBounds(str, x, y, x1, y1, w, h) {
    let minx = 0x7fff, miny = 0x7fff, maxx = -1, maxy = -1, cx = x, cy = y;
    for (const c of bytesOf(cstr(str))) {
      if (c === 10) { cx = 0; cy += this._sizeY * 8; continue; }
      if (c === 13) continue;
      if (this._wrap && cx + this._sizeX * 6 > this._width) { cx = 0; cy += this._sizeY * 8; }
      maxx = Math.max(maxx, cx + this._sizeX * 6 - 1);
      maxy = Math.max(maxy, cy + this._sizeY * 8 - 1);
      minx = Math.min(minx, cx);
      miny = Math.min(miny, cy);
      cx += this._sizeX * 6;
    }
    out(x1, maxx >= minx ? minx : x);
    out(w, maxx >= minx ? maxx - minx + 1 : 0);
    out(y1, maxy >= miny ? miny : y);
    out(h, maxy >= miny ? maxy - miny + 1 : 0);
  }
  // ---- geometry ----
  setRotation(r) {
    this._rotation = r & 3;
    const swap = this._rotation & 1;
    this._width = swap ? this._H : this._W;
    this._height = swap ? this._W : this._H;
  }
  getRotation() { return this._rotation; }
  width() { return this._width; }
  height() { return this._height; }
  invertDisplay() {}
}

/** C return types of every Adafruit_GFX method (merged into the display classes). */
export const GFX_METHODS = {
  drawPixel: 'void', startWrite: 'void', endWrite: 'void', writePixel: 'void', drawFastVLine: 'void', drawFastHLine: 'void',
  fillRect: 'void', fillScreen: 'void', drawLine: 'void', drawRect: 'void', drawCircle: 'void', drawCircleHelper: 'void',
  fillCircle: 'void', fillCircleHelper: 'void', drawTriangle: 'void', fillTriangle: 'void', drawRoundRect: 'void',
  fillRoundRect: 'void', drawBitmap: 'void', drawXBitmap: 'void', drawChar: 'void', write: 'size_t', print: 'size_t',
  println: 'size_t', setCursor: 'void', getCursorX: 'int16_t', getCursorY: 'int16_t', setTextSize: 'void',
  setTextColor: 'void', setTextWrap: 'void', cp437: 'void', setFont: 'void', getTextBounds: 'void', setRotation: 'void',
  getRotation: 'uint8_t', width: 'int16_t', height: 'int16_t', invertDisplay: 'void',
};

// Adafruit_GFX itself is abstract: sketches draw through a display class such as Adafruit_SSD1306.
export const GFX_LIBS = {
  'Adafruit_GFX.h': {
    doc: 'Drawing on displays: lines, rectangles, circles, triangles, bitmaps and text (setCursor, setTextSize, print).',
  },
};
