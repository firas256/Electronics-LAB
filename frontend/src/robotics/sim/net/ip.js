// Robotics Lab — simulated IP traffic between the phone and the boards: HTTP (to request-level servers such as
// WebServer / ESPAsyncWebServer, or as raw text to a WiFiServer sketch), WebSocket, TCP byte streams and UDP datagrams.
// Delivery takes simulated time (a few ms on the LAN plus ~0.8 µs per byte). A server that does not answer within the
// timeout produces an error that says why when the library knows (e.g. server.handleClient() never called).

import { parseUrl, makeRequest, formatRequest, parseResponse, toBytes, latin1Text, contentType, Feed, onClosed } from './util.js';

const LAN_US = 3000, PER_BYTE_US = 0.8, CONNECT_US = 2500;
export const lanDelay = n => LAN_US + (n || 0) * PER_BYTE_US;

// plain-words explanation of a routing failure, from the point of view of the phone or a board
export function routeError(r, url, who = 'phone') {
  const host = r.host || url;
  switch (r.error) {
    case 'offline': return who === 'phone'
      ? 'The phone is not on Wi‑Fi. Open Settings → Wi‑Fi and join the network your board is on (LabNet, or the board\'s own hotspot).'
      : 'This board is not connected to Wi‑Fi yet: wait until WiFi.status() == WL_CONNECTED before sending.';
    case 'nomdns': return `Nobody answers to "${host}". The board must call MDNS.begin("${host.replace(/\.local$/, '')}") after it joined Wi‑Fi (and the phone must be on the same network).`;
    case 'othernet': return `${host} is on a different Wi‑Fi network. Join the same network as the board (the phone and the board must both be on LabNet, or the phone on the board's hotspot).`;
    case 'router': return `${host} is the lab router itself, not your board. Use the IP address your board printed on the Serial Monitor.`;
    case 'badhost': return host.includes('.') && !/^\d/.test(host)
      ? `"${host}" is on the internet, which is not simulated here. Only boards on the lab network can be reached (by IP address or name.local).`
      : `"${host}" is not a valid address. Type the board's IP address, for example 192.168.1.105.`;
    default: return `No device has the address ${host} on this network. Check the IP address the board printed on the Serial Monitor.`;
  }
}

// in-order delivery: a message leaves after the previous one (per sender), so a short reply never overtakes a long one
const nextSlot = (net, holder, n) => {
  const t = Math.max(net.now + lanDelay(n), (holder.lastAt || 0) + n * PER_BYTE_US + 1);
  holder.lastAt = t;
  return t;
};

class Endpoint {
  constructor(net, key) { this.net = net; this.key = key; this.buf = []; this.data = new Set(); this.closes = new Set(); this.closed = false; this.peerClosed = false; this.peer = null; this.conn = null; this.lastAt = 0; }
  // ---- stream API (phone link / board WiFiClient) ----
  available() { return this.buf.length; }
  read() { return this.buf.length ? this.buf.shift() : -1; }
  peek() { return this.buf.length ? this.buf[0] : -1; }
  write(bytes) {
    if (this.closed || this.peerClosed) return 0;
    const b = toBytes(bytes);
    if (!b.length) return 0;
    const peer = this.peer;
    this.conn?.tx?.(this, b.length);
    this.net.at(nextSlot(this.net, this, b.length), () => {
      if (peer.closed) return;
      for (const x of b) peer.buf.push(x);
      for (const fn of [...peer.data]) fn(b);
    });
    return b.length;
  }
  onData(fn) { this.data.add(fn); return () => this.data.delete(fn); }
  onClose(fn) { this.closes.add(fn); return () => this.closes.delete(fn); }
  close(why = 'closed') {
    if (this.closed) return;
    this.closed = true;
    this.conn?.ended?.(this);
    const peer = this.peer;
    this.net.at(Math.max(this.net.now + LAN_US, this.lastAt + 1), () => { if (!peer.peerClosed) { peer.peerClosed = true; for (const fn of [...peer.closes]) fn(why); } });
  }
  get connected() { return !this.closed && (!this.peerClosed || this.buf.length > 0); }
}

