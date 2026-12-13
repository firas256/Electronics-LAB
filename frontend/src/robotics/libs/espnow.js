// ESP‑NOW between boards, through the simulated radio world (sim/net/espnow.js):
//   esp_now.h (ESP32 / ESP32-C3, ESP-IDF API) — esp_now_init, add_peer with esp_now_peer_info_t, send, send/receive
//     callbacks. The receive callback gets the sender's MAC as the first argument in a form that works with both
//     callback styles: core 2.x `(const uint8_t *mac, const uint8_t *data, int len)` and core 3.x
//     `(const esp_now_recv_info_t *info, const uint8_t *data, int len)` (info->src_addr).
//   espnow.h (ESP8266 SDK API) — esp_now_set_self_role, add_peer(mac, role, channel, key, keylen), send callback
//     with status 0 = delivered.
// Frames carry at most 250 bytes; a frame reaches a board only on the same Wi‑Fi channel; the send callback says
// whether the receiver acknowledged it (a board joined to LabNet sits on channel 6, an idle station on channel 1).
import { fn, deref } from './util.js';
import { perRun } from './wire.js';
import { portOf, queueUser, bytesArg, sketchBuf, macArg, macText } from './netcore.js';

const ESP_OK = 0, ESP_FAIL = -1;
const ERR = {
  ESP_ERR_ESPNOW_BASE: 0x3064, ESP_ERR_ESPNOW_NOT_INIT: 0x3065, ESP_ERR_ESPNOW_ARG: 0x3066, ESP_ERR_ESPNOW_NO_MEM: 0x3067, ESP_ERR_ESPNOW_FULL: 0x3068,
  ESP_ERR_ESPNOW_NOT_FOUND: 0x3069, ESP_ERR_ESPNOW_INTERNAL: 0x306a, ESP_ERR_ESPNOW_EXIST: 0x306b, ESP_ERR_ESPNOW_IF: 0x306c, ESP_ERR_ESPNOW_CHAN: 0x306d,
};
const ERR_NAME = Object.fromEntries([...Object.entries(ERR).map(([k, v]) => [v, k]), [ESP_OK, 'ESP_OK'], [ESP_FAIL, 'ESP_FAIL'], [0x3001, 'ESP_ERR_WIFI_NOT_INIT']]);
const MAX_PEERS = 20, MAX_LEN = 250;

const state = ctx => perRun(ctx, 'espnow', () => ({ node: null, recv: null, sent: null, role: 0, told: new Set(), okAt: new Map() }));
const EXPLAIN_AFTER_US = 1e6;
const hint = (ctx, msg) => ctx.hal.log?.('warn', msg);

// the MAC given to the sketch's callback: bytes, plus the fields of esp_now_recv_info_t / wifi_tx_info_t
function macInfo(src, dst, rssi = -50, channel = 1) {
  const a = Uint8Array.from(src);
  a.src_addr = Uint8Array.from(src);
  a.des_addr = Uint8Array.from(dst || []);
  a.rx_ctrl = { rssi, channel };
  return a;
}

// why a unicast frame was not acknowledged, in plain words, once per receiver and kind of problem. A wrong address is
// explained at once; a receiver that was off, had its radio off or sat on another channel a second later: if a frame
// to that MAC got through in the meantime, it was only not ready yet (still starting up), otherwise the reason is the
// receiver's state then.
function explainFail(ctx, mac, why, failedAt) {
  const st = state(ctx), p = portOf(ctx);
  if (!p) return;
  const net = p.net, rx = net.espnow.boardWithMac(mac);
  const myCh = net.espnow.channelOf(p.id), rxCh = rx && net.espnow.channelOf(rx.id);
  let kind, level = 'warn', msg, fix;
  if (!rx) {
    kind = 'nomac';
    const macs = [...net.sim.devices.values()].filter(d => d.mcu && d.def?.radio?.espnow && d.id !== p.id).map(d => `${d.label}: ${net.port(d).mac('sta')}`);
    msg = `ESP‑NOW: no board has the MAC ${mac}, so nobody acknowledged the frame.`;
    fix = macs.length ? `Copy the receiver's MAC exactly (WiFi.macAddress() prints it): ${macs.join(', ')}.` : 'Put the receiving board on the bench and copy its MAC address (print WiFi.macAddress() on it).';
  } else if (why === 'self') {
    kind = 'self';
    msg = `ESP‑NOW: ${mac} is this board's own MAC address.`;
    fix = 'Use the other board\'s MAC (print WiFi.macAddress() on the receiver).';
  } else if ((st.okAt.get(mac) ?? -1) > failedAt) {
    kind = 'late'; level = 'info';
    msg = `ESP‑NOW: ${rx.dev.label} was not ready yet (still starting up) when this board sent, so that frame was not acknowledged ("Delivery Fail"). The frames after it got through.`;
    fix = 'Normal right after power-up. To avoid it, let the sender wait a moment in setup() before it sends.';
  } else if (!rx.running) { kind = 'off'; msg = `ESP‑NOW: ${rx.dev.label} (${mac}) is not running, so it cannot answer.`; fix = 'Power the receiver and upload its sketch.'; }
  else if (rx.wifiMode === 'off') { kind = 'radio'; msg = `ESP‑NOW: ${rx.dev.label} has its Wi‑Fi radio off, so it hears nothing.`; fix = 'On the receiver call WiFi.mode(WIFI_STA); before esp_now_init().'; }
  else {
    kind = 'channel';
    msg = `ESP‑NOW: this board sends on channel ${myCh} but ${rx.dev.label} listens on channel ${rxCh}.`;
    fix = 'Both boards must be on the same Wi‑Fi channel: a board that joined LabNet is on its channel (6); otherwise set the channel with esp_wifi_set_channel() on both, or join both to the same network.';
  }
  if (st.told.has(`${mac} ${kind}`)) return;
  st.told.add(`${mac} ${kind}`);
  p.log(level, msg, fix);
}

