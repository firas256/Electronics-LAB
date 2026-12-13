// R-lang-ext tests: the C++ additions of the Arduino compiler (lambdas, raw strings, inheritance and library callback
// classes, new/delete, std::string, std::vector, function pointers, real struct layout, library operators, sscanf …)
// and a corpus of ESP32 / ESP8266 tutorial sketches (the phase-1 gaps are tested in robotics-lang.test.mjs):
//   1. against the mock HAL with fake wireless libraries that mirror the shapes of the real ones (lang/index.js top);
//   2. against the real wireless libraries (src/robotics/libs) in the real simulation, driven by the test phone.
// Run: node tests/robotics-lang-ext.test.mjs   (from frontend/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, createRuntime } from '../src/robotics/lang/index.js';
import { createMockHal, MOCK_BOARDS } from '../src/robotics/lang/mockhal.js';
import { LIBS } from '../src/robotics/libs/index.js';

const UNO = MOCK_BOARDS.uno, ESP = MOCK_BOARDS.esp32, ESP8266 = MOCK_BOARDS.esp8266;

// =====================================================================================================================
// Fake wireless libraries (same shapes as libs/wifi.js, web.js, ble.js, bluetooth.js, espnow.js, json.js). They talk
// to a tiny in-memory "air" (hal.air) that the tests drive: HTTP requests, WebSocket frames, BLE writes, Bluetooth
// bytes, ESP-NOW frames between two mock boards.
// =====================================================================================================================
const spec = (Impl, methods, extra = {}) => ({ create: (ctx, args = []) => new Impl(ctx, ...args), methods, blocking: [], impl: Impl, ...extra });
const text = b => (typeof b === 'string' ? b : String.fromCharCode(...(b || [])));
const bytes = s => Uint8Array.from(String(s), c => c.charCodeAt(0) & 255);
// a received buffer for the sketch: the bytes plus a trailing 0 (like libs/netcore.js sketchBuf)
const withNul = b => { const o = new Uint8Array(b.length + 1); o.set(b); return o; };

class Air {
  constructor() { this.ssid = 'LabNet'; this.pass = 'robotics123'; this.http = new Map(); this.wss = new Map(); this.ble = null; this.spp = null; this.now = []; }
}
const airOf = ctx => ctx.hal.air;

class FakeIP {
  constructor(ctx, a = 0, b = 0, c = 0, d = 0) { [this[0], this[1], this[2], this[3]] = [a, b, c, d]; }
  toString() { return `${this[0]}.${this[1]}.${this[2]}.${this[3]}`; }
}
class FakeWiFi {
  constructor(ctx) { this.ctx = ctx; this.ok = false; this.at = 0; this.m = 0; }
  mode(m) { this.m = m; }
  begin(ssid, pass) { const air = airOf(this.ctx); this.ok = String(ssid) === air.ssid && String(pass) === air.pass; this.at = this.ctx.rt.now; return this.status(); }
  status() { return this.ok && this.ctx.rt.now - this.at >= 400000 ? 3 : 6; }
  localIP() { return new FakeIP(this.ctx, 192, 168, 1, 40); }
  softAP() { this.m = 2; return true; }
  softAPIP() { return new FakeIP(this.ctx, 192, 168, 4, 1); }
  macAddress() { return this.ctx.hal.mac || '24:6F:28:00:00:01'; }
  RSSI() { return -52; }
  disconnect() { this.ok = false; return true; }
}
const WIFI = {
  classes: { WiFiClass: spec(FakeWiFi, { mode: 'bool', begin: 'int', status: 'int', localIP: 'IPAddress', softAP: 'bool', softAPIP: 'IPAddress', macAddress: 'String', RSSI: 'int', disconnect: 'bool' }), IPAddress: spec(FakeIP, { toString: 'String' }) },
  globals: { WiFi: { cls: 'WiFiClass', create: ctx => new FakeWiFi(ctx) } },
  constants: { WL_CONNECTED: 3, WL_DISCONNECTED: 6, WIFI_STA: 1, WIFI_AP: 2, WIFI_AP_STA: 3 },
  typedefs: { wl_status_t: 'uint8_t' },
  doc: 'fake Wi-Fi',
};

// ---- ESPAsyncWebServer ----
class FakeParam { constructor(ctx, n, v) { this.n = n; this.v = v; } name() { return this.n; } value() { return this.v; } }
class FakeRequest {
  constructor(ctx, path, query) { this.ctx = ctx; this.path = path; this.q = new URLSearchParams(query || ''); this.res = null; }
  send(code, type = 'text/plain', body = '') { this.res = { code, type: String(type), body: text(body) }; }
  send_P(code, type, page, processor) {
    let body = text(page);
    if (processor) body = body.replace(/%([A-Za-z0-9_]+)%/g, (m, k) => processor(k));
    this.send(code, type, body);
  }
  hasParam(n) { return this.q.has(String(n)); }
  getParam(n) { return new FakeParam(this.ctx, String(n), this.q.get(String(n))); }
  hasArg(n) { return this.q.has(String(n)); }
  arg(n) { return this.q.get(String(n)) ?? ''; }
  url() { return this.path; }
}
class FakeAsyncServer {
  constructor(ctx, port = 80) { this.ctx = ctx; this.port = port; this.routes = []; this.nf = null; this.sockets = []; }
  on(uri, a, b) { this.routes.push({ uri: String(uri), method: typeof a === 'number' ? a : 255, fn: typeof a === 'number' ? b : a }); }
  onNotFound(fn) { this.nf = fn; }
  addHandler(h) { this.sockets.push(h); }
  begin() { airOf(this.ctx).http.set(this.port, this); }
  // the phone asks for a page: the handler runs between two statements of the sketch
  $request(url) {
    const [path, query] = url.split('?');
    const req = new FakeRequest(this.ctx, path, query);
    const route = this.routes.find(r => r.uri === path);
    this.ctx.rt.callback(route ? route.fn : this.nf, req);
    return req;
  }
}
class FakeWsClient { constructor(ctx, id, ws) { this.ctx = ctx; this._id = id; this.ws = ws; } id() { return this._id; } text(s) { this.ws.sent.push(text(s)); } }
class FakeAsyncSocket {
  constructor(ctx, url) { this.ctx = ctx; this.url = String(url); this.cb = null; this.sent = []; this.clients = []; }
  onEvent(fn) { this.cb = fn; }
  textAll(s) { this.sent.push(text(s)); }
  count() { return this.clients.length; }
  cleanupClients() {}
  $connect() { const c = new FakeWsClient(this.ctx, this.clients.length + 1, this); this.clients.push(c); this.ctx.rt.callback(this.cb, this, c, 0, null, null, 0); return c; }
  $text(c, msg) {
    const b = bytes(msg);
    const info = { final: 1, index: 0, len: b.length, opcode: 1, num: 0 };
    this.ctx.rt.callback(this.cb, this, c, 4, info, withNul(b), b.length);
  }
}
const ASYNC = {
  classes: {
    AsyncWebServer: spec(FakeAsyncServer, { on: 'void', onNotFound: 'void', addHandler: 'void', begin: 'void' }),
    AsyncWebServerRequest: spec(FakeRequest, { send: 'void', send_P: 'void', hasParam: 'bool', getParam: 'AsyncWebParameter*', hasArg: 'bool', arg: 'String', url: 'String' }),
    AsyncWebParameter: spec(FakeParam, { name: 'String', value: 'String' }),
    AsyncWebSocket: spec(FakeAsyncSocket, { onEvent: 'void', textAll: 'void', count: 'size_t', cleanupClients: 'void' }),
    AsyncWebSocketClient: spec(FakeWsClient, { id: 'uint32_t', text: 'void' }),
  },
  constants: { HTTP_GET: 1, HTTP_POST: 2, HTTP_ANY: 255, WS_EVT_CONNECT: 0, WS_EVT_DISCONNECT: 1, WS_EVT_DATA: 4, WS_TEXT: 1 },
  types: { AwsFrameInfo: Object.assign(() => ({ final: 1, index: 0, len: 0, opcode: 1 }), { fields: { final: 'uint8_t', index: 'uint64_t', len: 'uint64_t', opcode: 'uint8_t', num: 'uint32_t' } }) },
  typedefs: { AwsEventType: 'int' },
  requires: ['WiFi.h'],
  doc: 'fake async web server',
};

// ---- WebServer / ESP8266WebServer (polled with handleClient) ----
class FakeWebServer {
  constructor(ctx, port = 80) { this.ctx = ctx; this.port = port; this.routes = []; this.nf = null; this.q = []; this.cur = null; }
  on(uri, a, b) { this.routes.push({ uri: String(uri), fn: typeof a === 'number' ? b : a }); }
  onNotFound(fn) { this.nf = fn; }
  begin() { airOf(this.ctx).http.set(this.port, this); }
  $request(url) { const [path, query] = url.split('?'); const req = { path, q: new URLSearchParams(query || ''), res: null }; this.q.push(req); return req; }
  handleClient() {
    const req = this.q.shift();
    if (!req) return;
    this.cur = req;
    const r = this.routes.find(x => x.uri === req.path);
    (r ? r.fn : this.nf)?.();
    this.cur = null;
  }
  send(code, type = 'text/plain', body = '') { if (this.cur) this.cur.res = { code, type: String(type), body: text(body) }; }
  arg(n) { return this.cur?.q.get(String(n)) ?? ''; }
  hasArg(n) { return !!this.cur?.q.has(String(n)); }
  uri() { return this.cur?.path ?? ''; }
}
const WEBSERVER_METHODS = { on: 'void', onNotFound: 'void', begin: 'void', handleClient: 'void', send: 'void', arg: 'String', hasArg: 'bool', uri: 'String' };

// ---- WebSocketsServer (polled with loop) ----
class FakeWSS {
  constructor(ctx, port = 81) { this.ctx = ctx; this.port = port; this.cb = null; this.q = []; this.sent = []; }
  begin() { airOf(this.ctx).wss.set(this.port, this); }
  onEvent(fn) { this.cb = fn; }
  loop() { while (this.q.length) { const e = this.q.shift(); this.cb?.(e.num, e.type, withNul(e.b), e.b.length); } }
  sendTXT(num, s, len) { this.sent.push([num, len === undefined ? text(s) : text(s).slice(0, len)]); return true; }
  broadcastTXT(s, len) { this.sent.push(['all', len === undefined ? text(s) : text(s).slice(0, len)]); return true; }
  remoteIP() { return new FakeIP(this.ctx, 192, 168, 1, 77); }
  $event(num, type, msg = '') { this.q.push({ num, type, b: bytes(msg) }); }
}
const WSS = {
  classes: { WebSocketsServer: spec(FakeWSS, { begin: 'void', onEvent: 'void', loop: 'void', sendTXT: 'bool', broadcastTXT: 'bool', remoteIP: 'IPAddress' }) },
  constants: { WStype_DISCONNECTED: 1, WStype_CONNECTED: 2, WStype_TEXT: 3, WStype_BIN: 4 },
  typedefs: { WStype_t: 'int' },
  doc: 'fake WebSocket server',
};

// ---- BLE (callback classes) ----
class FakeServerCallbacks { constructor(ctx) { this.ctx = ctx; } onConnect() {} onDisconnect() {} }
class FakeCharCallbacks { constructor(ctx) { this.ctx = ctx; } onWrite() {} onRead() {} }
class FakeAdvertising { constructor(ctx) { this.ctx = ctx; this.uuids = []; } addServiceUUID(u) { this.uuids.push(String(u)); } start() { airOf(this.ctx).ble.advertising = true; } setScanResponse() {} setMinPreferred() {} }
class FakeChar {
  constructor(ctx, uuid, props) { this.ctx = ctx; this.uuid = String(uuid); this.props = props; this.value = new Uint8Array(0); this.cb = null; this.notified = []; }
  setCallbacks(cb) { this.cb = cb; }
  setValue(v, len) {
    if (typeof v === 'string') this.value = bytes(v);
    else if (typeof v === 'number') this.value = Uint8Array.of(v & 255);
    else this.value = Uint8Array.from(len === undefined ? v : v.slice(0, len));
  }
  getValue() { return text(this.value); }
  notify() { this.notified.push(Array.from(this.value)); }
  addDescriptor() {}
  // the phone writes: the sketch's onWrite override runs between two statements
  $write(s) { this.value = bytes(s); if (this.cb) this.ctx.rt.callback(() => this.cb.onWrite(this, { conn_id: 0 })); }
}
class FakeService {
  constructor(ctx, uuid) { this.ctx = ctx; this.uuid = String(uuid); this.chars = []; this.started = false; }
  createCharacteristic(uuid, props) { const c = new FakeChar(this.ctx, uuid, props); this.chars.push(c); return c; }
  start() { this.started = true; }
}
class FakeBLEServer {
  constructor(ctx) { this.ctx = ctx; this.cb = null; this.services = []; }
  setCallbacks(cb) { this.cb = cb; }
  createService(uuid) { const s = new FakeService(this.ctx, uuid); this.services.push(s); return s; }
  getAdvertising() { return airOf(this.ctx).ble.adv; }
  startAdvertising() { airOf(this.ctx).ble.advertising = true; }
  $connect(on = true) { const name = on ? 'onConnect' : 'onDisconnect'; if (this.cb) this.ctx.rt.callback(() => this.cb[name](this, {})); }
}
const bleState = ctx => { const air = airOf(ctx); if (!air.ble) air.ble = { name: '', server: null, adv: new FakeAdvertising(ctx), advertising: false }; return air.ble; };
class FakeBLEDevice {}
const BLE = {
  classes: {
    BLEDevice: spec(FakeBLEDevice, {}, {
      statics: {
        init: { ret: 'void', fn: (ctx, name) => { bleState(ctx).name = String(name); } },
        createServer: { ret: 'BLEServer*', fn: ctx => { const s = bleState(ctx); s.server = new FakeBLEServer(ctx); return s.server; } },
        getAdvertising: { ret: 'BLEAdvertising*', fn: ctx => bleState(ctx).adv },
        startAdvertising: { ret: 'void', fn: ctx => { bleState(ctx).advertising = true; } },
      },
    }),
    BLEServer: spec(FakeBLEServer, { setCallbacks: 'void', createService: 'BLEService*', getAdvertising: 'BLEAdvertising*', startAdvertising: 'void' }),
    BLEService: spec(FakeService, { createCharacteristic: 'BLECharacteristic*', start: 'void' }),
    BLECharacteristic: spec(FakeChar, { setCallbacks: 'void', setValue: 'void', getValue: 'std::string', notify: 'void', addDescriptor: 'void' }, {
      statics: { PROPERTY_READ: 1, PROPERTY_WRITE: 2, PROPERTY_NOTIFY: 4, PROPERTY_INDICATE: 16, PROPERTY_WRITE_NR: 32 },
    }),
    BLEAdvertising: spec(FakeAdvertising, { addServiceUUID: 'void', start: 'void', setScanResponse: 'void', setMinPreferred: 'void' }),
    BLE2902: spec(class { constructor(ctx) { this.ctx = ctx; } }, {}),
    BLEServerCallbacks: spec(FakeServerCallbacks, { onConnect: 'void', onDisconnect: 'void' }),
    BLECharacteristicCallbacks: spec(FakeCharCallbacks, { onWrite: 'void', onRead: 'void' }),
  },
  types: { esp_ble_gatts_cb_param_t: () => ({}) },
  boards: ['esp32', 'esp32c3'],
  doc: 'fake BLE',
};

