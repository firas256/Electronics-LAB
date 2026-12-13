// R-lang — the core Arduino API at run time (the `C` object the generated code calls).
// Every call costs the virtual CPU time it takes on the real chip (digitalWrite ≈ 3.4 µs and analogRead ≈ 112 µs on a
// 16 MHz AVR, much less on an ESP32), and talks to the hardware only through the HAL.

import { SerialPort } from './serial.js';
import { strtol, strtod, itoa, dtostrf, sprintf, sscanf } from './format.js';

// µs per call, by core family
const COSTS = {
  avr: { pinMode: 3.6, dw: 3.4, dr: 3.0, ar: 112, aw: 5.4, shiftBit: 12, map: 45, random: 40, str: 0.6 },
  esp32: { pinMode: 1.2, dw: 0.12, dr: 0.1, ar: 10, aw: 2.5, shiftBit: 0.4, map: 0.1, random: 0.2, str: 0.02 },
  esp8266: { pinMode: 1.5, dw: 0.5, dr: 0.4, ar: 90, aw: 3, shiftBit: 1, map: 0.2, random: 0.5, str: 0.05 },
  rp2040: { pinMode: 1, dw: 0.2, dr: 0.15, ar: 4, aw: 1.5, shiftBit: 0.5, map: 0.2, random: 0.3, str: 0.05 },
};

export class HaltSignal { constructor(kind) { this.kind = kind; } }

