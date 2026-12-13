// R-lang — the Arduino String class at run time. A String value is an immutable JS string of bytes (char codes
// 0–255), so copies are free and the mutating methods (trim, toUpperCase, replace, remove, +=, setCharAt …) are
// compiled into "compute the new text and store it back into the variable". Behaviour follows WString.cpp:
// out-of-range indexes are ignored or give 0, substring swaps reversed bounds, toInt() is atol(), toFloat() is atof().
// std::string uses the same values; its helpers (substr, find, erase, at, stoi …) follow libstdc++: positions past the
// end throw std::out_of_range, find() returns npos (the largest size_t), stoi() of text without a number throws.

import { strtol, strtod, itoa, dtostrf } from './format.js';

export function stringHelpers({ avr, charSigned, fail, npos }) {
  const sx = c => (charSigned && c > 127 ? c - 256 : c);
  const range = (what, pos, len) => fail(`std::out_of_range in ${what}: position ${pos} is past the end of a ${len}-character string. On a real board the program aborts and the board restarts. Check the position against size() first.`);
  return {
    // charAt / operator[]: 0 past the end (WString returns a dummy 0 byte)
    sat: (s, i) => (i >= 0 && i < s.length ? sx(s.charCodeAt(i)) : 0),
    sset: (s, i, c) => (i >= 0 && i < s.length ? s.slice(0, i) + String.fromCharCode(c & 255) + s.slice(i + 1) : s),
    ssub(s, a, b = s.length) {
      if (a > b) [a, b] = [b, a];
      if (a >= s.length) return '';
      return s.slice(a, Math.min(b, s.length));
    },
    sidx: (s, t, from = 0) => (from >= s.length && t.length ? -1 : s.indexOf(t, from)),
    slast(s, t, from = s.length - 1) {
      if (from < 0) return -1;
      return s.lastIndexOf(t, from);
    },
    stoi: s => strtol(s, 10, 32).v,
    stof: s => strtod(s).v,
    strim: s => s.replace(/^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g, ''),
    supper: s => s.replace(/[a-z]/g, c => c.toUpperCase()),
    slower: s => s.replace(/[A-Z]/g, c => c.toLowerCase()),
    sstarts: (s, t, off = 0) => (off <= s.length - t.length && s.startsWith(t, off) ? 1 : 0),
    seqi: (a, b) => (a.length === b.length && a.toLowerCase() === b.toLowerCase() ? 1 : 0),
    // compareTo: difference of the first differing bytes, like strcmp
    scmp(a, b) {
      const n = Math.min(a.length, b.length);
      for (let i = 0; i < n; i++) { const d = a.charCodeAt(i) - b.charCodeAt(i); if (d) return d; }
      return a.length === b.length ? 0 : a.length < b.length ? -b.charCodeAt(n) : a.charCodeAt(n);
    },
    sreplace: (s, f, r) => (f.length ? s.split(f).join(r) : s),
    sremove(s, i, n = s.length) {
      if (i >= s.length) return s;
      return s.slice(0, i) + s.slice(Math.min(s.length, i + n));
    },
    // String(number, base) uses itoa/utoa/ltoa/ultoa: lowercase hex, two's complement for negatives in other bases
    sI(v, base, bits, signed) {
      if (base === 10) return String(v);
      return itoa(v, base, bits, signed);
    },
    sB: (v, base) => (base === 10 ? v.toString() : BigInt.asUintN(64, v).toString(base)),
    // String(float, decimals) is dtostrf(value, decimals + 2, decimals)
    sF: (x, dec) => dtostrf(x, dec + 2, dec, avr),
    // ---- std::string ----
    ssubstr(s, pos, n = npos) {
      if (pos > s.length) range('basic_string::substr', pos, s.length);
      return s.slice(pos, pos + Math.min(n, s.length));
    },
    sfind(s, t, pos, how) {
      let r;
      if (how === 'find') r = pos === undefined ? s.indexOf(t) : pos > s.length ? -1 : s.indexOf(t, pos);
      else if (how === 'rfind') r = s.lastIndexOf(t, pos === undefined ? Infinity : pos);
      else {
        const set = new Set(t), from = pos === undefined ? (how === 'find_first_of' ? 0 : s.length - 1) : pos;
        r = -1;
        if (how === 'find_first_of') { for (let i = from; i < s.length; i++) if (set.has(s[i])) { r = i; break; } }
        else for (let i = Math.min(from, s.length - 1); i >= 0; i--) if (set.has(s[i])) { r = i; break; }
      }
      return r < 0 ? npos : r;
    },
    sat2(s, i) {
      if (i < 0 || i >= s.length) range('basic_string::at', i, s.length);
      return sx(s.charCodeAt(i));
    },
    serase(s, pos, n = npos) {
      if (pos > s.length) range('basic_string::erase', pos, s.length);
      return s.slice(0, pos) + s.slice(pos + Math.min(n, s.length));
    },
    sinsert(s, pos, t) {
      if (pos > s.length) range('basic_string::insert', pos, s.length);
      return s.slice(0, pos) + t + s.slice(pos);
    },
    sreplace3(s, pos, n, t) {
      if (pos > s.length) range('basic_string::replace', pos, s.length);
      return s.slice(0, pos) + t + s.slice(pos + Math.min(n, s.length));
    },
    // std::stoi / stol / stoul / stof / stod: leading spaces, a number, anything after it is ignored
    stonum(s, fn, base = 10) {
      const flt = fn === 'stof' || fn === 'stod';
      const r = flt ? strtod(s) : strtol(s, base, 64);
      if (!r.end) fail(`std::invalid_argument from std::${fn}: "${s.slice(0, 20)}" does not start with a number. On a real board the program aborts and the board restarts. Check the text first (isdigit) or use atoi(s.c_str()), which gives 0 instead.`);
      return r.v;
    },
  };
}
