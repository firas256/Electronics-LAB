// R-lang — the bytes behind C objects, for code that treats memory as bytes: (uint8_t *)&myStruct, sizeof,
// memcpy/memset/memcmp, ESP-NOW frames and EEPROM.put/get of structs.
//
// Every compiled struct class carries its real layout for the target board (codegen.js `emitStructClass`):
//   Cls.$size = sizeof(struct)            Cls.$L = [{ f: field, o: offset, k: kind, n: [dims], z: element size, c?: struct class }]
// kinds: i1 u1 i2 u2 i4 u4 i8 u8 f4 f8 b1 (bool) · s (nested struct, class in c) · S (String) · p (pointer) · o (other object)
// AVR packs fields at 1-byte alignment; the 32-bit cores align every field to its size (max 8) and pad the end, so the
// bytes are exactly what the real compiler lays out (all targets are little-endian). Values are encoded from and
// decoded into the live JS objects, so a byte view of a struct always shows its current fields and writes through it
// change the struct.

const SCALAR = { i1: 1, u1: 1, b1: 1, i2: 2, u2: 2, i4: 4, u4: 4, f4: 4, i8: 8, u8: 8, f8: 8 };

function encScalar(dv, o, k, v) {
  switch (k) {
    case 'i1': dv.setInt8(o, Number(v) | 0); return;
    case 'u1': dv.setUint8(o, Number(v) & 255); return;
    case 'b1': dv.setUint8(o, v ? 1 : 0); return;
    case 'i2': dv.setInt16(o, Number(v) | 0, true); return;
    case 'u2': dv.setUint16(o, Number(v) & 65535, true); return;
    case 'i4': dv.setInt32(o, Number(v) | 0, true); return;
    case 'u4': dv.setUint32(o, Number(v) >>> 0, true); return;
    case 'f4': dv.setFloat32(o, +v, true); return;
    case 'f8': dv.setFloat64(o, +v, true); return;
    case 'i8': dv.setBigInt64(o, BigInt.asIntN(64, typeof v === 'bigint' ? v : BigInt(Math.trunc(+v) || 0)), true); return;
    case 'u8': dv.setBigUint64(o, BigInt.asUintN(64, typeof v === 'bigint' ? v : BigInt(Math.trunc(+v) || 0)), true); return;
  }
}
function decScalar(dv, o, k) {
  switch (k) {
    case 'i1': return dv.getInt8(o);
    case 'u1': return dv.getUint8(o);
    case 'b1': return dv.getUint8(o) ? 1 : 0;
    case 'i2': return dv.getInt16(o, true);
    case 'u2': return dv.getUint16(o, true);
    case 'i4': return dv.getInt32(o, true);
    case 'u4': return dv.getUint32(o, true);
    case 'f4': return dv.getFloat32(o, true);
    case 'f8': return dv.getFloat64(o, true);
    case 'i8': return dv.getBigInt64(o, true);
    case 'u8': return dv.getBigUint64(o, true);
  }
  return 0;
}
const isStruct = x => x != null && typeof x === 'object' && Array.isArray(x.constructor?.$L);

