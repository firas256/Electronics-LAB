// BLEDevice.h / BLEServer.h / BLEUtils.h / BLE2902.h / BLE2901.h — the ESP32 BLE library (peripheral / GATT server) on
// the ESP32 and ESP32-C3, talking to the phone's BLE Explorer through the simulated radio world (sim/net).
//
// Real behaviour kept: services appear only after pService->start(); advertising stops when the phone connects and
// does NOT restart by itself after it disconnects (call pServer->startAdvertising() in onDisconnect()); the ATT MTU is
// 23 until the phone asks for more, so a notification carries at most 20 bytes and longer values are cut; the phone
// must subscribe before notify() reaches it; callbacks (onConnect, onWrite …) run between two statements of the sketch.
// Callback classes: the sketch derives from BLEServerCallbacks / BLECharacteristicCallbacks and overrides methods; the
// library calls obj.onConnect(pServer, param), obj.onWrite(pCharacteristic, param) … (extra arguments are ignored by
// overrides that take fewer).
import { def, cstr } from './util.js';
import { perRun } from './wire.js';
import { NetLib, portOf, queueUser, bytesArg, text, hasUser } from './netcore.js';

const PROP = { PROPERTY_READ: 1, PROPERTY_WRITE: 2, PROPERTY_NOTIFY: 4, PROPERTY_BROADCAST: 8, PROPERTY_INDICATE: 16, PROPERTY_WRITE_NR: 32 };
const BASE = '-0000-1000-8000-00805f9b34fb';
function normUuid(x) {
  if (x instanceof BLEUUID) return x._uuid;
  if (typeof x === 'number') return `${(x >>> 0).toString(16).padStart(8, '0')}${BASE}`;
  const s = cstr(x).trim().toLowerCase().replace(/^0x/, '');
  if (/^[0-9a-f]{4}$/.test(s)) return `0000${s}${BASE}`;
  if (/^[0-9a-f]{8}$/.test(s)) return `${s}${BASE}`;
  return s;
}
const validUuid = u => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(u);
const short = u => (u.endsWith(BASE) && u.startsWith('0000') ? u.slice(4, 8) : u);

const state = ctx => perRun(ctx, 'BLE', () => ({ inited: false, name: '', server: null, adv: null, h: null, mtu: 517, lastConn: 0 }));

// little-endian bytes of a number as the C type it had in the sketch (setValue(uint16_t&) → 2 bytes …)
function numberBytes(v, type) {
  const t = String(type || 'int').replace(/\s*&$/, '').replace(/^const\s+/, '');
  const dv = new DataView(new ArrayBuffer(8));
  if (/^(float)$/.test(t)) { dv.setFloat32(0, v, true); return new Uint8Array(dv.buffer, 0, 4).slice(); }
  if (/^(double)$/.test(t)) { dv.setFloat64(0, v, true); return new Uint8Array(dv.buffer, 0, 8).slice(); }
  if (/^(uint8_t|int8_t|byte|bool|boolean|char|unsigned char)$/.test(t)) return Uint8Array.of(Number(v) & 0xff);
  if (/^(uint16_t|int16_t|short|unsigned short|word)$/.test(t)) { dv.setUint16(0, Number(v) & 0xffff, true); return new Uint8Array(dv.buffer, 0, 2).slice(); }
  dv.setUint32(0, Number(v) >>> 0, true);
  return new Uint8Array(dv.buffer, 0, 4).slice();
}

// ---------- BLEUUID / BLEAddress ----------
class BLEUUID extends NetLib {
  constructor(ctx, x = '') { super(ctx); this._uuid = normUuid(x); }
  toString() { return this._uuid; }
  equals(o) { return normUuid(o) === this._uuid; }
  bitSize() { return short(this._uuid).length === 4 ? 16 : 128; }
  clone() { return new BLEUUID(this._ctx, this._uuid); }
}
class BLEAddress extends NetLib {
  constructor(ctx, mac = '') { super(ctx); this._mac = cstr(mac).toLowerCase(); }
  toString() { return this._mac; }
  equals(o) { return String(o).toLowerCase() === this._mac; }
  clone() { return new BLEAddress(this._ctx, this._mac); }
}

