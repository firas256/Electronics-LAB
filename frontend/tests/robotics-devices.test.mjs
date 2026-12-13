// Robotics Lab — device model tests (R-sim-dev). Small circuits built from the real models with R-sim-core's
// circuit bench (createBench) and a minimal fake ctx; the numbers are checked against datasheet behaviour.
// Run: node tests/robotics-devices.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBench } from '../src/robotics/sim/circuit.js';
import { DEVICES, ENV, REMOTE_KEYS, crc8, dcConstants } from '../src/robotics/sim/devices/index.js';
import { ledWear, LED_WEAR_DEAD } from '../src/robotics/sim/devices/displays.js';
import { MODULE, MODULES, defaultProps } from '../src/robotics/manifest.js';
import { buildNets } from '../src/robotics/sim/nets.js';
import { createRoboticsSim } from '../src/robotics/sim/index.js';
import { logic3v3 } from '../src/robotics/sim/devices/util.js';
import { BOARDS } from '../src/robotics/sim/boards.js';

// ---------- a tiny stand-in for the simulator: devices + wires + 1 ms substeps ----------
function rig(seed = 1) {
  const bench = createBench();
  const devs = new Map(), events = [], drives = new Map(), uart = [];
  const levels = new Map(), sigs = new Map(), wires = [];
  let x = seed;
  const ctx = {
    t: 0, dt: 0.001,
    sim: { devices: devs },
    level: (dev, pin) => (levels.has(`${dev.id}:${pin}`) ? levels.get(`${dev.id}:${pin}`) : null),
    sig: (dev, pin) => sigs.get(`${dev.id}:${pin}`) ?? (levels.has(`${dev.id}:${pin}`) ? { level: levels.get(`${dev.id}:${pin}`), duty: levels.get(`${dev.id}:${pin}`) } : null),
    drive: (dev, pin, s) => drives.set(`${dev.id}:${pin}`, s),
    peers: (dev, pin) => wires.flatMap(([a, b]) => (a === `${dev.id}:${pin}` ? [b] : b === `${dev.id}:${pin}` ? [a] : []))
      .map(k => ({ dev: k.split(':')[0], pin: k.split(':').slice(1).join(':') })),
    dirty() {},
    damage: (dev, msg, o) => events.push({ level: 'error', dev: dev.id, msg, ...o }),
    warn: (dev, msg, o) => events.push({ level: 'warn', dev: dev.id, msg, ...o }),
    info: (dev, msg) => events.push({ level: 'info', dev: dev.id, msg }),
    uartSend: (dev, pin, byte) => uart.push(byte),
    rand: () => { x = (x * 16807) % 2147483647; return x / 2147483647; },
  };
  const r = {
    ctx, devs, events, drives, uart, bench,
    add(id, type, { props = {}, env = {} } = {}) {
      const def = MODULE[type];
      const dev = { id, type, def, props: { ...(def.props || {}), ...props }, label: def.name, kitOf: null, state: {}, drive: {}, phys: {}, env: { ...env }, display: null, status: { powered: false, damaged: null, warn: null }, mcu: null };
      devs.set(id, dev);
      DEVICES[type].init?.(dev, ctx);
      bench.add(id, E => DEVICES[type].build?.(dev, E));
      return dev;
    },
    source(id, build) { bench.add(id, build); return r; },
    wire(a, b) { bench.wire(a, b); wires.push([a, b]); return r; },
    set(key, level, sig) { levels.set(key, level); if (sig) sigs.set(key, sig); else sigs.delete(key); return r; },
    // edge notification like the logic layer gives on a digitalWrite
    edge(id, pin, level) { r.set(`${id}:${pin}`, level); const d = devs.get(id); DEVICES[d.type].onLogic?.(d, pin, level, ctx.t, ctx); return r; },
    run(ms = 1) {
      for (let k = 0; k < ms; k++) {
        ctx.t += 1000;
        for (const d of devs.values()) DEVICES[d.type].step?.(d, ctx.dt, ctx);
        bench.solve(ctx.dt);
        for (const d of devs.values()) DEVICES[d.type].after?.(d, bench.S(d.id), ctx);
      }
      return r;
    },
    S: id => bench.S(id),
    errors: () => events.filter(e => e.level === 'error'),
  };
  return r;
}
const near = (v, want, tol, what) => assert.ok(Math.abs(v - want) <= tol, `${what}: got ${v}, want ${want} ± ${tol}`);
const supply = (r, id, volts, rs = 0.01) => r.source(id, E => ({ v: E.V('+', '-', volts, rs) }));
const vOf = (r, id, a, b) => r.S(id).vd(a, b);
// a HIGH pulse `us` long on a logic input (edges carry their time, like the logic layer's)
const pulseOn = (r, id, pin, us = 5) => { r.edge(id, pin, 1); r.ctx.t += us; r.edge(id, pin, 0); return r; };

// ---------- coverage ----------
test('every non-board module type has a model with info rows, and runs powered without crashing', () => {
  const skip = new Set(['breadboard_half', 'power_rail']);
  const types = MODULES.filter(m => !m.mcu && !skip.has(m.type)).map(m => m.type).filter(t => !['uno', 'nano', 'mega', 'esp32', 'esp32c3', 'esp8266', 'pico'].includes(t));
  for (const type of types) {
    assert.ok(DEVICES[type], `no model for ${type}`);
    const r = rig();
    const dev = r.add('d', type);
    supply(r, 'p', 5);
    for (const p of MODULE[type].pins || []) {
      if (p.kind === 'pwr') r.wire(`d:${p.id}`, 'p:+');
      if (p.kind === 'gnd') r.wire(`d:${p.id}`, 'p:-');
    }
    r.run(20);
    const rows = DEVICES[type].info ? DEVICES[type].info(dev, r.ctx) : [];
    assert.ok(Array.isArray(rows), `${type} info`);
    for (const row of rows) assert.ok(Array.isArray(row) && row.length === 2 && typeof row[0] === 'string', `${type} info row ${JSON.stringify(row)}`);
    const p = DEVICES[type].power?.(dev, r.ctx);
    if (p) assert.ok(['source', 'load', 'regulator'].includes(p.role) && Number.isFinite(p.v) && Number.isFinite(p.i), `${type} power row`);
  }
  for (const [type, list] of Object.entries(ENV)) { assert.ok(DEVICES[type], `ENV for unknown ${type}`); for (const e of list) assert.ok(e.k && e.label && e.kind); }
});

// ---------- LEDs ----------
test('LED with its 220 Ω resistor from 5 V: ~13–14 mA, lit; without a resistor it burns', () => {
  let r = rig();
  const led = r.add('led', 'led', { props: { color: 'red' } });
  r.add('r', 'resistor', { props: { R: 220 } });
  supply(r, 'p', 5).wire('p:+', 'r:1').wire('r:2', 'led:A').wire('led:K', 'p:-').run(5);
  near(led.state.i, 0.0136, 0.0015, 'LED current');
  assert.ok(led.state.on && led.state.brightness > 0.8, 'LED lit');
  assert.equal(r.errors().length, 0);

  // straight across a stiff 5 V supply the diode passes amps, far beyond any rating: gone within milliseconds
  r = rig();
  const bad = r.add('led', 'led');
  supply(r, 'p', 5).wire('p:+', 'led:A').wire('led:K', 'p:-').run(300);
  assert.ok(bad.status.damaged, 'LED straight across 5 V burns out');
  assert.match(r.errors()[0].fix, /resistor/i);
});

// R5: an LED used to burn out 0.3 s after its current passed 60 mA. A real 5 mm LED (20 mA typical, 30 mA continuous,
// 100 mA at 1/10 duty) with no resistor on a 5 V pin glows for seconds before it dies, longer the less it is
// overdriven: it now heats and wears like a board pin (boards.js pinWear).
const ledLife = (mA, { duty = 1, peakmA = mA / duty, iMax, iPulse, secs = 7200 } = {}) => {
  const w = { heat: 0, wear: 0, overT: 0 };
  for (let k = 1; k <= secs * 1000; k++) if (ledWear(w, mA / 1000, peakmA / 1000, duty, 0.001, iMax, iPulse)) return k / 1000;
  return Infinity;
};
test('LED wear law: about 87 mA burns a 5 mm LED in 3–10 s, 200 mA in well under a second, a short blip does nothing', () => {
  const t87 = ledLife(87), t200 = ledLife(200), t60 = ledLife(60), t45 = ledLife(45);
  assert.ok(t87 >= 3 && t87 <= 10, `87 mA (no resistor on an Uno pin): ${t87} s`);
  assert.ok(t200 < 0.2, `200 mA: ${t200} s`);
  assert.ok(t60 > 30 && t60 < 120, `60 mA: ${t60} s`);
  assert.ok(t45 > 120, `45 mA: ${t45} s`);
  assert.ok(ledLife(87) < ledLife(70) && ledLife(150) < ledLife(100), 'more current, shorter life');
  assert.equal(ledLife(30, { secs: 3600 }), Infinity, 'its 30 mA continuous rating is safe');
  assert.equal(ledLife(10, { duty: 0.1, peakmA: 100, secs: 600 }), Infinity, 'the datasheet pulse rating: 100 mA at 1/10 duty');
  assert.ok(ledLife(30, { duty: 0.1, peakmA: 300, secs: 600 }) < 60, '300 mA pulses wear it out even at 10 % duty');
  // the circuit at switch-on can show a few milliseconds of high current; the die has no time to heat
  const w = { heat: 0, wear: 0, overT: 0 };
  for (let k = 0; k < 3; k++) assert.equal(ledWear(w, 0.3, 0.3, 1, 0.001), false);
  for (let k = 0; k < 1000; k++) ledWear(w, 0.006, 0.006, 1, 0.001);
  assert.ok(w.wear < LED_WEAR_DEAD / 100, `a 3 ms blip of 300 mA uses up ${w.wear} of ${LED_WEAR_DEAD}`);
  // the KY-008's laser diode against its own ~40 mA: fine at its 30 mA, dies from a 12 V supply (~100 mA) in seconds
  assert.equal(ledLife(30, { iMax: 0.04, iPulse: 0.08, secs: 600 }), Infinity);
  const tLaser = ledLife(100, { iMax: 0.04, iPulse: 0.08 });
  assert.ok(tLaser > 3 && tLaser < 30, `laser at 100 mA: ${tLaser} s`);
});

test('LED with no resistor on an Uno pin: glows for seconds with a warning, then burns out; the pin survives', () => {
  const sim = fullSim([['u', 'uno', { usb: true }], ['led', 'led', { color: 'red' }]], [['u:D13', 'led:A'], ['led:K', 'u:GND1']],
    { u: 'void setup() { pinMode(13, OUTPUT); digitalWrite(13, HIGH); }\nvoid loop() {}\n' });
  const led = sim.devices.get('led'), uno = sim.devices.get('u');
  runSim(sim, 2);
  assert.ok(!led.status.damaged && led.state.on, 'still lit after 2 s');
  near(led.state.i, 0.087, 0.006, 'LED current (A)');
  assert.ok(sim.events.some(e => e.level === 'warn' && /^87 mA through the LED — its limit is 20 mA \(30 mA absolute\): it overheats and wears out\.$/.test(e.msg)), 'warned');
  runSim(sim, 8);
  const burnt = sim.events.find(e => e.level === 'error' && e.dev === 'led');
  assert.ok(burnt && burnt.t >= 3 && burnt.t <= 10, `burnt out at ${burnt?.t} s`);
  assert.match(burnt.msg, /^The LED burnt out after \d s at 87 mA: it is made for 20 mA \(30 mA at most\)/);
  assert.match(burnt.fix, /220–330 Ω resistor/);
  assert.ok(!led.state.on && led.state.i < 1e-4, 'dark and open once burnt');
  assert.deepEqual(DEVICES.led.info(led, {}).find(r => r[0] === 'Brightness'), ['Brightness', 'burnt out']);
  assert.equal(uno.mcu.hal.pins[13].dead, false, 'D13 wears out more slowly (~30 s at 87 mA): the LED goes first');
  assert.equal(uno.status.damaged, null);
});

