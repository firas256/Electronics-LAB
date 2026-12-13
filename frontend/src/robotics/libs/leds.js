// Addressable RGB LEDs (WS2812B): Adafruit_NeoPixel.h and FastLED.h. Both send the strip's bytes in
// wire order through hal.protocol('ws2812', { din }, bytes); a frame takes 30 µs per LED (800 kHz).
//
// Adafruit_NeoPixel: colours are stored already scaled by setBrightness() (brightness b is kept as
//   b + 1, so 0 means full; scaling is (c · stored) >> 8), the type sets the byte order (NEO_GRB = 0x52).
//   show() waits for the 300 µs latch since the last frame.
// FastLED: CRGB arrays are scaled at show() time by the global brightness × colour correction ×
//   temperature (computeAdjustment), CHSV values convert with hsv2rgb_rainbow, the colour-order
//   template argument picks the byte order (GRB = 0102 octal). Temporal dithering is not modelled.
//   addLeds<CHIPSET, PIN, ORDER>(leds, n): the compiler passes the template arguments as an array
//   first: addLeds([CHIPSET, PIN, ORDER], leds, n). Elements of `leds` may be CRGB objects, CHSV
//   objects or 0xRRGGBB numbers (CRGB::Red is the number 0xFF0000, as in C++).
import { Lib, def, fn, at, put, deref, micros, millis, advance, sleep, u8, u16, i16, INPUT, OUTPUT, LOW } from './util.js';
import { perRun } from './wire.js';

const hasPin = pin => pin >= 0;

// ---------- Adafruit_NeoPixel ----------
const NEO = {
  NEO_RGB: 0x06, NEO_RBG: 0x09, NEO_GRB: 0x52, NEO_GBR: 0xa1, NEO_BRG: 0x58, NEO_BGR: 0xa4,
  NEO_WRGB: 0x1b, NEO_WRBG: 0x1e, NEO_WGRB: 0x27, NEO_WGBR: 0x36, NEO_WBRG: 0x2d, NEO_WBGR: 0x39,
  NEO_RWGB: 0x4b, NEO_RWBG: 0x4e, NEO_RGWB: 0x87, NEO_RGBW: 0xc6, NEO_RBWG: 0x8d, NEO_RBGW: 0xc9,
  NEO_GWRB: 0x63, NEO_GWBR: 0x72, NEO_GRWB: 0x93, NEO_GRBW: 0xd2, NEO_GBWR: 0xb1, NEO_GBRW: 0xe1,
  NEO_BWRG: 0x6c, NEO_BWGR: 0x78, NEO_BRWG: 0x9c, NEO_BRGW: 0xd8, NEO_BGWR: 0xb4, NEO_BGRW: 0xe4,
  NEO_KHZ800: 0x0000, NEO_KHZ400: 0x0100,
};

/** Adafruit's HSV: hue 0–65535 around the wheel (1530 distinct hues), red centred on 0. */
function colorHSV(hue, sat = 255, val = 255) {
  let h = Math.trunc(((hue & 0xffff) * 1530 + 32768) / 65536);
  let r, g, b;
  if (h < 510) { b = 0; if (h < 255) { r = 255; g = h; } else { r = 510 - h; g = 255; } }
  else if (h < 1020) { r = 0; if (h < 765) { g = 255; b = h - 510; } else { g = 1020 - h; b = 255; } }
  else if (h < 1530) { g = 0; if (h < 1275) { r = h - 1020; b = 255; } else { r = 255; b = 1530 - h; } }
  else { r = 255; g = 0; b = 0; }
  const v1 = 1 + (val & 0xff), s1 = 1 + (sat & 0xff), s2 = 255 - (sat & 0xff);
  const ch = x => (((x * s1) >> 8) + s2) * v1;
  return (((ch(r) & 0xff00) << 8) | (ch(g) & 0xff00) | (ch(b) >> 8)) >>> 0;
}
/** Gamma 2.6, the curve Adafruit's gamma table is built from. */
const gamma8 = x => Math.round(Math.pow((x & 0xff) / 255, 2.6) * 255);
const gamma32 = c => ((gamma8(c >>> 24) << 24) | (gamma8(c >> 16) << 16) | (gamma8(c >> 8) << 8) | gamma8(c)) >>> 0;
const sineTable8 = x => Math.floor(Math.sin(((x & 0xff) / 128) * Math.PI) * 127.5 + 128);
const neoColor = (r, g, b, w) => (w === undefined ? ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff) : (((w & 0xff) << 24) | ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff)) >>> 0);

