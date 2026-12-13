// Robotics Lab — the virtual phone's pure helpers: message encoding (Controller, Sliders, Tilt), bytes/hex/escapes,
// the terminal log, address-bar parsing and URL resolution, the `location` rewrite, the link hub, the page bridge's
// request routing and the injected page shim (run in a VM with a stub window).
// Run: node tests/robotics-phone.test.mjs
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {
  toBytes, bytesToText, toHex, parseHex, parseUint8List, encodeAs, decodeAs, escapeMsg, unescapeMsg, lineEnding, fmtClock,
  toBase64, TermLog, entryText,
} from '../src/robotics/app/phone/codec.js';
import {
  dirFromVector, dirFromKeys, mixTank, joyMessage, controllerConfig, toCustom, dirMessage, buttonMessage, CONTROLLER_PRESETS,
  slidersConfig, sliderMessage, slidersAllMessage, cleanSlider, SLIDER_PRESETS, tiltToVector, tiltConfig, tiltMessage, slidersHint,
} from '../src/robotics/app/phone/controls.js';
import { parseAddress, resolveUrl, rewriteLocation, wrapHandler, parseRefresh, describeFailure, PAGE_CSP } from '../src/robotics/app/phone/address.js';
import { PhoneHub, hubFor, startMode, dropReason, goneText } from '../src/robotics/app/phone/hub.js';
import { createFrameBridge, httpFollow, GONE_TRIES, GONE_ERROR, EXPAND_EVENT, pageNeedsRoom } from '../src/robotics/app/phone/bridge.js';
import { rememberPhone, wifiSummary } from '../src/robotics/app/phone/wifi.js';
import { buildShim } from '../src/robotics/app/phone/shim.js';
import { appConfig, APP_IDS, stackOrder } from '../src/robotics/app/phone/config.js';
import { Feed, parseEventStream } from '../src/robotics/sim/net/util.js';

let failed = 0, passed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const tick = () => new Promise(r => setTimeout(r, 0));

// ---------------------------------------------------------------------------------------------------------------
test('bytes, hex, uint8 and escapes', () => {
  assert.deepEqual([...toBytes('Hé')], [0x48, 0xc3, 0xa9]);
  assert.equal(bytesToText(toBytes('Hé\n')), 'Hé\n');
  assert.equal(toHex(toBytes('Hi\n')), '48 69 0A');
  assert.deepEqual([...parseHex('48 69 0a').bytes], [0x48, 0x69, 0x0a]);
  assert.deepEqual([...parseHex('0x48,0x69').bytes], [0x48, 0x69]);
  assert.deepEqual([...parseHex('4869').bytes], [0x48, 0x69]);
  assert.equal(parseHex('486').ok, false);
  assert.match(parseHex('4G').error, /not a hex digit/);
  assert.deepEqual([...parseUint8List('72, 101 255').bytes], [72, 101, 255]);
  assert.match(parseUint8List('300').error, /0–255/);
  assert.match(parseUint8List('-1').error, /whole number/);
  assert.deepEqual([...encodeAs('text', 'F\\n').bytes], [0x46, 0x0a]);
  assert.equal(decodeAs('hex', [1, 255]), '01 FF');
  assert.equal(decodeAs('uint8', [1, 255]), '1, 255');
  assert.equal(decodeAs('text', toBytes('ok\r\n')), 'ok\\r\\n');
  for (const s of ['F\n', 'X:1,Y:-2\r\n', 'a\\b', '\x01\x7f', 'tab\there']) assert.equal(unescapeMsg(escapeMsg(s)), s);
  assert.equal(escapeMsg('B90\n'), 'B90\\n');
  assert.equal(unescapeMsg('\\x41\\q'), 'A\\q');
  assert.equal(lineEnding('crlf'), '\r\n');
  assert.equal(lineEnding('none'), '');
  assert.equal(fmtClock(0), '00:00');
  assert.equal(fmtClock((13 * 3600 + 5 * 60 + 9) * 1000 + 250, true), '13:05:09.250');
  assert.equal(fmtClock(86400000 + 60000), '00:01');
  assert.equal(toBase64(toBytes('Man')), 'TWFu');
  assert.equal(toBase64(toBytes('Ma')), 'TWE=');
  assert.equal(toBase64(toBytes('M')), 'TQ==');
});

test('terminal log gathers received bytes into lines', () => {
  const log = new TermLog(5);
  log.push('rx', 'Hel', 1);
  log.push('rx', 'lo\r\nWor', 1.1);
  assert.equal(log.entries.length, 2);
  assert.equal(entryText(log.entries[0]), 'Hello');
  assert.equal(log.entries[0].open, false);
  assert.equal(log.entries[1].open, true);
  log.push('tx', 'F', 2);                                      // sending closes the open line
  log.push('rx', 'ld\n', 3);
  assert.deepEqual(log.entries.map(entryText), ['Hello', 'Wor', 'F', 'ld']);
  assert.equal(log.entries[0].t, 1);
  log.push('sys', 'Connected', 4);
  log.push('rx', 'a\nb\nc\n', 5);
  assert.equal(log.entries.length, 5);
  assert.equal(log.trimmed, 3);
  assert.deepEqual(log.entries.map(entryText), ['ld', 'Connected', 'a', 'b', 'c']);
});

