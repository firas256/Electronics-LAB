// Robotics Lab — the app controller (APP.md "Controller (A)"). Framework-free like src/game/Game.js: it owns the
// design (CONTRACTS §1), its RoboticsSim, selection and tools, undo/redo, autosave, saved designs, examples,
// missions and the animation loop. React reads it through useRobo() (hooks.js), the three.js scene through direct
// calls and robo.onFrame().
//
// Readings chosen where APP.md leaves room (documented for the other areas):
// - `robo.project` is replaced (never mutated) on every edit, so `prev !== robo.project` means "changed".
// - Every edit method is undoable and emits 'project'. setCode/setTabs are not undoable (the editor keeps its own
//   undo) and emit 'code'; setEnv emits 'tick'; phone settings emit 'phone'.
// - Device ids come from the type ('servo1', 'uno2'); labels from the part name ("SG90 micro servo 2").
// - Wires: both pins must exist, a pin can't be wired to itself and the same pair can't be wired twice. Kit
//   sub-devices can't be wired directly (wire the kit's own pins). Wire colours are automatic until the user picks
//   one (robo.wirePinned): black from a GND pin, red from a supply pin, otherwise the signal colour used least so far.
//   setWireColor('auto') goes back to automatic colours.
// - Breadboards: a module dropped on a breadboard snaps to its holes and is plugged in when all its pins land on free
//   holes (project device `mount = { dev, pins: { pin: hole } }`). Moving or turning a breadboard carries what is
//   plugged into it; deleting it unplugs them.
// - Adding a robot car or balance bot to a plain bench design switches the world to the arena (cars need room).
// - run() compiles every board; if any fails it refuses with the errors (event + toast). Boards whose sketch changed
//   since it was last flashed get the new program (like an upload) — boards without a USB cable too, since Run means
//   "try my design with this code". Stop pauses time; Run again continues. reset() power-cycles (sim.reset());
//   resetWorld() puts robots and objects back where the design has them.
// - Errors inside the simulation never escape: they become an 'error' event with a plain-English message.
// - Autosave: localStorage key 'robotics:autosave' (missions: 'robotics:mission:<id>'), 600 ms after the last edit;
//   'robotics:autosave:meta' remembers which saved design is on the bench, whether it changed since, and which mission
//   was open. Re-entering a mission (or reloading during one) brings its half-built design back; restartMission()
//   starts over from the starter. A mission's loaded solution earns no stars (robo.mission.usedSolution); the build it
//   replaced is kept with the mission (':mine') and restoreMyBuild() puts it back, even after a reload.
// - The compiler sees the sketch tabs merged like the Arduino IDE does (ide/tabs.js): errors name the tab and line.
// - Time: each animation frame steps the simulation by the real time since the last frame, up to 250 ms (a tab in the
//   background gets few frames), within a 45 ms work budget. When it cannot keep up for a while (pace below 0.8 for 3 s),
//   robo.pace says how much slower than real time it runs (the first 1.5 s after Run or Upload don't count: the scene
//   and the boards are starting).
// - Power trouble and damage reported by the simulation become robo.alerts, one per cause with a count (alertFor).
// - Robots that drive carry only what sits on their chassis (scene/layout.js ridersOf). A wire from a robot to a part
//   left on the bench stretches; when it would pull tight (over a 20 cm jumper) a warning says so, once per run.
// - Examples and missions are loaded on first use (robo.loadExamples() / robo.loadMissions() → Promise, or reading
//   robo.examples / robo.missions, which start the load and give [] until it is there; 'ui' and 'mission' are emitted
//   when they arrive). loadExample(id) and startMission(id) are synchronous once their list is loaded, else they
//   return a Promise of the same result.
import { createRoboticsSim, BOARDS, pinLabel } from '../sim/index.js';
import { savedMemory } from '../sim/net/phone.js';
import { pinRef } from '../shared/names.js';
import { MODULE, defaultProps } from '../manifest.js';
import { api as sharedApi, local as sharedLocal } from '../../shared/api.js';
import { mergeTabs, sketchName } from './ide/tabs.js';
import { JUMPER_MM, carried, fitDrop, isBreadboard, isMovingKit, mountable, normRot, ridersOf, rotY, snap, toLocal, toWorld, worldPins } from './scene/layout.js';

export const WIRE_COLORS = ['red', 'black', 'orange', 'yellow', 'green', 'blue', 'purple', 'white', 'grey', 'brown'];
export const WIRE_HEX = {
  red: '#d8342c', black: '#25272b', orange: '#f07a1c', yellow: '#f2c418', green: '#27a24a', blue: '#2a6fd6',
  purple: '#8a4fd0', white: '#eceae4', grey: '#8d9096', brown: '#8a5530',
};
export const SPEEDS = [0.1, 0.25, 0.5, 1, 2];
export const AUTOSAVE_KEY = 'robotics:autosave';
const UNDO_MAX = 100;
const TICK_S = 0.1;
const MISSION_S = 1;
const TETHER_S = 0.25;          // how often running robots are checked for wires pulled tight
const CATCHUP_S = 0.25;         // a late frame steps up to this much time…
const STEP_BUDGET_MS = 45;      // …but stops stepping after this much work, so a slow machine stays responsive
const CHUNK_S = 0.05;           // sim.step() takes at most 50 ms per call
const PACE_GRACE_S = 1.5;       // real seconds after Run/Upload that robo.pace ignores (first frames, boards booting)
const PACE_WIN_S = 0.5;         // the pace is measured over windows of this much real time
const PACE_SLOW = 0.8;          // the "slower than real time" note shows after the pace stays below this…
const PACE_SLOW_S = 3;          // …for this many real seconds (opening a panel, a short stall: no note)…
const PACE_FINE = 0.9;          // …and goes once it is back at this or better…
const PACE_FINE_S = 1;          // …for this long
const SETTLE_S = 1e-6;          // the step that hands a changed setting to a stopped simulation
const NO_PHONE = Object.freeze({});
const ONE_SHOT_ENV = new Set(['push']);   // inputs that act once (a shove): sent to the simulation, never saved in project.env
const NONE = Object.freeze([]);
const PACE_OK = Object.freeze({ factor: 1, slow: false, note: null });
const MISSION_PREFIX = 'robotics:mission:';
const LOAD_RETRY_S = [2, 5, 15, 30, 60];   // a list that failed to load is tried again on read after these waits
const ALERT_MAX = 4;            // power and damage alerts shown at once (the oldest goes first)
const ALERT_MS = { bad: 9000, warn: 6000 };   // how long an alert stays after the last report merged into it
const ALERT_MUTE_MS = 4000;     // after the user dismisses an alert, more of the same cause stay quiet this long
// runtime events about power trouble (brownout, a sagging supply, a tripped fuse, a USB port that cut the power):
// alerts, merged by supply. Warnings and errors both count ("The USB fuse on the Arduino Uno tripped …" is an error).
const POWER_RE = /brown-?out|sagged|dipped|\bfuse\b[^.:]*\b(tripped|blew|blown)\b|polyfuse|thermal shutdown|cut the power/i;

// the lab's examples and missions, imported on first use (they are a large part of the lab's code)
const importExamples = () => Promise.all([import('./examples/index.js'), import('./examples/wireless.js')])
  .then(([a, b]) => [...a.EXAMPLES, ...b.WIRELESS_EXAMPLES]);
const importMissions = () => Promise.all([import('./missions.js'), import('./missions-wireless.js')])
  .then(([a, b]) => [...a.MISSIONS, ...b.WIRELESS_MISSIONS]);
const FRESH_STATUS = () => ({ pass: false, progress: 0, notes: [], stars: 0 });

export const BLANK_SKETCH = `void setup() {
  // runs once when the board powers up or resets

}

void loop() {
  // runs over and over again

}
`;

const clone = o => JSON.parse(JSON.stringify(o));
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
// what "unsaved changes" compares: the design itself, not control positions (env) or phone app settings
const designSig = p => JSON.stringify([p.name, p.devices, p.wires, p.code, p.tabs || null, p.world]);
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + ':' + str.length;
}
const isObj = o => !!o && typeof o === 'object' && !Array.isArray(o);
const finite = (v, d = 0) => (Number.isFinite(+v) ? +v : d);

// "Robotic arm, 4 axes (base, shoulder…)" → "Robotic arm, 4 axes"
export function shortName(type) {
  const n = MODULE[type]?.name || type;
  return n.replace(/\s*\([^)]*\)/g, '').replace(/\s{2,}/g, ' ').trim() || n;
}
// 'servo_sg90' → servo1, servo2…; a prefix ending in a digit gets an underscore (esp32_1, mpu6050_2)
const idPrefix = type => (type.split('_')[0].replace(/[^a-z0-9]/gi, '') || 'dev').toLowerCase();
const idFor = (type, k) => { const p = idPrefix(type); return /\d$/.test(p) ? `${p}_${k}` : p + k; };
const isMcu = type => !!MODULE[type]?.mcu;

// "LED · Anode (+, long)", "Resistor · pin 1", "Potentiometer 2 · pin 3 (end)", "Arduino Uno R3 · 5V" — a pin named
// for people (a label that is a bare pin number, maybe with a note in brackets, gets "pin"), the same everywhere in the
// lab: the shared helpers, re-exported here for the app's own modules
export { pinName, pinRef } from '../shared/names.js';

export function emptyWorld(kind = 'bench') { return { kind, objects: [], obstacles: [], track: null }; }

// A clean design: one board on the bench with an empty sketch.
export function starterProject(board = 'uno') {
  const type = MODULE[board]?.mcu ? board : 'uno';
  const id = idFor(type, 1);
  return {
    version: 1, name: 'My robot',
    devices: [{ id, type, label: shortName(type), props: defaultProps(type), pose: { x: 0, z: 0, rot: 0 }, mount: null }],
    wires: [], code: { [id]: BLANK_SKETCH }, env: {}, world: emptyWorld(),
  };
}