// R6: a blinking LED with no resistor said "burnt out after 0.2 s at 87 mA" after 10 s of blinking: the time over the
// limit started again at every OFF phase. The message now gives the time over the limit added up across the ON
// phases (and across PWM), and how long the switching took.
test('LED blinking with no resistor: the burn-out message adds up the time over its limit across the blinks', () => {
  const sim = fullSim([['u', 'uno', { usb: true }], ['led', 'led', { color: 'red' }]], [['u:D13', 'led:A'], ['led:K', 'u:GND1']],
    { u: 'void setup() { pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, HIGH); delay(500); digitalWrite(13, LOW); delay(500); }\n' });
  runSim(sim, 15);
  const burnt = sim.events.find(e => e.level === 'error' && e.dev === 'led');
  assert.ok(burnt && burnt.t >= 6 && burnt.t <= 15, `burnt out at ${burnt?.t} s (about twice a steady LED's time)`);
  const m = /^The LED burnt out at 87 mA after (\d+) s over its limit in total \(spread over (\d+) s of switching on and off\): it is made for 20 mA/.exec(burnt.msg);
  assert.ok(m, burnt.msg);
  assert.ok(+m[1] >= 3 && +m[1] <= 8, `${m[1]} s over the limit: about the time a steady LED lasts`);
  near(+m[2], burnt.t, 1.5, 'the switching took the whole run (s)');
  // the wear law on its own: 87 mA for 0.5 s, off for 0.5 s, and the same current as 50 % PWM: the time over the
  // limit adds up across the phases
  const w = { heat: 0, wear: 0, overT: 0 };
  let k = 0;
  while (!ledWear(w, (k % 1000) < 500 ? 0.087 : 0, (k % 1000) < 500 ? 0.087 : 0, 1, 0.001) && k < 60000) k++;
  assert.ok(w.overT < 0.6 && w.hotT > 3 && w.span > 2 * w.hotT - 1, `blink: ${JSON.stringify(w)}`);
  const p = { heat: 0, wear: 0, overT: 0 };
  for (k = 0; k < 2000; k++) ledWear(p, 0.06, 0.12, 0.5, 0.001);
  near(p.hotT, 2, 0.01, 'PWM over its limit the whole time (s)');
});

