// Displays, LEDs and sound: SSD1306 OLED, HD44780 LCDs (I2C backpack and parallel), TM1637, MAX7219, WS2812,
// plain and RGB LEDs, laser, buzzers. Framebuffer formats follow CONTRACTS §8 (`dev.display`, bump `version`).
import {
  clamp, fin, fV, fA, fPct, hex, keep, handles, setSw, vd, cur, rail, sink, input, flag, damage, stress,
  powerEdge, supply, loadRow, rng, from3v3, dutyOf,
} from './util.js';
import { HD44780 } from './hd44780.js';

// ---------------------------------------------------------------------------------------------------------------
// SSD1306 128×64 / 128×32 OLED on I2C.
// The common module has a 3.3 V LDO (662K) feeding the controller and 4.7 kΩ I2C pull-ups to that 3.3 V rail.
// Panel wiring: 64-row panels use the "alternative" COM pin layout (0xDA 0x12), 32-row panels the sequential one
// (0xDA 0x02); the wrong setting interleaves rows exactly like the real panel. Upright orientation is SEG remap
// (0xA1) + COM scan remapped (0xC8), as every library sends. `display.data` holds the panel pixels (RAM mapped through
// remap/flip/start line/offset/multiplex); `display.invert` is applied by the view.
const ARGS = { 0x81: 1, 0x8d: 1, 0x20: 1, 0x21: 2, 0x22: 2, 0xa8: 1, 0xd3: 1, 0xda: 1, 0xd5: 1, 0xd9: 1, 0xdb: 1, 0xa3: 2, 0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5 };
const SCROLL_FRAMES = [5, 64, 128, 256, 3, 4, 25, 2];

function oledReset(dev, ctx) {
  const st = dev.state, r = rng(dev, ctx);
  // GDDRAM content is random after power-up (visible as noise if the display is switched on before clearing)
  for (let k = 0; k < 1024; k++) st.ram[k] = (r() * 256) | 0;
  Object.assign(st, {
    mode: 2, colStart: 0, colEnd: 127, pageStart: 0, pageEnd: 7, col: 0, page: 0, contrast: 0x7f, dispOn: false,
    chargePump: false, invert: false, allOn: false, segRemap: false, comRemap: false, mux: 63, offset: 0, startLine: 0,
    comAlt: true, pend: null, args: [], scroll: null, scrollOn: false, dirty: true,
  });
}
function oledCmd(st, b) {
  if (st.pend !== null) {
    st.args.push(b);
    if (st.args.length < ARGS[st.pend]) return;
    const c = st.pend, a = st.args;
    st.pend = null; st.args = [];
    switch (c) {
      case 0x81: st.contrast = a[0]; break;
      case 0x8d: st.chargePump = !!(a[0] & 0x04); break;
      case 0x20: st.mode = a[0] & 3; if (st.mode === 3) st.mode = 2; break;
      case 0x21: st.colStart = a[0] & 127; st.colEnd = a[1] & 127; st.col = st.colStart; break;
      case 0x22: st.pageStart = a[0] & 7; st.pageEnd = a[1] & 7; st.page = st.pageStart; break;
      case 0xa8: if ((a[0] & 63) >= 15) st.mux = a[0] & 63; break;
      case 0xd3: st.offset = a[0] & 63; break;
      case 0xda: st.comAlt = !!(a[0] & 0x10); break;
      case 0x26: case 0x27: st.scroll = { dir: c === 0x26 ? 1 : -1, p0: a[1] & 7, frames: SCROLL_FRAMES[a[2] & 7], p1: a[3] & 7, vert: 0 }; break;
      case 0x29: case 0x2a: st.scroll = { dir: c === 0x29 ? 1 : -1, p0: a[1] & 7, frames: SCROLL_FRAMES[a[2] & 7], p1: a[3] & 7, vert: a[4] & 63 }; break;
      default: break;                                  // 0xD5, 0xD9, 0xDB, 0xA3: timing/voltage settings, no visible effect
    }
    st.dirty = true;
    return;
  }
  if (ARGS[b]) { st.pend = b; st.args = []; return; }
  if (b <= 0x0f) st.col = (st.col & 0xf0) | b;
  else if (b <= 0x1f) st.col = ((b & 7) << 4) | (st.col & 0x0f);
  else if (b >= 0x40 && b <= 0x7f) st.startLine = b & 63;
  else if (b >= 0xb0 && b <= 0xb7) st.page = b & 7;
  else if (b === 0xa0 || b === 0xa1) st.segRemap = b === 0xa1;
  else if (b === 0xc0 || b === 0xc8) st.comRemap = b === 0xc8;
  else if (b === 0xa6 || b === 0xa7) st.invert = b === 0xa7;
  else if (b === 0xa4 || b === 0xa5) st.allOn = b === 0xa5;
  else if (b === 0xae || b === 0xaf) st.dispOn = b === 0xaf;
  else if (b === 0x2e) { st.scrollOn = false; st.scrollT = 0; }
  else if (b === 0x2f) { st.scrollOn = !!st.scroll; st.scrollT = 0; }
  st.dirty = true;
}
function oledData(st, b) {
  st.ram[(st.page & 7) * 128 + (st.col & 127)] = b;
  if (st.mode === 0) {                                  // horizontal: column first, then page
    if (++st.col > st.colEnd) { st.col = st.colStart; if (++st.page > st.pageEnd) st.page = st.pageStart; }
  } else if (st.mode === 1) {                           // vertical: page first, then column
    if (++st.page > st.pageEnd) { st.page = st.pageStart; if (++st.col > st.colEnd) st.col = st.colStart; }
  } else if (++st.col > 127) st.col = st.colStart;      // page mode: column wraps inside the page
  st.dirty = true;
}
function oledRender(dev) {
  const st = dev.state, d = dev.display, h = d.h;
  const wiredAlt = h === 64;
  let lit = 0;
  for (let y = 0; y < h; y++) {
    // which scan row drives this physical row (COM pin configuration vs. how the panel is wired)
    let s = y;
    if (wiredAlt && !st.comAlt) s = y % 2 === 0 ? y / 2 : 32 + (y - 1) / 2;
    else if (!wiredAlt && st.comAlt) s = y < 16 ? 2 * y : -1;
    const dark = s < 0 || s > st.mux;
    const r = dark ? 0 : ((st.comRemap ? s : st.mux - s) + st.startLine + st.offset) & 63;
    const page = r >> 3, bit = r & 7, row = y * 128;
    for (let x = 0; x < 128; x++) {
      const col = st.segRemap ? x : 127 - x;
      const px = dark ? 0 : st.allOn ? 1 : (st.ram[page * 128 + col] >> bit) & 1;
      d.data[row + x] = px;
      lit += px;
    }
  }
  st.lit = (st.invert ? h * 128 - lit : lit) / (h * 128);
  d.contrast = st.contrast; d.invert = st.invert;
  d.on = dev.status.powered && st.dispOn && st.chargePump;
  d.version++;
  st.dirty = false;
}
function oledScroll(st, dt) {
  if (!st.scrollOn || !st.scroll) return;
  st.scrollT = (st.scrollT || 0) + dt * 100;           // ~100 frames per second
  while (st.scrollT >= st.scroll.frames) {
    st.scrollT -= st.scroll.frames;
    for (let p = st.scroll.p0; p <= st.scroll.p1; p++) {
      const row = st.ram.subarray(p * 128, p * 128 + 128), copy = row.slice();
      for (let x = 0; x < 128; x++) row[(x + st.scroll.dir + 128) % 128] = copy[x];
    }
    if (st.scroll.vert) st.startLine = (st.startLine + st.scroll.vert) & 63;
    st.dirty = true;
  }
}