// ---- BluetoothSerial ----
class FakeBT {
  constructor(ctx) { this.ctx = ctx; this.rx = []; this.out = ''; }
  begin(name) { this.name = String(name); airOf(this.ctx).spp = this; return true; }
  available() { return this.rx.length; }
  read() { return this.rx.length ? this.rx.shift() : -1; }
  write(b) { this.out += typeof b === 'number' ? String.fromCharCode(b & 255) : text(b); return 1; }
  print(s) { this.out += text(s); return String(s).length; }
  println(s = '') { this.out += `${text(s)}\r\n`; return String(s).length + 2; }
  hasClient() { return true; }
  $send(s) { this.rx.push(...bytes(s)); }
}
const BT = {
  classes: { BluetoothSerial: spec(FakeBT, { begin: 'bool', available: 'int', read: 'int', write: 'size_t', print: 'size_t', println: 'size_t', hasClient: 'bool' }) },
  boards: ['esp32'],
  doc: 'fake Bluetooth serial',
};

// ---- ESP-NOW: frames between the mock boards sharing one Air ----
const macOf = ctx => ctx.hal.macBytes || Uint8Array.of(0x24, 0x6f, 0x28, 0, 0, 1);
const nowNode = ctx => airOf(ctx).now.find(n => n.ctx === ctx);
// the MAC handed to a receive callback works for both signatures: bytes (core 2.x) with src_addr (core 3.x)
function macInfo(src) { const a = Uint8Array.from(src); a.src_addr = Uint8Array.from(src); return a; }
const ESPNOW = {
  functions: {
    esp_now_init: { ret: 'esp_err_t', fn: ctx => { airOf(ctx).now.push({ ctx, recv: null, sent: null, peers: [] }); return 0; } },
    esp_now_register_recv_cb: { ret: 'esp_err_t', fn: (ctx, cb) => { nowNode(ctx).recv = cb; return 0; } },
    esp_now_register_send_cb: { ret: 'esp_err_t', fn: (ctx, cb) => { nowNode(ctx).sent = cb; return 0; } },
    esp_now_add_peer: { ret: 'esp_err_t', fn: (ctx, info) => { nowNode(ctx).peers.push(Array.from(info.peer_addr)); return 0; } },
    esp_now_send: {
      ret: 'esp_err_t',
      fn: (ctx, mac, data, len) => {
        const me = nowNode(ctx), to = Array.from(mac || []).join();
        const frame = Uint8Array.from(data).slice(0, len);
        let ok = false;
        for (const n of airOf(ctx).now) {
          if (n === me || Array.from(macOf(n.ctx)).join() !== to || !n.recv) continue;
          ok = true;
          n.ctx.rt.callback(n.recv, macInfo(macOf(ctx)), withNul(frame), frame.length);
        }
        if (me.sent) ctx.rt.callback(me.sent, Uint8Array.from(mac), ok ? 0 : 1);
        return 0;
      },
    },
  },
  constants: { ESP_OK: 0, ESP_FAIL: -1, ESP_NOW_SEND_SUCCESS: 0, ESP_NOW_SEND_FAIL: 1 },
  types: {
    esp_now_peer_info_t: Object.assign(() => ({ peer_addr: new Uint8Array(6), channel: 0, encrypt: false }), { fields: { peer_addr: 'uint8_t*', channel: 'uint8_t', encrypt: 'bool' } }),
    esp_now_recv_info_t: Object.assign(() => macInfo(new Uint8Array(6)), { fields: { src_addr: 'uint8_t*' } }),
  },
  typedefs: {
    esp_err_t: 'int', esp_now_send_status_t: 'int',
    esp_now_recv_cb_t: 'void (*)(const esp_now_recv_info_t *, const uint8_t *, int)',
  },
  boards: ['esp32', 'esp32c3'],
  doc: 'fake ESP-NOW',
};

// ---- ArduinoJson (the operator methods of lang/index.js) ----
const KIND = v => (v === null || v === undefined ? 'null' : Array.isArray(v) ? 'array' : typeof v);
class FakeVariant {
  constructor(ctx, root, path) { this.ctx = ctx; this.root = root; this.path = path; }
  _get() { let v = this.root.v; for (const k of this.path) { if (v == null || typeof v !== 'object') return null; v = v[k]; } return v ?? null; }
  _put(x) {
    if (!this.path.length) { this.root.v = x; return true; }
    let holder = this.root, key = 'v';
    for (const k of this.path) { if (holder[key] == null) holder[key] = typeof k === 'number' ? [] : {}; holder = holder[key]; key = k; }
    holder[key] = x;
    return true;
  }
  'operator[]'(k) { return new FakeVariant(this.ctx, this.root, [...this.path, k]); }
  set(x) { return this._put(this.ctx.argTypes?.[0] === 'bool' ? !!x : x); }
  as(t) {
    const T = t[0], v = this._get();
    if (/^Json/.test(T)) return this;
    if (T === 'String' || T === 'const char*') return typeof v === 'string' ? v : v === null ? (T === 'String' ? 'null' : null) : JSON.stringify(v);
    if (T === 'float' || T === 'double') return typeof v === 'number' ? v : 0;
    if (T === 'bool') return !!v;
    return typeof v === 'number' ? Math.trunc(v) : v === true ? 1 : 0;
  }
  'operator|'(fallback) { const v = this._get(); return KIND(v) === KIND(fallback) ? v : fallback; }
  'operator bool'() { return this._get() !== null; }
  to(t) { this._put(t[0] === 'JsonArray' ? [] : {}); return this; }
  add(x) { let a = this._get(); if (!Array.isArray(a)) { a = []; this._put(a); } a.push(x); return true; }
  containsKey(k) { const v = this._get(); return !!v && typeof v === 'object' && k in v; }
  size() { const v = this._get(); return Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : 0; }
  *[Symbol.iterator]() {
    const v = this._get();
    if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield this['operator[]'](i);
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) yield new FakePair(this.ctx, k, this['operator[]'](k));
  }
}
class FakePair { constructor(ctx, k, v) { this.k = k; this.v = v; } key() { return this.k; } value() { return this.v; } }
class FakeDoc extends FakeVariant { constructor(ctx) { super(ctx, { v: null }, []); } }
class FakeJsonError { constructor(ctx, code = 0) { this.code_ = code; } c_str() { return ['Ok', 'EmptyInput', 'IncompleteInput', 'InvalidInput'][this.code_]; } 'operator bool'() { return this.code_ !== 0; } }
const VARIANT = { 'operator[]': 'JsonVariant', 'operator|': 'T', 'operator bool': 'bool', set: 'bool', as: 'T', to: 'T', add: 'bool', containsKey: 'bool', size: 'size_t' };
const JSON_FAKE = {
  classes: {
    JsonDocument: spec(FakeDoc, VARIANT, { items: 'JsonPair' }),
    StaticJsonDocument: spec(FakeDoc, VARIANT, { items: 'JsonPair' }),
    JsonVariant: spec(FakeVariant, VARIANT),
    JsonObject: spec(FakeVariant, VARIANT, { items: 'JsonPair' }),
    JsonArray: spec(FakeVariant, VARIANT, { items: 'JsonVariant' }),
    JsonPair: spec(FakePair, { key: 'const char*', value: 'JsonVariant' }),
    DeserializationError: spec(FakeJsonError, { c_str: 'const char*', 'operator bool': 'bool' }),
  },
  functions: {
    deserializeJson: {
      ret: 'DeserializationError',
      fn: (ctx, doc, input) => {
        const s = text(input);
        if (!s.trim()) return new FakeJsonError(ctx, 1);
        try { doc.root.v = JSON.parse(s); return new FakeJsonError(ctx, 0); } catch { return new FakeJsonError(ctx, 3); }
      },
    },
    serializeJson: { ret: 'size_t', refs: [1], fn: (ctx, doc, out) => { const s = JSON.stringify(doc._get()); out.set(out.get() + s); return s.length; } },
  },
  doc: 'fake ArduinoJson',
};

const NET_LIBS = {
  'WiFi.h': WIFI, 'ESP8266WiFi.h': { ...WIFI, doc: 'fake ESP8266 Wi-Fi' },
  'AsyncTCP.h': { doc: 'fake' }, 'ESPAsyncTCP.h': { doc: 'fake' }, 'ESPAsyncWebServer.h': ASYNC,
  'WebServer.h': { classes: { WebServer: spec(FakeWebServer, WEBSERVER_METHODS) }, constants: { HTTP_GET: 1, HTTP_POST: 3 }, doc: 'fake web server' },
  'ESP8266WebServer.h': { classes: { ESP8266WebServer: spec(FakeWebServer, WEBSERVER_METHODS) }, constants: { HTTP_GET: 1, HTTP_POST: 3 }, doc: 'fake ESP8266 web server' },
  'WebSocketsServer.h': WSS,
  'BLEDevice.h': BLE, 'BLEServer.h': { requires: ['BLEDevice.h'], doc: 'fake' }, 'BLEUtils.h': { requires: ['BLEDevice.h'], doc: 'fake' }, 'BLE2902.h': { requires: ['BLEDevice.h'], doc: 'fake' },
  'BluetoothSerial.h': BT,
  'esp_now.h': ESPNOW,
  'ArduinoJson.h': JSON_FAKE,
};
// the real non-wireless libraries (Servo, EEPROM …) plus the fakes
const MOCK_LIBS = { ...LIBS, ...NET_LIBS };

// =====================================================================================================================
// helpers
// =====================================================================================================================
function build(src, { board = ESP, libs = MOCK_LIBS, air = new Air(), mac } = {}) {
  const r = compile(src, { board, libs });
  if (!r.ok) throw new Error(`compile failed:\n${r.errors.map(e => `${e.line}:${e.col} ${e.msg}`).join('\n')}`);
  const hal = createMockHal(board);
  hal.air = air;
  if (mac) hal.macBytes = Uint8Array.from(mac);
  const rt = createRuntime(r.program, hal, { libs });
  return { r, hal, rt, air, warnings: r.warnings };
}
const ok = x => { assert.equal(x.rt.error, null, x.rt.error && `line ${x.rt.error.line}: ${x.rt.error.msg}`); return x; };
// run statements inside setup() and return what was printed
function out(body, { pre = '', board = ESP, us = 2e6, libs } = {}) {
  const x = build(`${pre}\nvoid setup() {\n  Serial.begin(115200);\n${body}\n}\nvoid loop() {}\n`, { board, libs });
  x.rt.runUntil(us);
  ok(x);
  return x.hal.serialOut();
}
const errorsOf = (src, board = ESP, libs = MOCK_LIBS) => compile(src, { board, libs }).errors.map(e => e.msg);
const errOf = (body, opts = {}) => errorsOf(`${opts.pre || ''}\nvoid setup() {\n${body}\n}\nvoid loop() {}\n`, opts.board, opts.libs)[0] || '';
const lines = s => s.split(/\r?\n/).filter(Boolean);
// advance a runtime by `ms` milliseconds of simulated time
const step = (x, ms) => x.rt.runUntil(x.rt.now + ms * 1000);

// =====================================================================================================================
// 1. Features one by one
// =====================================================================================================================
test('lambdas: captures by value, by reference, mixed, init-captures and mutable', () => {
  const o = out(`
  int a = 1, b = 2;
  auto byVal = [=]() { return a + b; };
  auto byRef = [&]() { a += 10; };
  auto mixed = [a, &b]() { b = a * 100; };
  auto none = [](int x, int y) { return x * y; };
  auto counter = [n = 0]() mutable { return ++n; };
  a = 5;
  byRef();
  mixed();
  Serial.println(byVal());
  Serial.println(a);
  Serial.println(b);
  Serial.println(none(6, 7));
  counter(); counter();
  Serial.println(counter());
  auto half = [](float f) { return f / 2; };
  Serial.println(half(5));`);
  assert.deepEqual(lines(o), ['3', '15', '100', '42', '3', '2.50']);
});

test('lambdas: passed to std::function and function-pointer parameters of user functions', () => {
  const o = out(`
  int total = 0;
  forEach(3, [&](int i) { total += i * 10; });
  Serial.println(total);
  Serial.println(apply(4, [](int v) { return v * v; }));
  Callback cb = onEvent;
  later.push_back([]() { Serial.println("later 1"); });
  later.push_back([&total]() { Serial.println(total + 1); });
  for (auto &f : later) f();
  cb(9);`, {
    pre: `#include <functional>
#include <vector>
typedef void (*Callback)(int);
std::vector<std::function<void()>> later;
void onEvent(int v) { Serial.print("event "); Serial.println(v); }
void forEach(int n, std::function<void(int)> fn) { for (int i = 0; i < n; i++) fn(i); }
int apply(int v, int (*f)(int)) { return f(v); }`,
  });
  assert.deepEqual(lines(o), ['30', '16', 'later 1', '31', 'event 9']);
});