test('RGB LED module and KY-008 laser wear out the same way: fine from 5 V, burnt by a 12 V supply', () => {
  const r = rig();
  const rgb = r.add('rgb', 'rgb_led');
  supply(r, 'v12', 12).wire('v12:+', 'rgb:R').wire('v12:-', 'rgb:GND');
  supply(r, 'v5', 5).wire('v5:+', 'rgb:G').wire('v5:-', 'rgb:GND');
  r.run(2000);
  assert.ok(rgb.state.i3[0] > 0.055 && rgb.state.i3[0] < 0.075, `red die from 12 V through 150 Ω: ${rgb.state.i3[0]} A`);
  near(rgb.state.i3[1], 0.013, 0.003, 'green die from 5 V (A)');
  assert.equal(rgb.status.damaged, null, 'survives the first seconds');
  assert.match(rgb.status.warn ?? '', /through the RGB module's red LED — its limit is 20 mA/);
  r.run(40000);
  const errs = r.errors();
  assert.equal(errs.length, 1, JSON.stringify(errs));
  assert.match(errs[0].msg, /^The red LED inside the RGB module burnt out after \d+ s at \d+ mA/);
  assert.match(errs[0].fix, /150 Ω resistors suit 3\.3–5 V/);
  assert.ok(rgb.state.i3[0] < 1e-4 && rgb.state.rgb[0] === 0, 'the red die is open');
  near(rgb.state.i3[1], 0.013, 0.003, 'the green die still works (A)');
  assert.ok(rgb.state.rgb[1] > 0.5);
  assert.deepEqual(DEVICES.rgb_led.info(rgb, {}).map(x => x[0] + ' ' + x[1]).slice(0, 1), ['Red burnt out']);

  const mk = volts => {
    const q = rig();
    const las = q.add('las', 'laser_ky008');
    supply(q, 'p', volts).wire('p:+', 'las:S').wire('p:-', 'las:-').run(1000);
    const i = las.state.i;
    q.run(39000);
    return { q, las, i };
  };
  const ok = mk(5);
  near(ok.i, 0.029, 0.005, 'laser current from 5 V (A)');
  assert.ok(ok.las.state.on && !ok.las.status.damaged, 'still on after 40 s');
  assert.deepEqual(ok.q.events.filter(e => e.level !== 'info'), [], 'no warnings at 5 V');
  const hot = mk(12);
  near(hot.i, 0.092, 0.01, 'laser current from 12 V (A)');
  assert.ok(hot.las.status.damaged, 'burnt from 12 V (~90 mA) within 40 s');
  assert.match(hot.q.errors()[0].msg, /^The laser diode burnt out after \d+ s at \d+ mA: it is made for about 30 mA \(40 mA at most\)\.$/);
  assert.ok(!hot.las.state.on && hot.las.state.brightness === 0);
});

// ---------- motor drivers ----------
test('L298N: output ≈ VS − 2.5 V at ~1 A (datasheet saturation voltages), its 5 V regulator feeds the logic', () => {
  // L298 datasheet, typical: VCEsat(H) 1.35 V + VCEsat(L) 1.2 V = 2.55 V at 1 A; 2.0 + 1.7 = 3.7 V at 2 A.
  // (R4: this test expected VS − 2 V, the hobby rule of thumb; the model lost only 2.0 V at 1 A and 2.5 V at 2 A.)
  const r = rig();
  const drv = r.add('drv', 'l298n', { props: { jumper5V: true, enaJumper: true } });
  supply(r, 'vs', 12).wire('vs:+', 'drv:12V').wire('vs:-', 'drv:GND');
  r.add('load', 'resistor', { props: { R: 10 } });
  r.wire('drv:OUT1', 'load:1').wire('load:2', 'drv:OUT2');
  r.set('drv:IN1', 1).set('drv:IN2', 0).run(10);
  const vout = vOf(r, 'drv', 'OUT1', 'OUT2'), i1 = vout / 10;
  near(12 - vout, 1.35 + 1.2 + (i1 - 1) * (0.65 + 0.5), 0.05, `total drop at ${i1.toFixed(2)} A`);
  near(vout, 9.5, 0.15, 'L298N output across 10 Ω');
  const r2 = rig();
  r2.add('drv', 'l298n', { props: { jumper5V: true, enaJumper: true } });
  supply(r2, 'vs', 12).wire('vs:+', 'drv:12V').wire('vs:-', 'drv:GND');
  r2.add('load', 'resistor', { props: { R: 4.15 } });
  r2.wire('drv:OUT1', 'load:1').wire('load:2', 'drv:OUT2');
  r2.set('drv:IN1', 1).set('drv:IN2', 0).run(10);
  const v2 = vOf(r2, 'drv', 'OUT1', 'OUT2');
  near(v2 / 4.15, 2, 0.05, 'about 2 A');
  near(12 - v2, 2.0 + 1.7 + (v2 / 4.15 - 2) * (0.65 + 0.5), 0.05, 'total drop at 2 A');
  near(drv.state.v5, 5, 0.1, '78M05 output');
  r.set('drv:IN1', 0).set('drv:IN2', 1).run(3);
  near(vOf(r, 'drv', 'OUT1', 'OUT2'), -vout, 0.05, 'reverse');
  r.set('drv:IN1', 1).set('drv:IN2', 1).run(3);
  near(vOf(r, 'drv', 'OUT1', 'OUT2'), 0, 0.05, 'brake');
});

test('TB6612FNG: MOSFET bridge has almost no drop; STBY low = standby', () => {
  const r = rig();
  r.add('drv', 'tb6612fng');
  supply(r, 'vm', 12).wire('vm:+', 'drv:VM').wire('vm:-', 'drv:GND1');
  supply(r, 'lg', 5).wire('lg:+', 'drv:VCC').wire('lg:-', 'drv:GND2').wire('drv:GND2', 'drv:GND1');
  r.add('load', 'resistor', { props: { R: 12 } });
  r.wire('drv:AO1', 'load:1').wire('load:2', 'drv:AO2');
  r.set('drv:STBY', 1).set('drv:AIN1', 1).set('drv:AIN2', 0).set('drv:PWMA', 1).run(10);
  const v = vOf(r, 'drv', 'AO1', 'AO2');
  assert.ok(12 - v < 0.6 && v > 11.3, `TB6612 output ${v}`);
  r.set('drv:PWMA', 1, { level: 1, duty: 0.5, freq: 490 }).run(3);
  near(vOf(r, 'drv', 'AO1', 'AO2'), v / 2, 0.3, 'PWM 50 % averages to half');
  r.set('drv:STBY', 0).run(3);
  near(vOf(r, 'drv', 'AO1', 'AO2'), 0, 0.01, 'standby');
});

test('DRV8833 sleeps without EEP; DC motor sees back-EMF from the mechanics', () => {
  const r = rig();
  const drv = r.add('drv', 'drv8833', { props: { eepJumper: false } });
  const m = r.add('m', 'motor_tt');
  supply(r, 'b', 6).wire('b:+', 'drv:VCC').wire('b:-', 'drv:GND').wire('drv:OUT1', 'm:M+').wire('drv:OUT2', 'm:M-');
  r.set('drv:IN1', 1).set('drv:IN2', 0).run(5);
  assert.ok(drv.state.sleep && Math.abs(m.drive.v) < 0.01, 'asleep with EEP low');
  r.set('drv:EEP', 1).run(5);
  const k = dcConstants(MODULE.motor_tt.spec);
  near(m.drive.i, 6 / (k.R + 0.36), 0.15, 'stall current (rotor held)');
  m.phys.motorOmega = MODULE.motor_tt.spec.noLoadRpm * MODULE.motor_tt.spec.gear * 2 * Math.PI / 60;
  r.run(3);
  assert.ok(m.drive.i < 0.4, `running motor draws less (${m.drive.i} A)`);
});

test('A4988: STEP edges move the coil currents through the microstep table at the current limit', () => {
  const r = rig();
  const drv = r.add('drv', 'a4988', { props: { currentLimit: 1 } });
  const mot = r.add('mot', 'stepper_nema17');
  supply(r, 'vm', 12).wire('vm:+', 'drv:VMOT').wire('vm:-', 'drv:GND1');
  supply(r, 'lg', 5).wire('lg:+', 'drv:VDD').wire('lg:-', 'drv:GND2').wire('drv:GND2', 'drv:GND1');
  r.wire('drv:1A', 'mot:A+').wire('drv:1B', 'mot:A-').wire('drv:2A', 'mot:B+').wire('drv:2B', 'mot:B-');
  r.set('drv:RST', 1).set('drv:SLP', 1).set('drv:EN', 0).set('drv:DIR', 1).set('drv:MS1', 0).set('drv:MS2', 0).set('drv:MS3', 0).run(10);
  near(mot.drive.ia, 0.707, 0.03, 'home: coil A at 70.7 %');
  near(mot.drive.ib, 0.707, 0.03, 'home: coil B at 70.7 %');
  pulseOn(r, 'drv', 'STEP').run(5);                        // (a real pulse: the A4988 needs ≥ 1 µs HIGH)
  assert.equal(drv.state.elecSteps, 1);
  near(mot.drive.ia, -0.707, 0.03, 'full step (two coils on): coil A −70.7 %');
  near(mot.drive.ib, 0.707, 0.03, 'full step: coil B +70.7 %');
  pulseOn(r.set('drv:MS1', 1).run(2), 'drv', 'STEP').run(5);
  assert.equal(drv.state.elecSteps, 1.5);
  near(mot.drive.ia, -1, 0.03, 'half step: coil A at the full 1 A limit');
  near(mot.drive.ib, 0, 0.03, 'half step: coil B off');
  assert.ok(drv.state.ivm < 0.5, `chopper draws less than the coil current from VMOT (${drv.state.ivm} A)`);
  near(mot.drive.vSupply, 12, 0.2, 'stepper sees the VMOT bridge voltage');
});

// ---------- regulators and batteries ----------
test('LM2596: input current follows from its efficiency', () => {
  const r = rig();
  const reg = r.add('reg', 'lm2596', { props: { vout: 5 } });
  r.add('load', 'resistor', { props: { R: 5 } });
  supply(r, 'in', 12).wire('in:+', 'reg:IN+').wire('in:-', 'reg:IN-').wire('reg:OUT+', 'load:1').wire('load:2', 'reg:OUT-').run(10);
  near(reg.state.vout, 5, 0.05, 'output');
  near(reg.state.iout, 1, 0.02, 'load current');
  const eff = reg.state.vout * reg.state.iout / (reg.state.vin * reg.state.iin);
  assert.ok(eff > 0.8 && eff < 0.92, `efficiency ${eff}`);
  near(reg.state.iin, 5 / (12 * eff), 0.01, 'input current');
});

test('AMS1117: 3.3 V from 5 V, drops out from a 4 V input', () => {
  const r = rig();
  const reg = r.add('reg', 'ams1117');
  r.add('load', 'resistor', { props: { R: 10 } });
  supply(r, 'in', 5).wire('in:+', 'reg:VIN').wire('in:-', 'reg:GND').wire('reg:VOUT', 'load:1').wire('load:2', 'reg:GND').run(5);
  near(reg.state.vout, 3.3, 0.03, 'regulating');
  near(reg.state.iin, reg.state.iout + 0.005, 0.002, 'linear: input current = output current + Iq');
  r.bench.set(r.bench.h('in').v, { volts: 4.0 });
  r.run(5);
  near(reg.state.vout, 2.9, 0.1, 'dropout output');
  assert.ok(r.events.some(e => /too low/.test(e.msg)), 'dropout warning');
});

test('TP4056: 1 A constant-current charge, then cuts off when the cell is full', () => {
  let r = rig();
  const chg = r.add('chg', 'tp4056', { props: { usb: true } });
  const cell = r.add('cell', 'cell_18650', { props: { charge: 0.5 } });
  r.wire('chg:B+', 'cell:+').wire('chg:B-', 'cell:-').run(20);
  near(chg.state.ichg, 1.0, 0.03, 'CC charge current');
  assert.equal(chg.state.phase, 'cc');
  assert.ok(cell.state.i < -0.9, 'current flows into the cell');

  r = rig();
  const chg2 = r.add('chg', 'tp4056', { props: { usb: true } });
  r.add('cell', 'cell_18650', { props: { charge: 1 } });
  r.wire('chg:B+', 'cell:+').wire('chg:B-', 'cell:-').run(800);
  assert.equal(chg2.state.phase, 'done');
  assert.ok(Math.abs(chg2.state.ichg) < 0.005, `no charge current when full (${chg2.state.ichg})`);
});

test('TP4056 protection cuts OUT on a short; batteries sag under load by I·R', () => {
  let r = rig();
  const chg = r.add('chg', 'tp4056', { props: { usb: false } });
  r.add('cell', 'cell_18650', { props: { charge: 0.8 } });
  r.add('short', 'resistor', { props: { R: 0.5 } });
  // ~7 A: an over-current for the DW01, which trips after its ~10 ms detection delay (R4: it used to trip on one 1 ms
  // sample, so a motor's start-up surge cut the output; this test checked at 5 ms, before the real chip reacts)
  r.wire('chg:B+', 'cell:+').wire('chg:B-', 'cell:-').wire('chg:OUT+', 'short:1').wire('short:2', 'chg:OUT-').run(5);
  assert.equal(chg.state.prot, null, 'not yet after 5 ms');
  r.run(10);
  assert.equal(chg.state.prot, 'over');
  near(chg.state.iout, 0, 0.01, 'output cut off');

  r = rig();
  const bat = r.add('bat', 'battery_9v');
  r.source('load', E => ({ r: E.R('1', '2', 20) }));
  r.wire('bat:+', 'load:1').wire('load:2', 'bat:-').run(5);
  const sag = bat.state.ocv - bat.state.v;
  near(sag, bat.state.i * bat.state.r, 0.01, 'sag = I · R_internal');
  assert.ok(sag > 0.5, `a 9 V battery sags noticeably at ${bat.state.i.toFixed(2)} A (${sag.toFixed(2)} V)`);
  const soc0 = bat.state.soc;
  r.run(1000);
  near(soc0 - bat.state.soc, bat.state.i / (500 * 3.6), 2e-5, 'charge counted (1 s)');
});

// ---------- servos ----------
test('servo SIG decoding: 1500 µs pulses → drive.pulseUs, analogWrite PWM rejected', () => {
  const r = rig();
  const s = r.add('s', 'servo_sg90');
  supply(r, 'p', 5).wire('p:+', 's:VCC').wire('p:-', 's:GND');
  r.set('s:SIG', 1, { level: 1, duty: 0.075, freq: 50, pulseUs: 1500, periodUs: 20000 }).run(5);
  assert.equal(s.drive.pulseUs, 1500);
  near(s.drive.vSupply, 5, 0.05, 'vSupply');
  s.phys.iDemand = 0.5;
  r.run(3);
  near(s.state.i, 0.5, 0.05, 'supply current follows the mechanics');
  r.set('s:SIG', 1, { level: 1, duty: 0.5, freq: 490, pulseUs: 1020, periodUs: 2040 }).run(2);
  assert.equal(s.drive.pulseUs, null);
  assert.ok(r.events.some(e => /Servo library/.test(e.fix || '')));
});

// ---------- I2C devices ----------
test('MPU6050: WHO_AM_I 0x68, asleep after reset until PWR_MGMT_1 is cleared', () => {
  const r = rig();
  const m = r.add('imu', 'mpu6050', { env: { az: 1 } });
  supply(r, 'p', 5).wire('p:+', 'imu:VCC').wire('p:-', 'imu:GND').run(5);
  const I = DEVICES.mpu6050.i2c;
  assert.equal(I.addr(m), 0x68);
  I.write(m, [0x75], r.ctx); assert.deepEqual(I.read(m, 1, r.ctx), [0x68]);
  I.write(m, [0x6b], r.ctx); assert.equal(I.read(m, 1, r.ctx)[0] & 0x40, 0x40, 'sleep bit set at reset');
  I.write(m, [0x3b], r.ctx); assert.deepEqual(I.read(m, 6, r.ctx), [0, 0, 0, 0, 0, 0], 'no data while asleep');
  I.write(m, [0x6b, 0x00], r.ctx);
  I.write(m, [0x3b], r.ctx);
  const b = I.read(m, 14, r.ctx), az = ((b[4] << 8 | b[5]) << 16) >> 16;
  near(az / 16384, 1, 0.06, 'az in g');
  const temp = (((b[6] << 8 | b[7]) << 16) >> 16) / 340 + 36.53;
  near(temp, 27, 1, 'temperature');
});

test('PCA9685: prescale 121 gives 50 Hz and a 1.5 ms pulse on the channel pin', () => {
  const r = rig();
  const p = r.add('pca', 'pca9685');
  supply(r, 'p', 5).wire('p:+', 'pca:VCC').wire('p:-', 'pca:GND').wire('p:+', 'pca:V+').run(3);
  const I = DEVICES.pca9685.i2c;
  I.write(p, [0x00, 0x10], r.ctx);            // sleep
  I.write(p, [0xfe, 121], r.ctx);             // prescale
  I.write(p, [0x00, 0x20], r.ctx);            // wake, auto-increment
  I.write(p, [0x06, 0, 0, 307 & 0xff, 307 >> 8], r.ctx);
  const s = r.drives.get('pca:PWM0');
  near(s.freq, 50.03, 0.05, 'frequency');
  near(s.pulseUs, 1500, 5, 'pulse width');
  r.run(2);
  const servo = r.add('sv', 'servo_sg90');
  assert.ok(servo);
});

test('SSD1306: charge pump + display on, a data byte lights pixel (0, 0)', () => {
  const r = rig();
  const o = r.add('oled', 'oled_ssd1306');
  supply(r, 'p', 3.3).wire('p:+', 'oled:VCC').wire('p:-', 'oled:GND').run(3);
  const I = DEVICES.oled_ssd1306.i2c;
  I.write(o, [0x00, 0xae, 0xa8, 63, 0xd3, 0, 0x40, 0x8d, 0x14, 0x20, 0x00, 0xa1, 0xc8, 0xda, 0x12, 0x81, 0xcf, 0xa4, 0xa6, 0xaf], r.ctx);
  I.write(o, [0x00, 0x21, 0, 127, 0x22, 0, 7], r.ctx);
  const page = new Array(1025).fill(0); page[0] = 0x40; page[1] = 0x01;
  I.write(o, page, r.ctx);
  r.run(2);
  assert.equal(o.display.on, true);
  assert.equal(o.display.data[0], 1, 'pixel (0,0) on');
  assert.equal(o.display.data.reduce((a, b) => a + b, 0), 1, 'only that pixel');
  const v0 = o.display.version;
  I.write(o, [0x00, 0x8d, 0x10], r.ctx); r.run(1);
  assert.equal(o.display.on, false, 'charge pump off → dark');
  assert.ok(o.display.version > v0);
});

test('LCD I2C backpack: LiquidCrystal_I2C byte stream shows "Hi"', () => {
  const r = rig();
  const lcd = r.add('lcd', 'lcd_i2c');
  supply(r, 'p', 5).wire('p:+', 'lcd:VCC').wire('p:-', 'lcd:GND').run(60);
  const I = DEVICES.lcd_i2c.i2c, BL = 0x08, EN = 0x04, RS = 0x01;
  const tx = b => { I.write(lcd, [b], r.ctx); r.ctx.t += 100; };
  const nibble = (n, rs = 0) => { const b = (n << 4) | BL | rs; tx(b); tx(b | EN); tx(b); };
  const cmd = (c, rs = 0) => { nibble(c >> 4, rs); nibble(c & 15, rs); r.ctx.t += 60; };
  nibble(3); r.ctx.t += 4500; nibble(3); r.ctx.t += 4500; nibble(3); r.ctx.t += 200; nibble(2);
  cmd(0x28); cmd(0x0c); cmd(0x01); r.ctx.t += 2000; cmd(0x06);
  cmd(0x48, RS); cmd(0x69, RS);
  r.run(1);
  assert.equal(lcd.display.text[0].slice(0, 2), 'Hi');
  assert.equal(lcd.display.backlight, true);
  assert.equal(lcd.display.on, true);
});

test('INA219: current register matches the current flowing through the shunt', () => {
  const r = rig();
  const ina = r.add('ina', 'ina219');
  r.add('load', 'resistor', { props: { R: 10 } });
  supply(r, 'lg', 5).wire('lg:+', 'ina:VCC').wire('lg:-', 'ina:GND');
  supply(r, 'bus', 12).wire('bus:+', 'ina:VIN+').wire('ina:VIN-', 'load:1').wire('load:2', 'bus:-').wire('bus:-', 'lg:-').run(5);
  const I = DEVICES.ina219.i2c;
  I.write(ina, [0x05, 0x10, 0x00], r.ctx);    // calibration 4096 → current LSB 0.1 mA with the 0.1 Ω shunt
  I.write(ina, [0x04], r.ctx);
  const b = I.read(ina, 2, r.ctx), raw = ((b[0] << 8 | b[1]) << 16) >> 16;
  const iCircuit = r.S('load').i(r.bench.h('load')?.r) || ina.state.iload;
  near(raw * 1e-4, ina.state.iload, 0.002, 'register vs model');
  near(ina.state.iload, 12 / 10.1, 0.01, 'circuit current through 10 Ω + 0.1 Ω shunt');
  assert.ok(Number.isFinite(iCircuit));
  I.write(ina, [0x02], r.ctx);
  const bb = I.read(ina, 2, r.ctx), bus = ((bb[0] << 8 | bb[1]) >> 3) * 0.004;
  near(bus, 12 * 10 / 10.1, 0.02, 'bus voltage at VIN−');
});

// ---------- timing protocols ----------
test('HC-SR04: echo lasts 58 µs per cm', () => {
  const r = rig();
  const s = r.add('us', 'hcsr04', { env: { distanceMm: 1000, tempC: 20 } });
  supply(r, 'p', 5).wire('p:+', 'us:VCC').wire('p:-', 'us:GND').run(3);
  r.edge('us', 'TRIG', 1); r.ctx.t += 10; r.edge('us', 'TRIG', 0);
  const p = DEVICES.hcsr04.pulse(s, 'ECHO', 1, 1e6, r.ctx);
  near(p.us / 100, 58.2, 0.3, 'µs per cm');
  near(p.waitUs, 450, 1, 'echo starts ~450 µs after the trigger');
  r.run(3);
  assert.equal(r.drives.get('us:ECHO')?.level, 1, 'ECHO high during the echo');
  r.run(5);
  assert.equal(r.drives.get('us:ECHO')?.level, 0, 'ECHO low after the echo');
  // a 5 µs trigger is too short
  r.edge('us', 'TRIG', 1); r.ctx.t += 5; r.edge('us', 'TRIG', 0);
  assert.equal(DEVICES.hcsr04.pulse(s, 'ECHO', 1, 1e6, r.ctx), 0);
});

test('DS18B20: no answer without a pull-up; with 4.7 kΩ it converts and the CRCs check', () => {
  let r = rig();
  let ds = r.add('ds', 'ds18b20', { env: { tempC: 23.5 } });
  supply(r, 'p', 5).wire('p:+', 'ds:VDD').wire('p:-', 'ds:GND').run(3);
  const P = (op, ex = {}) => DEVICES.ds18b20.proto(ds, 'onewire', { op, ...ex }, r.ctx);
  assert.equal(P('reset'), false, 'no presence pulse without a pull-up');
  assert.ok(r.events.some(e => /pull-up/.test(e.msg)));

  r = rig();
  ds = r.add('ds', 'ds18b20', { env: { tempC: 23.5 } });
  r.add('pu', 'resistor', { props: { R: 4700 } });
  supply(r, 'p', 5).wire('p:+', 'ds:VDD').wire('p:-', 'ds:GND').wire('pu:1', 'ds:VDD').wire('pu:2', 'ds:DQ').run(3);
  assert.equal(P('reset'), true);
  P('write', { bytes: [0x33] });
  const rom = P('read', { n: 8 });
  assert.equal(rom[0], 0x28); assert.equal(crc8(rom.slice(0, 7)), rom[7]);
  P('reset'); P('write', { bytes: [0xcc, 0xbe] });
  let sp = P('read', { n: 9 });
  assert.equal(((sp[1] << 8) | sp[0]) / 16, 85, 'power-on value is 85 °C');
  P('reset'); P('write', { bytes: [0xcc, 0x44] });
  assert.deepEqual(P('read', { n: 1, bits: true }), [0], 'busy while converting');
  r.run(760);
  P('reset'); P('write', { bytes: [0xcc, 0xbe] });
  sp = P('read', { n: 9 });
  assert.equal(crc8(sp.slice(0, 8)), sp[8]);
  near(((sp[1] << 8) | sp[0]) / 16, 23.5, 0.5, 'temperature');
  // SEARCH ROM with single-bit slots finds the same ROM
  P('reset'); P('write', { bytes: [0xf0] });
  const found = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 64; i++) {
    const [b, nb] = P('read', { n: 2, bits: true });
    assert.equal(b ^ nb, 1);
    found[i >> 3] |= b << (i & 7);
    P('write', { bits: [b] });
  }
  assert.deepEqual(found, rom);
});

