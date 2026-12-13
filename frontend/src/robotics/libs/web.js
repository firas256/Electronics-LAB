// Web servers on the boards, answering the phone's browser through the simulated radio world (sim/net):
//   WebServer.h (ESP32/C3, Pico W) and ESP8266WebServer.h — polled: a request waits until the sketch calls
//     server.handleClient(), which runs the matching handler; no call within 5 s → the phone times out and the
//     message says that handleClient() was never called (or that loop() is blocked by a long delay()).
//   ESPAsyncWebServer.h (+ AsyncTCP.h / ESPAsyncTCP.h) — handlers run between two statements of the sketch, even
//     during delay(); AsyncWebSocket for live controls; AsyncEventSource streams server-sent events to a page's
//     EventSource (the phone's browser reconnects after a reset, sending the last event id).
//   WebSocketsServer.h (Links2004) — polled: events are delivered inside webSocket.loop().
// Text in sketches is bytes (one char per byte); pages and messages travel as UTF‑8 like on the real boards.
import { def, cstr, micros } from './util.js';
import { NetLib, ipOf, queueUser, runUser, bytesArg, text, sketchBuf, slowPoll } from './netcore.js';

const enc = new TextEncoder(), strict = new TextDecoder('utf-8', { fatal: true });
// phone text (UTF‑16) → the bytes a sketch sees, as a byte string
const toSketch = s => text(enc.encode(String(s ?? '')));
// a sketch's byte string → text for the phone (UTF‑8 decoded when it is valid UTF‑8)
function toPhone(s) {
  s = String(s ?? '');
  if (/[^\x00-\xff]/.test(s) || !/[\x80-\xff]/.test(s)) return s;
  try { return strict.decode(Uint8Array.from(s, c => c.charCodeAt(0))); } catch { return s; }
}
const contentOf = x => (x == null ? '' : typeof x === 'string' ? x : x instanceof Uint8Array || Array.isArray(x) ? text(x) : cstr(x));
const idleS = (ctx, since) => (since === null ? Infinity : ((micros(ctx) - since) >>> 0) / 1e6);

// ---------- WebServer / ESP8266WebServer ----------
const HTTP_METHOD = { HTTP_ANY: 0, HTTP_GET: 1, HTTP_HEAD: 2, HTTP_POST: 3, HTTP_PUT: 4, HTTP_PATCH: 5, HTTP_DELETE: 6, HTTP_OPTIONS: 7 };
const METHOD_CODE = { GET: 1, HEAD: 2, POST: 3, PUT: 4, PATCH: 5, DELETE: 6, OPTIONS: 7 };
const CONTENT_LENGTH_UNKNOWN = -1;

