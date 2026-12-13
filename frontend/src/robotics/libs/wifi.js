// Wi‑Fi libraries on top of the simulated radio world (sim/net, WIRELESS.md):
//   WiFi.h (ESP32 / ESP32-C3 core, and the Raspberry Pi Pico W core), ESP8266WiFi.h — station, soft AP, scanning,
//     static IP, events; joining LabNet takes 1.5–2.5 s, a wrong password fails after the handshake times out.
//   WiFiClient.h / WiFiServer.h / WiFiUdp.h — TCP and UDP between the phone and the boards.
//   WiFiMulti.h / ESP8266WiFiMulti.h — join the first known network in range.
//   HTTPClient.h (ESP32, ESP8266HTTPClient.h) — HTTP requests to other simulated boards only: the internet is not
//     simulated, so a request to a web site answers HTTPC_ERROR_CONNECTION_REFUSED and says why.
//   ESPmDNS.h / ESP8266mDNS.h / LEAmDNS.h — name.local for the phone's browser.
//   DNSServer.h — a captive portal: every name a device on the board's hotspot looks up leads to the board.
//   esp_wifi.h — esp_wifi_set_channel(), esp_wifi_get_mac() for ESP‑NOW sketches.
// Without the radio world (a bare test HAL) WiFi.begin() still behaves like phase 1: hal.wifiAP = { ssid, password }
// describes the only network, joining takes 2 s.
import { def, fn, sleep, micros, cstr, boardOf, put } from './util.js';
import { StreamLib } from './stream.js';
import { perRun } from './wire.js';
import { NetLib, IPAddress, IP_METHODS, ipOf, ipText, portOf, queueUser, bytesArg, text, slowPoll } from './netcore.js';

// ---------- constants ----------
const WL = { WL_NO_SHIELD: 255, WL_IDLE_STATUS: 0, WL_NO_SSID_AVAIL: 1, WL_SCAN_COMPLETED: 2, WL_CONNECTED: 3, WL_CONNECT_FAILED: 4, WL_CONNECTION_LOST: 5 };
const STATUS = {
  esp32: { ...WL, WL_DISCONNECTED: 6 },
  esp8266: { ...WL, WL_WRONG_PASSWORD: 6, WL_DISCONNECTED: 7 },
  picow: { ...WL, WL_DISCONNECTED: 6, WL_AP_LISTENING: 7, WL_AP_CONNECTED: 8, WL_AP_FAILED: 9 },
};
const MODES = { WIFI_OFF: 0, WIFI_STA: 1, WIFI_AP: 2, WIFI_AP_STA: 3 };
const MODE_NAME = ['off', 'sta', 'ap', 'apsta'];
const SCAN = { WIFI_SCAN_RUNNING: -1, WIFI_SCAN_FAILED: -2 };
const AUTH = { WIFI_AUTH_OPEN: 0, WIFI_AUTH_WEP: 1, WIFI_AUTH_WPA_PSK: 2, WIFI_AUTH_WPA2_PSK: 3, WIFI_AUTH_WPA_WPA2_PSK: 4, WIFI_AUTH_WPA2_ENTERPRISE: 5, WIFI_AUTH_WPA3_PSK: 6 };
const ENC = { ENC_TYPE_WEP: 5, ENC_TYPE_TKIP: 2, ENC_TYPE_CCMP: 4, ENC_TYPE_NONE: 7, ENC_TYPE_AUTO: 8 };
const EVENTS = {
  ARDUINO_EVENT_WIFI_READY: 0, ARDUINO_EVENT_WIFI_SCAN_DONE: 1, ARDUINO_EVENT_WIFI_STA_START: 2, ARDUINO_EVENT_WIFI_STA_STOP: 3,
  ARDUINO_EVENT_WIFI_STA_CONNECTED: 4, ARDUINO_EVENT_WIFI_STA_DISCONNECTED: 5, ARDUINO_EVENT_WIFI_STA_AUTHMODE_CHANGE: 6,
  ARDUINO_EVENT_WIFI_STA_GOT_IP: 7, ARDUINO_EVENT_WIFI_STA_GOT_IP6: 8, ARDUINO_EVENT_WIFI_STA_LOST_IP: 9, ARDUINO_EVENT_WIFI_AP_START: 10,
  ARDUINO_EVENT_WIFI_AP_STOP: 11, ARDUINO_EVENT_WIFI_AP_STACONNECTED: 12, ARDUINO_EVENT_WIFI_AP_STADISCONNECTED: 13,
  ARDUINO_EVENT_WIFI_AP_STAIPASSIGNED: 14, ARDUINO_EVENT_WIFI_AP_PROBEREQRECVED: 15, ARDUINO_EVENT_MAX: 99,
};
const POWER = {
  WIFI_POWER_19_5dBm: 78, WIFI_POWER_19dBm: 76, WIFI_POWER_18_5dBm: 74, WIFI_POWER_17dBm: 68, WIFI_POWER_15dBm: 60, WIFI_POWER_13dBm: 52,
  WIFI_POWER_11dBm: 44, WIFI_POWER_8_5dBm: 34, WIFI_POWER_7dBm: 28, WIFI_POWER_5dBm: 20, WIFI_POWER_2dBm: 8, WIFI_POWER_MINUS_1dBm: -4,
};
const REASON = { password: 15, nossid: 201, lost: 200, left: 8, full: 23 };   // wifi_err_reason_t of the ESP32
const SCAN_US = 2100000;
const FALLBACK_CONNECT_US = 2000000;

const flavourOf = ctx => { const b = boardOf(ctx); return b.type === 'picow' ? 'picow' : b.core === 'esp8266' ? 'esp8266' : 'esp32'; };
const LAB_FIX = (net) => {
  const lab = net.wifi.lab;
  return `The lab network is "${lab.ssid}"${lab.password ? ` with the password "${lab.password}"` : ' (open, no password)'}: WiFi.begin("${lab.ssid}", "${lab.password}");`;
};