const oled = {
  init(dev, ctx) {
    const h = dev.props.height === 32 ? 32 : 64;
    dev.state.ram = new Uint8Array(1024);
    oledReset(dev, ctx);
    dev.display = { kind: 'mono', w: 128, h, data: new Uint8Array(128 * h), version: 0, on: false, contrast: 0x7f, invert: false, color: dev.props.color || 'white' };
  },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    const v33 = E.node('v33');
    E.REG(vcc, v33, 'GND', { vout: 3.3, imax: 0.15, dropout: 0.25, iq: 1e-4, kind: 'linear' });
    E.R('SDA', v33, 4700); E.R('SCL', v33, 4700);
    const st = dev.state;
    // panel current: ~2 mA logic + charge pump, up to ~20 mA with every pixel lit at full contrast
    E.LOAD(v33, 'GND', sink(() => (dev.display?.on ? 0.002 + 0.02 * (st.lit || 0) * (st.contrast + 30) / 285 : 1e-5), 2));
    keep(dev, E, { sense, v33 });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense);
    st.v33 = fin(S.vd(h.v33, 'GND'));
    const ok = supply(dev, ctx, st.vcc, { min: 3.0, max: 5.5, abs: 6.5, on: 2.6, use: '3.3 V or 5 V' }) && st.v33 > 2.4;
    powerEdge(dev, ok, () => oledReset(dev, ctx));
    if (!ok && dev.display.on) st.dirty = true;
  },
  step(dev, dt) {
    oledScroll(dev.state, dt);
    if (dev.state.dirty) oledRender(dev);
  },
  i2c: {
    addr: dev => dev.props.address ?? 0x3c,
    write(dev, bytes) {
      if (!dev.status.powered) return false;
      const st = dev.state;
      let k = 0;
      while (k < bytes.length) {
        const ctl = bytes[k++], data = !!(ctl & 0x40);
        if (ctl & 0x80) { if (k < bytes.length) { const b = bytes[k++]; data ? oledData(st, b) : oledCmd(st, b); } }
        else { for (; k < bytes.length; k++) data ? oledData(st, bytes[k]) : oledCmd(st, bytes[k]); }
      }
      return true;
    },
    read(dev, n) { return dev.status.powered ? Array(n).fill(dev.state.dispOn ? 0x00 : 0x40) : []; },
  },
  info(dev) {
    const st = dev.state;
    return [['Address', hex(dev.props.address ?? 0x3c)], ['Supply', fV(st.vcc)], ['Current', fA(st.i)],
      ['Display', !dev.status.powered ? 'no power' : !st.chargePump ? 'charge pump off (dark)' : st.dispOn ? 'on' : 'off'],
      ['Mode', ['horizontal', 'vertical', 'page'][st.mode]], ['Contrast', String(st.contrast)]];
  },
  power: dev => loadRow(dev, 'OLED: about 20 mA with every pixel lit'),
};

