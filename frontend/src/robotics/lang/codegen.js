// R-lang — semantic pass + code generation in one walk over the AST.
// Every expression is type-checked (GCC wording for errors) and turned into JavaScript that keeps the exact
// integer/float semantics of the board. User functions become JS functions; any function that can block
// (loops, delay(), Serial, library calls, calls to other blocking functions) becomes a generator and is called
// with `yield*`, so the runtime can pause it when the frame's virtual time is used up.
//
// Value representation in the generated code (see runtime.js for the helpers H.*):
//   integers ≤ 32 bits, bool, enums: JS numbers normalized to the type width;  64-bit integers: BigInt
//   float/double: numbers (Math.fround for 32-bit);  String: JS byte string (immutable, so copies are free)
//   arrays: typed arrays (or JS arrays of rows/objects) with ONE extra scratch slot at the end where
//           out-of-range accesses land (after a warning), like memory next to the array on a real board
//   pointers: null | H.Ptr(array, index) | H.Ref(get, set) for single variables | the object itself for
//             structs/library objects | a function
//   structs/classes: instances of a generated JS class; library objects: whatever LIBS create() returned

import {
  ptr, arr, vecOf, withConst, noConst, isInt, isIntegral, isArith, isBig, isCStr, isCharLike, isObj, sameType, tyStr, q,
  sizeOf, alignOf, promote, arith, fits, wrapCode, wrapVal, constConv, numConv, primType, intRange,
} from './types.js';
import { closest } from './preprocess.js';
import { diagSite } from './lexer.js';
import { BEGIN_METHODS, SELF_STARTING, KNOWN_FIELDS, MISSING_METHODS, INDEXED, BUFFER_ARGS } from './libinfo.js';
import { builtinCall, BUILTIN_NAMES, methodCall } from './builtins.js';
import { stdCall, stdStringCtor, elementRef, STD_FUNCS } from './stdlib.js';
import { Flow } from './flow.js';

// approximate CPU cycles per operation, by core family (avr: 8-bit, no FPU, no divider)
const CYCLES = {
  avr: { stmt: 8, op: [1, 2, 4, 12], mul: [2, 6, 20, 80], div: [90, 210, 640, 2500], fadd: 80, fmul: 140, fdiv: 470, conv: 60, call: 14, idx: 4, loop: 3 },
  fpu: { stmt: 10, op: [1, 1, 1, 3], mul: [2, 2, 2, 10], div: [12, 12, 12, 60], fadd: 2, fmul: 2, fdiv: 30, dadd: 40, dmul: 60, ddiv: 200, conv: 4, call: 10, idx: 2, loop: 2 },
  soft: { stmt: 10, op: [1, 1, 1, 3], mul: [2, 2, 2, 10], div: [10, 10, 10, 60], fadd: 50, fmul: 60, fdiv: 160, conv: 30, call: 10, idx: 2, loop: 2 },
};
const JS_SAFE = /^[\w$.]+$/;

export class Gen {
  constructor({ board, T, libs, includes, errors, warnings }) {
    this.board = board; this.T = T; this.libs = libs; this.includes = includes;
    this.errors = errors; this.warnings = warnings;
    this.cyc = CYCLES[T.avr ? 'avr' : board.core === 'esp32' ? 'fpu' : 'soft'];
    this.globals = new Map();
    this.scopes = [this.globals];
    this.typesMap = new Map();      // user typedef/struct/enum name → type
    this.fns = [];                  // every user function/method/ctor
    this.funcNodes = new Map();     // name → top-level function AST nodes (Arduino's automatic prototypes)
    this.hoisted = [];
    this.litMap = new Map();
    this.globalDecls = [];
    this.classCode = [];
    this.fnCode = [];
    this.libRefs = [];              // [{ kind, lib, name }] resolved by the runtime against LIBS
    this.libRefIdx = new Map();
    this.arrNames = [];
    this.calls = [];
    this.isrs = new Set();
    this.uniq = 0;
    this.ramBytes = 0;              // globals + RAM string literals
    this.nodes = 0;
    this.used = new Set();          // core features used (for the flash estimate)
    this.libObjs = new Map();       // global library object symbol → { methods called, first line }
    this.heapParts = [];
    this.stmtCyc = 0;
    this.inFlash = false;
    this.initLines = [];
    this.strLits = new Set();
    this.noGenCalls = [];
    this.staticUse = new Map();     // static data members used → first use (they need a definition outside the class)
    this.initCtx = this.newCtx(null, 'init');
    this.initCtx.direct = true;
    this.f = this.initCtx;
    this.libSetup();
    this.builtinGlobals();
  }

  // ---------- diagnostics ----------
  // placed like GCC: a node made from a macro's text is reported in the #define, with "in expansion of macro" notes
  err(node, msg) {
    const { line, col, notes } = diagSite(node);
    if (!this.errors.some(e => e.line === line && e.msg === msg) && this.errors.length < 60) this.errors.push({ line, col, msg, ...(notes.length && { notes }) });
    return { c: '0', t: this.T.err };
  }
  warn(node, msg) {
    const { line, col, notes } = diagSite(node);
    if (!this.warnings.some(e => e.line === line && e.msg === msg)) this.warnings.push({ line, col, msg, ...(notes.length && { notes }) });
  }
  cost(n) { this.stmtCyc += n; }

  // ---------- libraries ----------
  libRef(kind, lib, name) {
    const key = `${kind}:${lib}:${name}`;
    if (!this.libRefIdx.has(key)) { this.libRefIdx.set(key, this.libRefs.length); this.libRefs.push({ kind, lib, name }); }
    return this.libRefIdx.get(key);
  }
  findLibClass(name) {
    for (const h of this.includes) { const c = this.libs[h]?.classes?.[name]; if (c) return { lib: h, spec: c }; }
    return null;
  }
  libClassType(name) {
    const f = this.findLibClass(name);
    if (!f) return null;
    return { k: 'lib', name, spec: f.spec, lib: f.lib, idx: this.libRef('cls', f.lib, name), size: f.spec.size };
  }
  libSetup() {
    this.libConsts = new Map(); this.libFns = new Map(); this.libTypes = new Map(); this.libClassNames = [];
    this.libTypedefs = new Map();
    for (const h of this.includes) {
      const L = this.libs[h];
      if (!L) continue;
      for (const name of Object.keys(L.classes || {})) this.libClassNames.push(name);
      for (const [name, v] of Object.entries(L.constants || {})) this.libConsts.set(name, v);
      for (const [name, f] of Object.entries(L.functions || {})) this.libFns.set(name, { lib: h, spec: f });
      for (const name of Object.keys(L.types || {})) { this.libTypes.set(name, h); this.libClassNames.push(name); }
      for (const [name, c] of Object.entries(L.typedefs || {})) this.libTypedefs.set(name, { c, t: null });
    }
    for (const h of this.includes) {
      for (const [name, gd] of Object.entries(this.libs[h]?.globals || {})) {
        if (gd.boards && !gd.boards.includes(this.board.core) && !gd.boards.includes(this.board.type)) continue;
        const ty = this.libClassType(gd.cls) || { k: 'lib', name: gd.cls || name, spec: null, lib: h };
        const idx = this.libRef('global', h, name);
        const js = `lg$${name}`;
        this.globalDecls.push(`let ${js} = null;`);
        this.globals.set(name, { kind: 'var', name, ty, js, global: true, libGlobal: idx, line: 0 });
      }
    }
  }
  // type named in a LIBS methods map ('uint8_t', 'String', 'const char*', 'CRGB&', 'auto' …)
  // a library typedef (WStype_t → 'int', esp_now_recv_cb_t → 'void (*)(const esp_now_recv_info_t *, const uint8_t *, int)')
  libTypedef(name) {
    const d = this.libTypedefs.get(name);
    if (!d) return null;
    if (!d.t) {
      d.t = this.T.err;
      const fp = /^(.+?)\(\s*\*\s*\)\s*\((.*)\)$/.exec(d.c.trim());
      if (fp) {
        const params = fp[2].trim() && fp[2].trim() !== 'void' ? fp[2].split(',').map(x => this.libTypeOf(x)) : [];
        d.t = ptr({ k: 'fn', ret: this.libTypeOf(fp[1]), params, variadic: false });
      } else {
        const t = this.libTypeOf(d.c);
        d.t = isArith(t) && !/\*/.test(d.c) ? { ...t, alias: name } : t;
      }
    }
    return d.t;
  }
  libTypeOf(str) {
    if (!str || str === 'auto' || str === 'any') return this.T.dyn;
    let s = String(str).replace(/&/g, '').trim();
    if (/^(const\s+)?std::string$/.test(s)) return this.T.avr ? this.T.String : this.T.stdstring;
    const ptrs = (s.match(/\*/g) || []).length;
    s = s.replace(/\*/g, '').replace(/\bconst\b/g, '').trim();
    let t = this.T.typedefs[s];
    if (!t) {
      const words = s.split(/\s+/);
      const spec = { base: null, unsigned: false, signed: false, short: false, longs: 0 };
      for (const w of words) {
        if (w === 'unsigned') spec.unsigned = true; else if (w === 'signed') spec.signed = true;
        else if (w === 'short') spec.short = true; else if (w === 'long') spec.longs++; else spec.base = w;
      }
      if (!spec.base) spec.base = 'int';
      t = primType(spec, this.T) || this.libClassType(s) || (this.libTypes.has(s) ? this.libTypeType(s) : null) || this.libTypedef(s) || this.typesMap.get(s);
    }
    if (!t) return this.T.dyn;
    for (let k = 0; k < ptrs; k++) t = ptr(k === 0 && /const/.test(str) ? withConst(t) : t);
    return t;
  }
  // new library object; template arguments of the declaration (StaticJsonDocument<200>) arrive as args.tmpl
  lnew(t, argCodes) {
    return `H.lnew(${t.idx}, [${argCodes.join(', ')}]${t.tmpl ? `, ${JSON.stringify(t.tmpl)}` : ''})`;
  }
  libTypeType(name) {
    const lib = this.libTypes.get(name);
    const factory = this.libs[lib].types[name];
    return { k: 'libtype', name, lib, idx: this.libRef('type', lib, name), fields: factory.fields || KNOWN_FIELDS[name] };
  }

  builtinGlobals() {
    const T = this.T, b = this.board;
    const consts = { ...(b.constants || {}) };
    // A0, A1 … from the analog map (pin number → channel) when the board entry does not list them
    for (const [pin, ch] of Object.entries(b.analog || {})) if (!(`A${ch}` in consts)) consts[`A${ch}`] = +pin;
    for (const [name, v] of Object.entries(consts)) {
      if (name === 'LED_BUILTIN' || !/^[A-Za-z_]\w*$/.test(name) || typeof v !== 'number') continue;
      const ty = v >= 0 && v <= 255 ? T.typedefs.uint8_t : T.int;
      this.globals.set(name, { kind: 'var', name, ty: withConst(ty), js: String(v), k: v, isConst: true, global: true, builtin: true });
    }
    (b.serial || [{ name: 'Serial' }]).forEach((s, i) => {
      const cls = b.core === 'esp32c3' && i === 0 ? 'HWCDC' : b.core === 'rp2040' && i === 0 ? 'SerialUSB' : 'HardwareSerial';
      this.globals.set(s.name, { kind: 'var', name: s.name, ty: { k: 'serial', name: s.name, idx: i, cls }, js: `C.ser[${i}]`, global: true, builtin: true });
    });
    if (['esp32', 'esp32c3', 'esp8266'].includes(b.core)) this.globals.set('ESP', { kind: 'var', name: 'ESP', ty: { k: 'esp', name: 'EspClass' }, js: 'C', global: true, builtin: true });
  }

  // ---------- small code helpers ----------
  newCtx(fn, name) {
    return { fn, name, decls: [], temps: 0, direct: false, calls: new Set(), loops: 0, switches: 0, self: fn?.struct || null, ret: fn?.ret, names: new Map(), frame: 0, writes: new Set(), refs: new Set() };
  }
  temp() { const n = `$t${this.f.temps++}`; return n; }
  jsName(name) {
    const f = this.f;
    const n = (f.names.get(name) || 0) + 1;
    f.names.set(name, n);
    return `${name}$${n}`;
  }
  litName(bytes, cst = true) {
    const key = bytes;
    if (!this.litMap.has(key)) {
      const id = this.litMap.size;
      const ctor = this.T.char.signed ? 'Int8Array' : 'Uint8Array';
      this.hoisted.push(`const $L${id} = H.tstr(${ctor}, ${bytes.length + 1}, ${jsStr(bytes)}); const $P${id} = new H.Ptr($L${id}, 0);`);
      this.litMap.set(key, id);
    }
    return this.litMap.get(key);
  }
  litCode(k, t) {
    if (typeof k === 'bigint') return `${k}n`;
    if (Object.is(k, -0)) return t?.k === 'float' ? '(-0)' : '0';
    if (Number.isNaN(k)) return 'NaN';
    if (k === Infinity) return 'Infinity';
    if (k === -Infinity) return '(-Infinity)';
    return k < 0 ? `(${k})` : String(k);
  }
  // mark the current function as one that must be a generator
  yieldy(node) {
    if (this.f.noYield) this.err(node, 'this expression takes time to run (a library call, delay or Serial) and cannot be used in a member initializer: move it into setup() or a constructor');
    this.f.direct = true;
  }

  // ---------- values ----------
  val(e) {
    if (e.k !== undefined && (isArith(e.t) || e.t.k === 'enum')) return this.litCode(e.k, e.t);
    return e.jb ? `(${e.c} ? 1 : 0)` : e.c;
  }
  cond(e, node) {
    if (e.jb) return e.c;
    const t = e.t;
    if (e.k !== undefined) return (typeof e.k === 'bigint' ? e.k !== 0n : e.k !== 0) ? 'true' : 'false';
    if (t.k === 'float') return `(${e.c} !== 0)`;
    if (t.k === 'int' || t.k === 'enum') return t.bits === 64 ? `(${e.c} !== 0n)` : `(${e.c} !== 0)`;
    if (t.k === 'ptr' || t.k === 'nullptr') return `(${e.c} != null)`;
    if (t.k === 'arr') return 'true';
    if (t.k === 'String' || t.k === 'serial') return 'true';
    if (t.k === 'dyn' || t.k === 'lib' || t.k === 'libtype') return `H.truthy(${e.c})`;
    if (t.k === 'stdfn') return `(${e.c} != null)`;
    if (t.k === 'lambda') return 'true';
    if (t.k === 'err') return 'false';
    this.err(node, `could not convert '${exprText(node)}' from ${q(t)} to 'bool'`);
    return 'false';
  }
  // JS string expression for a value used as text (String concatenation, String(x))
  strOf(e, node) {
    const t = e.t;
    if (e.lit !== undefined) return jsStr(e.lit);
    if (t.k === 'String') return e.c;
    if (isCStr(t)) return `H.cs(${this.decay(e)})`;
    if (t.k === 'int' && t.char) return `String.fromCharCode(${this.val(e)} & 255)`;
    if (t.k === 'int' || (t.k === 'enum' && !t.scoped)) return `String(${this.val(e)})`;
    if (t.k === 'float') return `H.sF(${e.c}, 2)`;
    if (t.k === 'dyn') return `H.pD(${e.c})`;
    if (t.k === 'err') return "''";
    this.err(node, `no match for 'operator+' (operand types are 'String' and ${q(t)})`);
    return "''";
  }
  // array → pointer decay; string literal → its hoisted pointer
  decay(e) {
    if (e.lit !== undefined) return `$P${this.litName(e.lit)}`;
    if (e.t.k === 'arr') return `new H.Ptr(${e.c}, 0)`;
    return e.c;
  }

  // ---------- conversions ----------
  // convert expression E to type `to`; how: 'init' | 'assign' | 'arg' | 'return' | 'cast'
  conv(e, to, node, how = 'assign', what = '') {
    const T = this.T, from = e.t;
    if (from.k === 'err' || to.k === 'err') return e.c;
    if (to.k === 'void') return e.c;
    if (from.k === 'lib' && this.libHas(from, 'as') && ['int', 'float', 'enum', 'String', 'ptr', 'lib'].includes(to.k) && !(to.k === 'lib' && to.name === from.name))
      return this.libAs(e, noConst(to), node).c;
    const explicit = how === 'cast';
    const ctxWord = how === 'init' ? 'initialization' : how === 'return' ? 'return' : how === 'arg' ? 'argument passing' : 'assignment';
    if (isArith(to) || to.k === 'enum') {
      if (to.k === 'enum' && to.scoped && !explicit && !(from.k === 'enum' && from.name === to.name)) {
        return this.err(node, `cannot convert ${q(from)} to ${q(to)} in ${ctxWord}`).c;
      }
      if (from.k === 'enum' && from.scoped && !explicit && !(to.k === 'enum' && to.name === from.name)) {
        return this.err(node, `cannot convert ${q(from)} to ${q(to)} in ${ctxWord}`).c;
      }
      if (to.k === 'enum' && !explicit && from.k !== 'enum' && e.k === undefined) {
        const m = `invalid conversion from ${q(from)} to ${q(to)} [-fpermissive]`;
        if (T.avr) this.warn(node, m); else return this.err(node, m).c;
      }
      if (isArith(from) || from.k === 'enum') {
        if (e.k !== undefined && from.k !== 'dyn') {
          const v = constConv(e.k, from, to.k === 'enum' ? T.int : to, T);
          if (!explicit && to.k === 'int' && !to.bool && from.k === 'int' && how !== 'arg') {
            const [lo, hi] = intRange(to);
            const raw = typeof e.k === 'bigint' ? e.k : e.k;
            const low = to.signed ? lo : (typeof lo === 'bigint' ? -(2n ** BigInt(to.bits - 1)) : -(2 ** (to.bits - 1)));
            if (typeof raw === typeof lo && (raw < low || raw > hi)) {
              if (how === 'brace') this.err(node, `narrowing conversion of '${raw}' from ${q(from)} to ${q(to)} [-Wnarrowing]`);
              // GCC's three wordings: a signed target overflows; an unsigned target from a signed or an unsigned value
              else this.warn(node, `${to.signed ? 'overflow in conversion' : from.signed ? 'unsigned conversion' : 'conversion'} from ${q(from)} to ${q(to)} changes value from '${raw}' to '${v}' [-Woverflow]`);
            }
          }
          if (!explicit && to.k === 'int' && !to.bool && from.k === 'float' && Number.isFinite(e.k) && e.k !== Math.trunc(e.k) && how !== 'arg')
            this.warn(node, `conversion from ${q(from)} to ${q(to)} changes value from '${e.k}' to '${v}' [-Wfloat-conversion]`);
          return this.litCode(v, to);
        }
        if (to.k === 'int' && to.bool && from.k === 'float') return `(${e.c} !== 0 ? 1 : 0)`;
        if (to.k === 'int' && to.bool && e.jb) return e.c.startsWith('(') ? `(${e.c} ? 1 : 0)` : `((${e.c}) ? 1 : 0)`;
        if (from.k === 'float' && to.k !== 'float') this.cost(this.cyc.conv);
        if (to.k === 'float' && from.k !== 'float') this.cost(this.cyc.conv);
        if (from.k === 'dyn') return numConv(`H.num(${e.c})`, from, to.k === 'enum' ? T.int : to);
        return numConv(this.val(e), from, to.k === 'enum' ? T.int : to);
      }
      if (to.bool && (from.k === 'ptr' || from.k === 'nullptr' || from.k === 'arr')) return `(${this.decay(e)} != null ? 1 : 0)`;
      if (from.k === 'ptr' || from.k === 'arr' || from.k === 'nullptr') {
        if (explicit) return this.err(node, `casting a pointer to ${q(to)} is not supported in this simulator`).c;
        return this.err(node, `invalid conversion from ${q(decayType(from))} to ${q(to)} [-fpermissive]`).c;
      }
      if (from.k === 'String') return this.err(node, `cannot convert 'String' to ${q(to)} in ${ctxWord}`).c;
      if (from.k === 'void') return this.err(node, 'void value not ignored as it ought to be').c;
      return this.err(node, `cannot convert ${q(from)} to ${q(to)} in ${ctxWord}`).c;
    }
    if (to.k === 'ptr') {
      if (from.k === 'nullptr' || (e.k === 0 && isInt(from))) return 'null';
      if (to.to.k === 'fn') {
        if (from.k === 'fnset') {
          const f = from.sym.fns.find(x => x.params.length === to.to.params.length) || from.sym.fns[0];
          f.used = true;
          this.f.calls.add(f.id);
          return f.js;
        }
        if (from.k === 'fn') return e.c;
        if (from.k === 'ptr' && from.to.k === 'fn') return e.c;
        if (from.k === 'lambda') {
          const f = from.fn;
          const fits = !from.cap && f.params.length === to.to.params.length && f.params.every((p, i) => !p.ref && sameType(noConst(p.ty), noConst(to.to.params[i])));
          if (!fits) return this.err(node, `cannot convert ${q(from)} to ${q(to)} in ${ctxWord}${from.cap ? ' (a lambda that captures variables cannot become a plain function pointer: capture nothing, or use std::function)' : ''}`).c;
          return e.c;
        }
        return this.err(node, `invalid conversion from ${q(from)} to ${q(to)} [-fpermissive]`).c;
      }
      // pointer to a derived class → pointer to its base class
      if (from.k === 'ptr' && from.to.k === 'struct' && to.to.k === 'struct' && from.to.def !== to.to.def && this.derivesFrom(from.to.def, to.to.def)) {
        if (from.to.def.baseAccess !== 'public' && !explicit) return this.err(node, `'${to.to.name}' is an inaccessible base of '${from.to.name}' (write 'class ${from.to.name} : public ${to.to.name}')`).c;
        return e.c;
      }
      // (uint8_t *)&myStruct: the bytes of a struct; (MyStruct *)bytes: a struct read from bytes
      if (explicit && from.k === 'ptr' && from.to.k === 'struct' && (isCharLike(to.to) || to.to.k === 'void')) return to.to.k === 'void' ? e.c : `H.sview(${e.c}, ${!!to.to.signed})`;
      if (explicit && from.k === 'arr' && from.of.k === 'struct' && isCharLike(to.to)) return `H.sview(${this.decay(e)}, ${!!to.to.signed})`;
      if (explicit && (from.k === 'ptr' || from.k === 'arr') && to.to.k === 'struct' && isCharLike(from.k === 'arr' ? from.of : from.to)) return `H.sfrom(${this.decay(e)}, ${to.to.def.js})`;
      if (explicit && from.k === 'ptr' && from.to.k === 'void' && to.to.k === 'struct') return `H.sfrom(${e.c}, ${to.to.def.js})`;
      if (from.k === 'arr' || from.k === 'ptr') {
        const ft = from.k === 'arr' ? from.of : from.to;
        if (!explicit && to.to.k !== 'void' && ft.k !== 'void' && !sameType(noConst(ft), noConst(to.to)) && !(ft.k === 'arr' && to.to.k === 'arr')) {
          const m = `cannot convert ${q(decayType(from))} to ${q(to)} in ${ctxWord}`;
          if (isObj(ft) || isObj(to.to) || ft.k !== to.to.k) return this.err(node, m).c;
          const m2 = `invalid conversion from ${q(decayType(from))} to ${q(to)} [-fpermissive]`;
          if (T.avr) this.warn(node, m2); else return this.err(node, m2).c;
        }
        if (!explicit && ft.cst && !to.to.cst) {
          const m = `invalid conversion from ${q(decayType(from))} to ${q(to)} [-fpermissive]`;
          if (T.avr) this.warn(node, m); else return this.err(node, m).c;
        }
        if (explicit && from.k === 'ptr' && isArith(to.to) && isArith(ft) && sizeOf(to.to, T) !== sizeOf(ft, T) && sizeOf(to.to, T) === 1)
          return `H.vview(${e.c}, ${JSON.stringify(numKind(ft))}, ${!!to.to.signed})`;
        // (byte *)grid, (void *)grid: the flat block behind a multi-dimensional array of numbers
        if (ft.k === 'arr' && to.to.k !== 'arr') {
          let leaf = ft;
          while (leaf.k === 'arr') leaf = leaf.of;
          const flat = `H.flatp(${this.decay(e)})`;
          return isCharLike(to.to) && isArith(leaf) && sizeOf(leaf, T) !== 1 ? `H.sview(${flat}, ${!!to.to.signed})` : flat;
        }
        return this.decay(e);
      }
      if (from.k === 'String') return this.err(node, `cannot convert ${q(from)} to ${q(to)} in ${ctxWord} (use .c_str() to get the text as a char pointer)`).c;
      if (from.k === 'dyn') return e.c;
      if (isObj(from) && how === 'cast') return e.c;
      return this.err(node, `invalid conversion from ${q(from)} to ${q(to)} [-fpermissive]`).c;
    }
    if (to.k === 'String') {
      if (from.k === 'String') {
        // Arduino String and std::string are different classes: go through .c_str()
        if (!!from.std === !!to.std) return e.c;
        if (explicit && !to.std) return e.c;
        return this.err(node, `conversion from ${q(from)} to non-scalar type ${q(to)} requested (write ${to.std ? 'std::string(s.c_str())' : 'String(s.c_str())'})`).c;
      }
      if (e.lit !== undefined) return jsStr(e.lit);
      if (isCStr(from)) return `H.cs(${this.decay(e)})`;
      if (from.k === 'dyn') return `H.pD(${e.c})`;
      if (to.std) return this.err(node, `conversion from ${q(from)} to non-scalar type 'std::string' requested${isArith(from) ? ' (use std::to_string(x))' : ''}`).c;
      if (explicit) return this.stringCtor([e], node);
      if (how === 'arg') return this.err(node, `could not convert '${exprText(node)}' from ${q(from)} to 'String'`).c;
      if (how === 'init' && (isArith(from) || from.k === 'enum')) return this.err(node, `conversion from ${q(from)} to non-scalar type 'String' requested`).c;
      if (isArith(from)) return this.err(node, `ambiguous overload for 'operator=' (operand types are 'String' and ${q(from)})`).c;
      return this.err(node, `conversion from ${q(from)} to non-scalar type 'String' requested`).c;
    }
    if (to.k === 'stdfn') return this.stdfnConv(e, to, node, ctxWord);
    if (to.k === 'vec') {
      if (from.k === 'vec' && sameType(from.of, to.of)) return e.temp ? e.c : `H.aclone(${e.c})`;
      if (e.init) return this.initValue(to, e.init, node);
      return this.err(node, `conversion from ${q(from)} to non-scalar type ${q(to)} requested`).c;
    }
    if (to.k === 'iter') {
      if (from.k === 'iter' && sameType(from.of, to.of)) return e.c;
      return this.err(node, `conversion from ${q(from)} to non-scalar type ${q(to)} requested`).c;
    }
    if (to.k === 'lambda') {
      if (from.k === 'lambda' && from.fn === to.fn) return e.c;
      return this.err(node, `cannot convert ${q(from)} to ${q(to)} in ${ctxWord}`).c;
    }
    if (to.k === 'struct') {
      if (from.k === 'struct' && from.name === to.name) return e.temp ? e.c : `${e.c}.$clone()`;
      // a derived object copied into a base-class variable keeps only the base part
      if (from.k === 'struct' && this.derivesFrom(from.def, to.def)) return `new ${to.def.js}().$set(${e.c})`;
      if (e.init) return this.aggregate(to, e.init, node);
      if (to.def.ctors.length && how !== 'assign') return this.construct(to, [e], node);
      return this.err(node, `conversion from ${q(from)} to non-scalar type ${q(to)} requested`).c;
    }
    if (to.k === 'lib') {
      if (from.k === 'lib' && from.name === to.name) return e.temp || to.spec?.handle ? e.c : `H.lcopy(${e.c})`;
      if (from.k === 'dyn') return e.c;
      if (e.init) return this.lnew(to, e.init.items.map(n => this.libArg(this.expr(n), n)));
      return this.lnew(to, [this.libArg(e, node)]);
    }
    if (to.k === 'libtype' || to.k === 'dyn') return e.c;
    if (to.k === 'arr') return this.err(node, `invalid array assignment`).c;
    if (to.k === 'serial' || to.k === 'esp') return e.c;
    return this.err(node, `cannot convert ${q(from)} to ${q(to)} in ${ctxWord}`).c;
  }

