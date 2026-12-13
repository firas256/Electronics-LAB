// Robotics Lab UI — pure helpers (no React, no DOM, no three.js) shared by the panels and tested in Node
// (tests/robotics-ui.test.mjs): catalog search and ranking, one-line specs, date and number formatting, the live
// rows the inspector and the Power tab show, the issue list of the Checks tab and the toasts for damage/brownouts.
import { MODULE, MODULES, GROUPS } from '../../manifest.js';
import { BOARDS, pinLabel } from '../../sim/boards.js';
import { fmtV, fmtA, fmtHz, trim } from '../../shared/units.js';
import { pinRef } from '../controller.js';

// ---------------------------------------------------------------------------------------------------------------
// catalog search

const fold = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[‐‑‒–—−]/g, '-');
const compact = s => fold(s).replace(/[^a-z0-9]/g, '');
const words = s => fold(s).split(/[^a-z0-9.]+/).filter(Boolean);

// a few everyday words people type that the manifest spells differently
const ALIASES = {
  screen: ['display', 'oled', 'lcd'], imu: ['mpu6050'], gyro: ['mpu6050'], accelerometer: ['mpu6050'], sonar: ['hcsr04', 'ultrasonic'],
  ultrasonic: ['hcsr04'], neopixel: ['ws2812'], charger: ['tp4056'], lidar: ['vl53l0x'], tof: ['vl53l0x'], 'h-bridge': ['driver'],
  hbridge: ['driver'], regulator: ['lm2596', 'ams1117', 'ubec', 'mt3608'], buck: ['lm2596'], boost: ['mt3608'], scale: ['hx711', 'load'],
  bluetooth: ['hc05', 'hc06', 'hm10', 'esp32'], ble: ['hm10'], wifi: ['esp32', 'esp8266', 'picow'], thermometer: ['ds18b20', 'lm35', 'dht'],
};

// each whitespace-separated word without its punctuation: "HC-SR04" → "hcsr04", "ESP32-C3" → "esp32c3"
const cwords = s => fold(s).split(/\s+/).map(compact).filter(Boolean);
function haystack(def) {
  return {
    type: fold(def.type), typeC: compact(def.type), typeW: fold(def.type).split('_'), nameW: words(def.name), nameCW: cwords(def.name),
    kwW: words(def.kw), kwCW: cwords(def.kw), descW: words(def.desc), descCW: cwords(def.desc), groupW: words(def.group),
  };
}
const HAY = new Map();
const hayOf = def => { let h = HAY.get(def); if (!h) HAY.set(def, (h = haystack(def))); return h; };

// How well one query word matches a module (0 = not at all). Whole words and word starts count everywhere; matches
// inside a word count only for longer query words: 3+ letters inside a part number ("298" in l298n), 4+ elsewhere
// ("ir" must not match "irf520", "ble" not "adjustable").
function tokenScore(h, t) {
  const tc = compact(t), long = tc.length >= 4;
  if (!tc) return 0;
  const inside = list => list.some(w => w.includes(tc));
  let s = 0;
  if (h.type === t || h.typeC === tc) s += 120;
  else if (h.typeC.startsWith(tc)) s += 70;
  else if (tc.length >= 3 && h.typeW.some(w => w.includes(tc))) s += 45;
  if (h.nameW.includes(t) || h.nameCW.includes(tc)) s += 60;
  else if (h.nameW.some(w => w.startsWith(t)) || h.nameCW.some(w => w.startsWith(tc))) s += 45;
  else if (long && inside(h.nameCW)) s += 30;
  if (h.kwW.includes(t) || h.kwCW.includes(tc)) s += 30;
  else if (h.kwW.some(w => w.startsWith(t)) || h.kwCW.some(w => w.startsWith(tc))) s += 20;
  else if (long && inside(h.kwCW)) s += 12;
  if (h.groupW.some(w => w.startsWith(t))) s += 10;
  if (!s) s = h.descW.includes(t) || h.descCW.includes(tc) ? 8 : long && inside(h.descCW) ? 4 : 0;
  return s;
}

// Search the catalog by name, part number and keywords. Every word of the query must match somewhere (each word may
// also match through an alias); the best matches come first: exact part number, part-number prefix, name, keywords,
// then the description. "esp32 c3" also matches the compact part number "esp32c3".
export function searchModules(query, modules = MODULES) {
  const q = fold(query).trim();
  if (!q) return [];
  const toks = q.split(/\s+/).filter(Boolean), qc = compact(q);
  const out = [];
  modules.forEach((def, i) => {
    const h = hayOf(def);
    let score = 0, all = true;
    for (const t of toks) {
      let s = tokenScore(h, t);
      for (const a of ALIASES[t] || []) s = Math.max(s, tokenScore(h, a) * 0.8);
      if (!s) { all = false; break; }
      score += s;
    }
    // the whole query as one part number ("esp32 c3" → esp32c3, "tp 4056" → tp4056)
    if (qc.length >= 3) {
      if (h.typeC === qc) score += all ? 200 : 260;
      else if (h.typeC.startsWith(qc) || h.nameCW.some(w => w.startsWith(qc))) score += all ? 80 : 120;
      else if (!all && qc.length >= 5 && (h.typeC.includes(qc) || h.nameCW.some(w => w.includes(qc)))) score += 70;
      else if (!all) return;
    } else if (!all) return;
    if (score > 0) out.push({ def, score, i });
  });
  out.sort((a, b) => b.score - a.score || GROUPS.indexOf(a.def.group) - GROUPS.indexOf(b.def.group) || a.i - b.i);
  return out.map(o => o.def);
}