// ---------- WiFi ----------
class WiFiClass extends NetLib {
  constructor(ctx, flavour = flavourOf(ctx)) {
    super(ctx);
    this._flavour = flavour;
    this._st = STATUS[flavour];
    this._mode = 0;
    this._began = false;
    this._creds = null;
    this._static = null;           // { ip, gw, mask, dns }
    this._apIp = flavour === 'picow' ? '192.168.42.1' : '192.168.4.1';
    this._hostname = '';
    this._auto = true;
    this._events = [];
    this._scan = null;             // { done, list, at }
    this._txPower = 78;
    this._retry = null;
    // phase-1 fallback (no radio world)
    this._fb = { status: this._st.WL_IDLE_STATUS, result: 0, at: 0, ssid: '', scan: [] };
  }
  // ---- helpers ----
  _sta() { const p = this._port; return p ? p.net.wifi.station(p.id) : null; }
  _setMode(m) {
    this._mode = m & 3;
    const p = this._port;
    if (!p) return;
    p.setWifiMode(MODE_NAME[this._mode]);
    if (!(this._mode & MODES.WIFI_STA)) { this._cancelRetry(); p.net.wifi.leave(p.id, { quiet: true }); }
    if (!(this._mode & MODES.WIFI_AP) && p.net.wifi.apOf(p.id)) { p.net.wifi.stopAP(p.id); this._fire(EVENTS.ARDUINO_EVENT_WIFI_AP_STOP); }
  }
  _fire(id, info = {}) {
    for (const e of this._events) if (e.id === EVENTS.ARDUINO_EVENT_MAX || e.id === id) queueUser(this._ctx, e.fn, null, [id, info]);
  }
  _cancelRetry() { this._retry?.cancel(); this._retry = null; }
  _code(st) {
    const S = this._st;
    if (!st) return this._began ? S.WL_DISCONNECTED : S.WL_IDLE_STATUS;
    switch (st.status) {
      case 'connected': return S.WL_CONNECTED;
      case 'connecting': return this._flavour === 'picow' ? S.WL_IDLE_STATUS : S.WL_DISCONNECTED;
      case 'nossid': return S.WL_NO_SSID_AVAIL;
      case 'failed': return st.reason === 'password' && this._flavour === 'esp8266' ? S.WL_WRONG_PASSWORD : S.WL_CONNECT_FAILED;
      case 'lost': return S.WL_CONNECTION_LOST;
      default: return this._began ? S.WL_DISCONNECTED : S.WL_IDLE_STATUS;
    }
  }
  _join() {
    const p = this._port, c = this._creds;
    if (!p || !c) return;
    this._cancelRetry();
    const st = p.net.wifi.join(p.id, { ssid: c.ssid, password: c.pass, mac: p.mac('sta'), dev: p.id, staticIp: this._static?.ip || null });
    st.onEvent = (what, status, reason) => this._staEvent(what, status, reason);
  }
  _staEvent(what, status, reason) {
    const p = this._port;
    if (!p) return;
    const net = p.net, st = this._sta();
    if (what === 'connected') {
      p.log('info', `Joined "${st.ssid}" and got the IP address ${st.ip}.`);
      this._fire(EVENTS.ARDUINO_EVENT_WIFI_STA_CONNECTED, { wifi_sta_connected: { ssid: st.ssid, channel: st.net.channel } });
      this._fire(EVENTS.ARDUINO_EVENT_WIFI_STA_GOT_IP, { got_ip: { ip_info: { ip: { addr: ipOf(st.ip).valueOf() } } } });
      return;
    }
    const why = what === 'fail' ? (status === 'nossid' ? 'nossid' : reason === 'password' ? 'password' : 'full') : reason === 'lost' || status === 'lost' ? 'lost' : 'left';
    this._fire(EVENTS.ARDUINO_EVENT_WIFI_STA_DISCONNECTED, { wifi_sta_disconnected: { reason: REASON[why] || 200 } });
    if (what === 'fail') {
      const ssid = this._creds?.ssid || '';
      if (why === 'nossid') {
        const near = net.wifi.scanFor(p.id).map(n => `"${n.ssid}"`).join(', ');
        p.log('warn', `No Wi‑Fi network called "${ssid}" is in range (the board can see ${near || 'none'}).`, LAB_FIX(net));
      } else if (why === 'password') p.log('warn', `The Wi‑Fi network "${ssid}" rejected the password.`, net.wifi.findNetwork(ssid)?.kind === 'router' ? LAB_FIX(net) : 'Use the same password as in WiFi.softAP() on the other board.');
      else p.log('warn', `"${ssid}" accepts no more devices (a board's hotspot takes 4 by default).`);
    } else if (why === 'lost') p.log('warn', `Lost the Wi‑Fi connection to "${this._creds?.ssid}".`);
    // like the real cores, keep trying while auto-reconnect is on and the sketch did not disconnect on purpose
    if (this._auto && this._creds && (this._mode & MODES.WIFI_STA) && why !== 'left') {
      const gen = p.gen;
      this._retry = net.after(why === 'lost' ? 1000000 : 4000000, () => { if (p.gen === gen && this._creds) this._join(); });
    }
  }
  // ---- station ----
  begin(ssid, pass = '', channel, bssid, connect = true) {
    if (ssid === undefined) {                        // WiFi.begin(): reconnect with the last credentials
      if (!this._creds) return this._st.WL_CONNECT_FAILED;
      return this.begin(this._creds.ssid, this._creds.pass);
    }
    ssid = cstr(ssid); pass = pass == null ? '' : cstr(pass);
    if (!ssid || ssid.length > 32) { this._hint('WiFi.begin() needs the network name (SSID, at most 32 characters).'); return this._st.WL_CONNECT_FAILED; }
    if (pass && pass.length < 8) {
      this._hint(`The Wi‑Fi password must be at least 8 characters (WPA2), so WiFi.begin("${ssid}", …) fails at once.`);
      if (!this._port) this._fb.status = this._st.WL_CONNECT_FAILED;
      return this._st.WL_CONNECT_FAILED;
    }
    if (pass.length > 63) { this._hint('A Wi‑Fi password has at most 63 characters.'); return this._st.WL_CONNECT_FAILED; }
    this._began = true;
    const p = this._port;
    if (!p) return this._fallbackBegin(ssid, pass);
    this._creds = { ssid, pass };
    if (!(this._mode & MODES.WIFI_STA)) this._setMode(this._mode | MODES.WIFI_STA);
    this._fire(EVENTS.ARDUINO_EVENT_WIFI_STA_START);
    if (connect !== false) this._join();
    return this._st.WL_DISCONNECTED;
  }
  status() {
    if (!this._port) return this._fallbackStatus();
    return this._code(this._sta());
  }
  isConnected() { return this.status() === this._st.WL_CONNECTED; }
  *waitForConnectResult(timeoutMs = 60000) {
    const end = micros(this._ctx) + timeoutMs * 1000;
    for (;;) {
      const s = this.status();
      if (s !== this._st.WL_DISCONNECTED && s !== this._st.WL_IDLE_STATUS) return s;
      if (((micros(this._ctx) - end) | 0) >= 0) return this._flavour === 'esp8266' ? -1 : s;
      yield* sleep(this._ctx, 10000);
    }
  }
  disconnect(wifiOff = false, eraseAp = false) {
    const p = this._port;
    const was = this.status() === this._st.WL_CONNECTED;
    this._cancelRetry();
    if (eraseAp) this._creds = null;
    if (!p) { this._fb.status = this._st.WL_DISCONNECTED; this._fb.at = 0; return was; }
    p.net.wifi.leave(p.id, { quiet: true });
    if (was) this._fire(EVENTS.ARDUINO_EVENT_WIFI_STA_DISCONNECTED, { wifi_sta_disconnected: { reason: REASON.left } });
    if (wifiOff) this._setMode(this._mode & ~MODES.WIFI_STA);
    return true;
  }
  reconnect() { if (!this._creds) return false; this.disconnect(); this._join(); return true; }
  setAutoReconnect(on) { this._auto = !!on; return true; }
  getAutoReconnect() { return this._auto; }
  setAutoConnect() { return true; }
  getAutoConnect() { return true; }
  persistent() {}
  setSleep() { return true; }
  setTxPower(p) { this._txPower = p; return true; }
  getTxPower() { return this._txPower; }
  setOutputPower() {}
  setPhyMode() { return true; }
  setMinSecurity() {}
  mode(m) {
    if (!this._port) { this._mode = m & 3; return true; }
    this._setMode(m);
    return true;
  }
  getMode() { return this._mode; }
  enableSTA(on) { this._setMode(on ? this._mode | 1 : this._mode & ~1); return true; }
  enableAP(on) { this._setMode(on ? this._mode | 2 : this._mode & ~2); return true; }
  config(local, gateway, subnet, dns1) {
    const ip = ipText(local);
    this._static = ip ? { ip, gw: ipText(gateway), mask: ipText(subnet) || '255.255.255.0', dns: ipText(dns1) } : null;
    if (this._static && this._static.gw && this._static.ip.split('.').slice(0, 3).join('.') !== this._static.gw.split('.').slice(0, 3).join('.')) {
      this._hint(`WiFi.config(): the IP ${this._static.ip} and the gateway ${this._static.gw} are not in the same network, so nothing can reach the board.`);
    }
    return true;
  }
  setHostname(name) { this._hostname = cstr(name); return true; }
  getHostname() { return this._hostname || (this._flavour === 'esp8266' ? `ESP-${this._macTail()}` : this._flavour === 'picow' ? `PicoW-${this._macTail()}` : `esp32-${this._macTail()}`); }
  hostname(name) { if (name !== undefined) return this.setHostname(name); return this.getHostname(); }
  _macTail() { return this.macAddress().replace(/:/g, '').slice(6); }
  localIP() {
    if (!this._port) return this._fallbackStatus() === this._st.WL_CONNECTED ? ipOf('192.168.1.23') : ipOf('0.0.0.0');
    const st = this._sta();
    return ipOf(st?.status === 'connected' ? st.ip : '0.0.0.0');
  }
  gatewayIP() {
    const st = this._sta();
    if (!this._port) return this.isConnected() ? ipOf('192.168.1.1') : ipOf('0.0.0.0');
    if (st?.status !== 'connected') return ipOf('0.0.0.0');
    return ipOf(st.net.kind === 'router' ? `${this._port.net.wifi.lab.subnet}.1` : st.net.ip);
  }
  subnetMask() { return this.isConnected() ? ipOf('255.255.255.0') : ipOf('0.0.0.0'); }
  dnsIP() { return this.gatewayIP(); }
  broadcastIP() { const ip = this.localIP(); return ip.isSet() ? ipOf(`${ip[0]}.${ip[1]}.${ip[2]}.255`) : ip; }
  macAddress(buf) {
    const p = this._port;
    const mac = p ? p.mac('sta') : this._flavour === 'esp8266' ? '5C:CF:7F:5A:1C:02' : '24:6F:28:5A:1C:02';
    if (buf !== undefined && buf !== null) { mac.split(':').forEach((h, i) => put(buf, i, parseInt(h, 16))); return buf; }
    return mac;
  }
  softAPmacAddress(buf) {
    const p = this._port;
    const mac = p ? p.mac('ap') : '24:6F:28:5A:1C:03';
    if (buf !== undefined && buf !== null) { mac.split(':').forEach((h, i) => put(buf, i, parseInt(h, 16))); return buf; }
    return mac;
  }
  SSID(i) {
    if (i !== undefined) return this._scanRow(i)?.ssid || '';
    if (!this._port) return this.isConnected() ? this._fb.ssid : '';
    const st = this._sta();
    return st?.status === 'connected' ? st.ssid : '';
  }
  psk() { return this.isConnected() ? this._creds?.pass || '' : ''; }
  RSSI(i) {
    if (i !== undefined) return this._scanRow(i)?.rssi || 0;
    if (!this._port) return this.isConnected() ? this._ctx.hal.wifiAP?.rssi ?? -55 : 0;
    const st = this._sta();
    return st?.status === 'connected' ? this._port.net.wifi.rssi(this._port.id, st.net) : 0;
  }
  encryptionType(i) {
    const s = this._scanRow(i);
    if (!s) return 0;
    if (this._flavour === 'esp32') return s.secure ? AUTH.WIFI_AUTH_WPA2_PSK : AUTH.WIFI_AUTH_OPEN;
    return s.secure ? ENC.ENC_TYPE_CCMP : ENC.ENC_TYPE_NONE;
  }
  channel(i) {
    if (i !== undefined) return this._scanRow(i)?.channel || 0;
    const p = this._port;
    if (!p) return this.isConnected() ? 6 : 1;
    return p.net.espnow.channelOf(p.id);
  }
  BSSIDstr(i) {
    if (i !== undefined) return this._scanRow(i)?.bssid || '';
    const st = this._sta();
    if (st?.status !== 'connected') return this._port ? '00:00:00:00:00:00' : this.isConnected() ? '02:1A:11:F0:00:01' : '00:00:00:00:00:00';
    return st.net.kind === 'router' ? st.net.bssid : st.net.mac;
  }
  isHidden() { return false; }
  // ---- scanning ----
  _scanRow(i) { const list = this._port ? this._scan?.done && this._scan.list : this._fb.scan; return list ? list[i] || null : null; }
  _startScan() {
    const p = this._port;
    if (!(this._mode & MODES.WIFI_STA)) this._setMode(this._mode | MODES.WIFI_STA);
    const scan = { done: false, list: [] };
    this._scan = scan;
    p.tx(SCAN_US);
    p.net.after(SCAN_US, () => {
      scan.list = p.net.wifi.scanFor(p.id);
      scan.done = true;
      this._fire(EVENTS.ARDUINO_EVENT_WIFI_SCAN_DONE);
    });
    return scan;
  }
  *scanNetworks(async = false) {
    const p = this._port;
    if (!p) {
      yield* sleep(this._ctx, SCAN_US);
      const ap = this._ctx.hal.wifiAP;
      this._fb.scan = ap ? [{ ssid: ap.ssid, rssi: ap.rssi ?? -55, secure: !!ap.password, channel: 6, bssid: '02:1A:11:F0:00:01' }] : [];
      return this._fb.scan.length;
    }
    const scan = this._startScan();
    if (async) return SCAN.WIFI_SCAN_RUNNING;
    const end = micros(this._ctx) + SCAN_US + 20000;
    while (!scan.done && ((micros(this._ctx) - end) | 0) < 0) yield* sleep(this._ctx, 10000);
    return scan.done ? scan.list.length : SCAN.WIFI_SCAN_FAILED;
  }
  scanComplete() {
    if (!this._port) return this._fb.scan.length;
    if (!this._scan) return SCAN.WIFI_SCAN_FAILED;
    return this._scan.done ? this._scan.list.length : SCAN.WIFI_SCAN_RUNNING;
  }
  scanDelete() { this._scan = null; this._fb.scan = []; }
  // ---- soft access point ----
  softAP(ssid, pass = '', channel = 1, hidden = 0, maxConn = 4) {
    ssid = cstr(ssid); pass = pass == null ? '' : cstr(pass);
    if (!ssid || ssid.length > 32) { this._hint('WiFi.softAP() needs a network name of 1–32 characters.'); return false; }
    if (pass && pass.length < 8) {
      this._hint(`WiFi.softAP("${ssid}", …) failed: a hotspot password needs at least 8 characters (or none for an open hotspot).`);
      return false;
    }
    const p = this._port;
    if (!p) { this._noRadio('WiFi.softAP()'); this._mode |= MODES.WIFI_AP; return true; }
    if (!(this._mode & MODES.WIFI_AP)) this._setMode(this._mode | MODES.WIFI_AP);
    this._ap = { ssid, pass, channel: +channel || 1, hidden: !!hidden, maxConn: +maxConn || 4 };
    this._startAP();
    return true;
  }
  _startAP() {
    const p = this._port, a = this._ap;
    p.net.wifi.softAP(p.id, { ssid: a.ssid, password: a.pass, channel: a.channel, hidden: a.hidden, maxConn: a.maxConn, ip: this._apIp });
    p.apEvent = (what, st) => {
      if (what === 'join') {
        p.log('info', `${st.key === 'phone' ? 'The phone' : p.net.device(st.key)?.label || 'A device'} joined the hotspot "${a.ssid}" (IP ${st.ip}).`);
        this._fire(EVENTS.ARDUINO_EVENT_WIFI_AP_STACONNECTED, { wifi_ap_staconnected: { aid: 1 } });
        this._fire(EVENTS.ARDUINO_EVENT_WIFI_AP_STAIPASSIGNED, { wifi_ap_staipassigned: { ip: { addr: ipOf(st.ip).valueOf() } } });
      } else this._fire(EVENTS.ARDUINO_EVENT_WIFI_AP_STADISCONNECTED, { wifi_ap_stadisconnected: { aid: 1 } });
    };
    this._fire(EVENTS.ARDUINO_EVENT_WIFI_AP_START);
    p.log('info', `Started the Wi‑Fi hotspot "${a.ssid}" (${a.pass ? 'with a password' : 'open'}) at ${this._apIp}.`);
  }
  beginAP(ssid, pass) { return this.softAP(ssid, pass) ? this._st.WL_CONNECTED : this._st.WL_CONNECT_FAILED; }
  softAPConfig(local, gateway) {
    const ip = ipText(local);
    if (!ip) return false;
    this._apIp = ip;
    if (ipText(gateway) && ipText(gateway) !== ip) this._hint('WiFi.softAPConfig(): use the same address for the hotspot IP and the gateway, like the examples do.', 'info');
    if (this._ap && this._port?.net.wifi.apOf(this._port.id)) this._startAP();
    return true;
  }
  softAPIP() {
    const p = this._port;
    if (!p) return this._mode & MODES.WIFI_AP ? ipOf(this._apIp) : ipOf('0.0.0.0');
    return ipOf(p.net.wifi.apOf(p.id)?.ip || '0.0.0.0');
  }
  softAPSSID() { return this._port?.net.wifi.apOf(this._port.id)?.ssid || ''; }
  softAPgetStationNum() { const p = this._port; return p ? p.net.wifi.stationsOn(p.id).length : 0; }
  softAPdisconnect() {
    this._ap = null;
    this._setMode(this._mode & ~MODES.WIFI_AP);
    return true;
  }
  softAPsetHostname(name) { this._hostname = cstr(name); return true; }
  // ---- events (ESP32) ----
  onEvent(cb, event = EVENTS.ARDUINO_EVENT_MAX) {
    this._events.push({ fn: cb, id: event });
    return this._events.length;
  }
  removeEvent(x) {
    if (typeof x === 'number') this._events.splice(x - 1, 1, { fn: null, id: -1 });
    else this._events = this._events.filter(e => e.fn !== x);
  }
  // ---- phase-1 fallback: only hal.wifiAP exists ----
  _fallbackBegin(ssid, pass) {
    const fb = this._fb, ap = this._ctx.hal.wifiAP || null;
    this._mode |= MODES.WIFI_STA;
    this._ctx.hal.radio?.(true);
    fb.ssid = ssid;
    if (ap && ap.ssid !== ssid) {
      fb.result = this._st.WL_NO_SSID_AVAIL;
      this._hint(`No Wi‑Fi network called "${ssid}" is in range. The lab's access point is "${ap.ssid}".`);
    } else if (ap && (ap.password || '') !== pass) {
      fb.result = this._flavour === 'esp8266' ? this._st.WL_WRONG_PASSWORD : this._st.WL_CONNECT_FAILED;
      this._hint(`The access point "${ssid}" rejected the password. Check the password string in WiFi.begin().`);
    } else fb.result = this._st.WL_CONNECTED;
    fb.at = micros(this._ctx) + FALLBACK_CONNECT_US;
    fb.status = this._st.WL_DISCONNECTED;
    return fb.status;
  }
  _fallbackStatus() {
    const fb = this._fb;
    if (fb.at && ((micros(this._ctx) - fb.at) | 0) >= 0) { fb.status = fb.result; fb.at = 0; }
    return fb.status;
  }
}

