// R-lang — compile side of the built-in Arduino API: core functions (pinMode … sprintf), the Arduino macros
// (min/max/abs/constrain/bitRead … behave like the real macros, including evaluating an argument twice on AVR),
// Serial, String and ESP methods, and print/println formatting (the compiler formats from the static type and
// hands ONE string to the object's print/println, see CONTRACTS §4).
// The runtime side of every function lives in core.js / serial.js / runtime.js.

import { ptr, withConst, isInt, isCStr, promote, sameType, noConst, tyStr, q, numConv, sizeOf } from './types.js';
import { parseFormat, expectedArg } from './format.js';
import { closest } from './preprocess.js';
import { stdStringMethod, vecMethod } from './stdlib.js';

const AVR = ['avr'], ESP = ['esp32', 'esp32c3'], NOT_AVR = ['esp32', 'esp32c3', 'esp8266', 'rp2040'];

// name: [return type, [param types], { min, gen, cores, js, cycles }]
const SIMPLE = {
  pinMode: ['void', ['uint8_t', 'uint8_t']],
  digitalWrite: ['void', ['uint8_t', 'uint8_t']],
  digitalRead: ['int', ['uint8_t']],
  analogRead: ['int', ['uint8_t']],
  analogWrite: ['void', ['uint8_t', 'int']],
  analogReadResolution: ['void', ['int'], { cores: NOT_AVR }],
  analogWriteResolution: ['void', ['int'], { cores: NOT_AVR }],
  analogReadMilliVolts: ['uint32_t', ['uint8_t'], { cores: ESP }],
  analogReference: ['void', ['uint8_t'], { cores: AVR }],
  millis: ['unsigned long', []],
  micros: ['unsigned long', []],
  delay: ['void', ['unsigned long'], { gen: true }],
  delayMicroseconds: ['void', ['unsigned int'], { gen: true }],
  pulseIn: ['unsigned long', ['uint8_t', 'uint8_t', 'unsigned long'], { min: 2 }],
  pulseInLong: ['unsigned long', ['uint8_t', 'uint8_t', 'unsigned long'], { min: 2, js: 'pulseIn' }],
  tone: ['void', ['uint8_t', 'unsigned int', 'unsigned long'], { min: 2 }],
  noTone: ['void', ['uint8_t']],
  shiftOut: ['void', ['uint8_t', 'uint8_t', 'uint8_t', 'uint8_t']],
  shiftIn: ['uint8_t', ['uint8_t', 'uint8_t', 'uint8_t']],
  detachInterrupt: ['void', ['uint8_t']],
  interrupts: ['void', []], noInterrupts: ['void', []],
  sei: ['void', [], { cores: AVR, js: 'interrupts' }], cli: ['void', [], { cores: AVR, js: 'noInterrupts' }],
  yield: ['void', [], { gen: true, js: 'yieldNow' }],
  randomSeed: ['void', ['unsigned long']],
  map: ['long', ['long', 'long', 'long', 'long', 'long']],
  isnan: ['int', ['double']], isinf: ['int', ['double']],
  strlen: ['size_t', ['const char*']], strcmp: ['int', ['const char*', 'const char*']], strncmp: ['int', ['const char*', 'const char*', 'size_t']],
  strcasecmp: ['int', ['const char*', 'const char*']], strncasecmp: ['int', ['const char*', 'const char*', 'size_t']],
  strcpy: ['char*', ['char*', 'const char*']], strncpy: ['char*', ['char*', 'const char*', 'size_t']],
  strcat: ['char*', ['char*', 'const char*']], strncat: ['char*', ['char*', 'const char*', 'size_t']],
  strstr: ['char*', ['const char*', 'const char*']], strchr: ['char*', ['const char*', 'int']], strrchr: ['char*', ['const char*', 'int']],
  strtok: ['char*', ['char*', 'const char*']],
  memset: ['void*', ['void*', 'int', 'size_t']], memcpy: ['void*', ['void*', 'const void*', 'size_t']],
  memmove: ['void*', ['void*', 'const void*', 'size_t'], { js: 'memcpy' }], memcmp: ['int', ['const void*', 'const void*', 'size_t']],
  atoi: ['int', ['const char*']], atol: ['long', ['const char*']], atof: ['double', ['const char*']],
  strtol: ['long', ['const char*', 'char**', 'int']], strtoul: ['unsigned long', ['const char*', 'char**', 'int']], strtod: ['double', ['const char*', 'char**']],
  itoa: ['char*', ['int', 'char*', 'int']], ltoa: ['char*', ['long', 'char*', 'int']], utoa: ['char*', ['unsigned int', 'char*', 'int']], ultoa: ['char*', ['unsigned long', 'char*', 'int']],
  dtostrf: ['char*', ['double', 'signed char', 'unsigned char', 'char*']],
  exit: ['void', ['int']], abort: ['void', [], { js: 'exit' }],
  ledcSetup: ['double', ['uint8_t', 'double', 'uint8_t'], { cores: ESP }], ledcAttachPin: ['void', ['uint8_t', 'uint8_t'], { cores: ESP }],
  ledcDetachPin: ['void', ['uint8_t'], { cores: ESP }], ledcAttach: ['bool', ['uint8_t', 'uint32_t', 'uint8_t'], { cores: ESP }],
  ledcAttachChannel: ['bool', ['uint8_t', 'uint32_t', 'uint8_t', 'uint8_t'], { cores: ESP }],
  ledcDetach: ['bool', ['uint8_t'], { cores: ESP }], ledcWrite: ['bool', ['uint8_t', 'uint32_t'], { cores: ESP }],
  ledcWriteTone: ['double', ['uint8_t', 'double'], { cores: ESP }], ledcRead: ['uint32_t', ['uint8_t'], { cores: ESP }],
  dacWrite: ['void', ['uint8_t', 'uint8_t'], { cores: ['esp32'] }], touchRead: ['uint16_t', ['uint8_t'], { cores: ['esp32'] }],
  esp_random: ['uint32_t', [], { cores: ESP }], temperatureRead: ['float', [], { cores: ESP }],
};
for (const f of ['toupper', 'tolower', 'isdigit', 'isalpha', 'isalnum', 'isspace', 'isupper', 'islower', 'isprint', 'ispunct', 'isxdigit', 'iscntrl', 'isgraph'])
  SIMPLE[f] = ['int', ['int']];
for (const f of ['isDigit', 'isAlpha', 'isAlphaNumeric', 'isSpace', 'isWhitespace', 'isUpperCase', 'isLowerCase', 'isPunct', 'isHexadecimalDigit', 'isPrintable', 'isControl', 'isAscii', 'isGraph'])
  SIMPLE[f] = ['bool', ['int']];
