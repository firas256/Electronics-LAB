// R-lang tests: Arduino C++ compiler + runtime against the in-memory mock HAL.
// Run: node tests/robotics-lang.test.mjs   (from frontend/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, createRuntime } from '../src/robotics/lang/index.js';
import { createMockHal, MOCK_BOARDS } from '../src/robotics/lang/mockhal.js';
import { LIBS } from '../src/robotics/libs/index.js';
import { MISSING_METHODS } from '../src/robotics/lang/libinfo.js';
import { preprocess } from '../src/robotics/lang/preprocess.js';

const UNO = MOCK_BOARDS.uno, ESP = MOCK_BOARDS.esp32;

// ---------- small fake libraries following CONTRACTS §5 ----------
class FakeServo {
  constructor(ctx) { this.ctx = ctx; this.pin = -1; this.us = 1500; this.angle = 90; }
  attach(pin) { this.pin = pin; this.ctx.hal.servo(pin, this.us); return 1; }
  attached() { return this.pin >= 0; }
  detach() { this.ctx.hal.servo(this.pin, null); this.pin = -1; }
  write(a) {
    this.angle = Math.max(0, Math.min(180, a));
    this.us = Math.round(544 + (this.angle * (2400 - 544)) / 180);
    if (this.pin >= 0) this.ctx.hal.servo(this.pin, this.us);
  }
  writeMicroseconds(us) { this.us = us; if (this.pin >= 0) this.ctx.hal.servo(this.pin, us); }
  read() { return this.angle; }
  // blocking: moves one degree per step and lets virtual time pass (a generator method)
  *sweep(to, msPerDeg) {
    while (this.angle !== to) {
      this.write(this.angle + (to > this.angle ? 1 : -1));
      yield* this.ctx.rt.sleep(msPerDeg * 1000);
    }
  }
}
class FakeWire {
  constructor(ctx) { this.ctx = ctx; this.tx = null; this.rx = []; }
  begin() { this.ctx.hal.i2c.begin(); }
  setClock(hz) { this.ctx.hal.i2c.setClock(hz); }
  beginTransmission(a) { this.addr = a; this.tx = []; }
  write(b) { if (typeof b === 'string') { for (const c of b) this.tx.push(c.charCodeAt(0)); return b.length; } this.tx.push(b & 255); return 1; }
  endTransmission() { const r = this.ctx.hal.i2c.write(this.addr, this.tx); this.tx = null; return r; }
  requestFrom(a, n) { this.rx = this.ctx.hal.i2c.read(a, n); return this.rx.length; }
  available() { return this.rx.length; }
  read() { return this.rx.length ? this.rx.shift() : -1; }
}
class FakeIMU {
  constructor(ctx, args) { this.ctx = ctx; this.addr = args[0] ?? 0x68; this.ok = false; }
  begin() { this.ok = this.ctx.globals.Wire.endTransmission !== undefined; return this.ok; }
  // out-parameters arrive as ref objects { get(), set(v) }
  getMotion3(ax, ay, az) { ax.set(100); ay.set(-200); az.set(40000); }
  readTemp() { return 24.5; }
}
const made = [];   // display/LCD objects created by sketches, so tests can look at what was printed
class FakeDisplay {
  constructor() { this.text = ''; made.push(this); }
  begin() { return true; }
  print(s) { this.text += s; return s.length; }
  println(s = '') { this.text += s + '\n'; return s.length + 1; }
}
class FakeLcd {
  constructor() { this.bytes = []; made.push(this); }
  init() {}
  write(b) { this.bytes.push(b); return 1; }
}
// EEPROM-like store: operator[] via read/update, template-style put/get ('auto'), a class constant and a static function
class FakeStore {
  constructor(ctx, args = []) { this.cells = new Uint8Array(64); this.log = []; this.mode = args[0] ?? 0; made.push(this); }
  begin() { return true; }
  read(i) { return this.cells[i]; }
  write(i, v) { this.cells[i] = v; }
  update(i, v) { if (this.cells[i] !== (v & 255)) this.cells[i] = v; }
  put(addr, v) {
    if (v && typeof v.get === 'function') {
      const x = v.get();
      this.log.push({ type: v.type, value: ArrayBuffer.isView(x) ? Array.from(x) : x });
    } else this.log.push({ ctypes: v.constructor.$ctypes, keys: Object.keys(v) });
    return v;
  }
  get(addr, ref) { ref.set(addr * 10); return ref; }
}
const FAKE_LIBS = {
  'Servo.h': {
    classes: { Servo: { create: ctx => new FakeServo(ctx), methods: { attach: 'uint8_t', attached: 'bool', detach: 'void', write: 'void', writeMicroseconds: 'void', read: 'int', sweep: 'void' } } },
    doc: 'Fake servo for tests',
  },
  'Wire.h': {
    classes: { TwoWire: { create: ctx => new FakeWire(ctx), methods: { begin: 'void', setClock: 'void', beginTransmission: 'void', write: 'size_t', endTransmission: 'uint8_t', requestFrom: 'uint8_t', available: 'int', read: 'int' } } },
    globals: { Wire: { cls: 'TwoWire', create: ctx => new FakeWire(ctx) } },
    doc: 'Fake I2C',
  },
  'FakeIMU.h': {
    classes: { FakeIMU: { create: (ctx, args) => new FakeIMU(ctx, args), methods: { begin: 'bool', getMotion3: 'void', readTemp: 'float' } } },
    constants: { IMU_ADDR: 0x68, IMU_NAME: 'imu-1' },
    requires: ['Wire.h'],
    doc: 'Fake IMU with out-parameters',
  },
  'FakeDisplay.h': {
    classes: {
      FakeDisplay: { create: () => new FakeDisplay(), methods: { begin: 'bool', print: 'size_t', println: 'size_t' } },
      FakeLcd: { create: () => new FakeLcd(), methods: { init: 'void', write: 'size_t' } },
    },
    doc: 'Fake display',
  },
  'EspThing.h': { boards: ['esp32'], doc: 'Only for ESP32' },
  'FakeStore.h': {
    classes: {
      FakeStore: {
        create: (ctx, args) => new FakeStore(ctx, args),
        methods: { begin: 'bool', read: 'uint8_t', write: 'void', update: 'void', put: 'auto', get: 'auto' },
        statics: { FAST: 2, crc8: { ret: 'uint8_t', fn: (ctx, a, b) => a * 31 + b } },
      },
    },
    doc: 'Fake EEPROM-like store',
  },
  'Radio.h': { boards: ['avr'], classes: { RadioLink: { create: () => ({}), methods: {} } }, doc: 'AVR radio' },
  'RadioESP.h': { boards: ['esp32'], classes: { RadioLink: { create: () => ({}), methods: {} } }, doc: 'ESP32 radio' },
};
FAKE_LIBS['Wire.h'].globals.Wire1 = { cls: 'TwoWire', create: ctx => new FakeWire(ctx), boards: ['esp32'] };

// ---------- helpers ----------
function build(src, { board = UNO, hal: halOpts, libs = FAKE_LIBS } = {}) {
  const r = compile(src, { board, libs });
  if (!r.ok) throw new Error(`compile failed:\n${r.errors.map(e => `${e.line}:${e.col} ${e.msg}`).join('\n')}`);
  const hal = createMockHal(board, halOpts);
  const rt = createRuntime(r.program, hal, { libs });
  return { r, hal, rt };
}
function run(src, us = 200000, opts) {
  const x = build(src, opts);
  x.rt.runUntil(us);
  return { ...x, out: x.hal.serialOut() };
}
// run statements inside setup() and return what was printed
function out(body, opts = {}) {
  const src = `${opts.pre || ''}\nvoid setup() {\n  Serial.begin(115200);\n${body}\n}\nvoid loop() {}\n`;
  const x = run(src, opts.us || 1e6, opts);
  assert.equal(x.rt.error, null, x.rt.error && x.rt.error.msg);
  return x.out;
}
const lines = s => s.split('\r\n').slice(0, -1);
const errorsOf = (src, board = UNO) => compile(src, { board, libs: FAKE_LIBS }).errors;
const firstError = (src, board) => errorsOf(src, board)[0];
const sketch = body => `void setup() {\n${body}\n}\nvoid loop() {}\n`;

// ---------- timing ----------
test('blink toggles the LED every 1000 ms of virtual time', () => {
  const { hal, rt } = run(`
void setup() { pinMode(LED_BUILTIN, OUTPUT); }
void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(1000);
  digitalWrite(LED_BUILTIN, LOW);
  delay(1000);
}`, 4.5e6);
  const w = hal.writes.filter(e => e.pin === 13);
  assert.deepEqual(w.map(e => e.v), [1, 0, 1, 0, 1]);
  w.forEach((e, i) => assert.ok(Math.abs(e.t - i * 1e6) < 50, `write ${i} at ${e.t} µs`));
  assert.equal(rt.state, 'running');
  assert.equal(rt.stats.loops, 2);
  assert.equal(rt.now, 4.5e6);
});

test('millis, micros and delay are accurate; micros has 4 µs steps on AVR', () => {
  const o = lines(out(`
  unsigned long t0 = millis();
  delay(250);
  Serial.println(millis() - t0);
  unsigned long u0 = micros();
  delayMicroseconds(500);
  unsigned long du = micros() - u0;
  Serial.println(du >= 500 && du < 520);
  Serial.println(micros() % 4);
  delay(1);
  Serial.println(millis() >= 251);`));
  assert.deepEqual(o, ['250', '1', '0', '1']);
});

test('statement timing: about 26 CPU cycles for a 32-bit add in a for loop on AVR, far less on a 240 MHz ESP32', () => {
  const src = `
volatile long x = 0;
void setup() {}
void loop() {
  for (int i = 0; i < 100; i++) x = x + 1;
}`;
  const a = run(src, 1e6), e = run(src, 1e6, { board: ESP });
  const avrUs = 1e6 / a.rt.stats.statements, espUs = 1e6 / e.rt.stats.statements;
  assert.ok(avrUs > 1.2 && avrUs < 2.2, `AVR ${avrUs} µs per statement`);
  assert.ok(espUs > 0.02 && espUs < 0.15, `ESP32 ${espUs} µs per statement`);
  const empty = run('void setup() {}\nvoid loop() {}', 1e6);
  assert.ok(empty.rt.stats.loopHz > 200000 && empty.rt.stats.loopHz < 600000, `empty loop() at ${empty.rt.stats.loopHz} Hz`);
});

test('while (true) without delay does not hang: the runtime yields when the frame time is used up', () => {
  const { rt } = build(sketch('  long n = 0;\n  while (true) { n++; }'));
  const t0 = Date.now();
  rt.runUntil(20000);
  assert.ok(rt.now >= 20000 && rt.now < 20005, `stopped at ${rt.now} µs`);
  rt.runUntil(40000);
  assert.equal(rt.state, 'running');
  assert.ok(rt.now >= 40000 && rt.now < 40010);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(rt.line, 3);
});

// ---------- integer semantics ----------
test('int overflow: 16-bit on AVR, 32-bit on ESP32', () => {
  const body = `
  int a = 30000;
  a = a + 10000;
  Serial.println(a);
  int b = 32767;
  b++;
  Serial.println(b);
  long c = 2147483647L;
  c = c + 1;
  Serial.println(c);
  Serial.println(sizeof(int));`;
  assert.deepEqual(lines(out(body)), ['-25536', '-32768', '-2147483648', '2']);
  assert.deepEqual(lines(out(body, { board: ESP })), ['40000', '32768', '-2147483648', '4']);
});

test('constant overflow is folded like GCC and warned about (-Woverflow)', () => {
  const r = compile(sketch('  long ms = 60 * 1000;\n  Serial.begin(9600);\n  Serial.println(ms);'), { board: UNO });
  assert.ok(r.ok);
  const w = r.warnings.find(x => /overflow/.test(x.msg));
  assert.ok(w, JSON.stringify(r.warnings));
  assert.equal(w.line, 2);
  assert.match(w.msg, /-5536/);
  assert.deepEqual(lines(out('  long ms = 60 * 1000;\n  Serial.println(ms);\n  long ok = 60 * 1000L;\n  Serial.println(ok);')), ['-5536', '60000']);
  assert.ok(!compile(sketch('  long ms = 60 * 1000;'), { board: ESP }).warnings.some(x => /overflow/.test(x.msg)));
});

test('integer division truncates toward zero and % takes the sign of the dividend', () => {
  const o = lines(out(`
  int a = -7, b = 2;
  Serial.println(a / b);
  Serial.println(a % b);
  Serial.println(7 / -2);
  Serial.println(7 % -2);
  Serial.println(-7 / 2);
  Serial.println(5 / 2 * 2.0);
  float f = 7 / 2;
  Serial.println(f);
  Serial.println(7 / 2.0);`));
  assert.deepEqual(o, ['-3', '-1', '-3', '1', '-3', '4.00', '3.00', '3.50']);
});

test('unsigned types wrap around', () => {
  const o = lines(out(`
  unsigned int u = 0;
  u--;
  Serial.println(u);
  unsigned long ul = 0;
  ul = ul - 1;
  Serial.println(ul);
  byte b = 250;
  b += 10;
  Serial.println(b);
  uint8_t c = 255;
  c++;
  Serial.println(c);
  Serial.println(-1 < 1u);
  word w = 65535;
  w = w + 1;
  Serial.println(w);`));
  assert.deepEqual(o, ['65535', '4294967295', '4', '0', '0', '0']);
});

