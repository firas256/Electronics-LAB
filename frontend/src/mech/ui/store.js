// Mechanics Lab app state: the design being built, its live simulation, the tool in hand, selection, undo/redo,
// missions, stars and saved designs. Plain JavaScript (no React, three.js or DOM) so tests can drive it in Node;
// React components subscribe to its channels, the 3D scene reads it every frame.
//   channels: 'ui' (anything a panel shows), 'tick' (live values, ~10 Hz), 'hover' (pointer and ghost),
//             'design' (parts or links changed), 'toast', 'cam' (camera requests)
import { PARTS, LINKS, MISSIONS, WALL, createMechSim, previewPart, layerZ, beltFor, propsOf } from '../engine/index.js';
import {
  nextId, partTitle, movePart, rotatePart, removePart, linkStart, linkEnd, linkProblem, linkOrder, needStatus, setupIntact,
  snapAt, toolPart, meshSpots, cleanDesign, ghostWords,
} from './logic.js';

export const SPEEDS = [0.1, 0.25, 0.5, 1, 2];
const EMPTY = () => ({ version: 1, parts: [], links: [] });
const SANDBOX = 'mech-sandbox';
const UNDO_MAX = 100;

// where a pointer ray meets the plane z = const (mm) → [x, y] or null
export function planePoint(ray, z) {
  if (!ray || Math.abs(ray.d[2]) < 1e-9) return null;
  const t = (z - ray.o[2]) / ray.d[2];
  return t > 0 ? [ray.o[0] + t * ray.d[0], ray.o[1] + t * ray.d[1]] : null;
}

export class MechLab {
  constructor({ api, missions = MISSIONS } = {}) {
    this.api = api; this.missions = missions;
    this.subs = new Map(); this.vers = new Map();
    this.ready = false;
    this.progress = {}; this.designs = []; this.apiOnline = null;
    this.mission = null;
    this.design = EMPTY(); this.sim = createMechSim(this.design);
    this.tool = null; this.layer = 1; this.half = false;
    this.sel = null; this.hover = null; this.drag = null; this.spots = [];
    this.playing = true; this.speed = 1;
    this.undoS = []; this.redoS = [];
    this.result = null; this.hints = 0; this.resetArmed = false;
    this.overlay = null; this.labels = true; this.focus = null;
    this.toasts = []; this.camReq = null;
    this._tick = 0; this._toastN = 0;
  }

  // ---------- channels ----------
  subscribe(ch, fn) {
    if (!this.subs.has(ch)) this.subs.set(ch, new Set());
    this.subs.get(ch).add(fn);
    return () => this.subs.get(ch).delete(fn);
  }
  version(ch) { return this.vers.get(ch) || 0; }
  emit(...chs) {
    for (const ch of chs.length ? chs : ['ui']) { this.vers.set(ch, this.version(ch) + 1); for (const f of this.subs.get(ch) || []) f(); }
  }

  // ---------- start ----------
  async boot() {
    if (this.booting) return;
    this.booting = true;
    const api = this.api;
    this.apiOnline = await api.init();
    const [progress, settings] = await Promise.all([api.progress(), api.settings()]);
    this.progress = progress || {};
    this.labels = settings['mech-labels'] !== false;
    const last = settings['mech-last'];
    if (last === SANDBOX) await this.openSandbox();
    else await this.openMission(this.missions.some(m => m.id === last) ? last : this.missions[0].id);
    if (!settings['mech-seenIntro']) { this.overlay = 'help'; api.setSetting('mech-seenIntro', true); }
    this.ready = true;
    this.emit('ui', 'design');
  }

  get boardId() { return this.mission ? this.mission.id : SANDBOX; }
  get problems() { return this.sim.analysis.problems; }
  get missionIndex() { return this.mission ? this.missions.indexOf(this.mission) : -1; }
  part(id) { return this.design.parts.find(p => p.id === id) || null; }
  link(id) { return (this.design.links || []).find(l => l.id === id) || null; }
  isFixed(id) { return !!this.part(id)?.fixed || !!(this.mission?.setup.links || []).some(l => l.id === id); }