class Adafruit_NeoPixel extends Lib {
  constructor(ctx, n = 0, pin = 6, type = NEO.NEO_GRB + NEO.NEO_KHZ800) {
    super(ctx);
    this._pin = pin;
    this._begun = false;
    this._brightness = 0;
    this._pixels = new Uint8Array(0);
    this._n = 0;
    this._endTime = 0;
    this.updateType(type);
    this.updateLength(n);
  }
  _bpp() { return this._wOff === this._rOff ? 3 : 4; }
  begin() {
    if (hasPin(this._pin)) { this._hal.pinMode(this._pin, OUTPUT); this._hal.digitalWrite(this._pin, LOW); }
    this._begun = true;
  }
  updateLength(n) {
    this._n = Math.max(0, n & 0xffff);
    this._pixels = new Uint8Array(this._n * this._bpp());
  }
  updateType(t) {
    const oldBpp = this._wOff === undefined ? 0 : this._bpp();
    this._wOff = (t >> 6) & 3; this._rOff = (t >> 4) & 3; this._gOff = (t >> 2) & 3; this._bOff = t & 3;
    this._khz400 = (t & 0x100) !== 0;
    if (oldBpp && oldBpp !== this._bpp()) this.updateLength(this._n);
  }
  setPin(p) {
    if (this._begun && hasPin(this._pin)) this._hal.pinMode(this._pin, INPUT);
    this._pin = p;
    if (this._begun && hasPin(p)) { this._hal.pinMode(p, OUTPUT); this._hal.digitalWrite(p, LOW); }
  }
  canShow() {
    const t = micros(this._ctx);
    if (this._endTime > t) this._endTime = t;
    return ((t - this._endTime) >>> 0) >= 300;
  }
  show() {
    if (!this._n) return;
    if (!this._begun) {
      this._hint('The LED strip never got data because strip.begin() was not called. Add strip.begin(); to setup().');
      return;
    }
    const since = (micros(this._ctx) - this._endTime) >>> 0;
    if (since < 300) advance(this._ctx, 300 - since); // latch time: the strip needs a 300 µs low gap
    advance(this._ctx, this._pixels.length * 8 * (this._khz400 ? 2.5 : 1.25)); // interrupts are off while sending
    this._hal.protocol('ws2812', { din: this._pin }, Uint8Array.from(this._pixels));
    this._endTime = micros(this._ctx);
  }
  _store(n, r, g, b, w) {
    n &= 0xffff;
    if (n >= this._n) return;
    const br = this._brightness;
    const sc = x => (br ? ((x & 0xff) * br) >> 8 : x & 0xff);
    const p = n * this._bpp();
    if (this._bpp() === 4) this._pixels[p + this._wOff] = sc(w ?? 0);
    this._pixels[p + this._rOff] = sc(r);
    this._pixels[p + this._gOff] = sc(g);
    this._pixels[p + this._bOff] = sc(b);
  }
  setPixelColor(n, ...c) {
    if (c.length === 1) { const v = c[0] >>> 0; this._store(n, v >> 16, v >> 8, v, v >>> 24); }
    else this._store(n, c[0], c[1], c[2], c[3]);
  }
  fill(c = 0, first = 0, count = 0) {
    first &= 0xffff;
    if (first >= this._n) return;
    const end = count === 0 ? this._n : Math.min(first + (count & 0xffff), this._n);
    for (let i = first; i < end; i++) this.setPixelColor(i, c);
  }
  clear() { this._pixels.fill(0); }
  setBrightness(b) {
    const nb = (b + 1) & 0xff;
    if (nb === this._brightness) return;
    const old = (this._brightness - 1) & 0xff;
    // rescale the stored data (lossy, exactly like the library)
    const scale = old === 0 ? 0 : (b & 0xff) === 255 ? Math.trunc(65535 / old) : Math.trunc(((nb << 8) - 1) / old) & 0xffff;
    for (let i = 0; i < this._pixels.length; i++) this._pixels[i] = (this._pixels[i] * scale) >> 8;
    this._brightness = nb;
  }
  getBrightness() { return (this._brightness - 1) & 0xff; }
  getPixelColor(n) {
    n &= 0xffff;
    if (n >= this._n) return 0;
    const p = n * this._bpp(), px = this._pixels, br = this._brightness;
    const un = x => (br ? Math.trunc((x << 8) / br) : x);
    const rgb = (un(px[p + this._rOff]) << 16) | (un(px[p + this._gOff]) << 8) | un(px[p + this._bOff]);
    return (this._bpp() === 4 ? (un(px[p + this._wOff]) << 24) | rgb : rgb) >>> 0;
  }
  getPixels() { return this._pixels; }
  numPixels() { return this._n; }
  getPin() { return this._pin; }
  Color(r, g, b, w) { return neoColor(r, g, b, w); }
  ColorHSV(h, s = 255, v = 255) { return colorHSV(h, s, v); }
  gamma8(x) { return gamma8(x); }
  gamma32(c) { return gamma32(c); }
  sine8(x) { return sineTable8(x); }
  rainbow(firstHue = 0, reps = 1, saturation = 255, brightness = 255, gammify = true) {
    for (let i = 0; i < this._n; i++) {
      const hue = (firstHue + Math.trunc((i * reps * 65536) / this._n)) & 0xffff;
      const c = colorHSV(hue, saturation, brightness);
      this.setPixelColor(i, gammify ? gamma32(c) : c);
    }
  }
}

// ---------- FastLED ----------
// lib8tion maths (FASTLED_SCALE8_FIXED = 1)
const scale8 = (i, s) => ((i & 0xff) * (1 + (s & 0xff))) >> 8;
const scale8Video = (i, s) => (((i & 0xff) * (s & 0xff)) >> 8) + ((i & 0xff) && (s & 0xff) ? 1 : 0);
const qadd8 = (a, b) => Math.min(255, (a & 0xff) + (b & 0xff));
const qsub8 = (a, b) => Math.max(0, (a & 0xff) - (b & 0xff));
const blend8 = (a, b, amt) => u16(((a & 0xff) << 8 | (b & 0xff)) - (a & 0xff) * amt + (b & 0xff) * amt) >> 8;
const SIN8 = [0, 49, 49, 41, 90, 27, 117, 10];
/** FastLED's piecewise-linear sine: 0–255 in, 0–255 out (128 = zero). */
function sin8(theta) {
  theta &= 0xff;
  let offset = theta & 0x40 ? 255 - theta : theta;
  offset &= 0x3f;
  let sec = offset & 0x0f;
  if (theta & 0x40) sec++;
  const s2 = (offset >> 4) * 2;
  let y = ((SIN8[s2 + 1] * sec) >> 4) + SIN8[s2];
  y = (y << 24) >> 24; // int8
  if (theta & 0x80) y = -y;
  return (y + 128) & 0xff;
}

