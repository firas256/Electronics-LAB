// ArduinoJson.h — the v6 / v7 subset phone-control sketches use: JsonDocument (v7), StaticJsonDocument<N> and
// DynamicJsonDocument(N) (v6, with their fixed memory pool: too small → DeserializationError::NoMemory),
// deserializeJson(), serializeJson() / serializeJsonPretty() / measureJson(), doc["key"] reads and writes, nested
// objects and arrays, .as<T>(), .is<T>(), `| default`, containsKey(), add(), createNestedObject/Array (v6),
// to<JsonObject/JsonArray>() (v7).
//
// How the compiler reaches the C++ operators (lang/index.js describes the convention):
//   doc["k"] / doc[i]        → obj['operator[]'](k)   a JsonVariant: a place in the document, made on first write
//   doc["k"] = value         → variant.set(value)
//   doc["k"] | fallback      → variant['operator|'](fallback)   the value when it has the fallback's type, else the fallback
//   variant.as<T>()          → variant.as(['T'])      also implicit conversions (int n = doc["n"]; doc["cmd"] == "go")
//   if (variant) / if (err)  → 'operator bool'
//   for (JsonPair kv : obj), for (JsonVariant v : arr) → the classes' `items` and [Symbol.iterator]
// Like the real library, as<int>() of a string is 0 (no parsing), floats print with up to 9 significant digits
// (7 on AVR), and keys keep their insertion order.
import { def, fn, cstr, put, boardOf } from './util.js';

const ERR_NAMES = ['Ok', 'EmptyInput', 'IncompleteInput', 'InvalidInput', 'NoMemory', 'TooDeep'];
const NESTING = 10;

// ---------- values: null | boolean | number | string | Array | Map ----------
const isObj = v => v instanceof Map;
const isArr = v => Array.isArray(v);
function slots(v) {
  if (isArr(v)) return v.reduce((n, x) => n + 1 + slots(x), 0);
  if (isObj(v)) { let n = 0; for (const [k, x] of v) n += 1 + k.length + 1 + slots(x); return n; }
  if (typeof v === 'string') return v.length + 1;
  return 0;
}