// Pico W (arduino-pico): WiFi.begin() waits until it is connected (or 10 s pass)
class PicoWiFiClass extends WiFiClass {
  *begin(ssid, pass = '') {
    const first = super.begin(ssid, pass);
    if (first === this._st.WL_CONNECT_FAILED || !this._port) return first;
    const end = micros(this._ctx) + 10e6;
    for (;;) {
      const st = this._sta();
      if (st && st.status !== 'connecting') break;
      if (((micros(this._ctx) - end) | 0) >= 0) break;
      yield* sleep(this._ctx, 10000);
    }
    return this.status();
  }
}

const WIFI_METHODS = {
  begin: 'wl_status_t', status: 'wl_status_t', isConnected: 'bool', waitForConnectResult: 'int8_t', disconnect: 'bool', reconnect: 'bool',
  setAutoReconnect: 'bool', getAutoReconnect: 'bool', setAutoConnect: 'bool', getAutoConnect: 'bool', persistent: 'void', setSleep: 'bool',
  setTxPower: 'bool', getTxPower: 'int', setOutputPower: 'void', setPhyMode: 'bool', setMinSecurity: 'void', mode: 'bool', getMode: 'wifi_mode_t',
  enableSTA: 'bool', enableAP: 'bool', config: 'bool', setHostname: 'bool', getHostname: 'const char*', hostname: 'String',
  localIP: 'IPAddress', gatewayIP: 'IPAddress', subnetMask: 'IPAddress', dnsIP: 'IPAddress', broadcastIP: 'IPAddress', macAddress: 'String',
  softAPmacAddress: 'String', SSID: 'String', psk: 'String', RSSI: 'int32_t', encryptionType: 'uint8_t', channel: 'int32_t', BSSIDstr: 'String',
  isHidden: 'bool', scanNetworks: 'int16_t', scanComplete: 'int16_t', scanDelete: 'void', softAP: 'bool', beginAP: 'uint8_t',
  softAPConfig: 'bool', softAPIP: 'IPAddress', softAPSSID: 'String', softAPgetStationNum: 'uint8_t', softAPdisconnect: 'bool',
  softAPsetHostname: 'bool', onEvent: 'int', removeEvent: 'void',
};