// ---------------------------------------------------------------------------------------------------------------
test('controller: directions, presets and joystick lines', () => {
  assert.equal(dirFromVector(0, 1), 'F');
  assert.equal(dirFromVector(0, -1), 'B');
  assert.equal(dirFromVector(-1, 0), 'L');
  assert.equal(dirFromVector(1, 0), 'R');
  assert.equal(dirFromVector(0.7, 0.7), 'FR');
  assert.equal(dirFromVector(-0.7, 0.7), 'FL');
  assert.equal(dirFromVector(-0.7, -0.7), 'BL');
  assert.equal(dirFromVector(0.7, -0.7), 'BR');
  assert.equal(dirFromVector(0.1, 0.1), null);
  assert.equal(dirFromKeys({ up: true, left: true }), 'FL');
  assert.equal(dirFromKeys({ up: true, down: true }), null);

  const rc = controllerConfig({ preset: 'rc' });
  const sent = ['F', 'B', 'L', 'R', 'FL', 'FR', 'BL', 'BR'].map(d => dirMessage(rc, d));
  assert.deepEqual(sent, ['F', 'B', 'L', 'R', 'G', 'I', 'H', 'J']);
  assert.equal(dirMessage(rc, null), 'S');                     // release → stop
  const lights = rc.buttons[0];
  assert.equal(buttonMessage(lights, 'down', false), 'W');
  assert.equal(buttonMessage(lights, 'down', true), 'w');
  assert.equal(buttonMessage(lights, 'up', true), '');
  const horn = rc.buttons[2];
  assert.equal(buttonMessage(horn, 'down'), 'V');
  assert.equal(buttonMessage(horn, 'up'), 'v');

  assert.equal(joyMessage('X:{x},Y:{y}\n', 0.5, -1), 'X:50,Y:-100\n');
  assert.equal(joyMessage('X:{x},Y:{y}\n', -0.001, 0), 'X:0,Y:0\n');       // never "-0"
  assert.equal(joyMessage('{x} {y}', 2, -3, 255), '255 -255');
  assert.equal(joyMessage('L{l}R{r}', 0, 1), 'L100R100');
  assert.equal(joyMessage('L{l}R{r}', 1, 0), 'L100R-100');                  // spin right
  const t = mixTank(1, 1);
  assert.ok(Math.abs(t.l - 1) < 1e-9 && Math.abs(t.r) < 1e-9);

  const joy = controllerConfig({ preset: 'joystick' });
  assert.equal(joy.pad, 'joystick');
  assert.equal(joy.joy.hz, 20);
  assert.equal(joy.joy.template, 'X:{x},Y:{y}\n');

  // presets ignore saved edits; custom keeps them (cleaned)
  assert.equal(controllerConfig({ preset: 'rc', stop: 'Q' }).stop, 'S');
  const custom = controllerConfig({ ...toCustom(rc), stop: 'Q', repeatMs: 250, dirs: { F: 'go\n' }, buttons: [{ label: 'Very long label', press: 'A' }] });
  assert.equal(custom.preset, 'custom');
  assert.equal(custom.stop, 'Q');
  assert.equal(custom.repeatMs, 250);
  assert.equal(custom.dirs.F, 'go\n');
  assert.equal(custom.dirs.BR, 'J');
  assert.equal(custom.buttons[0].label, 'Very lon');
  assert.equal(custom.buttons.length, 6);
  assert.equal(controllerConfig({ preset: 'custom', repeatMs: 7, joy: { hz: 1000 } }).repeatMs, 0);
  assert.equal(controllerConfig(null).preset, 'rc');
  assert.equal(CONTROLLER_PRESETS.rc.stop, 'S');
});

test('sliders: label and JSON formats, presets, cleaning', () => {
  const cfg = slidersConfig({ preset: 'arm_4dof' });
  assert.deepEqual(cfg.sliders.map(s => s.key), ['B', 'S', 'E', 'G']);
  assert.equal(sliderMessage(cfg, cfg.sliders[0], 90), 'B90\n');
  assert.equal(sliderMessage({ ...cfg, newline: false }, cfg.sliders[1], 45.4), 'S45');
  const json = { ...cfg, format: 'json' };
  assert.equal(sliderMessage(json, cfg.sliders[0], 90), '{"b":90}\n');
  assert.deepEqual(JSON.parse(slidersAllMessage(json)), { b: 90, s: 90, e: 90, g: 60 });
  assert.equal(slidersAllMessage(cfg), 'B90\nS90\nE90\nG60\n');
  assert.equal(slidersConfig({ preset: 'arm_6dof' }).sliders.length, 6);
  assert.deepEqual(slidersConfig({ preset: 'arm_6dof' }).sliders.map(s => s.key).join(''), 'BSEWRG');
  assert.equal(SLIDER_PRESETS.pan_tilt.sliders.length, 2);
  assert.deepEqual(cleanSlider({ name: '', key: 'b a!', min: 200, max: 10, value: 500 }, 1), { name: 'Slider 2', key: 'ba', min: 10, max: 200, value: 200 });
  assert.equal(cleanSlider({ min: 5, max: 5 }).max, 6);
  const many = slidersConfig({ preset: 'custom', sliders: Array.from({ length: 9 }, (_, i) => ({ name: 'S' + i, key: 'K' + i })) });
  assert.equal(many.sliders.length, 6);
  assert.equal(many.preset, 'custom');
});

test('tilt: angles to messages', () => {
  assert.deepEqual(tiltToVector(45, 0), { x: 0, y: 1 });
  assert.deepEqual(tiltToVector(-90, 22.5), { x: 0.5, y: -1 });
  const rc = tiltConfig({ mode: 'rc' });
  assert.equal(tiltMessage(rc, 30, 0), 'F');
  assert.equal(tiltMessage(rc, 30, 30), 'I');
  assert.equal(tiltMessage(rc, 2, -3), 'S');
  assert.equal(tiltMessage(tiltConfig({ mode: 'joystick' }), 22.5, -45), 'X:-100,Y:50\n');
  assert.equal(tiltMessage(tiltConfig({ mode: 'custom', template: 'P{y}R{x};', range: 255, maxDeg: 30 }), 15, 0), 'P128R0;');
  assert.equal(tiltConfig({ maxDeg: 7 }).maxDeg, 45);
});

// ---------------------------------------------------------------------------------------------------------------
test('address bar parsing', () => {
  assert.deepEqual(parseAddress('192.168.4.1'), { ok: true, url: 'http://192.168.4.1/', host: '192.168.4.1' });
  assert.equal(parseAddress('robot.local/status?x=1').url, 'http://robot.local/status?x=1');
  assert.equal(parseAddress('http://192.168.1.50:8080/a').url, 'http://192.168.1.50:8080/a');
  assert.equal(parseAddress('ROBOT.local').host, 'robot.local');
  assert.equal(parseAddress('').kind, 'empty');
  assert.equal(parseAddress('https://192.168.4.1').kind, 'https');
  assert.equal(parseAddress('google.com').kind, 'nointernet');
  assert.match(parseAddress('robot').error, /robot\.local/);
  assert.equal(parseAddress('how to wire a servo').kind, 'search');
  assert.equal(parseAddress('ftp://192.168.4.1').kind, 'scheme');
  assert.equal(parseAddress('localhost').kind, 'localhost');
});

test('URL resolution inside served pages', () => {
  const base = 'http://192.168.4.1/index.html';
  assert.equal(resolveUrl('/on', base), 'http://192.168.4.1/on');
  assert.equal(resolveUrl('data?x=1', base), 'http://192.168.4.1/data?x=1');
  assert.equal(resolveUrl('http://192.168.1.7/x', base), 'http://192.168.1.7/x');
  assert.equal(resolveUrl('//robot.local/a', base), 'http://robot.local/a');
  // the empty hosts a page gets from `ws://${location.hostname}/ws` inside a srcdoc frame
  assert.equal(resolveUrl('ws:///ws', base), 'ws://192.168.4.1/ws');
  assert.equal(resolveUrl('ws://:81/', base), 'ws://192.168.4.1:81/');
  assert.equal(resolveUrl('http://:8080/x', base), 'http://192.168.4.1:8080/x');
  assert.equal(resolveUrl('/ws', base, 'ws'), 'ws://192.168.4.1/ws');
  assert.equal(resolveUrl('ws://192.168.4.1:81', base, 'ws'), 'ws://192.168.4.1:81/');
  assert.equal(resolveUrl('http://[bad', base), null);
  assert.equal(resolveUrl('/x', 'not a url'), null);
});