class CRGB {
  constructor(_ctx, a, g, b) {
    if (g === undefined) {
      const c = toRGB(a ?? 0);
      this.r = c.r; this.g = c.g; this.b = c.b;
    } else { this.r = a & 0xff; this.g = g & 0xff; this.b = b & 0xff; }
  }
  get red() { return this.r; } set red(v) { this.r = v & 0xff; }
  get green() { return this.g; } set green(v) { this.g = v & 0xff; }
  get blue() { return this.b; } set blue(v) { this.b = v & 0xff; }
  setRGB(r, g, b) { this.r = r & 0xff; this.g = g & 0xff; this.b = b & 0xff; return this; }
  setHSV(h, s, v) { Object.assign(this, rainbow(h, s, v)); return this; }
  setHue(h) { Object.assign(this, rainbow(h, 255, 255)); return this; }
  setColorCode(c) { Object.assign(this, toRGB(c >>> 0)); return this; }
  nscale8(s) { this.r = scale8(this.r, s); this.g = scale8(this.g, s); this.b = scale8(this.b, s); return this; }
  nscale8_video(s) { this.r = scale8Video(this.r, s); this.g = scale8Video(this.g, s); this.b = scale8Video(this.b, s); return this; }
  fadeToBlackBy(n) { return this.nscale8(255 - (n & 0xff)); }
  fadeLightBy(n) { return this.nscale8_video(255 - (n & 0xff)); }
  maximizeBrightness(limit = 255) {
    const max = Math.max(this.r, this.g, this.b);
    if (max) { const f = Math.trunc((limit * 256) / max); this.r = (this.r * f) >> 8; this.g = (this.g * f) >> 8; this.b = (this.b * f) >> 8; }
    return this;
  }
  getLuma() { return scale8(this.r, 54) + scale8(this.g, 183) + scale8(this.b, 18); }
  getAverageLight() { return scale8(this.r, 85) + scale8(this.g, 85) + scale8(this.b, 85); }
}
class CHSV {
  constructor(_ctx, h = 0, s = 0, v = 0) { this.h = h & 0xff; this.s = s & 0xff; this.v = v & 0xff; }
  get hue() { return this.h; } set hue(x) { this.h = x & 0xff; }
  get sat() { return this.s; } set sat(x) { this.s = x & 0xff; }
  get val() { return this.v; } set val(x) { this.v = x & 0xff; }
  setHSV(h, s, v) { this.h = h & 0xff; this.s = s & 0xff; this.v = v & 0xff; return this; }
}
const isHSV = x => x instanceof CHSV || (x && typeof x === 'object' && 'h' in x && 's' in x && 'v' in x && !('r' in x));
/** Any colour value from the sketch → { r, g, b }. */
function toRGB(x) {
  x = deref(x);
  if (typeof x === 'number') return { r: (x >>> 16) & 0xff, g: (x >>> 8) & 0xff, b: x & 0xff };
  if (isHSV(x)) return rainbow(x.h, x.s, x.v);
  if (x && typeof x === 'object') return { r: x.r & 0xff, g: x.g & 0xff, b: x.b & 0xff };
  return { r: 0, g: 0, b: 0 };
}
/** hsv2rgb_rainbow: FastLED's default HSV conversion (yellow boosted, Y1 = 1, G2 = 0). */
function rainbow(hue, sat, val) {
  hue &= 0xff; sat &= 0xff; val &= 0xff;
  const offset8 = (hue & 0x1f) << 3;
  const third = scale8(offset8, 85), twoThirds = scale8(offset8, 170);
  let r, g, b;
  switch (hue >> 5) {
    case 0: r = 255 - third; g = third; b = 0; break;
    case 1: r = 171; g = 85 + third; b = 0; break;
    case 2: r = 171 - twoThirds; g = 170 + third; b = 0; break;
    case 3: r = 0; g = 255 - third; b = third; break;
    case 4: r = 0; g = 171 - twoThirds; b = 85 + twoThirds; break;
    case 5: r = third; g = 0; b = 255 - third; break;
    case 6: r = 85 + third; g = 0; b = 171 - third; break;
    default: r = 170 + third; g = 0; b = 85 - third;
  }
  if (sat !== 255) {
    if (sat === 0) { r = g = b = 255; }
    else {
      let desat = 255 - sat;
      desat = scale8Video(desat, desat);
      const satscale = 255 - desat;
      r = (scale8(r, satscale) + desat) & 0xff;
      g = (scale8(g, satscale) + desat) & 0xff;
      b = (scale8(b, satscale) + desat) & 0xff;
    }
  }
  if (val !== 255) {
    const v = scale8Video(val, val);
    if (v === 0) { r = g = b = 0; }
    else { r = scale8(r, v); g = scale8(g, v); b = scale8(b, v); }
  }
  return { r, g, b };
}
/** hsv2rgb_spectrum: plain three-section conversion. */
function spectrum(hue, sat, val) {
  const h = scale8(hue, 191);
  const value = val & 0xff, floor = Math.trunc((value * (255 - (sat & 0xff))) / 256), amp = value - floor;
  const section = Math.trunc(h / 64), offset = h % 64;
  const up = Math.trunc((offset * amp) / 64) + floor, down = Math.trunc(((63 - offset) * amp) / 64) + floor;
  if (section === 1) return { r: floor, g: down, b: up };
  if (section === 2) return { r: up, g: floor, b: down };
  return { r: down, g: up, b: floor };
}
/** Write a colour into element i of a CRGB array, keeping CRGB objects in place. */
function setLed(leds, i, rgb) {
  const cur = at(leds, i);
  if (cur instanceof CRGB || (cur && typeof cur === 'object' && 'r' in cur)) { cur.r = rgb.r; cur.g = rgb.g; cur.b = rgb.b; }
  else put(leds, i, new CRGB(null, rgb.r, rgb.g, rgb.b));
}