class WebServer extends NetLib {
  constructor(ctx, a = 80, b) {
    super(ctx);
    this._portNo = typeof a === 'object' && a !== null ? +b || 80 : +a || 80;
    this._routes = []; this._notFound = null; this._q = []; this._cur = null; this._resp = null; this._hdrs = [];
    this._h = null; this._poll = null; this._cors = false; this._collect = [];
  }
  begin(port) {
    if (port) this._portNo = +port;
    const p = this._port;
    if (!p) { this._noRadio(`The web server on port ${this._portNo}`); return; }
    this._h?.close();
    const gen = p.gen;
    this._h = p.own(p.net.ip.listen(p.id, this._portNo, 'http', {
      request: (req, reply) => { if (p.gen === gen) this._q.push({ req, reply, at: micros(this._ctx) }); },
      explain: req => this._explain(req),
    }));
  }
  _explain(req) {
    const idle = idleS(this._ctx, this._poll);
    if (idle === Infinity) return `The board got the request for ${req.path} but never answered: the sketch never calls server.handleClient(). Put server.handleClient(); in loop().`;
    if (idle > 3) return `The board got the request for ${req.path}, but server.handleClient() was not called for ${Math.round(idle)} s: a long delay() or a waiting loop in loop() keeps the web server from answering. Keep loop() short.`;
    return `The board did not answer the request for ${req.path} in time.`;
  }
  close() { this._h?.close(); this._h = null; }
  stop() { this.close(); }
  on(uri, a, b) {
    const handler = typeof a === 'number' ? b : a;
    this._routes.push({ uri: cstr(uri), method: typeof a === 'number' ? a : HTTP_METHOD.HTTP_ANY, fn: handler });
  }
  onNotFound(fn) { this._notFound = fn; }
  onFileUpload() {}
  enableCORS(on = true) { this._cors = !!on; }
  collectHeaders(...keys) { this._collect = keys.flat().map(cstr); }
  _route(req) {
    const code = METHOD_CODE[req.method] || 0;
    return this._routes.find(r => r.uri === req.path && (r.method === HTTP_METHOD.HTTP_ANY || r.method === code))
      || this._routes.find(r => r.uri.endsWith('*') && req.path.startsWith(r.uri.slice(0, -1)) && (r.method === HTTP_METHOD.HTTP_ANY || r.method === code));
  }
  *handleClient() {
    this._poll = micros(this._ctx);
    const job = this._q.shift();
    if (!job) return;
    const { req, reply } = job;
    slowPoll(this, job.at, 'server.handleClient()');
    this._cur = req; this._resp = null; this._hdrs = []; this._chunks = null;
    if (this._cors) this._hdrs.push(['Access-Control-Allow-Origin', '*']);
    try {
      const route = this._route(req);
      if (route) yield* runUser(route.fn);
      else if (this._notFound) yield* runUser(this._notFound);
      else this.send(404, 'text/plain', `Not found: ${req.path}`);
    } finally {
      const r = this._resp;
      if (!r) reply({ error: `The board's handler for ${req.path} returned without calling server.send(…), so the browser got an empty answer. End every handler with server.send(200, "text/html", page);` });
      else {
        const body = this._chunks ? r.body + this._chunks.join('') : r.body;
        reply({ status: r.status, headers: Object.fromEntries(this._hdrs), type: r.type, body: req.method === 'HEAD' ? '' : toPhone(body) });
      }
      this._cur = null;
    }
  }
  send(code, type = 'text/html', content = '') {
    if (!this._cur) { this._hint('server.send() only works inside a request handler (a function given to server.on()).'); return; }
    if (this._resp && !this._chunks) { this._hint('server.send() was called twice in one handler: the browser only gets the first answer.'); return; }
    this._resp = { status: +code || 200, type: cstr(type), body: contentOf(content) };
  }
  send_P(code, type, content, len) { this.send(code, type, len !== undefined ? contentOf(content).slice(0, len) : content); }
  sendHeader(name, value, first = false) { const h = [cstr(name), cstr(value)]; if (first) this._hdrs.unshift(h); else this._hdrs.push(h); }
  setContentLength(len) { if (len === CONTENT_LENGTH_UNKNOWN) this._chunks = []; }
  sendContent(s, len) { if (!this._chunks) this._chunks = []; this._chunks.push(len !== undefined ? contentOf(s).slice(0, len) : contentOf(s)); }
  sendContent_P(s, len) { this.sendContent(s, len); }
  _args() {
    const req = this._cur;
    if (!req) return [];
    const a = [...req.queryArgs, ...req.formArgs].map(x => ({ name: toSketch(x.name), value: toSketch(x.value) }));
    if (req.body && !req.formArgs.length) a.push({ name: 'plain', value: toSketch(req.body) });
    return a;
  }
  arg(x) {
    const a = this._args();
    if (typeof x === 'number') return a[x]?.value ?? '';
    const name = cstr(x);
    return a.find(v => v.name === name)?.value ?? '';
  }
  argName(i) { return this._args()[i]?.name ?? ''; }
  args() { return this._args().length; }
  hasArg(name) { const n = cstr(name); return this._args().some(v => v.name === n); }
  header(x) {
    const h = Object.entries(this._cur?.headers || {});
    if (typeof x === 'number') return h[x] ? cstr(h[x][1]) : '';
    const name = cstr(x).toLowerCase();
    return cstr(h.find(([k]) => k.toLowerCase() === name)?.[1] ?? '');
  }
  headerName(i) { return Object.keys(this._cur?.headers || {})[i] || ''; }
  headers() { return Object.keys(this._cur?.headers || {}).length; }
  hasHeader(name) { const n = cstr(name).toLowerCase(); return Object.keys(this._cur?.headers || {}).some(k => k.toLowerCase() === n); }
  hostHeader() { return this._cur?.host || ''; }
  uri() { return this._cur?.path || ''; }
  method() { return METHOD_CODE[this._cur?.method] || HTTP_METHOD.HTTP_GET; }
  authenticate(user, pass) {
    const h = this.header('Authorization');
    const want = 'Basic ' + (typeof btoa === 'function' ? btoa(`${cstr(user)}:${cstr(pass)}`) : '');
    return h === want;
  }
  requestAuthentication() { this.sendHeader('WWW-Authenticate', 'Basic realm="Login Required"'); this.send(401, 'text/plain', 'Unauthorized'); }
}
const WEB_METHODS = {
  begin: 'void', close: 'void', stop: 'void', on: 'void', onNotFound: 'void', onFileUpload: 'void', enableCORS: 'void', collectHeaders: 'void',
  handleClient: 'void', send: 'void', send_P: 'void', sendHeader: 'void', setContentLength: 'void', sendContent: 'void', sendContent_P: 'void',
  arg: 'String', argName: 'String', args: 'int', hasArg: 'bool', header: 'String', headerName: 'String', headers: 'int', hasHeader: 'bool',
  hostHeader: 'String', uri: 'String', method: 'HTTPMethod', authenticate: 'bool', requestAuthentication: 'void',
};

