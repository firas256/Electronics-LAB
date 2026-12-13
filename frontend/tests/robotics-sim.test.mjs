// Robotics Lab — simulation core tests (R-sim-core). Run: node tests/robotics-sim.test.mjs (from frontend/).
// Uses small fakes for the compiler/runtime and device models; integration tests with the real modules run when
// those modules exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RoboticsSim } from '../src/robotics/sim/RoboticsSim.js';
import { createBench, selfTest } from '../src/robotics/sim/circuit.js';
import { buildNets } from '../src/robotics/sim/nets.js';
import { BOARDS } from '../src/robotics/sim/boards.js';
import { sketchFacts } from '../src/robotics/sim/checks.js';
import { MODULE } from '../src/robotics/manifest.js';
import { pinName, pinRef } from '../src/robotics/shared/names.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b} ± ${tol}, got ${a}`);

// ---------- fakes ----------
// A tiny "compiler": the source text names a JS program { *setup(hal, rt), *loop(hal, rt) }.
function fakeLang(programs) {
  return {
    compile(src) {
      const p = programs[String(src).trim()];
      if (!p) return { ok: false, errors: [{ line: 1, col: 1, msg: `unknown program "${src}"` }], warnings: [], includes: [], usage: null, program: null };
      return { ok: true, errors: [], warnings: [], includes: [], usage: p.usage || { flashBytes: 924, ramBytes: 9 }, program: p };
    },
    createRuntime(program, hal) {
      let gen;
      const rt = {
        now: 0, state: 'ready', line: 0, error: null, target: 0, pending: [], stats: { loops: 0 },
        advance(us) { rt.now += us; },
        *sleep(us) { const end = rt.now + us; while (end > rt.target) { rt.now = Math.max(rt.now, rt.target); yield; } rt.now = Math.max(rt.now, end); },
        interrupt(fn) { rt.pending.push(fn); },
        reset() {},
        runUntil(t) {
          rt.target = t;
          if (rt.state === 'ready') rt.state = 'running';
          while (rt.state === 'running' && rt.now < t) {
            while (rt.pending.length) rt.pending.shift()();
            const r = gen.next();
            if (r.done) { rt.state = 'halted'; break; }
          }
        },
      };
      hal.rt = rt;
      gen = (function* () {
        if (program.setup) yield* program.setup(hal, rt);
        for (;;) { rt.stats.loops++; rt.advance(5); if (program.loop) yield* program.loop(hal, rt); else yield* rt.sleep(1000); if (rt.now >= rt.target) yield; }
      })();
      return rt;
    },
  };
}
// fake device models (just enough electrical/logic behaviour for the core's tests)
const H = new WeakMap();
const keepH = (dev, E, hs) => { H.set(dev, { E, ...hs }); return hs; };
const setH = (dev, name, patch) => { const h = H.get(dev); if (h?.[name]) h.E.set(h[name], patch); };
const FAKES = {
  led: { build(dev, E) { keepH(dev, E, { d: E.D('A', 'K', 'led:' + (dev.props.color || 'red')) }); }, after(dev, S) { const h = H.get(dev).d; dev.state.i = S.i(h) * S.duty(h); dev.status.powered = true; } },
  resistor: { build(dev, E) { E.R('1', '2', dev.props.R); } },
  pushbutton: { build(dev, E) { keepH(dev, E, { sw: E.SW('A', 'B', !!dev.env.pressed) }); }, step(dev) { setH(dev, 'sw', { on: !!dev.env.pressed }); } },
  bench_psu: { build(dev, E) { keepH(dev, E, { v: E.V('+', '-', dev.env.volts ?? dev.props.volts, 0.01) }); }, step(dev) { setH(dev, 'v', { volts: dev.env.volts ?? dev.props.volts }); } },
  battery_aa4: { build(dev, E) { E.V('+', '-', 6, 0.6); } },
  // a load on VCC/GND whose current the test sets with env.amps
  mq2: { build(dev, E) { keepH(dev, E, { l: E.LOAD('VCC', 'GND', dev.env.amps ?? 0.15) }); }, step(dev) { setH(dev, 'l', { amps: dev.env.amps ?? 0.15 }); }, after(dev, S) { dev.state.vcc = S.vd('VCC', 'GND'); dev.status.powered = dev.state.vcc > 4; } },
  servo_sg90: {
    build(dev, E) { keepH(dev, E, { l: E.LOAD('VCC', 'GND', v => (v > 3.5 ? dev.state.iDemand || 0.006 : 0.006)) }); },
    step(dev, dt, ctx) { const s = ctx.sig(dev, 'SIG'); dev.drive.pulseUs = s && s.pulseUs > 0 ? s.pulseUs : null; dev.state.iDemand = dev.env.stall ? 0.65 : 0.01; },
    after(dev, S) { dev.state.vcc = S.vd('VCC', 'GND'); dev.status.powered = dev.state.vcc > 3.5; },
  },
  pot: { build(dev, E) { const x = Math.min(0.999, Math.max(0.001, dev.env.pos ?? 0.5)), R = dev.props.R || 1e4; keepH(dev, E, { a: E.R('1', 'W', R * x), b: E.R('W', '2', R * (1 - x)) }); },
    step(dev) { const x = Math.min(0.999, Math.max(0.001, dev.env.pos ?? 0.5)), R = dev.props.R || 1e4; setH(dev, 'a', { ohms: R * x }); setH(dev, 'b', { ohms: R * (1 - x) }); } },
  oled_ssd1306: {
    build(dev, E) { E.R('VCC', 'GND', 1000); },
    after(dev, S) { dev.status.powered = S.vd('VCC', 'GND') > 2.5; },
    i2c: { addr: dev => dev.props.address ?? 0x3c, write(dev, bytes) { (dev.state.rx ||= []).push(...bytes); return true; }, read(dev, n) { return Array.from({ length: n }, (_, i) => 0xa0 + i); } },
  },
  hcsr04: {
    build(dev, E) { E.R('VCC', 'GND', 330); },
    after(dev, S) { dev.status.powered = S.vd('VCC', 'GND') > 4; },
    onLogic(dev, pin, level, t) { (dev.state.edges ||= []).push([pin, level, t]); },
    pulse(dev, pin, level) { return dev.status.powered && level ? { us: 580, waitUs: 450 } : 0; },
  },
  pca9685: {
    build(dev, E) { E.R('VCC', 'GND', 500); },
    after(dev, S) { dev.status.powered = S.vd('VCC', 'GND') > 2.3; },
    i2c: { addr: () => 0x40, write(dev, bytes, ctx) { const ch = (bytes[0] - 6) >> 2; if (bytes.length >= 5) ctx.drive(dev, 'PWM' + (ch % 16), { pulseUs: 1500, periodUs: 20000 }); return true; }, read: (dev, n) => Array(n).fill(0) },
  },
  hc05: {
    build(dev, E) { E.R('VCC', 'GND', 150); },
    after(dev, S) { dev.status.powered = S.vd('VCC', 'GND') > 3.5; },
    uartRx(dev, pin, byte, ctx) { (dev.state.rx ||= []).push(byte); ctx.sim.phone.recv(byte); },
    step(dev, dt, ctx) { while (ctx.sim.phone.available()) ctx.uartSend(dev, 'TXD', ctx.sim.phone.read()); },
  },
};
const P = (devices, wires = [], code = {}, extra = {}) => ({ version: 1, name: 'test', devices, wires: wires.map(([a, b], i) => ({ id: 'w' + i, a: { dev: a.split(':')[0], pin: a.split(':')[1] }, b: { dev: b.split(':')[0], pin: b.split(':')[1] }, color: 'red' })), code, env: {}, world: { kind: 'bench', objects: [] }, ...extra });
const D = (id, type, props, more) => ({ id, type, props: props || {}, ...more });
function makeSim(programs = {}, models = FAKES, opts = {}) { return new RoboticsSim({ devices: models, lang: fakeLang(programs), ...opts }); }
function run(sim, seconds) { for (let left = seconds; left > 1e-9; left -= 0.05) sim.step(Math.min(0.05, left)); }
const evs = (sim, re) => sim.events.filter(e => re.test(e.msg));

// ---------- circuit ----------
test('circuit self-test', () => { assert.deepEqual(selfTest(), []); });

test('regulator: dropout and input current', () => {
  const b = createBench();
  b.add('src', E => ({ v: E.V('+', '-', 12, 0.01) })).add('reg', E => ({ r: E.REG('IN', 'OUT', 'GND', { vout: 5, imax: 1, dropout: 1.1, iq: 0.005 }) })).add('load', E => ({ r: E.R('1', '2', 10) }));
  b.wire('src:+', 'reg:IN').wire('src:-', 'reg:GND').wire('reg:OUT', 'load:1').wire('load:2', 'reg:GND');
  b.solve();
  const g = b.S('reg').get(b.h('reg').r);
  near(g.vout, 5, 0.01, 'regulated output'); near(g.iin, 0.505, 0.002, 'linear input current = Iout + Iq'); near(g.p, (12 - 5) * 0.5 + 12 * 0.005, 0.01, 'heat: (Vin − Vout) · Iout + Vin · Iq');
  b.set(b.h('src').v, { volts: 5.5 }); b.solve();
  near(b.S('reg').get(b.h('reg').r).vout, 4.4, 0.05, 'in dropout the output follows Vin − 1.1 V');
  b.set(b.h('load').r, { ohms: 2 }); b.set(b.h('src').v, { volts: 12 }); b.solve();
  const lim = b.S('reg').get(b.h('reg').r);
  assert.ok(lim.limited); near(lim.iout, 1, 0.01, 'current limit');
});

test('half-bridge draws its supply current', () => {
  const b = createBench();
  b.add('vs', E => ({ v: E.V('+', '-', 12, 0.01) })).add('hb', E => ({ h: E.HB('VS', 'GND', 'OUT', { mode: 'high', duty: 0.5, dropHi: 1.2, dropLo: 0.8 }) })).add('m', E => ({ r: E.R('1', '2', 10) }));
  b.wire('vs:+', 'hb:VS').wire('vs:-', 'hb:GND').wire('hb:OUT', 'm:1').wire('m:2', 'hb:GND');
  b.solve();
  const S = b.S('hb'), h = b.h('hb').h;
  near(S.i(h), 0.49, 0.01, 'average load current'); near(S.iin(h), 0.245, 0.01, 'supply current = duty × load current');
});

test('GPIO: sourcing limit through rout and ESD clamp current', () => {
  const b = createBench();
  b.add('rail', E => ({ v: E.V('+', '-', 3.3, 0.01) })).add('pin', E => ({ g: E.GPIO('P', 'VCC', 'GND', { mode: 'output', level: 1, rout: 30 }) })).add('short', E => ({ r: E.R('1', '2', 0.01) }));
  b.wire('rail:+', 'pin:VCC').wire('rail:-', 'pin:GND').wire('pin:P', 'short:1').wire('short:2', 'pin:GND');
  b.solve();
  near(b.S('pin').get(b.h('pin').g).idrive, 3.3 / 30, 0.003, 'a shorted HIGH output is limited by its output resistance');
  const c = createBench();
  c.add('rail', E => E.V('+', '-', 3.3, 0.01)).add('five', E => E.V('+', '-', 5, 0.01)).add('pin', E => ({ g: E.GPIO('P', 'VCC', 'GND', { mode: 'input' }) })).add('r', E => E.R('1', '2', 100));
  c.wire('rail:+', 'pin:VCC').wire('rail:-', 'pin:GND').wire('five:-', 'pin:GND').wire('five:+', 'r:1').wire('r:2', 'pin:P');
  c.solve();
  const g = c.S('pin').get(c.h('pin').g);
  assert.ok(g.iclamp > 0.007 && g.iclamp < 0.012, `5 V through 100 Ω into a 3.3 V pin pushes ~9.5 mA into the clamp, got ${g.iclamp}`);
});

test('LOAD and SUPPLY current limit', () => {
  const b = createBench();
  b.add('s', E => ({ s: E.SUPPLY('+', '-', 5, 1, 0.005) })).add('l', E => ({ l: E.LOAD('1', '2', 0.4) }));
  b.wire('s:+', 'l:1').wire('s:-', 'l:2');
  b.solve();
  near(b.S('l').i(b.h('l').l), 0.4, 0.005, 'constant-current load'); near(b.S('s').get(b.h('s').s).v, 5, 0.01);
  b.set(b.h('l').l, { amps: 3 }); b.solve();
  const g = b.S('s').get(b.h('s').s);
  assert.ok(g.cc, 'supply in current limit'); near(g.i, 1, 0.05, 'current held at 1 A'); assert.ok(g.v < 4.5, 'voltage collapses');
});

// ---------- nets ----------
test('nets: wires, internal groups, kits, breadboard mounts and ground domains', () => {
  const sim = makeSim();
  sim.load(P([D('u1', 'uno'), D('bb', 'breadboard_half'), D('r1', 'resistor', {}, { mount: { dev: 'bb', pins: { 1: 'a5', 2: 'a9' } } }), D('s1', 'servo_sg90'), D('arm', 'arm_4dof'), D('m1', 'mpu6050')],
    [['u1:D9', 'bb:b5'], ['u1:GND3', 's1:GND'], ['u1:5V', 'arm:BASE_VCC'], ['u1:GND2', 'arm:BASE_GND'], ['m1:VCC', 'u1:3V3']]));
  const g = sim.graph;
  assert.ok(g.connected({ dev: 'u1', pin: 'D9' }, { dev: 'r1', pin: '1' }), 'breadboard column a5–e5 joins the resistor leg');
  assert.ok(!g.connected({ dev: 'u1', pin: 'D9' }, { dev: 'r1', pin: '2' }));
  assert.equal(g.keyOf('u1', 'A4'), g.keyOf('u1', 'SDA'), 'A4 and SDA are the same pin');
  assert.equal(g.keyOf('u1', 'GND1'), g.keyOf('u1', 'GND3'), 'all GND pins are one');
  assert.ok(sim.devices.has('arm/BASE') && sim.devices.get('arm/BASE').kitOf === 'arm');
  assert.ok(g.connected({ dev: 'arm/BASE', pin: 'VCC' }, { dev: 'u1', pin: '5V' }), 'kit pin map');
  assert.ok(g.commonGround(sim.devices.get('u1'), sim.devices.get('s1')));
  assert.ok(g.commonGround(sim.devices.get('u1'), sim.devices.get('arm/BASE')));
  assert.ok(!g.commonGround(sim.devices.get('u1'), sim.devices.get('arm/ELBOW')), 'the elbow servo GND is not wired');
  assert.ok(!g.commonGround(sim.devices.get('u1'), sim.devices.get('m1')), 'MPU6050 GND not wired');
  assert.ok(sim.netOf('u1', 'D9') && !sim.netOf('u1', 'D8'));
  assert.ok(!g.isNet(g.keyOf('u1', 'D8')));
  const bad = buildNets([{ id: 'u', type: 'uno', def: MODULE.uno, label: 'Uno' }], [{ id: 'w', a: { dev: 'u', pin: 'D99' }, b: { dev: 'u', pin: 'D2' } }]);
  assert.equal(bad.problems.length, 1); assert.match(bad.problems[0].msg, /D99/);
});