// ---------- the board's BLE radio ----------
function radio(ctx) {
  const ble = state(ctx), p = portOf(ctx);
  if (!p) return null;
  if (ble.h && ble.hGen === p.gen) return ble.h;
  const gen = p.gen;
  ble.hGen = gen;
  p.radio('ble', true);
  ble.h = p.own(p.net.bt.ble(p.id, {
    mac: p.mac('bt'), name: ble.name, maxMtu: ble.mtu, maxConns: 3, stopAdvOnConnect: true,
    onConnect: conn => { if (p.gen === gen) ble.server?._connected(conn); },
    onDisconnect: conn => { if (p.gen === gen) ble.server?._disconnected(conn); },
    onWrite: (spec, bytes, conn) => { if (p.gen === gen) spec._obj?._written(bytes, conn); },
    onRead: (spec, conn, done) => { if (p.gen === gen && spec._obj) spec._obj._read(conn, done); else done(); },
    onSubscribe: (spec, conn, on) => { if (p.gen === gen) spec._obj?._subscribed(conn, on); },
    onMtu: (conn, mtu) => { if (p.gen === gen) ble.server?._mtu(conn, mtu); },
  }));
  return ble.h;
}

// ---------- BLEDevice (static) ----------
const BLEDevice = {
  init(ctx, name = '') {
    const ble = state(ctx);
    ble.inited = true;
    ble.name = cstr(name);
    const p = portOf(ctx);
    if (!p) return;
    p.radio('ble', true);
    radio(ctx).setName(ble.name);
  },
  deinit(ctx) { const ble = state(ctx); ble.h?.close(); ble.h = null; ble.inited = false; portOf(ctx)?.radio('ble', false); },
  getInitialized(ctx) { return state(ctx).inited; },
  createServer(ctx) {
    const ble = state(ctx);
    if (!ble.inited) BLEDevice.init(ctx, '');
    if (!ble.server) ble.server = new BLEServer(ctx);
    return ble.server;
  },
  getServer(ctx) { return state(ctx).server; },
  getAdvertising(ctx) { const ble = state(ctx); if (!ble.adv) ble.adv = new BLEAdvertising(ctx); return ble.adv; },
  startAdvertising(ctx) { BLEDevice.getAdvertising(ctx).start(); },
  stopAdvertising(ctx) { state(ctx).adv?.stop(); },
  setMTU(ctx, mtu) { const ble = state(ctx); ble.mtu = Math.max(23, Math.min(517, mtu | 0)); ble.h?.setMaxMtu(ble.mtu); return 0; },
  getMTU(ctx) { return state(ctx).mtu; },
  getAddress(ctx) { const p = portOf(ctx); return new BLEAddress(ctx, p ? p.mac('bt') : '24:6f:28:5a:1c:06'); },
  setPower(ctx) { return true; },
  setDeviceName(ctx, name) { const ble = state(ctx); ble.name = cstr(name); ble.h?.setName(ble.name); },
  toString(ctx) { return `BD Address: ${BLEDevice.getAddress(ctx).toString()}`; },
};
const statics = (ret, f) => ({ ret, fn: f });
const DEVICE_STATICS = {
  init: statics('void', BLEDevice.init), deinit: statics('void', BLEDevice.deinit), getInitialized: statics('bool', BLEDevice.getInitialized),
  createServer: statics('BLEServer*', BLEDevice.createServer), getServer: statics('BLEServer*', BLEDevice.getServer),
  getAdvertising: statics('BLEAdvertising*', BLEDevice.getAdvertising), startAdvertising: statics('void', BLEDevice.startAdvertising),
  stopAdvertising: statics('void', BLEDevice.stopAdvertising), setMTU: statics('esp_err_t', BLEDevice.setMTU), getMTU: statics('uint16_t', BLEDevice.getMTU),
  getAddress: statics('BLEAddress', BLEDevice.getAddress), setPower: statics('bool', BLEDevice.setPower), setDeviceName: statics('void', BLEDevice.setDeviceName),
  toString: statics('String', BLEDevice.toString),
};
class BLEDeviceClass extends NetLib {}

