// R-lang — runtime: runs a compiled sketch against a HAL in virtual time.
// The compiled program is a generator ($main: global init → setup() → loop() forever). runUntil(t) resumes it until
// the virtual clock reaches t: every statement adds its CPU time to the clock and every loop checks the frame's time
// budget, so even `while (true) {}` gives control back. delay() suspends the program until its wake-up time.
//
// Interrupts, timers and library callbacks run BETWEEN STATEMENTS: every statement compares the clock with S.q, the
// time of the next event (−1 while something is pending, Infinity when nothing is scheduled), and calls H.tick() when
// it is passed. An interrupt function runs with interrupts disabled like on a real chip (no nesting: a second edge
// while one runs, or while noInterrupts() is in force, waits, and edges of the same pin collapse into one pending
// flag). Library callbacks (rt.callback) run the same way but with interrupts enabled, so delay() works inside them.
// Runtime problems become friendly errors/warnings with the source line.

import { createCore, HaltSignal } from './core.js';
import { BEGIN_METHODS, SELF_STARTING, NO_BEGIN_NEEDED } from './libinfo.js';
import { stringHelpers } from './string.js';
import { memoryHelpers } from './memory.js';
import { printSigned, printUnsigned, printBig, printFloat, sprintf } from './format.js';

const GenFn = Object.getPrototypeOf(function* gen() {}).constructor;
const BOOT_US = { esp32: 300000, esp32c3: 250000, esp8266: 120000, rp2040: 50000, avr: 0 };

class RtError extends Error {}

