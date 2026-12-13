// Robotics Lab — the simulated radio world (WIRELESS.md "Simulated radio world"): the lab's Wi‑Fi router and every
// board's soft AP, DHCP, mDNS, HTTP / WebSocket / TCP / UDP between the phone and the boards, Bluetooth Classic SPP,
// BLE GATT and ESP‑NOW. Everything is deterministic and runs in simulated time: RoboticsSim calls net.step(t) every
// 1 ms substep, so the phone's promises resolve only while the simulation runs (paused → they wait).
//
// Who uses what:
// - RoboticsSim creates it (`sim.net = createNet(sim)`), steps it, resets it on load and tells it when a board resets.
// - Libraries reach their board's radios through `hal.net` (a RadioPort, below). Device models (HC‑05/06, HM‑10)
//   use `ctx.sim.net` directly.
// - The phone UI and the tests use `sim.net.phone` (phone.js) — the API in WIRELESS.md "Phone ↔ radio API".
// - `sim.phone` (phase 1) is `net.legacy`: a text terminal over the phone's active Bluetooth / BLE‑UART link.
//
// Readings chosen where the contract leaves room (kept stable for the phone engineer):
// - Ids: Bluetooth devices are identified by their Bluetooth address ("98:D3:31:…"); scan rows also carry `dev`
//   (device id) and `label` so the UI can name the part on the bench.
// - `sim.net.on('change', fn)` fires at most once per burst of changes (a microtask later), also while paused.
// - Extra phone fields: `phone.wifi.status.network` ('router' | 'softap'), `phone.wifi.status.dev` (soft AP owner),
//   `gatt.requestMtu(n)`, `link.connected`, `socket.url`, `net.paused` (true while the simulation is stopped).

import { WifiWorld } from './wifi.js';
import { IpWorld } from './ip.js';
import { BtWorld } from './bt.js';
import { EspNow } from './espnow.js';
import { createPhone, createLegacyPhone } from './phone.js';
import { BOARDS } from '../boards.js';
import { emitter, macFor } from './util.js';

export { macFor, macBytes, macStr, parseMac, normUuid, shortUuid, uuidName, NUS_SERVICE, NUS_RX, NUS_TX, HM10_SERVICE, HM10_CHAR } from './util.js';
export { LAB_NETWORK } from './wifi.js';
export { settle, runSim } from './testphone.js';

// ---------- scheduler (simulated µs) ----------
class Scheduler {
  constructor() { this.q = []; this.seq = 0; }
  at(t, fn) {
    const e = { t, fn, seq: this.seq++, dead: false };
    let lo = 0, hi = this.q.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; const x = this.q[mid]; if (x.t < t || (x.t === t && x.seq < e.seq)) lo = mid + 1; else hi = mid; }
    this.q.splice(lo, 0, e);
    return { cancel() { e.dead = true; } };
  }
  run(t, onError) {
    let guard = 0;
    while (this.q.length && this.q[0].t <= t) {
      const e = this.q.shift();
      if (e.dead) continue;
      try { e.fn(); } catch (err) { onError(err); }
      if (++guard > 100000) break;
    }
  }
  clear() { this.q.length = 0; }
}

export function createNet(sim) {
  const ev = emitter();
  const sched = new Scheduler();
  let changePending = false;
  const net = {
    sim,
    get now() { return sim.tUs; },
    get paused() { return !sim.running; },
    after(us, fn) { return sched.at(sim.tUs + Math.max(0, us), fn); },
    at(t, fn) { return sched.at(Math.max(t, sim.tUs), fn); },
    on: (name, fn) => ev.on(name, fn),
    emit: (name, data) => ev.emit(name, data),
    // something the phone lists changed: tell listeners once, a moment later
    changed() {
      if (changePending) return;
      changePending = true;
      queueMicrotask(() => { changePending = false; ev.emit('change'); });
    },
    // simulator events ("Phone connected to the HC-05 over Bluetooth")
    log(level, dev, msg, fix) { sim.event(level, dev || null, msg, fix ? { fix } : {}); },
    rand: () => sim.rand(),
    device: id => sim.devices.get(id) || null,
    ports: new Map(),
    port(dev) {
      let p = net.ports.get(dev.id);
      if (!p || p.dev !== dev) { p = new RadioPort(net, dev); net.ports.set(dev.id, p); }
      return p;
    },
    step(t) {
      sched.run(t, err => sim.fault(null, 'radio', err));
      net.wifi.tick(t);
      net.phone._tick(t);
      net.legacy.tick(t);
    },
    // a fresh project: everything off the air; the phone keeps its pairings and stays on LabNet, and takes back what
    // the project saved of it (project.phone.settings: known networks, paired devices)
    reset() {
      sched.clear();
      for (const p of net.ports.values()) p.down('load');
      net.ports.clear();
      net.wifi.reset(); net.ip.reset(); net.bt.reset(); net.espnow.reset();
      net.phone._reset?.();
      net.legacy._reset?.();
      net.changed();
    },
    // devices removed from the project (sim.update): take their radios off the air
    prune() {
      for (const [id, p] of net.ports) if (sim.devices.get(id) !== p.dev) { p.down('removed'); net.ports.delete(id); }
      net.bt.prune(id => sim.devices.has(id));
    },
    // inspector rows: every radio on the bench
    get boards() {
      const out = [];
      for (const dev of sim.top || []) {
        const b = BOARDS[dev.type], radio = dev.def?.radio;
        if (dev.mcu && b && radio && (radio.wifi || radio.bt || radio.ble)) {
          const p = net.ports.get(dev.id);
          const sta = net.wifi.station(dev.id), ap = net.wifi.apOf(dev.id);
          const spp = net.bt.ofDev(dev.id, 'classic')[0], ble = net.bt.ofDev(dev.id, 'ble')[0];
          out.push({
            dev: dev.id, label: dev.label, mac: macFor(dev.id, dev.type, 'sta'),
            wifi: radio.wifi ? {
              mode: p?.wifiMode || 'off', ssid: sta?.status === 'connected' ? sta.ssid : '', ip: sta?.status === 'connected' ? sta.ip : '',
              rssi: sta?.status === 'connected' ? net.wifi.rssi(dev.id, sta.net) : 0, status: sta?.status || 'off',
              ap: ap ? { ssid: ap.ssid, ip: ap.ip, clients: ap.members.size - 1 } : null,
            } : null,
            bt: radio.bt ? { name: spp?.name || '', connected: !!spp?.link } : null,
            ble: radio.ble ? { name: ble?.name || '', advertising: !!ble?.advertising, connections: ble?.conns.size || 0 } : null,
            espnow: p?.espnowOn || false,
          });
        } else if (['hc05', 'hc06', 'hm10'].includes(dev.type)) {
          const d = net.bt.ofDev(dev.id)[0];
          const classic = dev.type !== 'hm10';
          out.push({
            dev: dev.id, label: dev.label, mac: macFor(dev.id, dev.type, 'bt'), wifi: null,
            bt: classic ? { name: d?.name || '', connected: !!d?.link } : null,
            ble: classic ? null : { name: d?.name || '', advertising: !!d?.advertising, connections: d?.conns.size || 0 },
          });
        }
      }
      return out;
    },
  };
  net.wifi = new WifiWorld(net);
  net.ip = new IpWorld(net);
  net.bt = new BtWorld(net);
  net.espnow = new EspNow(net);
  net.phone = createPhone(net);
  net.legacy = createLegacyPhone(net);
  return net;
}