SIMPLE.toUpperCase = ['int', ['int'], { js: 'toupper' }];
SIMPLE.toLowerCase = ['int', ['int'], { js: 'tolower' }];
SIMPLE.toAscii = ['int', ['int']];

const MEM_FNS = new Set(['memset', 'memcpy', 'memmove', 'memcmp']);
function memKind(t, T) {
  const to = t.k === 'ptr' ? t.to : null;
  if (!to) return null;
  if (to.k === 'float') return to.bits === 32 ? 'f4' : 'f8';
  if (to.k === 'enum') return `i${sizeOf(to, T)}`;
  if (to.k !== 'int') return null;
  return to.bool ? 'b1' : `${to.signed ? 'i' : 'u'}${to.bits / 8}`;
}

// math.h: [args, AVR cycles]
const MATH1 = { sqrt: 490, sin: 1650, cos: 1650, tan: 1900, asin: 2000, acos: 2000, atan: 1900, exp: 1800, log: 1700, log10: 1800, floor: 120, ceil: 120, fabs: 10, trunc: 120, cbrt: 2200, sinh: 2400, cosh: 2400, tanh: 2400, log2: 1800, exp2: 1800 };
const MATH2 = { pow: 3600, atan2: 2700, fmod: 600, fmin: 40, fmax: 40, hypot: 900 };

const SPECIAL = ['min', 'max', 'abs', 'constrain', 'sq', 'round', 'lround', 'radians', 'degrees', 'bit', 'bitRead', 'bitSet', 'bitClear', 'bitWrite', 'bitToggle',
  'lowByte', 'highByte', 'word', 'makeWord', 'F', 'PSTR', 'FPSTR', 'pgm_read_byte', 'pgm_read_word', 'pgm_read_dword', 'pgm_read_float', 'pgm_read_ptr',
  'pgm_read_byte_near', 'pgm_read_word_near', 'pgm_read_dword_near', 'pgm_read_float_near', 'attachInterrupt', 'digitalPinToInterrupt',
  'random', 'sprintf', 'snprintf', 'sprintf_P', 'snprintf_P', 'printf', 'sscanf', 'strcpy_P', 'strncpy_P', 'strlen_P', 'strcmp_P', 'strcat_P', 'memcpy_P', 'strncmp_P',
  'qsort'];
export const BUILTIN_NAMES = new Set([...Object.keys(SIMPLE), ...Object.keys(MATH1), ...Object.keys(MATH2),
  ...Object.keys(MATH1).map(f => f + 'f'), ...Object.keys(MATH2).map(f => f + 'f'), ...SPECIAL]);

// tiny AST builders for macro-style builtins
const N = {
  num: (v, at, l = 0, u = false) => ({ k: 'num', v: BigInt(v), base: 10, l, u, text: String(v), line: at.line, col: at.col }),
  fnum: (v, at) => ({ k: 'num', v, f: true, fs: false, text: String(v), line: at.line, col: at.col }),
  bin: (op, a, b, at) => ({ k: 'bin', op, a, b, line: at.line, col: at.col }),
  un: (op, a, at) => ({ k: 'un', op, a, line: at.line, col: at.col }),
  cond: (c, a, b, at) => ({ k: 'cond', c, a, b, line: at.line, col: at.col }),
  asg: (op, a, b, at) => ({ k: 'asg', op, a, b, line: at.line, col: at.col, paren: true }),
  // (long)(…) as the parser spells it: base 'int' with one 'long'
  cast: (type, a, at) => ({ k: 'cast', ty: { spec: { base: type === 'long' ? 'int' : type, longs: type === 'long' ? 1 : 0, line: at.line, col: at.col }, d: { ptr: 0, dims: [] } }, a, line: at.line, col: at.col, style: 'c' }),
};

function sigText(name, sig) { return `${sig[0]} ${name}(${sig[1].join(', ')})`; }
const exprName = a => (a.k === 'id' ? a.name : 'array');