// ---------- BLEServer ----------
class BLEServer extends NetLib {
  constructor(ctx) {
    super(ctx);
    this._services = []; this._cb = null; this._conns = new Map(); this._advOnDisc = false; this._lastId = 0;
    radio(ctx);
  }
  createService(uuid) {
    const u = normUuid(uuid);
    if (!validUuid(u)) this._hint(`"${cstr(uuid)}" is not a valid BLE UUID: use 4 hex digits ("180F") or the 36-character form ("4fafc201-1fb5-459e-8fcc-c5c9c331914b").`);
    const s = new BLEService(this._ctx, this, u);
    this._services.push(s);
    return s;
  }
  getServiceByUUID(uuid) { const u = normUuid(uuid); return this._services.find(s => s._uuid === u) || null; }
  removeService(svc) { this._services = this._services.filter(s => s !== svc); state(this._ctx).h?.removeService(svc?._spec); }
  setCallbacks(cb) { this._cb = cb; }
  getAdvertising() { return BLEDevice.getAdvertising(this._ctx); }
  startAdvertising() { BLEDevice.startAdvertising(this._ctx); }
  advertiseOnDisconnect(on) { this._advOnDisc = !!on; }
  getConnectedCount() { return this._conns.size; }
  getConnId() { return this._lastId; }
  getPeerMTU(id) { return this._conns.get(+id)?.mtu ?? 23; }
  disconnect(id) { const c = this._conns.get(+id) ?? [...this._conns.values()][0]; if (c) state(this._ctx).h?.disconnect(c); }
  updatePeerMTU() {}
  _param(conn) { return { connect: { conn_id: conn.id, remote_bda: [0x5a, 0x3c, 0x91, 0x7e, 0x20, 0x4b] }, disconnect: { conn_id: conn.id, reason: 0x13 }, mtu: { conn_id: conn.id, mtu: conn.mtu } }; }
  _connected(conn) {
    this._conns.set(conn.id, conn);
    this._lastId = conn.id;
    queueUser(this._ctx, this._cb, 'onConnect', [this, this._param(conn)]);
  }
  _disconnected(conn) {
    this._conns.delete(conn.id);
    queueUser(this._ctx, this._cb, 'onDisconnect', [this, this._param(conn)]);
    const p = portOf(this._ctx);
    if (!p) return;
    if (this._advOnDisc) { BLEDevice.startAdvertising(this._ctx); return; }
    const gen = p.gen;
    p.net.after(3e6, () => {
      const h = state(this._ctx).h;
      if (p.gen !== gen || !h || h.advertising || this._conns.size) return;
      p.log('warn', 'Stopped advertising after the phone disconnected, so the phone cannot find it again.',
        'Call pServer->startAdvertising(); (or BLEDevice::startAdvertising();) in your onDisconnect() callback.');
    });
  }
  _mtu(conn, mtu) { queueUser(this._ctx, this._cb, 'onMtuChanged', [this, { mtu: { conn_id: conn.id, mtu } }]); }
}
const SERVER_METHODS = {
  createService: 'BLEService*', getServiceByUUID: 'BLEService*', removeService: 'void', setCallbacks: 'void', getAdvertising: 'BLEAdvertising*',
  startAdvertising: 'void', advertiseOnDisconnect: 'void', getConnectedCount: 'uint32_t', getConnId: 'uint16_t', getPeerMTU: 'uint16_t',
  disconnect: 'void', updatePeerMTU: 'void',
};