// a TCP connection: two endpoints, each delivering into the other after the LAN delay
export class TcpConn {
  constructor(ipw, a, b, meta = {}) {
    this.ipw = ipw; this.id = ++ipw.seq; Object.assign(this, meta);
    this.a = new Endpoint(ipw.net, a); this.b = new Endpoint(ipw.net, b);
    this.a.peer = this.b; this.b.peer = this.a; this.a.conn = this; this.b.conn = this;
    ipw.conns.add(this);
  }
  tx(end, n) { const p = this.ipw.portOf(end.key); p?.tx(200 + n * 2); }
  ended() { if (this.a.closed && this.b.closed) this.ipw.conns.delete(this); }
  reset(why) { for (const e of [this.a, this.b]) { if (!e.closed) { e.closed = true; e.peerClosed = true; for (const fn of [...e.closes]) fn(why); } } this.ipw.conns.delete(this); }
}

// a WebSocket: messages (text as JS strings, binary as Uint8Array) both ways. A server-sent event stream (EventSource)
// is the same kind of connection with kind 'sse': only the server sends, each message one event in the text format
// of the stream ("event: …\ndata: …\n\n").
export class WsConn {
  constructor(ipw, clientKey, serverKey, meta = {}) {
    this.ipw = ipw; this.net = ipw.net; this.id = ++ipw.seq; Object.assign(this, meta);
    this.open = true; this.why = null;
    const side = key => ({ msg: new Feed(), close: new Set(), key, lastAt: 0 });
    this.side = { client: side(clientKey), server: side(serverKey) };
    ipw.wsconns.add(this);
  }
  send(from, data) {
    if (!this.open) return false;
    const to = from === 'client' ? this.side.server : this.side.client;
    const payload = typeof data === 'string' ? data : toBytes(data);
    const n = payload.length;
    this.ipw.portOf(this.side[from].key)?.tx(200 + n * 2);
    this.net.at(nextSlot(this.net, this.side[from], n + 6), () => { if (this.open) to.msg.push(payload); });
    return true;
  }
  onMessage(side, fn) { return this.side[side].msg.on(fn); }
  onClose(side, fn) { return onClosed(this.side[side].close, this.open ? null : this.why, fn); }
  close(from = 'client', why = 'closed') {
    if (!this.open) return;
    this.open = false; this.why = why;
    this.ipw.wsconns.delete(this);
    const other = from === 'client' ? 'server' : 'client';
    for (const fn of [...this.side[from].close]) fn(why);
    this.side[from].close.clear();
    const tell = () => { for (const fn of [...this.side[other].close]) fn(why); this.side[other].close.clear(); };
    // The board left the bench, or another design was opened: the far side hears at once. A timer would wait for the
    // next Run (the radio clock stops with the simulation), and the phone would show a link to a board that is gone.
    if (why === 'load' || why === 'removed') tell();
    else this.net.after(LAN_US, tell);
  }
}

export class IpWorld {
  constructor(net) {
    this.net = net; this.seq = 0;
    this.servers = new Map();   // `${key}:${port}` → { http, tcp, ws: [], sse: [] }
    this.udp = new Map();       // `${key}:${port}` → Set(fn)
    this.conns = new Set(); this.wsconns = new Set(); this.pending = new Set();
  }
  // a new design (net.reset): what is still open ends with 'load', like the boards' own radios
  reset(why = 'load') {
    for (const c of [...this.conns]) c.reset(why);
    for (const w of [...this.wsconns]) w.close('server', why);
    for (const p of [...this.pending]) p.fail('The board was switched off.');
    this.servers.clear(); this.udp.clear(); this.conns.clear(); this.wsconns.clear(); this.pending.clear();
  }
  portOf(key) { const d = this.net.device(key); return d?.mcu ? this.net.port(d) : null; }
  get wifi() { return this.net.wifi; }

