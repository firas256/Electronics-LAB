// R-lang — C preprocessor on tokens: #include (library lookup), object/function-like #define with # and ##,
// #if/#ifdef/#ifndef/#elif/#else/#endif with defined(), #undef, #error, #warning, #pragma.
// Board macros follow the real Arduino cores (ARDUINO_AVR_UNO, ESP32, ARDUINO_ARCH_ESP32 …) and Arduino.h
// constants (HIGH, INPUT_PULLUP, PI …) are real macros, so #ifdef works on them like in the IDE.

import { tokenize, errorAt } from './lexer.js';

// Headers that exist on every core and need no library (their functions are built in)
const SYSTEM_HEADERS = ['Arduino.h', 'stdint.h', 'stdio.h', 'stdlib.h', 'string.h', 'math.h', 'stdbool.h', 'limits.h',
  'ctype.h', 'inttypes.h', 'float.h', 'stddef.h', 'avr/pgmspace.h', 'pgmspace.h', 'cmath', 'cstdint', 'cstdlib', 'cstring',
  'cstdio', 'climits', 'stdarg.h', 'WString.h', 'Print.h', 'Stream.h', 'HardwareSerial.h'];
const AVR_HEADERS = ['avr/io.h', 'avr/interrupt.h', 'util/delay.h'];
// the C++ standard library: part of the ESP32 / ESP8266 / RP2040 toolchains, missing from the AVR core
const STD_HEADERS = ['vector', 'string', 'functional', 'algorithm', 'utility', 'array', 'memory', 'map', 'iterator', 'numeric', 'cstddef', 'cmath',
  'type_traits', 'initializer_list', 'stdexcept', 'tuple', 'limits'];

const CORE_MACROS = {
  HIGH: '0x1', LOW: '0x0', INPUT: '0x0', OUTPUT: '0x1', INPUT_PULLUP: '0x2', INPUT_PULLDOWN: '0x3',
  CHANGE: '1', FALLING: '2', RISING: '3', LSBFIRST: '0', MSBFIRST: '1',
  PI: '3.1415926535897932384626433832795', HALF_PI: '1.5707963267948966192313216916398', TWO_PI: '6.283185307179586476925286766559',
  DEG_TO_RAD: '0.017453292519943295769236907684886', RAD_TO_DEG: '57.295779513082320876798154814105', EULER: '2.718281828459045235360287471352',
  DEC: '10', HEX: '16', OCT: '8', BIN: '2', SERIAL: '0x0', DISPLAY: '0x1', NOT_AN_INTERRUPT: '-1',
  NULL: '0', INT8_MAX: '127', INT8_MIN: '(-128)', UINT8_MAX: '255', INT16_MAX: '32767', INT16_MIN: '(-32768)', UINT16_MAX: '65535',
  INT32_MAX: '2147483647L', INT32_MIN: '(-2147483647L - 1)', UINT32_MAX: '4294967295UL', CHAR_BIT: '8',
  LONG_MAX: '2147483647L', LONG_MIN: '(-2147483647L - 1)', ULONG_MAX: '4294967295UL',
  FLT_MAX: '3.40282347e+38F', FLT_MIN: '1.17549435e-38F', FLT_EPSILON: '1.19209290e-07F',
  __FILE__: '"sketch.ino"', ARDUINO: '10819',
};

