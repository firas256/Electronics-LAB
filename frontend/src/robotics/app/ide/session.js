// Code workspace — its state outside React, so nothing is lost while the dock is hidden: per board the output
// console, Verify/Upload progress, compile diagnostics mapped to tabs, the serial port (terminal + plotter data,
// monitor settings) and which tab is open. It talks only to `robo` (app/controller.js) and the sim it owns.
//
// Readings chosen here (APP.md "Code workspace (D)"):
// - Verify compiles through robo.compile() so the rest of the app sees the result; when the controller's merge of the
//   sketch tabs differs from this workspace's (tabs.js), the workspace compiles its own merge so error lines map back.
// - Upload plays the board family's upload log, then flashes with sim.upload(devId, mergedSource) (the controller
//   follows through the sim's 'compile' and 'run' events). The port must exist (USB plugged in) or it fails like the
//   IDE. A damaged board or a tripped USB fuse fails the way the real tools do.
// - A serial port is open while the Serial Monitor or Plotter (or an external <SerialMonitor devId>) uses it. Opening
//   it calls the sim monitor's open(): AVR and ESP32/ESP8266 boards reset (DTR), the ESP32 family prints its boot log.
//   The port is closed while uploading, like the IDE does.
// - The unsaved-change dot compares each tab with its text when the design was opened or last saved: the controller
//   counts designs opened (robo.loadN) and says when the bench matches its saved design again (robo.dirty false on
//   its 'file' channel).
import { useCallback, useSyncExternalStore } from 'react';
import { robo } from '../hooks.js';
import { BOARDS } from '../../sim/boards.js';
import { LIBS } from '../../libs/index.js';
import { compile } from '../../lang/index.js';
import { mergeTabs, mapDiagnostics, sketchName } from './tabs.js';
import { Terminal, MonitorTap, show } from './terminal.js';
import { PlotBuffer } from './plotter.js';
import { outgoingBytes, sameBaud, Utf8Stream } from './garble.js';
import { uploadLog, ideBoard, assignPorts, detectPlatform } from './upload.js';

const ENDINGS = { none: '', nl: '\n', cr: '\r', both: '\r\n' };
export const LINE_ENDINGS = [['none', 'No Line Ending'], ['nl', 'New Line'], ['cr', 'Carriage Return'], ['both', 'Both NL & CR']];
const COMPILE_MS = 320;          // "Compiling sketch…" — long enough to see, short enough not to wait for
const LOG_MAX = 1500;
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------------------------
// channels (like the controller): 'ui', 'log', 'status', 'serial', 'diag', 'tabs', 'load' (another design opened)

const subs = new Map(), vers = new Map();
function on(ch, fn) { if (!subs.has(ch)) subs.set(ch, new Set()); subs.get(ch).add(fn); return () => subs.get(ch).delete(fn); }
function emit(...chs) { for (const ch of chs) { vers.set(ch, (vers.get(ch) || 0) + 1); for (const fn of [...(subs.get(ch) || [])]) fn(); } }
const roboOffs = [];
const listen = (ch, fn) => roboOffs.push(robo.on(ch, fn));

export function useIde(...channels) {
  const key = channels.join(',');
  const subscribe = useCallback(fn => {
    const offs = key.split(',').map(ch => on(ch, fn));
    return () => offs.forEach(off => off());
  }, [key]);
  useSyncExternalStore(subscribe, () => key.split(',').map(ch => vers.get(ch) || 0).join(':'));
  return ide;
}

// ---------------------------------------------------------------------------------------------------------------
// per-board state

const boards = new Map();
// fix: 'usb' → offer to plug the cable in. What the toolbar's status chip shows (statusChip): `kind` (the last
// action: 'verify' | 'upload'), `src` (the sketch it was done on), `errors` / `warnings` (compiler counts), `usage`.
const IDLE = { busy: null, label: '', progress: null, result: null, msg: '', fix: null, kind: null, src: null, errors: 0, warnings: 0, usage: null };
function board(id) {
  let b = boards.get(id);
  if (!b) {
    b = {
      id, log: [], logN: 0,
      status: { ...IDLE },
      diag: [], diagFor: null,                    // mapped compile diagnostics and the result they came from
      tab: null,                                  // open tab name (null = main)
      base: new Map(),                            // tab → text when opened / saved
      users: new Set(), tap: null, paused: false, sendNote: '',
      dec: new Utf8Stream(),                      // the port's UTF-8 decoder (characters split between pieces stay whole)
      baud: 9600, ending: 'nl', autoscroll: true, stamps: false,
      plot: new PlotBuffer(), plotWindow: 100, plotPaused: false, plotInterp: true, plotHidden: new Set(),
    };
    b.terminal = new Terminal({ onLine: line => { if (!b.plotPaused) b.plot.push(line); } });
    boards.set(id, b);
  }
  return b;
}