// ---------------------------------------------------------------------------------------------------------------
// Character LCDs (HD44780). The I2C backpack's PCF8574 drives P0 RS, P1 RW, P2 E, P3 backlight, P4–P7 = D4–D7; the
// LCD latches on the E falling edge. 5 V part: at 3.3 V the backpack still answers on I2C but the text is invisible.
const lcdSize = p => (p.size === '20x4' ? [20, 4] : [16, 2]);
// refresh the 'chars' framebuffer; the version only changes when something visible changed
function lcdDisplay(dev, lcd, extra) {
  const d = dev.display, r = lcd.render();
  Object.assign(d, extra);
  const on = !!(dev.status.powered && r.on && d.contrast > 0.05);
  const sig = `${lcd.version}|${on}|${d.backlight}|${Math.round(d.contrast * 50)}`;
  if (sig === d._sig) return;
  d._sig = sig;
  d.text = r.text; d.cursor = r.cursor; d.cgram = lcd.cgram; d.on = on;
  d.version++;
}

const lcdI2c = {
  init(dev) {
    const [cols, rows] = lcdSize(dev.props);
    dev.state.lcd = new HD44780(cols, rows);
    dev.state.port = 0xff;
    dev.display = { kind: 'chars', cols, rows, text: Array(rows).fill(' '.repeat(cols)), cgram: dev.state.lcd.cgram, cursor: { col: 0, row: 0, on: false, blink: false }, backlight: false, on: false, contrast: 0, version: 0 };
  },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    const st = dev.state;
    E.R('SDA', vcc, 4700); E.R('SCL', vcc, 4700);       // backpack pull-ups go to VCC (5 V)
    // LCD logic ~1.5 mA, backlight LED ~25 mA through the backpack transistor when P3 is high
    E.LOAD(vcc, 'GND', sink(() => 0.0015 + (dev.status.powered && (st.port & 0x08) ? 0.025 : 0), 2.5));
    keep(dev, E, { sense });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense);
    const ok = supply(dev, ctx, st.vcc, { min: 4.5, max: 5.5, abs: 7, on: 2.5, use: '5 V' });
    powerEdge(dev, ok, () => { st.lcd.powerOn(ctx.t || 0); st.port = 0xff; });
    // the contrast trimmer is set for 5 V; below ~4 V the liquid crystal is no longer driven hard enough
    st.contrast = ok ? clamp((st.vcc - 3.4) / 1.2, 0, 1) : 0;
    flag(dev, ctx, 'lcd3v3', ok && st.vcc < 4.2, `The LCD only gets ${fV(st.vcc)}: it answers on I2C but the text is too faint to see.`, 'Power the LCD from 5 V (its I2C lines can still go to a 3.3 V board through a level shifter).', 'VCC');
    lcdDisplay(dev, st.lcd, { contrast: st.contrast, backlight: ok && !!(st.port & 0x08) });
  },
  i2c: {
    addr: dev => dev.props.address ?? 0x27,
    write(dev, bytes, ctx) {
      if (!dev.status.powered) return false;
      const st = dev.state, t0 = ctx?.t || 0;
      bytes.forEach((b, k) => {
        const prev = st.port, t = t0 + 90 * (k + 1);                  // each byte takes ~90 µs on a 100 kHz bus
        st.port = b & 0xff;
        if ((prev & 0x04) && !(b & 0x04)) st.lcd.latch(prev & 1, (prev >> 1) & 1, (prev & 0xf0) | 0x0f, t);
      });
      lcdDisplay(dev, st.lcd, { backlight: !!(st.port & 0x08), contrast: st.contrast ?? 0 });
      return true;
    },
    read(dev, n) { return dev.status.powered ? Array(n).fill(dev.state.port) : []; },
  },
  info(dev) {
    const st = dev.state, lcd = st.lcd;
    return [['Address', hex(dev.props.address ?? 0x27)], ['Supply', fV(st.vcc)], ['Current', fA(st.i)],
      ['Backlight', st.port & 0x08 ? 'on' : 'off'], ['Mode', !lcd.inited ? 'not initialised' : `${lcd.eightBit ? 8 : 4}-bit, ${lcd.twoLine ? 2 : 1}-line`],
      ['Display', lcd.displayOn ? 'on' : 'off']];
  },
  power: dev => loadRow(dev, 'LCD + backlight'),
};