// Make any loaded design safe to use: fill missing fields, drop unknown parts and broken wires.
// → { project, notes: [plain-English strings about what was fixed] }
export function normalizeProject(raw) {
  const notes = [];
  const p = isObj(raw) ? clone(raw) : {};
  const out = {
    ...p, version: 1, name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 80) : 'My robot',
    devices: [], wires: [], code: isObj(p.code) ? p.code : {}, env: isObj(p.env) ? p.env : {},
    world: isObj(p.world) ? { ...emptyWorld(), ...p.world, kind: p.world.kind === 'arena' ? 'arena' : 'bench' } : emptyWorld(),
  };
  if (!Array.isArray(out.world.objects)) out.world.objects = [];
  if (!Array.isArray(out.world.obstacles)) out.world.obstacles = [];
  const ids = new Set();
  for (const d of Array.isArray(p.devices) ? p.devices : []) {
    if (!isObj(d) || !MODULE[d.type]) { notes.push(`A part of an unknown type (${d?.type ?? '?'}) was left out.`); continue; }
    let id = typeof d.id === 'string' && d.id && !d.id.includes('/') ? d.id : '';
    if (!id || ids.has(id)) { let k = 1; while (ids.has(idFor(d.type, k))) k++; id = idFor(d.type, k); }
    ids.add(id);
    const pose = isObj(d.pose) ? { x: finite(d.pose.x), z: finite(d.pose.z), rot: normRot(finite(d.pose.rot)) } : { x: 0, z: 0, rot: 0 };
    out.devices.push({ ...d, id, label: typeof d.label === 'string' && d.label.trim() ? d.label : shortName(d.type), props: { ...defaultProps(d.type), ...(isObj(d.props) ? d.props : {}) }, pose, mount: isObj(d.mount) && d.mount.dev && isObj(d.mount.pins) ? d.mount : null });
  }
  const byId = new Map(out.devices.map(d => [d.id, d]));
  for (const d of out.devices) {
    if (!d.mount) continue;
    const bb = byId.get(d.mount.dev);
    const ok = bb && isBreadboard(bb.type) && Object.entries(d.mount.pins).every(([pin, hole]) => MODULE[d.type].pinMap[pin] && MODULE[bb.type].pinMap[hole]);
    if (!ok) { d.mount = null; notes.push(`${d.label} was unplugged from a breadboard that is not there.`); }
  }
  const pinOk = e => isObj(e) && byId.has(e.dev) && !!MODULE[byId.get(e.dev).type].pinMap[e.pin];
  const wids = new Set(), pairs = new Set();
  for (const w of Array.isArray(p.wires) ? p.wires : []) {
    if (!isObj(w) || !pinOk(w.a) || !pinOk(w.b)) { notes.push('A wire to a pin that does not exist was removed.'); continue; }
    const key = pairKey(w.a, w.b);
    if ((w.a.dev === w.b.dev && w.a.pin === w.b.pin) || pairs.has(key)) continue;
    pairs.add(key);
    let id = typeof w.id === 'string' && w.id ? w.id : '';
    if (!id || wids.has(id)) { let k = 1; while (wids.has('w' + k)) k++; id = 'w' + k; }
    wids.add(id);
    out.wires.push({ id, a: { dev: w.a.dev, pin: w.a.pin }, b: { dev: w.b.dev, pin: w.b.pin }, color: WIRE_COLORS.includes(w.color) ? w.color : 'blue' });
  }
  for (const d of out.devices) if (isMcu(d.type) && typeof out.code[d.id] !== 'string') out.code[d.id] = BLANK_SKETCH;
  for (const k of Object.keys(out.code)) if (!byId.has(k)) delete out.code[k];
  if (isObj(out.tabs)) for (const k of Object.keys(out.tabs)) if (!byId.has(k) || !Array.isArray(out.tabs[k])) delete out.tabs[k];
  for (const k of Object.keys(out.env)) {
    if (!byId.has(k.split('/')[0]) || !isObj(out.env[k])) { delete out.env[k]; continue; }
    // (a shove saved by an older version would be replayed on every load)
    if (Object.keys(out.env[k]).some(key => ONE_SHOT_ENV.has(key))) out.env[k] = Object.fromEntries(Object.entries(out.env[k]).filter(([key]) => !ONE_SHOT_ENV.has(key)));
  }
  return { project: out, notes };
}
const pairKey = (a, b) => [`${a.dev}.${a.pin}`, `${b.dev}.${b.pin}`].sort().join('|');

// What the phone remembers (project.phone.settings: the Wi-Fi networks it joined with their passwords, the last one,
// the Bluetooth devices it paired with) belongs to the phone, not to a design: a design put on the bench takes it
// along. When that design saved some of its own, both are kept: the phone's entries win and the design adds what the
// phone does not know yet (as the simulated phone's restore() does), checked and capped by sim/net/phone.js
// savedMemory. The other phone apps' settings stay the design's own. → `to`, or a copy with the merged memory
export function carryPhoneMemory(from, to) {
  const cur = from?.phone?.settings;
  if (!isObj(cur) || !isObj(to)) return to;
  const own = isObj(to.phone?.settings) ? to.phone.settings : {};
  const both = key => {
    const m = new Map(Object.entries(isObj(cur[key]) ? cur[key] : {}));
    for (const [k, v] of Object.entries(isObj(own[key]) ? own[key] : {})) if (!m.has(k)) m.set(k, v);
    return Object.fromEntries(m);
  };
  const mem = savedMemory({ phone: { settings: { known: both('known'), paired: both('paired') } } });
  const lastWifi = [cur.lastWifi, own.lastWifi].find(s => typeof s === 'string' && mem.known.has(s)) || null;
  const settings = { ...own, known: Object.fromEntries(mem.known), lastWifi, paired: Object.fromEntries(mem.paired) };
  return { ...to, phone: { ...(isObj(to.phone) ? to.phone : {}), settings } };
}

// in-memory storage with the same shape as shared/api.js `local` (tests, the dev playground)
export function memoryStorage() {
  const m = new Map();
  return { get: (k, d) => (m.has(k) ? clone(m.get(k)) : d), set: (k, v) => m.set(k, clone(v)), del: k => m.delete(k), map: m };
}

export class RoboController {
  // examples / missions: lists to use (tests, the playground); left out, the lab's own are imported on first use
  // (loaders: { examples, missions } → Promise<list>, to replace those imports in tests)
  constructor({
    api = sharedApi, storage = sharedLocal, createSim = createRoboticsSim, autosaveKey = AUTOSAVE_KEY,
    examples = null, missions = null, project = null, loaders = null,
  } = {}) {
    this.api = api; this.storage = storage; this.autosaveKey = autosaveKey;
    this._examples = Array.isArray(examples) ? examples : null; this._missions = Array.isArray(missions) ? missions : null;
    this.examplesP = null; this.missionsP = null;
    this.loaders = { examples: loaders?.examples || importExamples, missions: loaders?.missions || importMissions };
    // a list that could not be loaded: robo.loadFailed says so; reading it again waits (back-off) before the next try
    this.loadFailed = { examples: false, missions: false }; this.loadRetry = { examples: null, missions: null };
    this.subs = new Map(); this.vers = new Map(); this.pending = new Set(); this.flushQueued = false;
    this.frameFns = new Set(); this.frameList = []; this.raf = null;
    this.sel = null; this.tool = null; this.hoverPin = null;
    this.wireColor = 'red'; this.autoColor = true; this.wirePinned = false;
    this.running = false; this.speed = 1;
    this.codeDev = null; this.compiled = {};
    this.mission = null; this.progress = {};
    this.view = { mode: 'bench', follow: null, cam: { n: 0, kind: 'fit' } };
    this.ready = false; this.apiOnline = false; this.designList = [];
    this.toasts = []; this.toastN = 0;
    // power and damage alerts from the simulation, merged by cause (see alertFor)
    this.alerts = []; this.alertN = 0; this.alertOf = new WeakMap(); this.alertTimers = new Map(); this.alertMuted = new Map(); this.lastSimEvent = null;
    this.undoS = []; this.redoS = []; this.lastMerge = null;
    this.saveTimer = null; this.tickAcc = 0; this.missionAcc = 0;
    // files: the saved design on the bench (null: never saved), when it was last saved, loads so far, unsaved changes
    this.designId = null; this.savedAt = 0; this.loadN = 0; this.cleanHash = null; this.dirty = false;
    // time: simulated seconds stepped in the last frame, and how close to real time the simulation keeps up
    this.simDt = 0; this.pace = PACE_OK; this.paceGrace = 0; this.lastT = null;
    this.resetPace();
    this.tetherAcc = 0; this.tethered = null; this.tautSeen = new Set();
    // camera: null = follow a driving robot automatically when Run starts, false = the user turned following off
    this.followPref = null;
    this.missionLoad = false; this.solHashes = null; this.resuming = null;
    this.sim = createSim();
    this.bindSim();
    if (project ? !this.loadProject(project, { quiet: true, autosave: false }) : !this.restoreAutosave()) this.loadProject(starterProject(), { quiet: true, autosave: false });
    // a mission that was open when the page went away comes back with its half-built design (robo.resuming: a Promise
    // → true when it did, once the missions are loaded)
    this.bootLoadN = this.loadN;
    const open = !project && this.autosaveKey ? this.storage.get(this.metaKey, null)?.mission : null;
    this.resuming = typeof open === 'string' && open ? this.resumeMission(open) : null;
  }

  // ---------------- channels ----------------
  on(ch, fn) {
    if (!this.subs.has(ch)) this.subs.set(ch, new Set());
    this.subs.get(ch).add(fn);
    return () => this.subs.get(ch)?.delete(fn);
  }
  subscribe(ch, fn) { return this.on(ch, fn); }
  version(ch) { return this.vers.get(ch) || 0; }
  emit(...chs) {
    for (const ch of chs.length ? chs : ['ui']) {
      this.vers.set(ch, this.version(ch) + 1);
      for (const fn of [...(this.subs.get(ch) || [])]) {
        try { fn(); } catch (err) { this.reportBug(`a “${ch}” listener`, err); }
      }
    }
  }
  // emit once at the end of the current task (sim events and serial bytes can arrive thousands of times a frame)
  soon(ch) {
    this.pending.add(ch);
    if (this.flushQueued) return;
    this.flushQueued = true;
    queueMicrotask(() => { this.flushQueued = false; const chs = [...this.pending]; this.pending.clear(); this.emit(...chs); });
  }
  // per-frame hook for the scene: fn(dt) after the simulation stepped → off
  onFrame(fn) {
    this.frameFns.add(fn); this.frameList = [...this.frameFns]; this.wake();
    return () => { if (this.frameFns.delete(fn)) this.frameList = [...this.frameFns]; };
  }

  // ---------------- messages ----------------
  toast(msg, kind = 'info') {
    const t = { id: ++this.toastN, msg, kind };
    this.toasts = [...this.toasts.slice(-3), t];
    this.emit('ui');
    const ms = kind === 'error' ? 7000 : 4000;
    if (typeof setTimeout === 'function') setTimeout(() => { this.toasts = this.toasts.filter(x => x !== t); this.emit('ui'); }, ms);
    return t;
  }
  dismissToast(id) { this.toasts = this.toasts.filter(t => t.id !== id); this.emit('ui'); }

