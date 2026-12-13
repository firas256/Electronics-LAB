// HD44780 character-LCD controller, shared by the I2C backpack LCD (PCF8574) and the parallel LCD.
// Fed one bus write per E falling edge: latch(rs, rw, bus, tUs), bus = D7…D0 as an 8-bit number.
//
// Behaviour taken from the datasheet:
// - After power-on the controller is in 8-bit, 1-line mode with the display off. In 4-bit wiring D0–D3 are not connected
//   (internal pull-ups make them read 1), so the 0x3_ / 0x2_ init nibbles act as complete 8-bit function sets.
// - In 4-bit mode every command/data byte is two latches: high nibble first.
// - Clear and Home take 1.52 ms, everything else 37 µs; writes that arrive while the controller is busy are lost
//   (like the real chip — libraries wait long enough).
// - DDRAM in 2-line mode: line 1 = 0x00–0x27, line 2 = 0x40–0x67 (40 characters each). A 20×4 panel shows
//   row 3 = 0x14…, row 4 = 0x54… (the second half of each line). In 1-line mode the address space is 0x00–0x4F.
// - Before the 2-line function set the first row shows a line of solid blocks (contrast is set for 2-line drive).

const BLOCK = 0xff;

export class HD44780 {
  constructor(cols, rows) {
    this.cols = cols; this.rows = rows;
    this.ddram = new Uint8Array(128);
    this.cgram = new Uint8Array(64);
    this.powerOn(0);
  }
  powerOn(tUs) {
    this.ddram.fill(0x20);
    this.cgram.fill(0);
    this.ac = 0; this.cg = false; this.inc = true; this.shiftOnWrite = false;
    this.displayOn = false; this.cursorOn = false; this.blinkOn = false;
    this.eightBit = true; this.twoLine = false; this.inited = false;
    this.shift = 0; this.nibble = null;
    this.busyUntil = tUs + 15000;      // internal reset after power-up
    this.version = (this.version || 0) + 1;
  }
  // one E falling edge
  latch(rs, rw, bus, tUs) {
    if (rw) { if (!this.eightBit) this.nibble = this.nibble === null ? 0 : null; return; }   // reads: keep nibble sync
    if (tUs < this.busyUntil) return;
    if (this.eightBit) { this.exec(rs, bus & 0xff, tUs); return; }
    const nib = (bus >> 4) & 0x0f;
    if (this.nibble === null) { this.nibble = nib; return; }
    const b = (this.nibble << 4) | nib;
    this.nibble = null;
    this.exec(rs, b, tUs);
  }
  advance() {
    if (this.cg) { this.ac = (this.ac + (this.inc ? 1 : -1)) & 0x3f; return; }
    let a = this.ac + (this.inc ? 1 : -1);
    if (this.twoLine) {
      if (this.inc) { if (a === 0x28) a = 0x40; else if (a === 0x68) a = 0x00; }
      else { if (a === -1) a = 0x67; else if (a === 0x3f) a = 0x27; }
    } else if (a > 0x4f) a = 0; else if (a < 0) a = 0x4f;
    this.ac = a;
  }
  exec(rs, b, tUs) {
    let busy = 37;
    if (rs) {
      if (this.cg) this.cgram[this.ac & 0x3f] = b & 0x1f;
      else this.ddram[this.ac & 0x7f] = b;
      this.advance();
      if (this.shiftOnWrite && !this.cg) this.shift += this.inc ? 1 : -1;
    } else if (b & 0x80) { this.ac = b & 0x7f; this.cg = false; }
    else if (b & 0x40) { this.ac = b & 0x3f; this.cg = true; }
    else if (b & 0x20) {
      this.eightBit = !!(b & 0x10);
      this.twoLine = !!(b & 0x08);
      this.inited = true;
      if (this.eightBit) this.nibble = null;
    } else if (b & 0x10) {
      const right = !!(b & 0x04);
      if (b & 0x08) this.shift += right ? -1 : 1;          // display shift: content moves right → window moves left
      else { const keep = this.inc; this.inc = right; this.advance(); this.inc = keep; }
    } else if (b & 0x08) { this.displayOn = !!(b & 4); this.cursorOn = !!(b & 2); this.blinkOn = !!(b & 1); }
    else if (b & 0x04) { this.inc = !!(b & 2); this.shiftOnWrite = !!(b & 1); }
    else if (b & 0x02) { this.ac = 0; this.shift = 0; this.cg = false; busy = 1520; }
    else if (b & 0x01) { this.ddram.fill(0x20); this.ac = 0; this.shift = 0; this.inc = true; this.cg = false; busy = 1520; }
    this.busyUntil = tUs + busy;
    this.version++;
  }
  // DDRAM address shown at (row, col)
  addrAt(row, col) {
    if (!this.twoLine) {
      if (row !== 0) return -1;
      return ((col + this.shift) % 80 + 80) % 80;
    }
    const line = row & 1, half = this.rows > 2 && row >= 2 ? 20 : 0;
    return (line ? 0x40 : 0) + (((half + col + this.shift) % 40) + 40) % 40;
  }
  // text rows (raw character codes as a string), cursor position
  render() {
    const text = [];
    let cursor = { col: 0, row: 0, on: false, blink: false };
    for (let r = 0; r < this.rows; r++) {
      let s = '';
      for (let c = 0; c < this.cols; c++) {
        const a = this.addrAt(r, c);
        if (!this.inited && r === 0) s += String.fromCharCode(BLOCK);
        else s += a < 0 ? ' ' : String.fromCharCode(this.ddram[a]);
        if (a === this.ac && !this.cg) cursor = { col: c, row: r, on: this.cursorOn, blink: this.blinkOn };
      }
      text.push(s);
    }
    return { text, cursor, on: this.displayOn || !this.inited };
  }
}