test('location rewrite in page scripts', () => {
  const r = rewriteLocation;
  assert.equal(r("location.href = '/on';"), "__phLoc.href = '/on';");
  assert.equal(r('var gw = `ws://${window.location.hostname}/ws`;'), 'var gw = `ws://${__phLoc.hostname}/ws`;');
  assert.equal(r('document.location.reload()'), '__phLoc.reload()');
  assert.equal(r('window.location = "/x"'), '__phLoc = "/x"');
  assert.equal(r('if(x){location.assign("/a")}'), 'if(x){__phLoc.assign("/a")}');
  // left alone: strings, comments, property accesses, object keys, regexes, other identifiers
  assert.equal(r('el.innerHTML = "Robot location: kitchen";'), 'el.innerHTML = "Robot location: kitchen";');
  assert.equal(r("s = 'the location';"), "s = 'the location';");
  assert.equal(r('// go to location.href\nx=1'), '// go to location.href\nx=1');
  assert.equal(r('/* location */ y=2'), '/* location */ y=2');
  assert.equal(r('obj.location = 3'), 'obj.location = 3');
  assert.equal(r('var o = { location: 1 }'), 'var o = { location: 1 }');
  assert.equal(r('var locations = 1, mylocation = 2'), 'var locations = 1, mylocation = 2');
  assert.equal(r('a = /location/.test(s)'), 'a = /location/.test(s)');
  assert.equal(r('t = `at ${pos} not location`'), 't = `at ${pos} not location`');
  assert.equal(r('t = `${a ? `${location.host}` : "b"}`'), 't = `${a ? `${__phLoc.host}` : "b"}`');
  assert.equal(r('x = c ? location : y'), 'x = c ? __phLoc : y');
  assert.equal(r('f({a: 1}); location.reload()'), 'f({a: 1}); __phLoc.reload()');
  const h = wrapHandler("location.href='/F'; return false");
  assert.ok(h.includes("__phLoc.href='/F'"));
  assert.ok(h.includes('event.__phPrevented=true'));
  // the handler wrapper must be valid JS
  assert.doesNotThrow(() => new Function('event', h));
});

test('meta refresh, CSP and error pages', () => {
  assert.deepEqual(parseRefresh('5'), { seconds: 5, url: null });
  assert.deepEqual(parseRefresh('2; url=/data'), { seconds: 2, url: '/data' });
  assert.deepEqual(parseRefresh("0;URL='/x'"), { seconds: 0, url: '/x' });
  assert.equal(parseRefresh('soon'), null);
  assert.match(PAGE_CSP, /default-src 'none'/);
  assert.doesNotMatch(PAGE_CSP, /connect-src|allow-same-origin/);
  const url = 'http://192.168.4.1/';
  assert.equal(describeFailure({ error: 'x' }, { url, wifi: { connected: false } }).kind, 'nowifi');
  assert.equal(describeFailure({ error: 'The board did not answer within 5 s: your sketch never called server.handleClient().' }, { url }).kind, 'timeout');
  assert.equal(describeFailure({ error: 'Connection refused: no server on port 80.' }, { url }).kind, 'refused');
  assert.equal(describeFailure({ error: 'No device has the address 192.168.4.9.' }, { url }).kind, 'unreachable');
  assert.equal(describeFailure({}, { url }).kind, 'unreachable');
  const t = describeFailure({ error: 'did not answer' }, { url });
  assert.ok(t.tips.some(s => /handleClient/.test(s)));
});

// ---------------------------------------------------------------------------------------------------------------
// a tiny stand-in for sim.net (only what the tests below use)
function fakeLink(kind, name) {
  const data = new Set(), close = new Set();
  const link = {
    kind, name, sent: [], closed: false,
    send(x) { link.sent.push(typeof x === 'string' ? x : bytesToText(x)); },
    onData(fn) { data.add(fn); return () => data.delete(fn); },
    onClose(fn) { close.add(fn); return () => close.delete(fn); },
    close() { link.closed = true; },
    feed(s) { for (const fn of data) fn(toBytes(s)); },
    drop() { for (const fn of close) fn(); },
  };
  return link;
}
function fakeNet() {
  const links = [];
  return {
    links,
    phone: {
      bt: {
        async connect(id) {
          if (id === 'bad') throw new Error('HC-05 is not paired. Pair it in Settings first.');
          const l = fakeLink(id === 'hm' ? 'ble-uart' : 'spp', id === 'hm' ? 'HMSoft' : 'HC-05'); links.push(l); return l;
        },
      },
      tcp: async (host, port) => { const l = fakeLink('tcp', `${host}:${port}`); links.push(l); return l; },
      async ws(url) {
        const l = fakeLink('ws', url); links.push(l);
        return { send: x => l.send(x), onMessage: fn => l.onData(b => fn(bytesToText(b))), onClose: fn => l.onClose(fn), close: () => l.close(), link: l };
      },
      udp: {
        sent: [], listeners: {},
        send(host, port, data) { this.sent.push([host, port, bytesToText(data)]); },
        listen(port, fn) { this.listeners[port] = fn; return () => delete this.listeners[port]; },
      },
    },
  };
}