// Parallel HD44780: latched from RS/RW/E/D0–D7 levels via onLogic. The data and control inputs have internal pull-ups
// (unconnected D0–D3 read 1). V0 sets the contrast: VDD − V0 ≈ 4–5 V shows text, V0 at VDD (or floating, which the
// internal bias ladder pulls to VDD) shows nothing.
const LCD_DATA = ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7'];
const lcdParallel = {
  init(dev) {
    lcdI2c.init(dev);
  },
  build(dev, E) {
    const { n: vdd, sense } = rail(E, 'VDD');
    E.R(vdd, 'V0', 10000);                              // internal LCD bias ladder
    E.LOAD(vdd, 'VSS', sink(0.0015, 2.5));
    const bl = E.D('A', 'K', 'led:white');              // backlight LED array (needs a series resistor on A)
    keep(dev, E, { sense, bl });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VDD', 'VSS'); st.i = cur(S, h.sense);
    const ok = supply(dev, ctx, st.vcc, { min: 4.5, max: 5.5, abs: 7, on: 2.7, use: '5 V' }, 'VDD');
    powerEdge(dev, ok, () => st.lcd.powerOn(ctx.t || 0));
    const vlcd = st.vcc - vd(S, 'V0', 'VSS');
    const contrast = ok ? clamp((vlcd - 3.0) / 1.4, 0, 1) : 0;
    st.ibl = cur(S, h.bl);
    flag(dev, ctx, 'v0', ok && contrast < 0.1, 'Contrast pin V0 is too close to VDD, so nothing is visible.', 'Wire V0 to the wiper of a 10 kΩ pot between 5 V and GND (or to GND through ~1 kΩ).', 'V0');
    flag(dev, ctx, 'bl', stress(dev, 'blHot', st.ibl > 0.04, ctx.dt ?? 0.001, 0.5), `Backlight draws ${fA(st.ibl)} — too much without a resistor.`, 'Put a 220 Ω resistor in series with the A (LED+) pin.', 'A');
    if (stress(dev, 'blBurn', st.ibl > 0.1, ctx.dt ?? 0.001, 1)) damage(dev, ctx, 'The backlight LEDs burnt out: they had no current-limiting resistor.', 'Use a 220 Ω resistor on the A pin.', 'A');
    lcdDisplay(dev, st.lcd, { contrast, backlight: st.ibl > 0.002 ? clamp(st.ibl / 0.02, 0.15, 1) : false });
  },
  onLogic(dev, pin, level, tUs, ctx) {
    const st = dev.state;
    if (pin !== 'E') return;
    const prev = st.e;
    st.e = level;
    if (!(prev === 1 && level === 0) || !dev.status.powered) return;
    const lv = p => { const l = ctx.level(dev, p); return l === null || l === undefined ? 1 : l; };
    let bus = 0;
    for (let k = 0; k < 8; k++) bus |= lv(LCD_DATA[k]) << k;
    st.lcd.latch(lv('RS'), lv('RW'), bus, tUs);
    lcdDisplay(dev, st.lcd, {});
  },
  info(dev) {
    const st = dev.state, lcd = st.lcd;
    return [['Supply', fV(st.vcc)], ['Contrast', fPct(dev.display.contrast)], ['Backlight', fA(st.ibl || 0)],
      ['Mode', !lcd.inited ? 'not initialised' : `${lcd.eightBit ? 8 : 4}-bit, ${lcd.twoLine ? 2 : 1}-line`], ['Display', lcd.displayOn ? 'on' : 'off']];
  },
  power: dev => ({ role: 'load', v: dev.state.vcc || 0, i: (dev.state.i || 0) + (dev.state.ibl || 0), note: 'LCD logic + backlight' }),
};

// ---------------------------------------------------------------------------------------------------------------
// TM1637 4-digit display: command bytes of one start…stop frame (data command 0x40/0x44, address 0xC0+n then
// segment bytes, display control 0x80 | on<<3 | brightness). Brightness steps are pulse widths 1/16…14/16.
const TM_DUTY = [1, 2, 4, 10, 11, 12, 13, 14].map(x => x / 16);
const tm1637 = {
  init(dev) {
    dev.state.grid = [0, 0, 0, 0, 0, 0]; dev.state.autoInc = true;
    dev.display = { kind: 'seg', digits: [0, 0, 0, 0], brightness: 0, on: false, version: 0 };
  },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    E.R('CLK', vcc, 10000); E.R('DIO', vcc, 10000);
    const d = () => dev.display;
    E.LOAD(vcc, 'GND', sink(() => {
      if (!d().on) return 0.002;
      const segs = d().digits.reduce((n, x) => n + popcount(x), 0);
      return 0.002 + segs * 0.02 * TM_DUTY[d().brightness] / 4;
    }, 2));
    keep(dev, E, { sense });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense);
    const ok = supply(dev, ctx, st.vcc, { min: 3.0, max: 5.5, abs: 7, on: 2.6, use: '3.3 V or 5 V' });
    powerEdge(dev, ok, () => { st.grid.fill(0); st.on = false; st.bright = 0; tmShow(dev); });
    if (!ok && dev.display.on) tmShow(dev);
  },
  proto(dev, kind, bytes) {
    if (kind !== 'tm1637' || !dev.status.powered || !bytes?.length) return false;
    const st = dev.state, c = bytes[0];
    if ((c & 0xc0) === 0x40) st.autoInc = !(c & 0x04);
    else if ((c & 0xc0) === 0xc0) {
      let a = c & 0x07;
      for (let k = 1; k < bytes.length; k++) { if (a < 6) st.grid[a] = bytes[k] & 0xff; if (st.autoInc) a++; }
    } else if ((c & 0xc0) === 0x80) { st.on = !!(c & 0x08); st.bright = c & 7; }
    tmShow(dev);
    return true;
  },
  info(dev) {
    const d = dev.display;
    return [['Supply', fV(dev.state.vcc)], ['Current', fA(dev.state.i)], ['Display', d.on ? `on, brightness ${d.brightness}/7` : 'off']];
  },
  power: dev => loadRow(dev, '4-digit display'),
};
function tmShow(dev) {
  const st = dev.state, d = dev.display;
  d.digits = st.grid.slice(0, 4); d.brightness = st.bright || 0; d.on = !!(dev.status.powered && st.on);
  d.version++;
}
function popcount(x) { let n = 0; while (x) { n += x & 1; x >>= 1; } return n; }

