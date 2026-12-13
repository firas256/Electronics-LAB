// Robotics Lab — simulation core (CONTRACTS.md §6): devices, nets, the analog circuit, the logic layer, the
// microcontrollers' runtimes, physics and the user's inputs, advanced in 1 ms substeps.
//
// Readings chosen where the contracts leave room:
// - Dependencies are injected: new RoboticsSim({ devices: DEVICES, lang: { compile, createRuntime }, libs: LIBS,
//   createPhysics }). index.js wires the real modules (createRoboticsSim()).
// - A board runs the last UPLOADED program (sim.upload). start() uploads the current code to boards that were never
//   flashed, so "load → start" just works. upload() starts the clock when it is stopped (like plugging the board in).
// - Each microcontroller keeps its own clock from the moment it booted (millis() restarts after a reset); sim.time is
//   the bench time and never jumps back.
// - reset() power-cycles everything: boards reboot, every device model's init() runs again on its existing state
//   (batteries keep their charge), capacitors are discharged, env and mechanics (poses) are kept, damage stays until
//   repair(). load() starts from discharged capacitors too.
// - In after(dev, S, ctx), ctx.dt is the time since the previous solve. Models set dev.status.powered there; for a
//   model without after() the device counts as powered.
// - ctx.drive(dev, pin, desc) is the logic-level output; when the device stamped an E.GPIO on that pin, the element
//   follows (level/duty) so the analog side agrees. ctx.driveAt(dev, pin, desc, tUs) does the same at a given moment
//   of the current substep, for devices that make several edges per substep (an encoder at speed): interrupts replay
//   each one in order. ctx.uartSend(dev, pin, byte, baud?) — baud defaults to the
//   device's props.baud or 9600.
// - sim.net is the simulated radio world (net/index.js, WIRELESS.md): Wi‑Fi, Bluetooth, BLE, ESP‑NOW and the phone
//   API (sim.net.phone). It is stepped every substep and reset on load; a board's radios go off the air when its HAL
//   resets. sim.phone (phase 1) is net.legacy: { text, lines, connected, write(str), clear(), recv(byteOrString),
//   available(), read() } — a text terminal over the phone's active Bluetooth/BLE-UART link. Typed text waits in it
//   until a link opens (or a phase-1 style model read()s it); what the robot sends on the link ends up in text.
// - sim.remote(devId?, key) calls the receiver model's remote(dev, key, ctx) when it has one, otherwise queues
//   { key, t } in dev.state.irQueue.
// - Extra methods: sim.repair(devId?) (replace damaged parts), sim.nets (live), sim.graph (net helpers).
// - sim.on('step', fn) calls fn({ t, tUs, dt }) after every 1 ms substep, once the boards, models, circuit, physics
//   and serial output of that substep are done (t and dt in seconds). Costs nothing while nobody listens; on()
//   returns the function that removes the listener.

import { MODULE, defaultProps } from '../manifest.js';
import { BOARDS, buildBoard, boardAfter, boardStep, pinLabel } from './boards.js';
import { Circuit } from './circuit.js';
import { buildNets } from './nets.js';
import { Logic } from './logic.js';
import { createHal } from './hal.js';
import { runChecks } from './checks.js';
import { buildReport, analyzePower, shortOn, shortAdvice } from './report.js';
import { createNet } from './net/index.js';

const DT_US = 1000;                 // substep: 1 ms of simulated time
const SOLVE_EVERY_US = 5000;        // the analog circuit is solved at least every 5 ms
const MAX_EVENTS = 300;
const OPEN_GND_NOTE = "Not powered: its GND isn't connected to the board's GND or the − of a supply.";
// how a kit's parts are named ("Robot car, 2WD left line sensor"); other keys are used as they are, in lower case
const SUB_NAMES = {
  ML: 'left motor', MR: 'right motor', FL: 'front-left motor', RL: 'rear-left motor', FR: 'front-right motor', RR: 'rear-right motor',
  US: 'ultrasonic sensor', LSL: 'left line sensor', LSC: 'middle line sensor', LSR: 'right line sensor', IMU: 'MPU6050',
  PAN: 'pan servo', TILT: 'tilt servo', MOT: 'stepper motor', MIN: 'home limit switch', MAX: 'far limit switch',
};
const MAX_TEXT = 100000, MAX_LINES = 2000;

// deterministic PRNG (mulberry32)
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const utf8 = str => Array.from(new TextEncoder().encode(String(str)));
// what the serial monitor sends: raw bytes as they are (each 0–255), anything else as UTF-8 text
const bytesOf = data => (data instanceof Uint8Array ? Array.from(data)
  : Array.isArray(data) ? data.map(x => (+x | 0) & 255) : utf8(data));
const fmtV = v => `${(+v).toFixed(2)} V`;

// text log with line list (serial monitor, phone)
function textLog() {
  const log = {
    text: '', lines: [''],
    append(s) {
      if (!s) return;
      log.text += s;
      if (log.text.length > MAX_TEXT) log.text = log.text.slice(-MAX_TEXT * 0.8);
      const parts = s.replace(/\r/g, '').split('\n');
      log.lines[log.lines.length - 1] += parts[0];
      for (let i = 1; i < parts.length; i++) log.lines.push(parts[i]);
      if (log.lines.length > MAX_LINES) log.lines.splice(0, log.lines.length - MAX_LINES);
    },
    clear() { log.text = ''; log.lines = ['']; },
  };
  return log;
}