export function createRuntime(program, hal, opts = {}) {
  if (!program || !program.factory) throw new Error('createRuntime needs the program from a successful compile()');
  const libs = opts.libs || {};
  const board = program.board;
  const avr = board.core === 'avr';
  const seen = new Set();
  let inst = null;
  let inside = false, resetPending = false;
  let hz = { t: null, loops: 0, value: 0 };

  const rt = {
    state: 'ready',
    error: null,
    warnings: [],
    get now() { return inst.S.t; },
    get line() { return inst.S.l; },
    get stats() { return { statements: inst.S.n, loops: inst.S.loops, loopHz: loopRate() }; },
    runUntil,
    advance(us) { inst.S.t += us; },
    *sleep(us) { yield* inst.R.sleep(us); },
    // queue an interrupt function (pin edge, timer): it runs between statements with interrupts disabled
    interrupt(fn) { inst.R.interrupt(fn); },
    // queue a library callback (async web server request, BLE write, ESP-NOW frame …): it runs between statements
    // like a task of the real core, with interrupts enabled, so delay() inside it lets time pass
    callback(fn, ...args) { inst.R.callback(fn, args); },
    // hardware-timer style interrupt every `us` µs of virtual time (or once with rt.after); returns an id for rt.cancel
    every(us, fn) { return inst.R.timer(us, fn, true); },
    after(us, fn) { return inst.R.timer(us, fn, false); },
    cancel(id) { inst.R.cancelTimer(id); },
    reset() {
      if (inside) { resetPending = true; inst.S.lim = -1; return; }
      boot(inst.S.t);
    },
  };
  hal.rt = rt;

  function warn(msg, line) {
    const l = line ?? inst.S.l;
    const key = `${l}|${msg}`;
    if (seen.has(key)) return;
    seen.add(key);
    rt.warnings.push({ line: l, msg });
    hal.log?.('warn', msg, l);
  }

  // one run of the program (power-on or reset): fresh state, globals and core objects
  function boot(t, delayUs = 0) {
    // q: time of the next event a statement must stop for (−1 = something is pending now, Infinity = nothing)
    const S = { t, t0: t, lim: 0, q: Infinity, l: 0, n: 0, sp: 0, spMax: program.spMax, ie: true, busy: false, wake: delayUs ? t + delayUs : 0,
      loops: 0, loopT: t, loopT0: t, inSetup: false, inIsr: false };
    const pending = [];       // { fn, args, isr }
    const timers = [];        // { id, due, period, fn }
    let timerId = 0;
    let strOps = 0;
    const nextDue = () => { let m = Infinity; for (const x of timers) if (x.due < m) m = x.due; return m; };
    const R = {
      S, hal, board, avr, intBits: program.intBits, abi: program.abi,
      warn: msg => warn(msg),
      fail(msg) { throw new RtError(msg); },
      dbl: avr ? Math.fround : x => x,
      ramUsed: () => program.ramBytes + heap(),
      pending: () => pending.length > 0,
      nextDue,
      // recompute the statement threshold after anything that changes what is pending or allowed
      rearm() {
        S.q = S.ie && !S.busy && pending.length ? -1 : nextDue();
        if (inside && S.q < S.lim) S.lim = S.q;
      },
      interrupt(fn) {
        fn = fn?.$target || fn;
        // one pending flag per interrupt source, like the AVR/ESP32 interrupt flags
        if (typeof fn !== 'function' || pending.some(p => p.fn === fn)) return;
        pending.push({ fn, args: null, isr: true });
        R.rearm();
      },
      callback(fn, args) {
        if (typeof fn !== 'function') return;
        pending.push({ fn, args, isr: false });
        R.rearm();
      },
      timer(us, fn, repeat) {
        if (typeof fn !== 'function') return -1;
        const period = Math.max(1, +us || 0);
        const id = ++timerId;
        timers.push({ id, due: S.t + period, period: repeat ? period : 0, fn });
        R.rearm();
        return id;
      },
      cancelTimer(id) {
        const k = timers.findIndex(x => x.id === id);
        if (k >= 0) timers.splice(k, 1);
        R.rearm();
      },
      // timers whose time has come raise their interrupt
      fireDue() {
        for (let k = 0; k < timers.length; k++) {
          const x = timers[k];
          if (x.due > S.t) continue;
          R.interrupt(x.fn);
          if (x.period) { x.due += x.period; if (x.due <= S.t) x.due = S.t + x.period; } else { timers.splice(k, 1); k--; }
        }
      },
      *sleep(us) {
        if (S.inIsr) {
          warn('delay() does not work inside an interrupt function (the timer interrupt that counts time is blocked there). Set a flag in the interrupt and do the waiting in loop().');
          return;
        }
        const wake = S.t + us;
        while (S.t < wake) { S.wake = wake; yield 1; }
        S.wake = 0;
      },
    };
    const H = makeHelpers(R, () => strOps++, () => strOps);
    R.H = H;
    // called by a statement when the clock passes S.q: raise due timers, run what is pending
    H.tick = () => {
      if (timers.length) R.fireDue();
      if (S.ie && !S.busy && pending.length) runIsrs();
      else R.rearm();
    };
    const ctx = { hal, rt, board, libs, globals: {}, argTypes: null };
    H.$ctx = ctx;
    const C = createCore(R);
    ctx.serial = C.ser;   // libraries that print to Serial themselves (Adafruit_Sensor::printSensorDetails)
    const { main, heap } = program.factory(S, H, C);
    inst = { S, R, H, C, gen: main(), pending, timers, heap };
    hz = { t: null, loops: 0, value: 0 };
    resetPending = false;
    rt.state = 'ready';
    rt.error = null;
    return inst;
  }

  // run every pending interrupt function / callback to the end (no nesting), then re-arm the statement check
  function runIsrs() {
    const { S, R, pending } = inst;
    while (pending.length && S.ie && !S.busy) {
      const p = pending.shift();
      const line = S.l;
      S.busy = true;
      if (p.isr) { S.inIsr = true; S.ie = false; S.t += avr ? 5 : 2; }   // interrupt entry/exit
      try { drive(p.args ? p.fn(...p.args) : p.fn(), p.fn, p.isr ? 'interrupt function' : 'callback function'); }
      finally { S.busy = false; if (p.isr) { S.inIsr = false; S.ie = true; } S.l = line; }
    }
    R.rearm();
  }
  // run a generator (interrupt function, callback) to the end without pausing
  function drive(r, fn, what) {
    if (!(fn instanceof GenFn)) return r;
    const S = inst.S;
    let x, k = 0;
    while (!(x = r.next()).done) {
      if (x.value === 1 && S.wake > S.t) S.t = S.wake;
      if (++k > 2000000) throw new RtError(`The ${what} never finishes (it seems to loop forever). ${what === 'interrupt function' ? 'An interrupt function must be short: set a flag and return.' : 'A callback must return quickly: set a flag and do the long work in loop().'}`);
    }
    return x.value;
  }
  boot(opts.startUs || 0);

  function runUntil(tUs) {
    if (rt.state === 'error' || rt.state === 'halted') return;
    rt.state = 'running';
    for (;;) {
      const { S, R } = inst;
      try {
        if (inst.timers.length) R.fireDue();
        if (inst.pending.length && S.ie && !S.busy) runIsrs();
        const due = R.nextDue();
        if (S.wake > S.t) {
          // sleeping (delay): timers still fire at their exact time
          if (due < S.wake && due <= tUs) { S.t = Math.max(S.t, due); continue; }
          if (S.wake > tUs) { if (S.t < tUs) S.t = tUs; break; }
          S.t = S.wake;
        } else if (S.t >= tUs) break;
        S.lim = inst.pending.length && S.ie ? -1 : Math.min(tUs, due);
        R.rearm();
        inside = true;
        const r = inst.gen.next();
        inside = false;
        if (r.done) { rt.state = 'halted'; break; }
        if (resetPending) { boot(S.t); rt.state = 'running'; }
      } catch (e) {
        inside = false;
        inst.S.busy = false;
        if (!handle(e)) return;
      }
    }
    const S = inst.S;
    if (avr && program.ramMax && program.ramBytes + inst.heap() > program.ramMax) {
      fail(`Out of memory: global variables (${program.ramBytes} bytes) plus the text in String variables (${inst.heap()} bytes) need more than the ${program.ramMax} bytes of RAM this board has. On a real board the program crashes or Strings silently become empty. Use shorter texts, F("…") for fixed texts, or char arrays.`);
      return;
    }
    loopRate();
  }

  // loop() runs per second, measured over at least 0.5 s between ends of loop() (setup() does not count)
  function loopRate() {
    const S = inst.S;
    if (S.loops === 0) return 0;
    if (hz.t === null) { hz.t = S.loopT0; hz.loops = 0; }
    const n = S.loops - hz.loops, span = S.loopT - hz.t;
    if (n > 0 && span >= 500000) {
      hz.value = Math.round((n * 1e6) / span);
      hz.t = S.loopT; hz.loops = S.loops;
    } else if (n === 0 && S.t - hz.t >= 1e6) hz.value = Math.floor(1e6 / (S.t - hz.t));
    else if (hz.value === 0 && n > 0 && span > 0) return Math.round((n * 1e6) / span);
    return hz.value;
  }

  function fail(msg, line) {
    const l = line ?? inst.S.l;
    rt.state = 'error';
    rt.error = { line: l, msg };
    hal.log?.('error', msg, l);
  }
  // returns true when the program goes on running (restart)
  function handle(e) {
    if (e instanceof HaltSignal) {
      if (e.kind === 'restart') { boot(inst.S.t, BOOT_US[board.core] || 0); rt.state = 'running'; return true; }
      rt.state = 'halted';
      return false;
    }
    if (e instanceof RtError) fail(e.message);
    else if (e instanceof RangeError && /call stack/i.test(e.message)) fail(stackMsg('a function'));
    else if (e instanceof TypeError && /null|undefined/.test(e.message)) fail('Null pointer: the code used a pointer or object that does not point at anything (it is NULL or was never set). On a real board this reads or writes random memory and usually crashes. Make the pointer point at a variable first, e.g. p = &x;');
    else fail(`Internal simulator error: ${e.message}. Please report this sketch.`);
    return false;
  }
  function stackMsg(name) {
    return `Recursion too deep (or local variables too big) in ${name}: the stack, the RAM for local variables (about ${program.spMax} bytes on this board), ran out. On a real board this crashes or resets the board. Make sure the function stops calling itself (or use a loop), and make big arrays global.`;
  }

  // ---- helpers used by the generated code (H) ----
  function makeHelpers(R, countStr, strCount) {
    const { S } = R;
    const charSigned = avr;
    const CharArr = charSigned ? Int8Array : Uint8Array;
    const libName = new WeakMap();
    const begun = new WeakSet(), nagged = new WeakSet();
    const cbCache = new WeakMap();
    const lbases = new WeakMap();
    const freed = new WeakSet();

    const oob = (j, a) => {
      warn(`Pointer goes outside its array: it reaches element [${j}] of an array that has ${a.length - 1} elements. On a real board this silently corrupts memory.`);
      return a.length - 1;
    };
    // A multi-dimensional array of numbers is ONE flat typed array (row-major, like C); its innermost rows are views
    // into it (H.flat). A pointer that walks off the end of a row into the next one stays inside the same C object.
    const flatAll = new WeakMap();      // ArrayBuffer → the whole flat typed array
    const far = (a, j) => {
      const all = ArrayBuffer.isView(a) ? flatAll.get(a.buffer) : undefined;
      if (!all) return { a, j: oob(j, a) };
      const k = a.byteOffset / a.BYTES_PER_ELEMENT + j;
      return { a: all, j: k >= 0 && k < all.length - 1 ? k : oob(k, all) };
    };
    const farGet = (a, j) => { const f = far(a, j); return f.a[f.j]; };
    const farSet = (a, j, v) => { const f = far(a, j); f.a[f.j] = v; return v; };
    class Ptr {
      constructor(a, i) { this.a = a; this.i = i; }
      get() { const a = this.a, i = this.i; return i >= 0 && i < a.length - 1 ? a[i] : farGet(a, i); }
      set(v) { const a = this.a, i = this.i; if (i >= 0 && i < a.length - 1) a[i] = v; else farSet(a, i, v); return v; }
      g(k) { const a = this.a, j = this.i + k; return j >= 0 && j < a.length - 1 ? a[j] : farGet(a, j); }
      s(k, v) { const a = this.a, j = this.i + k; if (j >= 0 && j < a.length - 1) a[j] = v; else farSet(a, j, v); return v; }
    }
    // the flat typed array behind a pointer into a multi-dimensional array of numbers, or null
    const flatOf = p => {
      let x = p.a, i = p.i;
      while (Array.isArray(x)) { x = x[i]; i = 0; }
      const all = ArrayBuffer.isView(x) ? flatAll.get(x.buffer) : undefined;
      return all ? new Ptr(all, x.byteOffset / x.BYTES_PER_ELEMENT + i) : null;
    };
    // pointer to a single variable (&x): reading/writing goes through the variable itself
    class Ref {
      constructor(get, set, o = 0) { this.get0 = get; this.set0 = set; this.o = o; }
      get() { if (this.o) { refOob(); return 0; } return this.get0(); }
      set(v) { if (this.o) { refOob(); return v; } return this.set0(v); }
      g(k) { if (k + this.o) { refOob(); return 0; } return this.get0(); }
      s(k, v) { if (k + this.o) { refOob(); return v; } return this.set0(v); }
    }
    const refOob = () => warn('A pointer to a single variable was used like an array (p[1], p + 1 …). On a real board this reads or writes whatever is next to the variable in memory.');
    const nul = what => { throw new RtError(`Null pointer: ${what} a pointer that is NULL (it does not point at anything yet). On a real board this reads or writes random memory and usually crashes. Make it point at something first, e.g. p = &x;`); };
    const libOf = idx => {
      const ref = program.libRefs[idx];
      const L = libs[ref.lib];
      if (!L) throw new RtError(`The library ${ref.lib} is not available in this simulator run.`);
      return { ref, L };
    };
    function* callLib(f, self, args, isGen) {
      const r = f.apply(self, args);
      if (isGen || f instanceof GenFn) return yield* r;
      return r;
    }
    const sh = stringHelpers({ avr, charSigned, fail: msg => { throw new RtError(msg); }, npos: avr ? 65535 : 4294967295 });

    const H = {
      ...sh,
      Ptr, Ref,
      cell(v) { let box = v; return new Ref(() => box, x => (box = x)); },
      // if (obj): a library object's operator bool (DeserializationError, JsonVariant), else its `valid` flag (WiFiClient …)
      truthy(x) {
        if (!x) return false;
        if (typeof x !== 'object') return true;
        if (typeof x['operator bool'] === 'function') return !!x['operator bool']();
        return !('valid' in x) || !!x.valid;
      },
      num(x) {
        if (typeof x === 'number') return x;
        if (typeof x === 'bigint') return Number(x);
        if (typeof x === 'boolean') return +x;
        if (typeof x === 'string') return parseFloat(x) || 0;
        if (x == null) return 0;
        return +x || 0;
      },
      big(x, signed) {
        const b = typeof x === 'bigint' ? x : BigInt(Math.trunc(H.num(x)) || 0);
        return signed ? BigInt.asIntN(64, b) : BigInt.asUintN(64, b);
      },
      f2big(x, signed) {
        const b = Number.isFinite(x) ? BigInt(Math.trunc(x)) : 0n;
        return signed ? BigInt.asIntN(64, b) : BigInt.asUintN(64, b);
      },
      str(x) {
        if (x == null) return '';
        if (typeof x === 'string') return x;
        if (x instanceof Ptr) return H.cs(x);
        return String(x);
      },
      // ---- arrays ----
      tstr(ctor, n, s) {
        const a = new ctor(n + 1);
        for (let k = 0; k < s.length && k < n; k++) a[k] = s.charCodeAt(k);
        return a;
      },
      ta(ctor, n, items) {
        const a = new ctor(n + 1);
        for (let k = 0; k < items.length && k < n; k++) a[k] = items[k];
        return a;
      },
      ja(n, items, mk) {
        const a = new Array(n + 1);
        for (let k = 0; k <= n; k++) a[k] = k < items.length && k < n ? items[k] : mk();
        return a;
      },
      nest(n, mk) { const a = new Array(n + 1); for (let k = 0; k <= n; k++) a[k] = mk(); return a; },
      // lay a nested array of numbers (dims e.g. [4, 3]) out in one flat typed array; each row becomes a view into it
      // (its spare slot is the next row's first element, as in C memory)
      flat(a, dims) {
        let total = 1;
        for (const n of dims) total *= n;
        if (!(total > 0)) return a;
        let leaf = a;
        for (let d = 1; d < dims.length; d++) leaf = leaf[0];
        const all = new leaf.constructor(total + 1), last = dims.length - 1, w = dims[last];
        flatAll.set(all.buffer, all);
        let off = 0;
        const walk = (x, d) => {
          for (let k = 0; k < dims[d]; k++) {
            if (d < last - 1) { walk(x[k], d + 1); continue; }
            all.set(x[k].subarray(0, w), off);
            x[k] = all.subarray(off, off + w + 1);
            off += w;
          }
        };
        walk(a, 0);
        return a;
      },
      // (byte *)grid, memset(grid, …): a pointer to the first number of a multi-dimensional array, over all of it
      flatp: p => (p instanceof Ptr && Array.isArray(p.a) ? flatOf(p) || p : p),
      acopy(d, s) {
        if (ArrayBuffer.isView(d)) d.set(s.subarray(0, d.length));
        else for (let k = 0; k < d.length; k++) {
          const v = s[k];
          if (v && v.$set) d[k].$set(v); else if (Array.isArray(v) || ArrayBuffer.isView(v)) H.acopy(d[k], v); else d[k] = v;
        }
      },
      *each(a, n, ctor) { for (let k = 0; k < n; k++) { const r = ctor(a[k]); if (ctor instanceof GenFn) yield* r; } return a; },
      // index check: out of range goes to the spare slot at the end (after a warning)
      ix(i, n, id) {
        if (i >= 0 && i < n) return i;
        const name = program.arrNames[id];
        warn(`Array index out of range: ${name}[${i}] but ${name} has only ${n} element${n === 1 ? '' : 's'} (${name}[0] … ${name}[${n - 1}]). On a real board this silently corrupts memory.`);
        return n;
      },
      at(a, i, id) { return a[H.ix(i, a.length - 1, id)]; },
      // ---- pointers ----
      padd(p, k) {
        if (p == null) { if (k) nul('pointer arithmetic on'); return null; }
        if (p instanceof H.BPtr) return new H.BPtr(p.reg, p.i + k, p.ctor);
        if (p instanceof Ptr) return new Ptr(p.a, p.i + k);
        if (p instanceof Ref) return new Ref(p.get0, p.set0, p.o + k);
        if (k) refOob();
        return p;
      },
      peq(a, b) {
        if (a === b) return true;
        if (a == null || b == null) return false;
        if (a instanceof Ptr && b instanceof Ptr) return a.a === b.a ? a.i === b.i : H.pdiff(a, b, true) === 0;
        if (a instanceof Ref && b instanceof Ref) return a.get0 === b.get0 && a.o === b.o;
        if (a instanceof Ptr) return a.a[a.i] === b;
        if (b instanceof Ptr) return b.a[b.i] === a;
        return false;
      },
      pdiff(a, b, quiet) {
        if (a instanceof Ptr && b instanceof Ptr) {
          if (a.a === b.a) return a.i - b.i;
          // two rows of the same multi-dimensional array
          const fa = flatOf(a), fb = flatOf(b);
          if (fa && fb && fa.a === fb.a) return fa.i - fb.i;
        }
        if (quiet) return NaN;
        if (a == null || b == null) nul('subtracting or comparing');
        warn('Two pointers into different variables were subtracted or compared. The result means nothing on a real board.');
        return 0;
      },
      d(p) {
        if (p == null) nul('the code used ->/* on');
        if (p instanceof Ptr || p instanceof Ref) return p.get();
        return p;
      },
      sg(p, k) {
        if (p == null) nul('the code indexed');
        if (p instanceof Ptr) return p.g(k);
        if (k) refOob();
        return p;
      },
      rowOf(p) { if (p == null) nul('the code used * on'); return p.get(); },
      // ---- C strings ----
      cs(p) {
        if (p == null) return '';
        if (typeof p === 'string') return p;
        if (p instanceof Ref) return String.fromCharCode(p.get() & 255);
        const a = p.a;
        let s = '';
        for (let j = p.i; j < a.length - 1; j++) {
          const c = a[j] & 255;
          if (!c) return s;
          s += String.fromCharCode(c);
        }
        if (p.i < a.length - 1) warn('A char array was used as text but it has no terminating 0 (it is completely full). On a real board the text runs on into whatever is next in memory: make the array one character longer.');
        return s;
      },
      litOf(x) {
        if (x == null || x instanceof Ptr) return x ?? null;
        // a library returning char* as an array of char codes (Keypad's makeKeymap)
        if (Array.isArray(x) || ArrayBuffer.isView(x)) {
          const a = new CharArr(x.length + 1);
          for (let k = 0; k < x.length; k++) a[k] = typeof x[k] === 'string' ? x[k].charCodeAt(0) : x[k];
          return new Ptr(a, 0);
        }
        const s = String(x);
        return new Ptr(H.tstr(CharArr, s.length + 1, s), 0);
      },
      cstrOf: s => new Ptr(H.tstr(CharArr, s.length + 1, s), 0),
      tca(s, p, n, off = 0) {
        if (p == null || n <= 0) return;
        const t = s.slice(off, off + n - 1);
        for (let k = 0; k < t.length; k++) p.s(k, t.charCodeAt(k));
        p.s(t.length, 0);
      },
      bytes(p, n) { let s = ''; for (let k = 0; k < n; k++) s += String.fromCharCode(p.g(k) & 255); return s; },
      lp: p => (p instanceof Ptr ? H.view(p) : p),
      // a whole array as a ref (template-style library methods such as EEPROM.put(addr, array)): exactly n elements
      aref(a, dims) {
        const exact = (x, d) => (d.length === 0 ? x : ArrayBuffer.isView(x) ? x.subarray(0, d[0]) : x.slice(0, d[0]).map(y => exact(y, d.slice(1))));
        const v = exact(a, dims);
        return new Ref(() => v, () => {});
      },
      tref(r, type) { if (r && typeof r === 'object') r.type = type; return r; },
      view(p) {
        if (p == null || typeof p === 'string') return p;
        if (!(p instanceof Ptr)) return p;
        if (p instanceof H.BPtr) p.sync();
        if (ArrayBuffer.isView(p.a)) return p.a.subarray(p.i, p.a.length - 1);
        // a multi-dimensional array of numbers reaches a library as its flat memory: makeKeymap(keys) …
        const f = flatOf(p);
        if (f) return f.a.subarray(f.i, f.a.length - 1);
        return p.i === 0 ? p.a : p.a.slice(p.i, p.a.length - 1);
      },
      // ---- numbers ----
      idiv(a, b) { if (b === 0) return div0(a, false); return a / b; },
      imod(a, b) { if (b === 0) return div0(a, true); return a % b; },
      ldiv(a, b) { if (b === 0n) return BigInt(div0(0, false)); return a / b; },
      lmod(a, b) { if (b === 0n) { div0(0, true); return a; } return a % b; },
      cround: x => (x < 0 ? -Math.round(-x) : Math.round(x)),
      fmod: (a, b) => a % b,
      // ---- printing ----
      pS: (v, base) => printSigned(v, base),
      pU: (v, base) => printUnsigned(v, base),
      pB: (v, base, signed) => printBig(v, base, signed),
      pF: (x, d) => printFloat(x, d, avr),
      pD(x, base) {
        if (typeof x === 'string') return x;
        if (typeof x === 'bigint') return printBig(x, base ?? 10, true);
        if (typeof x === 'boolean') return x ? '1' : '0';
        if (x instanceof Ptr) return H.cs(x);
        if (typeof x === 'number') {
          if (Number.isInteger(x) && Math.abs(x) <= 4294967295) return x < 0 ? printSigned(x, base ?? 10) : printUnsigned(x, base ?? 10);
          return printFloat(x, base ?? 2, avr);
        }
        return x == null ? '' : String(x);
      },
      fmt: (f, args) => sprintf(f, args, program.abi),
      // ---- Strings ----
      scat(a, b) {
        countStr();
        if (avr && !S.inSetup && strCount() === 400)
          warn('This sketch keeps joining Strings with + inside loop(). On a board with 2 KB of RAM this fragments the memory and the board can crash or reset after a while. Print the parts one after another, or build the text in a char array with snprintf().');
        S.t += avr ? 8 + (a.length + b.length) * 0.4 : 0.3;
        return a + b;
      },
      slen: s => (s.length ? s.length + 5 : 0),
      salen: a => { let n = 0; for (const s of a) n += s.length ? s.length + 5 : 0; return n; },
      // ---- stack ----
      stack(name) { S.sp = 0; throw new RtError(stackMsg(`'${name}()'`)); },
      // ---- function pointers and callbacks ----
      *cf(f, args) {
        if (f == null) nul('the code called a function through');
        const r = f(...args);
        if (f instanceof GenFn) return yield* r;
        return r;
      },
      // a sketch function handed to a library: a plain JS function that runs it to the end. `ad` (from the compiler)
      // converts the library's arguments (numbers, strings, byte arrays) and names the C parameter types (w.params)
      cb(fn, ad) {
        if (fn == null) return null;
        let w = cbCache.get(fn);
        if (!w) {
          w = ad
            ? (...a) => { const r = drive(fn(...a.map((v, i) => (ad.conv[i] ? ad.conv[i](v) : v))), fn, 'callback function'); return ad.out ? ad.out(r) : r; }
            : (...a) => drive(fn(...a), fn, 'callback function');
          w.$target = fn;
          if (ad) { w.params = ad.params; w.ret = ad.ret; }
          cbCache.set(fn, w);
        }
        return w;
      },
      // a library calls a method the sketch's class overrides: pick the override for this many arguments (virtual slot)
      vcall(self, a, list, sup) {
        let pick = list.find(x => x[1].conv.length === a.length);
        if (!pick) for (const x of list) if (x[1].conv.length < a.length && (!pick || x[1].conv.length > pick[1].conv.length)) pick = x;
        if (!pick) return typeof sup === 'function' ? sup.apply(self, a) : undefined;
        const [slot, ad] = pick;
        const f = self[`$v${slot}`];
        const r = drive(f(self, ...a.slice(0, ad.conv.length).map((v, i) => (ad.conv[i] ? ad.conv[i](v) : v))), f, 'callback function');
        return ad.out ? ad.out(r) : r;
      },
      // base class for a sketch class deriving from a library class: the library's own class when it has one
      lbase(idx) {
        const { ref, L } = libOf(idx);
        const spec = L.classes[ref.name];
        let B = lbases.get(spec);
        if (!B) {
          if (spec.impl) B = class extends spec.impl { constructor() { super(H.$ctx); } };
          else {
            B = class { constructor() { this.$lib = spec.create(H.$ctx, []); } };
            for (const m of Object.keys(spec.methods || {})) B.prototype[m] = function (...a) { return this.$lib[m]?.(...a); };
          }
          lbases.set(spec, B);
        }
        return B;
      },
      pure: sig => () => { throw new RtError(`pure virtual method called: '${sig}' has no body. On a real board the program aborts and the board restarts.`); },
      // run a destructor (or any sketch function) to the end
      run(fn, ...a) { return drive(fn(...a), fn, 'destructor'); },
      del(p) {
        if (p == null) return;
        const key = p instanceof Ptr ? p.a : p;
        if (freed.has(key)) throw new RtError('The same object was deleted twice (double free). On a real board this corrupts the heap and the board crashes or restarts. Set the pointer to nullptr after delete.');
        freed.add(key);
        if (typeof p.$dtor === 'function') p.$dtor();
      },
      // call through a std::function
      *sfn(f, args) {
        if (f == null) throw new RtError('A std::function was called but holds no function (std::bad_function_call). On a real board the program aborts and the board restarts. Assign a function or lambda to it first, or check it with if (callback) …');
        const r = f(...args);
        if (f instanceof GenFn) return yield* r;
        return r;
      },
      // a reference parameter of a callback: a ref from the library, or a fresh cell holding a plain value
      asRef: (v, conv) => (v != null && typeof v === 'object' && typeof v.get === 'function' && typeof v.set === 'function' ? v : H.cell(conv(v))),
      // a pointer argument of a callback from a library value (byte array, string, Ptr)
      bp(v, ctor) {
        if (v == null) return null;
        if (v instanceof Ptr) return v;
        if (typeof v === 'string') return new Ptr(H.tstr(ctor, v.length + 1, v), 0);
        if (ArrayBuffer.isView(v) || Array.isArray(v)) { const a = new ctor(v.length + 1); for (let k = 0; k < v.length; k++) a[k] = Number(v[k]); return new Ptr(a, 0); }
        return v;
      },
      // ---- std::vector (a JS array of element values) ----
      vpush(v, x) { v.push(x); S.t += avr ? 4 : 0.2; },
      vpop(v) { if (!v.length) throw new RtError('pop_back() on an empty std::vector. On a real board this corrupts memory and usually crashes. Check !v.empty() first.'); v.pop(); },
      vfill(n, mk) { const v = []; for (let k = 0; k < n; k++) v.push(mk()); return v; },
      vresize(v, n, mk) { if (n < v.length) v.length = Math.max(0, n); else while (v.length < n) v.push(mk()); },
      vassign(v, n, mk) { v.length = 0; while (v.length < n) v.push(mk()); },
      vget(v, i, id) {
        if (i >= 0 && i < v.length) return v[i];
        warn(`Vector index out of range: ${program.arrNames[id] || 'vector'}[${i}] but it has ${v.length} element${v.length === 1 ? '' : 's'}. On a real board this reads random memory: check i < size(), or use .at(i).`);
        return 0;
      },
      vset(v, i, x, id) {
        if (i >= 0 && i < v.length) { v[i] = x; return x; }
        if (id < 0) H.vat(v, i);
        warn(`Vector index out of range: ${program.arrNames[id] || 'vector'}[${i}] = … but it has ${v.length} element${v.length === 1 ? '' : 's'}. On a real board this corrupts memory. Use push_back() to add elements.`);
        return x;
      },
      vat(v, i) {
        if (i >= 0 && i < v.length) return v[i];
        throw new RtError(`std::out_of_range from vector::at: index ${i} but the vector has ${v.length} element${v.length === 1 ? '' : 's'}. On a real board the program aborts and the board restarts.`);
      },
      vins(v, i, x) { if (i < 0 || i > v.length) throw new RtError(`vector::insert at position ${i} of a ${v.length}-element vector: outside the vector. On a real board this corrupts memory.`); v.splice(i, 0, x); return i; },
      vdel(v, i, j = i + 1) { if (i < 0 || j > v.length || j < i) throw new RtError(`vector::erase of positions ${i}…${j - 1} in a ${v.length}-element vector: outside the vector. On a real board this corrupts memory.`); v.splice(i, j - i); return i; },
      // std::sort over vector iterators / array pointers, with an optional comparison (a "less than" function)
      vsort(v, i, j, cmp) {
        const part = v.slice(i, j).sort(cmp ? (a, b) => (cmp(a, b) ? -1 : cmp(b, a) ? 1 : 0) : (a, b) => (a < b ? -1 : a > b ? 1 : 0));
        for (let k = 0; k < part.length; k++) v[i + k] = part[k];
        S.t += part.length * Math.log2(part.length + 1) * (avr ? 2 : 0.1);
      },
      psort(p, q, cmp) {
        if (!(p instanceof Ptr) || !(q instanceof Ptr) || p.a !== q.a) throw new RtError('std::sort needs two pointers into the same array, like sort(a, a + n).');
        H.vsort(p.a, p.i, Math.min(q.i, p.a.length - 1), cmp);
      },
      // library collections in a range-based for loop
      items(o) { return o == null ? [] : Array.isArray(o) ? o : [...o]; },
      // a copy of an array (by-value lambda capture)
      aclone(a) {
        if (ArrayBuffer.isView(a)) return a.slice();
        const c = a.map(x => (x && typeof x.$clone === 'function' ? x.$clone() : Array.isArray(x) || ArrayBuffer.isView(x) ? H.aclone(x) : x));
        if (!Array.isArray(a[0])) return c;
        // a multi-dimensional array of numbers stays one flat block
        const dims = [];
        let x = a;
        while (Array.isArray(x)) { dims.push(x.length - 1); x = x[0]; }
        return ArrayBuffer.isView(x) && flatAll.has(x.buffer) ? H.flat(c, [...dims, x.length - 1]) : c;
      },
      // ---- libraries ----
      lnew(idx, args, tmpl) {
        const { ref, L } = libOf(idx);
        const spec = L.classes[ref.name];
        if (tmpl) args.tmpl = tmpl;
        const obj = spec.create(H.$ctx, args);
        if (obj && typeof obj === 'object') libName.set(obj, ref.name);
        return obj;
      },
      lglobal(idx, name) {
        const { L } = libOf(idx);
        const g = L.globals[name];
        const obj = g.create(H.$ctx);
        if (obj && typeof obj === 'object') { libName.set(obj, g.cls || name); nagged.add(obj); }
        H.$ctx.globals[name] = obj;
        return obj;
      },
      lty(idx) { const { ref, L } = libOf(idx); return L.types[ref.name](); },
      lconst(idx) { const { ref, L } = libOf(idx); return L.constants[ref.name]; },
      lstatic(idx, name) { const { ref, L } = libOf(idx); return L.classes[ref.name].statics[name]; },
      lcopy(v) {
        if (!v || typeof v !== 'object') return v;
        if (typeof v.clone === 'function') return v.clone();
        return Object.assign(Object.create(Object.getPrototypeOf(v)), v);
      },
      *lstaticCall(idx, name, args) {
        const { ref, L } = libOf(idx);
        const st = L.classes[ref.name].statics[name];
        return yield* callLib(typeof st === 'function' ? st : st.fn, null, [H.$ctx, ...args], false);
      },
      *lf(idx, args, types) {
        const { ref, L } = libOf(idx);
        H.$ctx.argTypes = types;
        return yield* callLib(L.functions[ref.name].fn, null, [H.$ctx, ...args], false);
      },
      *lc(obj, name, args, types) {
        if (obj == null) nul(`the code called ${name}() on`);
        const f = obj[name];
        if (typeof f !== 'function') throw new RtError(`${name}() is not available on this ${libName.get(obj) || 'library'} object in the simulator.`);
        if (BEGIN_METHODS.includes(name)) begun.add(obj);
        else if (!begun.has(obj) && !nagged.has(obj) && !NO_BEGIN_NEEDED.test(name) && !SELF_STARTING.has(libName.get(obj))) {
          const starter = BEGIN_METHODS.find(m => typeof obj[m] === 'function');
          if (starter) {
            nagged.add(obj);
            const cls = libName.get(obj) || 'library';
            warn(`${name}() was used on ${/^[AEIOU]/i.test(cls) ? 'an' : 'a'} ${cls} object before ${starter}() was called on it. Call ${starter}(…) in setup() first, otherwise the real library does not talk to the hardware.`);
          }
        }
        H.$ctx.argTypes = types;
        return yield* callLib(f, obj, args, false);
      },
      // EEPROM[i] (read / update like the real EERef)
      lrd(o, i) { const f = o.read; return drive(f.call(o, i), f, 'library'); },
      lwr(o, i, v) { const f = o.update || o.write; drive(f.call(o, i, v), f, 'library'); return v; },
      // print fallback for classes that only have write(byte)
      *lwrite(obj, text) {
        let n = 0;
        for (let k = 0; k < text.length; k++) {
          const r = yield* H.lc(obj, 'write', [text.charCodeAt(k)], null);
          n += typeof r === 'number' ? r : 1;
        }
        return n;
      },
    };
    Object.assign(H, memoryHelpers(H, R));
    function div0(a, mod) {
      if (board.core === 'esp32' || board.core === 'esp32c3' || board.core === 'esp8266')
        throw new RtError(`Division by zero: the divisor is 0. On this board that crashes the program (${board.core === 'esp8266' ? 'Exception (0)' : "Guru Meditation Error: Core 1 panic'ed (IntegerDivideByZero)"}) and the board restarts. Check the value before dividing.`);
      warn(`Division by zero: the divisor is 0. This board does not stop, it just gives a wrong result (${mod ? 'the remainder is the number itself' : avr ? '-1' : '0'}). Check the value before dividing.`);
      return mod ? a : avr ? -1 : 0;
    }
    return H;
  }

  return rt;
}
