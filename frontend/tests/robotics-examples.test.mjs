// Robotics Lab — examples and missions (area C). Run: node tests/robotics-examples.test.mjs (from frontend/).
// Every example runs headless in the real simulator (compiler, libraries, device models, physics) and must do what its
// blurb promises, with no error events, no damage and no error-level design checks. Every mission's solution must pass
// its own check with at least two stars, its starter must not, and a plausible wrong build must fail with a helpful
// note. The 'sim:' tests at the end began as minimal reproductions of simulator issues outside area C; they keep the
// realistic builds honest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoboticsSim } from '../src/robotics/sim/index.js';
import { MODULE } from '../src/robotics/manifest.js';
import { EXAMPLES } from '../src/robotics/app/examples/index.js';
import { WIRELESS_EXAMPLES } from '../src/robotics/app/examples/wireless.js';
import { MISSIONS, sampleEveryStep } from '../src/robotics/app/missions.js';
import { part, wire, project, world } from '../src/robotics/app/examples/build.js';
import { fitDrop, isBreadboard, isMovingKit, ridersOf } from '../src/robotics/app/scene/layout.js';
import { normalizeProject } from '../src/robotics/app/controller.js';
import { FONT5X7 } from '../src/robotics/shared/font5x7.js';

// ---------------------------------------------------------------- helpers
const ex = id => EXAMPLES.find(e => e.id === id);
const mission = id => MISSIONS.find(m => m.id === id);
const clone = x => structuredClone(x);

function boot(prj) {
  const sim = createRoboticsSim();
  sim.load(clone(prj));
  for (const [id, r] of Object.entries(sim.compile())) assert.ok(r.ok, `${id} compiles: ${JSON.stringify(r.errors?.[0])}`);
  sim.start();
  return sim;
}
// advance by `s` seconds in animation-frame steps, calling each(sim) after every step
function run(sim, s, each) {
  const n = Math.round(s / 0.05);
  for (let i = 0; i < n; i++) { sim.step(0.05); each?.(sim); }
}
// no errors, no damage, no error-level checks, and no warnings except the ones listed (each with its reason)
function assertClean(sim, allowed = []) {
  assert.deepEqual(sim.events.filter(e => e.level === 'error').map(e => `${e.dev}: ${e.msg}`), [], 'no error events');
  for (const d of sim.devices.values()) assert.ok(!d.status?.damaged, `${d.id} is not damaged (${d.status?.damaged})`);
  const checks = sim.checks();
  assert.deepEqual(checks.filter(c => c.level === 'error').map(c => c.msg), [], 'no error-level design checks');
  const warns = [...sim.events.filter(e => e.level === 'warn'), ...checks.filter(c => c.level === 'warn')];
  assert.deepEqual(warns.filter(w => !allowed.some(re => re.test(w.msg))).map(w => `${w.dev}: ${w.msg}`), [], 'no unexpected warnings');
}
const lastLine = (sim, id) => sim.serial(id).text.trim().split('\n').pop();

// text drawn with the 5×7 font at size 1 (6 px per character) on a mono display
function ocr(display, x0, y0, n) {
  let out = '';
  for (let k = 0; k < n; k++) {
    const cols = [];
    for (let i = 0; i < 5; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) if (display.data[(y0 + j) * display.w + x0 + k * 6 + i]) b |= 1 << j;
      cols.push(b);
    }
    let ch = '?';
    for (let c = 32; c < 127; c++) if ([0, 1, 2, 3, 4].every(i => FONT5X7[c * 5 + i] === cols[i])) { ch = String.fromCharCode(c); break; }
    out += ch;
  }
  return out;
}
// the same at text size 2 (each font pixel is a 2×2 block, 12 px per character)
function ocr2(display, x0, y0, n) {
  const half = { w: 64, data: [] };
  for (let y = 0; y < 8; y++) for (let x = 0; x < 6 * n; x++) half.data[y * half.w + x] = display.data[(y0 + 2 * y) * display.w + x0 + 2 * x];
  return ocr(half, 0, 0, n);
}
// TM1637 digits → text
const SEG = { 0x3f: '0', 0x06: '1', 0x5b: '2', 0x4f: '3', 0x66: '4', 0x6d: '5', 0x7d: '6', 0x07: '7', 0x7f: '8', 0x6f: '9', 0x40: '-', 0x00: ' ' };
const segText = d => d.display.digits.map(b => SEG[b & 0x7f] ?? '?').join('');

// ---------------------------------------------------------------- the catalogue
test('examples: every listed example is there, in a sane shape', () => {
  const want = ['blink', 'servo-sweep', 'knob-servo', 'neopixel-ring', 'stepper-28byj48', 'ir-pan-tilt', 'weather-station', 'kitchen-scale',
    'tilt-meter', 'fan-thermostat', 'encoder-menu', 'gimbal-stabiliser', 'obstacle-car', 'line-follower', 'arm-4dof-knobs',
    'linear-stage-homing', 'arm-6dof-pca9685', 'balance-bot'];
  assert.deepEqual(EXAMPLES.map(e => e.id).sort(), [...want].sort());
  // the Bluetooth car of APP.md is area E's 'bt-rc-car'
  assert.ok(WIRELESS_EXAMPLES.some(e => e.id === 'bt-rc-car'));
  const ids = new Set([...EXAMPLES, ...WIRELESS_EXAMPLES].map(e => e.id));
  assert.equal(ids.size, EXAMPLES.length + WIRELESS_EXAMPLES.length, 'example ids are unique across areas');
  for (const e of EXAMPLES) {
    assert.ok(e.title && e.blurb && Array.isArray(e.tags) && e.tags.length, e.id);
    assert.ok(['starter', 'intermediate', 'advanced'].includes(e.level), e.id);
    const { notes } = normalizeProject(e.project);
    assert.deepEqual(notes, [], `${e.id} loads without repairs`);
    for (const d of e.project.devices) if (MODULE[d.type].mcu) assert.ok(e.project.code[d.id]?.includes('void setup()'), `${e.id}: ${d.id} has a sketch`);
  }
});

// footprint of an unmounted part on the bench (rotations are multiples of 90°)
function box(d) {
  const [w, dd] = MODULE[d.type].size;
  const [fw, fd] = ((d.pose.rot || 0) / 90) % 2 ? [dd, w] : [w, dd];
  return { x0: d.pose.x - fw / 2, x1: d.pose.x + fw / 2, z0: d.pose.z - fd / 2, z1: d.pose.z + fd / 2 };
}
function assertTidy(prj, name) {
  const loose = prj.devices.filter(d => !d.mount);
  // parts on a driving robot's chassis ride along (scene/layout.js ridersOf): they sit on its deck, inside its
  // footprint, and every wire to the robot comes from something that rides on it (a wire to the bench pulls tight)
  const riders = ridersOf(prj);
  const carrier = id => (isMovingKit(prj.devices.find(d => d.id === id).type) ? id : riders.get(id) || null);
  for (const w of prj.wires) assert.equal(carrier(w.a.dev), carrier(w.b.dev), `${name}: ${w.a.dev}.${w.a.pin}–${w.b.dev}.${w.b.pin} stays on one robot`);
  for (const [id, kit] of riders) {
    const a = box(prj.devices.find(d => d.id === id)), k = box(prj.devices.find(d => d.id === kit));
    assert.ok(a.x0 >= k.x0 && a.x1 <= k.x1 && a.z0 >= k.z0 && a.z1 <= k.z1, `${name}: ${id} sits wholly on the ${kit}`);
  }
  for (let i = 0; i < loose.length; i++) {
    for (let j = i + 1; j < loose.length; j++) {
      if (riders.get(loose[i].id) === loose[j].id || riders.get(loose[j].id) === loose[i].id) continue;
      const a = box(loose[i]), b = box(loose[j]);
      const overlap = a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
      assert.ok(!overlap, `${name}: ${loose[i].id} and ${loose[j].id} overlap`);
    }
  }
  const [W, D] = prj.world?.kind === 'arena' ? [1200, 1200] : [800, 450];
  for (const d of loose) {
    const b = box(d);
    assert.ok(b.x0 >= -W && b.x1 <= W && b.z0 >= -D && b.z1 <= D, `${name}: ${d.id} is on the ${prj.world?.kind || 'bench'}`);
  }
  for (const d of prj.devices.filter(x => x.mount)) {
    assert.ok(isBreadboard(prj.devices.find(x => x.id === d.mount.dev)?.type), `${name}: ${d.id} is plugged into a breadboard`);
    const fit = fitDrop(prj, d.type, d.props, d.pose, d.id);
    assert.ok(fit.ok, `${name}: ${d.id} fits the breadboard holes (${fit.why})`);
    assert.equal(fit.bb, d.mount.dev, `${name}: ${d.id} breadboard`);
    assert.deepEqual(fit.pins, d.mount.pins, `${name}: ${d.id} holes`);
  }
  // kits stand behind (−Z), the boards in front (+Z), unless the boards ride on a robot
  const kits = prj.devices.filter(d => MODULE[d.type].kit), boards = prj.devices.filter(d => MODULE[d.type].mcu && !riders.has(d.id));
  if (kits.length && boards.length) assert.ok(Math.max(...kits.map(d => d.pose.z)) < Math.min(...boards.map(d => d.pose.z)), `${name}: kits behind the boards`);
  // red for +, black for GND
  for (const w of prj.wires) {
    const kind = e => MODULE[prj.devices.find(d => d.id === e.dev).type].pinMap[e.pin].kind;
    const k = [kind(w.a), kind(w.b)];
    if (k.includes('gnd')) assert.equal(w.color, 'black', `${name}: ground wire ${w.a.dev}.${w.a.pin}–${w.b.dev}.${w.b.pin}`);
    else if (k.includes('pwr')) assert.equal(w.color, 'red', `${name}: supply wire ${w.a.dev}.${w.a.pin}–${w.b.dev}.${w.b.pin}`);
  }
}