// ROM boot messages the ESP32 family prints at 115200 baud on every reset
const ROM_RST = { power: ['0x1', 'POWERON_RESET'], restart: ['0xc', 'SW_CPU_RESET'], brownout: ['0xf', 'RTCWDT_BROWN_OUT_RESET'], reset: ['0x1', 'POWERON_RESET'], upload: ['0x1', 'POWERON_RESET'] };
function romLog(core, why) {
  const [code, name] = ROM_RST[why] || ROM_RST.power;
  if (core === 'esp32') {
    return `ets Jul 29 2019 12:21:46\r\n\r\nrst:${code} (${name}),boot:0x13 (SPI_FAST_FLASH_BOOT)\r\nconfigsip: 0, SPIWP:0xee\r\n` +
      'clk_drv:0x00,q_drv:0x00,d_drv:0x00,cs0_drv:0x00,hd_drv:0x00,wp_drv:0x00\r\nmode:DIO, clock div:1\r\n' +
      'load:0x3fff0030,len:1344\r\nload:0x40078000,len:13964\r\nload:0x40080400,len:3600\r\nentry 0x400805f0\r\n';
  }
  if (core === 'esp32c3') {
    return `ESP-ROM:esp32c3-api1-20210207\r\nBuild:Feb  7 2021\r\nrst:${code} (${name.replace('_RESET', '')}),boot:0xc (SPI_FAST_FLASH_BOOT)\r\n` +
      'SPIWP:0xee\r\nmode:DIO, clock div:1\r\nload:0x3fcd5820,len:0x458\r\nload:0x403cc710,len:0x814\r\nload:0x403ce710,len:0x2880\r\nentry 0x403cc710\r\n';
  }
  return '';
}

export class RoboticsSim {
  constructor({ devices = {}, lang = null, libs = {}, createPhysics = null, seed = 1 } = {}) {
    this.models = devices; this.lang = lang; this.libs = libs; this.makePhysics = createPhysics; this.seed = seed;
    this.project = null;
    this.devices = new Map(); this.top = []; this.all = []; this.mcus = [];
    this.events = []; this.listeners = new Map();
    this.running = false; this.tUs = 0; this._speed = 1; this.acc = 0;
    this.phys = null; this.physLast = null;
    this.graph = buildNets([], []);
    this.rand = prng(seed);
    this.circuit = new Circuit({
      keyOf: (d, p) => this.graph.keyOf(d, p), isNet: k => this.graph.isNet(k), refScore: k => this.graph.refScore(k), ccBlank: 0.02,
      isGroundPin: (d, p) => this.graph.devOf(d)?.def?.pinMap?.[p]?.kind === 'gnd',
    });
    this.needRebuild = true; this.lastSolveUs = 0; this.solving = false; this.solveFailed = false;
    this.i2cList = []; this.stepping = []; this.afterList = [];
    this.makeContexts();
    this.logic = new Logic(this.host);
    this.net = createNet(this);
    this.phone = this.net.legacy;
  }

  // ---------------- contexts ----------------
  makeContexts() {
    const sim = this;
    const ctx = {
      sim, t: 0, dt: DT_US / 1e6,
      level: (dev, pin) => sim.logic.level(dev, pin, ctx.t),
      volts: (dev, pin, ref = 'GND') => sim.volts(dev, pin, ref),
      sig: (dev, pin) => sim.logic.sig(dev, pin, ctx.t),
      drive: (dev, pin, desc) => sim.drive(dev, pin, desc, ctx.t),
      // the same at an earlier moment of this substep (tUs ≤ ctx.t): several edges in one substep, each at its time
      driveAt: (dev, pin, desc, tUs) => sim.drive(dev, pin, desc, Math.min(ctx.t, +tUs || ctx.t)),
      peers: (dev, pin) => sim.graph.peers(dev.id, pin),
      dirty: () => { sim.circuit.dirty = true; },
      damage: (dev, msg, o = {}) => sim.damage(dev, msg, o),
      warn: (dev, msg, o = {}) => sim.event('warn', dev, msg, o),
      info: (dev, msg) => sim.event('info', dev, msg),
      uartSend: (dev, pin, byte, baud) => sim.uartFromModule(dev, pin, byte, baud),
      rand: () => sim.rand(),
    };
    this.ctx = ctx;
    // what the boards' electrical models may also do
    this.bctx = Object.assign(Object.create(ctx), {
      set: (h, patch) => sim.circuit.set(h, patch),
      rebuild: () => { sim.needRebuild = true; },
      event: (level, dev, msg, o) => sim.event(level, dev, msg, o),
      killPin: (dev, n, msg, o) => sim.killPin(dev, n, msg, o),
      pinAdvice: (dev, n) => sim.pinAdvice(dev, n),
    });
    // what the HAL and the logic layer need from the sim
    this.host = {
      get graph() { return sim.graph; },
      get circuit() { return sim.circuit; },
      get logic() { return sim.logic; },
      get devices() { return sim.devices; },
      modelOf: dev => sim.modelOf(dev),
      thresholds: dev => sim.thresholds(dev),
      ctx: t => { ctx.t = t; return ctx; },
      fault: (dev, where, err) => sim.fault(dev, where, err),
      event: (level, dev, msg, o) => sim.event(level, dev, msg, o),
      globalUs: dev => sim.mcuNow(dev),
      rand: () => sim.rand(),
      solveNow: t => sim.solveNow(t),
      i2cDevices: () => sim.i2cList,
      powered: d => sim.powered(d),
      restartMcu: (dev, reason) => { dev.mcu.pendingRestart = reason; },
      serialOut: (dev, byte) => { dev.mcu.outBuf.push(byte); dev.mcu.txAt = sim.mcuNow(dev); },
      serialBaud: (dev, baud) => { dev.mcu.monitor.baud = baud; },
      uartToModules: (dev, pid, byte, baud) => sim.uartFromMcu(dev, pid, byte, baud),
      get phone() { return sim.phone; },
      get net() { return sim.net; },
      seriesPeers: (devId, pin) => sim.seriesPeers(devId, pin),
    };
  }

  // ---------------- project ----------------
  load(project) {
    this.project = project;
    this.devices = new Map(); this.top = []; this.all = []; this.mcus = [];
    this.events = []; this.running = false; this.tUs = 0; this.acc = 0; this.lastSolveUs = 0; this.solveFailed = false;
    this.rand = prng(hash(String(project?.name || '')) ^ this.seed);
    this.logic = new Logic(this.host);
    this.circuit.forget();
    this.net.reset();
    this.phone = this.net.legacy;
    for (const pd of project?.devices || []) this.addDevice(pd);
    this.relink();
    for (const dev of this.all) this.initDevice(dev);
    this.phys = this.makePhysics ? this.makePhysics(this) : null;
    this.physLast = null;
    this.phys?.reset?.();
    return this;
  }