test('link hub: Bluetooth, TCP, WebSocket, UDP, GATT, drops and errors', async () => {
  const net = fakeNet();
  let now = 1.5;
  const hub = new PhoneHub(net, () => now);
  let changes = 0;
  hub.on(() => changes++);
  assert.equal(hub.send('F'), false);
  assert.equal(await hub.connectBt({ id: 'hc', name: 'HC-05' }), true);
  assert.equal(hub.label, 'Bluetooth · HC-05');
  assert.ok(changes >= 2);
  assert.equal(hub.send('F'), true);
  await tick();
  assert.deepEqual(net.links[0].sent, ['F']);
  now = 2;
  net.links[0].feed('Speed 50\r\n');
  const last = hub.log.entries[hub.log.entries.length - 1];
  assert.equal(entryText(last), 'Speed 50');
  assert.equal(last.dir, 'rx');
  assert.equal(last.t, 2);

  // a new link replaces the old one
  assert.equal(await hub.connectTcp('192.168.4.1', 23), true);
  assert.equal(net.links[0].closed, true);
  assert.equal(hub.link.kind, 'tcp');
  net.links[0].feed('late\n');                                  // old link: ignored
  assert.ok(!hub.log.entries.some(e => e.dir === 'rx' && entryText(e) === 'late'));

  // the robot drops the connection
  net.links[1].drop();
  assert.equal(hub.link, null);
  assert.match(entryText(hub.log.entries[hub.log.entries.length - 1]), /Disconnected/);

  // errors in plain words
  assert.equal(await hub.connectBt({ id: 'bad', name: 'HC-05' }), false);
  assert.match(hub.error, /not paired/);

  // WebSocket
  assert.equal(await hub.connectWs('ws://192.168.4.1:81/'), true);
  hub.send('X:0,Y:100\n');
  await tick();
  assert.deepEqual(net.links[2].sent, ['X:0,Y:100\n']);

  // UDP: sends to host:port, listens for replies
  assert.equal(await hub.useUdp('192.168.4.1', 4210, 4211), true);
  hub.send('ping');
  await tick();
  assert.deepEqual(net.phone.udp.sent[0], ['192.168.4.1', 4210, 'ping']);
  net.phone.udp.listeners[4211](toBytes('pong\n'));
  assert.equal(entryText(hub.log.entries[hub.log.entries.length - 1]), 'pong');
  hub.disconnect();
  assert.equal(net.phone.udp.listeners[4211], undefined);

  // GATT characteristic as a UART: writes split at MTU − 3
  const writes = [];
  let notifyFn = null, closeFn = null;
  const gatt = { mtu: 23, onClose: fn => { closeFn = fn; return () => {}; } };
  const write = { props: ['write', 'writeNoResponse'], write: async (b, withResp) => writes.push([b.length, withResp]) };
  const notify = { props: ['notify'], subscribe: fn => { notifyFn = fn; return () => { notifyFn = null; }; } };
  assert.equal(await hub.useGatt(gatt, { name: 'ESP32-Servo', write, notify }), true);
  hub.send('0123456789012345678901234567890123456789012\n');          // 44 bytes
  await tick(); await tick(); await tick();
  assert.deepEqual(writes, [[20, false], [20, false], [4, false]]);
  notifyFn(toBytes('angle=90\n'));
  assert.equal(entryText(hub.log.entries[hub.log.entries.length - 1]), 'angle=90');
  closeFn();
  assert.equal(hub.link, null);

  // a connection that finishes after the user pressed Disconnect is closed at once
  const p = hub.connectBt({ id: 'hc', name: 'HC-05' });
  hub.disconnect();
  assert.equal(await p, false);
  assert.equal(net.links[net.links.length - 1].closed, true);
  assert.equal(hub.link, null);

  assert.equal(hubFor(net), hubFor(net));
});

// ---------------------------------------------------------------------------------------------------------------
function fakePhoneHttp(routes) {
  const calls = [];
  return {
    calls,
    async http(req) { calls.push(req); const r = routes[req.method + ' ' + req.url] || routes[req.url]; return typeof r === 'function' ? r(req) : r || { error: 'No device has the address ' + new URL(req.url).host + '.' }; },
  };
}

test('httpFollow follows redirects like a browser', async () => {
  const phone = fakePhoneHttp({
    'POST http://192.168.4.1/set': { status: 303, headers: { Location: '/' }, body: '' },
    'GET http://192.168.4.1/': { status: 200, headers: {}, body: '<p>ok</p>', type: 'text/html' },
    'http://192.168.4.1/loop': { status: 302, headers: { location: '/loop' }, body: '' },
  });
  const r = await httpFollow(phone, { method: 'POST', url: 'http://192.168.4.1/set', body: 'a=1' });
  assert.equal(r.status, 200);
  assert.equal(r.redirected, true);
  assert.equal(r.url, 'http://192.168.4.1/');
  assert.equal(phone.calls[1].method, 'GET');
  assert.equal(phone.calls[1].body, undefined);
  assert.match((await httpFollow(phone, { url: 'http://192.168.4.1/loop' })).error, /redirected too many times/);
  assert.match((await httpFollow(phone, { url: 'http://192.168.4.9/' })).error, /No device/);
});

