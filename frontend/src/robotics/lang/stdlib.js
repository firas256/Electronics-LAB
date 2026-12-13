// R-lang — compile side of the small part of the C++ standard library that ESP32 / ESP8266 / RP2040 sketches use:
// std::string (BLE values, text handling), std::vector (lists of servos, readings, clients), iterators from
// begin()/end(), std::to_string / stoi / stof, std::sort, std::swap. The AVR core has none of these (types.js / preprocess.js
// report that). Runtime helpers are in runtime.js (H.s… for strings, H.v… for vectors).
//
// Values: std::string is the same immutable JS byte string as String (but the two do not convert into each other,
// like on the real toolchain); std::vector<T> is a plain JS array of T values (no spare slot); an iterator is the
// element index, its type remembers the vector it walks ({ k: 'iter', of, vec }).

import { ptr, withConst, isInt, isCStr, isArith, noConst, sameType, tyStr, q } from './types.js';

const STD_STRING_METHODS = ['length', 'size', 'empty', 'c_str', 'data', 'substr', 'find', 'rfind', 'find_first_of', 'find_last_of', 'append',
  'push_back', 'pop_back', 'clear', 'at', 'compare', 'erase', 'insert', 'replace', 'front', 'back', 'reserve', 'capacity'];
const VECTOR_METHODS = ['push_back', 'emplace_back', 'pop_back', 'size', 'empty', 'clear', 'at', 'front', 'back', 'reserve', 'resize', 'capacity',
  'insert', 'erase', 'begin', 'end', 'data', 'assign'];
// Arduino String methods people try on a std::string, and what to write instead
const ARDUINO_ONLY = { toInt: 'std::stoi(s) or atoi(s.c_str())', toFloat: 'std::stof(s)', indexOf: 's.find(…)', substring: 's.substr(start, count)',
  charAt: 's[i] or s.at(i)', equals: 's == "…"', trim: 'a loop or String(s.c_str()).trim()', toUpperCase: 'a loop with toupper()',
  startsWith: 's.rfind("…", 0) == 0', isEmpty: 's.empty()', concat: 's += …', remove: 's.erase(pos, count)' };
export const STD_FUNCS = new Set(['to_string', 'stoi', 'stol', 'stoul', 'stof', 'stod', 'sort', 'swap', 'string']);

const closestName = (name, list) => list.find(x => x.toLowerCase() === name.toLowerCase());

// text argument of a std::string method: std::string, const char*, a literal or (where allowed) one char
function stdText(g, a, node, allowChar, owner) {
  if (a.t.k === 'err') return '""';
  if (a.t.k === 'int' && a.t.char && allowChar) return `String.fromCharCode(${g.val(a)} & 255)`;
  if ((a.t.k === 'String' && a.t.std) || isCStr(a.t) || a.lit !== undefined) return a.t.k === 'String' ? a.c : g.strOf(a, node);
  if (a.t.k === 'String') { g.err(node, `no matching function for call to '${owner}(String&)' (an Arduino String is not a std::string: pass s.c_str())`); return '""'; }
  g.err(node, `no matching function for call to '${owner}(${tyStr(a.t)})'`);
  return '""';
}