// ---------- boards ----------
test('board pin tables follow the contract', () => {
  assert.equal(BOARDS.uno.pins[14], 'A0'); assert.equal(BOARDS.uno.constants.SDA, 18); assert.deepEqual(BOARDS.uno.pwm, [3, 5, 6, 9, 10, 11]);
  assert.deepEqual(BOARDS.uno.interrupts, { 2: 0, 3: 1 }); assert.equal(BOARDS.nano.pins[21], 'A7'); assert.equal(BOARDS.mega.pins[69], 'A15');
  assert.deepEqual(BOARDS.mega.interrupts, { 2: 0, 3: 1, 21: 2, 20: 3, 19: 4, 18: 5 }); assert.equal(BOARDS.mega.constants.SDA, 20);
  assert.equal(BOARDS.esp32.constants.A0, 36); assert.equal(BOARDS.esp32.constants.A19, 26); assert.deepEqual(BOARDS.esp32.inputOnly, [34, 35, 36, 39]);
  assert.equal(BOARDS.esp32.pins[21], 'GPIO21'); assert.deepEqual(BOARDS.esp32.strapping, [0, 2, 5, 12, 15]);
  assert.equal(BOARDS.esp32c3.constants.LED_BUILTIN, 8); assert.deepEqual(BOARDS.esp32c3.i2c[0], { sda: 8, scl: 9 });
  assert.equal(BOARDS.esp8266.constants.D4, 2); assert.equal(BOARDS.esp8266.pins[2], 'D4'); assert.equal(BOARDS.esp8266.pins[17], 'A0');
  assert.equal(BOARDS.pico.constants.A2, 28); assert.equal(BOARDS.pico.pins[4], 'GP4'); assert.equal(BOARDS.pico.ledBuiltin, 25);
  for (const b of Object.values(BOARDS)) for (const id of Object.values(b.pins)) assert.ok(MODULE[b.type].pinMap[id], `${b.type} pin ${id} exists in the manifest`);
});

const BLINK = { *setup(hal) { hal.pinMode(13, 1); }, *loop(hal, rt) { hal.digitalWrite(13, 1); yield* rt.sleep(1e6); hal.digitalWrite(13, 0); yield* rt.sleep(1e6); } };
const blinkProject = () => P([D('u1', 'uno'), D('r1', 'resistor', { R: 220 }), D('l1', 'led')], [['u1:D13', 'r1:1'], ['r1:2', 'l1:A'], ['l1:K', 'u1:GND2']], { u1: 'blink' });

test('blink: LED current follows the pin, boot delay, millis restart on reset', () => {
  const sim = makeSim({ blink: BLINK });
  sim.load(blinkProject());
  sim.start();
  run(sim, 0.5);
  const u = sim.devices.get('u1'), led = sim.devices.get('l1');
  assert.equal(u.mcu.state, 'running');
  near(led.state.i, (5 - 1.9) / 245, 0.0015, 'LED on: (5 V − Vf) / (220 Ω + pin)');
  assert.equal(u.state.leds.builtin, 1);
  run(sim, 1.0);
  assert.ok(led.state.i < 1e-4, 'LED off after one second');
  assert.ok(u.state.leds.power > 0.9, 'power LED on');
  sim.reset();
  run(sim, 0.03);
  assert.equal(u.mcu.state, 'boot', 'board reboots after a reset');
  run(sim, 0.1);
  assert.equal(u.mcu.state, 'running');
  assert.ok(u.mcu.runtime.now < 0.1e6, 'the program clock restarted');
});

test('USB polyfuse trips on a sustained overload', () => {
  const sim = makeSim({ blink: BLINK });
  sim.load(P([D('u1', 'uno'), D('m', 'mq2')], [['u1:5V', 'm:VCC'], ['u1:GND1', 'm:GND']], { u1: 'blink' }, { env: { m: { amps: 0.15 } } }));
  sim.start();
  run(sim, 0.5);
  assert.equal(sim.devices.get('u1').mcu.state, 'running');
  sim.setEnv('m', 'amps', 0.9);
  run(sim, 2.5);
  const u = sim.devices.get('u1');
  assert.ok(u.state.fuseTripped, 'fuse tripped');
  assert.ok(evs(sim, /USB fuse/).length === 1, 'one clear message');
  assert.ok(u.state.vcc < 0.5 && u.mcu.state === 'off', 'board is off');
  assert.ok(!sim.upload('u1').uploaded, 'no upload while the board is off USB');
});

test('brownout: a current spike resets the board, it boots again afterwards', () => {
  const sim = makeSim({ blink: BLINK });
  sim.load(P([D('u1', 'uno'), D('m', 'mq2')], [['u1:5V', 'm:VCC'], ['u1:GND1', 'm:GND']], { u1: 'blink' }));
  sim.start();
  run(sim, 0.3);
  const resets = [];
  sim.on('reset', r => resets.push(r));
  sim.setEnv('m', 'amps', 3);
  run(sim, 0.05);
  const u = sim.devices.get('u1');
  assert.notEqual(u.mcu.state, 'running', 'the MCU stopped');
  assert.equal(evs(sim, /brownout/).length, 1);
  sim.setEnv('m', 'amps', 0.1);
  run(sim, 0.3);
  assert.equal(u.mcu.state, 'running', 'boots again when the supply recovers');
  assert.ok(!u.state.fuseTripped, 'a short spike does not trip the fuse');
});

test('5 V into an ESP32 pin: a small overload kills the pin, a hard one the chip', () => {
  const prog = { *setup(hal) { hal.pinMode(13, 0); }, *loop(hal, rt) { yield* rt.sleep(1000); } };
  const mk = R => {
    const sim = makeSim({ prog });
    sim.load(P([D('e', 'esp32'), D('ps', 'bench_psu', { volts: 5 }), D('r', 'resistor', { R })], [['ps:+', 'r:1'], ['r:2', 'e:GPIO13'], ['ps:-', 'e:GND1']], { e: 'prog' }));
    sim.start(); run(sim, 0.6);
    return sim;
  };
  const a = mk(47);
  const e = a.devices.get('e');
  assert.ok(e.mcu.hal.pins[13].dead, 'GPIO13 burnt out');
  assert.ok(!e.status.damaged, 'the chip survives');
  assert.ok(evs(a, /GPIO13/).some(x => x.level === 'error' && /divider|level shifter/.test(x.fix)));
  const b = mk(0.1);
  assert.ok(b.devices.get('e').status.damaged, 'hard over-voltage destroys the ESP32');
  assert.equal(b.devices.get('e').mcu.state, 'dead');
  const c = mk(4700);
  assert.ok(!c.devices.get('e').mcu.hal.pins[13].dead && !c.devices.get('e').status.damaged, 'through 4.7 kΩ the clamp current is harmless');
});

// ---------- logic ----------
test('logic levels: thresholds with hysteresis, floating input reads noise and warns', () => {
  const reads = [];
  const prog = { *setup(hal) { hal.pinMode(2, 0); }, *loop(hal, rt) { reads.push(hal.digitalRead(2)); yield* rt.sleep(1000); } };
  const sim = makeSim({ prog });
  sim.load(P([D('u1', 'uno'), D('ps', 'bench_psu', { volts: 1.4 })], [['ps:+', 'u1:D2'], ['ps:-', 'u1:GND1']], { u1: 'prog' }));
  sim.start(); run(sim, 0.2);
  const u = sim.devices.get('u1');
  const lv = () => sim.logic.level(u, 'D2', sim.tUs);
  assert.equal(lv(), 0, '1.4 V is LOW on a 5 V AVR (VIL 1.5 V)');
  sim.setEnv('ps', 'volts', 3.1); run(sim, 0.02);
  assert.equal(lv(), 1, '3.1 V is HIGH (VIH 3.0 V)');
  sim.setEnv('ps', 'volts', 2.2); run(sim, 0.02);
  assert.equal(lv(), 1, 'between thresholds the input keeps its last level');
  sim.setEnv('ps', 'volts', 1.0); run(sim, 0.02);
  sim.setEnv('ps', 'volts', 2.2); run(sim, 0.02);
  assert.equal(lv(), 0, 'hysteresis from the other side');
  assert.equal(reads.at(-1), 0);
  // nothing on the pin: floating
  const sim2 = makeSim({ prog });
  reads.length = 0;
  sim2.load(P([D('u1', 'uno'), D('b', 'pushbutton')], [['u1:D2', 'b:A'], ['b:B', 'u1:GND1']], { u1: 'prog' }));
  sim2.start(); run(sim2, 1);
  assert.equal(sim2.logic.level(sim2.devices.get('u1'), 'D2', sim2.tUs), null, 'an open button leaves the pin floating');
  assert.ok(reads.includes(0) && reads.includes(1), 'a floating input reads random values');
  assert.equal(evs(sim2, /floating/).length, 1);
  assert.match(evs(sim2, /floating/)[0].fix, /INPUT_PULLUP/);
});

test('INPUT_PULLUP button and interrupts', () => {
  let count = 0;
  const reads = [];
  const loose = [];
  const prog = { *setup(hal) { hal.pinMode(2, 2); hal.pinMode(4, 2); hal.attachInterrupt(2, () => { count++; }, 2); }, *loop(hal, rt) { reads.push(hal.digitalRead(2)); loose.push(hal.digitalRead(4)); yield* rt.sleep(5000); } };
  const sim = makeSim({ prog });
  sim.load(P([D('u1', 'uno'), D('b', 'pushbutton')], [['u1:D2', 'b:A'], ['b:B', 'u1:GND1']], { u1: 'prog' }));
  sim.start(); run(sim, 0.2);
  assert.equal(reads.at(-1), 1);
  for (let i = 0; i < 3; i++) { sim.setEnv('b', 'pressed', true); run(sim, 0.05); sim.setEnv('b', 'pressed', false); run(sim, 0.05); }
  assert.equal(count, 3, 'one FALLING interrupt per press');
  sim.setEnv('b', 'pressed', true); run(sim, 0.05);
  assert.equal(reads.at(-1), 0);
  assert.ok(loose.every(x => x === 1), 'an unwired pin with INPUT_PULLUP reads HIGH');
  assert.deepEqual(evs(sim, /floating/), []);
});

test('no common ground: the module sees no level until GND is wired', () => {
  const prog = { *setup(hal) { hal.pinMode(7, 1); hal.digitalWrite(7, 1); }, *loop(hal, rt) { yield* rt.sleep(1000); } };
  const sim = makeSim({ prog });
  const base = [D('u1', 'uno'), D('us', 'hcsr04'), D('bat', 'battery_aa4')];
  sim.load(P(base, [['u1:D7', 'us:TRIG'], ['bat:+', 'us:VCC'], ['bat:-', 'us:GND']], { u1: 'prog' }));
  sim.start(); run(sim, 0.3);
  const us = sim.devices.get('us');
  assert.equal(sim.ctx.level(us, 'TRIG'), null, 'separate grounds: no valid level');
  assert.ok(sim.checks().some(c => c.level === 'error' && /GND is not connected/.test(c.msg)));
  sim.update(P(base, [['u1:D7', 'us:TRIG'], ['bat:+', 'us:VCC'], ['bat:-', 'us:GND'], ['bat:-', 'u1:GND1']], { u1: 'prog' }));
  run(sim, 0.05);
  assert.equal(sim.ctx.level(us, 'TRIG'), 1, 'with a common ground the HIGH arrives');
  assert.ok(us.state.edges.some(([p, l]) => p === 'TRIG' && l === 1), 'onLogic was told');
  assert.equal(sim.devices.get('u1').mcu.state, 'running', 'update() kept the program running');
});

// ---------- HAL ----------
test('I2C: routing by address, NACK, swapped wires and time cost', () => {
  const out = {};
  const prog = {
    *setup(hal, rt) {
      out.before = hal.i2c.write(0x3c, [0]);
      hal.i2c.begin();
      const t0 = rt.now;
      out.ok = hal.i2c.write(0x3c, [0x00, 0xae, 0xaf]);
      out.cost = rt.now - t0;
      out.nack = hal.i2c.write(0x50, [1]);
      out.read = hal.i2c.read(0x3c, 2);
      out.readNack = hal.i2c.read(0x51, 2);
      hal.i2c.setClock(400000);
      const t1 = rt.now; hal.i2c.write(0x3c, [0x40, 1, 2]); out.fast = rt.now - t1;
    },
  };
  const sim = makeSim({ prog });
  const devs = [D('u1', 'uno'), D('o', 'oled_ssd1306')];
  sim.load(P(devs, [['u1:A4', 'o:SDA'], ['u1:A5', 'o:SCL'], ['u1:5V', 'o:VCC'], ['u1:GND1', 'o:GND']], { u1: 'prog' }));
  sim.start(); run(sim, 0.2);
  assert.equal(out.before, 4, 'bus not begun');
  assert.equal(out.ok, 0); assert.equal(out.nack, 2);
  near(out.cost, 4 * 9 / 100000 * 1e6, 1, '(bytes + 1) × 9 bits at 100 kHz');
  near(out.fast, 4 * 9 / 400000 * 1e6, 1, '400 kHz');
  assert.deepEqual(out.read, [0xa0, 0xa1]); assert.deepEqual(out.readNack, []);
  assert.deepEqual(sim.devices.get('o').state.rx.slice(0, 3), [0x00, 0xae, 0xaf]);
  const sim2 = makeSim({ prog });
  sim2.load(P(devs, [['u1:A4', 'o:SCL'], ['u1:A5', 'o:SDA'], ['u1:5V', 'o:VCC'], ['u1:GND1', 'o:GND']], { u1: 'prog' }));
  sim2.start(); run(sim2, 0.2);
  assert.equal(out.ok, 2, 'swapped SDA/SCL: no device answers');
  assert.ok(sim2.checks().some(c => /swapped/.test(c.msg)));
  const sim3 = makeSim({ prog });
  sim3.load(P(devs, [['u1:A4', 'o:SDA'], ['u1:A5', 'o:SCL'], ['u1:GND1', 'o:GND']], { u1: 'prog' }));
  sim3.start(); run(sim3, 0.2);
  assert.equal(out.ok, 2, 'an unpowered display does not answer');
});

test('pulseIn asks the device model and advances time', () => {
  const out = {};
  const prog = { *setup(hal, rt) { hal.pinMode(7, 1); hal.digitalWrite(7, 1); hal.digitalWrite(7, 0); const t0 = rt.now; out.us = hal.pulseIn(8, 1, 30000); out.dt = rt.now - t0; out.none = hal.pulseIn(9, 1, 20000); } };
  const sim = makeSim({ prog });
  sim.load(P([D('u1', 'uno'), D('us', 'hcsr04')], [['u1:D7', 'us:TRIG'], ['u1:D8', 'us:ECHO'], ['u1:5V', 'us:VCC'], ['u1:GND1', 'us:GND']], { u1: 'prog' }));
  sim.start(); run(sim, 0.3);
  assert.equal(out.us, 580);
  near(out.dt, 580 + 450, 2, 'waited for the echo to start and end');
  assert.equal(out.none, 0, 'timeout on a pin with nothing');
});