export function builtinCall(g, name, argNodes, n, isVoid) {
  const T = g.T, core = g.board.core;
  const nargs = argNodes.length;
  const need = (lo, hi, sig) => {
    if (nargs < lo) { g.err(n, `too few arguments to function '${sig}'`); return false; }
    if (nargs > hi) { g.err(n, `too many arguments to function '${sig}'`); return false; }
    return true;
  };
  const coreOnly = (cores, what = name) => {
    if (cores.includes(core) || cores.includes(g.board.type)) return true;
    g.err(n, `'${what}' was not declared in this scope (it only exists on ${cores.map(c => c.toUpperCase()).join('/')} boards)`);
    return false;
  };
  if (SIMPLE[name]) {
    const [ret, params, o = {}] = SIMPLE[name];
    if (o.cores && !coreOnly(o.cores)) return { c: '0', t: T.err };
    const sig = sigText(name, SIMPLE[name]);
    if (!need(o.min ?? params.length, params.length, sig)) return { c: '0', t: T.err };
    const args = argNodes.map(a => g.expr(a));
    if (args.some(a => a.t.k === 'err')) return { c: '0', t: T.err };
    const codes = args.map((a, i) => g.conv(a, g.libTypeOf(params[i]), argNodes[i], 'arg'));
    // memset/memcpy/memcmp on &someNumber: the runtime needs the C kind of the number to see its bytes
    if (MEM_FNS.has(name)) for (let i = 0; i < (name === 'memset' ? 1 : 2); i++) codes.push(JSON.stringify(memKind(args[i].t, T)));
    if (o.gen) g.yieldy(n);
    g.record(name, args, n);
    g.cost(g.cyc.call);
    const call = `C.${o.js || name}(${codes.join(', ')})`;
    const rt = g.libTypeOf(ret);
    if (o.gen) return { c: `(yield* ${call})`, t: rt };
    if (ret === 'char*') return { c: call, t: ptr(T.char) };
    if (ret === 'void*') return { c: call, t: ptr(T.void) };
    if (rt.k === 'float' && rt.bits === 32 && name !== 'temperatureRead') return { c: `Math.fround(${call})`, t: rt };
    return { c: call, t: rt };
  }
  const base = name.endsWith('f') && (MATH1[name.slice(0, -1)] || MATH2[name.slice(0, -1)]) ? name.slice(0, -1) : null;
  if (MATH1[name] || MATH2[name] || base) {
    const fname = base || name;
    const two = !!MATH2[fname];
    const ft = base ? T.float : T.double;
    const sig = `${ft.name} ${name}(${two ? `${ft.name}, ${ft.name}` : ft.name})`;
    if (!need(two ? 2 : 1, two ? 2 : 1, sig)) return { c: '0', t: T.err };
    const args = argNodes.map(a => g.expr(a));
    if (args.some(a => a.t.k === 'err')) return { c: '0', t: T.err };
    const codes = args.map((a, i) => g.conv(a, ft, argNodes[i], 'arg'));
    g.used.add('float');
    g.cost(T.avr ? (MATH1[fname] || MATH2[fname]) : 60);
    const js = { fabs: 'Math.abs', fmin: 'Math.min', fmax: 'Math.max', fmod: 'H.fmod', log: 'Math.log' }[fname] || `Math.${fname}`;
    const code = numConv(`${js}(${codes.join(', ')})`, { k: 'float', bits: 64 }, ft);
    if (args.every(a => a.k !== undefined)) return g.fold({ c: code, t: ft }, true);
    return { c: code, t: ft };
  }
  const ev = i => g.expr(argNodes[i]);
  const A = argNodes;
  switch (name) {
    case 'min': case 'max': {
      if (!need(2, 2, `${name}(a, b)`)) return { c: '0', t: T.err };
      if (T.avr) return g.expr(N.cond(N.bin(name === 'min' ? '<' : '>', A[0], A[1], n), A[0], A[1], n));
      const a = ev(0), b = ev(1);
      if (a.t.k === 'err' || b.t.k === 'err') return { c: '0', t: T.err };
      const same = sameType(noConst(a.t), noConst(b.t)) || (a.t.k === 'int' && b.t.k === 'int' && a.t.bits === b.t.bits && a.t.signed === b.t.signed && a.t.rank === b.t.rank);
      if (!same) return g.err(n, `no matching function for call to '${name}(${tyStr(a.t)}, ${tyStr(b.t)})' (on this board both values must have the same type: cast one of them, e.g. ${name}(a, (${tyStr(noConst(a.t))})b))`);
      const ta = g.temp(), tb = g.temp();
      g.cost(g.cyc.op[1]);
      return { c: `(${ta} = ${g.val(a)}, ${tb} = ${g.val(b)}, ${tb} ${name === 'min' ? '<' : '>'} ${ta} ? ${tb} : ${ta})`, t: noConst(a.t) };
    }
    case 'abs': {
      if (!need(1, 1, 'abs(x)')) return { c: '0', t: T.err };
      const a = ev(0);
      if (a.t.k === 'float') return { c: `Math.abs(${a.c})`, t: a.t, k: a.k !== undefined ? Math.abs(a.k) : undefined };
      return g.expr(N.cond(N.bin('>', A[0], N.num(0, n), n), A[0], N.un('-', A[0], n), n));
    }
    case 'constrain':
      if (!need(3, 3, 'constrain(amt, low, high)')) return { c: '0', t: T.err };
      return g.expr(N.cond(N.bin('<', A[0], A[1], n), A[1], N.cond(N.bin('>', A[0], A[2], n), A[2], A[0], n), n));
    case 'sq':
      if (!need(1, 1, 'sq(x)')) return { c: '0', t: T.err };
      return g.expr(N.bin('*', A[0], A[0], n));
    case 'round': case 'lround': {
      if (!need(1, 1, `${name}(x)`)) return { c: '0', t: T.err };
      if (T.avr || name === 'lround') return g.expr(N.cond(N.bin('>=', A[0], N.num(0, n), n), N.cast('long', N.bin('+', A[0], N.fnum(0.5, n), n), n), N.cast('long', N.bin('-', A[0], N.fnum(0.5, n), n), n), n));
      const a = ev(0);
      return { c: `H.cround(${g.conv(a, T.double, A[0], 'arg')})`, t: T.double };
    }
    case 'radians': case 'degrees':
      if (!need(1, 1, `${name}(x)`)) return { c: '0', t: T.err };
      return g.expr(N.bin('*', A[0], N.fnum(name === 'radians' ? 0.017453292519943295 : 57.29577951308232, n), n));
    case 'bit':
      if (!need(1, 1, 'bit(b)')) return { c: '0', t: T.err };
      return g.expr(N.bin('<<', N.num(1, n, 1, true), A[0], n));
    case 'bitRead':
      if (!need(2, 2, 'bitRead(value, bit)')) return { c: '0', t: T.err };
      return g.expr(N.bin('&', N.bin('>>', A[0], A[1], n), N.num(1, n), n));
    case 'bitSet': case 'bitClear': case 'bitToggle': {
      if (!need(2, 2, `${name}(value, bit)`)) return { c: '0', t: T.err };
      const mask = N.bin('<<', N.num(1, n, 1, true), A[1], n);
      return g.expr(N.asg(name === 'bitSet' ? '|=' : name === 'bitClear' ? '&=' : '^=', A[0], name === 'bitClear' ? N.un('~', mask, n) : mask, n), isVoid);
    }
    case 'bitWrite': {
      if (!need(3, 3, 'bitWrite(value, bit, bitvalue)')) return { c: '0', t: T.err };
      const mask = N.bin('<<', N.num(1, n, 1, true), A[1], n);
      return g.expr(N.cond(A[2], N.asg('|=', A[0], mask, n), N.asg('&=', A[0], N.un('~', mask, n), n), n));
    }
    case 'lowByte':
      if (!need(1, 1, 'lowByte(w)')) return { c: '0', t: T.err };
      return g.expr(N.cast('uint8_t', N.bin('&', A[0], N.num(255, n), n), n));
    case 'highByte':
      if (!need(1, 1, 'highByte(w)')) return { c: '0', t: T.err };
      return g.expr(N.cast('uint8_t', N.bin('>>', A[0], N.num(8, n), n), n));
    case 'word': case 'makeWord':
      if (!need(1, 2, 'word(h, l)')) return { c: '0', t: T.err };
      if (nargs === 1) return g.expr(N.cast('word', A[0], n));
      return g.expr(N.cast('word', N.bin('|', N.bin('<<', N.cast('uint8_t', A[0], n), N.num(8, n), n), N.cast('uint8_t', A[1], n), n), n));
    case 'F': case 'PSTR': case 'FPSTR': {
      if (!need(1, 1, `${name}(s)`)) return { c: '0', t: T.err };
      if (name !== 'FPSTR' && A[0].k !== 'str') return g.err(n, `${name}() needs text in quotes, like ${name}("Hello")`);
      g.inFlash = true;
      const e = ev(0);
      g.inFlash = false;
      return e;
    }
    case 'pgm_read_byte': case 'pgm_read_word': case 'pgm_read_dword': case 'pgm_read_float': case 'pgm_read_ptr':
    case 'pgm_read_byte_near': case 'pgm_read_word_near': case 'pgm_read_dword_near': case 'pgm_read_float_near': {
      if (!need(1, 1, `${name}(address)`)) return { c: '0', t: T.err };
      const a = ev(0);
      if (a.t.k === 'err') return a;
      if (a.t.k !== 'ptr' && a.t.k !== 'arr') return g.err(n, `${name}() needs an address, like ${name}(&table[i])`);
      const el = a.t.k === 'arr' ? a.t.of : a.t.to;
      const p = g.decay(a);
      if (el.k === 'ptr' || name === 'pgm_read_ptr') return { c: `${p}.get()`, t: el.k === 'ptr' ? el : ptr(T.void) };
      const kind = name.replace('pgm_read_', '').replace('_near', '');
      const rt = { byte: T.typedefs.uint8_t, word: T.typedefs.uint16_t, dword: T.typedefs.uint32_t, float: T.float }[kind];
      return { c: g.conv({ c: `${p}.get()`, t: el }, rt, n, 'cast'), t: rt };
    }
    case 'strcpy_P': case 'strncpy_P': case 'strlen_P': case 'strcmp_P': case 'strcat_P': case 'memcpy_P': case 'strncmp_P':
      return builtinCall(g, name.slice(0, -2), argNodes, n, isVoid);
    case 'sprintf_P': case 'snprintf_P':
      return builtinCall(g, name.slice(0, -2), argNodes, n, isVoid);
    case 'digitalPinToInterrupt': {
      if (!need(1, 1, 'digitalPinToInterrupt(pin)')) return { c: '0', t: T.err };
      const a = ev(0);
      if (a.k !== undefined) {
        const p = Number(a.k);
        const k = T.avr ? (g.board.interrupts?.[p] ?? -1) : (g.board.pins?.[p] !== undefined || !g.board.pins ? p : -1);
        return { c: g.litCode(k), t: T.int, k };
      }
      return { c: `C.pin2irq(${g.conv(a, T.int, A[0], 'arg')})`, t: T.int };
    }
    case 'attachInterrupt': {
      if (!need(3, 3, 'void attachInterrupt(uint8_t, void (*)(), int)')) return { c: '0', t: T.err };
      const num = ev(0), fe = ev(1), mode = ev(2);
      let fcode;
      if (fe.t.k === 'fnset') {
        const f = fe.t.sym.fns.find(x => x.params.length === 0) || fe.t.sym.fns[0];
        if (f.params.length || f.ret.k !== 'void') return g.err(A[1], `invalid conversion from '${tyStr(f.ret)} (*)(${f.params.map(p => tyStr(p.ty)).join(', ')})' to 'void (*)()' [-fpermissive] (an interrupt function must be void name() with no parameters)`);
        g.isrs.add(f.id);
        f.used = true;
        g.f.calls.add(f.id);
        fcode = f.js;
      } else if (fe.t.k === 'ptr' && fe.t.to.k === 'fn') fcode = fe.c;
      else if (fe.t.k === 'err') return fe;
      else return g.err(A[1], `invalid conversion from ${q(fe.t)} to 'void (*)()' [-fpermissive]`);
      g.record(name, [num, { k: undefined }, mode], n);
      return { c: `C.attachInterrupt(${g.conv(num, T.int, A[0], 'arg')}, ${fcode}, ${g.conv(mode, T.int, A[2], 'arg')})`, t: T.void };
    }
    case 'random': {
      if (!need(1, 2, 'long random(long, long)')) return { c: '0', t: T.err };
      const args = argNodes.map((a, i) => g.conv(g.expr(a), T.long, a, 'arg'));
      return { c: nargs === 1 ? `C.random(${args[0]})` : `C.random2(${args[0]}, ${args[1]})`, t: T.long };
    }
    case 'sprintf': case 'snprintf': {
      const sn = name === 'snprintf';
      const fixed = sn ? 3 : 2;
      if (nargs < fixed) return g.err(n, `too few arguments to function 'int ${name}(char*, ${sn ? 'size_t, ' : ''}const char*, ...)'`);
      const buf = ev(0);
      const bc = g.conv(buf, ptr(T.char), A[0], 'arg');
      const lim = sn ? g.conv(ev(1), T.typedefs.size_t, A[1], 'arg') : '-1';
      const f = printfArgs(g, argNodes.slice(fixed - 1), n, fixed);
      if (!f) return { c: '0', t: T.err };
      g.used.add('printf');
      g.cost(T.avr ? 2000 : 300);
      return { c: `C.sprintf(${bc}, ${lim}, ${f})`, t: T.int };
    }
    case 'sscanf': return scanfCall(g, argNodes, n);
    case 'qsort': {
      // qsort(base, count, sizeof(element), compare): compare gets two pointers to elements (const void *)
      const sig = 'void qsort(void*, size_t, size_t, int (*)(const void*, const void*))';
      if (!need(4, 4, sig)) return { c: '0', t: T.err };
      const [base, cnt, size, cmp] = argNodes.map(a => g.expr(a));
      if ([base, cnt, size, cmp].some(a => a.t.k === 'err')) return { c: '0', t: T.err };
      if (base.t.k !== 'arr' && base.t.k !== 'ptr') return g.err(A[0], `invalid conversion from ${q(base.t)} to 'void*' [-fpermissive]`);
      const fn = cmp.t.k === 'fnset' ? cmp.t.sym.fns.find(f => f.params.length === 2) : null;
      if (!fn && !(cmp.t.k === 'ptr' && cmp.t.to.k === 'fn') && cmp.t.k !== 'lambda')
        return g.err(A[3], `invalid conversion from ${q(cmp.t)} to 'int (*)(const void*, const void*)' [-fpermissive] (pass a function such as int compare(const void *a, const void *b))`);
      if (fn && !fn.params.every(p => p.ty.k === 'ptr' && p.ty.to.k === 'void'))
        return g.err(A[3], `invalid conversion from '${tyStr(fn.ret)} (*)(${fn.params.map(p => tyStr(p.ty)).join(', ')})' to 'int (*)(const void*, const void*)' [-fpermissive]`);
      const el = base.t.k === 'arr' ? base.t.of : base.t.to;
      if (size.k !== undefined && el.k !== 'void' && Number(size.k) !== sizeOf(el, T))
        g.warn(A[2], `qsort() is told each element has ${size.k} bytes, but ${q(el)} has ${sizeOf(el, T)} on this board: write sizeof(${exprName(A[0])}[0])`);
      g.cost(T.avr ? 600 : 60);
      return { c: `C.qsort(${g.decay(base)}, ${g.conv(cnt, T.typedefs.size_t, A[1], 'arg')}, ${g.libArg(cmp, A[3])})`, t: T.void };
    }
    case 'printf': {
      if (nargs < 1) return g.err(n, `too few arguments to function 'int printf(const char*, ...)'`);
      const f = printfArgs(g, argNodes, n, 1);
      if (!f) return { c: '0', t: T.err };
      if (T.avr) { g.warn(n, `printf() prints nothing on an AVR board (there is no console): use Serial.print(), or sprintf() into a buffer and print that`); return { c: `(${f}, 0)`, t: T.int }; }
      g.yieldy(n);
      return { c: `(yield* C.ser[0].$print(H.fmt(${f})))`, t: T.int };
    }
  }
  return null;
}