  // ---------------- alerts: power trouble and damage, as the Events list reports them ----------------
  // robo.alerts = [{ id, tone: 'bad' | 'warn', title, text, fix, dev, pin, count, cause }] (a new array, and new objects,
  // on every change; emitted on 'alerts'). Reports of one cause share one alert while it shows, which counts them (count):
  // power trouble on one supply (every servo on the Uno's 5V pin and the Uno's own brownout are one cause), or damage to
  // one part (several burnt pins of one board). The text is the Events list's own entry, kept up to date: when that
  // entry is reported again with new numbers ("sagged to 1.63 V"), the alert shows them too. Power trouble reported as
  // an error (a tripped USB fuse: the board stays off until Reset) is a 'bad' power alert; merged into a warning about
  // the same supply, it turns that alert 'bad' and shows the error's message.
  onSimEvent(e) {
    this.lastSimEvent = e;
    const a = this.alertOf.get(e);
    if (a) { this.refreshAlert(a, e); return; }
    if ((e?.level === 'warn' || e?.level === 'error') && POWER_RE.test(e.msg)) this.alertFor(e, e.level === 'error' ? 'bad' : 'warn', 'power');
  }
  onSimDamage(d) {
    // the damage signal follows its event (RoboticsSim.damage / killPin log it first): alert with that same entry
    const L = this.lastSimEvent;
    const e = L && L.dev === (d?.dev ?? null) && L.msg === d?.msg ? L : { level: 'error', dev: d?.dev ?? null, msg: d?.msg, pin: d?.pin, fix: d?.fix };
    if (!e.msg || this.alertOf.has(e)) return;
    this.alertFor(e, 'bad', 'damage');
  }
  // what an event is about: the supply net its part hangs on (power trouble), or the part (damage)
  alertCause(e, kind) {
    const top = e.dev ? String(e.dev).split('/')[0] : '';
    if (kind === 'damage') return { cause: 'damage|' + top, title: null };
    const sim = this.sim, dev = e.dev ? sim.devices?.get(e.dev) : null;
    const pin = e.pin || (dev && BOARDS[dev.type]?.rails?.vcc) || null;
    let net = null, source = null;
    if (dev && pin) {
      try { net = sim.graph.keyOf(e.dev, pin); } catch { net = null; }
      // the board pin that feeds this net names the supply: "Arduino Uno R3 · 5V"
      let peers = [];
      try { peers = [{ dev: e.dev, pin }, ...sim.graph.peers(e.dev, pin)]; } catch { peers = []; }
      for (const q of peers) {
        const qd = sim.devices?.get(q.dev);
        if (qd?.def?.mcu && !qd.kitOf) { source = pinRef(qd.label, qd.def.pinMap?.[q.pin]?.label || q.pin); break; }
      }
    }
    return { cause: net != null ? 'power|' + net : 'power|' + top, title: source ? `Power problem on ${source}` : null };
  }
  alertFor(e, tone, kind = tone === 'bad' ? 'damage' : 'power') {
    const sim = this.sim, who = e.dev ? sim.devices?.get(e.dev)?.label || e.dev : '';
    let c;
    try { c = this.alertCause(e, kind); } catch { c = { cause: kind + '|' + (e.dev || ''), title: null }; }
    const t = Date.now(), muted = this.alertMuted.get(c.cause);
    const old = this.alerts.find(a => a.cause === c.cause);
    if (old) {
      // one more report of something already shown: counted, and it stays a little longer. A power error joining
      // warnings about the same supply makes the alert 'bad' and puts the error's message (and fix) in it.
      const top = e.dev ? sim.devices?.get(String(e.dev).split('/')[0])?.label : '';
      const worse = tone === 'bad' && old.tone !== 'bad';
      const merged = {
        ...old, count: old.count + 1,
        ...(kind === 'damage' && top ? { title: `${top} damaged` } : {}),
        ...(worse ? { tone, ev: e, text: e.msg, fix: e.fix || '', dev: e.dev || null, pin: e.pin || null } : {}),
      };
      this.alertOf.set(e, merged.id);
      this.alerts = this.alerts.map(a => (a === old ? merged : a));
      this.armAlert(merged);
      this.soon('alerts');
      return;
    }
    // (a closed warning does not keep an error about the same supply quiet: the USB fuse tripping still shows)
    if (muted && t - muted.t < ALERT_MUTE_MS && !(tone === 'bad' && muted.tone !== 'bad')) { muted.t = t; return; }
    const a = {
      id: ++this.alertN, tone, cause: c.cause, count: 1, ev: e,
      title: c.title || (kind === 'damage' ? (who ? `${who} damaged` : 'Something was damaged') : (who ? `${who}: power problem` : 'Power problem')),
      text: e.msg, fix: e.fix || '', dev: e.dev || null, pin: e.pin || null,
    };
    this.alertOf.set(e, a.id);
    const gone = this.alerts.slice(0, Math.max(0, this.alerts.length - (ALERT_MAX - 1)));
    for (const g of gone) this.clearAlertTimer(g.id);
    this.alerts = [...this.alerts.slice(-(ALERT_MAX - 1)), a];
    this.armAlert(a);
    this.soon('alerts'); this.soon('ui');
  }
  // an event merged into an alert was reported again: the alert counts it and stays while the trouble goes on, and
  // when it is the alert's own event (new numbers, a new fix) the alert says the same. If the alert already timed out
  // while the same power trouble went on, it shows again (alertFor keeps it quiet if the user closed it a moment ago).
  refreshAlert(id, e) {
    const a = this.alerts.find(x => x.id === id);
    if (!a) {
      this.alertOf.delete(e);
      if ((e?.level === 'warn' || e?.level === 'error') && POWER_RE.test(e.msg)) this.alertFor(e, e.level === 'error' ? 'bad' : 'warn', 'power');
      return;
    }
    const next = { ...a, count: a.count + 1, ...(a.ev === e ? { text: e.msg, fix: e.fix || '' } : {}) };
    this.alerts = this.alerts.map(x => (x === a ? next : x));
    this.armAlert(next);
    this.soon('alerts');
  }
  armAlert(a) {
    this.clearAlertTimer(a.id);
    if (typeof setTimeout !== 'function') return;
    this.alertTimers.set(a.id, setTimeout(() => { this.alertTimers.delete(a.id); this.dropAlert(a.id); }, ALERT_MS[a.tone] || ALERT_MS.warn));
  }
  clearAlertTimer(id) { const h = this.alertTimers.get(id); if (h != null) { clearTimeout(h); this.alertTimers.delete(id); } }
  dropAlert(id) {
    if (!this.alerts.some(a => a.id === id)) return;
    this.alerts = this.alerts.filter(a => a.id !== id);
    this.emit('alerts', 'ui');
  }
  // the user closed it: more reports of the same cause stay quiet for a few seconds
  dismissAlert(id) {
    const a = this.alerts.find(x => x.id === id);
    if (!a) return;
    this.alertMuted.set(a.cause, { t: Date.now(), tone: a.tone });
    this.clearAlertTimer(id);
    this.dropAlert(id);
  }
  clearAlerts() {
    for (const id of this.alertTimers.keys()) this.clearAlertTimer(id);
    this.alertMuted.clear(); this.lastSimEvent = null;
    if (this.alerts.length) { this.alerts = []; this.emit('alerts', 'ui'); }
  }
  // an entry in the events list (Checks tab) from the app itself
  notice(level, msg, fix, dev = null) {
    try { this.sim.event(level, dev ? this.sim.devices.get(dev) || null : null, msg, fix ? { fix } : {}); }
    catch { /* the list is only informative */ }
    this.soon('events');
  }
  reportBug(where, err) {
    const detail = err?.message || String(err);
    this.notice('error', `Something went wrong in the simulator (${where}: ${detail}). Your design is safe.`, 'Press Reset and try again. If it keeps happening, reload the page — your work is autosaved.');
  }
  get events() { return this.sim?.events || []; }

  // ---------------- simulation glue ----------------
  bindSim() {
    const s = this.sim;
    // (an alert that cannot be made is only a missing toast: the Events list has the entry anyway)
    s.on('event', e => { this.soon('events'); try { this.onSimEvent(e); } catch { /* see above */ } });
    s.on('damage', d => { this.soon('events'); this.soon('tick'); try { this.onSimDamage(d); } catch { /* see above */ } });
    s.on('serial', () => this.soon('serial'));
    s.on('phone', () => this.soon('phone'));
    s.on('reset', () => { this.tautSeen.clear(); this.soon('tick'); });
    s.on('compile', out => { this.compiled = { ...this.compiled, ...(out || {}) }; this.soon('compile'); });
    s.on('run', on => { if (this.running !== !!on) { this.running = !!on; this.wake(); this.soon('run'); } });
  }
  guard(what, fn, fallback = null) {
    try { return fn(); } catch (err) { this.reportBug(what, err); return fallback; }
  }
  syncSim(full = false) {
    this.guard('rebuilding the circuit', () => { if (full) this.sim.load(this.project); else this.sim.update(this.project); });
  }
  // While stopped, a changed setting (a resistor's value, a supply's voltage…) reaches the simulated part at once: the
  // models take their settings in their per-step update, so that update runs once for a negligible 1 µs (no time is
  // simulated; a zero step could divide by zero in a model), and a paused circuit is solved again. The inspector's
  // live readings then match the settings instead of the old values.
  settle(prev, next) {
    const before = new Map(prev.devices.map(d => [d.id, d]));
    const changed = [];
    for (const d of next.devices) {
      const o = before.get(d.id);
      if (o && o !== d && o.type === d.type && JSON.stringify(o.props) !== JSON.stringify(d.props)) changed.push(d.id);
    }
    if (!changed.length) return;
    const sim = this.sim, ctx = sim.ctx;
    this.guard('applying a setting', () => {
      if (ctx) { ctx.t = sim.tUs; ctx.dt = SETTLE_S; }
      for (const dev of sim.all || []) {
        if (!changed.includes(dev.kitOf || dev.id)) continue;
        const m = sim.modelOf?.(dev);
        if (m?.step) { try { m.step(dev, SETTLE_S, ctx); } catch (err) { this.reportBug(`applying the ${dev.label}'s settings`, err); } }
      }
      if (sim.time > 0) sim.solveNow?.();
    });
    this.emit('tick');
  }

  // ---------------- project basics ----------------
  dev(id) { return this.project.devices.find(d => d.id === id) || null; }
  wire(id) { return this.project.wires.find(w => w.id === id) || null; }
  get boards() { return this.project.devices.filter(d => isMcu(d.type)); }
  get arena() { return this.project.world?.kind === 'arena' || this.project.devices.some(d => isMovingKit(d.type)); }
  get name() { return this.project.name; }
  get canUndo() { return this.undoS.length > 0; }
  get canRedo() { return this.redoS.length > 0; }
  get phoneConfig() { return this.project.phone || NO_PHONE; }

  // ---------------- examples and missions (loaded on first use) ----------------
  // Reading either list starts loading it and gives a stable [] until it arrives ('ui' and 'mission' are emitted then).
  // After a failed load (robo.loadFailed.examples / .missions) reading waits a while before trying again (2 s, 5 s, 15 s,
  // 30 s, then every minute), so a panel that re-renders does not retry in a loop; loadExamples() / loadMissions()
  // (a "Try again" button, opening an example or a mission) try at once. One toast per failure, not one per try.
  get examples() { if (!this._examples) this.autoLoad('examples'); return this._examples || NONE; }
  get missions() { if (!this._missions) this.autoLoad('missions'); return this._missions || NONE; }
  get examplesLoaded() { return !!this._examples; }
  get missionsLoaded() { return !!this._missions; }
  autoLoad(what) {
    if (this[what + 'P'] || (this.loadRetry[what] != null && now() < this.loadRetry[what].at)) return;
    if (what === 'examples') this.loadExamples(); else this.loadMissions();
  }
  loadExamples() {
    if (this._examples) return Promise.resolve(this._examples);
    return (this.examplesP ||= this.lazyList('examples', list => { this._examples = list; }));
  }
  loadMissions() {
    if (this._missions) return Promise.resolve(this._missions);
    return (this.missionsP ||= this.lazyList('missions', list => { this._missions = list; }));
  }
  lazyList(what, keep) {
    let p;
    try { p = Promise.resolve(this.loaders[what]()); } catch (err) { p = Promise.reject(err); }
    return p.then(list => {
      if (!Array.isArray(list)) throw new Error('not a list');
      keep(list);
      this[what + 'P'] = null; this.loadRetry[what] = null;
      if (this.loadFailed[what]) this.loadFailed = { ...this.loadFailed, [what]: false };
      this.emit('ui', 'mission');
      return list;
    }).catch(() => {
      // offline or a stale page after an update: say so once, and try again later
      this[what + 'P'] = null;
      const n = (this.loadRetry[what]?.n || 0) + 1;
      this.loadRetry[what] = { n, at: now() + LOAD_RETRY_S[Math.min(n, LOAD_RETRY_S.length) - 1] * 1000 };
      if (!this.loadFailed[what]) {
        this.loadFailed = { ...this.loadFailed, [what]: true };
        this.toast(`The ${what} could not be loaded. Check the connection, then try again (reloading the page also helps).`, 'error');
      }
      this.emit('ui');
      return NONE;
    });
  }

