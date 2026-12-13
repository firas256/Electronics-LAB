// R-lang — C++ types for one board. Sizes follow the real compilers: on AVR int is 16 bits and double is a
// 32-bit float; on ESP32/RP2040/ESP8266 int is 32 bits and double is 64 bits. `char` is signed only on AVR
// (Xtensa, RISC-V and ARM GCC use unsigned char). Every runtime value of an integer type is kept normalized
// to its width, so arithmetic wraps exactly like on the board.
// C++ library types: std::string ({ k: 'String', std: true }, same byte-string value as String but no implicit
// conversions between the two), std::vector<T> ({ k: 'vec', of }), std::function<R(A…)> ({ k: 'stdfn', ret, params })
// and the closure type of a lambda ({ k: 'lambda', fn, cap }).

export function makeTypes(board) {
  const avr = board.core === 'avr';
  const intBits = board.intBits || (avr ? 16 : 32);
  const dblBits = board.doubleBits || (avr ? 32 : 64);
  const I = (name, bits, signed, rank, extra = {}) => ({ k: 'int', name, bits, signed, rank, ...extra });
  const T = {
    avr, intBits, dblBits, ptrBytes: avr ? 2 : 4, stringBytes: avr ? 6 : 12,
    void: { k: 'void', name: 'void' },
    bool: I('bool', 8, false, 0, { bool: true }),
    char: I('char', 8, avr, 1, { char: true }),
    schar: I('signed char', 8, true, 1),
    uchar: I('unsigned char', 8, false, 1),
    short: I('short int', 16, true, 2),
    ushort: I('short unsigned int', 16, false, 2),
    int: I('int', intBits, true, 3),
    uint: I('unsigned int', intBits, false, 3),
    long: I('long int', 32, true, 4),
    ulong: I('long unsigned int', 32, false, 4),
    llong: I('long long int', 64, true, 5),
    ullong: I('long long unsigned int', 64, false, 5),
    float: { k: 'float', name: 'float', bits: 32 },
    double: { k: 'float', name: 'double', bits: dblBits },
    String: { k: 'String', name: 'String' },
    stdstring: { k: 'String', name: 'std::string', std: true },
    dyn: { k: 'dyn', name: 'auto' },
    err: { k: 'err', name: '<error>' },
    nullptr: { k: 'nullptr', name: 'std::nullptr_t' },
  };
  const alias = (t, name) => ({ ...t, alias: name });
  T.typedefs = {
    byte: alias(T.uchar, 'byte'), boolean: alias(T.bool, 'boolean'), word: alias(avr ? T.uint : T.ushort, 'word'),
    size_t: alias(T.uint, 'size_t'), ssize_t: alias(T.int, 'ssize_t'), uintptr_t: alias(T.uint, 'uintptr_t'),
    int8_t: alias(T.schar, 'int8_t'), uint8_t: alias(T.uchar, 'uint8_t'),
    int16_t: alias(avr ? T.int : T.short, 'int16_t'), uint16_t: alias(avr ? T.uint : T.ushort, 'uint16_t'),
    int32_t: alias(T.long, 'int32_t'), uint32_t: alias(T.ulong, 'uint32_t'),
    int64_t: alias(T.llong, 'int64_t'), uint64_t: alias(T.ullong, 'uint64_t'),
    String: T.String, __FlashStringHelper: alias(T.char, '__FlashStringHelper'),
  };
  return T;
}

export const ptr = (to) => ({ k: 'ptr', to });
export const arr = (of, n) => ({ k: 'arr', of, n });
export const withConst = t => (t.cst ? t : { ...t, cst: true });
export const noConst = t => (t.cst ? { ...t, cst: false } : t);

export const isInt = t => t.k === 'int' || (t.k === 'enum' && !t.scoped);
export const isIntegral = t => t.k === 'int' || t.k === 'enum';
export const isFloat = t => t.k === 'float';
export const isArith = t => isInt(t) || t.k === 'float' || t.k === 'dyn';
export const isBig = t => t.k === 'int' && t.bits === 64;
export const isCharLike = t => t.k === 'int' && t.bits === 8 && !t.bool;
export const isCStr = t => (t.k === 'ptr' || t.k === 'arr') && isCharLike(t.k === 'ptr' ? t.to : t.of) && (t.k === 'ptr' || t.of.k === 'int');
export const isObj = t => t.k === 'struct' || t.k === 'lib' || t.k === 'libtype' || t.k === 'vec';
export const vecOf = of => ({ k: 'vec', of });

// structural type equality, ignoring const
export function sameType(a, b) {
  if (a === b) return true;
  if (!a || !b || a.k !== b.k) return false;
  switch (a.k) {
    case 'int': return a.bits === b.bits && a.signed === b.signed && !!a.bool === !!b.bool && !!a.char === !!b.char && a.rank === b.rank;
    case 'float': return a.name === b.name;
    case 'ptr': return sameType(a.to, b.to);
    case 'arr': return a.n === b.n && sameType(a.of, b.of);
    case 'struct': case 'enum': case 'lib': case 'libtype': return a.name === b.name;
    case 'fn': case 'stdfn': return sameType(a.ret, b.ret) && a.params.length === b.params.length && a.params.every((p, i) => sameType(p, b.params[i]));
    case 'String': return !!a.std === !!b.std;
    case 'vec': return sameType(a.of, b.of);
    case 'lambda': return a.fn === b.fn;
    default: return true;
  }
}

