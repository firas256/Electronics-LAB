// Robotics Lab UI — pure helpers (B · the Robotics Lab user interface). Run: node tests/robotics-ui.test.mjs (from frontend/).
// Catalog search and ranking, one-line specs, formatting, the live inspector / power rows against a real headless
// simulation, the Checks list, toasts, examples filtering, "unsaved work" detection and the page's view store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODULES, MODULE, GROUPS } from '../src/robotics/manifest.js';
import { createRoboticsSim } from '../src/robotics/sim/index.js';
import {
  searchModules, groupedModules, specLine, fmtWhen, fmtSimTime, SPEEDS, fmtSpeed, cleanName, optLabel, fmtNum, clampNum,
  pinRows, boardRows, liveRows, liveRails, issueList, damageToast, toastFor, boardsOf, partCount, needStatus,
  filterExamples, levelName, statusText, clampDock, isTrivial, hasUnsavedWork, DOCK, dockShare, dockCss, dockDefault,
  SHEET, SHEET_SNAPS, sheetHeights, nearestSnap, issueCounts, issueBadge, healthText, codeErrorCount, selectOptions, humanize, partName, fmtF,
  bomNotes, netLabel, tidyPinMap, torqueRow, powerRows, supplyStatus, sheetVerdict, moveIndex, catalogStops, buildSig, missionBuild, missionLabel,
  headerLayout, headerNeed, HEAD, HEAD_ITEMS, thumbShown, pinRefOf, canBringBack, toastItems, lazyListState,
} from '../src/robotics/app/ui/logic.js';
import { pageRoom } from '../src/robotics/app/phone/apps/room.js';
import { ui } from '../src/robotics/app/ui/store.js';
import { RoboController, memoryStorage, BLANK_SKETCH, starterProject, normalizeProject } from '../src/robotics/app/controller.js';
import { EXAMPLES } from '../src/robotics/app/examples/index.js';
import { analyzePower } from '../src/robotics/sim/report.js';
import { renameSaved } from '../src/robotics/app/ui/guard.js';
import { robo } from '../src/robotics/app/hooks.js';
import { api, local } from '../src/shared/api.js';
import { readFileSync } from 'node:fs';

const types = q => searchModules(q).map(m => m.type);
const top = q => types(q)[0];

// ---------------------------------------------------------------------------------------------------------------
// catalog search

test('search finds modules by part number, however it is typed', () => {
  assert.equal(top('tp4056'), 'tp4056');
  assert.equal(top('TP4056'), 'tp4056');
  assert.equal(top('mpu'), 'mpu6050');
  assert.equal(top('MPU-6050'), 'mpu6050');
  assert.equal(top('GY-521'), 'mpu6050', 'the breakout board name');
  assert.equal(top('hc-sr04'), 'hcsr04');
  assert.equal(top('sr04'), 'hcsr04');
  assert.equal(top('esp32 c3'), 'esp32c3');
  assert.equal(top('esp32-c3'), 'esp32c3');
  assert.equal(top('c3'), 'esp32c3');
  assert.equal(top('pico w'), 'picow');
});

test('search for a kind of part lists every match, best first', () => {
  const servo = types('servo');
  assert.ok(servo.length >= 3, 'several servos');
  assert.ok(servo[0].startsWith('servo_'), `a servo first, got ${servo[0]}`);
  const firstOther = servo.findIndex(t => !t.startsWith('servo_'));
  assert.ok(firstOther === -1 || servo.slice(firstOther).every(t => !t.startsWith('servo_')), 'all servos before anything that merely mentions servos');
  assert.ok(servo.includes('pca9685'), 'the servo driver board shows up too');
  const ble = types('ble');
  assert.equal(ble[0], 'hm10');
  assert.ok(ble.includes('esp32c3'));
  assert.ok(!ble.includes('rgb_led') && !ble.includes('ws2812'), '"ble" must not match inside unrelated words');
});

test('everyday words find the right module', () => {
  assert.ok(types('screen').some(t => MODULE[t].group === 'Displays & LEDs'));
  assert.equal(top('sonar'), 'hcsr04');
  assert.equal(top('charger'), 'tp4056');
  assert.ok(types('imu').includes('mpu6050'));
});

test('search: every word must match, nonsense finds nothing', () => {
  assert.deepEqual(types('xyzzy'), []);
  assert.deepEqual(types('servo xyzzy'), []);
  assert.deepEqual(searchModules('   '), [], 'an empty search is no search (the catalog then shows every group)');
  const both = types('esp32 oled');
  assert.ok(both.every(t => !MODULE[t].mcu || /esp32/.test(t)), 'two words narrow the list');
});

test('groupedModules keeps the manifest group order and every module once', () => {
  const g = groupedModules();
  assert.deepEqual(g.map(x => x.group), GROUPS.filter(name => MODULES.some(m => m.group === name)));
  assert.equal(g.reduce((n, x) => n + x.items.length, 0), MODULES.length);
});

test('specLine is one short line from the description', () => {
  for (const m of MODULES) {
    const s = specLine(m);
    assert.ok(s.length > 0 && s.length <= 77, `${m.type}: "${s}"`);
    assert.ok(!/\.\s/.test(s), `${m.type}: a single sentence`);
  }
  assert.equal(specLine({ desc: 'Short. Second sentence.' }), 'Short');
  assert.equal(specLine({}), '');
});

// ---------------------------------------------------------------------------------------------------------------
// formatting

test('fmtWhen says when a design was saved in words', () => {
  const now = new Date(2026, 11, 12, 15, 30).getTime();
  assert.equal(fmtWhen(now - 20e3, now), 'just now');
  assert.equal(fmtWhen(now - 12 * 60e3, now), '12 min ago');
  assert.equal(fmtWhen(new Date(2026, 11, 12, 9, 5).getTime(), now), 'today 09:05');
  assert.equal(fmtWhen(new Date(2026, 11, 11, 22, 40).getTime(), now), 'yesterday 22:40');
  assert.equal(fmtWhen(new Date(2026, 11, 3, 10, 0).getTime(), now), '3 Dec');
  assert.equal(fmtWhen(new Date(2025, 11, 3, 10, 0).getTime(), now), '3 Dec 2025');
  assert.equal(fmtWhen((now - 5 * 60e3) / 1000, now), '5 min ago', 'server timestamps are in seconds');
  assert.equal(fmtWhen(0, now), '');
  assert.equal(fmtWhen(undefined, now), '');
});

test('simulated time and speeds', () => {
  assert.equal(fmtSimTime(0), '0.0 s');
  assert.equal(fmtSimTime(12.44), '12.4 s');
  assert.equal(fmtSimTime(185.2), '3:05.2');
  assert.equal(fmtSimTime(NaN), '0.0 s');
  assert.deepEqual(SPEEDS, [0.1, 0.25, 0.5, 1, 2]);
  assert.deepEqual(SPEEDS.map(fmtSpeed), ['0.1×', '¼×', '½×', '1×', '2×']);
});

test('names, numbers and options in the inspector', () => {
  assert.equal(cleanName('  My   robot \n arm '), 'My robot arm');
  assert.equal(cleanName('x'.repeat(200)).length, 80);
  assert.equal(fmtNum(7.4, { step: 0.1, unit: 'V' }), '7.4 V');
  assert.equal(fmtNum(1500, { step: 10, unit: 'mAh' }), '1500 mAh');
  assert.equal(fmtNum(0.05, { step: 0.01 }), '0.05');
  assert.equal(fmtNum('x'), '—');
  assert.equal(clampNum(13, { min: 0, max: 12, step: 0.5 }), 12);
  assert.equal(clampNum(-1, { min: 0, max: 12 }), 0);
  assert.equal(clampNum(3.26, { min: 0, max: 12, step: 0.1 }), 3.3);
  assert.equal(clampNum('abc', {}), null);
  assert.equal(optLabel({}, true), 'Yes');
  assert.equal(optLabel({ f: v => `${v} cells` }, 2), '2 cells');
  assert.equal(optLabel({}, 'servo_sg90'), MODULE.servo_sg90.name, 'a module type shows as its name');
  assert.equal(optLabel({}, ''), 'None');
});

// ---------------------------------------------------------------------------------------------------------------
// live rows from a real simulation

const pose = (x, z) => ({ x, z, rot: 0 });
function benchProject({ short = false } = {}) {
  const p = {
    version: 1, name: 'UI test', world: { kind: 'bench', objects: [], obstacles: [], track: null }, env: {},
    devices: [
      { id: 'u1', type: 'uno', label: 'Arduino Uno', props: { usb: true, jackV: 0 }, pose: pose(0, 0), mount: null },
      { id: 's1', type: 'servo_sg90', label: 'SG90', props: {}, pose: pose(100, 0), mount: null },
      { id: 'l1', type: 'led', label: 'LED', props: { color: 'red' }, pose: pose(100, 50), mount: null },
    ],
    wires: [
      { id: 'w1', a: { dev: 'u1', pin: 'D9' }, b: { dev: 's1', pin: 'SIG' }, color: 'orange' },
      { id: 'w2', a: { dev: 'u1', pin: '5V' }, b: { dev: 's1', pin: 'VCC' }, color: 'red' },
      { id: 'w3', a: { dev: 'u1', pin: 'GND1' }, b: { dev: 's1', pin: 'GND' }, color: 'black' },
      { id: 'w4', a: { dev: 'u1', pin: 'D13' }, b: { dev: 'l1', pin: 'A' }, color: 'yellow' },
      { id: 'w5', a: { dev: 'u1', pin: 'GND2' }, b: { dev: 'l1', pin: 'K' }, color: 'black' },
    ],
    code: { u1: '#include <Servo.h>\nServo s;\nvoid setup() { s.attach(9); pinMode(13, OUTPUT); }\nvoid loop() { s.write(150); digitalWrite(13, HIGH); delay(200); }\n' },
  };
  if (short) {
    // D12 driven LOW and wired straight to the 5 V pin: a dead short (~200 mA) that burns the pin in a fraction of a
    // second. (An LED without a resistor, ~87 mA on D13, now takes about half a minute to wear the pin out, like on
    // a real Uno, so it no longer serves to show damage within a one-second test.)
    p.wires.push({ id: 'w6', a: { dev: 'u1', pin: 'D12' }, b: { dev: 'u1', pin: '5V' }, color: 'red' });
    p.code.u1 = p.code.u1.replace('pinMode(13, OUTPUT);', 'pinMode(13, OUTPUT); pinMode(12, OUTPUT); digitalWrite(12, LOW);');
  }
  return p;
}
// the LED is wired straight to D13 with no resistor: like the real thing, it pulls ~90 mA (and burns out itself)
function runBench(seconds = 1, damage = [], opts = {}) {
  const sim = createRoboticsSim();
  sim.on('damage', d => damage.push(d));
  sim.load(benchProject(opts));
  for (const d of sim.mcus) sim.compileOne(d, sim.project.code[d.id]);
  sim.start();
  for (let i = 0; i < seconds * 60; i++) sim.step(1 / 60);
  return sim;
}

