// Phone browser — the parent side of the page bridge (framework-free, tested in Node).
//
// A page served by a sketch runs in a sandboxed iframe (scripts and forms, no same-origin). Its shim (shim.js) turns
// link clicks, form submits, fetch, XMLHttpRequest, EventSource and WebSocket into postMessage requests; this bridge
// checks each one (page content is untrusted) and carries it out on the simulated network through sim.net.phone.
// Replies go back with post(). Only plain data crosses: strings, numbers and byte arrays.

import { resolveUrl } from './address.js';
import { toBytes } from './codec.js';

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];
const MAX_URL = 4096, MAX_BODY = 1 << 20, MAX_HEADERS = 40, MAX_PENDING = 48, MAX_SOCKETS = 8;
// a page whose board left the bench gets this many failed requests (its script retrying) before the phone stops it
export const GONE_TRIES = 3;
export const GONE_ERROR = 'This page’s board isn’t on the bench any more.';
// A page taller than the phone's screen asks the lab for more room: on a phone the lab shows the phone in a bottom
// sheet, which opens up fully on this window event (detail { snap: 'full' }). The page reports its height (shim 'size').
export const EXPAND_EVENT = 'robotics-phone-expand';
/** Does a page of height h (px) need more room than the screen it is shown in (vh px)? A few px of rounding are fine. */
export const pageNeedsRoom = ({ h, vh } = {}) => Number.isFinite(h) && Number.isFinite(vh) && vh > 0 && h > vh + 8;

const isId = v => Number.isInteger(v) && v > 0 && v < 2 ** 31;
const str = (v, max = MAX_URL) => (typeof v === 'string' && v.length <= max ? v : null);

export function headerOf(headers, name) {
  if (!headers) return undefined;
  const k = Object.keys(headers).find(h => h.toLowerCase() === name);
  return k === undefined ? undefined : headers[k];
}

