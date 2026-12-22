// Robotics Lab — missions (APP.md "Missions (C)"): build challenges (missions-hardware.js puts the finished sketch in
// every starter, so the player only connects the hardware) in rising difficulty that teach what
// matters when building for real. Each mission:
//   { id: 'robo-NN', title, level, brief, learn, needs: [{ type, n, note }], goal, hints: [], starter, check, solution }
// check(sim, project) → { pass, progress 0–1, notes: [], stars 1–3 } runs about once a second while the simulation
// runs (and once after loading). A blink, a button press or a bump can fall between two checks, so missions that must
// see quick changes also sample the simulation after every 1 ms substep (sim.on('step')). What a mission remembers
// lasts for one attempt, which starts over with a new load, a power-cycle (Reset), a new program on a board (the sim's
// 'reset' events), a change to the build (parts, their settings or wires), and for the robot missions when the robot
// is put back at its start. Events from before the attempt are ignored; parts that are still damaged are always reported.
// tests/robotics-examples.test.mjs runs every solution headless (it must pass with at least two stars) and checks
// that a plausible wrong build fails with a helpful note.
import { MODULE } from '../manifest.js';
import { part, wire, plug, project, railHole } from './examples/build.js';
import { EXAMPLES } from './examples/index.js';
import { hardwareFirst } from './missions-hardware.js';

// ================================================================ helpers
const exampleProject = id => structuredClone(EXAMPLES.find(e => e.id === id).project);
const devsOf = (prj, ...types) => (prj?.devices || []).filter(d => types.includes(d.type));
const boardsOf = prj => (prj?.devices || []).filter(d => MODULE[d.type]?.mcu);
const SERVOS = ['servo_sg90', 'servo_mg90s', 'servo_mg996r', 'servo_ds3218'];
const MOTORS = ['motor_tt', 'motor_n20', 'motor_n20_enc', 'motor_130'];
const DRIVERS = ['l298n', 'tb6612fng', 'drv8833', 'l9110s'];
const ESP_BOARDS = ['esp32', 'esp32c3', 'esp8266'];
const mA = a => `${Math.round(a * 1000)} mA`;
const deg = r => (r * 180) / Math.PI;

const BLANK = `void setup() {
  // put your setup code here, to run once:

}

void loop() {
  // put your main code here, to run repeatedly:

}
`;

// keep only some parts (and the wires between them), renumber the wires
function keepParts(prj, keep) {
  const ids = new Set(keep);
  prj.devices = prj.devices.filter(d => ids.has(d.id));
  prj.wires = prj.wires.filter(w => ids.has(w.a.dev) && ids.has(w.b.dev)).map((w, i) => ({ ...w, id: 'w' + (i + 1) }));
  for (const k of Object.keys(prj.code)) if (!ids.has(k)) delete prj.code[k];
  for (const k of Object.keys(prj.env)) if (!ids.has(k)) delete prj.env[k];
  return prj;
}
// drop the wires that touch any of these pins ("dev.pin"), renumber the rest
function dropWires(prj, pins) {
  const gone = new Set(pins);
  prj.wires = prj.wires.filter(w => !gone.has(`${w.a.dev}.${w.a.pin}`) && !gone.has(`${w.b.dev}.${w.b.pin}`)).map((w, i) => ({ ...w, id: 'w' + (i + 1) }));
  return prj;
}

// what a mission remembers during one attempt (see the top of the file)
const RUNS = new WeakMap();
function memory(sim, id, fresh) {
  let all = RUNS.get(sim);
  if (!all) {
    RUNS.set(sim, (all = { attempt: 0, damage: new Set() }));
    sim.on?.('reset', () => { all.attempt++; all.resetAt = sim.time; });
    sim.on?.('damage', d => all.damage.add(shape(d.dev, d.msg)));
  }
  const t = sim.time || 0;
  let m = all[id];
  // from: when this attempt's run began (the last power-cycle, or the start), which can be before the first check
  if (!m || t < m.lastT || m.attempt !== all.attempt) m = all[id] = { ...fresh(), lastT: t, since: t, from: Math.min(t, all.resetAt ?? 0), attempt: all.attempt, prj: m?.prj ?? null };
  m.lastT = t;
  return m;
}
const shape = (dev, msg) => `${dev}|${String(msg).replace(/\d+(\.\d+)?/g, '#')}`;
// start the attempt over in place (the robot was put back, the build changed)
function startOver(m, fresh, t) {
  const keep = { prj: m.prj, lastT: m.lastT, attempt: m.attempt, checkT: m.checkT, sig: m.sig };
  for (const k of Object.keys(m)) delete m[k];
  Object.assign(m, fresh(), keep, { since: t, from: t });
}

// Run `fn(sim)` after every 1 ms substep of this simulation (sim.on('step')), for the mission being checked. One
// sampler per simulation, shared by every mission module (missions-wireless.js uses it too), so only the mission
// being checked samples; each call replaces the function, and sampleEveryStep(sim, null) stops it. It lets go by
// itself once no call has come for SAMPLE_IDLE_S of simulated time (the mission was left), and a sample function
// that throws is dropped (its mission's check() reports the problem).
const SAMPLERS = new WeakMap();
const SAMPLE_IDLE_S = 3;
export function sampleEveryStep(sim, fn) {
  if (typeof sim.on !== 'function') return;
  let s = SAMPLERS.get(sim);
  if (!s) SAMPLERS.set(sim, (s = { fn: null, off: null, checkT: 0 }));
  s.fn = fn;
  s.checkT = sim.time || 0;
  if (fn && !s.off) {
    s.off = sim.on('step', ({ t }) => {
      if (t < s.checkT) s.checkT = t;                                  // a new load restarted the clock
      if (!s.fn || t - s.checkT > SAMPLE_IDLE_S) { s.off(); s.off = null; return; }
      try { s.fn(sim); } catch { s.fn = null; }
    });
  }
}

const status = (pass, progress, notes, stars = 2) => ({
  pass, progress: pass ? 1 : Math.max(0, Math.min(0.95, progress)), notes, stars: pass ? Math.max(1, Math.min(3, stars)) : 0,
});

// Wrap a mission's logic: memory per run, the per-step sampler, and the problems every mission reports first
// (a sketch that does not compile, parts that were destroyed).
function defineMission({ fresh = () => ({}), sample = null, evaluate, ...def }) {
  return {
    ...def,
    check(sim, prj) {
      if (!sim || !prj) return status(false, 0, ['Start the mission to load its parts.']);
      const m = memory(sim, def.id, fresh);
      const sig = buildSignature(prj);
      if (m.sig !== undefined && m.sig !== sig) startOver(m, fresh, sim.time || 0);
      m.sig = sig;
      m.prj = prj;
      m.dt = m.checkT === undefined ? 0 : Math.max(0, sim.time - m.checkT);     // time since the previous check
      m.checkT = sim.time;
      sampleEveryStep(sim, sample ? s => { const mm = memory(s, def.id, fresh); if (mm.prj) sample(s, mm, () => startOver(mm, fresh, s.time)); } : null);
      if (sample) sample(sim, m, () => startOver(m, fresh, sim.time));
      const broken = compileErrors(sim, prj);
      // before the circuit has settled there is nothing fair to say (the mission card already says "press Run")
      if (!broken.length && (sim.time || 0) < 0.25) return status(false, 0, []);
      if (broken.length) return status(false, 0.1, broken);
      const st = evaluate(sim, prj, m);
      const errors = errorNotes(sim, m);
      if (!errors.length) return st;
      // something burnt out or shut down: say that first, then what the mission sees (unless it would pass)
      return status(false, Math.min(st.progress, 0.3), [...new Set([...errors, ...(st.pass ? [] : st.notes)])].slice(0, 4));
    },
  };
}

function compileErrors(sim, prj) {
  const notes = [];
  for (const b of boardsOf(prj)) {
    const r = sim.devices.get(b.id)?.mcu?.compiled;
    if (r && !r.ok) notes.push(`The sketch for ${b.label} does not compile: ${r.errors?.[0]?.msg || 'see the Output panel'}.`);
  }
  return notes;
}
// errors of this attempt (but not the damage of parts that were replaced since), and every part that is still damaged
function errorNotes(sim, m) {
  const damage = RUNS.get(sim)?.damage || new Set();
  const broken = d => !!d?.status?.damaged || !!d?.state?.deadPins?.length;
  const notes = (sim.events || [])
    .filter(e => e.level === 'error' && e.t >= m.since && !(damage.has(shape(e.dev, e.msg)) && !broken(sim.devices.get(e.dev))))
    .map(e => `${e.msg}${e.fix ? ' ' + e.fix : ''}`);
  const damaged = [...sim.devices.values()].filter(d => d.status?.damaged);
  for (const d of damaged) if (!notes.some(n => n.startsWith(d.status.damaged))) notes.push(`${d.label} is damaged: ${d.status.damaged}`);
  if (damaged.length) notes.push('Fix the cause, then replace the damaged part (select it → "Replace with a new one") and run again.');
  return [...new Set(notes)];
}
// what makes a build: the parts, their settings and the wires (not where things stand on the bench)
const buildSignature = prj => JSON.stringify([
  (prj.devices || []).map(d => [d.id, d.type, d.props, d.mount?.pins ?? null]),
  (prj.wires || []).map(w => [w.a.dev, w.a.pin, w.b.dev, w.b.pin]),
]);

// warnings the simulation raised during this attempt whose text matches
const warned = (sim, m, re, devIds = null) => (sim.events || []).filter(e => e.level === 'warn' && e.t >= m.since && re.test(e.msg) && (!devIds || devIds.includes(e.dev)));

// the board power pin (5V, 3V3, VIN…) on the same net as this pin, if any
function boardSupplyOn(sim, prj, dev, pin) {
  const net = sim.netOf(dev, pin);
  if (!net) return null;
  for (const p of net.pins) {
    const d = prj.devices.find(x => x.id === p.dev);
    if (d && MODULE[d.type]?.mcu && MODULE[d.type].pinMap[p.pin]?.kind === 'pwr') return { board: d, pin: p.pin };
  }
  return null;
}
const SERVO_ON_BOARD = (what, s) => `${what} take${/s$/.test(what) ? '' : 's'} power from the ${s.board.label}'s ${s.pin} pin. A servo pulls 0.5–2.5 A when it starts or strains: the board's supply dips and it resets (brownout), and the USB port or the board's regulator can be damaged. Give the servos their own 5–6 V supply (a 5 V adapter, a UBEC or a 4×AA pack) and connect its − to the board's GND.`;

// the servos of a project as { id (runtime device), label, sig: [dev, pin], vcc: [dev, pin], gnd: [dev, pin], joint }.
// A kit's servo is named as the simulation names it ('Pan-tilt head pan servo'), so a mission note and the Checks
// tab use the same words.
function servosOf(prj, sim = null) {
  const out = [];
  const named = (id, fallback) => sim?.devices?.get(id)?.label || fallback;
  for (const d of prj.devices) {
    if (SERVOS.includes(d.type)) out.push({ id: d.id, label: named(d.id, d.label), sig: [d.id, 'SIG'], vcc: [d.id, 'VCC'], gnd: [d.id, 'GND'], joint: null });
    const subs = MODULE[d.type]?.kit && typeof MODULE[d.type].subs === 'function' ? MODULE[d.type].subs({ ...MODULE[d.type].props, ...d.props }) : [];
    for (const s of subs) {
      if (!SERVOS.includes(s.type) || !s.map?.SIG) continue;
      const id = `${d.id}/${s.key}`;
      out.push({ id, label: named(id, `${d.label} ${s.key.toLowerCase()}`), sig: [d.id, s.map.SIG], vcc: [d.id, s.map.VCC], gnd: [d.id, s.map.GND], joint: s.key });
    }
  }
  return out;
}