test('lambdas: GCC-like errors for captures and conversions', () => {
  assert.match(errOf('int x = 1;\nauto f = []() { return x; };'), /'x' is not captured/);
  assert.match(errOf('int x = 1;\nvoid (*p)() = [x]() { };'), /cannot convert/);
  assert.match(errOf('auto f = [](int a) { if (a) return 1; return 2.5; };'), /inconsistent types 'int' and 'double' deduced for lambda return type/);
  assert.match(errOf('std::function<void(int)> f = [](int a, int b) {};', { pre: '#include <functional>' }), /conversion from .* to non-scalar type/);
});

test('raw string literals: multi-line HTML, PROGMEM, custom delimiters', () => {
  const o = out(`
  Serial.println(strlen(page));
  Serial.print(page);
  Serial.println(R"x(a "quoted" )" b)x");
  String s = R"(C:\\path\\n)";
  Serial.println(s.length());`, {
    pre: `const char page[] PROGMEM = R"rawliteral(
<html>
  <p>%STATE%</p>
</html>
)rawliteral";`,
  });
  assert.deepEqual(o.split('\r\n'), ['33', '\n<html>\n  <p>%STATE%</p>\n</html>\na "quoted" )" b', '9', '']);
});

test('inheritance: virtual dispatch, override, base calls, protected members, virtual destructors', () => {
  const o = out(`
  Shape *shapes[] = { new Circle(1), new Square(2) };
  for (Shape *s : shapes) { Serial.print(s->name()); Serial.print(' '); Serial.println(s->area(), 2); }
  Serial.println(Shape::count);
  for (Shape *s : shapes) delete s;
  Serial.println(Shape::count);
  Square sq(3);
  Shape &ref = sq;
  Serial.println(ref.describe());`, {
    pre: `class Shape {
protected:
  int id;
public:
  static int count;
  Shape() { id = ++count; }
  virtual ~Shape() { count--; Serial.println("~Shape"); }
  virtual float area() const = 0;
  virtual String name() const { return "shape"; }
  String describe() const { return name() + "#" + String(id); }
};
int Shape::count = 0;
class Circle : public Shape {
  float r;
public:
  Circle(float r) : r(r) {}
  float area() const override { return 3.14159f * r * r; }
  String name() const override { return "circle"; }
};
class Square : public Shape {
  float s;
public:
  Square(float s) : s(s) {}
  ~Square() { Serial.println("~Square"); }
  float area() const override { return s * s; }
  String name() const override { return "square:" + Shape::name(); }
};`,
  });
  assert.deepEqual(lines(o), ['circle 3.14', 'square:shape 4.00', '2', '~Shape', '~Square', '~Shape', '0', 'square:shape#1']);
});

test('inheritance: GCC-like errors', () => {
  const pre = 'class A { public: virtual void f() = 0; protected: int p; };\nclass B : public A { public: void f() override {} };\n';
  assert.match(errOf('A a;', { pre }), /cannot declare variable 'a' to be of abstract type 'A'/);
  assert.match(errOf('A *a = new A();', { pre }), /invalid new-expression of abstract class type 'A'/);
  assert.match(errOf('B b; b.p = 1;', { pre }), /'int A::p' is protected within this context/);
  assert.match(errorsOf('class C { public: virtual void g(); };\nclass D : public C { public: void h() override {} };\nvoid setup(){}\nvoid loop(){}')[0], /marked 'override', but does not override/);
  assert.match(errorsOf('class X {}; class Y {};\nclass Z : public X, public Y {};\nvoid setup(){}\nvoid loop(){}')[0], /multiple inheritance/);
  assert.match(errorsOf('struct P { int x; bool operator==(const P &o) const { return x == o.x; } };\nvoid setup(){}\nvoid loop(){}')[0], /operator overloading is not supported in this simulator: write a normal method/);
});

test('library callback classes: the library calls the sketch override, also through a further-derived class', () => {
  const air = new Air();
  const x = build(`#include <BLEDevice.h>
int writes = 0;
class Base : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override { writes++; Serial.println(c->getValue().c_str()); }
};
class Loud : public Base {
  void onWrite(BLECharacteristic *c) override { Serial.print("loud "); Base::onWrite(c); }
};
class Conn : public BLEServerCallbacks {
  void onConnect(BLEServer *s) { Serial.println("hello"); }
};
BLECharacteristic *ch;
void setup() {
  Serial.begin(115200);
  BLEDevice::init("cb");
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new Conn());
  ch = server->createService("180A")->createCharacteristic("2A00", BLECharacteristic::PROPERTY_WRITE);
  ch->setCallbacks(new Loud());
}
void loop() { delay(10); }`, { air });
  step(x, 400);
  air.ble.server.$connect();
  air.ble.server.services[0].chars[0].$write('LED=1');
  step(x, 50);
  ok(x);
  assert.deepEqual(lines(x.hal.serialOut()), ['hello', 'loud LED=1']);
});

test('new / delete and -> on objects, double delete and wrong delete are caught', () => {
  const o = out(`
  Node *head = nullptr;
  for (int i = 1; i <= 3; i++) { Node *n = new Node; n->v = i * 10; n->next = head; head = n; }
  int sum = 0;
  for (Node *p = head; p != nullptr; p = p->next) sum += p->v;
  Serial.println(sum);
  while (head) { Node *n = head->next; delete head; head = n; }
  Serial.println(head == nullptr);`, { pre: 'struct Node { int v; Node *next; };' });
  assert.deepEqual(lines(o), ['60', '1']);
  const x = build('struct T { int a; };\nvoid setup() { T *t = new T; delete t; delete t; }\nvoid loop() {}');
  x.rt.runUntil(1e6);
  assert.match(x.rt.error.msg, /deleted twice \(double free\)/);
  assert.match(errOf('int v = 3; delete v;'), /type 'int' argument given to 'delete', expected pointer/);
});

test('std::string: common API and conversions to and from String / const char*', () => {
  const o = out(`
  std::string s = "speed:120;dir:L";
  size_t p = s.find(';');
  std::string first = s.substr(0, p);
  int speed = std::stoi(first.substr(first.find(':') + 1));
  Serial.println(speed + 1);
  Serial.println(s.substr(p + 1).c_str());
  s.replace(0, 5, "SPEED");
  Serial.println(s.c_str());
  String arduino = String(s.c_str());
  std::string back = arduino.c_str();
  back += '!';
  Serial.println(back.size());
  Serial.println(back.find("zz") == std::string::npos ? "npos" : "found");
  const char *raw = back.c_str();
  Serial.println(strlen(raw));
  Serial.println(std::to_string(3.5).c_str());
  Serial.println(s.empty() ? "empty" : s.front() == 'S' ? "S first" : "?");`, { pre: '#include <string>' });
  assert.deepEqual(lines(o), ['121', 'dir:L', 'SPEED:120;dir:L', '16', 'npos', '16', '3.500000', 'S first']);
  assert.match(errOf('std::string s = "a"; String t = s;', { pre: '#include <string>' }), /conversion from 'std::string'.*to non-scalar type 'String' requested/);
  assert.match(errOf('std::string s = "a"; Serial.println(s);', { pre: '#include <string>' }), /c_str\(\)/);
  assert.match(errorsOf('#include <string>\nvoid setup(){}\nvoid loop(){}', UNO)[0], /no C\+\+ standard library/);
  const x = build('#include <string>\nvoid setup() { std::string s = "abc"; s.substr(9); }\nvoid loop() {}');
  x.rt.runUntil(1e6);
  assert.match(x.rt.error.msg, /std::out_of_range/);
});

test('std::vector: push_back, size, [], at, clear, erase/insert, range-for and std::sort', () => {
  const o = out(`
  std::vector<int> v;
  for (int i = 5; i > 0; i--) v.push_back(i * 3);
  Serial.println(v.size());
  v[0] = 100;
  std::sort(v.begin(), v.end());
  for (int x : v) { Serial.print(x); Serial.print(' '); }
  Serial.println();
  v.erase(v.begin());
  v.insert(v.begin() + 1, 7);
  for (size_t i = 0; i < v.size(); i++) { Serial.print(v[i]); Serial.print(','); }
  Serial.println();
  std::vector<Pt> pts = {{1, 2}, {3, 4}};
  pts.push_back({5, 6});
  for (Pt &p : pts) p.x *= 10;
  for (Pt p : pts) p.y = 0;
  Serial.println(pts[2].x + pts[2].y);
  v.clear();
  Serial.println(v.empty());`, { pre: '#include <vector>\n#include <algorithm>\nstruct Pt { int x, y; };' });
  assert.deepEqual(lines(o), ['5', '3 6 9 12 100 ', '6,7,9,12,100,', '56', '1']);
  const x = build('#include <vector>\nvoid setup() { std::vector<int> v(2); Serial.begin(9600); Serial.println(v.at(5)); }\nvoid loop() {}');
  x.rt.runUntil(1e6);
  assert.match(x.rt.error.msg, /std::out_of_range from vector::at: index 5/);
  assert.match(errorsOf('#include <vector>\nvoid setup(){}\nvoid loop(){}', UNO)[0], /vector: No such file or directory/);
});

test('using namespace std: unqualified vector / string / to_string / swap, temporaries, nested vectors, references into a vector', () => {
  const o = out(`
  vector<string> names = {"ana", "bo"};
  for (string &n : names) n += "!";
  swap(names[0], names[1]);
  for (const string &n : names) Serial.println(greet(n).c_str());
  vector<vector<int>> grid(2, vector<int>(3, 7));
  grid[1][2] = stoi(to_string(9));
  grid[0][0] = 1;
  Serial.println(grid[1][2] + grid[0][0] + grid[1][0]);
  vector<int> v = vector<int>(4);
  Serial.println(v.size());`, { pre: '#include <vector>\n#include <string>\nusing namespace std;\nstring greet(const string &n) { return "hi " + n; }' });
  assert.deepEqual(lines(o), ['hi bo!', 'hi ana!', '17', '4']);
});

test('range-based for over arrays: by value copies, by reference changes the array', () => {
  const o = out(`
  int a[] = {1, 2, 3};
  for (int x : a) x *= 2;
  for (int &x : a) x += 1;
  for (auto x : a) Serial.print(x);
  Serial.println();
  const char *names[] = {"ab", "cd"};
  for (const char *n : names) Serial.print(n);
  Serial.println();
  for (char c : String("hey")) Serial.print((int)c);
  Serial.println();`);
  assert.deepEqual(lines(o), ['234', 'abcd', '10410112' + '1']);
});

test('enum class and static class members', () => {
  const o = out(`
  State s = State::Run;
  switch (s) { case State::Idle: Serial.println("idle"); break; case State::Run: Serial.println("run"); break; }
  Serial.println((int)State::Error);
  Counter a, b;
  a.hit(); b.hit(); b.hit();
  Serial.println(Counter::total);
  Serial.println(Counter::twice());`, {
    pre: `enum class State : uint8_t { Idle, Run, Error = 9 };
class Counter { public: static int total; void hit() { total++; } static int twice() { return total * 2; } };
int Counter::total = 0;`,
  });
  assert.deepEqual(lines(o), ['run', '9', '3', '6']);
  assert.match(errOf('State s = 1;', { pre: 'enum class State { A, B };' }), /cannot convert 'int' to 'State'/);
  const errs = errorsOf(`class C { public: int x = 1; int get() { return x; } static int bad() { return x + get(); } };
void setup() {}
void loop() {}`);
  assert.deepEqual(errs, ["invalid use of member 'C::x' in static member function", "cannot call member function 'int C::get()' without object"]);
});

test('function pointers as library callbacks: both ESP-NOW receive signatures', () => {
  const air = new Air();
  const recv2 = build(`#include <esp_now.h>
#include <WiFi.h>
void OnDataRecv(const uint8_t *mac, const uint8_t *data, int len) {
  Serial.printf("2.x from %02X len %d first %c\\n", mac[5], len, data[0]);
}
void setup() { Serial.begin(115200); WiFi.mode(WIFI_STA); esp_now_init(); esp_now_register_recv_cb(OnDataRecv); }
void loop() {}`, { air, mac: [1, 1, 1, 1, 1, 0x22] });
  const recv3 = build(`#include <esp_now.h>
#include <WiFi.h>
void OnDataRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  Serial.printf("3.x from %02X len %d\\n", info->src_addr[5], len);
}
void setup() { Serial.begin(115200); WiFi.mode(WIFI_STA); esp_now_init(); esp_now_register_recv_cb(esp_now_recv_cb_t(OnDataRecv)); }
void loop() {}`, { air, mac: [1, 1, 1, 1, 1, 0x33] });
  const send = build(`#include <esp_now.h>
#include <WiFi.h>
uint8_t a[] = {1, 1, 1, 1, 1, 0x22}, b[] = {1, 1, 1, 1, 1, 0x33};
void setup() { WiFi.mode(WIFI_STA); esp_now_init(); esp_now_send(a, (const uint8_t *)"hi", 2); esp_now_send(b, (const uint8_t *)"xyz", 3); }
void loop() {}`, { air, mac: [1, 1, 1, 1, 1, 0x44] });
  for (const x of [recv2, recv3]) x.rt.runUntil(350000);
  send.rt.runUntil(400000);
  for (const x of [recv2, recv3]) x.rt.runUntil(450000);
  assert.deepEqual(lines(ok(recv2).hal.serialOut()), ['2.x from 44 len 2 first h']);
  assert.deepEqual(lines(ok(recv3).hal.serialOut()), ['3.x from 44 len 3']);
});

