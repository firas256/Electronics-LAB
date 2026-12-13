// Game controller: level state, placement rules, probes, instruments, tests.
// Framework-free; React reads it through useGame() and the 3D scene through direct calls.
import { Sim, Tester, isHole, holeName, stripHoles } from '../sim/sim.js';
import { PARTS, pinsOf, rotXY, displayName, fmt } from '../sim/parts.js';
import { LEVELS, SANDBOX, setupSim, autoBody } from '../sim/levels.js';
import { Sound } from '../sim/audio.js';
import { NEEDS, BRIEFS, IDENTITY, sameIdentity } from './missions.js';
import { api } from '../shared/api.js';

export const ALL = [...LEVELS, SANDBOX];

// a part with legs on both sides of the centre channel (rows a–e are y 3–7, rows f–j are y 10–14)
export const straddles = c => { const ys = pinsOf(c).map(p => p.y); return ys.some(y => y >= 3 && y <= 7) && ys.some(y => y >= 10 && y <= 14); };
// what the hover text says about the voltage at a hole: nothing for an empty strip, “floating” when the strip has no
// path to the supply (the solver's leftover nanovolts there mean nothing), else the voltage
function voltText(sim, x, y) {
  const v = sim.vAt(x, y);
  if (v === null || !(Math.abs(v) < 1e4)) return '';
  return sim.floatingAt(x, y) ? ' · floating (not connected)' : ` · ${fmt(Math.abs(v) < 5e-4 ? 0 : v, 'V')}`;
}
LEVELS.forEach(L => { L.need = NEEDS[L.id] || []; if (BRIEFS[L.id]) L.brief = BRIEFS[L.id]; });
SANDBOX.need = [];
SANDBOX.brief = 'Every part, unlimited. Click a part to change its value. A 555 blinker is already running: try the oscilloscope on it.';

// how long the see-through inspector (endPinPeek) stays after the pin is let go: the gaps between the pins of the drawing
// are crossed without the drawer and the camera swinging back and forth
export const PIN_PEEK_LINGER = 700;
export const PROBES = {
  red: { name: 'red probe', col: '#e0392b' }, black: { name: 'black probe (COM)', col: '#25262a' },
  ch1: { name: 'CH1 probe', col: '#f2c418' }, ch2: { name: 'CH2 probe', col: '#29c7e6' }, gnd: { name: 'scope ground clip', col: '#3a3d42' },
};
export const MODES = [['OFF', 'OFF'], ['V', 'V⎓'], ['mA', 'mA'], ['A', 'A'], ['Ω', 'Ω'], ['beep', '•))'], ['diode', '▷|'], ['Hz', 'Hz']];
export const MODE_TIP = { OFF: 'Off', V: 'DC volts (10 MΩ input)', mA: 'Milliamps: in series, 400 mA fuse', A: 'Amps: in series, 10 A', 'Ω': 'Resistance: unpowered parts only', beep: 'Continuity beep', diode: 'Diode test: forward voltage', Hz: 'Frequency' };
export const TDIVS = [50e-6, 100e-6, 200e-6, 500e-6, 1e-3, 2e-3, 5e-3, 10e-3, 20e-3, 50e-3, 100e-3, 200e-3, 500e-3];
export const VDIVS = [0.1, 0.2, 0.5, 1, 2, 5];

function fmtMeter(v, mode) {
  if (mode === 'OFF') return ['', ''];
  if (!Number.isFinite(v)) return ['O.L', mode === 'Ω' || mode === 'beep' ? 'MΩ' : 'V'];
  const a = Math.abs(v);
  switch (mode) {
    case 'V': return a < 1 ? [(v * 1000).toFixed(1), 'mV'] : [v.toFixed(a < 10 ? 3 : 2), 'V'];
    case 'mA': return [(v * 1000).toFixed(a < 0.01 ? 3 : a < 0.1 ? 2 : 1), 'mA'];
    case 'A': return [v.toFixed(3), 'A'];
    case 'Ω': case 'beep': return a < 1000 ? [v.toFixed(1), 'Ω'] : a < 1e6 ? [(v / 1000).toFixed(a < 1e4 ? 3 : 2), 'kΩ'] : [(v / 1e6).toFixed(3), 'MΩ'];
    case 'diode': return [v.toFixed(3), 'V'];
    case 'Hz': return v >= 1000 ? [(v / 1000).toFixed(3), 'kHz'] : [v.toFixed(v < 100 ? 2 : 1), 'Hz'];
  }
  return ['', ''];
}
const DMM_NOTE = { V: 'Voltage of red relative to black.', mA: 'In series: break the circuit and bridge the gap with the probes.', A: 'High-current range: in series, like mA.', 'Ω': 'Disconnect power for a true reading.', beep: 'Beeps below 50 Ω.', diode: 'Red on the anode: shows the forward drop.', Hz: 'Counts cycles between the probes.' };

export class Game {
  constructor() {
    this.ch = new Map(); this.ver = {};
    this.li = 0; this.level = null; this.sim = null;
    this.tool = null; this.pending = null; this.rot = 0; this.sel = null;
    this.hoverHole = null; this.hoverComp = null; this.drag = null; this.ghost = null; this.mouse = null; this.pinHL = null;
    this.selectHint = null; // a placed part under the pointer that a click would select (a part is in hand but can't go there)
    this.pinPeek = false; this.pinCard = null; this.peekEnded = false; // see endPinPeek()
    this.placedN = 0; // parts placed since the current tool was picked
    this.paused = false; this.speed = 1; this.showFlow = true; this.showVolt = false;
    this.hints = 0; this.burnt = false; this.undoS = []; this.redoS = [];
    this.testing = false; this.testText = ''; this.result = null; this.probe = null;
    this.progress = {}; this.wireColor = 'red'; this.tab = 'dmm'; this.instrOpen = false;
    this.toasts = []; this.overlay = null; this.win = null; this.tip = ''; this.status = '';
    this.fx = []; this.cam = { n: 0, kind: 'fit' };
    this.snd = new Sound();
    this.scope = { tdiv: 100e-3, vdiv: 2, buf: [], next: 0, N: 500 };
    this.dmmView = { val: '', unit: '', note: '', badge: '', fuseOut: false };
    this.beep = false; this.slow = 0; this._uiT = 0; this._dmmT = 0; this._saveT = 0; this._resetArm = 0;
    this.ready = false; this.designs = [];
  }

