// Human input:
//   Keypad.h (3.1) — scans the matrix with the real pin sequence (rows INPUT_PULLUP, one column at a
//     time driven LOW, pressed keys read LOW), at most once per debounce time (10 ms), and runs the
//     library's key state machine (IDLE → PRESSED → HOLD after 500 ms → RELEASED → IDLE, up to 10 keys).
//   Encoder.h (PJRC 1.4) — quadrature decoding with the library's 16-entry state table, from pin-change
//     interrupts when the pins support them (full resolution), else by polling inside read().
//   IRremote.hpp / IRremote.h — NEC frames from the receiver model through hal.protocol('ir', { pin },
//     { op: 'poll' }). New API: IrReceiver.decode() fills IrReceiver.decodedIRData (LSB-first raw data,
//     repeats flagged, raw 0). Old API: irrecv.decode(&results) gives the classic MSB-first value
//     (e.g. 0xFFA25D) and 0xFFFFFFFF for a held button, like the tutorials expect.
import { Lib, def, fn, at, deref, chr, millis, cpu, advance, sleep, boardOf, callUser, INPUT, OUTPUT, INPUT_PULLUP, LOW, HIGH, CHANGE } from './util.js';
import { perRun } from './wire.js';

// ---------- Keypad ----------
const KS = { IDLE: 0, PRESSED: 1, HOLD: 2, RELEASED: 3 };
const LIST_MAX = 10;
const NO_KEY = 0;

/** makeKeymap(keys): the 2-D char array flattened row by row into char codes. */
function flatKeymap(keys) {
  const outArr = [];
  const walk = x => {
    x = deref(x);
    if (typeof x === 'string') for (const ch of x) outArr.push(ch.charCodeAt(0));
    else if (Array.isArray(x) || ArrayBuffer.isView(x)) for (const v of x) walk(v);
    else outArr.push(chr(x));
  };
  walk(keys);
  return outArr;
}

class Keypad extends Lib {
  constructor(ctx, keymap, rowPins, colPins, numRows, numCols) {
    super(ctx);
    this._rows = Array.from({ length: numRows }, (_, i) => at(rowPins, i));
    this._cols = Array.from({ length: numCols }, (_, i) => at(colPins, i));
    this._bitMap = new Array(numRows).fill(0);
    this.key = Array.from({ length: LIST_MAX }, () => ({ kchar: NO_KEY, kcode: -1, kstate: KS.IDLE, stateChanged: false }));
    this._listener = null;
    this._startTime = 0;
    this._holdTimer = 0;
    this._singleKey = false;
    this.begin(keymap);
    this.setDebounceTime(10);
    this.setHoldTime(500);
  }
  begin(keymap) { this._keymap = flatKeymap(keymap); }
  _scanKeys() {
    const hal = this._hal;
    for (const r of this._rows) hal.pinMode(r, INPUT_PULLUP);
    this._cols.forEach((c, ci) => {
      hal.pinMode(c, OUTPUT);
      hal.digitalWrite(c, LOW); // column pulse
      this._rows.forEach((r, ri) => {
        const pressed = !hal.digitalRead(r); // active low
        this._bitMap[ri] = pressed ? this._bitMap[ri] | (1 << ci) : this._bitMap[ri] & ~(1 << ci);
      });
      hal.digitalWrite(c, HIGH);
      hal.pinMode(c, INPUT); // high impedance ends the pulse
    });
    cpu(this._ctx, 6 * this._cols.length * (this._rows.length + 4));
  }
  getKeys() {
    let activity = false;
    if (((millis(this._ctx) - this._startTime) >>> 0) > this._debounceTime) {
      this._scanKeys();
      activity = this._updateList();
      this._startTime = millis(this._ctx);
    }
    return activity;
  }
  _updateList() {
    for (const k of this.key) if (k.kstate === KS.IDLE) { k.kchar = NO_KEY; k.kcode = -1; k.stateChanged = false; }
    const nr = this._rows.length, nc = this._cols.length;
    for (let r = 0; r < nr; r++) {
      for (let c = 0; c < nc; c++) {
        const button = (this._bitMap[r] >> c) & 1;
        const code = r * nc + c;
        const idx = this.key.findIndex(k => k.kcode === code);
        if (idx > -1) this._nextKeyState(idx, button);
        if (idx === -1 && button) {
          const i = this.key.findIndex(k => k.kchar === NO_KEY);
          if (i > -1) {
            Object.assign(this.key[i], { kchar: this._keymap[code] ?? NO_KEY, kcode: code, kstate: KS.IDLE });
            this._nextKeyState(i, button);
          }
        }
      }
    }
    return this.key.some(k => k.stateChanged);
  }
  _nextKeyState(idx, button) {
    const k = this.key[idx];
    k.stateChanged = false;
    switch (k.kstate) {
      case KS.IDLE:
        if (button) { this._transitionTo(idx, KS.PRESSED); this._holdTimer = millis(this._ctx); }
        break;
      case KS.PRESSED:
        if (((millis(this._ctx) - this._holdTimer) >>> 0) > this._holdTime) this._transitionTo(idx, KS.HOLD);
        else if (!button) this._transitionTo(idx, KS.RELEASED);
        break;
      case KS.HOLD:
        if (!button) this._transitionTo(idx, KS.RELEASED);
        break;
      default:
        this._transitionTo(idx, KS.IDLE);
    }
  }
  _transitionTo(idx, state) {
    this.key[idx].kstate = state;
    this.key[idx].stateChanged = true;
    if (this._listener && (!this._singleKey || idx === 0)) callUser(this._listener, this.key[idx].kchar);
  }
  getKey() {
    this._singleKey = true;
    if (this.getKeys() && this.key[0].stateChanged && this.key[0].kstate === KS.PRESSED) return this.key[0].kchar;
    this._singleKey = false;
    return NO_KEY;
  }
  *waitForKey() {
    let k;
    while ((k = this.getKey()) === NO_KEY) yield* sleep(this._ctx, 1000);
    return k;
  }
  isPressed(keyChar) {
    const c = chr(keyChar);
    return this.key.some(k => k.kchar === c && k.kstate === KS.PRESSED && k.stateChanged);
  }
  findInList(keyChar) { const c = chr(keyChar); return this.key.findIndex(k => k.kchar === c); }
  getState() { return this.key[0].kstate; }
  keyStateChanged() { return this.key[0].stateChanged; }
  numKeys() { return LIST_MAX; }
  setDebounceTime(ms) { this._debounceTime = ms < 1 ? 1 : ms; }
  setHoldTime(ms) { this._holdTime = ms; }
  addEventListener(listener) { this._listener = listener; }
}