export function stdStringMethod(g, m, n) {
  const T = g.T, name = m.name, A = n.args, nargs = A.length;
  const se = m.objE, s = se.c;
  const owner = `std::string::${name}`;
  if (!STD_STRING_METHODS.includes(name)) {
    const hint = ARDUINO_ONLY[name] ? ` (that is an Arduino String method: write ${ARDUINO_ONLY[name]})` : '';
    const near = !hint && closestName(name, STD_STRING_METHODS);
    return g.err(n, `'std::string' has no member named '${name}'${hint}${near ? `; did you mean '${near}'?` : ''}`);
  }
  const bad = () => g.err(n, `no matching function for call to '${owner}(${A.map(a => tyStr(g.expr(a).t)).join(', ')})'`);
  const size = T.typedefs.size_t;
  const num = (i, ty = size) => g.conv(g.expr(A[i]), ty, A[i], 'arg');
  const text = (i, allowChar = true) => stdText(g, g.expr(A[i]), A[i], allowChar, owner);
  const mutate = (code, ret = null) => {
    if (!se.lv) return { c: `(${code.replace(/\$S\$/g, s)}${ret ? `, ${ret.c}` : ''})`, t: ret ? ret.t : T.void };
    if (se.t.cst || se.sym?.isConst) return g.err(n, `passing 'const std::string' as 'this' argument discards qualifiers [-fpermissive]`);
    const pre = [];
    const lv = g.lvStable(se.lv, pre);
    const set = g.lvSet(lv, code.replace(/\$S\$/g, g.lvGet(lv)));
    return { c: `(${[...pre, set].join(', ')}${ret ? `, ${ret.c}` : ''})`, t: ret ? ret.t : T.void };
  };
  g.cost(30);
  switch (name) {
    case 'length': case 'size': case 'capacity': return nargs ? bad() : { c: `${s}.length`, t: size };
    case 'empty': return nargs ? bad() : { c: `(${s}.length === 0)`, t: T.bool, jb: true };
    case 'c_str': case 'data': return nargs ? bad() : { c: `H.cstrOf(${s})`, t: ptr(withConst(T.char)) };
    case 'reserve': return nargs !== 1 ? bad() : { c: `(${num(0)}, undefined)`, t: T.void };
    case 'substr': return nargs > 2 ? bad() : { c: `H.ssubstr(${s}, ${nargs ? num(0) : '0'}${nargs > 1 ? `, ${num(1)}` : ''})`, t: T.stdstring, temp: true };
    case 'find': case 'rfind': case 'find_first_of': case 'find_last_of':
      if (nargs < 1 || nargs > 2) return bad();
      return { c: `H.sfind(${s}, ${text(0)}, ${nargs > 1 ? num(1) : 'undefined'}, ${JSON.stringify(name)})`, t: size };
    case 'at': return nargs !== 1 ? bad() : { c: `H.sat2(${s}, ${num(0)})`, t: T.char };
    case 'front': return nargs ? bad() : { c: `H.sat2(${s}, 0)`, t: T.char };
    case 'back': return nargs ? bad() : { c: `H.sat2(${s}, ${s}.length - 1)`, t: T.char };
    case 'compare': return nargs !== 1 ? bad() : { c: `H.scmp(${s}, ${text(0, false)})`, t: T.int };
    case 'append': case 'push_back': return nargs !== 1 ? bad() : mutate(`H.scat($S$, ${text(0, true)})`);
    case 'pop_back': return nargs ? bad() : mutate(`$S$.slice(0, -1)`);
    case 'clear': return nargs ? bad() : mutate(`""`);
    case 'erase': return nargs > 2 ? bad() : mutate(`H.serase($S$, ${nargs ? num(0) : '0'}${nargs > 1 ? `, ${num(1)}` : ''})`);
    case 'insert': return nargs !== 2 ? bad() : mutate(`H.sinsert($S$, ${num(0)}, ${text(1)})`);
    case 'replace': return nargs !== 3 ? bad() : mutate(`H.sreplace3($S$, ${num(0)}, ${num(1)}, ${text(2)})`);
  }
  return bad();
}

// std::string(…) / std::string s(…): from text, (text, count), (count, char) or another std::string
export function stdStringCtor(g, args, node) {
  const T = g.T;
  if (!args.length) return '""';
  const [a, b] = args;
  if (args.length > 2) return g.err(node, `no matching function for call to 'std::string::basic_string(${args.map(x => tyStr(x.t)).join(', ')})'`).c;
  if (args.length === 2 && isInt(a.t) && b.t.k === 'int' && b.t.char) return `String.fromCharCode(${g.val(b)} & 255).repeat(Math.max(0, ${g.conv(a, T.int, node, 'arg')}))`;
  if (a.t.k === 'String' && !a.t.std) return g.err(node, `no matching function for call to 'std::string::basic_string(String&)' (an Arduino String is not a std::string: write std::string(s.c_str()))`).c;
  const txt = a.t.k === 'String' ? a.c : (isCStr(a.t) || a.lit !== undefined) ? null : undefined;
  if (txt === undefined) return g.err(node, `no matching function for call to 'std::string::basic_string(${tyStr(a.t)})'`).c;
  if (args.length === 2) {
    // (const char *data, size_t len) copies exactly len bytes, zeros included (BLE / ESP-NOW payloads)
    const p = a.lit !== undefined ? g.decay(a) : g.conv(a, ptr(withConst(T.char)), node, 'arg');
    return a.t.k === 'String' ? `H.ssubstr(${a.c}, 0, ${g.conv(b, T.int, node, 'arg')})` : `H.bytes(${p}, ${g.conv(b, T.int, node, 'arg')})`;
  }
  return txt ?? g.strOf(a, node);
}