const stripComments = code => String(code || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

// a board's GND pin id
const gndPin = type => MODULE[type].pins.find(p => p.kind === 'gnd')?.id;
const commonGround = (sim, a, b) => {
  const ga = gndPin(sim.devices.get(a)?.type || ''), gb = gndPin(sim.devices.get(b)?.type || '');
  return !!ga && !!gb && sim.connected({ dev: a, pin: ga }, { dev: b, pin: gb });
};

// ================================================================ 1. Blink an LED with the right resistor
const BLINK_SOLUTION = exampleProject('blink');
const blinkStarter = (() => {
  const p = keepParts(exampleProject('blink'), ['uno', 'bb']);
  p.name = 'Blink (start)';
  p.code = { uno: BLANK };
  return p;
})();

const m01 = defineMission({
  id: 'robo-01', title: 'Blink an LED with the right resistor', level: 'starter',
  brief: 'Make an LED blink: one second on, one second off. An LED has almost no resistance of its own, so it needs a resistor in series or it burns out.',
  learn: 'Which leg of an LED is which, Ohm\'s law for the series resistor ((5 V − 2 V) ÷ 15 mA ≈ 200 Ω → 220 Ω), pinMode, digitalWrite and delay.',
  needs: [
    { type: 'led', n: 1, note: 'any colour' },
    { type: 'resistor', n: 1, note: '220 Ω (anything from 220 Ω to 1 kΩ works)' },
  ],
  goal: 'The LED blinks and its current stays below 20 mA.',
  hints: [
    'Plug the resistor and the LED into the breadboard so they are in series: pin → resistor → LED long leg (anode); LED short leg (cathode) → GND.',
    'Use a wire from D13 to the resistor\'s free end and another from the LED\'s cathode row to a GND pin.',
    'In setup(): pinMode(13, OUTPUT); in loop(): digitalWrite(13, HIGH); delay(1000); digitalWrite(13, LOW); delay(1000);',
    'For three stars choose a resistor that gives 5–15 mA (220–560 Ω from a 5 V pin).',
  ],
  starter: blinkStarter,
  solution: BLINK_SOLUTION,
  fresh: () => ({ leds: {} }),
  sample(sim, m) {
    for (const d of devsOf(m.prj, 'led')) {
      const dev = sim.devices.get(d.id);
      if (!dev) continue;
      const r = (m.leds[d.id] ||= { last: null, flips: 0, seenOn: false, seenOff: false, maxI: 0, onI: 0 });
      const on = !!dev.state.on;
      if (r.last !== null && on !== r.last) r.flips++;
      r.last = on;
      if (on) { r.seenOn = true; r.maxI = Math.max(r.maxI, dev.state.i || 0); r.onI = dev.state.i || 0; } else r.seenOff = true;
    }
  },
  evaluate(sim, prj, m) {
    const leds = devsOf(prj, 'led');
    if (!boardsOf(prj).length) return status(false, 0, ['Add a board (an Arduino Uno) to the bench.']);
    if (!leds.length) return status(false, 0.05, ['Add an LED and a 220 Ω resistor from the parts list and plug them into the breadboard.']);
    const best = leds.map(d => ({ d, r: m.leds[d.id] })).filter(x => x.r).sort((a, b) => b.r.flips - a.r.flips)[0];
    const r = best?.r;
    if (!r || !r.seenOn) return status(false, 0.25, ['The LED has not lit yet. The long leg (anode) goes towards the pin through the resistor, the short leg (cathode) to GND, and the sketch needs pinMode(pin, OUTPUT).']);
    if (r.maxI > 0.022) return status(false, 0.4, [`The LED carries ${mA(r.maxI)}: more than the 20 mA it is made for, so it will burn out early. Use a bigger resistor: (5 V − 2 V) ÷ 0.015 A ≈ 200 Ω, so 220 Ω.`]);
    if (!r.seenOff) return status(false, 0.5, ['The LED is on all the time. In loop(), switch it on, wait, switch it off and wait again: digitalWrite(pin, HIGH); delay(1000); digitalWrite(pin, LOW); delay(1000);']);
    if (r.flips < 3) return status(false, 0.6 + r.flips * 0.1, ['The LED switches: let it blink a few more times…']);
    const good = r.maxI >= 0.005 && r.maxI <= 0.016;
    return status(true, 1, [good
      ? `It blinks at ${mA(r.maxI)}: bright and safe for years.`
      : `It blinks at ${mA(r.maxI)}. For the third star pick a resistor that gives 5–15 mA (220–560 Ω from a 5 V pin).`], good ? 3 : 2);
  },
});

// ================================================================ 2. A button with INPUT_PULLUP
const BUTTON_CODE = `/*
  Button with INPUT_PULLUP
  ------------------------
  The button joins D2 to GND while it is pressed. INPUT_PULLUP switches
  on a resistor inside the Uno (about 35 kOhm) that pulls D2 up to 5 V
  while the button is released, so the pin never "floats":
     released -> HIGH        pressed -> LOW   (the logic is reversed!)
  The LED on D8 lights while the button is held.
*/
const int BUTTON_PIN = 2;
const int LED_PIN = 8;

bool wasPressed = false;

void setup() {
  Serial.begin(9600);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
}

void loop() {
  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  digitalWrite(LED_PIN, pressed ? HIGH : LOW);
  if (pressed != wasPressed) {             // report changes only
    Serial.println(pressed ? "pressed" : "released");
    wasPressed = pressed;
  }
  delay(10);                               // also rides over contact bounce
}
`;
function buttonProject(code, { solution }) {
  const bb = part('bb', 'breadboard_half', 70, 70, { label: 'Breadboard' });
  return project({
    name: solution ? 'Button with INPUT_PULLUP' : 'Button (start)',
    parts: [
      part('uno', 'uno', -50, 70, { label: 'Arduino Uno' }),
      bb,
      plug(bb, 'r1', 'resistor', { 1: 'c6', 2: 'c10' }, { props: { R: 220 }, label: '220 Ω resistor' }),
      plug(bb, 'led', 'led', { A: 'e10', K: 'e11' }, { props: { color: 'green' }, label: 'Green LED' }),
      plug(bb, 'btn', 'pushbutton', { A: 'e20', B: 'e22' }, { label: 'Push button' }),
    ],
    wires: [
      wire('uno.D8', 'bb.a6', 'green'),
      wire('bb.a11', `bb.${railHole('TN', 11)}`, 'black'),
      wire('uno.GND3', 'bb.TN1', 'black'),
      ...(solution ? [wire('uno.D2', 'bb.a20', 'yellow'), wire('bb.a22', `bb.${railHole('TN', 22)}`, 'black')] : []),
    ],
    code: { uno: code },
  });
}

const m02 = defineMission({
  id: 'robo-02', title: 'Read a button with INPUT_PULLUP', level: 'starter',
  brief: 'The LED is wired to D8. Add the push button so the LED lights while you hold it — without an extra resistor, using the pull-up inside the Uno.',
  learn: 'Why an unconnected input "floats", how INPUT_PULLUP fixes it, and the reversed logic that comes with it (pressed = LOW).',
  needs: [{ type: 'pushbutton', n: 1, note: 'already on the breadboard' }],
  goal: 'The LED is on while the button is held and off when it is released.',
  hints: [
    'Wire one side of the button to D2 and the other side to GND (the black rail).',
    'pinMode(2, INPUT_PULLUP); then digitalRead(2) is LOW while the button is pressed.',
    'Press and hold the button: click and hold it in the 3D view, or tick "Pressed" in the Inspector.',
  ],
  starter: buttonProject(BLANK, { solution: false }),
  solution: buttonProject(BUTTON_CODE, { solution: true }),
  fresh: () => ({ last: null, changedAt: 0, presses: 0, okOn: 0, okOff: 0, wrongOn: 0, wrongOff: 0, t: null }),
  sample(sim, m) {
    const btn = devsOf(m.prj, 'pushbutton')[0], leds = devsOf(m.prj, 'led');
    if (!btn || !leds.length) return;
    const t = sim.time, dt = m.t === null ? 0 : Math.max(0, t - m.t);
    m.t = t;
    const pressed = !!sim.devices.get(btn.id)?.env?.pressed;
    const lit = leds.some(d => sim.devices.get(d.id)?.state?.on);
    if (pressed !== m.last) { if (m.last !== null) m.changedAt = t; if (pressed) m.presses++; m.last = pressed; }
    if (t - m.changedAt < 0.08) return;                       // give the sketch a moment to react
    if (pressed) { if (lit) m.okOn += dt; else m.wrongOn += dt; } else if (lit) m.wrongOff += dt; else m.okOff += dt;
  },
  evaluate(sim, prj, m) {
    const btn = devsOf(prj, 'pushbutton')[0];
    if (!btn) return status(false, 0, ['Put a push button on the breadboard (the starter has one).']);
    if (!devsOf(prj, 'led').length) return status(false, 0, ['The mission needs the LED on D8: restart the mission to get it back.']);
    const floating = (sim.checks?.() || []).find(c => c.dev === btn.id && /nothing pulls the pin/.test(c.msg));
    if (floating) return status(false, 0.3, [`${floating.msg} ${floating.fix}`]);
    const btnPins = ['A', 'B'].flatMap(p => sim.netOf(btn.id, p)?.pins || []);
    const board = boardsOf(prj).find(b => btnPins.some(x => x.dev === b.id && !['gnd', 'pwr'].includes(MODULE[b.type].pinMap[x.pin]?.kind)));
    if (!board) return status(false, 0.15, ['Wire one side of the button to a digital pin (D2) and the other side to GND.']);
    const notes = [];
    if (m.wrongOn > 0.3) notes.push('While the button is pressed the LED stays off. With INPUT_PULLUP a pressed button reads LOW: light the LED when digitalRead(2) == LOW.');
    if (m.wrongOff > 0.5) notes.push('The LED is on while the button is released. Released reads HIGH with INPUT_PULLUP: switch the LED off then.');
    if (!m.presses) notes.push('Press and hold the button (click and hold it in the 3D view, or tick "Pressed" in the Inspector).');
    const total = m.okOn + m.okOff + m.wrongOn + m.wrongOff;
    const pass = m.okOn >= 0.2 && m.okOff >= 0.5 && m.wrongOn + m.wrongOff <= 0.15 * total;
    if (!pass) {
      if (m.presses && !notes.length) notes.push('Hold the button a moment, then let go and watch the LED.');
      return status(false, 0.35 + (m.presses ? 0.2 : 0) + Math.min(0.3, m.okOn), notes);
    }
    const resistor = btnPins.some(x => prj.devices.find(d => d.id === x.dev)?.type === 'resistor');
    const internal = /INPUT_PULLUP/.test(prj.code?.[board.id] || '') && !resistor;
    return status(true, 1, [internal
      ? 'The LED follows the button, with the pull-up inside the chip and no extra resistor.'
      : 'It works with an external resistor. For the third star use pinMode(pin, INPUT_PULLUP) and wire the button to GND: one part less.'], internal ? 3 : 2);
  },
});

// ================================================================ 3. Servo to 90°, powered properly
const SERVO90_CODE = `/*
  Servo to 90 degrees
  -------------------
  The SG90 runs from its own 5 V adapter: a servo can pull 0.7 A when it
  starts, more than the Uno's 5 V pin should give. The adapter's GND is
  joined to the Uno's GND so the signal pulses have a common reference.
*/
#include <Servo.h>

Servo servo;

void setup() {
  // The SG90's pulse range is 500-2400 us. Telling attach() makes
  // write(90) land on the real middle (the default 544-2400 is 2 degrees off).
  servo.attach(9, 500, 2400);
  servo.write(90);
}

void loop() {
}
`;
const servo90Solution = (() => {
  const p = exampleProject('servo-sweep');
  p.name = 'Servo to 90°';
  p.code = { uno: SERVO90_CODE };
  return p;
})();
const servo90Starter = (() => {
  const p = keepParts(exampleProject('servo-sweep'), ['servo', 'psu', 'rail', 'uno']);
  p.wires = [];
  p.name = 'Servo to 90° (start)';
  p.code = { uno: BLANK };
  return p;
})();

// The servo's runtime problems shared by missions 3 and 4: power from a board pin, no supply, no common ground.
function servoPowerNotes(sim, prj, m, s, board) {
  const fromBoard = boardSupplyOn(sim, prj, ...s.vcc);
  if (fromBoard) return [SERVO_ON_BOARD('The servo', fromBoard)];
  const dev = sim.devices.get(s.id);
  if ((dev?.state?.vcc ?? 0) < 3.5) return [`The servo has no power: connect its red wire (V+) to the + of a 5–6 V supply and its brown wire to the supply's −.`];
  if (board && !commonGround(sim, s.id, board.id)) return ['Join the grounds: connect the servo supply\'s − to a GND pin of the board, or the servo cannot read the signal pulses.'];
  const sag = warned(sim, m, /sagged|brownout/i);
  if (sag.length) return [`${sag[0].msg} ${sag[0].fix || ''}`.trim()];
  return [];
}

const m03 = defineMission({
  id: 'robo-03', title: 'Move a servo to 90°, powered properly', level: 'starter',
  brief: 'Make the servo hold exactly 90°. The catch: a servo must not run from the Uno\'s 5 V pin.',
  learn: 'Servo power and the common ground, the Servo library, and the servo\'s pulse range (500–2400 µs for an SG90).',
  needs: [
    { type: 'servo_sg90', n: 1, note: 'SG90 micro servo' },
    { type: 'psu_5v', n: 1, note: '5 V adapter (or a 4×AA pack / UBEC)' },
    { type: 'power_rail', n: 1, note: 'optional: a small rail to share 5 V and GND' },
  ],
  goal: 'The servo holds 90° (±4°) from its own 5–6 V supply, its ground joined to the Uno\'s.',
  hints: [
    'Adapter + → servo red wire (V+), adapter − → servo brown wire (GND) and also → a GND pin of the Uno.',
    'Servo signal (orange) → D9.',
    '#include <Servo.h>, then in setup(): servo.attach(9); servo.write(90);',
    'For three stars use the SG90\'s real pulse range: servo.attach(9, 500, 2400).',
  ],
  starter: servo90Starter,
  solution: servo90Solution,
  fresh: () => ({ held: 0 }),
  evaluate(sim, prj, m) {
    const s = servosOf(prj, sim).find(x => !x.joint);
    if (!s) return status(false, 0, ['Add an SG90 servo.']);
    const board = boardsOf(prj)[0];
    const notes = servoPowerNotes(sim, prj, m, s, board);
    if (notes.length) return status(false, 0.3, notes);
    const ph = sim.devices.get(s.id)?.phys || {};
    const angle = ph.angle ?? 0, err = Math.abs(angle - 90);
    if (err <= 4 && Math.abs(ph.omega || 0) < 5) m.held += m.dt; else m.held = 0;
    if (m.held < 1) {
      return status(false, 0.5 + (err <= 4 ? 0.3 : 0), [err <= 4 ? 'The servo is at 90°: hold it there…'
        : `The servo is at ${Math.round(angle)}°. Signal wire to a PWM pin (D9), then servo.attach(9); servo.write(90);`]);
    }
    return status(true, 1, [err <= 1.2
      ? `Spot on: ${angle.toFixed(1)}°, on a proper servo supply.`
      : `The servo holds ${angle.toFixed(1)}°. For the third star tell the library the SG90's real pulse range: servo.attach(9, 500, 2400).`], err <= 1.2 ? 3 : 2);
  },
});

// ================================================================ 4. Steer a servo with a knob
const KNOB_SOLUTION = exampleProject('knob-servo');
const knobStarter = (() => {
  const p = exampleProject('knob-servo');
  dropWires(p, ['bb.j12', 'bb.j16', 'bb.h14', 'uno.5V', 'uno.GND2']);
  p.name = 'Knob → servo (start)';
  p.code = { uno: BLANK };
  return p;
})();

const m04 = defineMission({
  id: 'robo-04', title: 'Steer a servo with a knob', level: 'starter',
  brief: 'The servo is already powered from its own supply. Wire the potentiometer and make the servo follow the knob.',
  learn: 'A potentiometer as a voltage divider, analogRead (0–1023), map() and why the knob may share the Uno\'s 5 V while the servo may not.',
  needs: [{ type: 'pot', n: 1, note: '10 kΩ knob (already on the breadboard)' }],
  goal: 'Across at least three knob positions the servo angle follows the knob.',
  hints: [
    'The pot\'s outer legs go to 5V and GND of the Uno, the middle leg (wiper) to A0.',
    'int v = analogRead(A0); int angle = map(v, 0, 1023, 0, 180); servo.write(angle);',
    'Turn the knob: drag it in the 3D view or use the slider in the Inspector. Try three positions far apart.',
    'For three stars use the whole 0–180° range.',
  ],
  starter: knobStarter,
  solution: KNOB_SOLUTION,
  fresh: () => ({ points: {} }),
  sample(sim, m) {
    const pot = devsOf(m.prj, 'pot')[0], s = servosOf(m.prj, sim).find(x => !x.joint);
    if (!pot || !s) return;
    const ph = sim.devices.get(s.id)?.phys, pos = sim.devices.get(pot.id)?.env?.pos;
    if (!ph || !Number.isFinite(pos) || Math.abs(ph.omega || 0) > 3) return;
    m.points[Math.round(pos * 50)] = { pos, angle: ph.angle };
  },
  evaluate(sim, prj, m) {
    const pot = devsOf(prj, 'pot')[0], s = servosOf(prj, sim).find(x => !x.joint);
    if (!pot || !s) return status(false, 0, ['The mission needs the servo and the knob: restart the mission to get them back.']);
    const notes = servoPowerNotes(sim, prj, m, s, boardsOf(prj)[0]);
    if (notes.length) return status(false, 0.2, notes);
    const board = boardsOf(prj)[0];
    const wiper = (sim.netOf(pot.id, 'W')?.pins || []).find(x => x.dev === board?.id && MODULE[board.type].pinMap[x.pin]?.kind === 'an')?.pin;
    if (!wiper) return status(false, 0.25, ['Wire the knob: its middle leg (wiper) to A0, the outer legs to 5V and GND.']);
    const reads = analogReads(prj.code?.[board.id]);
    if (reads.length && !reads.includes(wiper)) return status(false, 0.3, [`The knob's wiper is on ${wiper}, but the sketch reads ${reads.join(' and ')}. Move the wire or change analogRead(${wiper}).`]);
    const pts = Object.values(m.points);
    const span = pts.length ? Math.max(...pts.map(p => p.pos)) - Math.min(...pts.map(p => p.pos)) : 0;
    if (pts.length < 3 || span < 0.5) return status(false, 0.3 + Math.min(0.3, pts.length * 0.1), ['Turn the knob to at least three positions far apart (drag it in the 3D view or use the slider in the Inspector).']);
    const n = pts.length, mx = pts.reduce((a, p) => a + p.pos, 0) / n, my = pts.reduce((a, p) => a + p.angle, 0) / n;
    const sxx = pts.reduce((a, p) => a + (p.pos - mx) ** 2, 0), sxy = pts.reduce((a, p) => a + (p.pos - mx) * (p.angle - my), 0);
    const syy = pts.reduce((a, p) => a + (p.angle - my) ** 2, 0);
    const slope = sxy / sxx, r = syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
    const rms = Math.sqrt(pts.reduce((a, p) => a + (p.angle - (my + slope * (p.pos - mx))) ** 2, 0) / n);
    if (Math.abs(r) < 0.9 || Math.abs(slope) < 20) {
      return status(false, 0.5, ['The servo does not follow the knob. Check the wiper (middle leg) → A0 and the outer legs → 5V and GND, then servo.write(map(analogRead(A0), 0, 1023, 0, 180)).']);
    }
    if (Math.abs(slope) < 100 || rms > 10) return status(false, 0.65, ['The servo follows the knob, but only over a small range. Map the whole reading: map(analogRead(A0), 0, 1023, 0, 180).']);
    const full = Math.abs(slope) >= 160 && rms <= 5;
    return status(true, 1, [full ? 'The servo follows the knob over its whole range.'
      : 'The servo follows the knob. For the third star let the knob cover the full 0–180°.'], full ? 3 : 2);
  },
});

// the analog pins a sketch reads, as 'A0'… (analogRead(A0), analogRead(0) or a named constant)
function analogReads(code) {
  const src = stripComments(code);
  const pin = t => (/^A\d+$/.test(t) ? t : /^\d+$/.test(t) ? 'A' + t : null);
  const named = name => pin(new RegExp(`\\b${name}\\s*=\\s*(A?\\d+)\\b`).exec(src)?.[1] ?? '');
  return [...new Set([...src.matchAll(/analogRead\s*\(\s*(\w+)\s*\)/g)].map(m => pin(m[1]) || named(m[1])).filter(Boolean))];
}

// ================================================================ 5. A DC motor through a driver, both ways
const MOTOR_CODE = `/*
  DC motor through an L298N, both ways
  ------------------------------------
  A TT gear motor needs about 0.2 A running and over 1 A when it starts;
  an Uno pin gives 20 mA. The L298N switches the battery's current for
  the motor, and its built-in diodes catch the motor's voltage spikes.
    IN1 HIGH, IN2 LOW  -> forward     IN1 LOW, IN2 HIGH -> reverse
    IN1 = IN2          -> stop        ENA (PWM)         -> speed
  Pausing before every reversal halves the current spike and spares the
  gears.
*/
const int ENA = 5;     // PWM: speed
const int IN1 = 7;
const int IN2 = 8;

void motor(int speed) {                  // -255 ... 255
  digitalWrite(IN1, speed > 0 ? HIGH : LOW);
  digitalWrite(IN2, speed < 0 ? HIGH : LOW);
  analogWrite(ENA, abs(speed));
}

void setup() {
  Serial.begin(9600);
  pinMode(ENA, OUTPUT);
  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);
}

void loop() {
  Serial.println("forward");
  motor(200);
  delay(2000);
  motor(0);                              // let it stop first
  delay(500);
  Serial.println("reverse");
  motor(-200);
  delay(2000);
  motor(0);
  delay(500);
}
`;
function motorProject(code, { solution }) {
  return project({
    name: solution ? 'DC motor both ways' : 'DC motor (start)',
    parts: [
      part('motor', 'motor_tt', 50, -90, { label: 'TT gear motor' }),
      part('bat', 'pack_18650_2s', -140, -70, { label: '2S 18650 pack' }),
      part('sw', 'power_switch', -140, -10, { label: 'Power switch' }),
      part('uno', 'uno', -60, 110, { label: 'Arduino Uno' }),
      ...(solution ? [part('drv', 'l298n', 50, 10, { props: { enaJumper: false, enbJumper: false }, label: 'L298N motor driver' })] : []),
    ],
    wires: solution ? [
      wire('bat.+', 'sw.A', 'red'),
      wire('sw.B', 'drv.12V', 'red'),
      wire('bat.-', 'drv.GND', 'black'),
      wire('drv.GND', 'uno.GND1', 'black'),
      wire('drv.OUT1', 'motor.M+', 'red'),
      wire('drv.OUT2', 'motor.M-', 'black'),
      wire('uno.D5', 'drv.ENA', 'white'),
      wire('uno.D7', 'drv.IN1', 'green'),
      wire('uno.D8', 'drv.IN2', 'blue'),
    ] : [wire('bat.+', 'sw.A', 'red')],
    code: { uno: code },
  });
}

const m05 = defineMission({
  id: 'robo-05', title: 'Drive a DC motor through a driver, both ways', level: 'intermediate',
  brief: 'Spin the gear motor forward, then backward. A motor never hangs on a pin: put a motor driver between the board and the motor.',
  learn: 'Why a pin cannot drive a motor, an H-bridge (IN1/IN2 set the direction, ENA the speed with PWM), flyback diodes and a separate motor supply.',
  needs: [
    { type: 'l298n', n: 1, note: 'L298N motor driver (a TB6612FNG or DRV8833 works too)' },
  ],
  goal: 'The motor turns forward and backward, at least half a second each, with nothing damaged.',
  hints: [
    'Battery + → switch → the driver\'s +12V terminal; battery − → the driver\'s GND, and that GND also → the Uno\'s GND.',
    'Motor leads → OUT1 and OUT2. ENA → D5 (PWM), IN1 → D7, IN2 → D8. Take the ENA jumper off so the Uno sets the speed.',
    'Forward: IN1 HIGH, IN2 LOW, analogWrite(ENA, 200). Reverse: swap IN1 and IN2.',
    'For three stars stop the motor for a moment before it reverses.',
  ],
  starter: motorProject(BLANK, { solution: false }),
  solution: motorProject(MOTOR_CODE, { solution: true }),
  fresh: () => ({ fwd: 0, rev: 0, lastDir: 0, stopT: 0, pausedFlips: 0, t: null }),
  sample(sim, m) {
    const mot = devsOf(m.prj, ...MOTORS)[0];
    const ph = mot && sim.devices.get(mot.id)?.phys;
    if (!ph) return;
    const t = sim.time, dt = m.t === null ? 0 : Math.max(0, t - m.t);
    m.t = t;
    const rpm = ph.rpm || 0, dir = rpm > 15 ? 1 : rpm < -15 ? -1 : 0;
    if (dir > 0) m.fwd += dt; else if (dir < 0) m.rev += dt; else m.stopT += dt;
    if (dir) {
      if (m.lastDir && dir !== m.lastDir && m.stopT >= 0.2) m.pausedFlips++;    // it stopped before reversing
      m.lastDir = dir;
      m.stopT = 0;
    }
  },
  evaluate(sim, prj, m) {
    const mot = devsOf(prj, ...MOTORS)[0];
    if (!mot) return status(false, 0, ['The mission needs the gear motor: restart the mission to get it back.']);
    const pinned = ['M+', 'M-'].flatMap(p => sim.netOf(mot.id, p)?.pins || []).find(x => {
      const b = prj.devices.find(d => d.id === x.dev);
      return b && MODULE[b.type]?.mcu && !['gnd', 'pwr'].includes(MODULE[b.type].pinMap[x.pin]?.kind);
    });
    if (pinned) return status(false, 0.1, [`The motor hangs straight on the board's ${pinned.pin} pin. A pin gives 20 mA, the motor wants 200 mA running and over 1 A to start: the pin is overloaded and the board can be damaged. Put a motor driver (L298N, TB6612FNG or DRV8833) in between.`]);
    if (!devsOf(prj, ...DRIVERS).length) return status(false, 0.1, ['Add a motor driver (an L298N) between the Uno and the motor.']);
    const notes = [];
    const brown = warned(sim, m, /brownout/i);
    if (brown.length) return status(false, 0.3, [`${brown[0].msg} ${brown[0].fix || ''}`.trim()]);
    if (m.fwd < 0.5) notes.push(m.rev >= 0.5 ? 'It turns one way. Now the other: swap the levels of IN1 and IN2.' : 'The motor is not turning yet. Driver powered from the battery? IN1/IN2 set to different levels and ENA given a PWM value (or its jumper on)?');
    else if (m.rev < 0.5) notes.push('It turns one way. Now the other: swap the levels of IN1 and IN2.');
    if (notes.length) return status(false, 0.3 + Math.min(0.3, m.fwd / 2) + Math.min(0.3, m.rev / 2), notes);
    const paused = m.pausedFlips > 0;
    return status(true, 1, [paused ? 'Forward, pause, reverse: exactly how real robots do it.'
      : 'Both ways! For the third star stop the motor for a moment (motor(0); delay(500);) before reversing: it halves the current spike.'], paused ? 3 : 2);
  },
});

// ================================================================ 6. An ESP32 from a Li-ion cell, safely
const BATTERY_CODE = `/*
  ESP32-C3 on a Li-ion cell
  -------------------------
  The 18650 cell (3.0-4.2 V) goes into the TP4056 module's B+/B-: the
  module charges it from USB and its protection chip cuts the load off
  before the cell is over-discharged or shorted. The load hangs on OUT+/
  OUT-, through a power switch, into the SuperMini's 5V pin: the board's
  low-dropout regulator makes 3.3 V from it. A cell straight into the
  3V3 pin would kill the ESP32 (more than 3.6 V).
*/
const int LED_PIN = 8;          // the SuperMini's blue LED: on when LOW

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_PIN, LOW);   // short flash: alive
  delay(100);
  digitalWrite(LED_PIN, HIGH);
  delay(900);
  Serial.print("Running on the battery for ");
  Serial.print(millis() / 1000);
  Serial.println(" s");
}
`;
function batteryProject(code, { solution }) {
  return project({
    name: solution ? 'ESP32-C3 on a Li-ion cell' : 'Battery power (start)',
    parts: [
      part('cell', 'cell_18650', -170, 40, { rot: 180, label: '18650 cell' }),
      part('c3', 'esp32c3', 90, 40, { props: { usb: false }, label: 'ESP32-C3 SuperMini' }),
      ...(solution ? [
        part('chg', 'tp4056', -60, 40, { props: { usb: false }, label: 'TP4056 charger' }),
        part('sw', 'power_switch', 10, 40, { label: 'Power switch' }),
      ] : []),
    ],
    wires: solution ? [
      wire('cell.+', 'chg.B+', 'red'),
      wire('cell.-', 'chg.B-', 'black'),
      wire('chg.OUT+', 'sw.A', 'red'),
      wire('sw.B', 'c3.5V', 'red'),
      wire('chg.OUT-', 'c3.GND', 'black'),
    ] : [],
    code: { c3: code },
  });
}

const m06 = defineMission({
  id: 'robo-06', title: 'Power an ESP32 from a Li-ion cell, safely', level: 'intermediate',
  brief: 'Make the ESP32-C3 run from the 18650 cell with its USB cable unplugged. Lithium cells are unforgiving: protect the cell, and give the board a voltage it can take.',
  learn: 'Li-ion voltages (3.0–4.2 V), a TP4056 charger with protection (B+/B− for the cell, OUT+/OUT− for the load), and why the cell goes to the 5V pin (through the regulator), never to 3V3.',
  needs: [
    { type: 'tp4056', n: 1, note: 'TP4056 charger with protection' },
    { type: 'power_switch', n: 1, note: 'optional, for the third star' },
  ],
  goal: 'The board runs for 5 s from the cell through a TP4056, its USB unplugged, with nothing damaged.',
  hints: [
    'Cell + → TP4056 B+, cell − → B−. Only OUT+/OUT− are protected: the load goes there.',
    'TP4056 OUT+ → the SuperMini\'s 5V pin, OUT− → its GND. The board\'s regulator turns 3.0–4.2 V into 3.3 V.',
    'Never connect the cell to the 3V3 pin: 4.2 V is above the ESP32\'s 3.6 V maximum.',
    'Keep the board\'s USB cable unplugged (Inspector → USB cable). For three stars put a power switch in the OUT+ line.',
  ],
  starter: batteryProject(BATTERY_CODE, { solution: false }),
  solution: batteryProject(BATTERY_CODE, { solution: true }),
  fresh: () => ({ runFor: 0 }),
  evaluate(sim, prj, m) {
    const board = boardsOf(prj).find(b => ESP_BOARDS.includes(b.type));
    const cell = devsOf(prj, 'cell_18650')[0];
    if (!board || !cell) return status(false, 0, ['The mission needs the ESP32-C3 and the 18650 cell: restart the mission to get them back.']);
    const chg = devsOf(prj, 'tp4056')[0];
    if (!chg) return status(false, 0.1, ['Add a TP4056 charger module: the cell goes on B+/B−, the board on OUT+/OUT−. It charges the cell safely and cuts off before the cell is over-discharged.']);
    if (!sim.connected({ dev: cell.id, pin: '+' }, { dev: chg.id, pin: 'B+' }) || !sim.connected({ dev: cell.id, pin: '-' }, { dev: chg.id, pin: 'B-' })) {
      return status(false, 0.2, ['Connect the cell to the TP4056: + to B+, − to B−.']);
    }
    const supplyPins = MODULE[board.type].pins.filter(p => p.kind === 'pwr').map(p => p.id);
    const bypass = supplyPins.find(p => sim.connected({ dev: board.id, pin: p }, { dev: chg.id, pin: 'B+' }) || sim.connected({ dev: board.id, pin: p }, { dev: cell.id, pin: '+' }));
    if (bypass) return status(false, 0.3, [`The board's ${bypass} pin hangs straight on the cell, so the protection cannot cut it off. Take the board's supply from the TP4056's OUT+ and OUT−.`]);
    if (board.props?.usb !== false) return status(false, 0.3, [`Unplug the ${board.label}'s USB cable (select it → USB cable off) so it really runs from the cell.`]);
    const power = warned(sim, m, /./, prj.devices.filter(d => MODULE[d.type]?.group === 'Power').map(d => d.id));
    if (power.length) return status(false, 0.4, [`${power[0].msg} ${power[0].fix || ''}`.trim()]);
    const running = sim.devices.get(board.id)?.mcu?.state === 'running';
    m.runFor = running ? m.runFor + m.dt : 0;
    if (m.runFor < 5) return status(false, 0.5 + m.runFor / 12, [running ? 'The board runs from the cell…' : 'The board is not running: does OUT+ reach its 5V pin and OUT− its GND?']);
    const sw = devsOf(prj, 'power_switch').find(s => ['A', 'B'].some(p => sim.connected({ dev: s.id, pin: p }, { dev: chg.id, pin: 'OUT+' })));
    return status(true, 1, [sw ? 'Running safely from the cell, with a switch to turn it off.'
      : 'Running safely from the cell. For the third star put a power switch between OUT+ and the board.'], sw ? 3 : 2);
  },
});

// ================================================================ 7. An I2C OLED on the ESP32-C3 SuperMini
const OLED_CODE = `/*
  OLED on the ESP32-C3 SuperMini
  ------------------------------
  The SuperMini's I2C pins are GPIO8 (SDA) and GPIO9 (SCL). Both are
  also boot "strapping" pins that must be HIGH at power-up - the OLED
  module's pull-up resistors keep them HIGH, so they are fine for I2C.
  (GPIO8 also drives the blue on-board LED: it glows faintly with I2C.)
*/
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  Wire.begin(8, 9);                       // SDA = GPIO8, SCL = GPIO9
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("OLED not found: check SDA, SCL, VCC and GND");
    while (true) delay(100);
  }
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(2);
  display.setCursor(0, 0);
  display.println("Hello!");
  display.display();
}

void loop() {
  display.fillRect(0, 32, 128, 32, SSD1306_BLACK);   // clear the lower half
  display.setCursor(0, 32);
  display.print(millis() / 1000);                     // seconds since start
  display.print(" s");
  display.display();
  delay(500);
}
`;
const OLED_START = `// The OLED sketch is ready: wire the display to the right pins and run it.
// Wire.begin() with no pins uses the board's default I2C pins.
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  Wire.begin();
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("OLED not found: check SDA, SCL, VCC and GND");
    while (true) delay(100);
  }
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(2);
  display.setCursor(0, 0);
  display.println("Hello!");
  display.display();
}

void loop() {
}
`;
function oledProject(code, { solution }) {
  return project({
    name: solution ? 'OLED on the ESP32-C3' : 'OLED on the ESP32-C3 (start)',
    parts: [
      part('c3', 'esp32c3', -40, 60, { label: 'ESP32-C3 SuperMini' }),
      part('oled', 'oled_ssd1306', 50, 50, { label: 'OLED 128×64' }),
    ],
    wires: solution ? [
      wire('c3.3V3', 'oled.VCC', 'red'),
      wire('c3.GND', 'oled.GND', 'black'),
      wire('c3.GPIO8', 'oled.SDA', 'blue'),
      wire('c3.GPIO9', 'oled.SCL', 'yellow'),
    ] : [],
    code: { c3: code },
  });
}
// lit pixels of a mono display (null when it is off or has none)
function litPixels(dev) {
  const d = dev?.display;
  if (!d || d.kind !== 'mono' || !d.on || !d.data) return 0;
  let n = 0;
  for (let i = 0; i < d.data.length; i++) n += d.data[i] ? 1 : 0;
  return n;
}
const frameHash = dev => {
  const d = dev?.display?.data;
  if (!d) return 0;
  let h = 0;
  for (let i = 0; i < d.length; i++) if (d[i]) h = (h * 31 + i) >>> 0;
  return h;
};
// the sketch's Wire.begin(sda, scl) pins (or the board's defaults)
function i2cPins(code, type) {
  const m = /Wire\s*\.\s*begin\s*\(\s*(\d+)\s*,\s*(\d+)/.exec(stripComments(code));
  if (m) return { sda: +m[1], scl: +m[2] };
  return type === 'esp32c3' ? { sda: 8, scl: 9 } : null;
}

const m07 = defineMission({
  id: 'robo-07', title: 'An I2C OLED on the ESP32-C3 SuperMini', level: 'intermediate',
  brief: 'The sketch is ready; the display stays dark until it is wired to the right pins. The SuperMini is tiny and its pins are not where an ESP32 DevKit has them.',
  learn: 'I2C (SDA data, SCL clock, a 7-bit address — 0x3C for these OLEDs), the ESP32-C3\'s default I2C pins (GPIO8/GPIO9), strapping pins, and Wire.begin(sda, scl) for other pins.',
  needs: [{ type: 'oled_ssd1306', n: 1, note: 'SSD1306 OLED, 128×64, I2C' }],
  goal: 'The OLED shows the text, wired to the pins the sketch uses.',
  hints: [
    'OLED VCC → 3V3, GND → GND.',
    'Wire.begin() on the ESP32-C3 uses SDA = GPIO8 and SCL = GPIO9.',
    'Any other free pins work too if you name them: Wire.begin(SDA_PIN, SCL_PIN).',
    'For three stars show something that changes, for example the seconds since start.',
  ],
  starter: oledProject(OLED_START, { solution: false }),
  solution: oledProject(OLED_CODE, { solution: true }),
  fresh: () => ({ frames: new Set(), litFor: 0 }),
  sample(sim, m) {
    const o = devsOf(m.prj, 'oled_ssd1306')[0];
    const dev = o && sim.devices.get(o.id);
    if (dev && litPixels(dev) >= 20 && m.frames.size < 8) m.frames.add(frameHash(dev));
  },
  evaluate(sim, prj, m) {
    const o = devsOf(prj, 'oled_ssd1306')[0], board = boardsOf(prj)[0];
    if (!o || !board) return status(false, 0, ['The mission needs the ESP32-C3 and the OLED: restart the mission to get them back.']);
    if (board.type !== 'esp32c3') return status(false, 0.05, ['This mission is about the ESP32-C3 SuperMini: use that board.']);
    const dev = sim.devices.get(o.id);
    if (!dev?.status?.powered) return status(false, 0.15, ['The OLED has no power: VCC → 3V3 and GND → GND.']);
    const lit = litPixels(dev);
    if (lit < 20) {
      const want = i2cPins(prj.code?.[board.id], board.type);
      const on = pin => (sim.netOf(o.id, pin)?.pins || []).find(x => x.dev === board.id)?.pin;
      const sda = on('SDA'), scl = on('SCL');
      const notes = [];
      if (!sda || !scl) notes.push(`Wire the OLED's SDA and SCL to the board: the sketch uses SDA = GPIO${want?.sda ?? 8} and SCL = GPIO${want?.scl ?? 9}.`);
      else if (want && (sda !== `GPIO${want.sda}` || scl !== `GPIO${want.scl}`)) notes.push(`SDA is on ${sda} and SCL on ${scl}, but the sketch talks I2C on GPIO${want.sda} (SDA) and GPIO${want.scl} (SCL). Move the wires, or name your pins: Wire.begin(${sda.replace('GPIO', '')}, ${scl.replace('GPIO', '')}).`);
      else notes.push('The display stays dark. Is the sketch running, and does it call display.display() after drawing?');
      return status(false, 0.4, notes);
    }
    m.litFor += m.dt;
    if (m.litFor < 1) return status(false, 0.8, ['The display is on…']);
    const live = m.frames.size >= 2;
    return status(true, 1, [live ? 'The OLED shows live values over I2C.'
      : 'The OLED works. For the third star show something that changes, like the seconds since start.'], live ? 3 : 2);
  },
});

// ================================================================ 8. Read an MPU6050 and show the tilt
const TILT_SOLUTION = exampleProject('tilt-meter');
const TILT_START = `// The OLED works (mission 7). Wire the MPU6050 to the same I2C pins and
// print the tilt in degrees, for example: Serial.println(pitch);
// pitch = atan2(-ax, sqrt(ay*ay + az*az)), roll = atan2(ay, az) (radians: * 180 / PI)
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 oled(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  Wire.begin(6, 7);                      // SDA = GPIO 6, SCL = GPIO 7
  oled.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setCursor(0, 0);
  oled.println("TILT METER");
  oled.display();
}

void loop() {
}
`;
const tiltStarter = (() => {
  const p = exampleProject('tilt-meter');
  dropWires(p, ['imu.VCC', 'imu.GND', 'imu.SDA', 'imu.SCL']);
  p.wires.push(...[
    wire('c3.3V3', 'oled.VCC', 'red'), wire('c3.GND', 'oled.GND', 'black'), wire('c3.GPIO6', 'oled.SDA', 'blue'), wire('c3.GPIO7', 'oled.SCL', 'yellow'),
  ].map((w, i) => ({ id: 'w' + (p.wires.length + i + 1), ...w })));
  p.env = { imu: { ax: 0, ay: 0, az: 1 } };
  p.name = 'Tilt meter (start)';
  p.code = { c3: TILT_START };
  return p;
})();

const m08 = defineMission({
  id: 'robo-08', title: 'Read an MPU6050 and show the tilt', level: 'intermediate',
  brief: 'Turn the accelerometer into a tilt meter: at rest it measures gravity, and the direction of gravity tells how far it leans.',
  learn: 'Several I2C devices on one bus, reading an accelerometer, atan2 for angles, and smoothing noisy readings.',
  needs: [{ type: 'mpu6050', n: 1, note: 'MPU6050 (GY-521), already on the bench' }],
  goal: 'The Serial Monitor shows the tilt in degrees (±3°) at two different tilts.',
  hints: [
    'MPU6050 VCC → 3V3, GND → GND, SDA → GPIO6, SCL → GPIO7 (the same bus as the OLED).',
    '#include <Adafruit_MPU6050.h>, then mpu.begin() and mpu.getEvent(&a, &g, &t): a.acceleration.x/y/z are in m/s².',
    'pitch = atan2(-ax, sqrt(ay*ay + az*az)) * 180 / PI; roll = atan2(ay, az) * 180 / PI; then Serial.println(pitch);',
    'Tilt the sensor: in the Inspector set Acceleration X to 0.5 g (about −27° pitch) or Y to 0.5 g.',
    'For three stars show the angle on the OLED too.',
  ],
  starter: tiltStarter,
  solution: TILT_SOLUTION,
  fresh: () => ({ matched: [], oledFrames: new Set() }),
  evaluate(sim, prj, m) {
    const imu = devsOf(prj, 'mpu6050')[0], board = boardsOf(prj)[0];
    if (!imu || !board) return status(false, 0, ['The mission needs the board and the MPU6050: restart the mission to get them back.']);
    const dev = sim.devices.get(imu.id);
    if (!dev?.status?.powered) return status(false, 0.1, ['The MPU6050 has no power: VCC → 3V3 and GND → GND.']);
    const e = dev.env || {}, ax = e.ax ?? 0, ay = e.ay ?? 0, az = e.az ?? 1;
    const pitch = deg(Math.atan2(-ax, Math.hypot(ay, az))), roll = deg(Math.atan2(ay, az)), tilt = deg(Math.acos(Math.max(-1, Math.min(1, az / (Math.hypot(ax, ay, az) || 1)))));
    const lines = (sim.serial(board.id)?.text || '').split('\n').slice(-4, -1).join(' ');
    const nums = (lines.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    const hit = nums.some(v => [pitch, roll, tilt].some(a => Math.abs(a) >= 5 && Math.abs(v - a) <= 3));    // a level sensor proves nothing
    const oled = devsOf(prj, 'oled_ssd1306')[0];
    if (hit && !m.matched.some(x => Math.abs(x.pitch - pitch) < 10 && Math.abs(x.roll - roll) < 10)) {
      m.matched.push({ pitch, roll });
      if (oled) m.oledFrames.add(frameHash(sim.devices.get(oled.id)));
    }
    const leaning = m.matched.some(x => Math.max(Math.abs(x.pitch), Math.abs(x.roll)) >= 15);
    if (m.matched.length < 2 || !leaning) {
      if (!nums.length) return status(false, 0.25, ['Print the tilt angle on the Serial Monitor, for example Serial.println(pitch);']);
      if (Math.max(Math.abs(pitch), Math.abs(roll)) < 5) return status(false, 0.3 + m.matched.length * 0.2, ['Tilt the sensor: in the Inspector set Acceleration X or Y to about 0.5 g (and Z to about 0.87 g).']);
      if (!hit) return status(false, 0.35, [`The sensor leans ${pitch.toFixed(0)}° (pitch) / ${roll.toFixed(0)}° (roll), but the Serial Monitor shows something else. Angles in degrees: atan2(…) * 180 / PI.`]);
      return status(false, 0.6, [leaning ? 'Right angle! Now tilt the sensor to a second, clearly different angle (for example Acceleration X −0.5 g, or Y 0.5 g).' : 'Right angle! Now tilt the sensor a lot (Inspector → Acceleration X or Y about 0.5 g) and watch the reading follow.']);
    }
    const shown = oled && m.oledFrames.size >= 2 && litPixels(sim.devices.get(oled.id)) > 20;
    return status(true, 1, [shown ? 'A real tilt meter: the angle follows the sensor on the Serial Monitor and the OLED.'
      : 'The angle follows the sensor. For the third star show it on the OLED as well.'], shown ? 3 : 2);
  },
});

// ================================================================ 9. A 4-axis arm lifts a cube without stalling
// The 4-axis arm example without its OLED, and with a sketch that only follows the knobs: lifting the cube is the
// player's job (the example's sketch would do it by itself).
const ARM_KNOBS_CODE = `/*
  4-axis robotic arm steered by four knobs
  ----------------------------------------
  Turn a knob and its joint follows: base (A0), shoulder (A1), elbow (A2)
  and gripper (A3). Open the gripper, lower the arm over the cube, close
  the gripper (about 78: the jaws touch the 25 mm cube at 75) and lift.

  Every knob reading is smoothed, and each joint chases its knob with a
  limited speed and acceleration, so the arm glides instead of jerking.
  Big servos draw amps whenever they lurch: moving gently keeps the whole
  arm within what its supply can give.

  The servos need their own 5-6 V supply (not the Uno's 5 V pin), with
  its GND joined to the Uno's GND.
*/
#include <Servo.h>

const int JOINTS = 4;
const char* const NAME[JOINTS] = {"base", "shoulder", "elbow", "grip"};
const byte SERVO_PIN[JOINTS] = {3, 5, 6, 9};
const byte KNOB_PIN[JOINTS] = {A0, A1, A2, A3};

// Safe travel of each joint in degrees. Gripper: 30 = wide open, 120 = closed.
const int MIN_DEG[JOINTS] = {0, 15, 30, 30};
const int MAX_DEG[JOINTS] = {180, 165, 170, 120};
// Pulse range: MG996R 500-2500 us, SG90 (gripper) 500-2400 us.
const int PULSE_MIN[JOINTS] = {500, 500, 500, 500};
const int PULSE_MAX[JOINTS] = {2500, 2500, 2500, 2400};
// Top speed (degrees/s) and acceleration (degrees/s per s) of each joint.
const float SPEED[JOINTS] = {60, 60, 60, 150};
const float ACCEL[JOINTS] = {150, 150, 150, 600};

Servo joint[JOINTS];
float knob[JOINTS];              // smoothed knob readings, 0..1023
float angle[JOINTS];             // the angle each servo is told
float vel[JOINTS];               // how fast each joint moves now
unsigned long lastLoop = 0, lastReport = 0;

float knobAngle(int j) {
  return MIN_DEG[j] + (MAX_DEG[j] - MIN_DEG[j]) * knob[j] / 1023.0;
}

void setup() {
  Serial.begin(9600);
  for (int j = 0; j < JOINTS; j++) {
    knob[j] = analogRead(KNOB_PIN[j]);
    angle[j] = knobAngle(j);
    joint[j].attach(SERVO_PIN[j], PULSE_MIN[j], PULSE_MAX[j]);
    joint[j].write(round(angle[j]));    // straight away: no jump to 90 first
    delay(250);                         // wake the servos one at a time: smaller current peak
  }
  Serial.println("Arm ready: turn the knobs.");
  lastLoop = millis();
}

void loop() {
  float dt = (millis() - lastLoop) / 1000.0;
  lastLoop = millis();
  for (int j = 0; j < JOINTS; j++) {
    knob[j] += (analogRead(KNOB_PIN[j]) - knob[j]) * 0.25;            // moving average
    float want = constrain((knobAngle(j) - angle[j]) * 4, -SPEED[j], SPEED[j]);
    vel[j] += constrain(want - vel[j], -ACCEL[j] * dt, ACCEL[j] * dt);
    angle[j] += vel[j] * dt;
    joint[j].write(round(angle[j]));
  }
  if (millis() - lastReport >= 250) {   // four reports a second, for the Serial Plotter
    lastReport = millis();
    for (int j = 0; j < JOINTS; j++) {
      Serial.print(NAME[j]);
      Serial.print(':');
      Serial.print(round(angle[j]));
      Serial.print(j < JOINTS - 1 ? ',' : '\\n');
    }
  }
  delay(20);
}
`;
const ARM4_SOLUTION = (() => {
  const p = keepParts(exampleProject('arm-4dof-knobs'), EXAMPLES.find(e => e.id === 'arm-4dof-knobs').project.devices.map(d => d.id).filter(id => id !== 'oled'));
  p.name = '4-axis arm lifts the cube';
  p.code = { uno: ARM_KNOBS_CODE };
  return p;
})();
const arm4Starter = (() => {
  const p = keepParts(structuredClone(ARM4_SOLUTION), ARM4_SOLUTION.devices.map(d => d.id).filter(id => !['bat', 'sw', 'ubec', 'rail', 'cap'].includes(id)));
  p.name = '4-axis arm (start)';
  return p;
})();

const m09 = defineMission({
  id: 'robo-09', title: 'A 4-axis arm lifts the cube without stalling', level: 'advanced',
  brief: 'The knobs and the sketch are ready, but the arm\'s four servos have no power yet. Choose a supply that can feed three big MG996R servos and a gripper, then use the knobs to pick up the cube and lift it.',
  learn: 'Sizing a servo supply (an MG996R can draw 2.5 A when it strains), a bulk capacitor for current peaks, a common ground, and moving joints gently.',
  needs: [
    { type: 'lipo_2s', n: 1, note: '2S LiPo (or a 5 V adapter of at least 5 A)' },
    { type: 'ubec', n: 1, note: 'UBEC 5 V 3 A, with the LiPo' },
    { type: 'power_rail', n: 1, note: 'to share the servo supply' },
    { type: 'capacitor', n: 1, note: '1000 µF across the servo supply' },
  ],
  goal: 'Lift the cube at least 4 cm off the table and hold it for a second, with no shoulder, elbow or base servo stalling and no brownout.',
  hints: [
    'LiPo + → switch → UBEC IN+, LiPo − → UBEC IN−. UBEC OUT → the rail; every servo\'s red and brown wire on the rail.',
    'Join the rail\'s GND to a GND pin of the Uno, and put a 1000 µF capacitor across the rail (+ to +).',
    'Run, then turn the knobs: open the gripper, lower the shoulder and elbow over the cube, close the gripper, lift.',
    'For three stars add the 1000 µF capacitor and close the gripper just enough to hold the cube (a gripper squeezing too hard stalls).',
  ],
  starter: arm4Starter,
  solution: ARM4_SOLUTION,
  fresh: () => ({ liftFor: 0, stalled: new Set(), maxLift: 0 }),
  sample(sim, m) {
    for (const s of servosOf(m.prj, sim)) if (sim.devices.get(s.id)?.phys?.stalled) m.stalled.add(s.joint || s.id);
  },
  evaluate(sim, prj, m) {
    const arm = devsOf(prj, 'arm_4dof')[0];
    const cube = (prj.world?.objects || []).find(o => o.kind === 'cube');
    if (!arm || !cube) return status(false, 0, ['The mission needs the arm and the cube: restart the mission to get them back.']);
    const servos = servosOf(prj, sim);
    const fromBoard = servos.map(s => boardSupplyOn(sim, prj, ...s.vcc)).find(Boolean);
    if (fromBoard) return status(false, 0.1, [SERVO_ON_BOARD('The arm\'s servos', fromBoard)]);
    const dead = servos.filter(s => (sim.devices.get(s.id)?.state?.vcc ?? 0) < 4);
    if (dead.length) return status(false, 0.15, [`${dead.map(s => s.label).join(', ')} ${dead.length > 1 ? 'have' : 'has'} no power: every servo's red wire to the + of a 5–6 V supply, the brown wire to its −.`]);
    const board = boardsOf(prj)[0];
    if (board && servos.some(s => !commonGround(sim, s.id, board.id))) return status(false, 0.2, ['Join the grounds: connect the servo supply\'s − to a GND pin of the Uno, or the servos cannot read their signal pulses.']);
    const brown = warned(sim, m, /brownout|sagged/i);
    if (brown.length) return status(false, 0.25, [`${brown[0].msg} ${brown[0].fix || ''}`.trim()]);
    const heavy = [...m.stalled].filter(j => j !== 'GRIP');
    if (heavy.length) {
      const who = heavy.map(j => servos.find(s => (s.joint || s.id) === j)?.label || String(j).toLowerCase());
      return status(false, 0.3, [`${who.join(' and ')} stalled: ${heavy.length > 1 ? 'they' : 'it'} strained against a load or a hard stop and drew stall current. Keep the arm inside its safe angles and move gently.`]);
    }
    const ph = sim.devices.get(arm.id)?.phys || {};
    const obj = (sim.phys?.world?.objects || []).find(o => o.id === cube.id);
    const lift = obj ? obj.pos[1] - cube.size[2] / 2 : 0;
    m.maxLift = Math.max(m.maxLift, ph.holding === cube.id ? lift : 0);
    m.liftFor = ph.holding === cube.id && lift >= 40 ? m.liftFor + m.dt : 0;
    if (m.liftFor < 1) {
      const note = ph.holding === cube.id ? `Holding the cube, ${Math.round(Math.max(0, lift) / 10)} cm up: lift it to 4 cm with the shoulder knob.`
        : 'Turn the knobs: open the gripper, bring it down around the cube, close it and lift.';
      return status(false, 0.4 + (ph.holding === cube.id ? 0.3 : 0) + Math.min(0.2, m.maxLift / 200), [note]);
    }
    const cap = devsOf(prj, 'capacitor').some(c => (c.props?.C ?? 0) >= 470e-6 && servos.some(s => sim.connected({ dev: c.id, pin: '+' }, { dev: s.vcc[0], pin: s.vcc[1] })));
    const gentle = !m.stalled.size;
    const notes = ['The arm lifts the cube on a proper supply.'];
    if (!cap) notes.push('For the third star put a 470–1000 µF capacitor across the servo supply.');
    if (!gentle) notes.push('For the third star close the gripper just enough to hold the cube: squeezing harder stalls its servo.');
    return status(true, 1, notes, cap && gentle ? 3 : 2);
  },
});

// ================================================================ 10. Six servos on a PCA9685 with the right supply
const ARM6_SOLUTION = exampleProject('arm-6dof-pca9685');
const arm6Starter = (() => {
  const p = keepParts(exampleProject('arm-6dof-pca9685'), ['arm', 'pca', 'esp', 'oled']);
  p.wires = p.wires.filter(w => w.a.dev !== 'arm' && w.b.dev !== 'arm').map((w, i) => ({ ...w, id: 'w' + (i + 1) }));
  p.name = '6-axis arm (start)';
  return p;
})();

const m10 = defineMission({
  id: 'robo-10', title: 'Six servos on a PCA9685 with the right supply', level: 'advanced',
  brief: 'The ESP32 talks to the PCA9685 servo board over I2C and the pick-and-place sketch is ready. Plug the six servos of the arm into channels 0–5 and give them a supply that can carry them all.',
  learn: 'A PCA9685: 16 servo channels from two I2C wires, its separate logic (VCC) and servo (V+) supplies, and adding up servo currents to size the supply.',
  needs: [{ type: 'psu_5v', n: 1, note: '5 V power supply, 10 A' }],
  goal: 'All six servos hold or move under the sketch\'s control, the arm moves, the servo supply never sags below 4.6 V and nothing browns out.',
  hints: [
    'Each joint\'s three wires go to one channel column: signal → PWMn, red → V+n, brown → GNDn (base = 0, shoulder = 1 … gripper = 5).',
    'The servos are powered through the green screw terminal: 5 V supply + → TV+, − → TGND. VCC (3.3 V from the ESP32) only powers the chip.',
    'Five MG996R can draw over 2 A each when they strain: pick a 5 V supply of 10 A.',
  ],
  starter: arm6Starter,
  solution: ARM6_SOLUTION,
  fresh: () => ({ range: {}, driven: new Set(), minV: Infinity }),
  sample(sim, m) {
    for (const s of servosOf(m.prj, sim)) {
      const d = sim.devices.get(s.id);
      if (!d?.phys) continue;
      if (d.phys.limp === false) m.driven.add(s.id);
      const r = (m.range[s.id] ||= { lo: Infinity, hi: -Infinity });
      r.lo = Math.min(r.lo, d.phys.angle); r.hi = Math.max(r.hi, d.phys.angle);
      if (sim.time > 0.5 && d.status?.powered) m.minV = Math.min(m.minV, d.state.vcc ?? Infinity);
    }
  },
  evaluate(sim, prj, m) {
    const pca = devsOf(prj, 'pca9685')[0];
    if (!pca) return status(false, 0, ['The mission needs the PCA9685: restart the mission to get it back.']);
    const servos = servosOf(prj, sim);
    const onPca = servos.filter(s => (sim.netOf(...s.sig)?.pins || []).some(x => x.dev === pca.id && /^PWM\d+$/.test(x.pin)));
    if (onPca.length < 6) return status(false, 0.1 + onPca.length * 0.05, [`${onPca.length} of 6 servos are on the PCA9685. Connect each joint's signal wire to a PWM channel (base → PWM0 … gripper → PWM5).`]);
    const fromBoard = onPca.map(s => boardSupplyOn(sim, prj, ...s.vcc)).find(Boolean);
    if (fromBoard) return status(false, 0.3, [SERVO_ON_BOARD('The servos', fromBoard)]);
    const unpowered = onPca.filter(s => (sim.devices.get(s.id)?.state?.vcc ?? 0) < 4);
    if (unpowered.length) return status(false, 0.35, [`${unpowered.length === onPca.length ? 'The servos have' : `${unpowered.length} servos have`} no power. The PCA9685's VCC only feeds its chip: connect a 5 V supply to the screw terminal (TV+ and TGND) and each servo's red/brown wires to V+n/GNDn.`]);
    const brown = warned(sim, m, /brownout|sagged|overloaded/i);
    if (brown.length) return status(false, 0.4, [`${brown[0].msg} ${brown[0].fix || ''}`.trim()]);
    if (m.minV < 4.6) return status(false, 0.45, [`The servo supply dropped to ${m.minV.toFixed(2)} V while the arm moved. Use a 5 V supply that can deliver about 2 A per big servo (10 A for this arm) and short, thick wires.`]);
    const driven = onPca.filter(s => m.driven.has(s.id));
    if (driven.length < 6) return status(false, 0.5 + driven.length * 0.04, [`${driven.length} of 6 servos get control pulses. Is the PCA9685 on I2C (SDA, SCL, VCC 3.3 V, GND) and does the sketch call begin() and setPWMFreq(50) on its PCA9685 object?`]);
    const moved = onPca.filter(s => { const r = m.range[s.id]; return r && r.hi - r.lo >= 10; });
    if (moved.length < 3) return status(false, 0.75, [`${moved.length === 1 ? 'One joint has' : `${moved.length} joints have`} moved so far: let the demo run (or type commands like "B120 S100" in the Serial Monitor).`]);
    const firm = m.minV >= 4.8;
    return status(true, 1, [firm ? `All six servos are under control and the supply holds ${m.minV.toFixed(2)} V or more.`
      : `All six servos are under control. The supply dips to ${m.minV.toFixed(2)} V: for the third star keep it above 4.8 V (thicker wires, a stronger supply).`], firm ? 3 : 2);
  },
});

// ================================================================ 11. The car avoids the walls
const AVOID_SOLUTION = exampleProject('obstacle-car');
const AVOID_START = `// The car is wired: L298N on D5/D7/D8 (left motor) and D6/D9/D4 (right).
// 1. Wire the car's ultrasonic sensor: VCC to 5V, GND to GND, TRIG to D12, ECHO to D11.
// 2. Make the car turn away before it touches a wall.
const int ENA = 5;
const int IN1 = 7;
const int IN2 = 8;
const int ENB = 6;
const int IN3 = 9;
const int IN4 = 4;

void motor(int en, int a, int b, int speed) {   // speed: -255 ... 255
  digitalWrite(a, speed > 0 ? HIGH : LOW);
  digitalWrite(b, speed < 0 ? HIGH : LOW);
  analogWrite(en, abs(speed));
}

void drive(int left, int right) {
  motor(ENA, IN1, IN2, left);
  motor(ENB, IN3, IN4, right);
}

void setup() {
  pinMode(ENA, OUTPUT); pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT);
  pinMode(ENB, OUTPUT); pinMode(IN3, OUTPUT); pinMode(IN4, OUTPUT);
}

void loop() {
  drive(170, 170);          // straight on - for now, right into the wall
}
`;
const avoidStarter = (() => {
  const p = exampleProject('obstacle-car');
  dropWires(p, ['car.US_VCC', 'car.US_GND', 'car.US_TRIG', 'car.US_ECHO']);
  p.name = 'Wall-avoiding car (start)';
  p.code = { uno: AVOID_START };
  return p;
})();

// car pose bookkeeping shared by missions 11 and 12; a jump of more than 10 cm between two samples means the car was
// put back at its start: a new attempt. The car counts as moving from the first time it goes faster than 2 cm/s.
function trackCar(sim, m, car, over) {
  const ph = sim.devices.get(car.id)?.phys;
  if (!ph?.pose) return null;
  const t = sim.time;
  if (m.prev && Math.hypot(ph.pose.x - m.prev.x, ph.pose.z - m.prev.z) > 100) over();
  if (m.prev) {
    const d = Math.hypot(ph.pose.x - m.prev.x, ph.pose.z - m.prev.z), dt = t - m.prev.t;
    m.path += d;
    let dh = ph.pose.heading - m.prev.heading;
    dh = ((dh + 540) % 360) - 180;
    m.turned += Math.abs(dh);
    if (dt > 0 && d / dt > 20 && m.movingSince === null) m.movingSince = t;
  }
  m.prev = { ...ph.pose, t };
  return ph;
}

const m11 = defineMission({
  id: 'robo-11', title: 'Make the car avoid the walls', level: 'advanced',
  brief: 'The car drives, but it is blind and runs straight into the wall. Wire its ultrasonic sensor and teach it to turn away in time.',
  learn: 'An HC-SR04: a 10 µs trigger pulse, pulseIn on ECHO, distance = time × 0.0343 / 2 (cm), and a simple reactive behaviour.',
  needs: [{ type: 'hcsr04', n: 1, note: 'the ultrasonic sensor on the car\'s front' }],
  goal: 'Drive for 15 s and at least 1.5 m, turning away from walls without ever touching one.',
  hints: [
    'Sensor: VCC → 5V, GND → GND, TRIG → D12, ECHO → D11.',
    'digitalWrite(TRIG, HIGH); delayMicroseconds(10); digitalWrite(TRIG, LOW); long us = pulseIn(ECHO, HIGH, 30000); float cm = us * 0.0343 / 2;',
    'If cm is between 1 and 25: stop, back up a little and turn; otherwise drive on. (pulseIn returns 0 when there is no echo: treat that as "far".)',
    'The sensor sees only a narrow cone straight ahead, and a wall met at a slant reflects the sound away: weave gently left and right while cruising (e.g. drive(170 + 80, 170 - 80), swapping sides every 0.4 s) so the cone sweeps the whole width of the car.',
  ],
  starter: avoidStarter,
  solution: AVOID_SOLUTION,
  fresh: () => ({ prev: null, path: 0, turned: 0, bumps: 0, bumped: null, movingSince: null, bumpAt: null }),
  sample(sim, m, over) {
    const car = devsOf(m.prj, 'car_2wd', 'car_4wd')[0];
    const ph = car && trackCar(sim, m, car, over);
    if (!ph) return;
    if (ph.bumped && m.bumped === false) { m.bumps++; m.bumpAt ??= sim.time; }      // touching already at the start does not count
    m.bumped = !!ph.bumped;
  },
  evaluate(sim, prj, m) {
    const car = devsOf(prj, 'car_2wd', 'car_4wd')[0];
    if (!car) return status(false, 0, ['The mission needs the car: restart the mission to get it back.']);
    if (m.bumps) return status(false, 0.3, [`The car hit a wall after ${(m.bumpAt - m.since).toFixed(1)} s. Is the ultrasonic sensor wired (VCC → 5V, GND, TRIG → D12, ECHO → D11)? The sketch turns away when something is closer than 25 cm. Then put the car back (the button above the 3D view) and run again.`]);
    const echo = (sim.netOf(car.id, 'US_ECHO')?.pins || []).some(x => boardsOf(prj).some(b => b.id === x.dev));
    const notes = [];
    if (!echo) notes.push('Wire the ultrasonic sensor: VCC → 5V, GND → GND, TRIG → D12, ECHO → D11.');
    const driving = m.movingSince === null ? 0 : sim.time - m.movingSince;
    if (m.movingSince === null && sim.time > 3) notes.push('The car is not moving: is the battery switch on, and does loop() drive the motors?');
    const pass = driving >= 15 && m.path >= 1500 && m.turned >= 90;
    if (!pass) {
      if (!notes.length) notes.push(`No bumps so far: ${(m.path / 1000).toFixed(1)} m in ${driving.toFixed(0)} s…`);
      return status(false, 0.35 + Math.min(0.3, driving / 50) + Math.min(0.25, m.path / 6000), notes);
    }
    const long = driving >= 30 && m.path >= 3000;
    return status(true, 1, [long ? 'A careful driver: 30 s and more than 3 m without touching a wall.'
      : 'No bumps! For the third star keep it going for 30 s and 3 m.'], long ? 3 : 2);
  },
});

// ================================================================ 12. Follow the line
const LINE_SOLUTION = exampleProject('line-follower');
const LINE_START = `// The car is wired to the TB6612FNG: motor A = left, motor B = right.
// 1. Wire the three line sensors: VCC to 3V3, GND to GND, L/C/R outputs to GPIO34, GPIO35, GPIO4.
//    Each output reads LOW over the black line and HIGH over the white floor.
// 2. Steer so the centre sensor stays on the line.
const int PWMA = 25;
const int AIN1 = 26;
const int AIN2 = 27;
const int PWMB = 14;
const int BIN1 = 33;
const int BIN2 = 32;
const int STBY = 13;

void motor(int pwm, int in1, int in2, int speed) {   // speed: -255 ... 255
  digitalWrite(in1, speed > 0 ? HIGH : LOW);
  digitalWrite(in2, speed < 0 ? HIGH : LOW);
  analogWrite(pwm, abs(speed));
}

void drive(int left, int right) {
  motor(PWMA, AIN1, AIN2, left);
  motor(PWMB, BIN1, BIN2, right);
}

void setup() {
  pinMode(AIN1, OUTPUT); pinMode(AIN2, OUTPUT);
  pinMode(BIN1, OUTPUT); pinMode(BIN2, OUTPUT);
  pinMode(STBY, OUTPUT);
  digitalWrite(STBY, HIGH);          // wake the driver
}

void loop() {
  drive(120, 120);                   // straight on - it will leave the line at the first curve
}
`;
const lineStarter = (() => {
  const p = exampleProject('line-follower');
  dropWires(p, ['car.LS_VCC', 'car.LS_GND', 'car.LS_L', 'car.LS_C', 'car.LS_R']);
  p.name = 'Line follower (start)';
  p.code = { esp: LINE_START };
  return p;
})();

// nearest point of a polyline: { dist, s (arc length), len (total) }
function onTrack(track, x, z) {
  const pts = track.points, n = pts.length, segs = track.closed ? n : n - 1;
  let best = { dist: Infinity, s: 0 }, s0 = 0;
  for (let i = 0; i < segs; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n];
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1e-9;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (L * L)));
    const d = Math.hypot(ax + u * dx - x, az + u * dz - z);
    if (d < best.dist) best = { dist: d, s: s0 + u * L };
    s0 += L;
  }
  return { ...best, len: s0 };
}
const OFF_LINE_MM = 70;

