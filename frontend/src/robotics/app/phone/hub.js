// Phone — the active data link shared by Terminal, Controller, Sliders and Tilt (framework-free, tested in Node).
//
// One link at a time, like the controller apps people use with their robots: Bluetooth Classic SPP, BLE UART
// (HM-10 FFE1 / Nordic UART, or any writable + notifying characteristic chosen in BLE Explorer), TCP, a WebSocket,
// or UDP (send to host:port, listen on a local port). Everything sent and received goes into one terminal log with
// simulated timestamps. The hub lives as long as the simulated radio world (one per sim.net), so closing the phone
// panel does not drop the connection — like putting a real phone in your pocket.
import { TermLog, toBytes } from './codec.js';

const LINK_KINDS = {
  spp: 'Bluetooth',
  'ble-uart': 'BLE UART',
  tcp: 'TCP',
  ws: 'WebSocket',
  udp: 'UDP',
};

const message = e => String(e?.message || e || 'Something went wrong.');

/**
 * Why a link dropped, in plain words, from the radio world's reason: 'reset' / 'restart' (the board restarted: Reset,
 * a new upload, a brownout), 'power' (a module lost its supply), 'load' (another design was opened, or the whole
 * simulation started again), 'removed' (the board left the bench). `name` is the board's label on the bench when the
 * link knows it (a TCP link or WebSocket would otherwise only have an address).
 */
export function dropReason(name, why, otherwise = `${name} closed the connection.`) {
  if (why === 'reset' || why === 'restart') return `${name} restarted (Reset, a new upload or a power dip). Tap Reconnect once its sketch is running again.`;
  if (why === 'power') return `${name} lost its power. Check its supply wires, then tap Reconnect.`;
  if (why === 'load') return 'The simulation started again. Tap Reconnect once the sketch is running.';
  if (why === 'removed') return `${name} was removed from the bench.`;
  return otherwise;
}
/** What the link bar says when the board behind a dropped link is no longer on the bench. */
// (short: the link bar shows two lines, and what to do comes first after the fact)
export const goneText = name => `${name} isn’t on the bench any more. Tap Connect to pick another device.`;