// sscanf(text, format, &a, …): every argument after the format is a pointer; with a literal format GCC's -Wformat
// checks each pointer against its conversion (the classic bug is a missing &)
function scanfCall(g, A, n) {
  const T = g.T;
  if (A.length < 2) return g.err(n, `too few arguments to function 'int sscanf(const char*, const char*, ...)'`);
  const se = g.expr(A[0]), fe = g.expr(A[1]);
  if (se.t.k === 'err' || fe.t.k === 'err') return { c: '0', t: T.err };
  for (const [e, node] of [[se, A[0]], [fe, A[1]]]) {
    if (e.t.k === 'String') return g.err(node, `cannot convert ${q(e.t)} to 'const char*' (use .c_str())`);
  }
  const cs = e => (e.lit !== undefined ? g.strOf(e, null) : `H.cs(${g.conv(e, ptr(withConst(T.char)), null, 'arg')})`);
  const specs = fe.lit !== undefined ? parseScan(fe.lit) : null;
  const ptrs = [], kinds = [];
  A.slice(2).forEach((node, i) => {
    const a = g.expr(node);
    if (a.t.k === 'err') return;
    const s = specs?.[i];
    const argNo = i + 3;
    if (a.t.k !== 'ptr' && a.t.k !== 'arr') {
      if (s) g.warn(node, `format '${s.text}' expects argument of type '${scanWants(s, T)}*', but argument ${argNo} has type '${tyStr(a.t)}' [-Wformat=] (sscanf needs the address: write &${node.k === 'id' ? node.name : 'x'})`);
      else g.err(node, `sscanf() needs the address of each variable to fill, like &x`);
      ptrs.push('null'); kinds.push('"i4"');
      return;
    }
    const el = a.t.k === 'arr' ? a.t.of : a.t.to;
    let kind;
    if (s && (s.conv === 's' || s.conv[0] === '[')) kind = 's';
    else if (s?.conv === 'c') kind = 'c';
    else if (el.k === 'float') kind = el.bits === 32 ? 'f4' : 'f8';
    else if (el.k === 'int' || el.k === 'enum') { const b = el.k === 'enum' ? T.int : el; kind = b.bool ? 'u1' : `${b.signed ? 'i' : 'u'}${b.bits / 8}`; }
    else kind = 's';
    if (s && s.conv !== 'n') {
      const want = scanWants(s, T);
      const got = noConst(el);
      const isText = s.conv === 's' || s.conv === 'c' || s.conv[0] === '[';
      const ok = isText ? got.k === 'int' && got.bits === 8 : 'eEfFgG'.includes(s.conv) ? got.k === 'float' && (got.name === 'float') === !(s.len === 'l' || s.len === 'L')
        : (got.k === 'int' || got.k === 'enum') && sizeOf(got, T) === scanBytes(s, T);
      if (!ok) g.warn(node, `format '${s.text}' expects argument of type '${want}*', but argument ${argNo} has type '${tyStr(a.t.k === 'arr' ? ptr(a.t.of) : a.t)}' [-Wformat=]`);
    }
    ptrs.push(g.decay(a)); kinds.push(JSON.stringify(kind));
  });
  if (specs && specs.length > A.length - 2) g.warn(n, `too few arguments for format: '${fe.lit}' has ${specs.length} conversions but ${A.length - 2} variable${A.length === 3 ? '' : 's'} [-Wformat=]`);
  g.cost(T.avr ? 1500 : 200);
  return { c: `C.sscanf(${cs(se)}, ${cs(fe)}, [${ptrs.join(', ')}], [${kinds.join(', ')}])`, t: T.int };
}
// the stored conversions of a scanf format (not %*d, not %%)
function parseScan(fmt) {
  const out = [];
  const re = /%(\*)?(\d+)?(hh|h|ll|l|L|z|j)?(\[\^?\]?[^\]]*\]|[diouxXcsfFeEgGn%])/g;
  let m;
  while ((m = re.exec(fmt))) if (m[4] !== '%' && !m[1]) out.push({ text: m[0], len: m[3] || '', conv: m[4] });
  return out;
}
const scanBytes = (s, T) => ({ hh: 1, h: 2, l: 4, ll: 8, z: T.ptrBytes, j: 8 }[s.len] ?? T.intBits / 8);
function scanWants(s, T) {
  if (s.conv === 's' || s.conv === 'c' || s.conv[0] === '[') return 'char';
  if ('eEfFgG'.includes(s.conv)) return s.len === 'l' ? 'double' : s.len === 'L' ? 'long double' : 'float';
  if (s.conv === 'n') return 'int';
  const uns = !'di'.includes(s.conv);
  const base = { hh: 'char', h: 'short int', l: 'long int', ll: 'long long int', z: 'size_t', j: 'intmax_t' }[s.len] || 'int';
  return uns ? (base === 'char' ? 'unsigned char' : base === 'int' ? 'unsigned int' : base === 'size_t' ? 'size_t' : base.replace(' int', ' unsigned int')) : base === 'char' ? 'signed char' : base;
}

