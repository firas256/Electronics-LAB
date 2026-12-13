// Robotics Lab — small helpers for the simulated radio world (sim/net): deterministic MAC addresses, bytes and text,
// URLs, HTTP messages, BLE UUIDs. Pure JS (runs in Node tests).

// ---------- hashing / determinism ----------
export function hash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return h >>> 0;
}
// a number in [0, 1) that depends only on the text (stable across runs and reloads)
export const unit = str => hash32(str) / 4294967296;

// ---------- MAC addresses ----------
// Real vendor prefixes (OUI) of the chips, so addresses look like the ones a real board prints.
const OUI = {
  esp32: [0x24, 0x6f, 0x28], esp32c3: [0x34, 0x85, 0x18], esp8266: [0x5c, 0xcf, 0x7f], picow: [0x28, 0xcd, 0xc1],
  hc05: [0x98, 0xd3, 0x31], hc06: [0x98, 0xd3, 0x31], hm10: [0xd4, 0x36, 0x39],
};
// base MAC of a device: ESP chips derive their interfaces from it (Wi‑Fi station = base, soft AP = base + 1,
// Bluetooth = base + 2), like the eFuse MAC on the real chips
export function baseMac(devId, type) {
  const h = hash32(`mac:${type}:${devId}`);
  const oui = OUI[type] || [0x02, 0x00, 0x00];
  return [...oui, (h >>> 16) & 0xff, (h >>> 8) & 0xff, h & 0xfc];
}
export function macBytes(devId, type, iface = 'sta') {
  const m = baseMac(devId, type);
  const add = iface === 'ap' ? 1 : iface === 'bt' ? 2 : 0;
  m[5] = (m[5] + add) & 0xff;
  return m;
}
export const macStr = bytes => Array.from(bytes, b => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(':');
export const macFor = (devId, type, iface = 'sta') => macStr(macBytes(devId, type, iface));
export function parseMac(x) {
  if (x == null) return null;
  if (typeof x === 'string') {
    const p = x.trim().split(/[:-]/).map(s => parseInt(s, 16));
    return p.length === 6 && p.every(n => n >= 0 && n <= 255) ? p : null;
  }
  const out = [];
  for (let i = 0; i < 6; i++) out.push(Number(x[i] ?? (typeof x.get === 'function' ? x.get(i) : 0)) & 0xff);
  return out;
}
export const BROADCAST_MAC = 'FF:FF:FF:FF:FF:FF';

// ---------- bytes and text ----------
const enc = new TextEncoder(), dec = new TextDecoder();
// what a phone sends: text as UTF‑8, bytes as they are
export function toBytes(x) {
  if (x == null) return new Uint8Array(0);
  if (typeof x === 'string') return enc.encode(x);
  if (x instanceof Uint8Array) return x.slice();
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength));
  if (Array.isArray(x)) return Uint8Array.from(x, b => Number(b) & 0xff);
  if (typeof x === 'number') return Uint8Array.of(x & 0xff);
  return enc.encode(String(x));
}
export const bytesText = b => dec.decode(b instanceof Uint8Array ? b : Uint8Array.from(b || []));
// bytes from a sketch (Latin‑1 strings: one char = one byte)
export const latin1 = s => Uint8Array.from(String(s ?? ''), c => c.charCodeAt(0) & 0xff);
export const latin1Text = b => { let s = ''; for (const x of b || []) s += String.fromCharCode(x & 0xff); return s; };

// ---------- IPv4 ----------
export const ipStr = a => (Array.isArray(a) ? a.join('.') : String(a || ''));
export function parseIp(s) {
  const p = String(s ?? '').trim().split('.');
  if (p.length !== 4) return null;
  const n = p.map(x => (/^\d{1,3}$/.test(x) ? +x : NaN));
  return n.every(v => v >= 0 && v <= 255) ? n : null;
}
export const sameSubnet = (a, b) => { const x = parseIp(a), y = parseIp(b); return !!x && !!y && x[0] === y[0] && x[1] === y[1] && x[2] === y[2]; };