test('pinRows: what each pin is wired to and its live voltage', () => {
  const sim = runBench(1);
  const uno = sim.devices.get('u1');
  const rows = pinRows(sim, uno);
  assert.equal(rows.length, MODULE.uno.pins.length, 'every pin of the board');
  const d9 = rows.find(r => r.id === 'D9');
  assert.deepEqual(d9.peers.map(p => p.dev), ['s1']);
  assert.match(d9.peers[0].text, /^SG90 /);
  const v5 = rows.find(r => r.id === '5V');
  assert.ok(v5.v > 4.3 && v5.v < 5.3, `5 V pin reads ${v5.v}`);
  assert.equal(rows.find(r => r.id === 'D13').net, 'Arduino Uno D13 LED');
  const gnd1 = rows.find(r => r.id === 'GND1');
  assert.ok(!gnd1.peers.some(p => p.dev === 'u1'), "the board's other GND pins are not listed as peers");
  const free = rows.find(r => r.id === 'D2');
  assert.deepEqual(free.peers, []);
  assert.equal(free.v, null, 'an unwired pin shows no voltage');
  assert.deepEqual(pinRows(null, uno), []);
});

test('liveRows: board rows and module info rows', () => {
  const sim = runBench(1, [], { short: true });
  const board = liveRows(sim, sim.devices.get('u1'));
  assert.equal(board[0][0], 'Sketch');
  assert.equal(board[0][1], 'Running the sketch');
  assert.ok(board.some(([k]) => /5 V rail/.test(k)));
  assert.deepEqual(board.find(([k]) => k === 'Burnt pins'), ['Burnt pins', 'D12'], 'the pin shorted to 5 V burnt out');
  assert.deepEqual(boardRows(sim, sim.devices.get('s1')), [], 'only boards have board rows');
  const servo = liveRows(sim, sim.devices.get('s1'));
  assert.ok(servo.length > 0, 'the servo model reports live info');
  assert.ok(servo.every(r => r.length === 2 && typeof r[0] === 'string' && typeof r[1] === 'string'));
});

test('liveRails lists the board rail with its USB current', () => {
  const sim = runBench(1);
  const rails = liveRails(sim);
  const uno = rails.find(r => r.dev === 'u1');
  assert.ok(uno, 'the board rail is listed');
  assert.equal(uno.role, 'board');
  assert.ok(uno.v > 4.3 && uno.v < 5.3);
  assert.equal(uno.imax, 0.5);
  assert.ok(uno.i > 0 && uno.load > 0, 'the servo and LED draw current from USB');
  assert.deepEqual(liveRails(null), []);
});

test('issueList merges design checks and runtime events, errors first', () => {
  const sim = createRoboticsSim();
  const p = benchProject();
  p.wires = p.wires.filter(w => w.id !== 'w3');     // the servo has no ground
  sim.load(p);
  const list = issueList(sim.checks(), []);
  assert.ok(list.length > 0, 'a missing ground is reported');
  assert.ok(list.every(x => x.msg && x.source === 'design'));
  const merged = issueList(
    [{ level: 'warn', dev: 's1', msg: 'Design warning', fix: 'x' }],
    [
      { t: 1, level: 'info', dev: null, msg: 'Booted' },
      { t: 2, level: 'error', dev: 'l1', msg: 'LED burnt out at 3.2 V' },
      { t: 3, level: 'error', dev: 'l1', msg: 'LED burnt out at 3.4 V' },
      { t: 4, level: 'warn', dev: 's1', msg: 'Design warning' },
    ],
  );
  assert.deepEqual(merged.map(x => [x.level, x.source]), [['error', 'run'], ['warn', 'design']], 'info dropped, repeats (even with other numbers) merged');
  assert.equal(merged[0].msg, 'LED burnt out at 3.4 V', 'the newest wording is kept');
});

test('damage while running reaches the Checks list and a toast', () => {
  const damage = [];
  const sim = runBench(0.5, damage, { short: true });
  const list = issueList(sim.checks(), sim.events);
  const burnt = list.find(x => x.source === 'run' && x.level === 'error' && x.dev === 'u1');
  assert.ok(burnt && /D12/.test(burnt.msg), 'the burnt pin is listed as an error');
  assert.equal(list[0].level, 'error', 'errors first');
  assert.ok(damage.length >= 1, 'the sim reported the damage');
  const t = damageToast(damage[0], sim);
  assert.equal(t.tone, 'bad');
  assert.equal(t.title, 'Arduino Uno damaged');
  assert.equal(t.dev, 'u1');
});

test('toasts only for damage and power trouble', () => {
  const sim = runBench(0.1);
  const t = damageToast({ dev: 'l1', msg: 'The LED burnt out.', fix: 'Add a 220 Ω resistor.', pin: 'A' }, sim);
  assert.deepEqual(t, { tone: 'bad', title: 'LED damaged', text: 'The LED burnt out.', fix: 'Add a 220 Ω resistor.', dev: 'l1', pin: 'A' });
  assert.equal(damageToast(null, sim), null);
  const brown = toastFor({ level: 'warn', dev: 'u1', msg: 'The Arduino Uno reset itself (brownout): its 5 V supply dipped to 3.9 V.' }, sim);
  assert.equal(brown.tone, 'warn');
  assert.equal(brown.title, 'Arduino Uno: power problem');
  assert.ok(toastFor({ level: 'warn', dev: 's1', msg: "The servo's supply sagged to 4.1 V" }, sim));
  assert.equal(toastFor({ level: 'warn', dev: 's1', msg: 'Pin D9 is floating' }, sim), null);
  assert.equal(toastFor({ level: 'info', dev: 'u1', msg: 'brownout detector enabled' }, sim), null);
});

// ---------------------------------------------------------------------------------------------------------------
// examples, missions, designs

const EX = [
  { id: 'a', title: 'Blink', level: 'starter', blurb: 'The first sketch.', tags: ['led'], project: { devices: [{ type: 'uno' }, { type: 'led' }] } },
  { id: 'b', title: 'Robot arm', level: 'intermediate', blurb: 'Four servos and a PCA9685.', tags: ['servo', 'arm'], project: { devices: [{ type: 'esp32' }, { type: 'pca9685' }] } },
  { id: 'c', title: 'Balancing robot', level: 'advanced', blurb: 'PID on an MPU-6050.', tags: ['imu'], project: { devices: [{ type: 'uno' }, { type: 'esp32' }] } },
];

test('examples: board names, part counts and filtering', () => {
  assert.equal(boardsOf(EX[0].project), MODULE.uno.name.replace(/\s*\(.*\)$/, '').replace(/ R3$/, ''));
  assert.match(boardsOf(EX[2].project), / \+ /, 'two boards');
  assert.equal(boardsOf({ devices: [{ type: 'led' }] }), '');
  assert.equal(partCount(EX[1].project), 2);
  assert.deepEqual(filterExamples(EX).map(e => e.id), ['a', 'b', 'c']);
  assert.deepEqual(filterExamples(EX, { level: 'starter' }).map(e => e.id), ['a']);
  assert.deepEqual(filterExamples(EX, { q: 'servo' }).map(e => e.id), ['b']);
  assert.deepEqual(filterExamples(EX, { q: 'ROBOT' }).map(e => e.id), ['b', 'c']);
  assert.deepEqual(filterExamples(EX, { q: 'robot', level: 'advanced' }).map(e => e.id), ['c']);
  assert.deepEqual(filterExamples(EX, { q: 'esp32' }).map(e => e.id), ['b', 'c'], 'board names are searchable');
  assert.equal(levelName('intermediate'), 'Intermediate');
  assert.equal(statusText('ok'), 'OK');
  assert.equal(statusText('peaks too high'), 'Peaks too high');
});

test('mission parts: have / need', () => {
  const p = { devices: [{ type: 'servo_sg90' }, { type: 'servo_sg90' }, { type: 'uno' }] };
  assert.deepEqual(needStatus({ type: 'servo_sg90', n: 2 }, p), { have: 2, n: 2, ok: true });
  assert.deepEqual(needStatus({ type: 'servo_sg90', n: 3 }, p), { have: 2, n: 3, ok: false });
  assert.deepEqual(needStatus({ type: 'hcsr04' }, p), { have: 0, n: 1, ok: false });
});

test('unsaved work: a fresh design has nothing to lose, a real one does', () => {
  const blank = 'void setup() {\n  // runs once\n}\n\nvoid loop() {\n  // runs again and again\n}\n';
  const fresh = { name: 'My robot', devices: [{ id: 'u1', type: 'uno' }], wires: [], code: { u1: blank }, world: {} };
  assert.ok(isTrivial(fresh, blank));
  assert.ok(isTrivial({ ...fresh, code: { u1: 'void setup(){}\nvoid loop(){}' } }, blank), 'only whitespace and comments differ');
  assert.ok(!isTrivial({ ...fresh, code: { u1: 'void setup(){ pinMode(13, OUTPUT); }\nvoid loop(){}' } }, blank), 'code was written');
  assert.ok(!isTrivial({ ...fresh, devices: [...fresh.devices, { id: 'l1', type: 'led' }] }, blank));
  assert.ok(!isTrivial({ ...fresh, wires: [{ id: 'w1' }] }, blank));
  assert.ok(isTrivial(null));
  assert.equal(hasUnsavedWork(fresh, true, blank), false, 'a changed but empty design has nothing to lose');
  const real = { ...fresh, wires: [{ id: 'w1' }] };
  assert.equal(hasUnsavedWork(real, true, blank), true);
  assert.equal(hasUnsavedWork(real, false, blank), false, 'saved (or just opened): nothing to lose');
});