// ---------- ESPAsyncWebServer ----------
const ASYNC_METHOD = { HTTP_GET: 1, HTTP_POST: 2, HTTP_DELETE: 4, HTTP_PUT: 8, HTTP_PATCH: 16, HTTP_HEAD: 32, HTTP_OPTIONS: 64, HTTP_ANY: 127 };
const ASYNC_CODE = { GET: 1, POST: 2, DELETE: 4, PUT: 8, PATCH: 16, HEAD: 32, OPTIONS: 64 };

class AsyncWebParameter extends NetLib {
  constructor(ctx, name, value, post) { super(ctx); this._name = name; this._value = value; this._post = post; }
  name() { return this._name; }
  value() { return this._value; }
  size() { return this._value.length; }
  isPost() { return this._post; }
  isFile() { return false; }
}
class AsyncWebHeader extends NetLib {
  constructor(ctx, name, value) { super(ctx); this._name = name; this._value = value; }
  name() { return this._name; }
  value() { return this._value; }
  toString() { return `${this._name}: ${this._value}`; }
}
class AsyncClient extends NetLib {
  constructor(ctx, ip) { super(ctx); this._ip = ip; }
  remoteIP() { return ipOf(this._ip); }
  remotePort() { return 50000; }
}
class AsyncWebServerResponse extends NetLib {
  constructor(ctx, code = 200, type = 'text/plain', body = '') { super(ctx); this._code = +code; this._type = cstr(type); this._body = contentOf(body); this._headers = []; }
  addHeader(name, value) { this._headers.push([cstr(name), cstr(value)]); }
  setCode(code) { this._code = +code; }
  setContentType(type) { this._type = cstr(type); }
  print(s = '') { this._body += contentOf(s); return contentOf(s).length; }
  println(s = '') { return this.print(contentOf(s) + '\r\n'); }
  printf() { this._hint('response->printf() is not simulated: build the text with String and use print().', 'info'); return 0; }
}
const RESPONSE_METHODS = { addHeader: 'void', setCode: 'void', setContentType: 'void', print: 'size_t', println: 'size_t', printf: 'size_t' };

class AsyncWebServerRequest extends NetLib {
  constructor(ctx, req, reply, server) {
    super(ctx);
    this._req = req; this._reply = reply; this._server = server; this._sent = false;
    this._params = [
      ...req.queryArgs.map(x => new AsyncWebParameter(ctx, toSketch(x.name), toSketch(x.value), false)),
      ...req.formArgs.map(x => new AsyncWebParameter(ctx, toSketch(x.name), toSketch(x.value), true)),
    ];
  }
  _answer(status, type, body, headers = []) {
    if (this._sent) { this._hint('request->send() was called twice for one request: the browser only gets the first answer.'); return; }
    this._sent = true;
    this._server._open.delete(this._req);
    this._reply({ status, type, body: this._req.method === 'HEAD' ? '' : toPhone(body), headers: Object.fromEntries([...this._server._defaults, ...headers]) });
  }
  *send(a, b, c, d) {
    if (a instanceof AsyncWebServerResponse) { this._answer(a._code, a._type, a._body, a._headers); return; }
    if (a && typeof a === 'object') {
      this._hint('Serving files from SPIFFS/LittleFS is not simulated: put the page in the sketch as a raw string (R"rawliteral(…)rawliteral") and send that.');
      this._answer(404, 'text/plain', 'Not found (files are not simulated)');
      return;
    }
    let body = contentOf(c);
    if (d) body = yield* this._template(body, d);
    this._answer(+a || 200, b === undefined ? 'text/plain' : cstr(b), body);
  }
  *send_P(a, b, c, d) { yield* this.send(a, b, c, d); }
  // Template processing as ESPAsyncWebServer does it: the text between two % signs is a placeholder name (cut to 32
  // characters) given to processor(), and the whole %…% is replaced by what it returns; %% is a literal %. A lone %
  // in the page (CSS width: 100%) therefore swallows everything up to the next % — say so once.
  *_template(body, processor) {
    let out = '', i = 0;
    while (i < body.length) {
      const s = body.indexOf('%', i);
      const e = s < 0 ? -1 : body.indexOf('%', s + 1);
      if (e < 0) { out += body.slice(i); break; }
      out += body.slice(i, s);
      i = e + 1;
      if (e === s + 1) { out += '%'; continue; }
      const name = body.slice(s + 1, e);
      if (!/^[A-Za-z0-9_]+$/.test(name)) {
        const shown = name.replace(/\s+/g, ' ').trim().slice(0, 40);
        this._server._hint(`The page has a % sign that is not a placeholder: ESPAsyncWebServer takes the text between two % signs ("${shown}") as a placeholder name for processor() and replaces it, so that part of the page disappears. Write %% for a percent sign in a page sent with a processor (width: 100%%).`);
      }
      out += contentOf(yield* runUser(processor, null, [name.slice(0, 32)]));
    }
    return out;
  }
  beginResponse(code, type, content) { return new AsyncWebServerResponse(this._ctx, code, type, content); }
  beginResponse_P(code, type, content) { return new AsyncWebServerResponse(this._ctx, code, type, content); }
  beginResponseStream(type) { return new AsyncWebServerResponse(this._ctx, 200, type, ''); }
  redirect(url) { this._answer(302, 'text/plain', '', [['Location', cstr(url)]]); }
  hasParam(name, post = false) { const n = cstr(name); return this._params.some(p => p._name === n && p._post === !!post); }
  getParam(x, post = false) {
    if (typeof x === 'number') return this._params[x] || null;
    const n = cstr(x);
    return this._params.find(p => p._name === n && p._post === !!post) || null;
  }
  params() { return this._params.length; }
  args() { return this._params.length; }
  hasArg(name) { const n = cstr(name); return this._params.some(p => p._name === n); }
  arg(x) { if (typeof x === 'number') return this._params[x]?._value ?? ''; const n = cstr(x); return this._params.find(p => p._name === n)?._value ?? ''; }
  argName(i) { return this._params[i]?._name ?? ''; }
  hasHeader(name) { const n = cstr(name).toLowerCase(); return Object.keys(this._req.headers).some(k => k.toLowerCase() === n); }
  getHeader(name) {
    const n = cstr(name).toLowerCase();
    const e = Object.entries(this._req.headers).find(([k]) => k.toLowerCase() === n);
    return e ? new AsyncWebHeader(this._ctx, e[0], cstr(e[1])) : null;
  }
  header(name) { return this.getHeader(name)?._value ?? ''; }
  url() { return this._req.path; }
  method() { return ASYNC_CODE[this._req.method] || ASYNC_METHOD.HTTP_GET; }
  methodToString() { return this._req.method; }
  host() { return this._req.host || ''; }
  contentType() { return cstr(this.header('Content-Type')); }
  contentLength() { return this._req.body.length; }
  client() { return new AsyncClient(this._ctx, this._req.from?.ip || ''); }
  authenticate(user, pass) { const want = 'Basic ' + (typeof btoa === 'function' ? btoa(`${cstr(user)}:${cstr(pass)}`) : ''); return this.header('Authorization') === want; }
  requestAuthentication() { this._answer(401, 'text/plain', 'Unauthorized', [['WWW-Authenticate', 'Basic realm="Login Required"']]); }
}
const REQUEST_METHODS = {
  send: 'void', send_P: 'void', beginResponse: 'AsyncWebServerResponse*', beginResponse_P: 'AsyncWebServerResponse*',
  beginResponseStream: 'AsyncWebServerResponse*', redirect: 'void', hasParam: 'bool', getParam: 'AsyncWebParameter*', params: 'size_t', args: 'size_t',
  hasArg: 'bool', arg: 'String', argName: 'String', hasHeader: 'bool', getHeader: 'AsyncWebHeader*', header: 'String', url: 'String',
  method: 'WebRequestMethodComposite', methodToString: 'const char*', host: 'String', contentType: 'String', contentLength: 'size_t',
  client: 'AsyncClient*', authenticate: 'bool', requestAuthentication: 'void',
};