test('DHT22: answers every 2 s with env values; a DHT11 read of DHT22 bytes is nonsense', () => {
  const r = rig();
  const d = r.add('dht', 'dht22', { env: { tempC: 24.3, humidity: 51 } });
  supply(r, 'p', 5).wire('p:+', 'dht:VCC').wire('p:-', 'dht:GND').run(2100);
  const v = DEVICES.dht22.proto(d, 'dht', { type: 22 }, r.ctx);
  near(v.t, 24.3, 0.6, 'temperature'); near(v.h, 51, 3, 'humidity');
  assert.equal(DEVICES.dht22.proto(d, 'dht', { type: 22 }, r.ctx), null, 'too soon');
  r.run(2010);
  const w = DEVICES.dht22.proto(d, 'dht', { type: 11 }, r.ctx);
  assert.ok(Math.abs(w.h - 51) > 10, 'wrong type decodes garbage');
});

test('HX711 + load cell: reading scales with the load (1 mV/V, gain 128)', () => {
  const r = rig();
  const hx = r.add('hx', 'hx711');
  const lc = r.add('lc', 'load_cell', { props: { capacityKg: 5 }, env: { loadKg: 0 } });
  supply(r, 'p', 5).wire('p:+', 'hx:VCC').wire('p:-', 'hx:GND');
  r.wire('hx:E+', 'lc:RED').wire('hx:E-', 'lc:BLK').wire('hx:A+', 'lc:GRN').wire('hx:A-', 'lc:WHT').run(500);
  const read = () => DEVICES.hx711.proto(hx, 'hx711', { gain: 128 }, r.ctx);
  const zero = read();
  lc.env.loadKg = 5; r.run(120);
  const full = read();
  // full scale ±0.5·AVDD/128 = ±2^23 counts; 1 mV/V of AVDD → (0.001·AVDD)/(0.5·AVDD/128)·2^23 counts
  near((full - zero) / (0.001 / (0.5 / 128) * 2 ** 23), 1, 0.02, 'span');
  near(hx.state.avdd, 4.3, 0.05, 'excitation');
});

test('IR receiver: remote key → NEC frame after 67.5 ms on the ir protocol', () => {
  const r = rig();
  const ir = r.add('ir', 'ir_receiver');
  supply(r, 'p', 5).wire('p:+', 'ir:VCC').wire('p:-', 'ir:GND').run(2);
  assert.ok(DEVICES.ir_receiver.remote(ir, 'CH-', r.ctx));
  assert.equal(DEVICES.ir_receiver.proto(ir, 'ir', { op: 'poll' }, r.ctx), null, 'not complete yet');
  r.run(70);
  const f = DEVICES.ir_receiver.proto(ir, 'ir', { op: 'poll' }, r.ctx);
  assert.deepEqual(f, { protocol: 'NEC', address: 0, command: 0x45, raw: 0xba45ff00, repeat: false });
  assert.equal(REMOTE_KEYS.length, 21);
});

test('KY-040: one click clockwise plays CLK then DT edges spaced in time', () => {
  const r = rig();
  const enc = r.add('enc', 'encoder_ky040');
  supply(r, 'p', 5).wire('p:+', 'enc:+').wire('p:-', 'enc:GND').run(2);
  const lv = () => [vOf(r, 'enc', 'CLK', 'GND') > 2.5 ? 1 : 0, vOf(r, 'enc', 'DT', 'GND') > 2.5 ? 1 : 0];
  assert.deepEqual(lv(), [1, 1]);
  enc.env.position = 1;
  const seen = [];
  for (let k = 0; k < 12; k++) { r.run(1); const s = lv().join(''); if (seen[seen.length - 1] !== s) seen.push(s); }
  assert.deepEqual(seen, ['11', '01', '00', '10', '11']);
});

test('HC-05: phone text goes out on TXD at the baud rate; sketch text reaches the phone; AT mode', () => {
  const r = rig();
  const inbox = [];
  const phone = { connected: false, text: '', available: () => inbox.length, read: () => inbox.shift(), recv(b) { phone.text += String.fromCharCode(b); } };
  r.ctx.sim.phone = phone;
  const bt = r.add('bt', 'hc05');
  supply(r, 'p', 5).wire('p:+', 'bt:VCC').wire('p:-', 'bt:GND').set('bt:EN', 0).run(2100);
  assert.equal(bt.state.connected, true);
  assert.equal(phone.connected, true);
  inbox.push(...[...'F1'].map(c => c.charCodeAt(0)));
  r.run(1);
  assert.deepEqual(r.uart, [0x46], 'one byte per ~1.04 ms at 9600 baud');
  r.run(2);
  assert.deepEqual(r.uart, [0x46, 0x31]);
  for (const c of 'ok') DEVICES.hc05.uartRx(bt, 'RXD', c.charCodeAt(0), r.ctx);
  assert.equal(phone.text, 'ok');

  const r2 = rig();
  const at = r2.add('bt', 'hc05');
  supply(r2, 'p', 5).wire('p:+', 'bt:VCC').wire('p:-', 'bt:GND').set('bt:EN', 1).run(5);
  assert.equal(DEVICES.hc05.uartBaud(at), 38400);
  for (const c of 'AT+UART?\r\n') DEVICES.hc05.uartRx(at, 'RXD', c.charCodeAt(0), r2.ctx);
  r2.run(5);
  assert.equal(String.fromCharCode(...r2.uart), '+UART:9600,0,0\r\nOK\r\n');
});

test('a power cycle (init again) keeps the battery charge and the damage, a repair clears the damage', () => {
  const r = rig();
  const bat = r.add('bat', 'lipo_2s', { props: { charge: 0.5 } });
  bat.state.soc = 0.42;
  DEVICES.lipo_2s.init(bat, r.ctx);
  assert.equal(bat.state.soc, 0.42);
  const q = r.add('q', 'mosfet_irf520');
  q.state.shorted = true; q.status.damaged = 'failed shorted';
  DEVICES.mosfet_irf520.init(q, r.ctx);
  assert.equal(q.state.shorted, true, 'still shorted after a power cycle');
  q.status.damaged = null;
  DEVICES.mosfet_irf520.init(q, r.ctx);
  assert.equal(q.state.shorted, undefined, 'a repaired part is new');
});