// std::to_string, std::stoi …, std::sort, std::swap, std::string(…)
export function stdCall(g, name, argNodes, n) {
  const T = g.T;
  if (T.avr) return g.err(n, `'${name}' is not a member of 'std' (the AVR Arduino core has no C++ standard library)`);
  const args = argNodes.map(a => g.expr(a));
  if (args.some(a => a.t.k === 'err')) return { c: '0', t: T.err };
  const need = k => { if (args.length !== k) { g.err(n, `no matching function for call to 'std::${name}(${args.map(a => tyStr(a.t)).join(', ')})'`); return false; } return true; };
  switch (name) {
    case 'string': return { c: stdStringCtor(g, args, n), t: T.stdstring, temp: true };
    case 'to_string': {
      if (!need(1)) return { c: '0', t: T.err };
      const a = args[0];
      if (a.t.k === 'float') return { c: `H.fmt("%f", [["f8", ${a.c}]])`, t: T.stdstring, temp: true };
      if (isInt(a.t) || (a.t.k === 'enum' && !a.t.scoped)) return { c: `String(${g.val(a)})`, t: T.stdstring, temp: true };
      return g.err(n, `no matching function for call to 'to_string(${tyStr(a.t)})'`);
    }
    case 'stoi': case 'stol': case 'stoul': case 'stof': case 'stod': {
      if (args.length < 1 || args.length > 2) return g.err(n, `no matching function for call to 'std::${name}(${args.map(a => tyStr(a.t)).join(', ')})'`);
      const s = stdText(g, args[0], argNodes[0], false, `std::${name}`);
      const flt = name === 'stof' || name === 'stod';
      const rt = { stoi: T.int, stol: T.long, stoul: T.ulong, stof: T.float, stod: T.double }[name];
      const code = `H.stonum(${s}, ${JSON.stringify(name)}${args[1] && !flt ? `, ${g.conv(args[1], T.int, argNodes[1], 'arg')}` : ''})`;
      return { c: flt ? (rt.bits === 32 ? `Math.fround(${code})` : code) : g.conv({ c: code, t: T.double }, rt, n, 'cast'), t: rt };
    }
    case 'swap': {
      if (!need(2)) return { c: '0', t: T.err };
      const [a, b] = args;
      if (!a.lv || !b.lv) return g.err(n, `cannot bind non-const lvalue reference to an rvalue in std::swap`);
      if (!sameType(noConst(a.t), noConst(b.t))) return g.err(n, `no matching function for call to 'swap(${tyStr(a.t)}&, ${tyStr(b.t)}&)'`);
      const pre = [];
      const la = g.lvStable(a.lv, pre), lb = g.lvStable(b.lv, pre);
      const tmp = g.temp();
      return { c: `(${[...pre, `${tmp} = ${g.lvGet(la)}`, g.lvSet(la, g.lvGet(lb)), g.lvSet(lb, tmp)].join(', ')}, undefined)`, t: T.void };
    }
    case 'sort': {
      if (args.length < 2 || args.length > 3) return g.err(n, `no matching function for call to 'sort(${args.map(a => tyStr(a.t)).join(', ')})'`);
      const [a, b, cmp] = args;
      const cmpCode = cmp ? `H.cb(${g.libArg(cmp, argNodes[2])})` : 'null';
      if (cmp && !['lambda', 'fnset', 'stdfn'].includes(cmp.t.k) && !(cmp.t.k === 'ptr' && cmp.t.to.k === 'fn')) return g.err(argNodes[2], `the third argument of std::sort must be a comparison function such as [](int a, int b) { return a < b; }`);
      if (a.t.k === 'iter' && b.t.k === 'iter') {
        if (!cmp && !canCompare(a.t.of)) return g.err(n, `no match for 'operator<' (operand types are ${q(a.t.of)} and ${q(a.t.of)}): pass a comparison function as the third argument`);
        g.cost(400);
        return { c: `H.vsort(${a.t.vec}, ${a.c}, ${b.c}, ${cmpCode})`, t: T.void };
      }
      if ((a.t.k === 'ptr' || a.t.k === 'arr') && (b.t.k === 'ptr' || b.t.k === 'arr')) {
        const el = a.t.k === 'arr' ? a.t.of : a.t.to;
        if (!cmp && !canCompare(el)) return g.err(n, `no match for 'operator<' (operand types are ${q(el)} and ${q(el)}): pass a comparison function as the third argument`);
        g.cost(400);
        return { c: `H.psort(${g.decay(a)}, ${g.decay(b)}, ${cmpCode})`, t: T.void };
      }
      return g.err(n, `std::sort needs two iterators (v.begin(), v.end()) or two pointers into an array (a, a + n)`);
    }
  }
  return g.err(n, `'${name}' is not a member of 'std'`);
}
const canCompare = t => isArith(t) || t.k === 'enum' || t.k === 'String';