// Colour orders are octal digit triplets: which channel (0 r, 1 g, 2 b) goes out first, second, third.
const ORDERS = { RGB: 0o012, RBG: 0o021, GRB: 0o102, GBR: 0o120, BRG: 0o201, BGR: 0o210 };
const CLOCKLESS = ['WS2812B', 'WS2812', 'WS2811', 'WS2811_400', 'WS2813', 'WS2815', 'SK6812', 'NEOPIXEL', 'TM1809', 'TM1804', 'TM1803', 'UCS1903', 'GS1903', 'PL9823'];
const CLOCKED = ['APA102', 'SK9822', 'WS2801', 'LPD8806', 'P9813', 'DOTSTAR'];

class CLEDController {
  constructor(_ctx, pin = -1, order = ORDERS.RGB, leds = [], n = 0, offset = 0) {
    this._pin = pin; this._order = order; this._leds = leds; this._n = n; this._offset = offset;
    this._correction = 0xffffff; this._temperature = 0xffffff; this._dither = 1;
  }
  setCorrection(c) { this._correction = c; return this; }
  setTemperature(t) { this._temperature = t; return this; }
  setDither(d) { this._dither = d; return this; }
  size() { return this._n; }
  leds() { return this._leds; }
  _rgbAt(i) { return toRGB(at(this._leds, this._offset + i)); }
  /** Wire bytes for one frame at the given global brightness. */
  _frame(scale, colorOverride) {
    const cc = toRGB(this._correction), ct = toRGB(this._temperature);
    const adj = ['r', 'g', 'b'].map(k => (scale > 0 && cc[k] > 0 && ct[k] > 0 ? Math.trunc(((cc[k] + 1) * (ct[k] + 1) * scale) / 0x10000) & 0xff : 0));
    const seq = [(this._order >> 6) & 3, (this._order >> 3) & 3, this._order & 3];
    const bytes = new Uint8Array(this._n * 3);
    for (let i = 0; i < this._n; i++) {
      const c = colorOverride || this._rgbAt(i);
      const ch = [scale8(c.r, adj[0]), scale8(c.g, adj[1]), scale8(c.b, adj[2])];
      for (let k = 0; k < 3; k++) bytes[i * 3 + k] = ch[seq[k]];
    }
    return bytes;
  }
}

