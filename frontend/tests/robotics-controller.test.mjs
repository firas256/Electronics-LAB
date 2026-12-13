// Robotics Lab — app controller tests (A). The controller runs without a DOM: editing, undo/redo, wire rules,
// breadboard mounting, autosave with a fake storage, .ino export, mission scoring with a fake mission, and
// compile/upload/run against the real headless createRoboticsSim.
// Run: node tests/robotics-controller.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RoboController, memoryStorage, normalizeProject, starterProject, shortName, AUTOSAVE_KEY, BLANK_SKETCH,
} from '../src/robotics/app/controller.js';
import { fitDrop, layoutOf, PITCH, ridersOf, onChassis, JUMPER_MM, freeSpot, leanPoint } from '../src/robotics/app/scene/layout.js';
import * as THREE from 'three';
import { createModuleView } from '../src/robotics/models/index.js';
import { mergeTabs, sketchName } from '../src/robotics/app/ide/tabs.js';
import { MODULE } from '../src/robotics/manifest.js';

const BLINK = `void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(250);
  digitalWrite(LED_BUILTIN, LOW);
  delay(250);
}
`;

// a stand-in for shared/api.js that records what the controller asks of it
function fakeApi() {
  const calls = { setStars: [], saveDesign: [], deleteDesign: [] };
  const store = [];
  return {
    calls, store,
    init: async () => true,
    progress: async () => ({}),
    settings: async () => ({}),
    setSetting() {},
    setStars(id, n) { calls.setStars.push([id, n]); },
    designs: async kind => store.filter(d => d.kind === kind),
    saveDesign: async (name, data, kind) => { calls.saveDesign.push(name); const d = { id: store.length + 1, name, data: JSON.parse(JSON.stringify(data)), kind }; store.push(d); return { id: d.id, name }; },
    updateDesign: async (id, { name, data }) => {
      (calls.updateDesign ||= []).push(id);
      const d = store.find(x => x.id === id);
      if (!d) throw Object.assign(new Error('design not found'), { status: 404 });
      if (name) d.name = name;
      if (data) d.data = JSON.parse(JSON.stringify(data));
      return { id, name: d.name };
    },
    design: async id => store.find(d => d.id === id) || null,
    deleteDesign: async id => { calls.deleteDesign.push(id); const i = store.findIndex(d => d.id === id); if (i >= 0) store.splice(i, 1); },
  };
}