// ---------- BLEService ----------
class BLEService extends NetLib {
  constructor(ctx, server, uuid) {
    super(ctx);
    this._server = server; this._uuid = uuid; this._chars = []; this._started = false;
    this._spec = { uuid, chars: [] };
  }
  createCharacteristic(uuid, props = 0) {
    const u = normUuid(uuid);
    if (!validUuid(u)) this._hint(`"${cstr(uuid)}" is not a valid BLE UUID for a characteristic.`);
    if (this._chars.some(c => c._uuid === u)) this._hint(`This service already has a characteristic ${short(u)}: give every characteristic its own UUID.`);
    const c = new BLECharacteristic(this._ctx, u, props);
    this.addCharacteristic(c);
    return c;
  }
  addCharacteristic(c) { if (!this._chars.includes(c)) { this._chars.push(c); this._spec.chars.push(c._spec); c._service = this; } }
  getCharacteristic(uuid) { const u = normUuid(uuid); return this._chars.find(c => c._uuid === u) || null; }
  start() {
    this._started = true;
    radio(this._ctx)?.addService(this._spec);
  }
  stop() { this._started = false; state(this._ctx).h?.removeService(this._spec); }
  getUUID() { return new BLEUUID(this._ctx, this._uuid); }
  getServer() { return this._server; }
  toString() { return `UUID: ${this._uuid}`; }
}
const SERVICE_METHODS = { createCharacteristic: 'BLECharacteristic*', addCharacteristic: 'void', getCharacteristic: 'BLECharacteristic*', start: 'void', stop: 'void', getUUID: 'BLEUUID', getServer: 'BLEServer*', toString: 'String' };