test('page bridge routes the frame’s requests to sim.net.phone and checks them', async () => {
  const net = fakeNet();
  const phone = {
    ...fakePhoneHttp({
      'GET http://192.168.4.1/data': { status: 200, headers: {}, body: '{"d":42}', type: 'application/json' },
      'POST http://192.168.4.1/speed': req => ({ status: 200, headers: { 'Content-Type': 'text/plain' }, body: 'speed=' + req.body }),
    }),
    ws: net.phone.ws,
  };
  const posted = [], navs = [], logs = [];
  const bridge = createFrameBridge({ phone, url: 'http://192.168.4.1/', post: m => posted.push(m), navigate: n => navs.push(n), log: l => logs.push(l) });

  bridge.handle({ t: 'http', id: 1, method: 'GET', url: '/data' });
  bridge.handle({ t: 'http', id: 2, method: 'post', url: 'speed', headers: { 'Content-Type': 'text/plain', 'bad header': 'x' }, body: '80' });
  await tick(); await tick();
  const r1 = posted.find(m => m.id === 1), r2 = posted.find(m => m.id === 2);
  assert.deepEqual([r1.ok, r1.status, r1.body, r1.headers['Content-Type']], [true, 200, '{"d":42}', 'application/json']);
  assert.equal(r2.body, 'speed=80');
  assert.equal(phone.calls[1].method, 'POST');
  assert.deepEqual(phone.calls[1].headers, { 'Content-Type': 'text/plain' });

  // unknown hosts, bad methods, wrong schemes and huge bodies are refused with a reply (never thrown)
  bridge.handle({ t: 'http', id: 3, url: 'http://192.168.4.77/' });
  bridge.handle({ t: 'http', id: 4, method: 'TRACE', url: '/' });
  bridge.handle({ t: 'http', id: 5, url: 'file:///etc/passwd' });
  bridge.handle({ t: 'http', id: 6, method: 'POST', url: '/', body: 'x'.repeat(2 << 20) });
  bridge.handle({ t: 'http', id: -1, url: '/' });
  bridge.handle({ t: 'nope' });
  bridge.handle(null);
  bridge.handle('http');
  await tick(); await tick();
  for (const id of [3, 4, 5, 6]) assert.equal(posted.find(m => m.id === id).ok, false, 'request ' + id);
  assert.match(posted.find(m => m.id === 3).error, /No device/);
  assert.equal(posted.some(m => m.id === -1), false);
  assert.ok(logs.some(l => l.level === 'warn' && /192\.168\.4\.77/.test(l.text)));

  // navigation: links and forms
  bridge.handle({ t: 'nav', url: '/forward' });
  bridge.handle({ t: 'nav', url: '/set', method: 'POST', body: 'speed=5' });
  bridge.handle({ t: 'reload' });
  assert.deepEqual(navs[0], { url: 'http://192.168.4.1/forward', method: 'GET', body: undefined, headers: {} });
  assert.equal(navs[1].method, 'POST');
  assert.equal(navs[1].body, 'speed=5');
  assert.equal(navs[1].headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.deepEqual(navs[2], { reload: true });

  // WebSocket: open (empty host from location.hostname), messages both ways, close
  bridge.handle({ t: 'ws-open', id: 10, url: 'ws:///ws' });
  await tick(); await tick();
  assert.ok(posted.some(m => m.t === 'ws-open' && m.id === 10));
  const sockLink = net.links[net.links.length - 1];
  assert.equal(sockLink.name, 'ws://192.168.4.1/ws');
  bridge.handle({ t: 'ws-send', id: 10, data: 'X:10,Y:20' });
  assert.deepEqual(sockLink.sent, ['X:10,Y:20']);
  sockLink.feed('dist=31');
  assert.ok(posted.some(m => m.t === 'ws-msg' && m.id === 10 && m.data === 'dist=31'));
  bridge.handle({ t: 'ws-open', id: 11, url: 'http://192.168.4.1/' });           // relative http → ws is fine…
  bridge.handle({ t: 'ws-open', id: 12, url: 'ftp://x' });                         // …other schemes are not
  await tick(); await tick();
  assert.ok(posted.some(m => m.t === 'ws-open' && m.id === 11));
  assert.ok(posted.some(m => m.t === 'ws-close' && m.id === 12 && m.error));

  // EventSource without phone.sse: a clear note, the page gets an error event
  bridge.handle({ t: 'sse-open', id: 20, url: '/events' });
  await tick();
  assert.ok(posted.some(m => m.t === 'sse-error' && m.id === 20));
  assert.ok(logs.some(l => /EventSource/.test(l.text)));

  // dispose closes every socket and silences late replies
  const before = posted.length;
  bridge.dispose();
  assert.equal(sockLink.closed, true);
  bridge.handle({ t: 'http', id: 30, url: '/data' });
  await tick(); await tick();
  assert.equal(posted.length, before);
});

// ---------------------------------------------------------------------------------------------------------------
// Run the injected shim in a VM with a stub window: page code's fetch / XHR / WebSocket / links / forms / location
// must turn into the bridge's messages, and the bridge's replies must come back as real responses.
function shimWorld(url) {
  const toParent = [];
  const listeners = {};
  const parent = { postMessage: m => toParent.push(structuredClone(m)) };
  class StubForm {}
  const document = { addEventListener() {}, getElementById: () => null, title: 'Car' };
  const win = {
    parent, document,
    addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
  };
  const ctx = vm.createContext({
    window: win, document, Event, URL, URLSearchParams, FormData, Blob, Response, Request, Headers, TextEncoder, TextDecoder,
    DOMException, DOMParser: class {}, HTMLFormElement: StubForm, console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    setTimeout, clearTimeout, Promise, JSON, Object, Array, String, Uint8Array, ArrayBuffer,
  });
  vm.runInContext(buildShim(url), ctx);
  const reply = m => (listeners.message || []).forEach(fn => fn({ source: parent, data: m }));
  const fire = (t, e) => (listeners[t] || []).forEach(fn => fn(e));
  return { win, toParent, reply, fire, ctx, StubForm };
}

test('page shim: fetch, XHR, WebSocket, location, links and forms become bridge messages', async () => {
  const w = shimWorld('http://192.168.4.1/');
  const { win, toParent, reply } = w;
  assert.equal(win.__phLoc.hostname, '192.168.4.1');
  assert.equal(String(win.__phLoc), 'http://192.168.4.1/');

  // fetch → http message → Response
  const pf = win.fetch('/data', { method: 'POST', body: new URLSearchParams({ a: '1' }) });
  await tick();
  const m = toParent.pop();
  assert.deepEqual([m.t, m.method, m.url, m.body], ['http', 'POST', 'http://192.168.4.1/data', 'a=1']);
  assert.match(m.headers['Content-Type'], /x-www-form-urlencoded/);
  reply({ t: 'http', id: m.id, ok: true, status: 200, headers: { 'Content-Type': 'application/json' }, body: '{"d":7}' });
  const res = await pf;
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { d: 7 });

  // network failure → TypeError like a real fetch
  const pe = win.fetch('/x');
  await tick();
  reply({ t: 'http', id: toParent.pop().id, ok: false, error: 'timeout' });
  await assert.rejects(pe, { name: 'TypeError' });            // (a TypeError of the page's realm)

  // XMLHttpRequest in the style of most ESP32 pages
  const x = new win.XMLHttpRequest();
  let seen = null, states = [];
  x.onreadystatechange = function () { states.push(this.readyState); if (this.readyState === 4 && this.status === 200) seen = this.responseText; };
  x.open('GET', '/temperature', true);
  x.send();
  await tick();
  const xm = toParent.pop();
  assert.equal(xm.url, 'http://192.168.4.1/temperature');
  reply({ t: 'http', id: xm.id, ok: true, status: 200, headers: { 'Content-Type': 'text/plain' }, body: new TextEncoder().encode('23.5') });
  await tick();
  assert.equal(seen, '23.5');
  assert.deepEqual(states, [1, 2, 3, 4]);
  assert.equal(x.getResponseHeader('content-type'), 'text/plain');

  // WebSocket built from location.hostname (empty inside the frame) and the rewritten __phLoc
  const ws = new win.WebSocket(`ws://${win.__phLoc.hostname}/ws`);
  const open = toParent.pop();
  assert.deepEqual([open.t, open.url], ['ws-open', 'ws://192.168.4.1/ws']);
  const got = [];
  ws.onopen = () => got.push('open');
  ws.addEventListener('message', e => got.push(e.data));
  ws.onclose = e => got.push('close ' + e.code);
  assert.throws(() => ws.send('early'), /CONNECTING/);
  reply({ t: 'ws-open', id: open.id });
  ws.send('X:1,Y:2');
  assert.deepEqual(toParent.pop(), { t: 'ws-send', id: open.id, data: 'X:1,Y:2' });
  reply({ t: 'ws-msg', id: open.id, data: 'dist=12' });
  reply({ t: 'ws-close', id: open.id, code: 1000 });
  assert.deepEqual(got, ['open', 'dist=12', 'close 1000']);
  assert.equal(ws.readyState, 3);
  const empty = new win.WebSocket('ws://:81/');
  assert.equal(toParent.pop().url, 'ws://192.168.4.1:81/');
  empty.close();
  assert.equal(toParent.pop().t, 'ws-close');

  // location assignments navigate through the phone
  win.__phLoc.href = '/forward';
  assert.deepEqual(toParent.pop(), { t: 'nav', url: 'http://192.168.4.1/forward' });
  win.__phLoc.reload();
  assert.deepEqual(toParent.pop(), { t: 'reload' });

  // link clicks: the frame never follows them itself; the phone does unless the page cancelled the click
  const anchor = href => ({ getAttribute: () => href, hasAttribute: () => false });
  const click = (href, pageCancels) => {
    const a = anchor(href);
    const e = new Event('click', { cancelable: true });
    Object.defineProperty(e, 'target', { value: { closest: () => a } });
    w.fire('click', e);
    if (pageCancels) e.preventDefault();            // a page handler running after the shim's capture listener
    return e;
  };
  const clicks = [click('/left'), click('/right', true), click('javascript:go()')];
  assert.deepEqual(clicks.map(e => e.defaultPrevented), [true, true, false]);
  await new Promise(r => setTimeout(r, 5));
  const navs = toParent.filter(m => m.t === 'nav');
  assert.deepEqual(navs.map(n => n.url), ['http://192.168.4.1/left']);

  // forms: GET builds the query string, POST sends the fields as the body
  const form = method => {
    const f = Object.create(w.StubForm.prototype);
    f.getAttribute = n => ({ method, action: '/set' })[n] ?? null;
    return f;
  };
  w.ctx.FormData = class { forEach(fn) { fn('5', 'speed'); fn('F', 'dir'); } };
  for (const method of ['get', 'post']) {
    const e = new Event('submit', { cancelable: true });
    Object.defineProperty(e, 'target', { value: form(method) });
    w.fire('submit', e);
    assert.equal(e.defaultPrevented, true);
  }
  await new Promise(r => setTimeout(r, 5));
  const formNavs = toParent.filter(m => m.t === 'nav').slice(1);
  assert.deepEqual(formNavs, [
    { t: 'nav', url: 'http://192.168.4.1/set?speed=5&dir=F' },
    { t: 'nav', url: 'http://192.168.4.1/set', method: 'POST', body: 'speed=5&dir=F' },
  ]);

  // alert() shows in the phone instead of a blocked browser dialog
  win.alert('Saved');
  assert.deepEqual(toParent.pop(), { t: 'alert', text: 'Saved' });
  assert.equal(win.localStorage.getItem('k'), null);
  win.localStorage.setItem('k', 1);
  assert.equal(win.localStorage.getItem('k'), '1');
});