// ---------------------------------------------------------------------------------------------------------------
// MAX7219 8×8 matrix. One 16-bit word per chained device, the last word reaches the first device (this module).
// Digit register n = row n−1, bit 7 = leftmost column (as LedControl's setLed uses). Code-B decode turns digits into
// 7-segment patterns (on a matrix that shows as odd dots, like the real thing).
const CODE_B = [0x7e, 0x30, 0x6d, 0x79, 0x33, 0x5b, 0x5f, 0x70, 0x7f, 0x7b, 0x01, 0x4f, 0x37, 0x0e, 0x67, 0x00];
const max7219 = {
  init(dev) {
    Object.assign(dev.state, { digits: new Uint8Array(8), decode: 0, intensity: 0, scan: 0, run: false, test: false });
    dev.display = { kind: 'matrix', data: new Uint8Array(64), intensity: 0, on: false, version: 0 };
  },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    // ~40 mA per lit segment (RSET 10 kΩ) while its row is scanned, PWM-dimmed by the intensity register
    E.LOAD(vcc, 'GND', sink(() => {
      const d = dev.display;
      if (!d.on) return 0.00015;
      let lit = 0;
      for (let k = 0; k < 64; k++) lit += d.data[k];
      return 0.008 + lit * 0.04 * (2 * d.intensity + 1) / 32 / (dev.state.test ? 8 : dev.state.scan + 1);
    }, 2.5));
    keep(dev, E, { sense });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense);
    const ok = supply(dev, ctx, st.vcc, { min: 4.0, max: 5.5, abs: 6.5, on: 3.0, use: '5 V' });
    powerEdge(dev, ok, () => { st.digits.fill(0); st.decode = 0; st.intensity = 0; st.scan = 0; st.run = false; st.test = false; maxShow(dev); });
    if (!ok && dev.display.on) maxShow(dev);
  },
  proto(dev, kind, words) {
    if (kind !== 'max7219' || !dev.status.powered || !words?.length) return false;
    const st = dev.state, w = words[words.length - 1], a = (w >> 8) & 0x0f, v = w & 0xff;
    if (a >= 1 && a <= 8) st.digits[a - 1] = v;
    else if (a === 0x09) st.decode = v;
    else if (a === 0x0a) st.intensity = v & 0x0f;
    else if (a === 0x0b) st.scan = v & 7;
    else if (a === 0x0c) st.run = !!(v & 1);
    else if (a === 0x0f) st.test = !!(v & 1);
    maxShow(dev);
    return true;
  },
  info(dev) {
    const st = dev.state;
    return [['Supply', fV(st.vcc)], ['Current', fA(st.i)], ['Mode', st.test ? 'display test' : st.run ? 'running' : 'shutdown'],
      ['Intensity', `${st.intensity}/15`], ['Scan limit', `${st.scan + 1} rows`]];
  },
  power: dev => loadRow(dev, '8×8 matrix: up to ~300 mA all lit'),
};
function maxShow(dev) {
  const st = dev.state, d = dev.display;
  for (let r = 0; r < 8; r++) {
    let v = st.digits[r];
    if (st.decode & (1 << r)) v = CODE_B[v & 0x0f] | (v & 0x80);
    if (r > st.scan && !st.test) v = 0;
    if (st.test) v = 0xff;
    for (let c = 0; c < 8; c++) d.data[r * 8 + c] = (v >> (7 - c)) & 1;
  }
  d.intensity = st.intensity; d.on = !!(dev.status.powered && (st.run || st.test));
  d.version++;
}

// ---------------------------------------------------------------------------------------------------------------
// boards with 3.3 V logic (their outputs are too low for 5 V-powered WS2812 data inputs)

// WS2812B strip. Bytes arrive in the LED's own order (G, R, B) no matter what the library was told, so a wrong
// colour-order setting swaps colours exactly like real LEDs. ~1 mA per LED idle, up to 20 mA per colour channel.
const ws2812 = {
  init(dev) {
    const n = Math.max(1, dev.props.count | 0 || 8);
    dev.display = { kind: 'rgb', n, data: new Uint8Array(n * 3), version: 0, on: false, dim: 1 };
  },
  build(dev, E) {
    const { n: v5, sense } = rail(E, '5V');
    E.LOAD(v5, 'GND', sink(() => {
      const d = dev.display;
      let s = 0;
      if (d.on) for (let k = 0; k < d.data.length; k++) s += d.data[k];
      return 0.001 * d.n + s / 255 * 0.02;
    }, 3));
    keep(dev, E, { sense });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), d = dev.display;
    st.vcc = vd(S, '5V', 'GND'); st.i = cur(S, h.sense);
    const ok = supply(dev, ctx, st.vcc, { min: 3.5, max: 5.5, abs: 6.5, on: 2.8, use: '5 V' }, '5V');
    powerEdge(dev, ok, () => { d.data.fill(0); d.version++; });
    const dim = clamp((st.vcc - 2.8) / 1.4, 0, 1);      // blue/green fade first as the supply sags
    if (d.on !== ok || Math.abs(dim - d.dim) > 0.02) { d.on = ok; d.dim = dim; d.version++; }
    flag(dev, ctx, 'sag', ok && st.i > 0.3 && st.vcc < 4.3, `The LEDs pull the 5 V rail down to ${fV(st.vcc)} (${fA(st.i)}): colours shift and flicker.`, 'Feed the strip from a 5 V supply rated for 60 mA per LED, with a 1000 µF capacitor at the strip.', '5V');
    // data HIGH must reach 0.7 × VDD: 3.3 V logic into a 5 V strip is out of spec (usually works, may flicker)
    const lowDin = ok && st.vcc > 4.6 && from3v3(ctx, dev, 'DIN');
    flag(dev, ctx, 'din3v3', lowDin, 'DIN gets 3.3 V logic but the LEDs run on 5 V and want at least 3.5 V for a HIGH: it may flicker.', 'Add a 74AHCT125 level shifter, or run the first LED from about 4.3 V.', 'DIN', 'info');
  },
  proto(dev, kind, bytes, ctx) {
    if (kind !== 'ws2812' || !dev.status.powered || !bytes) return false;
    const d = dev.display, n = Math.min(d.n, Math.floor(bytes.length / 3));
    for (let k = 0; k < n; k++) {
      d.data[3 * k] = bytes[3 * k + 1]; d.data[3 * k + 1] = bytes[3 * k]; d.data[3 * k + 2] = bytes[3 * k + 2];
    }
    d.version++;
    ctx?.dirty?.();
    return true;
  },
  info(dev) {
    const d = dev.display;
    let s = 0;
    for (let k = 0; k < d.data.length; k++) s += d.data[k];
    return [['LEDs', String(d.n)], ['Supply', fV(dev.state.vcc)], ['Current', fA(dev.state.i)], ['Max current', fA(d.n * 0.061)], ['Brightness', fPct(s / (d.n * 765))]];
  },
  power: dev => ({ ...loadRow(dev, `${dev.display.n} LEDs: up to ${fA(dev.display.n * 0.061)} at full white`) }),
};

