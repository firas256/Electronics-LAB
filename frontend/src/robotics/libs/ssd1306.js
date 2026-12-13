// Adafruit_SSD1306 (2.5.x) over I2C. Sends the real byte stream: control byte 0x00 + commands,
// control byte 0x40 + framebuffer data, split into Wire-buffer-sized transmissions (32 bytes on AVR,
// 128 on ESP32), and raises the bus to 400 kHz during each transaction like the real library.
//
// Quirks kept: begin() returns true even if nothing answers (it only fails when the 1 KB buffer cannot
// be allocated), nothing appears until display() is called, the text colour must be set first.
// Not copied: the vendor splash logo the real begin() puts in the buffer — the buffer starts blank.
import { def, deref, sleep, OUTPUT, LOW, HIGH } from './util.js';
import { GFX, GFX_METHODS } from './gfx.js';
import { getWire, TwoWire } from './wire.js';

const C = {
  MEMORYMODE: 0x20, COLUMNADDR: 0x21, PAGEADDR: 0x22, SETCONTRAST: 0x81, CHARGEPUMP: 0x8d, SEGREMAP: 0xa0,
  DISPLAYALLON_RESUME: 0xa4, DISPLAYALLON: 0xa5, NORMALDISPLAY: 0xa6, INVERTDISPLAY: 0xa7, SETMULTIPLEX: 0xa8,
  DISPLAYOFF: 0xae, DISPLAYON: 0xaf, COMSCANINC: 0xc0, COMSCANDEC: 0xc8, SETDISPLAYOFFSET: 0xd3,
  SETDISPLAYCLOCKDIV: 0xd5, SETPRECHARGE: 0xd9, SETCOMPINS: 0xda, SETVCOMDETECT: 0xdb, SETLOWCOLUMN: 0x00,
  SETHIGHCOLUMN: 0x10, SETSTARTLINE: 0x40, EXTERNALVCC: 0x01, SWITCHCAPVCC: 0x02,
  RIGHT_HORIZONTAL_SCROLL: 0x26, LEFT_HORIZONTAL_SCROLL: 0x27, VERTICAL_AND_RIGHT_HORIZONTAL_SCROLL: 0x29,
  VERTICAL_AND_LEFT_HORIZONTAL_SCROLL: 0x2a, DEACTIVATE_SCROLL: 0x2e, ACTIVATE_SCROLL: 0x2f, SET_VERTICAL_SCROLL_AREA: 0xa3,
};
const BLACK = 0, WHITE = 1, INVERSE = 2;