test('examples: tidy bench layout, plugged parts sit in real holes, wire colours', () => {
  for (const e of EXAMPLES) assertTidy(e.project, e.id);
});

// ---------------------------------------------------------------- examples, run
test('example: blink', () => {
  const sim = boot(ex('blink').project);
  let on = false, off = false, maxI = 0;
  run(sim, 3.5, s => { const st = s.devices.get('led').state; if (st.on) { on = true; maxI = Math.max(maxI, st.i); } else off = true; });
  assert.ok(on && off, 'the LED blinks');
  assert.ok(maxI > 0.010 && maxI < 0.016, `LED current ${maxI}`);
  assert.match(sim.serial('uno').text, /Blink started/);
  assertClean(sim);
});

test('example: servo sweep', () => {
  const sim = boot(ex('servo-sweep').project);
  let lo = 999, hi = -999;
  run(sim, 8, s => { const a = s.devices.get('servo').phys.angle; lo = Math.min(lo, a); hi = Math.max(hi, a); });
  assert.ok(hi > 160 && lo < 5, `sweeps ${lo}…${hi}`);
  assertClean(sim);
});

test('example: knob → servo', () => {
  const sim = boot(ex('knob-servo').project);
  run(sim, 2);
  assert.ok(Math.abs(sim.devices.get('servo').phys.angle - 90) < 3, 'knob in the middle → 90°');
  sim.setEnv('knob', 'pos', 0.9);
  run(sim, 2.5);
  assert.ok(Math.abs(sim.devices.get('servo').phys.angle - 162) < 4, `knob at 90 % → 162° (${sim.devices.get('servo').phys.angle})`);
  assert.match(sim.serial('uno').text, /knob \d+ -> \d+ deg/);
  assertClean(sim);
});

test('example: NeoPixel ring', () => {
  const sim = boot(ex('neopixel-ring').project);
  run(sim, 1.5);
  const d = sim.devices.get('ring').display;
  assert.equal(d.kind, 'rgb');
  const a = Array.from(d.data);
  assert.ok(a.filter((v, i) => i % 3 === 0 && (v || a[i + 1] || a[i + 2])).length >= 12, 'most LEDs lit');
  assert.ok(Math.max(...a) <= 60, 'brightness capped at 60');
  run(sim, 0.5);
  assert.notDeepEqual(Array.from(sim.devices.get('ring').display.data), a, 'the rainbow spins');
  run(sim, 3);
  assert.match(sim.serial('uno').text, /comet/);
  assertClean(sim);
});

test('example: stepper 28BYJ-48', () => {
  const sim = boot(ex('stepper-28byj48').project);
  run(sim, 6.8);
  assert.ok(Math.abs(sim.devices.get('motor').phys.angle - 360) < 2, `one turn (${sim.devices.get('motor').phys.angle})`);
  run(sim, 4);
  assert.ok(Math.abs(sim.devices.get('motor').phys.angle - 180) < 2, `half a turn back (${sim.devices.get('motor').phys.angle})`);
  assert.match(sim.serial('uno').text, /One turn clockwise\s+Half a turn back/);
  assertClean(sim);
});

test('example: IR remote pan-tilt', () => {
  const sim = boot(ex('ir-pan-tilt').project);
  run(sim, 1);
  const angle = j => sim.devices.get('head/' + j).phys.angle;
  const press = k => { sim.remote('ir', k); run(sim, 0.4); };
  press('2'); press('2');
  assert.ok(Math.abs(angle('TILT') - 100) < 2, 'two presses of 2 → tilt 100°');
  press('4'); press('6'); press('6'); press('6');
  assert.ok(Math.abs(angle('PAN') - 80) < 2, 'left once, right three times → pan 80°');
  press('5');
  assert.ok(Math.abs(angle('PAN') - 90) < 2 && Math.abs(angle('TILT') - 90) < 2, '5 centres the head');
  assert.match(sim.serial('uno').text, /pan 80 {2}tilt 100/);
  assertClean(sim);
});

// The weather station used to show its readings on a 5 V I2C LCD whose backpack pulls SDA/SCL up to 5 V, straight
// into the ESP32's 3.3 V pins (two warnings this test allowed). It now uses a 3.3 V OLED on the same bus.
test('example: weather station', () => {
  const sim = boot(ex('weather-station').project);
  run(sim, 4);
  assert.match(sim.serial('esp').text, /tempC:22\.\d,humidity:4\d,hPa:1013\.2/);    // DHT22: ±0.2 °C, ±2 %RH
  const scr = sim.devices.get('oled').display;
  assert.equal(ocr(scr, 0, 0, 15), 'WEATHER STATION');
  assert.match(ocr2(scr, 0, 14, 4), /^22\.\d$/, 'big temperature digits');
  assert.match(ocr(scr, 0, 36, 16), /^Humidity    4\d %$/);
  assert.equal(ocr(scr, 0, 46, 19), 'Pressure 1013.2 hPa');
  assert.equal(ocr(scr, 0, 56, 13), 'Trend: steady');
  sim.setEnv('dht', 'tempC', 30);
  run(sim, 3);
  assert.ok(Math.abs(parseFloat(ocr2(scr, 0, 14, 4)) - 30) <= 0.5, `30 °C ± 0.5 (${ocr2(scr, 0, 14, 4)})`);
  assertClean(sim);
});

test('example: kitchen scale', () => {
  const sim = boot(ex('kitchen-scale').project);
  run(sim, 2.5);
  assert.equal(segText(sim.devices.get('disp')).trim(), '0', 'empty scale shows 0');
  sim.setEnv('cell', 'loadKg', 0.25);
  run(sim, 2);
  assert.equal(segText(sim.devices.get('disp')).trim(), '250', '250 g');
  sim.setEnv('tare', 'pressed', true); run(sim, 0.3); sim.setEnv('tare', 'pressed', false);
  run(sim, 2.5);
  assert.equal(segText(sim.devices.get('disp')).trim(), '0', 'tare zeroes the bowl');
  assertClean(sim);
});

test('example: tilt meter on a Li-ion cell', () => {
  const sim = boot(ex('tilt-meter').project);
  run(sim, 6);
  const [, p, r] = /pitch:(-?[\d.]+),roll:(-?[\d.]+)/.exec(lastLine(sim, 'c3')).map(Number);
  assert.ok(Math.abs(p - 9.9) < 1.5 && Math.abs(r - 5.0) < 1.5, `pitch ${p} roll ${r}`);
  assert.equal(ocr(sim.devices.get('oled').display, 0, 0, 10), 'TILT METER');
  assertClean(sim);
});

test('example: fan thermostat — hysteresis, minimum switching time, setpoint knob', () => {
  const sim = boot(ex('fan-thermostat').project);
  const lcd = () => sim.devices.get('lcd').display.text;
  const on = () => sim.devices.get('relay').state.closed;
  const rpm = () => sim.devices.get('fan').phys.rpm;
  run(sim, 3);
  assert.match(lcd()[0], /^22\.\d.C +4\d%RH/);
  assert.equal(lcd()[1], 'Set 25.0 FAN OFF');
  assert.ok(!on() && rpm() === 0, 'fan off below the setpoint');
  sim.setEnv('dht', 'tempC', 28);
  run(sim, 3);
  assert.equal(lcd()[1], 'Set 25.0 FAN ON ');
  assert.ok(on() && rpm() > 5000, `relay closed, fan spinning (${rpm()} rpm)`);
  // inside the ±0.5 °C band nothing changes: no chattering
  sim.setEnv('dht', 'tempC', 25.1);
  run(sim, 12);
  assert.ok(on(), 'still on inside the band');
  sim.setEnv('dht', 'tempC', 23.5);
  run(sim, 3);
  assert.ok(!on() && lcd()[1].endsWith('FAN OFF'), 'off below setpoint − 0.5 °C');
  // hot again straight away: the relay waits out the 10 s minimum switching time
  sim.setEnv('dht', 'tempC', 28);
  run(sim, 4);
  assert.ok(!on(), 'no switch within 10 s of the last one');
  run(sim, 8);
  assert.ok(on(), 'switches once the 10 s are up');
  assert.match(sim.serial('uno').text, /Fan on\s+(tempC:[^\n]+\s+)*Fan off\s+(tempC:[^\n]+\s+)*Fan on/);
  sim.setEnv('knob', 'pos', 0.2);
  run(sim, 2);
  assert.match(lcd()[1], /^Set 19\.0 /);
  assertClean(sim);
});