function make(opts = {}) {
  return new RoboController({ storage: memoryStorage(), api: fakeApi(), autosaveKey: null, examples: [], missions: [], ...opts });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('a first-time user gets a clean starter project: an Uno on the bench with a blank sketch', () => {
  const r = make({ autosaveKey: AUTOSAVE_KEY });
  assert.equal(r.project.devices.length, 1);
  assert.equal(r.project.devices[0].type, 'uno');
  assert.equal(r.project.devices[0].id, 'uno1');
  assert.equal(r.project.wires.length, 0);
  assert.equal(r.project.world.kind, 'bench');
  assert.equal(r.project.code.uno1, BLANK_SKETCH);
  assert.equal(r.canUndo, false);
  assert.equal(r.running, false);
});

test('editing: unique ids, friendly labels, every edit replaces the project and emits "project"', () => {
  const r = make();
  let n = 0;
  r.on('project', () => n++);
  const before = r.project;
  const s1 = r.addDevice('servo_sg90', {}, { x: 80, z: 0, rot: 0 });
  const s2 = r.addDevice('servo_sg90', {}, { x: 80, z: 60, rot: 0 });
  const u2 = r.addDevice('uno', {}, { x: -200, z: 0, rot: 0 });
  assert.equal(s1, 'servo1');
  assert.equal(s2, 'servo2');
  assert.equal(u2, 'uno2');
  assert.notEqual(r.project, before, 'the project object is replaced, never mutated');
  assert.equal(before.devices.length, 1);
  const base = shortName('servo_sg90');
  assert.equal(r.dev(s1).label, base);
  assert.equal(r.dev(s2).label, `${base} 2`);
  assert.equal(r.project.code.uno2, BLANK_SKETCH, 'a new board starts with a blank sketch');
  assert.equal(n, 3);
  assert.deepEqual(r.sel, { kind: 'device', id: 'uno2' }, 'a new part is selected');
  // poses snap to the 2.54 mm grid
  const p = r.dev(s1).pose;
  assert.ok(Math.abs(p.x / PITCH - Math.round(p.x / PITCH)) < 1e-9 && Math.abs(p.z / PITCH - Math.round(p.z / PITCH)) < 1e-9);
  // labels, props, rotation, duplicate
  assert.equal(r.setLabel(s1, 'Gripper servo'), true);
  assert.equal(r.dev(s1).label, 'Gripper servo');
  r.rotateDevice(s1);
  assert.equal(r.dev(s1).pose.rot, 90);
  const copy = r.duplicate(s1);
  assert.equal(copy, 'servo3');
  assert.equal(r.dev(copy).type, 'servo_sg90');
  // unknown types are refused without throwing
  assert.equal(r.addDevice('flux_capacitor'), null);
  // a digit at the end of the prefix gets an underscore
  assert.equal(r.addDevice('mpu6050', {}, { x: 0, z: -120, rot: 0 }), 'mpu6050_1');
});

test('undo and redo restore whole snapshots (and rapid edits of one value merge into one step)', () => {
  const r = make();
  const s = r.addDevice('servo_sg90', {}, { x: 80, z: 0, rot: 0 });
  const x0 = r.dev(s).pose.x;
  r.moveDevice(s, { x: 101.6, z: 0, rot: 0 });
  assert.equal(r.dev(s).pose.x, 101.6);
  r.undo();
  assert.equal(r.dev(s).pose.x, x0);
  r.undo();
  assert.equal(r.dev(s), null, 'the servo is gone again');
  assert.equal(r.canUndo, false);
  assert.equal(r.canRedo, true);
  r.redo(); r.redo();
  assert.equal(r.dev(s).pose.x, 101.6);
  assert.equal(r.canRedo, false);
  // a new edit clears the redo stack
  r.undo();
  r.setName('Arm test');
  assert.equal(r.canRedo, false);
  // dragging a value: many setProp calls with the same merge key make one undo step
  const p = r.addDevice('pot', {}, { x: 0, z: 80, rot: 0 });
  const depth = r.undoS.length;
  for (const R of [1000, 2000, 5000, 10000]) r.setProp(p, 'R', R);
  assert.equal(r.dev(p).props.R, 10000);
  assert.equal(r.undoS.length, depth + 1);
  r.undo();
  assert.equal(r.dev(p).props.R, MODULE.pot.props?.R ?? r.dev(p).props.R);
});

test('wire rules: pins must exist, no self-wire, no duplicate pair; automatic colours', () => {
  const r = make();
  const toasts = () => r.toasts.map(t => t.msg);
  const s = r.addDevice('servo_sg90', {}, { x: 80, z: 0, rot: 0 });
  r.startWire('uno1', 'D9');
  assert.equal(r.tool.kind, 'wire');
  const w1 = r.finishWire(s, 'SIG');
  assert.equal(w1, 'w1');
  assert.equal(r.tool, null);
  assert.deepEqual(r.wire(w1).a, { dev: 'uno1', pin: 'D9' });
  // the same pair the other way round
  r.startWire(s, 'SIG');
  assert.equal(r.finishWire('uno1', 'D9'), null);
  assert.match(toasts().at(-1), /already wired together/);
  // a pin to itself
  r.startWire('uno1', 'D9');
  assert.equal(r.finishWire('uno1', 'D9'), null);
  assert.match(toasts().at(-1), /two different pins/);
  // pins that do not exist, kit sub-devices
  assert.match(r.wireProblem({ dev: 'uno1', pin: 'D99' }, { dev: s, pin: 'GND' }), /does not exist/);
  assert.match(r.wireProblem({ dev: 'nope', pin: 'GND' }, { dev: s, pin: 'GND' }), /does not exist/);
  assert.match(r.wireProblem({ dev: 'arm1/base', pin: 'SIG' }, { dev: s, pin: 'GND' }), /does not exist/);
  assert.equal(r.project.wires.length, 1);
  // colours: black from ground, red from a supply pin, a signal colour otherwise
  r.startWire('uno1', 'GND1'); const g = r.finishWire(s, 'GND');
  r.startWire('uno1', '5V'); const v = r.finishWire(s, 'VCC');
  assert.equal(r.wire(g).color, 'black');
  assert.equal(r.wire(v).color, 'red');
  assert.ok(!['red', 'black'].includes(r.wire(w1).color));
  // a picked colour sticks until 'auto'
  r.setWireColor('blue');
  r.startWire('uno1', 'GND2');
  const p = r.addDevice('pot', {}, { x: 0, z: 80, rot: 0 });
  r.startWire('uno1', 'GND2');
  assert.equal(r.wire(r.finishWire(p, '1')).color, 'blue');
  r.setWireColor('auto');
  r.startWire('uno1', 'GND3');
  assert.equal(r.wire(r.finishWire(p, '2')).color, 'black');
  // removing a part removes its wires; removeWire removes one
  r.removeWire(w1);
  assert.equal(r.wire(w1), null);
  r.removeDevice(s);
  assert.ok(r.project.wires.every(w => w.a.dev !== s && w.b.dev !== s));
  // cancel drops a half-made wire
  r.startWire('uno1', 'D3');
  r.cancel();
  assert.equal(r.tool, null);
});

test('pin info lists the whole net with friendly labels', () => {
  const r = make();
  const s = r.addDevice('servo_sg90', {}, { x: 80, z: 0, rot: 0 });
  r.startWire('uno1', 'D9'); r.finishWire(s, 'SIG');
  const info = r.pinInfo('uno1', 'D9');
  assert.equal(info.devLabel, r.dev('uno1').label);
  assert.ok(info.net.some(q => q.dev === s && q.pin === 'SIG'));
  assert.ok(info.kind);
});

test('breadboards: a part dropped on the holes plugs in, moves with the board and unplugs cleanly', () => {
  const r = make();
  const bb = r.addDevice('breadboard_half', {}, { x: 0, z: 0, rot: 0 });
  const b1 = r.addDevice('pushbutton', {}, { x: 0, z: -6, rot: 0 });
  const m = r.dev(b1).mount;
  assert.ok(m, 'the button is plugged in');
  assert.equal(m.dev, bb);
  const holes = Object.values(m.pins);
  assert.equal(holes.length, MODULE.pushbutton.pins.length);
  for (const h of holes) assert.ok(MODULE.breadboard_half.pinMap[h], `${h} is a breadboard hole`);
  // the same holes are taken now
  const again = fitDrop(r.project, 'pushbutton', {}, r.dev(b1).pose, null);
  assert.equal(again.ok, false);
  assert.ok(again.why);
  // moving and turning the breadboard carries the button
  const from = { ...r.dev(b1).pose };
  r.moveDevice(bb, { x: 50.8, z: 0, rot: 0 });
  assert.ok(Math.abs(r.dev(b1).pose.x - (from.x + 50.8)) < 1e-6);
  assert.equal(r.dev(b1).pose.z, from.z);
  assert.deepEqual(r.dev(b1).mount, m, 'still in the same holes');
  r.rotateDevice(bb, 180);
  assert.equal(r.dev(b1).pose.rot, 180);
  // unplug: lifted off beside the board; plug back in
  r.unmount(b1);
  assert.equal(r.dev(b1).mount, null);
  assert.equal(r.mount(b1, bb), true);
  assert.equal(r.dev(b1).mount.dev, bb);
  // things that do not go into a breadboard are refused with a message
  const s = r.addDevice('servo_sg90', {}, { x: 150, z: 0, rot: 0 });
  assert.equal(r.mount(s, bb), false);
  assert.match(r.toasts.at(-1).msg, /can't be plugged into a breadboard/);
  // deleting the breadboard unplugs what was on it
  r.removeDevice(bb);
  assert.equal(r.dev(b1).mount, null);
  // the layout comes from the real 3D model
  const lay = layoutOf('breadboard_half', {});
  assert.equal(Object.keys(lay.pins).length, MODULE.breadboard_half.pins.length);
});

test('autosave: debounced write to storage, restored by the next controller', async () => {
  const storage = memoryStorage();
  const a = make({ storage, autosaveKey: AUTOSAVE_KEY });
  const s = a.addDevice('servo_sg90', {}, { x: 80, z: 0, rot: 0 });
  a.startWire('uno1', 'D9'); a.finishWire(s, 'SIG');
  a.setCode('uno1', BLINK);
  a.setName('Saved robot');
  assert.equal(storage.get(AUTOSAVE_KEY, null), null, 'not written on every keystroke');
  await sleep(700);
  const saved = storage.get(AUTOSAVE_KEY, null);
  assert.ok(saved);
  assert.equal(saved.name, 'Saved robot');
  const b = make({ storage, autosaveKey: AUTOSAVE_KEY });
  assert.equal(b.project.name, 'Saved robot');
  assert.deepEqual(b.project.devices.map(d => d.id), ['uno1', s]);
  assert.deepEqual(b.project.wires, a.project.wires);
  assert.equal(b.project.code.uno1, BLINK);
  // a broken autosave falls back to the starter
  storage.set(AUTOSAVE_KEY, 'not a project');
  const c = make({ storage, autosaveKey: AUTOSAVE_KEY });
  assert.deepEqual(c.project.devices.map(d => d.type), ['uno']);
  assert.equal(c.loadProject({ hello: 1 }), false);
  assert.match(c.toasts.at(-1).msg, /not a Robotics Lab design/);
});

test('normalizeProject repairs what it can and says what it dropped', () => {
  const { project, notes } = normalizeProject({
    name: '  Messy  ',
    devices: [
      { id: 'uno1', type: 'uno' },
      { id: 'uno1', type: 'servo_sg90', pose: { x: 'a', z: 5, rot: 450 } },
      { id: 'x', type: 'warp_drive' },
      { id: 'led1', type: 'led', mount: { dev: 'gone', pins: { A: 'a1' } } },
    ],
    wires: [
      { id: 'w1', a: { dev: 'uno1', pin: 'D9' }, b: { dev: 'servo1', pin: 'SIG' }, color: 'orange' },
      { id: 'w1', a: { dev: 'servo1', pin: 'SIG' }, b: { dev: 'uno1', pin: 'D9' } },
      { a: { dev: 'uno1', pin: 'D99' }, b: { dev: 'servo1', pin: 'GND' } },
    ],
    code: { ghost: 'x' },
  });
  assert.equal(project.name, 'Messy');
  assert.deepEqual(project.devices.map(d => d.id), ['uno1', 'servo1', 'led1']);
  assert.deepEqual(project.devices[1].pose, { x: 0, z: 5, rot: 90 });
  assert.equal(project.devices[2].mount, null);
  assert.equal(project.wires.length, 1, 'the duplicate and the bad wire are gone');
  assert.equal(project.code.uno1, BLANK_SKETCH);
  assert.equal(project.code.ghost, undefined);
  assert.ok(notes.some(n => /unknown type/.test(n)));
  assert.ok(notes.some(n => /does not exist/.test(n)));
  assert.ok(notes.some(n => /unplugged/.test(n)));
  assert.deepEqual(starterProject('esp32').devices.map(d => [d.type, d.id]), [['esp32', 'esp32_1']]);
});

test('exportIno: file name from the design, wiring comment, then the sketch', () => {
  const r = make();
  r.setName('Desk lamp!');
  const led = r.addDevice('led', {}, { x: 80, z: 0, rot: 0 });
  r.startWire('uno1', 'D13'); r.finishWire(led, 'A');
  r.startWire('uno1', 'GND1'); r.finishWire(led, 'K');
  r.setCode('uno1', BLINK);
  const out = r.exportIno('uno1');
  assert.equal(out.name, 'Desk_lamp.ino');
  assert.match(out.text, /^\/\/ Desk lamp! — sketch for the /);
  assert.match(out.text, /\/\/ Wiring of this board:/);
  const lines = out.text.split('\n').filter(l => l.startsWith('//   '));
  assert.equal(lines.length, 2, 'one line per wired pin, the GNDs tied inside the board only once');
  // pins are named "Part · pin" everywhere (the hover label, the inspector, this comment)
  assert.match(lines[0], /^\/\/ {3}GND\s+→ LED · Cathode/);
  assert.match(lines[1], /^\/\/ {3}D13.*→ LED · Anode/);
  assert.ok(out.text.endsWith(BLINK));
  assert.deepEqual(out.extra, []);
  // with two boards the label goes into the file name
  r.addDevice('nano', {}, { x: -200, z: 120, rot: 0 });
  assert.match(r.exportIno('uno1').name, /^Desk_lamp_.+\.ino$/);
  assert.equal(r.exportIno('nope'), null);
});

test('compile, upload and run an Uno blink on the real simulator', () => {
  const r = make();
  r.setCode('uno1', BLINK);
  const c = r.compile('uno1');
  assert.equal(c.uno1.ok, true);
  const up = r.upload('uno1');
  assert.equal(up.ok, true);
  assert.equal(up.uploaded, true);
  assert.equal(r.run(), true);
  assert.equal(r.running, true);
  let ticks = 0;
  r.on('tick', () => ticks++);
  const led = [];
  for (let i = 0; i < 40; i++) { r.frame(0.05); led.push(r.sim.devices.get('uno1').state.leds.builtin ? 1 : 0); }
  assert.ok(r.sim.time > 1.9 && r.sim.time < 2.1, `time ${r.sim.time}`);
  // on for 250 ms, off for 250 ms: both states, several changes
  const changes = led.slice(1).filter((v, i) => v !== led[i]).length;
  assert.ok(led.includes(1) && led.includes(0));
  assert.ok(changes >= 5, `the LED changed ${changes} times`);
  assert.ok(ticks >= 15, `${ticks} ticks in 2 s`);
  // stop pauses, reset power-cycles
  r.stop();
  assert.equal(r.running, false);
  const t = r.sim.time;
  r.frame(0.05);
  assert.equal(r.sim.time, t);
  r.reset();
  assert.equal(r.events.filter(e => e.level === 'error').length, 0);
});

test('Run refuses a sketch that does not compile, with a message that says where', () => {
  const r = make();
  r.setCode('uno1', 'void setup() {\n  pinMode(13, OUTPUT)\n}\nvoid loop() {}\n');
  assert.equal(r.run(), false);
  assert.equal(r.running, false);
  assert.match(r.toasts.at(-1).msg, /Can't run: the sketch for the .* has an error/);
  const ev = r.events.at(-1);
  assert.equal(ev.level, 'error');
  assert.match(ev.msg, /does not compile \(line \d+/);
  assert.ok(ev.fix);
});

test('a crash inside the simulator becomes an error event, never an exception', () => {
  const r = make();
  r.setCode('uno1', BLINK);
  assert.equal(r.run(), true);
  r.sim.step = () => { throw new Error('boom'); };
  assert.doesNotThrow(() => r.frame(0.016));
  assert.equal(r.running, false);
  assert.ok(r.events.some(e => e.level === 'error' && /Something went wrong in the simulator .*boom.*Your design is safe/.test(e.msg)));
  assert.match(r.toasts.at(-1).msg, /internal problem/);
  // a failing scene callback is dropped and reported, the loop keeps going
  const off = r.onFrame(() => { throw new Error('bad draw'); });
  assert.doesNotThrow(() => r.frame(0.016));
  assert.equal(r.frameFns.size, 0);
  off();
});

test('missions: the check runs about once a second while running and stars are awarded once', async () => {
  const api = fakeApi();
  let checks = 0;
  const starter = { ...starterProject(), name: 'Two parts' };
  const mission = {
    id: 'test-two', title: 'Two parts', starter,
    check(sim, project) {
      checks++;
      const n = project.devices.length;
      return { pass: n >= 2, progress: n / 2, notes: n >= 2 ? [] : ['Add one more part.'], stars: n >= 3 ? 3 : 2 };
    },
  };
  const storage = memoryStorage();
  const r = make({ api, storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  r.setName('My sandbox');
  assert.equal(r.startMission('nope'), false);
  assert.equal(r.startMission('test-two'), true);
  assert.equal(storage.get(AUTOSAVE_KEY).name, 'My sandbox', 'the sandbox was saved first');
  assert.equal(r.project.name, 'Two parts');
  assert.equal(r.saveKey, 'robotics:mission:test-two');
  let st = r.missionStatus();
  assert.equal(st.pass, false);
  assert.equal(st.progress, 0.5);
  assert.deepEqual(st.notes, ['Add one more part.']);
  // while running the check is evaluated about once a second
  r.setCode('uno1', BLINK);
  r.run();
  checks = 0;
  for (let i = 0; i < 50; i++) r.frame(0.05);
  assert.ok(checks >= 2 && checks <= 3, `${checks} checks in 2.5 s`);
  r.stop();
  r.addDevice('led', {}, { x: 80, z: 0, rot: 0 });
  st = r.evaluateMission();
  assert.equal(st.pass, true);
  assert.equal(st.stars, 2);
  r.evaluateMission();
  assert.deepEqual(api.calls.setStars, [['test-two', 2]], 'awarded once');
  assert.match(r.toasts.at(-1).msg, /Mission complete: Two parts/);
  // a better result later raises the stars
  r.addDevice('led', {}, { x: 80, z: 40, rot: 0 });
  r.evaluateMission();
  assert.deepEqual(api.calls.setStars, [['test-two', 2], ['test-two', 3]]);
  // a throwing check is reported, not thrown
  mission.check = () => { throw new Error('bad check'); };
  assert.doesNotThrow(() => r.evaluateMission());
  // leaving the mission brings the sandbox back
  r.exitMission();
  assert.equal(r.mission, null);
  assert.equal(r.project.name, 'My sandbox');
  assert.ok(storage.get('robotics:mission:test-two'), 'mission work is kept under its own key');
  await sleep(10);
});

test('saved designs go through the api with kind "robotics"', async () => {
  const api = fakeApi();
  const r = make({ api });
  r.addDevice('servo_sg90', {}, { x: 80, z: 0, rot: 0 });
  const meta = await r.save('Servo test');
  assert.equal(meta.name, 'Servo test');
  assert.equal(api.store[0].kind, 'robotics');
  assert.equal(r.designList.length, 1);
  r.newProject('nano');
  assert.deepEqual(r.project.devices.map(d => d.type), ['nano']);
  assert.equal(await r.open(meta.id), true);
  assert.equal(r.project.name, 'Servo test');
  assert.equal(r.project.devices.length, 2);
  assert.equal(await r.open(999), false);
  assert.equal(await r.deleteDesign(meta.id), true);
  assert.equal(r.designList.length, 0);
});

test('environment passthrough, arena switch for cars and phone settings', () => {
  const r = make();
  const p = r.addDevice('pot', {}, { x: 0, z: 80, rot: 0 });
  r.setEnv(p, 'pos', 0.25);
  assert.equal(r.project.env[p].pos, 0.25);
  assert.equal(r.sim.devices.get(p).env.pos, 0.25);
  const car = r.addDevice('car_2wd', {}, { x: 0, z: 300, rot: 0 });
  assert.equal(r.project.world.kind, 'arena');
  assert.equal(r.view.mode, 'arena');
  assert.ok(r.arena);
  r.follow(car);
  assert.equal(r.view.follow, car);
  r.addWorldObject('ball', [100, 0, 100]);
  assert.equal(r.project.world.objects.length, 1);
  assert.equal(r.project.world.objects[0].pos[1], 15, 'a ball rests on the floor');
  r.removeWorldObject(r.project.world.objects[0].id);
  assert.equal(r.project.world.objects.length, 0);
  let phone = 0;
  r.on('phone', () => phone++);
  r.setPhoneConfig({ layout: 'pad' });
  assert.equal(r.phoneConfig.layout, 'pad');
  assert.equal(phone, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// Round 3 (R5): tab merge, save signals, simulated time, robots that drive away from their wires

test('the compiler sees the tabs merged like the Arduino IDE (the workspace merge), and Run names the tab of an error', () => {
  const r = make();
  r.setName('Two tabs');
  r.setCode('uno1', '#include "pins.h"\nvoid setup() {\n  pinMode(LED, OUTPUT);\n}\nvoid loop() { blink(); }\n');
  // stored out of alphabetical order: the IDE still appends b_blink.ino before z_extra.ino
  r.setTabs('uno1', [
    { name: 'z_extra.ino', text: 'int unused = 0;\n' },
    { name: 'pins.h', text: '#pragma once\nconst int LED = 13;\n' },
    { name: 'b_blink.ino', text: 'void blink() {\n  digitalWrite(LED, HIGH)\n}\n' },
  ]);
  const want = mergeTabs(r.project.code.uno1, r.project.tabs.uno1, sketchName(r.project));
  assert.equal(r.sourceOf('uno1'), want.source, 'one merge for Run, Verify and Upload');
  assert.ok(r.sourceOf('uno1').indexOf('void blink()') < r.sourceOf('uno1').indexOf('int unused'), 'alphabetical .ino order');
  assert.equal(r.run(), false);
  const ev = r.events.at(-1);
  assert.match(ev.msg, /does not compile \(b_blink\.ino, line \d+/, ev.msg);
  // fixed: it runs
  r.setTabs('uno1', [{ name: 'pins.h', text: '#pragma once\nconst int LED = 13;\n' }, { name: 'b_blink.ino', text: 'void blink() {\n  digitalWrite(LED, HIGH);\n}\n' }]);
  assert.equal(r.run(), true);
  r.stop();
});

test('phone settings: an unset phone config is one stable empty object (no new object per read)', () => {
  const r = make();
  assert.equal(r.phoneConfig, r.phoneConfig);
  assert.deepEqual(r.phoneConfig, {});
  assert.ok(Object.isFrozen(r.phoneConfig));
  r.setPhoneConfig({ terminal: { mode: 'bt' } });
  assert.equal(r.phoneConfig, r.project.phone);
});

test('save signals: dirty, savedAt, the design-loaded counter, Save over the open design and Save as a copy', async () => {
  const api = fakeApi();
  const storage = memoryStorage();
  const r = make({ api, storage, autosaveKey: AUTOSAVE_KEY });
  let file = 0;
  r.on('file', () => file++);
  const n0 = r.loadN;
  assert.equal(r.dirty, false, 'a fresh starter has nothing unsaved');
  assert.equal(r.designId, null);
  r.addDevice('servo_sg90', {}, { x: 80, z: 0, rot: 0 });
  assert.equal(r.dirty, true);
  assert.ok(file >= 1, "'file' is emitted when the dirty flag flips");
  // undoing back to what was opened is clean again
  r.undo();
  assert.equal(r.dirty, false);
  r.redo();
  // turning a knob or changing phone settings is not a design change
  r.setPhoneConfig({ terminal: { mode: 'ble' } });
  // Save: never saved before → a new saved design, which is now the open one
  const before = file;
  const m1 = await r.save('Arm v1');
  assert.equal(m1.id, 1);
  assert.equal(r.designId, 1);
  assert.equal(r.dirty, false);
  assert.ok(r.savedAt > 0 && Date.now() - r.savedAt < 5000);
  assert.ok(file > before, "'file' after a save");
  // edit, then Save over the open design (no second copy)
  r.setCode('uno1', BLINK);
  assert.equal(r.dirty, true, 'sketch edits count');
  const m2 = await r.saveOver();
  assert.equal(m2.id, 1);
  assert.deepEqual(api.calls.updateDesign, [1]);
  assert.equal(api.store.length, 1);
  assert.equal(api.store[0].data.code.uno1, BLINK);
  assert.match(r.toasts.at(-1).msg, /Saved over “Arm v1”/);
  // Save as a copy: a second design, which becomes the open one
  const m3 = await r.save('Arm v2', { asNew: true });
  assert.equal(m3.id, 2);
  assert.equal(r.designId, 2);
  assert.equal(api.store.length, 2);
  // the autosave remembers which saved design is on the bench and that it is clean
  await sleep(10);
  r.saveNow();
  const r2 = make({ api, storage, autosaveKey: AUTOSAVE_KEY });
  assert.equal(r2.designId, 2);
  assert.equal(r2.dirty, false);
  assert.equal(r2.savedAt, r.savedAt);
  // opening, examples and new designs bump the counter and reset the signals
  r.setName('Changed');
  assert.equal(await r.open(1), true);
  assert.equal(r.designId, 1);
  assert.equal(r.dirty, false);
  assert.ok(r.loadN > n0);
  const n1 = r.loadN;
  r.newProject('nano');
  assert.equal(r.loadN, n1 + 1);
  assert.equal(r.designId, null);
  assert.equal(r.dirty, false);
  // deleting the open design: it is no longer saved anywhere, so it counts as unsaved
  assert.equal(await r.open(2), true);
  await r.deleteDesign(2);
  assert.equal(r.designId, null);
  assert.equal(r.dirty, true);
  // a design opened while another one was still saving keeps its own state
  assert.equal(await r.open(1), true);
  r.setName('Racing');
  const saving = r.saveOver();
  r.newProject('uno');
  await saving;
  assert.equal(r.designId, null, 'the newer design did not inherit the saved id');
  assert.equal(r.project.name, 'My robot');
  // without api.updateDesign, "Save" falls back to a new saved design
  const old = make({ api: { ...fakeApi(), updateDesign: undefined } });
  await old.save('One');
  await old.saveOver();
  assert.equal((await old.designs()).length, 2);
  // the open design was deleted elsewhere (another tab): "Save" saves it as a new design instead of failing
  const lost = make({ api: fakeApi() });
  await lost.save('Lost');
  lost.api.store.length = 0;
  const m4 = await lost.saveOver();
  assert.ok(m4 && m4.id != null, 'saved as a new design');
  assert.equal(lost.designId, m4.id);
  assert.equal(lost.dirty, false);
  assert.match(lost.toasts.at(-1).msg, /^Saved “Lost”/);
  // any other failure keeps the work in the browser and says so
  const down = make({ api: { ...fakeApi(), updateDesign: async () => { throw Object.assign(new Error('offline'), { status: 503 }); } } });
  await down.save('Down');
  assert.equal(await down.saveOver(), null);
  assert.match(down.toasts.at(-1).msg, /Could not save the design. It is still kept in this browser/);
  assert.equal(down.dirty, false, 'nothing changed since the first save');
});

test('simulated time catches up after a late frame, within a work budget, and robo.pace reports slowness', () => {
  const r = make();
  r.setCode('uno1', BLINK);
  assert.equal(r.run(), true);
  // a background tab: one frame a second → 250 ms of simulated time per frame, not 50 ms
  let runs = 0;
  r.on('run', () => runs++);
  const t0 = r.sim.time;
  r.frame(1);
  assert.ok(Math.abs(r.sim.time - t0 - 0.25) < 0.002, `stepped ${r.sim.time - t0}`);
  assert.ok(Math.abs(r.simDt - 0.25) < 0.002, 'the scene animates by the simulated time');
  // the first 1.5 s after Run are not judged (shaders compiling, boards booting: a pause that passes)
  r.frame(1);
  assert.equal(r.pace.slow, false, 'not judged during the first 1.5 s');
  // a stall is not called slow at once: the pace must stay below 0.8 for 3 s of real time
  r.frame(1);
  r.frame(1);
  assert.equal(r.pace.slow, false, 'only 2 s of slowness so far');
  r.frame(1);
  assert.equal(r.pace.slow, true);
  assert.equal(r.pace.factor, 0.25);
  assert.equal(r.pace.note, 'running slower than real time (×0.25)');
  assert.ok(runs >= 1, "'run' is emitted when the pace changes");
  // smooth 60 fps: back to real time (with a little hysteresis)
  for (let i = 0; i < 70; i++) r.frame(1 / 60);
  assert.equal(r.pace.slow, false);
  assert.equal(r.pace.note, null);
  // a page that was hidden (frames stopped for seconds) is not called slow
  r.frame(4);
  for (let i = 0; i < 61; i++) r.frame(1 / 60);
  assert.equal(r.pace.slow, false);
  // a slow machine: each 50 ms step costs 20 ms, so a frame stops after the 45 ms budget instead of freezing
  const step = r.sim.step.bind(r.sim);
  r.sim.step = dt => { const end = performance.now() + 20; while (performance.now() < end); step(dt); };
  const t1 = r.sim.time, w0 = performance.now();
  r.frame(0.25);
  const spent = performance.now() - w0, did = r.sim.time - t1;
  assert.ok(did < 0.249 && did >= 0.05, `stepped ${did} s`);
  assert.ok(spent < 120, `spent ${spent} ms`);
  r.sim.step = step;
  r.stop();
  assert.equal(r.pace.slow, false, 'stopping clears the note');
});

test('robots carry only what sits on their chassis; a wire to a part left on the bench warns when it pulls tight', () => {
  const r = make();
  r.moveDevice('uno1', { x: -400, z: 0, rot: 0 });
  const unoX = r.dev('uno1').pose.x;
  const car = r.addDevice('car_2wd', {}, { x: 0, z: 0, rot: 0 });
  const drv = r.addDevice('l298n', {}, { x: 20.32, z: 20.32, rot: 0 });          // on the deck
  const bb = r.addDevice('breadboard_half', {}, { x: 0, z: -30.48, rot: 0 });     // a breadboard on the deck…
  const led = r.addDevice('led', {}, { x: 1.27, z: -29.21, rot: 0 });             // …with an LED plugged in
  assert.ok(r.dev(led).mount, 'the LED is plugged into the breadboard');
  assert.ok(onChassis(r.dev(car), 20.32, 20.32));
  assert.equal(onChassis(r.dev(car), unoX, 0), false);
  const riders = ridersOf(r.project);
  assert.equal(riders.get(drv), car);
  assert.equal(riders.get(bb), car);
  assert.equal(riders.get(led), car, 'plugged into a breadboard that rides');
  assert.equal(riders.has('uno1'), false, 'wired or not, the Uno on the bench stays there');
  // dragging the car carries what is on it (and turns it with the car)
  const ledFrom = { ...r.dev(led).pose };
  r.moveDevice(car, { x: 101.6, z: 0, rot: 0 }, { merge: false });
  assert.ok(Math.abs(r.dev(led).pose.x - (ledFrom.x + 101.6)) < 1e-6);
  assert.equal(r.dev('uno1').pose.x, unoX, 'the Uno stays');
  r.rotateDevice(car, 90);
  assert.equal(r.dev(drv).pose.rot, 90);
  assert.equal(ridersOf(r.project).get(drv), car, 'still on the chassis after the turn');
  r.undo(); r.undo();
  // wires: from the deck to the car do not count, from the bench Uno they do
  r.startWire(drv, 'OUT1'); r.finishWire(car, 'ML+');
  r.startWire('uno1', 'D5'); const tether = r.finishWire(drv, 'IN1');
  const list = r.tethers().list;
  assert.deepEqual(list.map(t => t.w.id), [tether]);
  assert.ok(list[0].limit >= JUMPER_MM);
  // the list is measured once per wiring: turning a knob (a new project with the same parts and wires) keeps it
  r.setEnv('uno1', 'x', 1);
  assert.equal(r.tethers().list, list, 'not re-measured for an input change');
  r.moveDevice('uno1', { x: -300, z: 0, rot: 0 }, { merge: false });
  assert.notEqual(r.tethers().list, list, 're-measured after a part moved');
  // the car drives: a little is fine, past the wire's length it warns once, naming both parts and the fix
  const ph = r.sim.devices.get(car).phys;
  const start = r.dev(car).pose;
  ph.pose = { x: start.x - 60, z: start.z, heading: 0 };
  r.checkTethers();
  assert.equal(r.events.filter(e => /pull tight/.test(e.msg)).length, 0);
  ph.pose = { x: start.x + 600, z: start.z - 300, heading: 40 };
  r.checkTethers(); r.checkTethers();
  const warns = r.events.filter(e => /pull tight/.test(e.msg));
  assert.equal(warns.length, 1, 'once');
  assert.equal(warns[0].level, 'warn');
  assert.match(warns[0].msg, /The Robot car.* drove away from the Arduino Uno.*, which is not on the robot: the wire .*D5.* → .*IN1.* would pull tight/);
  assert.match(warns[0].fix, /Put the Arduino Uno.* on the robot's chassis/);
  assert.match(r.toasts.at(-1).msg, /pulled a wire tight/);
  // putting the robot back starts afresh
  r.resetWorld();
  assert.equal(r.tautSeen.size, 0);
});

// ---------- round 4 (S3): missions keep their work, solutions, renaming, pin names, readings, lazy lists ----------

// a mission whose check passes once an LED is on the bench; its solution is the starter plus that LED
function ledMission() {
  const starter = { ...starterProject(), name: 'Light it up' };
  const solution = { ...starterProject(), name: 'Light it up', devices: [...starterProject().devices, { id: 'led1', type: 'led', label: 'LED', props: {}, pose: { x: 80, z: 0, rot: 0 }, mount: null }] };
  return {
    id: 'light', title: 'Light it up', starter, solution,
    check(sim, project) {
      const pass = project.devices.some(d => d.type === 'led');
      return { pass, progress: pass ? 1 : 0, notes: pass ? [] : ['Add an LED.'], stars: 3 };
    },
  };
}

test('missions keep their half-built design: going back or reloading brings it back, Start over uses the starter, the free design stays separate', async () => {
  const storage = memoryStorage(), mission = ledMission();
  const r = make({ storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  r.setName('My sandbox');
  assert.equal(r.startMission('light'), true);
  assert.equal(r.project.name, 'Light it up', 'a first visit starts from the starter');
  assert.equal(r.mission.resumed, false);
  const servo = r.addDevice('servo_sg90', {}, { x: 80, z: 60, rot: 0 });
  await sleep(700);                                   // the autosave writes the mission's design under its own key
  assert.ok(storage.get('robotics:mission:light').devices.some(d => d.id === servo));
  assert.equal(storage.get(AUTOSAVE_KEY).name, 'My sandbox', 'the free design is not overwritten by the mission');
  // leave and come back: the half-built design is back, and the user is told
  r.exitMission();
  assert.equal(r.project.name, 'My sandbox');
  assert.equal(r.startMission('light'), true);
  assert.ok(r.dev(servo), 'the servo added in the mission is back');
  assert.equal(r.mission.resumed, true);
  assert.match(r.toasts.at(-1).msg, /Your build for “Light it up” is back where you left it/);
  // a reload during the mission: the free design shows first, then the mission comes back with its work
  r.saveNow();
  const r2 = make({ storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  assert.equal(r2.project.name, 'My sandbox');
  assert.equal(await r2.resuming, true);
  assert.equal(r2.mission?.def.id, 'light');
  assert.ok(r2.dev(servo));
  // Start over: the starter again, and one undo brings the build back
  assert.equal(r2.restartMission(), true);
  assert.equal(r2.dev(servo), null);
  assert.deepEqual(r2.project.devices.map(d => d.type), ['uno']);
  assert.match(r2.toasts.at(-1).msg, /Started “Light it up” again from the starter/);
  r2.undo();
  assert.ok(r2.dev(servo), 'undo brings the build back');
  // { fresh: true } ignores the kept design
  r2.startMission('light', { fresh: true });
  assert.equal(r2.dev(servo), null);
  // after leaving the mission a reload stays on the free design
  r2.exitMission();
  assert.equal(r2.project.name, 'My sandbox');
  const r3 = make({ storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  assert.equal(r3.resuming, null);
  assert.equal(r3.mission, null);
  // a design opened before the missions finished loading wins over the mission that was open
  r3.startMission('light'); r3.saveNow();
  const r4 = make({ storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  r4.newProject('nano');
  assert.equal(await r4.resuming, false);
  assert.equal(r4.mission, null);
  assert.deepEqual(r4.project.devices.map(d => d.type), ['nano']);
  // an unknown mission id in storage is forgotten
  storage.set(AUTOSAVE_KEY + ':meta', { mission: 'gone' });
  const r5 = make({ storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  assert.equal(await r5.resuming, false);
  assert.equal(storage.get(AUTOSAVE_KEY + ':meta').mission, null);
});

test('a mission solution that was loaded earns no stars until the user starts over (or undoes back to their own build)', async () => {
  const api = fakeApi(), storage = memoryStorage(), mission = ledMission();
  const r = make({ api, storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  r.startMission('light');
  r.addDevice('servo_sg90', {}, { x: 80, z: 60, rot: 0 });      // the user's own attempt so far
  assert.equal(r.loadProject(mission.solution), true);          // MissionCard's "Load the solution"
  assert.equal(r.mission.usedSolution, true);
  let st = r.evaluateMission();
  assert.equal(st.pass, true, 'the solution works…');
  assert.equal(st.stars, 0, '…but earns nothing');
  assert.equal(st.usedSolution, true);
  assert.ok(st.notes.some(n => /earns no stars/.test(n)));
  assert.deepEqual(api.calls.setStars, []);
  // editing the solution does not make it the user's own
  r.addDevice('button', {}, { x: -80, z: 60, rot: 0 });
  assert.equal(r.evaluateMission().stars, 0);
  r.undo();
  // one more undo is the user's own build again: no longer marked
  r.undo();
  assert.equal(r.mission.usedSolution, false);
  assert.equal(r.project.devices.some(d => d.type === 'led'), false);
  r.redo();
  assert.equal(r.mission.usedSolution, true, 'redo puts the solution (and its mark) back');
  // the mark survives a reload
  r.saveNow();
  const r2 = make({ api, storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  assert.equal(await r2.resuming, true);
  assert.equal(r2.mission.usedSolution, true);
  assert.equal(r2.evaluateMission().stars, 0);
  // Start over, build it: stars
  r2.restartMission();
  assert.equal(r2.mission.usedSolution, false);
  r2.addDevice('led', {}, { x: 80, z: 0, rot: 0 });
  st = r2.evaluateMission();
  assert.equal(st.stars, 3);
  assert.equal(st.usedSolution, undefined);
  assert.deepEqual(api.calls.setStars, [['light', 3]]);
});

test('renameDesign: renames on the server, keeps the open design clean, and says what went wrong', async () => {
  const api = fakeApi();
  const r = make({ api });
  await r.save('Arm v1');
  assert.equal(r.dirty, false);
  let file = 0;
  r.on('file', () => file++);
  assert.equal(await r.renameDesign(1, '  Arm   v2 '), true);
  assert.equal(api.store[0].name, 'Arm v2');
  assert.equal(r.project.name, 'Arm v2', 'the open design takes the new name');
  assert.equal(r.dirty, false, 'a rename is not an unsaved change');
  assert.ok(file >= 1);
  assert.equal(r.toasts.at(-1).msg, 'Renamed to “Arm v2”.');
  assert.ok(r.designList.some(d => d.name === 'Arm v2'));
  // another design: the open one keeps its name; unsaved changes stay unsaved
  await r.save('Other', { asNew: true });
  r.setCode('uno1', BLINK);
  assert.equal(r.dirty, true);
  assert.equal(await r.renameDesign(1, 'Old arm'), true);
  assert.equal(r.project.name, 'Other');
  assert.equal(api.store[0].name, 'Old arm');
  assert.equal(await r.renameDesign(2, 'Other v2'), true);
  assert.equal(r.dirty, true, 'still unsaved');
  // deleted elsewhere, no server, a blank name
  assert.equal(await r.renameDesign(99, 'x'), false);
  assert.match(r.toasts.at(-1).msg, /no longer saved/);
  const old = make({ api: { ...fakeApi(), updateDesign: undefined } });
  assert.equal(await old.renameDesign(1, 'x'), false);
  assert.match(old.toasts.at(-1).msg, /needs the lab’s server/);
  assert.equal(await r.renameDesign(1, '   '), false);
});

test('pin names: one clear "Part · pin" per pin, kit pins without their sub-part, numbered pins say "pin"', () => {
  const r = make();
  const arm = r.addDevice('arm_4dof', {}, { x: 200, z: 0, rot: 0 });
  r.addDevice('pot', {}, { x: 0, z: 80, rot: 0 });
  const p2 = r.addDevice('pot', {}, { x: 40, z: 80, rot: 0 });
  r.startWire('uno1', 'D9'); r.finishWire(arm, 'GRIP_SIG');
  r.startWire('uno1', '5V'); r.finishWire(p2, '2');
  r.startWire('uno1', 'GND1'); r.finishWire(p2, '1');
  const d9 = r.pinInfo('uno1', 'D9');
  assert.deepEqual(d9.net.map(q => q.ref), ['Robotic arm, 4 axes · GRIP signal'], 'the kit once, not also its servo inside');
  const v5 = r.pinInfo('uno1', '5V');
  assert.equal(v5.ref, 'Arduino Uno R3 · 5V', 'a pin named "5V" is not "pin 5V"');
  assert.deepEqual(v5.net.map(q => q.ref), ['Potentiometer 2 · pin 3 (end)']);
  assert.equal(r.pinInfo(p2, '1').ref, 'Potentiometer 2 · pin 1 (end)');
  assert.match(r.exportIno('uno1').text, /\/\/ {3}5V\s+→ Potentiometer 2 · pin 3 \(end\)/);
});

test("the controller's pinName / pinRef are the lab's shared helpers (shared/names.js), so every panel names pins alike", async () => {
  const C = await import('../src/robotics/app/controller.js');
  const N = await import('../src/robotics/shared/names.js');
  assert.equal(C.pinName, N.pinName);
  assert.equal(C.pinRef, N.pinRef);
  assert.equal(C.pinRef('Potentiometer 2', '3 (end)'), 'Potentiometer 2 · pin 3 (end)');
  assert.equal(C.pinName('5V'), '5V');
});

test('changing a part while stopped updates its readings at once (no Run needed)', () => {
  const r = make();
  const res = r.addDevice('resistor', { R: 220 }, { x: 60, z: 0, rot: 0 });
  r.startWire('uno1', '5V'); r.finishWire(res, '1');
  r.startWire('uno1', 'GND1'); r.finishWire(res, '2');
  const info = () => { const d = r.sim.devices.get(res); return r.sim.modelOf(d).info(d).map(x => x.join(' ')).join('; '); };
  r.setProp(res, 'R', 2200);
  assert.match(info(), /2\.2 kΩ/, 'a design that never ran');
  r.setCode('uno1', 'void setup(){}\nvoid loop(){}\n');
  r.run(); for (let i = 0; i < 10; i++) r.frame(0.05); r.stop();
  r.setProp(res, 'R', 1000);
  assert.match(info(), /1 kΩ/);
  assert.match(info(), /\b5(\.0+)? mA/, 'the current is solved again for the new value (5 V / 1 kΩ)');
});

test('examples and missions load on first use; the lists are plain arrays once loaded', async () => {
  const r = make({ examples: null, missions: null });
  assert.equal(r.examplesLoaded, false);
  let ui = 0;
  r.on('ui', () => ui++);
  assert.deepEqual(r.examples, [], 'reading the list starts loading it');
  const list = await r.loadExamples();
  assert.ok(list.length > 0);
  assert.equal(r.examples, list);
  assert.equal(r.examplesLoaded, true);
  assert.ok(ui >= 1, "'ui' when the list arrives");
  assert.equal(r.loadExample(list[0].id), true, 'sync once loaded');
  // not loaded yet: loadExample and startMission give a Promise
  const r2 = make({ examples: null, missions: null });
  const p = r2.loadExample(list[0].id);
  assert.equal(typeof p?.then, 'function');
  assert.equal(await p, true);
  const ms = await r2.loadMissions();
  assert.ok(ms.length > 0);
  const r3 = make({ missions: null });
  const sp = r3.startMission(ms[0].id);
  assert.equal(typeof sp?.then, 'function');
  assert.equal(await sp, true);
  assert.equal(r3.mission.def.id, ms[0].id);
});

test('Run in the arena follows the driving robot, unless the user turned following off', () => {
  const r = make();
  const car = r.addDevice('car_2wd', {}, { x: 0, z: 150, rot: 0 });
  assert.equal(r.view.mode, 'arena');
  r.setCode('uno1', 'void setup(){}\nvoid loop(){}\n');
  const n = r.view.cam.n;
  r.run();
  assert.equal(r.view.follow, car);
  assert.equal(r.view.cam.kind, 'follow', 'the camera comes close to the robot');
  assert.ok(r.view.cam.n > n);
  r.stop();
  // the user turns following off: the next Run leaves the camera alone
  r.follow(null);
  r.run();
  assert.equal(r.view.follow, null);
  r.stop();
  // …and can turn it on again
  r.follow(car);
  assert.equal(r.view.follow, car);
  r.stop();
});

test('a kit dropped where there is no room goes to the nearest free place (freeSpot)', () => {
  const uno = [-34.3, 34.3, -26.7, 26.7];
  const armBase = [-60, 60, -60, 60];          // a 4-axis arm's base (its reach over the bench does not count)
  // aimed at the Uno: the nearest free place is just in front of or behind it (18 grid steps of 5.08 mm)
  const near = freeSpot(armBase, 0, 0, [uno]);
  assert.equal(near.x, 0);
  assert.ok(Math.abs(Math.abs(near.z) - 18 * 5.08) < 1e-9, JSON.stringify(near));
  // a little off-centre towards the front: the front it is
  assert.ok(freeSpot(armBase, 0, 10, [uno]).z > 0);
  // already free: stays where it was aimed
  assert.deepEqual(freeSpot(armBase, 300, 0, [uno]), { x: 300, z: 0 });
  // kept inside the floor: with the front and the sides closed off by the walls it goes behind the Uno
  const spot = freeSpot(armBase, 0, 10, [uno], { bounds: { x0: -100, x1: 100, z0: -400, z1: 120 } });
  assert.ok(spot && spot.z < 0 && Math.abs(spot.x) < 1e-9, JSON.stringify(spot));
  // nowhere to go → null (the scene then says there is no room)
  assert.equal(freeSpot(armBase, 0, 0, [[-1000, 1000, -1000, 1000]], { max: 200 }), null);
});

test("parts riding a balance bot lean with its body: leanPoint matches the body's own transform", () => {
  const view = createModuleView({ id: 'bb', type: 'balance_bot', props: {}, state: {}, phys: {}, env: {}, status: {} }, { quality: 'low', device: () => null });
  const body = view.body;
  assert.ok(body, 'the balance bot view exposes its body');
  const kit = { x: 120, z: -40, rot: 35 };
  view.root.position.set(kit.x, 0, kit.z); view.root.rotation.set(0, kit.rot * Math.PI / 180, 0);
  const local = new THREE.Vector3(12, 95, -7);                 // a point on the body (say, a sensor on the top deck)
  for (const lean of [-0.5, 0.2, 1.1]) {
    body.rotation.x = 0; view.root.updateMatrixWorld(true);
    const upright = local.clone().applyMatrix4(body.matrixWorld);
    body.rotation.x = lean; view.root.updateMatrixWorld(true);
    const tilted = local.clone().applyMatrix4(body.matrixWorld);
    const got = leanPoint(kit, body.position.y, lean, upright.toArray());
    assert.ok(Math.hypot(got[0] - tilted.x, got[1] - tilted.y, got[2] - tilted.z) < 1e-6, `lean ${lean}: ${got} vs ${tilted.toArray()}`);
  }
  view.dispose();
});

test('the build a loaded solution replaced is kept with the mission: restoreMyBuild brings it back after leaving or a reload', async () => {
  const storage = memoryStorage(), mission = ledMission();
  const r = make({ storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  r.startMission('light');
  assert.equal(r.canRestoreMyBuild, false);
  // the untouched starter is nothing of the user's to bring back
  r.loadProject(mission.solution);
  assert.equal(r.mission.usedSolution, true);
  assert.equal(r.canRestoreMyBuild, false);
  assert.equal(r.restoreMyBuild(), false);
  r.restartMission();
  const servo = r.addDevice('servo_sg90', {}, { x: 80, z: 60, rot: 0 });   // the user's own attempt
  r.loadProject(mission.solution);
  assert.equal(r.canRestoreMyBuild, true);
  assert.ok(storage.get('robotics:mission:light:mine').devices.some(d => d.id === servo), 'kept in the mission autosave');
  // leaving the mission clears the undo history, but the build can still come back
  r.exitMission();
  r.startMission('light');
  assert.equal(r.mission.usedSolution, true);
  assert.equal(r.canUndo, false);
  assert.equal(r.canRestoreMyBuild, true);
  // …and after a reload
  r.saveNow();
  const r2 = make({ storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  assert.equal(await r2.resuming, true);
  assert.equal(r2.canRestoreMyBuild, true);
  let emits = 0;
  r2.on('mission', () => emits++);
  assert.equal(r2.restoreMyBuild(), true);
  assert.ok(r2.dev(servo), 'the own build is back');
  assert.equal(r2.dev('led1'), null, 'the solution is gone');
  assert.equal(r2.mission.usedSolution, false, 'it can earn stars again');
  assert.equal(r2.canRestoreMyBuild, false);
  assert.ok(emits >= 1, "'mission' is emitted");
  assert.match(r2.toasts.at(-1).msg, /Your own build for “Light it up” is back\. Undo puts the solution back\./);
  // one undo puts the solution back (still marked), redo the own build again
  r2.undo();
  assert.ok(r2.dev('led1'));
  assert.equal(r2.mission.usedSolution, true);
  assert.equal(r2.canRestoreMyBuild, true);
  r2.redo();
  assert.ok(r2.dev(servo));
  assert.equal(r2.mission.usedSolution, false);
  // the restored build is the mission's design now: the next reload has it, unmarked
  r2.saveNow();
  const r3 = make({ storage, autosaveKey: AUTOSAVE_KEY, missions: [mission] });
  assert.equal(await r3.resuming, true);
  assert.ok(r3.dev(servo));
  assert.equal(r3.mission.usedSolution, false);
  r3.exitMission();
  assert.equal(r3.restoreMyBuild(), false, 'outside a mission there is nothing to bring back');
});

test('Run checks the mission at once, so what it samples is watched from t = 0', () => {
  const times = [];
  const mission = { id: 'm', title: 'Watch', starter: { ...starterProject(), name: 'Watch' }, check(sim) { times.push(sim.time); return { pass: false, progress: 0, notes: [] }; } };
  const r = make({ missions: [mission] });
  r.startMission('m');
  r.setCode('uno1', BLINK);
  times.length = 0;
  assert.equal(r.run(), true);
  assert.deepEqual(times, [0], 'checked once, before the first step');
  r.frame(0.05);
  assert.equal(times.length, 1, 'then about once a second as before');
  r.stop();
});

test('the "slower than real time" note: only after 3 s below 0.8, gone after 1 s at 0.9 or better', () => {
  const r = make();
  r.setCode('uno1', BLINK);
  r.run();
  r.paceGrace = 0;
  // real seconds at a pace f, in 0.1 s frames
  const feed = (secs, f) => { for (let i = 0; i < Math.round(secs * 10); i++) r.trackPace(0.1, 0.1 * f); };
  // a panel opening: 2.5 s at half speed, then real time again → no note
  feed(2.5, 0.5);
  assert.equal(r.pace.slow, false);
  feed(2, 1);
  assert.equal(r.pace.slow, false);
  // a long stretch below 0.8 → the note, with the pace of the last second
  feed(2.9, 0.6);
  assert.equal(r.pace.slow, false, 'not before 3 s');
  feed(0.2, 0.6);
  assert.equal(r.pace.slow, true);
  assert.equal(r.pace.factor, 0.6);
  // 0.85 does not clear it (hysteresis); 0.95 for a second does
  feed(3, 0.85);
  assert.equal(r.pace.slow, true);
  assert.equal(r.pace.factor, 0.85);
  feed(0.6, 0.95);
  assert.equal(r.pace.slow, true);
  feed(0.5, 0.95);
  assert.equal(r.pace.slow, false);
  r.stop();
});

test('power and damage alerts: one per cause with a count, and the same numbers as the Events list', async () => {
  const r = make();
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push(r.addDevice('servo_mg996r', {}, { x: 120, z: -90 + i * 60, rot: 0 }));
  ids.forEach((id, i) => {
    r.startWire(id, 'VCC'); r.finishWire('uno1', '5V');
    r.startWire(id, 'GND'); r.finishWire('uno1', 'GND2');
    r.startWire(id, 'SIG'); r.finishWire('uno1', ['D3', 'D5', 'D6', 'D9'][i]);
  });
  r.setCode('uno1', `#include <Servo.h>
Servo s[4]; int p[4] = {3, 5, 6, 9};
void setup() { for (int i = 0; i < 4; i++) s[i].attach(p[i]); }
void loop() { for (int i = 0; i < 4; i++) s[i].write(0); delay(600); for (int i = 0; i < 4; i++) s[i].write(180); delay(600); }
`);
  let emits = 0;
  r.on('alerts', () => emits++);
  assert.equal(r.run(), true);
  for (let i = 0; i < 60; i++) r.frame(0.05);
  await sleep(0);
  const power = r.events.filter(e => e.level === 'warn' && /sagged|brownout/.test(e.msg));
  assert.ok(power.length >= 4, `${power.length} power events`);
  // four servos (and the Uno's own brownout) on one 5V pin: one alert, not a stack of them
  assert.equal(r.alerts.length, 1);
  const a = r.alerts[0];
  assert.equal(a.tone, 'warn');
  assert.equal(a.title, 'Power problem on Arduino Uno R3 · 5V');
  // every report counts, repeats of one Events entry included (that entry's ×N), so the badge follows the Events list
  const reports = r.events.filter(e => (e.level === 'warn' || e.level === 'error') && /brown-?out|sagged|dipped|\bfuse\b[^.:]*\b(tripped|blew|blown)\b|polyfuse|thermal shutdown|cut the power/i.test(e.msg))
    .reduce((n, e) => n + (e.count || 1), 0);
  assert.ok(reports > power.length, `${reports} reports: entries were reported again`);
  assert.equal(a.count, reports, 'every report is counted');
  assert.ok(emits >= 1, "'alerts' is emitted");
  // its text is an entry of the Events list, with that entry's latest numbers
  const ev = r.events.find(e => e.msg === a.text);
  assert.ok(ev, 'the alert shows an Events entry');
  assert.equal(a.fix, ev.fix || '');
  for (let i = 0; i < 60; i++) r.frame(0.05);
  // (if the Uno's USB fuse trips meanwhile, that error joins the same alert, which then shows it: see the next test)
  const shown = r.alerts[0], fuse = r.events.find(e => e.level === 'error' && /fuse/.test(e.msg));
  assert.equal(shown.ev, fuse || ev, fuse ? 'the tripped fuse is what the alert shows now' : 'the same Events entry');
  assert.ok(r.events.includes(shown.ev));
  assert.equal(shown.text, shown.ev.msg, 'still the same numbers after that entry was reported again');
  // closing it keeps more of the same quiet for a moment
  r.dismissAlert(r.alerts[0].id);
  assert.equal(r.alerts.length, 0);
  r.stop();
  // damage: several reports for one part share an alert, another part gets its own
  r.loadProject(starterProject());
  assert.equal(r.alerts.length, 0, 'a newly opened design starts without alerts');
  r.addDevice('led', {}, { x: 80, z: 0, rot: 0 });
  r.addDevice('led', {}, { x: 80, z: 40, rot: 0 });
  const uno = r.sim.devices.get('uno1');
  r.sim.damage(uno, 'Pin D5 burnt out: 120 mA is far over its 40 mA limit.', { pin: 'D5', fix: 'Add a 220 Ω resistor.' });
  r.sim.damage(uno, 'Pin D6 burnt out: 95 mA is far over its 40 mA limit.', { pin: 'D6', fix: 'Add a 220 Ω resistor.' });
  r.sim.damage(r.sim.devices.get('led1'), 'The LED burnt out: 87 mA through it.', { fix: 'Add a resistor.' });
  assert.equal(r.alerts.length, 2);
  const [u, l] = r.alerts;
  assert.equal(u.tone, 'bad');
  assert.equal(u.title, 'Arduino Uno R3 damaged');
  assert.equal(u.count, 2);
  assert.equal(u.text, 'Pin D5 burnt out: 120 mA is far over its 40 mA limit.');
  assert.equal(u.dev, 'uno1');
  assert.equal(l.title, 'LED damaged');
  assert.equal(l.count, 1);
  assert.ok(r.events.some(e => e.msg === l.text && e.level === 'error'));
  r.clearAlerts();
});

test('a power alert stays while the same trouble is reported again, and shows again if it timed out meanwhile', () => {
  const r = make();
  const uno = r.sim.devices.get('uno1');
  const msg = v => `The Arduino Uno R3's 5V rail sagged to ${v} V: it may reset (brownout).`;
  const e = r.sim.event('warn', uno, msg('4.1'), { fix: 'Power the servos from their own supply.' });
  assert.equal(r.alerts.length, 1);
  const id = r.alerts[0].id;
  r.sim.event('warn', uno, msg('3.9'), { fix: 'Power the servos from their own supply.' });
  assert.equal(r.alerts[0].count, 2, 'the repeat is counted');
  assert.equal(r.alerts[0].text, msg('3.9'), 'with its new numbers');
  assert.ok(r.alertTimers.has(id), 'and the alert is kept up');
  // it timed out (no report for a while), then the same entry is reported again: the alert is back
  r.clearAlertTimer(id); r.dropAlert(id);
  assert.equal(r.alerts.length, 0);
  const again = r.sim.event('warn', uno, msg('3.7'));
  assert.equal(again, e, 'the same Events entry');
  assert.equal(r.alerts.length, 1, 'shown again');
  assert.equal(r.alerts[0].text, msg('3.7'));
  // closed by the user: more of the same stay quiet for a moment
  r.dismissAlert(r.alerts[0].id);
  r.sim.event('warn', uno, msg('3.6'));
  assert.equal(r.alerts.length, 0, 'quiet after Dismiss');
  r.clearAlerts();
});

test('power errors are alerts too: a tripped USB fuse is a "bad" power alert, also when it joins a warning about that supply', async () => {
  // the real thing: the 4-axis arm's servos moved to the Uno's 5V pin, the Uno on USB only
  const arm = (await import('../src/robotics/app/examples/arm4.js')).default;
  const r = make();
  r.loadProject(JSON.parse(JSON.stringify(arm.project)));
  r.edit(p => { for (const w of p.wires) { const [A, B] = w.a.dev === 'arm' ? [w.a, w.b] : [w.b, w.a]; if (A.dev === 'arm' && /VCC$/.test(A.pin)) { B.dev = 'uno'; B.pin = '5V'; } } });
  assert.equal(r.run(), true);
  for (let i = 0; i < 60; i++) r.frame(0.05);
  await sleep(0);
  const fuse = r.events.find(e => e.level === 'error' && /USB fuse on the .* tripped/.test(e.msg));
  assert.ok(fuse, 'the USB fuse trips');
  const a = r.alerts.find(x => x.ev === fuse);
  assert.ok(a, `the fuse is an alert (${JSON.stringify(r.alerts.map(x => x.title))})`);
  assert.equal(a.tone, 'bad');
  assert.match(a.cause, /^power\|/);
  assert.equal(a.title, `Power problem on ${r.project.devices.find(d => d.id === 'uno').label} · 5V`);
  assert.equal(a.text, fuse.msg);
  assert.equal(a.fix, fuse.fix);
  r.stop();

  // the same supply warned first: the error joins that alert (one alert, counted), which turns bad and shows the error
  r.loadProject(starterProject());
  const uno = r.sim.devices.get('uno1');
  r.sim.event('warn', uno, 'The Arduino Uno R3 reset itself (brownout): its 5 V supply dipped to 3.9 V, below the 4.3 V the ATmega328P needs.', { fix: 'Give the servos their own supply.' });
  assert.equal(r.alerts.length, 1);
  assert.equal(r.alerts[0].tone, 'warn');
  const err = r.sim.event('error', uno, 'The USB fuse on the Arduino Uno tripped: the board drew 1.07 A from USB for too long (500 mA is the limit). USB power stays off until you press Reset.', { fix: 'Power servos from their own supply.' });
  assert.equal(r.alerts.length, 1);
  const b = r.alerts[0];
  assert.equal(b.count, 2);
  assert.equal(b.tone, 'bad');
  assert.equal(b.ev, err);
  assert.equal(b.text, err.msg);
  assert.equal(b.fix, 'Power servos from their own supply.');
  // more brownouts of that supply are counted but do not replace the fuse message
  r.sim.event('warn', uno, 'The Arduino Uno R3 reset itself (brownout): its 5 V supply dipped to 3.1 V, below the 4.3 V the ATmega328P needs.');
  assert.equal(r.alerts[0].text, err.msg);
  // a closed warning keeps more warnings of that supply quiet, not an error
  r.loadProject(starterProject());
  const u2 = r.sim.devices.get('uno1');
  r.sim.event('warn', u2, 'The Arduino Uno R3 reset itself (brownout): its 5 V supply dipped to 3.9 V, below the 4.3 V the ATmega328P needs.');
  r.dismissAlert(r.alerts[0].id);
  r.sim.event('warn', u2, 'The servo supply sagged to 3.2 V.', {});
  assert.equal(r.alerts.length, 0, 'muted');
  r.sim.event('error', u2, "Your computer's USB port cut the power to the Arduino Uno: the board drew 900 mA from USB for too long (500 mA is the limit). USB power stays off until you press Reset.");
  assert.equal(r.alerts.length, 1);
  assert.equal(r.alerts[0].tone, 'bad');
  // other errors are not power alerts (damage comes with its own signal)
  r.loadProject(starterProject());
  r.sim.event('error', r.sim.devices.get('uno1'), 'The program stopped: division by zero.');
  assert.equal(r.alerts.length, 0);
  r.clearAlerts();
});

test('a shove (push) goes to the simulation once and is never saved with the design', () => {
  const r = make();
  const car = r.addDevice('car_2wd', {}, { x: 0, z: 0, rot: 0 });
  const env0 = r.project.env;
  r.setEnv(car, 'push', { mmps: 300, degps: 0 });
  assert.deepEqual(r.sim.devices.get(car).env.push, { mmps: 300, degps: 0 }, 'the simulation gets it');
  assert.equal(r.project.env, env0, 'the design is not touched');
  assert.equal(r.project.env[car]?.push, undefined);
  // a design saved by an older version that kept one does not shove the robot on every load
  r.loadProject({ ...JSON.parse(JSON.stringify(r.project)), env: { [car]: { push: { mmps: 300, degps: 0 }, other: 1 } } });
  assert.deepEqual(r.project.env[car], { other: 1 });
  assert.equal(r.sim.devices.get(car).env.push, undefined);
  assert.equal(normalizeProject({ devices: [{ id: 'c', type: 'car_2wd' }], env: { c: { push: 5 } } }).project.env.c.push, undefined);
  // ordinary inputs are still saved
  const pot = r.addDevice('pot', {}, { x: 300, z: 300, rot: 0 });
  r.setEnv(pot, 'pos', 0.7);
  assert.equal(r.project.env[pot].pos, 0.7);
});

test('serialWrite passes text as text and bytes (a Uint8Array) unchanged to the serial monitor', () => {
  const r = make();
  const got = [];
  r.sim.serial = id => (id === 'uno1' ? { write: x => { got.push(x); return true; } } : null);
  const bytes = new Uint8Array([0xff, 0x00, 0x41]);
  assert.equal(r.serialWrite('uno1', bytes), true);
  assert.equal(got[0], bytes, 'the same array, not text');
  assert.equal(r.serialWrite('uno1', 'hi\n'), true);
  assert.equal(got[1], 'hi\n');
  r.serialWrite('uno1', 42);
  assert.equal(got[2], '42');
  assert.equal(r.serialWrite('nope', 'x'), false);
});

test("the phone keeps what it remembers (known Wi-Fi networks, paired devices) when another design is opened", () => {
  const r = make();
  const mine = {
    known: { LabNet: 'secret-1', 'RC-Car AP': '12345678' }, lastWifi: 'LabNet',
    paired: { '98:D3:31:F5:2A:10': { name: 'RC-Car', pin: '1234', dev: 'bt', label: 'HC-05' } },
  };
  r.setPhoneConfig({ settings: mine, terminal: { mode: 'ble' } });
  // a new design: the phone's memory comes along (the other apps' settings belong to the design they were made in)
  r.newProject('esp32');
  assert.deepEqual(r.project.phone.settings, { ...mine, paired: { '98:D3:31:F5:2A:10': { ...mine.paired['98:D3:31:F5:2A:10'] } } });
  assert.equal(r.project.phone.terminal, undefined);
  assert.equal(r.dirty, false, 'a freshly opened design has no unsaved changes');
  const mem = r.sim.net?.phone?.memory?.();
  if (mem) assert.equal(mem.known.LabNet, 'secret-1', 'the simulated phone knows it too');
  // a design that saved memory of its own: both are kept, the phone's own entries win
  const other = starterProject();
  other.phone = { settings: { known: { LabNet: 'old-password', Workshop: 'pw-2' }, lastWifi: 'Workshop', paired: { '00:11:22:33:44:55': { name: 'ESP32-BT', pin: null, dev: 'esp', label: '' } } }, terminal: { mode: 'tcp' } };
  r.loadProject(other);
  const s2 = r.project.phone.settings;
  assert.deepEqual(s2.known, { LabNet: 'secret-1', 'RC-Car AP': '12345678', Workshop: 'pw-2' });
  assert.equal(s2.lastWifi, 'LabNet');
  assert.deepEqual(Object.keys(s2.paired).sort(), ['00:11:22:33:44:55', '98:D3:31:F5:2A:10']);
  assert.equal(r.project.phone.terminal.mode, 'tcp', "the design's own app settings stay");
  // a phone that remembers nothing leaves a design's own memory as it is; bad entries are dropped
  const r2 = make();
  const third = starterProject();
  third.phone = { settings: { known: { Home: 'pw' }, lastWifi: 'Home', paired: {} } };
  r2.loadProject(third);
  assert.deepEqual(r2.project.phone.settings, third.phone.settings);
  r2.setPhoneConfig({ settings: { known: { Home: 'pw', ['x'.repeat(40)]: 'too long a name' }, lastWifi: 'Nowhere', paired: { 'not-an-address': { name: 'x' } } } });
  r2.newProject();
  assert.deepEqual(r2.project.phone.settings, { known: { Home: 'pw' }, lastWifi: null, paired: {} });
});

test('a list that fails to load: one toast, robo.loadFailed, and reading it again waits before trying again', async () => {
  let tries = 0, fail = true;
  const list = [{ id: 'x', title: 'X', project: starterProject() }];
  const r = make({ examples: null, loaders: { examples: () => { tries++; return fail ? Promise.reject(new Error('offline')) : Promise.resolve(list); } } });
  const errors = () => r.toasts.filter(t => t.kind === 'error').length;
  assert.deepEqual(r.examples, []);
  await sleep(0);
  assert.equal(tries, 1);
  assert.equal(r.loadFailed.examples, true);
  assert.equal(errors(), 1);
  // a panel that re-renders reads the list again and again: no new try, no new toast
  for (let i = 0; i < 50; i++) assert.deepEqual(r.examples, []);
  await sleep(0);
  assert.equal(tries, 1);
  const wait1 = r.loadRetry.examples.at - performance.now();
  assert.ok(wait1 > 1500 && wait1 <= 2000, `first wait ${wait1} ms`);
  // an explicit try ("Try again", opening an example) goes at once; still failing → still one toast, a longer wait
  assert.equal(await r.loadExample('x'), false);
  assert.equal(tries, 2);
  assert.equal(errors(), 1);
  assert.ok(r.loadRetry.examples.at - performance.now() > 4000, 'the wait grows');
  // once the wait is over a read tries again, and this time it loads
  r.loadRetry.examples.at = 0;
  fail = false;
  r.examples;
  await sleep(0);
  assert.equal(tries, 3);
  assert.equal(r.examplesLoaded, true);
  assert.equal(r.loadFailed.examples, false);
  assert.equal(r.examples, list);
});

// ---------------- scene geometry without a GPU (RoboScene's methods on a stand-in scene) ----------------
// The real models are built (three.js works in Node); only the methods under test run, with the fields they read.
const { RoboScene } = await import('../src/robotics/app/scene/RoboScene.js');
const { OrbitCam } = await import('../src/robotics/app/scene/camera.js');
function sceneStub({ devices, arena = true, live = {} }) {
  const sc = Object.create(RoboScene.prototype);
  const world = { kind: arena ? 'arena' : 'bench', obstacles: [], objects: [] };
  sc.robo = { project: { devices, world }, view: { mode: arena ? 'arena' : 'bench', follow: null }, sim: null };
  sc.env = { kind: arena ? 'arena' : 'bench', bounds: { x0: -1200, x1: 1200, z0: -1200, z1: 1200 } };
  sc.views = new Map(); sc.riders = new Map(); sc.drag = null; sc.tmpV = new THREE.Vector3();
  sc.rt = id => (live[id] ? { phys: { pose: live[id] } } : null);
  for (const d of devices) {
    const view = createModuleView({ id: d.id, type: d.type, props: d.props || {}, state: {}, phys: {}, env: {}, status: {} }, { quality: 'high' });
    view.root.updateMatrixWorld(true);
    const local = new THREE.Box3().setFromObject(view.root);
    const v = { id: d.id, type: d.type, key: d.type, view, pd: d, local, world: local.clone(), baseY: 0, pose: { x: 0, y: 0, z: 0, rot: 0 } };
    sc.views.set(d.id, v);
    const P = sc.poseOf(v);
    v.world.translate(new THREE.Vector3(P.x, P.y, P.z));
  }
  return sc;
}
// a camera looking down at (x, y, z) from `from`: the pointer is in the middle of the canvas
function aim(sc, from, at) {
  sc.w = 800; sc.h = 600;
  sc.cam = new THREE.PerspectiveCamera(40, 800 / 600, 1, 20000);
  sc.cam.position.set(...from); sc.cam.lookAt(...at); sc.cam.updateMatrixWorld(true);
  sc.ray = new THREE.Raycaster();
  return [400, 300];
}

test('scene: a part aimed anywhere over a robot\'s chassis lands on its deck, even from the arena\'s zoom', () => {
  const car = { id: 'car1', type: 'car_2wd', props: {}, pose: { x: 300, z: 200, rot: 30 } };
  const sc = sceneStub({ devices: [car] });
  const v = sc.views.get('car1'), top = sc.deckTop(v);
  assert.ok(top > 30 && top < 65, `deck at ${top} mm`);
  // straight down over the middle, and at a low angle from far away over a wheel and over the front (where the pointer
  // first meets a wheel, the sonar or the side of the chassis, not the deck)
  const [w, d] = MODULE.car_2wd.size;
  for (const [lx, lz, from] of [[0, 0, [300, 3000, 200]], [w / 2 - 8, d / 2 - 8, [-1500, 1400, 2200]], [w / 2 - 4, 0, [2600, 900, 400]], [-w / 2 + 10, -d / 2 + 6, [-900, 700, -1600]]]) {
    const [wx, wz] = [300 + lx * Math.cos(Math.PI / 6) + lz * Math.sin(Math.PI / 6), 200 - lx * Math.sin(Math.PI / 6) + lz * Math.cos(Math.PI / 6)];
    const [px, py] = aim(sc, from, [wx, top, wz]);
    const s = sc.surfaceAt(px, py, 'hcsr04');
    assert.equal(s?.on, 'car1', `aimed at ${lx},${lz} from ${from}: lands on the deck`);
    assert.ok(Math.abs(s.y - top) < 1e-6 && Math.hypot(s.p.x - wx, s.p.z - wz) < 1, `at the point aimed at (${s.p.x}, ${s.p.z})`);
  }
  // beside the robot: the floor
  const [px, py] = aim(sc, [300, 2000, 600], [300, 0, 330]);
  const s = sc.surfaceAt(px, py, 'hcsr04');
  assert.equal(s.on, null);
  assert.equal(s.y, 0);
  // a robot kit is never put on a robot's deck
  const [qx, qy] = aim(sc, [300, 3000, 200], [300, top, 200]);
  assert.equal(sc.surfaceAt(qx, qy, 'car_4wd').on, null);
  // a rider on the deck sits on it, also over a hole in the plate
  sc.riders.set('s1', 'car1');
  assert.ok(sc.deckOf({ pd: { pose: { x: 300, z: 200 } } }, v) >= top);
});

test('scene: dropped on a robot that stands elsewhere (after a run), a part is kept where it was aimed on its deck', () => {
  const car = { id: 'car1', type: 'car_2wd', props: {}, pose: { x: 300, z: 200, rot: 0 } };
  const live = { car1: { x: 700, z: -350, heading: 90 } };
  const sc = sceneStub({ devices: [car], live });
  const top = sc.deckTop(sc.views.get('car1'));
  // 20 mm ahead of the robot's centre where it stands now (heading 90°: local +x points along world −z)
  const [px, py] = aim(sc, [700, 2500, -350], [700, top, -370]);
  const s = sc.surfaceAt(px, py, 'hcsr04');
  assert.equal(s.on, 'car1');
  const pose = sc.designPose({ x: s.p.x, z: s.p.z, rot: 0 }, s.on);
  // the same spot on the chassis in the design (20 mm along the robot's +x from its design centre), turned with it
  assert.ok(Math.abs(pose.x - 320) < 0.5 && Math.abs(pose.z - 200) < 0.5, JSON.stringify(pose));
  assert.equal(pose.rot, 270);
  assert.ok(onChassis(car, pose.x, pose.z));
  const project = { devices: [car, { id: 's1', type: 'hcsr04', props: {}, pose }], wires: [] };
  assert.equal(ridersOf(project).get('s1'), 'car1', 'it rides the robot');
  // where it lands is where it is drawn: on the robot as it stands now
  const sv = { id: 's1', type: 'hcsr04', pd: project.devices[1], baseY: 0, pose: { x: 0, y: 0, z: 0, rot: 0 } };
  sc.riders.set('s1', 'car1');
  const drawn = sc.poseOf(sv);
  assert.ok(Math.hypot(drawn.x - s.p.x, drawn.z - s.p.z) < 0.5 && Math.abs(drawn.y - top) < 1, JSON.stringify(drawn));
  // on a breadboard that rides the robot (its pins may overhang the chassis): kept on that breadboard
  sc.riders.set('bb1', 'car1');
  sc.views.set('bb1', { id: 'bb1', type: 'breadboard_half', pd: { id: 'bb1', type: 'breadboard_half', pose: { x: 300, z: 200, rot: 0 } } });
  const onBoard = sc.designPose({ x: 700 + 5, z: -350 - 120, rot: 90 }, 'bb1');
  assert.ok(Math.abs(onBoard.x - 420) < 0.5 && Math.abs(onBoard.z - 205) < 0.5 && onBoard.rot === 0, JSON.stringify(onBoard));
  // a breadboard on the bench, or the floor: the pose stays as it is
  sc.riders.delete('bb1');
  assert.deepEqual(sc.designPose({ x: 705, z: -470, rot: 90 }, 'bb1'), { x: 705, z: -470, rot: 90 });
  // the robot at its design pose, or a drop on the floor: the pose stays as it is
  assert.deepEqual(sc.designPose({ x: 100, z: 100, rot: 0 }, null), { x: 100, z: 100, rot: 0 });
  live.car1 = null;
  assert.deepEqual(sc.designPose({ x: 310, z: 205, rot: 90 }, 'car1'), { x: 310, z: 205, rot: 90 });
});

test('scene: in the arena, Fit frames the robot where it is and about 60 cm around it; From above shows the whole arena', () => {
  const car = { id: 'car1', type: 'car_2wd', props: {}, pose: { x: 300, z: 200, rot: 0 } };
  const far = { id: 'bat1', type: 'battery_9v', props: {}, pose: { x: -1000, z: -1000, rot: 0 } };
  const near = { id: 'bb1', type: 'breadboard_half', props: {}, pose: { x: 650, z: 0, rot: 0 } };
  const live = { car1: { x: 600, z: -100, heading: 0 } };
  const sc = sceneStub({ devices: [car, far, near], live });
  const b = sc.contentBox('fit'), size = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
  assert.ok(Math.abs(size.x - 600) < 1 && Math.abs(size.z - 600) < 1, `framed ${size.x} × ${size.z}`);
  assert.ok(Math.abs(c.x - 600) < 1 && Math.abs(c.z + 100) < 1, 'centred on the robot where it stands now');
  assert.ok(b.max.y >= sc.views.get('car1').world.max.y - 1, 'as tall as the robot');
  assert.ok(b.containsBox(sc.views.get('bb1').world), 'a part standing near the robot is in the view');
  assert.ok(!b.containsPoint(new THREE.Vector3(-1000, 0, -1000)), 'a part far away is left out');
  const top = sc.contentBox('top');
  assert.ok(top.min.x <= -1200 && top.max.x >= 1200 && top.min.z <= -1200 && top.max.z >= 1200, 'from above: the whole arena');
  // on the bench nothing changes: everything
  const bench = sceneStub({ devices: [far, near], arena: false });
  const bb = bench.contentBox('fit');
  assert.ok(bb.containsPoint(new THREE.Vector3(-1000, 0, -1000)) && bb.containsPoint(new THREE.Vector3(650, 0, 0)));
});

test('scene: the arena view makes the robot readable in a wide, low bench (832 × 384 px), and From above still shows the whole arena', () => {
  const car = { id: 'car', type: 'car_2wd', props: {}, pose: { x: 0, z: 0, rot: 0 } };
  const sc = sceneStub({ devices: [car] });
  sc.cam = new THREE.PerspectiveCamera(32, 832 / 384, 1, 12000);
  sc.ctl = new OrbitCam(sc.cam);
  sc.key = new THREE.DirectionalLight(0xffffff, 1);
  // the robot's box on screen (px) once the camera has arrived where fit() sends it
  const onScreen = kind => {
    sc.fit(true, kind); sc.ctl.update(1); sc.cam.updateMatrixWorld(true);
    const b = sc.views.get('car').world, p = new THREE.Vector3();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(sc.cam);
      x0 = Math.min(x0, (p.x + 1) / 2 * 832); x1 = Math.max(x1, (p.x + 1) / 2 * 832);
      y0 = Math.min(y0, (1 - p.y) / 2 * 384); y1 = Math.max(y1, (1 - p.y) / 2 * 384);
    }
    return { w: x1 - x0, h: y1 - y0, inside: x0 >= 0 && x1 <= 832 && y0 >= 0 && y1 <= 384 };
  };
  // (with 1.2 m of floor around it, the car was about 65 × 45 px)
  const fit = onScreen('fit');
  assert.ok(fit.inside, 'the whole robot is in view');
  assert.ok(fit.w >= 110 && fit.h >= 75, `the car is ${Math.round(fit.w)} × ${Math.round(fit.h)} px`);
  // From above: the whole arena, walls and all, so the robot is small there
  const top = onScreen('top');
  assert.ok(top.w < fit.w / 2, `from above the car is ${Math.round(top.w)} px wide`);
  const e = sc.env.bounds, corner = new THREE.Vector3();
  for (const [x, z] of [[e.x0, e.z0], [e.x1, e.z0], [e.x0, e.z1], [e.x1, e.z1]]) {
    corner.set(x, 0, z).project(sc.cam);
    assert.ok(Math.abs(corner.x) <= 1 && Math.abs(corner.y) <= 1, `arena corner ${x}, ${z} in view from above`);
  }
});

test('scene: a part dropped on a robot\'s deck stays on the deck and rides it; a full deck says so instead of dropping it on the floor', () => {
  // a car whose deck is covered by nine Unos (their footprints reach past the chassis on every side)
  const car = { id: 'car', type: 'car_2wd', label: 'Robot car, 2WD', props: {}, pose: { x: 0, z: 0, rot: 0 } };
  const unos = [];
  for (const x of [-60, 5, 70]) for (const z of [-45, 0, 45]) unos.push({ id: `u${unos.length + 1}`, type: 'uno', label: `Arduino Uno ${unos.length + 1}`, props: {}, pose: { x, z, rot: 0 } });
  const stage = devices => {
    const sc = sceneStub({ devices });
    const project = sc.robo.project;
    project.wires = [];
    sc.riders = ridersOf(project);
    sc.robo.dropAt = (type, props, pose, ignoreId) => fitDrop(project, type, props, pose, ignoreId);
    for (const v of sc.views.values()) { v.foot = v.local.clone(); v.footW = v.world.clone(); }
    return sc;
  };
  const ledView = createModuleView({ id: 'x', type: 'led', props: {}, state: {}, phys: {}, env: {}, status: {} }, { quality: 'high' });
  ledView.root.updateMatrixWorld(true);
  const led = new THREE.Box3().setFromObject(ledView.root);
  const rides = (sc, pose) => ridersOf({ devices: [...sc.robo.project.devices, { id: 'led1', type: 'led', props: {}, pose, mount: null }] }).get('led1') === 'car';

  // full: blocked, with the robot named for the message (it used to go to the nearest free floor beside the car)
  let sc = stage([car, ...unos]);
  let r = sc.settleDrop('led', {}, led, { x: 0, z: 0, rot: 0 }, null, 'car');
  assert.ok(r.blocked, 'no room on the deck');
  assert.equal(r.deck, 'Robot car, 2WD');
  assert.ok(sc.robo.project.devices.find(d => d.label === r.blocked), `it names the part in the way (${r.blocked})`);
  // the same drop aimed at the floor still finds the nearest free place there
  r = sc.settleDrop('led', {}, led, { x: 0, z: 0, rot: 0 }, null, null);
  assert.equal(r.blocked, null);
  assert.equal(r.moved, true);

  // one Uno gone: the part goes to the free corner of the deck, and rides the car
  sc = stage([car, ...unos.filter(u => !(u.pose.x === 70 && u.pose.z === 45))]);
  r = sc.settleDrop('led', {}, led, { x: 0, z: 0, rot: 0 }, null, 'car');
  assert.equal(r.blocked, null);
  assert.equal(r.moved, true);
  assert.ok(onChassis(car, r.fit.pose.x, r.fit.pose.z) && r.fit.pose.x > 35 && r.fit.pose.z > 25, JSON.stringify(r.fit.pose));
  assert.ok(rides(sc, r.fit.pose), 'it rides the car');

  // aimed at the very front edge of an empty deck: snapping to the 2.54 mm grid would put its centre just off the
  // chassis (it would sit on the floor and stay behind); it is kept on the deck
  sc = stage([car]);
  r = sc.settleDrop('led', {}, led, { x: 0, z: 67.4, rot: 0 }, null, 'car');
  assert.equal(r.blocked, null);
  assert.ok(onChassis(car, r.fit.pose.x, r.fit.pose.z), JSON.stringify(r.fit.pose));
  assert.ok(rides(sc, r.fit.pose));
  // the ghost and the drop sit on the deck, not the floor
  const surf = { on: 'car', y: sc.deckTop(sc.views.get('car')) };
  assert.equal(sc.dropHeight('led', r.fit, surf), surf.y);
});

test('scene: a full-screen dialog over the bench pauses drawing; a small one does not', () => {
  const sc = Object.create(RoboScene.prototype);
  const rect = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });
  sc.el = { getBoundingClientRect: () => rect(300, 56, 956, 484) };
  const body = { tag: 'body' };
  let dialogs = [];
  const saved = globalThis.document;
  globalThis.document = { body, querySelectorAll: sel => (sel === '[aria-modal="true"]' ? dialogs : []) };
  try {
    const dlg = (overlay, box) => ({ parentElement: overlay ? { getBoundingClientRect: () => overlay } : body, getBoundingClientRect: () => box });
    const check = () => { sc.coverT = -1e9; return sc.covered(); };
    assert.equal(check(), false, 'no dialog');
    dialogs = [dlg(rect(0, 0, 1600, 1000), rect(400, 200, 800, 600))];
    assert.equal(check(), true, 'a dialog on an overlay over the whole page');
    dialogs = [dlg(rect(1300, 600, 280, 380), rect(1300, 600, 280, 380))];
    assert.equal(check(), false, 'a phone sheet beside the bench');
    dialogs = [dlg(null, rect(10, 10, 100, 100))];
    assert.equal(check(), false, 'a small dialog with no overlay');
    // checked a few times a second, not on every frame
    dialogs = [dlg(rect(0, 0, 1600, 1000), rect(0, 0, 1600, 1000))];
    sc.coverT = performance.now();
    assert.equal(sc.covered(), false, 'the last answer until the next check');
  } finally { globalThis.document = saved; }
});