  // ---------- servers ----------
  // kind: 'http' (request(req, reply), explain?(req)), 'tcp' (accept(endpoint), explain?()), 'ws' (path?, accept(conn, done),
  // explain?()), 'sse' (path, accept(conn, done): an event stream served by the same web server)
  listen(key, port, kind, server) {
    const k = `${key}:${port}`;
    const slot = this.servers.get(k) || { http: null, tcp: null, ws: [], sse: [] };
    this.servers.set(k, slot);
    const many = kind === 'ws' || kind === 'sse';
    if (many) slot[kind].push(server); else slot[kind] = server;
    const close = () => {
      if (many) slot[kind] = slot[kind].filter(s => s !== server); else if (slot[kind] === server) slot[kind] = null;
      if (!slot.http && !slot.tcp && !slot.ws.length && !slot.sse.length) this.servers.delete(k);
    };
    return { close };
  }
  slot(key, port) { return this.servers.get(`${key}:${port}`) || null; }
  boardDown(devId, why) {
    for (const k of [...this.servers.keys()]) if (k.startsWith(`${devId}:`)) this.servers.delete(k);
    for (const k of [...this.udp.keys()]) if (k.startsWith(`${devId}:`)) this.udp.delete(k);
    for (const c of [...this.conns]) if (c.a.key === devId || c.b.key === devId) c.reset(why);
    for (const w of [...this.wsconns]) if (w.side.server.key === devId || w.side.client.key === devId) w.close(w.side.server.key === devId ? 'server' : 'client', why);
    for (const p of [...this.pending]) if (p.target === devId) p.fail('The board restarted before it answered (connection reset).');
  }
  noServer(target, port, what = 'server') {
    const d = this.net.device(target);
    const name = d?.label || 'board';
    if (d?.mcu && d.mcu.state !== 'running') return `The ${name} is not running a program right now, so nothing answers.`;
    return `Connection refused: nothing listens on port ${port} of the ${name}. Check that the sketch starts its ${what} (server.begin()) and uses this port.`;
  }

  // ---------- HTTP ----------
  // from: 'phone' or a board id. Resolves { status, headers, body, type, error? } — never rejects.
  // Boards use requestCb (the answer arrives in simulated time, independent of how the UI steps the simulation).
  request(fromKey, req = {}, opts = {}) { return new Promise(resolve => this.requestCb(fromKey, req, opts, resolve)); }
  requestCb(fromKey, { method = 'GET', url = '/', headers = {}, body = '' } = {}, { timeoutMs = 5000 } = {}, done) {
    const u = parseUrl(url);
    const fail = error => done({ status: 0, headers: {}, body: '', type: '', error });
    if (u.scheme === 'https') return fail('This board serves plain http:// pages. Use http://… (the simulated boards do not do HTTPS).');
    const r = this.wifi.route(fromKey, u.host);
    if (r.error) return fail(routeError(r, u.host, fromKey === 'phone' ? 'phone' : 'board'));
    const slot = this.slot(r.key, u.port);
    const req = makeRequest({ method, url: u.full, headers, body, host: u.host, from: { key: fromKey, ip: r.from.ip } });
    const answer = res => done({ ...res, dev: r.key });          // which board answered (or failed to)
    if (slot?.http) return this.httpTo(r.key, slot.http, req, timeoutMs, answer);
    if (slot?.tcp) return this.httpRaw(fromKey, r, u, req, slot.tcp, timeoutMs, answer);
    if (slot?.ws.length) return fail(`Port ${u.port} of that board only speaks WebSocket. Open ws://${u.host}${u.port === 80 ? '' : ':' + u.port}${u.path} from a page instead.`);
    return fail(this.noServer(r.key, u.port, 'web server'));
  }
  httpTo(target, server, req, timeoutMs, resolve) {
    const size = req.body.length + req.path.length + 120;
    const p = { target, done: false };
    const finish = res => {
      if (p.done) return;
      p.done = true; this.pending.delete(p); tmo.cancel();
      resolve(res);
    };
    p.fail = error => finish({ status: 0, headers: {}, body: '', type: '', error });
    const reply = res => {
      if (p.done) return;
      if (res.error) { this.net.after(lanDelay(100), () => p.fail(res.error)); return; }
      const body = res.body ?? '';
      const n = body.length;
      this.portOf(target)?.tx(300 + n * 2);
      const headers = {};
      for (const [k, v] of Object.entries(res.headers || {})) headers[k.toLowerCase()] = String(v);
      if (res.type) headers['content-type'] = res.type;
      this.net.after(lanDelay(n + 150), () => finish({ status: res.status ?? 200, headers, body, type: contentType(headers) }));
    };
    const tmo = this.net.after(timeoutMs * 1000, () => p.fail(server.explain?.(req) || 'The board did not answer within 5 seconds (the request timed out).'));
    this.pending.add(p);
    this.net.after(lanDelay(size) + CONNECT_US, () => { if (!p.done) server.request(req, reply); });
  }
  // a raw WiFiServer sketch: the request goes as HTTP text over a TCP connection; the sketch writes the answer
  httpRaw(fromKey, r, u, req, server, timeoutMs, resolve) {
    const conn = new TcpConn(this, fromKey, r.key, { remoteIp: r.from.ip, localPort: u.port });
    const me = conn.a;
    const got = [];
    const p = { target: r.key, done: false };
    const finish = res => { if (p.done) return; p.done = true; this.pending.delete(p); tmo.cancel(); if (!me.closed) me.close(); resolve(res); };
    p.fail = error => finish({ status: 0, headers: {}, body: '', type: '', error });
    const check = closed => {
      const res = parseResponse(got, closed);
      if (res && (res.complete || closed)) finish({ status: res.status || 200, headers: res.headers, body: res.body, type: contentType(res.headers) });
    };
    me.onData(b => { for (const x of b) got.push(x); check(false); });
    me.onClose(() => check(true));
    const tmo = this.net.after(timeoutMs * 1000, () => {
      const res = parseResponse(got, true);
      if (res && got.length) finish({ status: res.status || 200, headers: res.headers, body: res.body, type: contentType(res.headers) });
      else p.fail(server.explain?.() || 'The board accepted the connection but never answered within 5 seconds.');
    });
    this.pending.add(p);
    this.net.after(CONNECT_US, () => {
      if (p.done) return;
      server.accept(conn.b);
      me.write(formatRequest({ method: req.method, path: u.full, host: u.host, headers: req.headers, body: req.body }));
    });
  }