test('example: rotary encoder menu — turn to pick, press to edit, settings drive the LED', () => {
  const sim = boot(ex('encoder-menu').project);
  const scr = sim.devices.get('oled').display;
  const row = i => 16 + i * 12;
  const value = (i, len) => ocr(scr, 128 - 6 * len, row(i), len);
  const click = () => { sim.setEnv('enc', 'pressed', true); run(sim, 0.2); sim.setEnv('enc', 'pressed', false); run(sim, 0.3); };
  const turnTo = pos => { sim.setEnv('enc', 'position', pos); run(sim, 0.5); };
  const duty = () => sim.circuit.gpioOf('c3', 'GPIO10').p.duty;
  const glow = () => sim.devices.get('led').state.brightness;     // what the 3D LED shows
  run(sim, 1.5);
  assert.equal(ocr(scr, 0, 0, 8), 'SETTINGS');
  assert.equal(ocr(scr, 0, row(0), 12), '> Brightness');
  assert.equal(value(0, 3), '60%');
  assert.ok(Math.abs(duty() - 0.6) < 0.01, `LED at 60 % duty (${duty()})`);
  const at60 = glow();
  assert.ok(at60 > 0.3, `a 100 Ω resistor on 3.3 V lights the LED well (${at60})`);
  click();                                                     // edit brightness: the value is shown inverted
  assert.ok(scr.data[row(0) * scr.w + 109], 'the value being edited is highlighted');
  turnTo(4);                                                   // four clicks clockwise: +20 %
  click();
  assert.equal(value(0, 3), '80%');
  assert.ok(Math.abs(duty() - 0.8) < 0.01, `LED at 80 % duty (${duty()})`);
  assert.ok(Math.abs(glow() / at60 - 0.8 / 0.6) < 0.05, `the LED is brighter in proportion to the duty (${at60} → ${glow()})`);
  turnTo(5);                                                   // one click on: Blink
  assert.equal(ocr(scr, 0, row(1), 7), '> Blink');
  click(); turnTo(7); click();                                 // Off → Slow → Fast
  assert.equal(value(1, 4), 'Fast');
  const seen = new Set();
  run(sim, 1, s => seen.add(s.circuit.gpioOf('c3', 'GPIO10').p.duty > 0));
  assert.equal(seen.size, 2, 'the LED blinks');
  turnTo(-20);                                                 // far anticlockwise: stops at the top item
  assert.equal(ocr(scr, 0, row(0), 12), '> Brightness');
  turnTo(-17); click();                                        // Reset
  assert.equal(ocr(scr, 0, row(3), 7), '> Reset');
  assert.equal(value(0, 3), '60%');
  assert.equal(value(1, 3), 'Off');
  assert.match(sim.serial('c3').text, /Settings reset\s+brightness:60,blink:0,dim:0/);
  assertClean(sim);
});

test('example: gimbal stabiliser — calibrates, then leans the servos against the tilt', () => {
  const sim = boot(ex('gimbal-stabiliser').project);
  const angles = () => ['roll', 'pitch'].map(id => sim.devices.get(id).phys.angle);
  const tilt = (rollDeg, pitchDeg) => {
    const r = rollDeg * Math.PI / 180, p = pitchDeg * Math.PI / 180;
    sim.setEnv('imu', 'ax', -Math.sin(p));
    sim.setEnv('imu', 'ay', Math.sin(r) * Math.cos(p));
    sim.setEnv('imu', 'az', Math.cos(r) * Math.cos(p));
  };
  run(sim, 2.5);
  assert.match(sim.serial('uno').text, /Calibrating: keep the base still and level\.\.\.\s+Gyro drift -?\d+\.\d\d, -?\d+\.\d\d deg\/s removed\. Gimbal ready/);
  for (const a of angles()) assert.ok(Math.abs(a - 90) < 2, `level base: servos at 90° (${angles()})`);
  tilt(20, -15);
  run(sim, 3);
  const [r, p] = angles();
  assert.ok(Math.abs(r - 70) < 3 && Math.abs(p - 105) < 3, `servos lean against the tilt (${r}, ${p})`);
  const [, lr, lp] = /roll:(-?[\d.]+),pitch:(-?[\d.]+)/.exec(lastLine(sim, 'uno')).map(Number);
  assert.ok(Math.abs(lr - 20) < 2 && Math.abs(lp + 15) < 2, `filtered angles (${lr}, ${lp})`);
  tilt(80, 0);                                                 // beyond the frame's 60°: the servo stops at its limit
  run(sim, 4);
  assert.ok(Math.abs(angles()[0] - 30) < 3, `roll correction capped at 60° (${angles()[0]})`);
  assertClean(sim);
});

test('example: obstacle-avoiding car', () => {
  const sim = boot(ex('obstacle-car').project);
  let bumps = [], path = 0, turned = 0, prev = null;
  // a scrape lasts a few milliseconds: look after every 1 ms physics step, as mission 11 does
  const off = sim.on('step', ({ t }) => { if (sim.devices.get('car').phys.bumped) bumps.push(t); });
  run(sim, 45, s => {
    const ph = s.devices.get('car').phys;
    if (prev) { path += Math.hypot(ph.pose.x - prev.x, ph.pose.z - prev.z); turned += Math.abs(((ph.pose.heading - prev.heading + 540) % 360) - 180); }
    prev = { ...ph.pose };
  });
  off();
  // it used to drive dead straight and scrape a wall it closed in on at a slant (the sonar's narrow cone never saw
  // it); weaving sweeps the cone across the car's width
  assert.deepEqual(bumps, [], 'never touches a wall');
  assert.ok(path > 4000 && turned > 360, `drives ${path} mm, turns ${turned}°`);
  assert.match(sim.serial('uno').text, /Obstacle at \d+ cm/);
  assertClean(sim);
});

test('example: line follower', () => {
  const p = ex('line-follower').project;
  const sim = boot(p);
  const pts = p.world.track.points;
  const dist = (x, z) => Math.min(...pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz;
    const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2));
    return Math.hypot(a[0] + u * dx - x, a[1] + u * dz - z);
  }));
  let worst = 0, path = 0, prev = null;
  run(sim, 20, s => {
    const pose = s.devices.get('car').phys.pose;
    worst = Math.max(worst, dist(pose.x, pose.z));
    if (prev) path += Math.hypot(pose.x - prev.x, pose.z - prev.z);
    prev = { ...pose };
  });
  assert.ok(worst < 40, `stays on the line (worst ${worst} mm)`);
  assert.ok(path > 3300, `at least one lap (${path} mm)`);
  assertClean(sim);
});

