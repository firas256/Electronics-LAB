// Bluetooth serial modules: UART on one side, the phone on the other (through the simulated radio world, sim/net).
// - HC-05 (ZS-040 breakout): Bluetooth Classic SPP, 3.3 V LDO on board (VCC 3.6–6 V), 3.3 V UART at the configured
//   baud (9600 8N1 by default), PIN 1234. EN (KEY) HIGH — or the KEY button held — at power-up starts AT command mode
//   at 38400 baud: AT, AT+NAME?, AT+NAME=…, AT+UART?, AT+UART=…, AT+PSWD?, AT+PSWD=…, AT+ADDR?, AT+ROLE?, AT+STATE?,
//   AT+VERSION?, AT+RESET, AT+ORGL. STATE is HIGH while a phone is connected.
// - HC-06 (linvor firmware): slave-only SPP, name "HC-06", PIN 1234. While no phone is connected it takes AT commands
//   at the data baud without line endings, executed after a pause of ~1 s (or at CR/LF): AT, AT+VERSION, AT+NAMExyz,
//   AT+PINxxxx, AT+BAUDn (4 = 9600 … 8 = 115200).
// - HM-10 (CC2541, HMSoft firmware): BLE peripheral "HMSoft" with service FFE0 and characteristic FFE1 (read, write
//   without response, notify) that carries the UART both ways — bytes from the board are sent as notifications of at
//   most 20 bytes. While no phone is connected it takes AT commands (no line endings): AT, AT+NAME?, AT+NAMExxx,
//   AT+ADDR?, AT+VERS?, AT+BAUD?, AT+BAUDn (0 = 9600 … 4 = 115200), AT+NOTI0/1 (announce OK+CONN / OK+LOST),
//   AT+ROLE?, AT+UUID?, AT+CHAR?, AT+RESET, AT+RENEW. STATE blinks while advertising and is HIGH when connected;
//   BRK pulled LOW drops the connection.
// What AT commands store (name, PIN, baud) lives in the module's flash: it survives power cycles until the project is
// reloaded. Without a radio world (bare unit tests) the modules fall back to the phase-1 phone hub (ctx.sim.phone):
// "connected" ~2 s after power-up unless env.paired === false.
import { fV, fA, keep, handles, vd, cur, rail, flag, supply, outPin, setOut } from './util.js';
import { macFor, HM10_SERVICE, HM10_CHAR } from '../net/util.js';

const FLASH = new WeakMap();      // dev → settings stored by AT commands
const RADIO = new WeakMap();      // dev → handle in the radio world
const BOOT_S = 0.6;               // from power-up to discoverable

const flash = (dev, defs) => {
  let f = FLASH.get(dev);
  if (!f) { f = { ...defs }; FLASH.set(dev, f); }
  return f;
};
const offAir = dev => { const h = RADIO.get(dev); if (h) { RADIO.delete(dev); h.close('power'); } };
const say = (st, text) => { for (const c of text) st.tx.push(c.charCodeAt(0) & 0xff); };

