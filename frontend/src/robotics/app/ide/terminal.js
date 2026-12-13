// Code workspace — the Serial Monitor's data side, free of React and the DOM:
// - Terminal: received text split into lines, each stamped with the wall-clock time its first character arrived
//   (like the IDE's timestamps), capped so 10 000 lines per second never pile up ("older lines trimmed").
// - MonitorTap: reads one board's sim serial log (sim.serial(devId)) and tells which baud rate each new piece was
//   sent at. Text that arrives through the sim's 'serial' events is the sketch's Serial output (at the sketch's
//   Serial.begin rate); anything else that appears in the log is the chip's own boot ROM talking (the ESP32 family
//   prints its boot log at 115 200 baud), so a monitor set to another rate shows it garbled, exactly like a real one.
//   When the sim's 'serial' event carries the raw bytes the sketch sent ({ text, bytes }), the pieces carry them too
//   and the monitor decodes them itself (show() with a Utf8Stream), like the IDE decodes what arrives on the port.

import { resample, sameBaud, enc, Utf8Stream } from './garble.js';

export const MAX_LINES = 5000;
const MAX_LINE_LEN = 4000;
const TAIL = 64;

export function fmtStamp(ms) {
  const d = new Date(ms);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export class Terminal {
  constructor({ maxLines = MAX_LINES, onLine = null } = {}) {
    this.maxLines = maxLines;
    this.onLine = onLine;        // called with each completed line (the plotter listens)
    this.clear();
  }

  clear() {
    this.lines = [];             // [{ t, text }]; the last one may still be growing (this.open)
    this.open = false;
    this.trimmed = 0;            // lines dropped from the top so far
    this.version = 0;
  }

  write(text, now = Date.now()) {
    if (!text) return;
    const parts = text.split('\n');
    parts.forEach((raw, i) => {
      const piece = raw.replace(/\r/g, '');
      if (i > 0) {                                   // a newline ended the current line
        if (this.open) this.finish();
        else { this.lines.push({ t: now, text: '' }); this.finish(); }
      }
      if (!piece) return;
      if (!this.open) { this.lines.push({ t: now, text: '' }); this.open = true; }
      const cur = this.lines[this.lines.length - 1];
      cur.text += piece;
      while (cur.text.length > MAX_LINE_LEN) {       // a line that never ends (garbage at a wrong baud) wraps
        const rest = cur.text.slice(MAX_LINE_LEN);
        cur.text = cur.text.slice(0, MAX_LINE_LEN);
        this.finish();
        this.lines.push({ t: now, text: rest });
        this.open = true;
      }
    });
    if (this.lines.length > this.maxLines * 1.2) {
      const drop = this.lines.length - this.maxLines;
      this.lines.splice(0, drop);
      this.trimmed += drop;
    }
    this.version++;
  }

  finish() {
    this.open = false;
    this.onLine?.(this.lines[this.lines.length - 1].text);
  }

  // all lines as text (Copy), with "hh:mm:ss.mmm -> " stamps when asked
  text(stamps = false) {
    return this.lines.map(l => (stamps ? `${fmtStamp(l.t)} -> ${l.text}` : l.text)).join('\n');
  }
}

export class MonitorTap {
  // mon: the sim's monitor of one board ({ text, baud }); romBaud: the boot ROM's rate (0 when it prints nothing)
  constructor(mon, romBaud = 0) {
    this.mon = mon;
    this.romBaud = romBaud;
    this.sync();
  }

  // start from the current end of the log (what was printed before the port opened is not shown)
  sync() {
    const t = this.mon.text;
    this.len = t.length;
    this.tail = t.slice(-TAIL);
  }

  // text appended since the last look, or null when the log was cleared or trimmed (then start over at its end)
  fresh(atLeast = 0) {
    const t = this.mon.text;
    const ok = t.length >= this.len + atLeast && t.startsWith(this.tail, this.len - this.tail.length);
    const out = ok ? t.slice(this.len) : null;
    this.len = t.length;
    this.tail = t.slice(-TAIL);
    return out;
  }

  // the sim emitted 'serial' with the sketch's text (and the raw bytes it sent, when the sim gives them) → pieces
  // [{ text, bytes?, baud }]
  onSerial(text, bytes = null) {
    const pieces = [];
    const all = this.fresh(text.length);
    if (all !== null && all.length > text.length && all.endsWith(text)) {
      pieces.push({ text: all.slice(0, all.length - text.length), baud: this.romBaud || this.mon.baud });
    }
    pieces.push(bytes && bytes.length != null ? { text, bytes, baud: this.mon.baud } : { text, baud: this.mon.baud });
    return pieces;
  }

  // anything else the log gained (boot ROM messages after a reset) → pieces
  poll() {
    const all = this.fresh();
    return all ? [{ text: all, baud: this.romBaud || this.mon.baud }] : [];
  }
}

// What a monitor at `rx` baud shows for these pieces. Each piece is turned back into the bytes that went over the
// wire (its raw bytes, else its text as UTF-8), re-sampled when the rates differ (garbage), and decoded as UTF-8 by
// `dec`: pass the port's own Utf8Stream so characters split between pieces stay whole; without one the text is
// decoded on its own and finished.
export function show(pieces, rx, dec = null) {
  const d = dec || new Utf8Stream();
  let out = '';
  for (const p of pieces || []) {
    const bytes = p.bytes ? Uint8Array.from(p.bytes, x => x & 0xff) : enc.encode(String(p.text ?? ''));
    if (!bytes.length) continue;
    const same = sameBaud(p.baud, rx);
    out += d.push(same ? bytes : resample(bytes, p.baud, rx), !same);
  }
  return dec ? out : out + d.end();
}