// ---------- BLECharacteristic ----------
const PROP_NAMES = [[1, 'read'], [2, 'write'], [32, 'writeNoResponse'], [4, 'notify'], [16, 'indicate']];
class BLECharacteristic extends NetLib {
  constructor(ctx, uuid, props = 0) {
    super(ctx);
    this._uuid = normUuid(uuid); this._props = props | 0; this._cb = null; this._descs = []; this._service = null; this._subs = 0;
    this._spec = { uuid: this._uuid, props: [], value: new Uint8Array(0), descriptors: [], _obj: this };
    this._syncProps();
  }
  _syncProps() {
    this._spec.props = PROP_NAMES.filter(([bit]) => this._props & bit).map(([, n]) => n);
    const d = this._descs.map(x => x._uuid);
    // the client configuration descriptor (2902) is what lets the phone switch notifications on
    if ((this._props & 20) && !d.includes(normUuid('2902'))) d.unshift(normUuid('2902'));
    this._spec.descriptors = d;
  }
  setReadProperty(on) { this._setBit(1, on); }
  setWriteProperty(on) { this._setBit(2, on); }
  setNotifyProperty(on) { this._setBit(4, on); }
  setIndicateProperty(on) { this._setBit(16, on); }
  setWriteNoResponseProperty(on) { this._setBit(32, on); }
  setBroadcastProperty(on) { this._setBit(8, on); }
  _setBit(bit, on) { this._props = on ? this._props | bit : this._props & ~bit; this._syncProps(); }
  setCallbacks(cb) { this._cb = cb; }
  addDescriptor(d) {
    if (!(d instanceof BLEDescriptor)) return;
    if (!this._descs.includes(d)) { this._descs.push(d); d._char = this; }
    this._syncProps();
  }
  getDescriptorByUUID(uuid) { const u = normUuid(uuid); return this._descs.find(d => d._uuid === u) || null; }
  setValue(a, b) {
    let bytes;
    const types = this._ctx.argTypes || [];
    if (b !== undefined) bytes = bytesArg(a, b);
    else if (typeof a === 'string') bytes = bytesArg(a);
    else if (typeof a === 'number' || typeof a === 'boolean') bytes = numberBytes(Number(a), types[0]);
    else if (a && typeof a.get === 'function' && a.get.length === 0) { const v = a.get(); bytes = typeof v === 'number' ? numberBytes(v, a.type || types[0]) : bytesArg(v); }
    else bytes = bytesArg(cstr(a));
    if (bytes.length > 512) { this._hint(`A BLE characteristic value is at most 512 bytes; setValue() got ${bytes.length}.`); bytes = bytes.slice(0, 512); }
    this._spec.value = bytes;
  }
  getValue() { return new BLEValue(this._ctx, text(this._spec.value)); }
  getData() { const v = this._spec.value, out = new Uint8Array(v.length + 1); out.set(v); return out; }
  getLength() { return this._spec.value.length; }
  getUUID() { return new BLEUUID(this._ctx, this._uuid); }
  getHandle() { return 0x2a + (this._service?._chars.indexOf(this) ?? 0) * 3; }
  getService() { return this._service; }
  getProperties() { return this._props; }
  toString() { return `UUID: ${this._uuid}, properties: ${this._props}`; }
  notify(isNotification = true) { this._send(!isNotification); }
  indicate() { this._send(true); }
  _send(indicate) {
    const h = state(this._ctx).h, p = portOf(this._ctx);
    if (!h || !p) return;
    if (!this._service?._started) { this._hint('notify(): the service of this characteristic was never started — call pService->start() in setup().'); return; }
    const res = h.notify(this._spec, this._spec.value, indicate);
    if (res.sent) p.tx(1200);
    if (res.cut) this._hint(`notify() sent only the first bytes of a ${this._spec.value.length}-byte value: a notification carries at most MTU − 3 bytes (20 with the default MTU of 23). Send shorter values, or let the phone ask for a bigger MTU.`);
  }
  _param(conn, bytes) { return { write: { conn_id: conn.id, len: bytes ? bytes.length : 0, handle: this.getHandle() }, read: { conn_id: conn.id, handle: this.getHandle() } }; }
  _written(bytes, conn) {
    this._spec.value = Uint8Array.from(bytes);
    queueUser(this._ctx, this._cb, 'onWrite', [this, this._param(conn, bytes)]);
  }
  _read(conn, done) {
    if (hasUser(this._cb, 'onRead')) queueUser(this._ctx, this._cb, 'onRead', [this, this._param(conn)], done);
    else done();
  }
  _subscribed(conn, on) {
    this._subs = Math.max(0, this._subs + (on ? 1 : -1));
    queueUser(this._ctx, this._cb, 'onSubscribe', [this, this._param(conn), on ? (this._props & 16 ? 2 : 1) : 0]);
  }
}
// What getValue() returns: a String on ESP32 core 3.x, a std::string on core 2.x (most tutorials). The value turns into
// either (String v = c->getValue(); and std::string v = c->getValue(); both work) and has the methods both share.
class BLEValue extends NetLib {
  constructor(ctx, s) { super(ctx); this._s = s; }
  as(t) {
    const want = Array.isArray(t) ? t[0] : t;
    if (want === 'String' || want === 'std::string') return this._s;
    this._hint(`getValue() gives text: keep it in a String (String value = pCharacteristic->getValue();), then use value.toInt() or value.c_str().`);
    return /^(int|long|float|double|u?int\d+_t|byte|char|bool)/.test(String(want)) ? 0 : this._s;
  }
  c_str() { return this._s; }
  length() { return this._s.length; }
  size() { return this._s.length; }
  empty() { return !this._s.length; }
  isEmpty() { return !this._s.length; }
  'operator[]'(i) { return this._s.charCodeAt(i) || 0; }
  toInt() { const m = /^\s*[-+]?\d+/.exec(this._s); return m ? parseInt(m[0], 10) | 0 : 0; }
  toFloat() { const f = parseFloat(this._s); return Number.isFinite(f) ? f : 0; }
  indexOf(x, from = 0) { return this._s.indexOf(typeof x === 'number' ? String.fromCharCode(x) : cstr(x), from); }
  substring(a, b) { return this._s.substring(a, b); }
  equals(x) { return this._s === cstr(x); }
  toString() { return this._s; }          // Serial.println(c->getValue()) prints the text, as with core 3.x's String
}
const VALUE_METHODS = {
  as: 'T', c_str: 'const char*', length: 'size_t', size: 'size_t', empty: 'bool', isEmpty: 'bool', 'operator[]': 'char', toInt: 'long',
  toFloat: 'float', indexOf: 'int', substring: 'String', equals: 'bool',
};