// the knob positions for joint angles (the sketch maps each knob to its joint's safe range)
const ARM4_MIN = [0, 15, 30, 30], ARM4_MAX = [180, 165, 170, 120];
function arm4Knobs(sim, base = 0) {
  const set = (i, a) => sim.setEnv('knob' + (i + 1), 'pos', (a - ARM4_MIN[i]) / (ARM4_MAX[i] - ARM4_MIN[i]));
  return [
    () => { set(1, 45); set(2, 112); }, () => set(1, 27), () => set(3, 80), () => set(1, 70), () => set(0, base || 140),
  ];
}
test('example: 4-axis arm — demo pick-and-place, serial commands, OLED, knobs take over', () => {
  const sim = boot(ex('arm-4dof-knobs').project);
  const arm = () => sim.devices.get('arm').phys, cube = () => sim.phys.world.objects.find(o => o.id === 'cube');
  const angles = () => ['BASE', 'SHOULDER', 'ELBOW', 'GRIP'].map(j => Math.round(sim.devices.get('arm/' + j).phys.angle));
  const screen = () => [0, 8, 16, 24].map(y => ocr(sim.devices.get('oled').display, 0, y, 21));
  // 1. the taught pick-and-place plays by itself: the cube goes from in front of the arm to its left
  let held = false, maxLift = 0, jerk = 0, prev = null;
  run(sim, 5, s => {
    if (arm().holding === 'cube') held = true;
    const a = s.devices.get('arm/SHOULDER').phys.angle;
    if (prev) jerk = Math.max(jerk, Math.abs(a - prev));
    prev = a;
  });
  assert.match(screen()[0], /^4-AXIS ARM +DEMO/);
  assert.match(screen()[3], /^\d\/9 /, 'the OLED names the demo step');
  run(sim, 10, () => { if (arm().holding === 'cube') { held = true; maxLift = Math.max(maxLift, cube().pos[1] - 12.5); } });
  assert.ok(held && maxLift > 100, `the demo picks the cube up (lifted ${Math.round(maxLift)} mm)`);
  assert.ok(Math.hypot(cube().pos[0] + 182, cube().pos[2] + 305) < 20 && cube().pos[1] < 14, `and puts it down on the left (${cube().pos.map(Math.round)})`);
  // a servo told to jump goes at its full ~350°/s (17° per frame); the sketch's 60°/s moves stay far below that
  assert.ok(jerk < 6, `the shoulder glides: at most ${jerk.toFixed(1)}° per 50 ms frame`);
  assert.match(sim.serial('uno').text, /Step 1: over the cube[\s\S]*Step 9: home[\s\S]*Done\. Turn a knob/);
  assert.deepEqual(angles(), [90, 90, 90, 40], 'home at the end');
  // 2. serial commands
  sim.serial('uno').write('b120 S100 g60\n');
  run(sim, 4);
  assert.deepEqual(angles(), [120, 100, 90, 60], 'B120 S100 G60 moves three joints');
  assert.match(screen()[1], /^B 120 +S 100/);
  sim.serial('uno').write('hello\n');
  run(sim, 1);
  assert.deepEqual(angles(), [120, 100, 90, 60], 'a typo moves nothing');
  assert.match(sim.serial('uno').text, /Unknown command: HELLO\s+Commands: B90 S60/);
  sim.serial('uno').write('S5\n');
  run(sim, 0.5);
  assert.match(sim.serial('uno').text, /The shoulder stays inside its safe range, 15 to 165/);
  // 3. turning a knob hands the arm to the knobs: pick the cube up again where the demo left it
  const knobs = (i, a) => sim.setEnv('knob' + (i + 1), 'pos', (a - ARM4_MIN[i]) / (ARM4_MAX[i] - ARM4_MIN[i]));
  knobs(0, 150); knobs(1, 45); knobs(2, 112); knobs(3, 30);
  run(sim, 5);
  assert.match(sim.serial('uno').text, /Knobs in control\./);
  assert.match(screen()[0], /KNOBS/);
  knobs(1, 27); run(sim, 2.5);
  knobs(3, 78); run(sim, 1.5);
  knobs(1, 70); run(sim, 3);
  assert.equal(arm().holding, 'cube', 'the knobs pick it up again');
  assert.ok(cube().pos[1] > 12.5 + 40, `lifted ${Math.round(cube().pos[1] - 12.5)} mm`);
  assert.ok(sim.devices.get('ubec').state.vout > 4.8, 'the servo supply holds');
  assert.match(sim.serial('uno').text, /base:\d+,shoulder:\d+,elbow:\d+,grip:\d+/);
  assertClean(sim);
});

test('example: linear stage homes, then moves to exact positions', () => {
  const sim = boot(ex('linear-stage-homing').project);
  // where the carriage rests (still for 0.3 s), and how far down homing went
  const rests = [];
  let lowest = Infinity, still = 0, prev = null;
  run(sim, 10.5, s => {
    const x = s.devices.get('stage').phys.x;
    lowest = Math.min(lowest, x);
    still = prev !== null && Math.abs(x - prev) < 0.001 ? still + 0.05 : 0;
    if (Math.abs(still - 0.3) < 0.01) rests.push(x);
    prev = x;
  });
  // the MIN switch clicks 0.5 mm before the end of travel: that spot is the sketch's 0
  assert.ok(lowest > 0.3 && lowest < 0.6, `homing stops at the switch (${lowest})`);
  for (const want of [50, 150]) assert.ok(rests.some(x => Math.abs(x - 0.5 - want) < 0.05), `rests at ${want} mm (${rests})`);
  assert.match(sim.serial('uno').text, /Homing\.\.\.\s+Home found: carriage at 3 mm\s+Moving to 50 mm\s+Moving to 150 mm\s+Moving to 10 mm/);
  assertClean(sim);
});

test('example: 6-axis arm — pick-and-place, serial commands, OLED', () => {
  const sim = boot(ex('arm-6dof-pca9685').project);
  const oled = () => sim.devices.get('oled').display;
  const angles = () => ['BASE', 'SHOULDER', 'ELBOW', 'WRIST', 'ROLL', 'GRIP'].map(j => Math.round(sim.devices.get('arm/' + j).phys.angle));
  let held = false, step = '';
  run(sim, 15, s => {
    if (s.devices.get('arm').phys.holding === 'cube') held = true;
    if (/^4\/9 lift/.test(ocr(oled(), 0, 54, 10))) step = ocr(oled(), 0, 54, 10);
  });
  assert.ok(held, 'the recorded program picks the cube up');
  assert.equal(step, '4/9 lift  ', 'the OLED names the step being played');
  const cube = sim.phys.world.objects.find(o => o.id === 'cube');
  assert.ok(Math.hypot(cube.pos[0] - 174, cube.pos[2] + 290) < 25 && cube.pos[1] < 14, `and places it (${cube.pos.map(Math.round)})`);
  assert.match(sim.serial('esp').text, /Step 1\/9: over the cube[\s\S]*Step 9\/9: home\s+Done\./);
  assert.equal(ocr(oled(), 0, 0, 10), '6-AXIS ARM');
  assert.equal(ocr(oled(), 0, 14, 5), 'B  90');
  sim.serial('esp').write('b120 s100 g60\n');
  run(sim, 3);
  assert.ok(Math.abs(sim.devices.get('arm/BASE').phys.angle - 120) < 2, 'B120 turns the base');
  const before = angles();
  sim.serial('esp').write('hello\n');
  run(sim, 1);
  assert.match(sim.serial('esp').text, /Unknown command: HELLO/);
  assert.deepEqual(angles(), before, 'a word that merely contains joint letters (HELLO: E, L) moves nothing');
  sim.serial('esp').write('W200\n');
  run(sim, 0.5);
  assert.match(sim.serial('esp').text, /The wrist stays inside its safe range, 0 to 180/);
  assertClean(sim);
});

test('example: self-balancing robot stays up, holds its spot and recovers from a push', () => {
  const sim = boot(ex('balance-bot').project);
  const ph = () => sim.devices.get('bot').phys;
  // R6: its speed and distance come from the N20 encoders (it used to estimate them from the motor command)
  for (const pin of ['EL_A', 'EL_B', 'ER_A', 'ER_B', 'ENC_VCC', 'ENC_GND']) assert.ok(sim.graph.wired('bot', pin), `encoder pin ${pin} is wired`);
  assert.match(ex('balance-bot').project.code.esp, /Encoder leftWheel\(33, 32\);[\s\S]*leftWheel\.read\(\) \+ rightWheel\.read\(\)/);
  let worst = 0, far = 0, spot = null, hold = 0;
  run(sim, 25, s => {
    const p = ph();
    if (s.time > 2) worst = Math.max(worst, Math.abs(p.tilt));
    far = Math.max(far, Math.hypot(p.pose.x, p.pose.z));
    if (s.time >= 5) {
      spot ??= { ...p.pose };
      hold = Math.max(hold, Math.hypot(p.pose.x - spot.x, p.pose.z - spot.z));
    }
  });
  assert.equal(ph().fallen, false);
  assert.ok(worst < 3, `tilt stays small (${worst.toFixed(2)}°)`);
  // the start: it is switched on leaning 1° and has fallen further by the time the ESP32 runs; catching that rolls it
  assert.ok(far < 100, `catching the start rolls it only a little (${Math.round(far)} mm)`);
  // the IMU is never mounted perfectly level: with the wrong "upright" the robot crept 4–11 cm; the learnt upright and
  // the distance term hold it on its spot
  assert.ok(hold < 25, `it holds its spot within about 2 cm for 20 s (${hold.toFixed(1)} mm)`);
  assert.match(lastLine(sim, 'esp'), /angle:-?[\d.]+,pwm:-?\d+,mm:-?\d+/);
  // a push: tip it 8° (forwards, then backwards) and let go; it must catch itself and come back near its spot
  for (const tip of [8, -8]) {
    const before = { ...ph().pose };
    ph().tilt = tip;
    sim.phys.reset({ keepPose: true });
    let after = 0;
    run(sim, 12, () => { after = Math.max(after, Math.abs(ph().tilt)); });
    assert.equal(ph().fallen, false, `catches a ${tip}° push`);
    const back = Math.hypot(ph().pose.x - before.x, ph().pose.z - before.z);
    assert.ok(back < 80, `after a ${tip}° push it rolls back near its spot (${Math.round(back)} mm away, leaned up to ${after.toFixed(1)}°)`);
  }
  assertClean(sim);
});