// format string + arguments → `fmtCode, [[kind, value], …]` for H.fmt / C.sprintf. Emits GCC -Wformat warnings.
function printfArgs(g, nodes, n, firstArgNo) {
  const T = g.T;
  const fe = g.expr(nodes[0]);
  if (fe.t.k === 'err') return null;
  if (fe.t.k === 'String') { g.err(nodes[0], `cannot convert 'String' to 'const char*' (use .c_str())`); return null; }
  const fmt = fe.lit !== undefined ? g.strOf(fe, nodes[0]) : `H.cs(${g.conv(fe, ptr(withConst(T.char)), nodes[0], 'arg')})`;
  const args = nodes.slice(1).map(a => g.expr(a));
  const kinds = [];
  args.forEach((a, i) => {
    const t = a.t;
    const node = nodes[i + 1];
    if (t.k === 'err') return;
    if (t.k === 'String' || t.k === 'struct' || t.k === 'lib') {
      g.err(node, `cannot pass objects of non-trivially-copyable type '${t.k === 'String' ? 'class String' : tyStr(t)}' through '...'${t.k === 'String' ? ' (use .c_str() to pass the text)' : ''}`);
      return;
    }
    if (t.k === 'float' || t.k === 'dyn') { kinds.push(`[${JSON.stringify(T.avr ? 'f4' : 'f8')}, ${g.val(a)}]`); return; }
    if (t.k === 'int' || t.k === 'enum') {
      const p = t.k === 'enum' ? T.int : promote(t, T);
      kinds.push(`[${JSON.stringify(`${p.signed ? 'i' : 'u'}${p.bits / 8}`)}, ${g.val(a)}]`);
      return;
    }
    if (isCStr(t) || a.lit !== undefined) { kinds.push(`["p${T.ptrBytes}", ${g.strOf(a, node)}]`); return; }
    kinds.push(`["p${T.ptrBytes}", ""]`);
  });
  if (fe.lit !== undefined) {
    const specs = parseFormat(fe.lit).filter(s => s.conv && s.conv !== '%');
    let k = 0;
    for (const s of specs) {
      if (s.width === '*') k++;
      if (s.prec === '*') k++;
      const exp = expectedArg(s);
      if (!exp) continue;
      const a = args[k];
      if (!a) { g.warn(n, `format '${s.text}' expects a matching '${exp.name}' argument [-Wformat=]`); break; }
      const t = a.t;
      const argNo = firstArgNo + 1 + k;
      let ok = true;
      if (exp.kind === 'int') {
        const p = t.k === 'int' ? promote(t, T) : null;
        ok = (t.k === 'int' || (t.k === 'enum' && !t.scoped)) && (t.k === 'enum' ? exp.rank === 3 : p.rank === exp.rank || (p.rank === 3 && exp.rank === 3));
      } else if (exp.kind === 'float') ok = t.k === 'float';
      else if (exp.kind === 'str') ok = isCStr(t) || a.lit !== undefined;
      else if (exp.kind === 'ptr') ok = t.k === 'ptr' || t.k === 'arr';
      if (!ok && t.k !== 'err' && t.k !== 'String') g.warn(nodes[k + 1], `format '${s.text}' expects argument of type '${exp.name}', but argument ${argNo} has type ${q(t.k === 'arr' ? ptr(t.of) : t)} [-Wformat=]`);
      if (exp.kind === 'float' && T.avr) g.warn(nodes[k + 1], `'${s.text}' does not work in sprintf on AVR boards: it prints '?'. Turn the number into text with dtostrf(value, width, decimals, buffer) and print that with %s`);
      k++;
    }
    if (k < args.length) g.warn(n, `too many arguments for format [-Wformat-extra-args]`);
  }
  return `${fmt}, [${kinds.join(', ')}]`;
}

