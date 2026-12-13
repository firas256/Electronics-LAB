// Robotics Lab — simulated Bluetooth: Classic SPP serial devices (ESP32 BluetoothSerial, HC‑05, HC‑06) and BLE GATT
// peripherals (ESP32 BLE library, HM‑10), as the phone sees them.
//
// Real behaviour kept: SPP bytes arrive ~15 ms later (in order, ~20 kB/s); a PIN is checked when pairing; only one
// phone at a time; a BLE peripheral stops advertising when a phone connects (the ESP32 library does not restart it
// after a disconnect — the sketch must call startAdvertising()); ATT MTU 23 → 20-byte payloads until the phone
// negotiates more, notifications longer than MTU − 3 are cut; a phone must subscribe (CCCD) to get notifications.

import { toBytes, normUuid, shortUuid, uuidName, unit, hash32, Feed, onClosed, NUS_SERVICE, NUS_RX, NUS_TX, HM10_SERVICE, HM10_CHAR } from './util.js';

const SPP_US = 15000, SPP_BYTE_US = 50;          // latency, ~20 kB/s
const BLE_CI_US = 15000;                          // connection interval
export const DEFAULT_MTU = 23;

export class BtWorld {
  constructor(net) { this.net = net; this.devs = new Map(); this.connSeq = 0; }
  // a new design (net.reset): links still open end with 'load', like the boards' own radios
  reset(why = 'load') {
    for (const d of [...this.devs.values()]) this.drop(d, why);
    this.devs.clear();
  }
  prune(has) { for (const d of [...this.devs.values()]) if (!has(d.dev)) this.drop(d, 'removed'); }
  boardDown(devId, why) { for (const d of [...this.devs.values()]) if (d.dev === devId) this.drop(d, why); }
  ofDev(devId, kind) { return [...this.devs.values()].filter(d => d.dev === devId && (!kind || d.kind === kind)); }
  get(id) { return this.devs.get(String(id || '').toUpperCase()) || null; }
  drop(d, why) {
    if (d.closed) return;
    d.closed = true;
    if (d.kind === 'classic') d.link?._end(why, true);
    else for (const c of [...d.conns]) c._end(why, true);
    this.devs.delete(d.id);
    this.net.changed();
  }
  rssi(d) {
    const slot = Math.floor(this.net.now / 700000);
    return Math.round(-56 - 16 * unit(`bt|${d.id}`) + ((hash32(`${d.id}|${slot}`) % 5) - 2));
  }
  owner(d) { return this.net.device(d.dev); }

  // ---------- Bluetooth Classic SPP ----------
  // spec: { mac, name, pin (null = Just Works / SSP), onConnect(), onData(bytes), onDisconnect() }
  classic(devId, spec) {
    const id = spec.mac.toUpperCase();
    const old = this.devs.get(id);
    if (old) this.drop(old, 'restart');
    const d = { id, kind: 'classic', dev: devId, name: spec.name || 'ESP32', pin: spec.pin ?? null, cb: spec, link: null, closed: false, txBusy: 0, discoverable: true };
    this.devs.set(id, d);
    this.net.changed();
    const world = this;
    return {
      id,
      get connected() { return !!d.link && !d.closed; },
      get name() { return d.name; },
      setName(n) { d.name = String(n); world.net.changed(); },
      setPin(p) { d.pin = p == null || p === '' ? null : String(p); },
      setDiscoverable(on) { d.discoverable = !!on; world.net.changed(); },
      // bytes from the device to the phone
      write(bytes) {
        if (!d.link || d.closed) return 0;
        const b = toBytes(bytes);
        const t = Math.max(world.net.now + SPP_US, d.txBusy) + b.length * SPP_BYTE_US;
        d.txBusy = t;
        const link = d.link;
        world.net.at(t, () => link._deliver(b));
        return b.length;
      },
      disconnect() { d.link?._end('the board disconnected', true); },
      close(why = 'closed') { world.drop(d, why); },
    };
  }