test('connect sheet: opens on the last link type, or on one that has a robot to connect to', () => {
  const modes = ['bt', 'ble', 'tcp', 'ws'];
  const hc05 = { kind: 'classic', name: 'RC-Car' }, arm = { kind: 'ble', name: 'RoboArm', uart: true }, tag = { kind: 'ble', name: 'Tag' };
  assert.equal(startMode(modes, 'bt', [hc05, arm]), 'bt', 'the last type still has a device: keep it');
  assert.equal(startMode(modes, 'bt', [arm]), 'ble', 'a BLE robot after a Classic one');
  assert.equal(startMode(modes, 'ble', [hc05]), 'bt');
  assert.equal(startMode(modes, 'ble', [hc05, tag]), 'bt', 'a BLE device without a serial service is nothing to connect to');
  assert.equal(startMode(modes, 'tcp', [hc05], false), 'bt', 'off Wi-Fi with a module in range');
  assert.equal(startMode(modes, 'tcp', [hc05], true), 'tcp', 'on Wi-Fi: keep TCP');
  assert.equal(startMode(modes, 'bt', [], false), 'bt', 'nothing anywhere: the last type, with its own help text');
  assert.equal(startMode(['bt', 'ble'], 'udp', [arm]), 'ble', 'a type the app does not offer');
  assert.equal(startMode(modes, 'bt', [{ ...hc05, inRange: false }, arm]), 'ble', 'a paired module that is off');
});

test('link hub: what the robot sends while a link opens is logged after "Connected", not lost', async () => {
  // a sim link holds what arrives before its first listener (sim/net Feed): the hub must listen only once it is the link
  const greet = kind => {
    const feed = new Feed();
    feed.push(toBytes(`Hello over ${kind}\r\n`));
    return feed;
  };
  const net = {
    phone: {
      bt: { async connect() { const f = greet('SPP'); return { kind: 'spp', name: 'Robot', send() {}, onData: fn => f.on(fn), onClose: () => () => {}, close() {} }; } },
      async ws() { const f = greet('WebSocket'); return { send() {}, onMessage: fn => f.on(fn), onClose: () => () => {}, close() {} }; },
    },
  };
  const hub = new PhoneHub(net, () => 0);
  assert.equal(await hub.connectBt({ id: 'r', name: 'Robot' }), true);
  await tick();
  const texts = () => hub.log.entries.map(e => `${e.dir}:${entryText(e)}`);
  assert.deepEqual(texts().slice(-2), ['sys:Connected: Bluetooth · Robot', 'rx:Hello over SPP']);
  assert.equal(await hub.connectWs('ws://robot.local:81/'), true);
  await tick();
  assert.deepEqual(texts().slice(-2), ['sys:Connected: WebSocket · robot.local:81/', 'rx:Hello over WebSocket']);
});

test('link hub: a link the robot drops says why, and Reconnect opens the same link again', async () => {
  let up = true, opened = 0;
  const closers = [];
  const net = {
    phone: {
      bt: {
        async connect() {
          if (!up) throw new Error('C3-Servo is not in range.');
          opened++;
          const cl = new Set();
          closers.push(why => cl.forEach(f => f(why)));
          return { kind: 'ble-uart', name: 'C3-Servo', send() {}, onData: () => () => {}, onClose: f => { cl.add(f); return () => cl.delete(f); }, close() {} };
        },
      },
    },
  };
  const hub = new PhoneHub(net, () => 0);
  assert.equal(hub.reconnectTo, null, 'nothing to reconnect to before the first link');
  assert.equal(await hub.connectBt({ id: 'c3', name: 'C3-Servo' }), true);
  closers.at(-1)('reset');                       // the board restarted (Reset, upload, brownout)
  assert.equal(hub.link, null);
  assert.match(hub.error, /C3-Servo restarted \(Reset, a new upload or a power dip\)\. Tap Reconnect/);
  assert.match(hub.log.entries.at(-1).text ?? entryText(hub.log.entries.at(-1)), /^Disconnected\. C3-Servo restarted/);
  assert.equal(hub.reconnectTo, 'C3-Servo');
  up = false;                                    // still booting: the retry fails, Reconnect stays offered
  assert.equal(await hub.reconnect(), false);
  assert.match(hub.error, /not in range/);
  assert.equal(hub.reconnectTo, 'C3-Servo');
  up = true;
  assert.equal(await hub.reconnect(), true);
  assert.equal(opened, 2);
  assert.equal(hub.label, 'BLE UART · C3-Servo');
  assert.equal(hub.reconnectTo, null, 'connected: nothing to reconnect');
  hub.disconnect();                              // the user's own Disconnect: no Reconnect offer
  assert.equal(hub.reconnectTo, null);
  assert.equal(dropReason('RC-Car', 'the board disconnected'), 'RC-Car closed the connection.');
  assert.match(dropReason('RC-Car', 'load'), /simulation started again/);
  assert.match(dropReason('RC-Car', 'removed'), /removed from the bench/);
});