// ---- print/println formatting (compile-time, from the static type) ----
function printText(g, args, nodes, n, owner, mname) {
  const T = g.T;
  if (!args.length) return '""';
  if (args.length > 2) { g.err(n, `no matching function for call to '${owner}::${mname}(${args.map(a => tyStr(a.t)).join(', ')})'`); return '""'; }
  const [e, f] = args;
  const t = e.t;
  if (t.k === 'err' || f?.t.k === 'err') return '""';
  const noMatch = () => { g.err(n, `no matching function for call to '${owner}::${mname}(${args.map(a => (a.lit !== undefined ? `const char [${a.lit.length + 1}]` : tyStr(a.t))).join(', ')})'`); return '""'; };
  if (f && !(isInt(f.t) || f.t.k === 'enum')) return noMatch();
  const fv = f ? g.val(f) : null;
  if (e.lit !== undefined) return f ? noMatch() : g.strOf(e, nodes[0]);
  if (t.k === 'String' && t.std) { g.err(n, `no matching function for call to '${owner}::${mname}(std::string&)' (print the text with ${mname}(s.c_str()))`); return '""'; }
  if (t.k === 'String') return f ? noMatch() : e.c;
  if (isCStr(t)) return f ? noMatch() : `H.cs(${g.decay(e)})`;
  if (t.k === 'int' && t.bits === 64) {
    if (T.avr) { g.err(n, `call of overloaded '${mname}(${tyStr(t)})' is ambiguous (an AVR board cannot print 64-bit numbers: cast to long or unsigned long)`); return '""'; }
    return `H.pB(${g.val(e)}, ${fv ?? 10}, ${t.signed})`;
  }
  if (t.k === 'int' && t.char && !f) return `String.fromCharCode(${g.val(e)} & 255)`;
  if (t.k === 'int' || (t.k === 'enum' && !t.scoped)) {
    const signed = t.k === 'enum' || t.bool || t.signed || (t.char && t.signed);
    if (!f) return `String(${g.val(e)})`;
    return signed ? `H.pS(${g.val(e)}, ${fv})` : `H.pU(${g.val(e)}, ${fv})`;
  }
  if (t.k === 'float') { g.used.add('float'); return `H.pF(${e.c}, ${fv ?? 2})`; }
  if (t.k === 'dyn' || t.k === 'lib' || t.k === 'libtype') return `H.pD(${e.c}${f ? `, ${fv}` : ''})`;
  return noMatch();
}

// ---- methods of Serial, ESP, String and library objects ----
export function methodCall(g, m, n, isVoid) {
  const t = m.ty;
  if (t.k === 'serial') return serialMethod(g, m, n);
  if (t.k === 'esp') return espMethod(g, m, n);
  if (t.k === 'String' && t.std) return stdStringMethod(g, m, n);
  if (t.k === 'String') return stringMethod(g, m, n, isVoid);
  if (t.k === 'vec') return vecMethod(g, m, n);
  if (t.k === 'lib') {
    const ms = t.spec?.methods;
    const has = x => !ms || x in ms;
    if (['print', 'println', 'printf'].includes(m.name) && !(ms && m.name in ms && m.name === 'printf')) {
      const T = g.T;
      if (m.name === 'printf' && T.avr) return g.err(n, `'class ${t.name}' has no member named 'printf' (AVR boards have no printf: use sprintf() into a buffer, then print it)`);
      if (!has('print') && !has('write')) return g.err(n, `'class ${t.name}' has no member named '${m.name}'`);
      let text;
      if (m.name === 'printf') { const f = printfArgs(g, n.args, n, 1); if (!f) return { c: '0', t: T.err }; text = `H.fmt(${f})`; }
      else text = printText(g, n.args.map(a => g.expr(a)), n.args, n, t.name, m.name);
      g.yieldy(n);
      g.cost(g.cyc.call * 2);
      g.noteLibCall(m, m.name, n);
      const nl = m.name === 'println';
      if (has('print')) {
        if (nl) return { c: `(yield* H.lc(${m.obj}, "println", ${n.args.length ? `[${text}]` : '[]'}, null))`, t: T.typedefs.size_t };
        return { c: `(yield* H.lc(${m.obj}, "print", [${text}], null))`, t: T.typedefs.size_t };
      }
      return { c: `(yield* H.lwrite(${m.obj}, ${text}${nl ? ' + "\\r\\n"' : ''}))`, t: T.typedefs.size_t };
    }
    return g.libMethod(m, n);
  }
  return g.err(n, `request for member '${m.name}' in an object of type ${q(t)} that has no methods`);
}

