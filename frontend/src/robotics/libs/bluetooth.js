// BluetoothSerial.h — Bluetooth Classic serial (SPP) on the original ESP32. The board shows up in the phone's
// Bluetooth list under the name given to begin(); after pairing (no PIN with Secure Simple Pairing, or the PIN from
// setPin() with legacy pairing) the phone's terminal and the sketch exchange bytes, ~15 ms apart.
// The ESP32-C3, S2, S3 and the other boards have no Bluetooth Classic: the header refuses them like the real core
// ("Serial Bluetooth not available or not enabled. It is only available for the ESP32 chip.").
import { def, cstr, boardOf } from './util.js';
import { StreamLib } from './stream.js';
import { portOf, queueUser } from './netcore.js';

const RX_MAX = 512;
const SPP = {
  ESP_SPP_INIT_EVT: 0, ESP_SPP_UNINIT_EVT: 1, ESP_SPP_DISCOVERY_COMP_EVT: 8, ESP_SPP_OPEN_EVT: 26, ESP_SPP_CLOSE_EVT: 27, ESP_SPP_START_EVT: 28,
  ESP_SPP_CL_INIT_EVT: 29, ESP_SPP_DATA_IND_EVT: 30, ESP_SPP_CONG_EVT: 31, ESP_SPP_WRITE_EVT: 33, ESP_SPP_SRV_OPEN_EVT: 34, ESP_SPP_SRV_STOP_EVT: 35,
};

class BluetoothSerial extends StreamLib {
  constructor(ctx) {
    super(ctx);
    this._h = null; this._rx = []; this._out = []; this._flushAt = null;
    this._name = ''; this._pin = null; this._cb = null; this._dataCb = null; this._fb = null;
  }
  get _port() { return portOf(this._ctx); }
  begin(name = 'ESP32', isMaster = false) {
    if (boardOf(this._ctx).core !== 'esp32') {
      this._hint('Serial Bluetooth not available or not enabled. It is only available for the ESP32 chip (the C3, S2 and S3 have Bluetooth LE only — use BLEDevice.h).', 'error');
      return false;
    }
    this._name = cstr(name) || 'ESP32';
    if (isMaster) this._hint('SerialBT.begin(name, true) makes the ESP32 a master that connects to another Bluetooth device. Only the phone exists here, and it connects to you: use SerialBT.begin("name").', 'info');
    const p = this._port;
    if (!p) return this._fallbackBegin();
    this._h?.close();
    this._rx = [];
    p.radio('bt', true);
    const gen = p.gen;
    this._h = p.own(p.net.bt.classic(p.id, {
      mac: p.mac('bt'), name: this._name, pin: this._pin,
      onConnect: () => { if (p.gen !== gen) return; p.radio('bt', true); queueUser(this._ctx, this._cb, null, [SPP.ESP_SPP_SRV_OPEN_EVT, {}]); },
      onDisconnect: () => { if (p.gen === gen) queueUser(this._ctx, this._cb, null, [SPP.ESP_SPP_CLOSE_EVT, {}]); },
      onData: bytes => {
        if (p.gen !== gen) return;
        let lost = 0;
        for (const b of bytes) { if (this._rx.length < RX_MAX) this._rx.push(b); else lost++; }
        if (lost) this._hint(`SerialBT dropped ${lost} bytes: its receive buffer (${RX_MAX} bytes) was full. Read SerialBT more often.`);
        queueUser(this._ctx, this._cb, null, [SPP.ESP_SPP_DATA_IND_EVT, { data_ind: { len: bytes.length } }]);
        if (this._dataCb) queueUser(this._ctx, this._dataCb, null, [Uint8Array.from(bytes), bytes.length]);
      },
    }));
    queueUser(this._ctx, this._cb, null, [SPP.ESP_SPP_START_EVT, {}]);
    return true;
  }
  // phase-1 fallback (no radio world): the hal's 'bt' uart, if there is one
  _fallbackBegin() {
    try { this._fb = this._ctx.hal.uart('bt'); } catch { this._fb = null; }
    if (!this._fb) { this._hint('The Bluetooth terminal is not available here, so SerialBT has no partner to talk to.', 'info'); return false; }
    this._fb.begin(115200);
    return true;
  }
  end() {
    this.flush();
    this._h?.close(); this._h = null; this._rx = [];
    this._port?.radio('bt', false);
  }
  setPin(pin) { this._pin = cstr(pin) || null; this._h?.setPin(this._pin); return true; }
  enableSSP() { this._pin = null; this._h?.setPin(null); }
  disableSSP() {}
  setName(name) { this._name = cstr(name); this._h?.setName(this._name); return true; }
  hasClient() { return this._fb ? true : !!this._h?.connected; }
  connected() { return this.hasClient(); }
  isReady() { return !!(this._h || this._fb); }
  connect() {
    this._hint('SerialBT.connect() looks for another Bluetooth device as a master. Only the phone exists here, and it connects to the ESP32: remove connect() and let the phone connect.', 'info');
    return false;
  }
  disconnect() { if (this._h?.connected) { this._h.disconnect(); return true; } return false; }
  unpairDevice() { return true; }
  register_callback(cb) { this._cb = cb; return 0; }
  onData(cb) { this._dataCb = cb; }
  available() { return this._fb ? this._fb.available() : this._rx.length; }
  read() { if (this._fb) return this._fb.read(); return this._rx.length ? this._rx.shift() : -1; }
  peek() { if (this._fb) return this._fb.peek(); return this._rx.length ? this._rx[0] : -1; }
  _put(b) {
    if (this._fb) { this._fb.write(b & 0xff); return 1; }
    if (!this._h) return 0;
    if (!this._h.connected) return 1;          // like the real library: bytes written with no phone connected are dropped
    this._out.push(b & 0xff);
    if (!this._flushAt) this._flushAt = this._port.net.after(0, () => this.flush());
    return 1;
  }
  flush() {
    this._flushAt?.cancel?.(); this._flushAt = null;
    if (this._out.length && this._h?.connected) { this._port.tx(2000); this._h.write(Uint8Array.from(this._out.splice(0))); }
    else this._out.length = 0;
  }
  getBtAddressString() { const p = this._port; return p ? p.mac('bt') : '24:6F:28:5A:1C:04'; }
  getBtAddress(buf) { const mac = this.getBtAddressString().split(':').map(h => parseInt(h, 16)); if (buf) mac.forEach((v, i) => { buf[i] = v; }); return buf; }
}