  // std::function<R(A…)> holds any callable with that signature (a lambda, a function, a function pointer) or nothing
  stdfnConv(e, to, node, ctxWord) {
    const from = e.t;
    const bad = () => this.err(node, `conversion from ${from.k === 'fnset' ? `'${tyStr(from.sym.fns[0].ret)}(${from.sym.fns[0].params.map(p => tyStr(p.ty) + (p.ref ? '&' : '')).join(', ')})'` : q(from)} to non-scalar type ${q(to)} requested`).c;
    const check = (params, refs) => {
      if (params.length !== to.params.length) return false;
      return params.every((p, i) => !!refs[i] === !!to.refs[i] || isObj(p) || isObj(to.params[i]));
    };
    if (from.k === 'nullptr' || (e.k === 0 && isInt(from))) return 'null';
    if (from.k === 'stdfn') return check(from.params, from.refs) && sameType(from.ret, to.ret) ? e.c : bad();
    if (from.k === 'lambda') return check(from.fn.params.map(p => p.ty), from.fn.params.map(p => p.ref)) ? e.c : bad();
    if (from.k === 'fnset') {
      const f = from.sym.fns.find(x => check(x.params.map(p => p.ty), x.params.map(p => p.ref)));
      if (!f) return bad();
      f.used = true;
      this.f.calls.add(f.id);
      return f.js;
    }
    if (from.k === 'ptr' && from.to.k === 'fn') return check(from.to.params, []) ? e.c : bad();
    return bad();
  }

  // ---------- types from the AST ----------
  baseType(spec, node) {
    const T = this.T;
    if (spec.base?.startsWith('std::')) { const st = this.stdType(spec, node); return spec.const && st.k !== 'err' ? withConst(st) : st; }
    let t = primType(spec, T);
    if (!t && spec.base === 'auto') return null;
    if (!t) t = this.typesMap.get(spec.base) || T.typedefs[spec.base];
    if (!t) t = this.libClassType(spec.base);
    if (!t && this.libTypes.has(spec.base)) t = this.libTypeType(spec.base);
    if (!t) t = this.libTypedef(spec.base);
    if (!t) { this.err(node || spec, `'${spec.base}' does not name a type`); return T.err; }
    if (spec.tmpl) {
      if (t.k !== 'lib') { this.err(node || spec, `'${spec.base}' is not a template`); return T.err; }
      t = { ...t, tmpl: spec.tmpl.map(a => this.tmplValue(a)) };
    }
    if ((spec.unsigned || spec.signed) && t.k === 'int' && spec.base !== 'int' && spec.base !== 'char') this.err(spec, `'${spec.base}' cannot be ${spec.unsigned ? 'unsigned' : 'signed'}`);
    return spec.const || spec.constexpr ? withConst(t) : t;
  }
  // std::string, std::vector<T>, std::function<R(A…)>: the ESP32/ESP8266/RP2040 cores have the C++ standard library,
  // the AVR core does not
  stdType(spec, node) {
    const T = this.T, name = spec.base.slice(5), at = spec.std || spec;
    if (T.avr) {
      if (name === 'string') return this.err(at, `'string' in namespace 'std' does not name a type (the AVR Arduino core has no C++ standard library: use String or a char array)`).t;
      return this.err(at, `'${name}' in namespace 'std' does not name a template type (the AVR Arduino core has no C++ standard library: use ${name === 'function' ? 'a function pointer such as void (*callback)(int)' : 'a plain array such as int values[10]'})`).t;
    }
    const arg = k => spec.tmpl?.[k];
    switch (name) {
      case 'string': return T.stdstring;
      case 'vector': {
        const a = arg(0);
        if (!a?.ty) return this.err(at, `template argument 1 is invalid (write the element type: std::vector<int> values;)`).t;
        const { t, ref } = this.declType(this.baseType(a.ty.spec, a.ty.spec), a.ty.d);
        if (!t || ref || t.k === 'void') return this.err(a, `template argument 1 is invalid`).t;
        return vecOf(t);
      }
      case 'function': {
        const a = arg(0);
        if (!a?.ty || !a.ty.d.fn) return this.err(at, `std::function needs the function's signature, for example std::function<void(int)> callback;`).t;
        const ret = this.declType(this.baseType(a.ty.spec, a.ty.spec), { ...a.ty.d, fn: null, dims: [] }).t || T.int;
        const ps = a.ty.d.fn.map(p => this.paramType(p));
        return { k: 'stdfn', ret, params: ps.map(p => p.t), refs: ps.map(p => p.ref) };
      }
      default: {
        const hint = { map: 'two arrays or an array of structs', unordered_map: 'two arrays or an array of structs', array: 'a plain array', pair: 'a struct with two fields',
          set: 'an array', list: 'std::vector', deque: 'std::vector', queue: 'an array used as a ring buffer', unique_ptr: 'a plain pointer with new/delete',
          shared_ptr: 'a plain pointer with new/delete' }[name];
        return this.err(at, `std::${name} is not supported in this simulator${hint ? `: use ${hint} instead` : ''}`).t;
      }
    }
  }
  // value of a template argument: a C type name ('int', 'const char*', 'JsonObject') or a constant number
  tmplValue(a) {
    if (a.ty) {
      const { t } = this.declType(this.baseType(a.ty.spec, a.ty.spec), a.ty.d);
      return t ? cTypeName(t, true) : 'auto';
    }
    const e = this.expr(a.e);
    if (e.k === undefined) { this.err(a, `template argument is not a constant expression`); return 0; }
    return Number(e.k);
  }
  // apply a declarator to a base type → { t, ref }
  declType(base, d) {
    if (!base) return { t: null, ref: d.ref };
    let t = base;
    for (let k = 0; k < (d.ptr || 0); k++) t = ptr(t);
    if (d.ptr && d.ptrConst) t = withConst(t);
    if (d.fnptr) {
      let ret = t;
      const params = d.fnptr.params.map(p => this.paramType(p).t);
      t = ptr({ k: 'fn', ret, params, variadic: d.fnptr.variadic });
    }
    for (let k = (d.dims || []).length - 1; k >= 0; k--) {
      const de = d.dims[k];
      if (de === null) { t = arr(t, null); continue; }
      const e = this.expr(de);
      if (e.k === undefined || !isIntegral(e.t)) {
        if (this.f !== this.initCtx && this.f.fn) { t = { ...arr(t, null), vla: e.c, vlaNode: de }; continue; }
        this.err(de, `array bound is not an integer constant before ']' token`);
        t = arr(t, 1); continue;
      }
      const n = Number(e.k);
      if (n < 0) this.err(de, `size of array is negative`);
      t = arr(t, Math.max(0, n));
    }
    return { t, ref: !!d.ref };
  }
  paramType(p) {
    const base = this.baseType(p.spec, p.spec);
    let { t, ref } = this.declType(base, { ...p.d, dims: [] });
    // array parameters are pointers: int a[] → int*, int m[][4] → int (*)[4]
    const dims = p.d.dims || [];
    if (dims.length) {
      let inner = t;
      for (let k = dims.length - 1; k >= 1; k--) {
        const e = this.expr(dims[k]);
        inner = arr(inner, e.k !== undefined ? Number(e.k) : null);
      }
      t = ptr(inner);
    }
    if (t.k === 'void' && !ref && !p.d.ptr) this.err(p, `parameter declared void`);
    return { t, ref };
  }

