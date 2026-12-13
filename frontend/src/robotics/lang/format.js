// R-lang — number and text formatting exactly like the Arduino cores:
// Print::printNumber / printFloat (the same algorithm as Print.cpp, in the board's double precision),
// avr-libc / newlib printf (on AVR "%f" prints "?" because the default vfprintf has no float support),
// dtostrf, itoa/ltoa/utoa. Pure functions: no runtime state.

// Print::printNumber: digits above 9 are uppercase, base < 2 means base 10. n is a non-negative number or BigInt.
function printNumber(n, base) {
  if (base < 2) base = 10;
  return n.toString(base).toUpperCase();
}

// Print::print(long n, int base) for signed values up to 32 bits
export function printSigned(v, base) {
  if (base === 0) return String.fromCharCode(v & 255);
  if (base === 10) return String(v);
  return printNumber(v >>> 0, base);
}

// Print::print(unsigned long n, int base)
export function printUnsigned(v, base) {
  if (base === 0) return String.fromCharCode(v & 255);
  return printNumber(v, base === 10 ? 10 : base);
}

// Print::print(long long / unsigned long long, base) (ESP32 and other 32-bit cores). v is a BigInt.
export function printBig(v, base, signed) {
  if (base === 0) return String.fromCharCode(Number(v & 255n));
  if (base === 10 || base < 2) return v.toString();
  return printNumber(signed ? BigInt.asUintN(64, v) : v, base);
}

// Print::printFloat — rounding by adding 0.5·10^-digits, then digits peeled off one by one.
// f32: the board's double is a 32-bit float (AVR), so every step rounds to float like the real chip.
export function printFloat(x, digits, f32) {
  const R = f32 ? Math.fround : v => v;
  x = R(x);
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return 'inf';
  if (x > 4294967040.0 || x < -4294967040.0) return 'ovf';
  let s = '';
  if (x < 0) { s = '-'; x = -x; }
  digits &= 255;
  let rounding = 0.5;
  for (let i = 0; i < digits; i++) rounding = R(rounding / 10);
  x = R(x + rounding);
  const intPart = Math.floor(x);
  let rem = R(x - intPart);
  s += String(intPart);
  if (digits > 0) s += '.';
  while (digits-- > 0) {
    rem = R(rem * 10);
    const d = Math.trunc(rem);
    s += String(d);
    rem = R(rem - d);
  }
  return s;
}

// avr-libc dtostrf(val, width, prec, buf): "%*.*f"; negative width left-aligns
export function dtostrf(v, width, prec, f32) {
  let s;
  if (f32) v = Math.fround(v);
  if (Number.isNaN(v)) s = 'nan';
  else if (!Number.isFinite(v)) s = v < 0 ? '-inf' : 'inf';
  else s = Math.abs(v) < 1e21 ? v.toFixed(Math.max(0, Math.min(prec & 255, 100))) : String(v);
  const w = Math.abs(width);
  if (s.length < w) s = width < 0 ? s.padEnd(w) : s.padStart(w);
  return s;
}

// avr-libc itoa/ltoa/utoa/ultoa: lowercase digits; only radix 10 prints a minus sign, other radixes show the
// two's-complement bits of the `bits`-wide value.
export function itoa(v, radix, bits, signed) {
  if (radix < 2 || radix > 36) return '';
  if (signed && radix === 10) return String(v);
  const u = bits >= 32 ? v >>> 0 : v & ((1 << bits) - 1);
  return u.toString(radix);
}

// strtol/atol: leading spaces, sign, digits in the base; saturates at the long range
export function strtol(s, base = 10, bits = 32) {
  const m = /^[ \t\n\r\f\v]*([+-]?)(0[xX])?([0-9a-zA-Z]*)/.exec(s);
  if (!base) base = m[2] ? 16 : (m[3][0] === '0' ? 8 : 10);
  else if (base !== 16 && m[2]) return { v: 0, end: s.indexOf('0') + 1 };
  let v = 0, k = 0;
  for (; k < m[3].length; k++) {
    const d = parseInt(m[3][k], 36);
    if (Number.isNaN(d) || d >= base) break;
    v = v * base + d;
  }
  if (!k && !m[2]) return { v: 0, end: 0 };
  if (m[1] === '-') v = -v;
  const max = 2 ** (bits - 1);
  v = Math.max(-max, Math.min(max - 1, v));
  return { v, end: m[0].length - (m[3].length - k) };
}