test('struct layout per board: sizeof, byte views, memcpy round trip, arrays of structs', () => {
  const pre = `struct Msg { char tag; int32_t n; float f; bool on; uint16_t w; };`;
  const body = `
  Msg m = {'A', 70000, 1.5, true, 513};
  Serial.println(sizeof(Msg));
  uint8_t *p = (uint8_t *)&m;
  for (size_t i = 0; i < sizeof(m); i++) { Serial.print(p[i], HEX); Serial.print(' '); }
  Serial.println();
  uint8_t buf[sizeof(Msg)];
  memcpy(buf, &m, sizeof(m));
  Msg copy;
  memcpy(&copy, buf, sizeof(copy));
  Serial.println(copy.n + copy.w);
  Serial.println(copy.f, 1);
  Msg table[3];
  table[1].n = 42;
  Serial.println(sizeof(table));
  memcpy(&table[2], &table[1], sizeof(Msg));
  Serial.println(table[2].n);`;
  // AVR packs (no padding, int32_t 4 bytes); the ESP32 aligns n and f to 4 and pads the end
  assert.deepEqual(lines(out(body, { pre, board: UNO })), ['12', '41 70 11 1 0 0 0 C0 3F 1 1 2 ', '70513', '1.5', '36', '42']);
  assert.deepEqual(lines(out(body, { pre })), ['16', '41 0 0 0 70 11 1 0 0 0 C0 3F 1 0 1 2 ', '70513', '1.5', '48', '42']);
});

test('EEPROM.put / get of a struct through the real EEPROM library', () => {
  const o = out(`
  EEPROM.begin(64);
  Settings s = {7, -300, 0.25f, "bot"};
  EEPROM.put(4, s);
  EEPROM.commit();
  Settings r;
  EEPROM.get(4, r);
  Serial.printf("%d %d %.2f %s\\n", r.version, r.trim, r.gain, r.name);
  Serial.println(EEPROM.read(4));`, { pre: '#include <EEPROM.h>\nstruct Settings { uint8_t version; int16_t trim; float gain; char name[6]; };' });
  assert.deepEqual(lines(o), ['7 -300 0.25 bot', '7']);
});

test('ArduinoJson shapes: doc["k"].as<T>(), | defaults, implicit conversions, assignment, iteration', () => {
  const o = out(`
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, "{\\"cmd\\":\\"go\\",\\"speed\\":120,\\"pos\\":[10,20],\\"gain\\":0.5}");
  if (err) Serial.println("bad");
  int speed = doc["speed"];
  int missing = doc["turn"] | -1;
  const char *cmd = doc["cmd"] | "stop";
  float gain = doc["gain"].as<float>();
  Serial.printf("%d %d %s %.1f\\n", speed, missing, cmd, gain);
  if (doc["cmd"] == "go") Serial.println("going");
  if (!doc["nothing"]) Serial.println("no nothing");
  for (JsonVariant v : doc["pos"].as<JsonArray>()) Serial.print(v.as<int>());
  Serial.println();
  JsonDocument reply;
  reply["ok"] = true;
  reply["speed"] = speed * 2;
  String outText;
  serializeJson(reply, outText);
  Serial.println(outText);
  DeserializationError e2 = deserializeJson(doc, "{oops");
  Serial.println(e2.c_str());`, { pre: '#include <ArduinoJson.h>' });
  assert.deepEqual(lines(o), ['120 -1 go 0.5', 'going', 'no nothing', '1020', '{"ok":true,"speed":240}', 'InvalidInput']);
  assert.match(errOf('JsonDocument d; int x = d["a"].as();', { pre: '#include <ArduinoJson.h>' }), /as\(\) needs a type in < >/);
});

test('sscanf with GCC -Wformat checks', () => {
  const o = out(`
  int x, y; float f; char name[8];
  int n = sscanf("X:12,Y:-40", "X:%d,Y:%d", &x, &y);
  Serial.println(n * 1000 + x + y);
  n = sscanf("arm 2.5", "%7s %f", name, &f);
  Serial.printf("%d %s %.1f\\n", n, name, f);
  Serial.println(sscanf("", "%d", &x));`);
  assert.deepEqual(lines(o), ['1972', '2 arm 2.5', '-1']);
  const w = compile('void setup() { int x; sscanf("1", "%d", x); }\nvoid loop() {}', { board: ESP, libs: {} }).warnings.map(v => v.msg);
  assert.match(w.join('\n'), /format '%d' expects argument of type 'int\*', but argument 3 has type 'int'.*&x/);
});