function cleanHeaders(h) {
  const out = {};
  if (!h || typeof h !== 'object') return out;
  for (const [k, v] of Object.entries(h).slice(0, MAX_HEADERS)) {
    if (typeof k === 'string' && /^[!#$%&'*+.^_`|~\w-]{1,64}$/.test(k) && (typeof v === 'string' || typeof v === 'number')) out[k] = String(v).slice(0, 2048);
  }
  return out;
}

function cleanBody(b) {
  if (b == null) return { ok: true, body: undefined };
  if (typeof b === 'string') return b.length <= MAX_BODY ? { ok: true, body: b } : { ok: false };
  if (b instanceof ArrayBuffer || ArrayBuffer.isView(b)) {
    const bytes = toBytes(b);
    return bytes.length <= MAX_BODY ? { ok: true, body: Uint8Array.from(bytes) } : { ok: false };
  }
  return { ok: false };
}

/**
 * HTTP on the simulated network, following redirects like a browser (301/302/303 → GET, 307/308 keep the method).
 * Resolves { status, statusText, headers, body, type, url, redirected } or { error }.
 */
export async function httpFollow(phone, req, max = 5) {
  let cur = { method: req.method || 'GET', url: req.url, headers: req.headers || {}, body: req.body };
  for (let hop = 0; hop <= max; hop++) {
    let res;
    try { res = await phone.http(cur); } catch (e) { return { error: String(e?.message || e) }; }
    if (!res || res.error || !res.status) return { error: res?.error || 'The robot closed the connection without answering.' };
    const loc = headerOf(res.headers, 'location');
    if ([301, 302, 303, 307, 308].includes(res.status) && loc) {
      const next = resolveUrl(loc, cur.url);
      if (!next) return { ...res, url: cur.url, redirected: hop > 0 };
      cur = [307, 308].includes(res.status) ? { ...cur, url: next } : { method: 'GET', url: next, headers: {} };
      continue;
    }
    return { ...res, statusText: res.statusText || STATUS_TEXT[res.status] || '', url: cur.url, redirected: hop > 0 };
  }
  return { error: 'The page redirected too many times (more than 5). Check the Location headers your sketch sends.' };
}

export const STATUS_TEXT = { 200: 'OK', 201: 'Created', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other',
  304: 'Not Modified', 307: 'Temporary Redirect', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  405: 'Method Not Allowed', 500: 'Internal Server Error', 501: 'Not Implemented', 503: 'Service Unavailable' };

/**
 * createFrameBridge({ phone, url, post, navigate, log, title, alert, gone, onGone })
 *   phone      sim.net.phone
 *   url        the page's address (http://192.168.4.1/) — relative URLs resolve against it
 *   post(msg)  reply to the frame
 *   navigate({ url, method?, body?, headers? } | { reload: true } | { back: true })
 *   log({ level, text }), title(text), alert(text)  — optional
 *   size({ h, vh })  — optional: the page's height and the height it is shown in (px), when they change
 *   gone()     true when the board that served the page is no longer on the bench (removed, another design opened).
 *              A page often reconnects forever (a WebSocket retried every 2 s); after GONE_TRIES requests failed while
 *              its board was gone, the bridge stops: onGone() is called once, and every later request of the page
 *              fails at once without touching the network (an EventSource is told not to retry).
 * → { handle(msg), dispose(), stopped }
 */
export function createFrameBridge({ phone, url, post, navigate, log = () => {}, title = () => {}, alert = () => {}, size = () => {}, gone = () => false, onGone = () => {} }) {
  const sockets = new Map();       // id → ws socket | sse stream | 'pending'
  let pending = 0, disposed = false, misses = 0, stopped = false;
  const reply = msg => { if (!disposed) post(msg); };
  const warn = text => log({ level: 'warn', text });
  // a request failed: count it when the page's board is gone; anything that worked starts the count again
  const failed = () => {
    if (stopped || disposed) return;
    let away = false;
    try { away = !!gone(); } catch { away = false; }
    if (!away) { misses = 0; return; }
    if (++misses < GONE_TRIES) return;
    stopped = true;
    warn(`${GONE_ERROR} The phone stopped the page's requests.`);
    for (const id of [...sockets.keys()]) close(id);
    onGone();
  };
  const worked = () => { misses = 0; };

  async function http(m) {
    const method = typeof m.method === 'string' ? m.method.toUpperCase() : 'GET';
    const target = str(m.url) && resolveUrl(m.url, url);
    const body = cleanBody(m.body);
    if (!METHODS.includes(method) || !target || !/^http:/.test(target) || !body.ok) {
      reply({ t: 'http', id: m.id, ok: false, error: !body.ok ? 'Request body too large (over 1 MB).' : `The phone cannot request ${String(m.url).slice(0, 80)}.` });
      return;
    }
    if (pending >= MAX_PENDING) { reply({ t: 'http', id: m.id, ok: false, error: 'Too many requests at once.' }); return; }
    pending++;
    const res = await httpFollow(phone, { method, url: target, headers: cleanHeaders(m.headers), body: body.body });
    pending--;
    if (res.error) {
      if (stopped) { reply({ t: 'http', id: m.id, ok: false, error: GONE_ERROR }); return; }
      warn(`${method} ${target} failed: ${res.error}`);
      reply({ t: 'http', id: m.id, ok: false, error: res.error });
      failed();
      return;
    }
    worked();
    const headers = { ...(res.headers || {}) };
    if (res.type && !headerOf(headers, 'content-type')) headers['Content-Type'] = res.type;
    reply({ t: 'http', id: m.id, ok: true, status: res.status, statusText: res.statusText, headers, body: res.body ?? '', url: res.url, redirected: res.redirected });
  }

  async function wsOpen(m) {
    const target = str(m.url) && resolveUrl(m.url, url, 'ws');
    if (!target || !/^ws:/.test(target)) { reply({ t: 'ws-close', id: m.id, code: 1006, error: 'Bad WebSocket address.' }); return; }
    if (sockets.has(m.id) || sockets.size >= MAX_SOCKETS) { reply({ t: 'ws-close', id: m.id, code: 1006, error: 'Too many WebSockets open.' }); return; }
    sockets.set(m.id, 'pending');
    let sock;
    try { sock = await phone.ws(target); } catch (e) {
      sockets.delete(m.id);
      if (stopped) { reply({ t: 'ws-close', id: m.id, code: 1006, error: GONE_ERROR }); return; }
      warn(`WebSocket ${target} failed: ${e?.message || e}`);
      reply({ t: 'ws-close', id: m.id, code: 1006, error: String(e?.message || e) });
      failed();
      return;
    }
    if (disposed || stopped || sockets.get(m.id) !== 'pending') { sock.close(); if (stopped) reply({ t: 'ws-close', id: m.id, code: 1006, error: GONE_ERROR }); return; }      // page closed it meanwhile
    worked();
    sockets.set(m.id, sock);
    sock.onMessage(data => reply({ t: 'ws-msg', id: m.id, data: typeof data === 'string' ? data : Uint8Array.from(toBytes(data)) }));
    sock.onClose(() => { if (sockets.get(m.id) === sock) { sockets.delete(m.id); reply({ t: 'ws-close', id: m.id, code: 1000 }); } });
    reply({ t: 'ws-open', id: m.id });
  }

  // EventSource: like a browser, the page reconnects by itself after a network error (the board reset, the phone left
  // Wi‑Fi), so only the first failure of a kind is reported; an answer that is not an event stream is final.
  const sseWarned = new Set();
  async function sseOpen(m) {
    const target = str(m.url) && resolveUrl(m.url, url);
    if (!target || !/^http:/.test(target) || sockets.has(m.id)) { reply({ t: 'sse-error', id: m.id, fatal: true }); return; }
    if (sockets.size >= MAX_SOCKETS) { reply({ t: 'sse-error', id: m.id, fatal: true }); return; }
    sockets.set(m.id, 'pending');
    let src;
    try { src = await phone.sse(target, { lastEventId: str(m.lastId, 256) || '' }); } catch (e) {
      sockets.delete(m.id);
      if (stopped) { reply({ t: 'sse-error', id: m.id, fatal: true }); return; }
      const why = String(e?.message || e);
      if (!sseWarned.has(why)) { sseWarned.add(why); warn(`EventSource ${target} failed: ${why}${e?.fatal ? '' : ' The page keeps trying to reconnect.'}`); }
      failed();
      reply({ t: 'sse-error', id: m.id, fatal: !!e?.fatal || stopped });
      return;
    }
    if (disposed || stopped || sockets.get(m.id) !== 'pending') { src.close(); if (stopped) reply({ t: 'sse-error', id: m.id, fatal: true }); return; }
    worked();
    sseWarned.clear();
    sockets.set(m.id, src);
    src.onEvent(ev => reply({ t: 'sse', id: m.id, event: ev.event == null ? null : String(ev.event), data: String(ev.data ?? ''), lastId: ev.id == null ? null : String(ev.id), retry: Number.isInteger(ev.retry) ? ev.retry : null }));
    src.onClose(() => { if (sockets.get(m.id) === src) { sockets.delete(m.id); reply({ t: 'sse-error', id: m.id, fatal: false }); } });
    reply({ t: 'sse-open', id: m.id });
  }

  function close(id) {
    const s = sockets.get(id);
    sockets.delete(id);
    if (s && s !== 'pending') s.close();
  }

  // after the page's board went away: answer at once, without the network (the page shows its own "offline" state)
  function refuse(m) {
    if (!isId(m.id)) return;
    if (m.t === 'http') reply({ t: 'http', id: m.id, ok: false, error: GONE_ERROR });
    else if (m.t === 'ws-open') reply({ t: 'ws-close', id: m.id, code: 1006, error: GONE_ERROR });
    else if (m.t === 'sse-open') reply({ t: 'sse-error', id: m.id, fatal: true });
  }

  function handle(m) {
    if (disposed || !m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (stopped && ['http', 'ws-open', 'sse-open'].includes(m.t)) { refuse(m); return; }
    switch (m.t) {
      case 'nav': {
        const target = str(m.url) && resolveUrl(m.url, url);
        if (!target) { warn(`The page tried to open an address the phone does not understand: ${String(m.url).slice(0, 80)}`); return; }
        const method = m.method === 'POST' ? 'POST' : 'GET';
        const body = method === 'POST' && typeof m.body === 'string' && m.body.length <= MAX_BODY ? m.body : undefined;
        navigate({ url: target, method, body, headers: body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {} });
        return;
      }
      case 'reload': navigate({ reload: true }); return;
      case 'back': navigate({ back: true }); return;
      case 'http': if (isId(m.id)) http(m); return;
      case 'ws-open': if (isId(m.id)) wsOpen(m); return;
      case 'ws-send': {
        const s = sockets.get(m.id);
        if (!s || s === 'pending') return;
        if (typeof m.data === 'string' && m.data.length <= MAX_BODY) s.send(m.data);
        else if (m.data instanceof ArrayBuffer || ArrayBuffer.isView(m.data)) s.send(Uint8Array.from(toBytes(m.data)));
        return;
      }
      case 'ws-close': case 'sse-close': if (isId(m.id)) close(m.id); return;
      case 'sse-open': if (isId(m.id)) sseOpen(m); return;
      case 'log': if (typeof m.text === 'string') log({ level: ['error', 'warn', 'info'].includes(m.level) ? m.level : 'info', text: m.text.slice(0, 500) }); return;
      case 'title': if (typeof m.text === 'string') title(m.text.slice(0, 120)); return;
      case 'alert': if (typeof m.text === 'string') alert(m.text.slice(0, 500)); return;
      case 'size': {
        const h = Number(m.h), vh = Number(m.vh);
        if (Number.isFinite(h) && Number.isFinite(vh) && h >= 0 && vh >= 0 && h < 1e6 && vh < 1e5) size({ h: Math.round(h), vh: Math.round(vh) });
        return;
      }
      default:
    }
  }

  function dispose() {
    disposed = true;
    for (const id of [...sockets.keys()]) close(id);
  }

  return { handle, dispose, get stopped() { return stopped; } };
}