class AsyncStaticWebHandler extends NetLib {
  setDefaultFile() { return this; }
  setCacheControl() { return this; }
  setTemplateProcessor() { return this; }
  setFilter() { return this; }
}
class AsyncCallbackWebHandler extends NetLib {
  setFilter() { return this; }
  setAuthentication() { return this; }
}

class AsyncWebServer extends NetLib {
  constructor(ctx, port = 80) {
    super(ctx);
    this._portNo = +port || 80;
    this._routes = []; this._notFound = null; this._sockets = []; this._events = []; this._open = new Map(); this._defaults = [];
    this._hs = []; this._began = false;
  }
  on(uri, a, b, c, d) {
    const hasMethod = typeof a === 'number';
    const r = { uri: cstr(uri), method: hasMethod ? a : ASYNC_METHOD.HTTP_ANY, fn: hasMethod ? b : a, upload: hasMethod ? c : null, body: hasMethod ? d : null };
    this._routes.push(r);
    return new AsyncCallbackWebHandler(this._ctx);
  }
  onNotFound(fn) { this._notFound = fn; }
  onFileUpload() {}
  onRequestBody() {}
  serveStatic() {
    this._hint('server.serveStatic(): files (SPIFFS/LittleFS) are not simulated. Keep the page in the sketch as a raw string and send it from a handler.', 'info');
    return new AsyncStaticWebHandler(this._ctx);
  }
  addHandler(h) {
    if (h instanceof AsyncWebSocket) { if (!this._sockets.includes(h)) this._sockets.push(h); if (this._began) this._listenWs(h); }
    else if (h instanceof AsyncEventSource) { if (!this._events.includes(h)) this._events.push(h); if (this._began) this._listenEvents(h); }
    return h;
  }
  removeHandler(h) { this._sockets = this._sockets.filter(s => s !== h); this._events = this._events.filter(s => s !== h); h?._h?.close(); return true; }
  reset() { this._routes = []; this._notFound = null; }
  begin() {
    const p = this._port;
    if (!p) { this._noRadio(`The web server on port ${this._portNo}`); return; }
    for (const h of this._hs) h.close();
    this._hs = [];
    this._began = true;
    const gen = p.gen;
    this._hs.push(p.own(p.net.ip.listen(p.id, this._portNo, 'http', {
      request: (req, reply) => { if (p.gen === gen) this._dispatch(req, reply); },
      explain: req => this._explain(req),
    })));
    for (const s of this._sockets) this._listenWs(s);
    for (const e of this._events) this._listenEvents(e);
  }
  end() { for (const h of this._hs) h.close(); this._hs = []; this._began = false; }
  _listenWs(s) {
    const p = this._port, gen = p.gen;
    s._h?.close();
    s._h = p.own(p.net.ip.listen(p.id, this._portNo, 'ws', { path: s._url, accept: (conn, done) => { if (p.gen === gen) s._accept(conn, done); else done(false); } }));
    this._hs.push(s._h);
  }
  _listenEvents(e) {
    const p = this._port, gen = p.gen;
    e._h?.close();
    e._h = p.own(p.net.ip.listen(p.id, this._portNo, 'sse', { path: e._url, accept: (conn, done) => { if (p.gen === gen) e._accept(conn, done); else done(false); } }));
    this._hs.push(e._h);
  }
  _explain(req) {
    if (this._open.has(req)) return `The board's handler for ${req.path} never called request->send(…), so the browser waited in vain. Answer every request, e.g. request->send(200, "text/plain", "OK");`;
    return `The board did not answer the request for ${req.path} in time (is the sketch stuck, or did it crash? Look at the Serial Monitor).`;
  }
  _dispatch(req, reply) {
    const code = ASYNC_CODE[req.method] || 0;
    const match = r => (r.method & code) && (r.uri === req.path || (r.uri.endsWith('*') && req.path.startsWith(r.uri.slice(0, -1))) || (req.path.startsWith(r.uri + '/') && r.uri !== '/'));
    const route = this._routes.find(r => r.uri === req.path && (r.method & code)) || this._routes.find(match);
    const request = new AsyncWebServerRequest(this._ctx, req, reply, this);
    this._open.set(req, request);
    if (!route && this._events.some(e => e._url === req.path)) {
      request._answer(200, 'text/plain', `${req.path} is a live event stream (server-sent events) for the board's page. A page reads it with: new EventSource('${req.path}')`);
      return;
    }
    if (!route && !this._notFound) { request._answer(404, 'text/plain', 'Not found'); return; }
    if (route?.body && req.body) {
      const data = bytesArg(toSketch(req.body));
      queueUser(this._ctx, route.body, null, [request, sketchBuf(data), data.length, 0, data.length]);
    }
    queueUser(this._ctx, route ? route.fn : this._notFound, null, [request]);
  }
}
const SERVER_METHODS = {
  on: 'AsyncCallbackWebHandler&', onNotFound: 'void', onFileUpload: 'void', onRequestBody: 'void', serveStatic: 'AsyncStaticWebHandler&',
  addHandler: 'AsyncWebHandler&', removeHandler: 'bool', reset: 'void', begin: 'void', end: 'void',
};