function start(ctx, autoWifi) {
  const p = portOf(ctx), st = state(ctx);
  if (!p) { ctx.hal.log?.('info', 'ESP‑NOW needs the simulated radio world, which is not available here: nothing is sent or received.'); return ESP_OK; }
  if (p.wifiMode === 'off') {
    if (!autoWifi) { hint(ctx, 'esp_now_init() failed: the Wi‑Fi radio is off. Call WiFi.mode(WIFI_STA); before esp_now_init().'); return ERR.ESP_ERR_ESPNOW_INTERNAL; }
    p.setWifiMode('sta');
  }
  const gen = p.gen;
  st.node = p.net.espnow.init(p, {
    onRecv: (src, bytes, info) => {
      if (p.gen !== gen || !st.recv) return;
      queueUser(ctx, st.recv, null, [macInfo(src, p.mac('sta'), info?.rssi, p.net.espnow.channelOf(p.id)), sketchBuf(bytes), bytes.length]);
    },
    onSent: (dst, ok, why) => {
      if (p.gen !== gen) return;
      const mac = macText(dst), at = p.net.now;
      if (ok) st.okAt.set(mac, at);
      else if (why === 'nomac' || why === 'self') explainFail(ctx, mac, why, at);     // a wrong address: say so at once
      else p.net.after(EXPLAIN_AFTER_US, () => { if (p.gen === gen) explainFail(ctx, mac, why, at); });
      if (st.sent) queueUser(ctx, st.sent, null, [macInfo(dst, dst), ok ? 0 : 1]);
    },
  });
  return ESP_OK;
}

function addPeer(ctx, mac, channel, encrypt) {
  const st = state(ctx);
  if (!st.node) return ERR.ESP_ERR_ESPNOW_NOT_INIT;
  if (!mac) return ERR.ESP_ERR_ESPNOW_ARG;
  if (channel > 14) return ERR.ESP_ERR_ESPNOW_ARG;
  const key = macText(mac);
  if (st.node.peers.has(key)) return ERR.ESP_ERR_ESPNOW_EXIST;
  if (st.node.peers.size >= MAX_PEERS) return ERR.ESP_ERR_ESPNOW_FULL;
  st.node.peers.set(key, { channel: channel | 0, encrypt: !!encrypt });
  return ESP_OK;
}

function send(ctx, mac, data, len) {
  const st = state(ctx), p = portOf(ctx);
  if (!p) return ESP_OK;
  if (!st.node) { hint(ctx, 'esp_now_send() before esp_now_init(): call esp_now_init() in setup() first.'); return ERR.ESP_ERR_ESPNOW_NOT_INIT; }
  const n = len === undefined ? (data?.length ?? 0) : Math.trunc(len);
  if (data == null || n <= 0) return ERR.ESP_ERR_ESPNOW_ARG;
  if (n > MAX_LEN) { hint(ctx, `esp_now_send(): ${n} bytes is too long — an ESP‑NOW frame carries at most ${MAX_LEN} bytes.`); return ERR.ESP_ERR_ESPNOW_ARG; }
  const dst = mac ? macArg(mac) : null;
  const r = p.net.espnow.send(p, dst ? macText(dst) : null, bytesArg(data, n));
  if (r === 'NOT_FOUND') { hint(ctx, `esp_now_send(): ${dst ? macText(dst) : 'no peer'} is not in the peer list. Add it first with esp_now_add_peer().`); return ERR.ESP_ERR_ESPNOW_NOT_FOUND; }
  if (r === 'IF') return ERR.ESP_ERR_ESPNOW_IF;
  if (r) return ERR[`ESP_ERR_ESPNOW_${r}`] ?? ESP_FAIL;
  return ESP_OK;
}

