// R-lang — recursive-descent parser for the Arduino C++ subset. Produces a plain-object AST.
// Like GCC it must know which identifiers name types (`Foo * bar;` is a declaration when Foo is a type), so it
// tracks typedef/struct/class/enum names as it goes; library class names are passed in by the compiler.
// Syntax errors throw CompileError with GCC wording ("expected ';' before '}' token") at GCC's position:
// a missing token is reported right after the previous token when the next token is on a later line.
// C++ beyond C: classes with single inheritance (virtual / override / = 0, destructors), lambdas, std:: types with
// template arguments (std::vector<int>, std::function<void(int)>, StaticJsonDocument<200>) and `using namespace std`.

import { CompileError, tokDesc, tokEnd, errorAt, diagSite } from './lexer.js';

export const PRIM_TYPES = new Set(['void', 'bool', 'char', 'short', 'int', 'long', 'float', 'double', 'signed', 'unsigned', 'auto']);
export const TYPEDEF_NAMES = ['boolean', 'byte', 'word', 'size_t', 'int8_t', 'uint8_t', 'int16_t', 'uint16_t', 'int32_t', 'uint32_t',
  'int64_t', 'uint64_t', 'String', '__FlashStringHelper', 'uintptr_t', 'ssize_t'];
const QUALS = new Set(['const', 'static', 'volatile', 'extern', 'inline', 'constexpr', 'register', 'PROGMEM', 'virtual', 'mutable']);
const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
const BIN_LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
// names in namespace std that name types (the compiler decides which ones it supports)
const STD_TYPES = new Set(['string', 'vector', 'function', 'array', 'map', 'unordered_map', 'set', 'pair', 'tuple', 'list', 'deque', 'queue',
  'stack', 'unique_ptr', 'shared_ptr', 'optional', 'variant', 'atomic', 'mutex', 'thread', 'ostream', 'istream', 'stringstream']);
const STD_PLAIN = new Set(['size_t', 'int8_t', 'uint8_t', 'int16_t', 'uint16_t', 'int32_t', 'uint32_t', 'int64_t', 'uint64_t', 'uintptr_t']);
const KEYWORDS = new Set(['if', 'else', 'while', 'for', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return', 'goto',
  'struct', 'class', 'enum', 'union', 'typedef', 'sizeof', 'new', 'delete', 'this', 'true', 'false', 'nullptr', 'template',
  'namespace', 'using', 'operator', 'public', 'private', 'protected', 'friend', 'static_cast', 'reinterpret_cast', 'const_cast']);