export function memoryHelpers(H, R) {
  const { Ptr, Ref } = H;
  const warned = new Set();
  const warnOnce = (key, msg) => { if (!warned.has(key)) { warned.add(key); R.warn(msg); } };

  // ---- struct <-> bytes ----
  function encode(obj, dv, base) {
    for (const L of obj.constructor.$L) encField(obj[L.f], L, dv, base + L.o, 0, obj);
  }
  function encField(v, L, dv, off, d, owner) {
    if (d < L.n.length) {
      const n = L.n[d];
      let stride = L.z;
      for (let k = d + 1; k < L.n.length; k++) stride *= L.n[k];
      for (let i = 0; i < n; i++) encField(v?.[i], L, dv, off + i * stride, d + 1, owner);
      return;
    }
    if (L.k in SCALAR) encScalar(dv, off, L.k, v ?? 0);
    else if (L.k === 's') { if (isStruct(v)) encode(v, dv, off); }
    else if (L.k === 'S') warnOnce(`S${L.f}`, `The struct field '${L.f}' is a String: copying the struct's bytes (memcpy, ESP-NOW, EEPROM.put) copies only the String's hidden pointer, not its text, so the copy is garbage on a real board. Use a char array instead, e.g. char ${L.f}[32];`);
    else if (L.k === 'p' && v != null) warnOnce(`p${L.f}`, `The struct field '${L.f}' is a pointer: its bytes are a memory address that means nothing on another board or after a reset. Send or store the data itself (a number or a char array).`);
  }
  function decode(obj, dv, base) {
    for (const L of obj.constructor.$L) decField(obj, L.f, L, dv, base + L.o, 0);
  }
  function decField(box, key, L, dv, off, d) {
    if (d < L.n.length) {
      const a = box[key];
      if (a == null) return;
      const n = L.n[d];
      let stride = L.z;
      for (let k = d + 1; k < L.n.length; k++) stride *= L.n[k];
      for (let i = 0; i < n; i++) decField(a, i, L, dv, off + i * stride, d + 1);
      return;
    }
    if (L.k in SCALAR) box[key] = decScalar(dv, off, L.k);
    else if (L.k === 's') { if (isStruct(box[key])) decode(box[key], dv, off); }
  }
  // the bytes of one struct object (exactly sizeof)
  function sbytes(obj) {
    const C = obj.constructor;
    const b = new Uint8Array(C.$size);
    encode(obj, new DataView(b.buffer), 0);
    return b;
  }
  // load bytes into a struct object (fields not covered by the bytes keep their value)
  function sload(obj, bytes) {
    const C = obj.constructor;
    const b = sbytes(obj);
    b.set(bytes.subarray ? bytes.subarray(0, C.$size) : Array.from(bytes).slice(0, C.$size));
    decode(obj, new DataView(b.buffer), 0);
    return obj;
  }

  // ---- regions: something with bytes that can be read and written back ----
  // struct objects, runs of struct objects in an array, single variables (&x with a known C kind)
  function regionOf(p, kind) {
    if (isStruct(p)) return { size: p.constructor.$size, read: () => sbytes(p), write: b => sload(p, b) };
    if (p instanceof Ptr && !ArrayBuffer.isView(p.a) && isStruct(p.a[p.i])) {
      const a = p.a, i0 = p.i, size = a[i0].constructor.$size, n = a.length - 1 - i0;
      return {
        size: size * n,
        read() { const b = new Uint8Array(size * n); for (let k = 0; k < n; k++) b.set(sbytes(a[i0 + k]), k * size); return b; },
        write(b) { for (let k = 0; k < n && k * size < b.length; k++) sload(a[i0 + k], b.subarray(k * size, (k + 1) * size)); },
      };
    }
    if (p instanceof Ref && kind && kind in SCALAR) {
      const size = SCALAR[kind];
      return {
        size,
        read() { const b = new Uint8Array(size); encScalar(new DataView(b.buffer), 0, kind, p.get()); return b; },
        write(b) { const c = new Uint8Array(size); c.set(b.subarray(0, size)); p.set(decScalar(new DataView(c.buffer), 0, kind)); },
      };
    }
    return null;
  }

  // a byte pointer into a region: reads always show the current values, writes go back into the object
  class BPtr extends Ptr {
    constructor(reg, i, ctor) { super(new ctor(reg.size + 1), i); this.reg = reg; this.ctor = ctor; this.sync(); }
    sync() { this.a.set(this.reg.read()); return this; }
    get() { this.sync(); return super.get(); }
    g(k) { this.sync(); return super.g(k); }
    set(v) { this.sync(); super.set(v); this.reg.write(new Uint8Array(this.a.buffer, 0, this.reg.size)); return v; }
    s(k, v) { this.sync(); super.s(k, v); this.reg.write(new Uint8Array(this.a.buffer, 0, this.reg.size)); return v; }
  }

  // (uint8_t *)&x, (char *)&x, reinterpret_cast<byte *>(&x) …
  function sview(p, signedChar) {
    const ctor = signedChar ? Int8Array : Uint8Array;
    if (p == null) return null;
    if (p instanceof Ptr && Array.isArray(p.a)) p = H.flatp(p);
    if (p instanceof BPtr) return new BPtr(p.reg, p.i, ctor);
    const reg = regionOf(p, null);
    if (reg) return new BPtr(reg, 0, ctor);
    if (p instanceof Ptr && ArrayBuffer.isView(p.a)) {
      const bpe = p.a.BYTES_PER_ELEMENT;
      return new Ptr(new ctor(p.a.buffer, p.a.byteOffset + p.i * bpe, (p.a.length - 1 - p.i) * bpe + 1), 0);
    }
    return null;
  }
  // (byte *)&someFloat: a live byte view of a single variable of a known kind
  function vview(p, kind, signedChar) {
    if (p == null) return null;
    if (p instanceof Ref) {
      const reg = regionOf(p, kind);
      if (reg) return new BPtr(reg, 0, signedChar ? Int8Array : Uint8Array);
    }
    return sview(p, signedChar);
  }
  // (MyStruct *)bytes: a struct read from the bytes a pointer points at
  function sfrom(p, Cls) {
    if (p == null) return null;
    if (isStruct(p)) return p;
    const obj = new Cls();
    sload(obj, read(p, Cls.$size, null, 'cast'));
    return obj;
  }

  // ---- generic byte access for memcpy & co. ----
  function read(p, n, kind, fn) {
    if (p == null) R.fail(`${fn}() was given a NULL pointer.`);
    if (p instanceof Ptr && Array.isArray(p.a)) p = H.flatp(p);
    if (typeof p === 'string') { const b = new Uint8Array(n); for (let k = 0; k < n && k < p.length; k++) b[k] = p.charCodeAt(k); return b; }
    if (ArrayBuffer.isView(p)) { const u = new Uint8Array(p.buffer, p.byteOffset, p.byteLength); return over(u, n, fn, 'reads'); }
    if (p instanceof BPtr) { p.sync(); return over(new Uint8Array(p.a.buffer, p.i, Math.max(0, p.reg.size - p.i)), n, fn, 'reads'); }
    if (p instanceof Ptr && ArrayBuffer.isView(p.a)) {
      const bpe = p.a.BYTES_PER_ELEMENT;
      return over(new Uint8Array(p.a.buffer, p.a.byteOffset + p.i * bpe, Math.max(0, (p.a.length - 1 - p.i) * bpe)), n, fn, 'reads');
    }
    const reg = regionOf(p, kind);
    if (reg) return over(reg.read(), n, fn, 'reads');
    R.fail(`${fn}() cannot see the bytes of this value in the simulator: pass a pointer to an array, a struct or a number variable.`);
  }
  function over(bytes, n, fn, verb) {
    if (n > bytes.length) {
      warnOnce(`${fn}${verb}${n}`, `${fn}() ${verb} ${n} bytes but only ${bytes.length} are there. On a real board this silently ${verb === 'reads' ? 'reads whatever lies next in memory' : 'corrupts memory'}: use sizeof() of the smaller object.`);
      const b = new Uint8Array(n);
      b.set(bytes);
      return b;
    }
    return bytes.subarray(0, n);
  }
  function write(p, bytes, kind, fn) {
    if (p == null) R.fail(`${fn}() was given a NULL pointer.`);
    if (p instanceof Ptr && Array.isArray(p.a)) p = H.flatp(p);
    if (ArrayBuffer.isView(p)) { new Uint8Array(p.buffer, p.byteOffset, p.byteLength).set(fit(bytes, p.byteLength, fn)); return; }
    if (p instanceof BPtr) {
      p.sync();
      const room = Math.max(0, p.reg.size - p.i);
      new Uint8Array(p.a.buffer, p.i, room).set(fit(bytes, room, fn));
      p.reg.write(new Uint8Array(p.a.buffer, 0, p.reg.size));
      return;
    }
    if (p instanceof Ptr && ArrayBuffer.isView(p.a)) {
      const bpe = p.a.BYTES_PER_ELEMENT;
      const room = Math.max(0, (p.a.length - 1 - p.i) * bpe);
      new Uint8Array(p.a.buffer, p.a.byteOffset + p.i * bpe, room).set(fit(bytes, room, fn));
      return;
    }
    const reg = regionOf(p, kind);
    if (reg) {
      const cur = reg.read();
      cur.set(fit(bytes, cur.length, fn));
      reg.write(cur);
      return;
    }
    R.fail(`${fn}() cannot write the bytes of this value in the simulator: pass a pointer to an array, a struct or a number variable.`);
  }
  function fit(bytes, room, fn) {
    if (bytes.length > room) {
      warnOnce(`${fn}w${bytes.length}`, `${fn}() writes ${bytes.length} bytes but the destination only has room for ${room}. On a real board this silently corrupts memory: use sizeof() of the destination.`);
      return bytes.subarray(0, room);
    }
    return bytes;
  }

  // a byte buffer owned by a library (esp_now_peer_info_t.peer_addr, getData()) seen as uint8_t* / char*: a live view,
  // so memcpy(peerInfo.peer_addr, mac, 6) fills the library's own bytes
  function lbytes(v, signedChar) {
    if (v == null || v instanceof Ptr) return v ?? null;
    const ctor = signedChar ? Int8Array : Uint8Array;
    if (v instanceof Uint8Array || v instanceof Int8Array) {
      const bytes = new Uint8Array(v.buffer, v.byteOffset, v.length);
      return new BPtr({ size: v.length, read: () => bytes, write: b => bytes.set(b.subarray(0, v.length)) }, 0, ctor);
    }
    return H.bp(v, ctor);
  }

  // a number cut to a C scalar kind ('i2', 'u1', 'f4' …), as storing it in that type does
  const cell = new DataView(new ArrayBuffer(8));
  const ncast = (kind, v) => { encScalar(cell, 0, kind, v); return decScalar(cell, 0, kind); };

  return {
    BPtr, sbytes, sload, sview, vview, sfrom, ncast, lbytes,
    memRead: read, memWrite: write,
  };
}