// ---------- phase-1 gaps ----------
// =====================================================================================================================
// 2. Corpus: tutorial-style sketches, mock HAL + fake wireless libraries
// =====================================================================================================================
const CORPUS = {
  async_led_page: { board: ESP, src: `#include <WiFi.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
const char* ssid = "LabNet";
const char* password = "robotics123";
const int ledPin = 2;
String ledState;
AsyncWebServer server(80);
const char index_html[] PROGMEM = R"rawliteral(
<!DOCTYPE HTML><html><body>
<h2>ESP Web Server</h2>
<p>LED is %STATE%</p>
<a href="/on">ON</a> <a href="/off">OFF</a>
</body></html>)rawliteral";
String processor(const String& var) {
  if (var == "STATE") {
    ledState = digitalRead(ledPin) ? "ON" : "OFF";
    return ledState;
  }
  return String();
}
void setup() {
  Serial.begin(115200);
  pinMode(ledPin, OUTPUT);
  WiFi.begin(ssid, password);
  while (WiFi.status() != WL_CONNECTED) { delay(100); Serial.print("."); }
  Serial.println();
  Serial.println(WiFi.localIP());
  server.on("/", HTTP_GET, [](AsyncWebServerRequest *request) { request->send_P(200, "text/html", index_html, processor); });
  server.on("/on", HTTP_GET, [](AsyncWebServerRequest *request) { digitalWrite(ledPin, HIGH); request->send_P(200, "text/html", index_html, processor); });
  server.on("/off", HTTP_GET, [](AsyncWebServerRequest *request) { digitalWrite(ledPin, LOW); request->send_P(200, "text/html", index_html, processor); });
  server.begin();
}
void loop() {}`,
    check(x) {
      step(x, 1200);
      const srv = x.air.http.get(80);
      const a = srv.$request('/on'); step(x, 20);
      const b = srv.$request('/off'); step(x, 20);
      assert.match(a.res.body, /LED is ON/); assert.match(b.res.body, /LED is OFF/);
      assert.match(x.hal.serialOut(), /192\.168\.1\.40/);
    } },
  async_slider_params: { board: ESP, src: `#include <WiFi.h>
#include <ESPAsyncWebServer.h>
AsyncWebServer server(80);
String sliderValue = "0";
const char* PARAM_INPUT = "value";
void setup() {
  Serial.begin(115200);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(500);
  server.on("/slider", HTTP_GET, [] (AsyncWebServerRequest *request) {
    String inputMessage;
    if (request->hasParam(PARAM_INPUT)) {
      inputMessage = request->getParam(PARAM_INPUT)->value();
      sliderValue = inputMessage;
      ledcWrite(0, sliderValue.toInt());
    } else inputMessage = "No message sent";
    Serial.println(inputMessage);
    request->send(200, "text/plain", "OK");
  });
  server.onNotFound([](AsyncWebServerRequest *request) { request->send(404, "text/plain", "Not found"); });
  ledcSetup(0, 5000, 8);
  ledcAttachPin(2, 0);
  server.begin();
}
void loop() {}`,
    check(x) {
      step(x, 1500);
      const srv = x.air.http.get(80);
      const a = srv.$request('/slider?value=128'); const b = srv.$request('/nope'); step(x, 20);
      assert.equal(a.res.body, 'OK'); assert.equal(b.res.code, 404);
      assert.deepEqual(lines(x.hal.serialOut()), ['128']);
    } },
  async_websocket: { board: ESP, src: `#include <WiFi.h>
#include <ESPAsyncWebServer.h>
AsyncWebServer server(80);
AsyncWebSocket ws("/ws");
bool ledState = 0;
void notifyClients() { ws.textAll(String(ledState)); }
void handleWebSocketMessage(void *arg, uint8_t *data, size_t len) {
  AwsFrameInfo *info = (AwsFrameInfo*)arg;
  if (info->final && info->index == 0 && info->len == len && info->opcode == WS_TEXT) {
    data[len] = 0;
    if (strcmp((char*)data, "toggle") == 0) { ledState = !ledState; notifyClients(); }
  }
}
void onEvent(AsyncWebSocket *server, AsyncWebSocketClient *client, AwsEventType type, void *arg, uint8_t *data, size_t len) {
  switch (type) {
    case WS_EVT_CONNECT: Serial.printf("WebSocket client #%u connected\\n", client->id()); break;
    case WS_EVT_DISCONNECT: Serial.printf("WebSocket client #%u disconnected\\n", client->id()); break;
    case WS_EVT_DATA: handleWebSocketMessage(arg, data, len); break;
    default: break;
  }
}
void setup() {
  Serial.begin(115200);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  ws.onEvent(onEvent);
  server.addHandler(&ws);
  server.begin();
}
void loop() { ws.cleanupClients(); digitalWrite(2, ledState); }`,
    check(x) {
      step(x, 1000);
      const ws = x.air.http.get(80).sockets[0];
      const c = ws.$connect(); step(x, 10);
      ws.$text(c, 'toggle'); step(x, 10);
      ws.$text(c, 'toggle'); ws.$text(c, 'noise'); step(x, 10);
      assert.deepEqual(ws.sent, ['1', '0']);
      assert.deepEqual(lines(x.hal.serialOut()), ['WebSocket client #1 connected']);
    } },
  webserver_handlers: { board: ESP, src: `#include <WiFi.h>
#include <WebServer.h>
WebServer server(80);
int motorSpeed = 0;
void handleRoot() {
  String html = "<h1>Robot</h1><p>Speed: " + String(motorSpeed) + "</p>";
  server.send(200, "text/html", html);
}
void handleSpeed() {
  if (!server.hasArg("v")) { server.send(400, "text/plain", "missing v"); return; }
  motorSpeed = constrain(server.arg("v").toInt(), 0, 255);
  server.send(200, "text/plain", String(motorSpeed));
}
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(250);
  server.on("/", handleRoot);
  server.on("/speed", HTTP_GET, handleSpeed);
  server.onNotFound([]() { server.send(404, "text/plain", "Not found: " + server.uri()); });
  server.begin();
}
void loop() { server.handleClient(); delay(2); }`,
    check(x) {
      step(x, 1000);
      const srv = x.air.http.get(80);
      const r = ['/speed?v=300', '/', '/speed', '/x'].map(u => srv.$request(u));
      step(x, 30);
      assert.deepEqual(r.map(q => `${q.res.code} ${q.res.body}`), ['200 255', '200 <h1>Robot</h1><p>Speed: 255</p>', '400 missing v', '404 Not found: /x']);
    } },
  esp8266_relay_server: { board: ESP8266, src: `#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
ESP8266WebServer server(80);
const int relayPin = 5;
bool relayOn = false;
void setup() {
  Serial.begin(115200);
  pinMode(relayPin, OUTPUT);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) { delay(500); }
  Serial.print("IP: "); Serial.println(WiFi.localIP());
  server.on("/", []() { server.send(200, "text/html", relayOn ? "<b>ON</b>" : "<b>OFF</b>"); });
  server.on("/toggle", [&]() { relayOn = !relayOn; digitalWrite(relayPin, relayOn); server.send(200, "text/plain", relayOn ? "on" : "off"); });
  server.begin();
}
void loop() { server.handleClient(); }`,
    check(x) {
      step(x, 1500);
      const srv = x.air.http.get(80);
      const r = ['/toggle', '/'].map(u => srv.$request(u));
      step(x, 10);
      assert.deepEqual(r.map(q => q.res.body), ['on', '<b>ON</b>']);
      assert.equal(x.hal.pins[5].level ?? x.hal.digitalRead(5), 1);
    } },
  websockets_joystick: { board: ESP, src: `#include <WiFi.h>
#include <WebSocketsServer.h>
WebSocketsServer webSocket = WebSocketsServer(81);
int joyX = 0, joyY = 0;
void webSocketEvent(uint8_t num, WStype_t type, uint8_t *payload, size_t length) {
  switch (type) {
    case WStype_DISCONNECTED: Serial.printf("[%u] Disconnected!\\n", num); break;
    case WStype_CONNECTED: {
      IPAddress ip = webSocket.remoteIP(num);
      Serial.printf("[%u] Connected from %d.%d.%d.%d\\n", num, ip[0], ip[1], ip[2], ip[3]);
      webSocket.sendTXT(num, "Connected");
      break;
    }
    case WStype_TEXT:
      if (sscanf((char *)payload, "X:%d,Y:%d", &joyX, &joyY) == 2) Serial.printf("joy %d %d\\n", joyX, joyY);
      webSocket.broadcastTXT(payload, length);
      break;
    default: break;
  }
}
void setup() {
  Serial.begin(115200);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  webSocket.begin();
  webSocket.onEvent(webSocketEvent);
}
void loop() { webSocket.loop(); }`,
    check(x) {
      step(x, 1000);
      const s = x.air.wss.get(81);
      s.$event(0, 2); s.$event(0, 3, 'X:12,Y:-40'); s.$event(0, 1);
      step(x, 10);
      assert.deepEqual(lines(x.hal.serialOut()), ['[0] Connected from 192.168.1.77', 'joy 12 -40', '[0] Disconnected!']);
      assert.deepEqual(s.sent, [[0, 'Connected'], ['all', 'X:12,Y:-40']]);
    } },
  ble_server_notify: { board: ESP, src: `#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#define SERVICE_UUID        "4fafc201-1fb5-459e-8fcc-c5c9c331914b"
#define CHARACTERISTIC_UUID "beb5483e-36e1-4688-b7a5-ea07361b26a8"
BLEServer* pServer = NULL;
BLECharacteristic* pCharacteristic = NULL;
bool deviceConnected = false;
uint32_t value = 0;
class MyServerCallbacks: public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) { deviceConnected = true; }
  void onDisconnect(BLEServer* pServer) { deviceConnected = false; }
};
class MyCallbacks: public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *pCharacteristic) {
    std::string rxValue = pCharacteristic->getValue();
    if (rxValue.length() > 0) {
      Serial.print("Received Value: ");
      for (int i = 0; i < rxValue.length(); i++) Serial.print(rxValue[i]);
      Serial.println();
    }
  }
};
void setup() {
  Serial.begin(115200);
  BLEDevice::init("ESP32");
  pServer = BLEDevice::createServer();
  pServer->setCallbacks(new MyServerCallbacks());
  BLEService *pService = pServer->createService(SERVICE_UUID);
  pCharacteristic = pService->createCharacteristic(CHARACTERISTIC_UUID,
    BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_NOTIFY);
  pCharacteristic->setCallbacks(new MyCallbacks());
  pCharacteristic->addDescriptor(new BLE2902());
  pService->start();
  BLEAdvertising *pAdvertising = BLEDevice::getAdvertising();
  pAdvertising->addServiceUUID(SERVICE_UUID);
  BLEDevice::startAdvertising();
  Serial.println("Waiting a client connection to notify...");
}
void loop() {
  if (deviceConnected) {
    pCharacteristic->setValue((uint8_t*)&value, 4);
    pCharacteristic->notify();
    value++;
    delay(100);
  }
}`,
    check(x) {
      step(x, 500);
      const b = x.air.ble;
      assert.equal(b.name, 'ESP32'); assert.ok(b.advertising);
      b.server.$connect(); step(x, 350);
      const ch = b.server.services[0].chars[0];
      ch.$write('hello'); step(x, 20);
      assert.deepEqual(ch.notified.slice(0, 3), [[0, 0, 0, 0], [1, 0, 0, 0], [2, 0, 0, 0]]);
      assert.deepEqual(lines(x.hal.serialOut()), ['Waiting a client connection to notify...', 'Received Value: hello']);
    } },
  ble_uart_arm: { board: ESP, src: `#include <BLEDevice.h>
#include <BLEServer.h>
#include <ESP32Servo.h>
#define SERVICE_UUID           "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define CHARACTERISTIC_UUID_RX "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"
#define CHARACTERISTIC_UUID_TX "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"
Servo base, shoulder;
BLECharacteristic *pTx;
class RxCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override {
    std::string v = c->getValue();
    if (v.size() < 2) return;
    char joint = v[0];
    int angle = atoi(v.substr(1).c_str());
    if (joint == 'B') base.write(angle);
    else if (joint == 'S') shoulder.write(angle);
    std::string reply = "ok " + v;
    pTx->setValue(reply.c_str());
    pTx->notify();
  }
};
void setup() {
  base.attach(13); shoulder.attach(12);
  BLEDevice::init("ArmBLE");
  BLEServer *server = BLEDevice::createServer();
  BLEService *svc = server->createService(SERVICE_UUID);
  pTx = svc->createCharacteristic(CHARACTERISTIC_UUID_TX, BLECharacteristic::PROPERTY_NOTIFY);
  BLECharacteristic *rx = svc->createCharacteristic(CHARACTERISTIC_UUID_RX, BLECharacteristic::PROPERTY_WRITE);
  rx->setCallbacks(new RxCallbacks());
  svc->start();
  server->getAdvertising()->start();
}
void loop() { delay(20); }`,
    check(x) {
      step(x, 500);
      const [tx, rx] = x.air.ble.server.services[0].chars;
      rx.$write('B120'); step(x, 30); rx.$write('S45'); step(x, 30);
      assert.deepEqual(tx.notified.map(b => String.fromCharCode(...b)), ['ok B120', 'ok S45']);
      assert.ok(Math.abs(x.hal.servos[13] - (544 + 120 * (2400 - 544) / 180)) < 25, `base pulse ${x.hal.servos[13]}`);
    } },
  bt_command_parser: { board: ESP, src: `#include "BluetoothSerial.h"
#if !defined(CONFIG_BT_ENABLED) || !defined(CONFIG_BLUEDROID_ENABLED)
#error Bluetooth is not enabled! Please run \`make menuconfig\` to and enable it
#endif
BluetoothSerial SerialBT;
String cmd = "";
int speedVal = 100;
void handle(const String &c) {
  if (c == "F") Serial.println("forward");
  else if (c == "S") Serial.println("stop");
  else if (c.startsWith("V")) { speedVal = c.substring(1).toInt(); SerialBT.println("speed " + String(speedVal)); }
  else SerialBT.println("unknown: " + c);
}
void setup() {
  Serial.begin(115200);
  SerialBT.begin("RoboCar");
}
void loop() {
  while (SerialBT.available()) {
    char ch = SerialBT.read();
    if (ch == '\\n') { cmd.trim(); if (cmd.length()) handle(cmd); cmd = ""; }
    else cmd += ch;
  }
  delay(20);
}`,
    check(x) {
      step(x, 400);
      x.air.spp.$send('F\nV150\nXYZ\nS\n'); step(x, 50);
      assert.deepEqual(lines(x.hal.serialOut()), ['forward', 'stop']);
      assert.equal(x.air.spp.out, 'speed 150\r\nunknown: XYZ\r\n');
    } },
  bt_car_switch: { board: ESP, src: `#include <BluetoothSerial.h>
BluetoothSerial SerialBT;
const int IN1 = 26, IN2 = 27;
char command;
void drive(int a, int b) { digitalWrite(IN1, a); digitalWrite(IN2, b); }
void setup() { pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT); SerialBT.begin("ESP32car"); }
void loop() {
  if (SerialBT.available()) {
    command = SerialBT.read();
    switch (command) {
      case 'F': drive(HIGH, LOW); break;
      case 'B': drive(LOW, HIGH); break;
      default: drive(LOW, LOW);
    }
    SerialBT.write(command);
  }
}`,
    check(x) {
      step(x, 400);
      x.air.spp.$send('F'); step(x, 5);
      assert.deepEqual([x.hal.digitalRead(26), x.hal.digitalRead(27)], [1, 0]);
      x.air.spp.$send('B'); step(x, 5);
      assert.deepEqual([x.hal.digitalRead(26), x.hal.digitalRead(27)], [0, 1]);
      assert.equal(x.air.spp.out, 'FB');
    } },
  json_command: { board: ESP, src: `#include <ArduinoJson.h>
String line;
void handleJson(const String &text) {
  StaticJsonDocument<200> doc;
  DeserializationError error = deserializeJson(doc, text);
  if (error) { Serial.print("deserializeJson() failed: "); Serial.println(error.c_str()); return; }
  const char* cmd = doc["cmd"] | "none";
  int speed = doc["speed"] | 0;
  bool lights = doc["lights"];
  Serial.printf("cmd=%s speed=%d lights=%d\\n", cmd, speed, lights);
  JsonDocument reply;
  reply["ack"] = cmd;
  reply["speed"] = speed;
  String outText;
  serializeJson(reply, outText);
  Serial.println(outText);
}
void setup() { Serial.begin(115200); }
void loop() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\\n') { handleJson(line); line = ""; } else line += c;
  }
}`,
    check(x) {
      step(x, 400);
      x.hal.serialIn('{"cmd":"fwd","speed":180,"lights":true}\n{"cmd":}\n');
      step(x, 100);
      assert.deepEqual(lines(x.hal.serialOut()), ['cmd=fwd speed=180 lights=1', '{"ack":"fwd","speed":180}', 'deserializeJson() failed: InvalidInput']);
    } },
  json_sensor_report: { board: ESP, src: `#include <ArduinoJson.h>
#include <vector>
std::vector<float> samples = {21.5, 22.0, 22.5};
void setup() {
  Serial.begin(115200);
  JsonDocument doc;
  doc["sensor"] = "temp";
  JsonArray data = doc["data"].to<JsonArray>();
  for (float s : samples) data.add(s);
  doc["count"] = samples.size();
  String json;
  serializeJson(doc, json);
  Serial.println(json);
  JsonDocument back;
  deserializeJson(back, json);
  float sum = 0;
  for (JsonVariant v : back["data"].as<JsonArray>()) sum += v.as<float>();
  Serial.println(sum / back["count"].as<int>(), 2);
  for (JsonPair kv : back.as<JsonObject>()) { Serial.print(kv.key()); Serial.print(' '); }
  Serial.println();
}
void loop() {}`,
    check(x) {
      step(x, 400);
      assert.deepEqual(lines(x.hal.serialOut()), ['{"sensor":"temp","data":[21.5,22,22.5],"count":3}', '22.00', 'sensor data count ']);
    } },
  arm_vector_servos: { board: ESP, src: `#include <ESP32Servo.h>
#include <vector>
#include <algorithm>
struct Joint { const char *name; int pin; int target; };
std::vector<Joint> joints = { {"base", 13, 90}, {"shoulder", 12, 60}, {"elbow", 14, 120}, {"gripper", 27, 30} };
std::vector<Servo> servos;
void moveAll(std::vector<int> targets) {
  for (size_t i = 0; i < servos.size() && i < targets.size(); i++) servos[i].write(targets[i]);
}
void setup() {
  Serial.begin(115200);
  servos.resize(joints.size());
  for (size_t i = 0; i < joints.size(); i++) servos[i].attach(joints[i].pin, 500, 2400);
  std::vector<int> t;
  for (const Joint &j : joints) t.push_back(j.target);
  moveAll(t);
  std::sort(joints.begin(), joints.end(), [](const Joint &a, const Joint &b) { return a.target < b.target; });
  for (auto &j : joints) { Serial.print(j.name); Serial.print(' '); }
  Serial.println();
  Serial.println(servos.size());
}
void loop() {}`,
    check(x) {
      step(x, 400);
      assert.deepEqual(lines(x.hal.serialOut()), ['gripper shoulder base elbow ', '4']);
      assert.ok(Math.abs(x.hal.servos[14] - (500 + 120 * 1900 / 180)) < 25, `elbow pulse ${x.hal.servos[14]}`);
    } },
  robot_classes: { board: ESP, src: `#include <vector>
class Actuator {
public:
  explicit Actuator(const char *n) : name(n) {}
  virtual ~Actuator() {}
  virtual void set(int v) = 0;
  virtual String status() const { return String(name) + "=" + String(value); }
protected:
  const char *name;
  int value = 0;
};
class Motor : public Actuator {
  int pin;
public:
  Motor(const char *n, int p) : Actuator(n), pin(p) { pinMode(pin, OUTPUT); }
  void set(int v) override { value = constrain(v, -255, 255); analogWrite(pin, abs(value)); }
};
class Led : public Actuator {
  int pin;
public:
  Led(int p) : Actuator("led"), pin(p) { pinMode(pin, OUTPUT); }
  void set(int v) override { value = v ? 1 : 0; digitalWrite(pin, value); }
  String status() const override { return value ? "led on" : "led off"; }
};
std::vector<Actuator*> parts;
void setup() {
  Serial.begin(115200);
  parts.push_back(new Motor("left", 25));
  parts.push_back(new Motor("right", 26));
  parts.push_back(new Led(2));
  int v = 300;
  for (Actuator *a : parts) a->set(v -= 100);
  for (auto *a : parts) Serial.println(a->status());
  for (auto *a : parts) delete a;
  parts.clear();
}
void loop() {}`,
    check(x) {
      step(x, 400);
      assert.deepEqual(lines(x.hal.serialOut()), ['left=200', 'right=100', 'led off']);
    } },
  std_string_parser: { board: ESP, src: `#include <string>
#include <vector>
std::vector<std::string> split(const std::string &s, char sep) {
  std::vector<std::string> parts;
  size_t start = 0, pos;
  while ((pos = s.find(sep, start)) != std::string::npos) { parts.push_back(s.substr(start, pos - start)); start = pos + 1; }
  parts.push_back(s.substr(start));
  return parts;
}
void setup() {
  Serial.begin(115200);
  std::string msg = "M,120,-45,ON";
  auto p = split(msg, ',');
  Serial.println(p.size());
  int a = std::stoi(p[1]), b = std::stoi(p[2]);
  Serial.println(a + b);
  if (p[3] == "ON") Serial.println("lights");
  std::string joined;
  for (const auto &s : p) joined += s + "|";
  Serial.println(joined.c_str());
}
void loop() {}`,
    check(x) {
      step(x, 400);
      assert.deepEqual(lines(x.hal.serialOut()), ['4', '75', 'lights', 'M|120|-45|ON|']);
    } },
  callback_table: { board: ESP, src: `#include <functional>
typedef void (*CommandFn)(int);
struct Command { char key; CommandFn fn; };
int speed = 0;
void faster(int n) { speed += n; }
void slower(int n) { speed -= n; }
Command table[] = { {'+', faster}, {'-', slower} };
std::function<void(const char*)> logger = [](const char *m) { Serial.println(m); };
void runCommand(char c, int n) {
  for (auto &cmd : table) if (cmd.key == c) { cmd.fn(n); return; }
  logger("unknown command");
}
void setup() {
  Serial.begin(115200);
  runCommand('+', 10); runCommand('+', 5); runCommand('-', 3); runCommand('?', 1);
  Serial.println(speed);
  int calls = 0;
  logger = [&calls](const char *m) { calls++; Serial.print("log: "); Serial.println(m); };
  runCommand('x', 0);
  Serial.println(calls);
}
void loop() {}`,
    check(x) {
      step(x, 400);
      assert.deepEqual(lines(x.hal.serialOut()), ['unknown command', '12', 'log: unknown command', '1']);
    } },
  eeprom_settings: { board: ESP, src: `#include <EEPROM.h>
#define EEPROM_SIZE 64
struct Settings { uint32_t magic; uint8_t mode; float offsets[3]; char name[10]; };
Settings settings;
void setup() {
  Serial.begin(115200);
  EEPROM.begin(EEPROM_SIZE);
  EEPROM.get(0, settings);
  if (settings.magic != 0xC0FFEE) {
    Serial.println("first boot");
    settings = { 0xC0FFEE, 2, {0.5, -1.25, 3.0}, "arm-1" };
    EEPROM.put(0, settings);
    EEPROM.commit();
  }
  Settings check;
  EEPROM.get(0, check);
  Serial.printf("%s mode %d off %.2f size %d\\n", check.name, check.mode, check.offsets[1], (int)sizeof(Settings));
}
void loop() {}`,
    check(x) {
      step(x, 400);
      assert.deepEqual(lines(x.hal.serialOut()), ['first boot', 'arm-1 mode 2 off -1.25 size 32']);
    } },
  button_isr_counter: { board: ESP, src: `const int buttonPin = 4;
volatile int presses = 0;
volatile unsigned long lastIsr = 0;
void IRAM_ATTR onPress() {
  unsigned long now = millis();
  if (now - lastIsr > 50) { presses++; lastIsr = now; }
}
void setup() {
  Serial.begin(115200);
  pinMode(buttonPin, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(buttonPin), onPress, FALLING);
}
int shown = 0;
void loop() {
  if (presses != shown) { shown = presses; Serial.printf("presses: %d\\n", shown); }
}`,
    check(x) {
      step(x, 400);
      x.hal.edge(4, 1);
      // presses 10 ms apart are contact bounce: the ISR ignores the second one
      for (const gap of [1, 10, 90, 200]) { step(x, gap); x.hal.edge(4, 0); x.hal.edge(4, 1); }
      step(x, 5);
      assert.deepEqual(lines(x.hal.serialOut()), ['presses: 1', 'presses: 2', 'presses: 3']);
    } },
  state_machine_enum: { board: ESP, src: `enum class Mode : uint8_t { Idle, Patrol, Return };
struct Robot {
  Mode mode = Mode::Idle;
  int steps = 0;
  static int created;
  Robot() { created++; }
  void tick() {
    switch (mode) {
      case Mode::Idle: mode = Mode::Patrol; break;
      case Mode::Patrol: if (++steps >= 3) mode = Mode::Return; break;
      case Mode::Return: steps--; if (steps == 0) mode = Mode::Idle; break;
    }
  }
};
int Robot::created = 0;
const char *names[] = {"idle", "patrol", "return"};
Robot bot;
void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 9; i++) { bot.tick(); Serial.print(names[(int)bot.mode]); Serial.print(' '); }
  Serial.println();
  Serial.println(Robot::created);
}
void loop() {}`,
    check(x) {
      step(x, 400);
      assert.deepEqual(lines(x.hal.serialOut()), ['patrol patrol patrol return return return idle patrol patrol ', '1']);
    } },
  softap_status_page: { board: ESP, src: `#include <WiFi.h>
#include <WebServer.h>
const char *apName = "Robot-AP";
WebServer server(80);
const char PAGE[] PROGMEM = R"=====(
<html><head><meta name="viewport" content="width=device-width"></head>
<body><h1>Status</h1><p>Uptime: %u s</p></body></html>
)=====";
void handleRoot() {
  char buf[sizeof(PAGE) + 16];
  snprintf(buf, sizeof(buf), PAGE, (unsigned)(millis() / 1000));
  server.send(200, "text/html", buf);
}
void setup() {
  Serial.begin(115200);
  WiFi.softAP(apName);
  IPAddress ip = WiFi.softAPIP();
  Serial.print("AP IP: "); Serial.println(ip);
  server.on("/", handleRoot);
  server.begin();
}
void loop() { server.handleClient(); }`,
    check(x) {
      step(x, 2500);
      const r = x.air.http.get(80).$request('/'); step(x, 5);
      assert.match(r.res.body, /<p>Uptime: 2 s<\/p>/);
      assert.deepEqual(lines(x.hal.serialOut()), ['AP IP: 192.168.4.1']);
    } },
  espnow_struct_pair: { board: ESP, pair: true, src: `#include <esp_now.h>
#include <WiFi.h>
uint8_t receiverAddress[] = {0x24, 0x6F, 0x28, 0x00, 0x00, 0x02};
typedef struct struct_message { char a[32]; int b; float c; bool d; } struct_message;
struct_message myData;
esp_now_peer_info_t peerInfo;
void OnDataSent(const uint8_t *mac_addr, esp_now_send_status_t status) {
  Serial.println(status == ESP_NOW_SEND_SUCCESS ? "Delivery Success" : "Delivery Fail");
}
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  if (esp_now_init() != ESP_OK) { Serial.println("Error initializing ESP-NOW"); return; }
  esp_now_register_send_cb(OnDataSent);
  memcpy(peerInfo.peer_addr, receiverAddress, 6);
  peerInfo.channel = 0;
  peerInfo.encrypt = false;
  if (esp_now_add_peer(&peerInfo) != ESP_OK) { Serial.println("Failed to add peer"); return; }
}
int n = 0;
void loop() {
  strcpy(myData.a, "THIS IS A CHAR");
  myData.b = 10 + n;
  myData.c = 1.25 * ++n;
  myData.d = n % 2;
  esp_now_send(receiverAddress, (uint8_t *) &myData, sizeof(myData));
  delay(500);
}`,
    receiver: `#include <esp_now.h>
#include <WiFi.h>
typedef struct struct_message { char a[32]; int b; float c; bool d; } struct_message;
struct_message myData;
void OnDataRecv(const uint8_t * mac, const uint8_t *incomingData, int len) {
  memcpy(&myData, incomingData, sizeof(myData));
  Serial.printf("%d bytes from ..%02X: %s %d %.2f %d\\n", len, mac[5], myData.a, myData.b, myData.c, myData.d);
}
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  if (esp_now_init() != ESP_OK) return;
  esp_now_register_recv_cb(OnDataRecv);
}
void loop() {}`,
    check(tx, rx) {
      // the sender sends every 500 ms: two frames within 900 ms whether the boards boot at 0 or at 300 ms
      for (let t = 0; t <= 900; t += 10) { rx.rt.runUntil(t * 1000); tx.rt.runUntil(t * 1000); }
      rx.rt.runUntil(910000);
      assert.deepEqual(lines(rx.hal.serialOut()), ['44 bytes from ..01: THIS IS A CHAR 10 1.25 1', '44 bytes from ..01: THIS IS A CHAR 11 2.50 0']);
      assert.deepEqual(lines(tx.hal.serialOut()), ['Delivery Success', 'Delivery Success']);
    } },
  raw_literal_help: { board: ESP8266, src: `const char HELP[] = R"(Commands:
  f <speed>  forward
  s          stop
)";
void setup() {
  Serial.begin(115200);
  Serial.print(HELP);
  int lines = 0;
  for (const char *p = HELP; *p; p++) if (*p == '\\n') lines++;
  Serial.println(lines);
}
void loop() {}`,
    check(x) {
      step(x, 300);
      assert.equal(x.hal.serialOut(), 'Commands:\n  f <speed>  forward\n  s          stop\n3\r\n');
    } },
};