export function createCore(R) {
  const { S, hal, board, H } = R;
  const core = board.core;
  const avr = core === 'avr', esp = core === 'esp32' || core === 'esp32c3';
  const K = COSTS[avr ? 'avr' : esp ? 'esp32' : core === 'esp8266' ? 'esp8266' : 'rp2040'];
  // the sim's HAL may already charge the time of a call (rt.advance); then the core adds nothing
  const charge = (t0, us) => { if (S.t === t0) S.t += us; };
  const ser = (board.serial && board.serial.length ? board.serial : [{ name: 'Serial', usb: true }]).map((s, i) => new SerialPort(R, i, s));
  const halRes = typeof hal.analogReadResolution === 'function', halRef = typeof hal.analogReference === 'function';
  let adcRes = board.adcBits || (avr ? 10 : 12);
  let pwmBits = 8;
  let aref = 0;            // AVR analogReference: 0 = DEFAULT (vcc)
  let seed = 1, seeded = false;
  let toneUntil = -1;
  let tok = null;          // strtok state
  const ledcCh = new Map(), ledcPin = new Map();

  // ---- C strings over pointers (H.Ptr into a char array) ----
  const cstr = p => H.cs(p);
  const putStr = (p, s, fn) => {
    const room = p.a.length - 1 - p.i;
    if (s.length + 1 > room) R.warn(`${fn}() writes ${s.length + 1} bytes but the buffer only has room for ${Math.max(0, room)}. On a real board this silently corrupts memory: make the char array bigger.`);
    const n = Math.min(s.length, Math.max(0, room - 1));
    for (let k = 0; k < n; k++) p.a[p.i + k] = s.charCodeAt(k);
    if (room > 0) p.a[p.i + n] = 0;
    return p;
  };
  const needPtr = (p, fn) => { if (p == null) R.fail(`${fn}() was given a NULL pointer: it needs a char array to work on.`); return p; };
  const C = {
    ser,
    // ---- digital / analog ----
    pinMode(pin, mode) { const t0 = S.t; hal.pinMode(pin, mode); charge(t0, K.pinMode); },
    digitalWrite(pin, v) { const t0 = S.t; hal.digitalWrite(pin, v ? 1 : 0); charge(t0, board.ioUs ?? K.dw); },
    digitalRead(pin) { const t0 = S.t; const v = hal.digitalRead(pin) ? 1 : 0; charge(t0, board.ioUs ?? K.dr); return v; },
    analogRead(pin) {
      const t0 = S.t;
      let v = hal.analogRead(pin) | 0;
      charge(t0, board.adcUs ?? K.ar);
      if (halRes) return v;
      const bits = board.adcBits || (avr ? 10 : 12);
      if (avr && aref && !halRef) {
        const ref = aref === 3 ? (board.type === 'mega' ? 2.56 : 1.1) : 1.1;
        v = Math.min(1023, Math.round(v * (board.adcMaxV || 5) / ref));
      }
      if (adcRes !== bits) v = adcRes > bits ? v << (adcRes - bits) : v >> (bits - adcRes);
      return v;
    },
    analogReadMilliVolts(pin) { const t0 = S.t; const v = hal.analogReadMilliVolts(pin) >>> 0; charge(t0, board.adcUs ?? K.ar); return v; },
    analogReadResolution(bits) {
      if (bits < 9 || bits > 16) R.warn(`analogReadResolution(${bits}): use a value from 9 to 12 bits.`);
      adcRes = Math.max(1, Math.min(16, bits));
      if (halRes) hal.analogReadResolution(adcRes);
    },
    analogWriteResolution(bits) { pwmBits = Math.max(1, Math.min(16, bits)); },
    // AVR analogReference(): DEFAULT 1, EXTERNAL 0, INTERNAL 3 (Mega: INTERNAL1V1 2, INTERNAL2V56 3)
    analogReference(mode) {
      aref = mode === 1 ? 0 : mode;
      if (halRef) hal.analogReference(mode === 1 ? 'DEFAULT' : mode === 0 ? 'EXTERNAL' : mode === 2 ? 'INTERNAL1V1' : board.type === 'mega' ? 'INTERNAL2V56' : 'INTERNAL');
    },
    analogWrite(pin, v) {
      const t0 = S.t;
      if (avr) {
        if (v < 0 || v > 255) R.warn(`analogWrite(${pin}, ${v}): the value must be 0–255 on this board. The chip only keeps the low 8 bits, so it outputs ${v & 255}. Use map() or constrain() to keep it in range.`);
        if (toneUntil > S.t && (pin === 3 || pin === 11) && board.type !== 'mega')
          R.warn(`analogWrite(${pin}) does not work while tone() is playing: tone() uses Timer2, which also makes the PWM on pins 3 and 11.`);
        hal.analogWrite(pin, v === 255 ? 255 : v & 255, 8);
      } else hal.analogWrite(pin, v, pwmBits);
      charge(t0, K.aw);
    },
    // ---- time ----
    millis: () => Math.floor((S.t - S.t0) / 1000) >>> 0,
    micros: avr ? () => (Math.floor((S.t - S.t0) / 4) * 4) >>> 0 : () => Math.floor(S.t - S.t0) >>> 0,
    *delay(ms) {
      // delay() counts Timer0 interrupts: with interrupts off (inside an ISR or after noInterrupts()) it never ends
      if (S.inIsr) R.warn(`delay() inside an interrupt function: on a real board it never returns, because interrupts are switched off while the interrupt function runs. Set a flag in the interrupt function and do the waiting in loop().`);
      else if (!S.ie && avr) R.warn(`delay() after noInterrupts(): millis() stops counting while interrupts are off, so on a real board this delay never ends. Call interrupts() first.`);
      yield* R.sleep(ms * 1000);
    },
    *delayMicroseconds(us) {
      if (us < 100) { S.t += us; if (S.t >= S.lim) yield 0; } else yield* R.sleep(us);
    },
    *yieldNow() { S.t += 0.5; if (S.t >= S.lim) yield 0; },
    pulseIn(pin, level, timeout = 1000000) { const t0 = S.t; const v = hal.pulseIn(pin, level, timeout) >>> 0; charge(t0, K.dr * 2); return v; },
    tone(pin, freq, dur = 0) {
      if (freq < 31 && avr) R.warn(`tone(${pin}, ${freq}): the lowest frequency tone() can make on this board is 31 Hz.`);
      toneUntil = dur ? S.t + dur * 1000 : Infinity;
      hal.tone(pin, freq, dur);
    },
    noTone(pin) { toneUntil = -1; hal.noTone(pin); },
    shiftOut(d, c, order, v) { const t0 = S.t; hal.shiftOut(d, c, order, v & 255); charge(t0, 8 * K.shiftBit); },
    shiftIn(d, c, order) { const t0 = S.t; const v = hal.shiftIn(d, c, order) & 255; charge(t0, 8 * K.shiftBit); return v; },
    // ---- interrupts ----
    pin2irq(pin) {
      if (avr) return board.interrupts?.[pin] ?? -1;
      return board.pins && !(pin in board.pins) ? -1 : pin;
    },
    attachInterrupt(num, fn, mode) {
      let pin = num;
      if (avr) {
        const e = Object.entries(board.interrupts || {}).find(([, n]) => n === num);
        if (!e) {
          const intOf = board.interrupts?.[num];
          R.warn(intOf !== undefined
            ? `attachInterrupt(${num}, …): on this board the first value is the interrupt NUMBER, not the pin. For pin ${num} write attachInterrupt(digitalPinToInterrupt(${num}), …). Nothing was attached.`
            : `attachInterrupt(${num}, …): this board has no interrupt number ${num}. Use attachInterrupt(digitalPinToInterrupt(pin), …) with one of the pins ${Object.keys(board.interrupts || {}).join(', ')}.`);
          return;
        }
        pin = +e[0];
      } else if (num < 0) {
        R.warn('attachInterrupt(): digitalPinToInterrupt() returned -1 because that pin cannot make interrupts. Nothing was attached.');
        return;
      }
      const trig = () => R.interrupt(fn);
      trig.$target = fn;
      hal.attachInterrupt(pin, trig, mode);
    },
    detachInterrupt(num) {
      let pin = num;
      if (avr) { const e = Object.entries(board.interrupts || {}).find(([, n]) => n === num); if (!e) return; pin = +e[0]; }
      hal.detachInterrupt(pin);
    },
    // interrupts that arrived meanwhile run right after interrupts() (between the next statements)
    interrupts() { S.ie = true; R.rearm(); },
    noInterrupts() { S.ie = false; R.rearm(); },
    // ---- maths ----
    map(x, a, b, c, d) {
      S.t += K.map;
      const run = (b - a) | 0;
      if (run === 0) {
        R.warn(`map(${x}, ${a}, ${b}, …): the input range ${a}…${b} is empty, so map() divides by zero and returns ${avr ? -1 + c : -1}.`);
        return avr ? (c - 1) | 0 : -1;
      }
      return ((Math.imul((x - a) | 0, (d - c) | 0) / run | 0) + c) | 0;
    },
    // avr-libc random(): Park–Miller "minimal standard" generator, seed 1 after reset
    random(max) {
      S.t += K.random;
      if (max === 0) return 0;
      if (!avr && max < 0) return 0;
      return avr || seeded ? (next() % max) | 0 : hwRandom(max);
    },
    // qsort(base, n, size, compare): compare(a, b) gets pointers to two elements and returns <0, 0 or >0
    qsort(p, n, cmp) {
      if (p == null) R.fail('qsort() was given a NULL pointer.');
      if (!(p instanceof H.Ptr) || typeof cmp !== 'function') return;
      const a = p.a, i0 = p.i, m = Math.max(0, Math.min(n, a.length - 1 - i0));
      if (n > m) R.warn(`qsort() is told to sort ${n} elements but the array only has ${m} from there. On a real board this sorts whatever lies next in memory.`);
      const box = v => new H.Ptr([v, v], 0);
      const part = Array.from({ length: m }, (_, k) => a[i0 + k]).sort((x, y) => (Number(cmp(box(x), box(y))) | 0));
      for (let k = 0; k < m; k++) a[i0 + k] = part[k];
      S.t += m * Math.log2(m + 1) * (avr ? 6 : 0.3);
    },
    random2(lo, hi) {
      if (lo >= hi) return lo;
      return (C.random((hi - lo) | 0) + lo) | 0;
    },
    randomSeed(s) { if (s !== 0) { seed = s >>> 0; seeded = true; } },
    isnan: x => (Number.isNaN(x) ? 1 : 0),
    isinf: x => (x === Infinity ? 1 : x === -Infinity ? -1 : 0),
    // ---- characters ----
    toupper: c => (c >= 97 && c <= 122 ? c - 32 : c),
    tolower: c => (c >= 65 && c <= 90 ? c + 32 : c),
    toAscii: c => c & 127,
    isdigit: c => +(c >= 48 && c <= 57), isalpha: c => +((c | 32) >= 97 && (c | 32) <= 122),
    isalnum: c => +(C.isdigit(c) || C.isalpha(c)), isspace: c => +(c === 32 || (c >= 9 && c <= 13)),
    isupper: c => +(c >= 65 && c <= 90), islower: c => +(c >= 97 && c <= 122), isprint: c => +(c >= 32 && c < 127),
    ispunct: c => +(c > 32 && c < 127 && !C.isalnum(c)), isxdigit: c => +(C.isdigit(c) || ((c | 32) >= 97 && (c | 32) <= 102)),
    iscntrl: c => +((c >= 0 && c < 32) || c === 127), isgraph: c => +(c > 32 && c < 127),
    isDigit: c => C.isdigit(c), isAlpha: c => C.isalpha(c), isAlphaNumeric: c => C.isalnum(c), isSpace: c => C.isspace(c),
    isWhitespace: c => +(c === 32 || c === 9), isUpperCase: c => C.isupper(c), isLowerCase: c => C.islower(c), isPunct: c => C.ispunct(c),
    isHexadecimalDigit: c => C.isxdigit(c), isPrintable: c => C.isprint(c), isControl: c => C.iscntrl(c), isAscii: c => +(c >= 0 && c < 128),
    isGraph: c => C.isgraph(c),
    // ---- C strings ----
    strlen(p) { needPtr(p, 'strlen'); const s = cstr(p); S.t += s.length * K.str; return s.length; },
    strcmp(a, b) { return cmp(cstr(needPtr(a, 'strcmp')), cstr(needPtr(b, 'strcmp')), Infinity, false); },
    strncmp(a, b, n) { return cmp(cstr(needPtr(a, 'strncmp')), cstr(needPtr(b, 'strncmp')), n, false); },
    strcasecmp(a, b) { return cmp(cstr(a), cstr(b), Infinity, true); },
    strncasecmp(a, b, n) { return cmp(cstr(a), cstr(b), n, true); },
    strcpy(d, s) { return putStr(needPtr(d, 'strcpy'), cstr(needPtr(s, 'strcpy')), 'strcpy'); },
    strncpy(d, s, n) {
      needPtr(d, 'strncpy');
      const src = cstr(needPtr(s, 'strncpy')).slice(0, n);
      if (n > d.a.length - 1 - d.i) R.warn(`strncpy(): the length ${n} is bigger than the buffer. On a real board this silently corrupts memory.`);
      for (let k = 0; k < n && d.i + k < d.a.length - 1; k++) d.a[d.i + k] = k < src.length ? src.charCodeAt(k) : 0;
      return d;
    },
    strcat(d, s) {
      needPtr(d, 'strcat');
      const cur = cstr(d);
      putStr(new H.Ptr(d.a, d.i + cur.length), cstr(needPtr(s, 'strcat')), 'strcat');
      return d;
    },
    strncat(d, s, n) {
      const cur = cstr(needPtr(d, 'strncat'));
      putStr(new H.Ptr(d.a, d.i + cur.length), cstr(needPtr(s, 'strncat')).slice(0, n), 'strncat');
      return d;
    },
    strstr(h, n) { const k = cstr(needPtr(h, 'strstr')).indexOf(cstr(needPtr(n, 'strstr'))); return k < 0 ? null : new H.Ptr(h.a, h.i + k); },
    strchr(p, c) {
      const s = cstr(needPtr(p, 'strchr'));
      const k = (c & 255) === 0 ? s.length : s.indexOf(String.fromCharCode(c & 255));
      return k < 0 ? null : new H.Ptr(p.a, p.i + k);
    },
    strrchr(p, c) {
      const s = cstr(needPtr(p, 'strrchr'));
      const k = (c & 255) === 0 ? s.length : s.lastIndexOf(String.fromCharCode(c & 255));
      return k < 0 ? null : new H.Ptr(p.a, p.i + k);
    },
    strtok(p, delim) {
      if (p != null) tok = p;
      if (tok == null) return null;
      const d = cstr(delim);
      let i = tok.i;
      const a = tok.a;
      while (i < a.length - 1 && a[i] && d.includes(String.fromCharCode(a[i] & 255))) i++;
      if (i >= a.length - 1 || !a[i]) { tok = null; return null; }
      const start = i;
      while (i < a.length - 1 && a[i] && !d.includes(String.fromCharCode(a[i] & 255))) i++;
      if (i < a.length - 1 && a[i]) { a[i] = 0; tok = new H.Ptr(a, i + 1); } else tok = null;
      return new H.Ptr(a, start);
    },
    // memset/memcpy/memcmp work on the bytes like on the chip (memory.js): arrays, structs with their real layout,
    // single variables (the compiler passes the C kind of a pointed-to number, e.g. 'f4' for a float)
    memset(p, v, n, kind) {
      H.memWrite(p, new Uint8Array(Math.max(0, n)).fill(v & 255), kind, 'memset');
      return p;
    },
    memcpy(d, s, n, dk, sk) {
      H.memWrite(d, H.memRead(s, Math.max(0, n), sk, 'memcpy').slice(), dk, 'memcpy');
      return d;
    },
    memcmp(a, b, n, ak, bk) {
      const ba = H.memRead(a, Math.max(0, n), ak, 'memcmp'), bb = H.memRead(b, Math.max(0, n), bk, 'memcmp');
      for (let k = 0; k < n; k++) if (ba[k] !== bb[k]) return ba[k] - bb[k];
      return 0;
    },
    atoi(p) { return wrapInt(strtol(cstr(needPtr(p, 'atoi')), 10, 32).v); },
    atol(p) { return strtol(cstr(needPtr(p, 'atol')), 10, 32).v; },
    atof(p) { return R.dbl(strtod(cstr(needPtr(p, 'atof'))).v); },
    strtol(p, end, base) { const r = strtol(cstr(needPtr(p, 'strtol')), base, 32); if (end) end.set(new H.Ptr(p.a, p.i + r.end)); return r.v; },
    strtoul(p, end, base) { const r = strtol(cstr(needPtr(p, 'strtoul')), base, 33); if (end) end.set(new H.Ptr(p.a, p.i + r.end)); return r.v >>> 0; },
    strtod(p, end) { const r = strtod(cstr(needPtr(p, 'strtod'))); if (end) end.set(new H.Ptr(p.a, p.i + r.end)); return R.dbl(r.v); },
    itoa(v, buf, radix) { return putStr(needPtr(buf, 'itoa'), itoa(v, radix, R.intBits, true), 'itoa'); },
    ltoa(v, buf, radix) { return putStr(needPtr(buf, 'ltoa'), itoa(v, radix, 32, true), 'ltoa'); },
    utoa(v, buf, radix) { return putStr(needPtr(buf, 'utoa'), itoa(v, radix, R.intBits, false), 'utoa'); },
    ultoa(v, buf, radix) { return putStr(needPtr(buf, 'ultoa'), itoa(v, radix, 32, false), 'ultoa'); },
    dtostrf(v, w, prec, buf) { return putStr(needPtr(buf, 'dtostrf'), dtostrf(v, w, prec, avr), 'dtostrf'); },
    sprintf(buf, lim, fmt, args) {
      const s = sprintf(fmt, args, R.abi);
      S.t += (avr ? 30 : 1) + s.length * K.str * 4;
      needPtr(buf, lim < 0 ? 'sprintf' : 'snprintf');
      if (lim < 0) putStr(buf, s, 'sprintf');
      else if (lim > 0) {
        if (lim > buf.a.length - 1 - buf.i) R.warn(`snprintf(): the size ${lim} is bigger than the buffer (${buf.a.length - 1 - buf.i} bytes). Pass sizeof(buffer).`);
        putStr(buf, s.slice(0, lim - 1), 'snprintf');
      }
      return s.length;
    },
    // sscanf(text, format, &a, &b …): each pointer gets the value cut to its C type (kinds from the compiler)
    sscanf(text, fmt, ptrs, kinds) {
      const { n, out } = sscanf(text == null ? '' : text, fmt);
      S.t += (avr ? 40 : 2) + text.length * K.str * 6;
      out.forEach((v, j) => {
        const p = ptrs[j], kind = kinds[j];
        if (p == null) { if (j < ptrs.length) R.fail('sscanf() was given a NULL pointer to store a value in.'); return; }
        if (kind === 's') putStr(p, String(v), 'sscanf');
        else if (kind === 'c') { const t = String(v); for (let c = 0; c < t.length; c++) H.padd(p, c).set(t.charCodeAt(c)); }
        else p.set(H.ncast(kind, typeof v === 'string' ? 0 : v));
      });
      return n;
    },
    exit() { throw new HaltSignal('exit'); },
    // ---- ESP32 ----
    ledcSetup(ch, freq, bits) { ledcCh.set(ch, { freq, bits, duty: 0, pins: new Set() }); return freq; },
    ledcAttachPin(pin, ch) {
      const c = ledcCh.get(ch);
      if (!c) { R.warn(`ledcAttachPin(${pin}, ${ch}): channel ${ch} was not set up. Call ledcSetup(${ch}, freq, bits) first.`); return; }
      c.pins.add(pin);
      hal.pwm(pin, c.freq, c.duty / 2 ** c.bits);
    },
    ledcDetachPin(pin) { for (const c of ledcCh.values()) c.pins.delete(pin); hal.pwm(pin, 0, 0); },
    ledcAttach(pin, freq, bits) { ledcPin.set(pin, { freq, bits, duty: 0 }); hal.pwm(pin, freq, 0); return 1; },
    ledcAttachChannel(pin, freq, bits, ch) { ledcPin.set(pin, { freq, bits, duty: 0, ch }); hal.pwm(pin, freq, 0); return 1; },
    ledcDetach(pin) { ledcPin.delete(pin); hal.pwm(pin, 0, 0); return 1; },
    ledcWrite(x, duty) {
      const p = ledcPin.get(x);
      if (p) { p.duty = duty; hal.pwm(x, p.freq, Math.min(1, duty / 2 ** p.bits)); return 1; }
      const c = ledcCh.get(x);
      if (c) { c.duty = duty; for (const pin of c.pins) hal.pwm(pin, c.freq, Math.min(1, duty / 2 ** c.bits)); return 1; }
      R.warn(`ledcWrite(${x}, …): nothing is attached there. With ESP32 core 3 use ledcAttach(pin, freq, bits) and then ledcWrite(pin, duty).`);
      return 0;
    },
    ledcWriteTone(x, freq) {
      const pins = ledcPin.has(x) ? [x] : [...(ledcCh.get(x)?.pins || [])];
      for (const pin of pins) hal.pwm(pin, freq, freq ? 0.5 : 0);
      return freq;
    },
    ledcRead(x) { return (ledcPin.get(x) || ledcCh.get(x))?.duty ?? 0; },
    dacWrite(pin, v) {
      if (pin !== 25 && pin !== 26) { R.warn(`dacWrite(${pin}, …): the ESP32 DAC is only on GPIO25 and GPIO26.`); return; }
      if (typeof hal.dacWrite === 'function') hal.dacWrite(pin, v & 255); else hal.analogWrite(pin, v & 255, 8);
    },
    touchRead(pin) { S.t += 20; return typeof hal.touchRead === 'function' ? hal.touchRead(pin) & 65535 : 70; },
    esp_random: () => hwRandom32(),
    temperatureRead: () => 53.33,
    espRestart() { if (typeof hal.restart === 'function') hal.restart(); throw new HaltSignal('restart'); },
    freeHeap() { return Math.max(0, (core === 'esp8266' ? 52000 : core === 'rp2040' ? 240000 : 320000) - R.ramUsed()) >>> 0; },
    heapSize: () => (core === 'esp8266' ? 81920 : 360000),
    chipId: () => 0x00a1b2c3,
    efuseMac: () => 0x0000c3b2a1f0c4a8n,
  };

  // Park–Miller step of avr-libc's random()
  function next() {
    let x = seed;
    if (x === 0) x = 123459876;
    const hi = Math.trunc(x / 127773), lo = x % 127773;
    x = 16807 * lo - 2836 * hi;
    if (x < 0) x += 0x7fffffff;
    seed = x;
    return x;
  }
  function hwRandom32() { return (Math.random() * 4294967296) >>> 0; }
  function hwRandom(max) { return Math.floor((hwRandom32() / 4294967296) * max); }
  function wrapInt(v) { return R.intBits === 16 ? (v << 16) >> 16 : v | 0; }
  function cmp(a, b, n, ci) {
    if (ci) { a = a.toLowerCase(); b = b.toLowerCase(); }
    for (let k = 0; k < n; k++) {
      const x = k < a.length ? a.charCodeAt(k) : 0, y = k < b.length ? b.charCodeAt(k) : 0;
      if (x !== y) return x - y;
      if (!x) return 0;
    }
    return 0;
  }
  return C;
}