// shared electrical part: LDO 3.3 V, the radio's supply current, RXD into a 3.3 V input, outputs on the 3.3 V rail
function buildBridge(dev, E, outs, iDraw) {
  const st = dev.state, v33 = E.node('v33'), { n: vin, sense } = rail(E, 'VCC');
  E.REG(vin, v33, 'GND', { kind: 'linear', vout: 3.3, imax: 0.15, dropout: 0.25, iq: 0.002 });
  E.LOAD(v33, 'GND', v => (v > 2.8 ? iDraw(st) : v * 1e-3));
  const rx = E.node('rx');
  E.R('RXD', rx, 1000);                                           // series resistance into the chip's RX pin
  const rxIn = E.GPIO(rx, v33, 'GND', { mode: 'input' });
  const h = { sense, rxIn };
  for (const [pin, level] of outs) h[pin] = outPin(E, pin, v33, 'GND', { level, rout: 100 });
  keep(dev, E, h);
}
// shared supply check and the RXD-at-5 V note
function afterBridge(dev, S, ctx, spec, onPowerUp) {
  const st = dev.state, h = handles(dev), t = (ctx.t || 0) / 1e6;
  st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense);
  const ok = supply(dev, ctx, st.vcc, spec);
  const was = dev.status.powered;
  dev.status.powered = ok;
  if (ok && st.onAt === null) { st.onAt = t; onPowerUp?.(dev, ctx); }
  if (!ok && st.onAt !== null) { st.onAt = null; st.connected = false; st.tx.length = 0; offAir(dev); }
  const vrx = vd(S, 'RXD', 'GND');
  flag(dev, ctx, 'rx5v', ok && vrx > 3.8, `RXD gets ${fV(vrx)} from a 5 V board, but the module's RX is a 3.3 V input: it may work for a while, then fail.`,
    "Put a divider on RXD: 1 kΩ from the board's TX to RXD and 2 kΩ from RXD to GND (gives 3.3 V).", 'RXD', 'info');
  return ok && !was;
}
// bytes waiting for the board go out on TXD at the line rate (10 bits per byte)
function pumpTx(dev, dt, ctx) {
  const st = dev.state;
  st.credit = Math.min(st.credit + dt * st.baud / 10, 64);
  while (st.tx.length && st.credit >= 1 && dev.status.powered) { ctx.uartSend(dev, 'TXD', st.tx.shift(), st.baud); st.credit -= 1; st.sent++; }
  if (!st.tx.length) st.credit = Math.min(st.credit, 1);
}
// phase-1 fallback without a radio world: the phone hub "connects" 2 s after power-up
function legacyStep(dev, ctx, t) {
  const st = dev.state, phone = ctx.sim?.phone;
  const connected = dev.status.powered && !st.at && dev.env.paired !== false && st.onAt !== null && t - st.onAt > 2;
  if (connected !== st.connected) { st.connected = connected; if (phone) phone.connected = connected; ctx.dirty?.(); }
  if (connected && phone) while (phone.available() > 0 && st.tx.length < 64) st.tx.push(phone.read());
}
const toPhone = (dev, ctx, byte) => {
  const h = RADIO.get(dev);
  if (h) h.write([byte]);
  else if (!ctx.sim?.net) ctx.sim?.phone?.recv(byte);
};

// ---------------- HC-05 ----------------
const hc05 = {
  init(dev) {
    offAir(dev);
    const f = flash(dev, { baud: +dev.props.baud || 9600, name: dev.props.name || 'HC-05', pin: String(dev.props.pin ?? '1234') });
    Object.assign(dev.state, { vcc: 0, i: 0, onAt: null, at: false, connected: false, baud: f.baud, line: '', tx: [], credit: 0, sent: 0, recv: 0 });
  },
  build(dev, E) { buildBridge(dev, E, [['TXD', 1], ['STATE', 0]], st => (st.connected ? 0.012 : 0.03)); },
  powerUp(dev, ctx) {
    const st = dev.state;
    st.at = (ctx.level(dev, 'EN') ?? 0) === 1 || !!dev.env.en;     // KEY/EN held HIGH at power-up → AT mode
    st.baud = st.at ? 38400 : flash(dev).baud;
  },
  after(dev, S, ctx) { afterBridge(dev, S, ctx, { min: 3.6, max: 6, abs: 7, on: 3.4, use: '5 V' }, hc05.powerUp); },
  step(dev, dt, ctx) {
    const st = dev.state, t = (ctx.t || 0) / 1e6, net = ctx.sim?.net;
    st.t = t;
    if (!net) legacyStep(dev, ctx, t);
    else if (dev.status.powered && !st.at && st.onAt !== null && t - st.onAt >= BOOT_S && !RADIO.has(dev)) hc05.onAir(dev, net);
    setOut(dev, 'STATE', st.connected ? 1 : 0, ctx);
    setOut(dev, 'TXD', 1, ctx);
    pumpTx(dev, dt, ctx);
  },
  onAir(dev, net) {
    const st = dev.state, f = flash(dev);
    RADIO.set(dev, net.bt.classic(dev.id, {
      mac: macFor(dev.id, dev.type, 'bt'), name: f.name, pin: f.pin,
      onConnect() { st.connected = true; },
      onDisconnect() { st.connected = false; },
      onData(bytes) { for (const b of bytes) if (st.tx.length < 512) st.tx.push(b); },
    }));
  },
  uartRx(dev, pin, byte, ctx) {
    const st = dev.state;
    if (pin !== 'RXD' || !dev.status.powered) return;
    st.recv++;
    if (st.at) hc05.atByte(dev, byte & 0xff);
    else if (st.connected) toPhone(dev, ctx, byte & 0xff);
  },
  atByte(dev, b) {
    const st = dev.state, f = flash(dev);
    if (b === 10) return;
    if (b !== 13) { if (st.line.length < 64) st.line += String.fromCharCode(b); return; }
    const cmd = st.line.trim(), up = cmd.toUpperCase();
    st.line = '';
    const val = () => cmd.slice(cmd.indexOf('=') + 1).replace(/^"|"$/g, '');
    let reply;
    if (up === 'AT') reply = 'OK';
    else if (up === 'AT+NAME?') reply = `+NAME:${f.name}\r\nOK`;
    else if (up.startsWith('AT+NAME=')) { f.name = val().slice(0, 31) || f.name; reply = 'OK'; }
    else if (up === 'AT+UART?') reply = `+UART:${f.baud},0,0\r\nOK`;
    else if (up.startsWith('AT+UART=')) {
      const b2 = parseInt(val(), 10);
      if ([4800, 9600, 19200, 38400, 57600, 115200].includes(b2)) { f.baud = b2; reply = 'OK'; } else reply = 'ERROR:(1D)';
    } else if (up === 'AT+PSWD?' || up === 'AT+PIN?') reply = `+PSWD:${f.pin}\r\nOK`;
    else if (up.startsWith('AT+PSWD=') || up.startsWith('AT+PIN=')) { const p = val(); if (/^\d{4,16}$/.test(p)) { f.pin = p; reply = 'OK'; } else reply = 'ERROR:(0)'; }
    else if (up === 'AT+ADDR?') { const m = macFor(dev.id, dev.type, 'bt').replace(/:/g, '').toLowerCase(); reply = `+ADDR:${m.slice(0, 4)}:${m.slice(4, 6)}:${m.slice(6)}\r\nOK`; }
    else if (up === 'AT+ROLE?') reply = '+ROLE:0\r\nOK';
    else if (up.startsWith('AT+ROLE=')) reply = val() === '0' ? 'OK' : 'ERROR:(0)';
    else if (up === 'AT+STATE?') reply = '+STATE:INITIALIZED\r\nOK';
    else if (up === 'AT+VERSION?') reply = '+VERSION:2.0-20100601\r\nOK';
    else if (up === 'AT+ORGL') { f.baud = 38400; f.name = 'H-C-2010-06-01'; f.pin = '1234'; reply = 'OK'; }
    else if (up === 'AT+RESET') { reply = 'OK'; st.at = false; st.baud = f.baud; st.onAt = st.t || 0; }
    else reply = 'ERROR:(0)';
    say(st, reply + '\r\n');
  },
  uartBaud: dev => dev.state.baud,
  info(dev) {
    const st = dev.state, f = flash(dev);
    const mode = !dev.status.powered ? 'off' : st.at ? 'AT command mode (38400 baud)' : st.connected ? 'connected to the phone' : 'waiting for a phone (LED blinks fast)';
    return [['State', mode], ['Name / PIN', `${f.name} / ${f.pin}`], ['Baud', String(st.baud)], ['Bytes to / from the board', `${st.sent} / ${st.recv}`], ['Supply', `${fV(st.vcc)}, ${fA(st.i)}`]];
  },
  power: dev => ({ role: 'load', v: dev.state.vcc || 0, i: dev.state.i || 0, note: 'HC-05 (30 mA pairing, ~12 mA connected)' }),
};