  update(project) {
    if (!this.project) return this.load(project);
    this.project = project;
    const old = this.devices, keep = new Set();
    this.devices = new Map(); this.top = []; this.all = []; this.mcus = [];
    for (const pd of project?.devices || []) {
      const prev = old.get(pd.id);
      if (prev && prev.type === pd.type) {
        prev.props = { ...defaultProps(pd.type), ...(pd.props || {}) };
        prev.label = pd.label || prev.def.name; prev.mount = pd.mount || null; prev.pose = pd.pose || null;
        this.register(prev);
        keep.add(prev);
        if (prev.def.kit) this.addSubs(prev, old, keep);
      } else this.addDevice(pd);
    }
    this.relink();
    this.net.prune();
    for (const dev of this.all) if (!keep.has(dev)) this.initDevice(dev);
    return this;
  }

  addDevice(pd) {
    const def = MODULE[pd.type];
    if (!def) { this.event('error', null, `Unknown part type "${pd.type}" (${pd.id}): it was left out of the simulation.`); return null; }
    const dev = this.makeDev(pd.id, pd.type, { ...defaultProps(pd.type), ...(pd.props || {}) }, pd.label || def.name);
    dev.mount = pd.mount || null; dev.pose = pd.pose || null;
    dev.env = { ...(this.project?.env?.[pd.id] || {}) };
    this.register(dev);
    if (def.kit) this.addSubs(dev);
    return dev;
  }
  addSubs(kit, old = null, keep = null) {
    for (const s of kit.def.subs?.(kit.props) || []) {
      const id = `${kit.id}/${s.key}`;
      const prev = old?.get(id);
      let dev;
      if (prev && prev.type === s.type) {
        // the kit's props may have changed what it passes to this part (motor gearing, servo range…)
        dev = prev; keep.add(dev);
        dev.props = { ...defaultProps(s.type), ...(s.props || {}) };
        dev.label = `${kit.label} ${SUB_NAMES[s.key] || s.key.toLowerCase()}`;
      } else {
        dev = this.makeDev(id, s.type, { ...defaultProps(s.type), ...(s.props || {}) }, `${kit.label} ${SUB_NAMES[s.key] || s.key.toLowerCase()}`);
        dev.env = { ...(this.project?.env?.[id] || {}) };
      }
      dev.kitOf = kit.id; dev.subMap = s.map; dev.key = s.key;
      this.register(dev, true);
    }
  }
  makeDev(id, type, props, label) {
    const def = MODULE[type];
    const dev = {
      id, type, def, props, label, kitOf: null, mount: null, pose: null,
      state: {}, drive: {}, phys: {}, env: {}, display: null,
      status: { powered: false, damaged: null, warn: null }, mcu: null,
    };
    if (def.mcu && BOARDS[type]) dev.mcu = this.makeMcu(dev);
    return dev;
  }
  register(dev, sub = false) {
    this.devices.set(dev.id, dev);
    this.all.push(dev);
    if (!sub) this.top.push(dev);
    if (dev.mcu) this.mcus.push(dev);
  }
  makeMcu(dev) {
    const monitor = this.makeMonitor(dev);
    const m = {
      runtime: null, compiled: null, flashed: null, state: 'off', error: null, line: 0,
      hal: null, hs: null, t0: 0, bootAt: 0, radio: false, outBuf: [], monitor, lastOff: 'power', pendingRestart: null,
      bootWhy: 'power', txAt: -1e9, rxAt: -1e9, lowWarned: false,
      // the USB serial port's UTF-8 decoder, one for the board's whole life: a character whose bytes are flushed in two
      // 1 ms pieces (Serial.write(0xE2); delay(3); Serial.write(0x9C, 0x93)) still comes out as one '✓'
      dec: new TextDecoder('utf-8'),
    };
    Object.defineProperty(m, 'serialOut', { get: () => monitor.text, enumerable: true });
    dev.mcu = m;
    m.hal = createHal(this.host, dev);
    return m;
  }
  initDevice(dev) {
    if (dev.mcu) { dev.state.leds = { power: 0, builtin: 0, tx: 0, rx: 0 }; return; }
    const m = this.modelOf(dev);
    if (!m?.init) return;
    this.ctx.t = this.tUs;
    try { m.init(dev, this.ctx); } catch (err) { this.fault(dev, 'init', err); }
  }
  // nets, model lists, circuit and logic after the device list or wiring changed
  relink() {
    this.graph = buildNets(this.all, this.project?.wires || []);
    for (const p of this.graph.problems) this.event('warn', this.devices.get(p.dev) || null, p.msg);
    this.i2cList = this.all.filter(d => this.modelOf(d)?.i2c);
    this.stepping = this.all.filter(d => this.modelOf(d)?.step);
    this.needRebuild = true;
    this.circuit.dirty = true;
    this.logic.rebuild(this.tUs);
  }
  modelOf(dev) { return dev && !dev.mcu ? this.models[dev.type] || null : null; }
  powered(d) { return this.modelOf(d)?.after ? !!d.status.powered && !d.status.damaged : !d.status.damaged; }

  rebuildCircuit() {
    const C = this.circuit;
    C.begin();
    for (const dev of this.all) {
      const E = C.builder(dev.id);
      try {
        if (dev.mcu) buildBoard(dev, E, pin => this.graph.wired(dev.id, pin));
        else this.modelOf(dev)?.build?.(dev, E);
      } catch (err) { this.fault(dev, 'build', err); }
    }
    this.needRebuild = false;
    this.logic.rebuild(this.tUs);
  }

