// Character LCDs with the HD44780 controller:
//   LiquidCrystal_I2C.h — PCF8574 backpack (P0 RS, P1 RW, P2 EN, P3 backlight, P4–P7 = D4–D7). Every
//     nibble is three one-byte I2C writes (data, data|EN, data) as in the real library (1.1.2), so the
//     device sees the EN falling edge. lcd.init() starts Wire and leaves the backlight OFF until
//     lcd.backlight() (1.1.2 behaviour); lcd.begin() with no arguments is the other popular variant
//     of this library (starts Wire, backlight on). lcd.begin(16, 2) does not start Wire, as in 1.1.2.
//   LiquidCrystal.h — parallel RS/E/D4–D7 (or D0–D7) through digitalWrite with the real delays
//     (E pulse 1 µs, 100 µs settle, 2 ms for clear/home, 50 ms + 4.5 ms during begin).
// Both send the datasheet 4-bit initialisation (0x3, 0x3, 0x3, 0x2 nibbles) and then the commands.
import { Lib, def, advance, cpu, sleep, at, cstr, bytesOf, OUTPUT, LOW, HIGH } from './util.js';
import { getWire } from './wire.js';

const L = {
  CLEARDISPLAY: 0x01, RETURNHOME: 0x02, ENTRYMODESET: 0x04, DISPLAYCONTROL: 0x08, CURSORSHIFT: 0x10, FUNCTIONSET: 0x20,
  SETCGRAMADDR: 0x40, SETDDRAMADDR: 0x80, ENTRYRIGHT: 0x00, ENTRYLEFT: 0x02, ENTRYSHIFTINCREMENT: 0x01, ENTRYSHIFTDECREMENT: 0x00,
  DISPLAYON: 0x04, DISPLAYOFF: 0x00, CURSORON: 0x02, CURSOROFF: 0x00, BLINKON: 0x01, BLINKOFF: 0x00, DISPLAYMOVE: 0x08,
  CURSORMOVE: 0x00, MOVERIGHT: 0x04, MOVELEFT: 0x00, '8BITMODE': 0x10, '4BITMODE': 0x00, '2LINE': 0x08, '1LINE': 0x00,
  '5x10DOTS': 0x04, '5x8DOTS': 0x00,
};
const BACKLIGHT = 0x08, EN = 0x04, RS = 0x01;

/** The HD44780 command set shared by both libraries; subclasses implement _send(value, rs). */
class HD44780 extends Lib {
  constructor(ctx) {
    super(ctx);
    this._displayfunction = 0;
    this._displaycontrol = 0;
    this._displaymode = 0;
    this._numlines = 1;
  }
  command(v) { this._send(v & 0xff, 0); }
  write(data, len) {
    if (typeof data === 'number') { this._send(data & 0xff, RS); return 1; }
    const bytes = len !== undefined ? Array.from({ length: len }, (_, i) => at(data, i) & 0xff) : bytesOf(data);
    bytes.forEach(b => this._send(b, RS));
    return bytes.length;
  }
  print(s = '') { return this.write(cstr(s)); }
  // Print::println sends "\r\n": on an LCD those show as two odd characters, like the real thing.
  println(s = '') { return this.write(cstr(s) + '\r\n'); }
  *clear() { this.command(L.CLEARDISPLAY); yield* sleep(this._ctx, 2000); }
  *home() { this.command(L.RETURNHOME); yield* sleep(this._ctx, 2000); }
  _control(on, bit) {
    this._displaycontrol = on ? this._displaycontrol | bit : this._displaycontrol & ~bit;
    this.command(L.DISPLAYCONTROL | this._displaycontrol);
  }
  display() { this._control(true, L.DISPLAYON); }
  noDisplay() { this._control(false, L.DISPLAYON); }
  cursor() { this._control(true, L.CURSORON); }
  noCursor() { this._control(false, L.CURSORON); }
  blink() { this._control(true, L.BLINKON); }
  noBlink() { this._control(false, L.BLINKON); }
  scrollDisplayLeft() { this.command(L.CURSORSHIFT | L.DISPLAYMOVE | L.MOVELEFT); }
  scrollDisplayRight() { this.command(L.CURSORSHIFT | L.DISPLAYMOVE | L.MOVERIGHT); }
  _mode(on, bit) {
    this._displaymode = on ? this._displaymode | bit : this._displaymode & ~bit;
    this.command(L.ENTRYMODESET | this._displaymode);
  }
  leftToRight() { this._mode(true, L.ENTRYLEFT); }
  rightToLeft() { this._mode(false, L.ENTRYLEFT); }
  autoscroll() { this._mode(true, L.ENTRYSHIFTINCREMENT); }
  noAutoscroll() { this._mode(false, L.ENTRYSHIFTINCREMENT); }
  createChar(location, charmap) {
    this.command(L.SETCGRAMADDR | ((location & 7) << 3));
    for (let i = 0; i < 8; i++) this.write(at(charmap, i) & 0xff);
  }
  /** The init sequence from the HD44780 datasheet (figure 24), then display on, clear, entry mode. */
  *_init4(write4) {
    write4(0x03);
    yield* sleep(this._ctx, 4500);
    write4(0x03);
    yield* sleep(this._ctx, 4500);
    write4(0x03);
    advance(this._ctx, 150);
    write4(0x02);
    this.command(L.FUNCTIONSET | this._displayfunction);
    this._displaycontrol = L.DISPLAYON | L.CURSOROFF | L.BLINKOFF;
    this.display();
    yield* this.clear();
    this._displaymode = L.ENTRYLEFT | L.ENTRYSHIFTDECREMENT;
    this.command(L.ENTRYMODESET | this._displaymode);
  }
}