function boardMacros(board) {
  const core = board.core, t = board.type, avr = core === 'avr';
  const m = {
    INT_MAX: avr ? '32767' : '2147483647', INT_MIN: avr ? '(-32767 - 1)' : '(-2147483647 - 1)', UINT_MAX: avr ? '65535U' : '4294967295U',
    SHRT_MAX: '32767', SHRT_MIN: '(-32768)', USHRT_MAX: '65535', SCHAR_MAX: '127', SCHAR_MIN: '(-128)', UCHAR_MAX: '255',
    CHAR_MAX: avr ? '127' : '255', CHAR_MIN: avr ? '(-128)' : '0', SIZE_MAX: avr ? '65535U' : '4294967295U',
    RAND_MAX: avr ? '0x7FFF' : '0x7FFFFFFF', F_CPU: `${Math.round((board.cpuMHz || 16) * 1e6)}L`,
    __cplusplus: avr ? '201103L' : '201703L', SERIAL_8N1: avr ? '0x06' : '0x800001c',
  };
  if (avr) {
    Object.assign(m, { ARDUINO_ARCH_AVR: '1', __AVR__: '1', __AVR: '1', DEFAULT: '1', EXTERNAL: '0' });
    if (t === 'mega') Object.assign(m, { ARDUINO_AVR_MEGA2560: '1', __AVR_ATmega2560__: '1', INTERNAL1V1: '2', INTERNAL2V56: '3' });
    else Object.assign(m, { [t === 'nano' ? 'ARDUINO_AVR_NANO' : 'ARDUINO_AVR_UNO']: '1', __AVR_ATmega328P__: '1', INTERNAL: '3' });
  } else if (core === 'esp32' || core === 'esp32c3') {
    Object.assign(m, { ESP32: '1', ARDUINO_ARCH_ESP32: '1', ESP_ARDUINO_VERSION_MAJOR: '3', ESP_ARDUINO_VERSION_MINOR: '0',
      IRAM_ATTR: '', ARDUINO_ISR_ATTR: '', DRAM_ATTR: '', ICACHE_RAM_ATTR: '' });
    // sdkconfig: BLE through Bluedroid on both; Bluetooth Classic (BluetoothSerial) only on the original ESP32
    Object.assign(m, { CONFIG_BT_ENABLED: '1', CONFIG_BLUEDROID_ENABLED: '1', CONFIG_BT_BLE_ENABLED: '1' });
    if (core === 'esp32c3') Object.assign(m, { CONFIG_IDF_TARGET_ESP32C3: '1', ARDUINO_ESP32C3_DEV: '1' });
    else Object.assign(m, { CONFIG_IDF_TARGET_ESP32: '1', ARDUINO_ESP32_DEV: '1', CONFIG_BT_CLASSIC_ENABLED: '1', CONFIG_BT_SPP_ENABLED: '1' });
  } else if (core === 'esp8266') {
    Object.assign(m, { ESP8266: '1', ARDUINO_ARCH_ESP8266: '1', ARDUINO_ESP8266_NODEMCU_ESP12E: '1', ICACHE_RAM_ATTR: '', IRAM_ATTR: '' });
  } else if (core === 'rp2040') {
    Object.assign(m, { ARDUINO_ARCH_RP2040: '1', ARDUINO_RASPBERRY_PI_PICO: '1', PICO_RP2040: '1' });
  }
  if (board.constants && 'LED_BUILTIN' in board.constants) m.LED_BUILTIN = String(board.constants.LED_BUILTIN);
  if (board.pins) m.NUM_DIGITAL_PINS = String(Object.keys(board.pins).length);
  if (board.analog) m.NUM_ANALOG_INPUTS = String(Object.keys(board.analog).length);
  return m;
}

// Levenshtein distance for "did you mean" hints
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  // Levenshtein plus swapped neighbours ("wirte" → "write" is one edit)
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

export function closest(name, candidates) {
  let best = null, bd = Infinity;
  const lim = Math.max(1, Math.floor(name.length / 3));
  for (const c of candidates) {
    if (c === name) continue;
    const dist = c.toLowerCase() === name.toLowerCase() ? 0.5 : editDistance(name, c);
    if (dist < bd) { bd = dist; best = c; }
  }
  return bd <= lim ? best : null;
}

const libAvailable = (lib, board) => !lib.boards || lib.boards.includes(board.core) || lib.boards.includes(board.type);