test('relay: 5 V coil pulls in after ~10 ms on an active-low input', () => {
  const r = rig();
  const rl = r.add('rl', 'relay_1ch');
  supply(r, 'p', 5).wire('p:+', 'rl:DC+').wire('p:-', 'rl:DC-');
  r.source('pin', E => ({ g: E.GPIO('P', 'V', 'G', { mode: 'output', level: 1 }) })).wire('pin:V', 'p:+').wire('pin:G', 'p:-').wire('pin:P', 'rl:IN').run(5);
  assert.equal(rl.state.closed, false);
  r.bench.set(r.bench.h('pin').g, { level: 0 });
  r.run(5);
  assert.equal(rl.state.closed, false, 'armature still moving');
  r.run(10);
  assert.equal(rl.state.closed, true);
  near(rl.state.icoil, 0.07, 0.005, 'coil current');
});

test('IRF520 from a 5 V pin is only half on and limits the load current', () => {
  const r = rig();
  const q = r.add('q', 'mosfet_irf520');
  r.add('load', 'resistor', { props: { R: 2 } });
  supply(r, 'vin', 12).wire('vin:+', 'q:VIN').wire('vin:-', 'q:GNDP').wire('q:V+', 'load:1').wire('load:2', 'q:V-');
  supply(r, 'sig', 5).wire('sig:+', 'q:SIG').wire('sig:-', 'q:GND').run(10);
  assert.ok(q.state.id < 1.3 && q.state.id > 0.6, `drain current limited by the 4.5 V gate (${q.state.id} A, a full-on switch would pass 6 A)`);
  assert.ok(r.events.some(e => /half on/.test(e.msg)));
});

// ---------- review fixes (R2): each test pins a bug that was found and fixed ----------
// a whole simulator (real models, nets, logic and the sketch) for the bugs that only show up there
function fullSim(devices, wires, code = {}) {
  const prj = {
    version: 1, name: 'test', env: {}, world: { kind: 'bench', objects: [] }, code,
    devices: devices.map(([id, type, props = {}]) => ({ id, type, props, pose: { x: 0, z: 0, rot: 0 } })),
    wires: wires.map(([a, b], i) => ({ id: 'w' + i, a: { dev: a.split(':')[0], pin: a.split(':')[1] }, b: { dev: b.split(':')[0], pin: b.split(':')[1] }, color: 'red' })),
  };
  const sim = createRoboticsSim();
  sim.load(prj);
  for (const [id, res] of Object.entries(sim.compile())) assert.ok(res.ok, `${id} compiles: ${JSON.stringify(res.errors?.[0])}`);
  sim.start();
  return sim;
}
const runSim = (sim, s) => { for (let i = 0; i < Math.round(s / 0.05); i++) sim.step(0.05); };

test('TP4056 with the USB unplugged and IN+ unwired sleeps: no damage, no charge current, the cell still feeds OUT', () => {
  // before: IN+ had no DC path, the charger regulator back-fed it and the node floated to ~4 MV, "destroying" the board
  const r = rig();
  const chg = r.add('chg', 'tp4056', { props: { usb: false } });
  const cell = r.add('cell', 'cell_18650', { props: { charge: 0.5 } });
  r.add('load', 'resistor', { props: { R: 100 } });
  r.wire('chg:B+', 'cell:+').wire('chg:B-', 'cell:-').wire('chg:OUT+', 'load:1').wire('load:2', 'chg:OUT-').run(200);
  assert.deepEqual(r.errors(), []);
  assert.equal(chg.status.damaged, null);
  assert.ok(Math.abs(chg.state.vin) < 0.5, `IN+ rests near 0 V (${chg.state.vin} V)`);
  near(chg.state.ichg, 0, 1e-4, 'no charge current without input power');
  near(chg.state.iout, cell.state.v / 100, 0.003, 'the cell still feeds the load through the protection FETs');
});

test('modules join their input and output grounds inside (LM2596, MT3608, UBEC, TP4056, ULN2003, IRF520, HX711)', () => {
  // before: the manifest had no internal joins, so a board powered through a buck converter had no common ground
  const D = (id, type) => ({ id, type, def: MODULE[type], label: id });
  const W = (a, b) => ({ id: a + b, a: { dev: a.split(':')[0], pin: a.split(':')[1] }, b: { dev: b.split(':')[0], pin: b.split(':')[1] } });
  for (const [type, a, b] of [['lm2596', 'IN-', 'OUT-'], ['mt3608', 'VIN-', 'VOUT-'], ['ubec', 'IN-', 'OUT-'], ['tp4056', 'IN-', 'B-'],
    ['tp4056', 'B+', 'OUT+'], ['uln2003', 'VCC', 'OUTCOM'], ['mosfet_irf520', 'GND', 'GNDP'], ['mosfet_irf520', 'VIN', 'V+'], ['hx711', 'E-', 'GND']]) {
    const g = buildNets([D('m', type)]);
    assert.equal(g.keyOf('m', a), g.keyOf('m', b), `${type}: ${a} and ${b} are the same copper`);
  }
  // OUT− of the TP4056 sits behind the protection MOSFETs: not the same node as B−
  const t = buildNets([D('m', 'tp4056')]);
  assert.notEqual(t.keyOf('m', 'OUT-'), t.keyOf('m', 'B-'));
  // battery − → buck IN−; buck OUT− → board GND: battery and board now share a ground
  const g = buildNets([D('bat', 'pack_18650_2s'), D('buck', 'lm2596'), D('u', 'uno')], [W('bat:-', 'buck:IN-'), W('buck:OUT-', 'u:GND1')]);
  assert.ok(g.commonGround('bat', 'u'));
});

test('A4988: RST joined to SLP (held up by the board pull-up) is not reported as unconnected; a floating RST is', () => {
  // before: controls() read RST before the first circuit solve, so RST → SLP → 10 kΩ pull-up looked floating at t = 0
  const parts = [['u', 'uno'], ['drv', 'a4988'], ['mot', 'stepper_nema17'], ['psu', 'bench_psu', { volts: 12, amps: 2 }]];
  const wires = [['u:5V', 'drv:VDD'], ['u:GND1', 'drv:GND2'], ['psu:+', 'drv:VMOT'], ['psu:-', 'drv:GND1'], ['u:GND2', 'psu:-'],
    ['drv:1A', 'mot:A+'], ['drv:1B', 'mot:A-'], ['drv:2A', 'mot:B+'], ['drv:2B', 'mot:B-'], ['u:D3', 'drv:STEP'], ['u:D4', 'drv:DIR']];
  const code = { u: 'void setup() { pinMode(3, OUTPUT); pinMode(4, OUTPUT); }\nvoid loop() {}\n' };
  const rstMsgs = sim => sim.events.filter(e => /RST is not connected/.test(e.msg));
  const joined = fullSim(parts, [...wires, ['drv:RST', 'drv:SLP']], code);
  runSim(joined, 0.3);
  assert.deepEqual(rstMsgs(joined).map(e => e.msg), []);
  const open = fullSim(parts, wires, code);
  runSim(open, 0.3);
  assert.equal(rstMsgs(open).length, 1, 'RST left open still gets its warning');
});

function hxRig(props = {}, loadKg = 1) {
  const r = rig();
  const hx = r.add('hx', 'hx711', { props });
  r.add('lc', 'load_cell', { props: { capacityKg: 5 }, env: { loadKg } });
  supply(r, 'p', 5).wire('p:+', 'hx:VCC').wire('p:-', 'hx:GND');
  r.wire('hx:E+', 'lc:RED').wire('hx:E-', 'lc:BLK').wire('hx:A+', 'lc:GRN').wire('hx:A-', 'lc:WHT');
  return { r, hx, dout: () => r.drives.get('hx:DT')?.level, read: () => DEVICES.hx711.proto(hx, 'hx711', { gain: 128 }, r.ctx) };
}

test('HX711: one conversion per 100 ms (RATE low) or 12.5 ms (RATE high) after the 400 / 50 ms power-up settling', () => {
  // before: DOUT stayed LOW until the next 1 ms substep after a read, so a sketch read three values at once every 300 ms
  for (const [rate, T, settle] of [[10, 100, 400], [80, 12.5, 50]]) {
    const { r, dout, read } = hxRig({ rate });
    const ready = [];
    for (let ms = 0; ms < settle + 10 * T; ms++) {
      r.run(1);
      if (dout() === 0) {
        ready.push(r.ctx.t / 1000);
        read();
        assert.equal(dout(), 1, 'DOUT goes HIGH as soon as the conversion is clocked out');
        assert.equal(read(), read(), 'reading again before the next conversion repeats the old value');
      }
    }
    near(ready[0], 1 + settle, 1, `${rate} samples/s: first reading after the settling time (ms)`);
    const gaps = ready.slice(1).map((t, i) => t - ready[i]);
    assert.ok(gaps.length >= 9 && gaps.every(g => Math.abs(g - T) <= 1), `${rate} samples/s: one reading every ${T} ms (${gaps})`);
  }
});

test('HX711 noise matches the datasheet: 50 nV rms at 10 samples/s, 90 nV rms at 80 samples/s (gain 128)', () => {
  for (const [rate, nV] of [[10, 50], [80, 90]]) {
    const { r, hx, dout, read } = hxRig({ rate });
    const xs = [];
    while (xs.length < 60) { r.run(1); if (dout() === 0) xs.push(read()); }
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const rms = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
    const lsb = 0.5 * hx.state.avdd / 128 / 2 ** 23;                    // ≈ 2.0 nV per count
    near(rms * lsb * 1e9, nV, nV * 0.3, `${rate} samples/s rms noise (nV)`);
  }
});

test('HX711 library: tare(10) right after begin() waits out the settling, then one reading per 100 ms', () => {
  // before: tare(10) after begin() hit the library's 1 s "never reports a reading" timeout
  const sim = fullSim([['u', 'uno'], ['hx', 'hx711'], ['lc', 'load_cell']],
    [['u:5V', 'hx:VCC'], ['u:GND1', 'hx:GND'], ['u:D3', 'hx:DT'], ['u:D2', 'hx:SCK'], ['hx:E+', 'lc:RED'], ['hx:E-', 'lc:BLK'], ['hx:A+', 'lc:GRN'], ['hx:A-', 'lc:WHT']],
    { u: '#include <HX711.h>\nHX711 s;\nvoid setup() { Serial.begin(115200); s.begin(3, 2); s.tare(10); }\nvoid loop() { s.read(); Serial.println(millis()); }\n' });
  runSim(sim, 3);
  assert.deepEqual(sim.events.filter(e => /never reports/.test(e.msg)).map(e => e.msg), []);
  const t = sim.serial('u').text.trim().split('\n').map(Number).filter(Number.isFinite);
  assert.ok(t.length >= 10, `readings arrive (${t.length})`);
  assert.ok(t[0] > 1300 && t[0] < 1600, `the first read follows the 400 ms settling and 10 tare readings (${t[0]} ms)`);
  assert.ok(t.slice(1).every((v, i) => Math.abs(v - t[i] - 100) <= 2), `one reading per 100 ms (${t.slice(0, 8)})`);
});

test('a supply ramping up through the low range does not warn; one that stays low does', () => {
  // before: a module powered through a regulator that ramps up warned "Only 0.99 V on its supply" at t = 2 ms
  const ramp = rig();
  const hx = ramp.add('hx', 'hx711');
  ramp.source('p', E => ({ v: E.V('+', '-', 2, 0.01) })).wire('p:+', 'hx:VCC').wire('p:-', 'hx:GND').run(10);
  ramp.bench.set(ramp.bench.h('p').v, { volts: 5 });
  ramp.run(50);
  assert.deepEqual(ramp.events.filter(e => /on its supply/.test(e.msg)), [], 'a brief dip at power-on is not a fault');
  assert.equal(hx.status.powered, true);
  const low = rig();
  low.add('hx', 'hx711');
  low.source('p', E => ({ v: E.V('+', '-', 2, 0.01) })).wire('p:+', 'hx:VCC').wire('p:-', 'hx:GND').run(50);
  assert.equal(low.events.filter(e => /Only 2(\.0+)? V on its supply/.test(e.msg)).length, 1, 'a supply that stays at 2 V is reported');
});

