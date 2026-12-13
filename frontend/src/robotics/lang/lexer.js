// R-lang — lexer. Turns sketch source into tokens with 1-based line/column positions.
// Text inside string and character literals is stored as a "byte string": every JS char code is one byte (0–255),
// UTF-8 encoded exactly as avr-gcc would store it, so "°C" is 3 bytes long like on the real board.

const OPS = [
  '>>=', '<<=', '...', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=',
  '&=', '|=', '^=', '::', '##',
  '+', '-', '*', '/', '%', '<', '>', '=', '!', '&', '|', '^', '~', '?', ':', ';', ',', '.', '(', ')', '[', ']', '{', '}', '#',
];

// notes: GCC's "note:" lines that follow the error, each { line, col, msg } (see diagSite)
export class CompileError extends Error {
  constructor(line, col, msg, notes) { super(msg); this.line = line; this.col = col; if (notes?.length) this.notes = notes; }
}

// Where GCC reports a problem found at a token, or at an AST node made from one (parser pos() copies the fields).
// A token from a macro expansion keeps `line`/`col` at the place in the sketch where the outermost macro was used (the
// runtime's line numbers stay there), and also carries:
//   org  where its text was written: { line, col, len, file }. In the #define line for a token of a macro body, in the
//        sketch for a macro argument. `file` is set ('Arduino.h', 'FastLED.h' …) when the text is in a header the sketch
//        cannot show.
//   mx   the expansion trace, innermost macro first: { mac, at, def, arg } — `at` is where that macro was used, `def`
//        where in its definition the token comes from (for an argument, where the parameter is used), `arg` marks an
//        argument.
// Like GCC (tree-diagnostic.cc, maybe_unwind_expanded_macro_loc) the error goes where the token was written, and
// every macro adds a note: "in expansion of macro 'X'" where X was used, or for the innermost macro of an argument
// written elsewhere "in definition of macro 'X'" at the parameter. Text written in a header goes to the first place
// in the sketch instead.
// `macro` is the one macro a one-line message names: the macro whose #define holds the text, the one used right at the
// error for text from a header (OUTPUT), or for an argument the macro called in the sketch.
export function diagSite(t) {
  const mx = t?.mx;
  if (!mx?.length) return { line: t?.line ?? 1, col: t?.col ?? 1, notes: [], macro: t?.mac || '' };
  const shown = p => p && !p.file;
  const first = mx.find(f => shown(f.at));
  const here = shown(t.org) ? t.org : first?.at || t;
  const macro = shown(t.org) ? (mx[0].arg ? t.mac : mx[0].mac) : first?.mac || t.mac;
  const notes = [];
  mx.forEach((f, ix) => {
    if (ix === 0 && shown(f.def) && f.def.line !== here.line) notes.push({ line: f.def.line, col: f.def.col, msg: `in definition of macro '${f.mac}'` });
    else if (shown(f.at)) notes.push({ line: f.at.line, col: f.at.col, msg: `in expansion of macro '${f.mac}'` });
  });
  return { line: here.line, col: here.col, notes, macro };
}

// a CompileError placed by diagSite
export function errorAt(t, msg) {
  const s = diagSite(t);
  return new CompileError(s.line, s.col, msg, s.notes);
}