// the "ask before replacing" and the unsaved dot follow the controller's own record of what was opened and saved
function fakeApi() {
  const store = [];
  const meta = ({ data, ...m }) => m;
  return {
    store,
    init: async () => true, progress: async () => ({}), settings: async () => ({}), setSetting() {}, setStars() {},
    designs: async kind => store.filter(d => d.kind === kind).map(meta),
    saveDesign: async (name, data, kind) => { const d = { id: store.length + 1, name, kind, data: structuredClone(data) }; store.push(d); return meta(d); },
    updateDesign: async (id, { name, data }) => {
      const d = store.find(x => x.id === id);
      if (!d) throw Object.assign(new Error('gone'), { status: 404 });
      if (name != null) d.name = name;
      if (data !== undefined) d.data = structuredClone(data);
      return meta(d);
    },
    design: async id => store.find(d => d.id === id) || null,
    deleteDesign: async id => { store.splice(store.findIndex(d => d.id === id), 1); },
  };
}

test('unsaved work: knobs and phone settings are not "work"; a save over the design makes it clean again', async () => {
  const fake = fakeApi();
  const r = new RoboController({ storage: memoryStorage(), api: fake, autosaveKey: null, examples: [], missions: [] });
  const board = r.project.devices[0].id;
  assert.equal(hasUnsavedWork(r.project, r.dirty, BLANK_SKETCH), false, 'the starter design');
  r.setEnv(board, 'light', 3);
  assert.equal(r.dirty, false, 'moving a knob');
  r.setCode(board, 'void setup() { pinMode(13, OUTPUT); }\nvoid loop() {}\n');
  assert.equal(hasUnsavedWork(r.project, r.dirty, BLANK_SKETCH), true, 'code was written');
  const first = await r.save('Blinker');
  assert.ok(first && r.designId === first.id);
  assert.equal(r.dirty, false);
  r.setName('Blinker 2');
  assert.equal(r.dirty, true, 'renaming is a change');
  const over = await r.saveOver();
  assert.equal(over.id, first.id, 'Save writes over the same design');
  assert.equal(fake.store.length, 1);
  assert.equal(fake.store[0].name, 'Blinker 2');
  assert.equal(r.dirty, false);
  r.setTabs(board, [{ name: 'motors.ino', text: 'void go() {}\n' }]);
  assert.equal(r.dirty, true, 'a new sketch tab is a change');
  const copy = await r.save('Blinker copy', { asNew: true });
  assert.notEqual(copy.id, first.id);
  assert.equal(r.designId, copy.id, 'the bench is now the new copy');
  assert.equal(fake.store.length, 2);
});

test('api.updateDesign renames and replaces designs kept in the browser when the server is off', async () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  try {
    api.online = false;
    const a = await api.saveDesign('Arm', { devices: [{ id: 'u1' }] }, 'robotics');
    await api.saveDesign('Gearbox', { parts: [1, 2] }, 'mechanics');
    assert.equal(a.parts, 1);
    const renamed = await api.updateDesign(a.id, { name: '  Big arm ' });
    assert.equal(renamed.name, 'Big arm');
    assert.equal(renamed.data, undefined, 'only the details come back');
    const replaced = await api.updateDesign(a.id, { data: { devices: [{ id: 'u1' }, { id: 's1' }, { id: 's2' }] } });
    assert.equal(replaced.parts, 3);
    assert.equal(replaced.name, 'Big arm');
    assert.ok(replaced.updated >= a.updated);
    assert.equal((await api.design(a.id)).data.devices.length, 3);
    assert.deepEqual((await api.designs('robotics')).map(d => d.name), ['Big arm'], 'other labs\' designs are untouched');
    assert.equal((await api.updateDesign(a.id, { name: '   ' })).name, 'Big arm', 'a blank name keeps the old one');
    await assert.rejects(api.updateDesign(999, { name: 'x' }), e => e.status === 404);
    assert.equal(local.get('designs', []).length, 2);
  } finally {
    delete globalThis.localStorage;
  }
});

test('dock height: room for 18 lines of code by default, the bench keeps at least 40 %', () => {
  // Round 2 changed these expectations on purpose: at 1440 × 900 the old 38 % default (cap 50 %) left the editor about
  // 8–10 lines. The default is now tall enough for ~18 lines with the Output beside the editor (DOCK.code px), between
  // 38 % and 56 % of the column; a dragged size may go up to 60 %. Full height stays a separate mode.
  assert.equal(clampDock(50, 900), 140);
  assert.equal(clampDock(2000, 900), 540, 'dragging stops at 60 %');
  assert.equal(clampDock(321.6, 900), 322);
  assert.equal(clampDock(NaN, 900), 140);
  assert.equal(clampDock(500, 150), 140, 'never smaller than the tab bar');
  const col1440 = 900 - 56, px = f => Math.round(f * col1440);
  assert.ok(px(dockDefault(col1440)) >= DOCK.code, '1440 × 900: the dock gets the room for 18 lines');
  assert.ok(1 - dockDefault(col1440) >= 0.44, '…and the bench keeps at least 44 % of the column');
  assert.equal(dockDefault(1080 - 56), DOCK.code / 1024, '1920 × 1080: just what the code needs');
  assert.equal(dockDefault(2000), DOCK.start, 'tall screens: 38 %');
  assert.equal(dockDefault(600), DOCK.auto, 'short screens: never more than 56 % by default');
  assert.equal(dockDefault(0), DOCK.start);
  assert.equal(dockShare(undefined), null, 'a first visit uses the default');
  assert.equal(dockShare(0.38), null, 'the old automatic size is not a choice the user made');
  assert.equal(dockShare(0.9), DOCK.max, 'an old, too tall size is capped');
  assert.equal(dockShare(-1), null);
  assert.equal(dockShare(0.3), 0.3);
  assert.equal(dockCss(0.3), 'clamp(140px, 30%, 60%)');
  assert.equal(dockCss(null), 'clamp(140px, max(38%, min(460px, 56%)), 56%)', 'the default, worked out by CSS for the real column');
});

test('dock: resizing keeps a share of the column; fold, open and full height', () => {
  ui.set({ dockOpen: true, dockMax: false, dockF: null });
  ui.resizeDock(300, 1000);
  assert.equal(ui.dockF, 0.3);
  ui.resizeDock(900, 1000);
  assert.equal(ui.dockF, DOCK.max, 'dragging stops at 60 %');
  ui.toggleDockMax();
  assert.equal(ui.dockMax, true);
  ui.toggleDock();
  assert.equal(ui.dockOpen, false);
  assert.equal(ui.dockMax, false, 'folding leaves full height');
  ui.toggleDock();
  assert.equal(ui.dockOpen, true);
  ui.toggleDockMax(true);
  ui.resizeDock(400, 1000);
  assert.equal(ui.dockMax, false, 'dragging the edge goes back to a normal dock');
  ui.set({ dockF: null });
});

test('phone sheets: peek, half (the default) and full; a drag settles on the nearest, far below the peek closes', () => {
  assert.deepEqual(SHEET_SNAPS, ['peek', 'half', 'full']);
  const room = 732;                                       // 390 × 844: between the header and the bottom bar
  const [peek, half, full] = sheetHeights(room);
  assert.equal(full, room);
  assert.ok(half < room * 0.6 && half > room * 0.45, 'half leaves the robot in view above it');
  assert.ok(peek >= SHEET.peekMin && peek < half);
  assert.equal(sheetHeights(400)[0], SHEET.peekMin, 'a peek is never too small to use');
  assert.equal(nearestSnap(half + 20, room), 'half');
  assert.equal(nearestSnap(room - 30, room), 'full');
  assert.equal(nearestSnap(peek + 10, room), 'peek');
  assert.equal(nearestSnap(40, room), 'close');
  ui.set({ sheet: null, sheetSizes: { dock: 'half', phone: 'half' } });
  assert.equal(ui.sheetSize('phone'), 'half', 'the phone opens at half height');
  assert.equal(ui.sheetSize('dock'), 'half', 'so does the code');
  ui.setSheetSize('phone', 'full');
  assert.equal(ui.sheetSize('phone'), 'full');
  assert.equal(ui.sheetSize('dock'), 'half', 'each sheet keeps its own height');
  ui.setSheetSize('nope', 'full');
  assert.equal(ui.sheetSizes.nope, undefined, 'only the dock and the phone are sheets');
  ui.set({ sheetSizes: { dock: 'half', phone: 'half' } });
});

// ---------------------------------------------------------------------------------------------------------------
// the page's view store

test('ui store: dialogs, dock tabs and confirmations', async () => {
  let n = 0;
  const off = ui.subscribe(() => n++);
  ui.open('examples');
  assert.equal(ui.modal, 'examples');
  ui.close();
  assert.equal(ui.modal, null);
  ui.showTab('power');
  assert.equal(ui.dockTab, 'power');
  assert.equal(ui.dockOpen, true);
  ui.showTab('checks', true);
  assert.equal(ui.sheet, 'dock', 'on phones the dock opens as a sheet');
  ui.showTab('nope');
  assert.equal(ui.dockTab, 'checks', 'unknown tabs are ignored');
  ui.set({ sheet: null });

  const yes = ui.ask({ title: 'Delete it?', ok: 'Delete', danger: true });
  assert.equal(ui.confirm.title, 'Delete it?');
  ui.answer(true);
  assert.equal(await yes, true);
  assert.equal(ui.confirm, null);
  const alt = ui.ask({ title: 'Replace?', alt: 'Save it first' });
  ui.answer('alt');
  assert.equal(await alt, 'alt');
  const first = ui.ask({ title: 'One' });
  const second = ui.ask({ title: 'Two' });
  assert.equal(await first, false, 'a newer question cancels the older one');
  ui.answer(false);
  assert.equal(await second, false);
  assert.ok(n > 8, 'listeners hear every change');
  off();
});