test(`corpus: ${Object.keys(CORPUS).length} tutorial sketches against the mock HAL with fake wireless libraries`, async t => {
  assert.ok(Object.keys(CORPUS).length >= 20);
  for (const [name, c] of Object.entries(CORPUS)) {
    await t.test(name, () => {
      if (c.pair) {
        const air = new Air();
        const rx = build(c.receiver, { board: c.board, air, mac: [0x24, 0x6f, 0x28, 0, 0, 2] });
        const tx = build(c.src, { board: c.board, air, mac: [0x24, 0x6f, 0x28, 0, 0, 1] });
        c.check(tx, rx);
        ok(tx); ok(rx);
        return;
      }
      const x = build(c.src, { board: c.board });
      c.check(x);
      ok(x);
    });
  }
});

// =====================================================================================================================
// 3. The same corpus against the real wireless libraries (src/robotics/libs), and the wireless ones end to end in the
//    real simulation with the test phone
// =====================================================================================================================
test('corpus: every sketch compiles against the real libraries', () => {
  const failed = [];
  for (const [name, c] of Object.entries(CORPUS)) {
    for (const src of [c.src, c.receiver].filter(Boolean)) {
      const r = compile(src, { board: c.board, libs: LIBS });
      if (!r.ok) failed.push(`${name}: ${r.errors.map(e => `${e.line}:${e.col} ${e.msg}`).join('; ')}`);
    }
  }
  assert.deepEqual(failed, []);
});

async function realSim() {
  const [{ RoboticsSim }, { DEVICES }, { createPhysics }, net] = await Promise.all([
    import('../src/robotics/sim/RoboticsSim.js'), import('../src/robotics/sim/devices/index.js'), import('../src/robotics/phys/index.js'), import('../src/robotics/sim/net/index.js'),
  ]);
  return { sim: new RoboticsSim({ devices: DEVICES, lang: { compile, createRuntime }, libs: LIBS, createPhysics }), net };
}
// rig: extra parts [[id, type, props]] and wires [['b1:GPIO13', 's1:SIG'], …]
async function loadReal(code, boards = { b1: 'esp32' }, rig = {}) {
  const { sim, net } = await realSim();
  const devices = [...Object.entries(boards).map(([id, type]) => ({ id, type, props: {} })), ...(rig.parts || []).map(([id, type, props = {}]) => ({ id, type, props }))];
  const end = s => { const [dev, pin] = s.split(':'); return { dev, pin }; };
  const wires = (rig.wires || []).map(([a, b], i) => ({ id: `w${i}`, a: end(a), b: end(b), color: 'red' }));
  sim.load({ version: 1, name: 'ext', devices, wires, code, env: {}, world: { kind: 'bench', objects: [] } });
  const c = sim.compile();
  for (const id of Object.keys(boards)) assert.ok(c[id].ok, `${id}: ${c[id].errors?.map(e => `${e.line}:${e.col} ${e.msg}`).join('; ')}`);
  sim.start();
  return { sim, phone: sim.net.phone, settle: net.settle, runSim: net.runSim, macFor: net.macFor };
}
const monitor = (sim, id = 'b1') => sim.serial(id).text.split('\n').map(l => l.replace(/\r$/, '')).filter(l => l && !/^(ets |rst:|configsip|clk_drv|mode:|load:|entry )/.test(l));

test('real libraries: async web server with lambdas and a raw-literal page, from the phone', async () => {
  const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.async_led_page.src });
  await runSim(sim, 3);
  assert.ok((await settle(sim, phone.wifi.join('LabNet', 'robotics123'))).ok);
  const ip = monitor(sim).find(l => /^\d+\.\d+\.\d+\.\d+$/.test(l));
  const on = await settle(sim, phone.http({ method: 'GET', url: `http://${ip}/on` }));
  const off = await settle(sim, phone.http({ method: 'GET', url: `http://${ip}/off` }));
  assert.equal(on.status, 200);
  assert.match(String(on.body), /LED is ON/);
  assert.match(String(off.body), /LED is OFF/);
});

test('real libraries: WebServer with handleClient()', async () => {
  const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.webserver_handlers.src.replace('Serial.begin(115200);', 'Serial.begin(115200);\n  Serial.println("start");') });
  await runSim(sim, 2);
  await settle(sim, phone.wifi.join('LabNet', 'robotics123'));
  const ip = sim.net.boards.find(b => b.dev === 'b1')?.wifi.ip;
  assert.ok(ip, 'the board joined LabNet');
  const r = await settle(sim, phone.http({ method: 'GET', url: `http://${ip}/speed?v=120` }));
  const page = await settle(sim, phone.http({ method: 'GET', url: `http://${ip}/` }));
  assert.equal(String(r.body), '120');
  assert.match(String(page.body), /Speed: 120/);
});

test('real libraries: WebSocket server event callback (switch on WStype_t, sscanf, IPAddress[])', async () => {
  const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.websockets_joystick.src });
  await runSim(sim, 2);
  await settle(sim, phone.wifi.join('LabNet', 'robotics123'));
  const ip = sim.net.boards.find(b => b.dev === 'b1')?.wifi.ip;
  const s = await settle(sim, phone.ws(`ws://${ip}:81/`));
  await runSim(sim, 0.2);
  s.send('X:12,Y:-40');
  await runSim(sim, 0.3);
  const m = monitor(sim);
  assert.ok(m.some(l => /^\[0\] Connected from \d+\.\d+\.\d+\.\d+$/.test(l)), m.join('\n'));
  assert.ok(m.includes('joy 12 -40'), m.join('\n'));
});

test('real libraries: BLE server with server and characteristic callback classes', async () => {
  const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.ble_server_notify.src });
  await runSim(sim, 2);
  const d = phone.bt.scan().find(x => x.name === 'ESP32');
  assert.ok(d, 'the phone sees the board');
  const gatt = await settle(sim, phone.ble.connect(d.id));
  const ch = gatt.services.flatMap(s => s.characteristics).find(c => c.uuid.startsWith('beb5483e'));
  const got = [];
  ch.subscribe(b => got.push(b[0]));
  await runSim(sim, 0.5);
  await settle(sim, ch.write(new TextEncoder().encode('hello')));
  await runSim(sim, 0.2);
  assert.ok(got.length >= 3 && got[1] === got[0] + 1, `notifications ${got}`);
  assert.ok(monitor(sim).includes('Received Value: hello'), monitor(sim).join('\n'));
});

test('real libraries: BluetoothSerial command parser', async () => {
  const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.bt_command_parser.src });
  await runSim(sim, 1);
  const d = phone.bt.scan().find(x => x.name === 'RoboCar');
  assert.ok((await settle(sim, phone.bt.pair(d.id, '1234'))).ok);
  const link = await settle(sim, phone.bt.connect(d.id));
  let got = '';
  link.onData(b => { got += new TextDecoder().decode(b); });
  link.send('F\nV150\nXYZ\nS\n');
  await runSim(sim, 0.5);
  assert.deepEqual(monitor(sim), ['forward', 'stop']);
  assert.equal(got, 'speed 150\r\nunknown: XYZ\r\n');
});

test('real libraries: ESP-NOW sender and receiver exchange a struct byte for byte', async () => {
  const c = CORPUS.espnow_struct_pair;
  const { net } = await realSim();
  const mac = net.macFor('b2', 'esp32').split(':').map(h => `0x${h}`).join(', ');
  const { sim, runSim } = await loadReal({ b1: c.src.replace('0x24, 0x6F, 0x28, 0x00, 0x00, 0x02', mac), b2: c.receiver }, { b1: 'esp32', b2: 'esp32' });
  await runSim(sim, 2.5);
  const rx = monitor(sim, 'b2');
  assert.ok(rx.length >= 2, rx.join('\n'));
  for (const l of rx) assert.match(l, /^44 bytes from \.\.[0-9A-F]{2}: THIS IS A CHAR \d+ \d+\.\d\d [01]$/);
  assert.ok(monitor(sim, 'b1').includes('Delivery Success'));
});