  // ---------- BLE peripherals ----------
  // spec: { mac, name, maxMtu = 23, maxConns = 1, onConnect(conn), onDisconnect(conn), onWrite(char, bytes, conn), onRead(char, conn, done) }
  ble(devId, spec) {
    const id = spec.mac.toUpperCase();
    const old = this.devs.get(id);
    if (old) this.drop(old, 'restart');
    const d = {
      id, kind: 'ble', dev: devId, name: spec.name || '', cb: spec, conns: new Set(), closed: false, advertising: false, advUuids: [],
      services: [], maxMtu: spec.maxMtu || DEFAULT_MTU, maxConns: spec.maxConns || 1, stopAdvOnConnect: spec.stopAdvOnConnect !== false,
    };
    this.devs.set(id, d);
    this.net.changed();
    const world = this;
    return {
      id, dev: d,
      get name() { return d.name; },
      get advertising() { return d.advertising; },
      get connections() { return [...d.conns]; },
      setName(n) { d.name = String(n ?? ''); world.net.changed(); },
      setMaxMtu(n) { d.maxMtu = Math.max(DEFAULT_MTU, Math.min(517, n | 0)); },
      advertise(on, uuids) {
        if (uuids) d.advUuids = uuids.map(normUuid);
        if (d.advertising !== !!on) { d.advertising = !!on; world.net.changed(); }
      },
      // service: { uuid, chars: [{ uuid, props: [...], value: Uint8Array, descriptors: [uuid] }] } (the library keeps the objects)
      addService(svc) { if (!d.services.includes(svc)) d.services.push(svc); world.net.changed(); },
      removeService(svc) { d.services = d.services.filter(s => s !== svc); },
      notify(ch, bytes, indicate = false) { return world.notify(d, ch, bytes, indicate); },
      disconnect(conn) { for (const c of [...d.conns]) if (!conn || c === conn || c.id === conn) c._end('the board disconnected', true); },
      close(why = 'closed') { world.drop(d, why); },
    };
  }
  // send a notification/indication to every phone connection subscribed to this characteristic
  notify(d, ch, bytes, indicate) {
    const b = toBytes(bytes);
    let sent = 0, cut = false;
    for (const c of d.conns) {
      const subs = c.subs.get(ch);
      if (!subs?.size) continue;
      const n = Math.min(b.length, c.mtu - 3);
      if (n < b.length) cut = true;
      const part = b.slice(0, n);
      const t = Math.max(this.net.now + BLE_CI_US, c.txBusy);
      c.txBusy = t + (indicate ? BLE_CI_US : 1250);
      this.net.at(t, () => { if (c.open) for (const fn of [...subs]) fn(part.slice()); });
      sent++;
    }
    return { sent, cut };
  }

  // ---------- what the phone sees ----------
  scan(phone) {
    const out = [];
    for (const d of this.devs.values()) {
      const owner = this.owner(d);
      const mine = d.kind === 'classic' ? d.link?.phone === phone : [...d.conns].some(c => c.phone === phone);
      const visible = d.kind === 'classic' ? d.discoverable && (!d.link || mine) : d.advertising || mine;
      if (!visible) continue;
      const svc = d.kind === 'ble' ? [...new Set([...d.advUuids, ...(mine ? d.services.map(s => normUuid(s.uuid)) : [])])].map(shortUuid) : undefined;
      out.push({
        id: d.id, name: d.name || (d.kind === 'ble' ? '(no name)' : d.id), kind: d.kind, rssi: this.rssi(d),
        services: svc, uart: d.kind === 'ble' ? !!uartOf(d) : true,
        needsPin: d.kind === 'classic' && !!d.pin, paired: phone.paired.has(d.id), connected: mine,
        dev: d.dev, label: owner?.label || '', inRange: true,
      });
    }
    // paired devices that are switched off or out of range still show in the phone's list
    for (const [id, info] of phone.paired) {
      if (out.some(o => o.id === id)) continue;
      out.push({ id, name: info.name, kind: 'classic', rssi: null, needsPin: !!info.pin, paired: true, connected: false, dev: info.dev, label: info.label, inRange: false });
    }
    return out.sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999));
  }
}

// the UART service of a BLE peripheral: HM‑10 (FFE0/FFE1: one characteristic both ways) or Nordic UART (6E40…)
export function uartOf(d) {
  for (const s of d.services) {
    const u = normUuid(s.uuid);
    if (u === HM10_SERVICE) {
      const c = s.chars.find(x => normUuid(x.uuid) === HM10_CHAR);
      if (c) return { rx: c, tx: c, kind: 'HM-10' };
    }
    if (u === NUS_SERVICE) {
      const rx = s.chars.find(x => normUuid(x.uuid) === NUS_RX), tx = s.chars.find(x => normUuid(x.uuid) === NUS_TX);
      if (rx && tx) return { rx, tx, kind: 'Nordic UART' };
    }
  }
  return null;
}