// ---------------------------------------------------------------------------------------------------------------
// round 2: counts that agree everywhere, the inspector's selects, the build sheet, missions, renaming

test('checks: the badge and the side panel count errors and warnings; info notes are shown apart, never as problems', () => {
  const note = { level: 'info', dev: 'psu', msg: 'The supply can deliver the stall current of every servo.' };
  const warn = { level: 'warn', dev: 's1', msg: 'Servo supply is a bit low.' };
  const err = { level: 'error', dev: 'u1', msg: 'No ground.' };
  assert.deepEqual(issueCounts([note]), { errors: 0, warnings: 0, notes: 1, problems: 0 });
  assert.equal(issueBadge([note]), null, 'one info note: no badge (the arm examples showed "1" while the panel said all fine)');
  assert.equal(healthText([note]), 'No problems found · 1 note', 'the side panel mentions the note neutrally');
  assert.equal(healthText([]), 'No problems found so far');
  assert.deepEqual(issueBadge([note, warn]), { n: 1, tone: 'warn' });
  assert.equal(healthText([note, warn]), '1 warning');
  assert.deepEqual(issueBadge([note, warn, err, err]), { n: 2, tone: 'bad' }, 'errors win the badge');
  assert.equal(healthText([note, warn, err, err]), '2 problems, 1 warning');
  // a sketch that does not compile: the header says "Code has errors", so the side panel does not say "No problems"
  const compiled = { u1: { ok: false, errors: [{ msg: 'x' }] }, u2: { ok: true, errors: [] } };
  assert.equal(codeErrorCount(compiled), 1);
  assert.equal(codeErrorCount({ u1: { ok: false } }), 1, 'a failed compile counts even without a list');
  assert.equal(codeErrorCount(null), 0);
  assert.equal(healthText([note], 1), '1 sketch error · no design problems · 1 note');
  assert.equal(healthText([warn, err], 2), '2 sketch errors · 1 problem, 1 warning');
  assert.equal(healthText([], 0), 'No problems found so far');
  // the same rule in the build sheet's verdict
  assert.equal(sheetVerdict([note]).tone, 'ok');
  assert.match(sheetVerdict([note]).text, /^Ready to build: no problems found\. 1 note below\.$/);
  assert.match(sheetVerdict([note, warn]).text, /Read the 1 warning below/);
  assert.match(sheetVerdict([err, warn]).text, /^Fix 1 problem before you build this/);
});

test('inspector selects show a stored value that is not among the choices (R: 2000 with the E12 list)', () => {
  const opts = [220, 1000, 2200, 4700];
  const list = selectOptions(opts, 2000);
  assert.deepEqual(list.map(o => o.value), [220, 1000, 2000, 2200, 4700], 'in order among the numbers');
  assert.deepEqual(list.filter(o => o.current).map(o => o.value), [2000], 'and it is the one shown');
  assert.equal(list.find(o => o.value === 2000).extra, true);
  assert.deepEqual(selectOptions(opts, 9999).map(o => o.value).at(-1), 9999, 'bigger than every choice: last');
  assert.deepEqual(selectOptions(opts, 1000).filter(o => o.current).map(o => o.value), [1000], 'a listed value is not added twice');
  assert.equal(selectOptions(opts, 1000).length, 4);
  assert.deepEqual(selectOptions(['tt', 'n20'], 'n20_enc').map(o => o.value), ['n20_enc', 'tt', 'n20'], 'other kinds go first');
  assert.equal(selectOptions(opts, undefined)[0].current, true, 'no value: the first choice');
  const r = MODULE.resistor;
  const edit = (r.edit || []).find(e => e.key === 'R');
  if (edit?.opts) assert.ok(selectOptions(edit.opts, 2000).some(o => o.value === 2000 && o.current), 'the real resistor list');
});

const arm = EXAMPLES.find(e => e.id === 'arm-4dof-knobs');
const exCtl = id => {
  const r = new RoboController({ storage: memoryStorage(), api: fakeApi(), autosaveKey: null, examples: EXAMPLES, missions: [] });
  assert.equal(r.loadExample(id), true, id);
  return r;
};

test('build sheet: human part names, never internal ids', () => {
  assert.equal(humanize('with 4 parts: servo_mg996r, servo_sg90'), `with 4 parts: ${MODULE.servo_mg996r.name}, ${MODULE.servo_sg90.name}`);
  assert.equal(humanize('an Uno and a not_a_part'), 'an Uno and a not_a_part', 'only real part ids are replaced');
  assert.equal(partName('servo_mg996r'), MODULE.servo_mg996r.name);
  assert.equal(fmtF(0.001), '1000 µF');
  assert.equal(fmtF(4.7e-6), '4.7 µF');
  assert.equal(fmtF(1e-7), '100 nF');
  assert.equal(fmtF(0), '');
  assert.ok(arm, 'the 4-axis arm example');
  const r = exCtl('arm-4dof-knobs');
  const rep = r.report();
  const kit = rep.bom.find(b => b.type === 'arm_4dof');
  assert.equal(bomNotes(kit, r.sim), `with 3 × ${MODULE.servo_mg996r.name}, 1 × ${MODULE.servo_sg90.name}`, 'what is in the kit, counted');
  for (const b of rep.bom) assert.doesNotMatch(bomNotes(b, r.sim), /\b[a-z0-9]+_[a-z0-9_]+\b/, `${b.part}: no internal ids`);
  const rows = rep.torque.map(torqueRow);
  assert.ok(rows.length >= 4);
  for (const t of rows) {
    assert.doesNotMatch(`${t.servoName} ${t.note}`, /servo_/, 'servo names, not ids');
    assert.equal(t.verdict, 'OK');
  }
});

test('build sheet: the 5 V net is named after its supply, the ground net is GND, GND pins merge into one row', () => {
  const r = exCtl('arm-4dof-knobs');
  const rep = r.report(), pa = analyzePower(r.sim);
  const nets = rep.wiring.filter(w => !String(w.id).startsWith('mount:')).map(w => {
    const x = r.project.wires.find(y => y.id === w.id);
    return { from: w.from, to: w.to, old: w.net, net: netLabel(r.sim, pa, x.a.dev, x.a.pin) };
  });
  const servoV = nets.filter(n => /arm.*V\+|capacitor \+|OUT\+/i.test(`${n.from} ${n.to}`) && !/GND|−/.test(`${n.from} ${n.to}`));
  assert.ok(servoV.length >= 4, 'the servo supply wires');
  for (const n of servoV) {
    assert.doesNotMatch(n.net, /Robotic arm/, `${n.from} → ${n.to}: not named after a kit pin`);
    assert.match(n.net, /UBEC.*OUT\+/, 'named after the supply output');
  }
  const gnd = nets.filter(n => /GND|−/.test(n.from) && /GND|−/.test(n.to));
  assert.ok(gnd.length > 0 && gnd.every(n => n.net === 'GND'), 'the ground net is GND');
  const sig = nets.find(n => /BASE signal/.test(n.from));
  assert.match(sig.net, /Arduino Uno · D3/, 'a signal keeps the board pin name (named like everywhere else: "board · pin")');
  // pin map: the three GND pins of the Uno are one piece of copper with the same connections → one row
  const pm = tidyPinMap(rep.pins[0], r.sim);
  const gndRows = pm.rows.filter(x => x.pin === 'GND');
  assert.equal(gndRows.length, 1, 'one GND row');
  const unoGnd = Object.values(r.sim.devices.get(rep.pins[0].board).def.pinMap).filter(p => p.kind === 'gnd' && p.label === 'GND').length;
  assert.ok(unoGnd >= 3, 'the Uno has several GND header pins');
  assert.equal(gndRows[0].count, unoGnd, 'the row counts every GND pin (the report merged them: the count is kept)');
  const d3 = pm.rows.find(x => x.pin === 'D3');
  assert.equal(d3.to, 'Robotic arm · BASE signal', 'the kit pin once, not also the servo inside the kit');
  assert.equal(new Set(pm.rows.map(x => x.pin)).size, pm.rows.length, 'no two identical rows');
  // the Uno's SDA/SCL header pins are A4/A5: one row each, and they "can do" I2C, not "power"
  const sda = pm.rows.find(x => x.pin === 'A4 · SDA');
  assert.ok(sda && /analog/.test(sda.caps) && /I2C/.test(sda.caps), JSON.stringify(sda));
  assert.ok(!pm.rows.some(x => x.pin === 'SDA' || x.pin === 'SCL'), 'not repeated as separate rows');
  assert.equal(gndRows[0].caps, 'ground');
});