class CFastLED extends Lib {
  constructor(ctx) {
    super(ctx);
    this._ctrls = [];
    this._scale = 255;
    this._powerMW = 0;
    this._minMicros = 0;
    this._lastShow = 0;
  }
  addLeds(tpl, leds, nOrOffset, nIfOffset = 0) {
    const t = (Array.isArray(tpl) ? tpl : [tpl]).map(v => (typeof v === 'string' && v in ORDERS ? ORDERS[v] : v));
    const chipset = String(t[0]);
    const offset = nIfOffset > 0 ? nOrOffset : 0, n = nIfOffset > 0 ? nIfOffset : nOrOffset;
    let pin = -1, order = ORDERS.RGB;
    if (CLOCKED.includes(chipset)) {
      this._hint(`${chipset} LEDs use a clock wire (SPI-style), which is not simulated here. Use WS2812B / NEOPIXEL strips.`);
    } else {
      if (!CLOCKLESS.includes(chipset)) this._hint(`Unknown LED chipset "${chipset}": treating it like a WS2812B.`, 'info');
      pin = Number(t[1]);
      order = chipset === 'NEOPIXEL' ? ORDERS.GRB : t[2] !== undefined ? Number(t[2]) : ORDERS.RGB;
      this._hal.pinMode(pin, OUTPUT);
    }
    const c = new CLEDController(this._ctx, pin, order, deref(leds), Math.max(0, n | 0), offset | 0);
    this._ctrls.push(c);
    this._minMicros = Math.max(this._minMicros, 2500); // clockless chipsets refresh at most 400 times a second
    return c;
  }
  _send(scale, color) {
    const wait = this._minMicros - ((micros(this._ctx) - this._lastShow) >>> 0);
    if (this._lastShow && wait > 0) advance(this._ctx, wait);
    this._lastShow = micros(this._ctx);
    if (this._powerMW && !color) scale = this._limit(scale);
    for (const c of this._ctrls) {
      if (c._pin < 0) continue;
      const bytes = c._frame(scale, color);
      advance(this._ctx, c._n * 30);
      this._hal.protocol('ws2812', { din: c._pin }, bytes);
    }
  }
  /** FastLED's power model: 16/11/15 mA per channel at full, 1 mA per dark LED, 25 mA for the board, at 5 V. */
  _limit(target) {
    let total = 125;
    for (const c of this._ctrls) {
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < c._n; i++) { const x = c._rgbAt(i); r += x.r; g += x.g; b += x.b; }
      total += ((r * 80) >> 8) + ((g * 55) >> 8) + ((b * 75) >> 8) + 5 * c._n;
    }
    const requested = Math.trunc((total * target) / 256);
    return requested > this._powerMW ? Math.trunc((target * this._powerMW) / requested) : target;
  }
  show(scale) { this._send(scale === undefined ? this._scale : scale & 0xff); }
  showColor(color, scale) { this._send(scale === undefined ? this._scale : scale & 0xff, toRGB(color)); }
  clear(writeData = false) {
    if (writeData) this.showColor(0, 0);
    this.clearData();
  }
  clearData() { for (const c of this._ctrls) for (let i = 0; i < c._n; i++) setLed(c._leds, c._offset + i, { r: 0, g: 0, b: 0 }); }
  setBrightness(b) { this._scale = b & 0xff; }
  getBrightness() { return this._scale; }
  setMaxPowerInVoltsAndMilliamps(volts, mA) { this._powerMW = volts * mA; }
  setMaxPowerInMilliWatts(mW) { this._powerMW = mW; }
  setCorrection(c) { this._ctrls.forEach(x => x.setCorrection(c)); }
  setTemperature(t) { this._ctrls.forEach(x => x.setTemperature(t)); }
  setDither(d) { this._ctrls.forEach(x => x.setDither(d)); }
  setMaxRefreshRate(hz, constrain = false) {
    const us = hz > 0 ? Math.trunc(1e6 / hz) : 0;
    this._minMicros = constrain ? Math.max(this._minMicros, us) : us;
  }
  *delay(ms) {
    const start = millis(this._ctx);
    do {
      yield* sleep(this._ctx, 1000);
      this.show();
    } while (((millis(this._ctx) - start) >>> 0) < ms);
  }
  count() { return this._ctrls.length; }
  size() { return this._ctrls[0] ? this._ctrls[0]._n : 0; }
  leds() { return this._ctrls[0] ? this._ctrls[0]._leds : null; }
}

// EVERY_N_MILLISECONDS(N) { … } is FastLED's `static CEveryNMillis PERn(N); if (PERn)`: true once every N ms (the
// first time N ms after it was created), from millis()
class CEveryNTime extends Lib {
  constructor(ctx, period = 1, unitMs = 1) {
    super(ctx);
    this._unit = unitMs;
    this._period = period >>> 0;
    this._prev = this.getTime();
  }
  getTime() { return Math.trunc(millis(this._ctx) / this._unit) >>> 0; }
  getPeriod() { return this._period; }
  setPeriod(p) { this._period = p >>> 0; }
  getElapsed() { return (this.getTime() - this._prev) >>> 0; }
  getRemaining() { return (this._period - this.getElapsed()) >>> 0; }
  getLastTriggerTime() { return this._prev; }
  ready() {
    const ok = this.getElapsed() >= this._period;
    if (ok) this.reset();
    return ok;
  }
  reset() { this._prev = this.getTime(); }
  trigger() { this._prev = (this.getTime() - this._period) >>> 0; }
  'operator bool'() { return this.ready(); }
}
class CEveryNMillis extends CEveryNTime { constructor(ctx, n) { super(ctx, n, 1); } }
class CEveryNSeconds extends CEveryNTime { constructor(ctx, n) { super(ctx, n, 1000); } }
class CEveryNMinutes extends CEveryNTime { constructor(ctx, n) { super(ctx, n, 60000); } }
const EVERY_METHODS = {
  ready: 'bool', reset: 'void', trigger: 'void', setPeriod: 'void', getPeriod: 'uint32_t', getElapsed: 'uint32_t',
  getRemaining: 'uint32_t', getTime: 'uint32_t', getLastTriggerTime: 'uint32_t', 'operator bool': 'bool',
};
const every = cls => ({ params: ['N'], body: `FL_EVERY_I(${cls}, FL_CAT(PER, __COUNTER__), N)` });

// beat generators run on millis()
const beat88 = (ctx, bpm88, timebase = 0) => (Math.imul((millis(ctx) - timebase) >>> 0, Math.imul(bpm88 & 0xffff, 280)) >>> 16) & 0xffff;
const beat16 = (ctx, bpm, timebase = 0) => beat88(ctx, bpm < 256 ? bpm << 8 : bpm, timebase);
const beat8 = (ctx, bpm, timebase = 0) => beat16(ctx, bpm, timebase) >> 8;

// FastLED's own 16-bit pseudo random generator (seed 1337), one per program run
const rng = ctx => perRun(ctx, 'fastledRand', () => ({ seed: 1337 }));
const random16 = ctx => { const s = rng(ctx); s.seed = u16(Math.imul(s.seed, 2053) + 13849); return s.seed; };
const random8 = ctx => { const s = random16(ctx); return u8((s & 0xff) + (s >> 8)); };

