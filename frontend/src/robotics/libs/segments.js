// LED display drivers with their own two/three-wire protocols:
//   TM1637Display.h — every update is three start…stop frames sent through hal.protocol('tm1637'):
//     [0x40] (auto-increment data), [0xC0 + pos, seg…] (address + digits), [0x80 + brightness]
//     where brightness = 0x08 (on) | 0–7. Brightness starts at 0 = display OFF until setBrightness().
//     The bit-banged bus is slow: 100 µs per half clock, so showNumberDec() takes about 21 ms.
//   LedControl.h — MAX7219 chain: each change is one 16-bit word per chained chip (first word = last
//     chip, no-op 0x0000 for the others) through hal.protocol('max7219'). The constructor already
//     sends display-test off, scan limit 7, no decode, clear and SHUTDOWN: call shutdown(0, false).
import { Lib, def, at, sleep, cpu, INPUT, OUTPUT, LOW, HIGH } from './util.js';

const DIGITS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];
const MINUS = 0x40;

class TM1637Display extends Lib {
  constructor(ctx, clk, dio, bitDelay = 100) {
    super(ctx);
    this._clk = clk;
    this._dio = dio;
    this._bitDelay = bitDelay;
    this._brightness = 0;
    // open-drain emulation: released = INPUT (module pull-ups), driven = OUTPUT LOW
    ctx.hal.pinMode(clk, INPUT);
    ctx.hal.pinMode(dio, INPUT);
    ctx.hal.digitalWrite(clk, LOW);
    ctx.hal.digitalWrite(dio, LOW);
  }
  /** One start…stop frame: start 1 bit delay, 28 per byte (8 bits × 3 + ACK clock), stop 3. */
  *_frame(bytes) {
    yield* sleep(this._ctx, (1 + bytes.length * 28 + 3) * this._bitDelay);
    const ack = this._hal.protocol('tm1637', { clk: this._clk, dio: this._dio }, bytes);
    if (ack === false) this._hint(`The TM1637 display did not acknowledge on CLK ${this._clk} / DIO ${this._dio}. Check the two wires, 5 V and GND.`);
    return ack;
  }
  setBrightness(brightness, on = true) { this._brightness = (brightness & 7) | (on ? 0x08 : 0); }
  *setSegments(segments, length = 4, pos = 0) {
    yield* this._frame([0x40]);
    const data = [0xc0 + (pos & 3)];
    for (let k = 0; k < length; k++) data.push(at(segments, k) & 0xff);
    yield* this._frame(data);
    yield* this._frame([0x80 + (this._brightness & 0x0f)]);
  }
  *clear() { yield* this.setSegments([0, 0, 0, 0]); }
  *showNumberDec(num, leadingZero = false, length = 4, pos = 0) { yield* this.showNumberDecEx(num, 0, leadingZero, length, pos); }
  *showNumberDecEx(num, dots = 0, leadingZero = false, length = 4, pos = 0) {
    num |= 0;
    yield* this._showBase(num < 0 ? -10 : 10, (num < 0 ? -num : num) & 0xffff, dots, leadingZero, length, pos);
  }
  *showNumberHexEx(num, dots = 0, leadingZero = false, length = 4, pos = 0) {
    yield* this._showBase(16, num & 0xffff, dots, leadingZero, length, pos);
  }
  *_showBase(base, num, dots, leadingZero, length, pos) {
    let negative = base < 0;
    base = Math.abs(base);
    const digits = [0, 0, 0, 0];
    if (num === 0 && !leadingZero) {
      digits[length - 1] = DIGITS[0];
    } else {
      for (let i = length - 1; i >= 0; --i) {
        const d = num % base;
        digits[i] = d === 0 && num === 0 && !leadingZero ? 0 : DIGITS[d];
        if (d === 0 && num === 0 && negative) { digits[i] = MINUS; negative = false; }
        num = Math.trunc(num / base);
      }
    }
    if (dots) {
      let m = dots & 0xff;
      for (let i = 0; i < 4; i++) { digits[i] |= m & 0x80; m = (m << 1) & 0xff; }
    }
    yield* this.setSegments(digits, length, pos);
  }
  encodeDigit(d) { return DIGITS[d & 0x0f]; }
}

// MAX7219 no-decode segment bits: DP A B C D E F G = bit 7 … bit 0
const CHAR_TABLE = new Uint8Array(128);
[0x7e, 0x30, 0x6d, 0x79, 0x33, 0x5b, 0x5f, 0x70, 0x7f, 0x7b, 0x77, 0x1f, 0x0d, 0x3d, 0x4f, 0x47].forEach((v, i) => {
  CHAR_TABLE[i] = v;
  if (i < 10) CHAR_TABLE[48 + i] = v;
  else { CHAR_TABLE[65 + i - 10] = v; CHAR_TABLE[97 + i - 10] = v; }
});
Object.entries({ '-': 0x01, '.': 0x80, _: 0x08, H: 0x37, h: 0x17, L: 0x0e, l: 0x06, P: 0x67, p: 0x67, o: 0x1d, U: 0x3e, u: 0x1c })
  .forEach(([ch, v]) => { CHAR_TABLE[ch.charCodeAt(0)] = v; });