test('build sheet: each rail\'s peak and the capacitor on it; a slow motor is "too slow" with its m/s', () => {
  const r = exCtl('arm-4dof-knobs');
  const rep = r.report(), pa = analyzePower(r.sim);
  const rows = powerRows(rep.power, pa);
  const ubec = rows.find(p => p.type === 'ubec');
  assert.ok(ubec, 'the UBEC rail');
  assert.ok(ubec.peakA > ubec.typA && ubec.peakA <= ubec.worstA, `peak between typical and worst case (${ubec.typA} < ${ubec.peakA} ≤ ${ubec.worstA})`);
  assert.equal(fmtF(ubec.bulkF), '1000 µF', 'the 1000 µF capacitor across the servo rail');
  assert.deepEqual(powerRows([{ source: 'X', type: 'psu_5v', peakA: 2, bulkF: 1e-4 }], null)[0].peakA, 2, 'a report that carries them keeps its own');
  assert.equal(powerRows([{ source: 'X' }], null)[0].peakA, null);
  // its status tag agrees with the checks: peaks over the 3 A rating with 1000 µF on the rail are a note, not a problem
  assert.equal(ubec.ok, false, 'the report marks the peaks as over the rating');
  const checks = r.checks();
  const st = supplyStatus(ubec, checks);
  assert.equal(st.tone, 'note', 'the checks call it a note, so does the tag');
  assert.equal(st.text, 'Peaks above rating, capacitor helps');
  assert.ok(checks.some(c => c.level === 'info' && c.dev === ubec.dev), 'the note it agrees with');
  assert.ok(!checks.some(c => (c.level === 'error' || c.level === 'warn') && c.dev === ubec.dev));
  assert.deepEqual(supplyStatus(rows.find(p => p.ok), checks), { tone: 'ok', text: 'OK' });
  const row = { source: 'Pack', dev: 'b1', ok: false, status: 'peaks too high', peakA: 4, ratingA: 2, bulkF: 0 };
  assert.equal(supplyStatus(row, [{ level: 'warn', dev: 'b1', msg: 'Pack can give 2 A, but…' }]).tone, 'warn');
  assert.equal(supplyStatus({ ...row, status: 'overloaded' }, []).tone, 'bad');
  assert.equal(supplyStatus(row, [{ level: 'warn', dev: 'other', msg: 'Pack' }]).tone, 'warn', 'no check about it: the report decides');
  // the balance bot's wheels: speed, not torque
  const slow = torqueRow({ label: 'Balance bot', joint: 'wheels', servo: 'motor_n20', ok: false, needKgCm: 0.7, haveKgCm: 3.6, margin: 5.1, needMs: 0.43, haveMs: 0.22, note: 'motor_n20 tops out at 0.22 m/s.' });
  assert.equal(slow.verdict, 'too slow');
  assert.equal(slow.speed, 'needs 0.43 m/s, has 0.22 m/s');
  assert.equal(slow.servoName, MODULE.motor_n20.name);
  assert.doesNotMatch(slow.note, /motor_n20/);
  assert.equal(torqueRow({ ok: false, needKgCm: 5, haveKgCm: 2, margin: 0.4 }).verdict, 'too weak');
  assert.equal(torqueRow({ ok: false, needKgCm: 5, haveKgCm: 2, margin: 0.4, needMs: 1, haveMs: 0.5 }).verdict, 'too weak and too slow');
  assert.equal(torqueRow({ ok: true, needMs: 0.4, haveMs: 0.7 }).verdict, 'OK');
});

test('missions: the card tells a loaded solution, a build brought back, the starter and the user\'s own work apart', async () => {
  const starter = starterProject('uno');
  starter.name = 'Blink mission';
  const solution = structuredClone(starter);
  solution.devices.push({ id: 'led1', type: 'led', label: 'LED', props: {}, pose: { x: 80, z: 0, rot: 0 }, mount: null });
  const def = { id: 'm-test', title: 'Blink', level: 'starter', brief: 'b', starter, solution, check: () => ({ pass: false, progress: 0, notes: [] }) };
  const storage = memoryStorage();
  const r = new RoboController({ storage, api: fakeApi(), autosaveKey: 'test', examples: [], missions: [def] });
  const starterSig = buildSig(normalizeProject(structuredClone(starter)).project);
  assert.equal(r.startMission('m-test'), true);
  const m = r.mission;
  const opened = buildSig(r.project);
  const state = () => missionBuild(r.mission, buildSig(r.project), starterSig, opened);
  assert.equal(state(), 'starter');
  r.addDevice('led', {}, { x: 60, z: 40, rot: 0 });
  assert.equal(state(), 'own');
  r.loadProject(structuredClone(solution));
  assert.equal(r.mission.usedSolution, true, 'the controller marks the loaded solution');
  assert.equal(state(), 'solution');
  r.restartMission();
  assert.equal(state(), 'starter', 'start over: the starter is back and stars can be earned again');
  assert.equal(r.mission, m);
  // a half-built design kept by the controller comes back when the mission is opened again
  r.addDevice('pushbutton', {}, { x: -60, z: 40, rot: 0 });
  r.saveNow();
  r.exitMission();
  assert.equal(r.startMission('m-test'), true);
  const again = buildSig(r.project);
  assert.equal(missionBuild(r.mission, again, starterSig, again), 'resumed');
  r.addDevice('led', {}, { x: 60, z: -40, rot: 0 });
  assert.equal(missionBuild(r.mission, buildSig(r.project), starterSig, again), 'own', '"welcome back" lasts until the first change');
  assert.equal(missionBuild(null, '', '', ''), null);
  // the missions list
  assert.equal(missionLabel('a', 'a', 0, true), 'Open now');
  assert.equal(missionLabel('a', null, 2, true), 'Done');
  assert.equal(missionLabel('a', null, 0, true), 'Your build is waiting');
  assert.equal(missionLabel('a', null, 0, false), '');
});

test('designs: renaming goes through the controller, which says "Renamed" and keeps the bench saved', async () => {
  const fake = fakeApi();
  const r = new RoboController({ storage: memoryStorage(), api: fake, autosaveKey: null, examples: [], missions: [] });
  r.setCode(r.project.devices[0].id, 'void setup() { pinMode(13, OUTPUT); }\nvoid loop() {}\n');
  const meta = await r.save('Blinker');
  assert.equal(r.dirty, false);
  assert.equal(await r.renameDesign(meta.id, 'Blinker v2'), true);
  assert.equal(fake.store[0].name, 'Blinker v2');
  assert.equal(r.project.name, 'Blinker v2', 'the bench takes the new name');
  assert.equal(r.dirty, false, 'and stays saved');
  assert.ok(r.toasts.some(t => /^Renamed to “Blinker v2”\.$/.test(t.msg)), 'the toast says Renamed, not "Saved over"');
  assert.ok(!r.toasts.some(t => /Saved over/.test(t.msg)));
  // the dialog's helper: through robo.renameDesign, nothing for a blank or unchanged name, the list refreshed on failure
  const calls = [], keep = { rename: robo.renameDesign, designs: robo.designs };
  let refreshed = 0;
  robo.renameDesign = async (id, n) => { calls.push([id, n]); return n !== 'fail'; };
  robo.designs = async () => { refreshed++; return []; };
  try {
    assert.equal(await renameSaved({ id: 7, name: 'Arm' }, '  Big   arm '), true);
    assert.deepEqual(calls, [[7, 'Big arm']], 'the name is tidied first');
    assert.equal(await renameSaved({ id: 7, name: 'Arm' }, '   '), false);
    assert.equal(await renameSaved({ id: 7, name: 'Arm' }, 'Arm'), false);
    assert.equal(calls.length, 1, 'blank or unchanged names do nothing');
    assert.equal(await renameSaved({ id: 7, name: 'Arm' }, 'fail'), false);
    assert.equal(refreshed, 1, 'a failed rename refreshes the list');
  } finally {
    Object.assign(robo, { renameDesign: keep.rename, designs: keep.designs });
  }
});

test('keyboard: the catalog is one Tab stop with arrow keys (it was about 250 Tab presses long)', () => {
  const groups = groupedModules();
  const all = catalogStops({ groups });
  assert.equal(all[0], `g:${groups[0].group}`, 'the first heading first');
  assert.equal(all.length, groups.length + MODULES.length, 'every heading and every module, in order');
  assert.equal(new Set(all).size, all.length);
  const folded = catalogStops({ groups, shut: new Set([groups[0].group]) });
  assert.equal(folded.length, all.length - groups[0].items.length, 'a folded group hides its modules from the arrows');
  assert.equal(folded[1], `g:${groups[1].group}`);
  const one = catalogStops({ groups: groups.filter(g => g.group === 'Sensors'), group: 'Sensors' });
  assert.ok(one.every(k => k.startsWith('m:')), 'one group shown: no heading to fold');
  assert.deepEqual(catalogStops({ found: searchModules('sg90').slice(0, 2), groups }), searchModules('sg90').slice(0, 2).map(d => `m:${d.type}`));
  assert.deepEqual(catalogStops({ found: [], groups }), []);
  // arrow keys
  assert.equal(moveIndex('ArrowDown', 3, 10, { axis: 'v' }), 4);
  assert.equal(moveIndex('ArrowDown', 9, 10, { axis: 'v' }), 9, 'the list stops at its end');
  assert.equal(moveIndex('ArrowRight', 3, 10, { axis: 'v' }), null, '← → are left to the rows (info button, fold)');
  assert.equal(moveIndex('Home', 7, 10, { axis: 'v' }), 0);
  assert.equal(moveIndex('End', 0, 10, { axis: 'v' }), 9);
  // dock tabs wrap round, the welcome tour's step dots stop at the ends
  assert.equal(moveIndex('ArrowRight', 4, 5, { wrap: true }), 0);
  assert.equal(moveIndex('ArrowLeft', 0, 5, { wrap: true }), 4);
  assert.equal(moveIndex('End', 1, 5, { wrap: true }), 4, 'End goes to the last tab (it did nothing before)');
  assert.equal(moveIndex('Home', 3, 5, { wrap: true }), 0);
  assert.equal(moveIndex('ArrowRight', 3, 4), 3);
  assert.equal(moveIndex('ArrowLeft', 0, 4), 0);
  assert.equal(moveIndex('Enter', 0, 4), null);
  assert.equal(moveIndex('ArrowDown', 0, 0), null);
});

// ---------------------------------------------------------------------------------------------------------------
// round 5

