// Robotics Lab — the phone's radios (WIRELESS.md "Phone ↔ radio API"): Wi‑Fi settings, Bluetooth pairing and links,
// BLE GATT, HTTP / WebSocket / TCP / UDP. The phone UI (app/phone) and the headless test phone use exactly this.
// Every promise resolves in simulated time: while the simulation is paused it simply waits.
//
// Failures are plain words: phone.wifi.join() and phone.http() resolve with { error }, the connect calls reject with an
// Error whose message says what is wrong and how to fix it.

import { makeSppLink, makeGatt, makeBleUartLink, uartOf } from './bt.js';
import { toBytes, latin1Text, parseEventStream, Feed, onClosed } from './util.js';

const PHONE_MAC = '5A:3C:91:7E:20:4B';
const PAIR_US = 1200000, SPP_CONNECT_US = 800000, BLE_CONNECT_US = 600000;
const AUTO_JOIN_EVERY_US = 250000, LAST_NETWORK_GRACE_US = 5000000;
const MAX_KNOWN = 20, MAX_PAIRED = 20;

// What the phone remembers, as the lab saves it in the project: project.phone.settings = { known: { ssid: password },
// lastWifi, paired: { address: { name, pin, dev, label } } } (the phone UI writes it through robo.setPhoneConfig).
// Anything malformed is left out, so a hand-edited project never breaks the phone.
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const shortStr = (v, max) => (typeof v === 'string' && v.length <= max ? v : null);
export function savedMemory(project) {
  const s = isObj(project?.phone?.settings) ? project.phone.settings : {};
  const known = new Map(), paired = new Map();
  if (isObj(s.known)) for (const [ssid, pw] of Object.entries(s.known).slice(0, MAX_KNOWN)) if (ssid && ssid.length <= 32 && typeof pw === 'string' && pw.length <= 64) known.set(ssid, pw);
  if (isObj(s.paired)) {
    for (const [id, p] of Object.entries(s.paired).slice(0, MAX_PAIRED)) {
      if (!/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(id) || !isObj(p) || !shortStr(p.name, 64)) continue;
      paired.set(id, { name: p.name, pin: shortStr(p.pin, 16), dev: shortStr(p.dev, 64), label: shortStr(p.label, 80) || '' });
    }
  }
  const last = shortStr(s.lastWifi, 32);
  return { known, lastWifi: last && known.has(last) ? last : null, paired };
}

function wifiError(status, reason, ssid, n) {
  if (status === 'nossid') return n ? `"${ssid}" stopped answering.` : `No network called "${ssid}" is in range. If it is a board's hotspot, check that the board runs and called WiFi.softAP().`;
  if (reason === 'password') return 'Wrong password.';
  if (reason === 'full') return `"${ssid}" is full: a board's hotspot accepts only a few devices (4 by default on the ESP32).`;
  return `Could not join "${ssid}".`;
}