// ---------- AsyncWebSocket ----------
const WS = { WS_EVT_CONNECT: 0, WS_EVT_DISCONNECT: 1, WS_EVT_PONG: 2, WS_EVT_ERROR: 3, WS_EVT_DATA: 4, WS_CONTINUATION: 0, WS_TEXT: 1, WS_BINARY: 2, WS_DISCONNECT: 8, WS_PING: 9, WS_PONG: 10 };
const frameInfo = (len, opcode) => ({ message_opcode: opcode, num: 0, final: 1, masked: 1, opcode, len, mask: 0, index: 0 });

class AsyncWebSocketClient extends NetLib {
  constructor(ctx, server, id, conn) { super(ctx); this._server = server; this._id = id; this._conn = conn; }
  id() { return this._id; }
  status() { return this._conn.open ? 1 : 0; }
  canSend() { return this._conn.open; }
  text(msg, len) { return this._conn.send('server', toPhone(len !== undefined ? contentOf(msg).slice(0, len) : contentOf(msg))); }
  binary(data, len) { return this._conn.send('server', bytesArg(data, len)); }
  close() { this._conn.close('server', 'closed by the board'); }
  ping() { return true; }
  remoteIP() { return ipOf(this._conn.remoteIp || '0.0.0.0'); }
  remotePort() { return 50000 + this._id; }
  server() { return this._server; }
}
const WSCLIENT_METHODS = { id: 'uint32_t', status: 'AwsClientStatus', canSend: 'bool', text: 'void', binary: 'void', close: 'void', ping: 'bool', remoteIP: 'IPAddress', remotePort: 'uint16_t', server: 'AsyncWebSocket*' };