  // ---------- change notification ----------
  subscribe(channel, fn) {
    if (!this.ch.has(channel)) this.ch.set(channel, new Set());
    this.ch.get(channel).add(fn);
    return () => this.ch.get(channel).delete(fn);
  }
  emit(channel = 'ui') {
    this.ver[channel] = (this.ver[channel] || 0) + 1;
    this.ch.get(channel)?.forEach(f => f());
    if (channel === 'ui') { this.ver.tick = (this.ver.tick || 0) + 1; this.ch.get('tick')?.forEach(f => f()); }
  }
  version(channel) { return this.ver[channel] || 0; }

  // ---------- boot & levels ----------
  async boot() {
    this.apiOnline = await api.init();
    const [progress, settings] = await Promise.all([api.progress(), api.settings()]);
    this.progress = progress;
    this.snd.setOn(settings.sound ?? true);
    this.wireColor = settings.wireColor || 'red';
    const li = Math.min(ALL.length - 1, Math.max(0, settings.lastLevel ?? 0));
    await this.loadLevel(li);
    if (!settings.seenIntro) { this.overlay = 'intro'; api.setSetting('seenIntro', true); }
    this.ready = true;
    this.emit();
  }
  async loadLevel(i, opts = {}) {
    this.li = i; this.level = ALL[i];
    const L = this.level;
    this.tool = null; this.pending = null; this.sel = null; this.drag = null; this.ghost = null; this.probe = null;
    this.undoS = []; this.redoS = []; this.result = null; this.hints = 0; this.burnt = false;
    let sim = null;
    const saved = opts.fresh ? null : (opts.board || await api.board(L.id));
    if (saved && saved.sim) {
      try { sim = Sim.fromJSON(saved.sim); this.hints = saved.hints || 0; this.burnt = !!saved.burnt; }
      catch (err) { console.warn('could not restore board', err); sim = null; }
    }
    if (!sim) sim = setupSim(L);
    this.attach(sim);
    api.setSetting('lastLevel', i);
    this.cam = { n: this.cam.n + 1, kind: 'fit' };
    this.emit(); this.emit('cam'); this.emit('board');
  }
  attach(sim) {
    this.sim = sim;
    sim.onStep = s => this.scopeSample(s);
    this.scope.buf.length = 0; this.scope.next = 0;
  }
  saveSoon() {
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => api.saveBoard(this.level.id, { sim: this.sim.toJSON(), hints: this.hints, burnt: this.burnt }), 500);
  }
  changed() { this.result = null; this.emit(); this.emit('board'); this.saveSoon(); }

  // ---------- undo ----------
  snapshot() { return { sim: this.sim.toJSON(), selId: this.sel?.id }; }
  pushUndo() { this.undoS.push(this.snapshot()); if (this.undoS.length > 100) this.undoS.shift(); this.redoS = []; }
  restore(snap) {
    const env = { ...this.sim.env };
    const sim = Sim.fromJSON(snap.sim); sim.env = env;
    this.attach(sim);
    this.sel = sim.byId(snap.selId) || null;
    this.changed();
  }
  undo() { if (!this.undoS.length) return; this.redoS.push(this.snapshot()); this.restore(this.undoS.pop()); }
  redo() { if (!this.redoS.length) return; this.undoS.push(this.snapshot()); this.restore(this.redoS.pop()); }

  // ---------- tools ----------
  pickEntry(entry, extra = {}) {
    this.snd.unlock();
    const same = this.tool && this.tool.type === entry.type && JSON.stringify(this.tool.props) === JSON.stringify(entry.props) && this.tool.label === extra.label;
    this.tool = same ? null : { type: entry.type, props: { ...entry.props }, name: entry.name, label: extra.label, tag: extra.tag };
    this.pending = null; this.probe = null; this.sel = null; this.rot = 0; this.ghost = null; this.selectHint = null; this.placedN = 0;
    this.emit();
  }
  setWireColor(k, recolorSelected = false) { this.wireColor = k; api.setSetting('wireColor', k); if (recolorSelected && this.sel?.type === 'wire' && !this.sel.locked) { this.pushUndo(); this.sel.props.color = k; this.changed(); } else this.emit(); }
  cancel() {
    if (this.pending) this.pending = null;
    else if (this.tool) { this.tool = null; this.placedN = 0; }
    else if (this.probe) this.probe = null;
    else this.sel = null;
    this.ghost = null; this.selectHint = null;
    this.emit();
  }
  get modeText() {
    if (this.probe) return `Click a hole to touch the ${PROBES[this.probe].name} to it · Esc to stop`;
    if (!this.tool) return '';
    const t = this.tool, def = PARTS[t.type], pn = def.pinNamesOf({ type: t.type, props: { ...(def.props || {}), ...t.props } });
    // the catalog name in running text: "Red LED" → "red LED"; "IRF540N N-channel MOSFET", "NE555" and "Zener" stay as they are
    const name = t.type === 'wire' ? 'wire' : (t.name || def.label || def.name).replace(/^(?!Zener)[A-Z](?=[a-z])/, ch => ch.toLowerCase());
    // after the first one the tool stays in the hand: say so, and how to get back to selecting parts
    const more = this.placedN > 0 && !this.pending;
    if (def.kind === 'fixed') return more ? `Click to place another ${name} · click a part to select it · R rotates · Esc stops placing` : `Place the ${name} · R rotates · Esc cancels`;
    if (more) return `Click to place another ${name} · click a part to select it · Esc stops placing`;
    const lead = (i, n) => (/^[12]$/.test(n || '') || !n ? ['first', 'second'][i] + ' lead' : `${n} lead`);
    if (!this.pending) return t.type === 'wire' ? 'Click the hole where the wire starts' : `Click a hole for the ${lead(0, pn[0])} of the ${name}`;
    return t.type === 'wire' ? 'Click the hole where the wire ends · Esc cancels' : `Now the ${lead(1, pn[1])} · Esc cancels`;
  }

  // ---------- placement rules ----------
  reservedLabels() {
    const s = new Set();
    for (const it of this.level.need || []) if (it.label) s.add(it.label);
    for (const p of this.level.pre || []) if (p.label) s.add(p.label);
    return s;
  }
  nextLabel(prefix) {
    const used = new Set(this.sim.comps.map(c => c.label)), res = this.reservedLabels();
    for (let k = 1; ; k++) if (!used.has(prefix + k) && !res.has(prefix + k)) return prefix + k;
  }
  // a placed part takes the mission label it matches (exact identity first, then any of the same type)
  assignLabel(c, want) {
    const used = new Set(this.sim.comps.map(o => o.label));
    if (want?.label && !used.has(want.label)) { c.label = want.label; if (want.tag) c.tag = want.tag; return; }
    const free = (this.level.need || []).filter(it => it.label && it.type === c.type && !used.has(it.label));
    const hit = free.find(it => sameIdentity(c, it)) || free[0];
    if (hit) { c.label = hit.label; if (hit.tag) c.tag = hit.tag; return; }
    c.label = this.nextLabel(PARTS[c.type].prefix);
  }
  // labels this part could take instead (for the inspector)
  labelChoices(c) {
    const res = (this.level.need || []).filter(it => it.label && it.type === c.type).map(it => ({ label: it.label, tag: it.tag, note: IDENTITY[c.type] ? it.props[IDENTITY[c.type][0]] : '' }));
    if (!res.length) return [];
    if (!res.some(r => r.label === c.label)) res.unshift({ label: c.label, tag: c.tag });
    return res;
  }
  relabel(c, label) {
    const want = (this.level.need || []).find(it => it.label === label);
    const other = this.sim.comps.find(o => o !== c && o.label === label);
    this.pushUndo();
    if (other) { other.label = c.label; other.tag = (this.level.need || []).find(it => it.label === c.label)?.tag; }
    c.label = label; c.tag = want?.tag;
    this.changed();
  }
  maxLen(type) { return type === 'wire' || PARTS[type].kind === 'float' ? Infinity : 12; }
  freeAt(occ, p) { return isHole(this.sim.cols, p.x, p.y) && !occ.has(p.x + ',' + p.y); }
  validate(c, ignore) {
    const occ = this.sim.occupancy(ignore), pins = pinsOf(c), bad = [], good = [], seen = new Set();
    for (const p of pins) {
      const k = p.x + ',' + p.y;
      if (!this.freeAt(occ, p) || seen.has(k)) bad.push(p); else good.push(p);
      seen.add(k);
    }
    let ok = !bad.length;
    if (PARTS[c.type].kind !== 'fixed') {
      const [a, b] = c.pins;
      if (a.x === b.x && a.y === b.y) ok = false;
      if (Math.hypot(a.x - b.x, a.y - b.y) > this.maxLen(c.type)) ok = false;
    }
    return { ok, bad, good };
  }
  // anchor (c.at) of a fixed part whose footprint centre is at (wx, wy), unrounded
  fixedIdeal(type, rot, wx, wy) {
    const fp = PARTS[type].fp; let cx = 0, cy = 0;
    for (const [x, y] of fp) { cx += x; cy += y; }
    cx /= fp.length; cy /= fp.length;
    const [rx, ry] = rotXY(cx, cy, rot);
    return { x: wx - rx, y: wy - ry };
  }
  fixedAt(type, rot, wx, wy) {
    const p = this.fixedIdeal(type, rot, wx, wy);
    return { x: Math.round(p.x), y: Math.round(p.y) };
  }
  // A fixed part at the anchor nearest to `ideal` where every leg has its own free hole. Other parts go exactly where
  // they are pointed (or show red where they don't fit). Chips (DIP) belong across the centre channel: with plain rounding
  // only a one-row band (body centre 8.0–9.0) puts both rows of legs either side of it, and anywhere else the legs land
  // in the channel and the chip shows red over free holes. So a chip takes the nearest spot where all its legs fit,
  // counting a spot across the channel two rows nearer: aimed anywhere from row d to row h it straddles the channel, and
  // only aimed well inside one half does it sit there (its facing legs then share strips). Returns { c, ok, bad, good }.
  fitFixed(c, ideal, ignore) {
    const at = { x: Math.round(ideal.x), y: Math.round(ideal.y) };
    const exact = { ...c, at };
    const v = this.validate(exact, ignore);
    if (!PARTS[c.type].chip) return { c: exact, ...v };
    let best = null;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -1; dx <= 1; dx++) {
      const cand = { ...c, at: { x: at.x + dx, y: at.y + dy } };
      const raw = Math.hypot(cand.at.x - ideal.x, cand.at.y - ideal.y);
      if (raw > 3.2) continue;
      const w = this.validate(cand, ignore);
      if (!w.ok) continue;
      const d = raw - (straddles(cand) ? 2 : 0);
      if (!best || d < best.d - 1e-9) best = { d, cand, w };
    }
    return best ? { c: best.cand, ...best.w } : { c: exact, ...v };
  }
  toolComp() {
    const t = this.tool, def = PARTS[t.type];
    const props = { ...(def.props || {}), ...t.props };
    if (t.type === 'wire') props.color = this.wireColor;
    return { type: t.type, props, state: {} };
  }
  place(c) {
    this.pushUndo();
    c.state = {};
    this.sim.add(c);
    this.assignLabel(c, this.tool);
    if (PARTS[c.type].kind === 'float') c.body = autoBody(this.sim, c);
    if (this.tool?.label) this.tool = null; // a mission part is placed once
    this.pending = null; this.ghost = null; this.placedN++;
    this.snd.tick();
    this.changed();
  }
  removeComp(c) {
    if (!c || c.locked) return;
    this.pushUndo();
    this.sim.remove(c);
    if (this.sel === c) this.sel = null;
    this.changed();
  }
  rotateComp(c) {
    if (!c || c.locked || PARTS[c.type].kind !== 'fixed') return false;
    const old = c.rot || 0, fp = PARTS[c.type].fp;
    let cx = 0, cy = 0;
    for (const [x, y] of fp) { cx += x; cy += y; } cx /= fp.length; cy /= fp.length;
    for (let k = 1; k < 4; k++) {
      const r = (old + k) & 3;
      const [ax, ay] = rotXY(cx, cy, old), [bx, by] = rotXY(cx, cy, r);
      const cand = { ...c, rot: r, at: { x: Math.round(c.at.x + ax - bx), y: Math.round(c.at.y + ay - by) } };
      if (this.validate(cand, c).ok) { this.pushUndo(); c.rot = cand.rot; c.at = cand.at; this.sim.dirty = true; this.changed(); return true; }
    }
    this.toast('No room to rotate it here', 'info');
    return false;
  }
  flipComp(c) {
    if (!c || c.locked || PARTS[c.type].kind === 'fixed') return;
    this.pushUndo(); c.pins.reverse(); this.sim.dirty = true; this.changed();
  }
  editProp(c, k, raw, live = false) {
    const v = typeof raw === 'number' || isNaN(+raw) ? raw : +raw;
    if (!live) this.pushUndo();
    c.props[k] = v;
    if (!live && (c.type === 'nmos' || c.type === 'pmos')) c.state = { T: c.state.T };
    this.sim.dirty = true;
    if (live) { this.saveSoon(); this.emit('board'); } else this.changed();
  }
  setKnob(c, pos) { c.state.pos = Math.max(0, Math.min(1, pos)); this.saveSoon(); this.emit('tick'); }
  setHeld(c, on) { c.state.pressed = !!on; this.sim.kick(); this.emit('tick'); }
  select(c) { this.sel = c; this.emit(); }

  // ---------- pointer input from the 3D view ----------
  // pick = { hole, wx, wy (board plane), mx, my (mat plane), comp, probe, knobZone, px, py }
  pointerDown(pick, ev) {
    this.snd.unlock();
    this.mouse = pick;
    const base = { px0: pick.px, py0: pick.py, moved: false, pick0: pick };
    if (ev.button === 2 || ev.shiftKey && !this.tool && !pick.comp) { this.drag = { kind: 'camera', mode: 'pan', ...base }; return 'camera'; }
    if (this.probe || this.tool) { this.drag = { kind: 'click', ...base }; return 'maybe'; }
    if (pick.probe) { this.setProbe(pick.probe, null); this.probe = pick.probe; this.drag = { kind: 'probeDrag', ...base }; this.emit(); return 'handled'; }
    const c = pick.comp;
    if (!c) { this.drag = { kind: 'empty', ...base }; return 'maybe'; }
    const def = PARTS[c.type];
    this.sel = c; this.emit();
    let end = -1;
    if (def.kind !== 'fixed' && c.pins) c.pins.forEach((p, i) => { if (Math.hypot(p.x - pick.wx, p.y - pick.wy) < 0.6) end = i; });
    const orig = { at: c.at && { ...c.at }, pins: c.pins && c.pins.map(p => ({ ...p })), body: c.body && { ...c.body } };
    const common = { c, end, orig, wx0: pick.wx, wy0: pick.wy, mx0: pick.mx, my0: pick.my, ...base };
    if (ev.shiftKey && !c.locked) { this.drag = { kind: 'select', ...common }; return 'handled'; }
    if (def.interact === 'press' && !c.burned) { c.state.pressed = true; this.sim.kick(); this.snd.tick(); this.drag = { kind: 'press', ...common }; this.emit('tick'); return 'handled'; }
    if (def.interact === 'knob' && pick.knobZone) { this.drag = { kind: 'knob', pos0: c.state.pos ?? 0.5, ...common }; return 'handled'; }
    this.drag = { kind: def.interact === 'toggle' ? 'toggle' : 'select', ...common };
    return 'handled';
  }
  pointerMove(pick) {
    this.mouse = pick;
    const d = this.drag, was = this.selectHint, ghostWas = this.ghost?.ok;
    const hh = pick.hole, hc = this.tool || this.probe ? null : pick.comp;
    const hoverChanged = (hh?.x !== this.hoverHole?.x || hh?.y !== this.hoverHole?.y) || hc !== this.hoverComp;
    this.hoverHole = hh; this.hoverComp = hc;
    if (d) {
      if (!d.moved && Math.hypot(pick.px - d.px0, pick.py - d.py0) > 6) {
        d.moved = true;
        if (d.kind === 'click' || d.kind === 'empty') { d.kind = 'camera'; d.mode = 'orbit'; }
      }
      if (d.kind === 'knob') { d.c.state.pos = Math.max(0, Math.min(1, d.pos0 - (pick.py - d.py0) / 160)); this.emit('tick'); }
      else if ((d.kind === 'select' || d.kind === 'toggle' || d.kind === 'press') && d.moved && !d.c.locked) {
        if (d.kind === 'press') { d.c.state.pressed = false; this.sim.kick(); }
        d.kind = 'move';
      }
    }
    this.computeGhost();
    if (hoverChanged || d?.kind === 'move' || this.selectHint !== was || this.ghost?.ok !== ghostWas || this.tool) this.updateTip();
  }
  pointerUp(pick) {
    const d = this.drag; this.drag = null;
    if (!d) return;
    if (pick) this.mouse = pick;
    if (d.kind === 'click' || d.kind === 'probeDrag') {
      if (this.probe) {
        const h = pick?.hole;
        if (h) {
          const k = this.probe;
          this.setProbe(k, h); this.snd.tick();
          this.probe = k === 'red' && !this.sim.dmm.black ? 'black' : null;
          this.emit();
        } else if (d.kind === 'probeDrag' && d.moved) { this.probe = null; this.emit(); }
        return;
      }
      if (this.tool && pick) this.toolClick(pick);
      return;
    }
    if (d.kind === 'press') { d.c.state.pressed = false; this.sim.kick(); this.emit('tick'); return; }
    if (d.kind === 'toggle' && !d.moved) { this.pushUndo(); d.c.state.pos = d.c.state.pos ? 0 : 1; this.sim.kick(); this.snd.tick(); this.saveSoon(); this.emit('tick'); return; }
    if (d.kind === 'knob') { this.saveSoon(); return; }
    if (d.kind === 'empty' && !d.moved) { if (this.sel) { this.sel = null; this.emit(); } return; }
    if (d.kind === 'move') {
      this.computeGhost(d);
      if (d.ok && d.cand) {
        this.pushUndo();
        const c = d.c;
        if (c.at) c.at = d.cand.at;
        if (c.pins) c.pins = d.cand.pins;
        if (c.body) c.body = d.cand.body;
        this.sim.dirty = true;
        this.changed();
      } else if (d.cand) this.toast('Can’t put it there: each hole takes one lead', 'info');
      this.ghost = null;
      this.emit('board');
    }
  }
  pointerLeave() { this.hoverHole = null; this.hoverComp = null; this.selectHint = null; this.mouse = null; this.ghost = null; this.updateTip(); }
  pointerCancel() {
    if (this.drag?.kind === 'press') { this.drag.c.state.pressed = false; this.sim.kick(); }
    this.drag = null; this.ghost = null;
  }
  wheelKnob(pick, deltaY, fine) {
    const c = pick.comp;
    if (!c || PARTS[c.type].interact !== 'knob') return false;
    c.state.pos = Math.max(0, Math.min(1, (c.state.pos ?? 0.5) - Math.sign(deltaY) * (fine ? 0.002 : 0.02)));
    this.saveSoon(); this.emit('tick');
    return true;
  }
  moveCandidate(d) {
    const m = this.mouse, c = d.c, def = PARTS[c.type];
    const dx = Math.round(m.wx - d.wx0), dy = Math.round(m.wy - d.wy0);
    const cand = { ...c, props: c.props, state: c.state };
    if (def.kind === 'fixed') {
      const fit = this.fitFixed(cand, { x: d.orig.at.x + (m.wx - d.wx0), y: d.orig.at.y + (m.wy - d.wy0) }, c);
      cand.at = fit.c.at; return cand;
    }
    cand.pins = d.orig.pins.map(p => ({ ...p }));
    if (def.kind === 'float') {
      cand.body = { ...d.orig.body };
      if (d.end >= 0) cand.pins[d.end] = m.hole || { x: Math.round(m.wx), y: Math.round(m.wy) };
      else cand.body = { x: d.orig.body.x + (m.mx - d.mx0), y: d.orig.body.y + (m.my - d.my0) };
      return cand;
    }
    if (d.end >= 0) cand.pins[d.end] = m.hole || { x: Math.round(m.wx), y: Math.round(m.wy) };
    else cand.pins = cand.pins.map(p => ({ x: p.x + dx, y: p.y + dy }));
    return cand;
  }
  // The ghost of the part in hand (or of the part being dragged) under the pointer, and selectHint: with a part in hand,
  // a click on a placed part where the new one can't go selects that part instead (and puts the tool down), so the
  // ghost is hidden there and the part is outlined.
  computeGhost(dd) {
    const m = this.mouse, d = dd || this.drag;
    this.ghost = null; this.selectHint = null;
    if (!m) return;
    if (d && d.kind === 'move') {
      const cand = this.moveCandidate(d);
      const v = PARTS[cand.type].kind === 'float' && d.end < 0 ? { ok: true, bad: [], good: [] } : this.validate(cand, d.c);
      this.ghost = { c: cand, ...v, good: [], moving: d.c };
      d.cand = cand; d.ok = v.ok;
      return;
    }
    if (!this.tool || d?.kind === 'camera') return;
    const t = this.tool, def = PARTS[t.type], occ = this.sim.occupancy();
    const under = m.comp && this.sim.comps.includes(m.comp) ? m.comp : null;
    if (def.kind === 'fixed') {
      // chips are aimed at by their body, which stands above the board: Scene3D also gives the pointer on that plane
      const bx = def.chip && m.bx !== undefined ? m.bx : m.wx, by = def.chip && m.by !== undefined ? m.by : m.wy;
      this.ghost = this.fitFixed({ ...this.toolComp(), rot: this.rot }, this.fixedIdeal(t.type, this.rot, bx, by));
      if (!this.ghost.ok && under) { this.ghost = null; this.selectHint = under; }
      return;
    }
    const h = m.hole;
    if (!this.pending) {
      const free = !!h && this.freeAt(occ, h);
      if (!free && under) this.selectHint = under;
      else if (h) this.ghost = { good: free ? [h] : [], bad: free ? [] : [h] };
      return;
    }
    const end = h || { x: Math.round(m.wx), y: Math.round(m.wy) };
    const c = { ...this.toolComp(), pins: [this.pending, end] };
    if (def.kind === 'float') c.body = autoBody(this.sim, c);
    const v = this.validate(c);
    const len = Math.hypot(end.x - this.pending.x, end.y - this.pending.y);
    this.ghost = { c, ...v, good: v.good.filter(p => p !== this.pending), text: len > this.maxLen(t.type) ? 'Leads too short' : '' };
  }
  toolClick(pick) {
    const t = this.tool, def = PARTS[t.type];
    this.mouse = pick;
    this.computeGhost();
    const part = this.selectHint;
    if (part) { this.tool = null; this.pending = null; this.ghost = null; this.selectHint = null; this.placedN = 0; this.sel = part; this.emit(); this.updateTip(); return; }
    if (def.kind === 'fixed') {
      if (this.ghost?.ok) this.place(this.ghost.c);
      else this.toast('Every leg needs its own free hole', 'info');
      return;
    }
    const h = pick.hole;
    if (!h) return;
    const occ = this.sim.occupancy();
    if (!this.pending) {
      if (!this.freeAt(occ, h)) { this.toast('That hole is already taken', 'info'); return; }
      this.pending = h; this.computeGhost(); this.emit(); return;
    }
    if (h.x === this.pending.x && h.y === this.pending.y) { this.pending = null; this.emit(); return; }
    if (this.ghost?.ok && this.ghost.c) this.place(this.ghost.c);
    else this.toast(Math.hypot(h.x - this.pending.x, h.y - this.pending.y) > this.maxLen(t.type) ? 'Its leads won’t reach that far' : 'That hole is already taken', 'info');
  }
  rotateTool() { if (this.tool && PARTS[this.tool.type].kind === 'fixed') { this.rot = (this.rot + 1) & 3; this.computeGhost(); this.emit('board'); return true; } return false; }

  // A pin pointed at in the selected part's pinout drawing (pin from src/shared/pinout): its hole glows on the board.
  highlightPin(c, pin) {
    const was = this.pinHL;
    this.pinHL = c && pin && Number.isInteger(pin.index) ? { c, index: pin.index, pin } : null;
    if (this.pinHL) this.peekEnded = false;
    this.updateTip();
    if (!!was !== !!this.pinHL || was?.index !== this.pinHL?.index) this.emit('pin');
  }
  // On a narrow screen the inspector drawer covers the board, so while a pin is pointed at the drawer turns
  // see-through around its pinout card (ElectronicsApp sets pinPeek, PartPinout gives the card as pinCard and Scene3D
  // slides the board until the lit hole is clear of the card). A tap beside the card ends it.
  endPinPeek() { this.peekEnded = true; this.highlightPin(null); this.emit('pinreset'); }
  // the hole of the highlighted pin, while its part is still selected and on the board
  pinHole() {
    const h = this.pinHL;
    return h && h.c === this.sel && this.sim?.comps.includes(h.c) ? pinsOf(h.c)[h.index] || null : null;
  }

  // hover text
  updateTip() {
    const sim = this.sim;
    let s = '';
    const ph = this.hoverHole || this.hoverComp ? null : this.pinHole();
    if (ph) {
      const { c, pin } = this.pinHL;
      s = `${displayName(c)} pin ${pin.n} (${pin.name}) → ${holeName(ph.x, ph.y)}` + voltText(sim, ph.x, ph.y);
    } else if (this.tool && this.selectHint) {
      const c = this.selectHint;
      s = `${c.label ? (c.tag && c.tag !== c.label ? c.tag : c.label) + ' · ' : ''}${c.type === 'wire' ? 'Jumper wire' : displayName(c)} · click to select it`;
    } else if (this.tool && PARTS[this.tool.type].chip && this.ghost?.ok && !this.ghost.moving && !straddles(this.ghost.c)) {
      // a chip on one side of the channel: some of its legs share a strip, so they are joined
      s = this.rot & 1 ? 'Turned this way its legs share strips and are joined. Press R to turn it, then aim at the centre gap'
        : 'Not across the centre gap: facing legs would share a strip. Aim at the gap to put the chip across it';
    } else if (this.hoverComp && !this.tool && !this.probe) {
      const c = this.hoverComp, def = PARTS[c.type];
      s = `${c.label ? (c.tag && c.tag !== c.label ? c.tag : c.label) + ' · ' : ''}${c.type === 'wire' ? 'Jumper wire' : displayName(c)}`;
      if (c.burned) s += ' · burned out';
      else if (c._i !== undefined && c.type !== 'testpoint') s += ` · ${fmt(Math.abs(c._i), 'A')}`;
      if (c.type === 'testpoint' && c._n) { const p = pinsOf(c)[0]; s += voltText(sim, p.x, p.y); }
      if (def.interact === 'knob') s += ' · drag the knob or scroll to turn';
      else if (def.interact === 'press') s += ' · hold to press';
    } else if (this.hoverHole) {
      const h = this.hoverHole, occ = sim.occupancy().get(h.x + ',' + h.y);
      s = holeName(h.x, h.y) + voltText(sim, h.x, h.y) + (occ ? ` · ${occ.label || PARTS[occ.type].name}` : '');
    }
    if (s !== this.tip) { this.tip = s; this.emit('tip'); }
  }
  stripOfHover() { const h = this.hoverHole; return h ? stripHoles(this.sim.cols, h.x, h.y) : null; }

  // ---------- probes ----------
  getProbe(k) { const D = this.sim.dmm, Sc = this.sim.scope; return { red: D.red, black: D.black, ch1: Sc.ch[0], ch2: Sc.ch[1], gnd: Sc.gnd }[k]; }
  setProbe(k, p) {
    const D = this.sim.dmm, Sc = this.sim.scope;
    if (k === 'red') D.red = p; else if (k === 'black') D.black = p;
    else if (k === 'ch1') Sc.ch[0] = p; else if (k === 'ch2') Sc.ch[1] = p; else Sc.gnd = p;
    this.sim.dirty = true;
    if (k === 'red' || k === 'black') { D.sum = 0; D.n = 0; D.st = {}; }
    else this.scope.buf.length = 0;
    this.dmmTick(true);
    this.emit(); this.emit('board');
  }
  armProbe(k) {
    this.snd.unlock();
    if (this.probe === k) this.probe = null;
    else { if (this.getProbe(k)) this.setProbe(k, null); this.probe = k; this.tool = null; this.pending = null; }
    this.instrOpen = true;
    this.emit();
  }
  stow(which) {
    const keys = which === 'dmm' ? ['red', 'black'] : ['ch1', 'ch2', 'gnd'];
    keys.forEach(k => this.setProbe(k, null));
    if (keys.includes(this.probe)) this.probe = null;
    this.emit();
  }
  setMode(m) {
    const D = this.sim.dmm; D.mode = m; D.sum = 0; D.n = 0; D.st = {}; D.over = 0; this.sim.dirty = true;
    this.dmmTick(true); this.emit();
  }
  replaceFuse() { const D = this.sim.dmm; D.fuse = true; D.over = 0; this.sim.dirty = true; this.dmmTick(true); }
  dmmTick(force) {
    const D = this.sim.dmm, now = performance.now();
    if (!force && now - this._dmmT < 250) return;
    this._dmmT = now;
    const v = this.dmmView;
    v.badge = D.mode === 'mA' && !D.fuse ? 'FUSE' : D.mode === 'OFF' ? '' : 'AUTO';
    v.fuseOut = D.mode === 'mA' && !D.fuse;
    this.beep = false;
    if (D.mode === 'OFF') Object.assign(v, { val: '', unit: '', note: 'Turn the dial to switch the meter on.' });
    else if (!D.red || !D.black) {
      Object.assign(v, { val: '----', unit: fmtMeter(0, D.mode)[1], note: !D.red ? 'Pick up the red probe and touch a hole.' : 'Now place the black (COM) probe, usually on the − rail.' });
      D.sum = 0; D.n = 0;
    } else if (v.fuseOut) Object.assign(v, { val: '0.00', unit: 'mA', note: 'The 400 mA fuse blew.' });
    else {
      const r = this.sim.dmmRead();
      const [a, u] = fmtMeter(r, D.mode);
      Object.assign(v, { val: a, unit: u, note: DMM_NOTE[D.mode] });
      this.beep = D.mode === 'beep' && Number.isFinite(r) && r < 50;
    }
    this.emit('dmm');
  }

  // ---------- oscilloscope ----------
  setTdiv(t) { this.scope.tdiv = +t; this.scope.buf.length = 0; this.scope.next = 0; this.emit(); }
  setVdiv(v) { this.scope.vdiv = +v; this.emit(); }
  scopeSample(sim) {
    const Sc = sim.scope, sc = this.scope;
    if (!Sc.n || (!Sc.n[0] && !Sc.n[1])) return;
    const ds = sc.tdiv * 10 / sc.N, x = sim.E.x, g = Sc.ng ? x[Sc.ng] : sim.refV();
    if (sc.next > sim.t + ds * 4 || sim.t - sc.next > ds * 3 * sc.N) sc.next = sim.t;
    const v1 = Sc.n[0] ? x[Sc.n[0]] - g : NaN, v2 = Sc.n[1] ? x[Sc.n[1]] - g : NaN;
    let k = 0;
    while (sc.next <= sim.t && k++ < 4000) { sc.buf.push(v1, v2); sc.next += ds; }
    if (sc.buf.length > sc.N * 6) sc.buf.splice(0, sc.buf.length - sc.N * 4);
  }

  // ---------- header controls ----------
  togglePause() { this.paused = !this.paused; this.emit(); }
  cycleSpeed() { this.speed = this.speed === 1 ? 0.25 : this.speed === 0.25 ? 0.1 : 1; this.emit(); }
  toggleFlow() { this.showFlow = !this.showFlow; this.emit(); }
  toggleVolt() { this.showVolt = !this.showVolt; this.emit(); }
  toggleSound() { this.snd.unlock(); this.snd.setOn(!this.snd.on); api.setSetting('sound', this.snd.on); this.emit(); }
  camera(kind) { this.cam = { n: this.cam.n + 1, kind }; this.emit('cam'); }
  setEnv(k, v) { this.sim.env[k] = v; this.emit('tick'); }
  setTab(t) { this.tab = t; this.instrOpen = true; this.emit(); }
  toggleInstr() { this.instrOpen = !this.instrOpen; this.emit(); }

  // ---------- keyboard ----------
  key(e) {
    if (e.target.closest?.('input, select, textarea')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'escape') { if (this.overlay) this.closeOverlay(); else this.cancel(); }
    else if (k === ' ') { e.preventDefault(); document.activeElement?.blur?.(); this.togglePause(); }
    else if (k === 'r') { if (!this.rotateTool() && this.sel) this.rotateComp(this.sel); }
    else if (k === 'f') { if (this.sel) this.flipComp(this.sel); }
    else if (k === 'delete' || k === 'backspace') { if (this.sel) { e.preventDefault(); this.removeComp(this.sel); } }
    else if (k === 'w') this.pickEntry({ type: 'wire', props: {}, name: 'Jumper wire' });
    else if (k === 't') this.camera('top');
    else if (k === 'v') this.camera('persp');
    else if (k === 'home' || k === '0') this.camera('fit');
  }

  // ---------- mission ----------
  showHint() { this.hints++; this.saveSoon(); this.emit(); }
  async resetLevel() {
    if (Date.now() - this._resetArm > 3000) { this._resetArm = Date.now(); this.emit(); return false; }
    this._resetArm = 0;
    api.deleteBoard(this.level.id);
    if (this.level.sandbox) {
      this.pushUndo();
      this.sim.comps.filter(c => !c.locked).forEach(c => this.sim.remove(c));
      this.sel = null; this.changed();
    } else { const h = this.hints; await this.loadLevel(this.li, { fresh: true }); this.hints = h; this.emit(); }
    return true;
  }
  get resetArmed() { return Date.now() - this._resetArm < 3000; }
  async runTest() {
    if (this.testing || this.level.sandbox) return;
    this.snd.unlock();
    this.testing = true; this.result = null; this.testText = 'Testing…'; this.emit();
    const clone = Sim.fromJSON(this.sim.toJSON());
    const T = new Tester(clone);
    T.onProgress = () => { this.testText = `Testing… ${clone.t.toFixed(1)} s simulated`; this.emit('tick'); };
    try { await this.level.test(T); } catch (err) { console.error(err); T.fail('The test could not run: ' + err.message); }
    const burned = clone.comps.filter(c => c.burned && !this.sim.byId(c.id)?.burned);
    this.testing = false;
    this.result = { pass: T.pass, lines: T.lines };
    if (T.pass) {
      const n = 1 + (!this.burnt && !burned.length ? 1 : 0) + (this.hints === 0 ? 1 : 0);
      this.progress[this.level.id] = Math.max(this.progress[this.level.id] || 0, n);
      api.setStars(this.level.id, n);
      this.snd.chime(true);
      this.win = { stars: n }; this.overlay = 'win';
    } else this.snd.chime(false);
    this.emit();
  }
  openLevels() { this.overlay = 'levels'; this.emit(); }
  closeOverlay() { this.overlay = null; this.win = null; this.emit(); }
  async go(i) { this.overlay = null; this.win = null; await this.loadLevel(i); }

  // ---------- sandbox designs ----------
  async refreshDesigns() { this.designs = await api.designs(); this.emit(); }
  async saveDesign(name) {
    await api.saveDesign(name, { sim: this.sim.toJSON() });
    this.toast(`Saved “${name}”`, 'info');
    await this.refreshDesigns();
  }
  async openDesign(id) {
    const d = await api.design(id);
    if (!d) return;
    this.pushUndo();
    const sim = Sim.fromJSON(d.data.sim);
    this.attach(sim); this.sel = null; this.changed();
    this.cam = { n: this.cam.n + 1, kind: 'fit' }; this.emit('cam');
    this.toast(`Opened “${d.name}”`, 'info');
  }
  async deleteDesign(id) { await api.deleteDesign(id); await this.refreshDesigns(); }

  // ---------- toasts ----------
  toast(msg, kind = '') {
    const t = { id: Math.random(), msg, kind };
    this.toasts = [...this.toasts.slice(-2), t];
    this.emit('toast');
    setTimeout(() => { this.toasts = this.toasts.filter(x => x !== t); this.emit('toast'); }, kind === 'info' ? 2600 : 5200);
  }

  // ---------- frame loop (called by the 3D view every animation frame) ----------
  soundSources() {
    const out = [];
    for (const c of this.sim.comps) {
      if (c.burned) continue;
      if (c.type === 'piezo' && c.state.freq > 20) out.push({ id: c.id, f: c.state.freq, a: Math.min(1, (c.state.amp || 0) / 4) * 0.12, type: 'square' });
      else if (c.type === 'speaker' && c.state.freq > 20) out.push({ id: c.id, f: c.state.freq, a: Math.min(0.3, Math.sqrt(Math.abs(c._d?.[0]?.pw || 0)) * 0.4), type: 'triangle' });
      else if (c.type === 'buzzer' && (c._ai || 0) > 4e-3) out.push({ id: c.id, f: 2400, a: Math.min(1, c._ai / 0.025) * 0.06, type: 'square' });
      else if (c.type === 'motor' && Math.abs(c.state.w || 0) > 30) out.push({ id: c.id, f: Math.abs(c.state.w) / (2 * Math.PI) * 3, a: Math.min(1, Math.abs(c.state.w) / 900) * 0.05, type: 'sawtooth' });
    }
    if (this.beep) out.push({ id: 'dmm', f: 2700, a: 0.06, type: 'square' });
    return out;
  }
  handleEvents() {
    const ev = this.sim.events;
    if (!ev.length) return;
    for (const e of ev) {
      if (e.t === 'burn') {
        const c = e.c, def = PARTS[c.type];
        const p = def.kind === 'float' ? c.body : def.kind === 'two' ? { x: (c.pins[0].x + c.pins[1].x) / 2, y: (c.pins[0].y + c.pins[1].y) / 2 } : { x: c.at.x + 1, y: c.at.y + 1 };
        this.fx.push({ kind: 'burn', x: p.x, y: p.y, float: def.kind === 'float', big: def.power || c.type === 'elcap' ? 1.6 : 1, c });
        this.snd.pop(c.type === 'elcap' ? 1.5 : 1);
        this.toast(`${c.label || def.name} burned out: ${e.why}`);
        if (!this.level.sandbox) this.burnt = true;
        this.saveSoon(); this.emit(); this.emit('board');
      } else if (e.t === 'click') this.snd.click();
      else if (e.t === 'fuse') { this.toast('The multimeter fuse blew: more than 400 mA flowed through the mA range'); this.snd.pop(0.4); }
    }
    ev.length = 0;
  }
  frame(dt) {
    const sim = this.sim;
    if (!sim) return 0;
    const t0 = sim.t;
    if (!this.paused) {
      sim.advance(dt, this.speed, 14);
      this.slow = sim.lag ? Math.min(1, this.slow + dt * 2) : Math.max(0, this.slow - dt);
    }
    this.handleEvents();
    const now = performance.now();
    if (now - this._uiT > 200) {
      this._uiT = now;
      const st = this.paused ? 'Paused' : this.slow > 0.5 ? 'Simulating slower than real time' : this.speed !== 1 ? `Slow motion ${this.speed === 0.25 ? '¼' : '⅒'}×` : '';
      if (st !== this.status) this.status = st;
      this.updateTip();
      this.emit('tick');
    }
    this.dmmTick(false);
    this.snd.update(this.soundSources(), !this.paused);
    return sim.t - t0;
  }
}

export const game = new Game();