// ---------- Encoder ----------
class Encoder extends Lib {
  constructor(ctx, pin1, pin2) {
    super(ctx);
    const hal = ctx.hal;
    this._p1 = pin1; this._p2 = pin2;
    hal.pinMode(pin1, INPUT_PULLUP);
    hal.pinMode(pin2, INPUT_PULLUP);
    advance(ctx, 2000); // lets an RC filter charge through the pull-ups before the first read
    this._position = 0;
    this._state = (hal.digitalRead(pin1) ? 1 : 0) | (hal.digitalRead(pin2) ? 2 : 0);
    const b = boardOf(ctx);
    const canInterrupt = p => b.core !== 'avr' || (b.interrupts && p in b.interrupts);
    this._irq = 0;
    for (const p of [pin1, pin2]) {
      if (canInterrupt(p)) { hal.attachInterrupt(p, () => this._update(), CHANGE); this._irq++; }
    }
    if (this._irq < 2) {
      this._hint(this._irq === 0
        ? `Encoder pins ${pin1} and ${pin2} have no interrupts, so counts are only seen when read() is called and fast turns are missed. On an Uno use pins 2 and 3.`
        : `Only one Encoder pin has an interrupt, so it counts at half resolution or misses steps. On an Uno use pins 2 and 3 for both.`, 'info');
    }
  }
  /** One step of PJRC's state table: index = new pin2, new pin1, old pin2, old pin1. */
  _update() {
    const hal = this._hal;
    let s = this._state & 3;
    if (hal.digitalRead(this._p1)) s |= 4;
    if (hal.digitalRead(this._p2)) s |= 8;
    this._state = s >> 2;
    switch (s) {
      case 1: case 7: case 8: case 14: this._position++; break;
      case 2: case 4: case 11: case 13: this._position--; break;
      case 3: case 12: this._position += 2; break;
      case 6: case 9: this._position -= 2; break;
      default:
    }
    this._position |= 0;
  }
  read() {
    if (this._irq < 2) this._update();
    return this._position;
  }
  readAndReset() {
    if (this._irq < 2) this._update();
    const p = this._position;
    this._position = 0;
    return p;
  }
  write(p) { this._position = p | 0; }
}