const m12 = defineMission({
  id: 'robo-12', title: 'Follow the line', level: 'advanced',
  brief: 'The car sits on a black line. Wire its three reflectance sensors and steer it round the whole track.',
  learn: 'Infrared reflectance sensors (black absorbs, white reflects), steering from three sensors, and keeping speed low enough to make the curves.',
  needs: [{ type: 'ir_line', n: 3, note: 'the car\'s line sensors (left, centre, right)' }],
  goal: 'One full lap without the car leaving the line.',
  hints: [
    'Line sensors: VCC → 3V3, GND → GND, L → GPIO34, C → GPIO35, R → GPIO4. Over the line they read LOW.',
    'Centre on the line: drive straight. Left sensor on the line: the line is to the left, slow the left wheel. Right sensor: slow the right wheel.',
    'If no sensor sees the line, keep turning the way you last turned to find it again.',
    'Not too fast: about 120–170 of 255 makes the curves. For three stars finish the lap within 15 s.',
  ],
  starter: lineStarter,
  solution: LINE_SOLUTION,
  fresh: () => ({ prev: null, path: 0, turned: 0, movingSince: null, prevS: null, progress: 0, maxOff: 0, offAt: null, lapAt: null }),
  sample(sim, m, over) {
    const car = devsOf(m.prj, 'car_2wd', 'car_4wd')[0], track = m.prj.world?.track;
    const ph = car && track?.points?.length >= 3 && trackCar(sim, m, car, over);
    if (!ph || m.offAt !== null) return;
    const p = onTrack(track, ph.pose.x, ph.pose.z);
    if (m.prevS !== null) {
      let ds = p.s - m.prevS;
      if (track.closed) ds = ((ds + 1.5 * p.len) % p.len) - p.len / 2;
      m.progress += ds;
    }
    m.prevS = p.s;
    m.maxOff = Math.max(m.maxOff, p.dist);
    if (p.dist > OFF_LINE_MM) m.offAt = sim.time;
    if (m.lapAt === null && Math.abs(m.progress) >= p.len) m.lapAt = sim.time;
  },
  evaluate(sim, prj, m) {
    const car = devsOf(prj, 'car_2wd', 'car_4wd')[0], track = prj.world?.track;
    if (!car || !(track?.points?.length >= 3)) return status(false, 0, ['The mission needs the car and the track: restart the mission to get them back.']);
    const len = onTrack(track, 0, 0).len;
    if (m.offAt !== null) return status(false, 0.3 + Math.min(0.4, Math.abs(m.progress) / len), [`The car left the line after ${(m.offAt - m.since).toFixed(1)} s (${Math.round(Math.abs(m.progress) / 10)} cm along the track). Are all three line sensors wired (3V3, GND, L → GPIO34, C → GPIO35, R → GPIO4), with left and right not swapped? Then put the car back (the button above the 3D view) and run again.`]);
    const sensors = ['LS_L', 'LS_C', 'LS_R'].filter(p => (sim.netOf(car.id, p)?.pins || []).some(x => boardsOf(prj).some(b => b.id === x.dev)));
    if (sensors.length < 3) return status(false, 0.15, ['Wire the three line sensors: VCC → 3V3, GND → GND, L → GPIO34, C → GPIO35, R → GPIO4.']);
    if (m.lapAt === null) {
      return status(false, 0.3 + Math.min(0.6, Math.abs(m.progress) / len * 0.6), [m.movingSince === null && sim.time > 3
        ? 'The car is not moving: battery switch on, STBY HIGH, PWM on PWMA/PWMB?' : `On the line: ${Math.round(Math.abs(m.progress) / len * 100)} % of a lap…`]);
    }
    const lapTime = m.lapAt - (m.movingSince ?? 0);
    const quick = lapTime <= 15;
    return status(true, 1, [quick ? `A clean lap in ${lapTime.toFixed(1)} s.`
      : `A clean lap in ${lapTime.toFixed(1)} s. For the third star make it within 15 s.`], quick ? 3 : 2);
  },
});