test('link hub: a TCP drop names the board (not its address); no Reconnect once that board left the bench', async () => {
  const devices = new Map([['esp', { id: 'esp', type: 'esp32', label: 'Rover' }]]);
  const closers = [];
  const net = {
    device: id => devices.get(id) || null,
    phone: {
      async tcp(host, port) {
        const cl = new Set();
        closers.push(why => cl.forEach(f => f(why)));
        return { name: `${host}:${port}`, dev: 'esp', label: devices.get('esp')?.label || '', send() {}, onData: () => () => {}, onClose: f => { cl.add(f); return () => cl.delete(f); }, close() {} };
      },
    },
  };
  const hub = new PhoneHub(net, () => 0);
  assert.equal(await hub.connectTcp('192.168.1.150', 23), true);
  assert.equal(hub.link.board, 'Rover');
  closers.at(-1)('the board disconnected');
  assert.equal(hub.error, 'Rover closed the connection.', 'the board’s name, not 192.168.1.150:23');
  assert.equal(hub.gone, false);
  assert.equal(hub.reconnectTo, '192.168.1.150:23');
  assert.equal(hub.problem, hub.error);
  devices.delete('esp');                         // removed from the bench (or another design opened)
  assert.equal(hub.gone, true);
  assert.equal(hub.reconnectTo, null, 'no Reconnect button for a board that is not there');
  assert.equal(hub.problem, goneText('Rover'));
  assert.match(hub.problem, /^Rover isn’t on the bench any more\. Tap Connect to pick another device\.$/);
  devices.set('esp', { id: 'esp', type: 'arduino-uno', label: 'Rover' });
  assert.equal(hub.gone, true, 'the same id on another kind of board is not the same board');
  devices.set('esp', { id: 'esp', type: 'esp32', label: 'Rover' });
  assert.equal(hub.gone, false);
  assert.equal(hub.reconnectTo, '192.168.1.150:23');
  // a fake net with no device lookup never calls a board gone
  const plain = new PhoneHub({ phone: net.phone }, () => 0);
  assert.equal(await plain.connectTcp('10.0.0.2', 80), true);
  closers.at(-1)('reset');
  assert.equal(plain.gone, false);
  assert.match(plain.error, /^Rover restarted/);
});

test('page bridge: a page whose board is gone stops after a few failed requests; a board that is only restarting does not count', async () => {
  let gone = false, goneCalls = 0, wsCalls = 0;
  const sent = [];
  const phone = { ws: async () => { wsCalls++; throw new Error('No device has the address 192.168.4.1 on this network.'); }, http: async () => { throw new Error('timed out'); } };
  const bridge = createFrameBridge({ phone, url: 'http://192.168.4.1/', post: m => sent.push(m), navigate() {}, gone: () => gone, onGone: () => goneCalls++ });
  for (let i = 1; i <= GONE_TRIES + 2; i++) bridge.handle({ t: 'ws-open', id: i, url: 'ws://192.168.4.1:81/' });
  await tick(); await tick();
  assert.equal(goneCalls, 0, 'failures while the board is still on the bench (restarting) never stop the page');
  assert.equal(bridge.stopped, false);
  gone = true;
  for (let i = 10; i < 10 + GONE_TRIES; i++) { bridge.handle({ t: 'ws-open', id: i, url: 'ws://192.168.4.1:81/' }); await tick(); await tick(); }
  assert.equal(goneCalls, 1);
  assert.equal(bridge.stopped, true);
  assert.equal(wsCalls, GONE_TRIES + 2 + GONE_TRIES, 'every try before the stop reached the radio');
  const before = wsCalls;
  sent.length = 0;
  bridge.handle({ t: 'ws-open', id: 99, url: 'ws://192.168.4.1:81/' });
  bridge.handle({ t: 'http', id: 100, method: 'GET', url: 'http://192.168.4.1/status' });
  await tick();
  assert.equal(wsCalls, before, 'no more attempts on the radio once stopped');
  assert.ok(sent.length >= 2 && sent.every(m => JSON.stringify(m).includes(GONE_ERROR)), JSON.stringify(sent));
  assert.equal(goneCalls, 1, 'onGone once');
  bridge.dispose();
});

test('open apps keep the home screen order in the page, so coming back to the Browser does not reload its page', () => {
  assert.deepEqual(stackOrder(['browser', 'settings']), ['settings', 'browser']);
  assert.deepEqual(stackOrder(['settings', 'browser', 'controller']), stackOrder(['settings', 'controller', 'browser']));
  assert.deepEqual(stackOrder([]), []);
});

test('event streams: parsing, and EventSource through the bridge with reconnects that send the last id', async () => {
  const evs = parseEventStream('retry: 50\r\nid: 7\r\nevent: temp\r\ndata: 21.5\r\n\r\n: comment\ndata: a\ndata: b\n\n');
  assert.deepEqual([...evs], [{ event: 'temp', data: '21.5', id: '7' }, { event: 'message', data: 'a\nb', id: '7' }]);
  assert.equal(evs.retry, 50);

  // a fake phone.sse: the test decides when streams open, send and drop
  const streams = [];
  let refuse = null;
  const phone = {
    sse(url, { lastEventId }) {
      if (refuse) return Promise.reject(refuse);
      const ev = new Set(), cl = new Set();
      const st = { url, lastEventId, closed: false, emit: e => ev.forEach(f => f(e)), drop: () => cl.forEach(f => f('reset')) };
      streams.push(st);
      return Promise.resolve({ onEvent: f => { ev.add(f); return () => ev.delete(f); }, onClose: f => { cl.add(f); return () => cl.delete(f); }, close: () => { st.closed = true; } });
    },
  };
  const w = shimWorld('http://192.168.1.101/');
  const logs = [];
  let sent = 0;
  const bridge = createFrameBridge({ phone, url: 'http://192.168.1.101/', post: m => w.reply(m), navigate() {}, log: l => logs.push(l) });
  const pump = async () => { for (let i = 0; i < 4; i++) { while (sent < w.toParent.length) bridge.handle(w.toParent[sent++]); await tick(); } };

  const es = new w.win.EventSource('/events');
  const seen = [];
  es.onopen = () => seen.push('open');
  es.onmessage = e => seen.push(`message ${e.data} ${e.lastEventId}`);
  es.addEventListener('temperature', e => seen.push(`temperature ${e.data}`));
  es.onerror = () => seen.push(`error ${es.readyState}`);
  await pump();
  assert.equal(streams[0].url, 'http://192.168.1.101/events');
  streams[0].emit({ event: 'message', data: 'hello!', id: '4496', retry: 20 });
  streams[0].emit({ event: 'temperature', data: '21.50', id: '4502', retry: null });
  assert.deepEqual(seen, ['open', 'message hello! 4496', 'temperature 21.50']);

  // the board resets: the page sees an error, waits `retry` ms and reconnects with the last id it got
  streams[0].drop();
  assert.equal(es.readyState, 0);
  assert.equal(seen.at(-1), 'error 0');
  await new Promise(r => setTimeout(r, 40));
  await pump();
  assert.equal(streams.length, 2);
  assert.equal(streams[1].lastEventId, '4502');
  assert.equal(es.readyState, 1);

  // while the board is away the page keeps trying, and the note is written once
  streams[1].drop();
  refuse = Object.assign(new Error('The board is not running a program right now.'), { fatal: false });
  for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 40)); await pump(); }
  assert.equal(logs.filter(l => /not running/.test(l.text)).length, 1);
  assert.equal(es.readyState, 0);
  // an answer that is not an event stream is final
  refuse = Object.assign(new Error('The board\'s web server on port 80 has no event stream at /events.'), { fatal: true });
  await new Promise(r => setTimeout(r, 40));
  await pump();
  assert.equal(es.readyState, 2);
  const tries = w.toParent.filter(m => m.t === 'sse-open').length;
  await new Promise(r => setTimeout(r, 60));
  assert.equal(w.toParent.filter(m => m.t === 'sse-open').length, tries, 'no more reconnects after a fatal error');
  bridge.dispose();
});