  // ---------------- compile and upload ----------------
  compile(devId) {
    const out = {};
    for (const dev of this.mcus) {
      if (devId && dev.id !== devId) continue;
      out[dev.id] = this.compileOne(dev, this.project?.code?.[dev.id] ?? '');
    }
    this.emit('compile', out);
    return out;
  }
  compileOne(dev, source) {
    const board = BOARDS[dev.type];
    let res;
    if (!this.lang?.compile) {
      res = { ok: false, errors: [{ line: 0, col: 0, msg: 'The Arduino compiler is not available in this build.' }], warnings: [], includes: [], usage: null, program: null };
    } else {
      try { res = this.lang.compile(String(source), { board, libs: this.libs }); } catch (err) {
        res = { ok: false, errors: [{ line: 0, col: 0, msg: `The compiler stopped unexpectedly: ${err.message}` }], warnings: [], includes: [], usage: null, program: null };
      }
      const u = res.usage;
      if (res.ok && u) {
        const errors = [...(res.errors || [])], warnings = [...(res.warnings || [])];
        if (u.flashBytes > board.flashBytes) errors.push({ line: 0, col: 0, msg: `Sketch too big: it needs ${u.flashBytes} bytes of program storage but the ${board.name} has ${board.flashBytes}. Remove unused libraries, long texts or big tables.` });
        if (u.ramBytes > board.ramBytes) errors.push({ line: 0, col: 0, msg: `Not enough memory: global variables use ${u.ramBytes} bytes but the ${board.name} has ${board.ramBytes}. Put fixed texts in F("…") and shrink arrays.` });
        else if (board.core === 'avr' && u.ramBytes > board.ramBytes * 0.75) warnings.push({ line: 0, col: 0, msg: 'Low memory available, stability problems may occur.' });
        if (errors.length !== (res.errors || []).length || warnings.length !== (res.warnings || []).length) res = { ...res, ok: errors.length === 0, errors, warnings };
      }
    }
    dev.mcu.compiled = res;
    return res;
  }
  upload(devId, source) {
    const dev = this.devices.get(devId);
    if (!dev?.mcu) return null;
    const res = this.compileOne(dev, source ?? this.project?.code?.[devId] ?? '');
    this.emit('compile', { [devId]: res });
    let uploadError = null;
    if (!res.ok) uploadError = 'Compilation error: fix the errors above, then upload again.';
    else if (dev.props.usb === false) uploadError = `Failed uploading: no upload port provided. Plug the USB cable into the ${dev.label} (turn on "USB cable" in its properties).`;
    else if (dev.status.damaged) uploadError = `Failed uploading: the ${dev.label} does not answer (it is damaged).`;
    else if (dev.state.fuseTripped) uploadError = `Failed uploading: the ${dev.label} disappeared from USB (its power was cut). Remove the heavy load and press Reset.`;
    if (uploadError) return { ...res, uploaded: false, uploadError };
    dev.mcu.flashed = { program: res.program, res };
    this.restart(dev, 'upload');
    if (!this.running) this.start();
    return { ...res, uploaded: true, uploadError: null };
  }

  // ---------------- run control ----------------
  start() {
    if (!this.project || this.running) return;
    for (const dev of this.mcus) {
      const m = dev.mcu;
      if (m.flashed) continue;
      const res = m.compiled || this.compileOne(dev, this.project.code?.[dev.id] ?? '');
      if (res.ok && res.program) m.flashed = { program: res.program, res };
    }
    this.running = true;
    this.emit('run', true);
  }
  stop() { if (this.running) { this.running = false; this.emit('run', false); } }
  get speed() { return this._speed; }
  set speed(x) { this._speed = Math.min(2, Math.max(0.1, +x || 1)); }
  get time() { return this.tUs / 1e6; }

  reset() {
    if (!this.project) return;
    for (const dev of this.all) {
      dev.status.warn = null;
      if (dev.mcu) {
        const st = dev.state;
        for (const k of ['fuseTripped', 'fuseHeat', 'reg5Hot', 'reg33Hot', 'reg5T', 'reg33T', 'vinHigh']) delete st[k];
        this.powerOff(dev, 'power');
      } else this.initDevice(dev);
    }
    this.circuit.forget();
    this.needRebuild = true;
    this.emit('reset', { dev: null, reason: 'power' });
  }
  repair(devId) {
    for (const dev of this.all) {
      if (devId && dev.id !== devId && dev.kitOf !== devId) continue;
      if (!dev.status.damaged && !dev.mcu) continue;
      dev.status.damaged = null; dev.status.warn = null;
      delete dev.state.dead;
      if (dev.mcu) {
        for (const p of Object.values(dev.mcu.hal.pins)) { p.dead = false; p.heat = 0; p.overT = 0; p.clamp = 0; p.clampHi = 0; }
        delete dev.state.deadPins; delete dev.state.pinWear;
        if (dev.mcu.state === 'dead') dev.mcu.state = 'off';
      } else this.initDevice(dev);
    }
    this.needRebuild = true;
  }

  step(frameSeconds) {
    if (!this.running || !this.project) return;
    const f = Math.min(Math.max(+frameSeconds || 0, 0), 0.05) * this._speed;
    this.acc += f * 1e6;
    while (this.acc >= DT_US) { this.acc -= DT_US; this.substep(); }
  }

  substep() {
    const t1 = this.tUs + DT_US;
    for (const dev of this.mcus) this.runMcu(dev, t1);
    this.tUs = t1;
    this.net.step(t1);
    const ctx = this.ctx;
    ctx.t = t1; ctx.dt = DT_US / 1e6;
    for (const dev of this.stepping) {
      try { this.models[dev.type].step(dev, ctx.dt, ctx); } catch (err) { this.fault(dev, 'step', err); }
    }
    for (const dev of this.mcus) {
      boardStep(dev, t1, this.bctx);
      dev.mcu.hal.tick(t1);
      const m = dev.mcu;
      if (m.state === 'boot' && t1 >= m.bootAt) this.startProgram(dev, t1);
    }
    if (this.needRebuild || this.circuit.dirty || t1 - this.lastSolveUs >= SOLVE_EVERY_US || this.circuit.motorsMoved()) this.solveNow(t1);
    if (this.phys) {
      try { this.phys.step(DT_US / 1e6); } catch (err) { this.fault(null, 'physics', err); }
      this.forwardPhysEvents();
    }
    this.flushSerial();
    if (this.listeners.get('step')?.size) this.emit('step', { t: t1 / 1e6, tUs: t1, dt: DT_US / 1e6 });
  }