// ---------------------------------------------------------------------------------------------------------------
// the project's boards, as the toolbar lists them

const platform = detectPlatform();
const isMcu = d => !!BOARDS[d.type];
let portsCache = { project: null, ports: {} };
function ports() {
  if (portsCache.project !== robo.project) {
    portsCache = { project: robo.project, ports: assignPorts(robo.project.devices.filter(isMcu).map(d => ({ id: d.id, type: d.type, usb: d.props?.usb !== false })), platform) };
  }
  return portsCache.ports;
}
function boardList() {
  const p = ports();
  return robo.project.devices.filter(isMcu).map(d => ({ id: d.id, type: d.type, label: d.label, name: ideBoard(d.type, BOARDS[d.type]?.core).name, port: p[d.id] || null }));
}

const mainName = () => sketchName(robo.project);
const tabsOf = id => robo.project.tabs?.[id] || [];
function textOf(id, tab) {
  if (!tab || tab === mainName()) return robo.project.code?.[id] ?? '';
  return tabsOf(id).find(t => t.name === tab)?.text ?? '';
}
const merged = id => mergeTabs(robo.project.code?.[id] ?? '', tabsOf(id), mainName());

// ---------------------------------------------------------------------------------------------------------------
// unsaved-change dots

let lastLoad = robo.loadN;
function baseOf(b, tab) {
  const name = tab || mainName();
  if (!b.base.has(name)) b.base.set(name, textOf(b.id, name));
  return b.base.get(name);
}
function markClean() {
  for (const b of boards.values()) {
    b.base.clear();
    for (const t of [mainName(), ...tabsOf(b.id).map(x => x.name)]) b.base.set(t, textOf(b.id, t));
  }
  emit('tabs');
}
listen('project', () => {
  // another design (or an example, a mission, a new design) was opened: start afresh
  if (robo.loadN === lastLoad) return;
  lastLoad = robo.loadN;
  for (const b of [...boards.values()]) {
    if (!robo.dev(b.id)) {
      if (view.monitorDev === b.id) view.monitorDev = null;
      if (view.plotterDev === b.id) { view.plotter = false; view.plotterDev = null; }
      view.seen.delete(b.id);
      boards.delete(b.id);
      continue;
    }
    Object.assign(b, { log: [], status: { ...IDLE }, diag: [], diagFor: null, tab: null, tap: null, sendNote: '' });
    b.terminal.clear();
    b.dec.reset();
    b.plot.clear();
    if (b.users.size) { tapOf(b)?.sync(); if (hasPort(b.id)) robo.sim.serial(b.id)?.open(); }
  }
  if (view.monitor && !view.monitorDev) ide.closeMonitor();
  if (view.panel === 'plotter' && !view.plotter) view.panel = view.monitor ? 'monitor' : 'output';
  ensurePolling();
  markClean();
  emit('load', 'ui', 'log', 'status', 'diag', 'serial');
});
// saved (or back to exactly what was saved): no tab has unsaved changes
listen('file', () => { if (!robo.dirty) markClean(); });
listen('code', () => emit('tabs'));

// ---------------------------------------------------------------------------------------------------------------
// output console

function print(b, text, kind = 'plain', jump = null) {
  b.log.push({ id: ++b.logN, text, kind, jump });
  if (b.log.length > LOG_MAX) b.log.splice(0, b.log.length - LOG_MAX);
  emit('log');
}
function setStatus(b, patch) { b.status = { ...b.status, ...patch }; emit('status'); }