// The electronics ride on the robots (a wire from the robot to the bench would pull tight as it drives off), and on
// the deck itself: the riders rule only needs a part's centre inside the kit's footprint, but beside a car's wheel
// there is no plate (the part would be drawn on the floor) and the pin strips must stay free for their wires.
const DECKS = {
  // car_2wd (models/kits-vehicles.js car2wd): acrylic plate between the wheels; strips for the motors at the sides,
  // the sonar at the front (only when fitted, with a notch in the plate) and the line sensors at the back
  car_2wd: P => ({
    deck: { x0: -71, x1: 71, z0: -67.5, z1: 67.5 },
    keepOut: [{ x0: -41.5, x1: -38.5, z0: 43, z1: 49 }, { x0: 38.5, x1: 41.5, z0: 43, z1: 49 },
      ...(P.sonar !== false ? [{ x0: -6, x1: 6, z0: -36, z1: -32 }, { x0: -24, x1: 24, z0: -67.5, z1: -51.5 }] : []),
      ...(P.lineSensors !== false ? [{ x0: -7.5, x1: 7.5, z0: 52, z1: 56 }] : [])],
  }),
  // balance_bot: the top deck between the wheels, 2 × (inner wheel face − 2) wide and 70 deep; its strips are on the
  // middle deck below
  balance_bot: P => {
    const half = (P.motor === 'motor_tt' ? 80 : 88) / 2;
    return { deck: { x0: -half, x1: half, z0: -35, z1: 35 }, keepOut: [] };
  },
};
test('examples and missions: the robots carry their electronics on the deck, clear of the pin strips', () => {
  const builds = [...['obstacle-car', 'line-follower', 'balance-bot'].map(id => [id, ex(id).project]),
    ...['robo-11', 'robo-12', 'robo-13'].flatMap(id => [[`${id} starter`, mission(id).starter], [`${id} solution`, mission(id).solution]])];
  for (const [name, prj] of builds) {
    const riders = ridersOf(prj);
    const kits = prj.devices.filter(d => DECKS[d.type]);
    assert.equal(kits.length, 1, name);
    const kit = kits[0], { deck, keepOut } = DECKS[kit.type]({ ...MODULE[kit.type].props, ...kit.props });
    assert.equal(kit.pose.rot || 0, 0, `${name}: the robot starts facing −z (the deck boxes below are not rotated)`);
    const on = prj.devices.filter(d => d !== kit && !d.mount);
    assert.ok(on.length >= 3, `${name}: the electronics are on the robot`);
    for (const d of on) {
      assert.equal(riders.get(d.id), kit.id, `${name}: ${d.id} rides on the ${kit.id}`);
      const b = box({ ...d, pose: { ...d.pose, x: d.pose.x - kit.pose.x, z: d.pose.z - kit.pose.z } });
      assert.ok(b.x0 >= deck.x0 - 1 && b.x1 <= deck.x1 + 1 && b.z0 >= deck.z0 - 1 && b.z1 <= deck.z1 + 1,
        `${name}: ${d.id} sits on the deck (${JSON.stringify(b)} vs ${JSON.stringify(deck)})`);
      for (const k of keepOut) assert.ok(!(b.x0 < k.x1 && k.x0 < b.x1 && b.z0 < k.z1 && k.z0 < b.z1), `${name}: ${d.id} leaves the pin strip at ${JSON.stringify(k)} free`);
    }
    assert.deepEqual(prj.wires.filter(w => ![w.a.dev, w.b.dev].every(id => id === kit.id || riders.get(id) === kit.id)), [], `${name}: no wire leaves the robot`);
  }
});

// ---------------------------------------------------------------- missions
test('missions: 13 missions in the documented shape, rising difficulty', () => {
  assert.equal(MISSIONS.length, 13);
  const order = { starter: 0, intermediate: 1, advanced: 2 };
  MISSIONS.forEach((m, i) => {
    assert.equal(m.id, `robo-${String(i + 1).padStart(2, '0')}`);
    assert.ok(m.title && m.brief && m.learn && m.goal, m.id);
    assert.ok(Array.isArray(m.needs) && m.needs.every(n => MODULE[n.type] && n.n >= 1 && n.note), `${m.id} needs`);
    assert.ok(Array.isArray(m.hints) && m.hints.length >= 2, `${m.id} hints`);
    assert.equal(typeof m.check, 'function');
    if (i) assert.ok(order[m.level] >= order[MISSIONS[i - 1].level], `${m.id} is not easier than the one before`);
    for (const [what, prj] of [['starter', m.starter], ['solution', m.solution]]) {
      if (!prj) continue;
      assert.deepEqual(normalizeProject(prj).notes, [], `${m.id} ${what} loads without repairs`);
      assertTidy(prj, `${m.id} ${what}`);
    }
  });
});

// run a project under a mission's check (as the app does, about once a second, plus our extra calls), with a script
// of [seconds, action] steps; returns the last status
function attempt(m, prj, script) {
  const sim = boot(prj);
  let st = m.check(sim, prj);
  for (const [secs, act] of script) {
    act?.(sim);
    const n = Math.round(secs / 0.05);
    for (let i = 0; i < n; i++) { sim.step(0.05); if (i % 10 === 9) st = m.check(sim, prj); }
    st = m.check(sim, prj);
  }
  return { st, sim };
}
const passes = (m, prj, script) => {
  const { st, sim } = attempt(m, prj, script);
  assert.ok(st.pass, `${m.id} solution passes: ${JSON.stringify(st.notes)}`);
  assert.ok(st.stars >= 2, `${m.id} solution earns at least two stars (${st.stars}): ${JSON.stringify(st.notes)}`);
  assert.equal(st.progress, 1);
  return { st, sim };
};
const fails = (m, prj, script, re) => {
  const { st } = attempt(m, prj, script);
  assert.equal(st.pass, false, `${m.id} wrong build fails`);
  assert.ok(st.notes.some(n => re.test(n)), `${m.id} says why (${re}): ${JSON.stringify(st.notes)}`);
  return st;
};
// a mission's own starter must not pass as it is
const starterFails = (m, secs = 3) => {
  const { st } = attempt(m, m.starter, [[secs]]);
  assert.equal(st.pass, false, `${m.id} starter does not pass by itself`);
  assert.ok(st.notes.length, `${m.id} starter gets a hint`);
};
const swapWire = (prj, from, to) => {
  const [d, p] = from.split('.'), [d2, p2] = to.split('.');
  for (const w of prj.wires) for (const e of [w.a, w.b]) if (e.dev === d && e.pin === p) { e.dev = d2; e.pin = p2; }
  return prj;
};

test('mission 1: blink — solution, starter, LED without resistor', () => {
  const m = mission('robo-01');
  const { st } = passes(m, m.solution, [[4.5]]);
  assert.equal(st.stars, 3);
  starterFails(m);
  const bare = project({
    name: 'no resistor', parts: [part('uno', 'uno', -50, 70), part('led', 'led', 60, 60)],
    wires: [wire('uno.D13', 'led.A', 'green'), wire('led.K', 'uno.GND1', 'black')], code: { uno: m.solution.code.uno },
  });
  fails(m, bare, [[3]], /resistor/i);
  // fixing the build and replacing the burnt parts starts a new attempt that can pass
  const sim = boot(bare);
  m.check(sim, bare);
  run(sim, 2);
  assert.equal(m.check(sim, bare).pass, false);
  const fixed = clone(m.solution);
  sim.update(fixed);
  sim.repair();
  for (let i = 0; i < 5; i++) { run(sim, 1); m.check(sim, fixed); }
  const again = m.check(sim, fixed);
  assert.ok(again.pass, `passes after the fix: ${JSON.stringify(again.notes)}`);
});

test('missions: the per-step sampler sees blinks that once-a-second checks would miss, and lets go when checks stop', () => {
  const m = mission('robo-01');
  const sim = boot(m.solution);
  let st = m.check(sim, m.solution);
  // the LED is on for 1 s and off for 1 s: checked every 2 s it shows the same state every time
  const seen = new Set();
  for (let k = 0; k < 4; k++) { run(sim, 2); seen.add(sim.devices.get('led').state.on); st = m.check(sim, m.solution); }
  assert.equal(seen.size, 1, 'the checks alone see the LED in one state');
  assert.ok(st.pass, `blinks counted between checks: ${JSON.stringify(st.notes)}`);
  assert.equal(sim.listeners.get('step')?.size, 1, 'one sampler while the mission is being checked');
  run(sim, 4);                                                 // no more checks: the mission was left
  assert.equal(sim.listeners.get('step')?.size ?? 0, 0, 'the sampler unsubscribed by itself');
});

