// Robotics Lab — simulated Wi‑Fi: the lab router (project.network, default "LabNet"), every board's soft AP, stations
// (boards and the phone), DHCP leases, scanning, RSSI and mDNS names, plus routing (which IP is reachable from where).
//
// Real behaviour kept: joining takes 1.5–3 s; a wrong password fails after the handshake times out; an unknown SSID
// fails after the scan; soft APs hand out 192.168.4.2, .3 … and refuse a 5th client (ESP32 default max 4); the router
// keeps a DHCP lease per MAC (a board gets the same IP every time); changing the lab password drops everyone.

import { unit, hash32, macFor, parseIp, sameSubnet } from './util.js';

export const LAB_NETWORK = Object.freeze({ ssid: 'LabNet', password: 'robotics123', subnet: '192.168.1' });
const ROUTER_CHANNEL = 6;
const AP_DEFAULT_IP = '192.168.4.1';

export class WifiWorld {
  constructor(net) {
    this.net = net;
    this.stations = new Map();     // key (device id or 'phone') → station
    this.aps = new Map();          // device id → soft AP network
    this.mdns = new Map();         // 'robot' → device id
    this.dns = new Map();          // device id → { domain ('*' answers every name), ip }: a captive portal's DNSServer
    this.router = { id: 'router', kind: 'router', channel: ROUTER_CHANNEL, members: new Map(), leases: new Map(), bssid: '64:66:B3:4C:21:7A' };
    this.labSig = '';
  }
  get lab() {
    const n = { ...LAB_NETWORK, ...(this.net.sim.project?.network || {}) };
    return { ssid: String(n.ssid || LAB_NETWORK.ssid), password: String(n.password ?? ''), subnet: String(n.subnet || LAB_NETWORK.subnet).replace(/\.$/, '') };
  }
  reset() {
    for (const st of this.stations.values()) st.timer?.cancel();
    const phone = this.stations.get('phone');
    this.stations.clear(); this.aps.clear(); this.mdns.clear(); this.dns.clear();
    this.router.members.clear();
    // the phone stays on the lab router across project loads (the router is not part of the project)
    if (phone && phone.status === 'connected' && phone.net === this.router) {
      this.stations.set('phone', phone);
      this.router.members.set(phone.ip, { key: 'phone', ip: phone.ip, mac: phone.mac });
    } else if (phone) this.stations.set('phone', { ...phone, status: 'idle', net: null, ip: '', ssid: '', timer: null });
    this.labSig = '';
  }

  // ---------- networks ----------
  netName(n) { return n.kind === 'router' ? this.lab.ssid : n.ssid; }
  netPassword(n) { return n.kind === 'router' ? this.lab.password : n.password; }
  netSubnet(n) { return n.kind === 'router' ? this.lab.subnet : n.subnet; }
  visible(exceptKey = null) {
    const out = [this.router];
    for (const ap of this.aps.values()) if (!ap.hidden && ap.dev !== exceptKey && this.net.device(ap.dev)?.mcu?.state === 'running') out.push(ap);
    return out;
  }
  findNetwork(ssid, exceptKey = null) {
    const all = [this.router, ...this.aps.values()].filter(n => n.kind === 'router' || (n.dev !== exceptKey && this.net.device(n.dev)?.mcu?.state === 'running'));
    return all.find(n => this.netName(n) === ssid) || null;
  }
  // signal seen by a station: a fixed level per pair (distance on the bench) plus ±2 dBm of slow noise
  rssi(key, n) {
    if (!n) return 0;
    const pair = `${key}|${n.id}`;
    const base = n.kind === 'router' ? -49 - 15 * unit(pair) : -42 - 12 * unit(pair);
    const slot = Math.floor(this.net.now / 500000);
    const noise = (hash32(`${pair}|${slot}`) % 5) - 2;
    return Math.round(base + noise);
  }
  scanFor(key) {
    const out = [];
    for (const n of this.visible(key)) {
      out.push({
        ssid: this.netName(n), rssi: this.rssi(key, n), secure: !!this.netPassword(n), channel: n.channel,
        bssid: n.kind === 'router' ? n.bssid : macFor(n.dev, this.net.device(n.dev)?.type, 'ap'), kind: n.kind, dev: n.dev,
      });
    }
    return out.sort((a, b) => b.rssi - a.rssi);
  }