test('header: the run-state pill never shrinks; buttons lose their words, then fold into the menu, as it narrows', () => {
  // 1440 wide with nothing extra: every button keeps its words
  const wide = headerLayout(1440, { mission: false, phone: true });
  assert.equal(wide.labels, true);
  assert.deepEqual(wide.menu, []);
  assert.deepEqual(wide.bar, HEAD_ITEMS);
  // 1440 with a mission chip and the phone open: it used to squeeze the pill ('Running · 22.6 s' spilled out), the
  // chip ('Mission 14☆☆☆') and the speed menu; now the words go first and everything fits
  const busy = headerLayout(1440, { mission: true, phone: true });
  assert.equal(busy.labels, false, 'icons only');
  assert.ok(headerNeed(busy.tier, { mission: true, phone: true }) <= 1440);
  assert.ok(headerNeed(0, { mission: true, phone: true }) > 1440, 'with the words it would not fit');
  // 1280 (the pill was clipped by 1 px)
  for (const mission of [false, true]) {
    const l = headerLayout(1280, { mission, phone: true });
    assert.ok(headerNeed(l.tier, { mission, phone: true }) <= 1280, `1280, mission ${mission}`);
    assert.deepEqual(l.menu, [], 'nothing needs the menu yet at 1280');
  }
  // narrower: Save, Open and Help fold first, then Examples, Missions and Build sheet, then Undo and Redo
  const t1100 = headerLayout(1100, { mission: true, phone: true });
  assert.ok(t1100.menu.includes('Help and shortcuts') && t1100.menu.includes('Save'));
  const t900 = headerLayout(900, { mission: false, phone: true, pill: false });
  assert.ok(t900.bar.includes('Examples') && !t900.bar.includes('Save'), 'below 1100 the pill is hidden, so Examples still fits');
  const t800 = headerLayout(800, { mission: false, phone: true, pill: false });
  assert.deepEqual(t800.bar, [], 'a tablet: all of them in the menu');
  assert.equal(t800.undo, true);
  assert.equal(headerLayout(740, { phone: true, pill: false }).undo, false, 'then Undo and Redo');
  const t760 = headerLayout(760, { mission: true, phone: true, pill: false });
  assert.equal(t760.chip, false, 'and last the mission chip shows only its flag');
  assert.ok(headerNeed(t760.tier, { mission: true, phone: true, pill: false }) <= 760);
  assert.equal(headerLayout(1440, { mission: true, phone: true }).chip, true);
  const phone = headerLayout(1440, { phoneSize: true, phone: false });
  assert.equal(phone.undo, false, 'phones keep everything in the menu');
  assert.deepEqual(phone.menu, HEAD_ITEMS);
  // narrower never brings back what a wider header folded
  let prev = -1;
  for (let w = 1600; w >= 320; w -= 10) {
    const t = headerLayout(w, { mission: true, phone: true }).tier;
    assert.ok(t >= prev, `tier at ${w}`);
    prev = t;
  }
  // the pill is wide enough for the running time (tabular figures) and is part of every width counted
  const css = readFileSync(new URL('../src/robotics/app/robotics.css', import.meta.url), 'utf8');
  assert.match(css, /\.rb-state \{[^}]*width: 146px[^}]*font-variant-numeric: tabular-nums/);
  assert.ok(HEAD.pill >= 146, 'the layout counts the pill at its fixed width');
  assert.match(css, /\.rb-run > \*[^{]*\{ flex: none; \}/, 'Run, Reset, the speed and the pill never shrink');
  assert.doesNotMatch(css, /\.rb-hb\.rb-labelled \.rb-hb-t \{ display: none; \}/, 'the words are dropped by the layout, not by a fixed media query');
});

test('thumbnails: a picture is kept with the part it shows (the HC-05 row never shows the LED from another list)', () => {
  const cache = new Map([['hc05{}', 'data:hc05']]);
  const cached = key => () => cache.get(key) || null;
  const got = { key: 'led{}', url: 'data:led' };
  assert.equal(thumbShown(got, 'led{}', cached('led{}')), 'data:led', 'its own picture');
  assert.equal(thumbShown(got, 'hc05{}', cached('hc05{}')), 'data:hc05', 'reused for another part: that part\'s picture…');
  assert.equal(thumbShown(got, 'resistor{}', cached('resistor{}')), null, '…or none yet (a shimmer), never the LED');
  assert.equal(thumbShown(null, 'hc05{}', cached('hc05{}')), 'data:hc05');
  // the missions behind the report: robo-01 lists the LED first, wl-01 the HC-05 at the same place
  const robo01 = { needs: [{ type: 'led' }, { type: 'resistor' }] }, wl01 = { needs: [{ type: 'hc05' }, { type: 'resistor' }] };
  assert.equal(robo01.needs[0].type !== wl01.needs[0].type, true);
});

test('pins are named like everywhere else in the lab: "Potentiometer 2 · pin 1 (end)", never "Potentiometer 2 1 (end)"', () => {
  const p = starterProject('uno');
  const u = p.devices[0].id;
  p.devices.push(
    { id: 'pot1', type: 'pot', label: 'Potentiometer', props: { R: 10000 }, pose: { x: 90, z: 0, rot: 0 }, mount: null },
    { id: 'pot2', type: 'pot', label: 'Potentiometer 2', props: { R: 10000 }, pose: { x: 130, z: 0, rot: 0 }, mount: null },
  );
  p.wires.push(
    { id: 'w1', a: { dev: u, pin: '5V' }, b: { dev: 'pot2', pin: '1' }, color: 'red' },
    { id: 'w2', a: { dev: 'pot1', pin: '2' }, b: { dev: u, pin: 'GND1' }, color: 'black' },
    { id: 'w3', a: { dev: 'pot2', pin: 'W' }, b: { dev: u, pin: 'A0' }, color: 'yellow' },
  );
  const r = new RoboController({ storage: memoryStorage(), api: fakeApi(), autosaveKey: null, examples: [], missions: [] });
  assert.equal(r.loadProject(p), true);
  const board = r.dev(u).label;
  assert.equal(pinRefOf(r.sim, 'pot2', '1'), 'Potentiometer 2 · pin 1 (end)');
  assert.equal(pinRefOf(r.sim, 'pot1', '2'), 'Potentiometer · pin 3 (end)', 'pin 3 of the first pot does not read like a third pot');
  assert.equal(pinRefOf(r.sim, 'pot2', 'W'), 'Potentiometer 2 · Wiper');
  assert.equal(pinRefOf(r.sim, u, 'A0'), `${board} · A0`);
  assert.equal(pinRefOf(r.sim, 'pot2', '1'), r.pinInfo('pot2', '1').ref, 'the same name the controller gives');
  // the build sheet's wiring rows (each end of a wire) and its pin map
  const rep = r.report(), pa = analyzePower(r.sim);
  const ends = rep.wiring.filter(w => !String(w.id).startsWith('mount:')).map(w => { const x = r.project.wires.find(y => y.id === w.id); return [pinRefOf(r.sim, x.a.dev, x.a.pin), pinRefOf(r.sim, x.b.dev, x.b.pin)]; });
  assert.deepEqual(ends, [[`${board} · 5V`, 'Potentiometer 2 · pin 1 (end)'], ['Potentiometer · pin 3 (end)', `${board} · GND`], ['Potentiometer 2 · Wiper', `${board} · A0`]]);
  const pm = tidyPinMap(rep.pins[0], r.sim);
  assert.equal(pm.rows.find(x => x.pin === '5V').to, 'Potentiometer 2 · pin 1 (end)');
  assert.equal(pm.rows.find(x => x.pin === 'A0').to, 'Potentiometer 2 · Wiper');
  assert.match(pm.rows.find(x => x.pin === 'GND').to, /^Potentiometer · pin 3 \(end\)$/);
  for (const row of pm.rows) assert.doesNotMatch(row.to, /Potentiometer(?: 2)? [13] \(end\)/, `${row.pin}: ${row.to}`);
  assert.equal(netLabel(r.sim, pa, 'pot2', 'W'), `${board} · A0`, 'a signal net is named after the board pin');
  // the inspector's pin table
  const pot = pinRows(r.sim, r.sim.devices.get(u)).find(x => x.id === 'A0');
  assert.deepEqual(pot.peers.map(x => x.text), ['Potentiometer 2 · Wiper']);
});

test('phone sheet: the phone may ask for full height (its Browser page is taller), the user\'s own snap wins', () => {
  ui.set({ sheet: null, sheetSizes: { dock: 'half', phone: 'half' } });
  assert.equal(ui.requestSheet('phone', 'full'), false, 'not while the phone sheet is closed');
  ui.set({ sheet: 'phone' });
  assert.equal(ui.sheetSize('phone'), 'half');
  assert.equal(ui.requestSheet('phone', 'full'), true, 'the Browser opened a tall page: full height');
  assert.equal(ui.sheetSize('phone'), 'full');
  assert.equal(ui.sheetSizes.phone, 'half', 'the user\'s own choice is kept underneath');
  assert.equal(ui.requestSheet('phone', 'half'), true, 'the page is gone: back to the user\'s height');
  assert.equal(ui.sheetSize('phone'), 'half');
  // the user snaps by hand during a request: that height stays, more requests from the same page are ignored
  ui.requestSheet('phone', 'full');
  ui.setSheetSize('phone', 'peek');
  assert.equal(ui.sheetSize('phone'), 'peek');
  assert.equal(ui.requestSheet('phone', 'full'), false, 'the user chose peek after the sheet grew');
  assert.equal(ui.sheetSize('phone'), 'peek');
  assert.equal(ui.requestSheet('phone', 'half'), false, 'the request ends; the height is still the user\'s');
  assert.equal(ui.sheetSize('phone'), 'peek');
  assert.equal(ui.requestSheet('phone', 'full'), true, 'a later page may ask again');
  ui.set({ sheet: null });
  assert.equal(ui.sheetSize('phone'), 'peek', 'closing the sheet ends the request');
  ui.set({ sheet: 'phone' });
  ui.setSheetSize('phone', 'full');
  assert.equal(ui.requestSheet('phone', 'full'), false, 'already full');
  assert.equal(ui.requestSheet('phone', 'huge'), false, 'only full and half');
  assert.equal(ui.requestSheet('dock', 'full'), false, 'only the open sheet');
  ui.set({ sheet: null, sheetSizes: { dock: 'half', phone: 'half' } });
});