export function vecMethod(g, m, n) {
  const T = g.T, name = m.name, A = n.args, nargs = A.length;
  const vt = m.ty, of = vt.of, v = m.obj;
  const owner = `std::vector<${tyStr(of)}>::${name}`;
  if (!VECTOR_METHODS.includes(name)) {
    const near = closestName(name, VECTOR_METHODS) || (name === 'length' ? 'size' : name === 'add' || name === 'append' ? 'push_back' : null);
    return g.err(n, `'class std::vector<${tyStr(of)}>' has no member named '${name}'${near ? `; did you mean '${near}'?` : ''}`);
  }
  const bad = () => g.err(n, `no matching function for call to '${owner}(${A.map(a => tyStr(g.expr(a).t)).join(', ')})'`);
  const size = T.typedefs.size_t;
  const num = (i, ty = size) => g.conv(g.expr(A[i]), ty, A[i], 'arg');
  const elem = i => {
    if (A[i].k === 'init') return g.initValue(of, A[i], A[i]);
    const a = g.expr(A[i]);
    if (of.k === 'struct' && a.t.k === 'struct' && a.t.name === of.name) return a.temp ? a.c : `${a.c}.$clone()`;
    return g.conv(a, of, A[i], 'arg');
  };
  const iter = i => {
    const a = g.expr(A[i]);
    if (a.t.k !== 'iter') { g.err(A[i], `${owner}() needs a position such as ${exprName(m)}.begin() + 2`); return '0'; }
    return a.c;
  };
  const mk = () => `() => ${g.defaultVal(of)}`;
  g.cost(20);
  switch (name) {
    case 'size': case 'capacity': return nargs ? bad() : { c: `${v}.length`, t: size };
    case 'empty': return nargs ? bad() : { c: `(${v}.length === 0)`, t: T.bool, jb: true };
    case 'clear': return nargs ? bad() : { c: `(${v}.length = 0, undefined)`, t: T.void };
    case 'reserve': return nargs !== 1 ? bad() : { c: `(${num(0)}, undefined)`, t: T.void };
    case 'push_back': return nargs !== 1 ? bad() : { c: `(H.vpush(${v}, ${elem(0)}), undefined)`, t: T.void };
    case 'emplace_back': {
      if (of.k === 'struct' && (of.def.ctors.length || nargs !== 1)) return { c: `(H.vpush(${v}, ${g.construct(of, A.map(a => g.expr(a)), n)}), undefined)`, t: T.void };
      if (of.k === 'lib') return { c: `(H.vpush(${v}, ${g.lnew(of, A.map(a => g.libArg(g.expr(a), a)))}), undefined)`, t: T.void };
      return nargs !== 1 ? bad() : { c: `(H.vpush(${v}, ${elem(0)}), undefined)`, t: T.void };
    }
    case 'pop_back': return nargs ? bad() : { c: `H.vpop(${v})`, t: T.void };
    case 'resize': return nargs < 1 || nargs > 2 ? bad() : { c: `H.vresize(${v}, ${num(0)}, ${nargs > 1 ? `() => ${elem(1)}` : mk()})`, t: T.void };
    case 'assign': return nargs !== 2 ? bad() : { c: `H.vassign(${v}, ${num(0)}, () => ${elem(1)})`, t: T.void };
    case 'at': return nargs !== 1 ? bad() : elementRef(v, of, num(0, T.int), 0, true);
    case 'front': return nargs ? bad() : elementRef(v, of, '0', 0, true);
    case 'back': return nargs ? bad() : elementRef(v, of, `${v}.length - 1`, 0, true);
    case 'begin': return nargs ? bad() : { c: '0', t: { k: 'iter', of, vec: v } };
    case 'end': return nargs ? bad() : { c: `${v}.length`, t: { k: 'iter', of, vec: v } };
    case 'insert': return nargs !== 2 ? bad() : { c: `H.vins(${v}, ${iter(0)}, ${elem(1)})`, t: { k: 'iter', of, vec: v } };
    case 'erase': return nargs < 1 || nargs > 2 ? bad() : { c: `H.vdel(${v}, ${iter(0)}${nargs > 1 ? `, ${iter(1)}` : ''})`, t: { k: 'iter', of, vec: v } };
    case 'data': return g.err(n, `vector::data() is not supported in this simulator: use the vector with [ ] instead`);
  }
  return bad();
}
const exprName = m => (m.objNode?.k === 'id' ? m.objNode.name : 'v');

// v[i], v.at(i), *it: an element read or written in place. Out of range: [] warns like an array, at() throws
// std::out_of_range like the real vector. Struct elements are objects (assignment goes through $set).
export function elementRef(v, of, idx, id, checked) {
  const read = checked ? `H.vat(${v}, ${idx})` : `H.vget(${v}, ${idx}, ${id})`;
  if (of.k === 'struct') return { c: read, t: of, lv: { kind: 'var', js: read } };
  return { c: read, t: of, lv: { kind: 'vidx', v, idx, id, checked } };
}