// ---------- URLs ----------
// "http://192.168.1.50:8080/led?on=1", "robot.local/x", "ws://192.168.4.1:81/" → { scheme, host, port, path, query }
export function parseUrl(url, scheme = 'http') {
  let s = String(url ?? '').trim();
  const m = /^([a-z]+):\/\//i.exec(s);
  if (m) { scheme = m[1].toLowerCase(); s = s.slice(m[0].length); }
  const cut = s.search(/[/?#]/);
  const hostPort = cut < 0 ? s : s.slice(0, cut);
  let rest = cut < 0 ? '/' : s.slice(cut);
  if (!rest.startsWith('/')) rest = '/' + rest;
  rest = rest.split('#')[0];
  const [host, portStr] = hostPort.split(':');
  const defPort = { http: 80, ws: 80, https: 443, wss: 443 }[scheme] ?? 80;
  const q = rest.indexOf('?');
  return {
    scheme, host: (host || '').toLowerCase(), port: portStr ? +portStr : defPort,
    path: q < 0 ? rest : rest.slice(0, q), query: q < 0 ? '' : rest.slice(q + 1), full: rest,
  };
}
const decode = s => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };
// "a=1&b=x%20y" → [{ name: 'a', value: '1' }, { name: 'b', value: 'x y' }] (order kept, like the WebServer args)
export function parseQuery(q) {
  if (!q) return [];
  return String(q).split('&').filter(Boolean).map(kv => {
    const i = kv.indexOf('=');
    return i < 0 ? { name: decode(kv), value: '' } : { name: decode(kv.slice(0, i)), value: decode(kv.slice(i + 1)) };
  });
}

// ---------- HTTP messages (for raw WiFiServer sketches and HTTPClient) ----------
export const STATUS_TEXT = {
  200: 'OK', 201: 'Created', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified',
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 500: 'Internal Server Error', 503: 'Service Unavailable',
};
export function formatRequest({ method = 'GET', path = '/', host = '', headers = {}, body = '' }) {
  const b = typeof body === 'string' ? body : latin1Text(body);
  const lines = [`${method} ${path} HTTP/1.1`, `Host: ${host}`, 'User-Agent: Mozilla/5.0 (Linux; LabPhone) Mobile', 'Accept: text/html,*/*', 'Connection: close'];
  for (const [k, v] of Object.entries(headers)) if (!/^(host|connection|user-agent|accept)$/i.test(k)) lines.push(`${k}: ${v}`);
  if (b.length) lines.push(`Content-Length: ${b.length}`);
  return lines.join('\r\n') + '\r\n\r\n' + b;
}
// a request as a server library sees it
export function makeRequest({ method = 'GET', url = '/', headers = {}, body = '', from = null, host = '' }) {
  const u = parseUrl(url.startsWith('/') ? `http://${host || 'x'}${url}` : url);
  const text = typeof body === 'string' ? body : latin1Text(body);
  const type = Object.entries(headers).find(([k]) => /^content-type$/i.test(k))?.[1] || '';
  const queryArgs = parseQuery(u.query);
  const formArgs = /x-www-form-urlencoded/i.test(type) || (method === 'POST' && text && !type && /=/.test(text) && !/[{<]/.test(text.trim()[0] || '')) ? parseQuery(text) : [];
  return { method: method.toUpperCase(), path: u.path, query: u.query, queryArgs, formArgs, headers: { ...headers }, body: text, from, host };
}
// response bytes from a raw HTTP server → { status, headers, body }. Returns null until the header is complete.
export function parseResponse(bytes, closed) {
  const text = latin1Text(bytes);
  const end = text.indexOf('\r\n\r\n'), end2 = text.indexOf('\n\n');
  const hEnd = end >= 0 ? end : end2;
  if (hEnd < 0) return closed && text ? { status: 0, headers: {}, body: text, raw: true, complete: true } : null;
  const head = text.slice(0, hEnd).split(/\r?\n/);
  let bodyText = text.slice(hEnd + (end >= 0 ? 4 : 2));
  const m = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(head[0] || '');
  if (!m) return closed ? { status: 0, headers: {}, body: text, raw: true, complete: true } : null;
  const headers = {};
  for (const line of head.slice(1)) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  const len = headers['content-length'] != null ? parseInt(headers['content-length'], 10) : null;
  let complete = closed;
  if (len != null && bodyText.length >= len) { bodyText = bodyText.slice(0, len); complete = true; }
  // the body is UTF‑8 on the wire: decode it like a browser would
  const body = bytesText(latin1(bodyText));
  return { status: +m[1], headers, body, complete };
}
export function contentType(headers) {
  const t = headers?.['content-type'] || headers?.['Content-Type'] || '';
  return String(t).split(';')[0].trim().toLowerCase();
}
// text of an event stream (text/event-stream) → [{ event, data, id }], as a browser's EventSource reads it: "field: value"
// lines, data lines joined with \n, a blank line ends an event, ':' starts a comment. The array's `retry` is the
// reconnection time the server asked for (ms), or null.
export function parseEventStream(text) {
  const out = [];
  out.retry = null;
  let ev = { event: '', data: [], id: null };
  for (const line of String(text ?? '').split(/\r\n|\r|\n/)) {
    if (line === '') {
      if (ev.data.length) out.push({ event: ev.event || 'message', data: ev.data.join('\n'), id: ev.id });
      ev = { event: '', data: [], id: ev.id };
      continue;
    }
    if (line.startsWith(':')) continue;
    const i = line.indexOf(':');
    const field = i < 0 ? line : line.slice(0, i);
    const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
    if (field === 'data') ev.data.push(value);
    else if (field === 'event') ev.event = value;
    else if (field === 'id' && !value.includes('\0')) ev.id = value;
    else if (field === 'retry' && /^\d+$/.test(value)) out.retry = +value;
  }
  return out;
}

// ---------- BLE UUIDs ----------
const BASE = '-0000-1000-8000-00805f9b34fb';
export function normUuid(u) {
  let s = String(u ?? '').trim().toLowerCase().replace(/^0x/, '');
  if (/^[0-9a-f]{4}$/.test(s)) return `0000${s}${BASE}`;
  if (/^[0-9a-f]{8}$/.test(s)) return `${s}${BASE}`;
  if (/^[0-9a-f]{32}$/.test(s)) s = `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
  return s;
}
// the short form people know (FFE1, 2A19) when it is a standard 16-bit UUID, else the full lower-case form
export function shortUuid(u) {
  const n = normUuid(u);
  return n.endsWith(BASE) && n.startsWith('0000') ? n.slice(4, 8).toUpperCase() : n;
}
export const NUS_SERVICE = normUuid('6e400001-b5a3-f393-e0a9-e50e24dcca9e');
export const NUS_RX = normUuid('6e400002-b5a3-f393-e0a9-e50e24dcca9e');      // phone writes here
export const NUS_TX = normUuid('6e400003-b5a3-f393-e0a9-e50e24dcca9e');      // board notifies here
export const HM10_SERVICE = normUuid('ffe0');
export const HM10_CHAR = normUuid('ffe1');
const UUID_NAMES = {
  [NUS_SERVICE]: 'Nordic UART Service', [NUS_RX]: 'UART RX (phone → board)', [NUS_TX]: 'UART TX (board → phone)',
  [HM10_SERVICE]: 'HM-10 serial service', [HM10_CHAR]: 'HM-10 serial data',
  [normUuid('1800')]: 'Generic Access', [normUuid('1801')]: 'Generic Attribute', [normUuid('180a')]: 'Device Information',
  [normUuid('180f')]: 'Battery Service', [normUuid('2a19')]: 'Battery Level', [normUuid('181a')]: 'Environmental Sensing',
  [normUuid('2a6e')]: 'Temperature', [normUuid('2a6f')]: 'Humidity', [normUuid('2a00')]: 'Device Name', [normUuid('2a29')]: 'Manufacturer Name',
  [normUuid('2902')]: 'Notifications switch (CCCD)', [normUuid('2901')]: 'Description', [normUuid('1815')]: 'Automation IO', [normUuid('2a56')]: 'Digital',
};
export const uuidName = (u, kind) => UUID_NAMES[normUuid(u)] || (kind === 'service' ? 'Custom service' : 'Custom characteristic');

// ---------- tiny event hub ----------
export function emitter() {
  const ls = new Map();
  return {
    on(name, fn) { if (!ls.has(name)) ls.set(name, new Set()); ls.get(name).add(fn); return () => ls.get(name)?.delete(fn); },
    emit(name, ...a) { const s = ls.get(name); if (s) for (const fn of [...s]) { try { fn(...a); } catch (err) { queueError(err); } } },
    clear() { ls.clear(); },
  };
}
// a listener that throws must not stop the simulation: report it asynchronously
function queueError(err) { setTimeout(() => { throw err; }, 0); }

// What a link receives (bytes, WebSocket messages, events), with its listeners. A link opens in the middle of a
// simulation step, but the callbacks of the promise that hands it out run only after the step, so what the other
// side sends at once (a greeting in its connect callback) would be lost: it is held until the first listener
// subscribes, then handed over right after the current task, in order. Taps (the phase-1 sim.phone) see everything
// as it arrives and do not count as listeners.
export class Feed {
  constructor(limit = 256) { this.fns = new Set(); this.taps = new Set(); this.held = []; this.limit = limit; this.flushing = false; }
  on(fn) {
    this.fns.add(fn);
    if (this.held.length && !this.flushing) {
      this.flushing = true;
      queueMicrotask(() => {
        const items = this.held;
        this.held = []; this.flushing = false;
        for (const x of items) for (const f of [...this.fns]) f(x);
      });
    }
    return () => this.fns.delete(fn);
  }
  tap(fn) { this.taps.add(fn); return () => this.taps.delete(fn); }
  push(x) {
    for (const fn of [...this.taps]) fn(x);
    if (this.fns.size && !this.flushing) for (const fn of [...this.fns]) fn(x);
    else if (this.held.length < this.limit) this.held.push(x);
  }
}
// a close listener that subscribes after the link already closed still hears about it (right after this task)
export function onClosed(set, closedWhy, fn) {
  if (closedWhy !== null) { queueMicrotask(() => fn(closedWhy)); return () => {}; }
  set.add(fn);
  return () => set.delete(fn);
}