  async openMission(id, { fresh = false } = {}) {
    const m = this.missions.find(x => x.id === id);
    if (!m) return;
    this.mission = m;
    const saved = fresh ? null : await this.api.board(m.id);
    let design = structuredClone(m.setup), hints = 0;
    if (saved?.design) {
      const d = cleanDesign(saved.design);
      if (setupIntact(m, d)) { design = d; hints = Math.min(saved.hints || 0, m.hints.length); }
    }
    this._enter(design, hints);
    this.api.setSetting('mech-last', m.id);
    this.camera('fit');
  }
  async openSandbox() {
    this.mission = null;
    const saved = await this.api.board(SANDBOX);
    this._enter(saved?.design ? cleanDesign(saved.design) : EMPTY(), 0);
    this.api.setSetting('mech-last', SANDBOX);
    this.refreshDesigns();
    this.camera('fit');
  }
  _enter(design, hints) {
    this.design = cleanDesign(design);
    // keep the mission's fixed flags (cleanDesign keeps them) and reset everything else
    this.sim = createMechSim(this.design);
    Object.assign(this, { tool: null, sel: null, hover: null, drag: null, undoS: [], redoS: [], result: null, hints, resetArmed: false, overlay: null, focus: null, playing: true });
    this._spots();
    this.emit('ui', 'design', 'hover', 'tick');
  }