export function parse(tokens, { typeNames = [], hintType = () => '' } = {}) {
  const types = new Set([...TYPEDEF_NAMES, ...typeNames]);
  let usingStd = false;     // after `using namespace std;` string, vector … name std types
  const isStdName = k => usingStd && peek(k).t === 'id' && STD_TYPES.has(peek(k).v) && !types.has(peek(k).v);
  let p = 0;
  const peek = (k = 0) => tokens[Math.min(p + k, tokens.length - 1)];
  const next = () => tokens[p++];
  const is = (v, k = 0) => { const t = peek(k); return (t.t === 'op' || t.t === 'id') && t.v === v; };
  const isOp = (v, k = 0) => peek(k).t === 'op' && peek(k).v === v;
  // errors go where GCC puts them (lexer.js diagSite: inside a #define when the token came from its body, with notes)
  const fail = (t, msg) => { throw errorAt(t, msg); };
  // a node's place: line/col where the sketch uses it, plus the macro trace of its token for diagSite
  const pos = t => (t.mx ? { line: t.line, col: t.col, org: t.org, mx: t.mx } : { line: t.line, col: t.col });
  const setPos = (o, t) => { delete o.org; delete o.mx; Object.assign(o, pos(t)); };
  // "… before Y": GCC names Y after macro expansion (OUTPUT is `#define OUTPUT 0x1`, so it says "numeric constant") and
  // adds the note "in expansion of macro 'OUTPUT'". The message names that macro in brackets (diagSite's `macro`, with a
  // hint when one is likely); the error itself carries all of GCC's notes with their own places (CompileError.notes).
  const before = (t, hint = '') => {
    const mac = t?.mac && t.t !== 'eof' ? diagSite(t).macro : '';
    const extra = [mac ? `in expansion of macro '${mac}'` : '', hint].filter(Boolean);
    return `before ${tokDesc(t)}${extra.length ? ` (${extra.join('; ')})` : ''}`;
  };
  const failBefore = (t, what, hint) => fail(t, `${what} ${before(t, hint)}`);

  // GCC places "expected X before Y" after the previous token when Y starts a later line.
  // `what` is one token (quoted here) or an already quoted list such as "',' or ';'".
  function missing(what, hint = '') {
    const t = peek(), prev = tokens[p - 1];
    const w = what.length > 1 && what.startsWith("'") ? what : `'${what}'`;
    if (t.t === 'eof') {
      // at the last token where the sketch has it (GCC reports the end of the file, never inside a #define)
      if (what === '}') { const e = prev || t; throw new CompileError(e.line, e.col, "expected '}' at end of input"); }
      const e = prev ? tokEnd(prev) : t;
      throw new CompileError(e.line, e.col, `expected ${w} at end of input`);
    }
    if (prev && t.line > prev.line) { const e = tokEnd(prev); throw new CompileError(e.line, e.col, `expected ${w} ${before(t)}`, diagSite(t).notes); }
    fail(t, `expected ${w} ${before(t, hint)}`);
  }
  const expect = v => { if (!isOp(v)) missing(v); return next(); };
  const eat = v => (isOp(v) ? next() : null);

  const isTypeName = name => types.has(name) || PRIM_TYPES.has(name);
  // does a declaration start here?
  function startsDecl(k = 0) {
    const t = peek(k);
    if (t.t !== 'id') return false;
    if (QUALS.has(t.v) || ['struct', 'class', 'enum', 'union', 'typedef', 'using'].includes(t.v)) return true;
    if (t.v === 'std' && isOp('::', k + 1) && peek(k + 2).t === 'id' && (STD_TYPES.has(peek(k + 2).v) || STD_PLAIN.has(peek(k + 2).v))) return !isOp('(', k + 3);
    if (isStdName(k)) return isOp('<', k + 1) || (t.v === 'string' && (peek(k + 1).t === 'id' || isOp('&', k + 1) || isOp('*', k + 1)));
    // int(x) is a functional cast, void (*callback)(int) declares a function pointer
    if (PRIM_TYPES.has(t.v)) return !(t.v !== 'auto' && isOp('(', k + 1) && !isOp('*', k + 2) && !['unsigned', 'signed', 'long', 'short'].includes(t.v));
    if (types.has(t.v)) return !(isOp('(', k + 1) || isOp('::', k + 1) || isOp('.', k + 1) || isOp('{', k + 1) || isOp('->', k + 1) || isOp(')', k + 1) || isOp(';', k + 1));
    return false;
  }

  function skipAttribute() {
    while (is('__attribute__')) {
      next(); expect('('); let depth = 1;
      while (depth && peek().t !== 'eof') { const t = next(); if (t.v === '(') depth++; else if (t.v === ')') depth--; }
    }
  }

  // ---- type specifiers ----
  function parseSpec(opts = {}) {
    const t0 = peek();
    const s = { ...pos(t0), base: null, longs: 0, unsigned: false, signed: false, short: false };
    for (;;) {
      skipAttribute();
      const t = peek();
      if (t.t !== 'id') break;
      if (QUALS.has(t.v)) { next(); s[t.v === 'PROGMEM' ? 'progmem' : t.v] = true; continue; }
      if (t.v === 'unsigned') { next(); s.unsigned = true; continue; }
      if (t.v === 'signed') { next(); s.signed = true; continue; }
      if (t.v === 'short') { next(); s.short = true; continue; }
      if (t.v === 'long') { next(); s.longs++; continue; }
      if (s.base) break;
      if (t.v === 'struct' || t.v === 'class' || t.v === 'union') {
        if (t.v === 'union') fail(t, "'union' is not supported in this simulator: use a struct instead");
        if (peek(1).t === 'id' && !isOp('{', 2) && !isOp(':', 2)) { next(); const nt = next(); types.add(nt.v); s.base = nt.v; s.tag = true; continue; }
        s.def = parseStruct(); s.base = s.def.name; continue;
      }
      if (t.v === 'enum') { s.def = parseEnum(); s.base = s.def.name; continue; }
      if (PRIM_TYPES.has(t.v)) { next(); s.base = t.v; continue; }
      if (s.unsigned || s.signed || s.short || s.longs) break;
      // std::string, std::vector<T>, std::function<R(A…)> (also without std:: after `using namespace std;`)
      const stdName = t.v === 'std' && isOp('::', 1) && peek(2).t === 'id' ? peek(2).v : usingStd && STD_TYPES.has(t.v) && !types.has(t.v) ? t.v : null;
      if (stdName !== null) {
        if (t.v === 'std') { next(); next(); }
        const nt = next();
        if (STD_PLAIN.has(stdName)) { s.base = stdName; continue; }
        if (!STD_TYPES.has(stdName)) fail(nt, `'${stdName}' in namespace 'std' does not name a type`);
        s.base = `std::${stdName}`; s.std = { ...pos(nt) };
        if (isOp('<')) s.tmpl = parseTmplArgs();
        continue;
      }
      if (types.has(t.v)) {
        if (isOp('::', 1) && peek(2).t === 'id' && types.has(`${t.v}::${peek(2).v}`)) { next(); next(); s.base = `${t.v}::${next().v}`; continue; }
        next(); s.base = t.v;
        // template arguments of a library class: StaticJsonDocument<200> doc;
        if (isOp('<')) s.tmpl = parseTmplArgs();
        continue;
      }
      break;
    }
    if (!s.base) {
      if (s.unsigned || s.signed || s.short || s.longs) s.base = 'int';
      else if (!opts.optional) {
        const t = peek();
        if (t.t === 'id' && !KEYWORDS.has(t.v)) fail(t, `'${t.v}' does not name a type${hintType(t.v)}`);
        failBefore(t, `expected type-specifier`);
      } else return null;
    }
    if (s.base === 'double' && s.longs) s.longs = 0; // long double == double
    return s;
  }

  // <T, 3, void(int)>: types or constant expressions; a closing '>>' is split like C++11 does
  function parseTmplArgs() {
    expect('<');
    const args = [];
    if (!isOp('>') && !isOp('>>')) {
      for (;;) {
        const at = peek();
        if (startsDecl() || (at.t === 'id' && (PRIM_TYPES.has(at.v) || types.has(at.v) || isStdName(0)))) args.push({ ty: parseTypeAst(), ...pos(at) });
        else args.push({ e: parseBin(7), ...pos(at) });
        if (!eat(',')) break;
      }
    }
    if (isOp('>>')) {
      const t = tokens[p];
      tokens.splice(p, 1, { ...t, v: '>', s: '>', len: 1 }, { ...t, v: '>', s: '>', col: t.col + 1, len: 1, sp: false });
    }
    expect('>');
    return args;
  }

  // ---- declarators ----
  function parseDeclarator(abstract = false) {
    const d = { ptr: 0, ref: false, name: null, dims: [], fn: null, fnptr: null, ptrConst: false };
    const t0 = peek();
    setPos(d, t0);
    for (;;) {
      skipAttribute();
      if (isOp('*')) { next(); d.ptr++; while (is('const') || is('volatile')) { next(); d.ptrConst = true; } continue; }
      if (isOp('&') || isOp('&&')) { next(); d.ref = true; continue; }
      break;
    }
    if (isOp('(') && isOp('*', 1)) {
      // function pointer: (*name[dims])(params)
      next(); next();
      const inner = { dims: [] };
      if (peek().t === 'id') { const nt = next(); inner.name = nt.v; setPos(inner, nt); }
      while (isOp('[')) { next(); inner.dims.push(isOp(']') ? null : parseAssign()); expect(']'); }
      expect(')');
      // int (*row)[3]: a pointer to a whole array row
      if (isOp('[')) fail(peek(), `a pointer to an array, like ${inner.name ? `(*${inner.name})` : '(*p)'}[…], is not supported in this simulator: use a plain pointer to the first element (int *p = &grid[0][0]; p[r * COLS + c]) or index the 2D array itself`);
      expect('(');
      const fp = parseParams();
      d.fnptr = { params: fp.params, variadic: fp.variadic, retPtr: d.ptr };
      d.ptr = 0;
      d.name = inner.name ?? null; d.dims = inner.dims;
      if (inner.name) setPos(d, inner);
      return d;
    }
    if (peek().t === 'id' && !KEYWORDS.has(peek().v)) {
      const nt = next();
      d.name = nt.v; setPos(d, nt);
      if (isOp('::') && (peek(1).t === 'id' || isOp('~', 1))) {
        next();
        if (eat('~')) { d.dtor = true; d.cls = nt.v; d.name = next().v; }
        else { d.cls = nt.v; const mt = next(); d.name = mt.v; setPos(d, mt); }
      }
    } else if (!abstract) {
      const t = peek();
      if (t.t === 'id' && KEYWORDS.has(t.v)) fail(t, `expected unqualified-id before '${t.v}'`);
      failBefore(t, `expected unqualified-id`);
    }
    skipAttribute();
    if (isOp('(') && d.name !== null) {
      // function declarator unless it looks like constructor arguments: T x(1, 2)
      if (looksLikeParams()) {
        next(); const fp = parseParams(); d.fn = fp.params; d.variadic = fp.variadic;
        // trailing qualifiers: const, override, final, noexcept
        while (is('const') || is('override') || is('final') || is('noexcept')) { const q = next(); if (q.v === 'override' || q.v === 'final') d.override = { kw: q.v, ...pos(q) }; }
      }
    } else if (isOp('(') && abstract && d.name === null && looksLikeParams()) {
      next(); const fp = parseParams(); d.fn = fp.params; d.variadic = fp.variadic;
    }
    while (isOp('[')) { next(); d.dims.push(isOp(']') ? null : parseAssign()); expect(']'); }
    skipAttribute();
    if (is('PROGMEM')) { next(); d.progmem = true; }
    return d;
  }

  // after a declarator name: is "(" the start of a parameter list (function) or of constructor arguments?
  function looksLikeParams() {
    if (!isOp('(')) return false;
    if (isOp(')', 1)) return true;
    if (isOp('...', 1)) return true;
    // Servo-style objects built from a class constant: AccelStepper s(AccelStepper::DRIVER, 3, 4);
    if (peek(1).t === 'id' && isOp('::', 2) && !startsDecl(1)) return false;
    return startsDecl(1) || (peek(1).t === 'id' && (PRIM_TYPES.has(peek(1).v) || types.has(peek(1).v)) && !isOp('(', 2));
  }

  function parseParams() {
    const params = [];
    let variadic = false;
    if (eat(')')) return { params, variadic };
    if (is('void') && isOp(')', 1)) { next(); next(); return { params, variadic }; }
    for (;;) {
      if (isOp('...')) { next(); variadic = true; break; }
      const spec = parseSpec();
      const d = parseDeclarator(true);
      let def = null;
      if (eat('=')) def = parseAssign();
      params.push({ spec, d, def, line: spec.line, col: spec.col });
      if (!eat(',')) break;
    }
    expect(')');
    return { params, variadic };
  }

  function parseTypeAst() {
    const spec = parseSpec();
    const d = parseDeclarator(true);
    return { spec, d };
  }

  // ---- struct / class / enum ----
  function parseStruct() {
    const kw = next();
    let name = null;
    if (peek().t === 'id' && !isOp('{') ) name = next().v;
    const node = { k: 'struct', kw: kw.v, name: name || `__anon${p}`, anon: !name, members: [], base: null, ...pos(kw) };
    types.add(node.name);
    if (eat(':')) {
      // single inheritance: class Derived : public Base { … } (Base may be a library callback class)
      const bases = [];
      for (;;) {
        let access = kw.v === 'class' ? 'private' : 'public';
        while (is('public') || is('private') || is('protected') || is('virtual')) { const a = next(); if (a.v !== 'virtual') access = a.v; }
        const bt = peek();
        if (bt.t !== 'id' || !types.has(bt.v)) {
          if (bt.t === 'id' && !KEYWORDS.has(bt.v)) fail(bt, `expected class-name before ${tokDesc(peek(1))} ('${bt.v}' is not a known class${hintType(bt.v)})`);
          failBefore(bt, `expected class-name`);
        }
        next();
        if (isOp('<')) fail(peek(), `deriving from a template class is not supported in this simulator`);
        bases.push({ name: bt.v, access, ...pos(bt) });
        if (!eat(',')) break;
      }
      if (bases.length > 1) fail(bases[1], `multiple inheritance is not supported in this simulator: derive ${name} from one class and keep the other one as a member`);
      node.base = bases[0];
    }
    expect('{');
    let access = kw.v === 'class' ? 'private' : 'public';
    while (!isOp('}')) {
      if (peek().t === 'eof') missing('}');
      const t = peek();
      if (['public', 'private', 'protected'].includes(t.v) && isOp(':', 1)) { next(); next(); access = t.v; continue; }
      if (eat(';')) continue;
      let virt = false;
      while (is('explicit') || is('virtual')) { if (next().v === 'virtual') virt = true; }
      const mt = peek();
      if (mt.v === 'friend' || mt.v === 'template') fail(mt, `'${mt.v}' is not supported inside a ${kw.v} in this simulator`);
      if (mt.v === 'operator' || (startsDecl() && tokens.slice(p, p + 6).some(x => x.v === 'operator'))) fail(mt, 'operator overloading is not supported in this simulator: write a normal method instead (for example bool equals(const Point &other))');
      if (mt.v === 'enum') { const e = parseEnum(); node.members.push({ k: 'enum', def: e }); eat(';'); continue; }
      if (mt.v === 'typedef' || mt.v === 'using') { node.members.push(parseTypedef()); continue; }
      // destructor
      if (isOp('~')) {
        const tt = next();
        const nt = next();
        if (nt.v !== node.name) fail(nt, `declaration of '~${nt.v}' as member of '${node.name}'`);
        expect('('); expect(')');
        while (is('override') || is('noexcept') || is('final')) next();
        const m = { k: 'method', dtor: true, name: `~${node.name}`, params: [], access, virtual: virt, body: null, ...pos(tt) };
        if (isOp('{')) m.body = parseBlock();
        else { if (eat('=')) next(); expect(';'); }
        node.members.push(m);
        continue;
      }
      // constructor
      if (mt.v === node.name && isOp('(', 1)) {
        next(); next();
        const fp = parseParams();
        const m = { k: 'method', ctor: true, name: node.name, params: fp.params, access, inits: [], body: null, ...pos(mt) };
        if (eat(':')) m.inits = parseCtorInits();
        if (isOp('{')) m.body = parseBlock();
        else { if (eat('=')) next(); expect(';'); }
        node.members.push(m);
        continue;
      }
      const spec = parseSpec();
      for (;;) {
        const d = parseDeclarator();
        if (d.fn) {
          const m = { k: 'method', name: d.name, spec, d, params: d.fn, access, isStatic: !!spec.static, virtual: virt || !!spec.virtual, override: d.override || null, body: null, line: d.line, col: d.col };
          if (isOp('{')) { m.body = parseBlock(); node.members.push(m); break; }
          // = 0 (pure virtual), = default, = delete
          if (eat('=')) { const v = next(); if (v.t === 'num' && v.v.v === 0n) m.pure = true; }
          node.members.push(m);
        } else {
          if (isOp(':') && !isOp('::')) fail(peek(), 'bit-fields are not supported in this simulator: use a normal int member');
          let init = null;
          if (eat('=')) init = isOp('{') ? parseInitList() : parseAssign();
          else if (isOp('{')) init = parseInitList();
          node.members.push({ k: 'field', spec, d, init, access, isStatic: !!spec.static, line: d.line, col: d.col });
        }
        if (eat(',')) continue;
        expect(';');
        break;
      }
    }
    next();
    return node;
  }

  function parseCtorInits() {
    const inits = [];
    do {
      const nt = next();
      if (nt.t !== 'id') failBefore(nt, `expected identifier`);
      let args;
      if (isOp('{')) { const il = parseInitList(); args = il.items; }
      else { expect('('); args = parseArgs(); }
      inits.push({ name: nt.v, args, ...pos(nt) });
    } while (eat(','));
    return inits;
  }

  function parseEnum() {
    const kw = next();
    let scoped = false;
    if (is('class') || is('struct')) { next(); scoped = true; }
    let name = null;
    if (peek().t === 'id') name = next().v;
    const node = { k: 'enum', name: name || `__anonenum${p}`, anon: !name, scoped, items: [], base: null, ...pos(kw) };
    types.add(node.name);
    if (eat(':')) node.base = parseSpec();
    if (!isOp('{')) return node;
    next();
    while (!isOp('}')) {
      const nt = next();
      if (nt.t !== 'id') failBefore(nt, `expected identifier`);
      let value = null;
      if (eat('=')) value = parseAssign();
      node.items.push({ name: nt.v, value, ...pos(nt) });
      if (!eat(',')) break;
    }
    expect('}');
    return node;
  }

  function parseTypedef() {
    const t = next();
    if (t.v === 'using') {
      const nt = next();
      if (nt.v === 'namespace') {
        const ns = next();
        if (ns.v === 'std') usingStd = true;
        expect(';');
        return { k: 'empty' };
      }
      expect('=');
      const ty = parseTypeAst();
      expect(';');
      types.add(nt.v);
      return { k: 'typedef', spec: ty.spec, d: { ...ty.d, name: nt.v }, ...pos(t) };
    }
    const spec = parseSpec();
    const ds = [];
    do { const d = parseDeclarator(); types.add(d.name); ds.push(d); } while (eat(','));
    expect(';');
    return { k: 'typedef', spec, ds, d: ds[0], ...pos(t) };
  }

  // ---- expressions ----
  function parseArgs() {
    const args = [];
    if (eat(')')) return args;
    for (;;) {
      args.push(parseAssign());
      if (eat(',')) continue;
      if (!isOp(')')) {
        // two arguments side by side on one line (pinMode(13 OUTPUT)): most likely a forgotten comma
        const t = peek(), prev = tokens[p - 1];
        const another = ['id', 'num', 'str', 'chr'].includes(t.t) && t.line === prev.line && !(t.t === 'id' && KEYWORDS.has(t.v) && !['true', 'false', 'this', 'nullptr', 'sizeof', 'new'].includes(t.v));
        missing(')', another ? "is a ',' missing before it?" : '');
      }
      next();
      return args;
    }
  }

  function parseInitList() {
    const t = expect('{');
    const items = [];
    while (!isOp('}')) {
      if (isOp('.') && peek(1).t === 'id' && isOp('=', 2)) { next(); const f = next().v; next(); items.push({ ...(isOp('{') ? parseInitList() : parseAssign()), field: f }); }
      else items.push(isOp('{') ? parseInitList() : parseAssign());
      if (!eat(',')) break;
    }
    expect('}');
    return { k: 'init', items, ...pos(t) };
  }

  function parseExpr() {
    let e = parseAssign();
    while (isOp(',')) { const t = next(); e = { k: 'comma', a: e, b: parseAssign(), ...pos(t) }; }
    return e;
  }

  function parseAssign() {
    const t0 = peek();
    const c = parseCond();
    if (peek().t === 'op' && ASSIGN_OPS.has(peek().v)) {
      const op = next();
      const rhs = isOp('{') ? parseInitList() : parseAssign();
      return { k: 'asg', op: op.v, a: c, b: rhs, ...pos(op), start: pos(t0) };
    }
    return c;
  }

  function parseCond() {
    const c = parseBin(0);
    if (isOp('?')) {
      const t = next();
      const a = parseExpr();
      if (!isOp(':')) missing(':');
      next();
      const b = parseAssign();
      return { k: 'cond', c, a, b, ...pos(t) };
    }
    return c;
  }

  function parseBin(lvl) {
    if (lvl >= BIN_LEVELS.length) return parseUnary();
    let a = parseBin(lvl + 1);
    while (peek().t === 'op' && BIN_LEVELS[lvl].includes(peek().v)) {
      const op = next();
      a = { k: 'bin', op: op.v, a, b: parseBin(lvl + 1), ...pos(op) };
    }
    return a;
  }

  function isCastAhead() {
    if (!isOp('(')) return false;
    const t = peek(1);
    if (t.t !== 'id') return false;
    if (t.v === 'const' || t.v === 'unsigned' || t.v === 'signed' || t.v === 'struct' || t.v === 'volatile') return true;
    if (PRIM_TYPES.has(t.v) || types.has(t.v)) {
      // (Type) / (Type*) / (Type&) — but not (String(x)) or (Foo::bar)
      let k = 2;
      while (isOp('*', k) || isOp('&', k) || is('const', k)) k++;
      if (PRIM_TYPES.has(t.v) && (is('long', k - 0) || is('int', k) || is('char', k) || is('short', k))) return true;
      return isOp(')', k);
    }
    return false;
  }

  function parseUnary() {
    const t = peek();
    if (t.t === 'op') {
      if (t.v === '++' || t.v === '--') { next(); return { k: 'un', op: t.v, a: parseUnary(), ...pos(t) }; }
      if (['-', '+', '!', '~', '*', '&'].includes(t.v)) { next(); return { k: 'un', op: t.v, a: parseUnary(), ...pos(t) }; }
      if (t.v === '(' && isCastAhead()) {
        next();
        const ty = parseTypeAst();
        expect(')');
        if (isOp('{')) return { k: 'ctor', ty, args: parseInitList().items, brace: true, ...pos(t) };
        return { k: 'cast', ty, a: parseUnary(), style: 'c', ...pos(t) };
      }
    }
    if (t.t === 'id') {
      if (t.v === 'sizeof') {
        next();
        if (isOp('(') && (startsDecl(1) || (peek(1).t === 'id' && (PRIM_TYPES.has(peek(1).v) || types.has(peek(1).v)) && !isOp('(', 2) && !isOp('[', 2) && !isOp('.', 2)))) {
          next(); const ty = parseTypeAst(); expect(')');
          return { k: 'sizeof', ty, ...pos(t) };
        }
        return { k: 'sizeof', a: parseUnary(), ...pos(t) };
      }
      if (t.v === 'new') {
        next();
        const spec = parseSpec();
        const d = parseDeclarator(true);
        const node = { k: 'new', ty: { spec, d }, args: [], n: null, ...pos(t) };
        // new int[n]: the declarator took "[n]" as an array size; it is the element count
        if (d.dims.length) node.n = d.dims.shift();
        else if (eat('(')) node.args = parseArgs();
        return node;
      }
      if (t.v === 'delete') { next(); if (eat('[')) expect(']'); return { k: 'delete', a: parseUnary(), ...pos(t) }; }
      if (['static_cast', 'reinterpret_cast', 'const_cast', 'dynamic_cast'].includes(t.v)) {
        next(); expect('<'); const ty = parseTypeAst(); expect('>'); expect('(');
        const a = parseExpr(); expect(')');
        return parsePostfix({ k: 'cast', ty, a, style: 'static', ...pos(t) });
      }
    }
    return parsePostfix(parsePrimary());
  }

  // `name<args>(` template arguments for known library calls (FastLED.addLeds<WS2812B, 6, GRB>(…))
  function tryTemplateArgs() {
    if (!isOp('<')) return null;
    let depth = 0, k = 0;
    for (; k < 64; k++) {
      const t = peek(k);
      if (t.t === 'eof' || (t.t === 'op' && [';', '{', '}', '&&', '||'].includes(t.v))) return null;
      if (t.v === '<' && t.t === 'op') depth++;
      if (t.v === '>' && t.t === 'op') { depth--; if (!depth) break; }
      if (t.v === '>>' && t.t === 'op') return null;
    }
    if (depth || !isOp('(', k + 1)) return null;
    next();
    const args = [];
    while (!isOp('>')) {
      const at = peek();
      if (at.t === 'id' && (isOp(',', 1) || isOp('>', 1)) && !KEYWORDS.has(at.v)) { next(); args.push({ k: 'tname', name: at.v, ...pos(at) }); }
      else if (startsDecl()) { const ty = parseTypeAst(); args.push({ k: 'tname', name: ty.spec.base, ty, ...pos(at) }); }
      else args.push(parseBin(7));
      if (!eat(',')) break;
    }
    expect('>');
    return args;
  }

  function parsePostfix(e) {
    for (;;) {
      const t = peek();
      if (t.t !== 'op') return e;
      if (t.v === '[') { next(); const i = parseExpr(); expect(']'); e = { k: 'idx', a: e, i, ...pos(t) }; continue; }
      if (t.v === '(') { next(); const args = parseArgs(); e = { k: 'call', f: e, args, ...pos(t) }; continue; }
      if (t.v === '.' || t.v === '->') {
        next();
        const nt = next();
        if (nt.t !== 'id') failBefore(nt, `expected unqualified-id`);
        const m = { k: 'mem', a: e, name: nt.v, arrow: t.v === '->', ...pos(nt) };
        const tmpl = tryTemplateArgs();
        if (tmpl) m.tmpl = tmpl;
        e = m; continue;
      }
      if (t.v === '++' || t.v === '--') { next(); e = { k: 'post', op: t.v, a: e, ...pos(t) }; continue; }
      return e;
    }
  }

  function parsePrimary() {
    const t = peek();
    if (isOp('[')) return parseLambda();
    if (t.t === 'num') { next(); return { k: 'num', ...t.v, text: t.s, ...pos(t) }; }
    if (t.t === 'str') {
      let v = '';
      while (peek().t === 'str') v += next().v;
      return { k: 'str', v, ...pos(t) };
    }
    if (t.t === 'chr') { next(); return { k: 'chr', v: t.v, multi: t.multi, ...pos(t) }; }
    if (t.t === 'op' && t.v === '(') {
      next();
      const e = parseExpr();
      if (!isOp(')')) missing(')');
      next();
      return { ...e, paren: true };
    }
    if (t.t === 'op' && t.v === '{') return parseInitList();
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') { next(); return { k: 'bool', v: t.v === 'true' ? 1 : 0, ...pos(t) }; }
      if (t.v === 'nullptr') { next(); return { k: 'nullptr', ...pos(t) }; }
      if (t.v === 'this') { next(); return { k: 'this', ...pos(t) }; }
      // functional cast / constructor call: int(x), String(5), CRGB(1, 2, 3), Point{1, 2}
      if ((PRIM_TYPES.has(t.v) || types.has(t.v)) && (isOp('(', 1) || isOp('{', 1)) && t.v !== 'auto') {
        next();
        const ty = { spec: { base: t.v, ...pos(t), longs: 0 }, d: { ptr: 0, dims: [] } };
        if (isOp('{')) return { k: 'ctor', ty, args: parseInitList().items, brace: true, ...pos(t) };
        next();
        return { k: 'ctor', ty, args: parseArgs(), ...pos(t) };
      }
      if (KEYWORDS.has(t.v) && !['operator'].includes(t.v)) fail(t, `expected primary-expression before '${t.v}'`);
      if (PRIM_TYPES.has(t.v) || (types.has(t.v) && !isOp('::', 1))) fail(t, `expected primary-expression before '${t.v}'`);
      next();
      if (isOp('::') && peek(1).t === 'id') {
        next();
        const nt = next();
        const q = { k: 'qual', scope: t.v, name: nt.v, ...pos(t) };
        // std::string::npos, Outer::Inner::VALUE
        while (isOp('::') && peek(1).t === 'id') { next(); q.scope = `${q.scope}::${q.name}`; q.name = next().v; }
        const tmpl = tryTemplateArgs();
        if (tmpl) q.tmpl = tmpl;
        return q;
      }
      const id = { k: 'id', name: t.v, ...pos(t) };
      const tmpl = tryTemplateArgs();
      if (tmpl) id.tmpl = tmpl;
      return id;
    }
    if (t.t === 'op' && t.v === '::' && peek(1).t === 'id') { next(); const nt = next(); return { k: 'id', name: nt.v, ...pos(nt) }; }
    if (t.t === 'eof') fail(tokens[p - 1] || t, 'expected primary-expression at end of input');
    failBefore(t, `expected primary-expression`);
  }

  // [captures](params) mutable -> ret { body }
  function parseLambda() {
    const t0 = expect('[');
    const node = { k: 'lambda', def: null, caps: [], params: [], variadic: false, mutable: false, ret: null, ...pos(t0) };
    while (!isOp(']')) {
      const ct = peek();
      if (isOp('&') && (isOp(',', 1) || isOp(']', 1))) { next(); node.def = '&'; }
      else if (isOp('=') && (isOp(',', 1) || isOp(']', 1))) { next(); node.def = '='; }
      else if (isOp('&') && peek(1).t === 'id') { next(); const id = next(); node.caps.push({ name: id.v, ref: true, ...pos(id) }); }
      else if (is('this')) { next(); node.caps.push({ name: 'this', ref: true, ...pos(ct) }); }
      else if (isOp('*') && is('this', 1)) { next(); next(); node.caps.push({ name: 'this', ref: false, ...pos(ct) }); }
      else if (ct.t === 'id' && !KEYWORDS.has(ct.v)) {
        next();
        const cap = { name: ct.v, ref: false, ...pos(ct) };
        if (eat('=')) cap.init = parseAssign();
        node.caps.push(cap);
      } else failBefore(ct, `expected ',' or ']'`);
      if (!eat(',')) break;
    }
    if (!isOp(']')) missing(']');
    next();
    if (eat('(')) { const fp = parseParams(); node.params = fp.params; node.variadic = fp.variadic; }
    while (is('mutable') || is('constexpr') || is('noexcept')) { if (next().v === 'mutable') node.mutable = true; }
    if (eat('->')) node.ret = parseTypeAst();
    if (!isOp('{')) failBefore(peek(), `expected '{'`);
    node.body = parseBlock();
    return node;
  }

  // ---- statements ----
  function parseBlock() {
    const t = expect('{');
    const body = [];
    while (!isOp('}')) {
      if (peek().t === 'eof') fail(peek(), "expected '}' at end of input");
      body.push(parseStatement());
    }
    const end = next();
    return { k: 'block', body, ...pos(t), endLine: end.line };
  }

  function parseCondParen(kw) {
    if (!isOp('(')) failBefore(peek(), `expected '('`);
    next();
    let c;
    if (startsDecl()) {
      // if (int x = f()) …
      const spec = parseSpec(); const d = parseDeclarator(); expect('=');
      c = { k: 'declcond', spec, d, init: parseAssign(), ...pos(kw) };
    } else c = parseExpr();
    if (!isOp(')')) missing(')');
    next();
    return c;
  }

  function parseStatement() {
    const t = peek();
    if (t.t === 'op') {
      if (t.v === '{') return parseBlock();
      if (t.v === ';') { next(); return { k: 'empty', ...pos(t) }; }
    }
    if (t.t === 'id') {
      switch (t.v) {
        case 'if': {
          next();
          const c = parseCondParen(t);
          const then = parseStatement();
          let els = null;
          if (is('else')) { next(); els = parseStatement(); }
          return { k: 'if', c, t: then, f: els, ...pos(t) };
        }
        case 'else': fail(t, "'else' without a previous 'if'"); break;
        case 'while': {
          next();
          const c = parseCondParen(t);
          return { k: 'while', c, body: parseStatement(), ...pos(t) };
        }
        case 'do': {
          next();
          const body = parseStatement();
          if (!is('while')) failBefore(peek(), `expected 'while'`);
          next();
          const c = parseCondParen(t);
          expect(';');
          return { k: 'do', c, body, ...pos(t) };
        }
        case 'for': {
          next();
          expect('(');
          let init = null;
          if (startsDecl()) {
            const spec = parseSpec();
            const d = parseDeclarator();
            if (isOp(':')) { next(); const e = parseExpr(); expect(')'); return { k: 'forin', spec, d, e, body: parseStatement(), ...pos(t) }; }
            init = parseDeclRest(spec, d, t);
          } else if (!eat(';')) { init = { k: 'expr', e: parseExpr(), ...pos(peek()) }; expect(';'); }
          const c = isOp(';') ? null : parseExpr();
          expect(';');
          const step = isOp(')') ? null : parseExpr();
          if (!isOp(')')) missing(')');
          next();
          return { k: 'for', init, c, step, body: parseStatement(), ...pos(t) };
        }
        case 'switch': {
          next();
          const c = parseCondParen(t);
          return { k: 'switch', c, body: parseStatement(), ...pos(t) };
        }
        case 'case': {
          next();
          const v = parseCond();
          let hi = null;
          if (isOp('...')) { next(); hi = parseCond(); }
          if (!isOp(':')) missing(':');
          next();
          return { k: 'case', v, hi, ...pos(t) };
        }
        case 'default':
          if (isOp(':', 1)) { next(); next(); return { k: 'default', ...pos(t) }; }
          break;
        case 'break': next(); expect(';'); return { k: 'break', ...pos(t) };
        case 'continue': next(); expect(';'); return { k: 'continue', ...pos(t) };
        case 'return': {
          next();
          const e = isOp(';') ? null : (isOp('{') ? parseInitList() : parseExpr());
          expect(';');
          return { k: 'return', e, ...pos(t) };
        }
        case 'goto': fail(t, "'goto' is not supported in this simulator: use a loop with break or a flag variable instead"); break;
        case 'typedef': case 'using': return parseTypedef();
        case 'template': fail(t, 'templates are not supported in this simulator: write the function for the type you need');
      }
      if (isOp(':', 1) && !KEYWORDS.has(t.v) && !types.has(t.v)) {
        next(); next();
        return { k: 'label', name: t.v, st: isOp('}') ? { k: 'empty', ...pos(t) } : parseStatement(), ...pos(t) };
      }
      if (startsDecl()) return parseDecl(false);
    }
    const e = parseExpr();
    expect(';');
    return { k: 'expr', e, ...pos(t) };
  }

  // declaration after the first declarator was read (shared by statements, for-init and top level)
  function parseDeclRest(spec, d, t0, top = false) {
    const items = [];
    for (;;) {
      if (d.fn && isOp('{')) {
        if (!top) fail(peek(), "a function-definition is not allowed here before '{' token");
        return { k: 'func', spec, d, body: parseBlock(), ...pos(t0) };
      }
      const item = { d, init: null, args: null };
      const bare = !isOp('=') && !isOp('(') && !isOp('{');
      if (eat('=')) item.init = isOp('{') ? parseInitList() : parseAssign();
      else if (isOp('(') && !d.fn) { next(); item.args = parseArgs(); }
      else if (isOp('{') && !d.fn) item.init = parseInitList();
      items.push(item);
      if (eat(',')) { d = parseDeclarator(); continue; }
      if (!isOp(';')) {
        const nt = peek();
        // GCC, at the next token: a declarator with no initializer may only be followed by '=', '(', '{', ',' or ';'
        // ("expected initializer before 'void'" for `Servo myServo` + a new line), one with an initializer by ',' or ';'
        // ("expected ',' or ';' before 'void'" for `int ledPin = 13` + a new line)
        if (bare) {
          if (nt.t === 'eof') { const e = tokEnd(tokens[p - 1]); throw new CompileError(e.line, e.col, 'expected initializer at end of input'); }
          failBefore(nt, 'expected initializer');
        }
        if (nt.t === 'eof') missing("',' or ';'");
        failBefore(nt, "expected ',' or ';'");
      }
      next();
      return { k: 'decl', spec, items, ...pos(t0) };
    }
  }

  function parseDecl(top) {
    const t0 = peek();
    if (is('typedef') || is('using')) return parseTypedef();
    const spec = parseSpec();
    if (eat(';')) return { k: 'decl', spec, items: [], ...pos(t0) };   // struct/enum definition only
    const d = parseDeclarator();
    return parseDeclRest(spec, d, t0, top);
  }

  // ---- top level ----
  const program = [];
  while (peek().t !== 'eof') {
    const t = peek();
    if (eat(';')) continue;
    if (isOp('}')) fail(t, "expected declaration before '}' token");
    if (t.t === 'id' && t.v === 'template') fail(t, 'templates are not supported in this simulator: write the function for the type you need');
    if (t.t === 'id' && t.v === 'namespace') fail(t, 'namespaces are not supported in this simulator');
    if (t.t === 'id' && t.v === 'extern' && peek(1).t === 'str') { next(); next(); if (isOp('{')) { next(); continue; } continue; }
    // out-of-class constructor: Foo::Foo(…) : a(1) { … }
    if (t.t === 'id' && types.has(t.v) && isOp('::', 1) && peek(2).v === t.v && isOp('(', 3)) {
      next(); next(); next(); next();
      const fp = parseParams();
      const node = { k: 'ctordef', cls: t.v, params: fp.params, inits: [], ...pos(t) };
      if (eat(':')) node.inits = parseCtorInits();
      node.body = parseBlock();
      program.push(node);
      continue;
    }
    if (t.t === 'id' && types.has(t.v) && isOp('::', 1) && isOp('~', 2)) {
      next(); next(); next(); next(); expect('('); expect(')'); parseBlock(); continue;
    }
    if (t.t === 'id' && !startsDecl()) {
      if (KEYWORDS.has(t.v)) fail(t, `expected unqualified-id before '${t.v}'`);
      fail(t, `'${t.v}' does not name a type${hintType(t.v)}`);
    }
    if (t.t !== 'id') failBefore(t, `expected unqualified-id`);
    program.push(parseDecl(true));
  }
  // after `using namespace std;` unqualified calls may name std functions (to_string, stoi, swap, sort)
  program.usingStd = usingStd;
  return program;
}