const HTML_COLORS = {
  AliceBlue: 0xf0f8ff, Amethyst: 0x9966cc, AntiqueWhite: 0xfaebd7, Aqua: 0x00ffff, Aquamarine: 0x7fffd4, Azure: 0xf0ffff,
  Beige: 0xf5f5dc, Bisque: 0xffe4c4, Black: 0x000000, BlanchedAlmond: 0xffebcd, Blue: 0x0000ff, BlueViolet: 0x8a2be2,
  Brown: 0xa52a2a, BurlyWood: 0xdeb887, CadetBlue: 0x5f9ea0, Chartreuse: 0x7fff00, Chocolate: 0xd2691e, Coral: 0xff7f50,
  CornflowerBlue: 0x6495ed, Cornsilk: 0xfff8dc, Crimson: 0xdc143c, Cyan: 0x00ffff, DarkBlue: 0x00008b, DarkCyan: 0x008b8b,
  DarkGoldenrod: 0xb8860b, DarkGray: 0xa9a9a9, DarkGrey: 0xa9a9a9, DarkGreen: 0x006400, DarkKhaki: 0xbdb76b,
  DarkMagenta: 0x8b008b, DarkOliveGreen: 0x556b2f, DarkOrange: 0xff8c00, DarkOrchid: 0x9932cc, DarkRed: 0x8b0000,
  DarkSalmon: 0xe9967a, DarkSeaGreen: 0x8fbc8f, DarkSlateBlue: 0x483d8b, DarkSlateGray: 0x2f4f4f, DarkTurquoise: 0x00ced1,
  DarkViolet: 0x9400d3, DeepPink: 0xff1493, DeepSkyBlue: 0x00bfff, DimGray: 0x696969, DodgerBlue: 0x1e90ff,
  FairyLight: 0xffe42d, FairyLightNCC: 0xff9d2a, FireBrick: 0xb22222, ForestGreen: 0x228b22, Fuchsia: 0xff00ff,
  Gainsboro: 0xdcdcdc, Gold: 0xffd700, Goldenrod: 0xdaa520, Gray: 0x808080, Grey: 0x808080, Green: 0x008000,
  GreenYellow: 0xadff2f, HotPink: 0xff69b4, IndianRed: 0xcd5c5c, Indigo: 0x4b0082, Ivory: 0xfffff0, Khaki: 0xf0e68c,
  Lavender: 0xe6e6fa, LawnGreen: 0x7cfc00, LemonChiffon: 0xfffacd, LightBlue: 0xadd8e6, LightCoral: 0xf08080,
  LightCyan: 0xe0ffff, LightGreen: 0x90ee90, LightGrey: 0xd3d3d3, LightPink: 0xffb6c1, LightSalmon: 0xffa07a,
  LightSeaGreen: 0x20b2aa, LightSkyBlue: 0x87cefa, LightYellow: 0xffffe0, Lime: 0x00ff00, LimeGreen: 0x32cd32,
  Linen: 0xfaf0e6, Magenta: 0xff00ff, Maroon: 0x800000, MediumBlue: 0x0000cd, MediumPurple: 0x9370db,
  MediumSeaGreen: 0x3cb371, MediumVioletRed: 0xc71585, MidnightBlue: 0x191970, MintCream: 0xf5fffa, Navy: 0x000080,
  OldLace: 0xfdf5e6, Olive: 0x808000, OliveDrab: 0x6b8e23, Orange: 0xffa500, OrangeRed: 0xff4500, Orchid: 0xda70d6,
  PaleGreen: 0x98fb98, PaleTurquoise: 0xafeeee, PeachPuff: 0xffdab9, Peru: 0xcd853f, Pink: 0xffc0cb, Plaid: 0xcc5533,
  Plum: 0xdda0dd, PowderBlue: 0xb0e0e6, Purple: 0x800080, Red: 0xff0000, RosyBrown: 0xbc8f8f, RoyalBlue: 0x4169e1,
  SaddleBrown: 0x8b4513, Salmon: 0xfa8072, SandyBrown: 0xf4a460, SeaGreen: 0x2e8b57, Sienna: 0xa0522d, Silver: 0xc0c0c0,
  SkyBlue: 0x87ceeb, SlateBlue: 0x6a5acd, SlateGray: 0x708090, Snow: 0xfffafa, SpringGreen: 0x00ff7f, SteelBlue: 0x4682b4,
  Tan: 0xd2b48c, Teal: 0x008080, Thistle: 0xd8bfd8, Tomato: 0xff6347, Turquoise: 0x40e0d0, Violet: 0xee82ee,
  Wheat: 0xf5deb3, White: 0xffffff, WhiteSmoke: 0xf5f5f5, Yellow: 0xffff00, YellowGreen: 0x9acd32,
};