// ---------- one board's radios, as its libraries see them (hal.net) ----------
// Libraries hold this object; everything the board put on the air is taken off again by down() when the board
// resets or loses power, so a restarted sketch starts from a clean radio like the real chip.
export class RadioPort {
  constructor(net, dev) {
    this.net = net; this.dev = dev; this.board = BOARDS[dev.type] || null;
    const r = dev.def?.radio || {};
    this.caps = { wifi: !!r.wifi, bt: !!r.bt, ble: !!r.ble, espnow: !!r.espnow };
    this.wifiMode = 'off';           // 'off' | 'sta' | 'ap' | 'apsta'
    this.espnowOn = false;
    this.handles = new Set();        // things to close on reset (servers, sockets, BT devices)
    this.gen = 0;
  }
  get id() { return this.dev.id; }
  get type() { return this.dev.type; }
  get running() { return this.dev.mcu?.state === 'running'; }
  // the board's clock on the bench timeline (µs)
  now() { return this.net.sim.mcuNow(this.dev); }
  mac(iface = 'sta') { return macFor(this.dev.id, this.dev.type, iface); }
  // run a sketch callback between two statements of the program (async web handlers, BLE and ESP‑NOW callbacks);
  // fn may be a generator function (delay() inside it lets time pass)
  call(fn, ...args) {
    const rt = this.dev.mcu?.runtime;
    if (!rt || this.dev.mcu.state !== 'running') return false;
    if (typeof rt.callback === 'function') rt.callback(fn, ...args);
    else rt.interrupt(() => fn(...args));
    return true;
  }
  log(level, msg, fix) { this.net.log(level, this.dev, msg, fix); }
  own(h) { this.handles.add(h); return h; }
  // ---- radio power (current draw, ADC2) ----
  radio(kind, on) {
    const st = this.dev.state;
    const r = st.radio || (st.radio = { wifi: false, bt: false, ble: false, espnow: false, txUntil: 0 });
    r[kind] = !!on;
    if (this.dev.mcu) this.dev.mcu.radio = !!(r.wifi || r.espnow) && !!this.board?.wifi;
  }
  // a transmit burst (TX current peak) of `us` µs starting now
  tx(us = 1500) {
    const r = this.dev.state.radio;
    if (r) r.txUntil = Math.max(r.txUntil || 0, this.net.now + us);
  }
  setWifiMode(mode) {
    this.wifiMode = mode;
    this.radio('wifi', mode !== 'off');
  }
  // ---- everything this board has on the air goes away ----
  down(why = 'reset') {
    this.gen++;
    for (const h of [...this.handles]) { try { h.close?.(why); } catch { /* already closed */ } }
    this.handles.clear();
    this.net.wifi.boardDown(this.dev.id, why);
    this.net.ip.boardDown(this.dev.id, why);
    this.net.bt.boardDown(this.dev.id, why);
    this.net.espnow.boardDown(this.dev.id);
    this.wifiMode = 'off'; this.espnowOn = false;
    if (this.dev.state.radio) this.dev.state.radio = { wifi: false, bt: false, ble: false, espnow: false, txUntil: 0 };
    if (this.dev.mcu) this.dev.mcu.radio = false;
    this.net.changed();
  }
}