const CHAR_METHODS = {
  setReadProperty: 'void', setWriteProperty: 'void', setNotifyProperty: 'void', setIndicateProperty: 'void', setWriteNoResponseProperty: 'void',
  setBroadcastProperty: 'void', setCallbacks: 'void', addDescriptor: 'void', getDescriptorByUUID: 'BLEDescriptor*', setValue: 'void',
  getValue: 'BLEValue', getData: 'uint8_t*', getLength: 'size_t', getUUID: 'BLEUUID', getHandle: 'uint16_t', getService: 'BLEService*',
  getProperties: 'uint8_t', toString: 'String', notify: 'void', indicate: 'void',
};

// ---------- descriptors ----------
class BLEDescriptor extends NetLib {
  constructor(ctx, uuid = '2901', maxLen = 100) { super(ctx); this._uuid = normUuid(uuid); this._value = new Uint8Array(0); this._max = maxLen; this._char = null; }
  setValue(a, b) { this._value = b !== undefined ? bytesArg(a, b) : bytesArg(cstr(a)); }
  getValue() { return this._value; }
  getLength() { return this._value.length; }
  getUUID() { return new BLEUUID(this._ctx, this._uuid); }
  setCallbacks() {}
  setAccessPermissions() {}
}
class BLE2902 extends BLEDescriptor {
  constructor(ctx) { super(ctx, '2902', 2); this._value = Uint8Array.of(0, 0); }
  getNotifications() { return !!this._char?._subs; }
  getIndications() { return !!this._char?._subs && !!(this._char._props & 16); }
  setNotifications(on) { this._value = Uint8Array.of(on ? 1 : 0, 0); }
  setIndications(on) { this._value = Uint8Array.of(on ? 2 : 0, 0); }
}
class BLE2901 extends BLEDescriptor {
  constructor(ctx) { super(ctx, '2901', 100); }
  setDescription(s) { this.setValue(s); }
}
const DESC_METHODS = { setValue: 'void', getValue: 'uint8_t*', getLength: 'size_t', getUUID: 'BLEUUID', setCallbacks: 'void', setAccessPermissions: 'void' };

// ---------- BLEAdvertising ----------
class BLEAdvertising extends NetLib {
  constructor(ctx) { super(ctx); this._uuids = []; this._scanResp = false; }
  addServiceUUID(uuid) { const u = normUuid(uuid); if (!this._uuids.includes(u)) this._uuids.push(u); }
  removeServiceUUID(uuid) { const u = normUuid(uuid); this._uuids = this._uuids.filter(x => x !== u); }
  setScanResponse(on) { this._scanResp = !!on; }
  setMinPreferred() {}
  setMaxPreferred() {}
  setMinInterval() {}
  setMaxInterval() {}
  setAppearance() {}
  setName(name) { const ble = state(this._ctx); ble.name = cstr(name); ble.h?.setName(ble.name); }
  reset() { this._uuids = []; }
  start() {
    const ble = state(this._ctx), p = portOf(this._ctx);
    if (!p) { this._noRadio('BLE advertising'); return true; }
    if (!ble.inited) this._hint('Call BLEDevice::init("name") before advertising, or the phone sees a device without a name.');
    const h = radio(this._ctx);
    h.setName(ble.name);
    h.advertise(true, this._uuids);
    p.tx(1500);
    return true;
  }
  stop() { state(this._ctx).h?.advertise(false); return true; }
}
const ADV_METHODS = {
  addServiceUUID: 'void', removeServiceUUID: 'void', setScanResponse: 'void', setMinPreferred: 'void', setMaxPreferred: 'void', setMinInterval: 'void',
  setMaxInterval: 'void', setAppearance: 'void', setName: 'void', reset: 'void', start: 'bool', stop: 'bool',
};

// ---------- callback base classes (the sketch derives from these) ----------
class BLEServerCallbacks extends NetLib { onConnect() {} onDisconnect() {} onMtuChanged() {} }
class BLECharacteristicCallbacks extends NetLib { onRead() {} onWrite() {} onNotify() {} onStatus() {} onSubscribe() {} }
class BLEDescriptorCallbacks extends NetLib { onRead() {} onWrite() {} }