// ---------- links (phone side) ----------
// SPP link: { id, kind: 'spp', name, dev, label (the part on the bench), send, onData, tapData, onClose, close, connected }
export function makeSppLink(net, phone, d) {
  const data = new Feed(), closes = new Set();
  let open = true, txBusy = 0, closedWhy = null;
  const link = {
    id: d.id, kind: 'spp', name: d.name, phone, dev: d.dev, label: net.device(d.dev)?.label || '',
    get connected() { return open; },
    send(x) {
      if (!open) return false;
      const b = toBytes(x);
      if (!b.length) return true;
      const t = Math.max(net.now + SPP_US, txBusy) + b.length * SPP_BYTE_US;
      txBusy = t;
      net.at(t, () => { if (open && !d.closed) d.cb.onData?.(b); });
      return true;
    },
    onData(fn) { return data.on(fn); },
    tapData(fn) { return data.tap(fn); },
    onClose(fn) { return onClosed(closes, closedWhy, fn); },
    close() { link._end('you disconnected', false); },
    _deliver(b) { if (open) data.push(b.slice()); },
    _end(why, fromDevice) {
      if (!open) return;
      open = false; closedWhy = why;
      if (d.link === link) d.link = null;
      phone._linkClosed(link);
      const owner = net.device(d.dev);
      net.log('info', owner, `The phone disconnected from ${d.name} (Bluetooth).`);
      const notify = () => { d.cb.onDisconnect?.(); };
      if (fromDevice) notify(); else net.after(SPP_US, notify);
      for (const fn of [...closes]) fn(why);
      closes.clear();
      net.changed();
    },
  };
  return link;
}