test('phone app settings fall back to defaults', () => {
  assert.ok(APP_IDS.includes('controller') && APP_IDS.includes('browser') && APP_IDS.length === 7);
  assert.equal(appConfig(undefined, 'controller').preset, 'rc');
  assert.equal(appConfig({ sliders: { preset: 'arm_6dof' } }, 'sliders').sliders.length, 6);
  const term = appConfig({ terminal: { ending: 'crlf', macros: [{ label: 'Go', text: 'F' }] } }, 'terminal');
  assert.equal(term.ending, 'crlf');
  assert.equal(term.macros.length, 6);
  assert.equal(term.macros[0].text, 'F');
  assert.equal(appConfig({ browser: { url: 'http://robot.local/' } }, 'browser').url, 'http://robot.local/');
  assert.deepEqual(appConfig({ browser: { recent: ['http://a.local/', 'javascript:alert(1)', 5] } }, 'browser').recent, ['http://a.local/']);
  assert.equal(appConfig({ terminal: { ending: 'zzz' } }, 'terminal').ending, 'lf');
});

test('sliders: a hint says the values are what was last sent, louder right after a link opens', () => {
  const quiet = slidersHint({ linked: false });
  assert.equal(quiet.warn, false);
  assert.match(quiet.text, /what you last sent/);
  assert.match(quiet.text, /Send all/);
  assert.deepEqual(slidersHint({ linked: true, fresh: false }), quiet, 'after something was sent');
  const fresh = slidersHint({ linked: true, fresh: true });
  assert.equal(fresh.warn, true);
  assert.match(fresh.text, /Just connected/);
  assert.match(fresh.text, /Send all/);
  // Send all: every slider in one message the arm sketches read line by line, within one BLE write (20 bytes)
  const all = slidersAllMessage(slidersConfig({ preset: 'arm_4dof', sliders: [{ key: 'B', value: 180 }, { key: 'S', value: 180 }, { key: 'E', value: 180 }, { key: 'G', min: 30, max: 120, value: 120 }] }));
  assert.equal(all, 'B180\nS180\nE180\nG120\n');
  assert.ok(all.length <= 20);
});

test('phone memory: saved settings keep known networks and paired devices, and leave out anything malformed', () => {
  const s = appConfig({ settings: {
    known: { LabNet: 'robotics123', '': 'x', Bad: 5, ['N'.repeat(40)]: 'long name' }, lastWifi: 'LabNet',
    paired: { '98:D3:31:00:00:01': { name: 'RC-Car', pin: '1234', dev: 'bt', label: 'HC-05' }, 'not-an-address': { name: 'x' }, '98:D3:31:00:00:02': { pin: '1' } },
  } }, 'settings');
  assert.deepEqual(s.known, { LabNet: 'robotics123' });
  assert.equal(s.lastWifi, 'LabNet');
  assert.deepEqual(s.paired, { '98:D3:31:00:00:01': { name: 'RC-Car', pin: '1234', dev: 'bt', label: 'HC-05' } });
  assert.equal(appConfig({ settings: { known: {}, lastWifi: 'Gone' } }, 'settings').lastWifi, null, 'the last network must be a known one');
  assert.deepEqual(appConfig(undefined, 'settings'), { known: {}, lastWifi: null, paired: {} });
  // rememberPhone saves the phone's memory only when it differs from the project's (no write loop)
  const mem = { known: { LabNet: 'robotics123' }, lastWifi: 'LabNet', paired: { '98:D3:31:00:00:01': { name: 'RC-Car', pin: '1234', dev: 'bt', label: 'HC-05' } } };
  const net = { phone: { memory: () => structuredClone(mem) } };
  let writes = 0;
  const robo = { project: { phone: { terminal: { mode: 'tcp' } } }, setPhoneConfig(patch) { writes++; this.project = { ...this.project, phone: { ...this.project.phone, ...patch } }; } };
  assert.equal(rememberPhone(net, robo), true);
  assert.equal(rememberPhone(net, robo), false);
  assert.equal(writes, 1);
  assert.deepEqual(appConfig(robo.project.phone, 'settings'), mem);
  assert.equal(robo.project.phone.terminal.mode, 'tcp', 'other apps\' settings stay');
  // the home screen while the phone joins by itself
  assert.deepEqual(wifiSummary({ connected: false, connecting: true, joining: 'LabNet' }).title, 'Joining LabNet…');
  assert.equal(wifiSummary({ connected: true, ssid: 'LabNet', ip: '192.168.1.120' }).sub, 'IP 192.168.1.120');
  assert.equal(wifiSummary({ connected: false, connecting: false }).title, 'Wi‑Fi not connected');
});

test('browser: a page taller than the phone screen reports its size, and asks for more room', () => {
  const w = shimWorld('http://webcar.local/');
  w.ctx.document.documentElement = { scrollHeight: 620 };
  w.win.innerHeight = 300;
  w.fire('load');
  assert.deepEqual(w.toParent.filter(m => m.t === 'size'), [{ t: 'size', h: 620, vh: 300 }]);
  w.fire('resize');
  assert.equal(w.toParent.filter(m => m.t === 'size').length, 1, 'only changes are sent');
  w.win.innerHeight = 700;
  w.fire('resize');
  assert.deepEqual(w.toParent.filter(m => m.t === 'size').at(-1), { t: 'size', h: 620, vh: 700 });
  // the bridge passes clean numbers on, and drops junk
  const sizes = [];
  const bridge = createFrameBridge({ phone: {}, url: 'http://webcar.local/', post() {}, navigate() {}, size: z => sizes.push(z) });
  bridge.handle({ t: 'size', h: 620.4, vh: 300 });
  bridge.handle({ t: 'size', h: 'tall', vh: 300 });
  bridge.handle({ t: 'size', h: 1e9, vh: 300 });
  assert.deepEqual(sizes, [{ h: 620, vh: 300 }]);
  assert.equal(pageNeedsRoom({ h: 620, vh: 300 }), true);
  assert.equal(pageNeedsRoom({ h: 304, vh: 300 }), false, 'a few px of rounding');
  assert.equal(pageNeedsRoom({ h: 300, vh: 0 }), false, 'a hidden page');
  assert.equal(EXPAND_EVENT, 'robotics-phone-expand');
});

// ---------------------------------------------------------------------------------------------------------------
for (const [name, fn] of queue) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
}
console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