export function createPhone(net) {
  const phone = {
    name: 'Lab phone', mac: PHONE_MAC,
    paired: new Map(),          // Bluetooth address → { name, pin, dev, label }
    links: new Set(), gatts: new Set(),
    activeLink: null,           // the latest open Bluetooth / BLE‑UART link (what sim.phone talks over)
    history: [],                // the last web requests: { t, method, url, status, type, body (text), error, dev }
    sent: { bt: 0, ble: 0, ws: 0, tcp: 0 },   // bytes the phone sent over each kind of link (for missions)
  };
  const count = (kind, x) => { phone.sent[kind] += toBytes(x).length; };
  const linkListeners = new Set();
  phone.onLink = fn => { linkListeners.add(fn); return () => linkListeners.delete(fn); };
  const opened = link => {
    if (link.kind === 'spp') { const send = link.send; link.send = x => { count('bt', x); return send.call(link, x); }; }
    phone.links.add(link);
    if (link.kind !== 'tcp') phone.activeLink = link;
    for (const fn of [...linkListeners]) fn(link);
    net.changed();
  };
  phone._linkClosed = link => {
    phone.links.delete(link);
    if (phone.activeLink === link) phone.activeLink = [...phone.links].reverse().find(l => l.kind !== 'tcp') || null;
    net.changed();
  };
  phone._gattClosed = g => { phone.gatts.delete(g); net.changed(); };
  phone._reset = () => {
    for (const l of [...phone.links]) l.close();
    for (const g of [...phone.gatts]) g.close();
    phone.links.clear(); phone.gatts.clear(); phone.activeLink = null;
    phone.history.length = 0;
    phone.sent = { bt: 0, ble: 0, ws: 0, tcp: 0 };
    phone.restore(savedMemory(net.sim.project));
    nextAuto = 0; lastSeen = 0;
  };

  // ---------------- memory: known Wi‑Fi networks and paired Bluetooth devices ----------------
  // Like a real phone, it remembers a network once it joined it and a device once it paired with it, across designs
  // (the phone is not part of the design). A design (or the page after a reload) brings back what was saved with it:
  // restore() adds what the phone does not know yet. memory() is what the lab saves in project.phone.settings.
  const known = new Map();             // ssid → password
  let lastWifi = null;
  phone.memory = () => ({
    known: Object.fromEntries(known), lastWifi,
    paired: Object.fromEntries([...phone.paired].map(([id, p]) => [id, { name: p.name, pin: p.pin ?? null, dev: p.dev ?? null, label: p.label || '' }])),
  });
  phone.restore = saved => {
    let changed = false;
    for (const [ssid, pw] of saved?.known || []) if (!known.has(ssid) && known.size < MAX_KNOWN) { known.set(ssid, pw); changed = true; }
    if (!lastWifi && saved?.lastWifi && known.has(saved.lastWifi)) { lastWifi = saved.lastWifi; changed = true; }
    for (const [id, p] of saved?.paired || []) if (!phone.paired.has(id) && phone.paired.size < MAX_PAIRED) { phone.paired.set(id, { ...p }); changed = true; }
    if (changed) net.changed();
    return changed;
  };


  // ---------------- Wi‑Fi ----------------
  // Auto-join, like a phone coming back into range: while the simulation runs and the phone is on no network, it joins
  // the last network it was on as soon as that network is in range. Another known network (the strongest) is joined
  // only when the last one has been away for 5 s, so a board's hotspot that restarts, or is still starting up, gets
  // the phone back. Leaving a network by hand stops this until the next join by hand; a network that refused the
  // phone (wrong password, full) is not tried again until it is joined by hand.
  let nextAuto = 0, lastSeen = 0, userLeft = false;
  const refused = new Set();
  const join = (ssid, password, auto) => new Promise(resolve => {
    net.wifi.join('phone', {
      ssid, password, mac: PHONE_MAC,
      onDone(st, status, reason) {
        if (status === 'connected') {
          // (on a board's hotspot the board's own log says so)
          if (st.net.kind !== 'softap') net.log('info', null, `The phone joined "${st.ssid}"${auto ? ' again' : ''} (IP ${st.ip}).`);
          if (known.has(ssid)) known.delete(ssid);
          known.set(ssid, password);
          while (known.size > MAX_KNOWN) known.delete(known.keys().next().value);
          lastWifi = ssid;
          if (!auto) { userLeft = false; refused.delete(ssid); }
          net.emit('phone-wifi', { ssid, ip: st.ip, auto });
          net.changed();
          resolve({ ok: true, ip: st.ip });
        } else {
          if (status !== 'nossid') refused.add(ssid);
          resolve({ ok: false, error: wifiError(status, reason, ssid) });
        }
      },
    });
  });
  phone._tick = t => {
    if (t < nextAuto) return;
    nextAuto = t + AUTO_JOIN_EVERY_US;
    if (userLeft || !known.size) return;
    const st = net.wifi.station('phone');
    if (st && (st.status === 'connected' || st.status === 'connecting')) { if (st.ssid === lastWifi) lastSeen = t; return; }
    const near = phone.wifi.scan().filter(n => known.has(n.ssid) && !refused.has(n.ssid));
    const last = near.find(n => n.ssid === lastWifi);
    const pick = last || (!lastWifi || refused.has(lastWifi) || t - lastSeen >= LAST_NETWORK_GRACE_US ? near[0] : null);
    if (pick) join(pick.ssid, known.get(pick.ssid), true);
  };
  phone.wifi = {
    scan: () => net.wifi.scanFor('phone').map(({ ssid, rssi, secure, kind, dev, channel }) => ({ ssid, rssi, secure, kind, dev, channel })),
    join: (ssid, password = '') => join(String(ssid ?? ''), String(password ?? ''), false),
    /** Leave by hand: the phone stays off Wi‑Fi (no auto-join) until it joins a network by hand again. */
    leave() { userLeft = true; net.wifi.leave('phone'); },
    /** Forget a network: its password, and the auto-join to it; leaves it if the phone is on it. */
    forget(ssid) {
      known.delete(ssid);
      refused.delete(ssid);
      if (lastWifi === ssid) lastWifi = null;
      const st = net.wifi.station('phone');
      if (st && st.ssid === ssid && (st.status === 'connected' || st.status === 'connecting')) phone.wifi.leave();
      net.changed();
    },
    /** The networks the phone knows (ssid → password) and the one it was on last. */
    get known() { return Object.fromEntries(known); },
    get lastWifi() { return lastWifi; },
    get status() {
      const st = net.wifi.station('phone');
      const connected = st?.status === 'connected', connecting = st?.status === 'connecting';
      return {
        ssid: connected ? st.ssid : '', ip: connected ? st.ip : '', connected, connecting, joining: connecting ? st.ssid : '',
        network: connected ? st.net.kind : null, dev: connected && st.net.kind === 'softap' ? st.net.dev : null,
        rssi: connected ? net.wifi.rssi('phone', st.net) : null,
      };
    },
  };

  // ---------------- Bluetooth ----------------
  phone.bt = {
    scan: () => net.bt.scan(phone),
    pair(id, pin) {
      const d = net.bt.get(id);
      if (!d) return Promise.resolve({ ok: false, error: 'That device is not in range: is it switched on?' });
      if (d.kind === 'ble') return new Promise(r => net.after(300000, () => r({ ok: true, note: 'BLE devices like this one need no pairing: just connect.' })));
      if (d.link && d.link.phone !== phone) return Promise.resolve({ ok: false, error: `${d.name} is busy (already connected).` });
      return new Promise(resolve => net.after(PAIR_US, () => {
        if (d.closed) { resolve({ ok: false, error: `${d.name} went away while pairing.` }); return; }
        if (d.pin && String(pin ?? '').trim() !== d.pin) {
          const owner = net.device(d.dev);
          const hint = owner && ['hc05', 'hc06'].includes(owner.type) ? ` These modules usually use 1234 (some use 0000).` : '';
          resolve({ ok: false, error: `Wrong PIN for ${d.name}.${hint}` });
          return;
        }
        const owner = net.device(d.dev);
        phone.paired.set(d.id, { name: d.name, pin: d.pin, dev: d.dev, label: owner?.label || '' });
        net.log('info', owner, `The phone paired with ${d.name}.`);
        net.changed();
        resolve({ ok: true });
      }));
    },
    unpair(id) {
      const key = String(id || '').toUpperCase();
      phone.paired.delete(key);
      for (const l of [...phone.links]) if (l.id === key) l.close();
      net.changed();
    },
    connect(id, { auto = false } = {}) {
      const d = net.bt.get(id);
      if (!d) return Promise.reject(new Error('That device is not in range: is it switched on and running?'));
      if (d.kind === 'ble') {
        const uart = uartOf(d);
        if (!uart) return Promise.reject(new Error(`${d.name || 'This device'} has no serial (UART) service. Open it in BLE Explorer to use its characteristics.`));
        return phone.ble.connect(id).then(gatt => {
          const u = uartOf(d);
          if (!u) { gatt.close(); throw new Error(`${d.name || 'This device'} has no serial (UART) service.`); }
          const link = makeBleUartLink(net, phone, d, gatt, u);
          opened(link);
          return link;
        });
      }
      if (d.link?.phone === phone) return Promise.resolve(d.link);
      if (d.link) return Promise.reject(new Error(`${d.name} is already connected to another device.`));
      if (d.pin && !phone.paired.has(d.id) && !auto) return Promise.reject(new Error(`Pair with ${d.name} first: it asks for a PIN.`));
      return new Promise((resolve, reject) => net.after(SPP_CONNECT_US, () => {
        if (d.closed || !net.bt.get(d.id)) { reject(new Error(`${d.name} went away.`)); return; }
        if (d.link) { if (d.link.phone === phone) resolve(d.link); else reject(new Error(`${d.name} is busy.`)); return; }
        if (!phone.paired.has(d.id)) phone.paired.set(d.id, { name: d.name, pin: d.pin, dev: d.dev, label: net.device(d.dev)?.label || '' });
        const link = makeSppLink(net, phone, d);
        d.link = link;
        net.log('info', net.device(d.dev), `The phone connected to ${d.name} over Bluetooth.`);
        d.cb.onConnect?.();
        opened(link);
        resolve(link);
      }));
    },
  };

  // ---------------- BLE ----------------
  phone.ble = {
    connect(id) {
      const d = net.bt.get(id);
      if (!d) return Promise.reject(new Error('That device is not in range: is it switched on and running?'));
      if (d.kind !== 'ble') return Promise.reject(new Error(`${d.name} is a Bluetooth Classic device: connect to it in the Terminal (Bluetooth), not in BLE Explorer.`));
      const mine = [...phone.gatts].find(g => g.id === d.id && g.connected);
      if (mine) return Promise.resolve(mine);
      if (!d.advertising) return Promise.reject(new Error(`${d.name || 'The device'} is not advertising, so the phone cannot connect. ${d.conns.size ? 'It is already connected to something else.' : 'The sketch must call startAdvertising().'}`));
      if (d.conns.size >= d.maxConns) return Promise.reject(new Error(`${d.name} accepts no more connections.`));
      return new Promise((resolve, reject) => net.after(BLE_CONNECT_US, () => {
        if (d.closed || !d.advertising) { reject(new Error(`${d.name || 'The device'} stopped advertising before the phone could connect.`)); return; }
        const gatt = makeGatt(net, phone, d);
        for (const sv of gatt.services) for (const ch of sv.characteristics) { const w = ch.write; ch.write = (x, resp) => { count('ble', x); return w(x, resp); }; }
        d.conns.add(gatt.conn);
        if (d.stopAdvOnConnect || d.conns.size >= d.maxConns) d.advertising = false;
        phone.gatts.add(gatt);
        net.log('info', net.device(d.dev), `The phone connected to ${d.name || 'the BLE device'} (BLE).`);
        d.cb.onConnect?.(gatt.conn);
        net.changed();
        resolve(gatt);
      }));
    },
  };

  // ---------------- IP ----------------
  phone.http = req => {
    const r = typeof req === 'string' ? { url: req } : req;
    return net.ip.request('phone', r).then(res => {
      const body = typeof res.body === 'string' ? res.body : res.body ? latin1Text(res.body) : '';
      phone.history.push({ t: net.now, method: (r.method || 'GET').toUpperCase(), url: r.url, status: res.status, type: res.type || '', body: body.slice(0, 20000), error: res.error || '', dev: res.dev || null });
      if (phone.history.length > 30) phone.history.shift();
      return res;
    });
  };
  phone.ws = url => net.ip.wsConnect('phone', url).then(res => {
    if (res.error) throw new Error(res.error);
    const c = res.conn, dev = c.side.server.key;
    return {
      url: c.url, dev, label: net.device(dev)?.label || '',
      get open() { return c.open; },
      send: x => { count('ws', x); return c.send('client', x); },
      onMessage: fn => c.onMessage('client', fn),
      onClose: fn => c.onClose('client', fn),
      close: () => c.close('client', 'closed by the phone'),
    };
  });
  // server-sent events (EventSource): { url, open, onEvent(fn({ event, data, id, retry })), onClose(fn), close() }.
  // Rejects with an Error whose `fatal` says the board answered but has no event stream there (a browser gives up
  // then; after a network error it tries again). A reconnecting page passes { lastEventId }.
  phone.sse = (url, { lastEventId = '' } = {}) => net.ip.sseConnect('phone', url, { lastEventId }).then(res => {
    if (res.error) throw Object.assign(new Error(res.error), { fatal: !!res.fatal });
    const c = res.conn;
    return {
      url: c.url,
      get open() { return c.open; },
      onEvent: fn => c.onMessage('client', text => {
        const evs = parseEventStream(text);
        for (const ev of evs) fn({ ...ev, retry: evs.retry });
        if (!evs.length && evs.retry !== null) fn({ event: null, data: null, id: null, retry: evs.retry });
      }),
      onClose: fn => c.onClose('client', fn),
      close: () => c.close('client', 'closed by the phone'),
    };
  });
  // a TCP link: what the board sends is handed to the listeners (held until the first one subscribes), never kept in
  // the endpoint's read buffer — the phone does not read byte by byte
  phone.tcp = (host, port) => net.ip.tcpConnect('phone', host, +port).then(res => {
    if (res.error) throw new Error(res.error);
    const e = res.end, feed = new Feed(), dev = res.conn.b.key;
    const drain = () => { if (e.buf.length) feed.push(Uint8Array.from(e.buf.splice(0))); };
    drain();
    e.onData(drain);
    let closedWhy = null;
    const closes = new Set();
    const link = {
      id: `tcp:${host}:${port}:${res.conn.id}`, kind: 'tcp', name: `${host}:${port}`, dev, label: net.device(dev)?.label || '',
      get connected() { return e.connected; },
      send: x => { count('tcp', x); return e.write(x) > 0; },
      onData: fn => feed.on(fn),
      onClose: fn => onClosed(closes, closedWhy, fn),
      close: () => { e.close('closed by the phone'); ended('closed by the phone'); },
    };
    const ended = why => {
      if (closedWhy !== null) return;
      closedWhy = why;
      phone._linkClosed(link);
      for (const fn of [...closes]) fn(why);
      closes.clear();
    };
    if (e.peerClosed || e.closed) ended('closed');
    e.onClose(ended);
    opened(link);
    return link;
  });
  let udpPort = 50123;
  phone.udp = {
    send(host, port, data) {
      const err = net.ip.udpSend('phone', host, +port, toBytes(data), udpPort);
      return err ? { ok: false, error: err } : { ok: true };
    },
    listen(port, fn) { return net.ip.udpBind('phone', +port, pkt => fn(pkt.data, pkt)).close; },
  };
  return phone;
}