export class PhoneHub {
  constructor(net, clock = () => 0) {
    this.net = net;
    this.clock = clock;
    this.link = null;            // { kind, name, target, send(bytes) → Promise|void, close() }
    this.busy = null;            // label while connecting
    this.error = null;           // last connection error, plain words
    this.gatt = null;            // the BLE Explorer's connection (shown in the status bar)
    this.log = new TermLog();
    this.listeners = new Set();
    this.token = 0;              // ignores connections that finish after the user moved on
    this.again = null;           // { label, make, name, dev, type, board } of a link the robot dropped: Reconnect opens it again
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { for (const fn of this.listeners) fn(this); }
  note(text) { this.log.push('sys', text, this.clock()); }

  get connected() { return !!this.link; }
  /** The board behind the link the robot dropped is no longer on the bench (removed, or another design was opened). */
  get gone() {
    const a = !this.link && !this.busy ? this.again : null;
    if (!a?.dev || typeof this.net?.device !== 'function') return false;
    const d = this.net.device(a.dev);
    return !d || (a.type && d.type !== a.type);
  }
  /** The link the robot dropped (its name), when Reconnect can open it again. */
  get reconnectTo() { return !this.link && !this.busy && this.again && !this.gone ? this.again.name : null; }
  /** Why the phone is not connected (what the link bar shows), or null. */
  get problem() { return this.gone ? goneText(this.again.board || this.again.name) : this.error; }

  /** BLE Explorer's current GATT connection (or null). */
  setGatt(gatt) {
    this.gattOff?.();
    this.gatt = gatt;
    this.gattOff = gatt?.onClose?.(() => { if (this.gatt === gatt) { this.gatt = null; this.gattOff = null; this.emit(); } });
    this.emit();
  }
  /** "Bluetooth · HC-05" */
  get label() { return this.link ? `${LINK_KINDS[this.link.kind]} · ${this.link.name}` : ''; }

  /** Bluetooth Classic SPP or BLE UART, from a bt.scan() entry. */
  connectBt(dev) {
    const name = dev.name || dev.id;
    return this.open(`Connecting to ${name}…`, async () => {
      const link = await this.net.phone.bt.connect(dev.id);
      return this.wrapLink(link, link.kind === 'ble-uart' ? 'ble-uart' : 'spp', link.name || name, dev.id);
    });
  }

  connectTcp(host, port) {
    const target = `${host}:${port}`;
    return this.open(`Connecting to ${target}…`, async () => {
      const link = await this.net.phone.tcp(host, port);
      return this.wrapLink(link, 'tcp', target, target);
    });
  }

  connectWs(url) {
    return this.open(`Connecting to ${url}…`, async () => {
      const sock = await this.net.phone.ws(url);
      const offs = [];
      const board = sock.label || 'The robot';
      const l = {
        kind: 'ws', name: url.replace(/^ws:\/\//, ''), target: url, dev: sock.dev || null, board: sock.label || '',
        send: data => sock.send(typeof data === 'string' ? data : toBytes(data)),
        start: () => offs.push(sock.onMessage(d => this.rx(l, d)), sock.onClose(why => this.dropped(l, dropReason(board, why, `${board} closed the WebSocket.`)))),
        close: () => { offs.forEach(off => typeof off === 'function' && off()); sock.close(); },
      };
      return l;
    });
  }

  /** UDP has no connection: sends go to host:port, and the phone listens on listenPort for replies. */
  useUdp(host, port, listenPort) {
    return this.open(`Opening UDP port ${listenPort}…`, async () => {
      const udp = this.net.phone.udp;
      const l = {
        kind: 'udp', name: `${host}:${port}`, target: `${host}:${port}`,
        send: data => udp.send(host, port, toBytes(data)),
        close: () => off?.(),
      };
      const off = listenPort ? udp.listen(listenPort, d => this.rx(l, d)) : null;
      return l;
    });
  }

  /**
   * Any writable characteristic (+ optional notifying one) of a BLE connection made in BLE Explorer, used as a
   * serial link. Writes are split into MTU−3 byte packets, as a real phone must.
   */
  useGatt(gatt, { name, write, notify }) {
    return this.open(`Opening ${name}…`, async () => {
      const chunk = Math.max(20, (gatt.mtu || 23) - 3);
      const noResp = write.props.includes('writeNoResponse');
      const offs = [];
      const l = {
        kind: 'ble-uart', name, target: name, gatt,
        send: async data => {
          const b = toBytes(data);
          for (let i = 0; i < b.length; i += chunk) await write.write(b.subarray(i, i + chunk), !noResp);
        },
        start: () => {
          if (notify) offs.push(notify.subscribe(d => this.rx(l, d)));
          offs.push(gatt.onClose?.(why => this.dropped(l, dropReason(name, why, `${name} disconnected.`))));
        },
        close: () => offs.forEach(off => typeof off === 'function' && off()),
      };
      return l;
    }, { again: false });
  }

  // again: Reconnect may open it again with the same make() (not for a BLE Explorer connection, which the Explorer owns)
  async open(label, make, { again = true } = {}) {
    const token = ++this.token;
    this.closeLink();
    this.busy = label;
    this.error = null;
    this.emit();
    try {
      const link = await make();
      if (token !== this.token) { link.close(); return false; }
      const dev = link.dev || null;
      link.again = again ? { label, make, name: link.name, dev, type: dev ? this.net.device?.(dev)?.type || null : null, board: link.board || '' } : null;
      this.again = null;
      this.link = link;
      this.busy = null;
      this.note(`Connected: ${this.label}`);
      // listen only now: what the robot sent while the link opened is held by the link and arrives after this note
      link.start?.();
      this.emit();
      return true;
    } catch (e) {
      if (token !== this.token) return false;
      this.busy = null;
      this.error = message(e);
      this.note(`Could not connect: ${this.error}`);
      this.emit();
      return false;
    }
  }

  // link.dev / link.label: the part on the bench behind the link (sim/net). A TCP link is named by its address, so its
  // drops name the board instead ("WebCar restarted …", not "192.168.1.5:23 restarted …").
  wrapLink(link, kind, name, target) {
    const offs = [];
    const board = link.label && link.label !== name ? link.label : '';
    const who = kind === 'tcp' && board ? board : name;
    const l = {
      kind, name, target, dev: link.dev || null, board,
      send: data => link.send(typeof data === 'string' ? data : toBytes(data)),
      start: () => offs.push(link.onData(d => this.rx(l, d)), link.onClose(why => this.dropped(l, dropReason(who, why)))),
      close: () => { offs.forEach(off => typeof off === 'function' && off()); link.close(); },
    };
    return l;
  }

  rx(l, data) {
    if (this.link !== l) return;
    this.log.push('rx', data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? toBytes(data) : String(data), this.clock());
  }

  dropped(l, why) {
    if (this.link !== l) return;
    this.link = null;
    this.error = why;
    this.again = l.again || null;
    this.note(`Disconnected. ${why}`);
    this.emit();
  }

  /** Open the link the robot dropped again (same device or address). */
  reconnect() {
    const a = this.again;
    return a ? this.open(a.label, a.make) : Promise.resolve(false);
  }

  closeLink() {
    const l = this.link;
    if (!l) return;
    this.link = null;
    try { l.close(); } catch { /* already closed on the robot's side */ }
    this.note(`Disconnected from ${LINK_KINDS[l.kind]} · ${l.name}.`);
  }

  /** User pressed Disconnect (also cancels a connection in progress). */
  disconnect() {
    this.token++;
    this.busy = null;
    this.again = null;
    this.closeLink();
    this.emit();
  }

  /** Send text or bytes over the active link; false when there is none. */
  send(data) {
    const l = this.link;
    if (!l) return false;
    const bytes = toBytes(data);
    if (!bytes.length) return true;
    this.log.push('tx', bytes, this.clock());
    Promise.resolve()
      .then(() => l.send(typeof data === 'string' ? data : bytes))
      .catch(e => { if (this.link === l) this.note(`Send failed: ${message(e)}`); });
    return true;
  }
}

const hubs = new WeakMap();
/** The hub of one simulated radio world. */
export function hubFor(net, clock) {
  let h = hubs.get(net);
  if (!h) { h = new PhoneHub(net, clock); hubs.set(net, h); }
  else if (clock) h.clock = clock;
  return h;
}

/**
 * The link type a Connect sheet opens on: the last one used, unless it has nothing to offer now and another type
 * the app supports has (a BLE robot after a Classic one, or a Bluetooth module while the phone is off Wi‑Fi).
 * modes: the app's link types ('bt', 'ble', 'tcp', 'udp', 'ws'); devices: phone.bt.scan(); wifi: is the phone on Wi‑Fi.
 */
export function startMode(modes, last, devices = [], wifi = false) {
  const has = {
    bt: devices.some(d => d.kind === 'classic' && d.inRange !== false),
    ble: devices.some(d => d.kind === 'ble' && d.uart),
    tcp: wifi, udp: wifi, ws: wifi,
  };
  const first = modes.includes(last) ? last : modes[0];
  return has[first] ? first : modes.find(m => has[m]) || first;
}