class LiquidCrystal_I2C extends HD44780 {
  constructor(ctx, addr = 0x27, cols = 16, rows = 2, charsize = 0) {
    super(ctx);
    this._addr = addr;
    this._cols = cols;
    this._rows = rows;
    this._charsize = charsize;
    this._backlightval = 0;
    this._backlightChosen = false;
    this._wire = getWire(ctx);
  }
  _expanderWrite(data) {
    this._wire.beginTransmission(this._addr);
    this._wire.write((data | this._backlightval) & 0xff);
    const status = this._wire.endTransmission();
    if (status === 2 || status === 3) {
      this._hint(`The LCD backpack did not answer at address 0x${this._addr.toString(16)}. Check SDA/SCL, 5 V and GND, and try 0x27 or 0x3F in LiquidCrystal_I2C lcd(0x27, 16, 2);`);
    }
  }
  _pulseEnable(data) {
    this._expanderWrite(data | EN);
    advance(this._ctx, 1);
    this._expanderWrite(data & ~EN);
    advance(this._ctx, 50);
  }
  _write4bits(v) { this._expanderWrite(v); this._pulseEnable(v); }
  _send(value, mode) {
    this._write4bits((value & 0xf0) | mode);
    this._write4bits(((value << 4) & 0xf0) | mode);
  }
  *_start(cols, lines, dotsize) {
    if (lines > 1) this._displayfunction |= L['2LINE'];
    this._numlines = lines;
    if (dotsize && lines === 1) this._displayfunction |= L['5x10DOTS'];
    yield* sleep(this._ctx, 50000);
    this._expanderWrite(this._backlightval);
    yield* sleep(this._ctx, 1000000);
    yield* this._init4(n => this._write4bits(n << 4));
    yield* this.home();
  }
  *init() {
    this._wire.begin();
    this._displayfunction = L['4BITMODE'] | L['1LINE'] | L['5x8DOTS'];
    yield* this._start(this._cols, this._rows, 0);
  }
  *begin(cols, lines, dotsize = 0) {
    if (cols === undefined) {
      // the other widely used LiquidCrystal_I2C: begin() starts Wire and turns the backlight on
      this._wire.begin();
      if (!this._backlightChosen) this._backlightval = BACKLIGHT;
      this._displayfunction = L['4BITMODE'] | L['1LINE'] | L['5x8DOTS'];
      yield* this._start(this._cols, this._rows, this._charsize);
      return;
    }
    if (!this._wire._begun) this._hint('lcd.begin(16, 2) does not start I2C in this LiquidCrystal_I2C library. Use lcd.init(); instead (or call Wire.begin(); first).');
    yield* this._start(cols, lines, dotsize);
  }
  setCursor(col, row) {
    row &= 0xff;
    const offsets = [0x00, 0x40, 0x14, 0x54];
    if (row > this._numlines) row = this._numlines - 1; // the library's own check (row == lines slips through)
    this.command(L.SETDDRAMADDR | (col + (offsets[row] ?? 0)));
  }
  backlight() { this._backlightval = BACKLIGHT; this._backlightChosen = true; this._expanderWrite(0); }
  noBacklight() { this._backlightval = 0; this._backlightChosen = true; this._expanderWrite(0); }
  setBacklight(v) { if (v) this.backlight(); else this.noBacklight(); }
  getBacklight() { return this._backlightval === BACKLIGHT; }
  cursor_on() { this.cursor(); }
  cursor_off() { this.noCursor(); }
  blink_on() { this.blink(); }
  blink_off() { this.noBlink(); }
  load_custom_character(n, rows) { this.createChar(n, rows); }
  printstr(s) { this.print(s); }
  setContrast() {}
}

