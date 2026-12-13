// Robotics Lab — simulated ESP‑NOW: connectionless frames of at most 250 bytes between ESP32/ESP8266 boards,
// addressed by the receiver's Wi‑Fi MAC (station interface, or the soft‑AP MAC while its AP runs).
//
// Real behaviour kept: the sender's callback reports success only when a board with that MAC is powered, has its
// Wi‑Fi radio on and listens on the same channel (a board joined to LabNet sits on the router's channel 6, an idle
// station on channel 1); a failed unicast is retried for ~20 ms before the failure is reported; broadcast
// (FF:FF:FF:FF:FF:FF) always reports success; the receiver's callback runs only after esp_now_init() and
// esp_now_register_recv_cb().

import { macFor, parseMac, macStr, BROADCAST_MAC } from './util.js';

export const ESPNOW_MAX = 250;
const AIR_US = 600, BYTE_US = 8, RETRY_US = 20000;

export class EspNow {
  constructor(net) { this.net = net; this.nodes = new Map(); }
  reset() { this.nodes.clear(); }
  boardDown(devId) { this.nodes.delete(devId); }
  // a board starts ESP‑NOW: { onRecv(srcMacBytes, bytes, info), onSent(dstMacBytes, ok, why) } — why (a failed
  // unicast): 'nomac' (no board has that MAC), 'self', 'off' (not running), 'radio' (its Wi‑Fi is off) or 'channel',
  // as it was when the frame went out
  init(port, cb) {
    const node = { port, devId: port.id, cb, peers: new Map() };
    this.nodes.set(port.id, node);
    port.espnowOn = true;
    port.radio('espnow', true);
    return node;
  }
  deinit(port) { this.nodes.delete(port.id); port.espnowOn = false; port.radio('espnow', false); }
  node(devId) { return this.nodes.get(devId) || null; }
  // the channel a board's radio listens on
  channelOf(devId) {
    const w = this.net.wifi, st = w.station(devId);
    if (st?.status === 'connected' && st.net) return st.net.channel;
    const ap = w.apOf(devId);
    if (ap) return ap.channel;
    const p = this.net.ports.get(devId);
    return p?.channel || 1;
  }
  // which board has this MAC (station MAC, or AP MAC while the AP runs)? A board whose sketch has not touched its
  // radio yet is still there, with its Wi‑Fi off.
  boardWithMac(mac) {
    for (const dev of this.net.sim.devices.values()) {
      if (!dev.mcu || !dev.def?.radio?.espnow) continue;
      if (macFor(dev.id, dev.type, 'sta') === mac || (this.net.wifi.apOf(dev.id) && macFor(dev.id, dev.type, 'ap') === mac)) return this.net.port(dev);
    }
    return null;
  }
  // returns null when queued (the send callback follows), or an error name when esp_now_send() fails at once
  send(port, dstMac, bytes) {
    const node = this.nodes.get(port.id);
    if (!node) return 'NOT_INIT';
    if (bytes.length > ESPNOW_MAX) return 'ARG';
    const targets = [];
    if (dstMac == null) targets.push(...node.peers.keys());
    else {
      const m = macStr(parseMac(dstMac) || []);
      if (!node.peers.has(m)) return 'NOT_FOUND';
      targets.push(m);
    }
    if (!targets.length) return 'NOT_FOUND';
    if (port.wifiMode === 'off') return 'IF';
    const myCh = this.channelOf(port.id);
    const src = parseMac(port.wifiMode === 'ap' ? port.mac('ap') : port.mac('sta'));
    port.tx(AIR_US + bytes.length * BYTE_US);
    for (const mac of targets) {
      const peer = node.peers.get(mac);
      const ch = peer.channel || myCh;
      const air = AIR_US + bytes.length * BYTE_US;
      if (mac === BROADCAST_MAC) {
        for (const p of this.net.ports.values()) {
          if (p === port || !p.running || p.wifiMode === 'off' || this.channelOf(p.id) !== ch) continue;
          this.deliver(p, src, bytes, air, mac);
        }
        this.net.after(air + 200, () => this.sent(node, mac, true));
        continue;
      }
      const rx = this.boardWithMac(mac);
      const why = !rx ? 'nomac' : rx === port ? 'self' : !rx.running ? 'off' : rx.wifiMode === 'off' ? 'radio'
        : this.channelOf(rx.id) !== ch || ch !== myCh ? 'channel' : null;
      if (!why) {
        this.deliver(rx, src, bytes, air, mac);
        this.net.after(air + 300, () => this.sent(node, mac, true));
      } else this.net.after(RETRY_US + air, () => this.sent(node, mac, false, why));
    }
    return null;
  }
  deliver(rx, src, bytes, air, dst) {
    const copy = bytes.slice();
    this.net.after(air, () => {
      const n = this.nodes.get(rx.id);
      if (!n || !rx.running) return;
      n.cb.onRecv?.(Uint8Array.from(src), copy, { dst, rssi: -45 - (rx.id.length % 7) });
    });
  }
  sent(node, mac, ok, why = null) {
    if (this.nodes.get(node.devId) !== node) return;
    node.cb.onSent?.(Uint8Array.from(parseMac(mac)), ok, why);
  }
}

export { macFor, BROADCAST_MAC };