class AsyncWebSocket extends NetLib {
  constructor(ctx, url = '/ws') {
    super(ctx);
    this._url = cstr(url) || '/ws';
    this._clients = new Map(); this._next = 1; this._cb = null; this._enabled = true; this._h = null;
  }
  onEvent(fn) { this._cb = fn; }
  _accept(conn, done) {
    if (!this._enabled) { done(false, 'The board has its WebSocket switched off (ws.enable(false)).'); return; }
    const c = new AsyncWebSocketClient(this._ctx, this, this._next++, conn);
    this._clients.set(c._id, c);
    done(true);
    queueUser(this._ctx, this._cb, null, [this, c, WS.WS_EVT_CONNECT, null, null, 0]);
    conn.onMessage('server', msg => {
      const bytes = typeof msg === 'string' ? enc.encode(msg) : bytesArg(msg);
      const info = frameInfo(bytes.length, typeof msg === 'string' ? WS.WS_TEXT : WS.WS_BINARY);
      queueUser(this._ctx, this._cb, null, [this, c, WS.WS_EVT_DATA, info, sketchBuf(bytes), bytes.length]);
    });
    conn.onClose('server', () => {
      if (!this._clients.delete(c._id)) return;
      queueUser(this._ctx, this._cb, null, [this, c, WS.WS_EVT_DISCONNECT, null, null, 0]);
    });
  }
  textAll(msg, len) { const m = toPhone(len !== undefined ? contentOf(msg).slice(0, len) : contentOf(msg)); for (const c of this._clients.values()) c._conn.send('server', m); }
  text(id, msg, len) { const c = this._clients.get(+id); if (c) c.text(msg, len); }
  binaryAll(data, len) { const b = bytesArg(data, len); for (const c of this._clients.values()) c._conn.send('server', b); }
  binary(id, data, len) { this._clients.get(+id)?.binary(data, len); }
  close(id) { this._clients.get(+id)?.close(); }
  closeAll() { for (const c of [...this._clients.values()]) c.close(); }
  cleanupClients(max) { const all = [...this._clients.values()]; if (max !== undefined) while (all.length > max) all.shift().close(); }
  count() { return this._clients.size; }
  client(id) { return this._clients.get(+id) || null; }
  hasClient(id) { return this._clients.has(+id); }
  enable(on) { this._enabled = !!on; }
  enabled() { return this._enabled; }
  url() { return this._url; }
  availableForWriteAll() { return true; }
  availableForWrite() { return true; }
}
const WSOCK_METHODS = {
  onEvent: 'void', textAll: 'void', text: 'void', binaryAll: 'void', binary: 'void', close: 'void', closeAll: 'void', cleanupClients: 'void',
  count: 'size_t', client: 'AsyncWebSocketClient*', hasClient: 'bool', enable: 'void', enabled: 'bool', url: 'const char*',
  availableForWriteAll: 'bool', availableForWrite: 'bool',
};

// ---------- AsyncEventSource (server-sent events) ----------
// One event in the text format of an event stream, as the real library writes it: retry (when given), id (when not 0),
// event (when not NULL), one data line per line of the message, then an empty line.
function eventText(message, event, id, reconnect) {
  let s = '';
  if (+reconnect) s += `retry: ${+reconnect >>> 0}\r\n`;
  if (+id) s += `id: ${+id >>> 0}\r\n`;
  if (event != null && event !== 0) s += `event: ${contentOf(event)}\r\n`;
  if (message != null && message !== 0) for (const line of contentOf(message).split(/\r\n|\r|\n/)) s += `data: ${line}\r\n`;
  return toPhone(s + '\r\n');
}
class AsyncEventSourceClient extends NetLib {
  constructor(ctx, src, conn) { super(ctx); this._src = src; this._conn = conn; this._lastId = (Number(conn.lastEventId) >>> 0) || 0; }
  send(message, event = null, id = 0, reconnect = 0) { this._conn.send('server', eventText(message, event, id, reconnect)); }
  connected() { return this._conn.open; }
  lastId() { return this._lastId; }
  close() { this._conn.close('server', 'closed by the board'); }
  packetsWaiting() { return 0; }
}
class AsyncEventSource extends NetLib {
  constructor(ctx, url = '/events') { super(ctx); this._url = cstr(url) || '/events'; this._clients = new Set(); this._cb = null; this._h = null; }
  url() { return this._url; }
  onConnect(fn) { this._cb = fn; }
  _accept(conn, done) {
    const c = new AsyncEventSourceClient(this._ctx, this, conn);
    this._clients.add(c);
    done(true);
    conn.onClose('server', () => this._clients.delete(c));
    queueUser(this._ctx, this._cb, null, [c]);
  }
  send(message, event = null, id = 0, reconnect = 0) {
    const t = eventText(message, event, id, reconnect);
    for (const c of this._clients) c._conn.send('server', t);
  }
  count() { return this._clients.size; }
  close() { for (const c of [...this._clients]) c.close(); }
  avgPacketsWaiting() { return 0; }
}