// ---------- WiFiClient (TCP) ----------
class WiFiClient extends StreamLib {
  constructor(ctx, end = null, info = null) {
    super(ctx);
    this._end = end;
    this._info = info || {};
    this._out = [];
    this._flushAt = null;
  }
  get _port() { return portOf(this._ctx); }
  get valid() { return !!this._end && (this._end.connected || this._end.available() > 0); }
  clone() { const c = new WiFiClient(this._ctx, this._end, this._info); c._out = this._out; return c; }
  *connect(host, port, timeoutMs = 3000) {
    const p = this._port;
    const h = typeof host === 'object' ? ipText(host) : cstr(host);
    if (!p) { this._hint('Network connections need the simulated radio world, which is not available here.', 'info'); return 0; }
    if (this._end) this.stop();
    let res = null;
    p.net.ip.tcpConnectCb(p.id, h, +port, r => { res = r; });
    const end = micros(this._ctx) + Math.max(100, +timeoutMs || 3000) * 1000;
    while (!res && ((micros(this._ctx) - end) | 0) < 0) yield* sleep(this._ctx, 1000);
    if (!res) { this._hint(`client.connect("${h}", ${port}) timed out.`); return 0; }
    if (res.error) { this._hint(`client.connect("${h}", ${port}) failed: ${res.error}`); return 0; }
    this._end = res.end;
    this._info = { remoteIp: p.net.wifi.route(p.id, h).ip || h, remotePort: +port, localPort: 49152 + (res.conn.id % 16000) };
    return 1;
  }
  connected() { return this._end && (this._end.connected || this._end.available() > 0) ? 1 : 0; }
  available() { return this._end ? this._end.available() : 0; }
  read(buf, size) {
    if (buf !== undefined && buf !== null && typeof buf !== 'number') {
      let n = 0;
      while (n < size && this.available() > 0) put(buf, n++, this._end.read());
      return n;
    }
    return this._end ? this._end.read() : -1;
  }
  peek() { return this._end ? this._end.peek() : -1; }
  _put(b) {
    if (!this._end || this._end.closed || this._end.peerClosed) return 0;
    this._out.push(b & 0xff);
    if (!this._flushAt) {
      const p = this._port;
      if (p) this._flushAt = p.net.after(0, () => this.flush()); else this.flush();
    }
    return 1;
  }
  flush() {
    this._flushAt?.cancel?.(); this._flushAt = null;
    if (this._out.length && this._end) this._end.write(Uint8Array.from(this._out.splice(0)));
    else this._out.length = 0;
  }
  stop() {
    if (!this._end) return;
    this.flush();
    this._end.close('closed by the board');
    this._end = null;
  }
  remoteIP() { return ipOf(this._info.remoteIp || this._end?.conn?.remoteIp || '0.0.0.0'); }
  remotePort() { return this._info.remotePort || 0; }
  localIP() { const p = this._port; return ipOf(p ? p.net.wifi.ipOf(p.id) : '0.0.0.0'); }
  localPort() { return this._info.localPort || 0; }
  setNoDelay() {}
  getNoDelay() { return true; }
}
const CLIENT_METHODS = {
  connect: 'int', connected: 'uint8_t', available: 'int', read: 'int', peek: 'int', write: 'size_t', print: 'size_t', println: 'size_t',
  flush: 'void', stop: 'void', remoteIP: 'IPAddress', remotePort: 'uint16_t', localIP: 'IPAddress', localPort: 'uint16_t', setNoDelay: 'void',
  getNoDelay: 'bool', setTimeout: 'void', getTimeout: 'unsigned long', readString: 'String', readStringUntil: 'String', readBytes: 'size_t',
  readBytesUntil: 'size_t', parseInt: 'long', parseFloat: 'float', find: 'bool', clone: 'WiFiClient',
};

