// Phone — bytes and text: UTF-8, hex and uint8 lists, message escapes, clock formatting and the terminal log.
// Pure JavaScript (no DOM, no React) so it runs in the Node tests.

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

/** Anything a link can carry → Uint8Array (strings are UTF-8 encoded). */
export function toBytes(x) {
  if (x instanceof Uint8Array) return x;
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  if (Array.isArray(x)) return Uint8Array.from(x, v => v & 0xff);
  return encoder.encode(x == null ? '' : String(x));
}

/** Bytes → text. Invalid UTF-8 shows as U+FFFD, like a real terminal app. */
export const bytesToText = bytes => decoder.decode(toBytes(bytes));

export const toHex = (bytes, sep = ' ') => Array.from(toBytes(bytes), b => b.toString(16).toUpperCase().padStart(2, '0')).join(sep);
const formatUint8 = bytes => Array.from(toBytes(bytes)).join(', ');

/** "48 65 6C", "0x48,0x65", "48656C" → bytes. */
export function parseHex(str) {
  const clean = String(str).replace(/0x/gi, '').replace(/[\s,:;-]+/g, '');
  if (!clean) return { ok: false, error: 'Type some hex bytes first, like 48 69.' };
  const bad = clean.match(/[^0-9a-f]/i);
  if (bad) return { ok: false, error: `"${bad[0]}" is not a hex digit. Use 0–9 and A–F, like 0A 1F.` };
  if (clean.length % 2) return { ok: false, error: 'Hex needs pairs of digits, like 0A 1F (one byte = two digits).' };
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return { ok: true, bytes };
}

/** "72, 101 255" → bytes (each 0–255). */
export function parseUint8List(str) {
  const parts = String(str).split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) return { ok: false, error: 'Type one or more numbers from 0 to 255, like 90 or 1, 2, 3.' };
  const bytes = new Uint8Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!/^\d+$/.test(p)) return { ok: false, error: `"${p}" is not a whole number. Use numbers from 0 to 255.` };
    const v = Number(p);
    if (v > 255) return { ok: false, error: `${v} does not fit in one byte. Each number must be 0–255.` };
    bytes[i] = v;
  }
  return { ok: true, bytes };
}

export const VALUE_FORMATS = [
  { id: 'text', label: 'Text' },
  { id: 'hex', label: 'Hex' },
  { id: 'uint8', label: 'Bytes' },
];

/** Typed value in a format → { ok, bytes } | { ok: false, error }. Text accepts the escapes of unescapeMsg. */
export function encodeAs(format, str) {
  if (format === 'hex') return parseHex(str);
  if (format === 'uint8') return parseUint8List(str);
  return { ok: true, bytes: toBytes(unescapeMsg(str)) };
}

export function decodeAs(format, bytes) {
  if (format === 'hex') return toHex(bytes);
  if (format === 'uint8') return formatUint8(bytes);
  return escapeMsg(bytesToText(bytes));
}

/** Control characters made visible for one-line fields: "F\n" → "F\\n". */
export function escapeMsg(str) {
  let out = '';
  for (const ch of String(str)) {
    const c = ch.codePointAt(0);
    if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (c < 0x20 || c === 0x7f) out += '\\x' + c.toString(16).toUpperCase().padStart(2, '0');
    else out += ch;
  }
  return out;
}

/** The inverse of escapeMsg: \n \r \t \0 \\ \xNN. Unknown escapes are kept as typed. */
export function unescapeMsg(str) {
  return String(str).replace(/\\(x[0-9a-fA-F]{2}|[nrt0\\])/g, (m, e) => {
    if (e[0] === 'x') return String.fromCharCode(parseInt(e.slice(1), 16));
    return { n: '\n', r: '\r', t: '\t', 0: '\0', '\\': '\\' }[e];
  });
}

export const LINE_ENDINGS = [
  { id: 'none', label: 'None', s: '' },
  { id: 'lf', label: 'LF \\n', s: '\n' },
  { id: 'cr', label: 'CR \\r', s: '\r' },
  { id: 'crlf', label: 'CR+LF', s: '\r\n' },
];
export const lineEnding = id => (LINE_ENDINGS.find(l => l.id === id) || LINE_ENDINGS[1]).s;

const pad = (n, w = 2) => String(Math.floor(n)).padStart(w, '0');

/** Milliseconds since midnight → "14:05" or "14:05:09.250". */
export function fmtClock(ms, withSeconds = false) {
  const day = 86400000;
  const t = ((Math.floor(ms) % day) + day) % day;
  const h = t / 3600000, m = (t / 60000) % 60, s = (t / 1000) % 60;
  return withSeconds ? `${pad(h)}:${pad(m)}:${pad(s)}.${pad(t % 1000, 3)}` : `${pad(h)}:${pad(m)}`;
}

/** Bytes → base64 (for data: URLs of images served by the board). */
export function toBase64(bytes) {
  const b = toBytes(bytes);
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += A[(n >> 18) & 63] + A[(n >> 12) & 63] + (i + 1 < b.length ? A[(n >> 6) & 63] : '=') + (i + 2 < b.length ? A[n & 63] : '=');
  }
  return out;
}

/**
 * Terminal log: what the phone sent (tx), received (rx) and status notes (sys), with simulated timestamps.
 * Received bytes gather into one entry until a newline arrives, like a serial terminal app; sending closes the
 * current received line. Capped so a chatty robot never slows the page.
 */
export class TermLog {
  constructor(max = 1500) {
    this.max = max;
    this.entries = [];
    this.trimmed = 0;
    this.version = 0;
    this.seq = 0;
    this.listeners = new Set();
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { this.version++; for (const fn of this.listeners) fn(this); }
  push(dir, data, t) {
    const bytes = data == null ? null : toBytes(data);
    if (dir === 'rx') {
      let open = this.entries[this.entries.length - 1];
      let start = 0;
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] !== 0x0a) continue;
        open = this.append(open, bytes.subarray(start, i + 1), t);
        open.open = false;
        open = null;
        start = i + 1;
      }
      if (start < bytes.length) this.append(open, bytes.subarray(start), t);
    } else {
      this.closeRx();
      this.add({ dir, t, bytes, text: dir === 'sys' ? String(data) : null });
    }
    this.emit();
  }
  /** append to the open received line or start a new one */
  append(open, chunk, t) {
    if (open && open.dir === 'rx' && open.open) {
      const b = new Uint8Array(open.bytes.length + chunk.length);
      b.set(open.bytes);
      b.set(chunk, open.bytes.length);
      open.bytes = b;
      return open;
    }
    return this.add({ dir: 'rx', t, bytes: Uint8Array.from(chunk), open: true });
  }
  add(e) {
    e.id = ++this.seq;
    this.entries.push(e);
    if (this.entries.length > this.max) {
      const n = this.entries.length - this.max;
      this.entries.splice(0, n);
      this.trimmed += n;
    }
    return e;
  }
  closeRx() {
    const last = this.entries[this.entries.length - 1];
    if (last && last.open) last.open = false;
  }
  clear() { this.entries = []; this.trimmed = 0; this.emit(); }
}

/** One log entry as display text: line endings dropped, other control characters made visible. */
export function entryText(e) {
  if (e.dir === 'sys') return e.text;
  return escapeMsg(bytesToText(e.bytes).replace(/\r?\n$/, '').replace(/\r$/, ''));
}