class LiquidCrystal extends HD44780 {
  constructor(ctx, ...p) {
    super(ctx);
    // (rs, en, d4..d7) | (rs, rw, en, d4..d7) | (rs, en, d0..d7) | (rs, rw, en, d0..d7)
    const hasRw = p.length === 7 || p.length === 11;
    this._rs = p[0];
    this._rw = hasRw ? p[1] : 255;
    this._en = hasRw ? p[2] : p[1];
    this._data = p.slice(hasRw ? 3 : 2);
    this._eight = this._data.length === 8;
    this._displayfunction = (this._eight ? L['8BITMODE'] : L['4BITMODE']) | L['1LINE'] | L['5x8DOTS'];
    this._rowOffsets = [0x00, 0x40, 0x10, 0x50];
  }
  _dw(pin, v) { this._hal.digitalWrite(pin, v); cpu(this._ctx, 4); }
  _pulseEnable() {
    this._dw(this._en, LOW);
    advance(this._ctx, 1);
    this._dw(this._en, HIGH);
    advance(this._ctx, 1);
    this._dw(this._en, LOW);
    advance(this._ctx, 100);
  }
  _writeBits(value, n) {
    for (let i = 0; i < n; i++) this._dw(this._data[i], (value >> i) & 1);
    this._pulseEnable();
  }
  _send(value, mode) {
    this._dw(this._rs, mode ? HIGH : LOW);
    if (this._rw !== 255) this._dw(this._rw, LOW);
    if (this._eight) this._writeBits(value, 8);
    else { this._writeBits(value >> 4, 4); this._writeBits(value, 4); }
  }
  *begin(cols = 16, lines = 1, dotsize = 0) {
    if (lines > 1) this._displayfunction |= L['2LINE'];
    this._numlines = lines;
    this.setRowOffsets(0x00, 0x40, 0x00 + cols, 0x40 + cols);
    if (dotsize && lines === 1) this._displayfunction |= L['5x10DOTS'];
    const hal = this._hal;
    hal.pinMode(this._rs, OUTPUT);
    if (this._rw !== 255) hal.pinMode(this._rw, OUTPUT);
    hal.pinMode(this._en, OUTPUT);
    for (let i = 0; i < (this._eight ? 8 : 4); i++) hal.pinMode(this._data[i], OUTPUT);
    yield* sleep(this._ctx, 50000);
    this._dw(this._rs, LOW);
    this._dw(this._en, LOW);
    if (this._rw !== 255) this._dw(this._rw, LOW);
    if (this._eight) {
      this.command(L.FUNCTIONSET | this._displayfunction);
      yield* sleep(this._ctx, 4500);
      this.command(L.FUNCTIONSET | this._displayfunction);
      advance(this._ctx, 150);
      this.command(L.FUNCTIONSET | this._displayfunction);
      this.command(L.FUNCTIONSET | this._displayfunction);
      this._displaycontrol = L.DISPLAYON | L.CURSOROFF | L.BLINKOFF;
      this.display();
      yield* this.clear();
      this._displaymode = L.ENTRYLEFT | L.ENTRYSHIFTDECREMENT;
      this.command(L.ENTRYMODESET | this._displaymode);
      return;
    }
    yield* this._init4(n => this._writeBits(n, 4));
  }
  setRowOffsets(r0, r1, r2, r3) { this._rowOffsets = [r0, r1, r2, r3]; }
  setCursor(col, row) {
    row &= 0xff;
    if (row >= 4) row = 3;
    if (row >= this._numlines) row = this._numlines - 1;
    this.command(L.SETDDRAMADDR | (col + this._rowOffsets[row]));
  }
}

const COMMON = {
  clear: 'void', home: 'void', display: 'void', noDisplay: 'void', cursor: 'void', noCursor: 'void', blink: 'void', noBlink: 'void',
  scrollDisplayLeft: 'void', scrollDisplayRight: 'void', leftToRight: 'void', rightToLeft: 'void', autoscroll: 'void',
  noAutoscroll: 'void', createChar: 'void', setCursor: 'void', command: 'void', write: 'size_t', print: 'size_t', println: 'size_t',
};
const constants = { En: EN, Rw: 0x02, Rs: RS, LCD_BACKLIGHT: BACKLIGHT, LCD_NOBACKLIGHT: 0 };
for (const [k, v] of Object.entries(L)) constants['LCD_' + k] = v;

export const LCD_LIBS = {
  'LiquidCrystal_I2C.h': {
    classes: {
      LiquidCrystal_I2C: def(LiquidCrystal_I2C, {
        ...COMMON, init: 'void', begin: 'void', backlight: 'void', noBacklight: 'void', setBacklight: 'void', getBacklight: 'bool',
        cursor_on: 'void', cursor_off: 'void', blink_on: 'void', blink_off: 'void', load_custom_character: 'void', printstr: 'void',
        setContrast: 'void',
      }),
    },
    constants,
    requires: ['Wire.h'],
    doc: '16×2 / 20×4 character LCD with a PCF8574 I2C backpack: lcd.init(); lcd.backlight(); lcd.setCursor(0, 0); lcd.print("Hi");',
  },
  'LiquidCrystal.h': {
    classes: { LiquidCrystal: def(LiquidCrystal, { ...COMMON, begin: 'void', setRowOffsets: 'void' }) },
    constants,
    doc: 'Character LCD wired directly (RS, E, D4–D7): LiquidCrystal lcd(12, 11, 5, 4, 3, 2); lcd.begin(16, 2);',
  },
};