  // ---------- WebSocket ----------
  // resolves { conn } or { error }
  wsConnect(fromKey, url, { timeoutMs = 5000 } = {}) {
    const u = parseUrl(url, 'ws');
    const r = this.wifi.route(fromKey, u.host);
    if (r.error) return Promise.resolve({ error: routeError(r, u.host, fromKey === 'phone' ? 'phone' : 'board') });
    const slot = this.slot(r.key, u.port);
    const ep = slot?.ws.find(s => !s.path || s.path === u.path);
    if (!ep) {
      if (slot?.ws.length) return Promise.resolve({ error: `The board has a WebSocket on port ${u.port}, but at ${slot.ws.map(s => s.path).filter(Boolean).join(', ')} — not at ${u.path}.` });
      if (slot?.http || slot?.tcp) return Promise.resolve({ error: `The board's web server on port ${u.port} has no WebSocket at ${u.path}. Add an AsyncWebSocket ("${u.path}") with server.addHandler(&ws), or use WebSocketsServer on port 81.` });
      return Promise.resolve({ error: this.noServer(r.key, u.port, 'WebSocket server') });
    }
    const conn = new WsConn(this, fromKey, r.key, { kind: 'ws', path: u.path, remoteIp: r.from.ip, url: `ws://${u.host}${u.port === 80 ? '' : ':' + u.port}${u.path}` });
    return this.handshake(conn, r.key, ep, timeoutMs, 'WebSocket');
  }

  // ---------- server-sent events (EventSource) ----------
  // resolves { conn } (kind 'sse': events arrive on its client side as text) or { error, fatal }. fatal: the board
  // answers, but not with an event stream there (a browser gives up); otherwise a network error (a browser retries).
  // lastEventId: the id of the last event a reconnecting browser got (its Last-Event-ID header).
  sseConnect(fromKey, url, { timeoutMs = 5000, lastEventId = '' } = {}) {
    const u = parseUrl(url);
    if (u.scheme !== 'http') return Promise.resolve({ fatal: true, error: 'The boards serve plain http:// event streams (no HTTPS).' });
    const r = this.wifi.route(fromKey, u.host);
    if (r.error) return Promise.resolve({ error: routeError(r, u.host, fromKey === 'phone' ? 'phone' : 'board') });
    const slot = this.slot(r.key, u.port);
    const ep = slot?.sse.find(s => s.path === u.path);
    if (!ep) {
      if (slot?.sse.length) return Promise.resolve({ fatal: true, error: `The board sends its events at ${slot.sse.map(s => s.path).join(', ')}, not at ${u.path}. Use the same path in new EventSource('…') as in AsyncEventSource events("…").` });
      if (slot?.http || slot?.tcp) return Promise.resolve({ fatal: true, error: `The board's web server on port ${u.port} has no event stream at ${u.path}. Add AsyncEventSource events("${u.path}"); and server.addHandler(&events); before server.begin().` });
      return Promise.resolve({ error: this.noServer(r.key, u.port, 'web server') });
    }
    const conn = new WsConn(this, fromKey, r.key, { kind: 'sse', path: u.path, remoteIp: r.from.ip, lastEventId: String(lastEventId ?? ''), url: `http://${u.host}${u.port === 80 ? '' : ':' + u.port}${u.path}` });
    return this.handshake(conn, r.key, ep, timeoutMs, 'event stream');
  }