  // ---------------- analog solve ----------------
  solveNow(t = this.tUs) {
    if (this.solving) return;
    this.solving = true;
    try {
      if (this.needRebuild) this.rebuildCircuit();
      const C = this.circuit;
      const dt = Math.max(1e-6, (t - this.lastSolveUs) / 1e6);
      C.solve(dt);
      if (!C.ok && !this.solveFailed) {
        this.solveFailed = true;
        this.event('warn', null, 'The electrical simulation could not settle at one moment; readings may be off briefly.', { fix: 'Look for a short circuit or a supply wired backwards.' });
      }
      this.lastSolveUs = t;
      const ctx = this.ctx;
      ctx.t = t; ctx.dt = dt;
      for (const dev of this.all) {
        const S = C.view(dev.id);
        if (dev.mcu) { boardAfter(dev, S, this.bctx, dt); continue; }
        const m = this.models[dev.type];
        if (!m?.after) continue;
        try { m.after(dev, S, ctx); } catch (err) { this.fault(dev, 'after', err); }
        this.openGroundNote(dev);
      }
      this.logic.afterSolve(t);
      for (const dev of this.mcus) this.mcuPower(dev, t);
    } finally { this.solving = false; }
  }

  // A part whose GND is wired but leads back to no source (empty breadboard holes, another part's loose GND) is
  // left out of the solve as unpowered; its status says why while that lasts (the Checks list explains the wiring).
  openGroundNote(dev) {
    const C = this.circuit, gk = this.graph.groundKeys(dev);
    // open: one of its ground keys is an open ground and none reaches a solved node (a loop: this runs every solve)
    let open = false;
    if (!dev.status.damaged) {
      for (let j = 0; j < gk.length; j++) { const k = gk[j]; if (k != null && C.hasNode(k)) { open = false; break; } if (k != null && !open) open = C.openGround(k); }
    }
    if (open && !dev.status.warn) { dev.status.warn = OPEN_GND_NOTE; dev.state._openGnd = true; }
    else if (!open && dev.state._openGnd) {
      if (dev.status.warn === OPEN_GND_NOTE) dev.status.warn = null;
      delete dev.state._openGnd;
    }
  }