// ---------- esp_now.h (ESP32) ----------
const peerInfo = () => ({ peer_addr: new Uint8Array(6), lmk: new Uint8Array(16), channel: 0, ifidx: 0, encrypt: false, priv: null });
const ESP32_FUNCTIONS = {
  esp_now_init: fn('esp_err_t', ctx => start(ctx, false)),
  esp_now_deinit: fn('esp_err_t', ctx => { const p = portOf(ctx), st = state(ctx); if (p && st.node) p.net.espnow.deinit(p); st.node = null; return ESP_OK; }),
  esp_now_register_recv_cb: fn('esp_err_t', (ctx, cb) => { const st = state(ctx); if (!st.node && portOf(ctx)) return ERR.ESP_ERR_ESPNOW_NOT_INIT; st.recv = cb; return ESP_OK; }),
  esp_now_unregister_recv_cb: fn('esp_err_t', ctx => { state(ctx).recv = null; return ESP_OK; }),
  esp_now_register_send_cb: fn('esp_err_t', (ctx, cb) => { const st = state(ctx); if (!st.node && portOf(ctx)) return ERR.ESP_ERR_ESPNOW_NOT_INIT; st.sent = cb; return ESP_OK; }),
  esp_now_unregister_send_cb: fn('esp_err_t', ctx => { state(ctx).sent = null; return ESP_OK; }),
  esp_now_add_peer: fn('esp_err_t', (ctx, info) => {
    if (!portOf(ctx)) return ESP_OK;
    const pi = deref(info);
    if (!pi) return ERR.ESP_ERR_ESPNOW_ARG;
    return addPeer(ctx, macArg(pi.peer_addr), Number(pi.channel) || 0, pi.encrypt);
  }),
  esp_now_mod_peer: fn('esp_err_t', (ctx, info) => {
    const st = state(ctx), pi = deref(info);
    const key = macText(macArg(pi?.peer_addr) || []);
    if (!st.node?.peers.has(key)) return ERR.ESP_ERR_ESPNOW_NOT_FOUND;
    st.node.peers.set(key, { channel: Number(pi.channel) || 0, encrypt: !!pi.encrypt });
    return ESP_OK;
  }),
  esp_now_del_peer: fn('esp_err_t', (ctx, mac) => { const st = state(ctx); const key = macText(macArg(mac) || []); return st.node?.peers.delete(key) ? ESP_OK : ERR.ESP_ERR_ESPNOW_NOT_FOUND; }),
  esp_now_is_peer_exist: fn('bool', (ctx, mac) => !!state(ctx).node?.peers.has(macText(macArg(mac) || []))),
  esp_now_get_peer_num: fn('esp_err_t', (ctx, num) => { const n = state(ctx).node?.peers.size || 0; const o = deref(num); if (o && typeof o === 'object') { o.total_num = n; o.encrypt_num = 0; } return ESP_OK; }),
  esp_now_send: fn('esp_err_t', (ctx, mac, data, len) => send(ctx, mac, data, len)),
  esp_now_set_pmk: fn('esp_err_t', () => ESP_OK),
  esp_now_get_version: fn('esp_err_t', (ctx, v) => { if (v && typeof v.set === 'function') v.set(1); return ESP_OK; }),
  esp_err_to_name: fn('const char*', (ctx, code) => ERR_NAME[code] || 'UNKNOWN ERROR'),
};