const OP = { DIGIT0: 1, DECODEMODE: 9, INTENSITY: 10, SCANLIMIT: 11, SHUTDOWN: 12, DISPLAYTEST: 15 };

class LedControl extends Lib {
  constructor(ctx, dataPin, clkPin, csPin, numDevices = 1) {
    super(ctx);
    this._din = dataPin; this._clk = clkPin; this._cs = csPin;
    this._max = numDevices <= 0 || numDevices > 8 ? 8 : numDevices;
    this._status = new Uint8Array(64);
    const hal = ctx.hal;
    hal.pinMode(dataPin, OUTPUT);
    hal.pinMode(clkPin, OUTPUT);
    hal.pinMode(csPin, OUTPUT);
    hal.digitalWrite(csPin, HIGH);
    for (let i = 0; i < this._max; i++) {
      this._transfer(i, OP.DISPLAYTEST, 0);
      this.setScanLimit(i, 7);
      this._transfer(i, OP.DECODEMODE, 0);
      this.clearDisplay(i);
      this.shutdown(i, true);
    }
  }
  _transfer(addr, opcode, data) {
    const words = [];
    for (let dev = this._max - 1; dev >= 0; dev--) words.push(dev === addr ? ((opcode & 0xff) << 8) | (data & 0xff) : 0);
    cpu(this._ctx, 10 + 110 * 2 * this._max); // CS low, shiftOut() of every byte (~110 µs each on a 16 MHz AVR), CS high
    this._hal.protocol('max7219', { din: this._din, clk: this._clk, cs: this._cs }, words);
  }
  _ok(addr) { return addr >= 0 && addr < this._max; }
  getDeviceCount() { return this._max; }
  shutdown(addr, b) { if (this._ok(addr)) this._transfer(addr, OP.SHUTDOWN, b ? 0 : 1); }
  setScanLimit(addr, limit) { if (this._ok(addr) && limit >= 0 && limit < 8) this._transfer(addr, OP.SCANLIMIT, limit); }
  setIntensity(addr, intensity) { if (this._ok(addr) && intensity >= 0 && intensity < 16) this._transfer(addr, OP.INTENSITY, intensity); }
  clearDisplay(addr) {
    if (!this._ok(addr)) return;
    for (let i = 0; i < 8; i++) { this._status[addr * 8 + i] = 0; this._transfer(addr, OP.DIGIT0 + i, 0); }
  }
  setLed(addr, row, column, state) {
    if (!this._ok(addr) || row < 0 || row > 7 || column < 0 || column > 7) return;
    const i = addr * 8 + row, bit = 0x80 >> column;
    this._status[i] = state ? this._status[i] | bit : this._status[i] & ~bit;
    this._transfer(addr, row + 1, this._status[i]);
  }
  setRow(addr, row, value) {
    if (!this._ok(addr) || row < 0 || row > 7) return;
    this._status[addr * 8 + row] = value & 0xff;
    this._transfer(addr, row + 1, value);
  }
  setColumn(addr, col, value) {
    if (!this._ok(addr) || col < 0 || col > 7) return;
    for (let row = 0; row < 8; row++) this.setLed(addr, row, col, (value >> (7 - row)) & 1);
  }
  setDigit(addr, digit, value, dp) {
    if (!this._ok(addr) || digit < 0 || digit > 7 || value > 15) return;
    const v = CHAR_TABLE[value & 0x7f] | (dp ? 0x80 : 0);
    this._status[addr * 8 + digit] = v;
    this._transfer(addr, digit + 1, v);
  }
  setChar(addr, digit, value, dp) {
    if (!this._ok(addr) || digit < 0 || digit > 7) return;
    let index = (typeof value === 'string' ? value.charCodeAt(0) : value) & 0xff;
    if (index > 127) index = 32;
    const v = CHAR_TABLE[index] | (dp ? 0x80 : 0);
    this._status[addr * 8 + digit] = v;
    this._transfer(addr, digit + 1, v);
  }
}

export const SEGMENT_LIBS = {
  'TM1637Display.h': {
    classes: {
      TM1637Display: def(TM1637Display, {
        setBrightness: 'void', setSegments: 'void', clear: 'void', showNumberDec: 'void', showNumberDecEx: 'void',
        showNumberHexEx: 'void', encodeDigit: 'uint8_t',
      }),
    },
    constants: { SEG_A: 0x01, SEG_B: 0x02, SEG_C: 0x04, SEG_D: 0x08, SEG_E: 0x10, SEG_F: 0x20, SEG_G: 0x40, SEG_DP: 0x80, DEFAULT_BIT_DELAY: 100 },
    doc: '4-digit 7-segment display: TM1637Display display(CLK, DIO); display.setBrightness(7); display.showNumberDec(1234);',
  },
  'LedControl.h': {
    classes: {
      LedControl: def(LedControl, {
        getDeviceCount: 'int', shutdown: 'void', setScanLimit: 'void', setIntensity: 'void', clearDisplay: 'void', setLed: 'void',
        setRow: 'void', setColumn: 'void', setDigit: 'void', setChar: 'void',
      }),
    },
    doc: 'MAX7219 LED matrix / 7-segment chains: LedControl lc(DIN, CLK, CS, 1); lc.shutdown(0, false); lc.setRow(0, row, bits);',
  },
};