// ================================================================ 13. Balance the robot for 10 s
const BALANCE_SOLUTION = exampleProject('balance-bot');
const BALANCE_START = `// The balancing robot is wired: MPU6050 on I2C (GPIO21/22), DRV8833 on GPIO25/26 (left) and 27/14 (right).
// Read the tilt, and drive the wheels under the robot to keep it upright (a PID controller).
#include <Wire.h>

const int L_IN1 = 25;
const int L_IN2 = 26;
const int R_IN1 = 27;
const int R_IN2 = 14;

// speed -255 ... 255 for both wheels (positive drives towards the way the robot leans forward)
void wheels(int speed) {
  int s = constrain(abs(speed), 0, 255);
  analogWrite(L_IN1, speed > 0 ? s : 0);
  analogWrite(L_IN2, speed < 0 ? s : 0);
  analogWrite(R_IN1, speed > 0 ? s : 0);
  analogWrite(R_IN2, speed < 0 ? s : 0);
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  Wire.beginTransmission(0x68);      // wake the MPU6050 up
  Wire.write(0x6B);
  Wire.write(0);
  Wire.endTransmission();
}

void loop() {
  // 1. read the accelerometer and gyro (registers 0x3B...)
  // 2. angle = 0.99 * (angle + rate * dt) + 0.01 * accelAngle
  // 3. estimate the wheel speed from the last command: speed += (pwm * 4.0 - speed) * dt / 0.035;  (mm/s)
  // 4. wheels(Kp * angle + Kd * rate + Kv * speed);
}
`;
const balanceStarter = (() => {
  const p = exampleProject('balance-bot');
  p.name = 'Balancing robot (start)';
  p.code = { esp: BALANCE_START };
  return p;
})();

