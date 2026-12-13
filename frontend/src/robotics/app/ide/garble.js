// Code workspace — what a serial monitor shows when its baud rate differs from the sketch's Serial.begin().
// Instead of inventing random garbage, the bytes are turned into the real 8N1 bit stream at the sender's rate
// (start bit, 8 data bits LSB first, stop bit) and re-sampled by a model of a UART receiver at the monitor's rate:
// it waits for a falling edge, checks the start bit in its middle, samples 8 data bits and the stop bit one bit time
// apart and hands the byte over even on a framing error (USB-serial chips do). Same input → same output, and at the
// same baud the bytes come back unchanged. Time runs in integer units of 1 / (2 · sent · rx) s so sample points that
// land exactly on a bit edge are decided the same way every time.

// the IDE's baud menu
export const BAUDS = [300, 1200, 2400, 4800, 9600, 19200, 31250, 38400, 57600, 74880, 115200, 230400, 250000, 460800, 500000, 921600, 1000000, 2000000];

const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
export const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

// true when no garbling happens (0 = rate unknown, e.g. Serial.begin() not called yet)
export const sameBaud = (a, b) => !a || !b || a === b;

// bytes sent at `sent` baud as a receiver at `rx` baud decodes them (the line idles high before and after)
export function resample(bytes, sent, rx) {
  const n = bytes.length;
  if (!n || sameBaud(sent, rx)) return Uint8Array.from(bytes);
  const g = gcd(Math.round(sent), Math.round(rx));
  const S = Math.round(sent) / g, R = Math.round(rx) / g;
  const Ts = 2 * R, Tr = 2 * S, half = S;          // one sent bit, one received bit, half a received bit
  const bits = n * 10;
  const bitAt = j => {                              // line level during global bit slot j
    if (j < 0 || j >= bits) return 1;
    const k = (j / 10) | 0, p = j - k * 10;
    if (p === 0) return 0;
    if (p === 9) return 1;
    return (bytes[k] >> (p - 1)) & 1;
  };
  const level = t => bitAt(Math.floor(t / Ts));
  const out = [];
  let t = 0;
  for (;;) {
    // next falling edge at or after t (levels only change on sent-bit boundaries)
    let j = Math.ceil(t / Ts), edge = -1;
    for (; j < bits; j++) if (bitAt(j) === 0 && bitAt(j - 1) === 1) { edge = j * Ts; break; }
    if (edge < 0) break;
    if (level(edge + half) !== 0) { t = edge + 1; continue; }        // glitch: not a real start bit
    let b = 0;
    for (let i = 0; i < 8; i++) if (level(edge + half + (i + 1) * Tr)) b |= 1 << i;
    out.push(b);
    t = edge + half + 9 * Tr;                                          // stop-bit sample; look for the next start after it
  }
  return Uint8Array.from(out);
}

// Bytes a monitor at the wrong rate received → the bytes it shows: control codes other than tab/newline/CR (mostly the
// NUL bytes a too-fast receiver reads from long start bits) become the replacement character's UTF-8 bytes, DEL is
// dropped.
export function cleanGarbage(bytes) {
  const clean = [];
  for (const b of bytes) {
    if (b < 0x20 && b !== 9 && b !== 10 && b !== 13) clean.push(0xef, 0xbf, 0xbd);
    else if (b !== 0x7f) clean.push(b);
  }
  return Uint8Array.from(clean);
}

// Displayable text of garbage bytes: UTF-8 with replacement characters for invalid sequences, as the IDE shows them
export const bytesToText = bytes => dec.decode(cleanGarbage(bytes));

// The Serial Monitor's decoder: the IDE decodes what arrives on the port as UTF-8, a stream at a time, so a character
// whose bytes arrive in two pieces is still one character, and a byte that is not valid UTF-8 (Serial.write(0xC8))
// shows as the replacement character '\uFFFD', never as a Latin-1 letter. One per open port; reset() when the stream
// starts over (the monitor was cleared, the port reopened).
export class Utf8Stream {
  constructor() { this.reset(); }
  reset() { this.dec = new TextDecoder('utf-8'); }
  // bytes (Uint8Array or numbers 0–255) → the text they complete; an unfinished character waits for the next piece
  push(bytes, garbage = false) {
    const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || [], x => x & 0xff);
    return this.dec.decode(garbage ? cleanGarbage(b) : b, { stream: true });
  }
  // the end of the stream: an unfinished character becomes '\uFFFD'
  end() { const t = this.dec.decode(); this.reset(); return t; }
}

// text the sketch printed at `sent` baud, as a monitor set to `rx` baud shows it
export function garble(text, sent, rx) {
  if (sameBaud(sent, rx) || !text) return text;
  return bytesToText(resample(enc.encode(text), sent, rx));
}

// text typed in the monitor at `rx` baud → the bytes the sketch's UART (at `sketch` baud) receives: the text's UTF-8
// bytes at the right rate, re-sampled garbage at another (a Uint8Array, so a garbage byte ≥ 0x80 stays one byte)
export function outgoingBytes(text, rx, sketch) {
  const bytes = enc.encode(String(text ?? ''));
  return sameBaud(sketch, rx) ? bytes : resample(bytes, rx, sketch);
}

// the same as text, one char per byte (bytes ≥ 0x80 are chars ≥ 0x80: do not UTF-8 encode the result again)
export function garbleOutgoing(text, rx, sketch) {
  if (sameBaud(sketch, rx) || !text) return text;
  return String.fromCharCode(...outgoingBytes(text, rx, sketch));
}