test('real libraries: ArduinoJson parse and build', async () => {
  const x = build(CORPUS.json_command.src, { libs: LIBS });
  step(x, 400);
  x.hal.serialIn('{"cmd":"fwd","speed":180,"lights":true}\n{"cmd":}\n');
  step(x, 100);
  ok(x);
  assert.deepEqual(lines(x.hal.serialOut()), ['cmd=fwd speed=180 lights=1', '{"ack":"fwd","speed":180}', 'deserializeJson() failed: InvalidInput']);
  const y = build(CORPUS.json_sensor_report.src, { libs: LIBS });
  step(y, 400);
  ok(y);
  assert.deepEqual(lines(y.hal.serialOut()), ['{"sensor":"temp","data":[21.5,22,22.5],"count":3}', '22.00', 'sensor data count ']);
});

// =====================================================================================================================
// 4. The rest of the corpus end to end in the real simulation: real boards, real parts on the wires, the test phone
// =====================================================================================================================
const servoRig = pins => ({
  parts: pins.map(p => [`s${p}`, 'servo_sg90']),
  wires: pins.flatMap(p => [[`b1:GPIO${p}`, `s${p}:SIG`], ['b1:VIN', `s${p}:VCC`], ['b1:GND1', `s${p}:GND`]]),
});
const pulseOf = (sim, id) => sim.devices.get(id).drive.pulseUs;
// ESP32Servo: write(angle) → map() to µs, then whole ticks of a 10-bit timer over 20 ms (19.5 µs steps)
const esp32ServoUs = (deg, min = 544, max = 2400) => Math.trunc((min + Math.trunc(deg * (max - min) / 180)) * 1024 / 20000) * 20000 / 1024;
const boardIp = (sim, id = 'b1') => sim.net.boards.find(b => b.dev === id)?.wifi.ip;

test('real simulation: language-feature sketches print the same as on the mock board', async () => {
  for (const name of ['robot_classes', 'std_string_parser', 'callback_table', 'state_machine_enum']) {
    const { sim, runSim } = await loadReal({ b1: CORPUS[name].src });
    await runSim(sim, 1);
    const x = build(CORPUS[name].src, { board: CORPUS[name].board });
    step(x, 400);
    assert.deepEqual(monitor(sim), lines(x.hal.serialOut()), name);
  }
  const { sim, runSim } = await loadReal({ b1: CORPUS.raw_literal_help.src }, { b1: 'esp8266' });
  await runSim(sim, 1);
  assert.deepEqual(monitor(sim).slice(-4), ['Commands:', '  f <speed>  forward', '  s          stop', '3']);
});

test('real simulation: std::vector of servos on an ESP32 drives four real SG90s', async () => {
  const { sim, runSim } = await loadReal({ b1: CORPUS.arm_vector_servos.src }, { b1: 'esp32' }, servoRig([13, 12, 14, 27]));
  await runSim(sim, 1);
  assert.deepEqual(monitor(sim), ['gripper shoulder base elbow ', '4']);
  // attach(pin, 500, 2400): map(angle, 0, 180, 500, 2400) µs, sent in ticks of the 10-bit 50 Hz timer
  for (const [pin, deg] of [[13, 90], [12, 60], [14, 120], [27, 30]]) assert.ok(Math.abs(pulseOf(sim, `s${pin}`) - esp32ServoUs(deg, 500, 2400)) < 1, `GPIO${pin}: ${pulseOf(sim, `s${pin}`)} µs`);
});

test('real simulation: EEPROM settings survive a power cycle', async () => {
  const { sim, runSim } = await loadReal({ b1: CORPUS.eeprom_settings.src });
  await runSim(sim, 1);
  assert.deepEqual(monitor(sim), ['first boot', 'arm-1 mode 2 off -1.25 size 32']);
  sim.reset();
  await runSim(sim, 1);
  assert.deepEqual(monitor(sim).filter(l => l === 'first boot').length, 1, 'the second boot finds the saved settings');
  assert.equal(monitor(sim).at(-1), 'arm-1 mode 2 off -1.25 size 32');
});

test('real simulation: a push button on an interrupt pin counts presses', async () => {
  const { sim, runSim } = await loadReal({ b1: CORPUS.button_isr_counter.src }, { b1: 'esp32' }, { parts: [['btn', 'pushbutton']], wires: [['b1:GPIO4', 'btn:A'], ['btn:B', 'b1:GND1']] });
  await runSim(sim, 0.5);
  const press = async holdS => {
    sim.setEnv('btn', 'pressed', true); await runSim(sim, holdS);
    sim.setEnv('btn', 'pressed', false); await runSim(sim, 0.2);
  };
  // quick taps: the contacts bounce on press and on release, all within the sketch's 50 ms window (a button held
  // longer can count its release bounce too, on a real board as well: this debounce only times from the press)
  for (let i = 0; i < 3; i++) await press(0.03);
  assert.deepEqual(monitor(sim), ['presses: 1', 'presses: 2', 'presses: 3']);
});

test('real simulation: async web server slider and WebSocket toggle, from the phone', async () => {
  {
    const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.async_slider_params.src });
    await runSim(sim, 3.5);
    const ip = boardIp(sim);
    assert.ok(ip, 'the board joined LabNet');
    await settle(sim, phone.wifi.join('LabNet', 'robotics123'));
    const ok = await settle(sim, phone.http(`http://${ip}/slider?value=128`));
    const missing = await settle(sim, phone.http(`http://${ip}/nope`));
    assert.equal(ok.status, 200); assert.equal(String(ok.body), 'OK');
    assert.equal(missing.status, 404);
    assert.deepEqual(monitor(sim), ['128']);
  }
  {
    const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.async_websocket.src });
    await runSim(sim, 3.5);
    await settle(sim, phone.wifi.join('LabNet', 'robotics123'));
    const ws = await settle(sim, phone.ws(`ws://${boardIp(sim)}/ws`));
    const got = [];
    ws.onMessage(m => got.push(typeof m === 'string' ? m : new TextDecoder().decode(m)));
    await runSim(sim, 0.1);
    ws.send('toggle'); await runSim(sim, 0.1);
    ws.send('toggle'); ws.send('noise'); await runSim(sim, 0.1);
    assert.deepEqual(got, ['1', '0']);
    assert.deepEqual(monitor(sim), ['WebSocket client #1 connected']);
  }
});

test('real simulation: ESP8266 relay web server and an ESP32 soft-AP status page', async () => {
  {
    const rig = { parts: [['rl', 'relay_1ch']], wires: [['b1:D1', 'rl:IN'], ['b1:VIN', 'rl:DC+'], ['b1:GND1', 'rl:DC-']] };
    const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.esp8266_relay_server.src }, { b1: 'esp8266' }, rig);
    await runSim(sim, 2);
    await settle(sim, phone.wifi.join('LabNet', 'robotics123'));
    const ip = boardIp(sim);
    assert.ok(monitor(sim).includes(`IP: ${ip}`), monitor(sim).join('\n'));
    const t = await settle(sim, phone.http(`http://${ip}/toggle`));
    const page = await settle(sim, phone.http(`http://${ip}/`));
    assert.deepEqual([String(t.body), String(page.body)], ['on', '<b>ON</b>']);
    assert.equal(sim.devices.get('b1').mcu.hal.digitalRead(5), 1);
  }
  {
    const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.softap_status_page.src });
    await runSim(sim, 2.5);
    assert.ok((await settle(sim, phone.wifi.join('Robot-AP'))).ok);
    const r = await settle(sim, phone.http('http://192.168.4.1/'));
    assert.match(String(r.body), /<p>Uptime: \d+ s<\/p>/);
    assert.deepEqual(monitor(sim), ['AP IP: 192.168.4.1']);
  }
});

test('real simulation: Bluetooth car and BLE UART arm with real servos, from the phone', async () => {
  {
    const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.bt_car_switch.src });
    await runSim(sim, 1);
    const d = phone.bt.scan().find(x => x.name === 'ESP32car');
    assert.ok(d, 'the phone sees ESP32car');
    await settle(sim, phone.bt.pair(d.id, '1234'));
    const link = await settle(sim, phone.bt.connect(d.id));
    let echo = '';
    link.onData(b => { echo += new TextDecoder().decode(b); });
    const hal = sim.devices.get('b1').mcu.hal;
    link.send('F'); await runSim(sim, 0.1);
    assert.deepEqual([hal.digitalRead(26), hal.digitalRead(27)], [1, 0]);
    link.send('B'); await runSim(sim, 0.1);
    assert.deepEqual([hal.digitalRead(26), hal.digitalRead(27)], [0, 1]);
    assert.equal(echo, 'FB');
  }
  {
    const { sim, phone, settle, runSim } = await loadReal({ b1: CORPUS.ble_uart_arm.src }, { b1: 'esp32' }, servoRig([13, 12]));
    await runSim(sim, 1);
    const d = phone.bt.scan().find(x => x.name === 'ArmBLE');
    assert.ok(d, 'the phone sees ArmBLE');
    const gatt = await settle(sim, phone.ble.connect(d.id));
    const chars = gatt.services.flatMap(s => s.characteristics);
    const rx = chars.find(c => /^6e400002/i.test(c.uuid)), tx = chars.find(c => /^6e400003/i.test(c.uuid));
    const got = [];
    tx.subscribe(b => got.push(new TextDecoder().decode(b)));
    await runSim(sim, 0.1);
    await settle(sim, rx.write(new TextEncoder().encode('B120')));
    await settle(sim, rx.write(new TextEncoder().encode('S45')));
    await runSim(sim, 0.2);
    assert.deepEqual(got, ['ok B120', 'ok S45']);
    // ESP32Servo's default pulse range is 544…2400 µs
    assert.ok(Math.abs(pulseOf(sim, 's13') - esp32ServoUs(120)) < 1, `base ${pulseOf(sim, 's13')} µs`);
    assert.ok(Math.abs(pulseOf(sim, 's12') - esp32ServoUs(45)) < 1, `shoulder ${pulseOf(sim, 's12')} µs`);
  }
});

// =====================================================================================================================
// 5. R3 library corpus: the usual tutorial sketch of each popular library, on an Uno with the real part on the wires
// =====================================================================================================================
const uno = (code, parts, wires) => loadReal({ u1: code }, { u1: 'uno' }, { parts, wires });
const i2c = id => [['u1:A4', `${id}:SDA`], ['u1:A5', `${id}:SCL`], ['u1:5V', `${id}:VCC`], ['u1:GND1', `${id}:GND`]];
const unoMonitor = sim => monitor(sim, 'u1');

test('R3 libraries: Servo sweep on an SG90 (Servo.h pulse maths of the AVR library)', async () => {
  const { sim, runSim } = await uno(`#include <Servo.h>
Servo myservo;
int pos = 0;
void setup() { Serial.begin(9600); myservo.attach(9); }
void loop() {
  for (pos = 0; pos <= 180; pos += 1) { myservo.write(pos); delay(5); }
  Serial.println(myservo.readMicroseconds());
  for (pos = 180; pos >= 0; pos -= 1) { myservo.write(pos); delay(5); }
  Serial.println(myservo.read());
}`, [['s1', 'servo_sg90']], [['u1:D9', 's1:SIG'], ['u1:5V', 's1:VCC'], ['u1:GND1', 's1:GND']]);
  await runSim(sim, 2.2);
  // write(180) is 2400 µs with attach(pin)'s default 544…2400 range; the servo follows the sweep
  assert.deepEqual(unoMonitor(sim).slice(0, 2), ['2400', '0']);
  const us = sim.devices.get('s1').drive.pulseUs;
  assert.ok(us >= 540 && us <= 2404, `${us} µs`);
});

test('R3 libraries: I2C scanner, SSD1306 text, LiquidCrystal_I2C and a raw-Wire MPU6050 on one bus', async () => {
  const { sim, runSim } = await uno(`#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <LiquidCrystal_I2C.h>
Adafruit_SSD1306 display(128, 64, &Wire, -1);
LiquidCrystal_I2C lcd(0x27, 16, 2);
void setup() {
  Serial.begin(9600);
  Wire.begin();
  byte count = 0;
  for (byte address = 1; address < 127; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) { Serial.print("I2C device found at address 0x"); if (address < 16) Serial.print("0"); Serial.println(address, HEX); count++; }
  }
  Serial.println(count);
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) { Serial.println(F("SSD1306 allocation failed")); for (;;); }
  display.clearDisplay(); display.setTextSize(1); display.setTextColor(SSD1306_WHITE); display.setCursor(0, 0);
  display.println("Hello"); display.display();
  lcd.init(); lcd.backlight(); lcd.setCursor(0, 0); lcd.print("Temp "); lcd.print(21.5, 1); lcd.setCursor(0, 1); lcd.print(millis() > 0);
  Wire.beginTransmission(0x68); Wire.write(0x6B); Wire.write(0); Wire.endTransmission(true);
}
void loop() {
  Wire.beginTransmission(0x68); Wire.write(0x3B); Wire.endTransmission(false);
  Wire.requestFrom(0x68, 6, true);
  int16_t ax = Wire.read() << 8 | Wire.read(), ay = Wire.read() << 8 | Wire.read(), az = Wire.read() << 8 | Wire.read();
  Serial.print("AcZ = "); Serial.println(az > 15000 && az < 17500 ? "1 g" : String(az));
  delay(500);
}`, [['o', 'oled_ssd1306'], ['l', 'lcd_i2c'], ['m', 'mpu6050']], [...i2c('o'), ...i2c('l'), ...i2c('m')]);
  await runSim(sim, 1.5);
  const m = unoMonitor(sim);
  assert.deepEqual(m.slice(0, 4), ['I2C device found at address 0x27', 'I2C device found at address 0x3C', 'I2C device found at address 0x68', '3']);
  assert.equal(m[4], 'AcZ = 1 g');
  assert.ok(sim.devices.get('o').display.data.some(b => b), 'the OLED shows the text');
  assert.deepEqual(sim.devices.get('l').display.text.map(r => r.trimEnd()), ['Temp 21.5', '1']);
});