test('a Li-ion cell drained past "empty" falls to 2.4 V where the DW01 cuts it off; unprotected it is drained to 2 V and damaged', () => {
  // before: an empty cell sat at 3.0 V forever, so the DW01 (2.4 V) never tripped and a protected cell was "damaged"
  const prot = rig();
  const chg = prot.add('chg', 'tp4056', { props: { usb: false } });
  const cell = prot.add('cell', 'cell_18650', { props: { charge: -0.024 } });   // already 2.6 V at rest
  prot.source('load', E => ({ r: E.R('1', '2', 2) }));                         // a 2 Ω load (no ¼ W part to burn)
  prot.wire('chg:B+', 'cell:+').wire('chg:B-', 'cell:-').wire('chg:OUT+', 'load:1').wire('load:2', 'chg:OUT-').run(20000);
  assert.equal(chg.state.prot, 'under', 'the DW01 cut OUT off at 2.4 V');
  near(chg.state.iout, 0, 1e-3, 'no more current drawn');
  assert.equal(cell.status.damaged, null, 'the protected cell is not damaged');
  assert.ok(cell.state.ocv > 2.35 && cell.state.ocv < 2.6, `it rests just above the cut-off (${cell.state.ocv} V)`);
  const bare = rig();
  const naked = bare.add('cell', 'cell_18650', { props: { charge: -0.038 } });
  bare.source('load', E => ({ r: E.R('1', '2', 2) }));
  bare.wire('cell:+', 'load:1').wire('load:2', 'cell:-').run(30000);
  assert.match(String(naked.status.damaged), /drained down to 2 V per cell/);
});

// ---------- review fixes (R4): each test pins a bug that was found and fixed ----------
// a load whose resistance the test changes while running (a source element, so it has no ¼ W rating to burn)
function stepLoad(r, id, ohms) {
  let h;
  r.source(id, E => { h = E.R('1', '2', ohms); return { r: h }; });
  return R => r.bench.set(h, { ohms: R });
}
const notInfo = (r, re) => r.events.filter(e => e.level !== 'info' && re.test(e.msg));