test('char and byte arithmetic, signed char on AVR and unsigned char on ESP32', () => {
  const body = `
  char c = 'A' + 2;
  Serial.println(c);
  Serial.println(c + 1);
  Serial.println((char)(c + 1));
  byte b = 'z';
  Serial.println(b);
  char d = 200;
  Serial.println((int)d);
  Serial.println('0' + 5);
  char digit = '7';
  Serial.println(digit - '0');`;
  assert.deepEqual(lines(out(body)), ['C', '68', 'D', '122', '-56', '53', '7']);
  assert.deepEqual(lines(out(body, { board: ESP })), ['C', '68', 'D', '122', '200', '53', '7']);
});

test('64-bit integers on ESP32', () => {
  const o = lines(out(`
  long long big = 1LL << 40;
  Serial.println(big);
  uint64_t u = 0;
  u--;
  Serial.println(u);
  int64_t m = -5;
  Serial.println(m * 3);
  Serial.println((long)(big >> 20));`, { board: ESP }));
  assert.deepEqual(o, ['1099511627776', '18446744073709551615', '-15', '1048576']);
});

// ---------- printing and formatting ----------
test('print formats floats with 2 decimals, print(x, n), HEX/BIN/OCT and chars', () => {
  const o = lines(out(`
  float x = 3.14159;
  Serial.println(x);
  Serial.println(x, 4);
  Serial.println(2.5, 0);
  Serial.println(-0.125, 3);
  Serial.println(255, HEX);
  Serial.println(255, BIN);
  Serial.println(8, OCT);
  Serial.println(-1, HEX);
  Serial.println('A');
  Serial.println((byte)'A');
  Serial.println(1.0 / 0);
  Serial.println(sqrt(-1));
  Serial.println(true);
  Serial.print("a");
  Serial.print(1);
  Serial.println();
  double big = 123456.789;
  Serial.println(big, 3);`));
  assert.deepEqual(o, ['3.14', '3.1416', '3', '-0.125', 'FF', '11111111', '10', 'FFFFFFFF', 'A', '65', 'inf', 'nan', '1', 'a1', '123456.789']);
});

test('float is 32-bit on AVR (double too) but double is 64-bit on ESP32', () => {
  const body = `
  double d = 16777217.0;
  Serial.println(d, 0);
  float f = 16777217.0;
  Serial.println(f, 0);
  Serial.println(sizeof(double));
  Serial.println(1.0 / 3, 7);`;
  assert.deepEqual(lines(out(body)), ['16777216', '16777216', '4', '0.3333333']);
  assert.deepEqual(lines(out(body, { board: ESP })), ['16777217', '16777216', '8', '0.3333333']);
});

test('sprintf/snprintf: %d %u %ld %x %X %c %s, width and padding; %f prints ? on AVR', () => {
  const body = `
  char buf[64];
  sprintf(buf, "%d|%5d|%-4d|%05d|%u", -42, 42, 7, 42, 65535u);
  Serial.println(buf);
  sprintf(buf, "%ld %lu %x %X %c %s %%", 100000L, 4000000000UL, 255, 255, 'Z', "ok");
  Serial.println(buf);
  int n = snprintf(buf, 6, "%s", "truncated");
  Serial.println(buf);
  Serial.println(n);
  sprintf(buf, "T=%f", 3.14159);
  Serial.println(buf);
  char num[10];
  dtostrf(3.14159, 6, 2, num);
  Serial.println(num);
  itoa(-255, num, 16);
  Serial.println(num);`;
  assert.deepEqual(lines(out(body)), ['-42|   42|7   |00042|65535', '100000 4000000000 ff FF Z ok %', 'trunc', '9', 'T=?', '  3.14', 'ff01']);
  const esp = lines(out(body, { board: ESP }));
  assert.equal(esp[4], 'T=3.141590');
  const w = compile(sketch('  char b[20];\n  sprintf(b, "%f", 1.5);'), { board: UNO }).warnings;
  assert.ok(w.some(x => /dtostrf/.test(x.msg) && x.line === 3), JSON.stringify(w));
});

test('-Wformat warns when an argument does not match its % conversion', () => {
  const w = compile(sketch('  char b[20];\n  long v = 5;\n  sprintf(b, "%d", v);'), { board: UNO }).warnings;
  const m = w.find(x => /-Wformat/.test(x.msg));
  assert.ok(m, JSON.stringify(w));
  assert.match(m.msg, /expects argument of type 'int', but argument 3 has type 'long int'/);
  assert.equal(m.line, 4);
});

test('String API', () => {
  const o = lines(out(`
  String s = "Hello";
  s += ' ';
  s += "World";
  s = s + 42 + '!';
  Serial.println(s);
  Serial.println(s.length());
  Serial.println(s.substring(6, 11));
  Serial.println(s.indexOf('o'));
  Serial.println(s.lastIndexOf("o"));
  Serial.println(s.charAt(1));
  Serial.println(s[4]);
  String t = "  42.5 ";
  t.trim();
  Serial.println(t.toInt());
  Serial.println(t.toFloat());
  t.replace(".", ",");
  Serial.println(t);
  String u = "MiXeD";
  u.toUpperCase();
  Serial.println(u);
  Serial.println(u.equalsIgnoreCase("mixed"));
  Serial.println(u == "MIXED");
  Serial.println(u.startsWith("MI"));
  Serial.println(u.endsWith("ED"));
  u.remove(1, 2);
  Serial.println(u);
  u.setCharAt(0, 'm');
  Serial.println(u);
  Serial.println(String(255, HEX));
  Serial.println(String(3.14159, 3));
  Serial.println(String(-7) + String('x'));
  String v = "abc";
  Serial.println(v.compareTo("abd") < 0);
  v.concat(12);
  Serial.println(v);
  Serial.println(strlen(v.c_str()));
  String cmd = "LED=on";
  int eq = cmd.indexOf('=');
  if (cmd.substring(0, eq) == "LED") Serial.println(cmd.substring(eq + 1));`));
  assert.deepEqual(o, ['Hello World42!', '14', 'World', '4', '7', 'e', 'o', '42', '42.50', '42,5', 'MIXED', '1', '1', '1', '1', 'MED', 'mED', 'ff', '3.142', '-7x', '1', 'abc12', '5', 'on']);
});

test('joining two quoted texts with + is a compile error with a hint', () => {
  const e = firstError(sketch('  String s = "a" + "b";'));
  assert.equal(e.line, 2);
  assert.match(e.msg, /invalid operands of types 'const char \[2\]' and 'const char \[2\]' to binary 'operator\+'/);
});

// ---------- arrays ----------
test('arrays: initialisers, 2D, sizeof, char strings', () => {
  const body = `
  int a[] = {1, 2, 3, 4, 5};
  Serial.println(sizeof(a) / sizeof(a[0]));
  Serial.println(sizeof(a));
  int m[2][3] = {{1, 2, 3}, {4, 5, 6}};
  Serial.println(m[1][2] + m[0][1]);
  int z[4] = {9};
  Serial.println(z[0] + z[3]);
  char s[] = "hello";
  Serial.println(sizeof(s));
  s[0] = 'j';
  Serial.println(s);
  long total = 0;
  for (int i = 0; i < 5; i++) total += a[i];
  Serial.println(total);
  int flat[2][2] = {1, 2, 3, 4};
  Serial.println(flat[1][0]);
  const char *names[] = {"zero", "one", "two"};
  Serial.println(names[2]);
  float grid[3][3];
  grid[2][2] = 1.5;
  Serial.println(grid[2][2] + grid[0][0]);`;
  assert.deepEqual(lines(out(body)), ['5', '10', '8', '9', '6', 'jello', '15', '3', 'two', '1.50']);
  assert.equal(lines(out(body, { board: ESP }))[1], '20');
});

test('array index out of range: runtime warning with the line (and the program keeps running)', () => {
  const { rt, hal, out: o } = run(`
int a[5];
void setup() {
  Serial.begin(115200);
  for (int i = 0; i <= 5; i++) {
    a[i] = i;
  }
  Serial.println("done");
}
void loop() {}`);
  assert.equal(rt.state, 'running');
  assert.equal(o, 'done\r\n');
  const w = rt.warnings.find(x => /out of range/.test(x.msg));
  assert.ok(w);
  assert.equal(w.line, 6);
  assert.match(w.msg, /a\[5\].*only 5 elements.*silently corrupts memory/);
  assert.ok(hal.logs.some(l => l.level === 'warn' && l.line === 6));
  const cw = compile(sketch('  int b[3];\n  b[3] = 1;'), { board: UNO }).warnings;
  assert.ok(cw.some(x => /-Warray-bounds/.test(x.msg) && x.line === 3));
});

// ---------- structs, classes, enums, typedefs ----------
test('struct, class, enum, enum class and typedef', () => {
  const r = run(`
struct Point { int x = 1; int y; };
typedef struct { float r, g, b; } Color;
enum Dir { NORTH, EAST = 5, SOUTH };
enum class Mode : byte { Off, Slow, Fast };
typedef unsigned long Millis;
class Counter {
  public:
    Counter(int start) : count(start), step(1) {}
    void add() { count += step; }
    int get() const { return count; }
    void setStep(int s);
  private:
    int count;
    int step;
};
void Counter::setStep(int s) { step = s; }
Point mid(Point a, Point b) {
  Point p;
  p.x = (a.x + b.x) / 2;
  p.y = (a.y + b.y) / 2;
  return p;
}
void shift(Point &p) { p.x += 100; }
void setup() {
  Serial.begin(115200);
  Point a;
  Point b = {10, 20};
  Point c = mid(a, b);
  Serial.println(c.x);
  Serial.println(c.y);
  Point d = b;
  d.x = 99;
  Serial.println(b.x);
  shift(b);
  Serial.println(b.x);
  Color col = {0.5, 0.25, 1};
  Serial.println(col.g);
  Serial.println(SOUTH);
  Mode m = Mode::Fast;
  if (m == Mode::Fast) Serial.println("fast");
  Serial.println((int)m);
  Counter k(10);
  k.add();
  k.setStep(5);
  k.add();
  Serial.println(k.get());
  Millis t = 4000000000UL;
  Serial.println(t);
  Point pts[3] = {{1, 2}, {3, 4}};
  Serial.println(pts[1].y + pts[2].x);
  Serial.println(sizeof(Point));
}
void loop() {}`);
  assert.equal(r.rt.error, null);
  assert.deepEqual(lines(r.out), ['5', '10', '10', '110', '0.25', '6', 'fast', '2', '16', '4000000000', '5', '4']);
});

test('private members are checked like GCC', () => {
  const e = firstError(`
class A { int secret; public: int open; };
void setup() { A a; a.secret = 1; }
void loop() {}`);
  assert.equal(e.line, 3);
  assert.match(e.msg, /'int A::secret' is private within this context/);
});

// ---------- references and pointers ----------
test('references and pointer out-parameters', () => {
  const r = run(`
void swap(int &a, int &b) { int t = a; a = b; b = t; }
void readSensor(int *value, float *volts) { *value = 512; *volts = *value * 5.0 / 1023; }
int sum(const int *p, int n) { int s = 0; for (int i = 0; i < n; i++) s += p[i]; return s; }
struct Motor { int speed; };
void stop(Motor *m) { m->speed = 0; }
void fill(char *buf, char c, int n) { for (int i = 0; i < n; i++) *buf++ = c; *buf = 0; }
void setup() {
  Serial.begin(115200);
  int x = 1, y = 2;
  swap(x, y);
  Serial.println(x * 10 + y);
  int v; float volts;
  readSensor(&v, &volts);
  Serial.println(v);
  Serial.println(volts, 3);
  int arr[] = {1, 2, 3, 4};
  Serial.println(sum(arr, 4));
  int *p = arr;
  p++;
  Serial.println(*p + *(p + 1) + p[2]);
  Motor m = {200};
  Motor *mp = &m;
  stop(mp);
  Serial.println(m.speed);
  char line[8];
  fill(line, '#', 3);
  Serial.println(line);
  int &alias = arr[0];
  alias = 50;
  Serial.println(arr[0]);
  int *np = NULL;
  Serial.println(np == nullptr);
  Serial.println(&arr[3] - &arr[0]);
}
void loop() {}`);
  assert.equal(r.rt.error, null, r.rt.error?.msg);
  assert.deepEqual(lines(r.out), ['21', '512', '2.502', '10', '9', '0', '###', '50', '1', '3']);
});

test('using a NULL pointer is a runtime error at the right line', () => {
  const { rt } = run(sketch('  int *p = 0;\n  Serial.begin(9600);\n  *p = 5;'));
  assert.equal(rt.state, 'error');
  assert.equal(rt.error.line, 4);
  assert.match(rt.error.msg, /Null pointer/);
});

// ---------- control flow ----------
test('switch falls through without break; char cases; default', () => {
  const o = lines(out(`
  for (int i = 0; i < 4; i++) {
    switch (i) {
      case 0: Serial.print("zero ");
      case 1: Serial.print("one ");
        break;
      case 2: { int k = 2; Serial.print(k); Serial.print(" "); break; }
      default: Serial.print("other ");
    }
    Serial.println();
  }
  char c = 'b';
  switch (c) { case 'a': Serial.println("A"); break; case 'b': Serial.println("B"); break; }`));
  assert.deepEqual(o, ['zero one ', 'one ', '2 ', 'other ', 'B']);
});

test('loops: do-while, continue, nested break, comma and ternary', () => {
  const o = lines(out(`
  int n = 0;
  do { n++; } while (n < 3);
  Serial.println(n);
  int s = 0;
  for (int i = 0, j = 10; i < j; i++, j--) { if (i % 2) continue; s += i; }
  Serial.println(s);
  int found = -1;
  for (int a = 0; a < 5 && found < 0; a++)
    for (int b = 0; b < 5; b++)
      if (a * b == 6) { found = a * 10 + b; break; }
  Serial.println(found);
  Serial.println(n > 2 ? "big" : "small");`));
  assert.deepEqual(o, ['3', '6', '23', 'big']);
});