// strtod/atof
export function strtod(s) {
  const m = /^[ \t\n\r\f\v]*([+-]?(?:inf(?:inity)?|nan|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?))/i.exec(s);
  if (!m) return { v: 0, end: 0 };
  const t = m[1].toLowerCase();
  const v = t.includes('inf') ? (t[0] === '-' ? -Infinity : Infinity) : t.includes('nan') ? NaN : parseFloat(t);
  return { v, end: m[0].length };
}

// ---- printf ----
// One conversion spec: { flags, width ('*'|number|null), prec ('*'|number|null), len ('hh','h','l','ll',''), conv, text }
export function parseFormat(fmt) {
  const out = [];
  const re = /%([-+ #0]*)(\*|\d+)?(?:\.(\*|\d*))?(hh|h|ll|l|L|z|j|t)?([diouxXcsfFeEgGpSn%])?/g;
  let m;
  while ((m = re.exec(fmt))) {
    out.push({ at: m.index, end: re.lastIndex, flags: m[1], width: m[2] === '*' ? '*' : m[2] ? +m[2] : null,
      prec: m[3] === undefined ? null : m[3] === '*' ? '*' : +(m[3] || 0), len: m[4] || '', conv: m[5] || '', text: m[0] });
  }
  return out;
}

// What GCC's -Wformat expects for a conversion (for compile warnings). Returns { kind: 'int'|'float'|'str'|'ptr'|'char', rank, name }
export function expectedArg(spec) {
  const c = spec.conv;
  if ('diouxX'.includes(c)) {
    const uns = c !== 'd' && c !== 'i';
    const rank = { hh: 1, h: 2, '': 3, l: 4, ll: 5, z: 3, j: 5, t: 3 }[spec.len] ?? 3;
    const base = ['char', 'short int', 'int', 'long int', 'long long int'][rank - 1];
    const name = uns ? (rank === 1 ? 'unsigned char' : rank === 2 ? 'short unsigned int' : rank === 3 ? 'unsigned int' : rank === 4 ? 'long unsigned int' : 'long long unsigned int') : (rank === 1 ? 'signed char' : base);
    return { kind: 'int', rank: Math.max(rank, 3), name };
  }
  if (c === 'c') return { kind: 'int', rank: 3, name: 'int' };
  if ('fFeEgG'.includes(c)) return { kind: 'float', name: 'double' };
  if (c === 's' || c === 'S') return { kind: 'str', name: 'char*' };
  if (c === 'p') return { kind: 'ptr', name: 'void*' };
  return null;
}

// Build the varargs byte stream like the real ABI: every argument occupies its promoted size, little-endian.
// args: [[kind, value]] with kind 'i2','u2','i4','u4','i8','u8','f4','f8','p2','p4' (pointer: value = JS string or null)
function vaStream(args) {
  const bytes = [];
  const ptrs = new Map();
  let fake = 0x0300;
  const push = (v, n) => { for (let k = 0; k < n; k++) bytes.push(Number((BigInt.asUintN(64, BigInt(v)) >> BigInt(8 * k)) & 255n)); };
  const dv = new DataView(new ArrayBuffer(8));
  for (const [kind, v] of args) {
    const n = +kind[1];
    if (kind[0] === 'i' || kind[0] === 'u') push(typeof v === 'bigint' ? v : Math.trunc(v), n);
    else if (kind[0] === 'f') {
      if (n === 4) { dv.setFloat32(0, v, true); for (let k = 0; k < 4; k++) bytes.push(dv.getUint8(k)); }
      else { dv.setFloat64(0, v, true); for (let k = 0; k < 8; k++) bytes.push(dv.getUint8(k)); }
    } else {
      let addr = 0;
      if (v !== null && v !== undefined) { addr = fake; fake += 0x40; ptrs.set(addr, v); }
      push(addr, n);
    }
  }
  let pos = 0;
  const take = (n, signed) => {
    let v = 0n;
    for (let k = 0; k < n; k++) v |= BigInt(bytes[pos + k] ?? 0) << BigInt(8 * k);
    pos += n;
    return signed ? BigInt.asIntN(8 * n, v) : v;
  };
  const takeFloat = n => {
    for (let k = 0; k < n; k++) dv.setUint8(k, bytes[pos + k] ?? 0);
    pos += n;
    return n === 4 ? dv.getFloat32(0, true) : dv.getFloat64(0, true);
  };
  return { take, takeFloat, ptr: a => ptrs.get(Number(a)) };
}

function pad(s, spec, numeric) {
  const w = spec.width || 0;
  if (s.length >= w) return s;
  if (spec.flags.includes('-')) return s.padEnd(w);
  if (numeric && spec.flags.includes('0') && spec.prec === null) {
    const sign = /^[+\- ]|^0[xX]/.exec(s)?.[0] || '';
    return sign + s.slice(sign.length).padStart(w - sign.length, '0');
  }
  return s.padStart(w);
}

function fmtExp(v, prec, upper) {
  let s = v.toExponential(prec);
  s = s.replace(/e([+-])(\d)$/, 'e$10$2');
  return upper ? s.toUpperCase() : s;
}

function fmtG(v, prec, spec) {
  const P = prec === 0 ? 1 : prec;
  if (v === 0) return spec.flags.includes('#') ? (0).toFixed(P - 1) : '0';
  const X = parseInt(v.toExponential(P - 1).split('e')[1], 10);
  let s = P > X && X >= -4 ? v.toFixed(P - 1 - X) : fmtExp(v, P - 1, spec.conv === 'G');
  if (!spec.flags.includes('#')) {
    const [mant, exp = ''] = s.split(/(?=[eE])/);
    s = (mant.includes('.') ? mant.replace(/0+$/, '').replace(/\.$/, '') : mant) + exp;
  }
  return s;
}

// sprintf. abi = { intBytes, ptrBytes, floatOk } ; floatOk false on AVR (prints "?")
export function sprintf(fmt, args, abi) {
  const va = vaStream(args);
  let out = '', last = 0;
  const intB = abi.intBytes, longB = 4;
  for (const spec of parseFormat(fmt)) {
    out += fmt.slice(last, spec.at);
    last = spec.end;
    if (spec.conv === '%') { out += '%'; continue; }
    if (spec.width === '*') { const w = Number(va.take(intB, true)); spec.width = Math.abs(w); if (w < 0) spec.flags += '-'; }
    if (spec.prec === '*') { const pr = Number(va.take(intB, true)); spec.prec = pr < 0 ? null : pr; }
    const c = spec.conv;
    if (!c) { out += spec.text; continue; }
    if ('diuoxX'.includes(c)) {
      const n = spec.len === 'll' || spec.len === 'j' ? 8 : spec.len === 'l' ? longB : intB;
      const signed = c === 'd' || c === 'i';
      let v = va.take(n, signed);
      if (spec.len === 'hh') v = signed ? BigInt.asIntN(8, v) : BigInt.asUintN(8, v);
      else if (spec.len === 'h') v = signed ? BigInt.asIntN(16, v) : BigInt.asUintN(16, v);
      const neg = v < 0n;
      let digits = (neg ? -v : v).toString(c === 'o' ? 8 : c === 'x' || c === 'X' ? 16 : 10);
      if (c === 'X') digits = digits.toUpperCase();
      if (spec.prec !== null) digits = spec.prec === 0 && v === 0n ? '' : digits.padStart(spec.prec, '0');
      let pre = neg ? '-' : signed && spec.flags.includes('+') ? '+' : signed && spec.flags.includes(' ') ? ' ' : '';
      if (spec.flags.includes('#') && v !== 0n) pre += c === 'o' ? '0' : c === 'x' ? '0x' : c === 'X' ? '0X' : '';
      out += pad(pre + digits, spec, true);
      continue;
    }
    if (c === 'c') { out += pad(String.fromCharCode(Number(va.take(intB, false) & 255n)), spec, false); continue; }
    if (c === 's' || c === 'S') {
      const a = va.take(abi.ptrBytes, false);
      let s = a === 0n ? '(null)' : (va.ptr(a) ?? '');
      if (spec.prec !== null) s = s.slice(0, spec.prec);
      out += pad(s, spec, false);
      continue;
    }
    if (c === 'p') { const a = va.take(abi.ptrBytes, false); out += pad('0x' + a.toString(16), spec, false); continue; }
    if ('fFeEgG'.includes(c)) {
      const v = va.takeFloat(abi.floatOk ? 8 : 4);
      if (!abi.floatOk) { out += pad('?', spec, false); continue; }
      const prec = spec.prec ?? 6;
      let s;
      if (Number.isNaN(v)) s = c === c.toUpperCase() ? 'NAN' : 'nan';
      else if (!Number.isFinite(v)) s = (v < 0 ? '-' : '') + (c === c.toUpperCase() ? 'INF' : 'inf');
      else if (c === 'f' || c === 'F') s = Math.abs(v) < 1e21 ? v.toFixed(Math.min(prec, 100)) : String(v);
      else if (c === 'e' || c === 'E') s = fmtExp(v, Math.min(prec, 100), c === 'E');
      else s = fmtG(v, Math.min(prec, 100), spec);
      if (v >= 0 && spec.flags.includes('+')) s = '+' + s;
      else if (v >= 0 && spec.flags.includes(' ')) s = ' ' + s;
      out += pad(s, spec, true);
      continue;
    }
    if (c === 'n') continue;
    out += spec.text;
  }
  return out + fmt.slice(last);
}

// sscanf: reads `s` by the format; returns { n: conversions stored (or -1 when the text ended first), out: [values] }.
// Values come in argument order: numbers, or text for %s / %c / %[…]. avr: %f reads a float like avr-libc (no %lf difference).
export function sscanf(s, fmt) {
  const out = [];
  let i = 0, n = 0, k = 0;
  const space = c => c === ' ' || (c >= '\t' && c <= '\r');
  while (k < fmt.length) {
    const f = fmt[k];
    if (space(f)) { while (space(s[i])) i++; k++; continue; }
    if (f !== '%' || fmt[k + 1] === '%') {
      if (f === '%') k++;
      if (s[i] !== fmt[k]) return { n: i >= s.length && !n ? -1 : n, out };
      i++; k++;
      continue;
    }
    const m = /^%(\*)?(\d+)?(hh|h|ll|l|L|z|j)?(\[\^?\]?[^\]]*\]|[diouxXcsfFeEgGn])/.exec(fmt.slice(k));
    if (!m) return { n, out };
    k += m[0].length;
    const skip = !!m[1], width = m[2] ? +m[2] : Infinity, conv = m[4];
    if (conv === 'n') { if (!skip) out.push(i); continue; }
    if (conv !== 'c' && conv[0] !== '[') while (space(s[i])) i++;
    if (i >= s.length) return { n: n ? n : -1, out };
    const rest = s.slice(i, i + (width === Infinity ? s.length : width));
    let v, used;
    if (conv === 'c') { used = Math.min(width === Infinity ? 1 : width, rest.length); v = rest.slice(0, used); }
    else if (conv === 's') { used = 0; while (used < rest.length && !space(rest[used])) used++; v = rest.slice(0, used); }
    else if (conv[0] === '[') {
      const neg = conv[1] === '^';
      const body = conv.slice(neg ? 2 : 1, -1);
      const set = new Set();
      for (let j = 0; j < body.length; j++) {
        if (body[j + 1] === '-' && j + 2 < body.length) { for (let c = body.charCodeAt(j); c <= body.charCodeAt(j + 2); c++) set.add(String.fromCharCode(c)); j += 2; }
        else set.add(body[j]);
      }
      used = 0; while (used < rest.length && set.has(rest[used]) !== neg) used++;
      v = rest.slice(0, used);
    } else if ('eEfFgG'.includes(conv)) { const r = strtod(rest); used = r.end; v = r.v; }
    else {
      const base = conv === 'x' || conv === 'X' ? 16 : conv === 'o' ? 8 : conv === 'i' ? 0 : 10;
      const r = strtol(rest, base, 64);
      used = r.end; v = r.v;
    }
    if (!used) return { n, out };
    i += used;
    if (!skip) { out.push(v); n++; }
  }
  return { n, out };
}