// ---------- espnow.h (ESP8266) ----------
const ROLES = { ESP_NOW_ROLE_IDLE: 0, ESP_NOW_ROLE_CONTROLLER: 1, ESP_NOW_ROLE_SLAVE: 2, ESP_NOW_ROLE_COMBO: 3, ESP_NOW_ROLE_MAX: 4 };
const ESP8266_FUNCTIONS = {
  esp_now_init: fn('int', ctx => (start(ctx, true) === ESP_OK ? 0 : -1)),
  esp_now_deinit: fn('int', ctx => { const p = portOf(ctx), st = state(ctx); if (p && st.node) p.net.espnow.deinit(p); st.node = null; return 0; }),
  esp_now_set_self_role: fn('int', (ctx, role) => { state(ctx).role = role; return 0; }),
  esp_now_get_self_role: fn('uint8_t', ctx => state(ctx).role),
  esp_now_register_recv_cb: fn('int', (ctx, cb) => { state(ctx).recv = cb; return 0; }),
  esp_now_unregister_recv_cb: fn('int', ctx => { state(ctx).recv = null; return 0; }),
  esp_now_register_send_cb: fn('int', (ctx, cb) => { state(ctx).sent = cb; return 0; }),
  esp_now_unregister_send_cb: fn('int', ctx => { state(ctx).sent = null; return 0; }),
  esp_now_add_peer: fn('int', (ctx, mac, role, channel) => {
    if (!portOf(ctx)) return 0;
    const r = addPeer(ctx, macArg(mac), Number(channel) || 0, false);
    if (r === ERR.ESP_ERR_ESPNOW_NOT_INIT) hint(ctx, 'esp_now_add_peer() before esp_now_init(): call esp_now_init() first.');
    return r === ESP_OK ? 0 : -1;
  }),
  esp_now_del_peer: fn('int', (ctx, mac) => (state(ctx).node?.peers.delete(macText(macArg(mac) || [])) ? 0 : -1)),
  esp_now_is_peer_exist: fn('int', (ctx, mac) => (state(ctx).node?.peers.has(macText(macArg(mac) || [])) ? 1 : 0)),
  esp_now_send: fn('int', (ctx, mac, data, len) => (send(ctx, mac, data, len) === ESP_OK ? 0 : -1)),
};

export const ESPNOW_LIBS = {
  'esp_now.h': {
    functions: ESP32_FUNCTIONS,
    constants: { ESP_OK, ESP_FAIL, ...ERR, ESP_NOW_SEND_SUCCESS: 0, ESP_NOW_SEND_FAIL: 1, ESP_NOW_MAX_DATA_LEN: MAX_LEN, ESP_NOW_ETH_ALEN: 6, ESP_NOW_KEY_LEN: 16, ESP_NOW_MAX_TOTAL_PEER_NUM: MAX_PEERS, WIFI_IF_STA: 0, WIFI_IF_AP: 1, ESP_IF_WIFI_STA: 0, ESP_IF_WIFI_AP: 1 },
    types: {
      esp_now_peer_info_t: Object.assign(peerInfo, { fields: { peer_addr: 'uint8_t*', lmk: 'uint8_t*', channel: 'uint8_t', ifidx: 'wifi_interface_t', encrypt: 'bool', priv: 'void*' } }),
      esp_now_recv_info_t: Object.assign(() => macInfo(new Uint8Array(6), new Uint8Array(6)), { fields: { src_addr: 'uint8_t*', des_addr: 'uint8_t*', rx_ctrl: 'wifi_pkt_rx_ctrl_t*' } }),
      wifi_tx_info_t: Object.assign(() => macInfo(new Uint8Array(6), new Uint8Array(6)), { fields: { src_addr: 'uint8_t*', des_addr: 'uint8_t*' } }),
      esp_now_peer_num_t: Object.assign(() => ({ total_num: 0, encrypt_num: 0 }), { fields: { total_num: 'int', encrypt_num: 'int' } }),
    },
    // function-pointer typedefs used as casts by core 3.x examples: esp_now_register_recv_cb(esp_now_recv_cb_t(OnDataRecv));
    typedefs: {
      esp_now_send_status_t: 'int', esp_err_t: 'int', wifi_interface_t: 'int',
      esp_now_recv_cb_t: 'void (*)(const esp_now_recv_info_t *, const uint8_t *, int)',
      esp_now_send_cb_t: 'void (*)(const uint8_t *, esp_now_send_status_t)',
    },
    boards: ['esp32', 'esp32c3'],
    doc: 'ESP‑NOW between ESP32 boards: WiFi.mode(WIFI_STA); esp_now_init(); esp_now_register_recv_cb(OnDataRecv); add the receiver with esp_now_add_peer(&peerInfo); esp_now_send(mac, (uint8_t *) &data, sizeof(data));',
  },
  'espnow.h': {
    functions: ESP8266_FUNCTIONS,
    constants: { ...ROLES, ESP_NOW_MAX_DATA_LEN: MAX_LEN },
    boards: ['esp8266'],
    doc: 'ESP‑NOW on the ESP8266: WiFi.mode(WIFI_STA); esp_now_init(); esp_now_set_self_role(ESP_NOW_ROLE_COMBO); esp_now_add_peer(mac, ESP_NOW_ROLE_COMBO, 1, NULL, 0); esp_now_send(mac, (uint8_t *) &data, sizeof(data));',
  },
};