// ---------- functions ----------
test('prototypes, overloads and default arguments', () => {
  const r = run(`
int twice(int x);
void show(int v) { Serial.print("int "); Serial.println(v); }
void show(float v) { Serial.print("float "); Serial.println(v); }
void show(const char *s) { Serial.print("text "); Serial.println(s); }
int area(int w, int h = 10, int d = 1) { return w * h * d; }
void setup() {
  Serial.begin(115200);
  Serial.println(twice(21));
  Serial.println(later(4));
  show(5);
  show(2.5f);
  show("hi");
  Serial.println(area(2));
  Serial.println(area(2, 3));
  Serial.println(area(2, 3, 4));
}
void loop() {}
int twice(int x) { return 2 * x; }
long later(long v) { return v * v; }`);
  assert.equal(r.rt.error, null);
  assert.deepEqual(lines(r.out), ['42', '16', 'int 5', 'float 2.50', 'text hi', '20', '6', '24']);
});

test('recursion works, and too deep recursion is a runtime error', () => {
  assert.deepEqual(lines(out('  Serial.println(fact(10));\n  Serial.println(fib(15));', {
    pre: 'long fact(int n) { return n <= 1 ? 1 : n * fact(n - 1); }\nint fib(int n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2); }',
  })), ['3628800', '610']);
  const { rt } = run(`
int depth(int n) {
  return depth(n + 1) + 1;
}
void setup() { Serial.begin(9600); depth(0); }
void loop() {}`);
  assert.equal(rt.state, 'error');
  assert.equal(rt.error.line, 3);
  assert.match(rt.error.msg, /Recursion too deep/);
});

test('division by zero: AVR warns and gives -1, ESP32 stops with an error', () => {
  const src = sketch('  Serial.begin(115200);\n  int z = 0;\n  int a = 10 / z;\n  Serial.println(a);');
  const avr = run(src);
  assert.equal(avr.out, '-1\r\n');
  assert.ok(avr.rt.warnings.some(w => /Division by zero/.test(w.msg) && w.line === 4));
  const esp = run(src, 200000, { board: ESP });
  assert.equal(esp.rt.state, 'error');
  assert.equal(esp.rt.error.line, 4);
  assert.match(esp.rt.error.msg, /IntegerDivideByZero/);
});

// ---------- preprocessor ----------
test('#define, function-like macros and #ifdef with board macros', () => {
  const src = `
#define LED 13
#define SQUARE(x) ((x) * (x))
#define STR(x) #x
#define NUM_LEDS (LED - 3)
#if defined(ARDUINO_AVR_UNO)
  #define BOARD_NAME "uno"
#elif defined(ESP32)
  #define BOARD_NAME "esp32"
#else
  #define BOARD_NAME "other"
#endif
void setup() {
  Serial.begin(115200);
  Serial.println(BOARD_NAME);
  Serial.println(SQUARE(LED + 1));
  Serial.println(STR(hello world));
  int leds[NUM_LEDS];
  Serial.println(sizeof(leds) / sizeof(leds[0]));
#ifdef ESP32
  Serial.println(ESP.getFreeHeap() > 100000);
#endif
#ifndef MISSING
  Serial.println("no MISSING");
#endif
}
void loop() {}`;
  assert.deepEqual(lines(run(src).out), ['uno', '196', 'hello world', '10', 'no MISSING']);
  assert.deepEqual(lines(run(src, 200000, { board: ESP }).out), ['esp32', '196', 'hello world', '10', '1', 'no MISSING']);
});

// ---------- interrupts ----------
test('attachInterrupt: an edge on the pin runs the interrupt function at the next pause point of the program', () => {
  const { hal, rt } = build(`
volatile int count = 0;
void onPulse() { count++; }
void setup() {
  Serial.begin(115200);
  pinMode(2, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(2), onPulse, FALLING);
}
void loop() {
  static int shown = 0;
  if (count != shown) { shown = count; Serial.println(shown); }
}`);
  hal.inputs[2] = 1;
  rt.runUntil(1000);
  hal.edge(2, 0);
  rt.runUntil(2000);
  hal.edge(2, 1);
  rt.runUntil(3000);
  hal.edge(2, 0);
  rt.runUntil(4000);
  assert.equal(hal.serialOut(), '1\r\n2\r\n');
  assert.equal(rt.warnings.length, 0, JSON.stringify(rt.warnings));
});

test('interrupt pitfalls: pin number instead of interrupt number, missing volatile', () => {
  const r = compile(`
int ticks = 0;
void tick() { ticks++; }
void setup() { attachInterrupt(2, tick, RISING); }
void loop() {}`, { board: UNO });
  assert.ok(r.ok);
  assert.ok(r.warnings.some(w => /volatile/.test(w.msg) && w.line === 2), JSON.stringify(r.warnings));
  const { rt } = build(`
volatile int ticks = 0;
void tick() { ticks++; }
void setup() { attachInterrupt(2, tick, RISING); }
void loop() {}`);
  rt.runUntil(1000);
  assert.ok(rt.warnings.some(w => /interrupt NUMBER/.test(w.msg) && w.line === 4), JSON.stringify(rt.warnings));
});

// ---------- serial input ----------
test('Serial input: available/read, parseInt and readStringUntil with the timeout', () => {
  const { hal, rt } = build(`
void setup() { Serial.begin(115200); Serial.setTimeout(50); }
void loop() {
  if (Serial.available()) {
    char c = Serial.peek();
    if (c == '#') { Serial.read(); int n = Serial.parseInt(); Serial.print("n="); Serial.println(n * 2); }
    else { String s = Serial.readStringUntil('\\n'); Serial.print("s="); Serial.println(s); }
  }
}`);
  rt.runUntil(10000);
  hal.serialIn('#-21\nhello\n');
  rt.runUntil(500000);
  assert.equal(hal.serialOut(), 'n=-42\r\ns=\r\ns=hello\r\n');
});

test('printing before Serial.begin warns; printing a lot at 9600 baud takes real time', () => {
  const a = run(sketch('  Serial.println("lost");'));
  assert.equal(a.out, '');
  assert.ok(a.rt.warnings.some(w => /before Serial.begin/.test(w.msg) && w.line === 2));
  const b = build(sketch('  Serial.begin(9600);\n  unsigned long t = micros();\n  for (int i = 0; i < 20; i++) Serial.println("0123456789");\n  Serial.print(micros() - t);'));
  b.rt.runUntil(1e6);
  const us = +b.hal.serialOut().split('\r\n').pop();
  // 240 bytes at 960 bytes/s, minus the 64-byte buffer ≈ 183 ms
  assert.ok(us > 170000 && us < 200000, `printing took ${us} µs`);
});

// ---------- libraries ----------
test('libraries: constructor args, generator methods, out-parameters, print formatting, globals', () => {
  const { hal, rt, out: o, r } = run(`
#include <Servo.h>
#include <FakeIMU.h>
#include <FakeDisplay.h>
Servo arm;
FakeIMU imu(IMU_ADDR);
FakeDisplay screen;
FakeLcd lcd;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  imu.begin();
  arm.attach(9);
  arm.write(0);
  unsigned long t0 = millis();
  arm.sweep(30, 15);
  Serial.println(millis() - t0);
  Serial.println(arm.read());
  int16_t ax, ay, az;
  imu.getMotion3(&ax, &ay, &az);
  Serial.println(ax);
  Serial.println(ay);
  Serial.println(az);
  Serial.println(imu.readTemp());
  screen.begin();
  screen.print(3.14159);
  screen.println(42, HEX);
  lcd.init();
  lcd.print(7.5);
  Serial.println(IMU_NAME);
}
void loop() {}`, 1e6);
  assert.equal(rt.error, null, rt.error?.msg);
  assert.deepEqual(r.includes, ['Servo.h', 'FakeIMU.h', 'Wire.h', 'FakeDisplay.h']);
  assert.deepEqual(lines(o), ['450', '30', '100', '-200', '-25536', '24.50', 'imu-1']);
  assert.equal(hal.servos[9], Math.round(544 + (30 * 1856) / 180));
  const [screen, lcd] = made.slice(-2);
  assert.equal(screen.text, '3.142A\n');
  assert.equal(String.fromCharCode(...lcd.bytes), '7.50');
  assert.deepEqual(rt.warnings, []);
});