// the catalog when nothing is typed: every manifest group in order with its modules
export function groupedModules(modules = MODULES) {
  return GROUPS.map(g => ({ group: g, items: modules.filter(m => m.group === g) })).filter(g => g.items.length);
}

// One line of specs for a catalog row: the first sentence of the datasheet-style description, shortened at a
// natural break.
export function specLine(def, max = 76) {
  if (!def?.desc) return '';
  const s = def.desc.split(/(?<=[.!?])\s+/)[0].replace(/\.$/, '');
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = Math.max(cut.lastIndexOf(': '), cut.lastIndexOf('; '), cut.lastIndexOf(', '));
  return (at > max * 0.45 ? cut.slice(0, at) : cut.replace(/\s+\S*$/, '')) + '…';
}

// ---------------------------------------------------------------------------------------------------------------
// formatting

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = n => String(n).padStart(2, '0');
// a saved design's date in words: "just now", "12 min ago", "today 14:05", "yesterday 09:30", "3 Dec", "3 Dec 2025".
// `ts` is in seconds (the server's unit) or milliseconds; `now` in milliseconds.
export function fmtWhen(ts, now = Date.now()) {
  if (!Number.isFinite(+ts) || !ts) return '';
  const ms = ts < 1e11 ? ts * 1000 : +ts, d = new Date(ms), n = new Date(now), diff = (now - ms) / 1000;
  if (diff >= -60 && diff < 60) return 'just now';
  if (diff >= 60 && diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(n) - day(d)) / 864e5), hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (days === 0) return `today ${hm}`;
  if (days === 1) return `yesterday ${hm}`;
  return d.getFullYear() === n.getFullYear() ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

// simulated time for the header: 0.0 s, 12.4 s, 3:05.2
export function fmtSimTime(s) {
  if (!Number.isFinite(s) || s < 0) return '0.0 s';
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

// speeds offered in the header
export const SPEEDS = [0.1, 0.25, 0.5, 1, 2];
export const fmtSpeed = x => (x === 0.25 ? '¼×' : x === 0.5 ? '½×' : x === 0.1 ? '0.1×' : `${x}×`);

// a design / project name the server accepts (1–80 characters, trimmed), or '' when there is nothing usable
export const cleanName = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

// value shown for an editable prop / env control
export function optLabel(edit, v) {
  if (typeof edit?.f === 'function') { try { return String(edit.f(v)); } catch { /* fall back */ } }
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'string' && MODULE[v]) return MODULE[v].name;
  return v === '' ? 'None' : String(v);
}
// The choices of a select control with the stored value marked: [{ value, current, extra }]. A stored value that is
// not among the choices (R: 2000 when the list has 2.2 kΩ) is added as an extra entry, in order among numbers, so
// the control shows what the part really is.
export function selectOptions(opts = [], value) {
  const key = v => JSON.stringify(v);
  const list = (opts || []).map(o => ({ value: o, current: key(o) === key(value) }));
  if (value === undefined) { if (list.length) list[0].current = true; return list; }
  if (list.some(o => o.current)) return list;
  const at = typeof value === 'number' ? list.findIndex(o => typeof o.value === 'number' && o.value > value) : 0;
  list.splice(at < 0 ? list.length : at, 0, { value, current: true, extra: true });
  return list;
}
export function fmtNum(v, edit = {}) {
  if (!Number.isFinite(+v)) return '—';
  const step = +edit.step || 1, dec = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9));
  const s = (+v).toFixed(dec);
  return edit.unit ? `${s} ${edit.unit}` : s;
}
// keep a typed number inside the control's range and on its step grid
export function clampNum(v, edit = {}) {
  let x = +v;
  if (!Number.isFinite(x)) return null;
  if (Number.isFinite(edit.min)) x = Math.max(edit.min, x);
  if (Number.isFinite(edit.max)) x = Math.min(edit.max, x);
  if (edit.step) { const base = Number.isFinite(edit.min) ? edit.min : 0; x = base + Math.round((x - base) / edit.step) * edit.step; x = +x.toFixed(6); }
  return x;
}

// ---------------------------------------------------------------------------------------------------------------
// live inspection (read-only views of a RoboticsSim)

const devLabel = (sim, id) => sim.devices.get(id)?.label || id;
const pinText = (def, pin) => def?.pinMap?.[pin]?.label || pin;
// a pin as people name it, the way the controller does everywhere (controller.pinRef): "Potentiometer 2 · pin 1 (end)",
// "Arduino Uno R3 · D9", never "Potentiometer 2 1 (end)"
export const pinRefOf = (sim, dev, pin) => {
  const d = sim?.devices?.get(dev);
  return d ? pinRef(d.label, pinText(d.def, pin)) : pinRef(dev, pin);
};