  // ---------------- microcontrollers ----------------
  mcuNow(dev) {
    const m = dev.mcu;
    return m.state === 'running' && m.runtime ? m.t0 + m.runtime.now : this.tUs;
  }
  runMcu(dev, t1) {
    const m = dev.mcu;
    if (m.state !== 'running' || !m.runtime) return;
    const rt = m.runtime;
    try { rt.runUntil(t1 - m.t0); } catch (err) {
      m.state = 'error'; m.error = { line: rt.line || 0, msg: err.message };
      this.event('error', dev, `The program stopped: ${err.message}`, { line: rt.line });
      return;
    }
    m.line = rt.line;
    if (rt.state === 'error') {
      m.state = 'error'; m.error = rt.error;
      this.event('error', dev, rt.error?.line ? `Line ${rt.error.line}: ${rt.error.msg}` : String(rt.error?.msg || 'The program crashed.'), { line: rt.error?.line });
    } else if (rt.state === 'halted') m.state = 'halted';
    if (m.pendingRestart) { const why = m.pendingRestart; m.pendingRestart = null; this.restart(dev, 'restart', why); }
  }
  // supply / reset pin supervision after every solve
  mcuPower(dev, t) {
    const m = dev.mcu, b = BOARDS[dev.type], st = dev.state;
    if (dev.status.damaged) {
      if (m.state !== 'dead') { m.runtime = null; m.hal.rt = null; m.hal.reset(); m.state = 'dead'; }
      return;
    }
    const v = st.vcc ?? 0, held = this.resetHeld(dev);
    if (m.state === 'off') {
      if (v >= b.brownoutV + 0.15 && !held) this.boot(dev, t, m.lastOff);
      return;
    }
    if (v < b.brownoutV || held) {
      const was = m.state, radio = m.radio && b.wifi;
      this.powerOff(dev, held ? 'reset' : v > 0.05 ? 'brownout' : 'power');
      if (!held && v > 0.05 && was !== 'boot') {
        if (b.core === 'esp32') m.monitor.append('\r\nBrownout detector was triggered\r\n\r\n');
        this.event('warn', dev, `The ${dev.label} reset itself (brownout): its ${b.vcc} V supply dipped to ${fmtV(v)}, below the ${b.brownoutV} V the ${b.mcuName} needs.`, {
          fix: radio ? `Radio transmit bursts make the ${b.mcuName} draw about ${Math.round((b.coreA + b.radioA.peak) * 1000)} mA for a moment. Use a good USB cable/port or a stronger supply (at least 500 mA), and add a 100–470 µF capacitor between 3V3 and GND.`
            : 'Servos and motors pull the supply down when they start or stall. Give them their own supply (connect its − to GND) and add a 470–1000 µF capacitor across it.',
        });
      }
      return;
    }
    if (b.core === 'avr' && m.state === 'running' && v < b.minRunV && !m.lowWarned) {
      m.lowWarned = true;
      this.event('warn', dev, `The ${dev.label} runs at ${b.cpuMHz} MHz from only ${fmtV(v)}: the ${b.mcuName} is rated for that speed only above ${b.minRunV} V and may crash.`, { fix: 'Feed the 5V pin a proper 5 V (or 7–12 V into VIN).' });
    } else if (v >= b.minRunV) m.lowWarned = false;
  }
  resetHeld(dev) {
    if (dev.env.reset) return true;
    const r = BOARDS[dev.type].rails, C = this.circuit;
    for (const pin of [r.reset, r.en, r.run]) {
      if (!pin || !this.graph.wired(dev.id, pin)) continue;
      const k = this.graph.keyOf(dev.id, pin), kg = this.graph.keyOf(dev.id, r.gnd);
      if (C.hasNode(k) && !C.floatingKey(k) && C.vKey(k) - C.vKey(kg) < 0.8) return true;
    }
    return false;
  }
  powerOff(dev, why) {
    const m = dev.mcu;
    m.runtime = null; m.hal.rt = null;
    if (m.state !== 'off') m.hal.reset();
    m.state = 'off'; m.lastOff = why; m.error = null;
    this.circuit.dirty = true;
  }
  boot(dev, t, why) {
    const m = dev.mcu, b = BOARDS[dev.type];
    m.state = 'boot'; m.bootAt = t + b.bootMs * 1000; m.bootWhy = why || 'power';
    // what the program sent before the reset comes first; a character cut short by the reset ends as '\uFFFD'
    this.flushSerialOf(dev, true);
    m.monitor.append(romLog(b.core, m.bootWhy));
  }
  restart(dev, why, reason) {
    const m = dev.mcu;
    if (m.state === 'dead') return;
    const powered = m.state !== 'off';
    this.powerOff(dev, why);
    if (powered) this.boot(dev, this.tUs, why);
    this.emit('reset', { dev: dev.id, reason: reason || why });
  }
  startProgram(dev, t) {
    const m = dev.mcu;
    const strap = this.strapProblem(dev);
    if (strap) {
      m.state = 'download';
      this.event('warn', dev, strap.msg, { fix: strap.fix, pin: strap.pin });
      return;
    }
    m.hal.reset();
    m.radio = false;
    if (!m.flashed || !this.lang?.createRuntime) { m.state = 'empty'; return; }
    try {
      m.runtime = this.lang.createRuntime(m.flashed.program, m.hal, { libs: this.libs });
      if (!m.hal.rt) m.hal.rt = m.runtime;
    } catch (err) {
      m.state = 'error'; m.error = { line: 0, msg: err.message };
      this.event('error', dev, `The program could not start: ${err.message}`);
      return;
    }
    m.t0 = t; m.state = 'running'; m.error = null; m.line = 0;
  }
  // ESP boot-mode (strapping) pins sampled at reset
  strapProblem(dev) {
    const b = BOARDS[dev.type], C = this.circuit, gk = this.graph.keyOf(dev.id, b.rails.gnd);
    const volts = n => {
      const id = b.pins[n];
      if (!id || !this.graph.wired(dev.id, id)) return null;
      const k = this.graph.keyOf(dev.id, id);
      return C.hasNode(k) && !C.floatingKey(k) ? C.vKey(k) - C.vKey(gk) : null;
    };
    const low = n => { const v = volts(n); return v != null && v < 0.8; };
    const high = n => { const v = volts(n); return v != null && v > 2.0; };
    if (b.type === 'esp32') {
      if (low(0)) return { pin: 'GPIO0', msg: `The ${dev.label} started in download mode (waiting for an upload) because GPIO0 was LOW at reset, so your program doesn't run.`, fix: 'Move whatever pulls GPIO0 low to another pin, then press Reset.' };
      if (high(12)) return { pin: 'GPIO12', msg: `The ${dev.label} can't boot: GPIO12 was HIGH at reset, which selects 1.8 V flash ("flash read err").`, fix: 'Keep GPIO12 low or unconnected at power-up: move that wire to another pin.' };
    }
    if (b.type === 'esp32c3' && (low(9) || dev.env.boot)) return { pin: 'GPIO9', msg: `The ${dev.label} started in download mode because GPIO9 (BOOT) was LOW at reset.`, fix: 'Release BOOT (or move the wire off GPIO9) and press Reset.' };
    if (b.type === 'esp8266') {
      if (low(0)) return { pin: 'D3', msg: `The ${dev.label} started in flash mode because D3 (GPIO0) was LOW at reset.`, fix: 'Keep D3 high at power-up: move the button or module to another pin.' };
      if (low(2)) return { pin: 'D4', msg: `The ${dev.label} can't boot: D4 (GPIO2) must be HIGH at reset.`, fix: 'Move whatever pulls D4 low to another pin.' };
      if (high(15)) return { pin: 'D8', msg: `The ${dev.label} can't boot: D8 (GPIO15) must be LOW at reset.`, fix: 'Move whatever pulls D8 high to another pin.' };
    }
    return null;
  }