test('libraries: unknown method, wrong header, board-only library, method before begin()', () => {
  const e = firstError(`
#include <Servo.h>
Servo s;
void setup() { s.wirte(90); }
void loop() {}`);
  assert.equal(e.line, 4);
  assert.match(e.msg, /'class Servo' has no member named 'wirte'; did you mean 'write'\?/);
  const inc = firstError('#include <Sevro.h>\nvoid setup() {}\nvoid loop() {}');
  assert.equal(inc.line, 1);
  assert.match(inc.msg, /^Sevro\.h: No such file or directory/);
  assert.match(inc.msg, /Did you mean <Servo\.h>\?/);
  assert.match(inc.msg, /Libraries you can use here: .*Servo\.h/);
  const only = firstError('#include <EspThing.h>\nvoid setup() {}\nvoid loop() {}');
  assert.match(only.msg, /only works on esp32 boards/);
  assert.equal(compile('#include <EspThing.h>\nvoid setup() {}\nvoid loop() {}', { board: ESP, libs: FAKE_LIBS }).ok, true);
  const nt = firstError('Servo s;\nvoid setup() {}\nvoid loop() {}');
  assert.match(nt.msg, /'Servo' does not name a type.*#include <Servo\.h>/);
  const never = compile('#include <Servo.h>\nServo s;\nvoid setup() {\n  s.write(90);\n}\nvoid loop() {}', { board: UNO, libs: FAKE_LIBS });
  assert.deepEqual(never.warnings, [{ line: 4, col: 1, msg: 's.attach() is never called: call s.attach(…) in setup() before using s' }]);
  const { rt } = run('#include <FakeIMU.h>\nFakeIMU imu;\nvoid setup() {\n  Wire.begin();\n  float t = imu.readTemp();\n  imu.begin();\n}\nvoid loop() {}');
  assert.ok(rt.warnings.some(w => /readTemp\(\) was used on a FakeIMU object before begin\(\)/.test(w.msg) && w.line === 5), JSON.stringify(rt.warnings));
});

test('libraries: operator[] like EEPROM, template-style put/get with typed refs, struct layouts, class constants and static functions', () => {
  const { rt, out: o } = run(`
#include <FakeStore.h>
struct Cfg { int speed; float gain; byte mode; char name[6]; };
FakeStore store(FakeStore::FAST);
void setup() {
  Serial.begin(115200);
  store.begin();
  store[3] = 200;
  store[3]++;
  Serial.println(store[3]);
  Serial.println(store[3] + 100);
  long big;
  store.get(4, big);
  Serial.println(big);
  float f = 1.5;
  store.put(0, f);
  int arr[3] = {1, 2, 3};
  store.put(0, arr);
  Cfg c = {120, 1.5, 3, "abc"};
  store.put(0, c);
  Serial.println(FakeStore::crc8(10, 2));
}
void loop() {}`);
  assert.equal(rt.error, null, rt.error?.msg);
  assert.deepEqual(lines(o), ['201', '301', '40', '56']);
  const store = made.at(-1);
  assert.equal(store.mode, 2);
  assert.equal(store.cells[3], 201);
  assert.deepEqual(store.log, [
    { type: 'float', value: 1.5 },
    { type: 'int', value: [1, 2, 3] },
    { ctypes: { speed: 'int', gain: 'float', mode: 'byte', name: 'char[6]' }, keys: ['speed', 'gain', 'mode', 'name'] },
  ]);
});

test('libraries: board-only headers suggest the variant for this board; board-only globals', () => {
  const e = firstError('#include <Radio.h>\nRadioLink r;\nvoid setup() {}\nvoid loop() {}', ESP);
  assert.match(e.msg, /^Radio\.h: No such file or directory\. Radio\.h only works on avr boards.*Use #include <RadioESP\.h> instead: it has the same RadioLink class/);
  const src = '#include <Wire.h>\nvoid setup() {\n  Wire1.begin();\n}\nvoid loop() {}';
  assert.equal(firstError(src).msg, "'Wire1' was not declared in this scope; did you mean 'Wire'?");
  assert.ok(compile(src, { board: ESP, libs: FAKE_LIBS }).ok);
});

test('analog pin names come from the board: A0… are derived from the analog map when not listed', () => {
  const board = { ...UNO, constants: { LED_BUILTIN: 13, 0: 14, 1: 15 } };
  assert.deepEqual(lines(out('  Serial.println(A0);\n  Serial.println(A5);\n  Serial.println(LED_BUILTIN);', { board })), ['14', '19', '13']);
  assert.deepEqual(lines(out('  Serial.println(A0);\n  Serial.println(A7);', { board: MOCK_BOARDS.mega })), ['54', '61']);
});

test('beginner traps get warnings: = in a condition, ; right after for (…) or if (…)', () => {
  const w = compile(sketch('  int x = 5;\n  if (x = 3) x++;\n  for (int i = 0; i < 3; i++);\n  {\n    x++;\n  }\n  while (!Serial);'), { board: UNO }).warnings;
  assert.deepEqual(w.map(x => [x.line, x.msg.split(' [')[0]]), [
    [3, 'suggest parentheses around assignment used as truth value'],
    [4, "suggest braces around empty body in a 'for' loop"],
  ]);
  const sh = compile(sketch('  long mask = 1 << 20;\n  long ok = 1UL << 20;\n  int sign = 1 << 15;\n  int big = 3 << 15;'), { board: UNO }).warnings;
  assert.deepEqual(sh.map(x => [x.line, x.msg]), [
    [2, 'left shift count >= width of type [-Wshift-count-overflow]: on this board int has 16 bits, write 1UL << 20'],
    [5, "result of '(3 << 15)' requires 18 bits to represent, but 'int' only has 16 bits [-Wshift-overflow=]"],
  ]);
  assert.deepEqual(compile(sketch('  long mask = 1 << 20;'), { board: ESP }).warnings, []);
  const { rt } = run(sketch('  noInterrupts();\n  delay(5);\n  interrupts();'));
  assert.deepEqual(rt.warnings.map(w => w.line), [3]);
  assert.match(rt.warnings[0].msg, /^delay\(\) after noInterrupts\(\): millis\(\) stops counting/);
});

// ---------- compile errors ----------
test("compile error: expected ';' before '}' token at the right line", () => {
  const e = firstError(`void setup() {
  Serial.begin(9600);
  Serial.println("hi")
}
void loop() {}`);
  assert.equal(e.msg, "expected ';' before '}' token");
  assert.equal(e.line, 3);
  assert.equal(e.col, 23);
  const e2 = firstError(`void setup() {
  int x = 5
  int y = 6;
}
void loop() {}`);
  assert.equal(e2.msg, "expected ',' or ';' before 'int'");
  assert.equal(e2.line, 3);
  assert.equal(e2.col, 3);
  const e3 = firstError('int ledPin = 13\nvoid setup() {}\nvoid loop() {}');
  assert.equal(e3.msg, "expected ',' or ';' before 'void'");
  assert.equal(e3.line, 2);
});

test('compile error: "expected X before Y" names Y like GCC (after macros, with the macro note) and points at it', () => {
  const at = (src, msg, line, col) => {
    const e = firstError(src);
    assert.equal(e.msg, msg, src);
    assert.deepEqual([e.line, e.col], [line, col], `${msg}: position`);
  };
  // OUTPUT is `#define OUTPUT 0x1` in the core, so GCC sees a number there and adds "in expansion of macro 'OUTPUT'"
  at(sketch('  pinMode(13 OUTPUT);'), "expected ')' before numeric constant (in expansion of macro 'OUTPUT'; is a ',' missing before it?)", 2, 14);
  at(sketch('  digitalWrite(LED_BUILTIN HIGH);'), "expected ')' before numeric constant (in expansion of macro 'HIGH'; is a ',' missing before it?)", 2, 28);
  // the 13 was written in the #define, so GCC reports it there and notes where LED was used
  at('#define LED 13\nint LED = 5;\nvoid setup() {}\nvoid loop() {}', "expected unqualified-id before numeric constant (in expansion of macro 'LED')", 1, 13);
  assert.deepEqual(firstError('#define LED 13\nint LED = 5;\nvoid setup() {}\nvoid loop() {}').notes, [{ line: 2, col: 5, msg: "in expansion of macro 'LED'" }]);
  // identifiers in quotes, literals by kind, character constants as themselves, other tokens with "token"
  at(sketch('  int y = 2;\n  analogWrite(9 y);'), "expected ')' before 'y' (is a ',' missing before it?)", 3, 17);
  at(sketch('  delay(1000 "ms");'), "expected ')' before string constant (is a ',' missing before it?)", 2, 14);
  at(sketch("  Serial.write(65 'a');"), "expected ')' before 'a' (is a ',' missing before it?)", 2, 19);
  at(sketch("  char c = 'x' '\\n';"), "expected ',' or ';' before '\\xa'", 2, 16);
  at(sketch('  if (millis() > 3 {\n  }'), "expected ')' before '{' token", 2, 20);
  at(sketch('  for (int i = 0; i < 10 i++) {}'), "expected ';' before 'i'", 2, 26);
  at(sketch('  int y = 1;\n  int x = (y y);'), "expected ')' before 'y'", 3, 14);
  // a declarator with no initializer: "expected initializer" (GCC), one with an initializer: "expected ',' or ';'"
  at(sketch('  int a = 3 4;'), "expected ',' or ';' before numeric constant", 2, 13);
  at(sketch('  int a 4;'), 'expected initializer before numeric constant', 2, 9);
  at('int count\nvoid setup() {}\nvoid loop() {}', "expected initializer before 'void'", 2, 1);
  at('void blink()\nvoid setup() {}\nvoid loop() {}', "expected initializer before 'void'", 2, 1);
  at(sketch('  int x\n  int y = 3;'), "expected initializer before 'int'", 3, 3);
  at('void setup() {}\nvoid loop() {}\nint x', 'expected initializer at end of input', 3, 6);
});

// round 6: GCC reports a problem in a macro's text where that text was written (in the #define), then one note per
// macro: "in expansion of macro 'X'" where X was used, or "in definition of macro 'X'" for an argument
test('macro errors: placed in the #define like GCC, with a note at each expansion (nested and function-like macros)', () => {
  const diag = (src, opts) => { const r = compile(src, { board: UNO, libs: FAKE_LIBS, ...opts }); return { e: r.errors[0], w: r.warnings[0] }; };
  const note = (line, col, mac, kind = 'expansion') => ({ line, col, msg: `in ${kind} of macro '${mac}'` });
  const check = (d, line, col, msg, notes) => {
    assert.equal(d.msg, msg);
    assert.deepEqual([d.line, d.col], [line, col], `${msg}: position`);
    assert.deepEqual(d.notes, notes, `${msg}: notes`);
  };

  // QA: the stray ';' is in the #define on line 1 (Blink.ino:1:15), LED is used on line 3 (Blink.ino:3:11)
  const blink = '#define LED 13;\nvoid setup() {\n  pinMode(LED, OUTPUT);\n}\nvoid loop() {}';
  check(diag(blink).e, 1, 15, "expected ')' before ';' token (in expansion of macro 'LED')", [note(3, 11, 'LED')]);

  // nested: the error stays in LED's #define (the brackets name LED), with a note in PIN's #define (where LED is used)
  // and one in setup()
  check(diag('#define LED 13;\n#define PIN LED\nvoid setup() {\n  pinMode(PIN, OUTPUT);\n}\nvoid loop() {}').e,
    1, 15, "expected ')' before ';' token (in expansion of macro 'LED')", [note(2, 13, 'LED'), note(4, 11, 'PIN')]);

  // function-like, the problem in the body: at the extra ')' in the #define
  check(diag('#define ON(p) digitalWrite(p, HIGH));\nvoid setup() {\n  ON(13);\n}\nvoid loop() {}').e,
    1, 36, "expected ';' before ')' token (in expansion of macro 'ON')", [note(3, 3, 'ON')]);
  // function-like, the problem in an argument: at the argument in the sketch, then "in definition of" at the parameter
  check(diag('#define SET(p) pinMode(p, OUTPUT)\nvoid setup() {\n  SET(13 2);\n}\nvoid loop() {}').e,
    3, 10, "expected ')' before numeric constant (in expansion of macro 'SET'; is a ',' missing before it?)", [note(1, 24, 'SET', 'definition')]);
  // an argument passed on through a second macro: GCC's note for the inner macro's parameter, then the outer use
  check(diag('#define A(x) B(x)\n#define B(y) pinMode(y)\nvoid setup() {\n  A(13 2);\n}\nvoid loop() {}').e,
    4, 8, "expected ')' before numeric constant (in expansion of macro 'A'; is a ',' missing before it?)", [note(2, 22, 'B', 'definition'), note(4, 3, 'A')]);
  // the example from GCC's own source (tree-diagnostic.cc): 5:14 error, then OPERATE / SHIFTL / MULT notes
  const gcc = '#define OPERATE(OPRD1, OPRT, OPRD2) \\\n  OPRD1 OPRT OPRD2;\n\n#define SHIFTL(A,B) \\\n  OPERATE (A,<<,B)\n\n' +
    '#define MULT(A) \\\n  SHIFTL (A,1)\n\nvoid\ng ()\n{\n  MULT (1.0);// 1.0 << 1; <-- so this is an error.\n}\nvoid setup() {}\nvoid loop() {}';
  check(diag(gcc).e, 5, 14, "invalid operands of types 'double' and 'int' to binary 'operator<<'",
    [note(2, 9, 'OPERATE', 'definition'), note(8, 3, 'SHIFTL'), note(13, 3, 'MULT')]);

  // the checks after parsing too: an unknown name and a -Woverflow warning written in a #define
  check(diag('#define LED ledd\nvoid setup() {\n  pinMode(LED, OUTPUT);\n}\nvoid loop() {}').e, 1, 13, "'ledd' was not declared in this scope", [note(3, 11, 'LED')]);
  check(diag('#define SQR(x) ((x) * (x))\nvoid setup() {\n  int a = SQR(foo);\n}\nvoid loop() {}').e, 3, 15, "'foo' was not declared in this scope", [note(1, 18, 'SQR', 'definition')]);
  check(diag('#define BIG 100000\nint x = BIG;\nvoid setup() {}\nvoid loop() {}').w, 1, 13,
    "overflow in conversion from 'long int' to 'int' changes value from '100000' to '-31072' [-Woverflow]", [note(2, 9, 'BIG')]);

  // a macro of the core or of a library header: the sketch cannot show its text, so the error stays where the sketch
  // uses it (in a #define of the sketch when it is used there)
  check(diag(sketch('  pinMode(13 OUTPUT);')).e, 2, 14, "expected ')' before numeric constant (in expansion of macro 'OUTPUT'; is a ',' missing before it?)", [note(2, 14, 'OUTPUT')]);
  check(diag('#define SET_OUT(p) pinMode(p OUTPUT)\nvoid setup() {\n  SET_OUT(13);\n}\nvoid loop() {}').e,
    1, 30, "expected ')' before numeric constant (in expansion of macro 'OUTPUT'; is a ',' missing before it?)", [note(1, 30, 'OUTPUT'), note(3, 3, 'SET_OUT')]);
  check(diag('#include <FastLED.h>\nvoid setup() {}\nvoid loop() {\n  EVERY_N_MILLISECONDS(wait) { delay(1); }\n}', { board: ESP, libs: LIBS }).e,
    4, 24, "'wait' was not declared in this scope", [note(4, 3, 'EVERY_N_MILLISECONDS')]);

  // errors outside macros have no notes, and a macro does not move the line the program runs at
  assert.equal(diag(sketch('  int y = 2;\n  analogWrite(9 y);')).e.notes, undefined);
  const { rt } = build('#define FOREVER while (true) { n++; }\nlong n = 0;\nvoid setup() {\n  FOREVER\n}\nvoid loop() {}');
  rt.runUntil(20000);
  assert.equal(rt.line, 4, 'the running line is where FOREVER is used');
});

test('macro expansion: every token keeps the file, line and column it was written at, and its expansion trace', () => {
  const toks = preprocess('#define LED 13;\n#define PIN LED\nvoid setup() { pinMode(PIN, OUTPUT); }', { board: UNO }).tokens;
  const semi = toks.find(t => t.v === ';' && t.mac);
  assert.deepEqual([semi.line, semi.col, semi.mac], [3, 24, 'PIN'], 'it still sits where the sketch uses the macro');
  assert.deepEqual(semi.org, { line: 1, col: 15, len: 1 }, 'written in the #define on line 1');
  assert.deepEqual(semi.mx.map(f => [f.mac, f.at.line, f.at.col, f.def.line, f.def.col]), [['LED', 2, 13, 1, 15], ['PIN', 3, 24, 2, 13]]);
  const out = toks.find(t => t.t === 'num' && t.mac === 'OUTPUT');
  assert.equal(out.org.file, 'Arduino.h', 'a core macro was written in Arduino.h');
  const fl = preprocess('#include <FastLED.h>\nvoid loop() { EVERY_N_SECONDS(1) {} }', { board: ESP, libs: LIBS }).tokens.find(t => t.v === 'CEveryNSeconds');
  assert.equal(fl.org.file, 'FastLED.h', 'a library macro was written in its header');
  assert.deepEqual(fl.mx.at(-1).at, { line: 2, col: 15, len: 15 }, 'and was used in the sketch');
  const arg = preprocess('#define SQR(x) ((x) * (x))\nint a = SQR(b);', { board: UNO }).tokens.find(t => t.v === 'b');
  assert.deepEqual([arg.org.line, arg.org.col, arg.mx[0].arg, arg.mx[0].def.col], [2, 13, true, 18], 'an argument keeps its own place');
});

test("compile error: 'foo' was not declared in this scope, with a suggestion", () => {
  const e = firstError(`int counter = 0;
void setup() {
  Serial.begin(9600);
  conter++;
}
void loop() {}`);
  assert.equal(e.line, 4);
  assert.equal(e.col, 3);
  assert.equal(e.msg, "'conter' was not declared in this scope; did you mean 'counter'?");
  assert.equal(firstError(sketch('  foo();')).msg, "'foo' was not declared in this scope");
});

test('compile errors: type errors', () => {
  assert.match(firstError(sketch('  int x = "hello";')).msg, /invalid conversion from 'const char\*' to 'int'/);
  assert.match(firstError(sketch('  String s = 5;')).msg, /conversion from 'int' to non-scalar type 'String' requested/);
  assert.match(firstError(sketch('  float f = 1.5;\n  int r = f % 2;')).msg, /invalid operands of types 'float' and 'int' to binary 'operator%'/);
  const c = firstError(sketch('  const int k = 1;\n  k = 2;'));
  assert.equal(c.msg, "assignment of read-only variable 'k'");
  assert.equal(c.line, 3);
  assert.match(firstError(sketch('  int a = 1;\n  a.foo();')).msg, /request for member 'foo' in 'a', which is of non-class type 'int'/);
  assert.match(firstError('int f(int a) { return a; }\nvoid setup() { f(1, 2); }\nvoid loop() {}').msg, /too many arguments to function 'int f\(int\)'/);
  assert.match(firstError(sketch('  byte b[3] = {1, 2, 300};')).msg, /narrowing conversion of '300' from 'int' to 'byte' \{aka 'unsigned char'\}/);
});

test('compile errors: missing setup() or loop()', () => {
  assert.match(firstError('void setup() {}').msg, /undefined reference to `loop'/);
  assert.match(firstError('void loop() {}').msg, /undefined reference to `setup'/);
  assert.match(firstError('void setup() {}\nvoid loop() {}\nvoid helper();\nvoid x() { helper(); }').msg, /undefined reference to `helper'/);
});

test('compile errors: structure problems have GCC wording and positions', () => {
  const e = firstError('void setup() {\n  if (1) {\n}\nvoid loop() {}');
  assert.match(e.msg, /a function-definition is not allowed here before '\{' token|expected '\}' at end of input/);
  const e2 = firstError('void setup() {\n  Serial.begin(9600);\n}\n}\nvoid loop() {}');
  assert.equal(e2.msg, "expected declaration before '}' token");
  assert.equal(e2.line, 4);
  const e3 = firstError('void setup() {\n  int x = 1;\n  else { x = 2; }\n}\nvoid loop() {}');
  assert.equal(e3.msg, "'else' without a previous 'if'");
  assert.equal(e3.line, 3);
});

// ---------- memory ----------
test('RAM: too many globals is a compile error on an Uno; Strings in loop() warn about fragmentation', () => {
  const big = compile('char buffer[2100];\nvoid setup() {}\nvoid loop() {}', { board: UNO });
  assert.equal(big.ok, false);
  assert.match(big.errors[0].msg, /Not enough memory/);
  assert.ok(compile('char buffer[2100];\nvoid setup() {}\nvoid loop() {}', { board: ESP }).ok);
  const ok = compile(sketch('  Serial.begin(9600);'), { board: UNO });
  assert.match(ok.usage.text, /^Sketch uses [\d,]+ bytes \(\d+%\) of program storage space\. Maximum is 32,256 bytes\.\nGlobal variables use [\d,]+ bytes \(\d+%\) of dynamic memory, leaving [\d,]+ bytes for local variables\. Maximum is 2,048 bytes\.$/);
  assert.ok(ok.usage.flashBytes > 1000 && ok.usage.ramBytes > 100);
  const { rt } = run(`
void setup() { Serial.begin(115200); }
void loop() {
  String msg = "t=" + String(millis());
  msg += "ms";
}`, 2e6);
  assert.ok(rt.warnings.some(w => /fragments the memory/.test(w.msg)), JSON.stringify(rt.warnings));
  const grow = run(`
String log1;
void setup() { Serial.begin(115200); }
void loop() { log1 += "0123456789"; }`, 2e6);
  assert.equal(grow.rt.state, 'error');
  assert.match(grow.rt.error.msg, /Out of memory/);
});

// ---------- ESP32 extras ----------
test('ESP32: LEDC (core 3 and core 2 API), analogReadResolution, ESP.restart()', () => {
  const { hal, rt } = run(`
void setup() {
  Serial.begin(115200);
  ledcAttach(16, 5000, 8);
  ledcWrite(16, 128);
  ledcSetup(2, 1000, 10);
  ledcAttachPin(17, 2);
  ledcWrite(2, 256);
  analogReadResolution(10);
  Serial.println(analogRead(34));
  Serial.println(analogRead(A0));
}
void loop() {}`, 200000, { board: ESP, hal: { analog: { 34: 4095, 36: 2048 } } });
  assert.equal(rt.error, null);
  assert.deepEqual(hal.pins[16].pwm, { freq: 5000, duty: 0.5 });
  assert.deepEqual(hal.pins[17].pwm, { freq: 1000, duty: 0.25 });
  assert.equal(hal.serialOut(), '1023\r\n512\r\n');
  const r2 = build(`
void setup() { Serial.begin(115200); Serial.println("boot"); }
void loop() { delay(100); ESP.restart(); }`, { board: ESP });
  r2.rt.runUntil(1e6);
  assert.ok(r2.hal.restarts >= 2);
  assert.match(r2.hal.serialOut(), /^(boot\r\n){2,}/);
});

test('min/max need the same types on ESP32 but not on AVR', () => {
  assert.ok(compile(sketch('  long a = 5; int b = 3;\n  long m = max(a, b);'), { board: UNO }).ok);
  const e = firstError(sketch('  long a = 5; int b = 3;\n  long m = max(a, b);'), ESP);
  assert.match(e.msg, /no matching function for call to 'max\(long int, int\)'/);
  assert.deepEqual(lines(out('  Serial.println(constrain(300, 0, 255));\n  Serial.println(map(512, 0, 1023, 0, 180));\n  Serial.println(abs(-4) + sq(3));\n  Serial.println(min(2.5, 1.5));')), ['255', '90', '13', '1.50']);
});

test('random() follows avr-libc after randomSeed', () => {
  const a = lines(out('  randomSeed(42);\n  for (int i = 0; i < 3; i++) Serial.println(random(100));\n  Serial.println(random(5, 6));'));
  const b = lines(out('  randomSeed(42);\n  for (int i = 0; i < 3; i++) Serial.println(random(100));\n  Serial.println(random(5, 6));'));
  assert.deepEqual(a, b);
  assert.equal(a[3], '5');
  a.slice(0, 3).forEach(v => assert.ok(+v >= 0 && +v < 100));
});

// ---------- realistic sketch ----------
const ROBOT_ARM = `
// 4-joint robot arm: four potentiometers move four servos (smoothed).
// Serial commands take over a joint:  "J2 45" holds joint 2 at 45 degrees,
// "M" gives all joints back to the pots, "P" prints the positions,
// "S" stores the current pose, "R" replays the stored poses, "C" clears them.
#include <Servo.h>

#define NUM_JOINTS 4
#define CMD_MAX 24
#define MAX_POSES 5
#define DEADBAND 2                 // ignore pot jitter smaller than this (degrees)

const byte POT_PINS[NUM_JOINTS] = {A0, A1, A2, A3};
const byte SERVO_PINS[NUM_JOINTS] = {3, 5, 6, 9};
const int MIN_ANGLE[NUM_JOINTS] = {0, 15, 10, 30};
const int MAX_ANGLE[NUM_JOINTS] = {180, 165, 170, 120};
const float ALPHA = 0.25;          // smoothing factor (0..1)
const unsigned long REPORT_MS = 500;

enum Source { POT, SERIAL_CMD };

struct Joint {
  Servo servo;
  float smooth;
  int target;
  Source source;
};

Joint joints[NUM_JOINTS];
char cmd[CMD_MAX];
byte cmdLen = 0;
unsigned long lastReport = 0;
unsigned int badCommands = 0;
int poses[MAX_POSES][NUM_JOINTS];
byte poseCount = 0;

int potTarget(byte i) {
  int raw = analogRead(POT_PINS[i]);
  return map(raw, 0, 1023, MIN_ANGLE[i], MAX_ANGLE[i]);
}

int clampAngle(byte i, int angle) {
  return constrain(angle, MIN_ANGLE[i], MAX_ANGLE[i]);
}

void printJoint(byte i) {
  Serial.print('J');
  Serial.print(i + 1);
  Serial.print('=');
  Serial.print((int)(joints[i].smooth + 0.5));
  Serial.print(joints[i].source == POT ? "(pot)" : "(cmd)");
}

void report() {
  for (byte i = 0; i < NUM_JOINTS; i++) {
    printJoint(i);
    Serial.print(i < NUM_JOINTS - 1 ? ' ' : '\\n');
  }
}

void savePose() {
  if (poseCount >= MAX_POSES) {
    Serial.println(F("pose memory full"));
    return;
  }
  for (byte i = 0; i < NUM_JOINTS; i++) poses[poseCount][i] = (int)(joints[i].smooth + 0.5);
  poseCount++;
  Serial.print(F("saved pose "));
  Serial.println(poseCount);
}

// move all joints together from where they are to a pose, in the given number of 20 ms steps
void moveTo(const int *pose, int steps) {
  float start[NUM_JOINTS];
  for (byte i = 0; i < NUM_JOINTS; i++) start[i] = joints[i].smooth;
  for (int s = 1; s <= steps; s++) {
    for (byte i = 0; i < NUM_JOINTS; i++) {
      joints[i].smooth = start[i] + (pose[i] - start[i]) * s / steps;
      joints[i].servo.write((int)(joints[i].smooth + 0.5));
    }
    delay(20);
  }
}

void replay() {
  if (poseCount == 0) {
    Serial.println(F("no poses"));
    return;
  }
  for (byte p = 0; p < poseCount; p++) {
    moveTo(poses[p], 25);
    Serial.print(F("at pose "));
    Serial.println(p + 1);
  }
  for (byte i = 0; i < NUM_JOINTS; i++) {
    joints[i].target = (int)(joints[i].smooth + 0.5);
    joints[i].source = SERIAL_CMD;
  }
}

bool parseJointCommand(const char *text, byte &joint, int &angle) {
  if (text[0] != 'J') return false;
  int j = text[1] - '0';
  if (j < 1 || j > NUM_JOINTS) return false;
  const char *p = text + 2;
  while (*p == ' ') p++;
  if (*p == 0) return false;
  angle = atoi(p);
  joint = j - 1;
  return true;
}

void handleCommand(const char *text) {
  byte joint;
  int angle;
  if (strcmp(text, "M") == 0) {
    for (byte i = 0; i < NUM_JOINTS; i++) joints[i].source = POT;
    Serial.println(F("manual"));
  } else if (strcmp(text, "P") == 0) {
    report();
  } else if (strcmp(text, "S") == 0) {
    savePose();
  } else if (strcmp(text, "R") == 0) {
    replay();
  } else if (strcmp(text, "C") == 0) {
    poseCount = 0;
  } else if (parseJointCommand(text, joint, angle)) {
    joints[joint].target = clampAngle(joint, angle);
    joints[joint].source = SERIAL_CMD;
    Serial.print(F("hold J"));
    Serial.print(joint + 1);
    Serial.print(F(" at "));
    Serial.println(joints[joint].target);
  } else {
    badCommands++;
    Serial.print(F("? "));
    Serial.println(text);
  }
}

void readSerial() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '\\r') continue;
    if (c == '\\n') {
      cmd[cmdLen] = '\\0';
      if (cmdLen > 0) handleCommand(cmd);
      cmdLen = 0;
    } else if (cmdLen < CMD_MAX - 1) {
      cmd[cmdLen++] = toupper(c);
    }
  }
}

void updateJoints() {
  for (byte i = 0; i < NUM_JOINTS; i++) {
    Joint &j = joints[i];
    if (j.source == POT) {
      int t = potTarget(i);
      if (abs(t - j.target) > DEADBAND) j.target = t;
    }
    j.smooth += ALPHA * (j.target - j.smooth);
    j.servo.write((int)(j.smooth + 0.5));
  }
}

void setup() {
  Serial.begin(115200);
  for (byte i = 0; i < NUM_JOINTS; i++) {
    joints[i].servo.attach(SERVO_PINS[i]);
    joints[i].target = potTarget(i);
    joints[i].smooth = joints[i].target;
    joints[i].source = POT;
    joints[i].servo.write(joints[i].target);
  }
  Serial.println(F("arm ready"));
}

void loop() {
  readSerial();
  updateJoints();
  unsigned long now = millis();
  if (now - lastReport >= REPORT_MS) {
    lastReport = now;
    report();
  }
  delay(20);
}
`;

test('a realistic 150-line robot arm sketch compiles cleanly and runs against the mock HAL', () => {
  assert.ok(ROBOT_ARM.split('\n').length >= 140);
  const r = compile(ROBOT_ARM, { board: UNO, libs: FAKE_LIBS });
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.deepEqual(r.warnings, []);
  const hal = createMockHal(UNO, { analog: { 14: 0, 15: 1023, 16: 512, 17: 300 } });
  const sim = createRuntime(r.program, hal, { libs: FAKE_LIBS });
  // drive it like the robotics sim does: one runUntil() per millisecond of simulated time
  const rt = { runUntil(t) { while (sim.now < t) sim.runUntil(Math.min(t, Math.floor(sim.now / 1000) * 1000 + 1000)); }, get state() { return sim.state; }, get warnings() { return sim.warnings; }, get stats() { return sim.stats; } };
  rt.runUntil(1e6);
  const angle = us => Math.round(((us - 544) * 180) / 1856);
  assert.deepEqual([3, 5, 6, 9].map(p => angle(hal.servos[p])), [0, 165, 90, 56]);
  // move pot 1 to the middle: the servo follows smoothly, not in one jump
  hal.analog[14] = 512;
  rt.runUntil(1.02e6);
  const first = angle(hal.servos[3]);
  assert.ok(first > 10 && first < 60, `first step ${first}`);
  rt.runUntil(2e6);
  assert.equal(angle(hal.servos[3]), 90);
  // delay(20) + four analogRead() of 112 µs each + the maths: about 20.7 ms per loop()
  const hz = rt.stats.loopHz;
  assert.ok(hz >= 47 && hz <= 49, `loop() at ${hz} Hz while reading the pots`);
  hal.serialIn('j2 45\nP\nX9\n');
  rt.runUntil(2.5e6);
  hal.analog[15] = 0;
  rt.runUntil(4e6);
  assert.equal(angle(hal.servos[5]), 45);
  hal.serialIn('M\n');
  rt.runUntil(6e6);
  assert.equal(angle(hal.servos[5]), 15);
  // record two poses and replay them
  hal.serialIn('S\nJ1 10\n');
  rt.runUntil(7e6);
  assert.equal(angle(hal.servos[3]), 10);
  hal.serialIn('S\nR\n');
  rt.runUntil(7.3e6);
  const mid = angle(hal.servos[3]);
  assert.ok(mid > 15 && mid < 85, `replay half way: ${mid}`);
  rt.runUntil(9e6);
  assert.equal(angle(hal.servos[3]), 10);
  hal.analog[14] = 1023;
  rt.runUntil(9.5e6);
  assert.equal(angle(hal.servos[3]), 10, 'after a replay the joints hold the last pose');
  const o = hal.serialOut();
  assert.match(o, /saved pose 1\r\nhold J1 at 10\r\n/);
  assert.match(o, /saved pose 2\r\nat pose 1\r\nat pose 2\r\n/);
  assert.match(o, /^arm ready\r\n/);
  assert.match(o, /hold J2 at 45\r\n/);
  assert.match(o, /J1=90\(pot\) J2=45\(cmd\) J3=90\(pot\) J4=56\(pot\)\n/);
  assert.match(o, /\? X9\r\n/);
  assert.match(o, /manual\r\n/);
  assert.equal(rt.state, 'running');
  assert.deepEqual(rt.warnings, []);
  assert.ok(rt.stats.loopHz > 49 && rt.stats.loopHz <= 50, `loop() at ${rt.stats.loopHz} Hz with every joint held by command`);
});

// ---------- speed ----------
test('performance: a tight loop runs several million statements per second of real time', () => {
  const { rt } = build(`
long a = 0, b = 1;
void setup() {}
void loop() {
  for (int i = 0; i < 100; i++) {
    a = a + i;
    b = b ^ a;
    if (b > 1000) b = b - 1000;
  }
}`, { board: ESP });
  rt.runUntil(1000);
  const n0 = rt.stats.statements, t0 = process.hrtime.bigint();
  rt.runUntil(1000 + 400000);
  const sec = Number(process.hrtime.bigint() - t0) / 1e9;
  const rate = (rt.stats.statements - n0) / sec;
  assert.ok(rt.stats.statements - n0 > 3e6, `${rt.stats.statements - n0} statements`);
  assert.ok(rate > 3e6, `${(rate / 1e6).toFixed(1)} M statements/s`);
});

// ---------- phase-1 gaps closed in phase 2 ----------
test('interrupts run between statements, not only at delay()', () => {
  // loop() never pauses; the edge comes from a timer in the middle of one runUntil() slice
  const { rt, hal } = build(`volatile int hits = 0;
volatile unsigned long at = 0;
void onEdge() { hits++; at = micros(); }
void setup() { Serial.begin(9600); attachInterrupt(0, onEdge, RISING); }
void loop() { if (hits == 1) { Serial.println(at); hits = 2; } }`);
  rt.after(3210, () => hal.edge(2, 1));
  rt.runUntil(20000);
  const at = Number(lines(hal.serialOut())[0]);
  assert.ok(at >= 3210 && at < 3240, `the interrupt ran at ${at} µs`);
});

test('AVR: runtime shifts by 32 or more give 0 (or -1 for a negative >>), like the AVR code', () => {
  const body = 'volatile uint8_t n = 32; uint32_t one = 1; long neg = -8;\n  Serial.println(one << n); Serial.println(one >> n); Serial.println(neg >> n); Serial.println(1UL << (n - 19));';
  assert.deepEqual(lines(out(body)), ['0', '0', '-1', '8192']);
});

test('fields of library structs carry their C types: a float field prints with decimals', () => {
  const o = out('sensors_event_t e; e.temperature = 25; Serial.println(e.temperature); Serial.println(e.acceleration.z + 0.5);', { pre: '#include <Adafruit_Sensor.h>', libs: LIBS });
  assert.deepEqual(lines(o), ['25.00', '0.50']);
});

test('a library method the simulator lacks gives a clear message instead of a missing-method error (MISSING_METHODS)', () => {
  // NewPing's timer mode used to be the example; libs/sensors.js has it now, so it compiles on the Uno
  const ping = compile('#include <NewPing.h>\nNewPing s(12, 11, 200);\nvoid echo() { if (s.check_timer()) Serial.println(s.ping_result); }\nvoid setup() { s.ping_timer(echo); }\nvoid loop() {}', { board: UNO, libs: LIBS });
  assert.deepEqual(ping.errors, []);
  MISSING_METHODS.FakeIMU = { names: ['calibrate'], hint: 'calibrate() is not simulated: the fake IMU is always calibrated.' };
  try {
    const r = compile('#include <FakeIMU.h>\nFakeIMU imu;\nvoid setup() { imu.begin(); imu.calibrate(); }\nvoid loop() {}', { board: UNO, libs: FAKE_LIBS });
    assert.equal(r.errors[0].msg, "'class FakeIMU' has no member named 'calibrate' in this simulator: calibrate() is not simulated: the fake IMU is always calibrated.");
  } finally { delete MISSING_METHODS.FakeIMU; }
});

test('registering handlers and callbacks before begin() is not reported as use before begin()', () => {
  const { rt } = build(`#include <FakeIMU.h>
FakeIMU imu;
void setup() { imu.readTemp(); imu.begin(); }
void loop() {}`);
  rt.runUntil(1000);
  assert.match(rt.warnings[0].msg, /readTemp\(\) was used on a FakeIMU object before begin\(\)/);
  const libs = { 'Hub.h': { classes: { Hub: { create: () => ({ begin() {}, addHandler() {}, register_callback() {} }), methods: { begin: 'void', addHandler: 'void', register_callback: 'void' } } }, doc: 'test hub' } };
  const x = build('#include <Hub.h>\nHub h;\nvoid setup() { h.addHandler(); h.register_callback(); h.begin(); }\nvoid loop() {}', { libs, board: ESP });
  x.rt.runUntil(1000);
  assert.deepEqual(x.rt.warnings, []);
});

// =====================================================================================================================
// R3 corpus: real-world sketches (beginner mistakes, language features) with the real libraries, per board family.
// Every expected line was checked against what the Arduino core prints on that board (Print.cpp float rounding in
// AVR float maths, avr-libc printf without %f, 16-bit int, packed structs …).
// =====================================================================================================================
const R3_CORPUS = [
  { name: "beginner_int_overflow", boards: ["uno","esp32"],
    out: { uno: ["-5536","-25536","40000","4294961760"], esp32: ["60000","40000","40000","60000"] },
    warn: { uno: ["6:19 [-Woverflow]","10:32 [-Woverflow]"] },
    src: `void setup() {
  Serial.begin(9600);
  int a = 30000;
  int b = a + a;
  Serial.println(b);
  long area = 200 * 200;
  Serial.println(area);
  long fixed = 200L * 200;
  Serial.println(fixed);
  unsigned long oneMinute = 60 * 1000;
  Serial.println(oneMinute);
}
void loop() {}` },
  { name: "beginner_integer_division", boards: ["uno"],
    out: { uno: ["0.00","0.333333","3","-3","-1","0","75"] },
    src: `void setup() {
  Serial.begin(9600);
  float half = 1 / 2;
  Serial.println(half);
  float third = 1.0 / 3;
  Serial.println(third, 6);
  Serial.println(7 / 2);
  Serial.println(-7 / 2);
  Serial.println(-7 % 3);
  int pct = 3 / 4 * 100;
  Serial.println(pct);
  Serial.println(3 * 100 / 4);
}
void loop() {}` },
  { name: "print_float_per_board", boards: ["uno","esp32"],
    out: { uno: ["1.2","2.68","3.14","3","123456792.00","ovf","-0.001","inf","nan","4"], esp32: ["1.3","2.67","3.14","3","123456789.00","ovf","-0.001","inf","nan","8"] },
    src: `void setup() {
  Serial.begin(115200);
  Serial.println(1.25, 1);
  Serial.println(2.675, 2);
  Serial.println(3.14159);
  Serial.println(2.5, 0);
  Serial.println(123456789.0);
  Serial.println(1e10);
  Serial.println(-0.001, 3);
  Serial.println(1.0 / 0);
  Serial.println(sqrt(-1));
  Serial.println(sizeof(double));
}
void loop() {}` },
  { name: "sprintf_float_avr", boards: ["uno","esp32"],
    out: { uno: ["T=? C","T= 23.46 C","42|    7|3   |00FF|100000"], esp32: ["T=23.5 C","T= 23.46 C","42|    7|3   |00FF|100000"] },
    warn: { uno: ["5:29 '%.1f' does not work in sprintf on AVR b"] },
    src: `char line[32];
void setup() {
  Serial.begin(9600);
  float t = 23.456;
  sprintf(line, "T=%.1f C", t);
  Serial.println(line);
  char num[8];
  dtostrf(t, 6, 2, num);
  sprintf(line, "T=%s C", num);
  Serial.println(line);
  sprintf(line, "%d|%5d|%-4d|%04X|%ld", 42, 7, 3, 255, 100000L);
  Serial.println(line);
}
void loop() {}` },
  { name: "progmem_tables", boards: ["uno"],
    out: { uno: ["0 1 2 5 10 18 29 44 ","idle","patrol","dock","-90","Stored in flash","6"] },
    src: `#include <avr/pgmspace.h>
const byte gamma8[] PROGMEM = { 0, 1, 2, 5, 10, 18, 29, 44 };
const char s0[] PROGMEM = "idle";
const char s1[] PROGMEM = "patrol";
const char s2[] PROGMEM = "dock";
const char* const modes[] PROGMEM = { s0, s1, s2 };
const int angles[] PROGMEM = { -90, 0, 90, 180 };
char buf[12];
void setup() {
  Serial.begin(9600);
  for (byte i = 0; i < 8; i++) { Serial.print(pgm_read_byte(&gamma8[i])); Serial.print(' '); }
  Serial.println();
  for (byte m = 0; m < 3; m++) { strcpy_P(buf, (char*)pgm_read_word(&(modes[m]))); Serial.println(buf); }
  Serial.println((int)pgm_read_word(&angles[0]));
  Serial.println(F("Stored in flash"));
  Serial.println(strlen_P(s1));
}
void loop() {}` },
  { name: "structs_and_sizeof", boards: ["uno","esp32"],
    out: { uno: ["r1 at 0,0","r2 at 7,-1","44","5","4","2"], esp32: ["r1 at 0,0","r2 at 7,-1","44","8","8","2"] },
    src: `struct Reading { char tag; long value; };
struct Point { int x, y; };
struct Robot { const char *name; Point pos; byte speed; };
Robot fleet[] = { {"r1", {0, 0}, 100}, {"r2", {5, -3}, 150} };
void moveBy(Robot &r, int dx, int dy) { r.pos.x += dx; r.pos.y += dy; }
void setup() {
  Serial.begin(9600);
  moveBy(fleet[1], 2, 2);
  for (Robot &r : fleet) { Serial.print(r.name); Serial.print(" at "); Serial.print(r.pos.x); Serial.print(','); Serial.println(r.pos.y); }
  Robot *p = &fleet[0];
  p->speed += 200;
  Serial.println(p->speed);
  Serial.println(sizeof(Reading));
  Serial.println(sizeof(Point));
  Serial.println(sizeof(fleet) / sizeof(fleet[0]));
}
void loop() {}` },
  { name: "pointers_and_swaps", boards: ["uno"],
    out: { uno: ["21","6","9","2","30","ROBOT"] },
    src: `void swapInts(int *a, int *b) { int t = *a; *a = *b; *b = t; }
void fill(int *arr, int n, int v) { for (int i = 0; i < n; i++) *(arr + i) = v * i; }
int readings[5];
void setup() {
  Serial.begin(9600);
  int a = 1, b = 2;
  swapInts(&a, &b);
  Serial.print(a); Serial.println(b);
  fill(readings, 5, 3);
  int *p = readings;
  p += 2;
  Serial.println(*p);
  Serial.println(p[1]);
  Serial.println(p - readings);
  int *end = readings + 5;
  long sum = 0;
  for (int *q = readings; q != end; q++) sum += *q;
  Serial.println(sum);
  const char *msg = "robot";
  while (*msg) Serial.write(toupper(*msg++));
  Serial.println();
}
void loop() {}` },
  { name: "arrays_2d", boards: ["uno","esp32"],
    out: { uno: ["1","7","5","4 5 6 ","15","3","12","6"], esp32: ["1","7","5","4 5 6 ","15","3","12","12"] },
    src: `byte grid[3][4];
int maze[2][3] = { {1, 2, 3}, {4, 5, 6} };
void printRow(const int *row, int n) { for (int i = 0; i < n; i++) { Serial.print(row[i]); Serial.print(' '); } Serial.println(); }
void setup() {
  Serial.begin(9600);
  memset(grid, 7, sizeof(grid));
  grid[2][3] = 1;
  byte *flat = (byte *)grid;
  Serial.println(flat[11]);
  Serial.println(flat[4]);
  int *p = &maze[0][0];
  Serial.println(*(p + 4));
  printRow(maze[1], 3);
  int copy[2][3];
  memcpy(copy, maze, sizeof(maze));
  copy[0][0] = 9;
  Serial.println(copy[1][2] + copy[0][0]);
  Serial.println(&maze[1][0] - &maze[0][0]);
  Serial.println(sizeof(grid));
  Serial.println(sizeof(maze[0]));
}
void loop() {}` },
  { name: "overloads_defaults", boards: ["uno"],
    out: { uno: ["int 3","float 2.50","text hi","int 65","10","15","16"] },
    src: `void show(int v) { Serial.print("int "); Serial.println(v); }
void show(float v) { Serial.print("float "); Serial.println(v); }
void show(const char *v) { Serial.print("text "); Serial.println(v); }
int scale(int v, int factor = 2, int offset = 0) { return v * factor + offset; }
void setup() {
  Serial.begin(9600);
  show(3);
  show(2.5f);
  show("hi");
  show('A');
  Serial.println(scale(5));
  Serial.println(scale(5, 3));
  Serial.println(scale(5, 3, 1));
}
void loop() {}` },
  { name: "macros_and_conditionals", boards: ["uno","esp32"],
    out: { uno: ["16","7","LED_PIN","120","debug on","uno","30"], esp32: ["16","7","LED_PIN","120","debug on","esp32","30"] },
    src: `#define LED_PIN 13
#define SQUARE(x) ((x) * (x))
#define BAD_SQUARE(x) x * x
#define STR(x) #x
#define JOIN(a, b) a##b
#define DEBUG 1
#if DEBUG
  #define LOG(msg) Serial.println(msg)
#else
  #define LOG(msg)
#endif
int JOIN(motor, Speed) = 120;
void setup() {
  Serial.begin(9600);
  Serial.println(SQUARE(3 + 1));
  Serial.println(BAD_SQUARE(3 + 1));
  Serial.println(STR(LED_PIN));
  Serial.println(motorSpeed);
  LOG("debug on");
#if defined(ESP32)
  Serial.println("esp32");
#elif defined(ARDUINO_AVR_UNO)
  Serial.println("uno");
#else
  Serial.println("other");
#endif
#ifndef LED_BUILTIN
  Serial.println("no LED_BUILTIN");
#endif
  Serial.println(__LINE__);
}
void loop() {}` },
  { name: "switch_enum_fallthrough", boards: ["uno"],
    out: { uno: ["5 6 0 5 ","two","three"] },
    src: `enum State { IDLE, DRIVE = 5, TURN };
State next(State s) {
  switch (s) {
    case IDLE: return DRIVE;
    case DRIVE: return TURN;
    default: return IDLE;
  }
}
void setup() {
  Serial.begin(9600);
  State s = IDLE;
  for (int i = 0; i < 4; i++) { s = next(s); Serial.print(s); Serial.print(' '); }
  Serial.println();
  int level = 2;
  switch (level) {
    case 1: Serial.println("one");
    case 2: Serial.println("two");
    case 3: Serial.println("three"); break;
    case 4: Serial.println("four");
  }
}
void loop() {}` },
  { name: "static_locals_and_millis", boards: ["uno"], ms: 900,
    out: { uno: ["102","496","1","250","500","750","done"] },
    src: `int nextId() { static int id = 100; return id++; }
bool every(unsigned long &last, unsigned long period) {
  unsigned long now = millis();
  if (now - last >= period) { last = now; return true; }
  return false;
}
unsigned long tBlink = 0;
int ticks = 0;
void setup() {
  Serial.begin(9600);
  nextId(); nextId();
  Serial.println(nextId());
  unsigned long before = 4294967000UL, after = 200UL;
  Serial.println(after - before);
  Serial.println((long)(after - before) > 0);
}
void loop() {
  if (every(tBlink, 250)) { ticks++; Serial.println(millis() / 250 * 250); }
  if (ticks == 3) { Serial.println("done"); ticks++; }
}` },
  { name: "map_constrain_random_bits", boards: ["uno","esp32"],
    out: { uno: ["90","255","179","-100","255","0","10000100","1","34","12","-32768","1048576","FFFFFFFF","F0","-4","1"], esp32: ["90","255","179","-100","255","0","10000100","1","34","12","32768","1048576","FFFFFFFF","F0","-4","1"] },
    src: `void setup() {
  Serial.begin(9600);
  Serial.println(map(512, 0, 1023, 0, 180));
  Serial.println(map(1023, 0, 1023, 0, 255));
  Serial.println(map(30, 0, 100, 255, 0));
  Serial.println(map(-10, 0, 100, 0, 1000));
  Serial.println(constrain(300, 0, 255));
  Serial.println(constrain(-5, 0, 255));
  byte flags = 0;
  bitSet(flags, 7); bitSet(flags, 0); bitClear(flags, 0); bitWrite(flags, 2, 1);
  Serial.println(flags, BIN);
  Serial.println(bitRead(flags, 2));
  Serial.println(lowByte(0x1234), HEX);
  Serial.println(highByte(0x1234), HEX);
  Serial.println(1 << 15);
  Serial.println(1UL << 20);
  Serial.println(~0, HEX);
  Serial.println(0x0F ^ 0xFF, HEX);
  Serial.println(-16 >> 2);
  randomSeed(7);
  long r = random(10, 20);
  Serial.println(r >= 10 && r < 20);
}
void loop() {}` },
  { name: "char_and_byte_printing", boards: ["uno"],
    out: { uno: ["66","B","65","A","65","41","11111111","FFFFFFFF","4","300","3","3","-2"] },
    src: `void setup() {
  Serial.begin(9600);
  char c = 'A';
  Serial.println(c + 1);
  Serial.println((char)(c + 1));
  byte b = 65;
  Serial.println(b);
  Serial.write(b);
  Serial.println();
  Serial.println('A', DEC);
  Serial.println(65, HEX);
  Serial.println(255, BIN);
  Serial.println(-1, HEX);
  byte big = 250;
  big += 10;
  Serial.println(big);
  byte x = 200, y = 100;
  int sum = x + y;
  Serial.println(sum);
  Serial.println((int)3.99);
  Serial.println(round(2.5));
  Serial.println((int)-2.5);
}
void loop() {}` },
  { name: "c_strings", boards: ["uno"],
    out: { uno: ["SPEED","120","-45","ON","4","42","-70000","7.00","1","Hi robot","8","overf","ff01","1"] },
    src: `char cmd[] = "SPEED,120,-45,ON";
void setup() {
  Serial.begin(9600);
  char *tok = strtok(cmd, ",");
  int n = 0;
  while (tok != NULL) { Serial.println(tok); tok = strtok(NULL, ","); n++; }
  Serial.println(n);
  Serial.println(atoi("  42abc"));
  Serial.println(atol("-70000"));
  Serial.println(atof("3.5") * 2);
  Serial.println(strcmp("abc", "abd") < 0);
  char out[16] = "Hi ";
  strcat(out, "robot");
  Serial.println(out);
  Serial.println(strlen(out));
  char small[6];
  snprintf(small, sizeof(small), "%s", "overflowing");
  Serial.println(small);
  char num[10];
  itoa(-255, num, 16);
  Serial.println(num);
  Serial.println(strchr("a=b", '=') != NULL);
}
void loop() {}` },
  { name: "string_class", boards: ["uno","esp32"],
    out: { all: ["Speed","240","Speed=120;Turn=L","SPEED=120;TURN=L","16","S","1","3.142","ff","13.50","1","abc12"] },
    src: `void setup() {
  Serial.begin(9600);
  String msg = "  Speed=120;Dir=L  ";
  msg.trim();
  int eq = msg.indexOf('=');
  int semi = msg.indexOf(';');
  String key = msg.substring(0, eq);
  int speed = msg.substring(eq + 1, semi).toInt();
  Serial.println(key);
  Serial.println(speed * 2);
  msg.replace("Dir", "Turn");
  Serial.println(msg);
  msg.toUpperCase();
  Serial.println(msg);
  Serial.println(msg.length());
  Serial.println(msg.charAt(0));
  Serial.println(msg.endsWith("L"));
  String f = String(3.14159, 3);
  Serial.println(f);
  Serial.println(String(255, HEX));
  Serial.println(String("12.5").toFloat() + 1);
  String a = "abc";
  Serial.println(a == "abc");
  Serial.println(a + 1 + 2);
}
void loop() {}` },
  { name: "serial_parse_commands", boards: ["uno"], input: "L 90\nR 45\nX\n12,34\n", ms: 2000,
    out: { uno: ["L turn 90","R turn 45","unknown: X","46","unknown: "] },
    src: `void setup() {
  Serial.begin(9600);
  Serial.setTimeout(50);
}
void loop() {
  if (Serial.available()) {
    char c = Serial.peek();
    if (c == 'L' || c == 'R') {
      Serial.read();
      int angle = Serial.parseInt();
      Serial.print(c); Serial.print(" turn "); Serial.println(angle);
      Serial.readStringUntil('\\n');
    } else if (isDigit(c)) {
      int a = Serial.parseInt();
      int b = Serial.parseInt();
      Serial.println(a + b);
    } else {
      String line = Serial.readStringUntil('\\n');
      Serial.print("unknown: "); Serial.println(line);
    }
  }
}` },
  { name: "qsort_median_filter", boards: ["uno","esp32"],
    out: { all: ["0 498 501 505 510 512 1023 ","505"] },
    src: `int cmp(const void *a, const void *b) { return *(const int *)a - *(const int *)b; }
int samples[7] = { 512, 498, 1023, 505, 0, 510, 501 };
void setup() {
  Serial.begin(9600);
  int sorted[7];
  memcpy(sorted, samples, sizeof(samples));
  qsort(sorted, 7, sizeof(int), cmp);
  for (int v : sorted) { Serial.print(v); Serial.print(' '); }
  Serial.println();
  Serial.println(sorted[3]);
}
void loop() {}` },
  { name: "isr_volatile_counter", boards: ["uno"], edges: true,
    out: { uno: ["7","3"] },
    src: `const byte encoderPin = 2;
volatile unsigned int pulses = 0;
void countPulse() { pulses++; }
void setup() {
  Serial.begin(9600);
  pinMode(encoderPin, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(encoderPin), countPulse, FALLING);
}
void loop() {
  static unsigned long last = 0;
  if (millis() - last >= 100) {
    last = millis();
    noInterrupts();
    unsigned int n = pulses;
    pulses = 0;
    interrupts();
    if (n) Serial.println(n);
  }
}` },
  { name: "eeprom_variable_address", boards: ["uno"],
    out: { uno: ["3.25","-12 1.50","49","1024"] },
    src: `#include <EEPROM.h>
struct Calib { int offset; float gain; };
void setup() {
  Serial.begin(9600);
  int addr = 10;
  float f = 3.25;
  EEPROM.put(addr, f);
  float back = 0;
  EEPROM.get(addr, back);
  Serial.println(back);
  addr += sizeof(float);
  Calib c = { -12, 1.5 };
  EEPROM.put(addr, c);
  Calib d;
  EEPROM.get(addr, d);
  Serial.print(d.offset); Serial.print(' '); Serial.println(d.gain);
  EEPROM.update(0, 7);
  EEPROM[1] = 42;
  Serial.println(EEPROM[0] + EEPROM[1]);
  Serial.println(EEPROM.length());
}
void loop() {}` },
  { name: "long_long_and_types", boards: ["uno","esp32"],
    out: { uno: ["2","4","6","-32768","255","0","-2147483648","1048576","32767"], esp32: ["4","4","8","-32768","255","65536","-2147483648","1048576","2147483647"] },
    src: `void setup() {
  Serial.begin(9600);
  Serial.println(sizeof(int));
  Serial.println(sizeof(long));
  Serial.println(sizeof(float) + sizeof(void *));
  int16_t s = 32767;
  s++;
  Serial.println(s);
  uint8_t u = 0;
  u--;
  Serial.println(u);
  unsigned int ui = 65535;
  ui++;
  Serial.println(ui);
  int32_t big = 2147483647L;
  big++;
  Serial.println(big);
  uint64_t ticks = 1ULL << 40;
  Serial.println((unsigned long)(ticks >> 20));
  Serial.println(INT_MAX);
}
void loop() {}` },
];

const R3_DIAGNOSTICS = [
  { name: "missing_semicolon", src: `int ledPin = 13
void setup() {
  pinMode(ledPin, OUTPUT);
}
void loop() {}`,
    expect: ["error 2:1 expected ',' or ';' before 'void'"] },
  { name: "missing_semicolon_in_body", src: `void setup() {
  Serial.begin(9600)
  Serial.println("hi");
}
void loop() {}`,
    expect: ["error 2:21 expected ';' before 'Serial'"] },
  { name: "typo_in_name", src: `const int ledPin = 13;
void setup() {
  pinMode(ledpin, OUTPUT);
}
void loop() {}`,
    expect: ["error 3:11 'ledpin' was not declared in this scope; did you mean 'ledPin'?"] },
  { name: "wrong_case_function", src: `void setup() {
  serial.begin(9600);
  digitalwrite(13, HIGH);
}
void loop() {}`,
    expect: ["error 2:3 'serial' was not declared in this scope; did you mean 'Serial'?","error 3:3 'digitalwrite' was not declared in this scope; did you mean 'digitalWrite'?"] },
  { name: "assignment_in_if", src: `int mode = 0;
void setup() {
  Serial.begin(9600);
  if (mode = 1) Serial.println("on");
  mode == 2;
}
void loop() {}`,
    expect: ["warning 4:12 suggest parentheses around assignment used as truth value [-Wparentheses]","warning 5:8 statement has no effect [-Wunused-value]"] },
  { name: "stray_semicolons", src: `void setup() {
  Serial.begin(9600);
  if (millis() > 99999);
    Serial.println("A");
  for (int i = 0; i < 2; i++);
  Serial.println("B");
  for (;;);
}
void loop() {}`,
    expect: ["warning 3:24 suggest braces around empty body in an 'if' statement [-Wempty-body]","warning 5:30 suggest braces around empty body in a 'for' loop [-Wempty-body]"] },
  { name: "uninitialized_total", src: `int pins[3] = {A0, A1, A2};
void setup() {
  Serial.begin(9600);
  int total;
  for (int i = 0; i < 3; i++) total += analogRead(pins[i]);
  Serial.println(total);
  int last;
  if (total > 100) last = total;
  Serial.println(last);
}
void loop() {}`,
    expect: ["warning 5:31 'total' is used uninitialized in this function [-Wuninitialized]","warning 9:18 'last' may be used uninitialized in this function [-Wmaybe-uninitialized]"] },
  { name: "array_out_of_bounds", src: `int readings[5];
void setup() {
  Serial.begin(9600);
  for (int i = 0; i <= 5; i++) readings[i] = i * 10;
  Serial.println(readings[4]);
}
void loop() {}`,
    expect: [],
    runtime: ["4: Array index out of range: readings[5] but readings has only 5 elements (readings[0] … readings[4])"] },
  { name: "multichar_and_string_compare", src: `void setup() {
  Serial.begin(9600);
  char cmd = 'on';
  Serial.println((int)cmd);
}
void loop() {}`,
    expect: ["warning 3:14 multi-character character constant [-Wmultichar]","warning 3:14 overflow in conversion from 'int' to 'char' changes value from '28526' to '110' [-Woverflow]"] },
  { name: "char_overflow_constant", src: `void setup() {
  Serial.begin(9600);
  char c = 200;
  byte b = 300;
  int big = 40000;
  Serial.println(c);
}
void loop() {}`,
    expect: ["warning 3:12 overflow in conversion from 'int' to 'char' changes value from '200' to '-56' [-Woverflow]","warning 4:12 unsigned conversion from 'int' to 'byte' {aka 'unsigned char'} changes value from '300' to '44' [-Woverflow]","warning 5:13 overflow in conversion from 'long int' to 'int' changes value from '40000' to '-25536' [-Woverflow]"] },
  { name: "pointer_to_array", src: `int grid[2][3];
void setup() {
  int (*row)[3] = grid;
}
void loop() {}`,
    expect: ["error 3:13 a pointer to an array, like (*row)[…], is not supported in this simulator"] },
  { name: "missing_return", src: `int readDistance(int pin) {
  if (pin > 0) return analogRead(pin);
}
void setup() {}
void loop() {}`,
    expect: ["warning 3:1 control reaches end of non-void function [-Wreturn-type]"] },
  { name: "missing_brace", src: `void setup() {
  Serial.begin(9600);
  if (true) {
    Serial.println("x");
}
void loop() {}`,
    expect: ["error 6:13 a function-definition is not allowed here before '{' token"] },
  { name: "sprintf_too_small", src: `char buf[8];
void setup() {
  Serial.begin(9600);
  sprintf(buf, "Speed: %d", 1234);
  Serial.println(buf);
}
void loop() {}`,
    expect: [],
    runtime: ["4: sprintf() writes 12 bytes but the buffer only has room for 8"] },
  { name: "unsupported_goto", src: `void setup() {
  goto end;
  end:
  return;
}
void loop() {}`,
    expect: ["error 2:3 'goto' is not supported in this simulator"] },
];

function runReal(c, board) {
  const B = MOCK_BOARDS[board];
  const r = compile(c.src, { board: B, libs: LIBS });
  assert.ok(r.ok, `${c.name} [${board}]: ${r.errors.map(e => `${e.line}:${e.col} ${e.msg}`).join('; ')}`);
  const hal = createMockHal(B);
  const rt = createRuntime(r.program, hal, { libs: LIBS });
  if (c.input) { rt.runUntil(100000); hal.serialIn(c.input); }
  if (c.edges) {
    // 7 encoder pulses in the first 100 ms window, 3 in the next one
    const pulse = () => { hal.edge(2, 0); rt.runUntil(rt.now + 2000); hal.edge(2, 1); rt.runUntil(rt.now + 2000); };
    rt.runUntil(50000);
    for (let i = 0; i < 7; i++) pulse();
    rt.runUntil(160000);
    for (let i = 0; i < 3; i++) pulse();
  }
  rt.runUntil((c.ms || 500) * 1000);
  assert.equal(rt.error, null, `${c.name} [${board}]: ${rt.error?.msg}`);
  return { r, out: lines(hal.serialOut()) };
}

test(`R3 corpus: ${R3_CORPUS.length} real-world sketches print what the real board prints (AVR and ESP32)`, async t => {
  for (const c of R3_CORPUS) {
    await t.test(c.name, () => {
      for (const board of c.boards) {
        const { r, out: got } = runReal(c, board);
        assert.deepEqual(got, c.out.all || c.out[board], `${c.name} [${board}]`);
        const warns = r.warnings.map(w => `${w.line}:${w.col} ${(w.msg.match(/\[-W[a-z-]+\]/) || [w.msg.slice(0, 40)])[0]}`);
        assert.deepEqual(warns, c.warn?.[board] || [], `${c.name} [${board}] warnings`);
      }
    });
  }
});

test(`R3 diagnostics: ${R3_DIAGNOSTICS.length} beginner mistakes get GCC-worded errors and warnings on the right line`, async t => {
  const short = m => m.replace(/: (give|on some|the ';'|use a|it holds).*$/, '').replace(/ \(did you mean.*$/, '');
  for (const d of R3_DIAGNOSTICS) {
    await t.test(d.name, () => {
      const r = compile(d.src, { board: UNO, libs: LIBS });
      const got = [...r.errors.map(e => `error ${e.line}:${e.col} ${short(e.msg)}`), ...r.warnings.map(w => `warning ${w.line}:${w.col} ${short(w.msg)}`)];
      assert.deepEqual(got, d.expect);
      if (d.runtime) {
        const hal = createMockHal(UNO);
        const rt = createRuntime(r.program, hal, { libs: LIBS });
        rt.runUntil(300000);
        assert.deepEqual(rt.warnings.map(w => `${w.line}: ${w.msg.split('. ')[0]}`), d.runtime);
      }
    });
  }
});

// ---------- R3 regressions ----------
const realWarnings = (src, board = UNO, re = /./) => compile(src, { board, libs: LIBS }).warnings.filter(w => re.test(w.msg));

test('R3: a missing ; at the very end of the file reads like GCC', () => {
  assert.equal(firstError('int x = 5').msg, "expected ',' or ';' at end of input");
});

test('R3: -Wuninitialized and -Wmaybe-uninitialized like GCC, and no warning where every path sets the value', () => {
  const pre = '#include <EEPROM.h>\nvoid readTwo(int &a, int &b) { a = 1; b = 2; }\nvoid readXY(int *x, int *y) { *x = 1; *y = 2; }\n';
  const warns = body => realWarnings(`${pre}void setup() {\n${body}\n}\nvoid loop() {}`, UNO, /uninitialized/).map(w => `${w.line} ${w.msg.split(' in this function')[0]}`);
  assert.deepEqual(warns('int sum; for (int i = 0; i < 5; i++) sum += i; Serial.println(sum);'), ["5 'sum' is used uninitialized"]);
  assert.deepEqual(warns('int sum; for (int i = 0; i < 5; i++) sum = sum + i;'), ["5 'sum' is used uninitialized"]);
  assert.deepEqual(warns('int x; if (millis() > 5) x = 1; Serial.println(x);'), ["5 'x' may be used uninitialized"]);
  assert.deepEqual(warns('int v; switch (millis() % 3) { case 0: v = 1; break; case 1: v = 2; break; } Serial.println(v);'), ["5 'v' may be used uninitialized"]);
  assert.deepEqual(warns('bool done; while (!done) { done = true; }'), ["5 'done' is used uninitialized"]);
  assert.deepEqual(warns('char *p; Serial.println(p);'), ["5 'p' is used uninitialized"]);
  assert.deepEqual(warns('int n; n++; Serial.println(n); Serial.println(n);'), ["5 'n' is used uninitialized"], 'one warning per variable');
  const quiet = [
    'int x; x = 5; Serial.println(x);',
    'int x; if (millis() > 5) x = 1; else x = 2; Serial.println(x);',
    'int prev; for (int i = 0; i < 5; i++) { int v = analogRead(A0); if (i > 0) Serial.println(v - prev); prev = v; }',
    'int prev; for (int i = 0; i < 5; i++) { int v = analogRead(A0); int d = i ? v - prev : 0; prev = v; Serial.println(d); }',
    'int lo; for (int i = 0; i < 5; i++) { int v = analogRead(A0); if (i == 0 || v < lo) lo = v; } Serial.println(lo);',
    'int x; sscanf("5", "%d", &x); Serial.println(x);',
    'int a, b; readTwo(a, b); Serial.println(a + b);',
    'int x, y; readXY(&x, &y); Serial.println(x);',
    'int v; switch (millis() % 3) { case 0: v = 1; break; default: v = 3; } Serial.println(v);',
    'int c; while (true) { if (Serial.available()) { c = Serial.read(); break; } } Serial.println(c);',
    'int c; while ((c = Serial.read()) != -1) {} Serial.println(c);',
    'int c; do { c = Serial.read(); } while (c == -1); Serial.println(c);',
    'int x; if (!Serial.available()) return; x = Serial.read(); Serial.println(x);',
    'long x; Serial.println(sizeof(x)); x = 3; Serial.println(x);',
    'int a, b; a = b = 5; Serial.println(a + b);',
    'int x; auto f = [&]() { x = 3; }; f(); Serial.println(x);',
    'float f; EEPROM.get(0, f); Serial.println(f);',
    'static int n; n++; Serial.println(n);',
    'for (int i = 0; i < 3; i++) { int v; if (i == 1) continue; else v = i; Serial.println(v); }',
    'int step; for (int i = 0; i < 10; i += step) { step = 2; }',
  ];
  for (const body of quiet) assert.deepEqual(warns(body), [], body);
});

test('R3: control reaches end of non-void function only when the end really is reachable', () => {
  const warns = fn => realWarnings(`${fn}\nvoid setup() {}\nvoid loop() {}`, UNO, /-Wreturn-type/).length;
  for (const fn of ['int f(int x) { if (x) return 1; }', 'int f(int x) { switch (x) { case 1: return 1; } }', 'int f(int x) { switch (x) { case 1: return 1; default: break; } }',
    'int f(int x) { for (;;) { if (x) break; } }', 'int f(int x) { while (x) { return 1; } }', 'auto g = [](int x) -> int { if (x) return 1; };']) assert.equal(warns(fn), 1, fn);
  for (const fn of ['int f() { while (1) {} }', 'int f(int x) { switch (x) { case 1: return 1; default: return 2; } }', 'int f(int x) { for (;;) { if (x) return 3; } }',
    'int f(int x) { if (x) return 1; else return 2; }', 'int f(int x) { do { return 1; } while (x); }']) assert.equal(warns(fn), 0, fn);
});

test('R3: -Woverflow uses the three GCC wordings', () => {
  const w = body => realWarnings(sketch(body), UNO, /Woverflow/).map(x => x.msg);
  assert.deepEqual(w('char c = 200;'), ["overflow in conversion from 'int' to 'char' changes value from '200' to '-56' [-Woverflow]"]);
  assert.deepEqual(w('byte b = 300;'), ["unsigned conversion from 'int' to 'byte' {aka 'unsigned char'} changes value from '300' to '44' [-Woverflow]"]);
  assert.deepEqual(w('unsigned char u = 300u;'), ["conversion from 'unsigned int' to 'unsigned char' changes value from '300' to '44' [-Woverflow]"]);
  assert.deepEqual(w('unsigned char d = -1;'), [], 'fits the signed counterpart: no warning, as in GCC');
});

test('R3: qsort with a GCC-like comparator check', () => {
  assert.deepEqual(out('int v[5] = {4, -2, 9, 0, 3};\n  qsort(v, 5, sizeof(v[0]), cmp);\n  for (int x : v) { Serial.print(x); Serial.print(\' \'); }',
    { pre: 'int cmp(const void *a, const void *b) { return *(const int *)a - *(const int *)b; }', libs: LIBS }), '-2 0 3 4 9 ');
  const errs = src => compile(src, { board: ESP, libs: LIBS }).errors.map(e => e.msg);
  assert.match(errs('int cmp(int *a, int *b) { return *a - *b; }\nint v[3];\nvoid setup() { qsort(v, 3, sizeof(int), cmp); }\nvoid loop() {}')[0], /invalid conversion from 'int \(\*\)\(int\*, int\*\)' to 'int \(\*\)\(const void\*, const void\*\)'/);
  assert.match(realWarnings('int cmp(const void *a, const void *b) { return 0; }\nint v[3];\nvoid setup() { qsort(v, 3, 2, cmp); }\nvoid loop() {}', ESP)[0].msg, /told each element has 2 bytes, but 'int' has 4 on this board/);
});

test('R3: library char buffers are filled in place (SoftwareSerial.readBytes into char[])', () => {
  const src = `#include <SoftwareSerial.h>
SoftwareSerial bt(10, 11);
char cmd[10]; byte raw[4];
void setup() { Serial.begin(9600); bt.begin(9600); }
void loop() {
  if (bt.available() >= 6) {
    int n = bt.readBytes(cmd, 4); cmd[n] = 0; Serial.println(cmd); Serial.println(n);
    bt.readBytes(raw, 2); Serial.println(raw[1]);
    Serial.println(bt.readString());
  }
}`;
  const x = build(src, { libs: LIBS });
  x.rt.runUntil(100000);
  x.hal.serialIn('F100XYtail', { rx: 10, tx: 11 });
  x.rt.runUntil(2000000);
  assert.equal(x.rt.error, null);
  assert.deepEqual(lines(x.hal.serialOut()), ['F100', '4', '89', 'tail']);
});

test('R3: FastLED EVERY_N_MILLISECONDS / EVERY_N_SECONDS blocks, each with its own timer', () => {
  const x = build(`#include <FastLED.h>
CRGB leds[4];
void setup() { Serial.begin(9600); FastLED.addLeds<WS2812B, 5, GRB>(leds, 4); }
void loop() {
  EVERY_N_MILLISECONDS(100) { Serial.print("fast "); Serial.println(millis() / 100); }
  EVERY_N_SECONDS(1) { Serial.println("slow"); }
  delay(10);
}`, { libs: LIBS });
  x.rt.runUntil(1050000);
  assert.equal(x.rt.error, null);
  assert.deepEqual(lines(x.hal.serialOut()), [...Array.from({ length: 10 }, (_, i) => `fast ${i + 1}`), 'slow']);
});

test('R3: a pointer to an array row gets an honest "not supported" message with a way out', () => {
  assert.match(firstError(sketch('int g[2][3];\n  int (*row)[3] = g;')).msg, /^a pointer to an array, like \(\*row\)\[…\], is not supported in this simulator: use a plain pointer to the first element/);
});