const FASTLED_FUNCTIONS = {
  fill_solid: fn('void', (ctx, leds, n, color) => { const c = toRGB(color); for (let i = 0; i < n; i++) setLed(leds, i, c); }),
  fill_rainbow: fn('void', (ctx, leds, n, initialHue, deltaHue = 5) => {
    let h = initialHue & 0xff;
    for (let i = 0; i < n; i++) { setLed(leds, i, rainbow(h, 240, 255)); h = (h + deltaHue) & 0xff; }
  }),
  fill_gradient_RGB: fn('void', (ctx, leds, ...a) => {
    // (leds, startpos, startcolor, endpos, endcolor) or (leds, numLeds, c1, c2)
    let [sp, sc, ep, ec] = a.length >= 4 ? a : [0, a[1], a[0] - 1, a[2]];
    sc = toRGB(sc); ec = toRGB(ec);
    if (ep < sp) { [sp, ep] = [ep, sp]; [sc, ec] = [ec, sc]; }
    const div = ep - sp || 1;
    const d = k => i16(Math.trunc(i16((ec[k] - sc[k]) << 7) / div) * 2);
    const dr = d('r'), dg = d('g'), db = d('b');
    let r = sc.r << 8, g = sc.g << 8, b = sc.b << 8;
    for (let i = sp; i <= ep; i++) {
      setLed(leds, i, { r: r >> 8, g: g >> 8, b: b >> 8 });
      r = u16(r + dr); g = u16(g + dg); b = u16(b + db);
    }
  }),
  fadeToBlackBy: fn('void', (ctx, leds, n, by) => { for (let i = 0; i < n; i++) { const c = toRGB(at(leds, i)); const s = 255 - (by & 0xff); setLed(leds, i, { r: scale8(c.r, s), g: scale8(c.g, s), b: scale8(c.b, s) }); } }),
  fadeLightBy: fn('void', (ctx, leds, n, by) => { for (let i = 0; i < n; i++) { const c = toRGB(at(leds, i)); const s = 255 - (by & 0xff); setLed(leds, i, { r: scale8Video(c.r, s), g: scale8Video(c.g, s), b: scale8Video(c.b, s) }); } }),
  nscale8: fn('void', (ctx, leds, n, s) => { for (let i = 0; i < n; i++) { const c = toRGB(at(leds, i)); setLed(leds, i, { r: scale8(c.r, s), g: scale8(c.g, s), b: scale8(c.b, s) }); } }),
  blend: fn('CRGB', (ctx, a, b, amount) => {
    const x = toRGB(a), y = toRGB(b), t = amount & 0xff;
    if (t === 0) return new CRGB(null, x.r, x.g, x.b);
    if (t === 255) return new CRGB(null, y.r, y.g, y.b);
    return new CRGB(null, blend8(x.r, y.r, t), blend8(x.g, y.g, t), blend8(x.b, y.b, t));
  }),
  hsv2rgb_rainbow: fn('void', (ctx, hsv, rgb) => { const h = deref(hsv); Object.assign(deref(rgb), rainbow(h.h, h.s, h.v)); }),
  hsv2rgb_spectrum: fn('void', (ctx, hsv, rgb) => { const h = deref(hsv); Object.assign(deref(rgb), spectrum(h.h, h.s, h.v)); }),
  scale8: fn('uint8_t', (ctx, i, s) => scale8(i, s)),
  scale8_video: fn('uint8_t', (ctx, i, s) => scale8Video(i, s)),
  qadd8: fn('uint8_t', (ctx, a, b) => qadd8(a, b)),
  qsub8: fn('uint8_t', (ctx, a, b) => qsub8(a, b)),
  blend8: fn('uint8_t', (ctx, a, b, t) => blend8(a, b, t)),
  sin8: fn('uint8_t', (ctx, t) => sin8(t)),
  cos8: fn('uint8_t', (ctx, t) => sin8((t + 64) & 0xff)),
  beat8: fn('uint8_t', (ctx, bpm, tb = 0) => beat8(ctx, bpm, tb)),
  beat16: fn('uint16_t', (ctx, bpm, tb = 0) => beat16(ctx, bpm, tb)),
  beatsin8: fn('uint8_t', (ctx, bpm, lo = 0, hi = 255, tb = 0, phase = 0) => u8(lo + scale8(sin8(beat8(ctx, bpm, tb) + phase), u8(hi - lo)))),
  random8: fn('uint8_t', (ctx, a, b) => {
    if (a === undefined) return random8(ctx);
    if (b === undefined) return (random8(ctx) * (a & 0xff)) >> 8;
    return u8(((random8(ctx) * u8(b - a)) >> 8) + a);
  }),
  random16: fn('uint16_t', (ctx, a, b) => {
    if (a === undefined) return random16(ctx);
    if (b === undefined) return Math.trunc((random16(ctx) * (a & 0xffff)) / 65536);
    return u16(Math.trunc((random16(ctx) * u16(b - a)) / 65536) + a);
  }),
  random16_add_entropy: fn('void', (ctx, e) => { const s = rng(ctx); s.seed = u16(s.seed + e); }),
  random16_set_seed: fn('void', (ctx, seed) => { rng(ctx).seed = u16(seed); }),
};