// ---------- parsing (stops after the first value, like deserializeJson) ----------
class JsonError extends Error { constructor(code) { super(ERR_NAMES[code]); this.code = code; } }
function parse(src) {
  let i = 0;
  const n = src.length;
  const ws = () => { while (i < n && /\s/.test(src[i])) i++; };
  const eof = () => { throw new JsonError(2); };
  const bad = () => { throw new JsonError(3); };
  function str(q) {
    i++;
    let s = '';
    for (;;) {
      if (i >= n) eof();
      const c = src[i++];
      if (c === q) return s;
      if (c !== '\\') { s += c; continue; }
      if (i >= n) eof();
      const e = src[i++];
      if (e === 'u') {
        if (i + 4 > n) eof();
        const cp = parseInt(src.slice(i, i + 4), 16);
        if (Number.isNaN(cp)) bad();
        i += 4;
        // UTF‑8 bytes, one char per byte (strings in sketches are bytes)
        s += unescape(encodeURIComponent(String.fromCharCode(cp)));
      } else s += { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[e] ?? e;
    }
  }
  function value(depth) {
    ws();
    if (i >= n) eof();
    if (depth > NESTING) throw new JsonError(5);
    const c = src[i];
    if (c === '{') {
      i++;
      const m = new Map();
      ws();
      if (src[i] === '}') { i++; return m; }
      for (;;) {
        ws();
        if (i >= n) eof();
        let k;
        if (src[i] === '"' || src[i] === "'") k = str(src[i]);
        else { const s0 = i; while (i < n && /[A-Za-z0-9_$]/.test(src[i])) i++; if (i === s0) bad(); k = src.slice(s0, i); }
        ws();
        if (i >= n) eof();
        if (src[i++] !== ':') bad();
        m.set(k, value(depth + 1));
        ws();
        if (i >= n) eof();
        const d = src[i++];
        if (d === '}') return m;
        if (d !== ',') bad();
      }
    }
    if (c === '[') {
      i++;
      const a = [];
      ws();
      if (src[i] === ']') { i++; return a; }
      for (;;) {
        a.push(value(depth + 1));
        ws();
        if (i >= n) eof();
        const d = src[i++];
        if (d === ']') return a;
        if (d !== ',') bad();
      }
    }
    if (c === '"' || c === "'") return str(c);
    const m = /^(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|true|false|null|NaN|-?Infinity)/.exec(src.slice(i, i + 40));
    if (!m) {
      if (/^(t(r(ue?)?)?|f(a(l(se?)?)?)?|n(u(ll?)?)?)$/.test(src.slice(i))) eof();
      bad();
    }
    i += m[0].length;
    if (m[0] === 'true') return true;
    if (m[0] === 'false') return false;
    if (m[0] === 'null') return null;
    return Number(m[0]);
  }
  ws();
  if (i >= n) throw new JsonError(1);
  return value(0);
}

// ---------- serializing ----------
function num(v, avr) {
  if (!Number.isFinite(v)) return Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity';
  if (Number.isInteger(v) && Math.abs(v) < 1e16) return String(v);
  const a = Math.abs(v);
  if (a >= 1e7 || a < 1e-5) return v.toExponential((avr ? 7 : 9) - 1).replace(/\.?0+e/, 'e').replace('e+', 'e');
  return String(Number(v.toPrecision(avr ? 7 : 9)));
}
const quote = s => '"' + s.replace(/[\\"\x00-\x1f]/g, c => ({ '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' }[c] || '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))) + '"';
function dump(v, avr, pretty = false, ind = '') {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return num(v, avr);
  if (typeof v === 'string') return quote(v);
  const nl = pretty ? '\r\n' : '', in2 = pretty ? ind + '  ' : '';
  if (isArr(v)) {
    if (!v.length) return '[]';
    return '[' + nl + v.map(x => in2 + dump(x, avr, pretty, in2)).join(',' + nl) + nl + ind + ']';
  }
  if (!v.size) return '{}';
  return '{' + nl + [...v].map(([k, x]) => in2 + quote(k) + ':' + (pretty ? ' ' : '') + dump(x, avr, pretty, in2)).join(',' + nl) + nl + ind + '}';
}

// a C++ value from the sketch → a JSON value; `type` is its C type when the compiler gives it (bool → true/false)
function fromSketch(x, type) {
  if (x instanceof JsonVariant) return cloneValue(x._get());
  if (x == null) return null;
  if (type === 'bool' || type === 'boolean') return !!x;
  if (typeof x === 'bigint') return Number(x);
  if (typeof x === 'number' || typeof x === 'boolean' || typeof x === 'string') return x;
  if (typeof x === 'object' && typeof x.get === 'function' && x.get.length === 0) return fromSketch(x.get(), type);
  return cstr(x);
}
function cloneValue(v) {
  if (isArr(v)) return v.map(cloneValue);
  if (isObj(v)) return new Map([...v].map(([k, x]) => [k, cloneValue(x)]));
  return v;
}
const typeName = t => String(Array.isArray(t) ? t[0] : t ?? '').replace(/\s+/g, ' ').replace(/^const /, '').replace(/\s*\*$/, '*').trim();
const INT_RANGE = {
  'int8_t': [-128, 127], 'uint8_t': [0, 255], 'byte': [0, 255], 'char': [-128, 255], 'int16_t': [-32768, 32767], 'uint16_t': [0, 65535], 'short': [-32768, 32767],
  'int32_t': [-2147483648, 2147483647], 'uint32_t': [0, 4294967295], 'long': [-2147483648, 2147483647], 'unsigned long': [0, 4294967295],
  'unsigned int': [0, 4294967295], 'unsigned': [0, 4294967295], 'size_t': [0, 4294967295], 'int64_t': [-(2 ** 63), 2 ** 63], 'uint64_t': [0, 2 ** 64], 'long long': [-(2 ** 63), 2 ** 63],
};
function convert(v, t, avr) {
  const T = typeName(t);
  if (T === 'bool' || T === 'boolean') return v === true || (typeof v === 'number' && v !== 0);
  if (T === 'float' || T === 'double') return typeof v === 'number' ? (T === 'float' || avr ? Math.fround(v) : v) : typeof v === 'boolean' ? +v : 0;
  if (T === 'String' || T === 'const char*' || T === 'char*' || T === 'std::string' || T === 'JsonString') {
    if (typeof v === 'string') return v;
    if (T === 'String' && v !== null && v !== undefined) return isArr(v) || isObj(v) ? dump(v, avr) : typeof v === 'boolean' ? (v ? 'true' : 'false') : num(v, avr);
    return '';
  }
  if (T === 'int' || INT_RANGE[T]) {
    const [lo, hi] = INT_RANGE[T] || (avr ? [-32768, 32767] : [-2147483648, 2147483647]);
    const x = typeof v === 'number' ? Math.trunc(v) : typeof v === 'boolean' ? +v : 0;
    return x >= lo && x <= hi ? x : 0;
  }
  return null;
}
function isType(v, t) {
  const T = typeName(t);
  if (T === 'bool' || T === 'boolean') return typeof v === 'boolean';
  if (T === 'float' || T === 'double') return typeof v === 'number';
  if (T === 'String' || T === 'const char*' || T === 'char*' || T === 'std::string' || T === 'JsonString') return typeof v === 'string';
  if (T === 'JsonObject' || T === 'JsonObjectConst') return isObj(v);
  if (T === 'JsonArray' || T === 'JsonArrayConst') return isArr(v);
  if (T === 'JsonVariant' || T === 'JsonVariantConst') return true;
  if (T === 'int' || INT_RANGE[T]) { const r = INT_RANGE[T] || [-2147483648, 2147483647]; return typeof v === 'number' && Number.isInteger(v) && v >= r[0] && v <= r[1]; }
  return false;
}

// ---------- JsonVariant: a place in a document ----------
class JsonVariant {
  constructor(ctx, doc, path) { this._ctx = ctx; this._doc = doc; this._path = path; }
  get _avr() { return boardOf(this._ctx).core === 'avr'; }
  _get() {
    let v = this._doc._root.v;
    for (const k of this._path) {
      if (typeof k === 'number') v = isArr(v) ? v[k] : undefined;
      else v = isObj(v) ? v.get(k) : undefined;
      if (v === undefined) return null;
    }
    return v;
  }
  // store a JSON value here, creating the objects and arrays on the way (like the real library)
  _store(v) {
    if (!this._path.length) { this._doc._root.v = v; return true; }
    if (!this._doc._fits(slots(v) + 2)) return false;
    let holder = this._doc._root, key = 'v';
    for (const k of this._path) {
      let box = holder instanceof Map ? holder.get(key) : holder[key];
      if (box === undefined || box === null) {
        box = typeof k === 'number' ? [] : new Map();
        if (holder instanceof Map) holder.set(key, box); else holder[key] = box;
      }
      if (typeof k === 'number' ? !isArr(box) || k > box.length : !isObj(box)) return false;
      holder = box; key = k;
    }
    if (holder instanceof Map) holder.set(key, v); else holder[key] = v;
    return true;
  }
  _array() {
    if (this._get() === null) this._store([]);
    const v = this._get();
    return isArr(v) ? v : null;
  }
  'operator[]'(k) { return new JsonVariant(this._ctx, this._doc, [...this._path, typeof k === 'number' ? k : cstr(k)]); }
  set(x) {
    const types = this._ctx.argTypes;
    return this._store(fromSketch(x, types && types[0]));
  }
  as(t) {
    const T = typeName(t);
    if (/^Json(Object|Array|Variant)(Const)?$/.test(T)) return this;
    return convert(this._get(), T, this._avr);
  }
  is(t) { return isType(this._get(), t); }
  'operator|'(fallback) {
    const v = this._get();
    if (typeof fallback === 'number') return typeof v === 'number' ? v : fallback;
    if (typeof fallback === 'boolean') return typeof v === 'boolean' ? v : fallback;
    if (typeof fallback === 'string') return typeof v === 'string' ? v : fallback;
    return v ?? fallback;
  }
  'operator bool'() { return this._get() !== null; }
  to(t) {
    const T = typeName(t);
    this._store(T.startsWith('JsonArray') ? [] : T.startsWith('JsonObject') ? new Map() : null);
    return this;
  }
  add(x) {
    const arr = this._array();
    const v = fromSketch(x, this._ctx.argTypes?.[0]);
    if (!arr || !this._doc._fits(slots(v) + 1)) return false;
    arr.push(v);
    return true;
  }
  createNestedArray(k) { return this._nested(k, []); }
  createNestedObject(k) { return this._nested(k, new Map()); }
  _nested(k, empty) {
    const place = k === undefined ? this['operator[]'](this._array()?.length ?? 0) : this['operator[]'](k);
    place._store(empty);
    return place;
  }
  containsKey(k) { const v = this._get(); return isObj(v) && v.has(cstr(k)); }
  remove(k) {
    const v = this._get();
    if (isObj(v)) v.delete(cstr(k));
    else if (isArr(v) && typeof k === 'number' && k < v.length) v.splice(k, 1);
  }
  clear() { const v = this._get(); if (isObj(v)) v.clear(); else if (isArr(v)) v.length = 0; }
  size() { const v = this._get(); return isObj(v) ? v.size : isArr(v) ? v.length : 0; }
  isNull() { return this._get() === null; }
  nesting() {
    const d = v => (isArr(v) ? 1 + Math.max(0, ...v.map(d)) : isObj(v) ? 1 + Math.max(0, ...[...v.values()].map(d)) : 0);
    return d(this._get());
  }
  clone() { return new JsonVariant(this._ctx, this._doc, this._path); }
  *[Symbol.iterator]() {
    const v = this._get();
    if (isArr(v)) for (let i = 0; i < v.length; i++) yield this['operator[]'](i);
    else if (isObj(v)) for (const k of [...v.keys()]) yield new JsonPair(this._ctx, k, this['operator[]'](k));
  }
}
class JsonPair {
  constructor(ctx, key, value) { this._ctx = ctx; this._key = key; this._value = value; }
  key() { return this._key; }
  value() { return this._value; }
}

// ---------- documents ----------
// The v6 documents have a fixed pool (StaticJsonDocument<N>, DynamicJsonDocument(N)); the v7 JsonDocument grows.
// A slot is 16 bytes on 32-bit boards and 8 on AVR; strings copied into the document take their length + 1.
class JsonDocument extends JsonVariant {
  constructor(ctx, capacity) {
    super(ctx, null, []);
    this._doc = this;
    this._root = { v: null };
    this._cap = Number.isFinite(+capacity) && +capacity > 0 ? +capacity : Infinity;
    this._overflow = false;
  }
  get _slotBytes() { return boardOf(this._ctx).core === 'avr' ? 8 : 16; }
  _bytes(v) { return slots(v) * this._slotBytes / 2; }
  _fits(extra) {
    if (!Number.isFinite(this._cap) || (slots(this._root.v) + extra) * this._slotBytes / 2 <= this._cap) return true;
    this._overflow = true;
    return false;
  }
  memoryUsage() { return Math.round(this._bytes(this._root.v)); }
  capacity() { return Number.isFinite(this._cap) ? this._cap : 0; }
  overflowed() { return this._overflow; }
  shrinkToFit() {}
  garbageCollect() { return true; }
  clear() { this._root.v = null; this._overflow = false; }
  clone() {
    const d = new JsonDocument(this._ctx, this._cap);
    d._root.v = cloneValue(this._root.v);
    return d;
  }
}
const makeDoc = (ctx, args = []) => {
  const tmpl = args.tmpl;
  return new JsonDocument(ctx, tmpl ? +(Array.isArray(tmpl) ? tmpl[0] : tmpl) : args[0]);
};

class DeserializationError {
  constructor(_ctx, code = 0) { this._code = code; }
  c_str() { return ERR_NAMES[this._code]; }
  f_str() { return ERR_NAMES[this._code]; }
  code() { return this._code; }
  'operator bool'() { return this._code !== 0; }
  clone() { return new DeserializationError(null, this._code); }
}

// ---------- functions ----------
function inputText(input, len) {
  if (input == null) return '';
  if (typeof input === 'string') return len === undefined ? input : input.slice(0, len);
  if (typeof input.read === 'function' && typeof input.available === 'function') {
    let s = '';
    while (input.available() > 0) { const c = input.read(); if (c < 0) break; s += String.fromCharCode(c); }
    return s;
  }
  if (ArrayBuffer.isView(input) || isArr(input)) {
    const n = len === undefined ? input.length : Math.min(len, input.length);
    let s = '';
    for (let i = 0; i < n; i++) { const c = Number(input[i]) & 0xff; if (!c && len === undefined) break; s += String.fromCharCode(c); }
    return s;
  }
  return cstr(input);
}
function deserialize(ctx, doc, input, len) {
  if (!(doc instanceof JsonDocument)) return new DeserializationError(ctx, 3);
  doc.clear();
  let v;
  try { v = parse(inputText(input, typeof len === 'number' ? len : undefined)); } catch (e) {
    if (e instanceof JsonError) return new DeserializationError(ctx, e.code);
    throw e;
  }
  if (doc._bytes(v) > doc._cap) return new DeserializationError(ctx, 4);
  doc._root.v = v;
  return new DeserializationError(ctx, 0);
}
function serialize(ctx, src, out, size, pretty) {
  const v = src instanceof JsonVariant ? src._get() : fromSketch(src);
  const s = dump(v, boardOf(ctx).core === 'avr', pretty);
  if (out == null) return s.length;
  // a String variable (a ref), a Print (Serial, a WiFiClient …) or a char buffer (its bytes: char out[128])
  if (typeof out.get === 'function' && typeof out.set === 'function' && out.get.length === 0) {
    const cur = out.get();
    if (typeof cur === 'string') { out.set(s); return s.length; }
    return writeBuf(cur, s, size);
  }
  if (typeof out.print === 'function') { out.print(s); return s.length; }
  if (typeof out.write === 'function') { for (let i = 0; i < s.length; i++) out.write(s.charCodeAt(i)); return s.length; }
  return writeBuf(out, s, size);
}
function writeBuf(buf, s, size) {
  const cap = (size ?? buf?.length ?? s.length + 1) - 1;
  const n = Math.max(0, Math.min(s.length, cap));
  for (let i = 0; i < n; i++) put(buf, i, s.charCodeAt(i));
  put(buf, n, 0);
  return n;
}

const VARIANT_METHODS = {
  'operator[]': 'JsonVariant', 'operator|': 'T', 'operator bool': 'bool', set: 'bool', as: 'T', is: 'bool', to: 'T', add: 'bool',
  createNestedArray: 'JsonArray', createNestedObject: 'JsonObject', containsKey: 'bool', remove: 'void', clear: 'void', size: 'size_t',
  isNull: 'bool', nesting: 'size_t', clone: 'JsonVariant',
};
const DOC_METHODS = { ...VARIANT_METHODS, clone: 'JsonDocument', memoryUsage: 'size_t', capacity: 'size_t', overflowed: 'bool', shrinkToFit: 'void', garbageCollect: 'bool' };
// JsonVariant, JsonObject and JsonArray are views into a document: a sketch gets them from doc["key"], to<…>() or
// createNested…(), never by constructing one (a default-constructed one is null, like the real library's).
const view = items => ({ create: (ctx) => new JsonVariant(ctx, { _root: { v: null }, _fits: () => false }, []), methods: VARIANT_METHODS, blocking: [], impl: JsonVariant, ...(items ? { items } : {}) });
const docClass = () => ({ create: makeDoc, methods: DOC_METHODS, blocking: [], impl: JsonDocument, items: 'JsonPair' });

export const JSON_LIBS = {
  'ArduinoJson.h': {
    classes: {
      JsonDocument: docClass(), StaticJsonDocument: docClass(), DynamicJsonDocument: docClass(),
      JsonVariant: view(), JsonVariantConst: view(),
      JsonObject: view('JsonPair'), JsonObjectConst: view('JsonPair'),
      JsonArray: view('JsonVariant'), JsonArrayConst: view('JsonVariant'),
      JsonPair: def(JsonPair, { key: 'String', value: 'JsonVariant' }),
      DeserializationError: def(DeserializationError, { c_str: 'const char*', f_str: 'const char*', code: 'int', 'operator bool': 'bool', clone: 'DeserializationError' }, {
        statics: { Ok: 0, EmptyInput: 1, IncompleteInput: 2, InvalidInput: 3, NoMemory: 4, TooDeep: 5 },
      }),
    },
    functions: {
      deserializeJson: fn('DeserializationError', deserialize),
      serializeJson: { ret: 'size_t', refs: [1], fn: (ctx, doc, out, size) => serialize(ctx, doc, out, size, false) },
      serializeJsonPretty: { ret: 'size_t', refs: [1], fn: (ctx, doc, out, size) => serialize(ctx, doc, out, size, true) },
      measureJson: fn('size_t', (ctx, doc) => serialize(ctx, doc, null, undefined, false)),
      measureJsonPretty: fn('size_t', (ctx, doc) => serialize(ctx, doc, null, undefined, true)),
      // v6 capacity helpers (one slot per member)
      JSON_OBJECT_SIZE: fn('size_t', (ctx, n) => n * (boardOf(ctx).core === 'avr' ? 8 : 16)),
      JSON_ARRAY_SIZE: fn('size_t', (ctx, n) => n * (boardOf(ctx).core === 'avr' ? 8 : 16)),
    },
    constants: { ARDUINOJSON_VERSION_MAJOR: 7 },
    doc: 'JSON for phone apps: JsonDocument doc; deserializeJson(doc, text); int speed = doc["speed"] | 0; doc["temp"] = 21.5; serializeJson(doc, output);',
  },
};

export { JsonDocument, JsonVariant, DeserializationError, parse as parseJson, dump as dumpJson };