  // the server end accepts (or refuses) a WebSocket / event stream; the answer travels back over the LAN
  handshake(conn, target, ep, timeoutMs, what) {
    return new Promise(resolve => {
      const p = { target, done: false };
      const finish = res => { if (p.done) return; p.done = true; this.pending.delete(p); tmo.cancel(); resolve(res); };
      p.fail = error => { conn.open = false; conn.why = error; this.wsconns.delete(conn); finish({ error }); };
      const tmo = this.net.after(timeoutMs * 1000, () => p.fail(ep.explain?.() || `The board did not open the ${what} within 5 seconds.`));
      this.pending.add(p);
      this.net.after(CONNECT_US + lanDelay(200), () => {
        if (p.done) return;
        ep.accept(conn, (ok, error) => {
          if (ok) this.net.after(lanDelay(130), () => finish({ conn }));
          else p.fail(error || `The board refused the ${what}.`);
        });
      });
    });
  }

  // ---------- TCP ----------
  // resolves { end } (the client endpoint) or { error }; boards use tcpConnectCb
  tcpConnect(fromKey, host, port) { return new Promise(resolve => this.tcpConnectCb(fromKey, host, port, resolve)); }
  tcpConnectCb(fromKey, host, port, done) {
    const who = fromKey === 'phone' ? 'phone' : 'board';
    const r = this.wifi.route(fromKey, host);
    if (r.error) return done({ error: routeError(r, host, who) });
    const slot = this.slot(r.key, port);
    if (!slot?.tcp) {
      if (slot?.http) return done({ error: `Port ${port} of that board is a web server: ${who === 'phone' ? `open http://${host}${port === 80 ? '' : ':' + port}/ in the Browser instead of a raw TCP terminal` : 'send it an HTTP request (HTTPClient) instead of raw TCP'}.` });
      return done({ error: this.noServer(r.key, port, 'WiFiServer') });
    }
    const conn = new TcpConn(this, fromKey, r.key, { remoteIp: r.from.ip, localPort: port });
    this.net.after(CONNECT_US, () => {
      if (!this.slot(r.key, port)?.tcp) { conn.reset('refused'); done({ error: this.noServer(r.key, port, 'WiFiServer') }); return; }
      slot.tcp.accept(conn.b);
      done({ end: conn.a, conn });
    });
  }

  // ---------- UDP ----------
  udpBind(key, port, fn) {
    const k = `${key}:${port}`;
    if (!this.udp.has(k)) this.udp.set(k, new Set());
    this.udp.get(k).add(fn);
    return { close: () => { const s = this.udp.get(k); s?.delete(fn); if (s && !s.size) this.udp.delete(k); } };
  }
  // returns null when sent, or an error text when the packet cannot leave
  udpSend(fromKey, host, port, data, srcPort = 0) {
    const bytes = toBytes(data);
    const h = String(host || '').trim();
    const ifs = this.wifi.interfaces(fromKey);
    if (!ifs.length) return routeError({ error: 'offline' }, h, fromKey === 'phone' ? 'phone' : 'board');
    this.portOf(fromKey)?.tx(300 + bytes.length * 2);
    const deliver = (key, fromIp) => {
      const set = this.udp.get(`${key}:${port}`);
      if (!set) return;
      this.net.after(lanDelay(bytes.length + 28), () => { for (const fn of [...set]) fn({ fromIp, fromPort: srcPort, data: bytes.slice() }); });
    };
    if (h === '255.255.255.255' || /\.255$/.test(h)) {
      for (const m of this.wifi.neighbours(fromKey)) if (h === '255.255.255.255' || m.ip.startsWith(h.slice(0, -3))) deliver(m.key, m.from.ip);
      return null;
    }
    const r = this.wifi.route(fromKey, h);
    if (r.error) return routeError(r, h, fromKey === 'phone' ? 'phone' : 'board');
    deliver(r.key, r.from.ip);
    return null;
  }
}

export const textOf = b => (typeof b === 'string' ? b : latin1Text(b));