test('R3 libraries: Keypad with makeKeymap() reads a 4×4 keypad, the first tutorial of the library', async () => {
  const rows = [9, 8, 7, 6], cols = [5, 4, 3, 2];
  const { sim, runSim } = await uno(`#include <Keypad.h>
const byte ROWS = 4;
const byte COLS = 4;
char hexaKeys[ROWS][COLS] = { {'1','2','3','A'}, {'4','5','6','B'}, {'7','8','9','C'}, {'*','0','#','D'} };
byte rowPins[ROWS] = {9, 8, 7, 6};
byte colPins[COLS] = {5, 4, 3, 2};
Keypad customKeypad = Keypad(makeKeymap(hexaKeys), rowPins, colPins, ROWS, COLS);
String code = "";
void setup() { Serial.begin(9600); }
void loop() {
  char customKey = customKeypad.getKey();
  if (customKey) { Serial.println(customKey); code += customKey; if (code.length() == 4) { Serial.println(code == "1234" ? "OK" : "NO"); code = ""; } }
}`, [['k', 'keypad_4x4']], [...rows.map((p, i) => [`u1:D${p}`, `k:R${i + 1}`]), ...cols.map((p, i) => [`u1:D${p}`, `k:C${i + 1}`])]);
  await runSim(sim, 0.3);
  for (const key of ['1', '2', '3', '4', '9', '#']) { sim.setEnv('k', 'key', key); await runSim(sim, 0.15); sim.setEnv('k', 'key', ''); await runSim(sim, 0.1); }
  assert.deepEqual(unoMonitor(sim), ['1', '2', '3', '4', 'OK', '9', '#']);
});

test('R3 libraries: AccelStepper runToPosition through an A4988 to a NEMA 17', async () => {
  const { sim, runSim } = await uno(`#include <AccelStepper.h>
AccelStepper stepper(AccelStepper::DRIVER, 2, 3);
void setup() {
  Serial.begin(9600);
  stepper.setMaxSpeed(1000);
  stepper.setAcceleration(500);
  stepper.moveTo(400);
  unsigned long t0 = millis();
  stepper.runToPosition();
  Serial.println(millis() - t0 > 1500);
  Serial.println(stepper.currentPosition());
}
void loop() {}`, [['a', 'a4988'], ['mt', 'stepper_nema17'], ['p', 'bench_psu', { volts: 12, amps: 3 }]],
  [['u1:D2', 'a:STEP'], ['u1:D3', 'a:DIR'], ['u1:5V', 'a:VDD'], ['u1:GND1', 'a:GND2'], ['a:RST', 'a:SLP'], ['p:+', 'a:VMOT'], ['p:-', 'a:GND1'], ['p:-', 'u1:GND2'],
    ['a:1A', 'mt:A+'], ['a:1B', 'mt:A-'], ['a:2A', 'mt:B+'], ['a:2B', 'mt:B-']]);
  await runSim(sim, 2.5);
  // 400 steps at 500 steps/s²: about 1.8 s with the ramp up and down
  assert.deepEqual(unoMonitor(sim), ['1', '400']);
});

test('R3 libraries: IRremote, new IrReceiver API and the classic IRrecv one, with the lab remote', async () => {
  const wires = [['u1:D11', 'ir:S'], ['u1:5V', 'ir:VCC'], ['u1:GND1', 'ir:GND']];
  {
    const { sim, runSim } = await uno(`#include <IRremote.hpp>
#define IR_RECEIVE_PIN 11
void setup() { Serial.begin(9600); IrReceiver.begin(IR_RECEIVE_PIN, ENABLE_LED_FEEDBACK); }
void loop() {
  if (IrReceiver.decode()) {
    Serial.println(IrReceiver.decodedIRData.decodedRawData, HEX);
    switch (IrReceiver.decodedIRData.command) { case 0x45: Serial.println("POWER"); break; case 0x18: Serial.println("UP"); break; default: Serial.println("other"); }
    IrReceiver.resume();
  }
}`, [['ir', 'ir_receiver']], wires);
    await runSim(sim, 0.3);
    sim.remote('ir', 'CH-'); await runSim(sim, 0.4);
    sim.remote('ir', '2'); await runSim(sim, 0.4);
    assert.deepEqual(unoMonitor(sim), ['BA45FF00', 'POWER', 'E718FF00', 'UP']);
  }
  {
    const { sim, runSim } = await uno(`#include <IRremote.h>
int RECV_PIN = 11;
IRrecv irrecv(RECV_PIN);
decode_results results;
void setup() { Serial.begin(9600); irrecv.enableIRIn(); }
void loop() {
  if (irrecv.decode(&results)) { Serial.println(results.value, HEX); irrecv.resume(); }
  delay(100);
}`, [['ir', 'ir_receiver']], wires);
    await runSim(sim, 0.3);
    sim.remote('ir', 'CH-'); await runSim(sim, 0.4);
    assert.deepEqual(unoMonitor(sim), ['FFA25D']);
  }
});

test('R3 libraries: NeoPixel strandtest colours and FastLED with EVERY_N_MILLISECONDS', async () => {
  const strip = pin => [['st', 'ws2812_strip', { count: 8 }]];
  const wires = pin => [[`u1:D${pin}`, 'st:DIN'], ['u1:5V', 'st:5V'], ['u1:GND1', 'st:GND']];
  {
    const { sim, runSim } = await uno(`#include <Adafruit_NeoPixel.h>
Adafruit_NeoPixel pixels(8, 6, NEO_GRB + NEO_KHZ800);
void setup() { Serial.begin(9600); pixels.begin(); pixels.setBrightness(50); }
void loop() {
  pixels.clear();
  for (int i = 0; i < 8; i++) { pixels.setPixelColor(i, pixels.Color(0, 150, 0)); pixels.show(); delay(20); }
  Serial.println(pixels.getPixelColor(3), HEX);
  delay(500);
}`, strip(6), wires(6));
    await runSim(sim, 0.4);
    // setBrightness(50) stores (150 * 51) >> 8 = 29; getPixelColor scales it back as (29 << 8) / 51 = 145 = 0x91
    assert.equal(unoMonitor(sim)[0], '9100');
    assert.deepEqual(Array.from(sim.devices.get('st').display.data.slice(0, 3)), [0, 29, 0]);
  }
  {
    const { sim, runSim } = await uno(`#include <FastLED.h>
#define NUM_LEDS 8
CRGB leds[NUM_LEDS];
uint8_t hue = 0;
void setup() { Serial.begin(9600); FastLED.addLeds<WS2812B, 5, GRB>(leds, NUM_LEDS); FastLED.setBrightness(64); }
void loop() {
  fill_rainbow(leds, NUM_LEDS, hue, 7);
  leds[0] = CRGB::Red;
  FastLED.show();
  EVERY_N_MILLISECONDS(200) { Serial.println(hue > 0); }
  hue++;
  FastLED.delay(20);
}`, strip(5), wires(5));
    await runSim(sim, 0.7);
    assert.deepEqual(unoMonitor(sim), ['1', '1', '1']);
    assert.deepEqual(Array.from(sim.devices.get('st').display.data.slice(0, 3)), [64, 0, 0]);
  }
});

test('R3 libraries: DallasTemperature, HX711 calibration and DHT22 through DHT_Unified', async () => {
  {
    const { sim, runSim } = await uno(`#include <OneWire.h>
#include <DallasTemperature.h>
OneWire oneWire(2);
DallasTemperature sensors(&oneWire);
void setup(void) { Serial.begin(9600); sensors.begin(); Serial.println(sensors.getDeviceCount()); }
void loop(void) {
  sensors.requestTemperatures();
  float tempC = sensors.getTempCByIndex(0);
  if (tempC != DEVICE_DISCONNECTED_C) Serial.println(tempC); else Serial.println("Error");
  delay(1000);
}`, [['t', 'ds18b20'], ['r', 'resistor', { R: 4700 }]], [['u1:D2', 't:DQ'], ['u1:5V', 't:VDD'], ['u1:GND1', 't:GND'], ['u1:5V', 'r:1'], ['r:2', 'u1:D2']]);
    sim.setEnv('t', 'tempC', 23.4);
    await runSim(sim, 1.5);
    // a 12-bit reading (sixteenths of a degree) within the part's ±0.5 °C
    const [count, t] = unoMonitor(sim);
    assert.equal(count, '1');
    assert.ok(Math.abs(Number(t) - 23.4) <= 0.5, t);
  }
  {
    const { sim, runSim } = await uno(`#include "HX711.h"
HX711 scale;
void setup() {
  Serial.begin(57600);
  scale.begin(3, 2);
  scale.set_scale(420.0983);
  scale.tare();
  Serial.println("tared");
}
void loop() {
  Serial.println(scale.get_units(10) > 100 ? "loaded" : "empty");
  delay(200);
}`, [['h', 'hx711'], ['lc', 'load_cell']], [['u1:D3', 'h:DT'], ['u1:D2', 'h:SCK'], ['u1:5V', 'h:VCC'], ['u1:GND1', 'h:GND'], ['lc:RED', 'h:E+'], ['lc:BLK', 'h:E-'], ['lc:WHT', 'h:A-'], ['lc:GRN', 'h:A+']]);
    await runSim(sim, 3);
    const before = unoMonitor(sim);
    sim.setEnv('lc', 'loadKg', 2);
    await runSim(sim, 3);
    assert.equal(before[0], 'tared');
    assert.equal(before.at(-1), 'empty');
    assert.equal(unoMonitor(sim).at(-1), 'loaded');
  }
  {
    const { sim, runSim } = await uno(`#include <Adafruit_Sensor.h>
#include <DHT.h>
#include <DHT_U.h>
DHT_Unified dht(2, DHT22);
uint32_t delayMS;
void setup() {
  Serial.begin(9600);
  dht.begin();
  sensor_t sensor;
  dht.temperature().getSensor(&sensor);
  Serial.println(sensor.name);
  Serial.println(sensor.max_value);
  dht.humidity().getSensor(&sensor);
  delayMS = sensor.min_delay / 1000;
  Serial.println(delayMS);
}
void loop() {
  delay(delayMS);
  sensors_event_t event;
  dht.temperature().getEvent(&event);
  if (isnan(event.temperature)) Serial.println(F("Error reading temperature!")); else Serial.println(event.temperature, 1);
  dht.humidity().getEvent(&event);
  if (isnan(event.relative_humidity)) Serial.println(F("Error reading humidity!")); else Serial.println(event.relative_humidity, 1);
}`, [['d', 'dht22']], [['u1:5V', 'd:VCC'], ['u1:GND1', 'd:GND'], ['u1:D2', 'd:DATA']]);
    sim.setEnv('d', 'tempC', 24.5);
    sim.setEnv('d', 'humidity', 61);
    await runSim(sim, 2.5);
    const m = unoMonitor(sim);
    assert.deepEqual(m.slice(0, 3), ['DHT22', '125.00', '2000']);
    // within the DHT22's ±0.5 °C and ±2 % RH
    assert.ok(Math.abs(Number(m[3]) - 24.5) <= 0.5 && Math.abs(Number(m[4]) - 61) <= 2, m.slice(3).join(' '));
  }
});

test('R3 libraries: MPU6050 in its three library flavours, including Adafruit unified sensors', async () => {
  const flat = [['m', 'mpu6050']];
  {
    const { sim, runSim } = await uno(`#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <Wire.h>
Adafruit_MPU6050 mpu;
Adafruit_Sensor *mpu_accel;
void setup() {
  Serial.begin(115200);
  if (!mpu.begin()) { Serial.println("Failed to find MPU6050 chip"); while (1) delay(10); }
  mpu_accel = mpu.getAccelerometerSensor();
  mpu_accel->printSensorDetails();
  sensors_event_t a, g, temp;
  mpu.getEvent(&a, &g, &temp);
  Serial.println(a.acceleration.z > 9 && a.acceleration.z < 10.5);
  sensors_event_t accel;
  mpu_accel->getEvent(&accel);
  Serial.println(accel.acceleration.z > 9 && accel.acceleration.z < 10.5);
  Serial.println(accel.sensor_id);
}
void loop() {}`, flat, i2c('m'));
    await runSim(sim, 1);
    assert.deepEqual(unoMonitor(sim), ['------------------------------------', 'Sensor:       MPU6050_A', 'Type:         Acceleration (m/s2)', 'Driver Ver:   1',
      'Unique ID:    24576', 'Min Value:    -156.91', 'Max Value:    156.91', 'Resolution:   0.06', '------------------------------------', '1', '1', '0']);
  }
  {
    const { sim, runSim } = await uno(`#include "I2Cdev.h"
#include "MPU6050.h"
#include "Wire.h"
MPU6050 accelgyro;
int16_t ax, ay, az, gx, gy, gz;
void setup() {
  Wire.begin();
  Serial.begin(38400);
  accelgyro.initialize();
  Serial.println(accelgyro.testConnection() ? "MPU6050 connection successful" : "MPU6050 connection failed");
  accelgyro.getMotion6(&ax, &ay, &az, &gx, &gy, &gz);
  Serial.println(az > 15000 && az < 17500);
}
void loop() {}`, flat, i2c('m'));
    await runSim(sim, 1);
    assert.deepEqual(unoMonitor(sim), ['MPU6050 connection successful', '1']);
  }
  {
    const { sim, runSim } = await uno(`#include "Wire.h"
#include <MPU6050_light.h>
MPU6050 mpu(Wire);
void setup() {
  Serial.begin(9600);
  Wire.begin();
  byte status = mpu.begin();
  Serial.println(status);
  mpu.calcOffsets();
  Serial.println("Done!");
}
void loop() {
  mpu.update();
  static unsigned long timer = 0;
  if (millis() - timer > 500) { Serial.println(abs(mpu.getAngleX()) < 2); timer = millis(); }
}`, flat, i2c('m'));
    await runSim(sim, 2.5);
    const m = unoMonitor(sim);
    assert.deepEqual(m.slice(0, 3), ['0', 'Done!', '1']);
  }
});