test('HAL pin validation warnings', () => {
  const p1 = { *setup(hal) { hal.pinMode(34, 1); hal.digitalWrite(34, 1); hal.analogWrite(25, 128); } };
  const s1 = makeSim({ p1 });
  s1.load(P([D('e', 'esp32')], [], { e: 'p1' })); s1.start(); run(s1, 0.5);
  assert.equal(evs(s1, /input only/).length, 1);
  const p2 = { *setup(hal) { hal.pinMode(4, 1); hal.analogWrite(4, 100); hal.uart(0).begin(9600); hal.pinMode(1, 1); hal.digitalWrite(1, 0); } };
  const s2 = makeSim({ p2 });
  s2.load(P([D('u1', 'uno'), D('l', 'led'), D('r', 'resistor', { R: 330 })], [['u1:D1', 'r:1'], ['r:2', 'l:A'], ['l:K', 'u1:GND1']], { u1: 'p2' })); s2.start(); run(s2, 0.3);
  assert.equal(evs(s2, /can't do PWM/).length, 1);
  assert.equal(evs(s2, /USB serial line/).length, 1);
  const p3 = { *setup(hal) { hal.servo(9, 1500); hal.analogWrite(10, 100); } };
  const s3 = makeSim({ p3 });
  s3.load(P([D('u1', 'uno')], [], { u1: 'p3' })); s3.start(); run(s3, 0.2);
  assert.equal(evs(s3, /Servo library/).length, 1, 'Servo breaks analogWrite on 9/10 on AVR');
});

test('serial monitor, typed input, baud, module UART and the phone', () => {
  const got = [];
  const prog = {
    *setup(hal) { const s = hal.uart(0); s.begin(115200); for (const c of 'hello\n') s.write(c.charCodeAt(0)); hal.uart({ rx: 10, tx: 11 }).begin(9600); },
    *loop(hal, rt) {
      const s = hal.uart(0);
      while (s.available()) got.push(s.read());
      const bt = hal.uart({ rx: 10, tx: 11 });
      while (bt.available()) { const b = bt.read(); bt.write(b + 1); }
      yield* rt.sleep(2000);
    },
  };
  const sim = makeSim({ prog });
  sim.load(P([D('u1', 'uno'), D('bt', 'hc05')], [['u1:D10', 'bt:TXD'], ['u1:D11', 'bt:RXD'], ['u1:5V', 'bt:VCC'], ['u1:GND1', 'bt:GND']], { u1: 'prog' }));
  sim.start(); run(sim, 0.3);
  const mon = sim.serial('u1');
  assert.equal(mon.text, 'hello\n'); assert.equal(mon.baud, 115200); assert.deepEqual(mon.lines, ['hello', '']);
  assert.ok(mon.write('ok'));
  run(sim, 0.05);
  assert.deepEqual(got, [111, 107], 'typed text arrives in Serial');
  // raw bytes (the IDE's hex / binary send) reach the board unchanged; text is UTF-8
  got.length = 0;
  assert.ok(mon.write(new Uint8Array([0xff, 0x00, 0xc3, 0x28])));
  assert.ok(mon.write([200, 1]));
  assert.ok(mon.write('é'));
  run(sim, 0.05);
  assert.deepEqual(got, [255, 0, 195, 40, 200, 1, 0xc3, 0xa9], 'bytes as they are, then "é" as UTF-8');
  sim.phone.write('A');
  run(sim, 0.05);
  assert.equal(sim.phone.text, 'B', 'phone → HC-05 → board → HC-05 → phone');
  mon.open();
  assert.notEqual(sim.devices.get('u1').mcu.state, 'running', 'opening the monitor resets an AVR board');
});

test('ESP32 prints its ROM boot log; a strapping pin pulled the wrong way at reset blocks the program', () => {
  const prog = { *setup(hal) { const s = hal.uart(0); s.begin(115200); s.write(33); } };
  const sim = makeSim({ prog });
  sim.load(P([D('e', 'esp32')], [], { e: 'prog' })); sim.start(); run(sim, 0.5);
  assert.match(sim.serial('e').text, /rst:0x1 \(POWERON_RESET\)[\s\S]*entry 0x[0-9a-f]+\r\n!$/);
  const s2 = makeSim({ prog });
  s2.load(P([D('e', 'esp32'), D('b', 'pushbutton')], [['e:GPIO12', 'b:A'], ['b:B', 'e:3V3']], { e: 'prog' }, { env: { b: { pressed: true } } }));
  s2.start(); run(s2, 0.5);
  assert.equal(s2.devices.get('e').mcu.state, 'download');
  assert.equal(evs(s2, /GPIO12 was HIGH/).length, 1);
});

test('PCA9685 channel drives a servo signal through ctx.drive', () => {
  const prog = { *setup(hal) { hal.i2c.begin(); hal.i2c.write(0x40, [0x06, 0, 0, 0x33, 1]); } };
  const sim = makeSim({ prog });
  sim.load(P([D('e', 'esp32'), D('pca', 'pca9685'), D('s', 'servo_sg90'), D('psu', 'bench_psu', { volts: 5 })],
    [['e:GPIO21', 'pca:SDA'], ['e:GPIO22', 'pca:SCL'], ['e:3V3', 'pca:VCC'], ['e:GND1', 'pca:GND'], ['pca:PWM0', 's:SIG'], ['psu:+', 's:VCC'], ['psu:-', 's:GND'], ['psu:-', 'pca:GND']], { e: 'prog' }));
  sim.start(); run(sim, 0.6);
  assert.equal(sim.devices.get('s').drive.pulseUs, 1500);
});

// ---------- compile / upload ----------
test('compile and upload: flash limits, no USB, programs run only after upload', () => {
  const big = { usage: { flashBytes: 40000, ramBytes: 100 }, *setup() {} };
  const sim = makeSim({ blink: BLINK, big });
  sim.load(P([D('u1', 'uno')], [], { u1: 'big' }));
  const r = sim.compile()['u1'];
  assert.ok(!r.ok); assert.match(r.errors[0].msg, /Sketch too big/);
  const s2 = makeSim({ blink: BLINK });
  s2.load(P([D('u1', 'uno', { usb: false })], [], { u1: 'blink' }));
  const up = s2.upload('u1');
  assert.ok(!up.uploaded); assert.match(up.uploadError, /no upload port/);
  const s3 = makeSim({ blink: BLINK, other: { *setup(hal) { hal.pinMode(12, 1); } } });
  s3.load(blinkProject());
  s3.start(); run(s3, 0.2);
  s3.update({ ...blinkProject(), code: { u1: 'other' } });
  run(s3, 0.2);
  assert.equal(s3.devices.get('u1').mcu.hal.pins[13].mode, 'output', 'editing the code changes nothing until upload');
  const res = s3.upload('u1');
  assert.ok(res.uploaded);
  run(s3, 0.2);
  assert.equal(s3.devices.get('u1').mcu.hal.pins[12].mode, 'output');
  assert.ok(!s3.devices.get('u1').mcu.hal.pins[13] || s3.devices.get('u1').mcu.hal.pins[13].mode === 'input');
});

// ---------- checks ----------
const goodUno = () => P([D('u1', 'uno'), D('r1', 'resistor', { R: 220 }), D('l1', 'led'), D('s1', 'servo_sg90'), D('bat', 'battery_aa4')],
  [['u1:D13', 'r1:1'], ['r1:2', 'l1:A'], ['l1:K', 'u1:GND2'], ['u1:D9', 's1:SIG'], ['bat:+', 's1:VCC'], ['bat:-', 's1:GND'], ['bat:-', 'u1:GND1']], { u1: 'blink' });
const CHECKS = [
  ['board not powered', P([D('u1', 'uno', { usb: false })]), /has no power/],
  ['module without power', P([D('u1', 'uno'), D('o', 'oled_ssd1306')], [['u1:A4', 'o:SDA'], ['u1:A5', 'o:SCL'], ['u1:GND1', 'o:GND']]), /has no power/],
  ['module without ground', P([D('u1', 'uno'), D('o', 'oled_ssd1306')], [['u1:A4', 'o:SDA'], ['u1:A5', 'o:SCL'], ['u1:5V', 'o:VCC']]), /has no ground/],
  ['no common ground', P([D('u1', 'uno'), D('s1', 'servo_sg90'), D('bat', 'battery_aa4')], [['u1:D9', 's1:SIG'], ['bat:+', 's1:VCC'], ['bat:-', 's1:GND']]), /GND is not connected to the/],
  ['5 V echo into a 3.3 V board', P([D('e', 'esp32'), D('us', 'hcsr04')], [['e:VIN', 'us:VCC'], ['e:GND1', 'us:GND'], ['e:GPIO18', 'us:ECHO'], ['e:GPIO5', 'us:TRIG']]), /outputs .* 3\.3 V board/],
  ['servos on the board 5 V pin', P([D('u1', 'uno'), D('s1', 'servo_mg996r'), D('s2', 'servo_mg996r')], [['u1:5V', 's1:VCC'], ['u1:GND1', 's1:GND'], ['u1:5V', 's2:VCC'], ['u1:GND2', 's2:GND'], ['u1:D9', 's1:SIG'], ['u1:D10', 's2:SIG']]), /take their power through/],
  ['motor straight on a pin', P([D('u1', 'uno'), D('m', 'motor_tt')], [['u1:D3', 'm:M+'], ['u1:GND1', 'm:M-']]), /wired straight to/],
  ['LED without a resistor', P([D('u1', 'uno'), D('l1', 'led')], [['u1:D13', 'l1:A'], ['l1:K', 'u1:GND1']]), /no current-limiting resistor/],
  ['same I2C address twice', P([D('u1', 'uno'), D('m1', 'mpu6050'), D('m2', 'mpu6050')], [['u1:A4', 'm1:SDA'], ['u1:A5', 'm1:SCL'], ['u1:A4', 'm2:SDA'], ['u1:A5', 'm2:SCL'], ['u1:5V', 'm1:VCC'], ['u1:5V', 'm2:VCC'], ['u1:GND1', 'm1:GND'], ['u1:GND1', 'm2:GND']]), /both answer at I2C address 0x68/],
  ['I2C swapped', P([D('u1', 'uno'), D('o', 'oled_ssd1306')], [['u1:A5', 'o:SDA'], ['u1:A4', 'o:SCL'], ['u1:5V', 'o:VCC'], ['u1:GND1', 'o:GND']]), /swapped/],
  ['I2C on non-I2C pins (AVR)', P([D('u1', 'uno'), D('o', 'oled_ssd1306')], [['u1:D2', 'o:SDA'], ['u1:D3', 'o:SCL'], ['u1:5V', 'o:VCC'], ['u1:GND1', 'o:GND']]), /I2C only works on/],
  ['ESP32 strapping pin', P([D('e', 'esp32'), D('b', 'pushbutton')], [['e:GPIO12', 'b:A'], ['b:B', 'e:3V3']]), /GPIO12 is a boot pin/],
  ['input-only pin as output', P([D('e', 'esp32'), D('s', 'servo_sg90'), D('p', 'psu_5v')], [['e:GPIO34', 's:SIG'], ['p:V+', 's:VCC'], ['p:V-', 's:GND'], ['p:V-', 'e:GND1']], { e: 'Servo s;\nvoid setup(){ s.attach(34); }' }), /input only/],
  ['ADC2 with Wi-Fi', P([D('e', 'esp32'), D('pt', 'pot')], [['e:GPIO4', 'pt:W'], ['e:3V3', 'pt:1'], ['e:GND1', 'pt:2']], { e: '#include <WiFi.h>\nvoid setup(){ WiFi.begin("a","b"); }\nvoid loop(){ analogRead(4); }' }), /ADC2/],
  ['pins 0/1 with Serial', P([D('u1', 'uno'), D('bt', 'hc05')], [['u1:D0', 'bt:TXD'], ['u1:D1', 'bt:RXD'], ['u1:5V', 'bt:VCC'], ['u1:GND1', 'bt:GND']], { u1: 'void setup(){ Serial.begin(9600); }' }), /USB serial line/],
  ['PWM on a non-PWM pin', P([D('u1', 'uno')], [], { u1: '#define LED 4\nvoid loop(){ analogWrite(LED, 100); }' }), /can't do PWM/],
  ['battery voltage too high', P([D('u1', 'uno'), D('s1', 'servo_sg90'), D('bat', 'lipo_3s')], [['bat:+', 's1:VCC'], ['bat:-', 's1:GND'], ['bat:-', 'u1:GND1'], ['u1:D9', 's1:SIG']]), /will destroy it/],
  ['regulator dropout', P([D('u1', 'uno', { usb: false }), D('bk', 'lm2596', { vout: 5 }), D('c', 'bench_psu', { volts: 3 })], [['c:+', 'bk:IN+'], ['c:-', 'bk:IN-'], ['bk:OUT+', 'u1:5V'], ['bk:OUT-', 'u1:GND1']]), /needs at least/],
  ['supply over budget', P([D('u1', 'uno'), D('p', 'bench_psu', { volts: 6, amps: 1 }), ...[1, 2, 3, 4].map(i => D('s' + i, 'servo_mg996r'))],
    [['p:-', 'u1:GND1'], ...[1, 2, 3, 4].flatMap(i => [['p:+', `s${i}:VCC`], ['p:-', `s${i}:GND`], [`u1:D${i + 2}`, `s${i}:SIG`]])]), /draw up to|overloaded/],
  ['DS18B20 without pull-up', P([D('u1', 'uno'), D('t', 'ds18b20')], [['u1:D2', 't:DQ'], ['u1:5V', 't:VDD'], ['u1:GND1', 't:GND']]), /no pull-up/],
  ['button without pull-up', P([D('u1', 'uno'), D('b', 'pushbutton')], [['u1:D2', 'b:A'], ['b:B', 'u1:GND1']], { u1: 'void setup(){ pinMode(2, INPUT); }' }), /floats/],
];

test('every design check triggers on a minimal bad project', () => {
  for (const [name, proj, re] of CHECKS) {
    const sim = makeSim({}, {});
    sim.load(proj);
    const cs = sim.checks();
    assert.ok(cs.some(c => re.test(c.msg)), `${name}: expected a check matching ${re}, got:\n${cs.map(c => c.msg).join('\n')}`);
    for (const c of cs) { assert.ok(c.msg && typeof c.fix === 'string' && ['error', 'warn', 'info'].includes(c.level), `${name}: well-formed`); }
  }
});

test('design checks stay quiet on good projects', () => {
  const goods = [
    goodUno(),
    P([D('u1', 'uno'), D('b', 'pushbutton')], [['u1:D2', 'b:A'], ['b:B', 'u1:GND1']], { u1: 'const int BTN = 2;\nvoid setup(){ pinMode(BTN, INPUT_PULLUP); }' }),
    P([D('e', 'esp32'), D('o', 'oled_ssd1306'), D('m', 'mpu6050')], [['e:GPIO21', 'o:SDA'], ['e:GPIO22', 'o:SCL'], ['e:3V3', 'o:VCC'], ['e:GND1', 'o:GND'], ['e:GPIO21', 'm:SDA'], ['e:GPIO22', 'm:SCL'], ['e:3V3', 'm:VCC'], ['e:GND2', 'm:GND']], { e: 'void setup(){ Wire.begin(); }' }),
    P([D('u1', 'uno'), D('t', 'ds18b20'), D('r', 'resistor', { R: 4700 })], [['u1:D2', 't:DQ'], ['u1:5V', 't:VDD'], ['u1:GND1', 't:GND'], ['r:1', 't:DQ'], ['r:2', 'u1:5V']]),
    P([D('e', 'esp32'), D('p', 'psu_5v'), D('pca', 'pca9685'), ...[0, 1, 2].map(i => D('s' + i, 'servo_mg996r'))],
      [['e:GPIO21', 'pca:SDA'], ['e:GPIO22', 'pca:SCL'], ['e:3V3', 'pca:VCC'], ['e:GND1', 'pca:GND'], ['p:V+', 'pca:V+'], ['p:V-', 'pca:GND'], ...[0, 1, 2].flatMap(i => [[`pca:PWM${i}`, `s${i}:SIG`], [`pca:V+${i}`, `s${i}:VCC`], [`pca:GND${i}`, `s${i}:GND`]])]),
  ];
  for (const proj of goods) {
    const sim = makeSim({}, {});
    sim.load(proj);
    const bad = sim.checks().filter(c => c.level !== 'info');
    assert.deepEqual(bad, [], `no warnings expected for ${proj.devices.map(d => d.type).join(' + ')}`);
  }
});

test('torque check from the physics report', () => {
  const fakePhys = () => ({ reset() {}, step() {}, report: () => ({ joints: [{ dev: 'arm/SHOULDER', joint: 'shoulder', needKgCm: 12.1, haveKgCm: 9.4, ok: false, note: 'payload too heavy' }], notes: [] }) });
  const sim = makeSim({}, {}, { createPhysics: fakePhys });
  sim.load(P([D('u1', 'uno'), D('arm', 'arm_4dof')]));
  // the joint's note says what is needed and what there is: it is the message (round 2: it used to be glued after
  // a "needs … but gives only …" sentence, which contradicted speed notes and ended in "..")
  const c = sim.checks().find(x => /shoulder/.test(x.msg));
  assert.ok(c.msg.endsWith(' (shoulder): payload too heavy.') && !/needs 12\.1/.test(c.msg), c.msg);
  assert.match(c.fix, /stronger servo/);
  const rep = sim.report();
  assert.equal(rep.torque[0].needNm, 1.187); assert.equal(rep.torque[0].ok, false);
  // no note: the numbers; one period
  const bare = () => ({ reset() {}, step() {}, report: () => ({ joints: [{ dev: 'arm/SHOULDER', joint: 'shoulder', needKgCm: 12.1, haveKgCm: 9.4, ok: false }], notes: [] }) });
  const s2 = makeSim({}, {}, { createPhysics: bare });
  s2.load(P([D('u1', 'uno'), D('arm', 'arm_4dof')]));
  assert.ok(s2.checks().find(x => /shoulder/.test(x.msg)).msg.endsWith(' (shoulder) needs 12.1 kg·cm but its servo gives only 9.4 kg·cm.'));
});

test('torque check: a wheels row that is too slow (torque fine) reads the note and asks for faster motors', () => {
  const note = 'To catch a 10° lean the wheels must reach about 0.43 m/s, but N20 (100 rpm) motors top out at 0.22 m/s at 6 V → use the 300 rpm N20 (1:100) or the TT motors.';
  const fakePhys = () => ({ reset() {}, step() {}, report: () => ({ joints: [{ dev: 'bb', joint: 'wheels', servo: 'motor_n20', needKgCm: 0.7, haveKgCm: 3.6, needMs: 0.43, haveMs: 0.22, ok: false, note }], notes: [] }) });
  const sim = makeSim({}, {}, { createPhysics: fakePhys });
  sim.load(P([D('u1', 'esp32'), D('bb', 'balance_bot')]));
  const c = sim.checks().find(x => /wheels/.test(x.msg));
  assert.ok(c, 'flagged');
  assert.ok(c.msg.endsWith(`(wheels): ${note}`), c.msg);
  assert.ok(!/needs 0\.7 kg·cm but/.test(c.msg) && !/\.\.$/.test(c.msg), c.msg);
  assert.equal(c.fix, 'Use faster motors (see the note).');
});

test('sketch scan resolves pin constants and arrays', () => {
  const f = sketchFacts('#define LED 13\nconst int pins[] = {3, 5, 6};\nint knob = A0; // comment pinMode(7, OUTPUT)\nvoid setup(){ pinMode(LED, OUTPUT); for(int i=0;i<3;i++) pinMode(pins[i], OUTPUT); analogRead(knob); Serial.begin(9600); }', BOARDS.uno);
  assert.deepEqual([...f.outputs].sort((a, b) => a - b), [3, 5, 6, 13]);
  assert.ok(f.analogReads.has(14) && f.serial && !f.outputs.has(7));
});

// ---------- report ----------
test('pin names (shared/names.js): a bare pin number gets "pin", the part and the pin are joined with " · "', () => {
  assert.equal(pinName('1 (end)'), 'pin 1 (end)');
  assert.equal(pinName('2'), 'pin 2');
  assert.equal(pinName(3), 'pin 3');
  for (const l of ['Wiper', 'D9', '5V', 'GND', 'Anode (+, long)', 'OUT+', 'A0']) assert.equal(pinName(l), l);
  assert.equal(pinRef('Potentiometer 2', '3 (end)'), 'Potentiometer 2 · pin 3 (end)');
  assert.equal(pinRef('Arduino Uno R3', 'D9'), 'Arduino Uno R3 · D9');
});

test('report: power budget numbers, battery life, BOM and wiring', () => {
  const sim = makeSim({}, {});
  sim.load(P([D('u1', 'uno'), D('s1', 'servo_sg90'), D('s2', 'servo_sg90'), D('bat', 'battery_aa4'), D('s3', 'servo_sg90'), D('s4', 'servo_sg90')],
    [['u1:5V', 's1:VCC'], ['u1:GND1', 's1:GND'], ['u1:5V', 's2:VCC'], ['u1:GND1', 's2:GND'], ['bat:+', 's3:VCC'], ['bat:+', 's4:VCC'], ['bat:-', 's3:GND'], ['bat:-', 's4:GND'], ['bat:-', 'u1:GND2']]));
  const rep = sim.report();
  const usb = rep.power.find(p => p.kind === 'usb');
  assert.equal(usb.v, 5); assert.equal(usb.ratingA, 0.5);
  near(usb.typA, 0.05 + 2 * 0.13, 1e-6, 'board + 2 × SG90 moving');
  near(usb.worstA, 0.06 + 2 * 0.65, 1e-6, 'board + 2 × SG90 stalled');
  assert.equal(usb.ok, false); assert.equal(usb.status, 'peaks too high');
  const bat = rep.power.find(p => p.type === 'battery_aa4');
  near(bat.typA, 0.26, 1e-6); near(bat.batteryLifeH, 2000 * 0.8 / 260, 0.01, 'battery life');
  assert.equal(bat.ok, true);
  assert.deepEqual(rep.bom.find(b => b.type === 'servo_sg90').qty, 4);
  assert.equal(rep.bom.find(b => b.type === 'wire').qty, 9);
  assert.equal(rep.wiring.length, 9); assert.match(rep.wiring[0].from, /5V/);
  assert.ok(rep.pins[0].rows.some(r => r.id === '5V'));
  assert.ok(rep.warnings.some(w => /take their power through/.test(w.msg)));
});

test('report: an ESP32 with Wi-Fi in its sketch budgets the radio peaks', () => {
  const usbRow = code => { const sim = makeSim({}, {}); sim.load(P([D('e', 'esp32')], [], { e: code })); return sim.report().power.find(p => p.kind === 'usb'); };
  const quiet = usbRow('void setup() {}\nvoid loop() {}'), radio = usbRow('#include <WiFi.h>\nvoid setup() { WiFi.begin("lab", "secret"); }\nvoid loop() {}');
  near(quiet.worstA, 0.08 + 0.005, 1e-6, 'board + the AMS1117 quiescent current');
  near(radio.worstA - quiet.worstA, BOARDS.esp32.radioA.peak, 1e-6); near(radio.typA - quiet.typA, BOARDS.esp32.radioA.avg, 1e-6);
});

test('measure, nets and events API', () => {
  const sim = makeSim({ blink: BLINK });
  sim.load(blinkProject());
  sim.start(); run(sim, 0.3);
  near(sim.measure({ dev: 'u1', pin: '5V' }).v, 5, 0.05, 'multimeter on 5V against GND');
  near(sim.measure({ dev: 'r1', pin: '1' }, { dev: 'r1', pin: '2' }).v, 220 * 0.0127, 0.1, 'voltage across the resistor');
  const net = sim.nets.find(n => n.pins.some(p => p.dev === 'u1' && p.pin === 'D13'));
  assert.equal(net.logic, 1); assert.ok(net.v > 4);
  let got = 0;
  const off = sim.on('event', () => { got++; });
  sim.event('warn', null, 'x'); sim.event('warn', null, 'x');
  off(); sim.event('warn', null, 'y');
  assert.equal(got, 2); assert.equal(sim.events.find(e => e.msg === 'x').count, 2, 'repeats are counted, not duplicated');
  sim.speed = 5; assert.equal(sim.speed, 2);
  const t = sim.time; sim.stop(); sim.step(0.05); assert.equal(sim.time, t, 'stopped: time stands still');
});

// ---------- performance ----------
const SWEEP4 = { *setup(hal) { for (let i = 0; i < 4; i++) hal.servo(3 + i * 2, 1500); }, *loop(hal, rt) { for (let i = 0; i < 4; i++) { const v = hal.analogRead(14 + i); hal.servo(3 + i * 2, 544 + Math.round(v / 1023 * 1856)); } yield* rt.sleep(15000); } };
function perfProject() {
  const devs = [D('u1', 'uno'), D('psu', 'bench_psu', { volts: 6, amps: 5 })], wires = [['psu:-', 'u1:GND1']];
  for (let i = 0; i < 4; i++) {
    devs.push(D('s' + i, 'servo_sg90'), D('p' + i, 'pot'));
    wires.push([`u1:D${3 + i * 2}`, `s${i}:SIG`], ['psu:+', `s${i}:VCC`], ['psu:-', `s${i}:GND`], [`u1:A${i}`, `p${i}:W`], ['u1:5V', `p${i}:1`], ['u1:GND2', `p${i}:2`]);
  }
  return P(devs, wires, { u1: 'sweep' }, { env: { p0: { pos: 0.2 }, p1: { pos: 0.4 }, p2: { pos: 0.6 }, p3: { pos: 0.8 } } });
}
test('performance: Uno + 4 servos + 4 pots simulates 1 s well under 250 ms', () => {
  const sim = makeSim({ sweep: SWEEP4 });
  sim.load(perfProject());
  sim.start(); run(sim, 0.2);
  const t0 = process.cpuUsage();
  run(sim, 1);
  const ms = (process.cpuUsage(t0).user + process.cpuUsage(t0).system) / 1000;
  console.log(`  perf: Uno + 4 servos + 4 pots, 1 s simulated in ${ms.toFixed(1)} ms CPU (fake models)`);
  assert.ok(ms < 250, `${ms} ms`);
  near(sim.devices.get('s1').drive.pulseUs, 544 + Math.round((1 - 0.4) * 1856), 12, 'servo follows its pot (wiper at 60 % of 5 V)');
});

// ---------- integration with the real compiler, device models, libraries and physics ----------
// These run once the other areas' modules exist; until then they are reported as skipped.
const here = p => fileURLToPath(new URL(p, import.meta.url));
const HAVE = {
  lang: existsSync(here('../src/robotics/lang/index.js')),
  devices: existsSync(here('../src/robotics/sim/devices/index.js')),
  phys: existsSync(here('../src/robotics/phys/index.js')),
  libs: existsSync(here('../src/robotics/libs/index.js')),
};
const missing = keys => keys.filter(k => !HAVE[k]).map(k => `${k}/index.js`);
const skipUnless = keys => (missing(keys).length ? `needs ${missing(keys).join(', ')} (not there yet)` : false);
async function realSim(withLibs) {
  if (withLibs) return (await import('../src/robotics/sim/index.js')).createRoboticsSim();
  const [{ DEVICES }, lang, { createPhysics }] = await Promise.all([import('../src/robotics/sim/devices/index.js'), import('../src/robotics/lang/index.js'), import('../src/robotics/phys/index.js')]);
  return new RoboticsSim({ devices: DEVICES, lang: { compile: lang.compile, createRuntime: lang.createRuntime }, libs: {}, createPhysics });
}
const cpuMs = fn => { const t0 = process.cpuUsage(); fn(); const u = process.cpuUsage(t0); return (u.user + u.system) / 1000; };

test('integration: Uno + 220 Ω + LED on D13 blinks once a second', { skip: skipUnless(['lang', 'devices', 'phys']) }, async () => {
  const sim = await realSim(HAVE.libs);
  sim.load(P([D('u1', 'uno'), D('r1', 'resistor', { R: 220 }), D('l1', 'led', { color: 'red' })], [['u1:D13', 'r1:1'], ['r1:2', 'l1:A'], ['l1:K', 'u1:GND2']],
    { u1: 'void setup() {\n  pinMode(13, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(13, HIGH);\n  delay(1000);\n  digitalWrite(13, LOW);\n  delay(1000);\n}\n' }));
  assert.ok(sim.compile().u1.ok);
  sim.start();
  const on = [];
  for (let i = 0; i < 40; i++) { run(sim, 0.1); on.push(sim.devices.get('l1').state.i > 0.005); }
  near(sim.devices.get('l1').state.i || 0, 0, 0.0001);
  const flips = on.filter((x, i) => i && x !== on[i - 1]).length;
  assert.equal(flips, 3, `on/off every second over 4 s: ${on.map(Number).join('')}`);
  assert.ok(on.slice(1, 9).every(Boolean) && on.slice(11, 19).every(x => !x));
  assert.deepEqual(sim.events.filter(e => e.level !== 'info'), []);
});

test('integration: Uno + SG90 on D9 follows a Servo sweep', { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  const sim = await realSim(true);
  sim.load(P([D('u1', 'uno'), D('s1', 'servo_sg90')], [['u1:D9', 's1:SIG'], ['u1:5V', 's1:VCC'], ['u1:GND1', 's1:GND']],
    { u1: '#include <Servo.h>\nServo s;\nvoid setup() { s.attach(9); }\nvoid loop() {\n  for (int a = 0; a <= 180; a += 10) { s.write(a); delay(100); }\n}\n' }));
  assert.ok(sim.compile().u1.ok);
  sim.start();
  const seen = [];
  for (let i = 0; i < 9; i++) { run(sim, 0.2); seen.push(sim.devices.get('s1').phys.angle); }
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] > seen[i - 1] + 10, `angle keeps rising during the sweep: ${seen.map(Math.round)}`);
  const s = sim.devices.get('s1');
  assert.ok(Math.abs(s.phys.angle - s.phys.target) < 6, `angle ${s.phys.angle} follows target ${s.phys.target}`);
  near(s.drive.pulseUs, 544 + (s.phys.target / 180) * 1856, 15, 'pulse width matches the commanded angle');
});

test('integration: ESP32 + SSD1306 over I2C shows pixels', { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  const sim = await realSim(true);
  sim.load(P([D('e', 'esp32'), D('o', 'oled_ssd1306')], [['e:GPIO21', 'o:SDA'], ['e:GPIO22', 'o:SCL'], ['e:3V3', 'o:VCC'], ['e:GND1', 'o:GND']], {
    e: '#include <Wire.h>\n#include <Adafruit_GFX.h>\n#include <Adafruit_SSD1306.h>\nAdafruit_SSD1306 display(128, 64, &Wire, -1);\n' +
       'void setup() {\n  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) for (;;);\n  display.clearDisplay();\n  display.setTextSize(2);\n  display.setTextColor(SSD1306_WHITE);\n' +
       '  display.setCursor(0, 0);\n  display.println("Hello");\n  display.display();\n}\nvoid loop() {}\n',
  }));
  assert.ok(sim.compile().e.ok);
  sim.start(); run(sim, 1);
  const o = sim.devices.get('o');
  const lit = o.display.data.reduce((a, b) => a + b, 0);
  assert.ok(o.display.on && lit > 100, `display on with text (${lit} pixels lit)`);
  assert.match(sim.serial('e').text, /POWERON_RESET/);
});

test('performance (real models): Uno + 4 servos + 4 pots and ESP32 + PCA9685 + 6 servos + OLED', { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  const uno = await realSim(true);
  const devs = [D('u1', 'uno'), D('p', 'psu_5v')], wires = [['p:V-', 'u1:GND1']];
  for (let i = 0; i < 4; i++) {
    devs.push(D('s' + i, 'servo_sg90'), D('k' + i, 'pot'));
    wires.push([`u1:D${[3, 5, 6, 9][i]}`, `s${i}:SIG`], ['p:V+', `s${i}:VCC`], ['p:V-', `s${i}:GND`], [`u1:A${i}`, `k${i}:W`], ['u1:5V', `k${i}:1`], ['u1:GND2', `k${i}:2`]);
  }
  uno.load(P(devs, wires, { u1: '#include <Servo.h>\nServo s[4];\nconst int pins[] = {3, 5, 6, 9};\nvoid setup() { for (int i = 0; i < 4; i++) s[i].attach(pins[i]); }\n' +
    'void loop() {\n  for (int i = 0; i < 4; i++) s[i].write(map(analogRead(A0 + i), 0, 1023, 0, 180));\n  delay(15);\n}\n' }));
  uno.start(); run(uno, 0.3);
  const a = cpuMs(() => run(uno, 1));
  const esp = await realSim(true);
  const d2 = [D('e', 'esp32'), D('p', 'psu_5v'), D('pca', 'pca9685'), D('o', 'oled_ssd1306')];
  const w2 = [['e:GPIO21', 'pca:SDA'], ['e:GPIO22', 'pca:SCL'], ['e:3V3', 'pca:VCC'], ['e:GND1', 'pca:GND'], ['p:V+', 'pca:V+'], ['p:V-', 'pca:GND'], ['e:GPIO21', 'o:SDA'], ['e:GPIO22', 'o:SCL'], ['e:3V3', 'o:VCC'], ['e:GND2', 'o:GND']];
  for (let i = 0; i < 6; i++) { d2.push(D('s' + i, 'servo_sg90')); w2.push([`pca:PWM${i}`, `s${i}:SIG`], [`pca:V+${i}`, `s${i}:VCC`], [`pca:GND${i}`, `s${i}:GND`]); }
  esp.load(P(d2, w2, { e: '#include <Wire.h>\n#include <Adafruit_PWMServoDriver.h>\n#include <Adafruit_GFX.h>\n#include <Adafruit_SSD1306.h>\n' +
    'Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver();\nAdafruit_SSD1306 display(128, 64, &Wire, -1);\nint a = 0;\n' +
    'void setup() { pwm.begin(); pwm.setPWMFreq(50); display.begin(SSD1306_SWITCHCAPVCC, 0x3C); display.setTextColor(SSD1306_WHITE); }\n' +
    'void loop() {\n  a = (a + 2) % 180;\n  for (int i = 0; i < 6; i++) pwm.setPWM(i, 0, map(a, 0, 180, 110, 490));\n  display.clearDisplay(); display.setCursor(0, 0); display.print(a); display.display();\n  delay(20);\n}\n' }));
  esp.start(); run(esp, 0.3);
  const b = cpuMs(() => run(esp, 1));
  console.log(`  perf (real models): Uno + 4 servos + 4 pots ${a.toFixed(1)} ms, ESP32 + PCA9685 + 6 servos + OLED ${b.toFixed(1)} ms CPU per simulated second`);
  assert.ok(a < 250 && b < 250, `${a} / ${b} ms`);
  assert.ok(esp.devices.get('s3').drive.pulseUs > 500, 'PCA9685 channels drive the servos');
});

// ---------- review pass: regression tests for the solver, checks and reports ----------
// Real projects as the app builds them ({ id, type, props } devices and dev.pin wire ends), for the integration tests.
const RP = (devices, wires, code = {}) => P(devices.map(([id, type, props]) => D(id, type, props)), wires.map(w => w.map(e => e.replace('.', ':'))), code);
const quiet = sim => sim.events.filter(e => e.level !== 'info').map(e => `${e.dev}: ${e.msg}`);

test('solver: an LED switched on from a 3.3 V pin through 220 Ω lands on ~6 mA in one solve (no 0.14 A spike)', () => {
  // the diode's inner Newton used to stop at 1e-15 A from a cold junction, and the outer Newton accepted an answer
  // with the LED "off" in its own equation: the next solve showed 0.12–0.14 A for a moment and a false overcurrent
  const b = createBench();
  b.add('pin', E => ({ v: E.V('+', '-', 0, 0.01) })).add('r', E => E.R('1', '2', 220)).add('led', E => ({ d: E.D('A', 'K', 'led:red') }));
  b.wire('pin:+', 'r:1').wire('r:2', 'led:A').wire('led:K', 'pin:-');
  b.solve();
  b.set(b.h('pin').v, { volts: 3.3 });
  for (let k = 0; k < 3; k++) {
    b.solve();
    const i = b.S('led').i(b.h('led').d);
    assert.ok(i > 0.004 && i < 0.008, `solve ${k + 1}: ${i} A`);
  }
});

test('solver: capacitors integrate with backward Euler — no ringing into a supply, charge held with no current', () => {
  // 5 V through 1 Ω into 1000 µF (τ = 1 ms) solved at 5 ms steps: BDF2 overshot and pushed current back
  const b = createBench();
  b.add('s', E => ({ v: E.V('+', '-', 0, 0.001) })).add('r', E => ({ r: E.R('1', '2', 1) })).add('c', E => ({ c: E.C('+', '-', 1000e-6) }));
  b.wire('s:+', 'r:1').wire('r:2', 'c:+').wire('c:-', 's:-');
  b.solve(0.005);
  b.set(b.h('s').v, { volts: 5 });
  let last = 0;
  for (let k = 0; k < 8; k++) {
    b.solve(0.005);
    const v = b.S('c').vd('+', '-'), i = b.S('r').i(b.h('r').r);
    assert.ok(v >= last - 1e-9 && v <= 5 + 1e-6, `step ${k}: ${v} V rises monotonically to 5 V`);
    assert.ok(i >= -1e-9, `step ${k}: no current flows back (${i} A)`);
    last = v;
  }
  // a charged capacitor alone keeps its voltage (BDF2 extrapolated and drifted upwards)
  b.set(b.h('r').r, { ohms: 1e9 });
  for (let k = 0; k < 20; k++) b.solve(0.005);
  near(b.S('c').vd('+', '-'), 5, 0.01, 'held charge');
});

test('solver: a charger with no input supply stays off; a regulator in current limit charges a capacitor, then regulates', () => {
  // a charger whose input has no supply (only a 100 kΩ leak) and a cell on its output must not pump the cell's
  // current back into the floating input
  const a = createBench();
  a.add('leak', E => E.R('1', '2', 100e3)).add('reg', E => ({ r: E.REG('IN', 'OUT', 'GND', { kind: 'linear', vout: 4.2, imax: 1, dropout: 0.1 }) })).add('cell', E => E.V('+', '-', 3.7, 0.05));
  a.wire('leak:1', 'reg:IN').wire('leak:2', 'reg:GND').wire('reg:OUT', 'cell:+').wire('cell:-', 'reg:GND');
  a.solve();
  const g = a.S('reg').get(a.h('reg').r);
  assert.ok(a.circuit.ok && Math.abs(g.vin) < 0.1 && Math.abs(g.iout) < 1e-3, JSON.stringify(g));
  // 12 V → 5 V 1 A into 4700 µF: limited while it charges, then regulates at 5 V without overshoot
  const b = createBench();
  b.add('s', E => E.V('+', '-', 12, 0.01)).add('reg', E => ({ r: E.REG('IN', 'OUT', 'GND', { kind: 'buck', vout: 5, imax: 1, dropout: 1 }) })).add('c', E => E.C('+', '-', 4700e-6));
  b.wire('s:+', 'reg:IN').wire('s:-', 'reg:GND').wire('reg:OUT', 'c:+').wire('c:-', 'reg:GND');
  let limited = false, top = 0;
  for (let k = 0; k < 60; k++) { b.solve(0.001); const r = b.S('reg').get(b.h('reg').r); limited ||= r.limited; top = Math.max(top, r.vout); assert.ok(b.circuit.ok, `solve ${k}`); }
  assert.ok(limited, 'the inrush runs into the current limit');
  assert.ok(top < 5.02, `no overshoot above the setpoint (${top} V)`);
  near(b.S('reg').get(b.h('reg').r).vout, 5, 0.02, 'then it regulates');
});

test('solver: a current-limited supply into a bigger constant load sags instead of finding a false root', () => {
  // 1.5 A USB port, 1.83 A of LEDs that fade out below 3 V: the right answer is ~2.5 V. A load's negative-voltage
  // branch times the knee used to bend back and Newton settled at −64 kV (pins "pushed to 1143 A")
  const b = createBench();
  b.add('usb', E => ({ s: E.SUPPLY('+', '-', 5, 1.5, 0.25) })).add('px', E => E.LOAD('5V', 'GND', v => (v > 0 ? 1.83 * Math.min(1, v / 3) : v * 1e-6)));
  b.wire('usb:+', 'px:5V').wire('usb:-', 'px:GND');
  b.solve(); b.solve();
  const v = b.S('px').vd('5V', 'GND');
  assert.ok(b.circuit.ok && v > 2 && v < 3, `${v} V`);
  assert.ok(b.S('usb').get(b.h('usb').s).cc, 'without ccBlank the current limit shows at once');
});

test('solver: a supply only reports its current limit once it lasts (ccBlank), not for a capacitor inrush', () => {
  const mk = () => {
    const b = createBench({ ccBlank: 0.02 });
    b.add('psu', E => ({ s: E.SUPPLY('+', '-', 5, 2) })).add('c', E => E.C('+', '-', 4700e-6)).add('r', E => ({ r: E.R('1', '2', 1e6) }));
    b.wire('psu:+', 'c:+').wire('psu:-', 'c:-').wire('psu:+', 'r:1').wire('psu:-', 'r:2');
    return b;
  };
  const b = mk();
  let cc = false, limited = false;
  for (let k = 0; k < 40; k++) { b.solve(0.001); const g = b.S('psu').get(b.h('psu').s); cc ||= g.cc; limited ||= g.i > 1.9; }
  assert.ok(limited && !cc, 'a 12 ms inrush at the limit is not an overload');
  const s = mk();
  s.solve(0.001);
  s.set(s.h('r').r, { ohms: 1 });                   // a 1 Ω load on a 2 A supply: a real overload
  let at = null;
  for (let k = 0; k < 60 && at === null; k++) { s.solve(0.001); if (s.S('psu').get(s.h('psu').s).cc) at = k; }
  assert.ok(at !== null && at >= 15, `a lasting overload is reported after ~20 ms (solve ${at})`);
});

test('reset and load start from discharged capacitors', () => {
  const sim = makeSim({}, { ...FAKES, capacitor: { build(dev, E) { E.C('+', '-', dev.props.C); } } });
  sim.load(P([D('b', 'bench_psu', { volts: 5 }), D('r', 'resistor', { R: 100 }), D('c', 'capacitor', { C: 1000e-6 })], [['b:+', 'r:1'], ['r:2', 'c:+'], ['c:-', 'b:-']]));
  sim.start(); run(sim, 1);
  near(sim.measure({ dev: 'c', pin: '+' }, { dev: 'c', pin: '-' }).v, 5, 0.01, 'charged');
  sim.reset(); sim.step(0.001);
  assert.ok(sim.measure({ dev: 'c', pin: '+' }, { dev: 'c', pin: '-' }).v < 0.5, 'a power cycle starts from an empty capacitor');
});

test('sim.on("step") runs after every 1 ms substep and costs nothing without listeners', () => {
  const sim = makeSim({ blink: BLINK });
  sim.load(blinkProject()); sim.start();
  const seen = [];
  const off = sim.on('step', e => seen.push(e));
  run(sim, 0.01);
  assert.equal(seen.length, 10);
  near(seen[9].t - seen[8].t, 0.001, 1e-9); assert.equal(seen[9].dt, 0.001); assert.equal(seen[9].tUs, Math.round(seen[9].t * 1e6));
  assert.equal(seen[9].t, sim.time, 'emitted once the substep is complete');
  off(); run(sim, 0.01);
  assert.equal(seen.length, 10, 'off() removes the listener');
});

test('checks: sketch constants with several declarators in one statement', () => {
  const f = sketchFacts('const int TRIG = 9, ECHO = 10, LED = 4;\nint a = max(1, 2), BTN = 7;\nvoid setup(){ pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT); pinMode(BTN, INPUT_PULLUP); }\nvoid loop(){ analogWrite(LED, 9); }', BOARDS.uno);
  assert.ok(f.outputs.has(9) && f.inputs.has(10) && f.pullups.has(7) && f.analogWrites.has(4), JSON.stringify({ o: [...f.outputs], i: [...f.inputs], p: [...f.pullups], a: [...f.analogWrites] }));
});

test('checks: boot pins are judged by what the parts do to them at power-up', () => {
  const cs = (devs, wires, code) => { const sim = makeSim({}, {}); sim.load(P(devs, wires, code)); return sim.checks().filter(c => /boot pin/.test(c.msg)); };
  const oled = [D('o', 'oled_ssd1306')];
  // ESP32-C3: its own I2C pins 8/9 are held HIGH by the module's pull-ups, which is exactly what they need
  assert.deepEqual(cs([D('c', 'esp32c3'), ...oled], [['c:GPIO8', 'o:SDA'], ['c:GPIO9', 'o:SCL'], ['c:3V3', 'o:VCC'], ['c:GND1', 'o:GND']]), []);
  // ESP32 GPIO12 held HIGH by I2C pull-ups: 1.8 V flash, the board does not boot → error
  const g12 = cs([D('e', 'esp32'), ...oled], [['e:GPIO12', 'o:SDA'], ['e:GPIO13', 'o:SCL'], ['e:3V3', 'o:VCC'], ['e:GND1', 'o:GND']], { e: 'void setup(){ Wire.begin(12, 13); }' });
  assert.equal(g12.length, 1); assert.equal(g12[0].level, 'error'); assert.match(g12[0].msg, /GPIO12 .* holds it HIGH at power-up \(the I2C pull-ups/);
  // a servo signal (a module input) leaves the pin alone
  assert.deepEqual(cs([D('e', 'esp32'), D('s', 'servo_sg90')], [['e:GPIO12', 's:SIG']]), []);
  // a button: unknown at power-up → the general warning stays
  assert.equal(cs([D('e', 'esp32'), D('b', 'pushbutton')], [['e:GPIO12', 'b:A'], ['b:B', 'e:3V3']])[0].level, 'warn');
});

test('checks: a bulk capacitor already on the rail is not asked for again; realistic servo peaks', () => {
  const arm = withCap => {
    const devs = [D('u', 'uno'), D('bat', 'lipo_2s'), D('ubec', 'ubec'), ...[1, 2, 3].map(i => D('s' + i, 'servo_mg996r'))];
    const wires = [['bat:+', 'ubec:IN+'], ['bat:-', 'ubec:IN-'], ['ubec:OUT-', 'u:GND1'], ...[1, 2, 3].flatMap(i => [['ubec:OUT+', `s${i}:VCC`], ['ubec:OUT-', `s${i}:GND`], [`u:D${i + 2}`, `s${i}:SIG`]])];
    if (withCap) { devs.push(D('c', 'capacitor', { C: 1000e-6, V: 16 })); wires.push(['ubec:OUT+', 'c:+'], ['ubec:OUT-', 'c:-']); }
    const sim = makeSim({}, {}); sim.load(P(devs, wires));
    return sim.checks().filter(c => c.dev === 'ubec');
  };
  const bare = arm(false), capped = arm(true);
  assert.ok(bare.some(c => c.level === 'warn' && /add a 1000 µF capacitor/.test(c.fix)), JSON.stringify(bare));
  assert.ok(!capped.some(c => c.level !== 'info' || /add a 1000 µF/.test(c.fix)), JSON.stringify(capped));
  assert.ok(capped.some(c => /1000 µF capacitor on the rail/.test(c.msg)));
  // six big servos on a 10 A supply: all stalling at once would be 13.7 A, but one stall plus the others straining fits
  const devs = [D('e', 'esp32'), D('psu', 'psu_5v', { amps: 10 }), D('pca', 'pca9685'), ...['mg996r', 'ds3218', 'mg996r', 'mg996r', 'mg90s', 'mg996r'].map((t, i) => D('s' + i, 'servo_' + t))];
  const wires = [['psu:V+', 'pca:V+'], ['psu:V-', 'pca:GND'], ['e:GND1', 'pca:GND'], ['e:3V3', 'pca:VCC'], ['e:GPIO21', 'pca:SDA'], ['e:GPIO22', 'pca:SCL'], ...[0, 1, 2, 3, 4, 5].flatMap(i => [[`pca:PWM${i}`, `s${i}:SIG`], [`pca:V+${i}`, `s${i}:VCC`], [`pca:GND${i}`, `s${i}:GND`]])];
  const sim = makeSim({}, {}); sim.load(P(devs, wires));
  const psu = sim.checks().filter(c => c.dev === 'psu');
  assert.ok(psu.length === 1 && psu[0].level === 'info' && /13\.7 A/.test(psu[0].msg), JSON.stringify(psu));
  // LEDs are a steady load: the advice is a bigger supply, not a capacitor
  const leds = makeSim({}, {}); leds.load(P([D('u', 'uno'), D('px', 'ws2812_strip', { count: 12 })], [['u:5V', 'px:5V'], ['u:GND1', 'px:GND'], ['u:D6', 'px:DIN']]));
  const led = leds.checks().find(c => /LEDs at full brightness/.test(c.msg));
  assert.ok(led && /own 5 V supply/.test(led.fix) && !/capacitor/.test(led.fix), JSON.stringify(led));
});

test('checks: unused parts get one note, not power and ground errors; partly wired parts keep their errors', () => {
  const sim = makeSim({}, {});
  sim.load(P([D('u', 'uno'), D('s', 'servo_sg90'), D('car', 'car_2wd'), D('car2', 'car_2wd'), D('s2', 'servo_sg90')],
    [['u:5V', 'car2:US_VCC'], ['u:D9', 's2:SIG'], ['u:5V', 's2:VCC']]));
  const cs = sim.checks();
  const of = id => cs.filter(c => c.dev === id);
  assert.deepEqual(of('s').map(c => c.level), ['info']);
  assert.deepEqual(of('car').map(c => c.level), ['info'], 'a kit nobody wired: one note for the kit');
  assert.deepEqual(cs.filter(c => /^car\//.test(c.dev || '')), [], '…and nothing per part');
  assert.ok(of('car2/US').some(c => c.level === 'error' && /has no ground/.test(c.msg)), 'the half-wired sonar keeps its error');
  assert.ok(of('car2/LSL').every(c => c.level === 'info'));
  assert.equal(sim.devices.get('car2/LSL').label, 'Robot car, 2WD left line sensor');
  // no ground at all: one "has no ground", not a second "GND is not connected to the board" for each signal
  assert.ok(of('s2').some(c => /has no ground/.test(c.msg)));
  assert.ok(!of('s2').some(c => /GND is not connected to the/.test(c.msg)), JSON.stringify(of('s2')));
  // an arm whose four signals are wired but whose servo power is not: one error per missing pin on the arm, not
  // eight on its servos
  const arm = makeSim({}, {});
  arm.load(P([D('e', 'esp32'), D('arm', 'arm_4dof')], [['e:GPIO13', 'arm:BASE_SIG'], ['e:GPIO12', 'arm:SHOULDER_SIG'], ['e:GPIO14', 'arm:ELBOW_SIG'], ['e:GPIO27', 'arm:GRIP_SIG']]));
  const ac = arm.checks().filter(c => /^arm/.test(c.dev || '') && c.level === 'error');
  assert.deepEqual(ac.map(c => c.dev), ['arm', 'arm'], JSON.stringify(ac));
  assert.match(ac[0].msg, /base, shoulder, elbow and grip have no power/);
  assert.match(ac[0].fix, /4\.5–6 V/, 'the range that suits every servo on it');
  assert.match(ac[1].msg, /have no ground/);
});

test('checks: batteries backwards or shorted, capacitors backwards, Bluetooth RXD from a 5 V board, Pico W power', () => {
  const cs = (devs, wires, code) => { const sim = makeSim({}, {}); sim.load(P(devs, wires, code)); return sim.checks(); };
  assert.ok(cs([D('e', 'esp32', { usb: false }), D('b', 'lipo_2s')], [['b:-', 'e:VIN'], ['b:+', 'e:GND1']]).some(c => c.dev === 'b' && c.level === 'error' && /connected backwards/.test(c.msg)));
  assert.ok(cs([D('b', 'battery_aa4')], [['b:+', 'b:-']]).some(c => c.dev === 'b' && /short-circuited/.test(c.msg)));
  // a reversed electrolytic on an adapter: the capacitor is the mistake, not the adapter
  const rc = cs([D('p', 'psu_5v'), D('c', 'capacitor', { C: 1000e-6, V: 16 })], [['p:V+', 'c:-'], ['p:V-', 'c:+']]);
  assert.ok(rc.some(c => c.dev === 'c' && c.level === 'error' && /in backwards/.test(c.msg)) && !rc.some(c => c.dev === 'p'), JSON.stringify(rc));
  for (const t of ['hc05', 'hc06', 'hm10']) {
    assert.ok(cs([D('u', 'uno'), D('bt', t)], [['u:5V', 'bt:VCC'], ['u:GND1', 'bt:GND'], ['u:D10', 'bt:TXD'], ['u:D11', 'bt:RXD']]).some(c => c.dev === 'bt' && /RXD is a 3\.3 V input/.test(c.msg)), t);
  }
  const sim = makeSim({}, {});
  sim.load(P([D('p', 'picow')], [], { p: '#include <WiFi.h>\nvoid setup(){ WiFi.begin("lab", "pw"); }\nvoid loop(){}' }));
  assert.deepEqual(sim.checks().filter(c => c.level !== 'info'), [], 'a Pico W on USB has power');
  const power = sim.report().power, reg = power.find(p => p.kind === 'buckboost'), usb = power.find(p => p.kind === 'usb');
  near(reg.typA, 0.03 + BOARDS.picow.radioA.avg, 1e-6, 'its radio is in the 3.3 V budget');
  assert.ok(usb.typA > 0.8 * 3.3 / 5 * reg.typA, `and USB feeds it through VBUS → VSYS (${usb.typA} A)`);
});

test('hal.protocol reaches a part through a series resistor (the 330 Ω in a NeoPixel data line)', () => {
  const got = [];
  const models = { ...FAKES, ws2812_strip: { build(dev, E) { E.R('5V', 'GND', 1000); }, after(dev) { dev.status.powered = true; }, proto(dev, kind, bytes) { got.push([dev.id, kind, [...bytes]]); return true; } } };
  const prog = { *setup(hal) { hal.protocol('ws2812', { din: 6 }, [1, 2, 3]); }, *loop(hal, rt) { yield* rt.sleep(1e6); } };
  const sim = makeSim({ prog }, models);
  sim.load(P([D('u', 'uno'), D('r', 'resistor', { R: 330 }), D('px', 'ws2812_strip', { count: 1 })], [['u:D6', 'r:1'], ['r:2', 'px:DIN'], ['u:5V', 'px:5V'], ['u:GND1', 'px:GND']], { u: 'prog' }));
  sim.start(); run(sim, 0.5);
  assert.deepEqual(got, [['px', 'ws2812', [1, 2, 3]]]);
});

test('integration: bulk capacitors and a charger → boost chain start up without false warnings', { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  const idle = 'void setup() {}\nvoid loop() {}\n';
  // 5 V adapter + 1000 µF: no "overloaded" or "current flowing back" at power-up
  const a = await realSim(true);
  a.load(RP([['psu', 'psu_5v', { amps: 2 }], ['cap', 'capacitor', { C: 1000e-6, V: 16 }]], [['psu.V+', 'cap.+'], ['psu.V-', 'cap.-']]));
  a.start(); run(a, 0.5);
  assert.deepEqual(quiet(a), []);
  // UBEC with only a capacitor holds 5 V (it drifted to ~8 V)
  const b = await realSim(true);
  b.load(RP([['bat', 'lipo_2s'], ['ubec', 'ubec', { vout: 5 }], ['cap', 'capacitor', { C: 1000e-6, V: 16 }]], [['bat.+', 'ubec.IN+'], ['bat.-', 'ubec.IN-'], ['ubec.OUT+', 'cap.+'], ['ubec.OUT-', 'cap.-']]));
  b.start(); run(b, 0.5);
  near(b.measure({ dev: 'cap', pin: '+' }, { dev: 'cap', pin: '-' }).v, 5, 0.1, 'UBEC output');
  // 18650 → TP4056 → MT3608 → ESP32 VIN settles and runs (the boost in current limit used to diverge to 41 A)
  const c = await realSim(true);
  c.load(RP([['cell', 'cell_18650'], ['chg', 'tp4056'], ['boost', 'mt3608'], ['esp', 'esp32', { usb: false }]],
    [['cell.+', 'chg.B+'], ['cell.-', 'chg.B-'], ['chg.OUT+', 'boost.VIN+'], ['chg.OUT-', 'boost.VIN-'], ['boost.VOUT+', 'esp.VIN'], ['boost.VOUT-', 'esp.GND1']], { esp: idle }));
  assert.ok(c.compile().esp.ok);
  c.start(); run(c, 1.5);
  assert.equal(c.devices.get('esp').mcu.state, 'running');
  assert.deepEqual(quiet(c), []);
  // 30 NeoPixels at full white on the Uno's USB: the rail sags and the board browns out — no pin "pushed to 1143 A"
  const d = await realSim(true);
  d.load(RP([['u', 'uno'], ['px', 'ws2812_strip', { count: 30 }], ['r', 'resistor', { R: 330 }]], [['u.5V', 'px.5V'], ['u.GND1', 'px.GND'], ['u.D6', 'r.1'], ['r.2', 'px.DIN']],
    { u: '#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel px(30, 6, NEO_GRB + NEO_KHZ800);\nvoid setup() { px.begin(); px.fill(px.Color(255, 255, 255)); px.show(); }\nvoid loop() {}\n' }));
  assert.ok(d.compile().u.ok);
  d.start(); run(d, 0.5);
  assert.ok(!d.devices.get('u').status.damaged && !(d.devices.get('u').state.deadPins || []).length, quiet(d).join('\n'));
  assert.ok(d.events.some(e => /brownout/.test(e.msg)), quiet(d).join('\n'));
});

test('integration: an LED on a 3.3 V pin turns on without a current spike (Pico W, ESP32)', { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  for (const [board, pin, gnd, n] of [['picow', 'GP15', 'GND4', 15], ['esp32', 'GPIO4', 'GND1', 4]]) {
    const sim = await realSim(true);
    sim.load(RP([['b', board], ['r', 'resistor', { R: 220 }], ['l', 'led', { color: 'red' }]], [[`b.${pin}`, 'r.1'], ['r.2', 'l.A'], ['l.K', `b.${gnd}`]],
      { b: `void setup() { pinMode(${n}, OUTPUT); }\nvoid loop() { digitalWrite(${n}, HIGH); delay(100); digitalWrite(${n}, LOW); delay(100); }\n` }));
    assert.ok(sim.compile().b.ok);
    sim.start();
    let top = 0;
    for (let k = 0; k < 1000; k++) { sim.step(0.001); top = Math.max(top, sim.devices.get('l').state.i || 0); }
    assert.ok(top > 0.004 && top < 0.008, `${board}: peak LED current ${top} A`);
    assert.deepEqual(quiet(sim), [], board);
  }
});

// ---------- round 2 (S1): servo pins in contention, pin wear, advice, open grounds, pots, kit subs, supply checks ----------
import { PIN_WEAR_DEAD, pinWear } from '../src/robotics/sim/boards.js';

// seconds until an output carrying `mA` all the time wears out (no recovery in between)
const wearSecs = (mA, limit = 40) => PIN_WEAR_DEAD / pinWear(mA / limit);

test('pin wear: an LED without a resistor (~87 mA) takes many seconds, a dead short (~200 mA) a fraction of one', () => {
  // AVR datasheet: 40 mA absolute maximum per pin. Real Unos survive an LED straight on a pin for a while; a pin
  // shorted to a stiff 5 V dies almost at once.
  assert.ok(wearSecs(87) > 10 && wearSecs(87) < 120, `87 mA: ${wearSecs(87)} s`);
  assert.ok(wearSecs(200) < 0.5, `200 mA: ${wearSecs(200)} s`);
  assert.ok(wearSecs(60) > 120, `60 mA: ${wearSecs(60)} s`);
  assert.ok(pinWear(1) < 0 && pinWear(0.5) < 0, 'at or under the limit the pin recovers');
});

test('pin wear (live): ~87 mA from a pin survives 5 s with a warning; a pin LOW against a 5 V supply burns in < 0.5 s', () => {
  // D8 HIGH into 30 Ω to GND: ~87 mA through the pin's ~27 Ω output stage
  const hi = { *setup(hal) { hal.pinMode(8, 1); hal.digitalWrite(8, 1); }, *loop(hal, rt) { yield* rt.sleep(1e6); } };
  const a = makeSim({ hi });
  a.load(P([D('u', 'uno'), D('r', 'resistor', { R: 30 })], [['u:D8', 'r:1'], ['r:2', 'u:GND1']], { u: 'hi' }));
  a.start(); run(a, 5);
  const u = a.devices.get('u');
  assert.ok(!u.mcu.hal.pins[8].dead, 'the pin is still alive after 5 s');
  assert.ok(evs(a, /D8 carries \d+ mA/).length >= 1, 'it is warned about');
  // D8 LOW, wired to a 5 V bench supply: ~200 mA
  const lo = { *setup(hal) { hal.pinMode(8, 1); hal.digitalWrite(8, 0); }, *loop(hal, rt) { yield* rt.sleep(1e6); } };
  const b = makeSim({ lo });
  b.load(P([D('u', 'uno'), D('ps', 'bench_psu', { volts: 5 })], [['ps:+', 'u:D8'], ['ps:-', 'u:GND1']], { u: 'lo' }));
  b.start(); run(b, 0.5);
  assert.ok(b.devices.get('u').mcu.hal.pins[8].dead, 'the shorted pin burnt out');
  const e = evs(b, /D8 of the/)[0];
  assert.ok(e && e.t < 0.5, `burnt at ${e?.t}`);
  assert.match(e.fix, /D8 is wired straight to .*; an output must never connect directly to a supply — remove that wire\./, 'the advice fits a short to a supply');
  assert.ok(!/resistor|transistor/i.test(e.fix), 'no LED/transistor advice for a short');
});

test('a Servo pin tied to a 5 V supply burns like a digitalWrite(LOW) pin, and the checks flag it before running', { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  const sim = await realSim(true);
  sim.load(RP([['uno', 'uno'], ['psu', 'psu_5v', { amps: 10 }], ['rail', 'power_rail'], ['s', 'servo_sg90']],
    [['psu.V+', 'rail.V1'], ['psu.V-', 'rail.G1'], ['s.VCC', 'rail.V2'], ['s.GND', 'rail.G2'], ['rail.G3', 'uno.GND1'], ['s.SIG', 'uno.D9'], ['rail.V3', 'uno.D9'], ['rail.V4', 'uno.D8']],
    { uno: '#include <Servo.h>\nServo s;\nvoid setup() { pinMode(8, OUTPUT); digitalWrite(8, LOW); s.attach(9); s.write(0); }\nvoid loop() {}\n' }));
  const cs = sim.checks().filter(c => c.level === 'error');
  for (const pin of ['D8', 'D9']) {
    const c = cs.find(x => x.pin === pin);
    assert.ok(c, `${pin} wired to the supply is flagged`);
    assert.match(c.msg, new RegExp(`${pin} is wired straight to 5 V`));
    assert.match(c.fix, /an output must never connect directly to a supply — remove that wire/);
  }
  assert.match(cs.find(x => x.pin === 'D9').msg, /servo pulses/);
  assert.ok(sim.compile().uno.ok);
  sim.start(); run(sim, 1);
  const u = sim.devices.get('uno');
  assert.equal(u.mcu.hal.pins[9].mode, 'output', 'Servo.attach makes the pin an output');
  assert.ok(u.mcu.hal.pins[8].dead && u.mcu.hal.pins[9].dead, 'both pins burnt out');
  const d9 = evs(sim, /D9 of the/)[0];
  assert.ok(d9.t < 0.6 && /LOW/.test(d9.msg), d9.msg);
  assert.match(d9.fix, /wired straight to/);
});

test('checks: a kit servo with power but no signal wire; outputs wired to GND or to each other', () => {
  const prog = { *setup() {}, *loop(hal, rt) { yield* rt.sleep(1e6); } };
  const sim = makeSim({ prog });
  // QA scenario B: 4-DOF arm on a 10 A supply, BASE_VCC also wired to D3, and the sketch attaches a servo to D3
  sim.load(P([D('u', 'uno'), D('arm', 'arm_4dof'), D('psu', 'psu_5v', { amps: 10 })],
    [['psu:V+', 'arm:BASE_VCC'], ['psu:V-', 'arm:BASE_GND'], ['arm:BASE_GND', 'u:GND1'], ['arm:BASE_VCC', 'u:D3']],
    { u: '#include <Servo.h>\nServo base;\nvoid setup(){ base.attach(3); }\nvoid loop(){}' }));
  const cs = sim.checks();
  assert.ok(cs.some(c => c.level === 'error' && c.pin === 'D3' && /servo pulses on D3/.test(c.msg)), 'the servo pin on the supply');
  assert.ok(cs.some(c => c.level === 'warn' && /base has power, but its signal wire .* is not connected/.test(c.msg)), 'the unwired base signal');
  // all four servos powered, none with a signal: one finding for the kit
  const all = ['BASE', 'SHOULDER', 'ELBOW', 'GRIP'];
  const b = makeSim({ prog });
  b.load(P([D('u', 'uno'), D('arm', 'arm_4dof'), D('psu', 'psu_5v', { amps: 10 })],
    [...all.flatMap(j => [[`psu:V+`, `arm:${j}_VCC`], ['psu:V-', `arm:${j}_GND`]]), ['psu:V-', 'u:GND1']], { u: 'prog' }));
  const sig = b.checks().filter(c => /signal wire/.test(c.msg));
  assert.equal(sig.length, 1, sig.map(c => c.msg).join('\n'));
  assert.match(sig[0].msg, /base, shoulder, elbow and grip have power, but their signal wires are not connected/);
  // an output wired to GND, and two outputs joined
  const c = makeSim({ prog });
  c.load(P([D('u', 'uno')], [['u:D4', 'u:GND1'], ['u:D5', 'u:D6']], { u: 'void setup(){ pinMode(4, OUTPUT); pinMode(5, OUTPUT); pinMode(6, OUTPUT); }' }));
  const cc = c.checks().filter(x => x.level === 'error');
  assert.match(cc.find(x => x.pin === 'D4').fix, /D4 is wired straight to .*GND.*; an output must never connect directly to a supply or GND — remove that wire\./);
  const pair = cc.filter(x => /another output/.test(x.fix));
  assert.equal(pair.length, 1, 'two outputs joined: one finding');
  // the same wiring with the pins used as inputs is fine
  const d = makeSim({ prog });
  d.load(P([D('u', 'uno')], [['u:D4', 'u:GND1']], { u: 'void setup(){ pinMode(4, INPUT_PULLUP); }' }));
  assert.ok(!d.checks().some(x => x.pin === 'D4' && x.level === 'error'));
});

test('a part whose GND goes nowhere is "not powered": no reverse-polarity or pin-overload nonsense, no false fuse trip', { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  const code = { uno: '#include <Wire.h>\nvoid setup(){ Serial.begin(9600); Wire.begin(); }\nvoid loop(){ Wire.beginTransmission(0x68); Wire.endTransmission(); delay(100); }\n' };
  const variants = {
    'GND in an empty breadboard hole': [[['bb', 'breadboard_half']], [['mpu.GND', 'bb.a10']]],
    "GNDs of two modules joined only to each other": [[['oled', 'oled_ssd1306']], [['mpu.GND', 'oled.GND'], ['uno.5V', 'oled.VCC'], ['uno.A4', 'oled.SDA'], ['uno.A5', 'oled.SCL']]],
  };
  for (const [name, [extra, wires]] of Object.entries(variants)) {
    const sim = await realSim(true);
    sim.load(RP([['uno', 'uno'], ['mpu', 'mpu6050'], ...extra], [['uno.5V', 'mpu.VCC'], ['uno.A4', 'mpu.SDA'], ['uno.A5', 'mpu.SCL'], ...wires], code));
    const errs = sim.checks().filter(c => c.level === 'error');
    const mpu = errs.filter(c => c.dev === 'mpu');
    assert.equal(mpu.length, 1, `${name}: one finding for the MPU\n${errs.map(c => c.msg).join('\n')}`);
    assert.match(mpu[0].msg, /is not powered: its GND (wire goes nowhere|only goes to)/, name);
    assert.ok(!errs.some(c => /signal on A[45] means nothing/.test(c.msg)), `${name}: no per-signal repeats`);
    assert.ok(sim.compile().uno.ok);
    sim.start(); run(sim, 1);
    assert.deepEqual(quiet(sim).filter(m => /backwards|pushed|destroy|fuse|settle/.test(m)), [], name);
    const d = sim.devices.get('mpu');
    assert.ok(!d.status.damaged && !d.status.powered, `${name}: unpowered, not damaged`);
    assert.match(d.status.warn || '', /Not powered: its GND isn't connected/, name);
  }
  // the "pin as ground" trick still works: an LED's cathode on D7 driven LOW
  const pg = await realSim(true);
  pg.load(RP([['uno', 'uno'], ['r', 'resistor', { R: 220 }], ['l', 'led', { color: 'red' }]], [['uno.D8', 'r.1'], ['r.2', 'l.A'], ['l.K', 'uno.D7']],
    { uno: 'void setup(){ pinMode(7, OUTPUT); digitalWrite(7, LOW); pinMode(8, OUTPUT); digitalWrite(8, HIGH); }\nvoid loop(){}' }));
  assert.deepEqual(pg.checks().filter(c => c.level === 'error').map(c => c.msg), [], 'no "GND not connected" for the pin-as-ground trick');
  pg.compile(); pg.start(); run(pg, 0.5);
  assert.ok(pg.devices.get('l').state.i > 0.008, 'the LED lights');
});

test('modules fed from the Uno 5V pin see no brief low-voltage reading at power-up (IR receiver, DS18B20, HX711)', { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  const sim = await realSim(true);
  sim.load(RP([['uno', 'uno'], ['ir', 'ir_receiver'], ['ds', 'ds18b20'], ['r', 'resistor', { R: 4700 }], ['hx', 'hx711']],
    [['uno.5V', 'ir.VCC'], ['uno.GND1', 'ir.GND'], ['uno.D2', 'ir.OUT'], ['uno.5V', 'ds.VDD'], ['uno.GND2', 'ds.GND'], ['uno.D4', 'ds.DQ'], ['uno.5V', 'r.1'], ['r.2', 'uno.D4'],
      ['uno.5V', 'hx.VCC'], ['uno.GND3', 'hx.GND'], ['uno.D5', 'hx.DT'], ['uno.D6', 'hx.SCK']],
    { uno: 'void setup(){ Serial.begin(9600); }\nvoid loop(){ delay(10); }' }));
  assert.ok(sim.compile().uno.ok);
  sim.start();
  for (let k = 0; k < 300; k++) sim.step(0.001);
  run(sim, 0.5);
  assert.deepEqual(quiet(sim).filter(m => /supply|V on|volt|power/i.test(m)), []);
});

test('a potentiometer wired either way round has a ground (end 1 or end 3 on GND)', () => {
  const prog = { *setup() {}, *loop(hal, rt) { yield* rt.sleep(1e6); } };
  for (const [plus, minus] of [['1', '2'], ['2', '1']]) {
    const sim = makeSim({ prog });
    sim.load(P([D('u', 'uno'), D('pot', 'pot')], [['u:5V', `pot:${plus}`], ['u:GND1', `pot:${minus}`], ['pot:W', 'u:A0']], { u: 'void setup(){ analogRead(A0); }' }));
    assert.deepEqual(sim.checks().filter(c => c.level !== 'info').map(c => c.msg), [], `+ on end ${plus}`);
    assert.equal(sim.graph.groundKeys('pot')[0], sim.graph.keyOf('pot', minus), 'the grounded end comes first');
  }
});

test('update(): a kit sub that keeps its type gets the props the kit passes now', async () => {
  const { defaultProps } = await import('../src/robotics/manifest.js');
  const def = MODULE.pan_tilt, subs = def.subs;
  try {
    def.subs = p => subs(p).map(s => ({ ...s, props: { tag: p.tag } }));
    const sim = makeSim({});
    const proj = tag => P([D('u', 'uno'), D('pt', 'pan_tilt', { tag })]);
    sim.load(proj('a'));
    const pan = sim.devices.get('pt/PAN');
    assert.equal(pan.props.tag, 'a');
    sim.update(proj('b'));
    assert.equal(sim.devices.get('pt/PAN'), pan, 'the same device object is kept');
    assert.equal(pan.props.tag, 'b', 'with the new props');
    for (const [k, v] of Object.entries(defaultProps('servo_sg90'))) assert.deepEqual(pan.props[k], v, `default ${k} kept`);
  } finally { def.subs = subs; }
});

test('supply checks: 12 V on an ESP32/NodeMCU VIN warns about the hot AMS1117; a reversed battery is one error', () => {
  for (const b of ['esp32', 'esp8266']) {
    for (const v of [9, 12]) {
      const sim = makeSim({});
      sim.load(P([D('b', b), D('ps', 'bench_psu', { volts: v })], [['ps:+', 'b:VIN'], ['ps:-', 'b:GND1']]));
      const w = sim.checks().filter(c => c.level === 'warn' && /AMS1117/.test(c.msg));
      if (v === 9) assert.deepEqual(w, [], `${b} at 9 V`);
      else {
        assert.equal(w.length, 1, `${b} at 12 V`);
        assert.match(w[0].msg, /runs very hot and can shut down/);
        assert.match(w[0].fix, /4\.5–9 V/);
      }
    }
  }
  const sim = makeSim({});
  sim.load(P([D('u', 'uno', { usb: false }), D('bat', 'battery_aa4')], [['bat:+', 'u:GND1'], ['bat:-', 'u:VIN']]));
  const errs = sim.checks().filter(c => c.level !== 'info');
  assert.equal(errs.length, 1, errs.map(c => c.msg).join('\n'));
  assert.match(errs[0].msg, /connected backwards/);
});

test('two outputs wired together (one HIGH, one LOW): both wear out, each with its own event and the "another output" advice', () => {
  const prog = { *setup(hal) { hal.pinMode(5, 1); hal.pinMode(6, 1); hal.digitalWrite(5, 1); hal.digitalWrite(6, 0); }, *loop(hal, rt) { yield* rt.sleep(1e6); } };
  const sim = makeSim({ prog });
  sim.load(P([D('u', 'uno')], [['u:D5', 'u:D6']], { u: 'prog' }));
  sim.start(); run(sim, 5);
  assert.ok(!sim.devices.get('u').mcu.hal.pins[5].dead, '~100 mA: not within 5 s');
  run(sim, 25);
  const burnt = sim.events.filter(e => e.level === 'error' && /burnt out/.test(e.msg));
  assert.deepEqual(burnt.map(e => e.pin).sort(), ['D5', 'D6'], 'one event per pin (not merged into one)');
  for (const e of burnt) assert.match(e.fix, /another output: .* Two outputs must never be joined — remove that wire\./);
});

test("power budget while running: a motor driver's motor current is not counted on its 3.3 V logic supply", { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  const { analyzePower } = await import('../src/robotics/sim/report.js');
  const sim = await realSim(true);
  sim.load(RP([['e', 'esp32'], ['drv', 'tb6612fng'], ['bat', 'battery_aa4'], ['m', 'motor_tt']],
    [['e.3V3', 'drv.VCC'], ['e.GND1', 'drv.GND1'], ['bat.+', 'drv.VM'], ['bat.-', 'drv.GND2'], ['e.GND2', 'bat.-'], ['e.3V3', 'drv.STBY'],
      ['e.GPIO25', 'drv.PWMA'], ['e.GPIO26', 'drv.AIN1'], ['e.GPIO27', 'drv.AIN2'], ['drv.AO1', 'm.M+'], ['drv.AO2', 'm.M-']],
    { e: 'void setup() { pinMode(25, OUTPUT); pinMode(26, OUTPUT); pinMode(27, OUTPUT); digitalWrite(26, HIGH); digitalWrite(27, LOW); digitalWrite(25, HIGH); }\nvoid loop() {}\n' }));
  assert.ok(sim.compile().e.ok);
  sim.start(); run(sim, 1);
  const pa = analyzePower(sim);
  const ams = pa.outs.find(o => /AMS1117/.test(o.label)), vm = pa.outs.find(o => o.dev?.id === 'bat');
  const logic = ams.loads.find(l => l.dev.id === 'drv'), motors = vm.loads.find(l => l.dev.id === 'drv');
  assert.ok((logic.live ?? logic.typ) < 0.02, `TB6612 logic draw on 3.3 V: ${logic.live ?? logic.typ} A`);
  assert.ok(motors.live > 0.05, `the motor current is on the battery: ${motors.live} A`);
  assert.ok(!sim.checks().some(c => /AMS1117/.test(c.msg)), sim.checks().map(c => c.msg).join('\n'));
});

test('a current-limited supply that cannot start a buck converter\'s motor: the converter passes current through, then regulates', { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  // a switcher's constant input power has no operating point on a supply that is in its current limit: the solver
  // gave up ('could not settle') and showed 25 V on a 5 V adapter and amps from a 0.3 A bench supply
  for (const [src, props, plus, minus, vout, lim, vset] of [['psu_5v', { amps: 0.5 }, 'V+', 'V-', 3, 0.5, 5], ['bench_psu', { volts: 12, amps: 0.3 }, '+', '-', 5, 0.3, 12]]) {
    const sim = await realSim(true);
    const proj = RP([['s', src, props], ['r', 'lm2596', { vout }], ['sw', 'power_switch', { on: false }], ['m', 'motor_130']],
      [[`s.${plus}`, 'r.IN+'], [`s.${minus}`, 'r.IN-'], ['r.OUT+', 'sw.A'], ['sw.B', 'm.M+'], ['m.M-', 'r.OUT-']]);
    sim.load(proj); sim.start(); run(sim, 0.5);
    proj.devices[2].props.on = true; sim.update(proj);
    let fails = 0, vmax = 0, imax = 0, passing = 0;
    for (let k = 0; k < 1000; k++) {
      sim.substep();
      if (!sim.circuit.ok) fails++;
      const s = sim.devices.get('s').state, r = sim.devices.get('r').state;
      vmax = Math.max(vmax, s.v, r.vin); imax = Math.max(imax, s.i, r.iin);
      if (r.vin < vout + 1.5 - 0.1 && r.iout > 0.05) { passing++; near(r.iin, r.iout, 0.03 * r.iout + 0.01, `${src}: in dropout the input current is the output current`); }
    }
    const tag = `${src} ${JSON.stringify(props)} → LM2596 ${vout} V → motor`;
    assert.equal(fails, 0, `${tag}: every time point settles`);
    assert.ok(!sim.events.some(e => /could not settle/.test(e.msg)), `${tag}: ${quiet(sim).join(' | ')}`);
    assert.ok(vmax <= vset + 0.05, `${tag}: never above the supply's ${vset} V (${vmax} V)`);
    assert.ok(imax <= lim + 0.02, `${tag}: never more than the supply's ${lim} A (${imax} A)`);
    assert.ok(passing > 5, `${tag}: it starts in its current limit with the converter passing current through (${passing} ms)`);
    const r = sim.devices.get('r').state;
    near(r.vout, vout, 0.05, `${tag}: once the motor is up to speed the converter regulates`);
    assert.ok(sim.devices.get('s').state.i < lim * 0.9, `${tag}: and the supply is out of its limit`);
  }
});

test('serial: a UTF-8 character split across two flushes arrives whole; events carry the raw bytes', () => {
  // '✓' is E2 9C 93: the first byte goes out in one 1 ms flush, the rest 3 ms later. A fresh decoder per flush
  // printed '���' instead
  const prog = {
    *setup(hal, rt) { const s = hal.uart(0); s.begin(115200); s.write(0xe2); yield* rt.sleep(3000); s.write(0x9c); s.write(0x93); s.write(0x41); },
    *loop(hal, rt) { yield* rt.sleep(1000); },
  };
  const sim = makeSim({ prog });
  sim.load(P([D('u1', 'uno')], [], { u1: 'prog' }));
  const got = [];
  sim.on('serial', e => got.push(e));
  sim.start(); run(sim, 0.3);
  assert.equal(sim.serial('u1').text, '✓A');
  assert.ok(got.length >= 2, `the bytes went out in separate flushes (${got.length})`);
  assert.equal(got.map(e => e.text).join(''), '✓A');
  assert.deepEqual(got.flatMap(e => Array.from(e.bytes)), [0xe2, 0x9c, 0x93, 0x41]);
  assert.ok(got.every(e => e.dev === 'u1' && e.bytes instanceof Uint8Array));
  // a reset in the middle of a character ends it as one replacement character, before the boot output
  const cut = { *setup(hal) { const s = hal.uart(0); s.begin(115200); s.write(0xe2); }, *loop(hal, rt) { yield* rt.sleep(1000); } };
  const sim2 = makeSim({ cut });
  sim2.load(P([D('u1', 'uno')], [], { u1: 'cut' }));
  sim2.start(); run(sim2, 0.3);
  assert.equal(sim2.serial('u1').text, '', 'an unfinished character waits for its other bytes');
  sim2.serial('u1').open();                      // opening the monitor resets an AVR board
  run(sim2, 0.05);
  assert.ok(sim2.serial('u1').text.startsWith('�'), JSON.stringify(sim2.serial('u1').text));
});

test('PWM through a MOSFET module or a motor-driver channel dims an LED in proportion; motors keep the averaged voltage', { skip: skipUnless(['lang', 'devices', 'phys', 'libs']) }, async () => {
  // the averaged half-bridge gave the LED 25 % of 5 V (below its forward voltage): dark at 25 %, full only at 100 %
  const sketch = d => ({ u: `void setup() { pinMode(7, OUTPUT); pinMode(8, OUTPUT); pinMode(9, OUTPUT); digitalWrite(7, HIGH); digitalWrite(8, LOW); analogWrite(9, ${d}); }\nvoid loop() {}\n` });
  const rigs = {
    IRF520: d => RP([['u', 'uno'], ['q', 'mosfet_irf520'], ['r', 'resistor', { R: 220 }], ['l', 'led', { color: 'red' }]],
      [['u.D9', 'q.SIG'], ['u.GND1', 'q.GND'], ['u.5V', 'q.VIN'], ['u.GND2', 'q.GNDP'], ['q.V+', 'r.1'], ['r.2', 'l.A'], ['l.K', 'q.V-']], sketch(d)),
    TB6612: d => RP([['u', 'uno'], ['d', 'tb6612fng'], ['r', 'resistor', { R: 220 }], ['l', 'led', { color: 'red' }]],
      [['u.5V', 'd.VM'], ['u.5V', 'd.VCC'], ['u.GND1', 'd.GND1'], ['u.5V', 'd.STBY'], ['u.D9', 'd.PWMA'], ['u.D7', 'd.AIN1'], ['u.D8', 'd.AIN2'], ['d.AO1', 'r.1'], ['r.2', 'l.A'], ['l.K', 'd.AO2']], sketch(d)),
    L298N: d => RP([['u', 'uno'], ['d', 'l298n', { jumper5V: true }], ['b', 'battery_aa4'], ['r', 'resistor', { R: 470 }], ['l', 'led', { color: 'red' }]],
      [['b.+', 'd.12V'], ['b.-', 'd.GND'], ['u.GND1', 'd.GND'], ['u.D9', 'd.ENA'], ['u.D7', 'd.IN1'], ['u.D8', 'd.IN2'], ['d.OUT1', 'r.1'], ['r.2', 'l.A'], ['l.K', 'd.OUT2']], sketch(d)),
  };
  for (const [name, mk] of Object.entries(rigs)) {
    const led = {};
    for (const d of [64, 128, 255]) {
      const sim = await realSim(true);
      sim.load(mk(d));
      assert.ok(sim.compile().u.ok);
      sim.start(); run(sim, 0.5);
      led[d] = sim.devices.get('l').state;
    }
    assert.ok(led[255].i > 0.007, `${name}: the LED is lit at 100 % (${led[255].i} A)`);
    for (const d of [64, 128]) {
      near(led[d].i, led[255].i * d / 255, 0.03 * led[255].i, `${name} at ${d}/255: average current = duty × ON current`);
      near(led[d].brightness, led[255].brightness * d / 255, 0.05, `${name} at ${d}/255: brightness`);
    }
  }
  // a motor on a TB6612 channel and one on an IRF520 still get the duty-weighted voltage
  const sim = await realSim(true);
  sim.load(RP([['u', 'uno'], ['d', 'tb6612fng'], ['b', 'battery_aa4'], ['m', 'motor_tt'], ['q', 'mosfet_irf520'], ['m2', 'motor_130']],
    [['b.+', 'd.VM'], ['b.-', 'd.GND1'], ['u.5V', 'd.VCC'], ['u.GND1', 'd.GND2'], ['u.5V', 'd.STBY'], ['u.D9', 'd.PWMA'], ['u.D7', 'd.AIN1'], ['u.D8', 'd.AIN2'], ['d.AO1', 'm.M+'], ['m.M-', 'd.AO2'],
      ['u.D10', 'q.SIG'], ['u.GND2', 'q.GND'], ['b.+', 'q.VIN'], ['b.-', 'q.GNDP'], ['q.V+', 'm2.M+'], ['m2.M-', 'q.V-']],
    { u: 'void setup() { pinMode(7, OUTPUT); pinMode(8, OUTPUT); digitalWrite(7, HIGH); digitalWrite(8, LOW); analogWrite(9, 128); analogWrite(10, 128); }\nvoid loop() {}\n' }));
  assert.ok(sim.compile().u.ok);
  sim.start(); run(sim, 1);
  const vb = sim.devices.get('b').state.v;
  assert.ok(vb > 4, `battery ${vb} V`);
  for (const id of ['m', 'm2']) {
    const v = sim.devices.get(id).state.v;
    assert.ok(v > 0.35 * vb && v < 0.6 * vb, `${id}: about half the battery on average (${v} V of ${vb} V)`);
  }
});

test('report: supply-named nets, a tidy pin map, human BOM names and notes, peak and capacitance on power rows', () => {
  const sim = makeSim({}, {});
  sim.load(P([D('u', 'uno'), D('arm', 'arm_4dof'), D('ub', 'ubec'), D('bat', 'pack_18650_2s'), D('o', 'oled_ssd1306', { height: 32 }), D('lcd', 'lcd_i2c', { size: '20x4' }), D('c', 'capacitor', { C: 1000e-6, V: 16 })],
    [['ub:OUT+', 'arm:BASE_VCC'], ['bat:+', 'ub:IN+'], ['bat:-', 'ub:IN-'], ['ub:OUT-', 'arm:BASE_GND'], ['u:GND1', 'arm:BASE_GND'], ['u:GND2', 'o:GND'], ['u:GND3', 'lcd:GND'],
      ['u:D9', 'arm:BASE_SIG'], ['u:SDA', 'o:SDA'], ['u:SCL', 'o:SCL'], ['u:5V', 'o:VCC'], ['u:5V', 'lcd:VCC'], ['c:+', 'ub:OUT+'], ['c:-', 'ub:OUT-'], ['arm:BASE_VCC', 'arm:SHOULDER_VCC']]));
  const rep = sim.report();
  // pins named like everywhere else in the lab (shared/names.js): "<part> · <pin>"
  const label = (dev, pin) => `${sim.devices.get(dev).label} · ${sim.devices.get(dev).def.pinMap[pin].label}`;
  // wiring: the servo rail is named after the UBEC's output (it used to be "Robotic arm … BASE V+"), grounds are GND
  const netOf = id => rep.wiring.find(w => w.id === id).net;
  for (const id of ['w0', 'w12', 'w14']) assert.equal(netOf(id), label('ub', 'OUT+'), id);
  for (const id of ['w2', 'w3', 'w4', 'w5', 'w13']) assert.equal(netOf(id), 'GND', id);
  assert.equal(netOf('w10'), label('u', '5V'), 'the board\'s 5 V rail after the board pin');
  assert.equal(netOf('w7'), label('u', 'D9'), 'a signal after the board pin');
  // pin map: one GND row for the three GND pins, the kit pin without the servo inside it, header pins by kind
  const rows = rep.pins[0].rows;
  const gnd = rows.filter(r => r.pin === 'GND');
  assert.equal(gnd.length, 1, 'GND pins with the same connections merge'); assert.equal(gnd[0].count, 3); assert.equal(gnd[0].caps, 'ground');
  assert.equal(rows.find(r => r.pin === 'D9').to, label('arm', 'BASE_SIG'), 'the kit pin only');
  assert.equal(rows.find(r => r.pin === 'SDA').caps, 'I2C');
  assert.equal(rows.find(r => r.pin === '5V').caps, 'power');
  // BOM: what is in the kit by name, variants in place of the default
  const kit = rep.bom.find(b => b.type === 'arm_4dof');
  assert.equal(kit.notes, `with 3 × ${MODULE.servo_mg996r.name}, 1 × ${MODULE.servo_sg90.name}`);
  for (const b of rep.bom) assert.doesNotMatch(`${b.part} ${b.notes}`, /\b[a-z0-9]+_[a-z0-9_]+\b/, 'no internal ids');
  const oled = rep.bom.find(b => b.type === 'oled_ssd1306').part, lcd = rep.bom.find(b => b.type === 'lcd_i2c').part;
  assert.match(oled, /128×32/); assert.doesNotMatch(oled, /128×64/);
  assert.match(lcd, /20×4/); assert.doesNotMatch(lcd, /16×2/);
  // power rows carry the surge, the capacitance on the rail and the supply's device id
  const ub = rep.power.find(p => p.type === 'ubec');
  assert.equal(ub.dev, 'ub'); near(ub.bulkF, 1000e-6, 1e-12);
  assert.ok(ub.peakA > ub.typA && ub.peakA <= ub.worstA, JSON.stringify(ub));
  assert.ok(rep.power.every(p => typeof p.dev === 'string' && Number.isFinite(p.peakA) && Number.isFinite(p.bulkF)));
  // an LED's cathode on a MOSFET module's V− is not a ground: the net is named after the module's pin
  const s2 = makeSim({}, {});
  s2.load(P([D('u', 'uno'), D('q', 'mosfet_irf520'), D('r', 'resistor', { R: 220 }), D('l', 'led')],
    [['u:D10', 'q:SIG'], ['u:GND1', 'q:GND'], ['u:5V', 'q:VIN'], ['u:GND2', 'q:GNDP'], ['q:V+', 'r:1'], ['r:2', 'l:A'], ['l:K', 'q:V-']]));
  const w2 = s2.report().wiring;
  assert.equal(w2[6].net, `${s2.devices.get('q').label} · ${s2.devices.get('q').def.pinMap['V-'].label}`);
  assert.equal(w2[3].net, 'GND'); assert.equal(w2[4].net, `${s2.devices.get('u').label} · ${s2.devices.get('u').def.pinMap['5V'].label}`);
  // a pin whose label is a bare number says "pin": "Resistor · pin 1", never "Resistor 1"
  assert.equal(w2[4].to, `${s2.devices.get('r').label} · pin 1`);
  assert.equal(w2[5].from, `${s2.devices.get('r').label} · pin 2`);
});

test('checks: a module powered from an output pin set HIGH is powered (weak supply), warned only above the pin rating', () => {
  const mk = (mod, code, wires) => { const sim = makeSim({}, {}); sim.load(P([D('u', 'uno'), D('m', mod)], wires, { u: code })); return sim.checks().filter(c => c.dev === 'm'); };
  const sr04 = [['u:D7', 'm:VCC'], ['u:GND1', 'm:GND'], ['u:D9', 'm:TRIG'], ['u:D10', 'm:ECHO']];
  // D7 HIGH → HC-SR04 VCC (~15 mA): it works, nothing to say
  let cs = mk('hcsr04', 'void setup() { pinMode(7, OUTPUT); digitalWrite(7, HIGH); pinMode(9, OUTPUT); }\nvoid loop() {}', sr04);
  assert.ok(!cs.some(c => /supplies power|not powered|no power/.test(c.msg)), cs.map(c => c.msg).join('\n'));
  // the same pin never set HIGH really is no supply
  cs = mk('hcsr04', 'void setup() { pinMode(7, OUTPUT); pinMode(9, OUTPUT); }\nvoid loop() {}', sr04);
  assert.ok(cs.some(c => /not to anything that supplies power/.test(c.msg)), cs.map(c => c.msg).join('\n'));
  // an MQ-2 (~150 mA heater) on a HIGH pin: powered, but far over the pin's 40 mA
  cs = mk('mq2', 'void setup() { pinMode(7, OUTPUT); digitalWrite(7, HIGH); }\nvoid loop() {}', [['u:D7', 'm:VCC'], ['u:GND1', 'm:GND'], ['u:A0', 'm:AO']]);
  const w = cs.find(c => /powered from D7/.test(c.msg));
  assert.ok(w && w.level === 'warn' && /40 mA/.test(w.msg) && /5V/.test(w.fix), cs.map(c => c.msg).join('\n'));
  assert.ok(!cs.some(c => /supplies power/.test(c.msg)));
});

test('checks: an LED without a resistor overheats within seconds and wears the pin past its maximum (no instant pin death)', () => {
  const sim = makeSim({}, {});
  sim.load(P([D('u', 'uno'), D('l', 'led'), D('l2', 'led')], [['u:D5', 'l:A'], ['l:K', 'u:GND1'], ['u:5V', 'l2:A'], ['l2:K', 'u:GND2']]));
  const cs = sim.checks();
  const a = cs.find(c => c.dev === 'l'), b = cs.find(c => c.dev === 'l2');
  assert.match(a.msg, /no current-limiting resistor/); assert.match(a.msg, /burns out within seconds/); assert.match(a.msg, /D5 is pushed past its 40 mA absolute maximum/);
  assert.doesNotMatch(a.msg, /taking the pin with it|pin (dies|is destroyed)/);
  assert.match(b.msg, /burns out within seconds/); assert.doesNotMatch(b.msg, /pin/, 'an LED on the 5 V rail has no pin to wear');
});

test('solver: a weak current-limited supply into a buck converter and a switched load never shows current flowing back or volts it cannot make', () => {
  // the bench version of the LM2596 case: 5 V supplies limited to 0.1–1 A, a 470 µF output capacitor, the load
  // switched on and off. Newton's answer after 30 iterations used to be half a step short of the converged point
  // (−27 A at the input), and failed steps left kilovolts behind as the next starting point
  const REG = { kind: 'buck', imax: 3, dropout: 1.5, iq: 0.005, uvlo: 4.5, eff: 0.85, rout: 0.03 };
  for (const A of [0.1, 0.3, 0.5, 1]) for (const [vout, R] of [[5, 1.7], [5, 10], [3, 0.5], [3, 100]]) {
    const b = createBench({ ccBlank: 0.02 });
    b.add('s', E => ({ s: E.SUPPLY('+', '-', 5, A, 0.005) })).add('reg', E => ({ r: E.REG('IN', 'OUT', 'GND', { ...REG, vout }) }))
      .add('sw', E => ({ sw: E.SW('1', '2', false) })).add('l', E => E.R('1', '2', R)).add('c', E => E.C('1', '2', 470e-6));
    b.wire('s:+', 'reg:IN').wire('s:-', 'reg:GND').wire('reg:OUT', 'sw:1').wire('sw:2', 'l:1').wire('l:2', 'reg:GND').wire('c:1', 'reg:OUT').wire('c:2', 'reg:GND');
    const tag = `${A} A supply → buck ${vout} V → ${R} Ω`;
    let fails = 0;
    const step = dt => {
      b.solve(dt);
      if (!b.circuit.ok) fails++;
      const g = b.S('reg').get(b.h('reg').r);
      assert.ok(g.iin > -0.05, `${tag}: no current back into the supply (${g.iin} A)`);
      assert.ok(g.vin < 5.05 && g.vout < Math.max(vout, 0) + 0.2, `${tag}: ${g.vin} V in, ${g.vout} V out`);
    };
    for (let k = 0; k < 5; k++) step(0.001);
    b.set(b.h('sw').sw, { on: true });
    for (let k = 0; k < 60; k++) step(k % 5 === 4 ? 0.005 : 0.001);
    b.set(b.h('sw').sw, { on: false });
    for (let k = 0; k < 10; k++) step(0.001);
    assert.equal(fails, 0, `${tag}: every time point settles`);
  }
});