// ---------- WebSocketsServer (Links2004 arduinoWebSockets) ----------
const WSTYPE = { WStype_ERROR: 0, WStype_DISCONNECTED: 1, WStype_CONNECTED: 2, WStype_TEXT: 3, WStype_BIN: 4, WStype_FRAGMENT_TEXT_START: 5, WStype_FRAGMENT_BIN_START: 6, WStype_FRAGMENT: 7, WStype_FRAGMENT_FIN: 8, WStype_PING: 9, WStype_PONG: 10 };
const WS_MAX_CLIENTS = 5;

class WebSocketsServer extends NetLib {
  constructor(ctx, port = 81) {
    super(ctx);
    this._portNo = +port || 81;
    this._slots = new Array(WS_MAX_CLIENTS).fill(null);
    this._pend = []; this._events = []; this._cb = null; this._h = null; this._poll = null;
  }
  begin() {
    const p = this._port;
    if (!p) { this._noRadio(`The WebSocket server on port ${this._portNo}`); return; }
    this._h?.close();
    const gen = p.gen;
    this._h = p.own(p.net.ip.listen(p.id, this._portNo, 'ws', {
      accept: (conn, done) => { if (p.gen === gen) this._pend.push({ conn, done, at: micros(this._ctx) }); else done(false); },
      explain: () => this._explain(),
    }));
  }
  _explain() {
    const idle = idleS(this._ctx, this._poll);
    if (idle === Infinity) return 'The board\'s WebSocket server never answered the handshake: the sketch must call webSocket.loop() in loop().';
    if (idle > 3) return `webSocket.loop() was not called for ${Math.round(idle)} s: a long delay() in loop() keeps the WebSocket server from answering.`;
    return 'The board did not finish the WebSocket handshake in time.';
  }
  close() { this._h?.close(); this._h = null; for (const s of this._slots) s?.conn.close('server', 'server closed'); }
  onEvent(fn) { this._cb = fn; }
  *loop() {
    this._poll = micros(this._ctx);
    while (this._pend.length) {
      const { conn, done, at } = this._pend.shift();
      slowPoll(this, at, 'webSocket.loop()');
      const num = this._slots.findIndex(s => !s);
      if (num < 0) { done(false, `The board already has ${WS_MAX_CLIENTS} WebSocket clients (the library's maximum).`); continue; }
      const slot = { conn };
      this._slots[num] = slot;
      done(true);
      conn.onMessage('server', msg => this._events.push({ num, type: typeof msg === 'string' ? WSTYPE.WStype_TEXT : WSTYPE.WStype_BIN, bytes: typeof msg === 'string' ? enc.encode(msg) : bytesArg(msg) }));
      conn.onClose('server', () => { if (this._slots[num] === slot) { this._slots[num] = null; this._events.push({ num, type: WSTYPE.WStype_DISCONNECTED, bytes: new Uint8Array(0) }); } });
      this._events.push({ num, type: WSTYPE.WStype_CONNECTED, bytes: enc.encode(conn.path || '/') });
    }
    while (this._events.length) {
      const e = this._events.shift();
      yield* runUser(this._cb, null, [e.num, e.type, sketchBuf(e.bytes), e.bytes.length]);
    }
  }
  _send(num, data, binary) {
    const s = this._slots[num];
    if (!s) return false;
    return s.conn.send('server', binary ? data : toPhone(text(data)));
  }
  sendTXT(num, payload, len) { return this._send(+num, bytesArg(typeof payload === 'string' ? payload : contentOf(payload), len), false); }
  broadcastTXT(payload, len) { let ok = true; const b = bytesArg(typeof payload === 'string' ? payload : contentOf(payload), len); for (let i = 0; i < WS_MAX_CLIENTS; i++) if (this._slots[i]) ok = this._send(i, b, false) && ok; return ok; }
  sendBIN(num, data, len) { return this._send(+num, bytesArg(data, len), true); }
  broadcastBIN(data, len) { const b = bytesArg(data, len); let ok = true; for (let i = 0; i < WS_MAX_CLIENTS; i++) if (this._slots[i]) ok = this._send(i, b, true) && ok; return ok; }
  disconnect(num) { if (num === undefined) { for (const s of this._slots) s?.conn.close('server', 'closed by the board'); } else this._slots[num]?.conn.close('server', 'closed by the board'); }
  remoteIP(num) { return ipOf(this._slots[num]?.conn.remoteIp || '0.0.0.0'); }
  connectedClients() { return this._slots.filter(Boolean).length; }
  clientIsConnected(num) { return !!this._slots[num]; }
  enableHeartbeat() {}
  disableHeartbeat() {}
}
const WSS_METHODS = {
  begin: 'void', close: 'void', onEvent: 'void', loop: 'void', sendTXT: 'bool', broadcastTXT: 'bool', sendBIN: 'bool', broadcastBIN: 'bool',
  disconnect: 'void', remoteIP: 'IPAddress', connectedClients: 'int', clientIsConnected: 'bool', enableHeartbeat: 'void', disableHeartbeat: 'void',
};