  // ---------- symbols ----------
  pushScope() { this.scopes.push(new Map()); }
  popScope() { this.scopes.pop(); }
  declare(name, sym, node) {
    const scope = this.scopes[this.scopes.length - 1];
    const old = scope.get(name);
    if (old && !(old.kind === 'func')) {
      if (old.builtin) this.err(node, `'${name}' is already defined by the board (${old.js}): choose another name`);
      else if (old.kind === 'var' && sym.kind === 'var' && old.extern) { /* extern then definition */ }
      else if (old.kind === 'var' && sym.kind === 'var' && !sameType(old.ty, sym.ty)) this.err(node, `conflicting declaration '${tyStr(sym.ty)} ${name}'`);
      else this.err(node, `redeclaration of '${tyStr(sym.ty || this.T.int)} ${name}'`);
    }
    scope.set(name, sym);
    return sym;
  }
  lookup(name, node) {
    const crossed = [];          // lambdas between the use and the declaration (innermost first)
    for (let k = this.scopes.length - 1; k >= 1; k--) {
      const sc = this.scopes[k];
      const s = sc.get(name);
      if (s) return crossed.length ? this.capture(s, name, crossed, node) : s;
      if (sc.fnBase && sc.self) {
        const m = this.memberSym(sc.self, name);
        if (m) {
          if (crossed.length && (m.kind === 'field' || (m.kind === 'method' && m.fns.some(f => !f.isStatic)))) this.captureThis(crossed, node);
          return m;
        }
      }
      if (sc.lam) crossed.push(sc.lam);
    }
    if (this.f.self && this.scopes.length === 1) { const m = this.memberSym(this.f.self, name); if (m) return m; }
    const g = this.globals.get(name);
    if (g) return g;
    if (this.funcNodes.has(name)) return this.declareFuncLazy(name);
    return null;
  }
  memberSym(def, name) {
    if (def.fields.has(name)) { const f = def.fields.get(name); return { kind: 'field', name, ty: f.ty, field: f, def }; }
    const fm = this.findMethods(def, name);
    if (fm) return { kind: 'method', name, def: fm.def, fns: fm.fns };
    return this.findStatic(def, name);
  }
  // a local variable of an enclosing function used inside a lambda: it must be captured ([&], [=], [x], [&x])
  capture(sym, name, crossed, node) {
    if (sym.kind !== 'var' || sym.global || sym.k !== undefined) return sym;
    for (const lam of crossed.slice().reverse()) {
      if (lam.capMap.has(name)) { sym = lam.capMap.get(name); continue; }
      const cap = lam.caps.get(name);
      const mode = cap ? (cap.ref ? '&' : '=') : lam.def;
      if (!mode) {
        this.err(node, `'${name}' is not captured (list it in the lambda's [ ]: [${name}] for a copy, [&${name}] to use the variable itself, or [&] / [=] for all)`);
        lam.capMap.set(name, sym);
        continue;
      }
      if (mode === '=') {
        const inner = `c$${name}$${lam.id}`;
        const outer = sym.ref ? `${sym.js}.get()` : sym.ty.k === 'struct' ? `${sym.js}.$clone()` : sym.ty.k === 'arr' || sym.ty.k === 'vec' ? `H.aclone(${sym.js})` : sym.js;
        lam.copies.push({ inner, outer });
        sym = { kind: 'var', name, ty: sym.ty, js: inner, isConst: !lam.node.mutable, line: sym.line, captured: true };
      }
      lam.capMap.set(name, sym);
    }
    return sym;
  }
  captureThis(crossed, node) {
    for (const lam of crossed) {
      if (lam.caps.has('this') || lam.def) continue;
      this.err(node, `'this' was not captured for this lambda function (write [this] or [&] at the start of the lambda)`);
      return;
    }
  }
  visibleNames() {
    const out = new Set();
    for (const s of this.scopes) for (const k of s.keys()) out.add(k);
    for (const k of this.funcNodes.keys()) out.add(k);
    if (this.f.self) { for (const k of this.f.self.fields.keys()) out.add(k); for (const k of this.f.self.methods.keys()) out.add(k); }
    for (const k of BUILTIN_NAMES) out.add(k);
    for (const k of this.libConsts.keys()) out.add(k);
    for (const k of this.libFns.keys()) out.add(k);
    for (const k of ['HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'LED_BUILTIN', 'true', 'false']) out.add(k);
    return out;
  }
  undeclared(node, name) {
    const lib = this.libHintFor(name);
    if (lib) return this.err(node, `'${name}' was not declared in this scope (it comes from ${lib}: add #include <${lib}> at the top)`);
    const near = closest(name, [...this.visibleNames()]);
    return this.err(node, `'${name}' was not declared in this scope${near ? `; did you mean '${near}'?` : ''}`);
  }
  libHintFor(name) {
    for (const [h, L] of Object.entries(this.libs)) {
      if (this.includes.includes(h)) continue;
      if (L.classes?.[name] || L.globals?.[name] || L.functions?.[name] || L.types?.[name]) return h;
    }
    return null;
  }

  // ---------- lambdas ----------
  lambdaExpr(n) {
    const T = this.T;
    const outer = this.f;
    const lam = { id: this.uniq++, def: n.def, caps: new Map(), capMap: new Map(), copies: [], node: n, barrier: new Map() };
    lam.barrier.lam = lam;
    for (const c of n.caps) {
      if (lam.caps.has(c.name)) { this.err(c, `'${c.name}' can appear only once in a capture list`); continue; }
      lam.caps.set(c.name, c);
      if (c.name === 'this') { if (!outer.self || outer.fn?.isStatic) this.err(c, `invalid use of 'this' in non-member function`); continue; }
      if (c.init) {
        // [name = expression]: a new variable of the lambda, initialised where the lambda is created
        const e = this.expr(c.init);
        const ty = autoType(e.t);
        const inner = `c$${c.name}$${lam.id}`;
        lam.copies.push({ inner, outer: e.t.k === 'struct' && !e.temp ? `${e.c}.$clone()` : this.conv(e, ty, c.init, 'init') });
        lam.barrier.set(c.name, { kind: 'var', name: c.name, ty, js: inner, isConst: !n.mutable, line: c.line });
        continue;
      }
      const sym = this.lookup(c.name, c);
      if (!sym) { this.undeclared(c, c.name); continue; }
      if (sym.kind !== 'var' && sym.kind !== 'alias') this.err(c, `capture of non-variable '${c.name}'`);
      else if (sym.global || sym.k !== undefined) this.warn(c, `capture of variable '${c.name}' with non-automatic storage duration (global variables can be used without capturing them)`);
    }
    const ret = n.ret ? this.declType(this.baseType(n.ret.spec, n.ret.spec), n.ret.d).t : T.void;
    const fn = this.newFn(`lambda in ${outer.name || 'global scope'}`, { line: n.line, col: n.col, body: n.body }, { params: n.params, ret });
    fn.variadic = !!n.variadic;
    fn.deduce = !n.ret;
    fn.lambda = true;
    const savedCyc = this.stmtCyc;
    const text = this.compileFn(fn, lam);
    this.stmtCyc = savedCyc;
    const code = lam.copies.length ? `((${lam.copies.map(c => c.inner).join(', ')}) => ${text})(${lam.copies.map(c => c.outer).join(', ')})` : `(${text})`;
    fn.captureBytes = lam.copies.length * 4;
    return { c: code, t: { k: 'lambda', fn, cap: !!n.def || n.caps.length > 0 }, temp: true };
  }
  // a callback handed to a library: how to turn the library's plain JS arguments into this program's values
  cbAdapter(params, refs, ret) {
    const conv = params.map((t, i) => {
      const c = this.cbConv(t);
      if (refs[i] && !isObj(t) && t.k !== 'arr') return `v => H.asRef(v, ${c || 'x => x'})`;
      return c || 'null';
    });
    const out = isCStr(ret) ? 'r => H.cs(r)' : 'null';
    const names = params.map((t, i) => cbTypeName(t, refs[i]));
    const key = `{ conv: [${conv.join(', ')}], params: ${JSON.stringify(names)}, ret: ${JSON.stringify(cbTypeName(ret, false))}, out: ${out} }`;
    let k = this.hoisted.findIndex(h => h.endsWith(` = ${key};`) && h.startsWith('const $CB'));
    if (k < 0) { k = this.hoisted.length; this.hoisted.push(`const $CB${k} = ${key};`); }
    return `$CB${k}`;
  }
  cbConv(t) {
    if (t.k === 'int' || t.k === 'enum' || t.k === 'float') return `v => ${this.setConv('v', t)}`;
    if (t.k === 'String') return 'v => H.str(v)';
    if (t.k === 'ptr' && (t.to.k === 'int' || t.to.k === 'float' || t.to.k === 'enum')) return `v => H.bp(v, ${typedCtor(noConst(t.to))})`;
    return null;
  }

  // ---------- program ----------
  program(ast) {
    this.usingStd = !!ast.usingStd;
    for (const n of ast) if (n.k === 'func' && !n.d.cls) {
      if (!this.funcNodes.has(n.d.name)) this.funcNodes.set(n.d.name, []);
      this.funcNodes.get(n.d.name).push(n);
    }
    for (const n of ast) this.topLevel(n);
    this.checkLink();
  }
  topLevel(n) {
    this.nodes++;
    switch (n.k) {
      case 'empty': return;
      case 'typedef': return this.typedef(n);
      case 'decl': return this.globalDecl(n);
      case 'func': return this.funcDef(n);
      case 'ctordef': return this.ctorDef(n);
      default: this.err(n, `expected declaration`);
    }
  }
  typedef(n) {
    if (n.spec.def) this.defineType(n.spec.def, n.spec.def.anon ? (n.ds || [n.d])[0].name : null);
    const base = this.baseType(n.spec, n);
    for (const d of n.ds || [n.d]) {
      const { t } = this.declType(base, d);
      if (t) this.typesMap.set(d.name, (t.k === 'int' || t.k === 'float') ? { ...t, alias: d.name } : t);
    }
  }
  defineType(def, nameOverride) {
    if (def.k === 'enum') return this.defineEnum(def, nameOverride);
    return this.defineStruct(def, nameOverride);
  }
  defineEnum(def, nameOverride) {
    const name = nameOverride || def.name;
    const base = def.base ? this.baseType(def.base) : null;
    const ty = { k: 'enum', name, scoped: def.scoped, base, items: new Map() };
    this.typesMap.set(def.name, ty);
    if (nameOverride) this.typesMap.set(nameOverride, ty);
    let v = 0;
    for (const it of def.items) {
      if (it.value) {
        const e = this.expr(it.value);
        if (e.k === undefined) this.err(it, `enumerator value for '${it.name}' is not an integer constant`);
        else v = Number(e.k);
      }
      const sym = { kind: 'var', name: it.name, ty, js: String(v), k: v, isConst: true, enumConst: true };
      ty.items.set(it.name, sym);
      if (!def.scoped) {
        const scope = this.scopes[this.scopes.length - 1];
        if (scope.has(it.name)) this.err(it, `redeclaration of '${it.name}'`);
        scope.set(it.name, sym);
      }
      v++;
    }
    return ty;
  }

  // ---------- structs and classes ----------
  // Layout follows the target: AVR packs fields at 1-byte alignment, the 32-bit cores align each field to its size
  // (max 8) and pad the end; a class with virtual methods starts with a vtable pointer. Single inheritance from a user
  // class (fields of the base come first) or from a library class (see the comment at the top of index.js).
  defineStruct(node, nameOverride) {
    const T = this.T;
    const name = nameOverride || node.name;
    const js = `T$${name.replace(/\W/g, '_')}$${this.uniq++}`;
    const def = { name, kw: node.kw, js, fields: new Map(), methods: new Map(), ctors: [], statics: new Map(), size: 0, align: 1, node,
      base: null, baseAccess: 'public', libBase: null, dtor: null, polymorphic: false, abstract: null };
    const ty = { k: 'struct', name, def };
    this.typesMap.set(node.name, ty);
    if (nameOverride) this.typesMap.set(nameOverride, ty);
    let off = 0;
    if (node.base) {
      const bt = this.typesMap.get(node.base.name);
      def.baseAccess = node.base.access;
      if (bt?.k === 'struct' && bt.def !== def) {
        def.base = bt.def;
        def.libBase = bt.def.libBase;
        def.polymorphic = bt.def.polymorphic;
        const demote = a => (node.base.access === 'public' || a === 'private' ? a : node.base.access);
        for (const [k, f] of bt.def.fields) def.fields.set(k, { ...f, access: demote(f.access) });
        off = bt.def.fields.size || bt.def.polymorphic ? bt.def.size : 0;
        def.align = bt.def.align;
      } else {
        const lt = this.libClassType(node.base.name);
        if (lt) { def.libBase = lt; def.polymorphic = true; }
        else this.err(node.base, `invalid use of incomplete type '${node.base.name}' (it cannot be used as a base class)`);
      }
    }
    // a vtable pointer comes first in the first class of a hierarchy that has virtual methods
    if (!def.polymorphic && node.members.some(m => m.k === 'method' && (m.virtual || m.pure))) {
      def.polymorphic = true;
      off = T.ptrBytes;
      def.align = Math.max(def.align, Math.min(4, T.ptrBytes));
    } else if (def.libBase && !def.base) { off = T.ptrBytes; def.align = Math.max(def.align, Math.min(4, T.ptrBytes)); }
    const saved = this.f;
    for (const m of node.members) {
      if (m.k === 'enum') { this.defineEnum(m.def); for (const [k, s] of this.typesMap.get(m.def.name).items) def.statics.set(k, s); continue; }
      if (m.k === 'typedef') { this.typedef(m); continue; }
      if (m.k === 'empty') continue;
      if (m.k === 'field') {
        if (m.spec.def) this.defineType(m.spec.def);
        const base = this.baseType(m.spec, m);
        const { t, ref } = this.declType(base, m.d);
        if (!t) { this.err(m, `'auto' is not allowed for a member`); continue; }
        if (ref) { this.err(m, `reference members are not supported in this simulator: use a pointer`); continue; }
        if (m.isStatic) {
          const gjs = `s$${name}$${m.d.name}`;
          const sym = { kind: 'var', name: `${name}::${m.d.name}`, ty: t, js: gjs, global: true, isConst: !!t.cst };
          if (m.init) {
            const e = this.expr(m.init);
            if (t.cst && e.k !== undefined) { sym.k = constConv(e.k, e.t, t, T); sym.js = this.litCode(sym.k, t); }
            else { this.globalDecls.push(`let ${gjs} = ${this.defaultVal(t)};`); this.initCode(`${gjs} = ${this.conv(e, t, m.init, 'init')};`); }
          } else {
            this.globalDecls.push(`let ${gjs} = ${t.k === 'lib' || t.k === 'arr' || t.k === 'struct' ? 'null' : this.defaultVal(t)};`);
            sym.needsDef = !m.spec.inline && !m.spec.constexpr;
            if (t.k === 'lib' || t.k === 'arr' || t.k === 'struct') this.initCode(`${gjs} = ${this.defaultVal(t)};`);
          }
          def.statics.set(m.d.name, sym);
          continue;
        }
        if (def.fields.has(m.d.name) && def.fields.get(m.d.name).owner === def) this.err(m, `redeclaration of '${tyStr(t)} ${name}::${m.d.name}'`);
        if (t.k === 'arr' && t.n === null) this.err(m, `flexible array members are not supported`);
        if (t.k === 'struct' && t.def.abstract) this.err(m, `cannot declare field '${name}::${m.d.name}' to be of abstract type '${t.name}'`);
        const al = alignOf(t, T);
        off = Math.ceil(off / al) * al;
        def.fields.set(m.d.name, { name: m.d.name, js: fieldJs(m.d.name), ty: t, init: m.init, access: m.access, line: m.line, node: m, off, owner: def });
        off += sizeOf(t, T);
        def.align = Math.max(def.align, al);
        continue;
      }
      if (m.k === 'method') {
        if (m.ctor) {
          const fn = this.newFn(`${name}::${name}`, m, { struct: def, ctor: true, params: m.params, ret: T.void, access: m.access });
          fn.inits = m.inits;
          def.ctors.push(fn);
          continue;
        }
        if (m.dtor) {
          const fn = this.newFn(`${name}::~${name}`, m, { struct: def, params: [], ret: T.void, access: m.access });
          fn.dtor = true;
          def.dtor = fn;
          continue;
        }
        const ret = this.declType(this.baseType(m.spec, m), { ...m.d, dims: [] }).t;
        const fn = this.newFn(`${name}::${m.name}`, m, { struct: def, isStatic: m.isStatic, params: m.params, ret, access: m.access });
        fn.virtualDecl = !!m.virtual; fn.pure = !!m.pure; fn.overrideKw = m.override;
        if (m.virtual && m.isStatic) this.err(m, `member '${m.name}' cannot be declared both virtual and static`);
        if (!def.methods.has(m.name)) def.methods.set(m.name, []);
        const list = def.methods.get(m.name);
        const dup = list.find(f => f.params.length === fn.params.length && f.params.every((p, i) => sameType(p.ty, fn.params[i].ty)));
        if (dup && dup.node.body && m.body) this.err(m, `'${tyStr(ret)} ${name}::${m.name}(${fn.params.map(p => tyStr(p.ty)).join(', ')})' cannot be overloaded`);
        else list.push(fn);
      }
    }
    def.size = Math.max(1, Math.ceil(off / def.align) * def.align);
    this.f = saved;
    this.resolveVirtuals(def);
    // a derived class without constructors still runs the base constructor
    if (!def.ctors.length && def.base && this.hasCtor(def.base)) {
      const fn = this.newFn(`${name}::${name}`, { line: node.line, col: node.col, body: { k: 'block', body: [] } }, { struct: def, ctor: true, params: [], ret: T.void });
      fn.inits = [];
      def.ctors.push(fn);
    }
    this.emitStructClass(def);
    for (const list of [def.ctors, ...def.methods.values(), def.dtor ? [def.dtor] : []]) for (const fn of list) if (fn.node.body) this.compileFn(fn);
    return ty;
  }
  hasCtor(def) { for (let d = def; d; d = d.base) if (d.ctors.length) return true; return false; }
  hasDtor(def) { for (let d = def; d; d = d.base) if (d.dtor) return true; return false; }
  derivesFrom(def, base) { for (let d = def; d; d = d.base) if (d === base) return true; return false; }
  // methods by name, searched from the class up through its bases (a name in a derived class hides the base's)
  findMethods(def, name) { for (let d = def; d; d = d.base) if (d.methods.has(name)) return { def: d, fns: d.methods.get(name) }; return null; }
  findStatic(def, name) { for (let d = def; d; d = d.base) if (d.statics.has(name)) return d.statics.get(name); return null; }
  // may the current code use a member declared with `access` in class `owner`?
  canAccess(access, owner) {
    if (access === 'public' || !access) return true;
    const self = this.f.self;
    if (!self) return false;
    return access === 'private' ? self === owner : this.derivesFrom(self, owner);
  }
  // virtual methods: overriding, `override`, pure virtual (abstract classes), library callback methods
  resolveVirtuals(def) {
    const libMethods = def.libBase?.spec?.methods;
    for (const [mname, list] of def.methods) for (const fn of list) {
      let over = null;
      for (let d = def.base; d && !over; d = d.base) {
        over = (d.methods.get(mname) || []).find(f => f.virtual && f.params.length === fn.params.length && f.params.every((p, i) => sameType(p.ty, fn.params[i].ty)));
      }
      if (over) {
        if (!sameType(over.ret, fn.ret)) this.err(fn.node, `conflicting return type specified for 'virtual ${this.fnSig(fn)}' (the method it overrides returns ${q(over.ret)})`);
        fn.virtual = true; fn.root = over.root;
      } else if (fn.virtualDecl || (def.libBase && !fn.isStatic && (!libMethods || mname in libMethods))) {
        fn.virtual = true; fn.root = fn;
        fn.libOverride = !!def.libBase && (!libMethods || mname in libMethods);
      }
      if (fn.overrideKw && !over && !fn.libOverride) this.err(fn.overrideKw, `'${this.fnSig(fn)}' marked '${fn.overrideKw.kw}', but does not override`);
    }
    // the final overrider of every slot: a pure one left makes the class abstract
    const finals = new Map();
    const chain = [];
    for (let d = def; d; d = d.base) chain.unshift(d);
    for (const d of chain) for (const list of d.methods.values()) for (const fn of list) if (fn.virtual) finals.set(fn.root.id, fn);
    const pure = [...finals.values()].find(f => f.pure);
    def.abstract = pure ? `virtual ${this.fnSig(pure)}` : null;
  }
  virtualDtor(def) { for (let d = def; d; d = d.base) if (d.dtor?.node.virtual) return true; return false; }
  abstractErr(node, t, what) {
    return this.err(node, `${what} '${t.name}' (because '${t.def.abstract}' is pure: write the method in a class derived from ${t.name} and use that class)`);
  }
  emitStructClass(def) {
    const saved = this.f;
    const ctx = this.newCtx(null, `${def.name} members`);
    ctx.noYield = true;
    this.f = ctx;
    const init = [], set = [], ctypes = {}, layout = [];
    for (const fld of def.fields.values()) {
      if (fld.owner === def) {
        let v;
        if (!fld.init) v = this.defaultVal(fld.ty);
        else if (fld.init.k === 'init') v = this.initValue(fld.ty, fld.init, fld.node);
        else v = this.initValue(fld.ty, fld.init, fld.node, this.expr(fld.init));
        init.push(`this.${fld.js} = ${v};`);
        set.push(this.copyCode(`this.${fld.js}`, `s.${fld.js}`, fld.ty));
      }
      ctypes[fld.js] = fieldCType(fld.ty);
      layout.push(this.fieldLayout(fld));
    }
    const temps = ctx.temps ? `let ${Array.from({ length: ctx.temps }, (_, i) => `$t${i}`).join(', ')};` : '';
    const ext = def.base ? ` extends ${def.base.js}` : def.libBase ? ` extends H.lbase(${def.libBase.idx})` : '';
    const body = [
      `constructor() { ${ext ? 'super(); ' : ''}${temps} ${init.join(' ')} }`,
      `$clone() { return new ${def.js}().$set(this); }`,
      `$set(s) { ${def.base ? 'super.$set(s); ' : ''}${set.join(' ')} return this; }`,
    ];
    if (!def.base) body.push('$bytes() { return H.sbytes(this); }', '$load(b) { return H.sload(this, b); }');
    if (def.dtor) body.push(`$dtor() { H.run(${def.dtor.js}, this); ${def.base && this.hasDtor(def.base) ? 'super.$dtor(); ' : ''}}`);
    // library callback methods: the library calls them by their C++ name with plain JS values
    const lib = [];
    for (const [mname, list] of def.methods) {
      const ov = list.filter(f => f.libOverride);
      if (ov.length) lib.push(`${JSON.stringify(mname)}(...a) { return H.vcall(this, a, [${ov.map(f => `[${f.root.id}, ${this.cbAdapter(f.params.map(p => p.ty), f.params.map(p => p.ref), f.ret)}]`).join(', ')}], super[${JSON.stringify(mname)}]); }`);
    }
    // $ctypes: the C type of every field; $L / $size: the byte layout on this board (memory.js)
    const extra = [`${def.js}.$ctypes = ${JSON.stringify(ctypes)};`, `${def.js}.$size = ${def.size};`, `${def.js}.$L = [${layout.join(', ')}];`];
    for (const list of def.methods.values()) for (const fn of list) {
      if (fn.virtual) extra.push(`${def.js}.prototype.$v${fn.root.id} = ${fn.pure && !fn.node.body ? `H.pure(${JSON.stringify(this.fnSig(fn))})` : fn.js};`);
    }
    this.classCode.push(`class ${def.js}${ext} {\n${indent([...body, ...lib])}\n}\n${extra.join('\n')}`);
    this.f = saved;
  }
  // { f: field, o: offset, k: kind, n: [dims], z: element size, c?: struct class } for memory.js
  fieldLayout(fld) {
    const T = this.T;
    let t = fld.ty;
    const dims = [];
    while (t.k === 'arr') { dims.push(t.n ?? 0); t = t.of; }
    let k;
    if (t.k === 'float') k = t.bits === 32 ? 'f4' : 'f8';
    else if (t.k === 'int') k = t.bool ? 'b1' : `${t.signed ? 'i' : 'u'}${t.bits / 8}`;
    else if (t.k === 'enum') k = t.base ? (t.base.bool ? 'b1' : `${t.base.signed ? 'i' : 'u'}${t.base.bits / 8}`) : `i${sizeOf(t, T)}`;
    else if (t.k === 'struct') k = 's';
    else if (t.k === 'String') k = 'S';
    else if (t.k === 'ptr' || t.k === 'nullptr' || t.k === 'stdfn') k = 'p';
    else k = 'o';
    return `{ f: ${JSON.stringify(fld.js)}, o: ${fld.off}, k: "${k}", n: ${JSON.stringify(dims)}, z: ${sizeOf(t, T)}${t.k === 'struct' ? `, c: ${t.def.js}` : ''} }`;
  }
  // code that copies `src` into the storage `dst` of type t (struct assignment)
  copyCode(dst, src, t) {
    if (t.k === 'struct') return `${dst}.$set(${src});`;
    if (t.k === 'arr') return `H.acopy(${dst}, ${src});`;
    if (t.k === 'vec') return `${dst} = H.aclone(${src});`;
    return `${dst} = ${src};`;
  }
  defaultVal(t) {
    switch (t.k) {
      case 'int': return t.bits === 64 ? '0n' : '0';
      case 'float': case 'enum': return '0';
      case 'String': return "''";
      case 'struct': return `new ${t.def.js}()`;
      case 'lib': return t.idx === undefined ? 'null' : this.lnew(t, []);
      case 'libtype': return `H.lty(${t.idx})`;
      case 'arr': return this.newArray(t);
      case 'vec': return '[]';
      case 'iter': return '0';
      default: return 'null';
    }
  }
  // the dimensions of a multi-dimensional array of numbers (stored as one flat block, see H.flat), else null
  flatDims(t) {
    const dims = [];
    let x = t;
    for (; x.k === 'arr'; x = x.of) dims.push(x.vla ? `(${x.vla})` : x.n ?? 0);
    return dims.length > 1 && typedCtor(x) ? dims : null;
  }
  newArray(t, inner = false) {
    const n = t.vla ? `(${t.vla})` : t.n ?? 0;
    const el = t.of;
    if (el.k === 'arr') {
      const code = `H.nest(${n}, () => ${this.newArray(el, true)})`;
      const dims = !inner && this.flatDims(t);
      return dims ? `H.flat(${code}, [${dims.join(', ')}])` : code;
    }
    const ctor = typedCtor(el);
    if (ctor) return `new ${ctor}(${n} + 1)`;
    return `H.nest(${n}, () => ${this.defaultVal(el)})`;
  }

  // ---------- functions ----------
  newFn(name, node, opts) {
    const fn = { id: this.fns.length, name, node, ret: opts.ret || this.T.void, struct: opts.struct || null, ctor: !!opts.ctor, isStatic: !!opts.isStatic,
      access: opts.access || 'public', params: [], variadic: false, gen: false, direct: false, calls: new Set(), defined: false, line: node.line };
    const saved = this.f;
    for (const p of opts.params || []) {
      const { t, ref } = this.paramType(p);
      fn.params.push({ name: p.d.name, ty: t, ref, def: p.def, node: p });
    }
    this.f = saved;
    const base = name.replace(/\W/g, '_');
    fn.js = `${opts.struct ? 'm' : 'f'}$${base}$${fn.id}`;
    this.fns.push(fn);
    return fn;
  }
  fnSig(fn) { return `${tyStr(fn.ret)} ${fn.name}(${fn.params.map(p => tyStr(p.ty) + (p.ref ? '&' : '')).join(', ')})`; }
  declareFuncLazy(name) {
    const nodes = this.funcNodes.get(name);
    this.funcNodes.delete(name);
    let sym = this.globals.get(name);
    for (const n of nodes) sym = this.declareFunc(n, n.d.name);
    return sym;
  }
  declareFunc(n, name) {
    const ret = this.declType(this.baseType(n.spec, n), { ...n.d, dims: [] }).t || this.T.int;
    let sym = this.globals.get(name);
    if (sym && sym.kind !== 'func') { this.err(n.d, `'${tyStr(ret)} ${name}(...)' redeclared as different kind of entity`); return sym; }
    if (!sym) { sym = { kind: 'func', name, fns: [] }; this.globals.set(name, sym); }
    const tmp = this.newFn(name, n, { params: n.d.fn, ret });
    tmp.variadic = !!n.d.variadic;
    const same = sym.fns.find(f => f.params.length === tmp.params.length && f.params.every((p, i) => sameType(p.ty, tmp.params[i].ty) && !!p.ref === !!tmp.params[i].ref));
    if (same) {
      this.fns.pop();
      if (!sameType(same.ret, ret)) this.err(n.d, `ambiguating new declaration of '${this.fnSig(tmp)}'`);
      if (!n.body) same.params.forEach((p, i) => { if (!p.def && tmp.params[i].def) p.def = tmp.params[i].def; });
      if (n.body) {
        if (same.node.body && same.node !== n) this.err(n.d, `redefinition of '${this.fnSig(same)}'`);
        same.node = n;
        // default arguments come from the prototype if it had them
        same.params.forEach((p, i) => { if (!p.def && tmp.params[i].def) p.def = tmp.params[i].def; p.name = tmp.params[i].name; p.node = tmp.params[i].node; });
      }
      return sym;
    }
    if (sym.fns.length && ['setup', 'loop'].includes(name)) this.err(n.d, `'${name}' must be declared as void ${name}() with no parameters`);
    sym.fns.push(tmp);
    return sym;
  }
  funcDef(n) {
    if (n.d.cls) return this.methodDef(n);
    const name = n.d.name;
    if (this.funcNodes.has(name)) this.declareFuncLazy(name);
    let sym = this.globals.get(name);
    if (!sym || sym.kind !== 'func') sym = this.declareFunc(n, name);
    if (sym.kind !== 'func') return;
    const fn = sym.fns.find(f => f.node === n) || sym.fns.find(f => f.params.length === n.d.fn.length);
    if (!fn) return;
    if (name === 'main') this.warn(n.d, `a sketch should not define main(): the Arduino core already has one that calls setup() and loop()`);
    if (n.body && !fn.defined) this.compileFn(fn);
  }
  methodDef(n) {
    const st = this.typesMap.get(n.d.cls);
    if (!st || st.k !== 'struct') return this.err(n.d, `'${n.d.cls}' has not been declared`);
    const list = st.def.methods.get(n.d.name);
    if (!list) return this.err(n.d, `no declaration matches '${n.d.cls}::${n.d.name}' (the class has no method called ${n.d.name})`);
    const tmp = this.newFn('tmp', n, { struct: st.def, params: n.d.fn, ret: this.T.void });
    this.fns.pop();
    const fn = list.find(f => f.params.length === tmp.params.length && f.params.every((p, i) => sameType(p.ty, tmp.params[i].ty)));
    if (!fn) return this.err(n.d, `no declaration matches '${n.d.cls}::${n.d.name}(${tmp.params.map(p => tyStr(p.ty)).join(', ')})'`);
    if (fn.node.body) return this.err(n.d, `redefinition of '${this.fnSig(fn)}'`);
    fn.params.forEach((p, i) => { p.name = tmp.params[i].name; p.node = tmp.params[i].node; });
    fn.node = { ...fn.node, body: n.body };
    this.compileFn(fn);
  }
  ctorDef(n) {
    const st = this.typesMap.get(n.cls);
    if (!st || st.k !== 'struct') return this.err(n, `'${n.cls}' has not been declared`);
    const tmp = this.newFn('tmp', n, { struct: st.def, params: n.params, ret: this.T.void });
    this.fns.pop();
    const fn = st.def.ctors.find(f => f.params.length === tmp.params.length && f.params.every((p, i) => sameType(p.ty, tmp.params[i].ty)));
    if (!fn) return this.err(n, `no declaration matches '${n.cls}::${n.cls}(${tmp.params.map(p => tyStr(p.ty)).join(', ')})'`);
    fn.params.forEach((p, i) => { p.name = tmp.params[i].name; p.node = tmp.params[i].node; });
    fn.inits = n.inits;
    fn.node = { ...fn.node, body: n.body };
    this.compileFn(fn);
  }

  // compile a function body; a lambda (lam) sees the enclosing scopes through a capture barrier and its text is returned
  compileFn(fn, lam = null) {
    fn.defined = true;
    const T = this.T;
    const saved = this.f, savedScopes = this.scopes;
    const ctx = this.newCtx(fn, fn.name);
    if (lam) { ctx.self = saved.self; ctx.lam = lam; ctx.names = new Map(saved.names); }
    ctx.flow = new Flow((node, msg) => this.warn(node, msg));
    this.f = ctx;
    this.scopes = lam ? [...savedScopes, lam.barrier, new Map()] : [this.globals, new Map()];
    const top = this.scopes[this.scopes.length - 1];
    top.fnBase = true;
    // members are in scope in every method; a static one may only use the static ones (checked where they are used)
    if (!lam && fn.struct) top.self = fn.struct;
    const params = [];
    if (fn.struct && !fn.isStatic) params.push('self');
    let frame = T.avr ? 4 : 32;
    for (const p of fn.params) {
      if (!p.name) { params.push(`$u${params.length}`); continue; }
      const js = this.jsName(p.name);
      params.push(js);
      frame += p.ref || p.ty.k === 'struct' ? T.ptrBytes : Math.min(sizeOf(p.ty, T), 8);
      this.declare(p.name, { kind: 'var', name: p.name, ty: p.ty, js, ref: p.ref && !isObj(p.ty) && p.ty.k !== 'arr', isConst: !!p.ty.cst, param: true, line: p.node?.line }, p.node);
    }
    const body = [];
    if (fn.ctor) body.push(...this.baseCtorCall(fn));
    if (fn.ctor && fn.inits) {
      for (const it of fn.inits) {
        const def = fn.struct;
        if ((def.base && it.name === def.base.name) || (def.libBase && !def.base && it.name === def.libBase.name)) continue;
        const fld = def.fields.get(it.name);
        if (!fld || fld.owner !== def) { this.err(it, fld ? `class '${def.name}' does not have any field named '${it.name}' (it belongs to the base class: set it in the base class constructor)` : `class '${def.name}' does not have any field named '${it.name}'`); continue; }
        this.stmtCyc = 0;
        const v = fld.ty.k === 'lib' ? this.lnew(fld.ty, it.args.map(a => this.libArg(this.expr(a), a)))
          : fld.ty.k === 'struct' && fld.ty.def.ctors.length ? this.construct(fld.ty, it.args.map(a => this.expr(a)), it)
          : it.args.length === 1 ? this.initValue(fld.ty, it.args[0], it) : it.args.length === 0 ? this.defaultVal(fld.ty) : this.err(it, `too many initializers for '${it.name}'`).c;
        if (fld.ty.k === 'struct' && !fld.ty.def.ctors.length) body.push(`${this.prefix(it)}self.${fld.js}.$set(${v});`);
        else body.push(`${this.prefix(it)}self.${fld.js} = ${v};`);
      }
    }
    const stmts = this.block(fn.node.body, false);
    body.push(...stmts);
    ctx.frame = frame + (ctx.localBytes || 0);
    const retVoid = fn.ret.k === 'void';
    // the flow pass knows whether the closing brace can be reached (every path returns, a switch with a default whose
    // cases all return, a while (true) without break …)
    if (!retVoid && !ctx.flow.dead) {
      if (fn.name !== 'main') this.warn({ line: fn.node.body.endLine || fn.line, col: 1 }, `control reaches end of non-void function [-Wreturn-type]`);
    }
    fn.direct = ctx.direct;
    fn.calls = ctx.calls;
    fn.writes = ctx.writes;
    const F = ctx.frame;
    const decls = [...ctx.decls];
    if (ctx.temps) decls.push(...Array.from({ length: ctx.temps }, (_, i) => `$t${i}`));
    const pro = [`if ((S.sp += ${F}) > S.spMax) H.stack(${JSON.stringify(fn.name)});`, `S.t += ${(this.cyc.call / this.mhz()).toFixed(5)};`];
    if (decls.length) pro.push(`let ${decls.join(', ')};`);
    const epi = retVoid ? [`S.sp -= ${F};`] : [`S.sp -= ${F};`, `return ${this.defaultVal(fn.ret)};`];
    const text = `function\u0003${fn.id}\u0004 ${fn.js}(${params.join(', ')}) {\n${indent([...pro, ...body.map(l => l.replace(/\$FRAME\$/g, F)), ...epi])}\n}`;
    this.f = saved; this.scopes = savedScopes;
    if (lam) return text;
    this.fnCode.push(text);
    return null;
  }
  // a constructor first runs the base class constructor: the one named in the initializer list, else the default one
  baseCtorCall(fn) {
    const def = fn.struct, base = def.base;
    const it = (fn.inits || []).find(x => (base && x.name === base.name) || (def.libBase && !base && x.name === def.libBase.name));
    if (!base) { if (it) it.args.forEach(a => this.expr(a)); return []; }
    if (!this.hasCtor(base)) {
      if (it && it.args.length) this.err(it, `no matching function for call to '${base.name}::${base.name}(${it.args.map(a => tyStr(this.expr(a).t)).join(', ')})'`);
      return [];
    }
    const args = it ? it.args.map(a => this.expr(a)) : [];
    const at = it || fn.node;
    const bfn = this.pickOverload(base.ctors, args, at, `${base.name}::${base.name}`);
    if (!bfn) return [];
    if (!this.canAccess(bfn.access, base)) this.err(at, `'${this.fnSig(bfn)}' is ${bfn.access} within this context`);
    const argc = this.callArgs(bfn, args, it || { args: [], line: at.line, col: at.col });
    this.f.calls.add(bfn.id);
    bfn.used = true;
    return [`${this.prefix(at)}(\u0001${bfn.id}\u0002${bfn.js}(${['self', ...argc].join(', ')}));`];
  }
  mhz() { return this.board.cpuMHz || 16; }

  // ---------- statements ----------
  prefix(node) {
    const cyc = this.cyc.stmt + (this.stmtCyc || 0);
    this.stmtCyc = 0;
    this.nodes++;
    // between two statements pending interrupts, due timers and library callbacks get their turn (runtime.js H.tick)
    return `S.l = ${node.line}; if ((S.t += ${(cyc / this.mhz()).toFixed(5)}) > S.q) H.tick(); S.n++; `;
  }
  block(node, scope = true) {
    if (scope) this.pushScope();
    const out = [];
    const list = node.k === 'block' ? node.body : [node];
    for (const s of list) out.push(...this.stmt(s));
    if (scope) this.popScope();
    return out;
  }
  sub(node) {
    // statement used as a body: its own scope
    this.pushScope();
    const lines = node.k === 'block' ? this.block(node, false) : this.stmt(node);
    this.popScope();
    return lines;
  }
  stmt(n) {
    this.stmtCyc = 0;
    if (n.c?.k === 'declcond') {
      // if (int x = f()) …: x lives only inside the statement
      this.pushScope();
      try { return this.stmt1(n); } finally { this.popScope(); this.f.flow?.flush(); }
    }
    const out = this.stmt1(n);
    this.f.flow?.flush();
    return out;
  }
  stmt1(n) {
    // `for (;;);` (no condition) is the deliberate "stop here forever" idiom of many examples: no warning for it
    if ((n.k === 'for' ? n.c : n.k === 'if') && (n.k === 'for' ? n.body : n.t)?.k === 'empty' && (n.k === 'for' ? n.body : n.t).line === n.line) {
      const what = n.k === 'for' ? "a 'for' loop" : "an 'if' statement";
      this.warn(n.k === 'for' ? n.body : n.t, `suggest braces around empty body in ${what} [-Wempty-body]: the ';' right after ')' ends it, so the next lines are not part of it. Remove that ';'`);
    }
    switch (n.k) {
      case 'empty': return [];
      case 'block': return ['{', ...indentLines(this.block(n)), '}'];
      case 'expr': {
        const e = this.expr(n.e, true);
        if (n.e.k === 'bin' && ['==', '<', '>', '!=', '<=', '>='].includes(n.e.op) && !n.e.paren) this.warn(n.e, `statement has no effect [-Wunused-value] (did you mean '=' instead of '=='?)`);
        return [`${this.prefix(n)}${e.c};`];
      }
      case 'decl': return this.localDecl(n);
      case 'typedef': this.typedef(n); return [];
      case 'if': {
        const c = this.condExpr(n.c, n);
        const pre = this.prefix(n);
        if (n.t.k === 'empty' && !n.f && n.t.line !== n.line) this.warn(n.t, `suggest braces around empty body in an 'if' statement [-Wempty-body]`);
        const fl = this.f.flow;
        const s0 = fl?.save();
        if (fl) fl.cd++;
        const out = [`${pre}if (${c}) {`, ...indentLines(this.sub(n.t)), '}'];
        const s1 = fl?.save();
        if (n.f) { fl?.restore(s0); out.splice(out.length - 1, 1, '} else {', ...indentLines(this.sub(n.f)), '}'); }
        if (fl) { fl.join([s1, n.f ? fl.save() : s0]); fl.cd--; }
        return out;
      }
      case 'while': {
        this.yieldy(n);
        const c = this.condExpr(n.c, n);
        const cc = this.stmtCyc + this.cyc.loop; this.stmtCyc = 0;
        const fl = this.f.flow, s0 = fl?.loopStart([n.body]);
        this.f.loops++;
        const body = this.sub(n.body);
        this.f.loops--;
        fl?.loopEnd(n.c, s0);
        return [`while (${c}) {`, ...indentLines([`S.l = ${n.line}; S.t += ${(cc / this.mhz()).toFixed(5)}; if (S.t >= S.lim) yield 0;`, ...body]), '}'];
      }
      case 'do': {
        this.yieldy(n);
        const fl = this.f.flow;
        fl?.loopStart([n.body, n.c]);
        this.f.loops++;
        const body = this.sub(n.body);
        this.f.loops--;
        this.stmtCyc = 0;
        const c = this.condExpr(n.c, n);
        fl?.doEnd();
        const cc = this.stmtCyc + this.cyc.loop; this.stmtCyc = 0;
        return [`do {`, ...indentLines([`S.t += ${(cc / this.mhz()).toFixed(5)}; if (S.t >= S.lim) yield 0;`, ...body]), `} while (${c});`];
      }
      case 'for': {
        this.yieldy(n);
        this.pushScope();
        const init = n.init ? (n.init.k === 'decl' ? this.localDecl(n.init) : [`${this.prefix(n)}${this.expr(n.init.e, true).c};`]) : [];
        this.stmtCyc = 0;
        const c = n.c ? this.condExpr(n.c, n) : '';
        // the step runs after the body: its reads count as loop-carried
        const fl = this.f.flow, s0 = fl?.loopStart([n.body, n.step]);
        if (fl) fl.cd++;
        const step = n.step ? this.expr(n.step, true).c : '';
        if (fl) fl.cd--;
        const cc = this.stmtCyc + this.cyc.loop; this.stmtCyc = 0;
        this.f.loops++;
        const body = this.sub(n.body);
        this.f.loops--;
        fl?.loopEnd(n.c, s0);
        this.popScope();
        return [...(init.length ? ['{', ...indentLines(init)] : []),
          `for (; ${c}; ${step}) {`, ...indentLines([`S.l = ${n.line}; S.t += ${(cc / this.mhz()).toFixed(5)}; if (S.t >= S.lim) yield 0;`, ...body]), '}',
          ...(init.length ? ['}'] : [])];
      }
      case 'forin': return this.rangeFor(n);
      case 'switch': return this.switchStmt(n);
      case 'case': case 'default':
        return this.err(n, `case label '${n.k === 'case' ? exprText(n.v) : 'default'}' not within a switch statement`), [];
      case 'break':
        if (!this.f.loops && !this.f.switches) { this.err(n, 'break statement not within loop or switch'); return []; }
        this.f.flow?.brk();
        return [`${this.prefix(n)}break;`];
      case 'continue':
        if (!this.f.loops) { this.err(n, 'continue statement not within a loop'); return []; }
        this.f.flow?.end();
        return [`${this.prefix(n)}continue;`];
      case 'return': { const out = this.returnStmt(n); this.f.flow?.end(); return out; }
      case 'label':
        this.warn(n, `label '${n.name}' defined but not used [-Wunused-label]`);
        return this.stmt(n.st);
      case 'func': this.err(n, "a function-definition is not allowed here before '{' token"); return [];
      default: this.err(n, `unsupported statement`); return [];
    }
  }
  condExpr(c, node) {
    if (c.k === 'declcond') {
      const base = this.baseType(c.spec, c.spec);
      const e = this.expr(c.init);
      const t = this.declType(base, c.d).t || autoType(e.t);
      const js = this.jsName(c.d.name);
      this.f.decls.push(`${js} = ${this.defaultVal(t)}`);
      const code = this.conv(e, t, c.init, 'init');
      this.declare(c.d.name, { kind: 'var', name: c.d.name, ty: t, js, line: c.line }, c.d);
      return this.cond({ c: `(${js} = ${code})`, t }, c);
    }
    if (c.k === 'asg' && c.op === '=' && !c.paren) this.warn(c, `suggest parentheses around assignment used as truth value [-Wparentheses]`);
    const e = this.expr(c);
    if (e.t.k === 'void') this.err(c, 'could not convert from \'void\' to \'bool\'');
    return this.cond(e, c);
  }
  returnStmt(n) {
    const fn = this.f.fn;
    const F = '$FRAME$';
    if (!fn) { this.err(n, 'return outside a function'); return []; }
    let pre = null;
    if (fn.deduce) {
      // a lambda without '-> type' returns the type of its first return statement
      pre = n.e && n.e.k !== 'init' ? this.expr(n.e) : null;
      const t = pre ? autoType(pre.t) : n.e ? this.err(n.e, `returning an initializer list from a lambda needs a return type: write -> Type before the {`).t : this.T.void;
      if (!fn.retSet) { fn.retSet = true; fn.ret = t; }
      else if (t.k !== 'err' && fn.ret.k !== 'err' && !sameType(noConst(fn.ret), noConst(t))) this.err(n, `inconsistent types ${q(fn.ret)} and ${q(t)} deduced for lambda return type`);
    }
    const ret = fn.ret;
    if (!n.e) {
      if (ret.k !== 'void') {
        const m = `return-statement with no value, in function returning ${q(ret)} [-fpermissive]`;
        if (this.T.avr) this.warn(n, m); else this.err(n, m);
        return [`${this.prefix(n)}{ S.sp -= ${F}; return ${this.defaultVal(ret)}; }`];
      }
      return [`${this.prefix(n)}{ S.sp -= ${F}; return; }`];
    }
    if (ret.k === 'void') {
      const e = pre || this.expr(n.e);
      if (e.t.k !== 'void') {
        const m = `return-statement with a value, in function returning 'void' [-fpermissive]`;
        if (this.T.avr) this.warn(n, m); else this.err(n, m);
      }
      return [`${this.prefix(n)}{ ${e.c}; S.sp -= ${F}; return; }`];
    }
    const code = n.e.k === 'init' ? this.initValue(ret, n.e, n) : this.conv(pre || this.expr(n.e), ret, n.e, 'return');
    return [`${this.prefix(n)}{ const $r = ${code}; S.sp -= ${F}; return $r; }`];
  }
  rangeFor(n) {
    this.yieldy(n);
    this.pushScope();
    const e = this.expr(n.e);
    const t = e.t;
    // arrays, std::vector, String / std::string (one char at a time) and iterable library collections (JsonArray …)
    const libIter = t.k === 'lib' && !!(t.spec?.items || t.spec?.impl?.prototype?.[Symbol.iterator]);
    if (t.k !== 'arr' && t.k !== 'vec' && t.k !== 'String' && !libIter) {
      this.popScope();
      if (t.k !== 'err') this.err(n.e, `'${exprText(n.e)}' cannot be used in a range-based for loop: only arrays, std::vector, strings and collections can be looped over like this`);
      return [];
    }
    const declared = this.baseType(n.spec, n.spec);
    let el;
    if (t.k === 'String') el = this.T.char;
    else if (libIter) {
      el = declared || (t.spec.items ? this.libTypeOf(t.spec.items) : null);
      if (!el) {
        this.popScope();
        this.err(n.spec, `the simulator cannot tell what ${q(t)} holds, so 'auto' does not work here: write the element type (for ArduinoJson: JsonPair for an object, JsonVariant for an array)`);
        return [];
      }
    } else el = t.of;
    const base = this.temp(), i = this.temp();
    const count = t.k === 'arr' ? (t.vla ? `${base}.length - 1` : t.n) : `${base}.length`;
    const src = t.k === 'String' ? `Array.from(${e.c}, ch => ch.charCodeAt(0))` : libIter ? `H.items(${e.c})` : e.c;
    // auto *p / auto &x: the pointer or reference is part of what auto deduces
    let deduced = declared || el;
    for (let k = 0; !declared && k < (n.d.ptr || 0) && deduced.k === 'ptr'; k++) deduced = deduced.to;
    const { t: dt, ref } = this.declType(deduced, { ...n.d, dims: [] });
    const ty = dt || el;
    const lines = [];
    if (t.k !== 'String' && (ref || libIter || el.k === 'arr' || (isObj(el) && el.k !== 'struct'))) {
      // alias: reads/writes go straight to the element
      this.declare(n.d.name, { kind: 'alias', name: n.d.name, ty: ref || !libIter ? el : ty, base, idx: i, vec: t.k === 'vec' ? this.arrId(exprText(n.e)) : null, line: n.line }, n.d);
    } else {
      // a copy (by-value loop variable): changing it leaves the collection alone
      const js = this.jsName(n.d.name);
      this.f.decls.push(`${js} = ${this.defaultVal(ty)}`);
      this.declare(n.d.name, { kind: 'var', name: n.d.name, ty, js, line: n.line }, n.d);
      lines.push(el.k === 'struct' && ty.k === 'struct' ? `${js}.$set(${base}[${i}]);` : `${js} = ${this.conv({ c: `${base}[${i}]`, t: el }, ty, n, 'init')};`);
    }
    const fl = this.f.flow, s0 = fl?.loopStart([n.body]);
    this.f.loops++;
    const body = this.sub(n.body);
    this.f.loops--;
    fl?.loopEnd(n.e, s0);
    this.popScope();
    return [`${this.prefix(n)}${base} = ${src};`, `for (${i} = 0; ${i} < ${count}; ${i}++) {`, ...indentLines([`S.t += ${(this.cyc.loop / this.mhz()).toFixed(5)}; if (S.t >= S.lim) yield 0;`, ...lines, ...body]), '}'];
  }
  switchStmt(n) {
    if (n.c.k === 'declcond') { this.err(n.c, 'a declaration inside switch ( ) is not supported in this simulator: declare the variable before the switch'); return []; }
    const e = this.expr(n.c);
    if (!isIntegral(e.t) && e.t.k !== 'dyn' && e.t.k !== 'err') { this.err(n.c, `switch quantity not an integer`); return []; }
    const st = e.t.k === 'enum' ? e.t : e.t.k === 'dyn' ? this.T.long : promote(e.t, this.T);
    const pre = this.prefix(n);
    this.f.switches++;
    const savedLoops = this.f.loops;
    const fl = this.f.flow, s0 = fl?.switchStart();
    this.pushScope();
    const body = n.body.k === 'block' ? n.body.body : [n.body];
    const out = [];
    const seen = new Set();
    let crossed = null;
    let hasDefault = false;
    for (const s of body) {
      if (s.k === 'case' || s.k === 'default') {
        fl?.caseLabel(s0);
        if (crossed) {
          const m = `jump to case label [-fpermissive] (it crosses the initialization of '${crossed}': put the case code in { } braces)`;
          if (this.T.avr) this.warn(s, m); else this.err(s, m);
        }
        if (s.k === 'default') {
          if (hasDefault) this.err(s, `multiple default labels in one switch`);
          hasDefault = true; out.push('default:'); continue;
        }
        const ce = this.expr(s.v);
        if (ce.k === undefined) { this.err(s.v, `'${exprText(s.v)}' is not a constant expression`); continue; }
        let lo = constConv(ce.k, ce.t, st.k === 'enum' ? this.T.int : st, this.T);
        let hi = lo;
        if (s.hi) { const he = this.expr(s.hi); hi = he.k !== undefined ? constConv(he.k, he.t, st.k === 'enum' ? this.T.int : st, this.T) : lo; }
        const span = Number(hi) - Number(lo);
        if (span > 512) { this.err(s, 'case range too large for this simulator'); continue; }
        for (let v = lo, k = 0; k <= span; k++, v = typeof v === 'bigint' ? v + 1n : v + 1) {
          if (seen.has(String(v))) this.err(s, `duplicate case value`);
          seen.add(String(v));
          out.push(`case ${this.litCode(v, st)}:`);
        }
        continue;
      }
      if (s.k === 'decl' && s.items.some(it => it.init || it.args) ) crossed = s.items[0].d.name;
      out.push(...indentLines(this.stmt(s)));
    }
    this.popScope();
    fl?.switchEnd(s0, hasDefault);
    this.f.switches--;
    this.f.loops = savedLoops;
    const sv = e.t.k === 'dyn' ? `H.num(${e.c})` : this.val(e);
    return [`${pre}switch (${sv}) {`, ...out, '}'];
  }

  // ---------- declarations ----------
  globalDecl(n) {
    if (n.spec.def) this.defineType(n.spec.def);
    if (!n.items.length) return;
    const base = this.baseType(n.spec, n.spec);
    for (const it of n.items) {
      const d = it.d;
      if (d.fn) { this.declareFunc({ ...n, d, spec: n.spec, body: null }, d.name); continue; }
      if (d.cls) {
        // definition of a static member: int Foo::count = 0;
        const st = this.typesMap.get(d.cls);
        const sym = st?.def?.statics.get(d.name);
        if (!sym) { this.err(d, `'${d.name}' is not a static member of '${d.cls}'`); continue; }
        sym.defined = true;
        if (it.init) this.initCode(`${this.prefix(n)}${sym.js} = ${this.conv(this.expr(it.init), sym.ty, it.init, 'init')};`);
        continue;
      }
      this.globalVar(n.spec, base, it, n);
    }
  }
  initCode(line) { this.initLines.push(line); }
  globalVar(spec, base, it, node) {
    const T = this.T;
    const d = it.d;
    if (this.funcNodes.has(d.name)) this.declareFuncLazy(d.name);
    let { t, ref } = this.declType(base, d);
    const js = `g$${d.name}`;
    if (ref) { this.err(d, `'${d.name}' declared as reference but not initialized`); return; }
    if (spec.extern && !it.init) {
      this.globals.set(d.name, { kind: 'var', name: d.name, ty: t, js, global: true, extern: true });
      return;
    }
    this.stmtCyc = 0;
    let e = null;
    if (!t) {
      if (!it.init) { this.err(d, `declaration of 'auto ${d.name}' has no initializer`); return; }
      e = this.expr(it.init);
      t = autoType(e.t);
      if (spec.const) t = withConst(t);
    }
    if (t.k === 'void') { this.err(d, `variable or field '${d.name}' declared void`); return; }
    if (t.k === 'struct' && t.def.abstract) { this.abstractErr(d, t, `cannot declare variable '${d.name}' to be of abstract type`); return; }
    if (t.k === 'arr') t = this.sizeFromInit(t, it.init, d);
    if (t.k === 'arr' && t.n === null) { this.err(d, `storage size of '${d.name}' isn't known`); t = arr(t.of, 1); }
    const sym = { kind: 'var', name: d.name, ty: t, js, global: true, isConst: !!t.cst || !!spec.constexpr, volatile: !!spec.volatile, line: d.line, progmem: !!(spec.progmem || d.progmem) };
    if (t.k === 'lib') this.libObjs.set(sym, { called: new Set(), line: d.line, name: d.name });
    // constants are folded into the code
    if (sym.isConst && it.init && (isArith(t) || t.k === 'enum')) {
      e = e || this.expr(it.init);
      if (e.k !== undefined) {
        sym.k = constConv(e.k, e.t, t.k === 'enum' ? T.int : t, T);
        if (t.k === 'enum') sym.k = Number(e.k);
        this.conv(e, t, it.init, 'init');
        sym.js = this.litCode(sym.k, t);
        this.declare(d.name, sym, d);
        return;
      }
    }
    this.declare(d.name, sym, d);
    if (!sym.progmem) this.ramBytes += sizeOf(t, T);
    if (t.k === 'String') this.heapParts.push(`H.slen(${js})`);
    if (t.k === 'arr' && t.of.k === 'String') this.heapParts.push(`H.salen(${js})`);
    this.globalDecls.push(`let ${js} = ${t.k === 'lib' || t.k === 'arr' || t.k === 'struct' || t.k === 'libtype' ? 'null' : this.defaultVal(t)};`);
    const init = this.declInit(t, it, d, e);
    this.initCode(`${this.prefix(node)}${js} = ${init};`);
  }
  // resolve int a[] = {…} / char s[] = "…" sizes
  sizeFromInit(t, init, d) {
    if (t.n !== null || !init) return t;
    if (init.k === 'init') return { ...t, n: init.items.length };
    if (init.k === 'str' && isCharLike(t.of)) return { ...t, n: init.v.length + 1 };
    return t;
  }
  declInit(t, it, d, pre) {
    if (it.args) {
      // constructor arguments: Servo s; LiquidCrystal_I2C lcd(0x27, 16, 2); Motor m(3, 4);
      if (t.k === 'lib') return this.lnew(t, it.args.map(a => this.libArg(this.expr(a), a)));
      if (t.k === 'struct') return this.construct(t, it.args.map(a => this.expr(a)), d);
      if (t.k === 'String' && t.std) return stdStringCtor(this, it.args.map(a => this.expr(a)), d);
      if (t.k === 'String') return this.stringCtor(it.args.map(a => this.expr(a)), d);
      if (t.k === 'vec') return this.vecArgs(t, it.args, d);
      if (it.args.length !== 1) return this.err(d, `expression list treated as compound expression in initializer [-fpermissive]`).c;
      return this.conv(this.expr(it.args[0]), t, it.args[0], 'init');
    }
    if (!it.init) {
      if (t.k === 'struct' && t.def.ctors.length) return this.construct(t, [], d);
      if (t.k === 'arr' && t.of.k === 'struct' && t.of.def.ctors.length) {
        const ctor = this.pickOverload(t.of.def.ctors, [], d, t.of.name, true);
        if (ctor) { this.f.calls.add(ctor.id); ctor.used = true; this.yieldy(d); return `(yield* H.each(${this.newArray(t)}, ${t.n}, ${ctor.js}))`; }
      }
      return this.defaultVal(t);
    }
    return this.initValue(t, it.init, d, pre);
  }
  // value for `T x = init` (init may be a brace list)
  initValue(t, init, node, pre) {
    if (init.k === 'init') {
      if (t.k === 'arr' || t.k === 'struct') return this.aggregate(t, init, node);
      if (t.k === 'lib') return this.lnew(t, init.items.map(a => this.libArg(this.expr(a), a)));
      if (t.k === 'vec') return `[${init.items.map(it => (it.k === 'init' ? this.initValue(t.of, it, it) : this.conv(this.expr(it), t.of, it, isArith(t.of) ? 'brace' : 'init'))).join(', ')}]`;
      if (init.items.length === 0) return this.defaultVal(t);
      if (init.items.length > 1) return this.err(init, `scalar object '${node.name || ''}' requires one element in initializer`).c;
      return this.conv(this.expr(init.items[0]), t, init.items[0], 'brace');
    }
    if (t.k === 'arr') {
      if (init.k === 'str' && isCharLike(t.of)) {
        if (init.v.length + 1 > t.n) {
          if (init.v.length > t.n) {
            const m = `initializer-string for array of chars is too long [-fpermissive]`;
            if (this.T.avr) this.warn(init, m); else this.err(init, m);
          }
        }
        return `H.tstr(${typedCtor(t.of)}, ${t.n}, ${jsStr(init.v.slice(0, t.n))})`;
      }
      return this.err(init, `array must be initialized with a brace-enclosed initializer`).c;
    }
    const e = pre || this.expr(init);
    if (t.k === 'struct' && e.t.k === 'struct' && e.t.name === t.name) return e.temp ? e.c : `${e.c}.$clone()`;
    if (t.k === 'String' && isArith(e.t)) return this.err(init, `conversion from ${q(e.t)} to non-scalar type 'String' requested`).c;
    return this.conv(e, t, init, 'init');
  }
  // brace initializer for arrays and structs (with brace elision like C)
  aggregate(t, init, node) {
    const items = init.items.slice();
    const code = this.aggItems(t, items, init, true);
    if (items.length) this.err(items[0], `too many initializers for ${q(t)}`);
    return code;
  }
  aggItems(t, items, at, braced, inner = false) {
    if (t.k === 'arr') {
      if (t.n === null) t = { ...t, n: items.length };
      const parts = [];
      while (items.length && parts.length < t.n) {
        const it = items[0];
        if (it.k === 'str' && isCharLike(t.of) && braced && parts.length === 0 && items.length === 1) { items.shift(); return this.initValue(t, it, at); }
        if (t.of.k === 'arr' || t.of.k === 'struct') {
          if (it.k === 'init') { items.shift(); parts.push(this.aggItems(t.of, it.items.slice(), it, true, true)); }
          else if (it.k === 'str' && t.of.k === 'arr' && isCharLike(t.of.of)) { items.shift(); parts.push(this.initValue(t.of, it, it)); }
          else if (t.of.k === 'struct' && it.k !== 'init') {
            const e = this.expr(it);
            if (e.t.k === 'struct') { items.shift(); parts.push(this.conv(e, t.of, it, 'init')); }
            else parts.push(this.aggItems(t.of, items, it, false));
          } else parts.push(this.aggItems(t.of, items, it, false, true));
        } else {
          items.shift();
          if (it.k === 'init') parts.push(this.initValue(t.of, it, it));
          else parts.push(this.conv(this.expr(it), t.of, it, t.of.k === 'int' || t.of.k === 'float' ? 'brace' : 'init'));
        }
      }
      const ctor = typedCtor(t.of);
      if (ctor) return `H.ta(${ctor}, ${t.n}, [${parts.join(', ')}])`;
      const code = `H.ja(${t.n}, [${parts.join(', ')}], () => ${t.of.k === 'arr' ? this.newArray(t.of, true) : this.defaultVal(t.of)})`;
      const dims = !inner && this.flatDims(t);
      return dims ? `H.flat(${code}, [${dims.join(', ')}])` : code;
    }
    if (t.k === 'struct') {
      const def = t.def;
      if (def.ctors.length) {
        const args = braced ? items.splice(0) : [items.shift()];
        return this.construct(t, args.map(a => this.expr(a)), at);
      }
      const props = [];
      for (const fld of def.fields.values()) {
        if (!items.length) break;
        const it = items[0];
        if (it.field && it.field !== fld.name) continue;
        if (fld.ty.k === 'arr' || fld.ty.k === 'struct') {
          if (it.k === 'init') { items.shift(); props.push(`${fld.js}: ${this.aggItems(fld.ty, it.items.slice(), it, true)}`); }
          else if (it.k === 'str') { items.shift(); props.push(`${fld.js}: ${this.initValue(fld.ty, it, it)}`); }
          else props.push(`${fld.js}: ${this.aggItems(fld.ty, items, it, false)}`);
        } else {
          items.shift();
          props.push(`${fld.js}: ${it.k === 'init' ? this.initValue(fld.ty, it, it) : this.conv(this.expr(it), fld.ty, it, isArith(fld.ty) ? 'brace' : 'init')}`);
        }
      }
      return `Object.assign(new ${def.js}(), { ${props.join(', ')} })`;
    }
    const it = items.shift();
    return this.conv(this.expr(it), t, it, 'brace');
  }
  localDecl(n) {
    if (n.spec.def) this.defineType(n.spec.def);
    if (!n.items.length) return [];
    const base = this.baseType(n.spec, n.spec);
    const out = [];
    for (const it of n.items) {
      if (it.d.fn) { this.declareFunc({ ...n, d: it.d, body: null }, it.d.name); continue; }
      const lines = [];
      this.localVar(n.spec, it.d, it.init, it.args, n, base, lines);
      out.push(...lines);
    }
    return out;
  }
  localVar(spec, d, init, args, node, base, lines = []) {
    const T = this.T;
    base = base === undefined ? this.baseType(spec, spec) : base;
    let { t, ref } = this.declType(base, d);
    this.stmtCyc = 0;
    let e = null;
    if (!t) {
      if (!init) { this.err(d, `declaration of 'auto ${d.name}' has no initializer`); t = T.int; }
      else { e = this.expr(init); t = autoType(e.t); if (spec.const) t = withConst(t); }
    }
    if (t.k === 'void') { this.err(d, `variable or field '${d.name}' declared void`); t = T.int; }
    if (t.k === 'struct' && t.def.abstract && !ref) { this.abstractErr(d, t, `cannot declare variable '${d.name}' to be of abstract type`); return {}; }
    if (t.k === 'arr') t = this.sizeFromInit(t, init, d);
    if (t.k === 'arr' && t.n === null && !t.vla) { this.err(d, `storage size of '${d.name}' isn't known`); t = arr(t.of, 1); }
    if (ref) {
      if (!init) { this.err(d, `'${d.name}' declared as reference but not initialized`); return {}; }
      const re = e || this.expr(init);
      if (re.t.k !== 'err' && !re.lv && !isObj(re.t) && re.t.k !== 'arr' && !t.cst) this.err(init, `cannot bind non-const lvalue reference of type '${tyStr(t)}&' to an rvalue of type ${q(re.t)}`);
      if (isObj(t) || t.k === 'arr') {
        const js = this.jsName(d.name);
        this.f.decls.push(js);
        this.declare(d.name, { kind: 'var', name: d.name, ty: t, js, line: d.line }, d);
        lines.push(`${this.prefix(node)}${js} = ${re.c};`);
        return { js, ty: t };
      }
      const js = this.jsName(d.name);
      this.f.decls.push(js);
      this.declare(d.name, { kind: 'var', name: d.name, ty: t, js, ref: true, isConst: !!t.cst, line: d.line }, d);
      lines.push(`${this.prefix(node)}${js} = ${re.lv ? this.refOf(re, init) : `H.cell(${this.conv(re, t, init, 'init')})`};`);
      return { js, ty: t };
    }
    if (spec.static) {
      const js = `st$${this.f.name.replace(/\W/g, '_')}$${d.name}$${this.uniq++}`;
      this.globalDecls.push(`let ${js} = ${t.k === 'arr' || t.k === 'struct' || t.k === 'lib' ? 'null' : this.defaultVal(t)};`);
      this.ramBytes += sizeOf(t, T);
      const sym = { kind: 'var', name: d.name, ty: t, js, global: true, isConst: !!t.cst, line: d.line };
      const saved = this.f;
      this.f = this.initCtx;
      const initCode = this.declInit(t, { init, args }, d, null);
      this.f = saved;
      this.initCode(`${js} = ${initCode};`);
      this.declare(d.name, sym, d);
      return sym;
    }
    const js = this.jsName(d.name);
    const sym = { kind: 'var', name: d.name, ty: t, js, isConst: !!t.cst, line: d.line };
    if (sym.isConst && init && (isArith(t) || t.k === 'enum')) {
      e = e || this.expr(init);
      if (e.k !== undefined) {
        sym.k = constConv(e.k, e.t, t.k === 'enum' ? T.int : t, T);
        this.conv(e, t, init, 'init');
        sym.js = this.litCode(sym.k, t);
        this.declare(d.name, sym, d);
        return sym;
      }
    }
    this.f.localBytes = (this.f.localBytes || 0) + (t.k === 'arr' && t.vla ? 16 : sizeOf(t, T));
    const needsInit = init || args || t.k === 'arr' || t.k === 'struct' || t.k === 'lib' || t.k === 'libtype' || t.k === 'String' || t.k === 'vec';
    if (!init && !args && (isArith(t) || t.k === 'enum' || t.k === 'ptr')) this.f.flow?.track(sym);
    this.f.decls.push(`${js} = ${t.k === 'arr' || t.k === 'struct' || t.k === 'lib' || t.k === 'libtype' ? 'null' : this.defaultVal(t)}`);
    const code = needsInit ? this.declInit(t, { init, args }, d, e) : null;
    this.declare(d.name, sym, d);
    if (code !== null) lines.push(`${this.prefix(node)}${js} = ${code};`);
    return sym;
  }

  // ---------- expressions ----------
  // returns E = { c: code, t: type, k?: constant, lv?: lvalue, jb?: JS boolean, lit?: string literal bytes, temp?: fresh object }
  expr(n, isVoid = false) {
    this.nodes++;
    switch (n.k) {
      case 'num': return this.numLit(n);
      case 'chr': {
        const t = n.multi ? this.T.int : this.T.char;
        const k = wrapVal(n.v, t);
        if (n.multi) this.warn(n, `multi-character character constant [-Wmultichar]`);
        return { c: this.litCode(k), t, k };
      }
      case 'str':
        if (!this.inFlash) this.strLits.add(n.v);
        return { c: `$L${this.litName(n.v)}`, t: arr(withConst(this.T.char), n.v.length + 1), lit: n.v, lv: null };
      case 'bool': return { c: String(n.v), t: this.T.bool, k: n.v };
      case 'nullptr': return { c: 'null', t: this.T.nullptr };
      case 'id': return this.ident(n);
      case 'qual': return this.qualified(n);
      case 'this': {
        if (!this.f.self || (this.f.fn?.isStatic && !this.f.lam)) return this.err(n, `invalid use of 'this' in non-member function`);
        const crossed = [];
        for (let k = this.scopes.length - 1; k >= 1; k--) { if (this.scopes[k].self) break; if (this.scopes[k].lam) crossed.push(this.scopes[k].lam); }
        if (crossed.length) this.captureThis(crossed, n);
        return { c: 'self', t: ptr({ k: 'struct', name: this.f.self.name, def: this.f.self }) };
      }
      case 'lambda': return this.lambdaExpr(n);
      case 'un': return this.unary(n, isVoid);
      case 'post': return this.incdec(n, n.op, false, isVoid);
      case 'bin': return this.binary(n);
      case 'asg': return this.assign(n, isVoid);
      case 'cond': return this.ternary(n);
      case 'comma': { const a = this.expr(n.a, true); const b = this.expr(n.b, isVoid); return { ...b, c: `(${a.c}, ${this.val(b)})`, k: undefined, lv: null, jb: false }; }
      case 'call': return this.call(n, isVoid);
      case 'idx': return this.index(n);
      case 'mem': {
        const r = this.member(n);
        if (r.t.k === 'methodset') return this.err(n, `invalid use of member function '${n.name}' (did you forget the '()' ?)`);
        return r;
      }
      case 'cast': return this.cast(n);
      case 'ctor': return this.ctorExpr(n);
      case 'sizeof': return this.sizeofExpr(n);
      case 'init': return this.err(n, `expected primary-expression before '{' token`);
      case 'new': return this.newExpr(n);
      case 'delete': return this.deleteExpr(n);
      case 'tname': return this.undeclared(n, n.name);
      default: return this.err(n, `unsupported expression`);
    }
  }
  numLit(n) {
    const T = this.T;
    if (n.f) {
      const t = n.fs ? T.float : T.double;
      const k = t.bits === 32 ? Math.fround(n.v) : n.v;
      return { c: this.litCode(k, t), t, k };
    }
    const v = n.v;
    const dec = n.base === 10;
    let cands;
    if (n.u) cands = n.l === 0 ? [T.uint, T.ulong, T.ullong] : n.l === 1 ? [T.ulong, T.ullong] : [T.ullong];
    else if (dec) cands = n.l === 0 ? [T.int, T.long, T.llong] : n.l === 1 ? [T.long, T.llong] : [T.llong];
    else cands = n.l === 0 ? [T.int, T.uint, T.long, T.ulong, T.llong, T.ullong] : n.l === 1 ? [T.long, T.ulong, T.llong, T.ullong] : [T.llong, T.ullong];
    const t = cands.find(c => { const [lo, hi] = intRange(c); return v >= BigInt(lo) && v <= BigInt(hi); });
    if (!t) return this.err(n, `integer constant is too large for its type`);
    const k = t.bits === 64 ? v : Number(v);
    return { c: this.litCode(k, t), t, k };
  }
  ident(n) {
    const name = n.name;
    const sym = this.lookup(name, n);
    if (!sym) {
      if (this.libConsts.has(name)) return this.libConst(name, this.libConsts.get(name), n);
      if (/^B[01]{1,8}$/.test(name)) { const k = parseInt(name.slice(1), 2); return { c: String(k), t: this.T.int, k }; }
      if (this.libFns.has(name) || BUILTIN_NAMES.has(name)) return { c: '0', t: { k: 'builtinfn', name } };
      if (name === 'Serial' || /^Serial\d$/.test(name)) return this.err(n, `'${name}' was not declared in this scope${name !== 'Serial' ? `: this board has ${(this.board.serial || []).map(s => s.name).join(', ')}` : ''}`);
      return this.undeclared(n, name);
    }
    return this.symExpr(sym, n);
  }
  libConst(name, v, n) {
    if (typeof v === 'number') {
      const T = this.T;
      if (!Number.isInteger(v)) return { c: this.litCode(v), t: T.double, k: v };
      const t = [T.int, T.uint, T.long, T.ulong].find(c => { const [lo, hi] = intRange(c); return v >= lo && v <= hi; }) || T.double;
      return { c: this.litCode(v), t, k: v };
    }
    if (typeof v === 'string') return this.expr({ k: 'str', v, line: n.line, col: n.col });
    if (typeof v === 'boolean') return { c: v ? '1' : '0', t: this.T.bool, k: v ? 1 : 0 };
    const ref = this.libRef('const', this.libConstLib(name), name);
    return { c: `H.lconst(${ref})`, t: this.T.dyn };
  }
  libConstLib(name) { return this.includes.find(h => this.libs[h]?.constants && name in this.libs[h].constants); }
  symExpr(sym, n) {
    switch (sym.kind) {
      case 'var': {
        if (sym.needsDef && !this.staticUse.has(sym)) this.staticUse.set(sym, n);
        if (sym.k !== undefined) return { c: sym.js, t: sym.ty, k: sym.k, sym };
        if (sym.ty.k === 'arr') return { c: sym.js, t: sym.ty, sym, lv: { kind: 'var', js: sym.js } };
        if (sym.ref) return { c: `${sym.js}.get()`, t: sym.ty, sym, lv: { kind: 'ref', js: sym.js } };
        return { c: sym.js, t: sym.ty, sym, lv: { kind: 'var', js: sym.js }, rd: sym.flow && this.f.flow?.read(sym, n) };
      }
      // a vector has no one-past-the-end slot, so its element is written (and referenced) through H.vset / H.vget
      case 'alias': return { c: `${sym.base}[${sym.idx}]`, t: sym.ty, sym, lv: sym.vec !== null && sym.ty.k !== 'struct' ? { kind: 'vidx', v: sym.base, idx: sym.idx, id: sym.vec, checked: false } : { kind: 'idx', base: sym.base, idx: sym.idx } };
      case 'field': {
        if (this.f.fn?.isStatic && !this.f.lam) return this.err(n, `invalid use of member '${sym.def.name}::${sym.name}' in static member function`);
        if (!this.canAccess(sym.field.access, sym.field.owner)) return this.err(n, `'${tyStr(sym.ty)} ${sym.field.owner.name}::${sym.name}' is ${sym.field.access} within this context`);
        const c = `self.${sym.field.js}`;
        if (sym.ty.k === 'arr') return { c, t: sym.ty, lv: { kind: 'field', obj: 'self', name: sym.field.js } };
        return { c, t: sym.ty, lv: { kind: 'field', obj: 'self', name: sym.field.js } };
      }
      case 'func': return { c: sym.fns[0]?.js || '0', t: { k: 'fnset', sym }, fnset: sym };
      case 'method': return { c: '0', t: { k: 'methodset', sym }, method: { obj: 'self', def: sym.def, name: sym.name } };
      default: return this.err(n, `'${sym.name}' cannot be used here`);
    }
  }
  qualified(n) {
    const scope = n.scope, name = n.name;
    const ty = this.typesMap.get(scope);
    if (ty?.k === 'enum') {
      const s = ty.items.get(name);
      if (!s) return this.err(n, `'${name}' is not a member of '${scope}'`);
      return { c: s.js, t: ty, k: s.k };
    }
    if (ty?.k === 'struct') {
      const s = this.findStatic(ty.def, name);
      if (s) return this.symExpr(s, n);
      const fm = this.findMethods(ty.def, name);
      if (fm) return { c: '0', t: { k: 'methodset', sym: { def: fm.def, name, fns: fm.fns } }, method: { obj: null, def: fm.def, name, static: true } };
      return this.err(n, `'${name}' is not a member of '${scope}'`);
    }
    const lc = this.findLibClass(scope);
    if (lc) {
      const st = lc.spec.statics || {};
      if (!(name in st)) return this.err(n, `'${name}' is not a member of '${scope}'`);
      const v = st[name];
      if (typeof v === 'function' || typeof v?.fn === 'function') return { c: '0', t: { k: 'libstatic' }, libstatic: { idx: this.libRef('cls', lc.lib, scope), name, ret: this.libTypeOf(v.ret) } };
      if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return this.libConst(`${scope}::${name}`, v, n);
      return { c: `H.lstatic(${this.libRef('cls', lc.lib, scope)}, ${JSON.stringify(name)})`, t: this.libClassType(scope) || this.T.dyn };
    }
    if (scope === 'std::string' && name === 'npos') { const T = this.T; const k = Number(intRange(T.typedefs.size_t)[1]); return { c: String(k), t: T.typedefs.size_t, k }; }
    if (scope === 'std') return this.ident({ ...n, k: 'id', name });
    return this.err(n, `'${scope}' has not been declared`);
  }

  // ---------- lvalues ----------
  lvGet(lv) {
    switch (lv.kind) {
      case 'var': return lv.js;
      case 'ref': return `${lv.js}.get()`;
      case 'idx': return `${lv.base}[${lv.idx}]`;
      case 'pidx': return lv.k === '0' ? `${lv.p}.get()` : `${lv.p}.g(${lv.k})`;
      case 'field': return `${lv.obj}.${lv.name}`;
      case 'sidx': return `H.sat(${this.lvGet(lv.s)}, ${lv.idx})`;
      case 'lidx': return this.libRet(`H.lrd(${lv.obj}, ${lv.idx})`, lv.et).c;
      case 'vidx': return lv.checked ? `H.vat(${lv.v}, ${lv.idx})` : `H.vget(${lv.v}, ${lv.idx}, ${lv.id})`;
    }
  }
  lvSet(lv, v) {
    switch (lv.kind) {
      case 'var': return `(${lv.js} = ${v})`;
      case 'ref': return `${lv.js}.set(${v})`;
      case 'idx': return `(${lv.base}[${lv.idx}] = ${v})`;
      case 'pidx': return lv.k === '0' ? `${lv.p}.set(${v})` : `${lv.p}.s(${lv.k}, ${v})`;
      case 'field': return `(${lv.obj}.${lv.name} = ${v})`;
      case 'sidx': { const s = this.lvGet(lv.s); return this.lvSet(lv.s, `H.sset(${s}, ${lv.idx}, ${v})`); }
      case 'lidx': return `H.lwr(${lv.obj}, ${lv.idx}, ${v})`;
      case 'vidx': return `H.vset(${lv.v}, ${lv.idx}, ${v}, ${lv.checked ? -1 : lv.id})`;
    }
  }
  // make the parts of an lvalue safe to evaluate twice (compound assignment, ++)
  lvStable(lv, pre) {
    const fix = c => { if (JS_SAFE.test(c)) return c; const t = this.temp(); pre.push(`${t} = ${c}`); return t; };
    switch (lv.kind) {
      case 'idx': return { ...lv, base: fix(lv.base), idx: fix(lv.idx) };
      case 'pidx': return { ...lv, p: fix(lv.p), k: fix(lv.k) };
      case 'field': return { ...lv, obj: fix(lv.obj) };
      case 'sidx': return { ...lv, s: this.lvStable(lv.s, pre), idx: fix(lv.idx) };
      case 'lidx': return { ...lv, obj: fix(lv.obj), idx: fix(lv.idx) };
      case 'vidx': return { ...lv, v: fix(lv.v), idx: fix(lv.idx) };
      default: return lv;
    }
  }
  // a Ref/Ptr pointing at an lvalue (for &x, reference parameters and library out-parameters)
  refOf(e, node) {
    const lv = e.lv;
    if (!lv) return this.err(node, `lvalue required as unary '&' operand`).c;
    const t = e.t;
    switch (lv.kind) {
      case 'var': {
        // &x or a reference argument: from here on the variable may hold a value
        if (e.sym?.flow) { this.f.flow?.cancel(e.rd); this.f.flow?.write(e.sym); }
        if (e.sym?.global) {
          const r = `${lv.js}$ref`;
          if (!this.globalDecls.includes(`let ${r} = null;`)) this.globalDecls.push(`let ${r} = null;`);
          return `(${r} || (${r} = new H.Ref(() => ${lv.js}, v => (${lv.js} = ${this.setConv('v', t)}))))`;
        }
        const r = `${lv.js}$ref`;
        if (!this.f.refs.has(r)) { this.f.refs.add(r); this.f.decls.push(`${r} = null`); }
        return `(${r} || (${r} = new H.Ref(() => ${lv.js}, v => (${lv.js} = ${this.setConv('v', t)}))))`;
      }
      case 'ref': return lv.js;
      case 'idx': return `new H.Ptr(${lv.base}, ${lv.idx})`;
      case 'pidx': return lv.k === '0' ? lv.p : `H.padd(${lv.p}, ${lv.k})`;
      case 'field': {
        const pre = [];
        const s = this.lvStable(lv, pre);
        const mk = `new H.Ref(() => ${s.obj}.${s.name}, v => (${s.obj}.${s.name} = ${this.setConv('v', t)}))`;
        return pre.length ? `(${pre.join(', ')}, ${mk})` : mk;
      }
      case 'sidx': return this.err(node, `taking the address of a String character is not supported in this simulator`).c;
      case 'vidx':
      case 'lidx': {
        const pre = [];
        const s = this.lvStable(lv, pre);
        const mk = `new H.Ref(() => ${this.lvGet(s)}, v => ${this.lvSet(s, this.setConv('v', t))})`;
        return pre.length ? `(${pre.join(', ')}, ${mk})` : mk;
      }
    }
  }
  // conversion applied when a library or a pointer writes a raw JS value into a typed variable
  setConv(v, t) {
    if (t.k === 'int' && t.bits === 64) return `H.big(${v}, ${t.signed})`;
    if (t.k === 'int' || t.k === 'enum') return numConv(`H.num(${v})`, this.T.double, t.k === 'enum' ? this.T.int : t);
    if (t.k === 'float') return t.bits === 32 ? `Math.fround(${v})` : `+${v}`;
    if (t.k === 'String') return `String(${v})`;
    return v;
  }

  unary(n, isVoid) {
    const T = this.T;
    if (n.op === '++' || n.op === '--') return this.incdec(n, n.op, true, isVoid);
    if (n.op === '&') {
      const a = this.expr(n.a);
      if (a.t.k === 'err') return a;
      if (a.t.k === 'fnset') { const f = a.fnset.fns[0]; this.f.calls.add(f.id); return { c: f.js, t: ptr(fnType(f)), fnref: f }; }
      if (isObj(a.t)) return { c: a.c, t: ptr(a.t) };
      if (a.t.k === 'serial') return { c: a.c, t: ptr(a.t) };
      if (a.t.k === 'arr') return { c: `new H.Ptr(${a.c}, 0)`, t: ptr(a.t.of), arrPtr: true };
      if (!a.lv) return this.err(n, `lvalue required as unary '&' operand`);
      if (a.lv.kind === 'var' && a.sym) a.sym.addrTaken = true;
      return { c: this.refOf(a, n), t: ptr(a.t) };
    }
    const a = this.expr(n.a);
    if (a.t.k === 'err') return a;
    if (n.op === '*') {
      const t = a.t;
      if (t.k === 'iter') return elementRef(t.vec, t.of, a.c, this.arrId(t.vec), false);
      if (t.k === 'arr') return this.index({ ...n, k: 'idx', a: n.a, i: { k: 'num', v: 0n, base: 10, l: 0, line: n.line, col: n.col } });
      if (t.k === 'fnset' || (t.k === 'ptr' && t.to.k === 'fn')) return a;
      if (t.k !== 'ptr') return this.err(n, `invalid type argument of unary '*' (have ${q(t)})`);
      if (t.to.k === 'void') return this.err(n, `'void*' is not a pointer-to-object type`);
      this.cost(this.cyc.idx);
      if (isObj(t.to)) return { c: t.to.k === 'struct' ? `H.d(${a.c})` : a.c, t: t.to, lv: t.to.k === 'struct' ? { kind: 'var', js: `H.d(${a.c})` } : null };
      if (t.to.k === 'arr') return { c: `H.rowOf(${a.c})`, t: t.to };
      const p = JS_SAFE.test(a.c) ? a.c : (() => { const tmp = this.temp(); return `(${tmp} = ${a.c}, ${tmp})`; })();
      return { c: `${p}.get()`, t: t.to, lv: { kind: 'pidx', p: a.c, k: '0' } };
    }
    if (n.op === '!') {
      if (a.k !== undefined) return { c: (typeof a.k === 'bigint' ? a.k === 0n : !a.k) ? '1' : '0', t: T.bool, k: (typeof a.k === 'bigint' ? a.k === 0n : !a.k) ? 1 : 0 };
      if (a.t.k === 'struct' || a.t.k === 'String') return this.err(n, `no match for 'operator!' (operand type is ${q(a.t)})`);
      return { c: `!${this.cond(a, n)}`, t: T.bool, jb: true };
    }
    if (!isArith(a.t) && a.t.k !== 'enum') return this.err(n, `wrong type argument to unary ${n.op === '~' ? 'complement' : n.op === '-' ? 'minus' : 'plus'}`);
    if (a.t.k === 'enum' && a.t.scoped) return this.err(n, `no match for 'operator${n.op}' (operand type is ${q(a.t)})`);
    const t = a.t.k === 'float' ? a.t : promote(a.t, T);
    const v = this.conv(a, t, n.a, 'cast');
    let code;
    this.cost(this.opCost(t, 'op'));
    if (n.op === '+') code = v;
    else if (n.op === '-') code = t.k === 'float' ? `(-${v})` : wrapCode(`-${v}`, t);
    else {
      if (t.k === 'float') return this.err(n, `wrong type argument to bit-complement`);
      code = t.bits === 64 ? wrapCode(`~${v}`, t) : wrapCode(`~${v}`, t);
    }
    return this.fold({ c: code, t }, a.k !== undefined);
  }
  // evaluate constant code at compile time (keeps folding identical to runtime semantics)
  fold(e, isConst, node) {
    if (!isConst) return e;
    try {
      const k = new Function('H', `"use strict"; return (${e.c});`)(FOLD_H);
      if (typeof k === 'number' || typeof k === 'bigint') return { ...e, c: this.litCode(k, e.t), k };
    } catch (err) {
      if (err?.message === 'div0' && node) this.warn(node, `division by zero [-Wdiv-by-zero]`);
    }
    return e;
  }
  opCost(t, kind) {
    const c = this.cyc;
    const w = t.k === 'int' ? (t.bits <= 8 ? 0 : t.bits <= 16 ? 1 : t.bits <= 32 ? 2 : 3) : 2;
    if (t.k === 'float') {
      const dbl = t.bits === 64;
      if (kind === 'mul') return dbl ? c.dmul ?? c.fmul : c.fmul;
      if (kind === 'div') return dbl ? c.ddiv ?? c.fdiv : c.fdiv;
      return dbl ? c.dadd ?? c.fadd : c.fadd;
    }
    return (kind === 'mul' ? c.mul : kind === 'div' ? c.div : c.op)[w];
  }
  incdec(n, op, prefix, isVoid) {
    const a = this.expr(n.a);
    if (a.t.k === 'err') return a;
    if (!a.lv && !a.sym?.isConst) return this.err(n, `lvalue required as ${op === '++' ? 'increment' : 'decrement'} operand`);
    if (a.sym?.isConst || a.t.cst) return this.err(n, `${op === '++' ? 'increment' : 'decrement'} of read-only variable '${a.sym?.name || exprText(n.a)}'`);
    this.noteWrite(a);
    if (a.sym?.flow) this.f.flow?.write(a.sym);
    const pre = [];
    const lv = this.lvStable(a.lv, pre);
    const t = a.t;
    const sgn = op[0];
    let mk;
    if (t.k === 'ptr') mk = v => `H.padd(${v}, ${sgn}1)`;
    else if (t.k === 'iter') mk = v => `(${v} ${sgn} 1)`;
    else if (t.k === 'float') mk = v => (t.bits === 32 ? `Math.fround(${v} ${sgn} 1)` : `(${v} ${sgn} 1)`);
    else if (t.k === 'int' && t.bits === 64) mk = v => wrapCode(`${v} ${sgn} 1n`, t);
    else if (t.k === 'int' && t.bool) {
      if (op === '--') return this.err(n, `use of an operand of type 'bool' in 'operator--' is forbidden`);
      mk = () => '1';
    } else if (t.k === 'int') mk = v => wrapCode(`${v} ${sgn} 1`, t);
    else if (t.k === 'dyn') mk = v => `(H.num(${v}) ${sgn} 1)`;
    else if (t.k === 'enum') return this.err(n, `no 'operator${op}(int)' declared for postfix '${op}' on ${q(t)}`);
    else return this.err(n, `no match for 'operator${op}' (operand type is ${q(t)})`);
    this.cost(this.opCost(t, 'op') + 2);
    if (prefix || isVoid) {
      const set = this.lvSet(lv, mk(this.lvGet(lv)));
      return { c: pre.length ? `(${pre.join(', ')}, ${set})` : set, t };
    }
    const tmp = this.temp();
    return { c: `(${[...pre, `${tmp} = ${this.lvGet(lv)}`, this.lvSet(lv, mk(tmp)), tmp].join(', ')})`, t };
  }
  noteWrite(a) {
    if (a.sym?.global) this.f.writes.add(a.sym);
  }

  binary(n) {
    const T = this.T;
    const op = n.op;
    if (op === '&&' || op === '||') {
      const fl = this.f.flow;
      const a = this.expr(n.a);
      if (fl) fl.cd++;
      const b = this.expr(n.b);
      if (fl) fl.cd--;
      if (a.k !== undefined && b.k !== undefined) {
        const av = typeof a.k === 'bigint' ? a.k !== 0n : a.k !== 0, bv = typeof b.k === 'bigint' ? b.k !== 0n : b.k !== 0;
        const k = (op === '&&' ? av && bv : av || bv) ? 1 : 0;
        return { c: String(k), t: T.bool, k };
      }
      this.cost(this.cyc.op[0] * 2);
      return { c: `(${this.cond(a, n.a)} ${op} ${this.cond(b, n.b)})`, t: T.bool, jb: true };
    }
    let a = this.expr(n.a), b = this.expr(n.b);
    if (a.t.k === 'err' || b.t.k === 'err') return { c: '0', t: T.err };
    if (op === '|' && this.libHas(a.t, 'operator|')) {
      // doc["x"] | 10: the value, or the fallback when it is missing or of another type (the result has its type)
      const rt = b.lit !== undefined ? ptr(withConst(T.char)) : noConst(decayType(b.t));
      this.yieldy(n);
      return this.libRet(`(yield* H.lc(${a.c}, "operator|", [${this.libArg(b, n.b)}], ${this.argTypes([b])}))`, rt);
    }
    if (['==', '!=', '<', '>', '<=', '>='].includes(op) && (this.libHas(a.t, 'as') !== this.libHas(b.t, 'as'))) {
      // doc["cmd"] == "on", doc["n"] > 3: compare as the other side's type
      const lhs = this.libHas(a.t, 'as');
      const other = lhs ? b : a;
      const to = other.lit !== undefined || isCStr(other.t) ? T.String : noConst(other.t);
      if (lhs) a = this.libAs(a, to, n.a); else b = this.libAs(b, to, n.b);
    }
    const at = a.t, bt = b.t;
    // vector iterators: it + n, it - n, it - it, comparisons
    if (at.k === 'iter' || bt.k === 'iter') {
      if (at.k === 'iter' && bt.k === 'iter') {
        if (op === '-') return { c: `(${a.c} - ${b.c})`, t: T.int };
        if (['==', '!=', '<', '>', '<=', '>='].includes(op)) return { c: `(${a.c} ${op === '==' ? '===' : op === '!=' ? '!==' : op} ${b.c})`, t: T.bool, jb: true };
      } else if ((op === '+' || op === '-') && at.k === 'iter' && isIntegral(bt)) return { c: `(${a.c} ${op} ${this.conv(b, T.int, n.b, 'cast')})`, t: at };
      else if (op === '+' && bt.k === 'iter' && isIntegral(at)) return { c: `(${this.conv(a, T.int, n.a, 'cast')} + ${b.c})`, t: bt };
      return this.err(n, `no match for 'operator${op}' (operand types are ${q(at)} and ${q(bt)})`);
    }
    // String concatenation and comparison
    if (at.k === 'String' || bt.k === 'String') return this.stringBinary(n, a, b);
    if (a.lit !== undefined && b.lit !== undefined && op === '+')
      return this.err(n, `invalid operands of types ${q(at)} and ${q(bt)} to binary 'operator+' (to join texts use String("…") + "…")`);
    // pointers
    if (at.k === 'ptr' || at.k === 'arr' || bt.k === 'ptr' || bt.k === 'arr' || at.k === 'nullptr' || bt.k === 'nullptr') return this.ptrBinary(n, a, b);
    if (at.k === 'enum' && at.scoped || bt.k === 'enum' && bt.scoped) {
      if ((op === '==' || op === '!=' || op === '<' || op === '>' || op === '<=' || op === '>=') && at.k === 'enum' && bt.k === 'enum' && at.name === bt.name)
        return this.fold({ c: `(${this.val(a)} ${op === '==' ? '===' : op === '!=' ? '!==' : op} ${this.val(b)})`, t: T.bool, jb: true }, false);
      return this.err(n, `no match for 'operator${op}' (operand types are ${q(at)} and ${q(bt)})`);
    }
    if (!(isArith(at) || at.k === 'enum') || !(isArith(bt) || bt.k === 'enum')) {
      if (at.k === 'void' || bt.k === 'void') return this.err(n, `invalid use of void expression`);
      return this.err(n, `no match for 'operator${op}' (operand types are ${q(at)} and ${q(bt)})`);
    }
    const isCmp = ['==', '!=', '<', '>', '<=', '>='].includes(op);
    const isShift = op === '<<' || op === '>>';
    const ct = isShift ? promote(at, T) : arith(at, bt, T);
    if ((op === '%' || op === '&' || op === '|' || op === '^' || isShift) && ct.k === 'float')
      return this.err(n, `invalid operands of types ${q(at)} and ${q(bt)} to binary 'operator${op}'${op === '%' ? " (use fmod() for floats)" : ''}`);
    const isConst = a.k !== undefined && b.k !== undefined;
    const av = this.conv(a, ct, n.a, 'cast');
    let bv = isShift ? (bt.bits === 64 ? `Number(${this.val(b)})` : this.val(b)) : this.conv(b, ct, n.b, 'cast');
    if (isShift && ct.bits === 64) bv = `BigInt(${isBig(bt) ? `Number(${this.val(b)})` : this.val(b)})`;
    if (isCmp) {
      this.cost(this.opCost(ct, 'op'));
      const jsop = op === '==' ? '===' : op === '!=' ? '!==' : op;
      const e = { c: `(${av} ${jsop} ${bv})`, t: T.bool, jb: true };
      if (isConst) { const r = this.fold({ c: `((${av} ${jsop} ${bv}) ? 1 : 0)`, t: T.bool }, true); return r; }
      return e;
    }
    let code;
    const big = ct.k === 'int' && ct.bits === 64;
    const kind = op === '*' ? 'mul' : op === '/' || op === '%' ? 'div' : 'op';
    this.cost(this.opCost(ct, kind));
    if (ct.k === 'float') {
      code = `(${av} ${op} ${bv})`;
      if (ct.bits === 32) code = `Math.fround${code}`;
    } else if (big) {
      if (op === '/') code = wrapCode(`H.ldiv(${av}, ${bv})`, ct);
      else if (op === '%') code = wrapCode(`H.lmod(${av}, ${bv})`, ct);
      else if (op === '>>') code = wrapCode(`${av} >> ${bv}`, ct);
      else code = wrapCode(`${av} ${op} ${bv}`, ct);
    } else {
      switch (op) {
        case '*': code = ct.bits === 32 ? (ct.signed ? `Math.imul(${av}, ${bv})` : `(Math.imul(${av}, ${bv}) >>> 0)`) : wrapCode(`${av} * ${bv}`, ct); break;
        case '/':
          code = b.k !== undefined && b.k !== 0 ? wrapCode(`${av} / ${bv}`, ct) : wrapCode(`H.idiv(${av}, ${bv})`, ct); break;
        case '%': code = b.k !== undefined && b.k !== 0 ? wrapCode(`${av} % ${bv}`, ct) : wrapCode(`H.imod(${av}, ${bv})`, ct); break;
        case '>>': case '<<': {
          // JS (like Xtensa and RISC-V) uses only the low 5 bits of a run-time shift count; AVR (a shift loop) and the
          // RP2040's ARM core give 0 (or the sign) for counts of 32 and more
          let cnt = bv;
          const wide = b.k === undefined && (T.avr || this.board.core === 'rp2040');
          if (wide && !JS_SAFE.test(cnt)) { const tmp = this.temp(); cnt = tmp; bv = `(${tmp} = ${bv})`; }
          if (op === '<<') code = wrapCode(wide ? `(${bv} > 31 ? 0 : ${av} << ${cnt})` : `${av} << ${bv}`, ct);
          else if (ct.signed) code = wide ? `(${av} >> (${bv} > 31 ? 31 : ${cnt}))` : `(${av} >> ${bv})`;
          else {
            const sh = ct.bits === 32 ? '>>>' : '>>';
            code = wide ? `(${bv} > 31 ? 0 : ${av} ${sh} ${cnt})` : `(${av} ${sh} ${bv})`;
          }
          break;
        }
        case '&': case '|': case '^': code = ct.bits === 32 && !ct.signed ? `((${av} ${op} ${bv}) >>> 0)` : `(${av} ${op} ${bv})`; break;
        default: code = wrapCode(`${av} ${op} ${bv}`, ct);
      }
    }
    if (isShift && b.k !== undefined && ct.k === 'int') {
      // GCC's default shift warnings (1 << 20 on an Uno is 0: write 1UL << 20)
      const cnt = Number(b.k), dir = op === '<<' ? 'left' : 'right';
      if (cnt < 0) this.warn(n, `${dir} shift count is negative [-Wshift-count-negative]`);
      else if (cnt >= ct.bits) this.warn(n, `${dir} shift count >= width of type [-Wshift-count-overflow]${op === '<<' && T.avr && ct.bits < 32 ? `: on this board int has ${ct.bits} bits, write ${exprText(n.a)}UL << ${exprText(n.b)}` : ''}`);
      else if (op === '<<' && a.k !== undefined && ct.signed) {
        const A = BigInt(constConv(a.k, at, T.llong, T));
        const len = A > 0n ? (A << BigInt(cnt)).toString(2).length : 0;
        if (len > ct.bits) this.warn(n, `result of '(${exprText(n.a)} << ${exprText(n.b)})' requires ${len + 1} bits to represent, but ${q(ct)} only has ${ct.bits} bits [-Wshift-overflow=]`);
      }
    }
    const e = this.fold({ c: code, t: ct }, isConst, n);
    if (isConst && e.k !== undefined && ct.k === 'int' && ct.signed && ['+', '-', '*', '<<'].includes(op) && n.b.k !== 'str') {
      // exact maths to spot overflow (GCC -Woverflow)
      const A = BigInt(constConv(a.k, at, T.llong, T)), B = BigInt(constConv(b.k, bt, T.llong, T));
      const exact = op === '+' ? A + B : op === '-' ? A - B : op === '*' ? A * B : (B >= 0n && B < 64n ? A << B : A);
      if (exact !== BigInt(e.k) && op !== '<<') this.warn(n, `integer overflow in expression of type ${q(ct)} results in '${e.k}' [-Woverflow]`);
    }
    return e;
  }
  stringBinary(n, a, b) {
    const T = this.T, op = n.op;
    if ((a.t.k === 'String' && a.t.std) || (b.t.k === 'String' && b.t.std)) return this.stdStringBinary(n, a, b);
    if (op === '+') {
      if (T.avr) this.used.add('String');
      this.cost(200);
      return { c: `H.scat(${this.strOf(a, n.a)}, ${this.strOf(b, n.b)})`, t: T.String, temp: true };
    }
    if (['==', '!=', '<', '>', '<=', '>='].includes(op)) {
      const other = a.t.k === 'String' ? b : a;
      if (other.t.k !== 'String' && !isCStr(other.t) && other.lit === undefined && other.t.k !== 'dyn')
        return this.err(n, `no match for 'operator${op}' (operand types are ${q(a.t)} and ${q(b.t)})`);
      const sa = a.t.k === 'String' ? a.c : this.strOf(a, n.a), sb = b.t.k === 'String' ? b.c : this.strOf(b, n.b);
      const jsop = op === '==' ? '===' : op === '!=' ? '!==' : op;
      return { c: `(${sa} ${jsop} ${sb})`, t: T.bool, jb: true };
    }
    return this.err(n, `no match for 'operator${op}' (operand types are ${q(a.t)} and ${q(b.t)})`);
  }
  // std::string + / == / <: only with std::string, text in quotes, char* and single chars (no numbers, no String)
  stdStringBinary(n, a, b) {
    const T = this.T, op = n.op;
    const ok = (e, allowChar) => (e.t.k === 'String' && e.t.std) || isCStr(e.t) || e.lit !== undefined || (allowChar && e.t.k === 'int' && e.t.char) || e.t.k === 'dyn';
    const txt = e => (e.t.k === 'String' ? e.c : this.strOf(e, n));
    if (!ok(a, op === '+') || !ok(b, op === '+')) {
      const other = ok(a, true) ? b : a;
      return this.err(n, `no match for 'operator${op}' (operand types are ${q(a.t)} and ${q(b.t)})${other.t.k === 'String' ? ' (an Arduino String is not a std::string: use .c_str())' : isArith(other.t) ? ' (use std::to_string(x) to turn a number into text)' : ''}`);
    }
    if (op === '+') { this.cost(60); return { c: `H.scat(${txt(a)}, ${txt(b)})`, t: T.stdstring, temp: true }; }
    if (['==', '!=', '<', '>', '<=', '>='].includes(op)) {
      const jsop = op === '==' ? '===' : op === '!=' ? '!==' : op;
      return { c: `(${txt(a)} ${jsop} ${txt(b)})`, t: T.bool, jb: true };
    }
    return this.err(n, `no match for 'operator${op}' (operand types are ${q(a.t)} and ${q(b.t)})`);
  }
  ptrBinary(n, a, b) {
    const T = this.T, op = n.op;
    const isP = t => t.k === 'ptr' || t.k === 'arr' || t.k === 'nullptr';
    if (['==', '!=', '<', '>', '<=', '>='].includes(op)) {
      const pa = isP(a.t) ? this.decay(a) : a.k === 0 ? 'null' : null;
      const pb = isP(b.t) ? this.decay(b) : b.k === 0 ? 'null' : null;
      if (pa === null || pb === null) return this.err(n, `ISO C++ forbids comparison between pointer and integer [-fpermissive]`);
      if (op === '==' || op === '!=') return { c: `(${op === '!=' ? '!' : ''}H.peq(${pa}, ${pb}))`, t: T.bool, jb: true };
      return { c: `(H.pdiff(${pa}, ${pb}) ${op} 0)`, t: T.bool, jb: true };
    }
    if (op === '+' || op === '-') {
      if (isP(a.t) && isInt(b.t)) {
        if (a.lit !== undefined) this.warn(n, `adding a number to a text in quotes moves the pointer instead of joining the text: use String("${a.lit.slice(0, 12)}") ${op} …`);
        const pt = a.t.k === 'arr' ? ptr(a.t.of) : a.t;
        return { c: `H.padd(${this.decay(a)}, ${op === '-' ? '-' : ''}${this.conv(b, T.long, n.b, 'cast')})`, t: pt };
      }
      if (op === '+' && isInt(a.t) && isP(b.t)) return { c: `H.padd(${this.decay(b)}, ${this.conv(a, T.long, n.a, 'cast')})`, t: b.t.k === 'arr' ? ptr(b.t.of) : b.t };
      if (op === '-' && isP(a.t) && isP(b.t)) return { c: `H.pdiff(${this.decay(a)}, ${this.decay(b)})`, t: T.int };
    }
    return this.err(n, `invalid operands of types ${q(a.t)} and ${q(b.t)} to binary 'operator${op}'`);
  }
  assign(n, isVoid) {
    const T = this.T;
    const a = this.expr(n.a);
    const fl = a.sym?.flow && this.f.flow;
    if (fl && n.op === '=') fl.cancel(a.rd);
    try { return this.assign1(n, a, T); } finally { if (fl) fl.write(a.sym); }
  }
  assign1(n, a, T) {
    if (a.t.k === 'err') { if (n.b.k !== 'init') this.expr(n.b); return a; }
    if (a.lv?.kind === 'lset') {
      if (n.op !== '=') return this.err(n, `no match for 'operator${n.op}' (operand types are ${q(a.t)} and the value): read the value with .as<…>(), change it, then assign it`);
      const b = this.expr(n.b);
      if (b.t.k === 'err') return b;
      this.yieldy(n);
      return { c: `(yield* H.lc(${a.lv.obj}, "set", [${this.libArg(b, n.b)}], ${this.argTypes([b])}))`, t: a.t };
    }
    if (a.sym?.isConst || (a.lv && a.t.cst && a.t.k !== 'ptr')) return this.err(n, a.sym ? `assignment of read-only variable '${a.sym.name}'` : `assignment of read-only location '${exprText(n.a)}'`);
    if (!a.lv) {
      if (a.t.k === 'arr') return this.err(n, `invalid array assignment`);
      return this.err(n, `lvalue required as left operand of assignment`);
    }
    if (a.t.k === 'arr') return this.err(n, `invalid array assignment`);
    this.noteWrite(a);
    const t = a.t;
    if (n.op === '=') {
      this.cost(this.cyc.op[t.k === 'int' ? Math.min(3, t.bits / 16 | 0) : 2] + 2);
      if (t.k === 'struct') {
        const v = n.b.k === 'init' ? this.initValue(t, n.b, n) : this.conv(this.expr(n.b), t, n.b, 'assign');
        return { c: `${this.lvGet(a.lv)}.$set(${v})`, t };
      }
      const v = n.b.k === 'init' ? this.initValue(t, n.b, n) : this.conv(this.expr(n.b), t, n.b, 'assign');
      return { c: this.lvSet(a.lv, v), t };
    }
    const bop = n.op.slice(0, -1);
    const b = this.expr(n.b);
    if (b.t.k === 'err') return b;
    const pre = [];
    const lv = this.lvStable(a.lv, pre);
    const cur = { c: this.lvGet(lv), t, lv };
    let nv;
    if (t.k === 'String' && t.std) {
      const r = bop === '+' ? this.stdStringBinary({ ...n, op: '+' }, cur, b) : this.err(n, `no match for 'operator${n.op}' (operand types are 'std::string' and ${q(b.t)})`);
      if (r.t.k === 'err') return r;
      nv = r.c;
    } else if (t.k === 'String') {
      if (bop !== '+') return this.err(n, `no match for 'operator${n.op}' (operand types are 'String' and ${q(b.t)})`);
      if (b.t.k === 'int' && !b.t.char && T.avr) this.used.add('String');
      this.cost(200);
      nv = `H.scat(${cur.c}, ${this.strOf(b, n.b)})`;
    } else if (t.k === 'ptr') {
      if (!isInt(b.t) || (bop !== '+' && bop !== '-')) return this.err(n, `invalid operands to binary 'operator${bop}'`);
      nv = `H.padd(${cur.c}, ${bop === '-' ? '-' : ''}${this.conv(b, T.long, n.b, 'cast')})`;
    } else {
      const fake = { k: 'bin', op: bop, a: { k: '$e', e: cur }, b: { k: '$e', e: b }, line: n.line, col: n.col };
      const r = this.binaryPre(fake);
      if (r.t.k === 'err') return r;
      nv = this.conv(r, t, n, 'cast');
    }
    const set = this.lvSet(lv, nv);
    return { c: pre.length ? `(${pre.join(', ')}, ${set})` : set, t };
  }
  // binary() on already-evaluated operands (compound assignment)
  binaryPre(n) {
    const saved = this.expr;
    this.expr = (node, v) => (node.k === '$e' ? node.e : saved.call(this, node, v));
    try { return this.binary(n); } finally { this.expr = saved; }
  }
  ternary(n) {
    const T = this.T;
    const c = this.expr(n.c);
    const fl = this.f.flow;
    if (fl) fl.cd++;
    const a = this.expr(n.a), b = this.expr(n.b);
    if (fl) fl.cd--;
    let t;
    if (a.t.k === 'err' || b.t.k === 'err') return { c: '0', t: T.err };
    if (a.t.k === 'String' || b.t.k === 'String') t = T.String;
    // same type on both sides keeps it (c ? ' ' : '\n' is a char); otherwise the usual arithmetic conversions
    else if (sameType(noConst(a.t), noConst(b.t)) && (isArith(a.t) || a.t.k === 'enum')) t = noConst(a.t);
    else if ((isArith(a.t) || a.t.k === 'enum') && (isArith(b.t) || b.t.k === 'enum')) t = arith(a.t, b.t, T);
    else if (a.t.k === 'ptr' || a.t.k === 'arr') t = a.t.k === 'arr' ? ptr(a.t.of) : a.t;
    else if (b.t.k === 'ptr' || b.t.k === 'arr') t = b.t.k === 'arr' ? ptr(b.t.of) : b.t;
    else if (sameType(a.t, b.t)) t = a.t;
    else if (a.t.k === 'void' && b.t.k === 'void') t = T.void;
    else return this.err(n, `operands to ?: have different types ${q(a.t)} and ${q(b.t)}`);
    const av = t.k === 'void' ? a.c : this.conv(a, t, n.a, 'cast'), bv = t.k === 'void' ? b.c : this.conv(b, t, n.b, 'cast');
    if (c.k !== undefined && (isArith(t) || t.k === 'enum')) {
      const pick = (typeof c.k === 'bigint' ? c.k !== 0n : c.k !== 0) ? a : b;
      if (pick.k !== undefined) { const k = constConv(pick.k, pick.t, t.k === 'enum' ? T.int : t, T); return { c: this.litCode(k, t), t, k }; }
    }
    this.cost(this.cyc.op[1]);
    return { c: `(${this.cond(c, n.c)} ? ${av} : ${bv})`, t, lv: null };
  }

  index(n) {
    const T = this.T;
    const a = this.expr(n.a);
    if (a.t.k === 'err') return a;
    const ie = this.expr(n.i);
    if (ie.t.k === 'err') return ie;
    if (this.libHas(a.t, 'operator[]')) {
      // doc["key"], arr[0]: the library's operator[]; the result can be assigned when its class has set()
      const et = this.libTypeOf(this.libRetOf(a.t, 'operator[]'));
      this.yieldy(n);
      this.cost(this.cyc.call);
      const code = `(yield* H.lc(${a.c}, "operator[]", [${this.libArg(ie, n.i)}], ${this.argTypes([ie])}))`;
      const r = this.libRet(code, et);
      return { ...r, lv: this.libHas(et, 'set') ? { kind: 'lset', obj: code } : null };
    }
    if (!isIntegral(ie.t) && ie.t.k !== 'dyn') {
      if (isIntegral(a.t) && (ie.t.k === 'arr' || ie.t.k === 'ptr')) return this.err(n, `index is the wrong way round: write ${exprText(n.i)}[${exprText(n.a)}]`);
      return this.err(n, `invalid types '${tyStr(a.t)}[${tyStr(ie.t)}]' for array subscript`);
    }
    if (ie.t.k === 'enum' && ie.t.scoped) return this.err(n, `invalid types '${tyStr(a.t)}[${tyStr(ie.t)}]' for array subscript`);
    const iv = ie.t.k === 'dyn' ? `H.num(${ie.c})` : isBig(ie.t) ? `Number(${this.val(ie)})` : this.val(ie);
    this.cost(this.cyc.idx);
    const t = a.t;
    if (t.k === 'arr') {
      const name = a.sym?.name || exprText(n.a);
      let ix;
      const n0 = t.n;
      if (ie.k !== undefined && n0 !== null && !t.vla) {
        const k = Number(ie.k);
        if (k >= 0 && k < n0) ix = String(k);
        else {
          this.warn(n, `array subscript ${k} is ${k < 0 ? 'below' : 'above'} array bounds of ${q(t)} [-Warray-bounds]`);
          ix = `H.ix(${k}, ${n0}, ${this.arrId(name)})`;
        }
      } else if (t.vla || n0 === null) {
        const base = JS_SAFE.test(a.c) ? a.c : null;
        if (!base) return { c: `H.at(${a.c}, ${iv}, ${this.arrId(name)})`, t: t.of, lv: null };
        ix = `H.ix(${iv}, ${base}.length - 1, ${this.arrId(name)})`;
      } else ix = `H.ix(${iv}, ${n0}, ${this.arrId(name)})`;
      if (t.of.k === 'arr') return { c: `${a.c}[${ix}]`, t: t.of, lv: { kind: 'idx', base: a.c, idx: ix }, sym: undefined };
      return { c: `${a.c}[${ix}]`, t: t.of, lv: { kind: 'idx', base: a.c, idx: ix } };
    }
    if (t.k === 'ptr') {
      if (t.to.k === 'void') return this.err(n, `'void*' is not a pointer-to-object type`);
      if (t.to.k === 'arr') return { c: `${a.c}.g(${iv})`, t: t.to };
      if (t.to.k === 'struct') return { c: `H.sg(${a.c}, ${iv})`, t: t.to, lv: { kind: 'var', js: `H.sg(${a.c}, ${iv})` } };
      return { c: `${a.c}.g(${iv})`, t: t.to, lv: { kind: 'pidx', p: a.c, k: iv } };
    }
    if (t.k === 'vec') return elementRef(a.c, t.of, iv, this.arrId(a.sym?.name || exprText(n.a)), false);
    if (t.k === 'String') {
      if (!a.lv) return { c: `H.sat(${a.c}, ${iv})`, t: T.char };
      return { c: `H.sat(${a.c}, ${iv})`, t: T.char, lv: { kind: 'sidx', s: a.lv, idx: iv } };
    }
    if (t.k === 'dyn' || t.k === 'lib' || t.k === 'libtype') {
      const m = t.spec?.methods;
      if (t.k === 'lib' && m?.read && (m.update || m.write)) {
        // EEPROM[i] behaves like the real EERef: reading calls read(i), assigning calls update(i, v)
        const et = this.libTypeOf(m.read);
        const lv = { kind: 'lidx', obj: a.c, idx: iv, et };
        return { c: this.lvGet(lv), t: et, lv };
      }
      if (t.k === 'lib' && INDEXED[t.name]) {
        const et = this.fieldType(INDEXED[t.name]);
        return { c: `H.d(${a.c})[${iv}]`, t: et, lv: { kind: 'idx', base: `H.d(${a.c})`, idx: iv } };
      }
      if (t.k === 'lib') return this.err(n, `no match for 'operator[]' (operand types are ${q(t)} and ${q(ie.t)})`);
      return { c: `${a.c}[${iv}]`, t: T.dyn, lv: { kind: 'idx', base: a.c, idx: iv } };
    }
    return this.err(n, `invalid types '${tyStr(t)}[${tyStr(ie.t)}]' for array subscript`);
  }
  arrId(name) {
    let k = this.arrNames.indexOf(name);
    if (k < 0) { k = this.arrNames.length; this.arrNames.push(name); }
    return k;
  }

  member(n) {
    const a = this.expr(n.a);
    if (a.t.k === 'err') return a;
    let t = a.t, obj = a.c;
    if (n.arrow && t.k === 'iter') { obj = `H.vget(${t.vec}, ${a.c}, ${this.arrId(t.vec)})`; t = t.of; }
    else if (n.arrow) {
      if (t.k !== 'ptr') return this.err(n, `base operand of '->' has non-pointer type ${q(t)}`);
      t = t.to;
      obj = t.k === 'struct' ? `H.d(${a.c})` : a.c;
    } else if (t.k === 'ptr' && (isObj(t.to) || t.to.k === 'serial')) {
      return this.err(n, `request for member '${n.name}' in '${exprText(n.a)}', which is of pointer type '${tyStr(t)}' (maybe you meant to use '->' ?)`);
    }
    if (t.k === 'struct') {
      const def = t.def;
      if (def.fields.has(n.name)) {
        const f = def.fields.get(n.name);
        if (!this.canAccess(f.access, f.owner)) return this.err(n, `'${tyStr(f.ty)} ${f.owner.name}::${n.name}' is ${f.access} within this context`);
        return { c: `${obj}.${f.js}`, t: f.ty, lv: { kind: 'field', obj, name: f.js } };
      }
      const fm = this.findMethods(def, n.name);
      if (fm) return { c: '0', t: { k: 'methodset' }, method: { obj, def: fm.def, name: n.name } };
      const st = this.findStatic(def, n.name);
      if (st) return this.symExpr(st, n);
      // a method of the library class this class derives from
      const lb = def.libBase;
      if (lb && (!lb.spec?.methods || n.name in lb.spec.methods)) return { c: '0', t: { k: 'methodset' }, method: { obj, ty: lb, name: n.name, objE: a, objNode: n.a } };
      const near = closest(n.name, [...def.fields.keys(), ...def.methods.keys()]);
      return this.err(n, `'${def.kw} ${def.name}' has no member named '${n.name}'${near ? `; did you mean '${near}'?` : ''}`);
    }
    if (t.k === 'vec') return { c: '0', t: { k: 'methodset' }, method: { obj, ty: t, name: n.name, objE: a, objNode: n.a } };
    if (t.k === 'lib' || t.k === 'serial' || t.k === 'esp' || t.k === 'String') {
      if (t.k === 'lib' && t.spec?.fields && n.name in t.spec.fields) {
        const ft = this.fieldType(t.spec.fields[n.name]);
        return { c: this.libRet(`${obj}.${n.name}`, ft).c, t: ft, lv: { kind: 'field', obj, name: n.name } };
      }
      if (t.k === 'lib' && MISSING_METHODS[t.name]?.names.includes(n.name)) return this.err(n, `'class ${t.name}' has no member named '${n.name}'${this.nearMethod(t, n.name)}`);
      if (t.k === 'lib' && t.spec && !(t.spec.methods && n.name in t.spec.methods) && !['print', 'println', 'printf', 'write'].includes(n.name) && !(t.spec.methods == null)) {
        // not a method: a public data member of a library object (IrReceiver.decodedIRData …)
        return { c: `${obj}.${n.name}`, t: this.T.dyn, lv: { kind: 'field', obj, name: n.name }, maybeField: { t, name: n.name } };
      }
      return { c: '0', t: { k: 'methodset' }, method: { obj, ty: t, name: n.name, objE: a, objNode: n.a } };
    }
    if (t.k === 'libtype' || t.k === 'dyn') {
      const ft = t.k === 'libtype' && t.fields && n.name in t.fields ? this.fieldType(t.fields[n.name]) : this.T.dyn;
      // typed fields read like the C field (a float stays a float); unknown ones stay dynamic
      return { c: this.libRet(`${obj}.${n.name}`, ft).c, t: ft, lv: { kind: 'field', obj, name: n.name }, dynMember: { obj, name: n.name } };
    }
    return this.err(n, `request for member '${n.name}' in '${exprText(n.a)}', which is of non-class type ${q(t)}`);
  }
  fieldType(desc) {
    if (typeof desc === 'string') return this.libTypeOf(desc);
    if (desc && typeof desc === 'object') return { k: 'libtype', name: 'struct', fields: desc };
    return this.T.dyn;
  }

  cast(n) {
    const T = this.T;
    const base = this.baseType(n.ty.spec, n.ty.spec);
    const { t } = this.declType(base, n.ty.d);
    const a = this.expr(n.a);
    if (a.t.k === 'err' || !t) return a;
    if (t.k === 'void') return { c: `(${a.c}, undefined)`, t: T.void };
    if (t.k === 'String') return { c: this.stringCtor([a], n), t: T.String, temp: true };
    if (t.k === 'struct') return { c: this.conv(a, t, n, 'cast'), t, temp: true };
    if (t.k === 'lib') return { c: this.conv(a, t, n, 'cast'), t };
    if (a.t.k === 'String' && (isArith(t) || t.k === 'ptr')) return this.err(n, `invalid cast from type 'String' to type ${q(t)}`);
    if (t.k === 'ptr' && isArith(a.t) && a.k !== 0) return this.err(n, `casting a number to a pointer is not supported in this simulator`);
    const code = this.conv(a, t, n, 'cast');
    if (a.k !== undefined && (isArith(t) || t.k === 'enum')) return this.fold({ c: code, t }, true);
    return { c: code, t };
  }
  // std::vector<T> v(n) / v(n, value) / v(other)
  vecArgs(t, argNodes, node) {
    const args = argNodes.map(a => this.expr(a));
    if (args.length === 1 && args[0].t.k === 'vec') return this.conv(args[0], t, argNodes[0], 'init');
    if (args.length < 1 || args.length > 2 || !isIntegral(args[0].t)) return this.err(node, `no matching function for call to 'std::vector<${tyStr(t.of)}>::vector(${args.map(a => tyStr(a.t)).join(', ')})'`).c;
    const v = args[1] ? this.conv(args[1], t.of, argNodes[1], 'init') : this.defaultVal(t.of);
    return `H.vfill(${this.conv(args[0], this.T.int, argNodes[0], 'arg')}, () => ${t.of.k === 'struct' && args[1] ? `${v}.$clone()` : t.of.k === 'vec' && args[1] ? `H.aclone(${v})` : v})`;
  }
  // a temporary vector: std::vector<int>(3, 7)
  vecTemp(f, n) {
    if (this.T.avr) return this.err(f, `'vector' is not a member of 'std' (the AVR Arduino core has no C++ standard library)`);
    const of = this.tmplArgType(f.tmpl[0]);
    if (!of || of.k === 'err') return this.err(f, `std::vector needs an element type, for example std::vector<int>`);
    const t = vecOf(of);
    return { c: n.args.length ? this.vecArgs(t, n.args, n) : '[]', t, temp: true };
  }
  ctorExpr(n) {
    const T = this.T;
    const name = n.ty.spec.base;
    const spec = { base: name, longs: 0 };
    const t = primType(spec, T) || this.typesMap.get(name) || T.typedefs[name] || this.libClassType(name) || (this.libTypes.has(name) ? this.libTypeType(name) : null) || this.libTypedef(name);
    if (!t) return this.err(n, `'${name}' was not declared in this scope`);
    const args = n.args.map(a => this.expr(a));
    if (t.k === 'String') return { c: this.stringCtor(args, n), t: T.String, temp: true };
    if (t.k === 'struct') {
      if (n.brace && !t.def.ctors.length) return { c: this.aggregate(t, { k: 'init', items: n.args }, n), t, temp: true };
      return { c: this.construct(t, args, n), t, temp: true };
    }
    if (t.k === 'lib') return { c: this.lnew(t, args.map((a, i) => this.libArg(a, n.args[i]))), t, temp: true };
    if (t.k === 'libtype') return { c: `H.lty(${t.idx})`, t };
    if (args.length === 0) return { c: this.defaultVal(t), t, k: isArith(t) ? (t.bits === 64 ? 0n : 0) : undefined };
    if (args.length > 1) return this.err(n, `expression list treated as compound expression in functional cast [-fpermissive]`);
    const code = this.conv(args[0], t, n.args[0], n.brace ? 'brace' : 'cast');
    if (args[0].k !== undefined && isArith(t)) return this.fold({ c: code, t }, true);
    return { c: code, t };
  }
  sizeofExpr(n) {
    const T = this.T;
    let t;
    if (n.ty) { const base = this.baseType(n.ty.spec, n.ty.spec); t = this.declType(base, n.ty.d).t; }
    else {
      const savedCyc = this.stmtCyc;
      const saved = this.f.temps;
      const e = this.expr(n.a);
      t = e.t;
      this.f.flow?.cancel(e.rd);
      this.f.temps = saved; this.stmtCyc = savedCyc;
    }
    if (t?.vla) return this.err(n, `sizeof of a variable-length array is not supported in this simulator`);
    const k = sizeOf(t || T.int, T);
    return { c: String(k), t: T.typedefs.size_t, k };
  }
  newExpr(n) {
    const T = this.T;
    const base = this.baseType(n.ty.spec, n.ty.spec);
    const { t } = this.declType(base, n.ty.d);
    if (n.n) {
      const cnt = this.expr(n.n);
      const tmpArr = { ...arr(t, null), vla: this.conv(cnt, T.int, n.n, 'cast') };
      return { c: `new H.Ptr(${this.newArray(tmpArr)}, 0)`, t: ptr(t) };
    }
    const args = n.args.map(a => this.expr(a));
    if (t.k === 'struct' && t.def.abstract) return this.abstractErr(n, t, `invalid new-expression of abstract class type`);
    if (t.k === 'struct') return { c: this.construct(t, args, n), t: ptr(t) };
    if (t.k === 'lib') return { c: this.lnew(t, args.map((a, i) => this.libArg(a, n.args[i]))), t: ptr(t) };
    const v = args.length ? this.conv(args[0], t, n.args[0], 'init') : this.defaultVal(t);
    return { c: `H.cell(${v})`, t: ptr(t) };
  }

  deleteExpr(n) {
    const a = this.expr(n.a);
    if (a.t.k === 'err') return a;
    if (a.t.k === 'nullptr') return { c: 'undefined', t: this.T.void };
    if (a.t.k !== 'ptr' && a.t.k !== 'dyn') return this.err(n, `type ${q(a.t)} argument given to 'delete', expected pointer`);
    const to = a.t.to;
    if (to?.k === 'struct' && to.def.polymorphic && !this.virtualDtor(to.def) && this.hasDtorAnywhere(to.def))
      this.warn(n, `deleting object of polymorphic class type '${to.name}' which has non-virtual destructor might cause undefined behavior [-Wdelete-non-virtual-dtor]`);
    return { c: `H.del(${a.c})`, t: this.T.void };
  }
  hasDtorAnywhere(def) { return this.hasDtor(def) || [...this.typesMap.values()].some(t => t.k === 'struct' && t.def !== def && this.derivesFrom(t.def, def) && t.def.dtor); }

  // String(x), String(x, HEX), String(f, 3)
  stringCtor(args, node) {
    const T = this.T;
    if (T.avr) this.used.add('String');
    if (!args.length) return "''";
    const a = args[0], b = args[1];
    const t = a.t;
    if (args.length > 2) return this.err(node, `no matching function for call to 'String::String(${args.map(x => tyStr(x.t)).join(', ')})'`).c;
    if (t.k === 'String' || isCStr(t) || a.lit !== undefined || t.k === 'dyn') { if (b) return this.err(node, `no matching function for call to 'String::String(${args.map(x => tyStr(x.t)).join(', ')})'`).c; return this.strOf(a, node); }
    if (t.k === 'int' && t.char && !b) return `String.fromCharCode(${this.val(a)} & 255)`;
    if (t.k === 'float') return b ? `H.sF(${a.c}, ${this.val(b)})` : `H.sF(${a.c}, 2)`;
    if (t.k === 'int' || (t.k === 'enum' && !t.scoped)) {
      const base = b ? this.val(b) : '10';
      if (t.bits === 64) return `H.sB(${a.c}, ${base})`;
      const pt = promote(t.k === 'enum' ? T.int : t, T);
      const bits = t.rank >= 4 ? 32 : t.k === 'int' && t.bits === 8 ? 8 : T.intBits;
      return `H.sI(${this.val(a)}, ${base}, ${bits}, ${pt.signed && !(t.k === 'int' && t.bits === 8 && !t.signed)})`;
    }
    return this.err(node, `no matching function for call to 'String::String(${tyStr(t)})'`).c;
  }

  // construct a user struct/class: picks the constructor overload, returns an expression for the new object
  construct(t, args, node) {
    const def = t.def;
    if (!def.ctors.length) {
      if (args.length) return this.err(node, `no matching function for call to '${def.name}::${def.name}(${args.map(a => tyStr(a.t)).join(', ')})'`).c;
      return `new ${def.js}()`;
    }
    const fn = this.pickOverload(def.ctors, args, node, def.name);
    if (!fn) return `new ${def.js}()`;
    if (!this.canAccess(fn.access, def)) this.err(node, `'${this.fnSig(fn)}' is ${fn.access} within this context`);
    const argc = this.callArgs(fn, args, node);
    this.f.calls.add(fn.id);
    fn.used = true;
    if (this.f.noYield) this.noGenCalls.push({ id: fn.id, node });
    const tmp = this.temp();
    return `(${tmp} = new ${def.js}(), (\u0001${fn.id}\u0002${fn.js}(${[tmp, ...argc].join(', ')})), ${tmp})`;
  }

  // ---------- calls ----------
  call(n, isVoid) {
    const f = n.f;
    // builtins / library functions by name (unless shadowed by a user symbol)
    // std::vector<int>(3, 7), std::string(…), std::to_string(…); unqualified after `using namespace std;`
    const stdName = f.k === 'qual' && f.scope === 'std' ? f.name : f.k === 'id' && this.usingStd && !this.T.avr && !this.lookup(f.name, f) ? f.name : null;
    if (stdName === 'vector' && f.tmpl) return this.vecTemp(f, n);
    if (stdName && STD_FUNCS.has(stdName)) return stdCall(this, stdName, n.args, n);
    if (f.k === 'id') {
      const sym = this.lookup(f.name, f);
      if (!sym) {
        if (BUILTIN_NAMES.has(f.name)) return builtinCall(this, f.name, n.args, n, isVoid) ?? this.err(n, `'${f.name}' was not declared in this scope`);
        if (this.libFns.has(f.name)) return this.libFnCall(f.name, n);
        return this.undeclared(f, f.name);
      }
      if (sym.kind === 'func') {
        const args = n.args.map(a => this.expr(a));
        return this.userCall(sym.fns, args, n, f.name, null, null);
      }
      if (sym.kind === 'method') {
        const args = n.args.map(a => this.expr(a));
        return this.userCall(sym.fns, args, n, sym.name, this.f.fn?.isStatic && !this.f.lam ? null : 'self', sym.def);
      }
    }
    const fe = f.k === 'mem' ? this.member(f) : f.k === 'qual' ? this.qualified(f) : this.expr(f);
    if (fe.t.k === 'err') { n.args.forEach(a => this.expr(a)); return fe; }
    if (fe.method) return this.methodCallExpr(fe.method, n, isVoid);
    if (fe.t.k === 'builtinfn') return builtinCall(this, fe.t.name, n.args, n, isVoid);
    if (fe.libstatic) {
      const args = n.args.map(a => this.expr(a));
      this.yieldy(n);
      this.cost(this.cyc.call);
      return this.libRet(`(yield* H.lstaticCall(${fe.libstatic.idx}, ${JSON.stringify(fe.libstatic.name)}, [${args.map((a, i) => this.libArg(a, n.args[i])).join(', ')}]))`, fe.libstatic.ret);
    }
    if (fe.fnset) return this.userCall(fe.fnset.fns, n.args.map(a => this.expr(a)), n, fe.fnset.name, null, null);
    let ft = fe.t;
    if (ft.k === 'lambda') {
      const fn = ft.fn;
      const args = n.args.map(a => this.expr(a));
      if (args.some(a => a.t.k === 'err')) return { c: '0', t: this.T.err };
      if (!this.pickOverload([fn], args, n, 'lambda')) return { c: '0', t: this.T.err };
      const argc = this.callArgs(fn, args, n);
      this.f.calls.add(fn.id);
      this.cost(this.cyc.call);
      return { c: `(\u0001${fn.id}\u0002${fe.c}(${argc.join(', ')}))`, t: fn.ret, temp: true };
    }
    if (ft.k === 'stdfn') {
      const args = n.args.map(a => this.expr(a));
      if (args.length !== ft.params.length) return this.err(n, `no match for call to '(${tyStr(ft)}) (${args.map(a => tyStr(a.t)).join(', ')})'`);
      const fake = { params: ft.params.map((ty, i) => ({ ty, ref: ft.refs[i] })) };
      const argc = this.callArgs(fake, args, n);
      this.yieldy(n);
      this.cost(this.cyc.call * 2);
      return { c: `(yield* H.sfn(${fe.c}, [${argc.join(', ')}]))`, t: ft.ret, temp: true };
    }
    if (ft.k === 'ptr' && ft.to.k === 'fn') ft = ft.to;
    if (ft.k === 'fn') {
      const args = n.args.map(a => this.expr(a));
      if (args.length !== ft.params.length && !ft.variadic) return this.err(n, `too ${args.length < ft.params.length ? 'few' : 'many'} arguments to function`);
      const argc = args.map((a, i) => this.conv(a, ft.params[i] || a.t, n.args[i], 'arg'));
      this.yieldy(n);
      this.cost(this.cyc.call);
      return { c: `(yield* H.cf(${fe.c}, [${argc.join(', ')}]))`, t: ft.ret };
    }
    if (fe.t.k === 'dyn' && fe.dynMember) {
      const args = n.args.map(a => this.expr(a));
      this.yieldy(n);
      return { c: `(yield* H.lc(${fe.dynMember.obj}, ${JSON.stringify(fe.dynMember.name)}, [${args.map((a, i) => this.libArg(a, n.args[i])).join(', ')}], null))`, t: this.T.dyn };
    }
    if (fe.maybeField) return this.err(n, `'class ${fe.maybeField.t.name}' has no member named '${fe.maybeField.name}'${this.nearMethod(fe.maybeField.t, fe.maybeField.name)}`);
    return this.err(n, `'${exprText(f)}' cannot be used as a function`);
  }
  nearMethod(t, name) {
    const miss = MISSING_METHODS[t.name];
    if (miss?.names.includes(name)) return ` in this simulator: ${miss.hint}`;
    const near = closest(name, Object.keys(t.spec?.methods || {}));
    return near ? `; did you mean '${near}'?` : '';
  }
  // ordinary user function call (or method when self is given)
  userCall(fns, args, n, name, self, def, novirt = false) {
    if (args.some(a => a.t.k === 'err')) return { c: '0', t: this.T.err };
    const fn = this.pickOverload(fns, args, n, name);
    if (!fn) return { c: '0', t: this.T.err };
    if (fn.struct && !fn.isStatic && self === null) return this.err(n, `cannot call member function '${this.fnSig(fn)}' without object`);
    const argc = this.callArgs(fn, args, n);
    this.f.calls.add(fn.id);
    fn.used = true;
    this.cost(this.cyc.call);
    if (fn.virtual && !novirt && self !== null) {
      // virtual call: through the object's class (obj.$v<slot>(obj, …)); every override shares the generator flag
      this.cost(this.cyc.call);
      let o = self, head = self;
      if (!JS_SAFE.test(self)) { o = this.temp(); head = `(${o} = ${self})`; }
      return { c: `(\u0001${fn.id}\u0002${head}.$v${fn.root.id}(${[o, ...argc].join(', ')}))`, t: fn.ret, temp: true };
    }
    const all = fn.struct && !fn.isStatic ? [self, ...argc] : argc;
    return { c: `(\u0001${fn.id}\u0002${fn.js}(${all.join(', ')}))`, t: fn.ret, temp: true };
  }
  callArgs(fn, args, n) {
    const out = [];
    fn.params.forEach((p, i) => {
      let a = args[i];
      let node = n.args?.[i] || n;
      if (!a) {
        if (!p.def) return;
        a = this.expr(p.def); node = p.def;
      }
      if (p.ref) {
        if (isObj(p.ty) || p.ty.k === 'arr') { out.push(a.c); return; }
        if (!a.lv || (a.t.k !== p.ty.k)) {
          if (p.ty.cst) { out.push(`H.cell(${this.conv(a, p.ty, node, 'arg')})`); return; }
          if (!a.lv) { this.err(node, `cannot bind non-const lvalue reference of type '${tyStr(p.ty)}&' to an rvalue of type ${q(a.t)}`); out.push('null'); return; }
        }
        if (a.t.k !== 'err' && !sameType(noConst(a.t), noConst(p.ty)) && !p.ty.cst) {
          this.err(node, `cannot bind non-const lvalue reference of type '${tyStr(p.ty)}&' to a value of type ${q(a.t)}`);
        }
        if (a.sym && a.lv.kind === 'var') this.noteWrite(a);
        out.push(this.refOf(a, node));
        return;
      }
      if (p.ty.k === 'struct') {
        if (a.t.k === 'struct' && a.t.name === p.ty.name) { out.push(a.temp ? a.c : `${a.c}.$clone()`); return; }
      }
      out.push(this.conv(a, p.ty, node, 'arg'));
    });
    return out;
  }
  // overload resolution by argument count and conversion rank
  pickOverload(fns, args, n, name, quiet = false) {
    const sig = `${name}(${args.map(a => tyStr(a.t)).join(', ')})`;
    const fits = fns.filter(f => args.length <= f.params.length || f.variadic).filter(f => args.length >= f.params.filter(p => !p.def).length);
    if (!fits.length) {
      if (quiet) return null;
      if (fns.length === 1) {
        const f = fns[0];
        this.err(n, `too ${args.length < f.params.length ? 'few' : 'many'} arguments to function '${this.fnSig(f)}'`);
      } else this.err(n, `no matching function for call to '${sig}'`);
      return null;
    }
    let best = null, bestScore = Infinity, tie = false;
    for (const f of fits) {
      let s = 0;
      for (let i = 0; i < args.length; i++) s += this.convScore(args[i], f.params[i]);
      if (s < bestScore) { best = f; bestScore = s; tie = false; } else if (s === bestScore) tie = true;
    }
    if (bestScore === Infinity) {
      if (fits.length === 1 && !quiet) {
        // let conv() report the precise problem
        return fits[0];
      }
      if (!quiet) this.err(n, `no matching function for call to '${sig}'`);
      return null;
    }
    if (tie && !quiet) { this.err(n, `call of overloaded '${sig}' is ambiguous`); return null; }
    return best;
  }
  convScore(a, p) {
    if (!p) return 0;
    const from = a.t, to = p.ty;
    if (from.k === 'err') return 0;
    if (sameType(noConst(from), noConst(to))) return 0;
    if (p.ref && !isObj(to) && !to.cst && !a.lv) return Infinity;
    if (isArith(to) || to.k === 'enum') {
      if (to.k === 'enum' && (from.k !== 'enum' || from.name !== to.name)) return Infinity;
      if (from.k === 'enum' && from.scoped) return Infinity;
      if (!(isArith(from) || from.k === 'enum')) return Infinity;
      if (from.k === 'int' && to.k === 'int' && sameType(promote(from, this.T), noConst(to))) return 1;
      if (from.k === 'float' && to.k === 'float' && to.bits >= from.bits) return 1;
      return 2;
    }
    if (to.k === 'ptr') {
      if (from.k === 'nullptr' || a.k === 0) return 2;
      if (from.k === 'arr' && sameType(noConst(from.of), noConst(to.to))) return 0;
      if (from.k === 'ptr' && (to.to.k === 'void' || sameType(noConst(from.to), noConst(to.to)))) return to.to.k === 'void' ? 2 : 0;
      if (from.k === 'ptr' && from.to.k === 'struct' && to.to.k === 'struct' && this.derivesFrom(from.to.def, to.to.def)) return 1;
      if (to.to.k === 'fn' && (from.k === 'fnset' || from.k === 'fn')) return 0;
      if (to.to.k === 'fn' && from.k === 'lambda' && !from.cap && from.fn.params.length === to.to.params.length) return 1;
      return Infinity;
    }
    if (to.k === 'stdfn') return from.k === 'stdfn' ? 0 : ['lambda', 'fnset'].includes(from.k) || (from.k === 'ptr' && from.to.k === 'fn') ? 1 : from.k === 'nullptr' ? 2 : Infinity;
    if (to.k === 'lambda') return from.k === 'lambda' && from.fn === to.fn ? 0 : Infinity;
    if (to.k === 'String') return from.k === 'String' ? 0 : (isCStr(from) || a.lit !== undefined) ? 3 : Infinity;
    if (to.k === 'struct') return from.k === 'struct' && from.name === to.name ? 0 : from.k === 'struct' && this.derivesFrom(from.def, to.def) ? 1 : a.init ? 3 : Infinity;
    if (to.k === 'lib') return from.k === 'lib' && from.name === to.name ? 0 : 4;
    return 3;
  }

  // ---------- library objects ----------
  // value passed into a library function (see apiNotes: numbers, JS strings for text, typed-array views, objects, refs).
  // buf: the library fills this argument (Stream::readBytes(buffer, length)), so a writable char array arrives as bytes.
  libArg(e, node, buf = false) {
    const t = e.t;
    if (t.k === 'err') return '0';
    if (e.lit !== undefined) return jsStr(e.lit);
    if (t.k === 'int' || t.k === 'enum') return t.bits === 64 ? `Number(${this.val(e)})` : this.val(e);
    if (t.k === 'float' || t.k === 'dyn' || t.k === 'String') return e.c;
    // plain char arrays/pointers are text for libraries; byte/uint8_t arrays stay byte arrays (typed-array views)
    const el = t.k === 'arr' ? t.of : t.k === 'ptr' ? t.to : null;
    if (isCStr(t) && el.name === 'char' && (!el.alias || el.alias === '__FlashStringHelper')) {
      if (buf && !el.cst && !el.alias) return t.k === 'arr' ? `H.view(${this.decay(e)})` : `H.lp(${e.c})`;
      return `H.cs(${this.decay(e)})`;
    }
    if (t.k === 'arr') return `H.view(${this.decay(e)})`;
    if (t.k === 'ptr') {
      if (isObj(t.to) || t.to.k === 'serial') return `H.d(${e.c})`;
      if (t.to.k === 'fn') return `H.cb(${e.c}, ${this.cbAdapter(t.to.params, [], t.to.ret)})`;
      // &x arrives as a ref object { get(), set(v) }; a pointer into an array as a typed-array view from that element
      return `H.lp(${e.c})`;
    }
    if (t.k === 'fnset') { const f = t.sym.fns[0]; f.used = true; this.f.calls.add(f.id); return `H.cb(${f.js}, ${this.fnAdapter(f)})`; }
    if (t.k === 'lambda') return `H.cb(${e.c}, ${this.fnAdapter(t.fn)})`;
    if (t.k === 'stdfn') return `H.cb(${e.c}, ${this.cbAdapter(t.params, t.refs, t.ret)})`;
    return e.c;
  }
  fnAdapter(f) { return this.cbAdapter(f.params.map(p => p.ty), f.params.map(p => p.ref), f.ret); }
  libFnCall(name, n) {
    const { lib, spec } = this.libFns.get(name);
    const args = n.args.map(a => this.expr(a));
    this.yieldy(n);
    this.cost(this.cyc.call * 2);
    const idx = this.libRef('fn', lib, name);
    const ret = this.libTypeOf(spec.ret);
    this.record(name, args, n);
    // reference parameters (serializeJson(doc, output) fills a String): listed in `refs`; a char array there is a byte buffer
    const bufs = BUFFER_ARGS[name] || [];
    const argc = args.map((a, i) => ((spec.refs || []).includes(i) && a.lv && (isArith(a.t) || a.t.k === 'String' || a.t.k === 'enum')
      ? `H.tref(${this.refOf(a, n.args[i])}, ${JSON.stringify(cTypeName(a.t))})` : this.libArg(a, n.args[i], bufs.includes(i))));
    return this.libRet(`(yield* H.lf(${idx}, [${argc.join(', ')}], ${this.argTypes(args)}))`, ret);
  }
  argTypes(args) {
    const key = JSON.stringify(args.map(a => (a.lit !== undefined ? 'const char*' : cTypeName(a.t))));
    let k = this.hoisted.findIndex(h => h.startsWith(`const $A`) && h.endsWith(` = ${key};`));
    if (k < 0) { k = this.hoisted.length; this.hoisted.push(`const $A${k} = ${key};`); }
    return `$A${k}`;
  }
  // convert a library return value to its declared type
  libRet(code, t) {
    const T = this.T;
    if (t.k === 'void') return { c: code, t };
    if (t.k === 'int' && t.bits === 64) return { c: `H.big(${code}, ${t.signed})`, t };
    if (t.k === 'int' || t.k === 'enum') return { c: numConv(`H.num(${code})`, T.double, t.k === 'enum' ? T.int : t), t };
    if (t.k === 'float') return { c: t.bits === 32 ? `Math.fround(H.num(${code}))` : `H.num(${code})`, t };
    if (t.k === 'String') return { c: `H.str(${code})`, t, temp: true };
    // const char* is text; uint8_t* / byte* is a byte buffer
    if (isCStr(t) && t.to.name === 'char' && !t.to.alias) return { c: `H.litOf(${code})`, t };
    if (t.k === 'ptr' && (t.to.k === 'int' || t.to.k === 'float')) {
      if (t.to.bits === 8) return { c: `H.lbytes(${code}, ${!!t.to.signed})`, t };
      return { c: `H.bp(${code}, ${typedCtor(noConst(t.to))})`, t };
    }
    return { c: code, t };
  }
  methodCallExpr(m, n, isVoid) {
    if (m.def) {
      const args = n.args.map(a => this.expr(a));
      const all = m.def.methods.get(m.name);
      if (m.static) {
        // Base::method() inside a derived class's method calls that exact method (no virtual dispatch)
        const self = this.f.self;
        if (self && this.derivesFrom(self, m.def) && all.some(f => !f.isStatic)) {
          const fn = this.pickOverload(all, args, n, `${m.def.name}::${m.name}`);
          if (fn?.pure && !fn.node.body) return this.err(n, `'${this.fnSig(fn)}' is pure virtual: it has no body to call`);
          return this.userCall(all, args, n, `${m.def.name}::${m.name}`, 'self', m.def, true);
        }
        const fns = all.filter(f => f.isStatic);
        if (!fns.length) return this.err(n, `cannot call member function '${m.def.name}::${m.name}' without object`);
        return this.userCall(fns, args, n, `${m.def.name}::${m.name}`, null, m.def);
      }
      const fn0 = all[0];
      if (!this.canAccess(fn0.access, m.def)) return this.err(n, `'${this.fnSig(fn0)}' is ${fn0.access} within this context`);
      return this.userCall(all, args, n, `${m.def.name}::${m.name}`, m.obj, m.def);
    }
    return methodCall(this, m, n, isVoid);
  }
  // call a method of a library object: obj.method(args)
  libMethod(m, n) {
    const t = m.ty;
    const spec = t.spec;
    const name = m.name;
    const entry = spec?.methods?.[name];
    if (spec?.methods && entry === undefined) return this.err(n, `'class ${t.name}' has no member named '${name}'${this.nearMethod(t, name)}`);
    const retName = typeof entry === 'object' && entry ? entry.ret : entry;
    // 'T': the method returns its template argument's type (doc["x"].as<int>(), doc["a"].to<JsonArray>())
    let ret;
    if (retName === 'T') {
      ret = n.f.tmpl ? this.tmplArgType(n.f.tmpl[0]) : null;
      if (!ret) return this.err(n, `${name}() needs a type in < >, for example ${exprText(n.f)}<int>()`);
    } else ret = this.libTypeOf(retName);
    // a template-style method declared 'auto' gets every variable as a reference (EEPROM.get(addr, value) fills
    // `value`): ref objects that also carry the C type name. Writable char buffers (readBytes) arrive as byte views.
    const isRef = retName === 'auto';
    const bufs = BUFFER_ARGS[name] || [];
    const args = n.args.map(a => this.expr(a));
    const argc = args.map((a, i) => {
      if (isRef && a.lv && (isArith(a.t) || a.t.k === 'String' || a.t.k === 'enum'))
        return `H.tref(${this.refOf(a, n.args[i])}, ${JSON.stringify(cTypeName(a.t))})`;
      if (isRef && a.t.k === 'arr' && a.t.n !== null) {
        const dims = [];
        let el = a.t;
        while (el.k === 'arr') { dims.push(el.n); el = el.of; }
        if (isArith(el)) return `H.tref(H.aref(${a.c}, ${JSON.stringify(dims)}), ${JSON.stringify(cTypeName(el))})`;
      }
      return this.libArg(a, n.args[i], bufs.includes(i));
    });
    this.yieldy(n);
    this.cost(this.cyc.call * 2);
    this.noteLibCall(m, name, n);
    this.record(`${exprText(m.objNode)}.${name}`, args, n, { obj: exprText(m.objNode), cls: t.name, method: name });
    if (n.f.tmpl) argc.unshift(`[${n.f.tmpl.map(a => this.tmplArg(a)).join(', ')}]`);
    return this.libRet(`(yield* H.lc(${m.obj}, ${JSON.stringify(name)}, [${argc.join(', ')}], ${this.argTypes(args)}))`, ret);
  }
  // template argument of a library call: a C type name ("const char*", "int", "JsonArray") or a number
  tmplArg(a) {
    if (a.k === 'tname') {
      const sym = this.lookup(a.name, a);
      if (sym?.kind === 'var' && sym.k !== undefined) return this.litCode(sym.k);
      const t = this.tmplArgType(a);
      return JSON.stringify(t ? cbTypeName(t, false) : a.name);
    }
    const e = this.expr(a);
    return e.k !== undefined ? this.litCode(e.k) : this.val(e);
  }
  tmplArgType(a) {
    if (a.k !== 'tname') return null;
    if (a.ty) return this.declType(this.baseType(a.ty.spec, a.ty.spec), a.ty.d).t;
    const name = a.name;
    return primType({ base: name, longs: 0 }, this.T) || this.typesMap.get(name) || this.T.typedefs[name] || this.libClassType(name)
      || (this.libTypes.has(name) ? this.libTypeType(name) : null) || this.libTypedef(name) || (name === 'String' ? this.T.String : null);
  }
  // library classes offer C++ operators by method name (see the top of index.js): 'operator[]', 'operator|',
  // set (obj[k] = v), as (as<T>() and implicit conversions)
  libHas(t, name) { return t?.k === 'lib' && !!t.spec?.methods && name in t.spec.methods; }
  libRetOf(t, name) { const e = t.spec.methods[name]; return typeof e === 'object' && e ? e.ret : e; }
  // implicit conversion of a library value (JsonVariant) to a C type through its as<T>()
  libAs(e, to, node) {
    this.yieldy(node);
    const r = this.libRet(`(yield* H.lc(${e.c}, "as", [${JSON.stringify([cbTypeName(to, false)])}], null))`, to);
    return { ...r, t: to };
  }
  noteLibCall(m, name, n) {
    const sym = m.objE?.sym;
    if (sym && this.libObjs.has(sym)) {
      const info = this.libObjs.get(sym);
      info.called.add(name);
      if (!info.firstUse && !BEGIN_METHODS.includes(name)) info.firstUse = n.line;
    }
  }
  // record calls with constant arguments for the design checks (sim/checks.js)
  record(name, args, n, extra = {}) {
    if (this.calls.length < 2000) this.calls.push({ name, args: args.map(a => (a.k !== undefined ? Number(a.k) : a.lit !== undefined ? a.lit : null)), line: n.line, ...extra });
  }

  // ---------- link + final assembly ----------
  checkLink() {
    const need = ['setup', 'loop'];
    for (const name of need) {
      const sym = this.globals.get(name);
      const def = sym?.kind === 'func' && sym.fns.find(f => f.defined && f.params.length === 0);
      if (!def && !this.errors.length) this.errors.push({ line: 1, col: 1, msg: `undefined reference to \`${name}' (every sketch needs a void ${name}() { } function, even an empty one)` });
    }
    for (const [sym, n] of this.staticUse) {
      if (!sym.defined && !this.errors.length) this.errors.push({ line: n.line, col: n.col, msg: `undefined reference to \`${sym.name}' (a static member must also be defined once outside the class: ${tyStr(noConst(sym.ty))} ${sym.name} = 0;, or declare it 'inline static')` });
    }
    for (const sym of this.globals.values()) {
      if (sym.kind !== 'func') continue;
      for (const f of sym.fns) if (!f.defined && f.used && !this.errors.length) this.errors.push({ line: f.line, col: 1, msg: `undefined reference to \`${sym.name}' (the function is declared but never written)` });
    }
  }
}

// ---------- final assembly ----------
Gen.prototype.finish = function finish() {
  const fns = this.fns, T = this.T;
  // a function is a generator if it blocks itself or calls one that does (fixed point over the call graph)
  for (const f of fns) f.gen = !!f.direct;
  // a virtual method and all its overrides share one slot, so they are all generators if one of them is
  const families = new Map();
  for (const f of fns) if (f.virtual) { if (!families.has(f.root.id)) families.set(f.root.id, []); families.get(f.root.id).push(f); }
  for (let changed = true; changed;) {
    changed = false;
    for (const f of fns) if (!f.gen) for (const c of f.calls) if (fns[c].gen) { f.gen = true; changed = true; break; }
    for (const fam of families.values()) if (fam.some(f => f.gen) && fam.some(f => !f.gen)) { fam.forEach(f => { f.gen = true; }); changed = true; }
  }
  for (const { id, node } of this.noGenCalls) if (fns[id].gen) this.err(node, `this constructor takes time to run (it uses delay, Serial or a library) and cannot be used in a member initializer: construct the object in setup() instead`);
  const call = f => `(\u0001${f.id}\u0002${f.js}())`;
  const find = name => this.globals.get(name)?.fns?.find(f => f.defined && f.params.length === 0);
  const setup = find('setup'), loop = find('loop'), serialEvent = find('serialEvent');
  // warnings that need the whole program
  for (const id of this.isrs) {
    const f = fns[id];
    for (const sym of f.writes || []) if (!sym.volatile && !sym.isConst && sym.ty.k !== 'arr' && sym.ty.k !== 'lib')
      this.warn({ line: sym.line, col: 1 }, `'${sym.name}' is changed inside the interrupt function '${f.name}()' but is not declared volatile: write 'volatile ${tyStr(sym.ty)} ${sym.name}' so loop() always sees the new value`);
  }
  for (const [sym, info] of this.libObjs) {
    const ms = Object.keys(sym.ty.spec?.methods || {});
    const starters = BEGIN_METHODS.filter(m => ms.includes(m));
    if (SELF_STARTING.has(sym.ty.name) || !starters.length || !info.called.size || starters.some(m => info.called.has(m))) continue;
    this.warn({ line: info.firstUse || info.line, col: 1 }, `${info.name}.${starters[0]}() is never called: call ${info.name}.${starters[0]}(…) in setup() before using ${info.name}`);
  }
  const ic = this.initCtx;
  const initDecls = [...ic.decls, ...Array.from({ length: ic.temps }, (_, i) => `$t${i}`)];
  const libInit = [];
  for (const [name, sym] of this.globals) if (sym.libGlobal !== undefined) libInit.push(`${sym.js} = H.lglobal(${sym.libGlobal}, ${JSON.stringify(name)});`);
  const loopCyc = T.avr ? 30 : 60;
  const text = [
    '"use strict";',
    ...this.hoisted, ...this.globalDecls, ...this.classCode, ...this.fnCode,
    `function* $init() {\n${initDecls.length ? `  let ${initDecls.join(', ')};\n` : ''}${[...libInit, ...this.initLines].map(l => '  ' + l).join('\n')}\n}`,
    `function* $main() {\n  yield* $init();\n  S.inSetup = true;\n  ${setup ? call(setup) : ''};\n  S.inSetup = false;\n  S.loopT0 = S.t;\n  for (;;) {\n    ${loop ? call(loop) : ''};\n    S.loops++;\n    S.loopT = S.t;\n` +
      (serialEvent ? `    if (C.ser[0].available() > 0) ${call(serialEvent)};\n` : '') +
      `    S.t += ${(loopCyc / this.mhz()).toFixed(5)};\n    if (S.t >= S.lim) yield 0;\n  }\n}`,
    `function $heap() { return ${this.heapParts.join(' + ') || '0'}; }`,
    'return { main: $main, heap: $heap };',
  ].join('\n');
  const js = text
    .replace(/\u0001(\d+)\u0002/g, (_, id) => (fns[id].gen ? 'yield* ' : ''))
    .replace(/function\u0003(\d+)\u0004/g, (_, id) => (fns[id].gen ? 'function*' : 'function'));
  return { js, usage: this.usage() };
};

// size estimate in the style of the Arduino IDE summary
Gen.prototype.usage = function usage() {
  const T = this.T, b = this.board, u = this.used;
  const lits = [...this.strLits].reduce((s, x) => s + x.length + 1, 0);
  const nlibs = this.includes.length;
  let flash, ram, flashMax, ramMax = b.ramBytes || (b.ramKB || 2) * 1024;
  if (T.avr) {
    flash = 444 + this.nodes * 6 + (u.has('Serial') ? 1000 : 0) + (u.has('float') ? 1200 : 0) + (u.has('String') ? 1500 : 0) + (u.has('printf') ? 1500 : 0) + nlibs * 1100 + lits;
    ram = 9 + this.ramBytes + (u.has('Serial') ? 175 : 0) + lits + nlibs * 30;
    flashMax = b.flashBytes || (b.flashKB || 32) * 1024 - (b.type === 'mega' ? 8192 : 512);
  } else {
    const base = b.core === 'esp32' ? 262000 : b.core === 'esp32c3' ? 236000 : b.core === 'esp8266' ? 236000 : 52000;
    flash = base + this.nodes * 4 + nlibs * 9000 + lits;
    ram = (b.core === 'rp2040' ? 9200 : b.core === 'esp8266' ? 28000 : 13900) + this.ramBytes + nlibs * 200;
    flashMax = b.flashBytes || (b.core === 'esp32' || b.core === 'esp32c3' ? 1310720 : b.core === 'esp8266' ? 1044464 : (b.flashKB || 2048) * 1024 - 1048576);
  }
  flash = Math.round(flash); ram = Math.round(ram);
  const f = n => n.toLocaleString('en-US');
  const pct = (a, m) => Math.floor((a * 100) / m);
  // like the IDE, the low-memory note is part of this text (the robotics sim adds it to the warnings list itself)
  const text = `Sketch uses ${f(flash)} bytes (${pct(flash, flashMax)}%) of program storage space. Maximum is ${f(flashMax)} bytes.\n` +
    `Global variables use ${f(ram)} bytes (${pct(ram, ramMax)}%) of dynamic memory, leaving ${f(ramMax - ram)} bytes for local variables. Maximum is ${f(ramMax)} bytes.` +
    (T.avr && ram <= ramMax && ram > ramMax * 0.75 ? '\nLow memory available, stability problems may occur.' : '');
  if (ram > ramMax) this.errors.push({ line: 0, col: 0, msg: `Not enough memory: global variables use ${f(ram)} bytes but this board only has ${f(ramMax)} bytes of RAM. Make arrays smaller, use F("…") for fixed texts, or use a board with more RAM.` });
  if (flash > flashMax) this.errors.push({ line: 0, col: 0, msg: `Sketch too big: it needs ${f(flash)} bytes of program storage but the maximum is ${f(flashMax)} bytes. Remove unused libraries, long texts or big tables.` });
  return { flashBytes: flash, ramBytes: ram, flashMax, ramMax, text };
};

// ---------- helpers ----------
function jsStr(bytes) {
  let s = '"';
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes.charCodeAt(i);
    if (c === 34) s += '\\"'; else if (c === 92) s += '\\\\';
    else if (c < 32 || c === 127 || c === 0x2028 || c === 0x2029) s += '\\x' + c.toString(16).padStart(2, '0');
    else s += bytes[i];
  }
  return s + '"';
}
function typedCtor(t) {
  if (t.k === 'enum') return 'Int32Array';
  if (t.k === 'float') return t.bits === 32 ? 'Float32Array' : 'Float64Array';
  if (t.k !== 'int') return null;
  switch (t.bits) {
    case 8: return t.signed ? 'Int8Array' : 'Uint8Array';
    case 16: return t.signed ? 'Int16Array' : 'Uint16Array';
    case 32: return t.signed ? 'Int32Array' : 'Uint32Array';
    default: return t.signed ? 'BigInt64Array' : 'BigUint64Array';
  }
}
function numKind(t) {
  if (t.k === 'float') return t.bits === 32 ? 'f4' : 'f8';
  return `${t.signed ? 'i' : 'u'}${t.bits / 8}`;
}
const decayType = t => (t.k === 'arr' ? ptr(t.of) : t);
function autoType(t) {
  if (t.k === 'arr') return ptr(t.of);
  if (t.k === 'fnset') return ptr(fnType(t.sym.fns[0]));
  return noConst(t.alias ? t : t);
}
// C spelling of a type for libraries ('int', 'unsigned long', 'uint8_t', 'float', 'char*' …)
const C_NAMES = { 'long int': 'long', 'long unsigned int': 'unsigned long', 'short int': 'short', 'short unsigned int': 'unsigned short',
  'long long int': 'long long', 'long long unsigned int': 'unsigned long long' };
function cTypeName(t) {
  if (t.k === 'int' || t.k === 'float') return t.alias || C_NAMES[t.name] || t.name;
  if (t.k === 'arr') return `${cTypeName(t.of)}*`;
  if (t.k === 'ptr') return `${cTypeName(t.to)}*`;
  if (t.k === 'enum') return 'int';
  return tyStr(noConst(t));
}
// C spelling of a callback parameter for libraries ('const uint8_t*', 'int', 'const String&')
function cbTypeName(t, ref) {
  if (t.k === 'ptr') return `${t.to.cst ? 'const ' : ''}${cTypeName(noConst(t.to))}*`;
  return `${t.cst ? 'const ' : ''}${cTypeName(noConst(t))}${ref ? '&' : ''}`;
}
// field type for $ctypes: 'int', 'float', 'char[10]', 'int[2][3]', 'struct Point', or a library class name
function fieldCType(t) {
  let dims = '';
  while (t.k === 'arr') { dims += `[${t.n}]`; t = t.of; }
  if (t.k === 'struct') return `struct ${t.name}${dims}`;
  if (t.k === 'lib') return t.name + dims;
  return cTypeName(t) + dims;
}
function fnType(f) { return { k: 'fn', ret: f.ret, params: f.params.map(p => p.ty), variadic: f.variadic }; }
function exprText(n) {
  if (!n) return '';
  switch (n.k) {
    case 'id': return n.name;
    case 'num': return n.text;
    case 'str': return JSON.stringify(n.v);
    case 'chr': return `'${String.fromCharCode(n.v)}'`;
    case 'mem': return `${exprText(n.a)}${n.arrow ? '->' : '.'}${n.name}`;
    case 'idx': return `${exprText(n.a)}[${exprText(n.i)}]`;
    case 'call': return `${exprText(n.f)}(${n.args.map(exprText).join(', ')})`;
    case 'qual': return `${n.scope}::${n.name}`;
    case 'un': return `${n.op}${exprText(n.a)}`;
    case 'bin': return `${exprText(n.a)} ${n.op} ${exprText(n.b)}`;
    case 'this': return 'this';
    default: return '…';
  }
}
const indent = lines => lines.map(l => '  ' + l).join('\n');
const indentLines = lines => lines.map(l => '  ' + l);
// struct fields keep their C names (libraries such as EEPROM.put walk the object's keys); names that clash with JS get a prefix
const JS_RESERVED = new Set(['constructor', '__proto__', 'prototype', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '$set', '$clone']);
const fieldJs = name => (JS_RESERVED.has(name) ? `$f_${name}` : name);
// helpers available while folding constants at compile time
const FOLD_H = {
  idiv: (a, b) => { if (b === 0) throw new Error('div0'); return a / b; },
  imod: (a, b) => { if (b === 0) throw new Error('div0'); return a % b; },
  ldiv: (a, b) => { if (b === 0n) throw new Error('div0'); return a / b; },
  lmod: (a, b) => { if (b === 0n) throw new Error('div0'); return a % b; },
  f2big: (x, s) => (s ? BigInt.asIntN(64, BigInt(Math.trunc(x) || 0)) : BigInt.asUintN(64, BigInt(Math.trunc(x) || 0))),
  num: v => +v,
};