// ---------- IRremote ----------
const PROTOCOLS = ['UNKNOWN', 'PULSE_WIDTH', 'PULSE_DISTANCE', 'APPLE', 'DENON', 'JVC', 'LG', 'LG2', 'NEC', 'NEC2', 'ONKYO', 'PANASONIC',
  'KASEIKYO', 'KASEIKYO_DENON', 'KASEIKYO_SHARP', 'KASEIKYO_JVC', 'KASEIKYO_MITSUBISHI', 'RC5', 'RC6', 'SAMSUNG', 'SAMSUNGLG',
  'SAMSUNG48', 'SHARP', 'SONY', 'BANG_OLUFSEN', 'BOSEWAVE', 'LEGO_PF', 'MAGIQUEST', 'WHYNTER', 'FAST'];
const FLAGS = { IRDATA_FLAGS_EMPTY: 0x00, IRDATA_FLAGS_IS_REPEAT: 0x01, IRDATA_FLAGS_IS_AUTO_REPEAT: 0x02, IRDATA_FLAGS_PARITY_FAILED: 0x04,
  IRDATA_FLAGS_TOGGLE_BIT: 0x08, IRDATA_FLAGS_EXTRA_INFO: 0x10, IRDATA_FLAGS_WAS_OVERFLOW: 0x40, IRDATA_FLAGS_IS_MSB_FIRST: 0x80, IRDATA_FLAGS_IS_LSB_FIRST: 0x00 };
const REPEAT = 0xffffffff;

const reverse32 = v => {
  let r = 0;
  for (let i = 0; i < 32; i++) { r = (r << 1) | (v & 1); v >>>= 1; }
  return r >>> 0;
};
/** NEC frame as received, LSB first: address, ~address (or address high byte), command, ~command. */
const necRaw = (address, command) => {
  const a = address > 0xff ? address & 0xffff : (address & 0xff) | ((~address & 0xff) << 8);
  return (a | ((command & 0xff) << 16) | ((~command & 0xff) << 24)) >>> 0;
};
const newIRData = () => ({ protocol: 0, address: 0, command: 0, extra: 0, numberOfBits: 0, flags: 0, decodedRawData: 0 });
const newResults = () => ({ value: 0, bits: 0, decode_type: 0, address: 0, command: 0, rawlen: 0 });

class IRrecv extends Lib {
  constructor(ctx, pin = -1) {
    super(ctx);
    this._pin = pin;
    this._enabled = false;
    this._held = null; // frame decoded and not yet released with resume()
    this.decodedIRData = newIRData();
  }
  begin(pin, ledFeedback = false) {
    this._pin = pin;
    this._hal.pinMode(pin, INPUT);
    this._enabled = true;
    this._held = null;
    if (ledFeedback) this._hint('IR LED feedback is not shown in the simulator; decoding works as normal.', 'info');
  }
  enableIRIn() {
    if (this._pin < 0) { this._hint('Call IrReceiver.begin(pin) (or create IRrecv irrecv(pin);) before enableIRIn().'); return; }
    this._hal.pinMode(this._pin, INPUT);
    this._enabled = true;
  }
  start() { this.enableIRIn(); }
  stop() { this._enabled = false; }
  end() { this._enabled = false; }
  disableIRIn() { this._enabled = false; }
  isIdle() { return this._held === null; }
  available() { return this._enabled && (this._held !== null || this._peekFrame()); }
  _poll() { return this._hal.protocol('ir', { pin: this._pin }, { op: 'poll' }) || null; }
  _peekFrame() {
    const f = this._poll();
    if (f) this._held = f;
    return !!f;
  }
  /** decode() → bool (new API), decode(&results) → bool (old API). */
  decode(results) {
    if (!this._enabled) {
      this._hint(this._pin < 0
        ? 'The IR receiver was never started. Add IrReceiver.begin(IR_PIN); to setup().'
        : 'The IR receiver is stopped. Call irrecv.enableIRIn(); (old API) or IrReceiver.begin(pin); in setup().');
      return false;
    }
    // Until resume() the receiver keeps the last frame: decoding again returns it again.
    const f = this._held || this._poll();
    if (!f) return false;
    this._held = f;
    const d = this.decodedIRData;
    const protocol = PROTOCOLS.indexOf(f.protocol || 'NEC');
    d.protocol = protocol < 0 ? 0 : protocol;
    d.address = f.address & 0xffff;
    d.command = f.command & 0xffff;
    d.extra = 0;
    if (f.repeat) {
      d.flags = FLAGS.IRDATA_FLAGS_IS_REPEAT;
      d.numberOfBits = 0;
      d.decodedRawData = 0;
    } else {
      d.flags = FLAGS.IRDATA_FLAGS_IS_LSB_FIRST;
      d.numberOfBits = 32;
      d.decodedRawData = f.raw !== undefined ? f.raw >>> 0 : necRaw(f.address, f.command);
    }
    const r = deref(results);
    if (r && typeof r === 'object') {
      r.decode_type = d.protocol;
      r.address = d.address;
      r.command = d.command;
      r.bits = d.numberOfBits;
      r.value = f.repeat ? REPEAT : reverse32(d.decodedRawData);
      r.rawlen = f.repeat ? 4 : 68;
    }
    return true;
  }
  /** Ready for the next frame. Frames that arrived while the last one was held are lost, as on the real receiver. */
  resume() {
    this._held = null;
    for (let i = 0; i < 64 && this._poll(); i++);
  }
  getProtocolString() { return PROTOCOLS[this.decodedIRData.protocol] || 'UNKNOWN'; }
  _short() {
    const d = this.decodedIRData, hex = v => `0x${(v >>> 0).toString(16).toUpperCase()}`;
    let s = `Protocol=${this.getProtocolString()} Address=${hex(d.address)} Command=${hex(d.command)}`;
    s += d.flags & FLAGS.IRDATA_FLAGS_IS_REPEAT ? ' Repeat' : ` Raw-Data=${hex(d.decodedRawData)} ${d.numberOfBits} bits LSB first`;
    return s;
  }
  printIRResultShort(stream) {
    const s = deref(stream);
    if (s && typeof s.println === 'function') s.println(this._short());
  }
  printIRResultMinimal(stream) {
    const s = deref(stream), d = this.decodedIRData;
    if (s && typeof s.print === 'function') s.print(`P=${this.getProtocolString()} A=0x${d.address.toString(16).toUpperCase()} C=0x${d.command.toString(16).toUpperCase()}`);
  }
  blink13(on) { if (on) this._hint('IR LED feedback is not shown in the simulator; decoding works as normal.', 'info'); }
}