// ---------------------------------------------------------------------------------------------------------------
// LED wear. An over-driven LED dies like a fuse that takes its time, the same law as a board pin (boards.js pinWear):
// the die heats with the current (first order, LED_TAU ≈ 20 ms, so a millisecond blip barely warms it) and wears at
// x⁶ − 1 per second at x times its continuous limit, recovering slowly at or below it. The peak current counts too,
// against the pulse limit at 1/10 duty: (duty / 0.1)·(ipk / pulse limit)⁶, so 100 mA pulses are fine at 10 % duty and
// the allowed peak falls slowly as the duty grows. At LED_WEAR_DEAD it fails open.
// 5 mm LED datasheets: 20 mA typical, 30 mA continuous (absolute maximum), 100 mA peak at 1/10 duty. On the bench an
// LED with no resistor on an Uno pin (~87 mA) lasts seconds, a hard short through it (~200 mA) a blink. Calibrated
// for the 5 mm LED: 87 mA lasts about 5 s, 60 mA about 50 s, 45 mA about 5 minutes, 35 mA about half an hour; 200 mA
// dies in under 0.1 s; a 3 ms blip of 300 mA leaves it unharmed. The RGB module's three dies and the KY-008 laser
// diode wear the same way (the laser against its own 40 mA).
export const LED_WEAR_DEAD = 3000;
const LED_TAU = 0.02, LED_MAX = 0.03, LED_PULSE = 0.1;
// Advance one die's heat and wear by dt. i = average current (heating), ipk = current while a PWM pin is HIGH,
// duty = PWM duty (1 for a steady level). Keeps its state in w: heat, wear, overT (over its limits right now, without
// a break: the warning), hotT (all the time over its limits while this wear built up: a blinking LED's ON phases add
// up) and span (how long that took); hotT and span start again once the die has fully recovered (wear back to 0).
// Returns true when it burns out.
export function ledWear(w, i, ipk, duty, dt, iMax = LED_MAX, iPulse = LED_PULSE) {
  w.heat += (i - w.heat) * Math.min(1, dt / LED_TAU);
  const xc = w.heat / iMax, xp = ipk / iPulse;
  const rate = Math.max(xc ** 6, duty * 10 * xp ** 6) - 1;
  w.wear = Math.max(0, w.wear + dt * rate);
  w.overT = rate > 0 ? w.overT + dt : 0;
  if (w.wear > 0) { w.hotT = (w.hotT || 0) + (rate > 0 ? dt : 0); w.span = (w.span || 0) + dt; }
  else { w.hotT = 0; w.span = 0; }
  return w.wear >= LED_WEAR_DEAD;
}
const newWear = () => ({ heat: 0, wear: 0, overT: 0, hotT: 0, span: 0 });
const fS = s => (s < 1 ? `${+s.toFixed(2)} s` : s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} minutes`);
// "<what> burnt out after 5 s at 87 mA", or for a die that was switched on and off (blinking) "<what> burnt out at
// 87 mA after 5 s over its limit in total (spread over 10 s of switching on and off)"
function burntText(what, w, amps) {
  const hot = w.hotT || w.overT, span = w.span || hot;
  return span > hot * 1.25 + 0.5 ? `${what} burnt out at ${fA(amps)} after ${fS(hot)} over its limit in total (spread over ${fS(span)} of switching on and off)`
    : `${what} burnt out after ${fS(hot)} at ${fA(amps)}`;
}

// Plain 5 mm LED. A fuse switch in series opens when the LED burns out.
// PWM: the circuit is solved in the pin's ON phase and marks the elements on the pin's net (and one resistor further)
// with its duty. The diode sits behind the fuse switch, so the duty is read from the fuse (pin A side; the diode's own
// mark would also pick up its cathode's ground net): brightness and heating follow the average current, the pulse
// limit the ON-phase current.
function ledLife(dev, ctx, i, ipk, duty, pin = 'A') {
  const st = dev.state, dt = ctx.dt ?? 0.001, w = st.wearLed || (st.wearLed = newWear());
  const dead = ledWear(w, i, ipk, duty, dt);
  // over its limits for 50 ms (a millisecond's blip at switch-on does not count)
  flag(dev, ctx, 'ledHot', !dead && w.overT > 0.05, `${fA(Math.max(i, ipk))} through the LED — its limit is 20 mA (30 mA absolute): it overheats and wears out.`, 'Add a 220–330 Ω resistor in series with the LED.', pin);
  if (dead) {
    damage(dev, ctx, `${burntText('The LED', w, Math.max(i, ipk))}: it is made for 20 mA (30 mA at most), and with no resistor (or one that is too small) nothing held the current down.`, 'Always put a 220–330 Ω resistor in series with an LED.', pin);
    return true;
  }
  return false;
}
const led = {
  init(dev) { dev.state.brightness = 0; dev.state.on = false; },
  build(dev, E) {
    const n = E.node('a');
    const fuse = E.SW('A', n, !dev.state.dead, 0.05);
    const d = E.D(n, 'K', 'led:' + (dev.props.color || 'red'));
    keep(dev, E, { fuse, d });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.duty = dutyOf(S, h.fuse);
    st.ipk = Math.max(0, cur(S, h.d)); st.i = st.ipk * st.duty; st.v = vd(S, 'A', 'K');
    if (!st.dead && ledLife(dev, ctx, st.i, st.ipk, st.duty)) setSw(dev, 'fuse', false, ctx);
    st.brightness = st.dead ? 0 : clamp(st.i / 0.015, 0, 1);
    st.on = st.brightness > 0.02;
    dev.status.powered = st.on;
  },
  info(dev) {
    const st = dev.state;
    const rows = [['Current', fA(st.i)], ['Voltage', fV(st.v)], ['Brightness', st.dead ? 'burnt out' : fPct(st.brightness)]];
    if (st.duty < 1 && st.ipk > 1e-4) rows.splice(1, 0, ['PWM', `${fPct(st.duty)} on, ${fA(st.ipk)} while on`]);
    return rows;
  },
  power: dev => ({ role: 'load', v: dev.state.v || 0, i: dev.state.i || 0, note: 'LED' }),
};

// RGB LED module (common cathode) with a 150 Ω resistor per colour on the board. Each die has a fuse switch that
// opens when that die burns out (on 5 V the resistors hold red to ~20 mA and green/blue to ~13 mA; from a 9–12 V
// supply they pass 50–70 mA).
const RGB = [['R', 'led:red', 'red'], ['G', 'led:white', 'green'], ['B', 'led:blue', 'blue']];
const rgbLed = {
  init(dev) { dev.state.rgb = [0, 0, 0]; dev.state.on = false; dev.state.burnt ||= [false, false, false]; },   // burnt dies stay burnt over a power cycle
  build(dev, E) {
    const h = {}, burnt = dev.state.burnt || [false, false, false];
    // the green die of an RGB LED is InGaN: same forward voltage as blue/white
    RGB.forEach(([p, model], k) => {
      const n = E.node(p), m = E.node(p + 'f');
      h['r' + p] = E.R(p, n, 150);
      h['f' + p] = E.SW(n, m, !burnt[k], 0.05);
      h[p] = E.D(m, 'GND', model);
    });
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
    const burnt = st.burnt || (st.burnt = [false, false, false]), wear = st.wear3 || (st.wear3 = [newWear(), newWear(), newWear()]);
    // a PWM pin's duty marks the module pin, so read it from the on-board resistor (the diode also touches GND)
    const ipk = RGB.map(([p]) => Math.max(0, cur(S, h[p])));
    const duty = RGB.map(([p]) => dutyOf(S, h['r' + p]));
    st.i3 = ipk.map((x, k) => x * duty[k]);
    let hot = -1;
    RGB.forEach(([p, , colour], k) => {
      if (burnt[k]) return;
      if (ledWear(wear[k], st.i3[k], ipk[k], duty[k], dt)) {
        burnt[k] = true;
        setSw(dev, 'f' + p, false, ctx);
        const msg = `${burntText(`The ${colour} LED inside the RGB module`, wear[k], Math.max(st.i3[k], ipk[k]))}: it is made for 20 mA (30 mA at most).`;
        const fix = 'Its 150 Ω resistors suit 3.3–5 V: drive R, G and B from the board\'s pins (or 5 V), never from a higher supply.';
        if (!dev.status.damaged) damage(dev, ctx, msg, fix, p);
        else ctx?.damage?.(dev, msg, { pin: p, fix });
      } else if (wear[k].overT > 0.05) hot = k;
    });
    const k = hot;
    flag(dev, ctx, 'rgbHot', k >= 0, k >= 0 ? `${fA(Math.max(st.i3[k], ipk[k]))} through the RGB module's ${RGB[k][2]} LED — its limit is 20 mA (30 mA absolute): it overheats and wears out.` : '', 'Drive the module from 3.3–5 V: its 150 Ω resistors are sized for that.', k >= 0 ? RGB[k][0] : 'R');
    st.rgb = st.i3.map((i, j) => (burnt[j] ? 0 : clamp(i / 0.015, 0, 1)));
    st.on = st.rgb.some(x => x > 0.02);
    dev.status.powered = st.on;
  },
  info(dev) {
    const i = dev.state.i3 || [0, 0, 0], burnt = dev.state.burnt || [];
    return RGB.map(([, , colour], k) => [colour[0].toUpperCase() + colour.slice(1), burnt[k] ? 'burnt out' : fA(i[k])]);
  },
  power: dev => ({ role: 'load', v: 0, i: (dev.state.i3 || [0, 0, 0]).reduce((a, b) => a + b, 0), note: 'RGB LED' }),
};