const SERIAL_METHODS = ['begin', 'end', 'available', 'availableForWrite', 'read', 'peek', 'flush', 'write', 'print', 'println', 'printf', 'setTimeout', 'getTimeout',
  'parseInt', 'parseFloat', 'readString', 'readStringUntil', 'readBytes', 'readBytesUntil', 'find', 'findUntil', 'baudRate', 'setRxBufferSize', 'setTxBufferSize', 'updateBaudRate'];
const ESP_SERIAL_ONLY = ['printf', 'getTimeout', 'baudRate', 'setRxBufferSize', 'setTxBufferSize', 'updateBaudRate'];

function serialMethod(g, m, n) {
  const T = g.T, o = m.obj, name = m.name, cls = m.ty.cls;
  const A = n.args, nargs = A.length;
  g.used.add('Serial');
  if (!SERIAL_METHODS.includes(name) || (T.avr && ESP_SERIAL_ONLY.includes(name))) {
    const near = closest(name, SERIAL_METHODS.filter(x => !T.avr || !ESP_SERIAL_ONLY.includes(x)));
    const extra = name === 'printf' ? ' (AVR boards have no Serial.printf: use sprintf() into a char buffer, then Serial.print it)' : near ? `; did you mean '${near}'?` : '';
    return g.err(n, `'class ${cls}' has no member named '${name}'${extra}`);
  }
  const bad = () => g.err(n, `no matching function for call to '${cls}::${name}(${A.map(a => tyStr(g.expr(a).t)).join(', ')})'`);
  const num = (i, ty = T.long) => g.conv(g.expr(A[i]), ty, A[i], 'arg');
  const gen = (code, t) => { g.yieldy(n); g.cost(g.cyc.call * 2); return { c: `(yield* ${code})`, t }; };
  switch (name) {
    case 'begin': {
      if (nargs < 1 || nargs > 4) return bad();
      const args = A.map(a => g.expr(a));
      g.record(`${m.ty.name}.begin`, args, n);
      return { c: `${o}.begin(${args.map((a, i) => g.conv(a, T.ulong, A[i], 'arg')).join(', ')})`, t: T.void };
    }
    case 'end': return nargs ? bad() : { c: `${o}.end()`, t: T.void };
    case 'available': case 'availableForWrite': case 'read': case 'peek':
      return nargs ? bad() : { c: `${o}.${name}()`, t: T.int };
    case 'flush': return nargs ? bad() : gen(`${o}.$flush()`, T.void);
    case 'setTimeout': return nargs !== 1 ? bad() : { c: `${o}.setTimeout(${num(0, T.ulong)})`, t: T.void };
    case 'getTimeout': case 'baudRate': return nargs ? bad() : { c: `${o}.${name}()`, t: T.ulong };
    case 'setRxBufferSize': case 'setTxBufferSize': case 'updateBaudRate': return nargs !== 1 ? bad() : { c: `${o}.${name}(${num(0, T.ulong)})`, t: T.void };
    case 'print': case 'println': {
      const args = A.map(a => g.expr(a));
      const text = printText(g, args, A, n, cls, name);
      return gen(`${o}.$print(${text}${name === 'println' ? ' + "\\r\\n"' : ''})`, T.typedefs.size_t);
    }
    case 'printf': {
      const f = printfArgs(g, A, n, 1);
      if (!f) return { c: '0', t: T.err };
      return gen(`${o}.$print(H.fmt(${f}))`, T.typedefs.size_t);
    }
    case 'write': {
      if (nargs === 1) {
        const a = g.expr(A[0]);
        if (a.t.k === 'err') return a;
        if (a.lit !== undefined || a.t.k === 'String' || isCStr(a.t)) return gen(`${o}.$print(${a.t.k === 'String' ? a.c : g.strOf(a, A[0])})`, T.typedefs.size_t);
        if (isInt(a.t)) return gen(`${o}.$print(String.fromCharCode(${g.val(a)} & 255))`, T.typedefs.size_t);
        return bad();
      }
      if (nargs === 2) {
        const b = g.expr(A[0]);
        if (b.t.k !== 'arr' && b.t.k !== 'ptr') return bad();
        return gen(`${o}.$print(H.bytes(${g.decay(b)}, ${num(1, T.int)}))`, T.typedefs.size_t);
      }
      return bad();
    }
    case 'parseInt': case 'parseFloat':
      if (nargs > 2) return bad();
      return gen(`${o}.$${name}()`, name === 'parseInt' ? T.long : T.float);
    case 'readString': return nargs ? bad() : { ...gen(`${o}.$readStringUntil(-1)`, T.String), temp: true };
    case 'readStringUntil': return nargs !== 1 ? bad() : { ...gen(`${o}.$readStringUntil(${num(0, T.int)})`, T.String), temp: true };
    case 'readBytes': case 'readBytesUntil': {
      const off = name === 'readBytesUntil' ? 1 : 0;
      if (nargs !== 2 + off) return bad();
      const b = g.expr(A[off]);
      if (b.t.k !== 'arr' && b.t.k !== 'ptr') return bad();
      return gen(`${o}.$readBytes(${off ? num(0, T.int) : '-1'}, ${g.decay(b)}, ${num(off + 1, T.int)})`, T.typedefs.size_t);
    }
    case 'find': case 'findUntil': {
      if (nargs !== (name === 'find' ? 1 : 2)) return bad();
      const s = A.map(a => g.strOf(g.expr(a), a));
      return gen(`${o}.$find(${s[0]}, ${s[1] ?? 'null'})`, T.bool);
    }
  }
  return bad();
}

function espMethod(g, m, n) {
  const T = g.T, name = m.name;
  const table = {
    restart: [T.void, 'C.espRestart()'], getFreeHeap: [T.typedefs.uint32_t, 'C.freeHeap()'], getHeapSize: [T.typedefs.uint32_t, 'C.heapSize()'],
    getCpuFreqMHz: [T.typedefs.uint32_t, String(g.board.cpuMHz || 240)], getFlashChipSize: [T.typedefs.uint32_t, String(4 * 1024 * 1024)],
    getChipModel: [ptr(withConst(T.char)), `H.litOf(${JSON.stringify(g.board.core === 'esp32c3' ? 'ESP32-C3' : g.board.core === 'esp8266' ? 'ESP8266' : 'ESP32-D0WDQ6')})`],
    getChipId: [T.typedefs.uint32_t, 'C.chipId()'], getEfuseMac: [T.typedefs.uint64_t, 'C.efuseMac()'], getMaxAllocHeap: [T.typedefs.uint32_t, 'C.freeHeap()'],
    getMinFreeHeap: [T.typedefs.uint32_t, 'C.freeHeap()'], getSdkVersion: [ptr(withConst(T.char)), 'H.litOf("v5.1")'],
  };
  if (!table[name]) {
    const near = closest(name, Object.keys(table));
    return g.err(n, `'class EspClass' has no member named '${name}'${near ? `; did you mean '${near}'?` : ''}`);
  }
  if (n.args.length) return g.err(n, `no matching function for call to 'EspClass::${name}(${n.args.map(a => tyStr(g.expr(a).t)).join(', ')})'`);
  const [t, c] = table[name];
  return { c, t };
}