// type spelling for messages (GCC style)
export function tyStr(t) {
  if (!t) return '?';
  const c = t.cst ? 'const ' : '';
  switch (t.k) {
    case 'int': case 'float': return c + (t.alias || t.name);
    case 'ptr':
      if (t.to.k === 'fn') return `${tyStr(t.to.ret)} (*)(${t.to.params.map(tyStr).join(', ')})`;
      return `${tyStr(t.to)}*` + (t.cst ? ' const' : '');
    case 'arr': {
      let dims = '', b = t;
      while (b.k === 'arr') { dims += `[${b.n ?? ''}]`; b = b.of; }
      return `${tyStr(b)} ${dims}`;
    }
    case 'ref': return `${tyStr(t.to)}&`;
    case 'fn': return `${tyStr(t.ret)}(${t.params.map(tyStr).join(', ')})`;
    case 'struct': return c + t.name;
    case 'serial': return t.cls;
    case 'vec': return `${c}std::vector<${tyStr(t.of)}>`;
    case 'stdfn': return `${c}std::function<${tyStr(t.ret)}(${t.params.map(tyStr).join(', ')})>`;
    case 'lambda': return `<lambda(${t.fn.params.map(p => tyStr(p.ty) + (p.ref ? '&' : '')).join(', ')})>`;
    default: return c + t.name;
  }
}
// quoted like GCC 8+: 'byte' {aka 'unsigned char'}
export function q(t) {
  if ((t.k === 'int' || t.k === 'float') && t.alias && t.alias !== t.name) return `'${t.cst ? 'const ' : ''}${t.alias}' {aka '${t.cst ? 'const ' : ''}${t.name}'}`;
  return `'${tyStr(t)}'`;
}

export function sizeOf(t, T) {
  switch (t.k) {
    case 'int': return t.bits / 8;
    case 'float': return t.bits / 8;
    case 'ptr': case 'nullptr': case 'fn': return T.ptrBytes;
    case 'arr': return (t.n ?? 0) * sizeOf(t.of, T);
    case 'struct': return t.def.size;
    case 'enum': return t.base ? sizeOf(t.base, T) : T.intBits / 8;
    case 'String': return T.stringBytes;
    case 'lib': case 'libtype': return t.size || (T.avr ? 8 : 16);
    case 'serial': return T.avr ? 157 : 64;
    case 'vec': return 3 * T.ptrBytes;
    case 'stdfn': return 4 * T.ptrBytes;
    case 'lambda': return Math.max(1, t.fn.captureBytes || 0);
    default: return 0;
  }
}
// alignment: AVR packs everything at 1; the 32-bit cores (Xtensa, RISC-V, ARM EABI) align scalars to their size,
// 8-byte doubles and 64-bit integers included, and objects that hold pointers to 4
export function alignOf(t, T) {
  if (T.avr) return 1;
  switch (t.k) {
    case 'arr': return alignOf(t.of, T);
    case 'struct': return t.def.align || 1;
    case 'int': case 'float': case 'enum': return Math.min(8, Math.max(1, sizeOf(t, T)));
    default: return Math.min(4, Math.max(1, sizeOf(t, T)));
  }
}

// integer promotion
export function promote(t, T) {
  if (t.k === 'enum') return t.base && t.base.rank > 3 ? t.base : T.int;
  if (t.k === 'dyn') return T.double;
  if (t.k !== 'int' || t.rank >= 3) return t;
  if (t.bits < T.intBits || (t.bits === T.intBits && t.signed)) return T.int;
  return T.uint;
}
const unsignedOf = (t, T) => (t.rank === 3 ? T.uint : t.rank === 4 ? T.ulong : T.ullong);
// usual arithmetic conversions
export function arith(a, b, T) {
  if (a.k === 'dyn' || b.k === 'dyn') return T.double;
  if (a.k === 'float' || b.k === 'float') {
    const fa = a.k === 'float' ? a : null, fb = b.k === 'float' ? b : null;
    if (fa && fb) return fa.name === 'double' || fb.name === 'double' ? T.double : T.float;
    return fa || fb;
  }
  a = promote(a, T); b = promote(b, T);
  if (a.signed === b.signed) return a.rank >= b.rank ? noAlias(a) : noAlias(b);
  const u = a.signed ? b : a, s = a.signed ? a : b;
  if (u.rank >= s.rank) return noAlias(u);
  if (s.bits > u.bits) return noAlias(s);
  return unsignedOf(s, T);
}
const noAlias = t => (t.alias || t.cst ? { ...t, alias: undefined, cst: false } : t);

// does every value of `from` fit in `to`? (then no wrap is needed)
export function fits(from, to) {
  if (from.k !== 'int' || to.k !== 'int') return false;
  if (to.bool) return !!from.bool;
  if (from.bool) return true;
  if (from.signed && !to.signed) return false;
  if (!from.signed && to.signed) return from.bits < to.bits;
  return from.bits <= to.bits;
}