// ---------- WiFiServer ----------
class WiFiServer extends NetLib {
  constructor(ctx, a = 80, b) {
    super(ctx);
    this._portNo = typeof a === 'object' && a !== null ? +b || 80 : +a || 80;
    this._q = [];
    this._h = null;
    this._poll = null;
    this._picked = 0;
  }
  begin(port) {
    if (port) this._portNo = +port;
    const p = this._port;
    if (!p) { this._noRadio(`A server on port ${this._portNo}`); return; }
    this._h?.close();
    const gen = p.gen;
    this._h = p.own(p.net.ip.listen(p.id, this._portNo, 'tcp', {
      accept: end => { if (p.gen === gen) { end.at = micros(this._ctx); this._q.push(end); } },
      explain: () => this._explain(),
    }));
  }
  _explain() {
    const now = micros(this._ctx);
    if (this._poll === null) return 'The board accepted the connection, but the sketch never calls server.available() to pick it up. Call it in loop() and answer the client.';
    const idle = ((now - this._poll) >>> 0) / 1e6;
    if (idle > 4) return `The sketch did not call server.available() for ${idle.toFixed(0)} s — a long delay() in loop() keeps the board from answering.`;
    return 'The sketch picked up the connection but never answered. Send the reply with client.print(…) (for a browser start with "HTTP/1.1 200 OK", a Content-Type line and an empty line), then call client.stop().';
  }
  available() {
    this._poll = micros(this._ctx);
    while (this._q.length) {
      const end = this._q.shift();
      if (end.closed) continue;
      this._picked++;
      slowPoll(this, end.at, 'server.available()');
      return new WiFiClient(this._ctx, end, { remoteIp: end.conn?.remoteIp, remotePort: 50000 + (end.conn?.id || 0) % 15000, localPort: this._portNo });
    }
    return new WiFiClient(this._ctx);
  }
  accept() { return this.available(); }
  hasClient() { this._poll = micros(this._ctx); return this._q.some(e => !e.closed); }
  setNoDelay() {}
  stop() { this._h?.close(); this._h = null; }
  close() { this.stop(); }
  end() { this.stop(); }
}
const SERVER_METHODS = { begin: 'void', available: 'WiFiClient', accept: 'WiFiClient', hasClient: 'bool', setNoDelay: 'void', stop: 'void', close: 'void', end: 'void' };

// ---------- WiFiUDP ----------
class WiFiUDP extends StreamLib {
  constructor(ctx) {
    super(ctx);
    this._in = [];          // received packets
    this._cur = null;       // { data, pos, fromIp, fromPort }
    this._tx = null;        // { host, port, bytes }
    this._local = 0;
    this._h = null;
  }
  get _port() { return portOf(this._ctx); }
  begin(port) {
    const p = this._port;
    this._local = +port;
    if (!p) { this._hint('UDP needs the simulated radio world, which is not available here.', 'info'); return 0; }
    this._h?.close();
    const gen = p.gen;
    this._h = p.own(p.net.ip.udpBind(p.id, this._local, pkt => { if (p.gen === gen && this._in.length < 8) this._in.push(pkt); }));
    return 1;
  }
  stop() { this._h?.close(); this._h = null; this._in = []; this._cur = null; }
  parsePacket() {
    this._cur = this._in.shift() || null;
    if (this._cur) this._cur.pos = 0;
    return this._cur ? this._cur.data.length : 0;
  }
  available() { return this._cur ? this._cur.data.length - this._cur.pos : 0; }
  read(buf, size) {
    if (buf !== undefined && buf !== null && typeof buf !== 'number') {
      let n = 0;
      while (n < size && this.available() > 0) put(buf, n++, this._cur.data[this._cur.pos++]);
      return n;
    }
    return this.available() > 0 ? this._cur.data[this._cur.pos++] : -1;
  }
  peek() { return this.available() > 0 ? this._cur.data[this._cur.pos] : -1; }
  flush() { this._cur = null; }
  remoteIP() { return ipOf(this._cur?.fromIp || '0.0.0.0'); }
  remotePort() { return this._cur?.fromPort || 0; }
  beginPacket(host, port) {
    this._tx = { host: typeof host === 'object' ? ipText(host) : cstr(host), port: +port, bytes: [] };
    return 1;
  }
  _put(b) { if (!this._tx) { this._hint('udp.write() before udp.beginPacket(ip, port): the bytes go nowhere.'); return 0; } this._tx.bytes.push(b & 0xff); return 1; }
  endPacket() {
    const p = this._port, tx = this._tx;
    this._tx = null;
    if (!tx) return 0;
    if (!p) return 0;
    const err = p.net.ip.udpSend(p.id, tx.host, tx.port, Uint8Array.from(tx.bytes), this._local || 50000 + (p.gen % 1000));
    if (err) { this._hint(`udp.endPacket() could not send to ${tx.host}: ${err}`); return 0; }
    return 1;
  }
}
const UDP_METHODS = {
  begin: 'uint8_t', stop: 'void', parsePacket: 'int', available: 'int', read: 'int', peek: 'int', flush: 'void', remoteIP: 'IPAddress',
  remotePort: 'uint16_t', beginPacket: 'int', endPacket: 'int', write: 'size_t', print: 'size_t', println: 'size_t',
  setTimeout: 'void', getTimeout: 'unsigned long', readString: 'String', readStringUntil: 'String', readBytes: 'size_t', readBytesUntil: 'size_t',
  parseInt: 'long', parseFloat: 'float', find: 'bool',
};