  // ---------- editing ----------
  // replace the design (one undo step), rebuild the simulation, autosave
  commit(next, { sel } = {}) {
    this.undoS.push(JSON.stringify(this.design));
    if (this.undoS.length > UNDO_MAX) this.undoS.shift();
    this.redoS = [];
    this._set(next);
    if (sel !== undefined) this.sel = sel;
  }
  _set(next) {
    this.design = next;
    this.sim.rebuild(next);
    this.result = null; this.resetArmed = false;
    if (this.sel && !this.part(this.sel) && !this.link(this.sel)) this.sel = null;
    this._spots(); this._ghost();
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => this.api.saveBoard(this.boardId, { design: this.design, hints: this.hints }), 500);
    this._saveT.unref?.();                               // (Node: don't keep a test process alive)
    this.emit('ui', 'design', 'hover', 'tick');
  }
  undo() { if (!this.undoS.length) return; this.redoS.push(JSON.stringify(this.design)); this._set(JSON.parse(this.undoS.pop())); }
  redo() { if (!this.redoS.length) return; this.undoS.push(JSON.stringify(this.design)); this._set(JSON.parse(this.redoS.pop())); }

  place(at) {
    const t = this.tool;
    if (!t || t.kind !== 'part' || !at) return null;
    const id = nextId(this.design, t.type);
    const p = { id, ...toolPart(t, at) };
    const clash = this.design.parts.find(q => q.type === p.type && q.at.i === at.i && q.at.j === at.j && q.at.layer === at.layer && (q.axis || 'z') === (p.axis || 'z'));
    if (clash) { this.toast(`${clash.id} is already there. Pick another hole or layer.`); return null; }
    this.commit({ ...this.design, parts: [...this.design.parts, p] }, { sel: id });
    return id;
  }
  remove(id = this.sel) {
    if (!id) return;
    if (this.isFixed(id)) { this.toast(`${id} belongs to the mission and can't be removed.`); return; }
    if (this.part(id)) this.commit(removePart(this.design, id), { sel: null });
    else if (this.link(id)) this.commit({ ...this.design, links: this.design.links.filter(l => l.id !== id) }, { sel: null });
  }
  rotate(id = this.sel) {
    if (!id) {
      if (this.tool?.kind === 'part') {
        const t = this.tool;
        if (t.type === 'axle') t.axis = { z: 'x', x: 'y', y: 'z' }[t.axis || 'z'];
        else t.rot = ((t.rot || 0) + 90) % 360;
        this._spots(); this._ghost(); this.emit('ui', 'hover');
      }
      return;
    }
    if (this.isFixed(id)) { this.toast(`${id} belongs to the mission and can't be turned.`); return; }
    const r = rotatePart(this.design, id);
    if (r.changed) this.commit(r.design);
    else this.toast(`Turning ${id} on its axle changes nothing: it is round. Its axle turns it.`, 'info');
  }
  moveTo(id, at) {
    const p = this.part(id);
    if (!p || !at || (p.at.i === at.i && p.at.j === at.j && p.at.layer === at.layer)) return;
    if (p.fixed) { this.toast(`${id} belongs to the mission and stays where it is.`); return; }
    this.commit(movePart(this.design, id, at), { sel: id });
  }
  // move the selected part one layer out (+1) or in (−1)
  nudgeLayer(id, d) {
    const p = this.part(id);
    if (!p) return;
    const layer = p.at.layer + d;
    if (layer < 0 || layer >= WALL.layers) { this.toast(`Layers go from 0 (against the wall) to ${WALL.layers - 1}.`, 'info'); return; }
    this.moveTo(id, { ...p.at, layer });
  }
  editProp(id, key, value) {
    if (this.isFixed(id)) { this.toast(`${id} belongs to the mission: its settings are fixed.`); return; }
    const p = this.part(id), l = this.link(id);
    if (p) this.commit({ ...this.design, parts: this.design.parts.map(q => (q.id === id ? { ...q, props: { ...q.props, [key]: value } } : q)) });
    else if (l) {
      const props = { ...l.props, [key]: value };
      if (value === null || value === undefined) delete props[key];
      this.commit({ ...this.design, links: this.design.links.map(q => (q.id === id ? { ...q, props } : q)) });
    }
  }
  setAxis(id, axis) {
    if (this.isFixed(id)) return;
    this.commit({ ...this.design, parts: this.design.parts.map(q => {
      if (q.id !== id) return q;
      const n = { ...q, axis };
      if (axis === 'z') delete n.axis;
      return n;
    }) });
  }
  addLink(type, aId, bId, props = {}) {
    const a = this.part(aId), b = this.part(bId);
    const why = linkProblem(type, a, b, this.design);
    if (why) { this.toast(why); return null; }
    const [x, y] = linkOrder(type, a, b);
    const id = nextId(this.design, type, true);
    this.commit({ ...this.design, links: [...(this.design.links || []), { id, type, a: x, b: y, props: { ...props } }] }, { sel: id });
    return id;
  }

  // ---------- tools ----------
  pick(tool) {
    const same = this.tool && tool && this.tool.kind === tool.kind && this.tool.type === tool.type && JSON.stringify(this.tool.props || {}) === JSON.stringify(tool.props || {});
    this.tool = same ? null : { ...tool, props: { ...(tool.props || {}) }, ...(tool.kind === 'link' && { first: null }) };
    if (this.tool) this.sel = null;
    this._spots(); this._ghost();
    this.emit('ui', 'hover');
  }
  // change an option of the tool in hand: a prop (teeth, length…), 'axis' (axles) or 'startLayer' (axles through the wall)
  setTool(key, value) {
    const t = this.tool;
    if (!t) return;
    if (key === 'axis') { if (value === 'z') delete t.axis; else t.axis = value; }
    else if (key === 'startLayer') t.startLayer = value;
    else t.props = { ...t.props, [key]: value };
    this._spots(); this._ghost();
    this.emit('ui', 'hover');
  }
  cancel() {
    if (this.overlay) { this.overlay = null; this.emit('ui'); return; }
    if (this.tool?.kind === 'link' && this.tool.first) { this.tool.first = null; this.emit('ui', 'hover'); return; }
    if (this.tool) { this.tool = null; this._spots(); this._ghost(); this.emit('ui', 'hover'); return; }
    if (this.sel) { this.sel = null; this.emit('ui'); }
  }
  setLayer(k) {
    this.layer = Math.max(0, Math.min(WALL.layers - 1, k));
    this._spots(); this._ghost();
    this.emit('ui', 'hover');
  }
  toggleHalf() { this.half = !this.half; this._ghost(); this.emit('ui', 'hover'); }
  _spots() { this.spots = this.tool?.kind === 'part' ? meshSpots(this.design, this.tool, this.layer) : []; }

  // ---------- pointer (hit = { ray: { o, d }, part: id | null, link: id | null }) ----------
  _snap(tool, layer, hit, spots = []) {
    const ray = hit?.ray, under = hit?.part && this.part(hit.part);
    const axle = under?.type === 'axle' && (under.axis || 'z') === 'z' ? under.at : null;
    return snapAt(this.design, tool, layer, { wall: planePoint(ray, 0), plane: planePoint(ray, layerZ(layer)), axle }, { half: this.half, spots });
  }
  pointerMove(hit) {
    this.hover = { ...(this.hover || {}), hit, partId: hit?.part || null, linkId: hit?.link || null };
    if (this.drag?.kind === 'part') {
      const p = this.part(this.drag.id);
      const tool = { type: p.type, axis: p.axis };
      const at = this._snap(tool, p.at.layer, hit);
      if (at && (p.type !== 'axle' || (p.axis || 'z') === 'z')) at.layer = p.at.layer;
      this.drag.moved = this.drag.moved || (at && (at.i !== p.at.i || at.j !== p.at.j));
      this.drag.at = at;
    }
    this._ghost();
    this.emit('hover');
  }
  pointerLeave() { this.hover = null; this._ghost(); this.emit('hover'); }
  // → 'part' (the scene should send drag moves), 'camera' (orbit) or null (handled)
  pointerDown(hit, button = 0) {
    if (button !== 0) return 'camera';
    if (this.tool) return 'click';
    const id = hit?.part;
    if (id && !this.part(id)?.fixed) { this.drag = { kind: 'part', id, at: null, moved: false }; return 'part'; }
    return 'camera';
  }
  pointerUp(hit, { moved = false } = {}) {
    const d = this.drag;
    this.drag = null;
    if (d?.kind === 'part' && d.moved && d.at) { this.moveTo(d.id, d.at); this._ghost(); this.emit('hover'); return; }
    if (moved) return;                                   // it was a camera drag
    this.click(hit);
  }
  click(hit) {
    const t = this.tool;
    if (t?.kind === 'part') { this.place(this._snap(t, this.layer, hit, this.spots)); return; }
    if (t?.kind === 'link') {
      const p = linkEnd(t.type, this.design, hit?.part ? this.part(hit.part) : null);
      if (!p) { this.toast(`Click a part to attach the ${LINKS[t.type].name.toLowerCase()} to.`, 'info'); return; }
      if (!t.first) {
        if (!linkStart(t.type, p)) { this.toast(linkProblem(t.type, p, { id: '', type: '' }, this.design)); return; }
        t.first = p.id; this.emit('ui', 'hover'); return;
      }
      const made = this.addLink(t.type, t.first, p.id, t.props);
      if (made) { t.first = null; this.emit('ui', 'hover'); }
      return;
    }
    this.select(hit?.part || hit?.link || null);
  }
  select(id) { this.sel = id; this.focus = null; this.emit('ui'); }

  // the ghost: a preview of the part the tool (or a drag) would put down, with what it meshes with
  _ghost() {
    const h = this.hover, t = this.tool;
    let ghost = null;
    if (this.drag?.kind === 'part' && this.drag.moved && this.drag.at) {
      const p = this.part(this.drag.id);
      const part = { ...p, at: this.drag.at };
      ghost = { part, ...previewPart(this.design, part), move: true };
    } else if (t?.kind === 'part' && h?.hit) {
      const at = this._snap(t, this.layer, h.hit, this.spots);
      if (at) {
        const part = toolPart(t, at), r = previewPart(this.design, part);
        ghost = { part, ...r, problems: r.problems.map(p => ({ ...p, msg: ghostWords(p.msg), fix: p.fix && ghostWords(p.fix) })) };
      }
    }
    this.ghost = ghost;
  }

  // ---------- simulation ----------
  frame(dt) {
    if (this.playing) this.sim.step(dt * this.speed);
    this._tick += dt;
    if (this._tick > 0.1) { this._tick = 0; this.emit('tick'); }
  }
  togglePlay() { this.playing = !this.playing; this.emit('ui'); }
  stepOnce() { this.playing = false; this.sim.step(0.05); this.emit('ui', 'tick'); }
  restart() { this.sim.rebuild(this.design); this.emit('ui', 'tick'); }
  setSpeed(s) { this.speed = s; this.emit('ui'); }
  cycleSpeed() { const k = SPEEDS.indexOf(this.speed); this.setSpeed(SPEEDS[(k + 1) % SPEEDS.length]); }
  setDrive(id, key, value) { if (this.sim.set(id, key, value)) this.emit('ui', 'tick'); }

  // ---------- missions ----------
  needs() { return needStatus(this.mission, this.design); }
  runTest() {
    const m = this.mission;
    if (!m) return null;
    const r = this.sim.checkMission(m);
    this.result = r;
    if (r.pass) {
      const best = Math.max(this.progress[m.id] || 0, r.stars);
      this.progress = { ...this.progress, [m.id]: best };
      this.api.setStars(m.id, r.stars);
      this.overlay = 'win';
    }
    this.restart();
    this.playing = true;
    this.emit('ui');
    return r;
  }
  showHint() {
    if (!this.mission || this.hints >= this.mission.hints.length) return;
    this.hints++;
    this.api.saveBoard(this.boardId, { design: this.design, hints: this.hints });
    this.emit('ui');
  }
  resetMission() {
    if (!this.resetArmed) { this.resetArmed = true; this.emit('ui'); return; }
    this.resetArmed = false;
    this.api.deleteBoard(this.boardId);
    if (this.mission) this.openMission(this.mission.id, { fresh: true });
    else { this.commit(EMPTY()); this.camera('fit'); }
  }
  nextMission() {
    const k = this.missionIndex;
    if (k >= 0 && k + 1 < this.missions.length) this.openMission(this.missions[k + 1].id);
    else this.openSandbox();
  }

  // ---------- saved designs ----------
  async refreshDesigns() { this.designs = await this.api.designs('mechanics'); this.emit('ui'); }
  async saveDesign(name) {
    await this.api.saveDesign(name, this.design, 'mechanics');
    this.toast(`Saved “${name}”.`, 'info');
    await this.refreshDesigns();
  }
  async openDesign(id) {
    const d = await this.api.design(id);
    if (!d?.data) { this.toast('That design could not be opened. It may have been deleted.'); return; }
    if (this.mission) await this.openSandbox();
    this.commit(cleanDesign({ ...d.data, parts: (d.data.parts || []).map(p => ({ ...p, fixed: false })) }), { sel: null });
    this.toast(`Opened “${d.name}”.`, 'info');
    this.camera('fit');
  }
  async deleteDesign(id) { await this.api.deleteDesign(id); await this.refreshDesigns(); }

  // ---------- view ----------
  show(overlay) { this.overlay = overlay; this.emit('ui'); }
  camera(kind) { this.camReq = { kind, n: (this.camReq?.n || 0) + 1 }; this.emit('cam'); }
  toggleLabels() { this.labels = !this.labels; this.api.setSetting('mech-labels', this.labels); this.emit('ui'); }
  focusProblem(p) {
    this.focus = p;
    const first = p.parts.find(id => this.part(id) || this.link(id));
    if (first) this.sel = first;
    this.camera('focus');
    this.emit('ui');
  }
  toast(msg, kind = 'warn') {
    const id = ++this._toastN;
    this.toasts = [...this.toasts.slice(-2), { id, msg, kind }];
    this.emit('toast');
    setTimeout(() => { this.toasts = this.toasts.filter(t => t.id !== id); this.emit('toast'); }, kind === 'info' ? 2600 : 4200).unref?.();
  }

  // ---------- descriptions for panels ----------
  title(id) { const p = this.part(id) || this.link(id); return p ? partTitle(p) : id; }
  beltInfo(id) {
    const l = this.link(id);
    if (!l || (l.type !== 'belt' && l.type !== 'chain')) return null;
    return { ...(this.sim.analysis.belts[id] || {}), fit: beltFor(this.design, l.a, l.b, !!l.props?.crossed) };
  }
  // the banner text: what the pointer will do now
  modeText() {
    const t = this.tool;
    if (t?.kind === 'part') {
      const name = partTitle({ type: t.type, props: { ...PARTS[t.type].props, ...t.props }, axis: t.axis, at: {} });
      const at = this.ghost?.part.at, hole = at ? `hole (${at.i}, ${at.j})` : 'click a hole';
      if (t.type === 'axle' && (t.axis || 'z') === 'z') return `${name} · ${hole}`;
      if (t.type === 'motor' && at?.layer === 0) return `${name} · ${hole} · behind the wall`;
      return `${name} · ${hole} · layer ${at ? at.layer : this.layer}`;
    }
    if (t?.kind === 'link') return t.first ? `${LINKS[t.type].name}: now click the part at the other end` : `${LINKS[t.type].name}: click the first part to join`;
    if (this.drag?.moved) return `Moving ${this.drag.id} · release to drop`;
    return '';
  }

  // ---------- keyboard (e: a KeyboardEvent-like object) ----------
  key(e) {
    if (e.target?.closest?.('input, select, textarea, [contenteditable]')) return false;
    const k = e.key, mod = e.ctrlKey || e.metaKey;
    if (mod && (k === 'z' || k === 'Z')) { if (e.shiftKey) this.redo(); else this.undo(); return true; }
    if (mod && (k === 'y' || k === 'Y')) { this.redo(); return true; }
    if (mod || e.altKey) return false;
    if (k === 'Escape') { this.cancel(); return true; }
    if (this.overlay) return false;
    if (k === ' ') { this.togglePlay(); return true; }
    if (k === '.') { this.stepOnce(); return true; }
    if (k === 'r' || k === 'R') { this.rotate(this.tool ? null : this.sel); return true; }
    if (k === 'Delete' || k === 'Backspace') { if (this.sel) { this.remove(); return true; } return false; }
    if (k === '[' || k === '{' || k === ']' || k === '}') {
      const d = k === '[' || k === '{' ? -1 : 1;
      if (e.shiftKey && this.sel && this.part(this.sel)) this.nudgeLayer(this.sel, d); else this.setLayer(this.layer + d);
      return true;
    }
    if (/^[0-5]$/.test(k)) { this.setLayer(+k); return true; }
    if (k === 'h' || k === 'H') { this.toggleHalf(); return true; }
    if (k === 'l' || k === 'L') { this.toggleLabels(); return true; }
    if (k === 'f' || k === 'F') { this.camera('fit'); return true; }
    if (k === 'v' || k === 'V') { this.camera('front'); return true; }
    if (k === 'm' || k === 'M') { this.show('missions'); return true; }
    if (k === '?') { this.show('help'); return true; }
    return false;
  }
}