// BLE connection (phone side): the gatt object of WIRELESS.md plus the bookkeeping the peripheral needs
export function makeGatt(net, phone, d) {
  const closes = new Set();
  let closedWhy = null;
  const conn = {
    id: ++net.bt.connSeq, phone, open: true, mtu: DEFAULT_MTU, subs: new Map(), txBusy: 0, rxBusy: 0,
    _end(why, fromDevice) {
      if (!conn.open) return;
      conn.open = false; closedWhy = why;
      d.conns.delete(conn);
      phone._gattClosed(gatt);
      const owner = net.device(d.dev);
      net.log('info', owner, `The phone disconnected from ${d.name || 'the BLE device'} (BLE).`);
      const notify = () => d.cb.onDisconnect?.(conn);
      if (fromDevice) notify(); else net.after(BLE_CI_US, notify);
      for (const fn of [...closes]) fn(why);
      closes.clear();
      net.changed();
    },
  };
  const charApi = (svc, ch) => {
    const props = ch.props.slice();
    return {
      uuid: shortUuid(ch.uuid), name: ch.name || uuidName(ch.uuid, 'char'), props,
      descriptors: (ch.descriptors || []).map(u => ({ uuid: shortUuid(u), name: uuidName(u, 'desc') })),
      read() {
        if (!conn.open) return Promise.reject(new Error('Not connected.'));
        if (!props.includes('read')) return Promise.reject(new Error('This characteristic cannot be read (it has no READ property).'));
        return new Promise(resolve => {
          net.after(BLE_CI_US, () => {
            let answered = false;
            const respond = () => { if (answered) return; answered = true; net.after(BLE_CI_US, () => resolve(Uint8Array.from((ch.value || []).slice(0, 512)))); };
            if (d.cb.onRead) d.cb.onRead(ch, conn, respond); else respond();
            net.after(1e6, respond);
          });
        });
      },
      write(x, withResponse = true) {
        if (!conn.open) return Promise.reject(new Error('Not connected.'));
        const b = toBytes(x);
        const canW = props.includes('write'), canNR = props.includes('writeNoResponse');
        if (!canW && !canNR) return Promise.reject(new Error('This characteristic cannot be written (no WRITE property).'));
        let resp = withResponse;
        if (resp && !canW) resp = false;
        if (!resp && !canNR) resp = true;
        const max = conn.mtu - 3;
        if (!resp && b.length > max) return Promise.reject(new Error(`Too long for one write without response: ${b.length} bytes, but only ${max} fit (MTU ${conn.mtu}). Send it in pieces of ${max} bytes.`));
        if (b.length > 512) return Promise.reject(new Error('A BLE characteristic value is at most 512 bytes.'));
        // long writes (prepare/execute) take one round trip per MTU-sized piece
        const pieces = Math.max(1, Math.ceil(b.length / max));
        const t = Math.max(net.now + BLE_CI_US, conn.rxBusy) + (pieces - 1) * BLE_CI_US;
        conn.rxBusy = t + (resp ? BLE_CI_US : 1250);
        return new Promise(resolve => {
          net.at(t, () => {
            if (!conn.open) { resolve(); return; }
            ch.value = b.slice();
            d.cb.onWrite?.(ch, b.slice(), conn);
            if (resp) net.after(BLE_CI_US, () => resolve()); else resolve();
          });
        });
      },
      subscribe(fn) {
        if (!props.includes('notify') && !props.includes('indicate')) throw new Error('This characteristic does not send notifications.');
        if (!conn.subs.has(ch)) conn.subs.set(ch, new Set());
        const set = conn.subs.get(ch);
        set.add(fn);
        d.cb.onSubscribe?.(ch, conn, true);
        return () => { set.delete(fn); if (!set.size) { conn.subs.delete(ch); d.cb.onSubscribe?.(ch, conn, false); } };
      },
    };
  };
  const generic = { uuid: '1800', name: 'Generic Access', characteristics: [{ uuid: '2A00', name: 'Device Name', props: ['read'], descriptors: [],
    read: () => new Promise(r => net.after(BLE_CI_US * 2, () => r(toBytes(d.name)))), write: () => Promise.reject(new Error('The device name cannot be written.')), subscribe() { throw new Error('This characteristic does not send notifications.'); } }] };
  const gatt = {
    id: d.id, name: d.name, dev: d.dev, label: net.device(d.dev)?.label || '', conn,
    get mtu() { return conn.mtu; },
    get connected() { return conn.open; },
    services: [generic, ...d.services.map(s => ({ uuid: shortUuid(s.uuid), name: s.name || uuidName(s.uuid, 'service'), characteristics: s.chars.map(c => charApi(s, c)) }))],
    // the phone asks for a bigger MTU; the result is the smaller of both sides
    requestMtu(n = 517) {
      return new Promise(resolve => net.after(BLE_CI_US * 2, () => {
        if (conn.open) { conn.mtu = Math.max(DEFAULT_MTU, Math.min(n | 0, d.maxMtu)); d.cb.onMtu?.(conn, conn.mtu); }
        resolve(conn.mtu);
      }));
    },
    close() { conn._end('you disconnected', false); },
    onClose(fn) { return onClosed(closes, closedWhy, fn); },
    _char: uuid => { for (const s of d.services) for (const c of s.chars) if (normUuid(c.uuid) === normUuid(uuid)) return c; return null; },
  };
  gatt.find = uuid => {
    for (const s of gatt.services) for (const c of s.characteristics) if (normUuid(c.uuid) === normUuid(uuid)) return c;
    return null;
  };
  return gatt;
}

// BLE UART as a byte link: writes in MTU-sized pieces to the RX characteristic, notifications from TX arrive as data
export function makeBleUartLink(net, phone, d, gatt, uart) {
  const data = new Feed(), closes = new Set();
  const rx = gatt.find(uart.rx.uuid), tx = gatt.find(uart.tx.uuid);
  let queue = Promise.resolve(), closedWhy = null;
  const off = tx.subscribe(b => data.push(b));
  const link = {
    id: d.id, kind: 'ble-uart', name: d.name, phone, dev: d.dev, label: gatt.label, uart: uart.kind, gatt,
    get connected() { return gatt.connected; },
    send(x) {
      if (!gatt.connected) return false;
      const b = toBytes(x);
      const max = gatt.mtu - 3;
      const noResp = rx.props.includes('writeNoResponse');
      for (let i = 0; i < b.length; i += max) {
        const part = b.slice(i, i + max);
        queue = queue.then(() => (gatt.connected ? rx.write(part, !noResp) : null)).catch(() => {});
      }
      return true;
    },
    onData(fn) { return data.on(fn); },
    tapData(fn) { return data.tap(fn); },
    onClose(fn) { return onClosed(closes, closedWhy, fn); },
    close() { off(); gatt.close(); },
  };
  gatt.onClose(why => { closedWhy = why; phone._linkClosed(link); for (const fn of [...closes]) fn(why); closes.clear(); });
  return link;
}