// Returns { tokens, includes, warnings }; throws CompileError for fatal errors (missing header, #error …)
export function preprocess(src, { board, libs = {} }) {
  const warnings = [];
  const macros = new Map();
  // macros of the core and of library headers remember their file: the sketch cannot show it, so an error in their
  // text is reported where the sketch uses them
  const def = (name, body, file = 'Arduino.h') => macros.set(name, { fn: false, params: [], body: tokenize(body).slice(0, -1), file });
  for (const [k, v] of Object.entries(CORE_MACROS)) def(k, v);
  for (const [k, v] of Object.entries(boardMacros(board))) def(k, v);
  const now = new Date();
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  def('__DATE__', `"${MON[now.getMonth()]} ${String(now.getDate()).padStart(2, ' ')} ${now.getFullYear()}"`);
  def('__TIME__', `"${now.toTimeString().slice(0, 8)}"`);

  const toks = tokenize(src, { keepStray: true });
  let counter = 0;              // __COUNTER__
  const includes = [];
  const out = [];
  const conds = [];
  const active = () => conds.every(c => c.on);
  const fail = (t, msg) => { throw errorAt(t, msg); };

  const addInclude = (name, at) => {
    if (includes.includes(name)) return;
    const lib = libs[name];
    if (lib && libAvailable(lib, board)) {
      includes.push(name);
      for (const r of lib.requires || []) addInclude(r, at);
      // the header's own macros: { NAME: 'body' } or { NAME: { params: ['N'], body } } (FastLED's EVERY_N_MILLISECONDS(N))
      for (const [k, m] of Object.entries(lib.macros || {})) {
        if (typeof m === 'string') def(k, m, name);
        else macros.set(k, { fn: true, params: m.params, body: tokenize(m.body).slice(0, -1), file: name });
      }
      return;
    }
    if (SYSTEM_HEADERS.includes(name) || (board.core === 'avr' && AVR_HEADERS.includes(name))) return;
    if (STD_HEADERS.includes(name)) {
      if (board.core !== 'avr') return;
      fail(at, `${name}: No such file or directory. The AVR Arduino core (Uno, Nano, Mega) has no C++ standard library: use plain arrays, String and function pointers, or pick an ESP32 / ESP8266 / Pico board.`);
    }
    const avail = Object.keys(libs).filter(k => libAvailable(libs[k], board)).sort();
    let hint;
    if (lib) {
      // another library offering the same classes on this board (Servo.h on an ESP32 → ESP32Servo.h)
      const cls = Object.keys(lib.classes || {});
      const alt = avail.find(k => cls.some(c => libs[k].classes?.[c]));
      hint = `${name} only works on ${lib.boards.join(' / ')} boards, not on the ${board.name || board.type}.` + (alt ? ` Use #include <${alt}> instead: it has the same ${cls.find(c => libs[alt].classes?.[c])} class for this board.` : '');
    }
    else {
      const near = closest(name, [...avail, ...SYSTEM_HEADERS]);
      hint = (near ? `Did you mean <${near}>? ` : '') + (avail.length ? `Libraries you can use here: ${avail.join(', ')}.` : 'No libraries are installed.');
    }
    fail(at, `${name}: No such file or directory. ${hint}`);
  };

  // ---- macro expansion (hide sets stop recursive expansion) ----
  const spell = ts => ts.map((t, k) => (k && t.sp ? ' ' : '') + (t.t === 'str' ? JSON.stringify(t.v) : t.t === 'chr' ? t.s + String.fromCharCode(t.v) + t.s : t.s)).join('');
  // A token from a macro expansion sits where the (outermost) macro was used in the sketch (line, col: the runtime's
  // line numbers stay there) and remembers that macro's name (mac). For error messages it also keeps where its text
  // was written (org) and its expansion trace (mx), innermost macro first: lexer.js diagSite reads them like GCC.
  const spot = (t, file) => ({ line: t.line, col: t.col, len: t.len, ...(file && { file }) });
  const spots = new WeakMap();    // a macro body token → its spot, made once
  const bodySpot = (b, m) => { let s = spots.get(b); if (!s) spots.set(b, s = spot(b, m.file)); return s; };
  // where a token sits in the code that holds it: in a macro definition when it came from one (GCC's "definition location")
  const defSpot = t => (t.mx ? t.mx[0].def : spot(t));
  const at = (t, src0, hs, org, frame, outer) => ({
    ...t, line: src0.line, col: src0.col, len: src0.len, hide: hs, bol: false, mac: src0.mac || src0.v, org, mx: [frame, ...(outer || [])],
  });

  function subst(m, args, hs, src0) {
    const res = [];
    const body = m.body;
    const argIdx = name => (m.va && name === '__VA_ARGS__') ? m.params.length : m.params.indexOf(name);
    const expanded = new Map();
    const argExp = k => { if (!expanded.has(k)) expanded.set(k, expand(args[k] || [])); return expanded.get(k); };
    const use = defSpot(src0);
    // a token written in the body (b: where; x: the token, when it is not b itself) and a token of an argument used at
    // parameter p. GCC follows an argument token back through its own trace, or else through the macro name's.
    const fromBody = (b, x = b, h = hs) => { const d = bodySpot(b, m); return at(x, src0, h, d, { mac: src0.v, at: use, def: d }, src0.mx); };
    const fromArg = (x, p, h = hs) => at(x, src0, h, x.org || spot(x), { mac: src0.v, at: use, def: bodySpot(p, m), arg: true }, x.mx || src0.mx);
    for (let k = 0; k < body.length; k++) {
      const t = body[k];
      if (args && t.t === 'op' && t.v === '#' && body[k + 1]?.t === 'id' && argIdx(body[k + 1].v) >= 0) {
        res.push(fromBody(t, { t: 'str', v: spell(args[argIdx(body[k + 1].v)] || []), s: '"', sp: t.sp }));
        k++; continue;
      }
      if (body[k + 1]?.t === 'op' && body[k + 1].v === '##' && body[k + 2]) {
        const isArg = x => args && x.t === 'id' && argIdx(x.v) >= 0;
        const left = isArg(t) ? args[argIdx(t.v)] : [t];
        const rt = body[k + 2];
        const right = isArg(rt) ? args[argIdx(rt.v)] : [rt];
        const pasted = spell(left.slice(-1)) + spell(right.slice(0, 1));
        let ptoks;
        try { ptoks = tokenize(pasted).slice(0, -1); } catch { fail(src0, `pasting does not give a valid preprocessing token`); }
        // the pasted token is placed at its left operand in the body; the other argument tokens keep their own place
        const side = (x, p) => (isArg(p) ? fromArg(x, p) : fromBody(x));
        res.push(...left.slice(0, -1).map(x => side(x, t)), ...ptoks.map(x => fromBody(t, x)), ...right.slice(1).map(x => side(x, rt)));
        k += 2; continue;
      }
      if (args && t.t === 'id' && argIdx(t.v) >= 0) {
        const e = argExp(argIdx(t.v));
        e.forEach((x, n) => res.push(fromArg({ ...x, sp: n ? x.sp : t.sp }, t, new Set([...(x.hide || []), ...hs]))));
        continue;
      }
      res.push(fromBody(t, t, new Set([...(t.hide || []), ...hs])));
    }
    return res;
  }

  function expand(ts) {
    const q = ts.slice();
    const res = [];
    let i = 0;
    while (i < q.length) {
      const t = q[i];
      if (t.t !== 'id' || (t.hide && t.hide.has(t.v))) { res.push(t); i++; continue; }
      if (t.v === '__LINE__') { res.push({ ...t, t: 'num', v: { v: BigInt(t.line), f: false, u: false, l: 0, base: 10 }, s: String(t.line) }); i++; continue; }
      if (t.v === '__COUNTER__') { const c = counter++; res.push({ ...t, t: 'num', v: { v: BigInt(c), f: false, u: false, l: 0, base: 10 }, s: String(c) }); i++; continue; }
      const m = macros.get(t.v);
      if (!m) { res.push(t); i++; continue; }
      const hs = new Set([...(t.hide || []), t.v]);
      if (!m.fn) { q.splice(i, 1, ...subst(m, null, hs, t)); continue; }
      if (!(q[i + 1]?.t === 'op' && q[i + 1].v === '(')) { res.push(t); i++; continue; }
      let depth = 0, j;
      const args = [[]];
      for (j = i + 2; j < q.length; j++) {
        const a = q[j];
        if (a.t === 'op' && a.v === '(') depth++;
        else if (a.t === 'op' && a.v === ')') { if (depth === 0) break; depth--; }
        else if (a.t === 'op' && a.v === ',' && depth === 0 && !(m.va && args.length > m.params.length)) { args.push([]); continue; }
        args[args.length - 1].push(a);
      }
      if (j >= q.length) fail(t, `unterminated argument list invoking macro "${t.v}"`);
      const given = args.length === 1 && !args[0].length && !m.params.length ? 0 : args.length;
      const need = m.params.length;
      if (given < need) fail(t, `macro "${t.v}" requires ${need} argument${need === 1 ? '' : 's'}, but only ${given} given`);
      if (given > need && !m.va) fail(t, `macro "${t.v}" passed ${given} arguments, but takes just ${need}`);
      q.splice(i, j - i + 1, ...subst(m, given ? args : [], hs, t));
    }
    return res;
  }

  // ---- #if expressions ----
  function evalIf(ts, t0) {
    const pre = [];
    for (let k = 0; k < ts.length; k++) {
      const t = ts[k];
      if (t.t === 'id' && t.v === 'defined') {
        let name, adv = 1;
        if (ts[k + 1]?.v === '(') { name = ts[k + 2]?.v; adv = 3; if (ts[k + 3]?.v !== ')') fail(t, "missing ')' after \"defined\""); }
        else name = ts[k + 1]?.v;
        if (!name) fail(t, 'operator "defined" requires an identifier');
        pre.push({ ...t, t: 'num', v: { v: macros.has(name) ? 1n : 0n }, s: '' });
        k += adv; continue;
      }
      pre.push(t);
    }
    const e = expand(pre);
    let p = 0;
    const peek = () => e[p];
    const num = t => (t.t === 'num' ? (t.v.f ? t.v.v : Number(t.v.v)) : t.t === 'chr' ? t.v : t.t === 'id' ? (t.v === 'true' ? 1 : 0) : NaN);
    const BIN = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
    const apply = (op, a, b) => {
      switch (op) {
        case '||': return a || b ? 1 : 0; case '&&': return a && b ? 1 : 0; case '|': return a | b; case '^': return a ^ b; case '&': return a & b;
        case '==': return a === b ? 1 : 0; case '!=': return a !== b ? 1 : 0; case '<': return a < b ? 1 : 0; case '>': return a > b ? 1 : 0;
        case '<=': return a <= b ? 1 : 0; case '>=': return a >= b ? 1 : 0; case '<<': return a << b; case '>>': return a >> b;
        case '+': return a + b; case '-': return a - b; case '*': return a * b;
        case '/': if (!b) fail(t0, 'division by zero in #if'); return Math.trunc(a / b);
        case '%': if (!b) fail(t0, 'division by zero in #if'); return a % b;
      }
    };
    const unary = () => {
      const t = peek();
      if (!t) fail(t0, '#if with no expression');
      if (t.t === 'op' && ['!', '-', '+', '~'].includes(t.v)) {
        p++; const v = unary();
        return t.v === '!' ? (v ? 0 : 1) : t.v === '-' ? -v : t.v === '~' ? ~v : v;
      }
      if (t.t === 'op' && t.v === '(') {
        p++; const v = ternary();
        if (peek()?.v !== ')') fail(t0, "missing ')' in expression");
        p++; return v;
      }
      p++;
      const v = num(t);
      if (Number.isNaN(v)) fail(t, `token "${t.s}" is not valid in preprocessor expressions`);
      return v;
    };
    const bin = lvl => {
      if (lvl >= BIN.length) return unary();
      let a = bin(lvl + 1);
      while (peek()?.t === 'op' && BIN[lvl].includes(peek().v)) { const op = e[p++].v; a = apply(op, a, bin(lvl + 1)); }
      return a;
    };
    const ternary = () => {
      const c = bin(0);
      if (peek()?.v === '?') {
        p++; const a = ternary();
        if (peek()?.v !== ':') fail(t0, "'?' without following ':'");
        p++; const b = ternary();
        return c ? a : b;
      }
      return c;
    };
    const v = ternary();
    if (p < e.length) fail(e[p], `missing binary operator before token "${e[p].s}"`);
    return v;
  }

  let chunk = [];
  const flush = () => { if (chunk.length) { out.push(...expand(chunk)); chunk = []; } };
  let i = 0;
  while (toks[i].t !== 'eof') {
    const t = toks[i];
    if (t.t === 'op' && t.v === '#' && t.bol) {
      flush();
      let j = i + 1;
      while (toks[j].t !== 'eof' && toks[j].ll === t.ll) j++;
      const d = toks.slice(i + 1, j);
      i = j;
      const name = d[0]?.v;
      const rest = d.slice(1);
      if (!d.length) continue;
      switch (name) {
        case 'ifdef': case 'ifndef': {
          if (!rest[0] || rest[0].t !== 'id') fail(d[0], `no macro name given in #${name} directive`);
          const on = active() && (macros.has(rest[0].v) === (name === 'ifdef'));
          conds.push({ on, done: on, parent: active(), tok: d[0], kind: name });
          continue;
        }
        case 'if': {
          const par = active();
          const on = par && !!evalIf(rest, d[0]);
          conds.push({ on, done: on, parent: par, tok: d[0], kind: 'if' });
          continue;
        }
        case 'elif': {
          const c = conds[conds.length - 1];
          if (!c) fail(d[0], '#elif without #if');
          if (c.sawElse) fail(d[0], '#elif after #else');
          c.on = false;
          if (c.parent && !c.done) { c.on = !!evalIf(rest, d[0]); c.done = c.on; }
          continue;
        }
        case 'else': {
          const c = conds[conds.length - 1];
          if (!c) fail(d[0], '#else without #if');
          if (c.sawElse) fail(d[0], '#else after #else');
          c.sawElse = true; c.on = c.parent && !c.done; c.done = true;
          continue;
        }
        case 'endif':
          if (!conds.length) fail(d[0], '#endif without #if');
          conds.pop(); continue;
      }
      if (!active()) continue;
      switch (name) {
        case 'include': {
          let hdr;
          if (rest[0]?.t === 'str') hdr = rest[0].v;
          else if (rest[0]?.v === '<') {
            const close = rest.findIndex(x => x.v === '>');
            if (close < 0) fail(d[0], 'missing terminating > character');
            hdr = rest.slice(1, close).map(x => x.s).join('');
          } else fail(d[0], '#include expects "FILENAME" or <FILENAME>');
          addInclude(hdr, d[0]);
          continue;
        }
        case 'define': {
          const nt = rest[0];
          if (!nt || nt.t !== 'id') fail(d[0], 'macro names must be identifiers');
          let m;
          if (rest[1]?.t === 'op' && rest[1].v === '(' && !rest[1].sp) {
            const close = rest.findIndex((x, k) => k > 1 && x.v === ')');
            if (close < 0) fail(nt, `missing ')' in macro parameter list`);
            const ps = rest.slice(2, close).filter(x => x.v !== ',').map(x => x.v);
            const va = ps[ps.length - 1] === '...';
            m = { fn: true, params: va ? ps.slice(0, -1) : ps, va, body: rest.slice(close + 1) };
          } else m = { fn: false, params: [], body: rest.slice(1) };
          const old = macros.get(nt.v);
          if (old && spell(old.body) !== spell(m.body)) warnings.push({ line: nt.line, col: nt.col, msg: `"${nt.v}" redefined` });
          macros.set(nt.v, m);
          continue;
        }
        case 'undef': if (rest[0]) macros.delete(rest[0].v); continue;
        case 'error': fail(d[0], `#error ${spell(rest)}`); break;
        case 'warning': warnings.push({ line: d[0].line, col: d[0].col, msg: `#warning ${spell(rest)}` }); continue;
        case 'pragma': case 'line': case 'ident': continue;
        default: fail(d[0], `invalid preprocessing directive #${name}`);
      }
      continue;
    }
    if (active()) {
      if (t.t === 'stray') fail(t, t.msg);
      chunk.push(t);
    }
    i++;
  }
  flush();
  if (conds.length) { const c = conds[conds.length - 1]; fail(c.tok, `unterminated #${c.kind}`); }
  out.push(toks[toks.length - 1]);
  return { tokens: out, includes, warnings, macros };
}