// ---------------- HC-06 ----------------
const HC06_BAUD = { 1: 1200, 2: 2400, 3: 4800, 4: 9600, 5: 19200, 6: 38400, 7: 57600, 8: 115200 };
const hc06 = {
  init(dev) {
    offAir(dev);
    const f = flash(dev, { baud: +dev.props.baud || 9600, name: dev.props.name || 'HC-06', pin: String(dev.props.pin ?? '1234') });
    Object.assign(dev.state, { vcc: 0, i: 0, onAt: null, at: false, connected: false, baud: f.baud, line: '', lineT: 0, tx: [], credit: 0, sent: 0, recv: 0 });
  },
  build(dev, E) { buildBridge(dev, E, [['TXD', 1]], st => (st.connected ? 0.008 : 0.03)); },
  after(dev, S, ctx) { afterBridge(dev, S, ctx, { min: 3.6, max: 6, abs: 7, on: 3.4, use: '5 V' }); },
  step(dev, dt, ctx) {
    const st = dev.state, t = (ctx.t || 0) / 1e6, net = ctx.sim?.net;
    st.t = t;
    if (!net) legacyStep(dev, ctx, t);
    else if (dev.status.powered && st.onAt !== null && t - st.onAt >= BOOT_S && !RADIO.has(dev)) hc06.onAir(dev, net);
    if (st.line && (t - st.lineT > 1)) hc06.command(dev);       // linvor firmware: a command ends after ~1 s of quiet
    setOut(dev, 'TXD', 1, ctx);
    pumpTx(dev, dt, ctx);
  },
  onAir(dev, net) {
    const st = dev.state, f = flash(dev);
    RADIO.set(dev, net.bt.classic(dev.id, {
      mac: macFor(dev.id, dev.type, 'bt'), name: f.name, pin: f.pin,
      onConnect() { st.connected = true; st.line = ''; },
      onDisconnect() { st.connected = false; },
      onData(bytes) { for (const b of bytes) if (st.tx.length < 512) st.tx.push(b); },
    }));
  },
  uartRx(dev, pin, byte, ctx) {
    const st = dev.state;
    if (pin !== 'RXD' || !dev.status.powered) return;
    st.recv++;
    if (st.connected) { toPhone(dev, ctx, byte & 0xff); return; }
    const c = byte & 0xff;
    if (c === 13 || c === 10) { if (st.line) hc06.command(dev); return; }
    st.line += String.fromCharCode(c);
    st.lineT = st.t || 0;
    if (!'AT'.startsWith(st.line.slice(0, 2).toUpperCase())) st.line = '';      // not a command: dropped
  },
  command(dev) {
    const st = dev.state, f = flash(dev), cmd = st.line.trim(), up = cmd.toUpperCase();
    st.line = '';
    if (!up.startsWith('AT')) return;
    let reply = null;
    if (up === 'AT') reply = 'OK';
    else if (up === 'AT+VERSION') reply = 'linvorV1.8';
    else if (up.startsWith('AT+NAME')) { f.name = cmd.slice(7).slice(0, 20) || f.name; reply = 'OKsetname'; RADIO.get(dev)?.setName(f.name); }
    else if (up.startsWith('AT+PIN')) { const p = cmd.slice(6); if (/^\d{4}$/.test(p)) { f.pin = p; RADIO.get(dev)?.setPin(p); reply = 'OKsetPIN'; } }
    else if (up.startsWith('AT+BAUD')) { const b = HC06_BAUD[cmd.slice(7)]; if (b) { f.baud = b; st.baud = b; reply = `OK${b}`; } }
    if (reply) say(st, reply);
  },
  uartBaud: dev => dev.state.baud,
  info(dev) {
    const st = dev.state, f = flash(dev);
    const mode = !dev.status.powered ? 'off' : st.connected ? 'connected to the phone' : 'waiting for a phone (LED blinks)';
    return [['State', mode], ['Name / PIN', `${f.name} / ${f.pin}`], ['Baud', String(st.baud)], ['Bytes to / from the board', `${st.sent} / ${st.recv}`], ['Supply', `${fV(st.vcc)}, ${fA(st.i)}`]];
  },
  power: dev => ({ role: 'load', v: dev.state.vcc || 0, i: dev.state.i || 0, note: 'HC-06 (30 mA pairing, ~8 mA connected)' }),
};