  nextId(type, used = new Set(this.project.devices.map(d => d.id))) {
    for (let k = 1; ; k++) if (!used.has(idFor(type, k))) return idFor(type, k);
  }
  nextLabel(type, taken = new Set(this.project.devices.map(d => d.label))) {
    const base = shortName(type);
    if (!taken.has(base) && !this.project.devices.some(d => d.type === type)) return base;
    for (let k = 2; ; k++) if (!taken.has(`${base} ${k}`)) return `${base} ${k}`;
  }

  // an undo step: the design, the selection and (in a mission) whether it is the loaded solution
  snapshot() { const { phone: _phone, ...rest } = this.project; return JSON.stringify({ p: rest, sel: this.sel, sol: !!this.mission?.usedSolution }); }
  pushUndo(mergeKey = null) {
    const now = Date.now();
    if (mergeKey && this.lastMerge && this.lastMerge.key === mergeKey && now - this.lastMerge.t < 1200) { this.lastMerge.t = now; return; }
    this.lastMerge = mergeKey ? { key: mergeKey, t: now } : null;
    this.undoS.push(this.snapshot());
    if (this.undoS.length > UNDO_MAX) this.undoS.shift();
    this.redoS = [];
  }
  restore(snapText) {
    const { p, sel, sol } = JSON.parse(snapText);
    const project = { ...p, phone: this.project.phone };
    const m = this.mission;
    if (m && typeof sol === 'boolean' && sol !== !!m.usedSolution) { m.usedSolution = sol; m.awarded = false; this.saveMissionMeta(); this.emit('mission'); }
    this.setProject(project);
    this.sel = sel && (sel.kind === 'device' ? this.dev(sel.id) : sel.kind === 'wire' ? this.wire(sel.id) : null) ? sel : null;
    this.emit('sel');
  }
  undo() { if (!this.undoS.length) return false; this.redoS.push(this.snapshot()); this.lastMerge = null; this.restore(this.undoS.pop()); return true; }
  redo() { if (!this.redoS.length) return false; this.undoS.push(this.snapshot()); this.lastMerge = null; this.restore(this.redoS.pop()); return true; }

  // replace the design after an edit: sim keeps running state where it can
  setProject(project, { full = false } = {}) {
    const prev = this.project;
    this.project = project;
    if (this.codeDev && !this.dev(this.codeDev)) this.codeDev = null;
    if (!this.codeDev) this.codeDev = this.boards[0]?.id || null;
    if (this.sel?.kind === 'device' && !this.dev(this.sel.id)) { this.sel = null; this.emit('sel'); }
    if (this.sel?.kind === 'wire' && !this.wire(this.sel.id)) { this.sel = null; this.emit('sel'); }
    if (this.hoverPin && !this.dev(this.hoverPin.dev.split('/')[0])) this.hoverPin = null;
    this.syncSim(full);
    if (!this.running && prev && !full) this.settle(prev, project);
    const mode = this.arena ? 'arena' : 'bench';
    if (mode !== this.view.mode) { this.view = { ...this.view, mode, follow: mode === 'bench' ? null : this.view.follow }; this.emit('view'); }
    if (this.view.follow && !this.dev(this.view.follow)) { this.view = { ...this.view, follow: null }; this.emit('view'); }
    this.saveSoon();
    this.updateDirty();
    this.emit('project', 'ui');
  }
  // apply fn to a copy of the design; fn returns false to cancel
  edit(fn, { undo = true, merge = null } = {}) {
    const p = clone(this.project);
    const r = fn(p);
    if (r === false) return false;
    if (undo) this.pushUndo(merge);
    this.setProject(p);
    return r === undefined ? true : r;
  }