class Adafruit_SSD1306 extends GFX {
  constructor(ctx, ...args) {
    // (w, h, &Wire, rst = -1, clkDuring = 400000, clkAfter = 100000); the old one-argument form
    // Adafruit_SSD1306(rst) means a 128×32 panel; SPI forms are recognised but not simulated.
    const old = args.length <= 1;
    super(ctx, old ? 128 : args[0], old ? 32 : args[1]);
    this._spi = !old && args.length >= 4 && !(deref(args[2]) instanceof TwoWire);
    this._wire = getWire(ctx, old ? undefined : args[2]);
    this._rst = old ? args[0] ?? -1 : this._spi ? -1 : args[3] ?? -1;
    this._clkDuring = (!old && !this._spi && args[4]) || 400000;
    this._clkAfter = (!old && !this._spi && args[5]) || 100000;
    this._addr = 0x3c;
    this._buffer = null;
    this._contrast = 0x8f;
    this._vcc = C.SWITCHCAPVCC;
  }
  // ---- transfers ----
  _start() { this._wire.setClock(this._clkDuring); }
  _end() { this._wire.setClock(this._clkAfter); }
  _send(control, bytes) {
    // each transmission = control byte + up to (Wire buffer − 1) bytes
    const chunk = this._wire._max - 1;
    let status = 0, i = 0;
    do {
      status ||= this._wire._write(this._addr, [control, ...bytes.slice(i, i + chunk)]);
      i += chunk;
    } while (i < bytes.length);
    if (status) {
      this._hint(`The OLED did not answer at address 0x${this._addr.toString(16)}. Check SDA/SCL, VCC and GND, and the address in display.begin(SSD1306_SWITCHCAPVCC, 0x3C) (some boards use 0x3D).`);
    }
    return status;
  }
  _commands(list) { return this._send(0x00, list); }
  _command1(c) { return this._send(0x00, [c & 0xff]); }
  ssd1306_command(c) { this._start(); this._command1(c); this._end(); }
  *begin(vcs = C.SWITCHCAPVCC, addr = 0, reset = true, periphBegin = true) {
    if (this._spi) {
      this._hint('This OLED is set up for SPI, which is not simulated here. Use the I2C version: Adafruit_SSD1306 display(128, 64, &Wire, -1);');
      return false;
    }
    this._buffer = new Uint8Array(this._W * ((this._H + 7) >> 3));
    // the library sends a W-column window starting at column 0; the lab's OLED modules are 128 columns wide
    if (this._W !== 128) this._hint(`This sketch sets the OLED up as ${this._W}×${this._H}, but the OLED modules in this lab are 128×64 and 128×32, so the picture fills only the left ${this._W} columns. Use Adafruit_SSD1306 display(128, 64, &Wire, -1); (or 128, 32).`, 'info');
    this._vcc = vcs;
    this._addr = addr || (this._H === 32 ? 0x3c : 0x3d);
    if (periphBegin) this._wire.begin();
    if (reset && this._rst >= 0) {
      const hal = this._hal;
      hal.pinMode(this._rst, OUTPUT);
      hal.digitalWrite(this._rst, HIGH);
      yield* sleep(this._ctx, 1000);
      hal.digitalWrite(this._rst, LOW);
      yield* sleep(this._ctx, 10000);
      hal.digitalWrite(this._rst, HIGH);
    }
    this._start();
    const ext = vcs === C.EXTERNALVCC;
    this._commands([C.DISPLAYOFF, C.SETDISPLAYCLOCKDIV, 0x80, C.SETMULTIPLEX]);
    this._command1(this._H - 1);
    this._commands([C.SETDISPLAYOFFSET, 0x00, C.SETSTARTLINE | 0x00, C.CHARGEPUMP]);
    this._command1(ext ? 0x10 : 0x14);
    this._commands([C.MEMORYMODE, 0x00, C.SEGREMAP | 0x01, C.COMSCANDEC]);
    let comPins = 0x02;
    this._contrast = 0x8f;
    if (this._W === 128 && this._H === 64) { comPins = 0x12; this._contrast = ext ? 0x9f : 0xcf; }
    else if (this._W === 96 && this._H === 16) { comPins = 0x02; this._contrast = ext ? 0x10 : 0xaf; }
    this._command1(C.SETCOMPINS);
    this._command1(comPins);
    this._command1(C.SETCONTRAST);
    this._command1(this._contrast);
    this._command1(C.SETPRECHARGE);
    this._command1(ext ? 0x22 : 0xf1);
    this._commands([C.SETVCOMDETECT, 0x40, C.DISPLAYALLON_RESUME, C.NORMALDISPLAY, C.DEACTIVATE_SCROLL, C.DISPLAYON]);
    this._end();
    return true;
  }
  /** Sends the whole framebuffer: page/column window, then the data in 0x40 chunks. */
  display() {
    if (!this._buffer) return;
    this._start();
    this._commands([C.PAGEADDR, 0, 0xff, C.COLUMNADDR, 0]);
    this._command1(this._W - 1);
    this._send(0x40, Array.from(this._buffer));
    this._end();
  }
  clearDisplay() { if (this._buffer) this._buffer.fill(0); }
  drawPixel(x, y, color) {
    if (!this._buffer || x < 0 || x >= this._width || y < 0 || y >= this._height) return;
    switch (this._rotation) {
      case 1: [x, y] = [this._W - y - 1, x]; break;
      case 2: x = this._W - x - 1; y = this._H - y - 1; break;
      case 3: [x, y] = [y, this._H - x - 1]; break;
    }
    const i = x + (y >> 3) * this._W, bit = 1 << (y & 7);
    if (color === WHITE) this._buffer[i] |= bit;
    else if (color === BLACK) this._buffer[i] &= ~bit;
    else if (color === INVERSE) this._buffer[i] ^= bit;
  }
  getPixel(x, y) {
    if (!this._buffer || x < 0 || x >= this._width || y < 0 || y >= this._height) return false;
    switch (this._rotation) {
      case 1: [x, y] = [this._W - y - 1, x]; break;
      case 2: x = this._W - x - 1; y = this._H - y - 1; break;
      case 3: [x, y] = [y, this._H - x - 1]; break;
    }
    return (this._buffer[x + (y >> 3) * this._W] & (1 << (y & 7))) !== 0;
  }
  getBuffer() { return this._buffer; }
  invertDisplay(i) { this._start(); this._command1(i ? C.INVERTDISPLAY : C.NORMALDISPLAY); this._end(); }
  dim(d) { this._start(); this._command1(C.SETCONTRAST); this._command1(d ? 0 : this._contrast); this._end(); }
  _scrollH(cmd, start, stop) {
    this._start();
    this._commands([cmd, 0x00]);
    this._command1(start); this._command1(0x00); this._command1(stop);
    this._commands([0x00, 0xff, C.ACTIVATE_SCROLL]);
    this._end();
  }
  _scrollDiag(cmd, start, stop) {
    this._start();
    this._commands([C.SET_VERTICAL_SCROLL_AREA, 0x00]);
    this._command1(this._H);
    this._commands([cmd, 0x00]);
    this._command1(start); this._command1(0x00); this._command1(stop);
    this._commands([0x01, C.ACTIVATE_SCROLL]);
    this._end();
  }
  startscrollright(start, stop) { this._scrollH(C.RIGHT_HORIZONTAL_SCROLL, start, stop); }
  startscrollleft(start, stop) { this._scrollH(C.LEFT_HORIZONTAL_SCROLL, start, stop); }
  startscrolldiagright(start, stop) { this._scrollDiag(C.VERTICAL_AND_RIGHT_HORIZONTAL_SCROLL, start, stop); }
  startscrolldiagleft(start, stop) { this._scrollDiag(C.VERTICAL_AND_LEFT_HORIZONTAL_SCROLL, start, stop); }
  stopscroll() { this._start(); this._command1(C.DEACTIVATE_SCROLL); this._end(); }
}

const constants = { SSD1306_BLACK: BLACK, SSD1306_WHITE: WHITE, SSD1306_INVERSE: INVERSE, BLACK, WHITE, INVERSE };
for (const [k, v] of Object.entries(C)) constants['SSD1306_' + k] = v;

export const SSD1306_LIBS = {
  'Adafruit_SSD1306.h': {
    classes: {
      Adafruit_SSD1306: def(Adafruit_SSD1306, {
        ...GFX_METHODS, begin: 'bool', display: 'void', clearDisplay: 'void', getPixel: 'bool', getBuffer: 'uint8_t*',
        invertDisplay: 'void', dim: 'void', ssd1306_command: 'void', startscrollright: 'void', startscrollleft: 'void',
        startscrolldiagright: 'void', startscrolldiagleft: 'void', stopscroll: 'void',
      }),
    },
    constants,
    requires: ['Wire.h', 'SPI.h', 'Adafruit_GFX.h'],
    doc: '128×64 / 128×32 monochrome OLED over I2C: begin(SSD1306_SWITCHCAPVCC, 0x3C), draw, then display().',
  },
};