test('missions: "Bring back my build" once the controller can restore it; a badge says the solution is loaded', () => {
  const m = { usedSolution: true, mine: { devices: [] } };
  assert.equal(canBringBack(m, { restoreMyBuild() { return true; } }), true);
  assert.equal(canBringBack(m, {}), false, 'not without the controller\'s restoreMyBuild');
  assert.equal(canBringBack({ usedSolution: false }, { restoreMyBuild() {} }), false, 'only while the solution is on the bench');
  assert.equal(canBringBack({ usedSolution: true, mine: null }, { restoreMyBuild() {} }), false, 'nothing kept to bring back');
  assert.equal(canBringBack(m, { restoreMyBuild() {}, canRestoreMyBuild: false }), false, 'the controller has the last word');
  assert.equal(canBringBack(null, { restoreMyBuild() {} }), false);
  // with the real controller: a build of your own, the solution over it, the button, and your build back
  const starter = starterProject('uno');
  const solution = structuredClone(starter);
  solution.devices.push({ id: 'led1', type: 'led', label: 'LED', props: {}, pose: { x: 80, z: 0, rot: 0 }, mount: null });
  const def = { id: 'm-back', title: 'Back', level: 'starter', brief: 'b', starter, solution, check: () => ({ pass: false, progress: 0, notes: [] }) };
  const r = new RoboController({ storage: memoryStorage(), api: fakeApi(), autosaveKey: 'test-back', examples: [], missions: [def] });
  assert.equal(r.startMission('m-back'), true);
  r.loadProject(structuredClone(solution));
  assert.equal(canBringBack(r.mission, r), false, 'the bench was the untouched starter: nothing of yours to bring back');
  r.restartMission();
  r.addDevice('pushbutton', {}, { x: -60, z: 40, rot: 0 });
  const mine = buildSig(r.project);
  r.loadProject(structuredClone(solution));
  assert.equal(canBringBack(r.mission, r), true, 'your build was kept: the card offers it');
  assert.equal(r.restoreMyBuild(), true);
  assert.equal(buildSig(r.project), mine, 'your own build is back');
  assert.equal(canBringBack(r.mission, r), false);
  const src = readFileSync(new URL('../src/robotics/app/ui/MissionCard.jsx', import.meta.url), 'utf8');
  assert.match(src, /className="rb-m-score">\s*\{sol && <span className="rb-tag note"[^>]*>Solution loaded<\/span>\}\s*<Stars/, 'the badge sits next to the stars');
  assert.match(src, /<li key=\{`\$\{def\.id\}:\$\{n\.type\}:\$\{i\}`\}/, 'parts-needed rows are keyed by mission and part, not by position');
});

// ---------------------------------------------------------------------------------------------------------------
// round 6: alerts, lists that failed to load, power check wording, the phone Browser's room

// the 4-axis arm example with its four servos moved from the UBEC rail to the Uno's 5V pin (QA's case)
function armOnUno5V({ vin = false, usb = true, ubec = false } = {}) {
  const p = structuredClone(EXAMPLES.find(e => e.id === 'arm-4dof-knobs').project);
  for (const w of p.wires) {
    for (const [end, other] of [[w.a, w.b], [w.b, w.a]]) {
      if (end.dev === 'arm' && /_VCC$/.test(end.pin)) Object.assign(other, { dev: 'uno', pin: '5V' });
      if (end.dev === 'arm' && /_GND$/.test(end.pin)) Object.assign(other, { dev: 'uno', pin: 'GND1' });
    }
  }
  if (vin) p.wires.push({ id: 'wvin', a: { dev: 'sw', pin: 'B' }, b: { dev: 'uno', pin: 'VIN' } });
  if (ubec) p.wires.push({ id: 'wext', a: { dev: 'ubec', pin: 'OUT+' }, b: { dev: 'uno', pin: '5V' } });
  p.devices.find(d => d.id === 'uno').props.usb = usb;
  return p;
}