const IR_LIB = {
  classes: {
    IRrecv: def(IRrecv, {
      begin: 'void', enableIRIn: 'void', start: 'void', stop: 'void', end: 'void', disableIRIn: 'void', isIdle: 'bool', available: 'bool',
      decode: 'bool', resume: 'void', getProtocolString: 'const char*', printIRResultShort: 'void', printIRResultMinimal: 'void',
      blink13: 'void',
    }, { fields: { decodedIRData: 'IRData' } }),
  },
  globals: { IrReceiver: { cls: 'IRrecv', create: ctx => perRun(ctx, 'IrReceiver', () => new IRrecv(ctx)) } },
  types: { decode_results: newResults, IRData: newIRData },
  constants: {
    ...Object.fromEntries(PROTOCOLS.map((p, i) => [p, i])), ...FLAGS, REPEAT,
    ENABLE_LED_FEEDBACK: true, DISABLE_LED_FEEDBACK: false, USE_DEFAULT_FEEDBACK_LED_PIN: 0,
  },
  doc: 'IR remote receiver: IrReceiver.begin(IR_PIN); if (IrReceiver.decode()) { IrReceiver.decodedIRData.command …; IrReceiver.resume(); }',
};

export const INPUT_LIBS = {
  'Keypad.h': {
    classes: {
      Keypad: def(Keypad, {
        begin: 'void', getKey: 'char', getKeys: 'bool', waitForKey: 'char', isPressed: 'bool', findInList: 'int', getState: 'KeyState',
        keyStateChanged: 'bool', numKeys: 'uint8_t', setDebounceTime: 'void', setHoldTime: 'void', addEventListener: 'void',
      }, { fields: { key: 'Key[]' } }),
    },
    functions: { makeKeymap: fn('char*', (ctx, keys) => flatKeymap(keys)) },
    constants: { NO_KEY, IDLE: KS.IDLE, PRESSED: KS.PRESSED, HOLD: KS.HOLD, RELEASED: KS.RELEASED, LIST_MAX, MAPSIZE: 10, OPEN: false, CLOSED: true },
    doc: 'Matrix keypad: Keypad pad = Keypad(makeKeymap(keys), rowPins, colPins, 4, 4); char k = pad.getKey(); if (k) …',
  },
  'Encoder.h': {
    classes: { Encoder: def(Encoder, { read: 'int32_t', readAndReset: 'int32_t', write: 'void' }) },
    doc: 'Rotary / motor encoder: Encoder enc(2, 3); long pos = enc.read(); (4 counts per detent on most knobs).',
  },
  'IRremote.hpp': IR_LIB,
  'IRremote.h': {
    ...IR_LIB,
    doc: 'IR remote receiver (classic API): IRrecv irrecv(11); decode_results results; irrecv.enableIRIn(); if (irrecv.decode(&results)) { results.value …; irrecv.resume(); }',
  },
};