const STRING_METHODS = ['length', 'charAt', 'substring', 'indexOf', 'lastIndexOf', 'toInt', 'toFloat', 'toDouble', 'trim', 'toUpperCase', 'toLowerCase',
  'startsWith', 'endsWith', 'equals', 'equalsIgnoreCase', 'compareTo', 'replace', 'remove', 'concat', 'c_str', 'reserve', 'setCharAt', 'getBytes',
  'toCharArray', 'isEmpty', 'clear'];

function stringMethod(g, m, n, isVoid) {
  const T = g.T, name = m.name, A = n.args, nargs = A.length;
  const se = m.objE;
  const s = se.c;
  if (!STRING_METHODS.includes(name) || (T.avr && (name === 'isEmpty' || name === 'clear'))) {
    const near = closest(name, STRING_METHODS);
    return g.err(n, `'class String' has no member named '${name}'${near ? `; did you mean '${near}'?` : ''}`);
  }
  const bad = () => g.err(n, `no matching function for call to 'String::${name}(${A.map(a => tyStr(g.expr(a).t)).join(', ')})'`);
  const num = (i, ty = T.uint) => g.conv(g.expr(A[i]), ty, A[i], 'arg');
  // text argument: String, char*, literal or a single char
  const text = (i, allowChar = true) => {
    const a = g.expr(A[i]);
    if (a.t.k === 'int' && a.t.char && allowChar) return `String.fromCharCode(${g.val(a)} & 255)`;
    if (a.t.k === 'String' || isCStr(a.t) || a.lit !== undefined) return g.strOf(a, A[i]);
    if (a.t.k === 'err') return '""';
    g.err(A[i], `no matching function for call to 'String::${name}(${tyStr(a.t)})'`);
    return '""';
  };
  // mutating methods write the new value back into the String variable
  const mutate = (code, ret = { c: 'undefined', t: T.void }) => {
    if (!se.lv) return { c: `(${code}, ${ret.c})`, t: ret.t };
    if (se.t.cst || se.sym?.isConst) return g.err(n, `passing 'const String' as 'this' argument discards qualifiers [-fpermissive]`);
    g.cost(150);
    const pre = [];
    const lv = g.lvStable(se.lv, pre);
    const set = g.lvSet(lv, code.replace(/\$S\$/g, g.lvGet(lv)));
    return { c: `(${[...pre, set].join(', ')}${ret.c !== 'undefined' ? `, ${ret.c}` : ''})`, t: ret.t };
  };
  g.cost(40);
  switch (name) {
    case 'length': return nargs ? bad() : { c: `${s}.length`, t: T.uint };
    case 'charAt': return nargs !== 1 ? bad() : { c: `H.sat(${s}, ${num(0)})`, t: T.char };
    case 'substring': return nargs < 1 || nargs > 2 ? bad() : { c: `H.ssub(${s}, ${num(0)}${nargs > 1 ? `, ${num(1)}` : ''})`, t: T.String, temp: true };
    case 'indexOf': case 'lastIndexOf':
      if (nargs < 1 || nargs > 2) return bad();
      return { c: `H.${name === 'indexOf' ? 'sidx' : 'slast'}(${s}, ${text(0)}${nargs > 1 ? `, ${num(1, T.int)}` : ''})`, t: T.int };
    case 'toInt': return nargs ? bad() : { c: `H.stoi(${s})`, t: T.long };
    case 'toFloat': return nargs ? bad() : { c: `Math.fround(H.stof(${s}))`, t: T.float };
    case 'toDouble': return nargs ? bad() : { c: numConv(`H.stof(${s})`, { k: 'float', bits: 64 }, T.double), t: T.double };
    case 'trim': return nargs ? bad() : mutate(`H.strim($S$)`);
    case 'toUpperCase': return nargs ? bad() : mutate(`H.supper($S$)`);
    case 'toLowerCase': return nargs ? bad() : mutate(`H.slower($S$)`);
    case 'clear': return nargs ? bad() : mutate(`""`);
    case 'startsWith': return nargs < 1 || nargs > 2 ? bad() : { c: `H.sstarts(${s}, ${text(0, false)}${nargs > 1 ? `, ${num(1)}` : ''})`, t: T.bool };
    case 'endsWith': return nargs !== 1 ? bad() : { c: `(${s}.endsWith(${text(0, false)}) ? 1 : 0)`, t: T.bool };
    case 'equals': return nargs !== 1 ? bad() : { c: `(${s} === ${text(0, false)})`, t: T.bool, jb: true };
    case 'equalsIgnoreCase': return nargs !== 1 ? bad() : { c: `H.seqi(${s}, ${text(0, false)})`, t: T.bool };
    case 'compareTo': return nargs !== 1 ? bad() : { c: `H.scmp(${s}, ${text(0, false)})`, t: T.int };
    case 'isEmpty': return nargs ? bad() : { c: `(${s}.length === 0)`, t: T.bool, jb: true };
    case 'replace': return nargs !== 2 ? bad() : mutate(`H.sreplace($S$, ${text(0)}, ${text(1)})`);
    case 'remove': return nargs < 1 || nargs > 2 ? bad() : mutate(`H.sremove($S$, ${num(0)}${nargs > 1 ? `, ${num(1)}` : ''})`);
    case 'setCharAt': return nargs !== 2 ? bad() : mutate(`H.sset($S$, ${num(0)}, ${num(1, T.char)})`);
    case 'concat': {
      if (nargs !== 1) return bad();
      const a = g.expr(A[0]);
      return mutate(`H.scat($S$, ${g.strOf(a, A[0])})`, { c: '1', t: T.bool });
    }
    case 'reserve': return nargs !== 1 ? bad() : { c: `(${num(0)}, 1)`, t: T.bool };
    case 'c_str': return nargs ? bad() : { c: `H.cstrOf(${s})`, t: ptr(withConst(T.char)) };
    case 'getBytes': case 'toCharArray': {
      if (nargs < 2 || nargs > 3) return bad();
      const b = g.expr(A[0]);
      if (b.t.k !== 'arr' && b.t.k !== 'ptr') return bad();
      return { c: `H.tca(${s}, ${g.decay(b)}, ${num(1)}${nargs > 2 ? `, ${num(2)}` : ''})`, t: T.void };
    }
  }
  return bad();
}