  // ---------- stations ----------
  station(key) { return this.stations.get(key) || null; }
  ensureStation(key, mac, dev = null) {
    let st = this.stations.get(key);
    if (!st) { st = { key, dev, mac, status: 'idle', ssid: '', net: null, ip: '', staticIp: null, timer: null, gen: 0, onEvent: null }; this.stations.set(key, st); }
    if (mac) st.mac = mac;
    return st;
  }
  // start joining: result arrives later through st.onEvent / the returned promise-like callback
  join(key, { ssid, password = '', mac, dev = null, staticIp = null, onDone = null }) {
    const st = this.ensureStation(key, mac, dev);
    this.leave(key, { quiet: true });
    st.status = 'connecting'; st.ssid = ssid; st.staticIp = staticIp; st.creds = { ssid, password };
    const gen = ++st.gen;
    const n = this.findNetwork(ssid, key);
    const r = unit(`join|${key}|${ssid}`);
    let delay, result;
    if (!n) { delay = 1.6 + 0.6 * r; result = { status: 'nossid' }; }
    else if ((this.netPassword(n) || '') !== (password || '')) { delay = 2.4 + 0.6 * r; result = { status: 'failed', reason: 'password' }; }
    else if (n.kind === 'softap' && n.members.size - 1 >= n.maxConn) { delay = 1.8 + 0.4 * r; result = { status: 'failed', reason: 'full' }; }
    else { delay = 1.5 + 1.0 * r; result = { status: 'connected', net: n }; }
    st.timer = this.net.after(delay * 1e6, () => {
      if (st.gen !== gen) return;
      st.timer = null;
      if (result.status === 'connected') {
        // the network may have gone away while we were joining
        const still = this.findNetwork(ssid, key);
        if (still !== n || (n.kind === 'softap' && n.members.size - 1 >= n.maxConn)) { st.status = 'nossid'; onDone?.(st, 'nossid'); st.onEvent?.('fail', 'nossid'); this.net.changed(); return; }
        this.attach(st, n);
        onDone?.(st, 'connected');
        st.onEvent?.('connected');
      } else {
        st.status = result.status; st.reason = result.reason || null;
        onDone?.(st, result.status, result.reason);
        st.onEvent?.('fail', result.status, result.reason);
      }
      this.net.changed();
    });
    this.net.changed();
    return st;
  }
  attach(st, n) {
    let ip = st.staticIp && sameSubnet(st.staticIp, `${this.netSubnet(n)}.1`) ? st.staticIp : this.lease(n, st.mac);
    if (st.staticIp && !sameSubnet(st.staticIp, `${this.netSubnet(n)}.1`)) {
      ip = st.staticIp;
      const dev = this.net.device(st.key);
      if (dev) this.net.log('warn', dev, `The fixed IP ${st.staticIp} is not in the ${this.netName(n)} network (${this.netSubnet(n)}.x): nothing on the network can reach it.`, `Use an address like ${this.netSubnet(n)}.150 in WiFi.config(), or remove WiFi.config() to get an address from DHCP.`);
    }
    st.status = 'connected'; st.net = n; st.ip = ip; st.ssid = this.netName(n);
    n.members.set(ip, { key: st.key, ip, mac: st.mac });
    if (n.kind === 'softap') st.onApJoin?.();
    if (n.kind === 'softap') this.ownerPort(n)?.apEvent?.('join', st);
  }
  lease(n, mac) {
    if (n.leases.has(mac)) {
      const ip = n.leases.get(mac);
      if (!n.members.has(ip)) return ip;
    }
    const sub = this.netSubnet(n);
    let ip;
    if (n.kind === 'router') {
      let k = hash32(`lease|${mac}`) % 100;
      for (let i = 0; i < 100; i++, k = (k + 1) % 100) { ip = `${sub}.${100 + k}`; if (!n.members.has(ip) && ![...n.leases.values()].includes(ip)) break; }
    } else {
      for (let k = 2; k < 255; k++) { ip = `${sub}.${k}`; if (!n.members.has(ip)) break; }
    }
    n.leases.set(mac, ip);
    return ip;
  }
  leave(key, { quiet = false, why = 'left' } = {}) {
    const st = this.stations.get(key);
    if (!st) return;
    st.timer?.cancel(); st.timer = null; st.gen++;
    const n = st.net;
    if (n && st.status === 'connected') {
      n.members.delete(st.ip);
      if (n.kind === 'softap') this.ownerPort(n)?.apEvent?.('leave', st);
    }
    const was = st.status;
    st.net = null; st.ip = ''; st.status = why === 'lost' ? 'lost' : 'idle';
    if (!quiet && was === 'connected') st.onEvent?.('disconnected', why);
    this.net.changed();
  }