  // ---------------- damage, events ----------------
  damage(dev, msg, { pin, fix } = {}) {
    if (!dev) return;
    if (!dev.status.damaged) dev.status.damaged = msg;
    this.event('error', dev, msg, { pin, fix });
    this.emit('damage', { dev: dev.id, msg, pin, fix });
    this.needRebuild = true;
    this.circuit.dirty = true;
  }
  // the fix for an overloaded pin that is wired straight to a supply, GND or another output (null otherwise)
  pinAdvice(dev, n) {
    if (this._paFor !== this.graph) { this._paFor = this.graph; this._pa = analyzePower(this); }   // wiring only
    const b = BOARDS[dev.type];
    // the other output may have burnt out a moment earlier from the same short: still an output in the design
    const s = shortOn(this, this._pa, dev.id, b.pins[n], (bd, m) => bd.mcu?.hal.pins[m]?.mode === 'output');
    return s ? shortAdvice(s, pinLabel(b, n)) : null;
  }
  killPin(dev, n, msg, o = {}) {
    const p = dev.mcu.hal.pins[n];
    if (!p || p.dead) return;
    p.dead = true;
    (dev.state.deadPins ||= []).push(n);
    this.circuit.set(dev.mcu.hs?.gpio?.[n], { mode: 'input', pull: null, duty: 0 });
    this.logic.setDriver(dev, BOARDS[dev.type].pins[n], null, { t: this.tUs });
    this.event('error', dev, msg, o);
    this.emit('damage', { dev: dev.id, msg, pin: o.pin, fix: o.fix });
  }
  fault(dev, where, err) {
    const name = dev ? dev.label : 'simulation';
    this.event('error', dev, `Simulator problem in the ${name} model (${where}): ${err?.message || err}`, { fix: 'This is a bug in the simulator, not in your design.' });
  }
  event(level, dev, msg, o = {}) {
    // a repeat of a recent message (numbers may differ: "sagged to 3.22 V" / "3.2 V") is counted on the existing
    // entry, which keeps the latest wording, instead of flooding the list
    const id = dev?.id ?? null, t = this.tUs / 1e6, shape = String(msg).replace(/\d+(\.\d+)?/g, '#');
    for (let i = this.events.length - 1; i >= Math.max(0, this.events.length - 30); i--) {
      const e = this.events[i];
      // (not across pins: "D5 burnt out" and "D6 burnt out" are two facts)
      if (e.dev === id && e.level === level && (!o.pin || !e.pin || e.pin === o.pin) && (e.msg === msg || e.msg.replace(/\d+(\.\d+)?/g, '#') === shape)) {
        e.count = (e.count || 1) + 1; e.t = t; e.msg = msg;
        if (o.fix) e.fix = o.fix;
        this.emit('event', e);
        return e;
      }
    }
    const ev = { t, level, dev: id, msg };
    if (o.pin) ev.pin = o.pin;
    if (o.fix) ev.fix = o.fix;
    if (o.line) ev.line = o.line;
    this.events.push(ev);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    this.emit('event', ev);
    return ev;
  }
  forwardPhysEvents() {
    // the physics list is capped (old entries drop off the front): continue after the last one forwarded
    const ev = this.phys.events;
    if (!Array.isArray(ev) || !ev.length || ev[ev.length - 1] === this.physLast) return;
    for (let i = ev.lastIndexOf(this.physLast) + 1; i < ev.length; i++) {
      const e = ev[i];
      this.event(e.level || 'warn', this.devices.get(e.dev) || null, e.msg, { fix: e.fix });
    }
    this.physLast = ev[ev.length - 1];
  }
  on(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(fn);
    return () => this.listeners.get(name)?.delete(fn);
  }
  emit(name, data) {
    const ls = this.listeners.get(name);
    if (!ls) return;
    for (const fn of [...ls]) fn(data);
  }

  // ---------------- logic helpers ----------------
  // [vil, vih] of a device's inputs; one array reused by every call (the logic layer reads it at once)
  thresholds(dev) {
    const th = this._th || (this._th = [0, 0]);
    if (dev.mcu) {
      const b = BOARDS[dev.type], v = dev.state.vcc > 1 ? dev.state.vcc : b.vcc;
      th[0] = b.vilF * v; th[1] = b.vihF * v;
      return th;
    }
    const v = dev.state.vcc;
    if (v > 1.5) { th[0] = 0.3 * v; th[1] = 0.6 * v; } else { th[0] = 0.8; th[1] = 2.0; }
    return th;
  }
  drive(dev, pin, desc, t) {
    const h = this.circuit.gpioOf(dev.id, pin);
    if (h && desc != null) {
      const level = typeof desc === 'object' ? desc.level ?? (desc.duty > 0 || desc.pulseUs > 0 ? 1 : 0) : desc ? 1 : 0;
      const duty = typeof desc === 'object' && (desc.duty != null || desc.pulseUs) ? (desc.duty ?? desc.pulseUs / (desc.periodUs || 20000)) : level;
      this.circuit.set(h, { level, duty });
    }
    this.logic.setDriver(dev, pin, desc, { analog: !!h, t });
  }
  volts(dev, pin, ref = 'GND') {
    const g = this.graph, C = this.circuit;
    const k = g.keyOf(dev.id, pin);
    if (k == null) return 0;
    let kr = g.keyOf(dev.id, ref);
    if (kr == null) kr = g.groundKeys(dev)[0] ?? null;
    const v = C.vKey(k) - (kr == null ? 0 : C.vKey(kr));
    return Number.isFinite(v) ? v : 0;                   // an open ground (NaN): no voltage across the part
  }