const BLE_CLASSES = {
  BLEDevice: def(BLEDeviceClass, {}, { statics: DEVICE_STATICS }),
  BLEServer: def(BLEServer, SERVER_METHODS),
  BLEService: def(BLEService, SERVICE_METHODS),
  BLECharacteristic: def(BLECharacteristic, CHAR_METHODS, { statics: PROP }),
  BLEValue: def(BLEValue, VALUE_METHODS),
  BLEDescriptor: def(BLEDescriptor, DESC_METHODS),
  BLE2902: def(BLE2902, { ...DESC_METHODS, getNotifications: 'bool', getIndications: 'bool', setNotifications: 'void', setIndications: 'void' }),
  BLE2901: def(BLE2901, { ...DESC_METHODS, setDescription: 'void' }),
  BLEAdvertising: def(BLEAdvertising, ADV_METHODS),
  BLEUUID: def(BLEUUID, { toString: 'String', equals: 'bool', bitSize: 'uint8_t', clone: 'BLEUUID' }),
  BLEAddress: def(BLEAddress, { toString: 'String', equals: 'bool', clone: 'BLEAddress' }),
  BLEServerCallbacks: def(BLEServerCallbacks, { onConnect: 'void', onDisconnect: 'void', onMtuChanged: 'void' }, { callbacks: { onConnect: 'void(BLEServer*)', onDisconnect: 'void(BLEServer*)', onMtuChanged: 'void(BLEServer*, esp_ble_gatts_cb_param_t*)' } }),
  BLECharacteristicCallbacks: def(BLECharacteristicCallbacks, { onRead: 'void', onWrite: 'void', onNotify: 'void', onStatus: 'void', onSubscribe: 'void' }, { callbacks: { onRead: 'void(BLECharacteristic*)', onWrite: 'void(BLECharacteristic*)', onNotify: 'void(BLECharacteristic*)', onSubscribe: 'void(BLECharacteristic*, esp_ble_gatts_cb_param_t*, uint16_t)' } }),
  BLEDescriptorCallbacks: def(BLEDescriptorCallbacks, { onRead: 'void', onWrite: 'void' }, { callbacks: { onRead: 'void(BLEDescriptor*)', onWrite: 'void(BLEDescriptor*)' } }),
};
const BLE_BOARDS = ['esp32', 'esp32c3'];
const BLE_DOC = 'ESP32 / ESP32-C3 BLE server: BLEDevice::init("MyArm"); BLEServer *pServer = BLEDevice::createServer(); BLEService *pService = pServer->createService(SERVICE_UUID); BLECharacteristic *pChar = pService->createCharacteristic(CHAR_UUID, BLECharacteristic::PROPERTY_WRITE); pService->start(); BLEDevice::startAdvertising();';

export const BLE_LIBS = {
  'BLEDevice.h': {
    classes: BLE_CLASSES,
    constants: { ESP_GATT_PERM_READ: 1, ESP_GATT_PERM_WRITE: 16, ESP_PWR_LVL_P9: 7, ESP_PWR_LVL_N0: 3, ESP_BLE_PWR_TYPE_DEFAULT: 9 },
    types: { esp_ble_gatts_cb_param_t: () => ({}) },
    typedefs: { esp_err_t: 'int' },
    boards: BLE_BOARDS,
    doc: BLE_DOC,
  },
  'BLEServer.h': { requires: ['BLEDevice.h'], boards: BLE_BOARDS, doc: 'Part of the ESP32 BLE library (BLEServer, BLEServerCallbacks): include BLEDevice.h too.' },
  'BLEUtils.h': { requires: ['BLEDevice.h'], boards: BLE_BOARDS, doc: 'Part of the ESP32 BLE library (UUID helpers).' },
  'BLE2902.h': { requires: ['BLEDevice.h'], boards: BLE_BOARDS, doc: 'The notification switch descriptor: pCharacteristic->addDescriptor(new BLE2902());' },
  'BLE2901.h': { requires: ['BLEDevice.h'], boards: BLE_BOARDS, doc: 'A text description for a characteristic: BLE2901 *d = new BLE2901(); d->setDescription("Servo angle"); pChar->addDescriptor(d);' },
};

export { BLEDevice, BLEServer, BLEService, BLECharacteristic, BLE2902, BLEAdvertising, BLEUUID, normUuid };