// JS code that normalizes an integer-ish JS number (or BigInt for 64-bit) to type t
export function wrapCode(code, t) {
  if (t.k === 'enum') return `((${code}) | 0)`;
  if (t.bool) return `((${code}) ? 1 : 0)`;
  switch (t.bits) {
    case 8: return t.signed ? `((${code}) << 24 >> 24)` : `((${code}) & 255)`;
    case 16: return t.signed ? `((${code}) << 16 >> 16)` : `((${code}) & 65535)`;
    case 32: return t.signed ? `((${code}) | 0)` : `((${code}) >>> 0)`;
    default: return t.signed ? `BigInt.asIntN(64, ${code})` : `BigInt.asUintN(64, ${code})`;
  }
}

// the same normalization on a JS value (constant folding)
export function wrapVal(v, t) {
  if (t.k === 'enum') return v | 0;
  if (t.bool) return v ? 1 : 0;
  switch (t.bits) {
    case 8: return t.signed ? (v << 24) >> 24 : v & 255;
    case 16: return t.signed ? (v << 16) >> 16 : v & 65535;
    case 32: return t.signed ? v | 0 : v >>> 0;
    default: return t.signed ? BigInt.asIntN(64, v) : BigInt.asUintN(64, v);
  }
}

// convert a constant JS value between arithmetic types
export function constConv(v, from, to, T) {
  if (to.k === 'float') {
    const n = typeof v === 'bigint' ? Number(v) : v;
    return to.bits === 32 ? Math.fround(n) : n;
  }
  if (to.k === 'int' || to.k === 'enum') {
    if (to.bool) return (typeof v === 'bigint' ? v !== 0n : v !== 0) ? 1 : 0;
    if (to.bits === 64) {
      if (typeof v === 'bigint') return wrapVal(v, to);
      return wrapVal(Number.isFinite(v) ? BigInt(Math.trunc(v)) : 0n, to);
    }
    if (typeof v === 'bigint') return wrapVal(Number(BigInt.asIntN(32, v)), to);
    return wrapVal(Number.isFinite(v) ? Math.trunc(v) % 4294967296 : 0, to);
  }
  return v;
}

// JS code converting an arithmetic value between types (no constant folding here)
export function numConv(code, from, to) {
  if (from.k === 'dyn') from = { k: 'float', bits: 64, name: 'double' };
  if (to.k === 'float') {
    if (from.k === 'int' && from.bits === 64) return to.bits === 32 ? `Math.fround(Number(${code}))` : `Number(${code})`;
    if (to.bits === 64) return code;
    if (from.k === 'float' && from.bits === 32) return code;
    if ((from.k === 'int' || from.k === 'enum') && (from.bits || 16) <= 16) return code;
    return `Math.fround(${code})`;
  }
  if (to.k === 'int' || to.k === 'enum') {
    if (from.k === 'float') {
      if (to.bool) return `((${code}) !== 0 ? 1 : 0)`;
      if (to.bits === 64) return `H.f2big(${code}, ${to.signed})`;
      return wrapCode(code, to);
    }
    const fb = from.k === 'enum' ? 32 : from.bits;
    if (to.bits === 64 && fb !== 64) return to.signed || from.signed === false ? `BigInt(${code})` : `BigInt.asUintN(64, BigInt(${code}))`;
    if (fb === 64 && to.bits !== 64) {
      if (to.bool) return `((${code}) !== 0n ? 1 : 0)`;
      return wrapCode(`Number(BigInt.as${to.signed ? 'Int' : 'Uint'}N(${to.bits}, ${code}))`, to);
    }
    if (from.k === 'enum' && to.k === 'enum') return code;
    if (from.k === 'int' && to.k === 'int' && fits(from, to)) return code;
    if (from.k === 'enum' && to.k === 'int' && to.bits >= 16 && to.signed && !to.bool) return code;
    return wrapCode(code, to);
  }
  return code;
}

// GCC name for a built-in type spec
export function primType(spec, T) {
  const { base, unsigned, short, longs } = spec;
  switch (base) {
    case 'void': return T.void;
    case 'bool': return T.bool;
    case 'float': return T.float;
    case 'double': return T.double;
    case 'char': return unsigned ? T.uchar : spec.signed ? T.schar : T.char;
    case 'int':
      if (short) return unsigned ? T.ushort : T.short;
      if (longs === 1) return unsigned ? T.ulong : T.long;
      if (longs >= 2) return unsigned ? T.ullong : T.llong;
      return unsigned ? T.uint : T.int;
    default: return null;
  }
}

export function intRange(t) {
  if (t.bool) return [0, 1];
  if (t.bits === 64) return t.signed ? [-(2n ** 63n), 2n ** 63n - 1n] : [0n, 2n ** 64n - 1n];
  return t.signed ? [-(2 ** (t.bits - 1)), 2 ** (t.bits - 1) - 1] : [0, 2 ** t.bits - 1];
}