const m13 = defineMission({
  id: 'robo-13', title: 'Balance the robot for 10 seconds', level: 'advanced',
  brief: 'The two-wheeled robot is built and wired. Write the controller that keeps it upright: when it leans, drive the wheels under it.',
  learn: 'Fusing an accelerometer and a gyro with a complementary filter, and a controller that reacts to the lean (P), to how fast it falls (D) and to how fast the wheels roll, and tuning it.',
  needs: [],
  goal: 'The robot stays upright for 10 s after the sketch starts.',
  hints: [
    'Read raw registers for a quick start: accel X/Y/Z at 0x3B, gyro X at 0x43 (±500 °/s → 65.5 per °/s after writing 0x08 to register 0x1B).',
    'accelAngle = atan2(-ay, az) * 180 / PI; angle = 0.99 * (angle + rate * dt) + 0.01 * accelAngle;',
    'pwm = Kp × angle + Kd × rate + Kv × speed, starting with Kp ≈ 55, Kd ≈ 5 and Kv ≈ 0.85. The wheel encoders are not wired in this build, so estimate the speed (mm/s) from the command: speed += (pwm × 4 − speed) × dt / 0.035. Without the speed term the robot runs off and falls; if it runs away from the lean instead of under it, flip the sign.',
    'Loop fast (every 5 ms), cap the PWM at 190 (6 V for the 6 V motors) and give up (motors off) beyond 40°. For three stars keep the lean under 5° and stay within 30 cm: add Kx × distance (distance += speed × dt) with Kx ≈ 0.5.',
  ],
  starter: balanceStarter,
  solution: BALANCE_SOLUTION,
  fresh: () => ({ startT: null, fellAt: null, maxTilt: 0, start: null, drift: 0, down: null, lying: false }),
  sample(sim, m, over) {
    const bot = devsOf(m.prj, 'balance_bot')[0], board = boardsOf(m.prj)[0];
    const ph = bot && sim.devices.get(bot.id)?.phys;
    if (!ph || !board) return;
    if (m.down && !ph.fallen) over();                                 // stood back up: a new attempt
    if (m.down === null && ph.fallen) {
      // down at the first look: the app looks once a second, and a robot without a working controller falls in under
      // a second, so a fall recorded in this run means it fell during this attempt; otherwise it is still lying
      // from an earlier one
      const fell = (sim.events || []).filter(e => e.dev === bot.id && /fell/i.test(e.msg || '') && e.t >= m.from && e.t <= sim.time).pop();
      const boot = sim.devices.get(board.id)?.mcu?.bootAt / 1e6;
      if (fell) { m.fellAt = fell.t; m.startT = Number.isFinite(boot) && boot <= fell.t ? boot : fell.t; }
      else m.lying = true;
    }
    m.down = !!ph.fallen;
    if (m.lying) return;
    if (m.startT === null && sim.devices.get(board.id)?.mcu?.state === 'running') { m.startT = sim.time; m.start = ph.pose ? { ...ph.pose } : null; }
    if (ph.fallen && m.fellAt === null) m.fellAt = sim.time;
    if (m.startT !== null && m.fellAt === null && sim.time - m.startT > 2) m.maxTilt = Math.max(m.maxTilt, Math.abs(ph.tilt || 0));
    if (m.start && ph.pose) m.drift = Math.max(m.drift, Math.hypot(ph.pose.x - m.start.x, ph.pose.z - m.start.z));
  },
  evaluate(sim, prj, m) {
    const bot = devsOf(prj, 'balance_bot')[0];
    if (!bot) return status(false, 0, ['The mission needs the balancing robot: restart the mission to get it back.']);
    if (m.lying) return status(false, 0.1, ['The robot is lying on the floor: stand it back up with the button above the 3D view, then press Reset so the sketch starts fresh.']);
    if (m.fellAt !== null) {
      const up = m.startT === null ? 0 : m.fellAt - m.startT;
      return status(false, 0.2 + Math.min(0.6, up / 15), [`The robot fell over after ${Math.max(0, up).toFixed(1)} s. Check the wiring against the pin list: motors on the right driver outputs (+ and − not swapped), the tilt sensor on SDA and SCL with 3V3 and GND, and both encoders. If you changed the sketch, check the sign of the motor command. Then stand it back up (the button above the 3D view) and press Reset so the sketch starts fresh.`]);
    }
    if (m.startT === null) return status(false, 0.1, ['Run the simulation: the robot balances as soon as the sketch starts.']);
    const up = sim.time - m.startT;
    if (up < 10) return status(false, 0.2 + up / 15, [`Upright for ${up.toFixed(1)} s…`]);
    const steady = m.maxTilt <= 5 && m.drift <= 300;
    return status(true, 1, [steady ? `Balanced for 10 s, leaning at most ${m.maxTilt.toFixed(1)}° and staying within ${Math.round(m.drift / 10)} cm.`
      : `Balanced for 10 s! For the third star keep the lean under 5° (now ${m.maxTilt.toFixed(1)}°) and stay within 30 cm (now ${Math.round(m.drift / 10)} cm).`], steady ? 3 : 2);
  },
});

export const MISSIONS = [m01, m02, m03, m04, m05, m06, m07, m08, m09, m10, m11, m12, m13].map(hardwareFirst);