// KY-008 laser: diode + ~100 Ω on the board. Below the ~18 mA threshold current it only glows like a dim LED.
// About 30 mA from 5 V; the diode is rated for about 40 mA and wears out above it like an LED (ledWear). A fuse
// switch opens when it burns out.
const LASER_MAX = 0.04;
const laser = {
  init(dev) { dev.state.on = false; dev.state.brightness = 0; },
  build(dev, E) {
    const n = E.node('k'), a = E.node('a');
    const fuse = E.SW('S', a, !dev.state.dead, 0.05);
    const d = E.D(a, n, 'led:red');
    const r = E.R(n, '-', 100);
    keep(dev, E, { d, r, fuse });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    const ipk = Math.max(0, cur(S, h.d)), duty = dutyOf(S, h.fuse);   // the duty marks S's net: read it at the fuse
    st.i = ipk * duty;
    if (!st.dead) {
      const w = st.wearLaser || (st.wearLaser = newWear());
      const dead = ledWear(w, st.i, ipk, duty, ctx.dt ?? 0.001, LASER_MAX, LASER_MAX * 2);
      flag(dev, ctx, 'laserHot', !dead && w.overT > 0.05, `${fA(Math.max(st.i, ipk))} through the laser diode — it is made for about 30 mA (40 mA at most): it overheats and wears out.`, 'Drive S from a 5 V pin or 5 V: the module\'s 100 Ω resistor sets about 30 mA there. Never feed it from a higher voltage.', 'S');
      if (dead) {
        damage(dev, ctx, `${burntText('The laser diode', w, Math.max(st.i, ipk))}: it is made for about 30 mA (40 mA at most).`, 'Drive S from a 5 V pin or 5 V: the module\'s 100 Ω resistor sets about 30 mA there.', 'S');
        setSw(dev, 'fuse', false, ctx);
      }
    }
    const i = st.dead ? 0 : st.i, ion = st.dead ? 0 : ipk;
    st.on = ion > 0.018;
    st.brightness = st.on ? clamp((i - 0.018) / 0.012, 0.3, 1) : clamp(i / 0.018, 0, 0.05);
    dev.status.powered = i > 0.001;
  },
  info: dev => [['Current', fA(dev.state.i)], ['Laser', dev.state.dead ? 'burnt out' : dev.state.on ? 'on' : 'off']],
  power: dev => ({ role: 'load', v: 5, i: dev.state.i || 0, note: 'Laser diode ~30 mA' }),
};