export const LED_LIBS = {
  'Adafruit_NeoPixel.h': {
    classes: {
      Adafruit_NeoPixel: def(Adafruit_NeoPixel, {
        begin: 'void', show: 'void', canShow: 'bool', setPin: 'void', setPixelColor: 'void', fill: 'void', clear: 'void',
        setBrightness: 'void', getBrightness: 'uint8_t', getPixelColor: 'uint32_t', getPixels: 'uint8_t*', numPixels: 'uint16_t',
        getPin: 'int16_t', updateLength: 'void', updateType: 'void', Color: 'uint32_t', ColorHSV: 'uint32_t', gamma8: 'uint8_t',
        gamma32: 'uint32_t', sine8: 'uint8_t', rainbow: 'void',
      }, {
        statics: {
          Color: fn('uint32_t', (ctx, r, g, b, w) => neoColor(r, g, b, w)),
          ColorHSV: fn('uint32_t', (ctx, h, s = 255, v = 255) => colorHSV(h, s, v)),
          gamma8: fn('uint8_t', (ctx, x) => gamma8(x)),
          gamma32: fn('uint32_t', (ctx, c) => gamma32(c)),
          sine8: fn('uint8_t', (ctx, x) => sineTable8(x)),
        },
      }),
    },
    constants: NEO,
    doc: 'WS2812B / NeoPixel LEDs: Adafruit_NeoPixel strip(8, 6, NEO_GRB + NEO_KHZ800); strip.begin(); setPixelColor(); show().',
  },
  'FastLED.h': {
    classes: {
      CRGB: def(CRGB, {
        setRGB: 'CRGB&', setHSV: 'CRGB&', setHue: 'CRGB&', setColorCode: 'CRGB&', nscale8: 'CRGB&', nscale8_video: 'CRGB&',
        fadeToBlackBy: 'CRGB&', fadeLightBy: 'CRGB&', maximizeBrightness: 'CRGB&', getLuma: 'uint8_t', getAverageLight: 'uint8_t',
      }, { fields: { r: 'uint8_t', g: 'uint8_t', b: 'uint8_t', red: 'uint8_t', green: 'uint8_t', blue: 'uint8_t' }, statics: HTML_COLORS }),
      CHSV: def(CHSV, { setHSV: 'CHSV&' }, { fields: { h: 'uint8_t', s: 'uint8_t', v: 'uint8_t', hue: 'uint8_t', sat: 'uint8_t', val: 'uint8_t' } }),
      CLEDController: def(CLEDController, { setCorrection: 'CLEDController&', setTemperature: 'CLEDController&', setDither: 'CLEDController&', size: 'int', leds: 'CRGB*' }),
      CEveryNMillis: def(CEveryNMillis, EVERY_METHODS),
      CEveryNSeconds: def(CEveryNSeconds, EVERY_METHODS),
      CEveryNMinutes: def(CEveryNMinutes, EVERY_METHODS),
      CFastLED: def(CFastLED, {
        addLeds: 'CLEDController&', show: 'void', showColor: 'void', clear: 'void', clearData: 'void', setBrightness: 'void',
        getBrightness: 'uint8_t', setMaxPowerInVoltsAndMilliamps: 'void', setMaxPowerInMilliWatts: 'void', setCorrection: 'void',
        setTemperature: 'void', setDither: 'void', setMaxRefreshRate: 'void', delay: 'void', count: 'int', size: 'int', leds: 'CRGB*',
      }),
    },
    globals: { FastLED: { cls: 'CFastLED', create: ctx => perRun(ctx, 'FastLED', () => new CFastLED(ctx)) } },
    functions: FASTLED_FUNCTIONS,
    constants: {
      ...Object.fromEntries([...CLOCKLESS, ...CLOCKED].map(c => [c, c])), ...ORDERS,
      TypicalLEDStrip: 0xffb0f0, TypicalSMD5050: 0xffb0f0, Typical8mmPixel: 0xffe08c, TypicalPixelString: 0xffe08c, UncorrectedColor: 0xffffff,
      Candle: 0xff9329, Tungsten40W: 0xffc58f, Tungsten100W: 0xffd6aa, Halogen: 0xfff1e0, CarbonArc: 0xfffafa, HighNoonSun: 0xfffffb,
      DirectSunlight: 0xffffff, OvercastSky: 0xc9e2ff, ClearBlueSky: 0x409cff, UncorrectedTemperature: 0xffffff,
      HUE_RED: 0, HUE_ORANGE: 32, HUE_YELLOW: 64, HUE_GREEN: 96, HUE_AQUA: 128, HUE_BLUE: 160, HUE_PURPLE: 192, HUE_PINK: 224,
      DISABLE_DITHER: 0, BINARY_DITHER: 1,
    },
    macros: {
      FL_CAT: { params: ['a', 'b'], body: 'FL_CAT2(a, b)' },
      FL_CAT2: { params: ['a', 'b'], body: 'a##b' },
      FL_EVERY_I: { params: ['CLS', 'NAME', 'N'], body: 'static CLS NAME(N); if (NAME)' },
      EVERY_N_MILLISECONDS: every('CEveryNMillis'), EVERY_N_MILLIS: every('CEveryNMillis'),
      EVERY_N_SECONDS: every('CEveryNSeconds'), EVERY_N_MINUTES: every('CEveryNMinutes'),
      EVERY_N_MILLISECONDS_I: { params: ['NAME', 'N'], body: 'static CEveryNMillis NAME(N); if (NAME)' },
      EVERY_N_MILLIS_I: { params: ['NAME', 'N'], body: 'static CEveryNMillis NAME(N); if (NAME)' },
      EVERY_N_SECONDS_I: { params: ['NAME', 'N'], body: 'static CEveryNSeconds NAME(N); if (NAME)' },
    },
    doc: 'WS2812B LEDs with FastLED: CRGB leds[8]; FastLED.addLeds<WS2812B, 6, GRB>(leds, 8); leds[0] = CRGB::Red; FastLED.show(); EVERY_N_MILLISECONDS(20) { … }',
  },
};