// missions-wireless.js samples with the same helper: one sampler per simulation, whichever mission module calls it
test('missions: sampleEveryStep runs after every 1 ms substep, each call replaces the function, null stops it', () => {
  const sim = boot(ex('blink').project);
  const seen = { a: [], b: 0 };
  sampleEveryStep(sim, s => seen.a.push(s.time));
  run(sim, 0.1);
  assert.ok(Math.abs(seen.a.length - 100) <= 1, `100 samples in 0.1 s (${seen.a.length})`);
  assert.ok(seen.a.slice(1).every((t, i) => Math.abs(t - seen.a[i] - 0.001) < 1e-9), 'one per 1 ms substep');
  sampleEveryStep(sim, () => seen.b++);
  const n = seen.a.length;
  run(sim, 0.1);
  assert.equal(seen.a.length, n, 'the first function was replaced');
  assert.ok(Math.abs(seen.b - 100) <= 1, `the new one samples (${seen.b})`);
  assert.equal(sim.listeners.get('step')?.size, 1, 'still one sampler');
  sampleEveryStep(sim, null);
  run(sim, 0.05);
  assert.equal(sim.listeners.get('step')?.size ?? 0, 0, 'null stops it');
  let bad = 0;
  sampleEveryStep(sim, () => { bad++; throw new Error('broken sample'); });
  run(sim, 0.05);
  assert.equal(bad, 1, 'a sample function that throws is dropped at once');
  assert.equal(sim.listeners.get('step')?.size ?? 0, 0);
});

test('mission 2: button with INPUT_PULLUP — solution, floating input', () => {
  const m = mission('robo-02');
  const hold = v => sim => sim.setEnv('btn', 'pressed', v);
  const script = [[1], [1, hold(true)], [1.2, hold(false)], [0.6, hold(true)], [0.6, hold(false)]];
  const { st } = passes(m, m.solution, script);
  assert.equal(st.stars, 3);
  starterFails(m);
  const floating = clone(m.solution);
  floating.wires.find(w => w.a.pin === 'a22').b = { dev: 'uno', pin: '5V' };
  floating.wires.find(w => w.a.pin === 'a22').color = 'red';
  floating.code.uno = floating.code.uno.replace('INPUT_PULLUP', 'INPUT');
  fails(m, floating, script, /nothing pulls the pin down/);
});

test('mission 3: servo to 90° — solution, servo on the Uno 5 V pin', () => {
  const m = mission('robo-03');
  const { st } = passes(m, m.solution, [[3]]);
  assert.equal(st.stars, 3);
  starterFails(m);
  const onUno = clone(m.solution);
  swapWire(onUno, 'rail.V4', 'uno.5V');
  for (const w of onUno.wires) if (w.a.dev === 'servo' && w.a.pin === 'GND') w.b = { dev: 'uno', pin: 'GND2' };
  fails(m, onUno, [[3]], /brownout/);
  const sloppy = clone(m.solution);
  sloppy.code.uno = sloppy.code.uno.replace('servo.attach(9, 500, 2400);', 'servo.attach(9);');
  assert.equal(attempt(m, sloppy, [[3]]).st.stars, 2, 'the default pulse range is 2° off: two stars');
});

test('mission 4: knob → servo — solution, wiper on the wrong pin', () => {
  const m = mission('robo-04');
  const knob = v => sim => sim.setEnv('knob', 'pos', v);
  const script = [[2, knob(0.1)], [2.5, knob(0.5)], [2.5, knob(0.9)]];
  const { st } = passes(m, m.solution, script);
  assert.equal(st.stars, 3);
  starterFails(m);
  fails(m, swapWire(clone(m.solution), 'uno.A0', 'uno.A1'), script, /wiper is on A1, but the sketch reads A0/);
});

test('mission 5: DC motor both ways — solution, motor straight on a pin', () => {
  const m = mission('robo-05');
  const { st } = passes(m, m.solution, [[6]]);
  assert.equal(st.stars, 3);
  starterFails(m);
  const pinned = project({
    name: 'motor on a pin', parts: [part('motor', 'motor_tt', 50, -90), part('uno', 'uno', -60, 110)],
    wires: [wire('uno.D9', 'motor.M+', 'red'), wire('motor.M-', 'uno.GND1', 'black')],
    code: { uno: 'void setup() { pinMode(9, OUTPUT); }\nvoid loop() { digitalWrite(9, HIGH); delay(1000); digitalWrite(9, LOW); delay(1000); }\n' },
  });
  fails(m, pinned, [[2]], /motor driver/);
});

test('mission 6: ESP32 on a Li-ion cell — solution, cell into 3V3', () => {
  const m = mission('robo-06');
  const { st } = passes(m, m.solution, [[7]]);
  assert.equal(st.stars, 3);
  starterFails(m);
  const direct = clone(m.starter);
  direct.wires = [{ id: 'w1', ...wire('cell.+', 'c3.3V3', 'red') }, { id: 'w2', ...wire('cell.-', 'c3.GND', 'black') }];
  fails(m, direct, [[2]], /3\.6 V/);
});

test('mission 7: OLED on the ESP32-C3 — solution, DevKit-style pins', () => {
  const m = mission('robo-07');
  const { st } = passes(m, m.solution, [[3]]);
  assert.equal(st.stars, 3);
  starterFails(m);
  const wrong = swapWire(swapWire(clone(m.solution), 'c3.GPIO8', 'c3.GPIO4'), 'c3.GPIO9', 'c3.GPIO5');
  fails(m, wrong, [[3]], /SDA is on GPIO4 and SCL on GPIO5/);
});

test('mission 8: MPU6050 tilt — solution, radians instead of degrees', () => {
  const m = mission('robo-08');
  const tilt = (ax, ay, az) => sim => { sim.setEnv('imu', 'ax', ax); sim.setEnv('imu', 'ay', ay); sim.setEnv('imu', 'az', az); };
  const script = [[5], [5, tilt(0.5, 0, 0.866)]];
  const { st } = passes(m, m.solution, script);
  assert.equal(st.stars, 3);
  starterFails(m);
  const radians = clone(m.solution);
  radians.code.c3 = radians.code.c3.replaceAll(' * RAD_TO_DEG', '');
  assert.notEqual(radians.code.c3, m.solution.code.c3, 'the tilt meter converts to degrees with RAD_TO_DEG');
  fails(m, radians, script, /something else/);
});

test('mission 9: 4-axis arm lifts the cube — solution, servos on the Uno 5 V pin', () => {
  const m = mission('robo-09');
  const script = sim => [[2], ...arm4Knobs(sim).map((f, i) => [[3, 2, 1.5, 3, 3][i], f])];
  const { st: sol, sim } = attemptArm(m, m.solution, script);
  assert.ok(sol.pass && sol.stars >= 2, `solution: ${JSON.stringify(sol)}`);
  assertClean(sim);                                      // the UBEC charging the 1000 µF rail capacitor is no overload
  starterFails(m);
  // a note about the arm's servos names them as the simulation (and the Checks tab) does
  const { st: unpowered, sim: s0 } = attemptArm(m, m.starter, () => [[1]]);
  const names = ['BASE', 'SHOULDER', 'ELBOW', 'GRIP'].map(j => s0.devices.get('arm/' + j).label);
  assert.ok(unpowered.notes.some(n => names.every(l => n.includes(l)) && /no power/.test(n)), `${JSON.stringify(names)} in ${JSON.stringify(unpowered.notes)}`);
  const onUno = clone(m.starter);
  ['BASE', 'SHOULDER', 'ELBOW', 'GRIP'].forEach((j, i) => onUno.wires.push(
    { id: 'x' + i, ...wire(`arm.${j}_VCC`, 'uno.5V', 'red') }, { id: 'y' + i, ...wire(`arm.${j}_GND`, 'uno.GND1', 'black') }));
  const { st: bad } = attemptArm(m, onUno, script);
  assert.equal(bad.pass, false);
  assert.ok(bad.notes.some(n => /USB fuse/.test(n)) && bad.notes.some(n => /brownout/.test(n)), JSON.stringify(bad.notes));
});
// the knob script needs the running sim, so mission 9 has its own runner
function attemptArm(m, prj, script) {
  const sim = boot(prj);
  let st = m.check(sim, prj);
  for (const [secs, act] of script(sim)) {
    act?.();
    const n = Math.round(secs / 0.05);
    for (let i = 0; i < n; i++) { sim.step(0.05); if (i % 10 === 9) st = m.check(sim, prj); }
    st = m.check(sim, prj);
  }
  return { st, sim };
}

