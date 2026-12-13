// Phone browser — the script injected at the top of every page served by a sketch. It runs INSIDE the sandboxed
// iframe (opaque origin, no network: the page CSP blocks it) and replaces the browser's networking with messages to
// the phone (bridge.js): links, forms, fetch, XMLHttpRequest, EventSource, WebSocket, location, alert. The function
// below is never called in the app itself: buildShim() turns its source into the script text, so it must stay
// self-contained (no outer variables) and use only what any browser page has.
import { resolveUrl } from './address.js';

function pageShim(cfg, resolveUrl) {
  'use strict';
  var win = window, parent = win.parent, PAGE = cfg.url, seq = 0;
  var waits = {}, socks = {}, sources = {};
  var origPD = Event.prototype.preventDefault;
  function post(m) { try { parent.postMessage(m, '*'); } catch (e) { /* the phone went away */ } }
  function abs(u, kind) { return resolveUrl(u, PAGE, kind); }
  function go(u) { var a = abs(u); if (a) post({ t: 'nav', url: a }); }
  function bytes(x) { return x instanceof ArrayBuffer ? new Uint8Array(x) : new Uint8Array(x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength)); }
  function text(b) { return typeof b === 'string' ? b : new TextDecoder().decode(b); }

  win.addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var m = e.data;
    if (!m || typeof m !== 'object') return;
    if (m.t === 'http') { var w = waits[m.id]; if (w) { delete waits[m.id]; w(m); } }
    else if (m.t === 'ws-open') { if (socks[m.id]) socks[m.id]._open(); }
    else if (m.t === 'ws-msg') { if (socks[m.id]) socks[m.id]._msg(m.data); }
    else if (m.t === 'ws-close') { if (socks[m.id]) socks[m.id]._closed(m.code, m.reason, m.error); }
    else if (m.t === 'sse-open') { if (sources[m.id]) sources[m.id]._open(); }
    else if (m.t === 'sse') { if (sources[m.id]) sources[m.id]._event(m.event, m.data, m.lastId, m.retry); }
    else if (m.t === 'sse-error') { if (sources[m.id]) sources[m.id]._error(m.fatal); }
  });

  function request(method, url, headers, body) {
    var id = ++seq;
    return new Promise(function (resolve) {
      waits[id] = resolve;
      post({ t: 'http', id: id, method: method, url: url, headers: headers, body: body });
    });
  }

  // request bodies → string or bytes (+ content type)
  function bodyOf(b) {
    if (b == null) return Promise.resolve({ data: null, type: '' });
    if (typeof b === 'string') return Promise.resolve({ data: b, type: 'text/plain;charset=UTF-8' });
    if (typeof URLSearchParams !== 'undefined' && b instanceof URLSearchParams) return Promise.resolve({ data: b.toString(), type: 'application/x-www-form-urlencoded;charset=UTF-8' });
    if (typeof FormData !== 'undefined' && b instanceof FormData) {
      // sent url-encoded (files are not sent): the simulated servers read the fields the same way
      var p = new URLSearchParams();
      b.forEach(function (v, k) { if (typeof v === 'string') p.append(k, v); });
      return Promise.resolve({ data: p.toString(), type: 'application/x-www-form-urlencoded;charset=UTF-8' });
    }
    if (typeof Blob !== 'undefined' && b instanceof Blob) return b.arrayBuffer().then(function (ab) { return { data: new Uint8Array(ab), type: b.type }; });
    if (b instanceof ArrayBuffer || ArrayBuffer.isView(b)) return Promise.resolve({ data: bytes(b), type: '' });
    return Promise.resolve({ data: String(b), type: 'text/plain;charset=UTF-8' });
  }
  function headersOf(h) {
    var out = {};
    if (!h) return out;
    if (typeof h.forEach === 'function' && !Array.isArray(h)) h.forEach(function (v, k) { out[k] = String(v); });
    else if (Array.isArray(h)) h.forEach(function (kv) { out[kv[0]] = String(kv[1]); });
    else Object.keys(h).forEach(function (k) { out[k] = String(h[k]); });
    return out;
  }
  function hasType(h) { return Object.keys(h).some(function (k) { return k.toLowerCase() === 'content-type'; }); }

  // ---- location stand-in (page code is rewritten to use __phLoc) ----
  function U() { return new URL(PAGE); }
  var loc = {
    get href() { return PAGE; }, set href(v) { go(v); },
    get protocol() { return U().protocol; }, get host() { return U().host; }, get hostname() { return U().hostname; },
    get port() { return U().port; }, get pathname() { return U().pathname; }, get search() { return U().search; },
    get origin() { return U().origin; },
    get hash() { return win.__phHash || ''; },
    set hash(v) { var id = String(v).replace(/^#/, ''); win.__phHash = id ? '#' + id : ''; var el = id && document.getElementById(id); if (el) el.scrollIntoView(); },
    assign: function (u) { go(u); }, replace: function (u) { go(u); },
    reload: function () { post({ t: 'reload' }); },
    toString: function () { return PAGE; },
  };
  Object.defineProperty(win, '__phLoc', { value: loc, configurable: true });
  try { win.history.back = function () { post({ t: 'back' }); }; win.history.go = function (n) { if (n === 0) post({ t: 'reload' }); else if (n < 0) post({ t: 'back' }); }; } catch (e) { /* read-only history */ }

  // ---- fetch ----
  win.fetch = function (input, init) {
    init = init || {};
    var isReq = typeof Request !== 'undefined' && input instanceof Request;
    var url = isReq ? input.url : String(input);
    var method = String(init.method || (isReq ? input.method : 'GET')).toUpperCase();
    var headers = headersOf(init.headers || (isReq ? input.headers : null));
    return bodyOf(init.body).then(function (b) {
      var target = abs(url);
      if (!target) throw new TypeError('Failed to fetch: "' + url + '" is not a valid address.');
      if (b.type && !hasType(headers)) headers['Content-Type'] = b.type;
      return request(method, target, headers, b.data);
    }).then(function (r) {
      if (!r.ok || r.status < 200 || r.status > 599) throw new TypeError('Failed to fetch');
      var noBody = method === 'HEAD' || r.status === 204 || r.status === 205 || r.status === 304;
      var res = new Response(noBody ? null : r.body, { status: r.status, statusText: r.statusText || '', headers: r.headers });
      try { Object.defineProperty(res, 'url', { value: r.url }); Object.defineProperty(res, 'redirected', { value: !!r.redirected }); } catch (e) { /* keep defaults */ }
      return res;
    });
  };

  // ---- XMLHttpRequest ----
  function Ev(type, target, extra) { var e = { type: type, target: target, currentTarget: target, lengthComputable: false, loaded: 0, total: 0 }; if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; }); return e; }
  function emitter(proto) {
    proto.addEventListener = function (t, fn) { if (!fn) return; (this._l[t] = this._l[t] || []).push(fn); };
    proto.removeEventListener = function (t, fn) { var a = this._l[t]; if (a) this._l[t] = a.filter(function (f) { return f !== fn; }); };
    proto._fire = function (t, extra) {
      var e = Ev(t, this, extra), self = this;
      if (typeof self['on' + t] === 'function') self['on' + t].call(self, e);
      (self._l[t] || []).slice().forEach(function (f) { if (typeof f === 'function') f.call(self, e); else if (f && f.handleEvent) f.handleEvent(e); });
    };
  }
  function XHR() {
    this._l = {}; this._h = {}; this._rh = {};
    this.readyState = 0; this.status = 0; this.statusText = ''; this.responseText = ''; this.response = '';
    this.responseType = ''; this.responseURL = ''; this.timeout = 0; this.withCredentials = false;
    this.upload = { addEventListener: function () {}, removeEventListener: function () {} };
    this.onreadystatechange = this.onload = this.onerror = this.onabort = this.ontimeout = this.onloadend = this.onloadstart = this.onprogress = null;
  }
  emitter(XHR.prototype);
  XHR.UNSENT = XHR.prototype.UNSENT = 0; XHR.OPENED = XHR.prototype.OPENED = 1; XHR.HEADERS_RECEIVED = XHR.prototype.HEADERS_RECEIVED = 2;
  XHR.LOADING = XHR.prototype.LOADING = 3; XHR.DONE = XHR.prototype.DONE = 4;
  XHR.prototype.open = function (method, url) {
    this._m = String(method || 'GET').toUpperCase(); this._u = String(url); this._h = {}; this._n = (this._n || 0) + 1;
    this.readyState = 1; this.status = 0; this.responseText = ''; this.response = '';
    this._fire('readystatechange');
  };
  XHR.prototype.setRequestHeader = function (k, v) { this._h[k] = String(v); };
  XHR.prototype.overrideMimeType = function () {};
  XHR.prototype.getResponseHeader = function (k) { var v = this._rh[String(k).toLowerCase()]; return v === undefined ? null : v; };
  XHR.prototype.getAllResponseHeaders = function () { var h = this._rh; return Object.keys(h).map(function (k) { return k + ': ' + h[k] + '\r\n'; }).join(''); };
  XHR.prototype.abort = function () { if (this.readyState === 0 || this.readyState === 4) return; this._n++; this.readyState = 4; this._fire('readystatechange'); this._fire('abort'); this._fire('loadend'); this.readyState = 0; };
  XHR.prototype._fail = function (kind) { this.readyState = 4; this.status = 0; this._fire('readystatechange'); this._fire(kind); this._fire('loadend'); };
  XHR.prototype.send = function (body) {
    var x = this, n = x._n;
    if (x.readyState !== 1) throw new DOMException('The object’s state must be OPENED.', 'InvalidStateError');
    x._fire('loadstart');
    if (x.timeout > 0) setTimeout(function () { if (x._n === n && x.readyState !== 4) { x._n++; x._fail('timeout'); } }, x.timeout);
    bodyOf(x._m === 'GET' || x._m === 'HEAD' ? null : body).then(function (b) {
      var target = abs(x._u);
      if (!target) return { ok: false };
      if (b.type && !hasType(x._h)) x._h['Content-Type'] = b.type;
      return request(x._m, target, x._h, b.data);
    }).then(function (r) {
      if (x._n !== n) return;
      if (!r.ok) { x._fail('error'); return; }
      var rh = {};
      Object.keys(r.headers || {}).forEach(function (k) { rh[k.toLowerCase()] = String(r.headers[k]); });
      x._rh = rh; x.status = r.status; x.statusText = r.statusText || ''; x.responseURL = r.url || '';
      x.readyState = 2; x._fire('readystatechange');
      x.readyState = 3; x._fire('readystatechange');
      var body = r.body == null ? '' : r.body, t = x.responseType;
      if (t === 'arraybuffer') x.response = typeof body === 'string' ? new TextEncoder().encode(body).buffer : bytes(body).buffer;
      else if (t === 'blob') x.response = new Blob([body], { type: rh['content-type'] || '' });
      else if (t === 'json') { try { x.response = JSON.parse(text(body)); } catch (e) { x.response = null; } }
      else if (t === 'document') x.response = new DOMParser().parseFromString(text(body), 'text/html');
      else { x.responseText = text(body); x.response = x.responseText; }
      x.readyState = 4; x._fire('readystatechange');
      x._fire('load'); x._fire('loadend');
    });
  };
  win.XMLHttpRequest = XHR;

  // ---- WebSocket ----
  function WS(url) {
    var target = abs(url, 'ws');
    if (!target || !/^wss?:/.test(target)) throw new DOMException('Failed to construct ‘WebSocket’: the URL ‘' + url + '’ is invalid.', 'SyntaxError');
    this._l = {}; this._id = ++seq; this.url = target; this.readyState = 0; this.protocol = ''; this.extensions = '';
    this.bufferedAmount = 0; this.binaryType = 'blob';
    this.onopen = this.onmessage = this.onclose = this.onerror = null;
    socks[this._id] = this;
    post({ t: 'ws-open', id: this._id, url: target });
  }
  emitter(WS.prototype);
  WS.CONNECTING = WS.prototype.CONNECTING = 0; WS.OPEN = WS.prototype.OPEN = 1; WS.CLOSING = WS.prototype.CLOSING = 2; WS.CLOSED = WS.prototype.CLOSED = 3;
  WS.prototype.send = function (data) {
    var id = this._id;
    if (this.readyState === 0) throw new DOMException('Still in CONNECTING state.', 'InvalidStateError');
    if (this.readyState !== 1) return;
    if (typeof data === 'string') post({ t: 'ws-send', id: id, data: data });
    else if (typeof Blob !== 'undefined' && data instanceof Blob) data.arrayBuffer().then(function (ab) { post({ t: 'ws-send', id: id, data: new Uint8Array(ab) }); });
    else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) post({ t: 'ws-send', id: id, data: bytes(data) });
    else post({ t: 'ws-send', id: id, data: String(data) });
  };
  WS.prototype.close = function () { if (this.readyState >= 2) return; this.readyState = 2; post({ t: 'ws-close', id: this._id }); this._closed(1000, ''); };
  WS.prototype._open = function () { if (this.readyState !== 0) return; this.readyState = 1; this._fire('open'); };
  WS.prototype._msg = function (d) {
    if (this.readyState !== 1) return;
    var data = typeof d === 'string' ? d : this.binaryType === 'arraybuffer' ? bytes(d).buffer : new Blob([d]);
    this._fire('message', { data: data, origin: new URL(this.url).origin, lastEventId: '' });
  };
  WS.prototype._closed = function (code, reason, error) {
    if (this.readyState === 3) return;
    var was = this.readyState;
    this.readyState = 3;
    delete socks[this._id];
    if (error || (was !== 2 && code !== 1000)) this._fire('error');
    this._fire('close', { code: code || 1006, reason: reason || '', wasClean: code === 1000 });
  };
  win.WebSocket = WS;

  // ---- EventSource (server-sent events): reconnects after a network error like a browser, sending the last id ----
  function ES(url) {
    var target = abs(url);
    if (!target) throw new DOMException('Failed to construct ‘EventSource’: the URL ‘' + url + '’ is invalid.', 'SyntaxError');
    this._l = {}; this._id = ++seq; this.url = target; this.readyState = 0; this.withCredentials = false;
    this.onopen = this.onmessage = this.onerror = null;
    this._retry = 3000; this._last = ''; this._t = 0;
    sources[this._id] = this;
    post({ t: 'sse-open', id: this._id, url: target });
  }
  emitter(ES.prototype);
  ES.CONNECTING = ES.prototype.CONNECTING = 0; ES.OPEN = ES.prototype.OPEN = 1; ES.CLOSED = ES.prototype.CLOSED = 2;
  ES.prototype.close = function () { if (this.readyState === 2) return; this.readyState = 2; clearTimeout(this._t); delete sources[this._id]; post({ t: 'sse-close', id: this._id }); };
  ES.prototype._open = function () { this.readyState = 1; this._fire('open'); };
  ES.prototype._event = function (name, data, lastId, retry) {
    if (this.readyState === 2) return;
    if (typeof retry === 'number') this._retry = retry;
    if (typeof lastId === 'string') this._last = lastId;
    if (name === null) return;
    this._fire(name || 'message', { data: data, lastEventId: this._last, origin: new URL(this.url).origin });
  };
  ES.prototype._error = function (fatal) {
    if (this.readyState === 2) return;
    var self = this;
    if (fatal) { this.readyState = 2; delete sources[this._id]; this._fire('error'); return; }
    this.readyState = 0;
    this._fire('error');
    clearTimeout(this._t);
    this._t = setTimeout(function () {
      if (self.readyState === 0) post({ t: 'sse-open', id: self._id, url: self.url, lastId: self._last });
    }, this._retry);
  };
  win.EventSource = ES;

  // ---- links and forms: the iframe never navigates by itself ----
  Event.prototype.preventDefault = function () { this.__phPrevented = true; return origPD.call(this); };
  win.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href],area[href]') : null;
    if (!a) return;
    var raw = a.getAttribute('href');
    if (/^\s*javascript:/i.test(raw)) return;                       // runs in the page (already rewritten)
    origPD.call(e);
    setTimeout(function () {
      if (e.__phPrevented || a.hasAttribute('download')) return;
      if (/^\s*#/.test(raw)) { loc.hash = raw; return; }
      go(raw);
    }, 0);
  }, true);
  function submit(form, submitter) {
    var fd;
    try { fd = new FormData(form, submitter || undefined); } catch (e) { fd = new FormData(form); if (submitter && submitter.name) fd.append(submitter.name, submitter.value); }
    var p = new URLSearchParams();
    fd.forEach(function (v, k) { if (typeof v === 'string') p.append(k, v); });
    var attr = function (n) { return (submitter && submitter.getAttribute('form' + n)) || form.getAttribute(n); };
    var method = String(attr('method') || 'get').toLowerCase();
    var action = abs(attr('action') || PAGE);
    if (!action) return;
    if (method === 'post') post({ t: 'nav', url: action, method: 'POST', body: p.toString() });
    else { var u = new URL(action); u.search = p.toString(); post({ t: 'nav', url: u.href }); }
  }
  win.addEventListener('submit', function (e) {
    var form = e.target;
    origPD.call(e);
    setTimeout(function () { if (!e.__phPrevented) submit(form, e.submitter); }, 0);
  }, true);
  HTMLFormElement.prototype.submit = function () { submit(this, null); };

  // ---- dialogs, storage, errors, title ----
  win.alert = function (m) { post({ t: 'alert', text: String(m) }); };
  win.confirm = function (m) { post({ t: 'alert', text: String(m) }); return true; };
  win.prompt = function () { return null; };
  function memStorage() {
    var d = {};
    return { getItem: function (k) { return Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null; }, setItem: function (k, v) { d[k] = String(v); },
      removeItem: function (k) { delete d[k]; }, clear: function () { d = {}; }, key: function (i) { return Object.keys(d)[i] || null; }, get length() { return Object.keys(d).length; } };
  }
  try { Object.defineProperty(win, 'localStorage', { value: memStorage(), configurable: true }); Object.defineProperty(win, 'sessionStorage', { value: memStorage(), configurable: true }); } catch (e) { /* keep the browser's */ }
  var logs = 0;
  function log(level, args) {
    if (++logs > 200) return;
    post({ t: 'log', level: level, text: Array.prototype.map.call(args, function (a) { try { return typeof a === 'string' ? a : JSON.stringify(a); } catch (e) { return String(a); } }).join(' ') });
  }
  // the page's console and uncaught errors are shown in the phone browser's page log (not the lab's console)
  ['log', 'info', 'warn', 'error', 'debug'].forEach(function (k) {
    console[k] = function () { log(k === 'warn' || k === 'error' ? k : 'info', arguments); };
  });
  win.addEventListener('error', function (e) { origPD.call(e); log('error', [e.message + (e.lineno ? ' (line ' + e.lineno + ')' : '')]); });
  win.addEventListener('unhandledrejection', function (e) { origPD.call(e); log('error', ['Unhandled promise rejection: ' + (e.reason && e.reason.message || e.reason)]); });
  document.addEventListener('DOMContentLoaded', function () { post({ t: 'title', text: document.title || '' }); });

  // ---- the page's height: a page taller than the phone's screen lets the phone make room for it ----
  var sized = '';
  function size() {
    var d = document.documentElement, b = document.body;
    var h = Math.max(d && d.scrollHeight || 0, b && b.scrollHeight || 0), vh = win.innerHeight || 0;
    if (!h || !vh || h + 'x' + vh === sized) return;
    sized = h + 'x' + vh;
    post({ t: 'size', h: h, vh: vh });
  }
  win.addEventListener('load', size);
  win.addEventListener('resize', size);
  document.addEventListener('DOMContentLoaded', function () {
    size();
    try { if (typeof ResizeObserver === 'function' && document.body) new ResizeObserver(function () { size(); }).observe(document.body); } catch (e) { /* sizes come from load and resize */ }
  });
}

/** The script text for a page at `url`. */
export function buildShim(url) {
  const cfg = JSON.stringify({ url }).replace(/</g, '\\u003c');
  return `(${pageShim})(${cfg}, ${resolveUrl});`;
}