test('toasts: power trouble and damage come from the controller\'s merged alerts (one per cause, ×N, live text, Show the part)', async () => {
  // the page no longer copies events into toasts of its own (they stacked up, four alike, with frozen voltages)
  const app = readFileSync(new URL('../src/robotics/app/RoboticsApp.jsx', import.meta.url), 'utf8');
  const toasts = readFileSync(new URL('../src/robotics/app/ui/Toasts.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /useEventToasts/);
  assert.doesNotMatch(toasts, /useEventToasts|toastFor|damageToast|robo\.sim\.on\(/);
  assert.match(toasts, /useRobo\('ui', 'alerts'\)/, 'the toasts re-render on the alerts channel');
  assert.match(toasts, /toastItems\(robo, ui\)/);
  assert.match(toasts, /×\{t\.count\}/, 'a ×N badge');
  assert.match(toasts, /Show the part/);

  // the list: the controller's messages, its alerts (with title, count, text, fix and part), the page's own
  const calls = [];
  const r = {
    toasts: [{ id: 1, msg: 'Saved.', kind: 'success' }],
    alerts: [{ id: 7, tone: 'warn', cause: 'power|n1', count: 4, title: 'Power problem on Arduino Uno · 5V', text: 'The servo\'s supply sagged to 1.63 V', fix: 'Use a UBEC.', dev: 'arm/base', pin: 'VCC' },
      { id: 8, tone: 'bad', cause: 'damage|u1', count: 1, title: 'Arduino Uno damaged', text: 'D12 burnt out.', fix: '', dev: 'u1', pin: 'D12' }],
    dismissToast: id => calls.push(['toast', id]), dismissAlert: id => calls.push(['alert', id]),
  };
  const u = { toasts: [{ id: 3, tone: 'info', title: 'Note', text: 'Hi' }], dismiss: id => calls.push(['ui', id]) };
  const items = toastItems(r, u);
  assert.deepEqual(items.map(t => [t.key, t.tone, t.title, t.count, t.text, t.fix, t.dev, t.pin]), [
    ['c1', 'ok', null, 1, 'Saved.', '', null, null],
    ['a7', 'warn', 'Power problem on Arduino Uno · 5V', 4, 'The servo\'s supply sagged to 1.63 V', 'Use a UBEC.', 'arm/base', 'VCC'],
    ['a8', 'bad', 'Arduino Uno damaged', 1, 'D12 burnt out.', '', 'u1', 'D12'],
    ['u3', 'info', 'Note', 1, 'Hi', '', null, null],
  ]);
  items.forEach(t => t.close());
  assert.deepEqual(calls, [['toast', 1], ['alert', 7], ['alert', 8], ['ui', 3]], 'closing an alert dismisses it in the controller');
  assert.deepEqual(toastItems(null, null), []);

  // the real thing: four arm servos on a USB-powered Uno's 5V pin sag the rail, then the USB polyfuse trips
  const ctl = new RoboController({ storage: memoryStorage(), api: fakeApi(), autosaveKey: null, examples: [], missions: [] });
  assert.equal(ctl.loadProject(armOnUno5V()), true);
  ctl.run();
  for (let i = 0; i < 80; i++) ctl.sim.step(0.05);
  await new Promise(res => setTimeout(res, 30));
  ctl.stop();
  const fuse = ctl.events.find(e => /USB fuse on the Arduino Uno tripped/.test(e.msg));
  assert.ok(fuse && fuse.level === 'error', 'the polyfuse tripped');
  const sags = ctl.events.filter(e => /sagged|brownout/i.test(e.msg));
  assert.ok(sags.length >= 2, `several servos reported the sag: ${sags.length}`);
  const power = ctl.alerts.filter(a => a.cause?.startsWith('power|'));
  assert.equal(power.length, 1, `one alert for the Uno's 5V rail, got ${JSON.stringify(ctl.alerts.map(a => a.title))}`);
  const a = power[0];
  assert.ok(a.count >= sags.length, `the repeats are counted (×${a.count})`);
  assert.equal(a.tone, 'bad', 'a tripped fuse makes it an error');
  assert.match(a.text, /USB fuse on the Arduino Uno tripped/, 'the toast says the fuse tripped');
  assert.ok(ctl.events.some(e => e.msg === a.text), 'its text is an Events entry, word for word');
  const shown = toastItems(ctl, { toasts: [] }).find(t => t.key === 'a' + a.id);
  assert.ok(shown && shown.count === a.count && shown.dev && /Reset|supply/.test(shown.fix + shown.text), JSON.stringify(shown));
  shown.close();
  assert.equal(ctl.alerts.some(x => x.id === a.id), false, 'closed');
  ctl.clearAlerts();
});

test('examples and missions: a failed load says "Couldn\'t load the …" with a Try again button that loads the list', async () => {
  let fail = true, tries = 0;
  const list = [{ id: 'x', title: 'X' }];
  const load = () => { tries++; return fail ? Promise.reject(new Error('offline')) : Promise.resolve(list); };
  const r = new RoboController({ storage: memoryStorage(), api: fakeApi(), autosaveKey: null, loaders: { examples: load, missions: load } });
  assert.equal(lazyListState(r, 'examples', true), 'loading', 'the dialog is trying');
  await r.loadExamples();
  assert.equal(r.loadFailed.examples, true);
  assert.equal(lazyListState(r, 'examples'), 'failed', '"Couldn\'t load the examples." + Try again');
  assert.equal(lazyListState(r, 'examples', true), 'loading', 'Try again pressed: loading');
  assert.equal(lazyListState(r, 'missions'), 'loading', 'missions not tried yet');
  await r.loadMissions();
  assert.equal(lazyListState(r, 'missions'), 'failed');
  fail = false;
  const before = tries;
  await r.loadExamples();                    // what Try again calls: at once, no back-off
  assert.equal(tries, before + 1);
  assert.equal(lazyListState(r, 'examples'), 'list');
  assert.equal(r.examples, list);
  await r.loadMissions();
  assert.equal(lazyListState(r, 'missions'), 'list');
  assert.equal(lazyListState(null, 'examples'), 'loading');
  // the dialogs: the failed state with its button, wired to the controller's loaders
  const ex = readFileSync(new URL('../src/robotics/app/ui/Examples.jsx', import.meta.url), 'utf8');
  const mi = readFileSync(new URL('../src/robotics/app/ui/Missions.jsx', import.meta.url), 'utf8');
  assert.match(ex, /Couldn’t load the \{what\}\./);
  assert.match(ex, /<button className="rb-btn sm" onClick=\{retry\}>.*Try again<\/button>/);
  assert.match(ex, /what === 'examples' \? robo\.loadExamples : robo\.loadMissions/);
  assert.match(ex, /state === 'failed' \? \(\s*<LoadFailed what="examples" retry=\{retry\} \/>/);
  assert.match(mi, /state === 'failed' \? \(\s*<LoadFailed what="missions" retry=\{retry\} \/>/);
  assert.doesNotMatch(ex + mi, /close this and open/, 'no more "close this and open it again"');
});

// a small design: parts [id, type, props] and wires ['dev:pin', 'dev:pin']
const D = (id, type, props = {}) => ({ id, type, label: undefined, props, pose: pose(0, 0), mount: null });
const P = (devices, wires) => ({ version: 1, name: 'checks', devices, wires: wires.map(([a, b], i) => {
  const [ad, ap] = a.split(':'), [bd, bp] = b.split(':');
  return { id: `w${i + 1}`, a: { dev: ad, pin: ap }, b: { dev: bd, pin: bp }, color: 'red' };
}), code: {} });

test('checks: the 5 V budget names the source that really feeds the rail (USB, the VIN regulator or an external 5 V)', () => {
  const finding = p => {
    const sim = createRoboticsSim();
    sim.load(p);
    return sim.checks().find(c => /take their power through the Arduino Uno/.test(c.msg));
  };
  // USB only
  let c = finding(armOnUno5V());
  assert.match(c.msg, /when they start or stall, but the USB port gives only 500 mA/);
  // the 2S pack on VIN: the Uno's comparator switches USB off and the NCP1117 feeds 5V (its heat limit, not 500 mA)
  c = finding(armOnUno5V({ vin: true }));
  assert.doesNotMatch(c.msg, /USB/, c.msg);
  assert.match(c.msg, /but its 5 V regulator \(fed from 8\.\d+ V on VIN\) gives only 4\d\d mA/);
  c = finding(armOnUno5V({ vin: true, usb: false }));
  assert.match(c.msg, /but its 5 V regulator \(fed from 8\.\d+ V on VIN\)/);
  // an external 5 V (the UBEC) wired to the 5V pin feeds it: named, with its own 3 A and advice for that case
  c = finding(armOnUno5V({ ubec: true }));
  assert.match(c.msg, /but the UBEC 5 V 3 A feeding its 5V pin gives only 3 A/);
  assert.match(c.fix, /rated for 8\.\d+ A and wire the servos and motors straight to it/);
  // the barrel jack feeds the regulator too
  const one = (type, more = {}, extra = []) => {
    const sim = createRoboticsSim();
    sim.load(P([D('u1', 'uno', more), D('s1', type), ...extra.map(([id, t, pr]) => D(id, t, pr))], [['u1:5V', 's1:VCC'], ['u1:GND1', 's1:GND'], ['u1:D9', 's1:SIG']]));
    return sim.checks().find(x => /power through the Arduino Uno/.test(x.msg));
  };
  assert.match(one('servo_mg996r', { jackV: 9 }).msg, /its 5 V regulator \(fed from the barrel jack\)/);
  // one servo is "it", two are "they"
  const sg = one('servo_sg90');
  assert.match(sg.msg, /^SG90 micro servo takes its power through the Arduino Uno R3: up to 650 mA when it starts or stalls, but the USB port gives only 500 mA\./);
  const sim2 = createRoboticsSim();
  sim2.load(P([D('u1', 'uno'), D('s1', 'servo_sg90'), D('s2', 'servo_sg90')], [['u1:5V', 's1:VCC'], ['u1:GND1', 's1:GND'], ['u1:D9', 's1:SIG'], ['u1:5V', 's2:VCC'], ['u1:GND2', 's2:GND'], ['u1:D10', 's2:SIG']]));
  assert.match(sim2.checks().find(x => /power through/.test(x.msg)).msg, /^2 × SG90 micro servo take their power through .* when they start or stall/);
  const esp = createRoboticsSim();
  esp.load(P([D('e', 'esp32'), D('s1', 'servo_sg90')], [['e:3V3', 's1:VCC'], ['e:GND1', 's1:GND'], ['e:GPIO13', 's1:SIG']]));
  assert.match(esp.checks().find(x => /powered from/.test(x.msg)).fix, /^Give it its own 5–6 V supply/);
  // an LED straight on a pin: it overloads the pin (it no longer "takes the pin with it")
  const led = createRoboticsSim();
  led.load(P([D('u1', 'uno'), D('l', 'led')], [['u1:D13', 'l:A'], ['l:K', 'u1:GND1']]));
  const lm = led.checks().find(x => x.dev === 'l').msg;
  assert.match(lm, /burns out within seconds, and D13 is pushed past its 40 mA absolute maximum: the pin is overloaded and wears out\./);
  assert.doesNotMatch(lm, /with it/);
});

test('phone Browser: a tall page asks for the full sheet; leaving it (app closed, in the background, a page that fits) gives it back', () => {
  const asks = [];
  let timers = [];
  const opts = { waitMs: 1500, setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer: t => { timers = timers.filter(x => x !== t); } };
  const fire = () => { const ts = timers; timers = []; ts.forEach(t => t.fn()); };
  const room = pageRoom(s => asks.push(s), opts);
  room.show(0, 'start');
  assert.deepEqual(asks, [], 'the start page asks nothing');
  // the web car's page: 620 px tall in a 300 px half sheet
  room.show(1, 'html');
  room.size(1, { h: 620, vh: 300 });
  assert.deepEqual(asks, ['full']);
  room.size(1, { h: 620, vh: 700 });              // the sheet opened up: it fits now, but it is still the tall page
  assert.deepEqual(asks, ['full'], 'no back and forth');
  // to a page taller than even the full sheet: it stays open
  room.show(2, 'html');
  room.size(2, { h: 1500, vh: 700 });
  assert.deepEqual(asks, ['full']);
  // to a page that fits (a document is never shorter than its frame: h = vh): room given back
  room.show(3, 'html');
  assert.deepEqual(asks, ['full'], 'not before the new page says how tall it is');
  room.size(3, { h: 700, vh: 700 });
  assert.deepEqual(asks, ['full', 'half']);
  room.size(3, { h: 300, vh: 300 });              // shown in the half sheet again: it fits there too
  assert.deepEqual(asks, ['full', 'half']);
  // a page between the two heights: given back, then it asks again once it is measured in the smaller sheet
  room.show(31, 'html'); room.size(31, { h: 620, vh: 300 });
  room.show(32, 'html'); room.size(32, { h: 700, vh: 700 });
  assert.deepEqual(asks.slice(-2), ['full', 'half']);
  room.size(32, { h: 450, vh: 300 });
  assert.deepEqual(asks.slice(-3), ['full', 'half', 'full'], 'it needs the room after all');
  room.show(33, 'start');
  assert.equal(asks.at(-1), 'half');
  // a tall page again, then an error page (or the start page): given back at once
  room.show(4, 'html');
  room.size(4, { h: 900, vh: 300 });
  room.show(5, 'error');
  assert.deepEqual(asks.slice(-2), ['full', 'half']);
  // the page's board left: the page becomes an error page under the same token
  room.show(6, 'html');
  room.size(6, { h: 900, vh: 300 });
  room.show(6, 'error');
  assert.deepEqual(asks.slice(-2), ['full', 'half']);
  // a page that never reports its size gives the room back after a while
  room.show(7, 'html');
  room.size(7, { h: 900, vh: 300 });
  room.show(8, 'html');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 1500);
  fire();
  assert.deepEqual(asks.slice(-2), ['full', 'half']);
  room.size(7, { h: 900, vh: 300 });
  assert.deepEqual(asks.slice(-2), ['full', 'half'], 'an old page\'s size is ignored');
  // the app goes to the background (Home) and comes back
  room.show(9, 'html');
  room.size(9, { h: 900, vh: 300 });
  const n = asks.length;
  room.active(false);
  room.size(9, { h: 900, vh: 0 });               // hidden: no size
  room.active(true);
  assert.deepEqual(asks.slice(n - 1), ['full', 'half', 'full'], 'given back in the background, asked again in front');
  // closed while a tall page shows: given back, and nothing more after that
  room.dispose();
  assert.equal(asks.at(-1), 'half');
  const m = asks.length;
  room.show(10, 'html'); room.size(10, { h: 900, vh: 300 }); room.active(true);
  assert.equal(asks.length, m);
  // with the lab's sheet: full while the tall page shows, the user's height once it is left
  ui.set({ sheet: 'phone', sheetSizes: { dock: 'half', phone: 'half' }, sheetAsk: {}, sheetKept: {} });
  const r2 = pageRoom(s => ui.requestSheet('phone', s), opts);
  r2.show(1, 'html'); r2.size(1, { h: 620, vh: 300 });
  assert.equal(ui.sheetSize('phone'), 'full');
  r2.show(2, 'text');
  assert.equal(ui.sheetSize('phone'), 'half', 'the sheet does not stay full');
  r2.show(3, 'html'); r2.size(3, { h: 620, vh: 300 });
  assert.equal(ui.sheetSize('phone'), 'full');
  r2.dispose();
  assert.equal(ui.sheetSize('phone'), 'half', 'closing the Browser gives the room back');
  ui.set({ sheet: null, sheetSizes: { dock: 'half', phone: 'half' } });
  // the Browser itself uses it
  const src = readFileSync(new URL('../src/robotics/app/phone/apps/Browser.jsx', import.meta.url), 'utf8');
  assert.match(src, /export default function Browser\(\{ active = true \}\)/);
  assert.match(src, /pageRoom\(snap => window\.dispatchEvent\(new CustomEvent\(EXPAND_EVENT, \{ detail: \{ snap \} \}\)\)\)/);
  assert.match(src, /room\.current\?\.show\(page\.token, page\.kind\)/);
  assert.match(src, /room\.current\?\.active\(active\)/);
  assert.match(src, /r\.dispose\(\)/);
  assert.match(src, /size: sz => room\.current\?\.size\(token, sz\)/);
});