  // ---------- soft APs ----------
  softAP(devId, { ssid, password = '', channel = 1, hidden = false, maxConn = 4, ip = AP_DEFAULT_IP }) {
    const old = this.aps.get(devId);
    if (old) this.stopAP(devId, 'restart');
    const dev = this.net.device(devId);
    const n = {
      id: `ap:${devId}`, kind: 'softap', dev: devId, ssid, password, channel: channel || 1, hidden: !!hidden, maxConn: Math.min(10, Math.max(1, maxConn || 4)),
      ip, subnet: ip.split('.').slice(0, 3).join('.'), members: new Map(), leases: new Map(), mac: macFor(devId, dev?.type, 'ap'),
    };
    n.members.set(ip, { key: devId, ip, mac: n.mac, owner: true });
    this.aps.set(devId, n);
    this.net.changed();
    return n;
  }
  apOf(devId) { return this.aps.get(devId) || null; }
  ownerPort(n) { const d = this.net.device(n.dev); return d ? this.net.port(d) : null; }
  stopAP(devId, why = 'stopped') {
    const n = this.aps.get(devId);
    if (!n) return;
    this.aps.delete(devId);
    for (const m of n.members.values()) {
      if (m.owner) continue;
      const st = this.stations.get(m.key);
      if (st?.net === n) { n.members.delete(st.ip); st.net = null; st.ip = ''; st.status = 'lost'; st.onEvent?.('disconnected', why); }
    }
    this.net.changed();
  }
  stationsOn(devId) {
    const n = this.aps.get(devId);
    return n ? [...n.members.values()].filter(m => !m.owner) : [];
  }

  // ---------- a board is reset / switched off ----------
  boardDown(devId) {
    this.stopAP(devId, 'the board restarted');
    this.leave(devId, { quiet: true });
    this.stations.delete(devId);
    for (const [name, id] of this.mdns) if (id === devId) this.mdns.delete(name);
    this.dns.delete(devId);
  }

  // ---------- routing ----------
  // the networks (and own addresses) a station can talk on
  interfaces(key) {
    const out = [];
    const st = this.stations.get(key);
    if (st?.status === 'connected' && st.net) out.push({ net: st.net, ip: st.ip });
    const ap = this.aps.get(key);
    if (ap) out.push({ net: ap, ip: ap.ip });
    return out;
  }
  // a name the DNS server of a board answers for a station on that board's hotspot (a captive portal: "*" → every
  // name); stations on the lab router ask the router, which knows no names (the internet is not simulated)
  dnsLookup(ifs, name) {
    for (const f of ifs) {
      const d = f.net.kind === 'softap' ? this.dns.get(f.net.dev) : null;
      if (d && (d.domain === '*' || d.domain === name || name.endsWith(`.${d.domain}`))) return d.ip;
    }
    return null;
  }
  // host = IP or name.local (or a name a captive portal answers) → { key, ip, net } or { error }
  route(fromKey, host) {
    const ifs = this.interfaces(fromKey);
    if (!ifs.length) return { error: 'offline' };
    let h = String(host || '').toLowerCase().replace(/\.$/, '');
    if (h.endsWith('.local')) {
      const id = this.mdns.get(h.slice(0, -6));
      if (!id) return { error: 'nomdns', host: h };
      for (const f of ifs) for (const m of f.net.members.values()) if (m.key === id) return { key: id, ip: m.ip, net: f.net, from: f };
      return { error: 'othernet', host: h, key: id };
    }
    if (!parseIp(h)) {
      const ip = this.dnsLookup(ifs, h);
      if (!ip) return { error: 'badhost', host: h };
      h = ip;
    }
    for (const f of ifs) {
      const m = f.net.members.get(h);
      if (m) return { key: m.key, ip: h, net: f.net, from: f };
      if (f.net.kind === 'router' && h === `${this.lab.subnet}.1`) return { error: 'router', host: h };
    }
    // is it somewhere else (another network)?
    for (const n of [this.router, ...this.aps.values()]) if (n.members.get(h)) return { error: 'othernet', host: h, key: n.members.get(h).key };
    return { error: 'nohost', host: h };
  }
  // everyone on the same networks as `fromKey` (UDP broadcast)
  neighbours(fromKey) {
    const out = new Map();
    for (const f of this.interfaces(fromKey)) for (const m of f.net.members.values()) if (m.key !== fromKey) out.set(m.key, { ...m, net: f.net, from: f });
    return [...out.values()];
  }
  ipOf(key, n) {
    for (const f of this.interfaces(key)) if (!n || f.net === n) return f.ip;
    return '';
  }

  // ---------- every substep ----------
  tick() {
    const lab = this.lab, sig = `${lab.ssid}\n${lab.password}\n${lab.subnet}`;
    if (sig === this.labSig) return;
    const first = !this.labSig;
    this.labSig = sig;
    if (first) return;
    // the router's settings changed: everyone on it is dropped and has to join again
    this.router.leases.clear();
    for (const st of this.stations.values()) {
      if (st.net !== this.router) continue;
      this.leave(st.key, { why: 'lost' });
    }
  }
}