  // ---------------- autosave ----------------
  // Free design: autosaveKey (+ ':meta'). Each mission keeps its own design under 'robotics:mission:<id>' (+ ':meta' =
  // { usedSolution }); a controller without an autosave key (tests, the playground) keeps nothing.
  get saveKey() { return this.mission ? this.missionKey(this.mission.def.id) : this.autosaveKey; }
  get metaKey() { return this.autosaveKey ? this.autosaveKey + ':meta' : null; }
  missionKey(id) {
    if (!this.autosaveKey) return null;
    return this.autosaveKey === AUTOSAVE_KEY ? MISSION_PREFIX + id : `${this.autosaveKey}:mission:${id}`;
  }
  saveSoon() {
    if (!this.saveKey) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 600);
  }
  saveNow() {
    clearTimeout(this.saveTimer); this.saveTimer = null;
    if (!this.saveKey) return;
    try {
      this.storage.set(this.saveKey, this.project);
      if (this.mission) this.saveMissionMeta();
      else this.storage.set(this.metaKey, { designId: this.designId, clean: this.cleanHash, savedAt: this.savedAt, mission: null });
    } catch { /* storage full or blocked: nothing to do */ }
  }
  saveMissionMeta() {
    const k = this.mission && this.missionKey(this.mission.def.id);
    if (!k) return;
    try { this.storage.set(k + ':meta', { usedSolution: !!this.mission.usedSolution }); } catch { /* as above */ }
  }
  // which mission is open, kept with the free design's meta so a reload can bring it back
  setOpenMission(id) {
    if (!this.metaKey) return;
    try { this.storage.set(this.metaKey, { ...(this.storage.get(this.metaKey, null) || {}), mission: id || null }); } catch { /* as above */ }
  }
  // the design that was on the bench last time (and which saved design it is) → true when there was one
  restoreAutosave() {
    if (!this.autosaveKey) return false;
    const back = this.storage.get(this.autosaveKey, null);
    if (!back || !this.loadProject(back, { quiet: true, autosave: false })) return false;
    const m = this.storage.get(this.autosaveKey + ':meta', null);
    this.designId = isObj(m) && m.designId != null ? m.designId : null;
    this.savedAt = isObj(m) ? finite(m.savedAt, 0) : 0;
    // without a record of the last save, assume it has changes (the UI decides whether they are worth keeping)
    this.cleanHash = isObj(m) && typeof m.clean === 'string' ? m.clean : null;
    this.updateDirty();
    return true;
  }
  // unsaved changes: the design differs from what was last opened or saved ('file' when that flips)
  updateDirty() {
    const d = this.cleanHash == null || hash(designSig(this.project)) !== this.cleanHash;
    if (d !== this.dirty) { this.dirty = d; this.emit('file'); }
  }

  // ---------------- boot ----------------
  boot() {
    if (this.booting) return this.booting;
    // a pending autosave is written before the page goes away or into the background (timers stall there)
    if (typeof addEventListener === 'function' && typeof document !== 'undefined') {
      const flush = () => { if (this.saveTimer) this.saveNow(); };
      addEventListener('pagehide', flush);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
    }
    this.booting = (async () => {
      try { this.apiOnline = !!(await this.api.init()); } catch { this.apiOnline = false; }
      try { this.progress = (await this.api.progress()) || {}; } catch { this.progress = {}; }
      try { const s = await this.api.settings(); if (WIRE_COLORS.includes(s?.robotWireColor)) this.wireColor = s.robotWireColor; } catch { /* defaults */ }
      this.ready = true;
      this.emit('ui', 'mission', 'tool');
    })();
    this.wake();
    return this.booting;
  }
  // the frame loop runs while the simulation runs or a scene draws, and parks itself otherwise
  // (Run and Upload restart the clock: the time spent compiling is not simulated time — the first step is one frame)
  startLoop() {
    if (this.raf != null || typeof requestAnimationFrame !== 'function') return;
    this.lastT = now();
    const loop = t => {
      if (!this.running && !this.frameFns.size) { this.raf = null; return; }
      this.raf = requestAnimationFrame(loop);
      const dt = this.lastT == null ? 1 / 60 : Math.min(5, Math.max(0, (t - this.lastT) / 1000));
      this.lastT = t;
      this.frame(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }
  wake() { if (this.booting && (this.running || this.frameFns.size)) this.startLoop(); }
  stopLoop() { if (this.raf != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf); this.raf = null; }

  // one animation frame (dt = real seconds since the last one): step the simulation, then let the scene draw
  frame(dt) {
    this.simDt = 0;
    if (this.running) {
      this.advance(dt);
      this.tickAcc += dt;
      if (this.tickAcc >= TICK_S) { this.tickAcc = 0; this.emit('tick'); }
      if (this.running && this.mission) {
        this.missionAcc += dt;
        if (this.missionAcc >= MISSION_S) { this.missionAcc = 0; this.evaluateMission(); }
      }
      if (this.running) {
        this.tetherAcc += dt;
        if (this.tetherAcc >= TETHER_S) { this.tetherAcc = 0; this.checkTethers(); }
      }
    }
    const fns = this.frameList;
    for (let i = 0; i < fns.length; i++) {
      try { fns[i](dt); } catch (err) { this.frameFns.delete(fns[i]); this.frameList = [...this.frameFns]; this.reportBug('drawing the scene', err); }
    }
  }
  // Catch up with real time: up to CATCHUP_S per frame in 50 ms steps, stopping when the work budget is spent.
  advance(dt) {
    const want = Math.min(CATCHUP_S, Math.max(0, +dt || 0)), t0 = now();
    let done = 0;
    try {
      while (want - done > 1e-9 && this.sim.running) {
        const h = Math.min(CHUNK_S, want - done);
        this.sim.step(h);
        done += h;
        if (now() - t0 > STEP_BUDGET_MS) break;
      }
    } catch (err) {
      this.sim.stop?.(); this.running = false;
      this.reportBug('running the simulation', err);
      this.toast('The simulation stopped because of an internal problem. Press Reset, then Run.', 'error');
      this.emit('run');
    }
    this.simDt = done * this.speed;
    this.trackPace(dt, done);
  }
  // robo.pace: how much of real time the simulation manages. It is measured over half-second windows; the note shows
  // only when the pace stays below PACE_SLOW for PACE_SLOW_S of real time (a short stall, like a panel opening, or the
  // first seconds after Run, passes without one) and goes once it is back at PACE_FINE or better for PACE_FINE_S.
  // factor: the pace over the last second.
  resetPace() {
    this.paceAcc = { real: 0, sim: 0 }; this.paceLow = 0; this.paceFine = 0; this.paceRecent = [];
    this.pace = PACE_OK;
  }
  trackPace(real, done) {
    if (real > 1.5) return;          // the page was hidden and frames stopped: that pause is not slowness
    // just after Run/Upload the first frames are slow for reasons that pass (new shaders, boards booting): not counted
    if (this.paceGrace > 0) { this.paceGrace -= real; return; }
    const A = this.paceAcc;
    A.real += real; A.sim += done;
    if (A.real < PACE_WIN_S - 1e-9) return;
    const win = A.real, f = A.sim / A.real, R = this.paceRecent;
    R.push(A.real, A.sim); if (R.length > 4) R.splice(0, R.length - 4);
    A.real = 0; A.sim = 0;
    this.paceLow = f < PACE_SLOW ? this.paceLow + win : 0;
    this.paceFine = f >= PACE_FINE ? this.paceFine + win : 0;
    const slow = this.pace.slow ? this.paceFine < PACE_FINE_S - 1e-9 : this.paceLow >= PACE_SLOW_S - 1e-9;
    let rr = 0, rs = 0;
    for (let i = 0; i < R.length; i += 2) { rr += R[i]; rs += R[i + 1]; }
    const g = rr > 0 ? rs / rr : f;
    const factor = g >= 0.05 ? Math.round(g * 20) / 20 : Math.max(0.01, Math.round(g * 100) / 100);
    if (slow === this.pace.slow && (!slow || factor === this.pace.factor)) return;
    this.pace = slow ? { factor, slow: true, note: `running slower than real time (×${factor})` } : PACE_OK;
    this.emit('run');
  }

  // ---------------- robots that drive away from their wires ----------------
  // wires between a driving robot (or a part riding on it) and something that does not ride with it, per design
  tethers() {
    const p = this.project, T = this.tethered;
    if (T && T.devices === p.devices && T.wires === p.wires) return T;   // a turned knob doesn't move a wire
    const list = [];
    if (p.devices.some(d => isMovingKit(d.type))) {
      const riders = ridersOf(p), pins = new Map();
      const carrier = id => (isMovingKit(this.dev(id)?.type) ? id : riders.get(id) || null);
      const pinAt = (id, pin) => {
        if (!pins.has(id)) pins.set(id, this.guard('measuring the wires', () => worldPins(p, this.dev(id)), {}));
        return pins.get(id)[pin] || null;
      };
      for (const w of p.wires) {
        const ka = carrier(w.a.dev), kb = carrier(w.b.dev);
        if (ka === kb) continue;
        const a = pinAt(w.a.dev, w.a.pin), b = pinAt(w.b.dev, w.b.pin);
        if (a && b) list.push({ w, ka, kb, a, b, limit: Math.max(JUMPER_MM, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) + 10) });
      }
    }
    this.tethered = { devices: p.devices, wires: p.wires, list };
    return this.tethered;
  }
  // a design-time pin position where it is now, carried by its robot (or where it was, for parts on the bench)
  livePin(kitId, pt) {
    const kd = kitId && this.dev(kitId), ph = kd && this.sim.devices.get(kitId)?.phys?.pose;
    if (!ph || !Number.isFinite(ph.x)) return pt;
    const [x, z] = carried(kd.pose, { x: ph.x, z: ph.z, rot: ph.heading || 0 }, pt[0], pt[2]);
    return [x, pt[1], z];
  }
  // a wire that would pull tight because its robot drove away from a part left on the bench: warn once per run
  checkTethers() {
    for (const t of this.tethers().list) {
      const a = this.livePin(t.ka, t.a), b = this.livePin(t.kb, t.b);
      if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= t.limit) continue;
      const kit = t.ka || t.kb, left = t.ka ? t.w.b : t.w.a, key = `${kit}>${left.dev}`;
      if (this.tautSeen.has(key)) continue;
      this.tautSeen.add(key);
      const kd = this.dev(kit), ld = this.dev(left.dev);
      if (!kd || !ld) continue;
      const end = e => { const i = this.pinInfo(e.dev, e.pin); return i ? pinRef(i.devLabel, i.label) : `${e.dev}.${e.pin}`; };
      this.notice('warn', `The ${kd.label} drove away from the ${ld.label}, which is not on the robot: the wire ${end(t.w.a)} → ${end(t.w.b)} would pull tight and come out (a jumper wire is about 20 cm long).`,
        `Put the ${ld.label} on the robot's chassis (or on a breadboard that sits on it) so it rides along, as it would on the real robot.`, kit);
      this.toast(`The ${kd.label} pulled a wire tight: the ${ld.label} stayed on the bench. Put it on the robot so it rides along.`, 'warn');
    }
  }

  // ---------------- selection & tools ----------------
  select(sel) {
    const s = sel && sel.id ? { kind: sel.kind === 'wire' ? 'wire' : 'device', id: sel.id } : null;
    if (s && !(s.kind === 'wire' ? this.wire(s.id) : this.dev(s.id))) return;
    if (JSON.stringify(s) === JSON.stringify(this.sel)) return;
    this.sel = s;
    if (s?.kind === 'device' && isMcu(this.dev(s.id).type) && s.id !== this.codeDev) { this.codeDev = s.id; this.emit('code'); }
    this.emit('sel', 'ui');
  }
  pick(type, props = {}) {
    if (!MODULE[type]) return;
    const same = this.tool?.kind === 'place' && this.tool.type === type && JSON.stringify(this.tool.props) === JSON.stringify(props || {});
    this.tool = same ? null : { kind: 'place', type, props: { ...(props || {}) }, rot: 0 };
    this.emit('tool', 'ui');
  }
  // R while placing: turn the part in hand
  rotateTool(deg = 90) { if (this.tool?.kind === 'place') { this.tool = { ...this.tool, rot: normRot((this.tool.rot || 0) + deg) }; this.emit('tool'); } }
  // put down whatever tool is in hand (placing or wiring), keep the selection
  cancelTool() { if (this.tool) { this.tool = null; this.emit('tool', 'ui'); } }
  // Esc: drop the tool, else clear the selection
  cancel() {
    if (this.tool) this.tool = null;
    else if (this.sel) { this.sel = null; this.emit('sel'); }
    this.emit('tool', 'ui');
  }
  setHover(pin) {
    const h = pin && pin.dev && pin.pin ? { dev: pin.dev, pin: pin.pin } : null;
    if (JSON.stringify(h) === JSON.stringify(this.hoverPin)) return;
    this.hoverPin = h;
    this.emit('hover');
  }
  // What the UI / scene label shows for a pin: { dev, pin, devLabel, label, ref, kind, net, peers, v, gpio }.
  // ref is the pin's name for people ("Potentiometer 2 · pin 3 (end)"); net lists what else is on it, one entry per
  // pin people can wire ({ dev, pin, devLabel, label, ref }): a kit's internal part (the arm's grip servo) is left out
  // when the kit's own pin (its GRIP signal) is on the net too, and a hovered kit pin doesn't list its own parts.
  pinInfo(devId, pinId) {
    const sim = this.sim, top = devId.split('/')[0], d = sim.devices.get(devId), pd = this.dev(top);
    const def = MODULE[d?.type || pd?.type];
    const p = def?.pinMap?.[pinId];
    if (!p) return null;
    const devLabel = d?.label || pd?.label || devId;
    let peers = [];
    try { peers = sim.graph.peers(devId, pinId); } catch { peers = []; }
    const kitsOnNet = new Set(peers.map(q => q.dev).filter(id => !id.includes('/')));
    const net = [], seen = new Set();
    for (const q of peers) {
      const qd = sim.devices.get(q.dev), qdef = qd?.def;
      if (!qd || qdef?.wiring || q.dev === devId) continue;
      if (qd.kitOf && (qd.kitOf === top || kitsOnNet.has(qd.kitOf))) continue;
      const label = qdef.pinMap[q.pin]?.label || q.pin, ref = pinRef(qd.label, label);
      if (seen.has(ref)) continue;            // a board's GND pins are one net: "Arduino Uno R3 · GND" once
      seen.add(ref);
      net.push({ dev: q.dev, pin: q.pin, devLabel: qd.label, label, ref });
    }
    const info = { dev: devId, pin: pinId, devLabel, label: p.label || pinId, ref: pinRef(devLabel, p.label || pinId), kind: p.kind, net, peers, v: null, gpio: null };
    if (def.mcu && BOARDS[def.type]) {
      const b = BOARDS[def.type], n = Object.keys(b.pins).find(k => b.pins[k] === pinId);
      if (n != null) info.gpio = pinLabel(b, +n);
    }
    if (this.running || sim.time > 0) {
      try { const m = sim.measure({ dev: devId, pin: pinId }); info.v = m.floating ? null : m.v; } catch { info.v = null; }
    }
    return info;
  }

  // ---------------- editing: devices ----------------
  // where a part dropped at `pose` would land (snap, breadboard holes) — the scene previews this
  dropAt(type, props, pose, ignoreId = null) {
    return this.guard('placing a part', () => fitDrop(this.project, type, props, pose, ignoreId), { pose: { x: snap(pose.x), z: snap(pose.z), rot: normRot(pose.rot || 0) }, bb: null, ok: false, pins: null, holes: [] });
  }
  addDevice(type, props = {}, pose = { x: 0, z: 0, rot: 0 }) {
    if (!MODULE[type]) return null;
    const def = MODULE[type];
    let id = null;
    const fit = this.dropAt(type, props, pose);
    this.edit(p => {
      id = this.nextId(type, new Set(p.devices.map(d => d.id)));
      const label = this.nextLabel(type);
      p.devices.push({ id, type, label, props: { ...defaultProps(type), ...(props || {}) }, pose: fit.pose, mount: fit.ok ? { dev: fit.bb, pins: fit.pins } : null });
      if (def.mcu) p.code[id] = BLANK_SKETCH;
      if (isMovingKit(type) && p.world.kind !== 'arena') p.world = { ...p.world, kind: 'arena' };
    });
    if (isMovingKit(type) && this.project.world.kind === 'arena' && this.project.devices.filter(d => isMovingKit(d.type)).length === 1) {
      this.toast('Robot cars drive in the arena: the bench became a floor with walls. Press Run to drive.', 'info');
    }
    if (fit.bb && !fit.ok && fit.why) this.toast(`Not plugged into the breadboard: ${fit.why.charAt(0).toLowerCase() + fit.why.slice(1)}`, 'warn');
    this.select({ kind: 'device', id });
    if (def.mcu && !this.codeDev) this.codeDev = id;
    return id;
  }
  moveDevice(id, pose, { merge = true } = {}) {
    const d = this.dev(id);
    if (!d) return false;
    const fit = this.dropAt(d.type, d.props, { ...d.pose, ...pose }, id);
    const mount = fit.ok ? { dev: fit.bb, pins: fit.pins } : null;
    const same = fit.pose.x === d.pose.x && fit.pose.z === d.pose.z && fit.pose.rot === d.pose.rot;
    if (same && JSON.stringify(mount) === JSON.stringify(d.mount)) return false;
    // a breadboard carries what is plugged into it; a robot what sits on its chassis
    const along = new Set();
    if (isBreadboard(d.type)) for (const m of this.project.devices) { if (m.mount?.dev === id) along.add(m.id); }
    if (isMovingKit(d.type)) for (const [rid, kit] of ridersOf(this.project)) { if (kit === id) along.add(rid); }
    const moved = this.edit(p => {
      const dd = p.devices.find(x => x.id === id);
      const old = dd.pose;
      dd.pose = fit.pose;
      dd.mount = mount;
      carryAlong(p, along, old, dd.pose);
    }, { merge: merge ? 'move:' + id : null });
    if (isMovingKit(d.type)) this.guard('placing the robot', () => this.sim.phys?.reset?.());
    return moved;
  }
  rotateDevice(id, deg = 90) {
    const d = this.dev(id);
    if (!d) return false;
    return this.moveDevice(id, { ...d.pose, rot: normRot((d.pose.rot || 0) + deg) }, { merge: false });
  }
  removeDevice(id) {
    if (!this.dev(id)) return false;
    return this.edit(p => {
      p.devices = p.devices.filter(d => d.id !== id);
      p.wires = p.wires.filter(w => w.a.dev.split('/')[0] !== id && w.b.dev.split('/')[0] !== id);
      for (const d of p.devices) if (d.mount?.dev === id) d.mount = null;
      delete p.code[id];
      if (p.tabs) delete p.tabs[id];
      for (const k of Object.keys(p.env)) if (k === id || k.startsWith(id + '/')) delete p.env[k];
    });
  }
  duplicate(id) {
    const d = this.dev(id);
    if (!d) return null;
    const pose = { x: d.pose.x + 25.4, z: d.pose.z + 25.4, rot: d.pose.rot };
    const nid = this.addDevice(d.type, clone(d.props), pose);
    if (nid && isMcu(d.type)) this.edit(p => { p.code[nid] = this.project.code[id] ?? BLANK_SKETCH; if (p.tabs?.[id]) p.tabs[nid] = clone(p.tabs[id]); }, { undo: false });
    return nid;
  }
  setProp(id, key, value) {
    const d = this.dev(id);
    if (!d || JSON.stringify(d.props[key]) === JSON.stringify(value)) return false;
    return this.edit(p => {
      const dd = p.devices.find(x => x.id === id);
      dd.props = { ...dd.props, [key]: value };
      // changing a kit's parts drops wires to pins that no longer exist
      const pins = MODULE[dd.type].pinMap;
      p.wires = p.wires.filter(w => (w.a.dev !== id || pins[w.a.pin]) && (w.b.dev !== id || pins[w.b.pin]));
    }, { merge: `prop:${id}:${key}` });
  }
  setLabel(id, text) {
    const t = String(text ?? '').trim().slice(0, 60);
    const d = this.dev(id);
    if (!d || !t || d.label === t) return false;
    return this.edit(p => { p.devices.find(x => x.id === id).label = t; }, { merge: `label:${id}` });
  }
  setName(name) {
    const t = String(name ?? '').trim().slice(0, 80);
    if (!t || t === this.project.name) return false;
    return this.edit(p => { p.name = t; }, { merge: 'name' });
  }
  setWorld(patch) {
    return this.edit(p => { p.world = { ...p.world, ...clone(patch) }; });
  }
  addWorldObject(kind = 'cube', at = null) {
    const k = ['cube', 'ball', 'cylinder'].includes(kind) ? kind : 'cube';
    let id = null;
    this.edit(p => {
      const objs = p.world.objects || [];
      let n = 1; while (objs.some(o => o.id === 'o' + n)) n++;
      id = 'o' + n;
      const size = k === 'ball' ? [30, 30, 30] : k === 'cylinder' ? [25, 25, 40] : [30, 30, 30];
      const color = { cube: '#e0533d', ball: '#2f8fe0', cylinder: '#f2b632' }[k];
      const pos = at || [0, 0, -140];
      p.world = { ...p.world, objects: [...objs, { id, kind: k, size, mass: k === 'ball' ? 15 : 20, pos: [pos[0], (k === 'ball' ? size[0] : size[2]) / 2, pos[2]], color }] };
    });
    return id;
  }
  removeWorldObject(id) {
    if (!(this.project.world.objects || []).some(o => o.id === id)) return false;
    return this.edit(p => { p.world = { ...p.world, objects: p.world.objects.filter(o => o.id !== id) }; });
  }
  clear() {
    if (!this.project.devices.length && !this.project.wires.length) return false;
    return this.edit(p => { p.devices = []; p.wires = []; p.code = {}; p.env = {}; delete p.tabs; });
  }

  // ---------------- editing: wires ----------------
  startWire(dev, pin) {
    if (!this.pinExists(dev, pin)) return false;
    this.tool = { kind: 'wire', from: { dev, pin } };
    this.tool.color = this.autoColor && !this.wirePinned ? this.autoWireColor(dev, pin) : this.wireColor;
    this.emit('tool', 'ui');
    return true;
  }
  // red for supply pins, black for ground, and for signals the signal colour used least so far (readable bundles)
  autoWireColor(dev, pin) {
    const p = MODULE[this.typeOf(dev)].pinMap[pin];
    if (p.kind === 'gnd') return 'black';
    if (p.kind === 'pwr') return /3\.?3/.test(p.label) ? 'orange' : 'red';
    const sig = ['yellow', 'green', 'blue', 'orange', 'purple', 'white'];
    const n = c => this.project.wires.filter(w => w.color === c).length;
    return sig.reduce((best, c) => (n(c) < n(best) ? c : best), sig[0]);
  }
  typeOf(dev) { return this.sim.devices.get(dev)?.type || this.dev(dev)?.type; }
  pinExists(dev, pin) {
    if (typeof dev !== 'string' || dev.includes('/')) return false;
    const d = this.dev(dev);
    return !!d && !!MODULE[d.type].pinMap[pin];
  }
  // why a wire between a and b is not allowed (or null)
  wireProblem(a, b) {
    if (!this.pinExists(a?.dev, a?.pin) || !this.pinExists(b?.dev, b?.pin)) return 'That pin does not exist.';
    if (a.dev === b.dev && a.pin === b.pin) return 'A wire needs two different pins.';
    const key = pairKey(a, b);
    if (this.project.wires.some(w => pairKey(w.a, w.b) === key)) return 'Those two pins are already wired together.';
    return null;
  }
  finishWire(dev, pin) {
    if (this.tool?.kind !== 'wire') return null;
    const a = this.tool.from, b = { dev, pin };
    const why = this.wireProblem(a, b);
    if (why) { this.toast(why, 'warn'); return null; }
    const color = this.tool.color || this.wireColor;
    let id = null;
    this.edit(p => {
      let k = 1; while (p.wires.some(w => w.id === 'w' + k)) k++;
      id = 'w' + k;
      p.wires.push({ id, a: { ...a }, b, color });
    });
    this.tool = null;
    this.emit('tool', 'ui');
    return id;
  }
  cancelWire() { if (this.tool?.kind === 'wire') { this.tool = null; this.emit('tool', 'ui'); } }
  removeWire(id) {
    if (!this.wire(id)) return false;
    return this.edit(p => { p.wires = p.wires.filter(w => w.id !== id); });
  }
  // a colour from WIRE_COLORS, or 'auto' (red supply, black ground, varied signal colours)
  setWireColor(color, applyToSelected = false) {
    if (color === 'auto') { this.wirePinned = false; this.emit('ui', 'tool'); return true; }
    if (!WIRE_COLORS.includes(color)) return false;
    this.wireColor = color; this.wirePinned = true;
    if (this.tool?.kind === 'wire') this.tool = { ...this.tool, color };
    try { this.api.setSetting?.('robotWireColor', color); } catch { /* settings are optional */ }
    if (applyToSelected && this.sel?.kind === 'wire') {
      const id = this.sel.id;
      if (this.wire(id)?.color !== color) this.edit(p => { p.wires.find(w => w.id === id).color = color; });
    }
    this.emit('ui', 'tool');
    return true;
  }

  // ---------------- breadboards ----------------
  mount(devId, bbId) {
    const d = this.dev(devId), bb = this.dev(bbId);
    if (!d || !bb || !isBreadboard(bb.type)) return false;
    if (!mountable(d.type)) { this.toast(`The ${d.label} can't be plugged into a breadboard: wire it with jumper wires instead.`, 'warn'); return false; }
    const others = { ...this.project, devices: this.project.devices.filter(x => !isBreadboard(x.type) || x.id === bbId) };
    // dropped anywhere: put it over the breadboard first
    const [lx, lz] = toLocal(bb.pose, d.pose.x, d.pose.z);
    const pose = Math.abs(lx) < 41 && Math.abs(lz) < 27.5 ? d.pose : { ...d.pose, x: bb.pose.x, z: bb.pose.z };
    const fit = fitDrop(others, d.type, d.props, pose, devId);
    if (!fit.ok) { this.toast(`Could not plug the ${d.label} in: ${(fit.why || 'its pins do not line up with the holes.').replace(/^./, c => c.toLowerCase())}`, 'warn'); return false; }
    return this.edit(p => { const dd = p.devices.find(x => x.id === devId); dd.pose = fit.pose; dd.mount = { dev: bbId, pins: fit.pins }; });
  }
  unmount(devId) {
    const d = this.dev(devId);
    if (!d?.mount) return false;
    return this.edit(p => {
      const dd = p.devices.find(x => x.id === devId), bb = p.devices.find(x => x.id === d.mount.dev);
      dd.mount = null;
      // lift it off and set it down beside the breadboard
      if (bb) { const [wx, wz] = toWorld(bb.pose, 0, 27.5 + 6 + MODULE[dd.type].size[1] / 2); dd.pose = { ...dd.pose, x: snap(wx), z: snap(wz) }; }
    });
  }

  // ---------------- code ----------------
  setCode(devId, source) {
    if (!this.dev(devId) || typeof source !== 'string' || this.project.code[devId] === source) return;
    this.project = { ...this.project, code: { ...this.project.code, [devId]: source } };
    this.sim.project = this.project;
    this.saveSoon();
    this.updateDirty();
    this.emit('code');
  }
  // extra sketch tabs of a board: [{ name, text }] (see APP.md, code workspace)
  setTabs(devId, tabs) {
    if (!this.dev(devId) || !Array.isArray(tabs)) return;
    this.project = { ...this.project, tabs: { ...(this.project.tabs || {}), [devId]: tabs.map(t => ({ name: String(t.name), text: String(t.text ?? '') })) } };
    this.sim.project = this.project;
    this.saveSoon();
    this.updateDirty();
    this.emit('code');
  }
  showCode(devId) { if (this.dev(devId) && isMcu(this.dev(devId).type)) { this.codeDev = devId; this.emit('code', 'ui'); } }
  // The text the compiler sees, merged like the Arduino IDE builds a sketch (ide/tabs.js, the same merge the code
  // workspace uses): the main tab, the other .ino tabs in alphabetical order, "name.h" tabs pasted where they are
  // #included. → { source, map(line) → { tab, line } | null }
  merged(devId) {
    const tabs = this.project.tabs?.[devId] || [];
    const main = this.project.code[devId] ?? '';
    return mergeTabs(main, tabs, sketchName(this.project));
  }
  sourceOf(devId) { return this.merged(devId).source; }

  // ---------------- compile, upload, run ----------------
  compile(devId) {
    return this.guard('compiling', () => {
      const out = {};
      for (const d of this.sim.mcus) {
        if (devId && d.id !== devId) continue;
        out[d.id] = this.sim.compileOne(d, this.sourceOf(d.id));
      }
      this.compiled = { ...this.compiled, ...out };
      this.emit('compile');
      return out;
    }, {});
  }
  upload(devId) {
    const was = this.running;
    const r = this.guard('uploading', () => this.sim.upload(devId, this.sourceOf(devId)));
    if (r) {
      this.compiled = { ...this.compiled, [devId]: r };
      this.running = !!this.sim.running;
      if (this.running) this.started(!was);
      this.wake(); this.emit('compile', 'run', 'tick');
    }
    return r;
  }
  // the simulation (re)starts: restart the frame clock, don't judge the pace for a moment, follow a driving robot, and
  // check the mission at once, so what it watches (its per-step samplers) is in place from t = 0 rather than a second in
  started(fresh = true) {
    this.lastT = null;
    this.resetPace(); this.paceGrace = PACE_GRACE_S;
    if (fresh) { this.tickAcc = 0; this.missionAcc = 0; this.tetherAcc = 0; this.autoFollow(); }
    if (this.mission) this.evaluateMission();
  }
  // Run starts in the arena: the camera follows the robot that drives (unless the user turned following off)
  autoFollow() {
    if (this.followPref === false || this.view.follow || this.view.mode !== 'arena') return;
    const kit = this.project.devices.find(d => isMovingKit(d.type));
    if (kit) this.follow(kit.id, { auto: true });
  }
  run() {
    if (this.running) return true;
    if (!this.boards.length) { this.toast('Add a microcontroller board (for example an Arduino Uno) to run a program.', 'warn'); }
    const res = this.compile();
    const bad = Object.entries(res).filter(([, r]) => !r?.ok);
    if (bad.length) {
      for (const [id, r] of bad) {
        const e = r?.errors?.[0], d = this.dev(id), at = e?.line > 0 ? this.merged(id).map(e.line) : null;
        const tabs = (this.project.tabs?.[id] || []).length > 0;
        const where = at ? (tabs ? `${at.tab}, line ${at.line}: ` : `line ${at.line}: `) : e?.line ? `line ${e.line}: ` : '';
        this.notice('error', `The sketch for the ${d?.label || id} does not compile (${where}${e?.msg || 'unknown error'}).`, 'Fix the error shown in the code editor, then press Run again.', id);
      }
      this.toast(bad.length === 1 ? `Can't run: the sketch for the ${this.dev(bad[0][0])?.label} has an error. See the code editor.` : `Can't run: ${bad.length} sketches have errors. See the code editor.`, 'error');
      this.emit('run');
      return false;
    }
    this.guard('starting the simulation', () => {
      for (const d of this.sim.mcus) {
        const r = res[d.id], m = d.mcu;
        if (!r?.program || !m.flashed || m.flashed.res?.js === r.js) continue;
        // a changed sketch: flash it like an upload and restart that board
        m.flashed = { program: r.program, res: r };
        this.sim.restart(d, 'upload', 'new program');
      }
      this.sim.speed = this.speed;
      this.sim.start();
    });
    this.running = !!this.sim.running;
    if (this.running) this.started();
    this.wake();
    this.emit('run', 'tick');
    return this.running;
  }
  stop() {
    this.guard('stopping', () => this.sim.stop());
    this.running = false; this.resetPace();
    if (this.mission) this.evaluateMission();
    this.emit('run', 'tick');
  }
  reset() {
    this.guard('resetting', () => this.sim.reset());
    this.emit('run', 'tick', 'events');
  }
  // put robots, arms and objects back where the design has them (power-cycles the mechanics, not the boards)
  resetWorld() {
    this.guard('resetting the world', () => this.sim.phys?.reset?.());
    this.tautSeen.clear();
    this.emit('tick');
  }
  repair(devId) { this.guard('replacing a part', () => this.sim.repair(devId)); this.emit('tick', 'events'); }
  setSpeed(x) {
    const v = Math.min(2, Math.max(0.1, +x || 1));
    this.speed = v; this.sim.speed = v;
    this.emit('run', 'ui');
  }

  // ---------------- inputs ----------------
  setEnv(devId, key, value) {
    this.guard('changing an input', () => this.sim.setEnv(devId, key, value));
    // a shove ('push' on a car or balance bot) acts once: it is never saved, or every load would shove the robot again
    if (ONE_SHOT_ENV.has(key)) { this.emit('tick'); return; }
    const cur = this.project.env[devId] || {};
    if (cur[key] !== value) {
      this.project = { ...this.project, env: { ...this.project.env, [devId]: { ...cur, [key]: value } } };
      this.sim.project = this.project;
      this.saveSoon();
    }
    this.emit('tick');
  }
  // text, or raw bytes (a Uint8Array goes to the monitor unchanged: hex / binary sends)
  serialWrite(devId, data) {
    const out = data instanceof Uint8Array ? data : String(data);
    return this.guard('sending to the serial port', () => !!this.sim.serial(devId)?.write(out), false);
  }
  phoneWrite(text) { const r = this.guard('sending from the phone', () => this.sim.phone.write(String(text)), false); this.soon('phone'); return r; }
  remoteKey(key, devId = null) { const r = this.guard('pressing a remote key', () => this.sim.remote(devId, key), false); this.emit('tick'); return r; }
  setPhoneConfig(patch) {
    if (!isObj(patch)) return;
    this.project = { ...this.project, phone: { ...(this.project.phone || {}), ...clone(patch) } };
    this.sim.project = this.project;
    this.saveSoon();
    this.emit('phone');
  }

  // ---------------- camera ----------------
  // 'fit' (everything; in the arena the robot and a 60 cm square of floor around it, moving with it), 'top' (straight
  // down; the whole arena in arena mode), 'focus' (the selection), 'follow' (close to the robot)
  camera(kind = 'fit') { this.view = { ...this.view, cam: { n: this.view.cam.n + 1, kind } }; this.emit('view'); }
  // follow a driving robot (devId) or stop following (null). The camera comes close to the robot when it starts
  // following. { auto: true } is the controller's own choice (Run in the arena); a user's choice is remembered for
  // the design: after "stop following", Run no longer starts following on its own.
  follow(devId = null, { auto = false } = {}) {
    const ok = devId && isMovingKit(this.dev(devId)?.type);
    if (!auto) this.followPref = ok ? true : false;
    const was = this.view.follow;
    this.view = { ...this.view, follow: ok ? devId : null };
    if (ok && was !== devId) this.view = { ...this.view, cam: { n: this.view.cam.n + 1, kind: 'follow' } };
    this.emit('view');
  }
  setView(patch) { this.view = { ...this.view, ...patch }; this.emit('view'); }

  // ---------------- files ----------------
  newProject(board = 'uno') {
    if (this.mission) this.exitMission({ restore: false });
    this.loadProject(starterProject(board));
  }
  loadProject(project, { quiet = false, autosave = true } = {}) {
    if (!isObj(project) || !Array.isArray(project.devices)) {
      if (!quiet) this.toast('That is not a Robotics Lab design, so it was not opened.', 'error');
      return false;
    }
    let res;
    try { res = normalizeProject(project); } catch (err) { this.reportBug('opening the design', err); return false; }
    // the phone keeps what it remembers (known networks, paired devices) when another design is opened
    res.project = carryPhoneMemory(this.project, res.project);
    // in a mission, putting the mission's own solution on the bench (Load the solution) marks the attempt: it earns no
    // stars, one undo brings the user's own build back, and the build is kept with the mission (restoreMyBuild), so
    // leaving the mission or reloading the page does not lose it
    const m = this.mission && !this.missionLoad ? this.mission : null;
    const isSol = !!m?.def.solution && this.solutionHash(m.def) === hash(designSig(res.project));
    const before = isSol && !m.usedSolution ? this.snapshot() : null;
    if (before) this.keepMyBuild(m, this.project);
    this.stopQuietly();
    this.undoS = []; this.redoS = []; this.lastMerge = null;
    this.sel = null; this.tool = null; this.hoverPin = null; this.compiled = {};
    this.codeDev = null;
    this.project = res.project;
    this.syncSim(true);
    this.codeDev = this.boards[0]?.id || null;
    this.view = { ...this.view, mode: this.arena ? 'arena' : 'bench', follow: null, cam: { n: this.view.cam.n + 1, kind: 'fit' } };
    this.followPref = null;
    // a freshly opened design has no unsaved changes; open() says which saved design it is
    this.designId = null; this.savedAt = 0; this.loadN++;
    this.cleanHash = hash(designSig(this.project)); this.dirty = false;
    this.tautSeen.clear(); this.resetPace(); this.clearAlerts();
    if (m && isSol !== !!m.usedSolution) {
      m.usedSolution = isSol; m.awarded = false;
      m.status = FRESH_STATUS();
      this.saveMissionMeta();
      this.soon('mission');
    }
    if (before) this.undoS = [before];
    if (autosave) this.saveSoon();
    if (!quiet && res.notes.length) this.toast(res.notes[0] + (res.notes.length > 1 ? ` (and ${res.notes.length - 1} more fixes)` : ''), 'warn');
    this.emit('project', 'sel', 'tool', 'hover', 'run', 'compile', 'code', 'events', 'view', 'ui', 'tick', 'phone', 'serial', 'file');
    return true;
  }
  stopQuietly() { if (this.sim?.running) { try { this.sim.stop(); } catch { /* replaced anyway */ } } this.running = false; }
  // → true | false, or a Promise of that while the examples are still loading
  loadExample(id) {
    if (!this._examples) return this.loadExamples().then(() => (this._examples ? this.loadExample(id) : false));
    const ex = this._examples.find(e => e.id === id);
    if (!ex) return false;
    if (this.mission) this.exitMission({ restore: false });
    const ok = this.loadProject({ ...clone(ex.project), name: ex.project?.name || ex.title });
    if (ok) this.toast(`Opened the example “${ex.title}”. Press Run to try it.`);
    return ok;
  }
  exportIno(devId = this.codeDev) {
    const d = this.dev(devId);
    if (!d) return null;
    const slug = s => String(s).normalize('NFKD').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'sketch';
    const multi = this.boards.length > 1;
    const name = `${slug(this.project.name)}${multi ? '_' + slug(d.label) : ''}.ino`;
    const lines = this.wiringLines(devId);
    const head = [`// ${this.project.name} — sketch for the ${shortName(d.type)}${d.label !== shortName(d.type) ? ` ("${d.label}")` : ''}`];
    if (lines.length) head.push('// Wiring of this board:', ...lines.map(l => '//   ' + l));
    const text = head.join('\n') + '\n\n' + (this.project.code[devId] ?? '');
    const extra = (this.project.tabs?.[devId] || []).map(t => ({ name: t.name, text: t.text }));
    return { name, text, extra };
  }
  // "D9 → SG90 micro servo: Signal" for every pin of a board with a wire on it (or every pin of a board plugged into a
  // breadboard); pins tied together inside the board (the GNDs) give one line
  wiringLines(devId) {
    const d = this.dev(devId), def = MODULE[d?.type];
    if (!def) return [];
    const wired = new Set();
    for (const w of this.project.wires) for (const e of [w.a, w.b]) if (e.dev === devId) wired.add(e.pin);
    const out = [];
    for (const p of def.pins) {
      if (!d.mount && !wired.has(p.id)) continue;
      const info = this.guard('reading the wiring', () => this.pinInfo(devId, p.id));
      if (!info?.net.length) continue;
      const to = [...new Set(info.net.filter(q => q.dev.split('/')[0] !== devId).map(q => pinRef(q.devLabel, q.label)))];
      const name = info.gpio && !p.label.startsWith(info.gpio) ? `${p.label} (${info.gpio})` : p.label;
      if (to.length) out.push(`${name.padEnd(8)} → ${to.slice(0, 3).join(', ')}${to.length > 3 ? '…' : ''}`);
    }
    return [...new Set(out)];
  }
  // Keep the design in the lab's saved designs → { id, name, … } | null. A new saved design by default; with
  // { asNew: false } (or saveOver()) it writes over the saved design on the bench (robo.designId) when there is one.
  async save(name = this.project.name, { asNew = true } = {}) {
    const nm = String(name || '').trim().slice(0, 80) || this.project.name;
    if (nm !== this.project.name) this.setName(nm);
    this.saveNow();
    const snap = this.project, sigHash = hash(designSig(snap)), loadN = this.loadN;
    let over = !asNew && this.designId != null && typeof this.api.updateDesign === 'function' ? this.designId : null;
    let meta;
    try {
      if (over != null) {
        // the saved design may have been deleted meanwhile (another tab): then it is saved as a new one
        const r = await this.api.updateDesign(over, { name: nm, data: snap }).catch(e => { if (e?.status === 404) return 'gone'; throw e; });
        if (r === false || r == null) throw new Error('not saved');
        if (r === 'gone') over = null;
        else meta = { ...(isObj(r) ? r : {}), id: over, name: nm };
      }
      if (over == null) meta = await this.api.saveDesign(nm, snap, 'robotics');
      if (!isObj(meta)) throw new Error('not saved');
    } catch {
      this.toast('Could not save the design. It is still kept in this browser.', 'error');
      return null;
    }
    // another design may have been opened while this one was saving: then only the list changes
    if (this.loadN === loadN) {
      if (meta.id != null) this.designId = meta.id;
      this.savedAt = Date.now();
      this.cleanHash = sigHash;
      this.updateDirty();
      this.saveNow();
    }
    this.toast(over != null ? `Saved over “${nm}”.` : `Saved “${nm}”.`);
    this.emit('file', 'ui');
    await this.designs();
    return meta;
  }
  // "Save": write over the saved design on the bench, or save it as a new one when it was never saved
  saveOver() { return this.save(this.project.name, { asNew: false }); }
  // Rename a saved design → true | false. When it is the design on the bench, the bench takes the new name too, and it
  // stays "saved" if it had no other changes.
  async renameDesign(id, name) {
    const nm = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!nm || id == null) return false;
    const fail = msg => { this.toast(msg, 'error'); return false; };
    if (typeof this.api.updateDesign !== 'function') return fail('Renaming needs the lab’s server. Start it, then try again.');
    let r;
    try { r = await this.api.updateDesign(id, { name: nm }); } catch (e) {
      if (e?.status === 404) { await this.designs(); return fail('That design is no longer saved (it was deleted, maybe in another tab).'); }
      return fail('Could not rename that design. Check that the lab’s server is still running, then try again.');
    }
    if (r === false || r == null) return fail('Could not rename that design. Check that the lab’s server is still running, then try again.');
    if (this.designId != null && String(id) === String(this.designId)) {
      const clean = !this.dirty;
      if (nm !== this.project.name) this.edit(p => { p.name = nm; }, { merge: 'name' });
      if (clean) { this.cleanHash = hash(designSig(this.project)); this.updateDirty(); }
      this.saveNow();
      this.emit('file');
    }
    this.toast(`Renamed to “${nm}”.`);
    await this.designs();
    return true;
  }
  async designs() {
    try { this.designList = (await this.api.designs('robotics')) || []; } catch { this.designList = []; }
    this.emit('ui');
    return this.designList;
  }
  async open(id) {
    let d = null;
    try { d = await this.api.design(id); } catch { d = null; }
    if (!d?.data) { this.toast('That design could not be opened.', 'error'); return false; }
    if (this.mission) this.exitMission({ restore: false });
    const ok = this.loadProject({ ...d.data, name: d.name || d.data.name });
    if (ok) {
      this.designId = d.id ?? id;
      this.savedAt = finite(d.updated ?? d.created, 0) * 1000;
      this.emit('file');
      this.toast(`Opened “${d.name || this.project.name}”.`);
    }
    return ok;
  }
  async deleteDesign(id) {
    try { await this.api.deleteDesign(id); } catch { this.toast('Could not delete that design.', 'error'); return false; }
    // the design on the bench is no longer saved anywhere but the autosave
    if (id === this.designId) { this.designId = null; this.savedAt = 0; this.cleanHash = null; this.updateDirty(); this.saveNow(); this.emit('file'); }
    await this.designs();
    return true;
  }

  // ---------------- report & checks ----------------
  report() { return this.guard('building the build sheet', () => this.sim.report(), null); }
  checks() { return this.guard('checking the design', () => this.sim.checks(), []); }

  // ---------------- missions ----------------
  // robo.mission = { def, status, awarded, usedSolution, resumed }. Each mission keeps its own half-built design: starting
  // a mission again (or reloading the page during one) brings it back where it was left; restartMission() starts over
  // from the starter. Loading the mission's solution marks the attempt (usedSolution): it earns no stars until the
  // user starts over (or undoes back to their own build).
  // → true | false, or a Promise of that while the missions are still loading
  startMission(id, { fresh = false, quiet = false } = {}) {
    if (!this._missions) return this.loadMissions().then(() => (this._missions ? this.startMission(id, { fresh, quiet }) : false));
    const def = this._missions.find(m => m.id === id);
    if (!def) return false;
    this.saveNow();                                     // the free design (or the mission being left) is kept first
    const key = this.missionKey(id);
    const kept = !fresh && key ? this.storage.get(key, null) : null;
    const meta = !fresh && key ? this.storage.get(key + ':meta', null) : null;
    const back = isObj(kept) && Array.isArray(kept.devices);
    if (back) this.finishKeptCode(def, kept);
    const used = back && !!meta?.usedSolution;
    this.mission = { def, status: FRESH_STATUS(), awarded: false, usedSolution: used, resumed: back, mine: used ? this.readMyBuild(key) : null };
    this.missionLoad = true;
    try {
      const ok = back && this.loadProject(kept, { quiet: true, autosave: false });
      if (!ok) { Object.assign(this.mission, { resumed: false, usedSolution: false, mine: null }); this.loadProject(this.starterOf(def), { quiet: true }); }
    } finally { this.missionLoad = false; }
    this.setOpenMission(id);
    this.saveMissionMeta();
    if (this.mission.resumed && !quiet) this.toast(`Your build for “${def.title}” is back where you left it.`);
    this.emit('mission', 'ui');
    return true;
  }
  // a build kept from before the missions came with finished sketches: boards whose code was never touched (blank, or
  // still the old starter sketch) get the finished one; code the user wrote stays
  finishKeptCode(def, kept) {
    const done = def.starter?.code, old = def.replacedCode;
    if (!done || !old || !isObj(kept.code)) return;
    const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
    for (const id of Object.keys(done)) {
      const c = kept.code[id];
      if (kept.devices.some(d => d.id === id) && (!String(c ?? '').trim() || same(c, old[id]) || same(c, BLANK_SKETCH))) kept.code[id] = done[id];
    }
  }
  starterOf(def) { return def.starter ? clone(def.starter) : { ...starterProject(), name: def.title }; }
  // Start the open mission again from its starter (the half-built design is replaced; one undo brings it back)
  restartMission() {
    const m = this.mission;
    if (!m) return false;
    const before = this.snapshot();
    this.missionLoad = true;
    try { this.loadProject(this.starterOf(m.def), { quiet: true }); } finally { this.missionLoad = false; }
    Object.assign(m, { status: FRESH_STATUS(), awarded: false, usedSolution: false, resumed: false });
    this.undoS = [before];
    this.saveNow();
    this.toast(`Started “${m.def.title}” again from the starter. Undo brings your build back.`);
    this.emit('mission', 'ui');
    return true;
  }
  // The user's own build from before they loaded the mission's solution, kept with the mission ('<mission key>:mine'),
  // so it survives leaving the mission and reloading the page (the undo history does not). Not kept when it was still
  // the untouched starter: there is nothing of theirs to bring back.
  keepMyBuild(m, project) {
    const { phone: _phone, ...build } = project;
    let starter = null;
    try { starter = hash(designSig(normalizeProject(this.starterOf(m.def)).project)); } catch { starter = null; }
    m.mine = starter === hash(designSig(build)) ? null : clone(build);
    const k = this.missionKey(m.def.id);
    if (!k) return;
    try { if (m.mine) this.storage.set(k + ':mine', m.mine); else this.storage.del?.(k + ':mine'); } catch { /* storage full or blocked */ }
  }
  readMyBuild(key) {
    let b = null;
    try { b = key ? this.storage.get(key + ':mine', null) : null; } catch { b = null; }
    return isObj(b) && Array.isArray(b.devices) ? b : null;
  }
  // "Bring back my build": the open mission holds its loaded solution and the user had a build of their own before it
  get canRestoreMyBuild() { return !!(this.mission?.usedSolution && this.mission.mine); }
  // Put the user's own build back in place of the loaded solution (it can earn stars again); one undo returns to the
  // solution → true | false
  restoreMyBuild() {
    const m = this.mission;
    if (!this.canRestoreMyBuild) return false;
    const before = this.snapshot();
    let ok = false;
    this.missionLoad = true;
    try { ok = this.loadProject({ ...clone(m.mine), phone: this.project.phone }, { quiet: true }); } finally { this.missionLoad = false; }
    if (!ok) { this.toast('Your own build could not be opened, sorry. The solution stays on the bench.', 'error'); return false; }
    Object.assign(m, { status: FRESH_STATUS(), awarded: false, usedSolution: false });
    this.undoS = [before];
    this.saveNow();
    this.toast(`Your own build for “${m.def.title}” is back. Undo puts the solution back.`);
    this.emit('mission', 'ui');
    return true;
  }
  // a mission that was open when the page went away: load the missions, then open it with its half-built design
  resumeMission(id) {
    return Promise.resolve(this.loadMissions()).then(() => {
      if (this.mission || !this._missions?.some(m => m.id === id)) { if (!this.mission) this.setOpenMission(null); return false; }
      // something else was opened meanwhile (an example, a saved design): that wins
      if (this.loadN !== this.bootLoadN) { this.setOpenMission(null); return false; }
      return this.startMission(id, { quiet: true });
    });
  }
  exitMission({ restore = true } = {}) {
    if (!this.mission) return;
    this.saveNow();
    this.mission = null;
    this.setOpenMission(null);
    this.emit('mission', 'ui');
    if (restore && !this.restoreAutosave()) this.loadProject(starterProject(), { quiet: true, autosave: false });
  }
  // the fingerprint of a mission's solution (to recognise it when it is put on the bench)
  solutionHash(def) {
    const C = this.solHashes || (this.solHashes = new WeakMap());
    if (!C.has(def)) {
      let h = null;
      try { h = def.solution ? hash(designSig(normalizeProject(def.solution).project)) : null; } catch { h = null; }
      C.set(def, h);
    }
    return C.get(def);
  }
  missionStatus() { return this.mission ? this.evaluateMission() : null; }
  evaluateMission() {
    const m = this.mission;
    if (!m?.def?.check) return m?.status || null;
    let st;
    try { st = m.def.check(this.sim, this.project) || {}; }
    catch (err) { this.reportBug('checking the mission', err); return m.status; }
    const status = {
      pass: !!st.pass, progress: Math.min(1, Math.max(0, finite(st.progress, st.pass ? 1 : 0))),
      notes: Array.isArray(st.notes) ? st.notes.map(String) : [], stars: st.pass ? Math.min(3, Math.max(1, Math.round(finite(st.stars, 1)))) : 0,
    };
    // the mission's own solution shows that it works, but earns nothing
    if (m.usedSolution) {
      status.stars = 0; status.usedSolution = true;
      status.notes = [...status.notes, 'This is the solution you loaded, so it earns no stars. Start over from the starter and build it yourself to earn them.'];
    }
    const changed = JSON.stringify(status) !== JSON.stringify(m.status);
    m.status = status;
    if (status.pass && !m.usedSolution && (!m.awarded || status.stars > (m.awarded || 0))) {
      const before = this.progress[m.def.id] || 0;
      m.awarded = status.stars;
      if (status.stars > before) {
        this.progress = { ...this.progress, [m.def.id]: status.stars };
        try { this.api.setStars(m.def.id, status.stars); } catch { /* stars are also kept locally by api */ }
        this.toast(`Mission complete: ${m.def.title} (${'★'.repeat(status.stars)}${'☆'.repeat(3 - status.stars)})`, 'success');
      }
    }
    if (changed) this.emit('mission');
    return status;
  }
}

// parts carried by a breadboard or a robot keep their offset and turn relative to it when it moves from → to
function carryAlong(p, ids, from, to) {
  if (!ids.size) return;
  const dr = normRot(to.rot - from.rot);
  for (const d of p.devices) {
    if (!ids.has(d.id)) continue;
    const [lx, lz] = toLocal(from, d.pose.x, d.pose.z);
    const [rx, rz] = rotY(to.rot, lx, lz);
    d.pose = { x: to.x + rx, z: to.z + rz, rot: normRot(d.pose.rot + dr) };
  }
}