// ---------------- HM-10 ----------------
const HM10_BAUD = [9600, 19200, 38400, 57600, 115200];
const hm10 = {
  init(dev) {
    offAir(dev);
    const f = flash(dev, { baud: +dev.props.baud || 9600, name: dev.props.name || 'HMSoft', noti: false });
    Object.assign(dev.state, { vcc: 0, i: 0, onAt: null, at: false, connected: false, baud: f.baud, line: '', lineT: 0, tx: [], credit: 0, sent: 0, recv: 0, out: [], outT: 0 });
  },
  build(dev, E) { buildBridge(dev, E, [['TXD', 1], ['STATE', 0]], st => (st.connected ? 0.0095 : 0.0085)); },
  after(dev, S, ctx) { afterBridge(dev, S, ctx, { min: 3.6, max: 6, abs: 7, on: 3.3, use: '5 V' }); },
  step(dev, dt, ctx) {
    const st = dev.state, t = (ctx.t || 0) / 1e6, net = ctx.sim?.net;
    st.t = t;
    if (!net) legacyStep(dev, ctx, t);
    else if (dev.status.powered && st.onAt !== null && t - st.onAt >= BOOT_S && !RADIO.has(dev)) hm10.onAir(dev, net);
    const h = RADIO.get(dev);
    if (h && st.connected && ctx.level(dev, 'BRK') === 0) h.disconnect();      // BRK low: drop the phone
    if (h && !st.connected && !h.advertising && dev.status.powered) h.advertise(true);
    if (st.line && t - st.lineT > 0.2) hm10.command(dev);                    // HMSoft: command ends after a short pause
    // bytes from the board go to the phone as notifications of up to 20 bytes
    if (st.out.length && (st.out.length >= 20 || t - st.outT > 0.01)) {
      const chunk = st.out.splice(0, 20);
      if (h && st.connected) { st.char.value = Uint8Array.from(chunk); h.notify(st.char, chunk); }
      else if (!net) for (const b of chunk) ctx.sim?.phone?.recv(b);
    }
    setOut(dev, 'STATE', st.connected ? 1 : dev.status.powered && t % 1 < 0.5 ? 1 : 0, ctx);
    setOut(dev, 'TXD', 1, ctx);
    pumpTx(dev, dt, ctx);
  },
  onAir(dev, net) {
    const st = dev.state, f = flash(dev);
    st.char = { uuid: HM10_CHAR, props: ['read', 'writeNoResponse', 'notify'], value: new Uint8Array(0), descriptors: ['2902', '2901'] };
    const h = net.bt.ble(dev.id, {
      mac: macFor(dev.id, dev.type, 'bt'), name: f.name, maxMtu: 23, maxConns: 1,
      onConnect() { st.connected = true; st.line = ''; if (f.noti) say(st, 'OK+CONN'); },
      onDisconnect() { st.connected = false; if (f.noti) say(st, 'OK+LOST'); },
      onWrite(ch, bytes) { for (const b of bytes) if (st.tx.length < 512) st.tx.push(b); },
    });
    h.addService({ uuid: HM10_SERVICE, chars: [st.char] });
    h.advertise(true, [HM10_SERVICE]);
    RADIO.set(dev, h);
  },
  uartRx(dev, pin, byte) {
    const st = dev.state;
    if (pin !== 'RXD' || !dev.status.powered) return;
    st.recv++;
    const c = byte & 0xff;
    if (st.connected) { st.out.push(c); st.outT = st.t || 0; return; }
    if (c === 13 || c === 10) { if (st.line) hm10.command(dev); return; }
    st.line += String.fromCharCode(c);
    st.lineT = st.t || 0;
    if (!'AT'.startsWith(st.line.slice(0, 2).toUpperCase())) st.line = '';
  },
  command(dev) {
    const st = dev.state, f = flash(dev), cmd = st.line.trim(), up = cmd.toUpperCase();
    st.line = '';
    if (!up.startsWith('AT')) return;
    const h = RADIO.get(dev);
    let reply;
    if (up === 'AT') reply = 'OK';
    else if (up === 'AT+NAME?') reply = `OK+NAME:${f.name}`;
    else if (up.startsWith('AT+NAME')) { f.name = cmd.slice(7).slice(0, 12) || f.name; h?.setName(f.name); reply = `OK+Set:${f.name}`; }
    else if (up === 'AT+ADDR?') reply = `OK+ADDR:${macFor(dev.id, dev.type, 'bt').replace(/:/g, '')}`;
    else if (up === 'AT+VERS?' || up === 'AT+VERR?') reply = 'HMSoft V540';
    else if (up === 'AT+BAUD?') reply = `OK+Get:${HM10_BAUD.indexOf(f.baud)}`;
    else if (/^AT\+BAUD[0-4]$/.test(up)) { f.baud = HM10_BAUD[+up[7]]; reply = `OK+Set:${up[7]}`; }
    else if (up === 'AT+NOTI?') reply = `OK+Get:${f.noti ? 1 : 0}`;
    else if (/^AT\+NOTI[01]$/.test(up)) { f.noti = up[7] === '1'; reply = `OK+Set:${up[7]}`; }
    else if (up === 'AT+ROLE?') reply = 'OK+Get:0';
    else if (up === 'AT+UUID?') reply = 'OK+Get:0xFFE0';
    else if (up === 'AT+CHAR?') reply = 'OK+Get:0xFFE1';
    else if (up === 'AT+RESET') { reply = 'OK+RESET'; st.baud = f.baud; }
    else if (up === 'AT+RENEW') { f.baud = 9600; f.name = 'HMSoft'; f.noti = false; h?.setName(f.name); reply = 'OK+RENEW'; }
    else reply = 'ERROR';
    say(st, reply);
  },
  uartBaud: dev => dev.state.baud,
  info(dev) {
    const st = dev.state, f = flash(dev);
    const mode = !dev.status.powered ? 'off' : st.connected ? 'connected to the phone (BLE)' : 'advertising (STATE blinks)';
    return [['State', mode], ['BLE name', f.name], ['Service / data', 'FFE0 / FFE1'], ['Baud', String(st.baud)], ['Bytes to / from the board', `${st.sent} / ${st.recv}`], ['Supply', `${fV(st.vcc)}, ${fA(st.i)}`]];
  },
  power: dev => ({ role: 'load', v: dev.state.vcc || 0, i: dev.state.i || 0, note: 'HM-10 BLE (~9 mA)' }),
};

export const COMMS = { hc05, hc06, hm10 };