// live readings of a part for the inspector: [label, value] rows
export function liveRows(sim, id) {
  const p = sim.design.parts.find(x => x.id === id), s = sim.state(id);
  if (!p || !s) return [];
  const f = (v, d = 1) => (Number.isFinite(v) ? (+v.toFixed(d)).toString() : '—');
  const rows = [];
  if (PARTS[p.type]?.mount === 'guide') {
    rows.push(['Position', `${f(s.x, 1)} mm`], ['Speed', `${f(s.v, 1)} mm/s`], ['Force', `${f(s.force, 2)} N`]);
  } else {
    const deg = (s.angle * 180) / Math.PI;     // shown as where it points now, plus how far it has turned
    rows.push(['Speed', `${f(s.rpm, Math.abs(s.rpm) < 10 ? 2 : 0)} rpm`], ['Angle', `${f(((deg % 360) + 360) % 360, 0)}°`],
      ['Turns', f(deg / 360, 1)], ['Torque', `${f(s.torque, 3)} N·m`]);
    if (s.amps !== undefined) rows.push(['Current', `${f(s.amps, 2)} A`]);
  }
  rows.push(['Power', `${f(s.power, 2)} W`]);
  return rows;
}

// the default value shown for a prop that is null (motor supply = its rated voltage)
export function propValue(p, key) { const v = propsOf(p)[key]; return v === null || v === undefined ? '' : v; }