test('continuous ratings act on a ~1 s average: a short surge is fine, a sustained overload warns (UBEC, LM2596, 1N4007, push button)', () => {
  // before: the UBEC 'cont' flag fired on one 1 ms sample above 3 A, e.g. while it charged a bulk capacitor at switch-on
  const r = rig();
  r.add('u', 'ubec');
  supply(r, 'b', 11.1, 0.02).wire('b:+', 'u:IN+').wire('b:-', 'u:IN-');
  const set = stepLoad(r, 'ld', 1000);
  r.wire('u:OUT+', 'ld:1').wire('ld:2', 'u:OUT-').run(200);
  set(1.25); r.run(300); set(1000); r.run(1500);                        // 4 A (above 3 A, below the 5 A burst) for 0.3 s
  assert.deepEqual(notInfo(r, /continuous/).map(e => e.msg), [], 'a 0.3 s burst is within the UBEC rating');
  set(1.25); r.run(600);
  assert.equal(notInfo(r, /continuous/).length, 0, 'not after 0.6 s yet');
  r.run(1400);
  assert.match(notInfo(r, /continuous/)[0]?.msg ?? '', /UBEC has been delivering more than its 3 A continuous rating for about a second \(3\.\d+ A now\); 5 A is only for short bursts/);

  const c = rig();                                                         // the brief's case: 1000 µF on the UBEC output
  c.add('u', 'ubec');
  supply(c, 'b', 7.4, 0.03).wire('b:+', 'u:IN+').wire('b:-', 'u:IN-');
  c.add('cap', 'capacitor', { props: { C: 1000e-6, V: 16 } });
  c.wire('u:OUT+', 'cap:+').wire('cap:-', 'u:OUT-').run(500);
  assert.deepEqual(c.events.filter(e => e.level !== 'info').map(e => e.msg), [], 'charging the bulk capacitor is an inrush, not a continuous overload');

  const b = rig();
  b.add('u', 'lm2596');
  supply(b, 'p', 12, 0.02).wire('p:+', 'u:IN+').wire('p:-', 'u:IN-');
  const setB = stepLoad(b, 'ld', 1000);
  b.wire('u:OUT+', 'ld:1').wire('ld:2', 'u:OUT-').run(200);
  setB(2); b.run(400); setB(1000); b.run(1500);
  assert.equal(notInfo(b, /continuous/).length, 0, 'LM2596: 2.5 A for 0.4 s is fine');
  setB(2); b.run(2000);
  assert.match(notInfo(b, /continuous/)[0]?.msg ?? '', /LM2596 has been delivering more than its 2 A continuous rating/);

  const d = rig();
  const dio = d.add('d', 'diode');
  supply(d, 'p', 6, 0.01).wire('p:+', 'd:A');
  const setD = stepLoad(d, 'ld', 1000);
  d.wire('d:K', 'ld:1').wire('ld:2', 'p:-').run(10);
  setD(1.75); d.run(20); setD(1000); d.run(300);                         // ~3 A for 20 ms: far below the 30 A surge rating
  assert.equal(notInfo(d, /1N4007/).length, 0, 'a 20 ms surge through the diode is fine');
  setD(3.5); d.run(1500);                                                // ~1.4 A steady: above the 1 A average rating
  assert.match(notInfo(d, /1N4007/)[0]?.msg ?? '', /1N4007's 1 A average rating has been flowing through it for about a second/);
  assert.equal(dio.status.damaged, null);

  const k = rig();
  k.add('btn', 'pushbutton', { env: { pressed: true } });
  supply(k, 's', 5).wire('s:+', 'btn:A');
  const setK = stepLoad(k, 'ld', 1e5);
  k.wire('btn:B', 'ld:1').wire('ld:2', 's:-').run(50);
  setK(16); k.run(5); setK(1e5); k.run(500);                             // 0.3 A for 5 ms (a capacitor charging through it)
  assert.equal(notInfo(k, /push button/).length, 0, 'a 5 ms spike through the button is fine');
  setK(50); k.run(1500);                                                 // 100 mA steady
  assert.match(notInfo(k, /push button/)[0]?.msg ?? '', /More than 50 mA has been flowing through a small push button/);
});

test('PWM duty reaches the parts behind a fuse switch: LED, RGB LED, laser and active buzzer currents follow analogWrite', () => {
  // before: the fuse switch between the pin and the diode hid the pin's duty, so analogWrite(9, 64) was as bright as HIGH
  const parts = duty => fullSim([['u', 'uno', { usb: true }], ['r', 'resistor', { R: 220 }], ['led', 'led'], ['rgb', 'rgb_led'], ['rr', 'resistor', { R: 220 }],
    ['las', 'laser_ky008'], ['bz', 'buzzer_active']],
  [['u:D9', 'r:1'], ['r:2', 'led:A'], ['led:K', 'u:GND1'], ['u:D10', 'rr:1'], ['rr:2', 'rgb:R'], ['rgb:GND', 'u:GND1'],
    ['u:D6', 'las:S'], ['las:VCC', 'u:5V'], ['las:-', 'u:GND1'], ['u:D5', 'bz:+'], ['bz:-', 'u:GND1']],
  { u: `void setup() { analogWrite(9, ${duty}); analogWrite(10, ${duty}); analogWrite(6, ${duty}); analogWrite(5, ${duty}); }\nvoid loop() {}\n` });
  const full = parts(255), quarter = parts(64);
  runSim(full, 0.3); runSim(quarter, 0.3);
  const get = (sim, id) => sim.devices.get(id).state;
  near(get(full, 'led').i, 0.0124, 0.0015, 'LED current at full duty');
  near(get(quarter, 'led').i / get(full, 'led').i, 64 / 255, 0.01, 'LED average current at 25 % duty');
  near(get(quarter, 'led').brightness / get(full, 'led').brightness, 64 / 255, 0.02, 'LED brightness at 25 % duty');
  near(get(quarter, 'rgb').i3[0] / get(full, 'rgb').i3[0], 64 / 255, 0.01, 'RGB red channel');
  near(get(quarter, 'rgb').rgb[0] / get(full, 'rgb').rgb[0], 64 / 255, 0.02, 'RGB red brightness');
  near(get(quarter, 'las').i / get(full, 'las').i, 64 / 255, 0.01, 'laser module current');
  near(get(quarter, 'bz').i / get(full, 'bz').i, 64 / 255, 0.01, 'active buzzer current');
  for (const sim of [full, quarter]) assert.deepEqual(sim.events.filter(e => e.level !== 'info').map(e => e.msg), []);
});

test('LM2596 on a 2 A 5 V adapter: switching a 130 motor on (at the input or at the output) settles, no back-feed, no extreme values', () => {
  // before: at light load the converter's efficiency fell towards 0, so its input current exploded on a load step:
  // "could not settle", a false back-feed into the adapter, and with the switch on the input 10 MV / 50 kW readings
  for (const where of ['input', 'output']) {
    const wires = where === 'input'
      ? [['psu:V+', 'sw:A'], ['sw:B', 'buck:IN+'], ['psu:V-', 'buck:IN-'], ['buck:OUT+', 'fan:M+'], ['fan:M-', 'buck:OUT-']]
      : [['psu:V+', 'buck:IN+'], ['psu:V-', 'buck:IN-'], ['buck:OUT+', 'sw:A'], ['sw:B', 'fan:M+'], ['fan:M-', 'buck:OUT-']];
    const sim = fullSim([['psu', 'psu_5v', { amps: 2 }], ['buck', 'lm2596', { vout: 3 }], ['sw', 'power_switch', { on: false }], ['fan', 'motor_130']], wires);
    runSim(sim, 0.3);
    sim.devices.get('sw').props.on = true;
    let vmax = 0, imax = 0, bad = 0;
    sim.on('step', () => { const b = sim.devices.get('buck').state; vmax = Math.max(vmax, Math.abs(b.vin), Math.abs(b.vout)); imax = Math.max(imax, Math.abs(b.iin)); if (!sim.circuit.ok) bad++; });
    runSim(sim, 1.5);
    assert.deepEqual(sim.events.filter(e => e.level !== 'info').map(e => `${e.dev}: ${e.msg}`), [], `switch at the ${where}: no warnings`);
    assert.equal(bad, 0, 'every step settled');
    assert.ok(vmax < 5.2 && imax < 2, `no extreme values (max ${vmax.toFixed(2)} V, ${imax.toFixed(2)} A in)`);
    assert.ok(sim.devices.get('fan').phys.rpm > 8000, 'the motor runs at ~8500 rpm');
    near(sim.devices.get('buck').state.vout, 3, 0.05, 'the output stays regulated');
  }
});

test('DHT22: a read every 2000 ms by millis() is always answered; one more than 5 % early is not', () => {
  // before: the 2 s gap was checked in µs against reads the library times in whole ms, so every other read failed
  const r = rig();
  const d = r.add('dht', 'dht22', { env: { tempC: 21, humidity: 40 } });
  supply(r, 'p', 5).wire('p:+', 'dht:VCC').wire('p:-', 'dht:GND').run(2100);
  const read = () => DEVICES.dht22.proto(d, 'dht', { type: 22 }, r.ctx);
  assert.ok(read(), 'first read after power-up');
  for (let k = 0; k < 4; k++) { r.run(1999); assert.ok(read(), `read ${k + 2}, 1999 ms after the last`); }
  r.run(1850);
  assert.equal(read(), null, '1.85 s after the last read is too soon (datasheet: one reading per 2 s)');
});

test('DC motors: over-voltage is judged on the average against the datasheet range (TT 3–6 V warns above ~6.6 V, not at 1.6 × 6 V)', () => {
  for (const [type, ok, over] of [['motor_tt', 6.5, 7.2], ['motor_n20', 6.5, 7.2], ['motor_130', 6.5, 7.2], ['pump_5v', 6.5, 7.2]]) {
    const spec = MODULE[type].spec;
    assert.equal(spec.vMax, 6, `${type}: 6 V maximum`);
    assert.match(MODULE[type].desc, /3–6 V/, `${type}: the description gives the same 3–6 V range`);
    for (const [v, warns] of [[ok, false], [over, true]]) {
      const r = rig();
      r.add('m', type);
      supply(r, 'p', v).wire('p:+', 'm:M+').wire('p:-', 'm:M-').run(5000);
      const w = notInfo(r, /faster than it is built for/);
      assert.equal(w.length > 0, warns, `${type} at ${v} V ${warns ? 'warns' : 'does not warn'}`);
      if (warns) assert.match(w[0].msg, /across a 3–6 V motor/);
    }
  }
  assert.ok(MODULE.motor_130.spec.vNom === 3 && /rated 3 V/.test(MODULE.motor_130.desc), 'the 130 motor is rated 3 V but runs on up to 6 V');
});

test('servo supply warnings use each servo\'s datasheet range and absolute maximum', () => {
  const at = (type, v) => {
    const r = rig();
    const s = r.add('s', type);
    supply(r, 'p', v).wire('p:+', 's:VCC').wire('p:-', 's:GND');
    r.set('s:SIG', 1, { level: 1, duty: 0.075, freq: 50, pulseUs: 1500, periodUs: 20000 }).run(800);
    return { info: r.events.filter(e => e.level === 'info').map(e => e.msg), warn: r.events.filter(e => e.level === 'warn').map(e => e.msg), dead: s.status.damaged };
  };
  let x = at('servo_sg90', 6.4);                      // SG90: 4.8–6 V, 7.2 V maximum
  assert.deepEqual(x.warn, []); assert.match(x.info.join(' '), /a little above the SG90's 4\.8–6 V range\. It works up to 7\.2 V/);
  x = at('servo_sg90', 7.5);
  assert.match(x.warn.join(' '), /above the SG90's 7\.2 V maximum/); assert.ok(x.dead, 'beyond its absolute maximum it fails');
  x = at('servo_mg996r', 7.0);                        // MG996R: 4.8–7.2 V
  assert.deepEqual([...x.warn, ...x.info], []); assert.equal(x.dead, null);
  x = at('servo_mg996r', 8.0);
  assert.match(x.warn.join(' '), /above the MG996R's 7\.2 V maximum/); assert.equal(x.dead, null, 'still below its 8.4 V absolute maximum');
  x = at('servo_ds3218', 6.6);                        // DS3218: 4.8–6.8 V
  assert.deepEqual([...x.warn, ...x.info], []);
  x = at('servo_ds3218', 7.0);
  assert.match(x.warn.join(' '), /above the DS3218's 6\.8 V maximum/);
});

test('a ¼ W resistor across a 3S pack (about 123 W) burns open within a fraction of a second, with a clear message', () => {
  const r = rig();
  const res = r.add('res', 'resistor', { props: { R: 1 } });
  supply(r, 'b', 11.1, 0).wire('b:+', 'res:1').wire('b:-', 'res:2');
  let ms = 0;
  while (!res.status.damaged && ms < 2000) { r.run(1); ms++; }
  assert.ok(ms < 500, `burnt open after ${ms} ms`);
  assert.match(res.status.damaged, /The 1 Ω resistor burnt open: 123(\.\d+)? W in a ¼ W part overheated it until the film burnt through\. It no longer conducts\./);
  assert.match(r.errors()[0].fix, /P = V² \/ R must stay below 0\.25 W/);
  r.run(100);
  assert.ok(Math.abs(res.state.i) < 1e-6, `no current flows any more (${res.state.i} A)`);
  assert.match(DEVICES.resistor.info(res)[0][1], /burnt open/);
});

test('3.3 V boards are known everywhere (Pico W included), and the resistor list is the full E12 series from 10 Ω to 1 MΩ', () => {
  for (const [type, b] of Object.entries(BOARDS)) assert.equal(logic3v3(type), b.vcc < 4, `${type}: ${b.vcc} V logic`);
  assert.equal(logic3v3('picow'), true);
  assert.equal(logic3v3('uno'), false);
  const opts = MODULE.resistor.edit[0].opts, E12 = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82];
  for (const d of [1, 10, 100, 1000, 10000]) for (const m of E12) assert.ok(opts.includes(m * d), `${m * d} Ω listed`);
  for (const v of [2000, 1e6, 200, 5100, 20000]) assert.ok(opts.includes(v), `${v} Ω listed`);
  assert.deepEqual(opts, [...new Set(opts)].sort((a, b) => a - b), 'sorted, no duplicates, whole numbers');
  assert.ok(opts.every(Number.isInteger));
  // a value saved before (not in the list) still simulates and shows
  const r = rig();
  const res = r.add('res', 'resistor', { props: { R: 4321 } });
  supply(r, 'p', 5).wire('p:+', 'res:1').wire('p:-', 'res:2').run(5);
  near(res.state.i ?? 5 / 4321, 5 / 4321, 2e-5, 'current through 4.32 kΩ');
  assert.equal(MODULE.resistor.edit[0].f(4321), '4.32 kΩ');
  assert.ok(DEVICES.resistor.info(res).flat().join(' ').includes('4.32 kΩ'), 'its info row shows 4.32 kΩ');
});

test('NewPing timer mode (ping_timer / check_timer / ping_result) measures in the background on an Uno', () => {
  const code = `#include <NewPing.h>
NewPing sonar(12, 11, 200);
unsigned long pingTimer;
void echoCheck() {
  if (sonar.check_timer()) { Serial.print("cm "); Serial.println(sonar.ping_result / US_ROUNDTRIP_CM); }
}
void setup() { Serial.begin(115200); pingTimer = millis(); }
void loop() {
  if (millis() >= pingTimer) { pingTimer += 50; sonar.ping_timer(echoCheck); }
}
`;
  const run = (board, trig, echo, vcc, d) => {
    const sim = fullSim([['b', board, { usb: true }], ['us', 'hcsr04']], [[`b:${trig}`, 'us:TRIG'], [`b:${echo}`, 'us:ECHO'], [`b:${vcc}`, 'us:VCC'], ['b:GND1', 'us:GND']],
      { b: board === 'uno' ? code : code.replace('12, 11', '12, 14') });
    sim.devices.get('us').env.distanceMm = d;
    runSim(sim, 1.2);
    return sim;
  };
  const uno = run('uno', 'D12', 'D11', '5V', 1000);
  const lines = uno.serial('b').text.trim().split('\n').filter(Boolean);
  assert.ok(lines.length >= 18, `about one reading per 50 ms (${lines.length})`);
  for (const l of lines) assert.match(l.trim(), /^cm 10[12]$/, 'each background ping reads 1 m (NewPing: 57 µs per cm, so 5.83 ms → 102)');
  assert.deepEqual(uno.events.filter(e => e.level === 'error').map(e => e.msg), []);
  const far = run('uno', 'D12', 'D11', '5V', 3000);
  assert.equal(far.serial('b').text.trim(), '', 'nothing within the 200 cm limit: check_timer() never reports');
  const esp = run('esp32', 'GPIO12', 'GPIO14', 'VIN', 1000);
  assert.match(esp.events.map(e => e.msg).join(' '), /NewPing's timer mode .* only exists on AVR boards/, 'other boards get a clear message');
});

test('balance bot: no battery pins; its description says to bring a 2S pack', () => {
  const bb = MODULE.balance_bot;
  // R5 appended the N20 encoders' pins (the kit's default motors have Hall encoders the sketch could not reach);
  // the first nine stay in their order, so saved designs keep their wires
  assert.deepEqual(bb.pins.map(p => p.id), ['ML+', 'ML-', 'MR+', 'MR-', 'IMU_VCC', 'IMU_GND', 'IMU_SCL', 'IMU_SDA', 'IMU_INT',
    'ENC_GND', 'EL_A', 'EL_B', 'ER_A', 'ER_B', 'ENC_VCC'], 'motors, IMU and encoders, no battery terminals');
  assert.match(bb.desc, /No battery included: put a 2S pack/);
  // the encoder strip follows the N20's own cable order (M1, GND, C1, C2, VCC, M2), the two encoders sharing GND and VCC
  assert.deepEqual(bb.headers.find(h => h.pins.includes('EL_A')), { side: 'bottom', pins: ['ENC_GND', 'EL_A', 'EL_B', 'ER_A', 'ER_B', 'ENC_VCC'] });
  const subs = Object.fromEntries(bb.subs(defaultProps('balance_bot')).map(x => [x.key, x.map]));
  assert.deepEqual(subs.ML, { M1: 'ML+', M2: 'ML-', GND: 'ENC_GND', C1: 'EL_A', C2: 'EL_B', VCC: 'ENC_VCC' });
  assert.deepEqual(subs.MR, { M1: 'MR+', M2: 'MR-', GND: 'ENC_GND', C1: 'ER_A', C2: 'ER_B', VCC: 'ENC_VCC' });
  // TT motors have no encoder: the strip is there but connects to nothing
  assert.deepEqual(bb.subs({ ...defaultProps('balance_bot'), motor: 'motor_tt' })[0].map, { 'M+': 'ML+', 'M-': 'ML-' });
});

test('balance bot encoders reach the sketch: an Uno sees EL_A edges while the left wheel turns, none without ENC_VCC', () => {
  const code = `volatile long n = 0;
void onA() { n++; }
void setup() { Serial.begin(115200); pinMode(2, INPUT_PULLUP); attachInterrupt(digitalPinToInterrupt(2), onA, RISING); }
void loop() { delay(200); Serial.println(n); }
`;
  const counted = powered => {
    const sim = fullSim([['u', 'uno', { usb: true }], ['bb', 'balance_bot'], ['b', 'battery_aa4']],
      [...(powered ? [['bb:ENC_VCC', 'u:5V']] : []), ['bb:ENC_GND', 'u:GND1'], ['bb:EL_A', 'u:D2'], ['b:+', 'bb:ML+'], ['b:-', 'bb:ML-']], { u: code });
    runSim(sim, 0.65);
    assert.ok(Math.abs(sim.devices.get('bb/ML').phys.encoderCount) > 300, 'the left motor turned');
    return sim.serial('u').text.trim().split('\n').map(Number).at(-1);
  };
  assert.ok(counted(true) > 20, 'rising edges on EL_A');
  assert.equal(counted(false), 0, 'the Hall sensors need their supply');
});
// R6: an N20 encoder at speed makes up to ~20 edges per 1 ms substep. Before, they reached the sketch as one jump per
// substep (or a frequency), so CHANGE interrupts ran once per substep and read the wrong A/B phase: at PWM 60 the
// motor counted 8263 and the sketch -576 (attachInterrupt) or +1052 (Encoder.h). Now every edge is replayed in order.
function encoderRun(board, mode, pwm, dir) {
  const esp = board === 'esp32', [A, B, P1, P2] = esp ? [32, 33, 25, 26] : [2, 3, 5, 6];
  const pin = n => (esp ? 'mcu:GPIO' : 'mcu:D') + n, [fwd, rev] = dir > 0 ? [P1, P2] : [P2, P1];
  const code = `${mode === 'lib' ? `#include <Encoder.h>\nEncoder enc(${B}, ${A});` : ''}
volatile long count = 0;
const int A = ${A}, B = ${B};
void onA() { if (digitalRead(A) == digitalRead(B)) count--; else count++; }
void onB() { if (digitalRead(A) == digitalRead(B)) count++; else count--; }
void setup() {
  Serial.begin(115200);
  ${mode === 'lib' ? '' : `pinMode(A, INPUT_PULLUP); pinMode(B, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(A), onA, CHANGE);
  ${mode === 'both' ? 'attachInterrupt(digitalPinToInterrupt(B), onB, CHANGE);' : ''}`}
  pinMode(${P1}, OUTPUT); pinMode(${P2}, OUTPUT);
  analogWrite(${fwd}, ${pwm}); analogWrite(${rev}, 0);
}
bool stopped = false, done = false;
void loop() {
  if (!stopped && millis() >= 1200) { analogWrite(${P1}, 0); analogWrite(${P2}, 0); stopped = true; }
  if (!done && millis() >= 2000) { noInterrupts(); long c = ${mode === 'lib' ? 'enc.read()' : 'count'}; interrupts(); Serial.println(c); done = true; }
}`;
  const sim = fullSim([['mcu', board, { usb: true }], ['drv', 'drv8833'], ['bat', 'pack_18650_2s'], ['m', 'motor_n20_enc']], [
    ['bat:+', 'drv:VCC'], ['bat:-', 'drv:GND'], ['drv:GND', 'mcu:GND1'], [pin(P1), 'drv:IN1'], [pin(P2), 'drv:IN2'], ['drv:OUT1', 'm:M1'], ['drv:OUT2', 'm:M2'],
    [esp ? 'mcu:3V3' : 'mcu:5V', 'm:VCC'], ['mcu:GND2', 'm:GND'], ['m:C1', pin(A)], ['m:C2', pin(B)],
  ], { mcu: code });
  let peak = 0;
  for (let i = 0; i < (esp ? 2.4 : 2.1) / 0.05; i++) { sim.step(0.05); peak = Math.max(peak, Math.abs(sim.devices.get('m').phys.rpm || 0)); }
  return { got: +sim.serial('mcu').text.trim().split('\n').pop(), real: sim.devices.get('m').phys.encoderCount, peak };
}
test('N20 encoder at full speed: attachInterrupt CHANGE and Encoder.h count every edge, with the right sign', () => {
  // full PWM from a 2S pack spins the N20 above its rated top speed (300 rpm at 6 V = 14 000 counts/s)
  for (const [board, mode, pwm, dir] of [['esp32', 'both', 255, 1], ['esp32', 'a', 255, -1], ['esp32', 'lib', 255, 1], ['esp32', 'lib', 255, -1],
    ['esp32', 'both', 70, -1], ['uno', 'both', 255, -1], ['uno', 'lib', 255, 1]]) {
    const { got, real, peak } = encoderRun(board, mode, pwm, dir), what = `${board} ${mode} PWM ${pwm} ${dir > 0 ? 'forward' : 'reverse'}`;
    if (pwm === 255) assert.ok(peak > 300, `${what}: the motor reached ${Math.round(peak)} rpm`);
    assert.ok(Math.sign(real) === dir && Math.abs(real) > (pwm === 255 ? 15000 : 3000), `${what}: the motor counted ${real}`);
    const want = mode === 'a' ? real / 2 : real;                  // CHANGE on A only: two counts per cycle
    assert.ok(Math.abs(got - want) <= Math.abs(want) * 0.01, `${what}: the sketch counted ${got}, the motor ${want}`);
  }
});

// R6: the 'Linear stage with homing' example ran at 0.35–0.75 × real time. Every STEP edge marked the circuit for a
// re-solve, and every digitalRead of a limit switch then solved it again: about 69 000 solves per simulated second.
// A pin alone on its net (STEP, DIR into the driver's logic inputs) now changes level without a re-solve, and setting
// an element to the values it already has asks for none.
test('step pulses: STEP/DIR edges and digitalRead polling do not re-solve the circuit; every step still counts', () => {
  // the linear stage's NEMA 17 on an A4988, its MAX switch on D9: 1500 steps, the switch polled in a busy loop
  const sim = fullSim([['u', 'uno', { usb: true }], ['drv', 'a4988'], ['stage', 'linear_stage'], ['psu', 'bench_psu', { volts: 12, amps: 2 }], ['cap', 'capacitor', { C: 100e-6, V: 35 }]],
    [['drv:1A', 'stage:A+'], ['drv:1B', 'stage:A-'], ['drv:2A', 'stage:B+'], ['drv:2B', 'stage:B-'], ['psu:+', 'drv:VMOT'], ['psu:-', 'drv:GND1'], ['cap:+', 'drv:VMOT'], ['cap:-', 'drv:GND1'],
      ['u:5V', 'drv:VDD'], ['u:GND1', 'drv:GND2'], ['drv:GND1', 'drv:GND2'], ['drv:RST', 'drv:SLP'], ['u:D3', 'drv:STEP'], ['u:D4', 'drv:DIR'], ['stage:MAX_COM', 'u:GND2'], ['stage:MAX_NO', 'u:D9']],
    { u: `void setup() { Serial.begin(115200); pinMode(3, OUTPUT); pinMode(4, OUTPUT); pinMode(9, INPUT_PULLUP); digitalWrite(4, HIGH); }
long steps = 0;
void loop() {
  if (steps < 1500 && digitalRead(9) == HIGH) {
    digitalWrite(3, HIGH); delayMicroseconds(5); digitalWrite(3, LOW);
    steps++;
    if (steps == 1500) Serial.println("1500 steps sent");
  }
  unsigned long t = micros();
  while (micros() - t < 500) { if (digitalRead(9) == LOW) break; }   // busy polling, like a homing loop
}
` });
  const drv = sim.devices.get('drv');
  runSim(sim, 0.2);
  let s0 = sim.circuit.solves;
  runSim(sim, 0.5);
  const stepping = sim.circuit.solves - s0;
  assert.ok(stepping < 1500, `${stepping} circuit solves in 0.5 s of stepping (about one per 5 ms, more while the coil currents change; it was ~60 000)`);
  runSim(sim, 0.8);
  assert.match(sim.serial('u').text, /1500 steps sent/);
  assert.equal(drv.state.elecSteps, 1500, 'every one of the 1500 steps arrived');
  s0 = sim.circuit.solves;
  runSim(sim, 1);
  const idle = sim.circuit.solves - s0;
  assert.ok(idle <= 250, `${idle} solves in a second of polling with the motor still (one per 5 ms)`);
});

test('datasheet pass: DRV8825 STEP needs 1.9 µs HIGH and LOW and 1.7 ms after wake-up; A4988 1 µs', () => {
  const mk = type => {
    const r = rig();
    const d = r.add('drv', type);
    supply(r, 'vm', 12).wire('vm:+', 'drv:VMOT').wire('vm:-', 'drv:GND1');
    if (type === 'a4988') supply(r, 'lg', 5).wire('lg:+', 'drv:VDD').wire('lg:-', 'drv:GND2').wire('drv:GND2', 'drv:GND1');
    r.set('drv:SLP', 1).set('drv:RST', 1).set('drv:EN', 0).set('drv:DIR', 1).run(5);
    return { r, d };
  };
  const { r, d } = mk('drv8825');
  pulseOn(r, 'drv', 'STEP', 0.5).run(5);
  assert.equal(d.state.elecSteps, 0, 'a 0.5 µs pulse is lost');
  assert.match(notInfo(r, /STEP pulses/)[0]?.msg ?? '', /only 0\.5 µs long: the DRV8825 needs them at least 1\.9 µs HIGH and 1\.9 µs LOW/);
  pulseOn(r, 'drv', 'STEP', 2).run(5);
  assert.equal(d.state.elecSteps, 1, 'a 2 µs pulse steps');
  r.set('drv:SLP', 0).run(5);
  assert.equal(d.state.elecSteps, 0, 'asleep: back to the home position');
  r.set('drv:SLP', 1).run(1);
  pulseOn(r, 'drv', 'STEP', 2).run(1);
  assert.equal(d.state.elecSteps, 0, 'a step 1–2 ms after SLP goes HIGH is ignored (tWAKE 1.7 ms)');
  assert.match(r.events.filter(e => e.level === 'info').map(e => e.msg).join(' '), /needs 1\.7 ms to wake up and ignored them/);
  r.run(2);
  pulseOn(r, 'drv', 'STEP', 2).run(5);
  assert.equal(d.state.elecSteps, 1, 'awake: steps again');
  const a = mk('a4988');
  pulseOn(a.r, 'drv', 'STEP', 0.5).run(5);
  assert.equal(a.d.state.elecSteps, 0, 'A4988: 0.5 µs is too short (1 µs minimum)');
  pulseOn(a.r, 'drv', 'STEP', 1.2).run(5);
  assert.equal(a.d.state.elecSteps, 1, 'A4988: 1.2 µs steps');
});

test('datasheet pass: bench supply constant-current mode; AMS1117 current limit 1.1 A', () => {
  const r = rig();
  const psu = r.add('psu', 'bench_psu', { props: { volts: 6, amps: 1 } });
  const set = stepLoad(r, 'ld', 2);
  r.wire('psu:+', 'ld:1').wire('ld:2', 'psu:-').run(20);
  near(psu.state.i, 1, 0.01, 'CC: the set 1 A'); near(psu.state.v, 2, 0.02, 'CC: V = I·R'); assert.equal(psu.state.cc, true);
  assert.match(r.events.find(e => e.level === 'info')?.msg ?? '', /current-limiting at 1 A: the voltage dropped to 2 V/);
  set(100); r.run(20);
  near(psu.state.v, 6, 0.01, 'back to CV at 6 V'); assert.equal(psu.state.cc, false);
  assert.ok(DEVICES.bench_psu.info(psu).some(([k, v]) => k === 'Mode' && /constant voltage/.test(v)));

  const q = rig();
  const reg = q.add('a', 'ams1117');
  supply(q, 'p', 5).wire('p:+', 'a:VIN').wire('p:-', 'a:GND');
  stepLoad(q, 'ld', 0.5);
  q.wire('a:VOUT', 'ld:1').wire('ld:2', 'a:GND').run(50);
  near(reg.state.iout, 1.1, 0.02, 'AMS1117 short: current limit (datasheet 0.9 A min, 1.1 A typical)');
  assert.match(notInfo(q, /current limit/)[0]?.msg ?? '', /AMS1117 is at its current limit \(1\.1 A\)/);
});

test('a supply reports a back-feed only when the reverse current lasts (~20 ms), not on a one-substep blip', () => {
  // before: one 1 ms sample of reverse current (e.g. an unsettled step when a motor switched on behind an LM2596)
  // gave "another source is connected against it"
  const r = rig();
  r.add('psu', 'psu_5v', { props: { amps: 2 } });
  supply(r, 'b', 6, 0.5).wire('b:+', 'psu:V+').wire('b:-', 'psu:V-').run(10);
  assert.equal(notInfo(r, /flowing back into the supply/).length, 0, 'not after 10 ms');
  r.run(20);
  assert.match(notInfo(r, /flowing back into the supply/)[0]?.msg ?? '', /another source is connected against it/, 'a 6 V source wired against it for 30 ms');
});