const SERIAL_METHODS = {
  available: 'int', read: 'int', peek: 'int', flush: 'void', write: 'size_t', print: 'size_t', println: 'size_t', setTimeout: 'void',
  getTimeout: 'unsigned long', readString: 'String', readStringUntil: 'String', readBytes: 'size_t', readBytesUntil: 'size_t', parseInt: 'long',
  parseFloat: 'float', find: 'bool',
};

export const BLUETOOTH_LIBS = {
  'BluetoothSerial.h': {
    classes: {
      BluetoothSerial: def(BluetoothSerial, {
        ...SERIAL_METHODS, begin: 'bool', end: 'void', setPin: 'bool', enableSSP: 'void', disableSSP: 'void', setName: 'bool', hasClient: 'bool',
        connected: 'bool', isReady: 'bool', connect: 'bool', disconnect: 'bool', unpairDevice: 'bool', register_callback: 'esp_err_t', onData: 'void',
        getBtAddressString: 'String', getBtAddress: 'uint8_t*',
      }),
    },
    constants: SPP,
    types: { esp_spp_cb_param_t: () => ({}) },
    typedefs: { esp_spp_cb_event_t: 'int', esp_err_t: 'int' },
    boards: ['esp32'],
    doc: 'ESP32 Bluetooth Classic serial to the phone: BluetoothSerial SerialBT; SerialBT.begin("MyRobot"); then SerialBT.available() / read() / println(). Only the original ESP32 has Bluetooth Classic.',
  },
};

export { BluetoothSerial };