// ---------- WiFiMulti ----------
class WiFiMulti extends NetLib {
  constructor(ctx) { super(ctx); this._aps = []; }
  addAP(ssid, pass = '') { this._aps.push({ ssid: cstr(ssid), pass: pass == null ? '' : cstr(pass) }); return true; }
  *run(timeoutMs = 5000) {
    const WiFi = this._ctx.globals?.WiFi || perRun(this._ctx, 'WiFi', () => makeWiFi(this._ctx));
    if (WiFi.isConnected()) return WiFi._st.WL_CONNECTED;
    const p = this._port;
    const seen = p ? p.net.wifi.scanFor(p.id) : [];
    const ap = this._aps.map(a => ({ a, rssi: seen.find(s => s.ssid === a.ssid)?.rssi ?? -999 })).filter(x => x.rssi > -999 || !p).sort((x, y) => y.rssi - x.rssi)[0];
    if (!ap) { yield* sleep(this._ctx, SCAN_US); return WiFi._st.WL_NO_SSID_AVAIL; }
    WiFi.begin(ap.a.ssid, ap.a.pass);
    const end = micros(this._ctx) + timeoutMs * 1000;
    while (!WiFi.isConnected() && ((micros(this._ctx) - end) | 0) < 0) {
      const s = WiFi.status();
      if (s !== WiFi._st.WL_DISCONNECTED && s !== WiFi._st.WL_IDLE_STATUS) break;
      yield* sleep(this._ctx, 10000);
    }
    return WiFi.status();
  }
}

// ---------- HTTPClient ----------
const HTTPC = {
  HTTPC_ERROR_CONNECTION_REFUSED: -1, HTTPC_ERROR_SEND_HEADER_FAILED: -2, HTTPC_ERROR_SEND_PAYLOAD_FAILED: -3, HTTPC_ERROR_NOT_CONNECTED: -4,
  HTTPC_ERROR_CONNECTION_LOST: -5, HTTPC_ERROR_NO_STREAM: -6, HTTPC_ERROR_NO_HTTP_SERVER: -7, HTTPC_ERROR_TOO_LESS_RAM: -8,
  HTTPC_ERROR_ENCODING: -9, HTTPC_ERROR_STREAM_WRITE: -10, HTTPC_ERROR_READ_TIMEOUT: -11,
};
const HTTP_CODES = { HTTP_CODE_OK: 200, HTTP_CODE_CREATED: 201, HTTP_CODE_NO_CONTENT: 204, HTTP_CODE_MOVED_PERMANENTLY: 301, HTTP_CODE_FOUND: 302, HTTP_CODE_SEE_OTHER: 303, HTTP_CODE_BAD_REQUEST: 400, HTTP_CODE_UNAUTHORIZED: 401, HTTP_CODE_FORBIDDEN: 403, HTTP_CODE_NOT_FOUND: 404, HTTP_CODE_INTERNAL_SERVER_ERROR: 500 };
const HTTPC_TEXT = { '-1': 'connection refused', '-2': 'send header failed', '-3': 'send payload failed', '-4': 'not connected', '-5': 'connection lost', '-6': 'no stream', '-7': 'no HTTP server', '-8': 'too less ram', '-9': 'Transfer-Encoding not supported', '-10': 'Stream write error', '-11': 'read Timeout' };