// ---------------- sim.phone (phase 1): a text terminal over the phone's active link ----------------
// Text the robot sends on the active link is collected in `text`/`lines`; write() sends on it. With no link open yet,
// written text waits (device models of phase 1 may read it with available()/read()) and the phone connects to the
// first Bluetooth serial device it finds, as if it had been paired before — then the waiting text is sent.
const MAX_TEXT = 100000, MAX_LINES = 2000;
export function createLegacyPhone(net) {
  let text = '', lines = [''], legacyConnected = false, connecting = false, nextTry = 0;
  const inbox = [];
  const append = s => {
    if (!s) return;
    text += s;
    if (text.length > MAX_TEXT) text = text.slice(-MAX_TEXT * 0.8);
    const parts = s.replace(/\r/g, '').split('\n');
    lines[lines.length - 1] += parts[0];
    for (let i = 1; i < parts.length; i++) lines.push(parts[i]);
    if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  };
  const active = () => net.phone.activeLink;
  const flush = () => {
    const l = active();
    if (l && inbox.length) { l.send(Uint8Array.from(inbox)); inbox.length = 0; }
  };
  net.phone.onLink(link => {
    if (link.kind === 'tcp') return;
    link.tapData(b => {
      if (net.phone.activeLink !== link) return;
      append(latin1Text(b));
      net.sim.emit('phone', L);
    });
    flush();
  });
  const tryAuto = () => {
    if (connecting || active() || !inbox.length) return;
    const cand = [...net.bt.devs.values()].find(d => !d.closed && ((d.kind === 'classic' && d.discoverable && !d.link) || (d.kind === 'ble' && d.advertising && uartOf(d))));
    if (!cand) return;
    connecting = true;
    net.phone.bt.connect(cand.id, { auto: true }).then(() => { connecting = false; flush(); }, () => { connecting = false; });
  };
  const L = {
    get text() { return text; },
    get lines() { return lines; },
    get connected() { return !!active() || legacyConnected; },
    set connected(v) { legacyConnected = !!v; },
    write(str) {
      const b = toBytes(String(str ?? ''));
      const l = active();
      if (l) { l.send(b); return true; }
      for (const x of b) inbox.push(x);
      tryAuto();
      return L.connected;
    },
    clear() { text = ''; lines = ['']; },
    recv(x) { append(typeof x === 'number' ? String.fromCharCode(x & 0xff) : String(x)); net.sim.emit('phone', L); },
    available: () => inbox.length,
    read: () => (inbox.length ? inbox.shift() : -1),
    tick(t) { if (inbox.length && !connecting && !active() && t >= nextTry) { nextTry = t + 250000; tryAuto(); } },
    _reset() { inbox.length = 0; connecting = false; legacyConnected = false; text = ''; lines = ['']; },
  };
  return L;
}