// Every pin of a device with what it is wired to and its live voltage (relative to the circuit's 0 V). Pins shorted
// inside the same module (all GND pins of a board) are not listed as peers; breadboards and power rails are named in
// `via` so the row says "SG90 Signal, via Half breadboard".
// rows: [{ id, label, kind, peers: [{ dev, pin, text }], via: [label], v: number | null, logic, net }]
export function pinRows(sim, dev) {
  if (!sim || !dev) return [];
  const byNet = new Map((sim.nets || []).map(n => [n.id, n]));   // the getter refreshes v/logic from the last solve
  return (dev.def?.pins || []).map(p => {
    const net = sim.netOf?.(dev.id, p.id), live = net && byNet.get(net.id);
    const peers = [], via = new Set();
    for (const q of net?.pins || []) {
      if (q.dev === dev.id || q.dev.split('/')[0] === dev.id) continue;   // its own pins / a kit's own servos
      const d = sim.devices.get(q.dev);
      if (d?.def?.wiring) { via.add(d.label); continue; }
      peers.push({ dev: q.dev, pin: q.pin, text: pinRef(devLabel(sim, q.dev), pinText(d?.def, q.pin)) });
    }
    const wired = peers.length > 0 || via.size > 0;
    return { id: p.id, label: p.label || p.id, kind: p.kind, peers, via: [...via], v: wired && live && Number.isFinite(live.v) ? live.v : null, logic: live?.logic ?? null, net: net?.name || '' };
  });
}

const MCU_STATE = {
  off: 'Off (no power)', boot: 'Starting up', running: 'Running the sketch', halted: 'Stopped (the sketch ended)', error: 'Crashed',
  empty: 'No sketch uploaded', download: 'Held in its bootloader by a boot pin', dead: 'Destroyed',
};
// live rows for a microcontroller board (boards have no device model of their own)
export function boardRows(sim, dev) {
  if (!dev?.mcu) return [];
  const b = BOARDS[dev.type], st = dev.state || {}, m = dev.mcu, rows = [];
  rows.push(['Sketch', MCU_STATE[m.state] || m.state || '—']);
  if (m.error) rows.push(['Error', `line ${m.error.line}: ${m.error.msg}`]);
  if (Number.isFinite(st.vcc)) rows.push([`${b?.vcc === 3.3 ? '3.3 V' : '5 V'} rail`, fmtV(st.vcc)]);
  if (Number.isFinite(st.vin) && st.vin > 0.05) rows.push(['VIN', fmtV(st.vin)]);
  if (Number.isFinite(st.usbA) && dev.props?.usb !== false) rows.push(['From USB', st.fuseTripped ? 'fuse tripped' : fmtA(st.usbA)]);
  const hz = m.runtime?.stats?.loopHz;
  if (m.state === 'running' && Number.isFinite(hz) && hz > 0) rows.push(['loop() rate', hz >= 1000 ? `${trim(hz / 1000, 1)} kHz` : fmtHz(hz).replace(' Hz', '/s')]);
  const u = m.compiled?.usage;
  if (u?.flashMax) rows.push(['Flash', `${u.flashBytes.toLocaleString('en-US')} of ${u.flashMax.toLocaleString('en-US')} bytes (${Math.round((100 * u.flashBytes) / u.flashMax)} %)`]);
  if (u?.ramMax) rows.push(['RAM (globals)', `${u.ramBytes.toLocaleString('en-US')} of ${u.ramMax.toLocaleString('en-US')} bytes`]);
  if (st.deadPins?.length) rows.push(['Burnt pins', st.deadPins.map(n => pinLabel(b, n)).join(', ')]);
  const net = sim?.net?.boards?.find?.(x => x.dev === dev.id);
  if (net?.wifi && net.wifi.mode && net.wifi.mode !== 'off') {
    rows.push(['Wi‑Fi', [net.wifi.mode, net.wifi.ssid, net.wifi.ip, Number.isFinite(net.wifi.rssi) ? `${Math.round(net.wifi.rssi)} dBm` : ''].filter(Boolean).join(' · ')]);
  }
  if (net?.bt?.name) rows.push(['Bluetooth', `${net.bt.name}${net.bt.connected ? ' · phone connected' : ''}`]);
  if (net?.ble?.name) rows.push(['BLE', `${net.ble.name}${net.ble.advertising ? ' · advertising' : ''}${net.ble.connections ? ` · ${net.ble.connections} connected` : ''}`]);
  return rows;
}

// live inspector rows of any device: its model's info() or the board rows
export function liveRows(sim, dev) {
  if (!sim || !dev) return [];
  if (dev.mcu) return boardRows(sim, dev);
  const m = sim.modelOf?.(dev);
  if (!m?.info) return [];
  try {
    const rows = m.info(dev, sim.ctx);
    return Array.isArray(rows) ? rows.filter(r => Array.isArray(r) && r.length >= 2).map(([k, v]) => [String(k), v == null ? '—' : String(v)]) : [];
  } catch { return []; }
}