// A compiler message → its parts, the way GCC prints them: the message itself, the notes that follow it on their
// own "note:" lines, and our own hint. The compiler puts them in brackets at the end of the message:
// "expected ')' before numeric constant (in expansion of macro 'OUTPUT'; is a ',' missing before it?)"
// → { msg: "expected ')' before numeric constant", notes: ["in expansion of macro 'OUTPUT'"], hint: "Is a ',' missing before it?" }
export function diagParts(msg) {
  const text = String(msg ?? '');
  const m = /^(.*\S)\s+\((in expansion of macro '[^']+'.*)\)$/s.exec(text);
  if (!m) return { msg: text, notes: [], hint: '' };
  const [note, ...rest] = m[2].split(/;\s*/);
  const hint = rest.join('; ').trim();
  return { msg: m[1], notes: [note], hint: hint ? hint[0].toUpperCase() + hint.slice(1) : '' };
}

// one diagnostic in GCC style, with the source line and a caret under the column; a note about a macro follows on its
// own "note:" line at the same place (GCC: "note: in expansion of macro 'OUTPUT'"), then our hint
function printDiag(b, d, sev) {
  const { msg, notes, hint } = diagParts(d.msg);
  const kind = sev === 'error' ? 'error' : 'warn';
  if (!(d.line > 0)) {
    print(b, `${sev}: ${msg}`, kind);
    for (const n of notes) print(b, `note: ${n}`, 'muted');
    if (hint) print(b, hint, 'hint');
    return;
  }
  const at = `${d.tab}:${d.line}:${d.col || 1}`;
  const jump = { tab: d.tab, line: d.line, col: d.col || 1 };
  print(b, `${at}: ${sev}: ${msg}`, kind, jump);
  const src = textOf(b.id, d.tab).split('\n')[d.line - 1];
  const caret = () => {
    if (src === undefined) return;
    const col = Math.max(1, d.col || 1);
    const word = /^[\w.]+/.exec(src.slice(col - 1))?.[0] || '';
    print(b, `${String(d.line).padStart(5)} | ${src}`, 'code', jump);
    print(b, `      | ${' '.repeat(col - 1)}^${'~'.repeat(Math.max(0, Math.min(word.length, 40) - 1))}`, 'caret', jump);
  };
  caret();
  // notes from the compiler carry their own place (where a macro was used); older results only have the bracket text
  const placed = d.notes?.length ? d.notes : notes.map(n => ({ tab: d.tab, line: d.line, col: d.col || 1, msg: n }));
  for (const n of placed) {
    const nj = n.line > 0 && n.tab ? { tab: n.tab, line: n.line, col: n.col || 1 } : jump;
    const where = n.line > 0 ? `${n.tab}:${n.line}:${n.col || 1}` : (n.tab || at);
    print(b, `${where}: note: ${n.msg}`, 'muted', nj);
  }
  if (hint) print(b, hint, 'hint', jump);
}

function printCompile(b, res) {
  const warns = b.diag.filter(d => d.severity === 'warning');
  const errs = b.diag.filter(d => d.severity === 'error');
  for (const d of warns) printDiag(b, d, 'warning');
  if (!res?.ok) {
    errs.slice(0, 8).forEach(d => printDiag(b, d, 'error'));
    if (errs.length > 8) print(b, `… and ${errs.length - 8} more errors (fix the first ones: later errors often follow from them).`, 'muted');
    print(b, '');
    print(b, 'exit status 1', 'muted');
    print(b, '');
    print(b, `Compilation error: ${(errs[0] && diagParts(errs[0].msg).msg) || 'the sketch did not compile.'}`, 'error', errs[0]?.line > 0 ? { tab: errs[0].tab, line: errs[0].line, col: errs[0].col || 1 } : null);
    return;
  }
  for (const line of String(res.usage?.text || '').split('\n').filter(Boolean)) print(b, line, /^Low memory/.test(line) ? 'warn' : 'plain');
}

// ---------------------------------------------------------------------------------------------------------------
// compile results → diagnostics on the tabs

const own = new WeakSet();     // results compiled from this workspace's merge of the tabs
const maps = new WeakMap();    // a compile result (and its program) → the line map of the text it was compiled from
const mapOfRun = m => maps.get(m?.flashed?.res) || (m?.flashed?.program && typeof m.flashed.program === 'object' ? maps.get(m.flashed.program) : null) || null;

function mapResult(id, res) {
  const m = merged(id);
  let r = res;
  if (robo.sourceOf(id) !== m.source && !own.has(res)) {
    // the controller merged the tabs differently: compile the workspace's merge for the line numbers
    const dev = robo.dev(id);
    const own = compile(m.source, { board: BOARDS[dev.type], libs: LIBS });
    r = { ...own, errors: [...own.errors, ...(res?.errors || []).filter(e => !(e.line > 0))], warnings: [...own.warnings, ...(res?.warnings || []).filter(e => !(e.line > 0))] };
  }
  return [
    ...mapDiagnostics(r?.errors || [], m, mainName()).map(d => ({ ...d, severity: 'error' })),
    ...mapDiagnostics(r?.warnings || [], m, mainName()).map(d => ({ ...d, severity: 'warning' })),
  ];
}
function syncDiag() {
  let changed = false;
  for (const d of robo.project.devices.filter(isMcu)) {
    const res = robo.compiled?.[d.id];
    const b = board(d.id);
    if (!res || res === b.diagFor) continue;
    const m = merged(d.id);
    if (own.has(res) || robo.sourceOf(d.id) === m.source) {
      maps.set(res, m);
      if (res.program && typeof res.program === 'object') maps.set(res.program, m);
    }
    b.diag = mapResult(d.id, res);
    b.diagFor = res;
    changed = true;
  }
  if (changed) emit('diag');
}
listen('compile', syncDiag);

function compileBoard(id) {
  const m = merged(id);
  if (robo.sourceOf(id) === m.source) return robo.compile(id)?.[id] || null;
  const dev = robo.sim.devices.get(id);
  if (!dev) return null;
  const res = robo.sim.compileOne(dev, m.source);    // it reports compiler crashes as errors itself
  own.add(res);
  robo.sim.emit('compile', { [id]: res });           // the controller keeps it in robo.compiled
  return res;
}

// ---------------------------------------------------------------------------------------------------------------
// Verify and Upload

// the compiler's counts for the status chip
const counts = b => ({ errors: b.diag.filter(d => d.severity === 'error').length || 0, warnings: b.diag.filter(d => d.severity === 'warning').length });
// errors (and a failed upload) open the Output panel even when it was folded: the result must be seen
function showOutput() { view.collapsed = false; view.panel = 'output'; emit('ui'); }

async function verify(id = robo.codeDev) {
  const b = id && board(id);
  if (!b || b.status.busy) return;
  ide.flush();
  b.log = [];
  ide.panel('output');
  setStatus(b, { ...IDLE, busy: 'verify', label: 'Compiling sketch…', kind: 'verify', src: merged(id).source });
  emit('log');
  await wait(COMPILE_MS);
  const res = compileBoard(id);
  syncDiag();
  printCompile(b, res);
  const n = counts(b);
  setStatus(b, res?.ok
    ? { busy: null, label: '', result: 'ok', msg: 'Done compiling.', ...n, usage: res.usage || null }
    : { busy: null, label: '', result: 'error', msg: 'Compilation error.', ...n, errors: Math.max(1, n.errors) });
  if (!res?.ok) showOutput();
}

async function upload(id = robo.codeDev) {
  const b = id && board(id);
  const dev = id && robo.dev(id);
  if (!b || !dev || b.status.busy) return;
  ide.flush();
  b.log = [];
  const watching = view.panel === 'monitor' || view.panel === 'plotter' ? view.panel : null;
  ide.panel('output');
  setStatus(b, { ...IDLE, busy: 'upload', label: 'Compiling sketch…', kind: 'upload', src: merged(id).source });
  emit('log');
  await wait(COMPILE_MS);
  const res = compileBoard(id);
  syncDiag();
  printCompile(b, res);
  const n = counts(b);
  const fail = (msg, label = 'Upload failed.', fix = null) => { setStatus(b, { busy: null, label: '', progress: null, result: 'error', msg: label, fix, ...n }); if (msg) print(b, msg, 'hint'); showOutput(); };
  if (!res?.ok) return fail(null, 'Compilation error.');
  const port = ports()[id];
  if (!port) {
    print(b, 'Failed uploading: no upload port provided', 'error');
    return fail(`The ${dev.label} has no port because its USB cable is unplugged. Plug the cable in (the button above, or the port menu in the toolbar), then upload again.`, 'Upload failed: no USB cable.', 'usb');
  }
  const simDev = robo.sim.devices.get(id);
  const broken = !!(simDev?.status?.damaged || simDev?.state?.fuseTripped);
  const core = BOARDS[dev.type].core;
  const log = uploadLog({
    type: dev.type, core, bytes: res.usage?.flashBytes || 0, port, platform, devId: id,
    sketch: mainName(), fail: broken,
  });
  setStatus(b, { label: `Uploading to ${dev.label}…`, progress: 0 });
  b.paused = true;                                 // the IDE closes the serial port while it uploads
  await play(b, log.steps);
  b.tap?.sync();                                   // what the old program printed meanwhile was never received
  b.paused = false;
  let r = null;
  try { r = robo.sim.upload(id, merged(id).source); } catch (err) { r = { uploaded: false, uploadError: `The upload stopped unexpectedly (${err.message}).` }; }
  if (robo.compiled?.[id]) own.add(robo.compiled[id]);
  pollPorts();                                     // the boot messages of the fresh start
  if (!log.ok || !r?.uploaded) return fail(r?.uploadError || 'The board did not answer.');
  setStatus(b, { busy: null, label: '', progress: 1, result: 'ok', msg: 'Done uploading.', ...n, usage: res.usage || null });
  if (watching && view[watching]) ide.panel(watching);     // back to what the user was watching
}

// play the timed steps of an upload log into the console and the progress bar
function play(b, steps) {
  return new Promise(resolve => {
    const t0 = performance.now();
    let i = 0;
    const tick = () => {
      const now = performance.now() - t0;
      let progress = null;
      while (i < steps.length && steps[i].t <= now) {
        const s = steps[i++];
        if (s.text !== null && s.text !== undefined) {
          const last = b.log[b.log.length - 1];
          if (s.replace && last) { last.text = s.text; last.kind = s.kind || 'plain'; emit('log'); }
          else print(b, s.text, s.kind || 'plain');
        }
        if (s.progress != null) progress = s.progress;
      }
      if (progress != null) setStatus(b, { progress });
      if (i < steps.length) setTimeout(tick, Math.max(16, Math.min(120, steps[i].t - now)));
      else resolve();
    };
    tick();
  });
}

// ---------------------------------------------------------------------------------------------------------------
// serial ports

const romBaud = type => (['esp32', 'esp32c3'].includes(BOARDS[type]?.core) ? 115200 : 0);
// Boards whose Serial is the chip's own USB (sim/boards.js: Serial has usb and no RX/TX pins; the ESP32-C3 SuperMini
// with USB CDC, the Pico and the Pico W): no UART sits between the sketch and the computer, so the monitor's baud
// setting changes nothing. What either side sends arrives clean at any setting (the C3's boot ROM log too: it goes out
// over the same USB), and there is no "Sketch uses … baud" hint. Boards with a USB-to-UART bridge (Uno, Nano, Mega,
// ESP32 DevKit, NodeMCU) garble at a wrong rate, like the real ones.
export function nativeUsb(type) {
  const s = BOARDS[type]?.serial?.[0];
  return !!(s?.usb && s.rx == null && s.tx == null);
}
const nativeOf = id => nativeUsb(robo.dev(id)?.type);
// the rate the monitor reads a board's port at: 0 (any rate reads it clean) on native USB
const rxBaud = b => (nativeOf(b.id) ? 0 : b.baud);
let boundSim = null, simOffs = [], pollTimer = null, dirty = false, emitTimer = null;

function tapOf(b) {
  const mon = robo.sim.serial(b.id);
  if (!mon) return null;
  if (!b.tap || b.tap.mon !== mon) b.tap = new MonitorTap(mon, romBaud(robo.dev(b.id)?.type));
  return b.tap;
}
// new text for a board's monitor; the panels redraw at most ~30 times a second however fast it arrives
function feed(b, pieces) {
  const text = show(pieces, rxBaud(b), b.dec);
  if (!text) return;
  b.terminal.write(text);
  dirty = true;
  emitTimer ??= setTimeout(() => { emitTimer = null; if (dirty) { dirty = false; emit('serial'); } }, 33);
}
function bindSim() {
  if (boundSim === robo.sim) return;
  simOffs.forEach(off => off());
  boundSim = robo.sim;
  simOffs = [
    boundSim.on('serial', e => {
      const b = boards.get(e?.dev);
      if (!b?.users.size || b.paused) return;
      const tap = tapOf(b);
      // no USB cable, no port: what the board sends never reaches the computer (the tap skips it, so plugging the
      // cable in later does not deliver it either)
      if (!hasPort(b.id)) { tap?.sync(); return; }
      // the raw bytes, when the sim sends them, are decoded here like the IDE does (UTF-8, streamed)
      if (tap) feed(b, tap.onSerial(String(e.text ?? ''), e.bytes ?? null));
    }),
    boundSim.on('reset', () => pollPorts()),
  ];
}
function pollPorts() {
  for (const b of boards.values()) {
    if (!b.users.size || b.paused) continue;
    const tap = tapOf(b);
    if (!hasPort(b.id)) { tap?.sync(); continue; }      // unplugged: the boot log never reaches the computer either
    if (tap) feed(b, tap.poll());
  }
  if (dirty) { dirty = false; emit('serial'); }
}
function ensurePolling() {
  const any = [...boards.values()].some(b => b.users.size);
  if (any && !pollTimer) pollTimer = setInterval(pollPorts, 100);
  if (!any && pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

// a user of a board's port (the monitor, the plotter, an external panel) → the port opens on first use
function acquire(id, who) {
  const b = board(id);
  bindSim();
  const first = !b.users.size;
  b.users.add(who);
  if (first) {
    const tap = tapOf(b);
    tap?.sync();
    b.dec.reset();
    if (hasPort(id)) robo.sim.serial(id)?.open();
    pollPorts();
  }
  ensurePolling();
  emit('serial', 'ui');
}
function release(id, who) {
  const b = boards.get(id);
  if (!b || !b.users.delete(who)) return;
  if (!b.users.size) robo.sim.serial(id)?.close();
  ensurePolling();
  emit('ui');
}
const hasPort = id => !!ports()[id];

// What the Send box puts on the wire: at the sketch's rate the typed text (the sim's monitor sends it as UTF-8, like the
// IDE does); at another rate the garbage the sketch's UART reads, as bytes (Uint8Array), so a garbage byte ≥ 0x80
// reaches the sketch as that one byte and is not UTF-8 encoded a second time.
export function sendPayload(text, rx, sketch) {
  return sameBaud(sketch, rx) ? String(text ?? '') : outgoingBytes(text, rx, sketch);
}
// Text goes through the controller (robo.serialWrite → the sim monitor's write(), which encodes it as UTF-8). Bytes go
// to the board's USB serial receiver as they are, the way that write() hands it the encoded text: both of those take
// text only today (once they accept a Uint8Array, bytes can go through them too).
function writePort(id, data) {
  if (typeof data === 'string') return robo.serialWrite(id, data);
  const m = robo.sim.devices.get(id)?.mcu;
  if (!m?.hal || m.state !== 'running' || !robo.sim.serial(id)) return false;
  try { return m.hal.receive(0, Array.from(data)) !== false; } catch { return false; }
}

// ---------------------------------------------------------------------------------------------------------------
// the toolbar's status chip: what Verify / Upload did, visible even with the Output panel folded

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// a board status (+ the sketch as it is now) → { tone: 'busy' | 'ok' | 'warn' | 'bad', text, title } | null. A
// success stops showing once the sketch is changed (it no longer says anything about the code on screen); a
// failure stays until the next Verify or Upload.
export function statusChip(st, src = null) {
  if (!st || (!st.busy && !st.result)) return null;
  if (st.busy) {
    const pct = st.progress != null ? ` ${Math.round(st.progress * 100)} %` : '';
    return { tone: 'busy', text: st.busy === 'upload' && st.progress != null ? `Uploading…${pct}` : 'Compiling…', title: st.label || 'Working…' };
  }
  const size = st.usage?.flashBytes ? `${st.usage.flashBytes.toLocaleString('en-US')} bytes${st.usage.flashMax ? ` (${Math.round((100 * st.usage.flashBytes) / st.usage.flashMax)} %)` : ''}` : '';
  if (st.result === 'ok') {
    if (src != null && st.src != null && src !== st.src) return null;
    const what = st.kind === 'upload' ? 'Uploaded' : 'Compiled';
    const w = st.warnings ? ` · ${plural(st.warnings, 'warning')}` : '';
    return { tone: st.warnings ? 'warn' : 'ok', text: `${what}${size ? ` · ${size}` : ''}${w}`, title: `${st.msg}${size ? ` The sketch uses ${size} of program storage.` : ''}${w ? ` It has ${plural(st.warnings, 'warning')}: see Output.` : ''}` };
  }
  if (st.errors > 0 && /compil/i.test(st.msg)) return { tone: 'bad', text: plural(st.errors, 'error'), title: `${st.msg} ${plural(st.errors, 'error')}: open Output to see them, or click one to jump to its line.` };
  return { tone: 'bad', text: String(st.msg || 'Failed.').replace(/\.$/, ''), title: `${st.msg} Open Output to see why.` };
}

// ---------------------------------------------------------------------------------------------------------------
// public API

const view = {
  panel: 'output', side: null, monitor: false, plotter: false, monitorDev: null, plotterDev: null, seen: new Set(), note: null,
  split: 0.38, collapsed: false,       // share of the height for the bottom panel; panel folded to its tab row
  splitX: 0.36,                        // wide workspace: share of the width for the Output / Serial column
  short: false,                        // too short for the editor and the bottom panel together (it then covers the editor)
  wide: false,                         // wide enough to put the Output / Serial panel beside the editor (layoutFor)
};

// The workspace's layout for its size: wide ones put the Output / Serial panel beside the editor, so the editor keeps
// the whole height; narrow ones stack them, and a short narrow one folds the panel to its tab row (opened, it covers
// the editor).
export const WIDE_PX = 720, SHORT_PX = 420;
export const layoutFor = (w, h) => ({ wide: w >= WIDE_PX, short: w < WIDE_PX && h < SHORT_PX });

export const ide = {
  on, emit, board, boardList, ports, platform, mainName, textOf, tabsOf, merged, verify, upload,
  get view() { return view; },
  editor: null,           // set by the editor: { jump, insert, replace, format, search, focus, flush, current }

  flush() { ide.editor?.flush(); },
  isDirty(id, tab) { return textOf(id, tab) !== baseOf(board(id), tab); },

  panel(p) { if (view.panel !== p) { view.panel = p; emit('ui'); } },
  // a short message in the workspace's status line ("Auto Format done.")
  note(text) { view.note = { text, at: Date.now() }; emit('ui'); },
  side(s) { view.side = s && view.side !== s ? s : null; emit('ui'); },
  split(f) { view.split = f; emit('ui'); },
  collapse(on) { view.collapsed = !!on; emit('ui'); },
  // the workspace became short (the panel folds to its tab row) or tall again (both show)
  setShort(on) { ide.setLayout({ short: on, wide: view.wide }); },
  // a new layout for a new size (layoutFor): becoming short folds the panel, becoming wide opens it beside the editor;
  // otherwise the panel stays as the user left it
  setLayout({ short = false, wide = false }) {
    const s = !!short && !wide, w = !!wide;
    if (view.short === s && view.wide === w) return;
    if (view.short !== s) view.collapsed = s;
    if (w && !view.wide) view.collapsed = false;
    view.short = s; view.wide = w;
    emit('ui');
  },
  splitWidth(f) { view.splitX = Math.min(0.6, Math.max(0.2, f)); emit('ui'); },

  // Serial Monitor (Ctrl/Cmd+Shift+M) and Plotter: open on a board, close with their tab's ×
  openMonitor(id = robo.codeDev) {
    if (!id) return;
    view.monitor = true; view.panel = 'monitor'; view.collapsed = false;
    ide.monitorBoard(id);
  },
  monitorBoard(id) {
    view.monitorDev = id;
    if (view.monitor && !view.seen.has(id)) { view.seen.add(id); acquire(id, 'monitor'); }
    emit('ui');
  },
  closeMonitor() {
    for (const id of view.seen) release(id, 'monitor');
    view.seen.clear();
    view.monitor = false;
    if (view.panel === 'monitor') view.panel = view.plotter ? 'plotter' : 'output';
    emit('ui');
  },
  openPlotter(id = robo.codeDev) {
    if (!id) return;
    if (view.plotter && view.plotterDev !== id) release(view.plotterDev, 'plotter');
    if (!view.plotter || view.plotterDev !== id) acquire(id, 'plotter');
    view.plotter = true; view.plotterDev = id; view.panel = 'plotter'; view.collapsed = false;
    emit('ui');
  },
  closePlotter() {
    if (view.plotter) release(view.plotterDev, 'plotter');
    view.plotter = false;
    if (view.panel === 'plotter') view.panel = view.monitor ? 'monitor' : 'output';
    emit('ui');
  },
  acquire, release, hasPort,

  // plug a board's USB cable into the computer (an undoable design change, like ticking it in the inspector): its
  // serial port appears, and an open Serial Monitor connects to it
  plugUsb(id) {
    const dev = robo.dev(id);
    if (!dev || dev.props?.usb !== false) return false;
    robo.setProp(id, 'usb', true);
    const port = ports()[id];
    const b = board(id);
    const retry = b.status.fix === 'usb';
    if (retry) setStatus(b, { result: null, msg: '', fix: null });
    b.sendNote = '';
    if (b.users.size && port) { tapOf(b)?.sync(); robo.sim.serial(id)?.open(); pollPorts(); }
    ide.note(`Plugged in the ${dev.label}’s USB cable${port ? `: it is on ${port}` : ''}.${retry ? ' Press Upload again.' : ''}`);
    emit('ui', 'serial');
    return true;
  },

  // settings of a board's port
  set(id, patch) { Object.assign(board(id), patch); emit('ui', 'serial'); },
  clearTerminal(id) { board(id).terminal.clear(); emit('serial'); },
  clearPlot(id) { board(id).plot.clear(); emit('serial'); },
  sketchBaud(id) { return robo.sim.serial(id)?.baud || 0; },
  // the board's Serial is its own USB (any baud rate works): see nativeUsb
  nativeUsb: id => nativeOf(id),

  // the Send box: the typed text plus the line ending, at the monitor's baud rate (sendPayload)
  send(id, text) {
    const b = board(id);
    const mon = robo.sim.serial(id);
    if (!mon || !b.users.size) return false;
    // no USB cable: the computer has no port to send on (nor does it see what the board prints)
    const rx = rxBaud(b);
    const ok = hasPort(id) && writePort(id, sendPayload(text + ENDINGS[b.ending], rx, rx && (mon.baud || rx)));
    b.sendNote = ok ? '' : !hasPort(id) ? 'Not sent: there is no port. Plug in the USB cable first.' : 'Not sent: the board is not running. Press Run or Upload first.';
    emit('ui');
    return ok;
  },

  // the line the board is executing now, on a tab: { tab, line } | null
  execLine(id) {
    const m = robo.sim.devices.get(id)?.mcu;
    if (!robo.running || !m || m.state !== 'running' || !(m.line > 0)) return null;
    return mapOfRun(m)?.map(m.line) || null;
  },
  // runtime error / warnings of the running program, mapped to tabs
  runtimeDiag(id) {
    const m = robo.sim.devices.get(id)?.mcu;
    const map = mapOfRun(m);
    if (!map) return [];
    const out = [];
    const at = line => (line > 0 ? map.map(line) : null);
    if (m.error && at(m.error.line)) out.push({ ...at(m.error.line), msg: `While running: ${m.error.msg}`, severity: 'error' });
    for (const w of m.runtime?.warnings || []) if (at(w.line)) out.push({ ...at(w.line), msg: `While running: ${w.msg}`, severity: 'warning' });
    return out;
  },

  // switch the open tab of a board
  openTab(id, tab) {
    const b = board(id);
    ide.flush();
    b.tab = tab === mainName() ? null : tab;
    emit('tabs');
  },
};

// during development a hot reload runs this module again: drop the old copy's listeners and timers
import.meta.hot?.dispose(() => {
  roboOffs.forEach(off => off());
  simOffs.forEach(off => off());
  clearInterval(pollTimer);
  clearTimeout(emitTimer);
});