// UTF-8 encode a JS string into a byte string
function utf8(s) {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out += ch;
    else if (c < 0x800) out += String.fromCharCode(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out += String.fromCharCode(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out += String.fromCharCode(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

const isIdStart = c => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
const isDigit = c => c >= '0' && c <= '9';
const isIdChar = c => isIdStart(c) || isDigit(c);

// Parse the text of a numeric literal into { v (BigInt for integers, number for floats), f, u, l, fs, base }
function numberValue(text) {
  const low = text.toLowerCase();
  const isHex = low.startsWith('0x'), isBin = low.startsWith('0b');
  const isFloat = !isHex && !isBin && /[.e]/.test(low.replace(/[fl]+$/, ''));
  if (isFloat) {
    const m = /^([0-9]*\.?[0-9]*(?:e[+-]?[0-9]+)?)([fl]?)$/.exec(low);
    if (!m) return null;
    return { v: parseFloat(m[1]), f: true, fs: m[2] === 'f', u: false, l: 0, base: 10 };
  }
  const m = /^(0x[0-9a-f]+|0b[01]+|[0-9]+)(u?l{0,2}|l{1,2}u)$/.exec(low.replace(/'/g, ''));
  if (!m) return null;
  let digits = m[1], base = 10;
  if (isHex) base = 16; else if (isBin) base = 2; else if (digits.length > 1 && digits[0] === '0') base = 8;
  if (base === 8 && /[89]/.test(digits)) return null;
  const v = base === 10 ? BigInt(digits) : base === 8 ? BigInt('0o' + digits.slice(1)) : BigInt(digits);
  const sfx = m[2];
  return { v, f: false, u: sfx.includes('u'), l: (sfx.match(/l/g) || []).length, base };
}

const ESC = { n: 10, t: 9, r: 13, '0': 0, '\\': 92, "'": 39, '"': 34, a: 7, b: 8, f: 12, v: 11, '?': 63, e: 27 };

// Tokenize. Tokens: { t: 'id'|'num'|'str'|'chr'|'op'|'eof', v, s (source text), line, col, ll (logical line), bol, sp }
// keepStray: a stray character becomes a { t: 'stray', msg } token instead of an error, so the preprocessor only
// complains about it outside skipped #if groups (BluetoothSerial examples have `make menuconfig` in an #error line)
export function tokenize(src, { keepStray = false } = {}) {
  const toks = [];
  let i = 0, line = 1, col = 1, ll = 1, bol = true, sp = false;
  const n = src.length;
  const adv = () => {
    const c = src[i++];
    if (c === '\n') { line++; col = 1; ll++; bol = true; } else col++;
    return c;
  };
  const err = (l, c, msg) => { throw new CompileError(l, c, msg); };
  while (i < n) {
    const c = src[i];
    // backslash-newline joins lines (logical line continues)
    if (c === '\\' && (src[i + 1] === '\n' || (src[i + 1] === '\r' && src[i + 2] === '\n'))) {
      i += src[i + 1] === '\r' ? 3 : 2; line++; col = 1; sp = true; continue;
    }
    if (c === '\n') { adv(); sp = true; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { adv(); sp = true; continue; }
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') {
        if (src[i] === '\\' && src[i + 1] === '\n') { i += 2; line++; col = 1; continue; }
        i++; col++;
      }
      sp = true; continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const l0 = line, c0 = col;
      adv(); adv();
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') { line++; col = 1; i++; } else { i++; col++; }
      }
      if (i >= n) err(l0, c0, 'unterminated comment');
      adv(); adv(); sp = true; continue;
    }
    const tok = { line, col, ll, bol, sp }, start = i;
    const push = extra => toks.push(Object.assign(tok, extra, { len: i - start }));
    bol = false; sp = false;
    if (isIdStart(c)) {
      let j = i;
      while (j < n && isIdChar(src[j])) j++;
      const word = src.slice(i, j);
      // raw string literal R"(...)"
      if (word === 'R' && src[j] === '"') {
        const open = src.indexOf('(', j);
        const delim = src.slice(j + 1, open);
        const close = src.indexOf(')' + delim + '"', open);
        if (open < 0 || close < 0) err(line, col, 'unterminated raw string');
        const body = src.slice(open + 1, close);
        for (let k = i; k < close + delim.length + 2; k++) adv();
        push({ t: 'str', v: utf8(body), s: 'R"' });
        continue;
      }
      for (let k = i; k < j; k++) adv();
      push({ t: 'id', v: word, s: word });
      continue;
    }
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1] || ''))) {
      let j = i;
      while (j < n) {
        const d = src[j];
        if (isIdChar(d) || d === '.' || d === "'") { j++; continue; }
        if ((d === '+' || d === '-') && /[eE]/.test(src[j - 1]) && !/^0[xX]/.test(src.slice(i, j))) { j++; continue; }
        break;
      }
      const text = src.slice(i, j);
      const val = numberValue(text);
      if (!val) err(line, col, /^0[0-7]*[89]/.test(text) ? `invalid digit "${text.match(/[89]/)[0]}" in octal constant` : `unable to find numeric literal operator 'operator""${text.replace(/^[0-9.]+/, '')}'`);
      for (let k = i; k < j; k++) adv();
      push({ t: 'num', v: val, s: text });
      continue;
    }
    if (c === '"' || c === "'") {
      const q = c, l0 = line, c0 = col;
      adv();
      let bytes = '';
      while (true) {
        if (i >= n || src[i] === '\n') err(l0, c0, `missing terminating ${q} character`);
        const d = src[i];
        if (d === q) { adv(); break; }
        if (d === '\\') {
          adv();
          const e = src[i];
          if (e === 'x') {
            adv(); let h = '';
            while (/[0-9a-fA-F]/.test(src[i] || '')) h += adv();
            bytes += String.fromCharCode(parseInt(h || '0', 16) & 255);
          } else if (/[0-7]/.test(e)) {
            let o = '';
            while (o.length < 3 && /[0-7]/.test(src[i] || '')) o += adv();
            bytes += String.fromCharCode(parseInt(o, 8) & 255);
          } else if (e in ESC) { adv(); bytes += String.fromCharCode(ESC[e]); }
          else if (e === '\n') { adv(); }
          else { adv(); bytes += utf8(e); }
          continue;
        }
        // take one full code point and store its UTF-8 bytes
        const cp = src.codePointAt(i);
        const ch = String.fromCodePoint(cp);
        for (let k = 0; k < ch.length; k++) adv();
        bytes += utf8(ch);
      }
      if (q === '"') push({ t: 'str', v: bytes, s: '"' });
      else {
        if (!bytes.length) err(l0, c0, 'empty character constant');
        // multi-character constants are ints made of the bytes (GCC warns)
        let v = 0;
        for (let k = 0; k < bytes.length; k++) v = ((v << 8) | bytes.charCodeAt(k)) | 0;
        push({ t: 'chr', v, multi: bytes.length > 1, s: "'" });
      }
      continue;
    }
    const op = OPS.find(o => src.startsWith(o, i));
    if (op) {
      for (let k = 0; k < op.length; k++) adv();
      push({ t: 'op', v: op, s: op });
      continue;
    }
    // anything else is a stray character; GCC names the first UTF-8 byte in octal
    const cp = src.codePointAt(i);
    const b0 = utf8(String.fromCodePoint(cp)).charCodeAt(0);
    const curly = /[‘’“”´′″]/.test(String.fromCodePoint(cp));
    const msg = `stray '${b0 < 128 ? String.fromCodePoint(cp) : '\\' + b0.toString(8)}' in program` +
      (curly ? ' (a curly quote was pasted into the code: retype it as a plain \' or ")' :
        b0 >= 128 ? ' (a special character was pasted into the code outside a string: delete it)' : '');
    if (!keepStray) err(line, col, msg);
    const ch = String.fromCodePoint(cp);
    for (let k = 0; k < ch.length; k++) adv();
    push({ t: 'stray', v: ch, s: ch, msg });
  }
  toks.push({ t: 'eof', v: '', s: '', line, col, ll: ll + 1, bol: true, sp: true });
  return toks;
}

// How GCC names a token in "expected X before Y" messages
export function tokDesc(t) {
  if (!t || t.t === 'eof') return 'end of input';
  if (t.t === 'num') return 'numeric constant';
  if (t.t === 'str') return 'string constant';
  // GCC shows a character constant itself: 'a', or '\xa' for one it cannot print (a newline, a space, a multi-char 'ab')
  if (t.t === 'chr') return t.v >= 0x21 && t.v <= 0x7e && !t.multi ? `'${String.fromCharCode(t.v)}'` : `'\\x${(t.v >>> 0).toString(16)}'`;
  if (t.t === 'id') return `'${t.v}'`;
  return `'${t.v}' token`;
}

// End position of a token (for errors placed right after the previous token, like GCC's missing ';')
export function tokEnd(t) {
  const len = t.len ?? String(t.s ?? t.v).length;
  return { line: t.line, col: t.col + Math.max(1, len) };
}