// Live supplies and rails for the Power tab: every source/regulator model plus each board's own rail.
// [{ dev, label, role, v, i, imax, load (0–1+ or null), note }]
export function liveRails(sim) {
  if (!sim) return [];
  const out = [];
  for (const dev of sim.top || []) {
    if (dev.mcu) {
      const st = dev.state || {}, b = BOARDS[dev.type];
      const usb = dev.props?.usb !== false;
      out.push({ dev: dev.id, label: dev.label, role: 'board', v: Number.isFinite(st.vcc) ? st.vcc : 0, i: usb && Number.isFinite(st.usbA) ? st.usbA : null,
        imax: usb ? 0.5 : null, note: `${b?.vcc === 3.3 ? '3.3 V' : '5 V'} logic rail${usb ? (st.fuseTripped ? ' · USB fuse tripped' : ' · current from the USB port') : ''}` });
      continue;
    }
    const m = sim.modelOf?.(dev);
    if (!m?.power) continue;
    let p;
    try { p = m.power(dev, sim.ctx); } catch { p = null; }
    if (!p || (p.role !== 'source' && p.role !== 'regulator')) continue;
    const imax = Number.isFinite(p.imax) && p.imax > 0 ? p.imax : null;
    out.push({ dev: dev.id, label: dev.label, role: p.role, v: +p.v || 0, i: Number.isFinite(p.i) ? p.i : null, imax, note: p.note || '' });
  }
  for (const r of out) r.load = r.imax && r.i != null ? Math.max(0, r.i) / r.imax : null;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// checks + runtime events → one list for the Checks tab (errors first, then warnings, then notes)

const RANK = { error: 0, warn: 1, info: 2 };
export function issueList(checks = [], events = []) {
  const out = [], seen = new Set();
  for (const c of checks) {
    const k = `${c.dev}|${c.msg}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push({ ...c, source: 'design' });
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.level === 'info') continue;
    const k = `${e.dev}|${e.msg.replace(/\d+(\.\d+)?/g, '#')}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push({ ...e, source: 'run' });
  }
  return out.sort((a, b) => (RANK[a.level] ?? 3) - (RANK[b.level] ?? 3) || (a.source === b.source ? 0 : a.source === 'design' ? -1 : 1));
}

// What the badges and summaries count: errors and warnings are problems; info notes ("the supply's stall current is
// fine") are only notes, shown on their own and never counted as problems.
export function issueCounts(list = []) {
  let errors = 0, warnings = 0, notes = 0;
  for (const x of list || []) {
    if (x?.level === 'error') errors++;
    else if (x?.level === 'warn' || x?.level === 'warning') warnings++;
    else notes++;
  }
  return { errors, warnings, notes, problems: errors + warnings };
}
// the badge of the Checks tab / bottom bar: the errors (red), else the warnings (amber), else nothing
export function issueBadge(list) {
  const c = issueCounts(list);
  return c.errors ? { n: c.errors, tone: 'bad' } : c.warnings ? { n: c.warnings, tone: 'warn' } : null;
}
// the one-line health summary of the design: "2 problems, 1 warning", "No problems found · 1 note"
// Arrow-key focus inside a group of controls that is one Tab stop (tabs, step dots, a list): the index the key moves
// to, or null when the key is not one of these. axis 'h' uses ← →, 'v' ↑ ↓; Home / End go to the ends; wrap goes
// round from the last to the first, else the ends stop it.
export function moveIndex(key, i, n, { axis = 'h', wrap = false } = {}) {
  if (!(n > 0)) return null;
  const [back, fwd] = axis === 'v' ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
  const j = key === fwd ? i + 1 : key === back ? i - 1 : key === 'Home' ? 0 : key === 'End' ? n - 1 : null;
  if (j == null) return null;
  return wrap ? (j + n) % n : Math.max(0, Math.min(n - 1, j));
}

// The catalog list's stops for the arrow keys, in order: each group heading (when all groups are shown, so it can be
// folded) and the modules of the open groups; search results are just the modules. 'g:<group>' / 'm:<type>'.
export function catalogStops({ found = null, groups = [], group = 'all', shut = new Set() } = {}) {
  if (found) return found.map(d => `m:${d.type}`);
  return groups.flatMap(g => [...(group === 'all' ? [`g:${g.group}`] : []), ...(group !== 'all' || !shut.has(g.group) ? g.items.map(d => `m:${d.type}`) : [])]);
}

// codeErrors: compile errors of the sketches (the header says "Code has errors" then, so the side panel must not say
// "No problems found"): "1 sketch error · no design problems"
export function healthText(list, codeErrors = 0) {
  const c = issueCounts(list);
  const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  const design = c.problems ? [c.errors ? n(c.errors, 'problem') : '', c.warnings ? n(c.warnings, 'warning') : ''].filter(Boolean).join(', ')
    : c.notes ? `No problems found · ${n(c.notes, 'note')}` : 'No problems found so far';
  if (!(codeErrors > 0)) return design;
  return `${n(codeErrors, 'sketch error')} · ${c.problems ? design : `no design problems${c.notes ? ` · ${n(c.notes, 'note')}` : ''}`}`;
}

// how many compile errors the boards' sketches have (robo.compiled: board id → compile result)
export function codeErrorCount(compiled) {
  return Object.values(compiled || {}).reduce((a, r) => a + (r && r.ok === false ? Math.max(1, (r.errors || []).length) : 0), 0);
}

// The toasts over the bench (Toasts.jsx), oldest first: the controller's own messages (robo.toasts: saved, can't run…),
// its alerts (robo.alerts: power trouble and damage, one per cause; count = how many reports it merged, text = the live
// message of the Events entry, its fix and the part it is about) and the page's own (ui.toasts)
// → [{ key, tone, title, count, text, fix, dev, pin, close() }]
const TOAST_TONE = { error: 'bad', warn: 'warn', success: 'ok', info: 'info' };
export function toastItems(r, u) {
  const item = (key, t, close) => ({ key, tone: t.tone || 'info', title: t.title || null, count: t.count > 1 ? t.count : 1, text: t.text ?? '', fix: t.fix || '', dev: t.dev || null, pin: t.pin || null, close });
  return [
    ...(r?.toasts || []).map(t => item('c' + t.id, { tone: TOAST_TONE[t.kind], text: t.msg }, () => r.dismissToast(t.id))),
    ...(r?.alerts || []).map(a => item('a' + a.id, a, () => r.dismissAlert(a.id))),
    ...(u?.toasts || []).map(t => item('u' + t.id, t, () => u.dismiss(t.id))),
  ];
}

// A toast for a damage report from the sim ('damage' event: { dev, msg, pin, fix }).
export function damageToast(d, sim) {
  if (!d?.msg) return null;
  const who = d.dev ? sim?.devices?.get(d.dev)?.label || d.dev : '';
  return { tone: 'bad', title: who ? `${who} damaged` : 'Something was damaged', text: d.msg, fix: d.fix || '', dev: d.dev || null, pin: d.pin || null };
}
// A toast for a runtime event about power trouble (brownout, sagging supply, tripped fuse), else null. Damage has its
// own toast (damageToast) and everything else stays in the Checks / Events tabs.
const BROWN = /brown-?out|sagged|dipped|fuse (tripped|blew)|polyfuse|thermal shutdown/i;
export function toastFor(ev, sim) {
  if (!ev || ev.level !== 'warn' || !BROWN.test(ev.msg)) return null;
  const who = ev.dev ? sim?.devices?.get(ev.dev)?.label || ev.dev : '';
  return { tone: 'warn', title: who ? `${who}: power problem` : 'Power problem', text: ev.msg, fix: ev.fix || '', dev: ev.dev || null, pin: ev.pin || null };
}

// ---------------------------------------------------------------------------------------------------------------
// build sheet: the report (sim/report.js) in the words a builder uses

// internal part ids in report text ("servo_mg996r") → their names ("MG996R high-torque servo"); other words stay
const ID_RE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;
export const humanize = text => String(text ?? '').replace(ID_RE, w => MODULE[w]?.name || w);
export const partName = type => (type ? MODULE[type]?.name || humanize(type) : '');

// capacitance in the units printed on the can: 1000 µF, 4.7 µF, 100 nF
export function fmtF(f) {
  if (!(f > 0)) return '';
  if (f >= 1e-6) { const u = f * 1e6; return `${trim(u, u < 10 ? 1 : 0)} µF`; }
  return `${trim(f * 1e9, 0)} nF`;
}

// a BOM row's notes in words (sim/report.js already counts what is in a robot kit: "with 3 × MG996R high-torque servo,
// 1 × SG90 micro servo"); any internal part id left in them becomes its name
export const bomNotes = row => humanize(row?.notes);

// The net a wire belongs to, named the way a builder thinks of it: a supply rail after the supply's own output pin
// ("UBEC 5 V 3 A OUT+", never after the first part plugged into it, "Robotic arm BASE V+"), the ground net "GND",
// anything else after its most telling pin: a board's pin, then an ordinary module's, then a robot kit's, then a
// breadboard's. pa: analyzePower(sim) (sim/report.js), which says which supply feeds a net.
export function netLabel(sim, pa, dev, pin) {
  const g = sim?.graph;
  if (!g?.keyOf) return '';
  const key = g.keyOf(dev, pin);
  const pins = (key && g.group?.(key)?.pins) || [];
  const devOf = p => sim.devices?.get(p.dev);
  const name = p => pinRefOf(sim, p.dev, p.pin);
  const src = key ? pa?.feederOf?.(key) : null;
  const own = src?.dev && src.v > 0.5 ? pins.find(p => p.dev === src.dev.id) : null;
  if (own) return name(own);
  if (pins.some(p => devOf(p)?.def?.pinMap?.[p.pin]?.kind === 'gnd')) return 'GND';
  const rank = p => { const d = devOf(p); return !d ? 9 : d.def?.mcu ? 0 : d.def?.wiring ? 5 : d.kitOf || p.dev.includes('/') ? 4 : d.def?.kit ? 3 : 1; };
  const best = pins.slice().sort((a, b) => rank(a) - rank(b))[0];
  return best ? name(best) : g.netOf?.(dev, pin)?.name || '';
}

// The pin map of one board as sim/report.js makes it (each pin's reach once, a kit's own pin and not also the servo
// inside it, and header pins that are one piece of copper with the same connections as one row with a count), with
// each pin it reaches named like everywhere else in the lab ("Potentiometer 2 · pin 1 (end)", controller.pinRef), and
// the Uno's SDA/SCL header pins, the same copper as A4/A5, joined to that row ("A4 · SDA") instead of repeated.
export function tidyPinMap(b, sim) {
  const g = sim?.graph;
  const reach = r => {
    if (!g?.peers || !r.id) return r.to;
    const peers = g.peers(b.board, r.id).filter(p => p.dev !== b.board && !sim.devices.get(p.dev)?.def?.wiring);
    if (!peers.length) return r.to;
    const kitOf = p => sim.devices.get(p.dev)?.kitOf || (p.dev.includes('/') ? p.dev.split('/')[0] : null);
    const kits = new Set(peers.map(p => p.dev).filter(id => sim.devices.get(id)?.def?.kit));
    return [...new Set(peers.filter(p => !kits.has(kitOf(p))).map(p => pinRefOf(sim, p.dev, p.pin)))].join(', ');
  };
  const def = sim?.devices?.get(b.board)?.def;
  const tied = id => (def?.internal || []).find(grp => grp.includes(id)) || [];
  const out = [];
  for (const r of b.rows || []) {
    const to = reach(r), kind = r.number == null && r.id ? def?.pinMap?.[r.id]?.kind : null;
    const same = kind && kind !== 'gnd' && kind !== 'pwr' && out.find(x => x.number != null && x.to === to && tied(r.id).includes(x.id));
    if (same) { same.pin = `${same.pin} · ${r.pin}`; same.caps = [same.caps, r.caps].filter(Boolean).join(', '); continue; }
    out.push({ ...r, to, count: r.count || 1 });
  }
  return { ...b, rows: out };
}

// A row of the torque table, ready to show: the motor's name, and the verdict — 'too slow' when the joint (a balance
// bot's wheels) needs more speed than the motor has (needMs / haveMs, m/s), 'too weak' when it lacks torque
export function torqueRow(t) {
  const slow = Number.isFinite(t?.needMs) && Number.isFinite(t?.haveMs) && t.needMs > t.haveMs;
  const weak = !t?.ok && !(slow && (t.margin || 0) >= 1.25);
  const verdict = t?.ok ? 'OK' : slow && weak ? 'too weak and too slow' : slow ? 'too slow' : 'too weak';
  const speed = Number.isFinite(t?.needMs) && Number.isFinite(t?.haveMs) ? `needs ${trim(t.needMs, 2)} m/s, has ${trim(t.haveMs, 2)} m/s` : '';
  return { ...t, servoName: partName(t?.servo), slow, verdict, speed, note: humanize(t?.note) };
}

// The power budget rows with the realistic surge ("peak": one servo stalls, the others strain) and the capacitance
// on each rail. Rows from a report that already carries them keep theirs; otherwise they are looked up in the power
// analysis (pa = analyzePower(sim): its outputs by name).
export function powerRows(power = [], pa = null) {
  return (power || []).map(p => {
    const o = pa?.outs?.find(x => x.label === p.source && (!p.type || x.dev?.type === p.type));
    const peak = p.peakA ?? p.peak ?? (Number.isFinite(o?.peak) ? +o.peak.toFixed(3) : null);
    const bulk = p.bulkF ?? (Number.isFinite(o?.bulkF) ? o.bulkF : null);
    return { ...p, dev: p.dev ?? o?.dev?.id ?? null, peakA: Number.isFinite(peak) ? peak : null, bulkF: Number.isFinite(bulk) ? bulk : null };
  });
}

// A supply row's status tag, agreeing with the design checks: the checks decide how serious a rail over its rating
// is (a 3 A UBEC whose servos peak at 5.3 A with 1000 µF across the rail is a note, not a problem), so the tag takes
// the level of the check about that supply. tone: 'ok' | 'note' | 'warn' | 'bad'.
export function supplyStatus(row, issues = []) {
  const rank = { error: 3, warn: 2, info: 1 };
  const about = (issues || []).filter(x => x && row?.dev && x.dev === row.dev && rank[x.level] && String(x.msg || '').includes(row.source));
  const worst = about.reduce((m, x) => Math.max(m, rank[x.level]), 0);
  if (row?.ok && !worst) return { tone: 'ok', text: 'OK' };
  if (row?.status === 'overloaded' || worst === 3) return { tone: 'bad', text: statusText(row?.status === 'ok' ? 'problem' : row?.status) };
  if (worst === 2 || (!worst && !row?.ok)) return { tone: 'warn', text: statusText(row?.status) };
  const covered = row?.bulkF > 0 && row?.peakA > row?.ratingA;
  return { tone: 'note', text: covered ? 'Peaks above rating, capacitor helps' : row?.ok ? 'OK' : 'OK for normal use' };
}

// What the build sheet's verdict counts: errors and warnings; info notes are listed apart and never counted
export function sheetVerdict(list = []) {
  const c = issueCounts(list);
  if (c.errors) return { tone: 'bad', text: `Fix ${c.errors} problem${c.errors > 1 ? 's' : ''} before you build this (see Warnings below).` };
  if (c.warnings) return { tone: 'warn', text: `It should work. Read the ${c.warnings} warning${c.warnings > 1 ? 's' : ''} below before you build it.` };
  return { tone: 'ok', text: `Ready to build: no problems found.${c.notes ? ` ${c.notes} note${c.notes > 1 ? 's' : ''} below.` : ''}` };
}

// ---------------------------------------------------------------------------------------------------------------
// examples, missions, designs

const mcuOf = project => (project?.devices || []).filter(d => MODULE[d.type]?.mcu);
// board(s) an example runs on, as people say it: "Arduino Uno", "ESP32 DevKit V1 + Arduino Uno"
export function boardsOf(project) {
  const names = [...new Set(mcuOf(project).map(d => MODULE[d.type].name.replace(/\s*\(.*\)$/, '').replace(/ R3$/, '')))];
  return names.join(' + ');
}
export const partCount = project => (project?.devices || []).length;

// The build itself (parts, their settings and places, wires, sketches), without the name, camera or phone settings:
// two designs with the same build are the same work.
export function buildSig(p) {
  if (!p) return '';
  const devs = (p.devices || []).map(d => [d.id, d.type, d.props || {}, d.pose || null, d.mount || null]);
  const wires = (p.wires || []).map(w => [w.a?.dev, w.a?.pin, w.b?.dev, w.b?.pin]);
  return JSON.stringify([devs, wires, p.code || {}, p.tabs || {}]);
}
// Where the build on the bench in a mission came from, for the mission card:
//   'solution' — the mission's own solution is loaded (it earns no stars: rebuild it or start over)
//   'resumed'  — the half-built design from last time came back when the mission was opened again
//   'starter'  — the starter, untouched;  'own' — the user's own work
// m: robo.mission; sig: buildSig of the bench now; starterSig: of the starter as the bench shows it; openedSig: of the
// bench when this mission was opened (null when not known). 'resumed' lasts until the first change.
export function missionBuild(m, sig, starterSig, openedSig = null) {
  if (!m) return null;
  if (m.usedSolution) return 'solution';
  if (sig === starterSig) return 'starter';
  if (openedSig != null && openedSig !== starterSig && sig === openedSig) return 'resumed';
  return 'own';
}

// "Bring back my build" on the mission card: the solution is on the bench and the controller kept the user's own build
// when it was loaded (r.restoreMyBuild(), which also works after leaving the mission or reloading; r.canRestoreMyBuild
// says whether there is one: a bench that was still the untouched starter has nothing of theirs to bring back)
export const canBringBack = (m, r) => typeof r?.restoreMyBuild === 'function' && !!m?.usedSolution
  && (typeof r.canRestoreMyBuild === 'boolean' ? r.canRestoreMyBuild : !!m.mine);

// the state of a mission in the missions list: open now, done (stars earned), or a half-built design waiting for you
export const missionLabel = (id, cur, stars, kept) => (id === cur ? 'Open now' : stars ? 'Done' : kept ? 'Your build is waiting' : '');

// What the Examples or Missions dialog shows for its list, which the controller loads on first use: 'list' once it is
// there; 'failed' ("Couldn't load the examples." + Try again) when the last load failed (robo.loadFailed) and no new
// try is under way (busy: the dialog's own try, started when it opened or by Try again); else 'loading'.
export function lazyListState(r, what, busy = false) {
  if (what === 'examples' ? r?.examplesLoaded : r?.missionsLoaded) return 'list';
  return !busy && r?.loadFailed?.[what] ? 'failed' : 'loading';
}

// How many of a mission's needed parts the project has (kits count their own servos/motors as fitted).
export function needStatus(need, project) {
  const have = (project?.devices || []).filter(d => d.type === need.type).length;
  return { have, n: need.n || 1, ok: have >= (need.n || 1) };
}

// examples gallery filtering: level ('all' | 'starter' | …), free text over title/blurb/tags/board
export function filterExamples(list, { level = 'all', q = '' } = {}) {
  const toks = fold(q).split(/\s+/).filter(Boolean);
  return list.filter(ex => {
    if (level !== 'all' && ex.level !== level) return false;
    if (!toks.length) return true;
    const hay = fold([ex.title, ex.blurb, ...(ex.tags || []), boardsOf(ex.project)].join(' '));
    return toks.every(t => hay.includes(t));
  });
}

// a power-budget status for its tag: 'ok' → 'OK', 'peaks too high' → 'Peaks too high'
export const statusText = s => (s === 'ok' ? 'OK' : String(s || '').replace(/^./, c => c.toUpperCase()));

export const LEVELS = [['starter', 'Starter'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced']];
export const levelName = l => LEVELS.find(x => x[0] === l)?.[1] || l || '';

// The dock under the bench. Until the user sizes it, it is tall enough for about 18 lines of code with the Output
// beside the editor (DOCK.code px: its tab row, the code toolbar, the sketch tabs and 18 lines of 18.85 px), but
// never less than 38 % and never more than 56 % of the centre column, so the bench keeps at least 44 % (at 1440 × 900
// that is 460 px of code and 384 px of bench). A size the user drags is kept as a share of the column (so it looks the
// same after the window is resized) and may go up to 60 %; "full height" is a separate, explicit mode.
export const DOCK = { min: 140, max: 0.6, start: 0.38, auto: 0.56, code: 460 };
export function clampDock(h, total) {
  const max = Math.max(DOCK.min, Math.round(total * DOCK.max));
  return Math.round(Math.min(max, Math.max(DOCK.min, +h || 0)));
}
// the default share of a column `total` px tall
export const dockDefault = total => (total > 0 ? Math.min(DOCK.auto, Math.max(DOCK.start, DOCK.code / total)) : DOCK.start);
// a stored share of the column → a usable share, or null for "the default" (unknown or broken values, and the old
// automatic 0.38 that earlier versions stored without the user choosing it)
export const dockShare = f => (Number.isFinite(f) && f > 0 && f !== 0.38 ? Math.min(DOCK.max, f) : null);
// the dock's CSS height: the user's share (never under the minimum, never over DOCK.max), or the default worked out
// by CSS for whatever the column measures (the same rule as dockDefault)
const pct = x => `${+(x * 100).toFixed(2)}%`;
export const dockCss = f => {
  const s = dockShare(f);
  return s != null
    ? `clamp(${DOCK.min}px, ${pct(s)}, ${pct(DOCK.max)})`
    : `clamp(${DOCK.min}px, max(${pct(DOCK.start)}, min(${DOCK.code}px, ${pct(DOCK.auto)})), ${pct(DOCK.auto)})`;
};

// Phones: the dock and the phone are bottom sheets with three heights, as shares of the room between the header and
// the bottom bar (ui/Sheet.jsx; robotics.css uses the same numbers). Half is the default: the bench stays in view.
export const SHEET_SNAPS = ['peek', 'half', 'full'];
export const SHEET = { peek: 0.26, peekMin: 150, half: 0.52 };
export const sheetHeights = room => [Math.max(SHEET.peekMin, room * SHEET.peek), room * SHEET.half, room].map(Math.round);
// where a sheet dragged to `h` px settles: the nearest height, or 'close' when it was pulled well below the peek
export function nearestSnap(h, room) {
  const hs = sheetHeights(room);
  if (h < hs[0] * 0.6) return 'close';
  let best = 0;
  hs.forEach((x, i) => { if (Math.abs(h - x) < Math.abs(h - hs[best])) best = i; });
  return SHEET_SNAPS[best];
}

// The header, narrowest first: which buttons keep their words, which fold into the "More" menu. Widths in px of what
// each part needs (measured at the header's fonts; the design name shrinks to HEAD.name and no further). Lower
// priority goes first: the words on Examples / Missions / Build sheet / Phone, then Save, Open and Help, then
// Examples, Missions and Build sheet, then Undo and Redo, and last the mission chip shrinks to its flag.
// → { tier, labels, bar: [labels], menu: [labels], undo, chip }
export const HEAD = {
  pad: 22, gap: 10, brand: 196, name: 140, mission: 152, flag: 44, run: 210, pill: 152, undo: 87, icon: 38, more: 38,
  words: { Examples: 102, Missions: 97, 'Build sheet': 113, Phone: 83 },
};
export const HEAD_ITEMS = ['Examples', 'Missions', 'Build sheet', 'Save', 'Open', 'Help and shortcuts'];
const HEAD_TIERS = [
  { labels: true, menu: [] },
  { labels: false, menu: [] },
  { labels: false, menu: ['Save', 'Open', 'Help and shortcuts'] },
  { labels: false, menu: HEAD_ITEMS },
  { labels: false, menu: HEAD_ITEMS, undo: false },
  { labels: false, menu: HEAD_ITEMS, undo: false, chip: false },
];
export function headerNeed(tier, { mission = false, phone = true, pill = true } = {}) {
  const t = HEAD_TIERS[tier];
  const W = HEAD, bar = HEAD_ITEMS.filter(x => !t.menu.includes(x));
  const word = x => (t.labels && W.words[x]) || W.icon;
  const folded = t.menu.length > 0 || t.undo === false;
  const tools = (t.undo === false ? 0 : W.undo) + bar.reduce((a, x) => a + word(x), 0) + (phone ? word('Phone') : 0) + (folded ? W.more : 0);
  return W.pad + W.brand + 3 * W.gap + W.name + (mission ? (t.chip === false ? W.flag : W.mission) : 0) + W.run + (pill ? W.pill : 0) + tools;
}
export function headerLayout(width, opts = {}) {
  let tier = opts.phoneSize ? HEAD_TIERS.length - 1 : 0;
  while (tier < HEAD_TIERS.length - 1 && headerNeed(tier, opts) > width) tier++;
  const t = HEAD_TIERS[tier];
  return { tier, labels: t.labels, bar: HEAD_ITEMS.filter(x => !t.menu.includes(x)), menu: t.menu, undo: t.undo !== false, chip: t.chip !== false };
}

// The picture a thumbnail shows: the one it received for this part (got = { key, url }), else the finished one in the
// cache (cached() → url | null). A picture received for another part is never shown: a list that keys its rows by
// position hands the same thumbnail a new part (the 5 mm LED of one mission's list, then the HC-05 of the next).
export const thumbShown = (got, key, cached) => (got && got.key === key && got.url) || cached() || null;

// A fresh design (one board, no wires, an untouched sketch) has nothing to lose.
export function isTrivial(project, blank = '') {
  if (!project) return true;
  const devs = project.devices || [];
  if (devs.length > 1 || (project.wires || []).length) return false;
  const squash = t => String(t || '').replace(/\/\/[^\n]*/g, '').replace(/\s+/g, '');
  return Object.values(project.code || {}).every(t => squash(t) === squash(blank) || !squash(t));
}
// Ask before replacing the bench? Only when it changed since it was last opened or saved (the controller's
// robo.dirty) and holds real work.
export const hasUnsavedWork = (project, dirty, blank = '') => !!dirty && !isTrivial(project, blank);