test('mission 10: six servos on a PCA9685 — solution, servo power missing', () => {
  const m = mission('robo-10');
  passes(m, m.solution, [[10]]);
  starterFails(m);
  const unpowered = clone(m.solution);
  unpowered.wires = unpowered.wires.filter(w => w.a.dev !== 'psu' && w.b.dev !== 'psu');
  unpowered.devices = unpowered.devices.filter(d => d.id !== 'psu');
  fails(m, unpowered, [[4]], /no power/);
});

test('mission 11: the car avoids the walls — solution, blind car', () => {
  const m = mission('robo-11');
  const { st } = passes(m, m.solution, [[32]]);
  assert.equal(st.stars, 3);
  starterFails(m);
  const blind = clone(m.starter);
  blind.code = clone(m.replacedCode);          // the old starter sketch, which never looks at the sensor
  blind.wires.push(...[wire('uno.5V', 'car.US_VCC', 'red'), wire('uno.GND2', 'car.US_GND', 'black'), wire('uno.D12', 'car.US_TRIG', 'yellow'), wire('uno.D11', 'car.US_ECHO', 'purple')]
    .map((w, i) => ({ id: 'z' + i, ...w })));
  fails(m, blind, [[10]], /hit a wall/);
  // a new program and the car put back at its start: a new attempt (USB plugged in here, so sim.upload() can flash it)
  const usb = clone(blind);
  usb.devices.find(d => d.id === 'uno').props.usb = true;
  const sim = boot(usb);
  m.check(sim, usb);                                     // the app checks right after loading
  run(sim, 8);
  assert.match(m.check(sim, usb).notes.join(' '), /hit a wall/);
  assert.ok(sim.upload('uno', m.solution.code.uno).uploaded);
  sim.phys.reset();
  for (let i = 0; i < 32; i++) { run(sim, 1); m.check(sim, usb); }
  const again = m.check(sim, usb);
  assert.ok(again.pass, `passes on the second attempt: ${JSON.stringify(again.notes)}`);
});

test('mission 12: follow the line — solution, sensors swapped', () => {
  const m = mission('robo-12');
  const { st } = passes(m, m.solution, [[16]]);
  assert.equal(st.stars, 3);
  starterFails(m);
  const swapped = clone(m.solution);
  for (const w of swapped.wires) for (const e of [w.a, w.b]) if (e.dev === 'car' && e.pin === 'LS_L') e.pin = 'LS_R'; else if (e.dev === 'car' && e.pin === 'LS_R') e.pin = 'LS_L';
  fails(m, swapped, [[12]], /left the line/);
});

test('mission 13: balance for 10 s — solution, wrong sign', () => {
  const m = mission('robo-13');
  passes(m, m.solution, [[12]]);
  starterFails(m);
  const flipped = clone(m.solution);
  flipped.code.esp = flipped.code.esp.replace(/const float Kp = ([\d.]+);/, 'const float Kp = -$1;');
  assert.notEqual(flipped.code.esp, m.solution.code.esp, 'the balance sketch declares const float Kp');
  fails(m, flipped, [[6]], /fell over/);
  // the app first looks a second after Run, and the starter has fallen by then: that is this attempt's fall (it used
  // to say "lying on the floor from an earlier attempt")
  const sim = boot(m.starter);
  run(sim, 1.2);
  assert.match(m.check(sim, m.starter).notes.join(' '), /fell over after \d/);
  // power-cycled without standing it up: now it really is lying there from the attempt before
  sim.reset();
  run(sim, 1.2);
  assert.match(m.check(sim, m.starter).notes.join(' '), /lying on the floor/);
});

// ---------------------------------------------------------------- simulator behaviour the examples rely on
// These began as reproductions of simulator issues outside area C (each forced a simplified build); they are fixed
// now, and keep the realistic builds honest.
const bench = (parts, wires, code = {}) => project({ name: 'bench', parts, wires, code });

test('sim: a 5 V adapter charging a 1000 µF bulk capacitor raises no warnings', () => {
  const sim = boot(bench(
    [part('psu', 'psu_5v', -100, 0, { props: { amps: 2 } }), part('cap', 'capacitor', 0, 0, { props: { C: 1000e-6, V: 10 } })],
    [wire('psu.V+', 'cap.+', 'red'), wire('psu.V-', 'cap.-', 'black')]));
  run(sim, 0.5);
  assert.deepEqual(sim.events.map(e => e.msg), [], 'a 5 V adapter charging 1000 µF is not "overloaded" and nothing flows back into it');
});

test('sim: a TP4056 with its USB unplugged runs the load from the cell (no floating IN+)', () => {
  const sim = boot(bench(
    [part('cell', 'cell_18650', -150, 0), part('chg', 'tp4056', -50, 0, { props: { usb: false } }), part('r', 'resistor', 40, 0, { props: { R: 100 } })],
    [wire('cell.+', 'chg.B+', 'red'), wire('cell.-', 'chg.B-', 'black'), wire('chg.OUT+', 'r.1', 'red'), wire('chg.OUT-', 'r.2', 'black')]));
  run(sim, 0.5);
  assert.ok(!sim.devices.get('chg').status.damaged, sim.devices.get('chg').status.damaged);
  assert.deepEqual(sim.events.filter(e => e.level !== 'info').map(e => e.msg), []);
});

test('sim: cell → TP4056 → MT3608 → ESP32 settles and the board runs', () => {
  const sim = boot(bench(
    [part('cell', 'cell_18650', -200, 0), part('chg', 'tp4056', -100, 0), part('boost', 'mt3608', -30, 0), part('esp', 'esp32', 80, 0, { props: { usb: false } })],
    [wire('cell.+', 'chg.B+', 'red'), wire('cell.-', 'chg.B-', 'black'), wire('chg.OUT+', 'boost.VIN+', 'red'), wire('chg.OUT-', 'boost.VIN-', 'black'),
      wire('boost.VOUT+', 'esp.VIN', 'red'), wire('boost.VOUT-', 'esp.GND1', 'black')],
    { esp: 'void setup() {}\nvoid loop() {}\n' }));
  run(sim, 1.5);
  assert.equal(sim.devices.get('esp').mcu.state, 'running');
  assert.deepEqual(sim.events.filter(e => e.level !== 'info').map(e => e.msg), []);
});

test('sim: an LM2596 joins IN− and OUT− inside the module, so the ground through it is common', () => {
  const sim = boot(bench(
    [part('bat', 'pack_18650_2s', -200, 0), part('buck', 'lm2596', -80, 0, { props: { vout: 5 } }), part('esp', 'esp32', 40, 0)],
    [wire('bat.+', 'buck.IN+', 'red'), wire('bat.-', 'buck.IN-', 'black'), wire('buck.OUT+', 'esp.VIN', 'red'), wire('buck.OUT-', 'esp.GND1', 'black')],
    { esp: 'void setup() {}\nvoid loop() {}\n' }));
  assert.ok(sim.connected({ dev: 'bat', pin: '-' }, { dev: 'esp', pin: 'GND1' }) || sim.graph.commonGround('bat', 'esp'), 'the battery − and the board GND are one ground on a real module');
});

test('sim: opening the gripper lets go of the cube without a "slipped" warning', () => {
  const sim = boot(ex('arm-6dof-pca9685').project);
  run(sim, 12);
  assert.deepEqual(sim.events.filter(e => /slipped/.test(e.msg)).map(e => e.msg), []);
});

test('sim: the static supply check does not ask for a bulk capacitor that is already on the rail', () => {
  const sim = boot(ex('arm-4dof-knobs').project);
  assert.deepEqual(sim.checks().filter(c => /add a 1000 µF capacitor/.test(c.fix)).map(c => c.msg), []);
});

test('sim: ESP32-C3 GPIO8/GPIO9 as I2C (its own SDA/SCL, held HIGH by the pull-ups) give no boot-pin warning', () => {
  const sim = boot(mission('robo-07').solution);
  assert.deepEqual(sim.checks().filter(c => /boot pin/.test(c.msg)).map(c => c.msg), []);
});

test('sim: a 330 Ω series resistor in the WS2812 data line still passes the data', () => {
  const sim = boot(bench(
    [part('uno', 'uno', -60, 60), part('ring', 'ws2812_strip', 60, -60, { props: { count: 8, shape: 'ring' } }), part('r', 'resistor', 0, 0, { props: { R: 330 } }), part('psu', 'psu_5v', -150, -60, { props: { amps: 2 } })],
    [wire('psu.V+', 'ring.5V', 'red'), wire('psu.V-', 'ring.GND', 'black'), wire('uno.GND1', 'ring.GND', 'black'), wire('uno.D6', 'r.1', 'green'), wire('r.2', 'ring.DIN', 'green')],
    { uno: '#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel px(8, 6, NEO_GRB + NEO_KHZ800);\nvoid setup() { px.begin(); px.fill(px.Color(0, 40, 0)); px.show(); }\nvoid loop() {}\n' }));
  run(sim, 0.5);
  assert.ok(Array.from(sim.devices.get('ring').display.data).some(v => v > 0), 'the 330 Ω DIN resistor every NeoPixel guide recommends still passes the data');
});