// Active buzzer: built-in oscillator, ~30 mA at 5 V, sounds from about 2.5 V.
// On a PWM pin the circuit gives the ON-phase voltage and current: the beep is chopped (quieter), the current averages.
const buzzerActive = {
  init(dev) { Object.assign(dev.state, { on: false, freq: 2300, volume: 0 }); },
  build(dev, E) {
    const h = E.LOAD('+', '-', sink(v => 0.03 * clamp(v / 5, 0, 1.3), 0.8));
    keep(dev, E, { h });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    const duty = input(ctx, dev, '+', 1).duty || 1, ipk = Math.max(0, cur(S, h.h));   // the PWM duty on + (the load also touches −)
    st.v = vd(S, '+', '-'); st.i = ipk * duty;
    st.on = st.v > 2.5 && ipk > 1e-3;
    st.volume = st.on ? clamp(st.v / 5, 0.3, 1) * Math.sqrt(duty) : 0;
    st.freq = 2300;
    dev.status.powered = st.on;
  },
  info: dev => [['Voltage', fV(dev.state.v)], ['Current', fA(dev.state.i)], ['Sound', dev.state.on ? '≈ 2.3 kHz beep' : 'silent']],
  power: dev => ({ role: 'load', v: dev.state.v || 0, i: dev.state.i || 0, note: 'Active buzzer ~30 mA' }),
};

// Passive (magnetic) buzzer: needs a square wave (tone()). Coil ~42 Ω at DC, ~120 Ω impedance at audio frequencies.
const buzzerPassive = {
  init(dev) { Object.assign(dev.state, { on: false, freq: 0, volume: 0 }); },
  build(dev, E) {
    const st = dev.state;
    const h = E.LOAD('+', '-', v => (v > 0 ? v / (st.freq > 0 ? 120 : 42) : v * 1e-6));
    keep(dev, E, { h });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    const s = ctx.sig(dev, '+');
    st.v = vd(S, '+', '-'); st.ipk = cur(S, h.h); st.i = st.ipk * (s && s.duty > 0 ? s.duty : 1);    // a tone is a 50 % square wave
    const f = s && s.freq > 0 && s.duty > 0.02 && s.duty < 0.98 ? s.freq : 0;
    if (f !== st.freq) { st.freq = f; ctx.dirty(); }
    st.on = st.freq >= 20 && st.freq <= 20000 && st.ipk > 1e-3;
    st.volume = st.on ? clamp(Math.abs(st.v) / 2.5, 0.2, 1) : 0;
    dev.status.powered = st.on;
    flag(dev, ctx, 'dc', !st.on && st.v > 2.5, 'A passive buzzer only clicks on a steady level and draws a lot of current.', 'Use tone(pin, frequency) to make it sound, or use an active buzzer.', '+', 'info');
  },
  info: dev => [['Frequency', dev.state.on ? `${Math.round(dev.state.freq)} Hz` : 'silent'], ['Current', fA(dev.state.i)]],
  power: dev => ({ role: 'load', v: dev.state.v || 0, i: Math.max(0, dev.state.i || 0), note: 'Passive buzzer' }),
};

export const DISPLAYS = {
  oled_ssd1306: oled, lcd_i2c: lcdI2c, lcd_parallel: lcdParallel, tm1637, max7219_matrix: max7219, ws2812_strip: ws2812,
  led, rgb_led: rgbLed, laser_ky008: laser, buzzer_active: buzzerActive, buzzer_passive: buzzerPassive,
};