  // ---------------- serial ----------------
  // Signals a module times or decodes (UART bytes, an echo pulse) reach the pins on the same net and, through a series
  // resistor (the top resistor of a 5 V → 3.3 V divider, a 1 kΩ protection resistor), the pins on its other side —
  // never into a ground or supply net
  seriesPeers(devId, pin) {
    const g = this.graph, out = [], seen = new Set([g.keyOf(devId, pin)]);
    const rail = k => (g.group(k)?.pins || []).some(p => /^(gnd|pwr)$/.test(this.devices.get(p.dev)?.def?.pinMap?.[p.pin]?.kind || ''));
    const walk = (id, p, hops) => {
      for (const peer of g.peers(id, p)) {
        const d = this.devices.get(peer.dev);
        if (d?.type !== 'resistor') { out.push(peer); continue; }
        const other = peer.pin === '1' ? '2' : '1', k = g.keyOf(d.id, other);
        if (hops >= 2 || !(+d.props.R <= 22000) || seen.has(k) || rail(k)) continue;
        seen.add(k);
        walk(d.id, other, hops + 1);
      }
    };
    walk(devId, pin, 0);
    return out;
  }
  uartFromMcu(dev, pid, byte, baud) {
    const ctx = this.ctx;
    for (const peer of this.seriesPeers(dev.id, pid)) {
      const d = this.devices.get(peer.dev);
      if (!d || d === dev || !this.graph.commonGround(d, dev)) continue;
      if (d.mcu) { this.deliverToMcu(d, peer.pin, byte, baud); continue; }
      const m = this.modelOf(d);
      if (!m?.uartRx) continue;
      let b = byte;
      const want = +d.props.baud;
      if (want && Math.abs(baud / want - 1) > 0.05) {
        b = (this.rand() * 256) | 0;
        this.event('warn', dev, `${dev.label} sends at ${baud} baud but the ${d.label} listens at ${want} baud: it receives garbage.`, { fix: `Use ${want} in begin(), or change the module's baud rate.` });
      }
      try { m.uartRx(d, peer.pin, b, ctx); } catch (err) { this.fault(d, 'uartRx', err); }
    }
  }
  uartFromModule(dev, pin, byte, baud) {
    const rate = +baud || +dev.props.baud || 9600;
    for (const peer of this.seriesPeers(dev.id, pin)) {
      const d = this.devices.get(peer.dev);
      if (!d || d === dev || !this.graph.commonGround(d, dev)) continue;
      if (d.mcu) this.deliverToMcu(d, peer.pin, byte, rate);
      else {
        const m = this.modelOf(d);
        if (m?.uartRx) { try { m.uartRx(d, peer.pin, byte, this.ctx); } catch (err) { this.fault(d, 'uartRx', err); } }
      }
    }
  }
  deliverToMcu(dev, pid, byte, baud) {
    const m = dev.mcu;
    if (m.state !== 'running') return;
    for (const key of m.hal.portsOnRx(pid)) m.hal.receive(key, [byte], baud);
    m.rxAt = this.mcuNow(dev);
  }
  // The bytes the boards sent over USB in this substep → their monitor's text and a 'serial' event
  // { dev, text, bytes }: text is decoded as a stream (an unfinished character waits for its next byte), bytes are
  // the raw bytes, for a monitor that decodes them itself (the IDE does, so a wrong baud rate garbles them for real).
  // A board whose USB cable is unplugged (props.usb === false) still records and reports them (its UART still sends;
  // the IDE shows nothing for a board without a port, and tests read what such a board printed).
  flushSerial() {
    for (const dev of this.mcus) if (dev.mcu.outBuf.length) this.flushSerialOf(dev, false);
  }
  flushSerialOf(dev, end) {
    const m = dev.mcu, bytes = Uint8Array.from(m.outBuf);
    m.outBuf.length = 0;
    const text = bytes.length ? m.dec.decode(bytes, { stream: !end }) : end ? m.dec.decode() : '';
    if (text) m.monitor.append(text);
    if (bytes.length || text) this.emit('serial', { dev: dev.id, text, bytes });
  }
  makeMonitor(dev) {
    const sim = this, log = textLog();
    const mon = {
      get text() { return log.text; },
      get lines() { return log.lines; },
      baud: 0, isOpen: false,
      append: s => log.append(s),
      // text goes out as UTF-8; a Uint8Array or an array of byte values goes to the board unchanged (hex / binary sends)
      write(data) {
        const m = dev.mcu;
        if (m.state !== 'running') return false;
        return m.hal.receive(0, bytesOf(data));
      },
      clear() { log.clear(); },
      // opening the monitor toggles DTR: AVR boards and the ESP32/ESP8266 auto-reset circuit restart the board
      open() {
        mon.isOpen = true;
        const b = BOARDS[dev.type];
        if (dev.props.usb !== false && (b.core === 'avr' || b.core === 'esp32' || b.core === 'esp8266')) sim.restart(dev, 'reset', 'serial monitor opened');
      },
      close() { mon.isOpen = false; },
    };
    return mon;
  }
  serial(devId) { return this.devices.get(devId)?.mcu?.monitor || null; }

  remote(devId, key) {
    let hit = false;
    for (const dev of this.all) {
      if (dev.type !== 'ir_receiver' || (devId && dev.id !== devId)) continue;
      const m = this.modelOf(dev);
      if (m?.remote) { try { m.remote(dev, key, this.ctx); } catch (err) { this.fault(dev, 'remote', err); } }
      else (dev.state.irQueue ||= []).push({ key, t: this.tUs });
      hit = true;
    }
    return hit;
  }

  // ---------------- user inputs, inspection ----------------
  setEnv(devId, key, value) {
    const dev = this.devices.get(devId);
    if (!dev) return;
    dev.env[key] = value;
    if (dev.mcu && key === 'boot' && dev.mcu.hs?.boot) this.circuit.set(dev.mcu.hs.boot, { on: !!value });
    this.circuit.dirty = true;
  }
  get nets() {
    const C = this.circuit;
    for (const net of this.graph.nets) {
      const live = C.hasNode(net.id) && !C.floatingKey(net.id);
      net.v = live ? C.vKey(net.id) : 0;
      const e = this.logic.byKey.get(net.id), drv = e && this.logic.active(e);
      net.logic = drv && drv !== 'many' ? drv.override ?? drv.desc.level : !live ? null : net.v >= 2.0 ? 1 : net.v <= 0.8 ? 0 : null;
    }
    return this.graph.nets;
  }
  netOf(devId, pinId) { return this.graph.netOf(devId, pinId); }
  connected(a, b) { return this.graph.connected(a, b); }
  // multimeter: volts between two pins (or against the board's GND / the circuit's 0 V)
  measure(a, b) {
    if (this.needRebuild || this.circuit.dirty || !this.circuit.ready) this.solveNow(this.tUs);
    const g = this.graph, C = this.circuit;
    const ka = a && g.keyOf(a.dev, a.pin);
    if (ka == null) return { v: 0, floating: true };
    let kb = b ? g.keyOf(b.dev, b.pin) : null;
    if (!b) { const board = this.mcus[0]; kb = board ? g.keyOf(board.id, BOARDS[board.type].rails.gnd) : null; }
    const floating = !C.hasNode(ka) || C.floatingKey(ka) || (kb != null && (!C.hasNode(kb) || C.floatingKey(kb)));
    return { v: floating ? 0 : C.vKey(ka) - (kb == null ? 0 : C.vKey(kb)), floating };
  }
  pinName(dev, n) { return pinLabel(BOARDS[dev.type], n); }

  checks() { return runChecks(this); }
  report() { return buildReport(this); }
}