test('sim: an A4988 with RST joined to SLP does not warn "RST is not connected" at start-up', () => {
  const sim = boot(ex('linear-stage-homing').project);
  run(sim, 0.2);
  assert.deepEqual(sim.events.filter(e => /RST is not connected/.test(e.msg)).map(e => e.msg), []);
});

test('sim: the HX711 delivers one reading per ~100 ms, and tare(10) right after begin() works', () => {
  const p = clone(ex('kitchen-scale').project);
  p.code.uno = '#include <HX711.h>\nHX711 s;\nvoid setup() { Serial.begin(115200); s.begin(3, 2); s.tare(10); }\nvoid loop() { s.read(); Serial.println(millis()); }\n';
  const sim = boot(p);
  run(sim, 3);
  assert.deepEqual(sim.events.filter(e => /never reports/.test(e.msg)).map(e => e.msg), []);
  const t = sim.serial('uno').text.trim().split('\n').map(Number).filter(Number.isFinite);
  assert.ok(t.slice(1).every((v, i) => v - t[i] >= 80), `one reading per ~100 ms (${t.slice(0, 8)})`);
});

test('sim: a UBEC charging a 1000 µF capacitor at switch-on stays quiet (its 3 A rating is continuous, the inrush lasts ~1 ms)', () => {
  const ubec = boot(bench(
    [part('bat', 'lipo_2s', -200, 0), part('ubec', 'ubec', -80, 0, { props: { vout: 5 } }), part('cap', 'capacitor', 0, 0, { props: { C: 1000e-6, V: 16 } })],
    [wire('bat.+', 'ubec.IN+', 'red'), wire('bat.-', 'ubec.IN-', 'black'), wire('ubec.OUT+', 'cap.+', 'red'), wire('ubec.OUT-', 'cap.-', 'black')]));
  run(ubec, 0.5);
  const v = ubec.measure({ dev: 'cap', pin: '+' }, { dev: 'cap', pin: '-' }).v;
  assert.ok(v < 5.3, `the UBEC's 5 V rail stays near 5 V with only a capacitor on it (${v} V)`);
  assert.deepEqual(ubec.events.map(e => e.msg), [], 'charging the bulk capacitor is a short inrush, not a continuous overload');
});

test('sim: an LED on a PWM pin glows in proportion to the duty (analogWrite(9, 64) ≈ a quarter of fully on)', () => {
  const sim = boot(bench(
    [part('uno', 'uno', -80, 0), part('r', 'resistor', 0, 0, { props: { R: 220 } }), part('led', 'led', 40, 0)],
    [wire('uno.D9', 'r.1', 'green'), wire('r.2', 'led.A', 'green'), wire('led.K', 'uno.GND1', 'black')],
    { uno: 'void setup() { pinMode(9, OUTPUT); analogWrite(9, 64); }\nvoid loop() {}\n' }));
  run(sim, 0.5);
  const full = (5 - 2) / 220;                                   // ≈ 13.6 mA while the pin is HIGH
  const i = sim.devices.get('led').state.i;
  assert.ok(Math.abs(i - full * 64 / 255) < 0.0015, `average LED current ≈ 25 % of ${(full * 1000).toFixed(1)} mA (got ${(i * 1000).toFixed(2)} mA)`);
});

test('sim: a DC motor switched onto an LM2596 output starts cleanly (no "could not settle", nothing flows back into the adapter)', () => {
  const sim = boot(bench(
    [part('psu', 'psu_5v', -150, 0, { props: { amps: 2 } }), part('buck', 'lm2596', -50, 0, { props: { vout: 3 } }),
      part('sw', 'power_switch', 20, 0, { props: { on: false } }), part('fan', 'motor_130', 80, 0)],
    [wire('psu.V+', 'buck.IN+', 'red'), wire('psu.V-', 'buck.IN-', 'black'), wire('buck.OUT+', 'sw.A', 'red'), wire('sw.B', 'fan.M+', 'red'),
      wire('fan.M-', 'buck.OUT-', 'black')]));
  run(sim, 0.5);
  sim.devices.get('sw').props.on = true;
  run(sim, 1);
  assert.ok(sim.devices.get('fan').phys.rpm > 5000, 'the motor runs');
  assert.deepEqual(sim.events.filter(e => e.level !== 'info').map(e => `${e.dev}: ${e.msg}`), [], 'a motor starting on a buck converter is not a back-feed');
});

test('sim: a DHT22 read every 2000 ms by millis() answers every time (the library\'s own minimum interval)', () => {
  const p = clone(ex('fan-thermostat').project);
  p.code.uno = '#include <DHT.h>\nDHT dht(2, DHT22);\nunsigned long last = 0;\nvoid setup() { Serial.begin(9600); dht.begin(); }\n' +
    'void loop() { if (millis() - last >= 2000) { last = millis(); Serial.println(isnan(dht.readTemperature()) ? "fail" : "ok"); } }\n';
  const sim = boot(p);
  run(sim, 13);
  assert.ok((sim.serial('uno').text.match(/ok/g)?.length ?? 0) >= 5, `a read every 2 s for 13 s (${sim.serial('uno').text.trim().split('\n')})`);
  assert.doesNotMatch(sim.serial('uno').text, /fail/, 'the DHT library allows a read every 2000 ms, so the sensor answers every one');
});

test('missions come with finished code: the starter runs the solution sketch, compiles, and wiring alone passes', async () => {
  const { WIRELESS_MISSIONS } = await import('../src/robotics/app/missions-wireless.js');
  const { RoboController, memoryStorage } = await import('../src/robotics/app/controller.js');
  const key = w => [`${w.a.dev}.${w.a.pin}`, `${w.b.dev}.${w.b.pin}`].sort().join('~');
  for (const m of [...MISSIONS, ...WIRELESS_MISSIONS]) {
    assert.deepEqual(m.starter.code, m.solution.code, `${m.id}: finished sketch`);
    const have = new Set(m.starter.wires.map(key));
    assert.ok(m.solution.wires.some(w => !have.has(key(w))) || m.solution.devices.length > m.starter.devices.length, `${m.id}: something is left to connect`);
    const sim = boot(m.starter);
    for (const id of Object.keys(m.starter.code)) assert.ok(sim.devices.get(id).mcu.compiled?.ok, `${m.id}: ${id} compiles`);
    assert.ok(m.hints.length >= 2 && Array.isArray(m.connect), m.id);
    assert.ok(!/undefined|null/.test(m.hints.join(' ')), m.id);
  }
  // a half-built design from before: untouched code is finished, the user's own code stays
  const m = mission('robo-02');
  for (const [mine, want] of [[m.replacedCode.uno, m.solution.code.uno], ['void setup() { }\nvoid loop() { /* mine */ }\n', null]]) {
    const storage = memoryStorage();
    const r = new RoboController({ storage, missions: MISSIONS, examples: [] });
    storage.set(r.missionKey('robo-02'), { ...clone(m.starter), code: { uno: mine } });
    r.startMission('robo-02');
    assert.equal(r.project.code.uno, want ?? mine);
    r.dispose?.();
  }
});

test('missions 8 and 13: the starter plus the wires on the pin list passes, with the code untouched', () => {
  const balance = mission('robo-13');
  const bot = clone(balance.starter);
  const key = w => [`${w.a.dev}.${w.a.pin}`, `${w.b.dev}.${w.b.pin}`].sort().join('~');
  const have = new Set(bot.wires.map(key));
  bot.wires.push(...balance.solution.wires.filter(w => !have.has(key(w))).map((w, i) => ({ ...w, id: 'z' + i })));
  passes(balance, bot, [[12]]);
  const tilt = mission('robo-08');
  const imu = clone(tilt.starter);
  imu.wires.push(...[wire('c3.3V3', 'imu.VCC', 'red'), wire('c3.GND', 'imu.GND', 'black'), wire('c3.GPIO6', 'imu.SDA', 'blue'), wire('c3.GPIO7', 'imu.SCL', 'yellow')].map((w, i) => ({ ...w, id: 'z' + i })));
  passes(tilt, imu, [[5], [5, sim => { sim.setEnv('imu', 'ax', 0.5); sim.setEnv('imu', 'az', 0.866); }], [5, sim => sim.setEnv('imu', 'ax', -0.5)]]);
});