// ---------- library entries ----------
const webServerLib = (cls, boards, doc) => ({
  classes: { [cls]: def(WebServer, WEB_METHODS) },
  constants: { ...HTTP_METHOD, CONTENT_LENGTH_UNKNOWN, CONTENT_LENGTH_NOT_SET: -2 },
  typedefs: { HTTPMethod: 'int' },
  boards,
  doc,
});

export const WEB_LIBS = {
  'WebServer.h': webServerLib('WebServer', ['esp32', 'esp32c3', 'picow'],
    'Simple web server: WebServer server(80); server.on("/", handleRoot); server.begin(); and server.handleClient(); in loop(). In a handler: server.send(200, "text/html", page); server.arg("x").'),
  'ESP8266WebServer.h': webServerLib('ESP8266WebServer', ['esp8266'],
    'ESP8266 web server: ESP8266WebServer server(80); server.on("/", handleRoot); server.begin(); and server.handleClient(); in loop().'),
  'AsyncTCP.h': { boards: ['esp32', 'esp32c3'], doc: 'Network layer used by ESPAsyncWebServer on the ESP32 (nothing to call yourself).' },
  'ESPAsyncTCP.h': { boards: ['esp8266'], doc: 'Network layer used by ESPAsyncWebServer on the ESP8266 (nothing to call yourself).' },
  'ESPAsyncWebServer.h': {
    classes: {
      AsyncWebServer: def(AsyncWebServer, SERVER_METHODS),
      AsyncWebServerRequest: def(AsyncWebServerRequest, REQUEST_METHODS),
      AsyncWebServerResponse: def(AsyncWebServerResponse, RESPONSE_METHODS),
      AsyncResponseStream: def(AsyncWebServerResponse, RESPONSE_METHODS),
      AsyncWebParameter: def(AsyncWebParameter, { name: 'const String&', value: 'const String&', size: 'size_t', isPost: 'bool', isFile: 'bool' }),
      AsyncWebHeader: def(AsyncWebHeader, { name: 'const String&', value: 'const String&', toString: 'String' }),
      AsyncClient: def(AsyncClient, { remoteIP: 'IPAddress', remotePort: 'uint16_t' }),
      AsyncWebSocket: def(AsyncWebSocket, WSOCK_METHODS),
      AsyncWebSocketClient: def(AsyncWebSocketClient, WSCLIENT_METHODS),
      AsyncEventSource: def(AsyncEventSource, { onConnect: 'void', send: 'void', count: 'size_t', close: 'void', url: 'const char*', avgPacketsWaiting: 'size_t' }),
      AsyncEventSourceClient: def(AsyncEventSourceClient, { send: 'void', connected: 'bool', lastId: 'uint32_t', close: 'void', packetsWaiting: 'size_t' }),
      AsyncStaticWebHandler: def(AsyncStaticWebHandler, { setDefaultFile: 'AsyncStaticWebHandler&', setCacheControl: 'AsyncStaticWebHandler&', setTemplateProcessor: 'AsyncStaticWebHandler&', setFilter: 'AsyncStaticWebHandler&' }),
      AsyncCallbackWebHandler: def(AsyncCallbackWebHandler, { setFilter: 'AsyncCallbackWebHandler&', setAuthentication: 'AsyncCallbackWebHandler&' }),
    },
    constants: { ...ASYNC_METHOD, ...WS },
    types: {
      AwsFrameInfo: Object.assign(() => frameInfo(0, WS.WS_TEXT), { fields: { message_opcode: 'uint8_t', num: 'uint32_t', final: 'uint8_t', masked: 'uint8_t', opcode: 'uint8_t', len: 'uint64_t', mask: 'uint8_t*', index: 'uint64_t' } }),
    },
    typedefs: { AwsEventType: 'int', WebRequestMethodComposite: 'uint8_t', AwsClientStatus: 'int' },
    boards: ['esp32', 'esp32c3', 'esp8266'],
    doc: 'Async web server: AsyncWebServer server(80); server.on("/", HTTP_GET, [](AsyncWebServerRequest *request) { request->send(200, "text/html", page); }); server.begin(); — handlers run by themselves, no call in loop(). Live controls: AsyncWebSocket ws("/ws"); ws.onEvent(onEvent); server.addHandler(&ws); Live readings: AsyncEventSource events("/events"); server.addHandler(&events); events.send("21.5", "temperature", millis());',
  },
  'WebSocketsServer.h': {
    classes: { WebSocketsServer: def(WebSocketsServer, WSS_METHODS) },
    constants: WSTYPE,
    typedefs: { WStype_t: 'int' },
    boards: ['esp32', 'esp32c3', 'esp8266', 'picow'],
    doc: 'WebSocket server on its own port: WebSocketsServer webSocket(81); webSocket.begin(); webSocket.onEvent(webSocketEvent); and webSocket.loop(); in loop(). Send with webSocket.broadcastTXT("text");',
  },
};

export { WebServer, AsyncWebServer, AsyncWebSocket, WebSocketsServer, toSketch, toPhone };