class HTTPClient extends NetLib {
  constructor(ctx) { super(ctx); this._url = ''; this._headers = {}; this._res = null; this._timeoutMs = 5000; this._collect = []; }
  begin(a, b, c, d) {
    // begin(url) | begin(client, url) | begin(host, port, uri) | begin(client, host, port, uri)
    const args = [a, b, c, d].filter(x => x !== undefined && !(x instanceof WiFiClient) && !(x && typeof x === 'object' && x.constructor?.name === 'WiFiClient'));
    if (args.length >= 2) this._url = `http://${cstr(args[0])}:${+args[1]}${cstr(args[2] ?? '/')}`;
    else this._url = cstr(args[0]);
    this._res = null; this._headers = {};
    return /^(https?:\/\/)?[^\s]+$/i.test(this._url);
  }
  end() { this._res = null; }
  setTimeout(ms) { this._timeoutMs = +ms || 5000; }
  setConnectTimeout() {}
  setReuse() {}
  setUserAgent(ua) { this._headers['User-Agent'] = cstr(ua); }
  setAuthorization(user, pass) { this._headers.Authorization = 'Basic ' + (typeof btoa === 'function' ? btoa(`${cstr(user)}:${cstr(pass ?? '')}`) : ''); }
  addHeader(name, value) { this._headers[cstr(name)] = cstr(value); }
  collectHeaders(keys, n) { this._collect = Array.from({ length: n || 0 }, (_, i) => cstr(keys?.[i] ?? '')); }
  *GET() { return yield* this.sendRequest('GET'); }
  *POST(payload = '', size) { return yield* this.sendRequest('POST', payload, size); }
  *PUT(payload = '', size) { return yield* this.sendRequest('PUT', payload, size); }
  *PATCH(payload = '', size) { return yield* this.sendRequest('PATCH', payload, size); }
  *sendRequest(type, payload = '', size) {
    const p = this._port;
    if (!p) { this._noRadio('HTTPClient'); return HTTPC.HTTPC_ERROR_CONNECTION_REFUSED; }
    const url = this._url;
    if (/^https:/i.test(url)) {
      this._hint(`${url}: HTTPS and the internet are not simulated. HTTPClient here reaches only other boards on the lab network, by IP address or name.local (http://192.168.1.105/…).`);
      return HTTPC.HTTPC_ERROR_CONNECTION_REFUSED;
    }
    const body = typeof payload === 'string' ? payload : text(bytesArg(payload, size));
    let res = null;
    p.net.ip.requestCb(p.id, { method: cstr(type), url: /^[a-z]+:\/\//i.test(url) ? url : `http://${url}`, headers: this._headers, body }, { timeoutMs: this._timeoutMs }, r => { res = r; });
    const end = micros(this._ctx) + (this._timeoutMs + 200) * 1000;
    while (!res && ((micros(this._ctx) - end) | 0) < 0) yield* sleep(this._ctx, 1000);
    if (!res) { this._res = null; return HTTPC.HTTPC_ERROR_READ_TIMEOUT; }
    if (res.error) {
      this._res = null;
      this._hint(`HTTP ${cstr(type)} ${url} failed: ${res.error}`);
      return /within|timed out|never answered/.test(res.error) ? HTTPC.HTTPC_ERROR_READ_TIMEOUT : HTTPC.HTTPC_ERROR_CONNECTION_REFUSED;
    }
    this._res = res;
    return res.status;
  }
  getString() { return this._res ? String(this._res.body ?? '') : ''; }
  getSize() { return this._res ? String(this._res.body ?? '').length : -1; }
  header(name) { return this._res?.headers?.[cstr(name).toLowerCase()] || ''; }
  hasHeader(name) { return !!this._res?.headers?.[cstr(name).toLowerCase()]; }
  headers() { return Object.keys(this._res?.headers || {}).length; }
  getLocation() { return this.header('location'); }
  connected() { return !!this._res; }
  errorToString(code) { return HTTPC_TEXT[String(code)] || ''; }
}
const HTTP_METHODS = {
  begin: 'bool', end: 'void', setTimeout: 'void', setConnectTimeout: 'void', setReuse: 'void', setUserAgent: 'void', setAuthorization: 'void',
  addHeader: 'void', collectHeaders: 'void', GET: 'int', POST: 'int', PUT: 'int', PATCH: 'int', sendRequest: 'int', getString: 'String',
  getSize: 'int', header: 'String', hasHeader: 'bool', headers: 'int', getLocation: 'String', connected: 'bool', errorToString: 'String',
};

// ---------- mDNS ----------
class MDNSResponder extends NetLib {
  constructor(ctx) { super(ctx); this._name = ''; }
  begin(name) {
    const p = this._port;
    this._name = cstr(name).toLowerCase().replace(/\.local$/, '');
    if (!this._name || /[^a-z0-9-]/.test(this._name)) { this._hint(`MDNS.begin("${cstr(name)}"): use letters, digits and '-' only (it becomes ${this._name || 'name'}.local).`); return false; }
    if (!p) { this._noRadio('mDNS'); return true; }
    if (p.wifiMode === 'off') { this._hint('MDNS.begin() failed: start Wi‑Fi first (WiFi.begin() or WiFi.softAP()), then call MDNS.begin().'); return false; }
    p.net.wifi.mdns.set(this._name, p.id);
    p.net.changed();
    return true;
  }
  end() { const p = this._port; if (p && p.net.wifi.mdns.get(this._name) === p.id) p.net.wifi.mdns.delete(this._name); }
  close() { this.end(); }
  update() { return true; }
  isRunning() { const p = this._port; return !!p && p.net.wifi.mdns.get(this._name) === p.id; }
  addService() { return true; }
  addServiceTxt() { return true; }
  enableArduino() {}
  setInstanceName() {}
  queryService() { return 0; }
}
const MDNS_METHODS = { begin: 'bool', end: 'void', close: 'void', update: 'bool', isRunning: 'bool', addService: 'bool', addServiceTxt: 'bool', enableArduino: 'void', setInstanceName: 'void', queryService: 'int' };

// ---------- DNSServer (captive portals) ----------
// A board's hotspot hands itself out as the DNS server, so with dnsServer.start(53, "*", WiFi.softAPIP()) every name a
// device on the hotspot looks up (example.com …) leads to the board. Devices on LabNet ask the router instead.
// Answers come by themselves, like the ESP32 core 3.x DNSServer (processNextRequest() has nothing left to do).
const DNS_REPLY = { NoError: 0, FormError: 1, ServerFailure: 2, NonExistentDomain: 3, NotImplemented: 4, Refused: 5, YXDomain: 6, YXRRSet: 7, NXRRSet: 8 };
class DNSReplyCode extends NetLib {}
class DNSServer extends NetLib {
  start(port = 53, domain = '*', ip) {
    const p = this._port;
    if (!p) { this._noRadio('DNSServer'); return false; }
    const at = ipText(ip);
    const name = cstr(domain).trim().toLowerCase().replace(/^www\./, '') || '*';
    if (!at) { this._hint('dnsServer.start(53, "*", ip) needs the IP address to hand out, usually WiFi.softAPIP().'); return false; }
    if (+port !== 53) this._hint(`dnsServer.start(${port}, …): phones ask for names on port 53 only, so this DNS server is never asked. Use dnsServer.start(53, "*", WiFi.softAPIP());`);
    else if (!p.net.wifi.apOf(p.id)) this._hint('The DNS server only answers devices on this board\'s own hotspot: start it after WiFi.softAP(…). Devices on LabNet ask the router for names.', 'info');
    if (+port === 53) p.net.wifi.dns.set(p.id, { domain: name, ip: at });
    return true;
  }
  stop() { const p = this._port; if (p) p.net.wifi.dns.delete(p.id); }
  processNextRequest() {}
  setErrorReplyCode() {}
  setTTL() {}
}
const DNS_METHODS = { start: 'bool', stop: 'void', processNextRequest: 'void', setErrorReplyCode: 'void', setTTL: 'void' };

// ---------- esp_wifi.h ----------
const ESP_OK = 0, ESP_ERR_WIFI_NOT_INIT = 0x3001, ESP_ERR_INVALID_ARG = 0x102;
const espWifi = {
  esp_wifi_set_channel: fn('esp_err_t', (ctx, ch) => {
    const p = portOf(ctx);
    if (!p) return ESP_OK;
    if (p.wifiMode === 'off') return ESP_ERR_WIFI_NOT_INIT;
    if (!(ch >= 1 && ch <= 13)) return ESP_ERR_INVALID_ARG;
    p.channel = ch;
    return ESP_OK;
  }),
  esp_wifi_get_channel: fn('esp_err_t', (ctx, primary) => { const p = portOf(ctx); if (primary && typeof primary.set === 'function') primary.set(p ? p.net.espnow.channelOf(p.id) : 1); return ESP_OK; }),
  esp_wifi_get_mac: fn('esp_err_t', (ctx, ifx, buf) => {
    const p = portOf(ctx);
    const mac = p ? p.mac(ifx === 1 ? 'ap' : 'sta') : '24:6F:28:5A:1C:02';
    mac.split(':').forEach((h, i) => put(buf, i, parseInt(h, 16)));
    return ESP_OK;
  }),
  esp_wifi_set_promiscuous: fn('esp_err_t', () => ESP_OK),
  esp_wifi_set_ps: fn('esp_err_t', () => ESP_OK),
  esp_wifi_set_max_tx_power: fn('esp_err_t', () => ESP_OK),
};

// ---------- library entries ----------
function makeWiFi(ctx) {
  const f = flavourOf(ctx);
  return f === 'picow' ? new PicoWiFiClass(ctx, f) : new WiFiClass(ctx, f);
}
const SOCKET_CLASSES = {
  IPAddress: def(IPAddress, IP_METHODS),
  WiFiClient: def(WiFiClient, CLIENT_METHODS),
  WiFiServer: def(WiFiServer, SERVER_METHODS),
  WiFiUDP: def(WiFiUDP, UDP_METHODS),
};
const NET_BOARDS = ['esp32', 'esp32c3', 'esp8266', 'picow'];
const wifiHeader = (flavours, boards, doc) => ({
  classes: {
    WiFiClass: def(WiFiClass, WIFI_METHODS),
    ...SOCKET_CLASSES,
  },
  globals: { WiFi: { cls: 'WiFiClass', create: ctx => perRun(ctx, 'WiFi', () => makeWiFi(ctx)) } },
  constants: {
    ...Object.assign({}, ...flavours.map(f => STATUS[f])), ...MODES, ...SCAN, ...(flavours.includes('esp32') ? { ...AUTH, ...EVENTS, ...POWER } : {}), ...ENC,
    INADDR_NONE: ipOf('0.0.0.0'), IPADDR_ANY: ipOf('0.0.0.0'),
  },
  types: { WiFiEventInfo_t: () => ({}), arduino_event_info_t: () => ({}) },
  typedefs: { WiFiEvent_t: 'int', arduino_event_id_t: 'int', wl_status_t: 'uint8_t', wifi_mode_t: 'int', wifi_power_t: 'int', wifi_auth_mode_t: 'int' },
  boards,
  doc,
});

export const WIFI_LIBS = {
  'WiFi.h': wifiHeader(['esp32', 'picow'], ['esp32', 'esp32c3', 'picow'],
    'Wi‑Fi on the ESP32, ESP32-C3 and Pico W: WiFi.begin("LabNet", "robotics123"); wait for WiFi.status() == WL_CONNECTED; WiFi.localIP(). Or make a hotspot: WiFi.softAP("MyRobot", "12345678").'),
  'ESP8266WiFi.h': wifiHeader(['esp8266'], ['esp8266'],
    'ESP8266 Wi‑Fi: WiFi.begin("LabNet", "robotics123"); wait for WiFi.status() == WL_CONNECTED; WiFi.localIP(). Hotspot: WiFi.softAP("MyRobot", "12345678").'),
  'WiFiClient.h': { classes: SOCKET_CLASSES, boards: NET_BOARDS, doc: 'TCP client: client.connect(ip, port); client.print(...); client.available() / read(); client.stop().' },
  'WiFiServer.h': { classes: SOCKET_CLASSES, boards: NET_BOARDS, doc: 'TCP server: WiFiServer server(80); server.begin(); in loop(): WiFiClient client = server.available();' },
  'WiFiUdp.h': { classes: SOCKET_CLASSES, boards: NET_BOARDS, doc: 'UDP packets: WiFiUDP udp; udp.begin(4210); udp.parsePacket(); udp.read(buf, n); udp.beginPacket(ip, port); udp.print(...); udp.endPacket();' },
  'WiFiMulti.h': { classes: { WiFiMulti: def(WiFiMulti, { addAP: 'bool', run: 'uint8_t' }) }, requires: ['WiFi.h'], boards: ['esp32', 'esp32c3'], doc: 'Join the strongest known network: WiFiMulti wifiMulti; wifiMulti.addAP("LabNet", "robotics123"); wifiMulti.run() == WL_CONNECTED' },
  'ESP8266WiFiMulti.h': { classes: { ESP8266WiFiMulti: def(WiFiMulti, { addAP: 'bool', run: 'uint8_t' }) }, requires: ['ESP8266WiFi.h'], boards: ['esp8266'], doc: 'Join the strongest known network on the ESP8266: ESP8266WiFiMulti wifiMulti; wifiMulti.addAP(ssid, pass); wifiMulti.run()' },
  'HTTPClient.h': {
    classes: { HTTPClient: def(HTTPClient, HTTP_METHODS), ...SOCKET_CLASSES }, constants: { ...HTTPC, ...HTTP_CODES }, boards: ['esp32', 'esp32c3', 'picow'],
    doc: 'HTTP requests to other boards on the lab network (the internet is not simulated): HTTPClient http; http.begin("http://192.168.1.105/data"); int code = http.GET(); String body = http.getString(); http.end();',
  },
  'ESP8266HTTPClient.h': {
    classes: { HTTPClient: def(HTTPClient, HTTP_METHODS), ...SOCKET_CLASSES }, constants: { ...HTTPC, ...HTTP_CODES }, boards: ['esp8266'],
    doc: 'HTTP requests from the ESP8266 to other boards on the lab network (the internet is not simulated): WiFiClient c; HTTPClient http; http.begin(c, url); http.GET();',
  },
  'ESPmDNS.h': { classes: { MDNSResponder: def(MDNSResponder, MDNS_METHODS) }, globals: { MDNS: { cls: 'MDNSResponder', create: ctx => perRun(ctx, 'MDNS', () => new MDNSResponder(ctx)) } }, boards: ['esp32', 'esp32c3'], doc: 'Give the board a name: MDNS.begin("robot"); then the phone opens http://robot.local/' },
  'ESP8266mDNS.h': { classes: { MDNSResponder: def(MDNSResponder, MDNS_METHODS) }, globals: { MDNS: { cls: 'MDNSResponder', create: ctx => perRun(ctx, 'MDNS', () => new MDNSResponder(ctx)) } }, boards: ['esp8266'], doc: 'Give the ESP8266 a name: MDNS.begin("robot"); call MDNS.update() in loop(); the phone opens http://robot.local/' },
  'LEAmDNS.h': { classes: { MDNSResponder: def(MDNSResponder, MDNS_METHODS) }, globals: { MDNS: { cls: 'MDNSResponder', create: ctx => perRun(ctx, 'MDNS', () => new MDNSResponder(ctx)) } }, boards: ['picow'], doc: 'Give the Pico W a name: MDNS.begin("picow"); call MDNS.update() in loop(); the phone opens http://picow.local/' },
  'DNSServer.h': {
    classes: { DNSServer: def(DNSServer, DNS_METHODS), DNSReplyCode: def(DNSReplyCode, {}, { statics: DNS_REPLY }) },
    boards: NET_BOARDS,
    doc: 'Captive portal: WiFi.softAP("MyRobot"); DNSServer dnsServer; dnsServer.start(53, "*", WiFi.softAPIP()); then every web address the phone opens on that hotspot leads to the board\'s web server.',
  },
  'esp_wifi.h': {
    functions: espWifi,
    constants: { ESP_OK, ESP_ERR_WIFI_NOT_INIT, WIFI_SECOND_CHAN_NONE: 0, WIFI_SECOND_CHAN_ABOVE: 1, WIFI_SECOND_CHAN_BELOW: 2, WIFI_IF_STA: 0, WIFI_IF_AP: 1, ESP_IF_WIFI_STA: 0, ESP_IF_WIFI_AP: 1, WIFI_PS_NONE: 0, WIFI_PS_MIN_MODEM: 1 },
    boards: ['esp32', 'esp32c3'],
    doc: 'Low-level Wi‑Fi (ESP-IDF): esp_wifi_set_channel(1, WIFI_SECOND_CHAN_NONE); esp_wifi_get_mac(WIFI_IF_STA, mac);',
  },
};

export { WiFiClass, WiFiClient, WiFiServer, WiFiUDP, HTTPClient, MDNSResponder, DNSServer, makeWiFi };
