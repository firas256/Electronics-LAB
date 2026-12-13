// Robotics Lab — wireless tests (R-wireless). Run: node tests/robotics-wireless.test.mjs (from frontend/).
// The real compiler, libraries, device models and physics, with a headless phone that uses exactly the sim.net API the
// phone UI uses (WIRELESS.md "Phone ↔ radio API").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoboticsSim } from '../src/robotics/sim/index.js';
import { settle, runSim } from '../src/robotics/sim/net/index.js';
import { macFor } from '../src/robotics/sim/net/util.js';
import { BOARDS } from '../src/robotics/sim/boards.js';
import { compile } from '../src/robotics/lang/index.js';
import { LIBS } from '../src/robotics/libs/index.js';
import { WIRELESS_EXAMPLES } from '../src/robotics/app/examples/wireless.js';
import { WIRELESS_MISSIONS } from '../src/robotics/app/missions-wireless.js';
import { runChecks } from '../src/robotics/sim/checks.js';
import { isMovingKit, ridersOf } from '../src/robotics/app/scene/layout.js';
import { MODULE } from '../src/robotics/manifest.js';
import { PhoneHub } from '../src/robotics/app/phone/hub.js';
import { createFrameBridge, GONE_TRIES, GONE_ERROR } from '../src/robotics/app/phone/bridge.js';
import { rememberPhone } from '../src/robotics/app/phone/wifi.js';
import { appConfig } from '../src/robotics/app/phone/config.js';
import { slidersAllMessage, slidersConfig } from '../src/robotics/app/phone/controls.js';

// ---------------------------------------------------------------- helpers
const W = (a, b, i) => ({ id: 'w' + i, a: { dev: a.split('.')[0], pin: a.split('.')[1] }, b: { dev: b.split('.')[0], pin: b.split('.')[1] }, color: 'red' });
function proj(devices, wires = [], code = {}, world = 'bench') {
  return {
    version: 1, name: 'test', devices: devices.map(([id, type, props = {}]) => ({ id, type, label: id, props, pose: { x: 0, z: 0, rot: 0 }, mount: null })),
    wires: wires.map(([a, b], i) => W(a, b, i)), code, env: {}, world: { kind: world, objects: [], obstacles: [], track: null },
  };
}
function boot(project) {
  const sim = createRoboticsSim();
  sim.load(structuredClone(project));
  const c = sim.compile();
  for (const [id, r] of Object.entries(c)) assert.ok(r.ok, `${id} compiles: ${JSON.stringify(r.errors)}`);
  sim.start();
  return sim;
}
const one = (code, board = 'esp32') => boot(proj([['e', board]], [], { e: code }));
const serial = (sim, id = 'e') => sim.serial(id).text;
const run = (sim, s) => runSim(sim, s);
async function until(sim, cond, maxS = 10, what = 'condition') {
  for (let t = 0; t < maxS; t += 0.05) { if (cond()) return; await runSim(sim, 0.05); }
  assert.fail(`timed out waiting for ${what}`);
}
const bad = sim => sim.events.filter(e => e.level === 'error' || e.level === 'damage' || /damag|burn|destroy/i.test(e.msg));
const txt = b => (typeof b === 'string' ? b : Buffer.from(b).toString('latin1'));
const joinLab = async sim => { const r = await settle(sim, sim.net.phone.wifi.join('LabNet', 'robotics123')); assert.ok(r.ok, r.error); return r; };
const ipOf = (sim, id) => sim.net.boards.find(b => b.dev === id)?.wifi?.ip;
const btFind = (sim, name) => sim.net.phone.bt.scan().find(d => d.name === name);

// ---------------------------------------------------------------- Wi‑Fi
const JOIN_SKETCH = `#include <WiFi.h>
void tryJoin(const char* ssid, const char* pass) {
  int r = WiFi.begin(ssid, pass);
  unsigned long t0 = millis();
  int s = r == WL_CONNECT_FAILED ? r : WiFi.status();
  while (s != WL_CONNECTED && s != WL_CONNECT_FAILED && s != WL_NO_SSID_AVAIL && millis() - t0 < 10000) { delay(5); s = WiFi.status(); }
  Serial.print("R "); Serial.print(s); Serial.print(" "); Serial.println(millis() - t0);
  WiFi.disconnect();
  delay(200);
}
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  tryJoin("LabNet", "robotics123");
  tryJoin("LabNet", "wrongpass1");
  tryJoin("NoSuchNet", "whatever12");
  tryJoin("LabNet", "short");
  Serial.println("done");
}
void loop() {}
`;
test('Wi‑Fi: join takes 1.5–3 s; wrong password, unknown network and short password give the real wl_status_t codes', async () => {
  const sim = one(JOIN_SKETCH);
  await until(sim, () => serial(sim).includes('done'), 20, 'four joins');
  const r = [...serial(sim).matchAll(/R (\d+) (\d+)/g)].map(m => [+m[1], +m[2]]);
  assert.equal(r.length, 4);
  assert.equal(r[0][0], 3, 'WL_CONNECTED');
  assert.ok(r[0][1] >= 1500 && r[0][1] <= 3000, `joined in ${r[0][1]} ms`);
  assert.equal(r[1][0], 4, 'wrong password → WL_CONNECT_FAILED');
  assert.ok(r[1][1] >= 2000 && r[1][1] <= 3200, `wrong password after ${r[1][1]} ms`);
  assert.equal(r[2][0], 1, 'unknown SSID → WL_NO_SSID_AVAIL');
  assert.ok(r[2][1] >= 1500 && r[2][1] <= 2500, `no SSID after ${r[2][1]} ms`);
  assert.equal(r[3][0], 4, 'a password under 8 characters is refused at once by WiFi.begin()');
  assert.ok(r[3][1] < 50);
  const msgs = sim.events.map(e => e.msg).join('\n');
  assert.match(msgs, /password/i);
  assert.match(msgs, /NoSuchNet/);
});

test('Wi‑Fi: the ESP8266 reports a wrong password as WL_WRONG_PASSWORD (6)', async () => {
  const sim = one(`#include <ESP8266WiFi.h>
void setup() {
  Serial.begin(115200);
  WiFi.begin("LabNet", "wrongpass1");
  unsigned long t0 = millis();
  while (millis() - t0 < 6000 && WiFi.status() != WL_WRONG_PASSWORD) delay(10);
  Serial.print("S "); Serial.println(WiFi.status());
}
void loop() {}`, 'esp8266');
  await until(sim, () => /S \d/.test(serial(sim)), 10);
  assert.match(serial(sim), /S 6/);
});

test('Wi‑Fi: soft AP with DHCP, listed by the phone scan, serving pages to the phone', async () => {
  const sim = one(`#include <WiFi.h>
#include <WebServer.h>
WebServer server(80);
void setup() {
  Serial.begin(115200);
  WiFi.softAP("RoboAP", "12345678");
  Serial.println(WiFi.softAPIP());
  server.on("/", []() { server.send(200, "text/plain", "AP ok " + String(WiFi.softAPgetStationNum())); });
  server.begin();
}
void loop() { server.handleClient(); }`);
  await run(sim, 1);
  assert.match(serial(sim), /192\.168\.4\.1/);
  const nets = sim.net.phone.wifi.scan();
  const ap = nets.find(n => n.ssid === 'RoboAP');
  assert.ok(ap && ap.kind === 'softap' && ap.secure && ap.dev === 'e', JSON.stringify(nets));
  assert.ok(nets.some(n => n.ssid === 'LabNet' && n.kind === 'router'));
  const bad1 = await settle(sim, sim.net.phone.wifi.join('RoboAP', 'nope-nope'));
  assert.equal(bad1.ok, false);
  assert.match(bad1.error, /password/i);
  const j = await settle(sim, sim.net.phone.wifi.join('RoboAP', '12345678'));
  assert.deepEqual([j.ok, j.ip], [true, '192.168.4.2']);
  assert.equal(sim.net.phone.wifi.status.connected, true);
  const r = await settle(sim, sim.net.phone.http('http://192.168.4.1/'));
  assert.equal(r.status, 200);
  assert.equal(txt(r.body), 'AP ok 1');
  const lab = await settle(sim, sim.net.phone.http('http://192.168.1.1/'));
  assert.equal(lab.status, 0, 'the soft AP is its own network: the lab router is not reachable from it');
});

// ---------------------------------------------------------------- HTTP
const SYNC_SERVER = (loopBody) => `#include <WiFi.h>
#include <WebServer.h>
WebServer server(80);
void handleRoot() { server.send(200, "text/html", "<h1>Hello " + server.arg("name") + "</h1>"); }
void setup() {
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  server.on("/", handleRoot);
  server.begin();
}
void loop() { ${loopBody} }`;
test('HTTP: a WebServer answers only through handleClient(); without it the phone gets the timeout explanation', async () => {
  const sim = one(SYNC_SERVER('server.handleClient();'));
  await run(sim, 3.5);
  await joinLab(sim);
  const ip = ipOf(sim, 'e');
  const t0 = sim.tUs;
  const r = await settle(sim, sim.net.phone.http(`http://${ip}/?name=Ada`));
  assert.equal(r.status, 200);
  assert.equal(txt(r.body), '<h1>Hello Ada</h1>');
  assert.ok((sim.tUs - t0) / 1000 < 200, 'answered within a LAN round trip');
  const hist = sim.net.phone.history.at(-1);
  assert.equal(hist.status, 200);
  assert.equal(hist.dev, 'e');

  const lazy = one(SYNC_SERVER('delay(10);'));
  await run(lazy, 3.5);
  await joinLab(lazy);
  const t1 = lazy.tUs;
  const r2 = await settle(lazy, lazy.net.phone.http(`http://${ipOf(lazy, 'e')}/`));
  assert.equal(r2.status, 0);
  assert.match(r2.error, /never calls server\.handleClient\(\)/);
  const waited = (lazy.tUs - t1) / 1e6;
  assert.ok(waited >= 4.9 && waited < 6, `timed out after ${waited} s`);
  assert.match(lazy.net.phone.history.at(-1).error, /handleClient/);

  const slow = one(SYNC_SERVER('server.handleClient(); delay(15000);'));
  await run(slow, 3.5);
  await joinLab(slow);
  await run(slow, 1);
  const r3 = await settle(slow, slow.net.phone.http(`http://${ipOf(slow, 'e')}/`));
  assert.equal(r3.status, 0);
  assert.match(r3.error, /delay|handleClient/);
});

test('HTTP: an async server answers from callbacks between statements, even while loop() is in delay()', async () => {
  const sim = one(`#include <WiFi.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
AsyncWebServer server(80);
int hits = 0;
void setup() {
  Serial.begin(115200);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  server.on("/speed", HTTP_GET, [](AsyncWebServerRequest *request) {
    hits++;
    if (request->hasParam("v")) request->send(200, "text/plain", "speed=" + request->getParam("v")->value());
    else request->send(400, "text/plain", "missing v");
  });
  server.onNotFound([](AsyncWebServerRequest *request) { request->send(404, "text/plain", "nothing here"); });
  server.begin();
}
void loop() { delay(10000); }`);
  await run(sim, 3.5);
  await joinLab(sim);
  const ip = ipOf(sim, 'e');
  const t0 = sim.tUs;
  const r = await settle(sim, sim.net.phone.http(`http://${ip}/speed?v=120`));
  assert.deepEqual([r.status, txt(r.body)], [200, 'speed=120']);
  assert.ok((sim.tUs - t0) / 1000 < 200, 'not held up by delay(10000)');
  assert.equal((await settle(sim, sim.net.phone.http(`http://${ip}/speed`))).status, 400);
  const nf = await settle(sim, sim.net.phone.http(`http://${ip}/nope`));
  assert.deepEqual([nf.status, txt(nf.body)], [404, 'nothing here']);
  const tls = await settle(sim, sim.net.phone.http(`https://${ip}/speed?v=1`));
  assert.match(tls.error, /https/i);
});

test('HTTP: HTTPClient talks board to board; the internet is not simulated and the library says so', async () => {
  const server = SYNC_SERVER('server.handleClient();');
  const client = `#include <WiFi.h>
#include <HTTPClient.h>
void setup() {
  Serial.begin(115200);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  delay(500);
  HTTPClient http;
  http.begin("http://server.local/?name=board");
  int code = http.GET();
  Serial.print("code "); Serial.println(code);
  if (code > 0) Serial.println(http.getString());
  http.end();
  http.begin("http://api.example.com/weather");
  Serial.print("internet "); Serial.println(http.GET());
  http.end();
}
void loop() {}`;
  const sim = boot(proj([['srv', 'esp32'], ['cli', 'esp32']], [], { srv: server.replace('server.begin();', 'server.begin();\n  MDNS.begin("server");').replace('#include <WebServer.h>', '#include <WebServer.h>\n#include <ESPmDNS.h>'), cli: client }));
  await until(sim, () => /internet -?\d+/.test(serial(sim, 'cli')), 15, 'two requests');
  assert.match(serial(sim, 'cli'), /code 200\r\n<h1>Hello board<\/h1>/);
  assert.match(serial(sim, 'cli'), /internet -1/);
  assert.ok(sim.events.some(e => /internet/i.test(e.msg)), 'explains that the internet is not simulated');
});

// ---------------------------------------------------------------- WebSocket + mDNS
test('WebSocket: WebSocketsServer messages both ways; mDNS names resolve for the phone', async () => {
  const sim = one(`#include <ESP8266WiFi.h>
#include <ESP8266mDNS.h>
#include <WebSocketsServer.h>
WebSocketsServer webSocket(81);
unsigned long last = 0;
void onEvent(uint8_t num, WStype_t type, uint8_t *payload, size_t length) {
  if (type == WStype_CONNECTED) Serial.println("client connected");
  if (type == WStype_TEXT) {
    String s = "echo:";
    for (size_t i = 0; i < length; i++) s += (char)payload[i];
    webSocket.sendTXT(num, s);
  }
}
void setup() {
  Serial.begin(115200);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  MDNS.begin("wsbot");
  webSocket.begin();
  webSocket.onEvent(onEvent);
}
void loop() {
  webSocket.loop();
  MDNS.update();
  if (millis() - last > 500) { last = millis(); webSocket.broadcastTXT("tick"); }
}`, 'esp8266');
  await run(sim, 3.5);
  await joinLab(sim);
  const sock = await settle(sim, sim.net.phone.ws('ws://wsbot.local:81/'));
  const got = [];
  sock.onMessage(m => got.push(txt(m)));
  sock.send('hello');
  await run(sim, 1.2);
  assert.ok(got.includes('echo:hello'), JSON.stringify(got));
  assert.ok(got.filter(m => m === 'tick').length >= 2, 'broadcasts arrive');
  assert.match(serial(sim), /client connected/);
  const missing = await settle(sim, sim.net.phone.http('http://nobody.local/')).catch(e => ({ error: e.message }));
  assert.match(missing.error, /nobody\.local/);
  sock.close();

  const noLoop = one(`#include <WiFi.h>
#include <WebSocketsServer.h>
WebSocketsServer webSocket(81);
void setup() { WiFi.begin("LabNet", "robotics123"); while (WiFi.status() != WL_CONNECTED) delay(100); webSocket.begin(); }
void loop() { delay(10); }`);
  await run(noLoop, 3.5);
  await joinLab(noLoop);
  const err = await settle(noLoop, sim.net.phone.ws && noLoop.net.phone.ws(`ws://${ipOf(noLoop, 'e')}:81/`).then(() => null, e => e));
  assert.match(err.message, /webSocket\.loop\(\)/);
});

// ---------------------------------------------------------------- TCP, UDP, scanning
test('TCP and UDP: a WiFiServer echo for the phone\'s TCP terminal, WiFiUDP both ways, and WiFi.scanNetworks()', async () => {
  const sim = one(`#include <WiFi.h>
#include <WiFiUdp.h>
WiFiServer tcp(23);
WiFiClient client;
WiFiUDP udp;
uint8_t buf[64];
void setup() {
  Serial.begin(115200);
  int n = WiFi.scanNetworks();
  for (int i = 0; i < n; i++) { Serial.print("net "); Serial.println(WiFi.SSID(i)); }
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  tcp.begin();
  udp.begin(4210);
}
void loop() {
  if (!client || !client.connected()) client = tcp.available();
  while (client && client.available()) {
    String line = client.readStringUntil('\\n');
    client.println("you said " + line);
  }
  int size = udp.parsePacket();
  if (size) {
    int len = udp.read(buf, sizeof(buf) - 1);
    buf[len] = 0;
    Serial.print("udp "); Serial.println((char*)buf);
    udp.beginPacket(udp.remoteIP(), 4211);
    udp.print("ack ");
    udp.print((char*)buf);
    udp.endPacket();
  }
}`);
  await run(sim, 4);
  assert.match(serial(sim), /net LabNet/);
  await joinLab(sim);
  const ip = ipOf(sim, 'e');
  const link = await settle(sim, sim.net.phone.tcp(ip, 23));
  assert.equal(link.kind, 'tcp');
  const got = [];
  link.onData(b => got.push(txt(b)));
  link.send('hello\n');
  await until(sim, () => got.join('').includes('you said hello'), 3, 'the TCP echo');
  const heard = [];
  const off = sim.net.phone.udp.listen(4211, d => heard.push(txt(d)));
  assert.equal(sim.net.phone.udp.send(ip, 4210, 'ping').ok, true);
  await until(sim, () => heard.includes('ack ping'), 3, 'the UDP answer');
  assert.match(serial(sim), /udp ping/);
  off();
  link.close();
});

test('HC‑06: linvor AT commands before pairing, then a serial link from the phone', async () => {
  const sim = boot(proj(
    [['uno', 'uno'], ['bt', 'hc06'], ['r1', 'resistor', { R: 1000 }], ['r2', 'resistor', { R: 2000 }]],
    [['uno.5V', 'bt.VCC'], ['uno.GND1', 'bt.GND'], ['bt.TXD', 'uno.D10'], ['uno.D11', 'r1.1'], ['r1.2', 'bt.RXD'], ['bt.RXD', 'r2.1'], ['r2.2', 'uno.GND2']],
    { uno: `#include <SoftwareSerial.h>
SoftwareSerial bt(10, 11);
void at(const char* cmd) { bt.print(cmd); delay(1200); while (bt.available()) Serial.write(bt.read()); Serial.println(); }
void setup() { Serial.begin(9600); bt.begin(9600); delay(800); at("AT"); at("AT+NAMERoverSix"); at("AT+VERSION"); Serial.println("ready"); }
void loop() { while (bt.available()) { char c = bt.read(); Serial.write(c); bt.write(c); } }` }));
  await until(sim, () => serial(sim, 'uno').includes('ready'), 8, 'the AT session');
  const out = serial(sim, 'uno');
  assert.match(out, /^OK\r?$/m);
  assert.match(out, /OKsetname/);
  assert.match(out, /linvorV1\.8/);
  await run(sim, 1);
  const dev = btFind(sim, 'RoverSix');
  assert.ok(dev && dev.kind === 'classic', JSON.stringify(sim.net.phone.bt.scan()));
  assert.equal((await settle(sim, sim.net.phone.bt.pair(dev.id, '1234'))).ok, true);
  const link = await settle(sim, sim.net.phone.bt.connect(dev.id));
  const got = [];
  link.onData(b => got.push(txt(b)));
  link.send('ping');
  await until(sim, () => got.join('') === 'ping', 2, 'the echo');
});

// ---------------------------------------------------------------- Bluetooth Classic
test('Bluetooth Classic: pairing with a PIN, then serial data both ways with SPP latency (ESP32 BluetoothSerial)', async () => {
  const sim = one(`#include <BluetoothSerial.h>
BluetoothSerial SerialBT;
void setup() {
  Serial.begin(115200);
  SerialBT.begin("RoboBT");
  SerialBT.setPin("4321");
}
void loop() {
  while (SerialBT.available()) {
    char c = SerialBT.read();
    Serial.write(c);
    SerialBT.write(toupper(c));
  }
  if (SerialBT.hasClient()) digitalWrite(2, HIGH);
}`);
  await run(sim, 1);
  const dev = btFind(sim, 'RoboBT');
  assert.ok(dev && dev.kind === 'classic' && dev.needsPin, JSON.stringify(sim.net.phone.bt.scan()));
  await assert.rejects(settle(sim, sim.net.phone.bt.connect(dev.id)), /Pair/);
  const wrong = await settle(sim, sim.net.phone.bt.pair(dev.id, '0000'));
  assert.equal(wrong.ok, false);
  assert.match(wrong.error, /PIN/);
  assert.equal((await settle(sim, sim.net.phone.bt.pair(dev.id, '4321'))).ok, true);
  const link = await settle(sim, sim.net.phone.bt.connect(dev.id));
  assert.equal(link.kind, 'spp');
  const got = [];
  link.onData(b => got.push(txt(b)));
  const t0 = sim.tUs;
  link.send('abc');
  await until(sim, () => got.join('') === 'ABC', 2, 'the echo');
  assert.ok((sim.tUs - t0) / 1000 >= 25, 'two SPP hops take ≥ 2 × 15 ms');
  assert.match(serial(sim), /abc/);
  assert.equal(sim.net.phone.sent.bt, 3);
  assert.equal(sim.net.phone.bt.scan().find(d => d.id === dev.id).connected, true);
});

test('Bluetooth Classic: the ESP32‑C3 has none — BluetoothSerial.h does not compile there, with a hint to use BLE', () => {
  const r = compile('#include <BluetoothSerial.h>\nBluetoothSerial bt;\nvoid setup() { bt.begin("x"); }\nvoid loop() {}\n', { board: BOARDS.esp32c3, libs: LIBS });
  assert.equal(r.ok, false);
  assert.match(r.errors[0].msg, /BluetoothSerial\.h/);
  assert.match(r.errors[0].msg, /ESP32-C3/);
});

// ---------------------------------------------------------------- BLE
const GATT_SKETCH = `#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#define SERVICE_UUID "4fafc201-1fb5-459e-8fcc-c5c9c331914b"
#define CHAR_UUID    "beb5483e-36e1-4688-b7f5-ea07361b26a8"
BLECharacteristic *pChar;
bool connected = false;
int n = 0;
class ServerCB : public BLEServerCallbacks {
  void onConnect(BLEServer *s) { connected = true; }
  void onDisconnect(BLEServer *s) { connected = false; s->startAdvertising(); }
};
class CharCB : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) {
    std::string v = c->getValue();
    Serial.print("W "); Serial.print(v.length()); Serial.print(" "); Serial.println(v.c_str());
  }
};
void setup() {
  Serial.begin(115200);
  BLEDevice::init("GattBot");
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new ServerCB());
  BLEService *service = server->createService(SERVICE_UUID);
  pChar = service->createCharacteristic(CHAR_UUID, BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_WRITE |
    BLECharacteristic::PROPERTY_WRITE_NR | BLECharacteristic::PROPERTY_NOTIFY);
  pChar->setCallbacks(new CharCB());
  pChar->addDescriptor(new BLE2902());
  pChar->setValue("Hello");
  service->start();
  BLEDevice::getAdvertising()->addServiceUUID(SERVICE_UUID);
  BLEDevice::startAdvertising();
}
void loop() {
  if (connected) {
    n++;
    String s = n % 2 ? "count " + String(n) : "a long notification of thirty b";
    pChar->setValue(s.c_str());
    pChar->notify();
  }
  delay(200);
}`;
test('BLE: GATT read, write, write-without-response within MTU − 3 = 20 bytes, notify, and a bigger MTU', async () => {
  const sim = one(GATT_SKETCH);
  await run(sim, 1);
  const found = btFind(sim, 'GattBot');
  assert.ok(found && found.kind === 'ble' && found.services.some(s => /4fafc201/i.test(s)), JSON.stringify(found));
  const gatt = await settle(sim, sim.net.phone.ble.connect(found.id));
  assert.equal(gatt.mtu, 23);
  const ch = gatt.find('beb5483e-36e1-4688-b7f5-ea07361b26a8');
  assert.deepEqual(ch.props.sort(), ['notify', 'read', 'write', 'writeNoResponse']);
  assert.equal(txt(await settle(sim, ch.read())), 'Hello');
  await settle(sim, ch.write('0123456789ABCDEFGHIJ', false));
  await until(sim, () => /W 20 0123456789ABCDEFGHIJ/.test(serial(sim)), 2, 'the 20-byte write');
  await assert.rejects(settle(sim, ch.write('0123456789ABCDEFGHIJKLMNO', false)), /20/);
  await settle(sim, ch.write('0123456789ABCDEFGHIJKLMNO', true));       // a long write (prepare + execute) is fine
  await until(sim, () => /W 25 /.test(serial(sim)), 2, 'the long write');
  const notes = [];
  const off = ch.subscribe(b => notes.push(txt(b)));
  await run(sim, 1.2);
  assert.ok(notes.some(s => /^count \d+$/.test(s)), JSON.stringify(notes));
  assert.ok(notes.filter(s => s.startsWith('a long')).every(s => s === 'a long notification ', 'cut to 20 bytes'));
  assert.ok(sim.events.some(e => /MTU|20 bytes/.test(e.msg)), 'explains the cut notification');
  off();
  assert.equal(await settle(sim, gatt.requestMtu(185)), 185);
  await settle(sim, ch.write('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', false));
  await until(sim, () => /W 36 /.test(serial(sim)), 2, 'the write after the MTU exchange');
  gatt.close();
  await run(sim, 0.5);
  assert.equal(btFind(sim, 'GattBot').connected, false);
  const again = await settle(sim, sim.net.phone.ble.connect(found.id));
  assert.equal(again.connected, true, 'advertising restarted on disconnect');
});

test('HM‑10: AT commands while unconnected, then a BLE UART on FFE0/FFE1 with 20-byte notifications', async () => {
  const sim = boot(proj(
    [['uno', 'uno'], ['hm', 'hm10'], ['r1', 'resistor', { R: 1000 }], ['r2', 'resistor', { R: 2000 }]],
    [['uno.5V', 'hm.VCC'], ['uno.GND1', 'hm.GND'], ['hm.TXD', 'uno.D2'], ['uno.D3', 'r1.1'], ['r1.2', 'hm.RXD'], ['hm.RXD', 'r2.1'], ['r2.2', 'uno.GND2'], ['hm.STATE', 'uno.D4']],
    { uno: `#include <SoftwareSerial.h>
SoftwareSerial ble(2, 3);
void at(const char* cmd) {
  ble.print(cmd);
  delay(400);
  while (ble.available()) Serial.write(ble.read());
  Serial.println();
}
void setup() {
  Serial.begin(9600);
  ble.begin(9600);
  pinMode(4, INPUT);
  delay(500);
  at("AT");
  at("AT+NAMERoboHM");
  at("AT+NAME?");
  at("AT+RESET");
  Serial.println("ready");
}
unsigned long last = 0;
void loop() {
  while (ble.available()) Serial.write(ble.read());
  if (digitalRead(4) == HIGH && millis() - last > 1000) {
    last = millis();
    ble.println("temperature=21.5C humidity=40%");
  }
}` }));
  await until(sim, () => serial(sim, 'uno').includes('ready'), 5, 'the AT session');
  const out = serial(sim, 'uno');
  assert.match(out, /^OK\r?$/m);
  assert.match(out, /OK\+Set:RoboHM/);
  assert.match(out, /OK\+NAME:RoboHM/);
  assert.match(out, /OK\+RESET/);
  await run(sim, 1);
  const dev = btFind(sim, 'RoboHM');
  assert.ok(dev && dev.kind === 'ble' && dev.services.some(s => /ffe0/i.test(s)), JSON.stringify(sim.net.phone.bt.scan()));
  const link = await settle(sim, sim.net.phone.bt.connect(dev.id));
  assert.equal(link.kind, 'ble-uart');
  const chunks = [];
  link.onData(b => chunks.push(b));
  link.send('LED ON\n');
  await run(sim, 2.5);
  assert.match(serial(sim, 'uno'), /LED ON/);
  assert.ok(chunks.length >= 2 && chunks.every(c => c.length <= 20), chunks.map(c => c.length).join(','));
  assert.match(chunks.map(txt).join(''), /temperature=21\.5C humidity=40%/);
  assert.equal(sim.devices.get('hm').state._flags?.rx5v, undefined, 'the divider keeps RXD at 3.3 V');
});

// ---------------------------------------------------------------- ESP‑NOW
test('ESP‑NOW: frames to a MAC arrive in the receive callback; a wrong MAC makes the send callback report failure', async () => {
  const rx = `#include <esp_now.h>
#include <WiFi.h>
typedef struct { int32_t n; float v; char tag[8]; } Msg;
void onRecv(const uint8_t *mac, const uint8_t *data, int len) {
  Msg m;
  memcpy(&m, data, sizeof(m));
  Serial.print("got "); Serial.print(len); Serial.print(" "); Serial.print(m.n); Serial.print(" "); Serial.print(m.v, 2); Serial.print(" "); Serial.println(m.tag);
}
void setup() { Serial.begin(115200); WiFi.mode(WIFI_STA); esp_now_init(); esp_now_register_recv_cb(onRecv); }
void loop() {}`;
  const tx = mac => `#include <esp_now.h>
#include <WiFi.h>
typedef struct { int32_t n; float v; char tag[8]; } Msg;
uint8_t peerMac[] = {${mac.split(':').map(h => '0x' + h).join(', ')}};
esp_now_peer_info_t peer;
Msg m;
void onSent(const uint8_t *mac, esp_now_send_status_t status) { Serial.println(status == ESP_NOW_SEND_SUCCESS ? "sent ok" : "sent FAIL"); }
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  if (esp_now_init() != ESP_OK) Serial.println("init failed");
  esp_now_register_send_cb(onSent);
  memcpy(peer.peer_addr, peerMac, 6);
  peer.channel = 0;
  peer.encrypt = false;
  Serial.println(esp_now_add_peer(&peer) == ESP_OK ? "peer added" : "peer failed");
  m.n = 42; m.v = 3.25; strcpy(m.tag, "hi");
  delay(300);
  esp_now_send(peerMac, (uint8_t *)&m, sizeof(m));
}
void loop() {}`;
  const good = boot(proj([['a', 'esp32'], ['b', 'esp32']], [], { a: tx(macFor('b', 'esp32')), b: rx }));
  await run(good, 1.5);
  assert.match(serial(good, 'a'), /peer added/);
  assert.match(serial(good, 'a'), /sent ok/);
  assert.match(serial(good, 'b'), /got 16 42 3\.25 hi/, 'the struct arrives byte for byte (16 bytes with ESP32 alignment)');

  const wrong = boot(proj([['a', 'esp32'], ['b', 'esp32']], [], { a: tx('24:0A:C4:12:34:56'), b: rx }));
  await run(wrong, 1.5);
  assert.match(serial(wrong, 'a'), /sent FAIL/);
  assert.doesNotMatch(serial(wrong, 'b'), /got/);
  const why = wrong.events.find(e => /24:0A:C4:12:34:56/.test(e.msg));
  assert.ok(why, 'explains the failed delivery');
  assert.ok(why.msg.includes(macFor('b', 'esp32')) || (why.fix || '').includes(macFor('b', 'esp32')), 'and lists the real MAC addresses');

  const noWifi = one(`#include <esp_now.h>
#include <WiFi.h>
void setup() { Serial.begin(115200); Serial.println(esp_now_init() == ESP_OK ? "ok" : "fail"); }
void loop() {}`);
  await run(noWifi, 0.8);
  assert.match(serial(noWifi), /fail/);
  assert.ok(noWifi.events.some(e => /WiFi\.mode\(WIFI_STA\)/.test(e.msg + (e.fix || ''))));
});

// ---------------------------------------------------------------- radio current and power
test('radio use raises the board current; a current-limited supply browns the ESP32 out with the real message', async () => {
  const idle = one('void setup() {}\nvoid loop() { delay(10); }');
  const radio = one('#include <WiFi.h>\nvoid setup() { WiFi.begin("LabNet", "robotics123"); }\nvoid loop() { delay(10); }');
  await run(idle, 3);
  await run(radio, 3);
  const amps = sim => sim.devices.get('e').state.coreA;
  assert.ok(amps(radio) > amps(idle) + 0.03, `Wi‑Fi on draws more: ${amps(idle)} → ${amps(radio)} A`);
  const st = radio.devices.get('e').state.radio;
  assert.equal(st.wifi, true);

  const weak = boot(proj([['e', 'esp32', { usb: false }], ['psu', 'bench_psu', { volts: 5, amps: 0.12 }]], [['psu.+', 'e.VIN'], ['psu.-', 'e.GND1']],
    { e: '#include <WiFi.h>\nvoid setup() { Serial.begin(115200); Serial.println("boot"); WiFi.begin("LabNet", "robotics123"); }\nvoid loop() { delay(10); }' }));
  await run(weak, 4);
  assert.match(serial(weak), /Brownout detector was triggered/);
  const ev = weak.events.find(e => /brownout/i.test(e.msg));
  assert.ok(ev && /500 mA|capacitor/.test(ev.fix || ''), JSON.stringify(ev));
});

test('sim.phone (phase 1) keeps working over the active Bluetooth link', async () => {
  const ex = WIRELESS_EXAMPLES.find(e => e.id === 'bt-rc-car');
  const sim = boot(ex.project);
  await run(sim, 1.5);
  sim.phone.write('F');                         // no link yet: the old hub pairs with the first Bluetooth serial device
  await until(sim, () => /Command: F/.test(serial(sim, 'uno')), 5, 'the queued command');
  assert.equal(sim.phone.connected, true);
  assert.ok(sim.net.phone.activeLink && sim.net.phone.activeLink.kind === 'spp');
});

// ---------------------------------------------------------------- examples
const carOf = sim => sim.devices.get('car').phys.pose;
const moved = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const PHONE_DRIVES = {
  async 'wifi-web-car'(sim) {
    await run(sim, 4);
    assert.match(serial(sim, 'esp'), /Open http:\/\/webcar\.local/);
    await joinLab(sim);
    const page = await settle(sim, sim.net.phone.http('http://webcar.local/'));
    assert.equal(page.status, 200);
    assert.match(txt(page.body), /new WebSocket/);
    // a compact page for a phone in one hand: the joystick comes first, at most 240 px and never taller than the
    // screen leaves room for (so it is on screen in a half-open bottom sheet too)
    const html = txt(page.body);
    assert.ok(html.indexOf('id="pad"') > 0 && html.indexOf('id="pad"') < html.indexOf('<h1'), 'the joystick comes before the title');
    assert.match(html, /#pad \{[^}]*min\(240px, 86vw, calc\(100vh - 80px\)\)/);
    const sock = await settle(sim, sim.net.phone.ws('ws://webcar.local/ws'));
    const p0 = { ...carOf(sim) };
    for (let i = 0; i < 15; i++) { sock.send('0,80'); await run(sim, 0.1); }
    const p1 = { ...carOf(sim) };
    assert.ok(moved(p0, p1) > 250, `drove ${moved(p0, p1)} mm`);
    await run(sim, 1);                           // no more messages: the failsafe stops the car
    const p2 = { ...carOf(sim) };
    await run(sim, 0.5);
    assert.ok(moved(p2, carOf(sim)) < 10, 'stopped after the messages stopped');
    for (let i = 0; i < 10; i++) { sock.send('80,0'); await run(sim, 0.1); }
    assert.ok(Math.abs(carOf(sim).heading - p2.heading) > 30, 'turns on x');
    sock.close();
  },
  async 'bt-rc-car'(sim) {
    await run(sim, 1.5);
    const dev = btFind(sim, 'RC-Car');
    assert.ok(dev && dev.needsPin);
    assert.equal((await settle(sim, sim.net.phone.bt.pair(dev.id, '1234'))).ok, true);
    const link = await settle(sim, sim.net.phone.bt.connect(dev.id));
    const p0 = { ...carOf(sim) };
    link.send('F');
    await run(sim, 1.5);
    assert.ok(moved(p0, carOf(sim)) > 250, `forward ${moved(p0, carOf(sim))} mm`);
    link.send('L');
    const h0 = carOf(sim).heading;
    await run(sim, 0.6);
    assert.ok(carOf(sim).heading - h0 > 30, 'L turns left');
    link.send('S');
    await run(sim, 0.5);
    const p1 = { ...carOf(sim) };
    await run(sim, 0.5);
    assert.ok(moved(p1, carOf(sim)) < 5, 'S stops');
    assert.equal(sim.devices.get('bt').state._flags?.rx5v, undefined, 'RXD stays at 3.3 V behind the divider');
  },
  async 'ble-arm'(sim) {
    await run(sim, 1.5);
    const dev = btFind(sim, 'RoboArm');
    assert.ok(dev && dev.kind === 'ble');
    const link = await settle(sim, sim.net.phone.bt.connect(dev.id));
    assert.equal(link.kind, 'ble-uart');
    const replies = [];
    link.onData(b => replies.push(txt(b)));
    link.send('B30\n'); link.send('S120\n'); link.send('E60\n'); link.send('G100\n');
    await run(sim, 3);
    const ang = j => sim.devices.get('arm/' + j).phys.angle;
    assert.ok(Math.abs(ang('BASE') - 30) < 5, `base at ${ang('BASE')}`);
    assert.ok(Math.abs(ang('SHOULDER') - 120) < 6, `shoulder at ${ang('SHOULDER')}`);
    assert.ok(Math.abs(ang('ELBOW') - 60) < 6, `elbow at ${ang('ELBOW')}`);
    assert.match(replies.join(''), /OK B30/);
  },
  async 'c3-ble-servo'(sim) {
    await run(sim, 1.5);
    const dev = btFind(sim, 'C3-Servo');
    assert.ok(dev && dev.kind === 'ble');
    const link = await settle(sim, sim.net.phone.bt.connect(dev.id));
    const replies = [];
    link.onData(b => replies.push(txt(b)));
    link.send('S30');
    await run(sim, 1.5);
    assert.ok(Math.abs(sim.devices.get('servo').phys.angle - 30) < 5, `servo at ${sim.devices.get('servo').phys.angle}`);
    assert.match(replies.join(''), /Servo at 30/);
    link.send('150');
    await run(sim, 1.5);
    assert.ok(Math.abs(sim.devices.get('servo').phys.angle - 150) < 5);
  },
  async 'espnow-remote'(sim) {
    await run(sim, 1.5);
    const p0 = { ...carOf(sim) };
    sim.setEnv('joy', 'y', 1);                    // stick pushed forward
    await run(sim, 1.5);
    assert.ok(moved(p0, carOf(sim)) > 250, `the car drove ${moved(p0, carOf(sim))} mm`);
    assert.ok(sim.devices.get('remote').state.leds.builtin > 0, 'the remote\'s LED shows delivered packets');
    sim.setEnv('joy', 'y', 0);
    await run(sim, 1);
    const p1 = { ...carOf(sim) };
    await run(sim, 0.5);
    assert.ok(moved(p1, carOf(sim)) < 5, 'a centred stick stops the car');
  },
  async 'esp8266-relay'(sim) {
    await run(sim, 4);
    await joinLab(sim);
    const relay = sim.devices.get('relay'), lamp = sim.devices.get('lamp');
    let r = await settle(sim, sim.net.phone.http('http://relay.local/on'));
    assert.match(txt(r.body), /Relay is ON/);
    await run(sim, 0.1);
    assert.equal(relay.state.closed, true);
    assert.ok(lamp.state.i > 0.005, 'the lamp lights');
    r = await settle(sim, sim.net.phone.http('http://relay.local/state'));
    assert.deepEqual(JSON.parse(txt(r.body)), { relay: true });
    await settle(sim, sim.net.phone.http('http://relay.local/off'));
    await run(sim, 0.1);
    assert.equal(relay.state.closed, false);
  },
  async 'picow-dashboard'(sim) {
    await run(sim, 4);
    await joinLab(sim);
    const home = await settle(sim, sim.net.phone.http('http://picoleds.local/'));
    assert.match(txt(home.body), /Red: off/);
    const r = await settle(sim, sim.net.phone.http('http://picoleds.local/toggle?led=0'));
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, '/');
    await run(sim, 0.1);
    assert.ok(sim.devices.get('led0').state.i > 0.005, 'red LED on');
    await settle(sim, sim.net.phone.http('http://picoleds.local/toggle?led=3'));
    assert.match(txt((await settle(sim, sim.net.phone.http('http://picoleds.local/'))).body), /Board: on/);
  },
};

// Warnings caused by problems in other areas' code (reported to them), not by the examples:
// the circuit solver reports a ~0.1–0.3 A LED current for a few milliseconds right after a pin first switches an LED
// on (3.3 V boards, and green/yellow LEDs on 5 V boards) before it settles at the real ~6 mA.
const KNOWN_ELSEWHERE = [/^\d+ mA through the LED — its limit is 20 mA/];
// the design checks' power analysis (sim/report.js BOARD_POWER) has no entry for the Pico W yet, so it sees no supply
const KNOWN_CHECK_GAPS = [/^The Pico W has no power\.$/];
// the design checks (Checks tab) find nothing to warn about
const designProblems = sim => runChecks(sim).filter(c => c.level !== 'info' && !KNOWN_CHECK_GAPS.some(re => re.test(c.msg))).map(c => c.msg);

test('every wireless example is complete, compiles, runs without damage and works from the phone', async t => {
  assert.equal(WIRELESS_EXAMPLES.length, 7);
  const ids = new Set();
  for (const ex of WIRELESS_EXAMPLES) {
    assert.ok(!ids.has(ex.id)); ids.add(ex.id);
    assert.ok(ex.title && ex.blurb && ['starter', 'intermediate', 'advanced'].includes(ex.level) && ex.tags.length, ex.id);
    assert.ok(PHONE_DRIVES[ex.id], `a phone test for ${ex.id}`);
    await t.test(ex.id, async () => {
      const sim = boot(ex.project);
      assert.deepEqual(designProblems(sim), [], 'design checks');
      await PHONE_DRIVES[ex.id](sim);
      assert.deepEqual(bad(sim).map(e => e.msg), []);
      assert.deepEqual(sim.events.filter(e => e.level === 'warn' && !KNOWN_ELSEWHERE.some(re => re.test(e.msg))).map(e => e.msg), [], 'no warnings');
    });
  }
});

// ---------------------------------------------------------------- missions
// The phone side of each mission, as a person would play it; check() is called every 0.1 s (the app checks about once a
// second: see the quick-press test below).
async function every(sim, check, seconds) { for (let t = 0; t < seconds - 1e-9; t += 0.1) { await run(sim, 0.1); check(); } }
const MISSION_PLAYS = {
  async 'wl-01'(sim, check) {
    await every(sim, check, 1.5);
    const dev = sim.net.phone.bt.scan().find(d => d.kind === 'classic');
    assert.ok((await settle(sim, sim.net.phone.bt.pair(dev.id, '1234'))).ok);
    const link = await settle(sim, sim.net.phone.bt.connect(dev.id));
    for (const [c, s] of [['F', 1.5], ['L', 0.6], ['B', 0.6], ['S', 1]]) { link.send(c); await every(sim, check, s); }
    return check();
  },
  async 'wl-02'(sim, check) {
    await every(sim, check, 4);
    await joinLab(sim);
    await settle(sim, sim.net.phone.http('http://sonar.local/'));
    check();
    for (const mm of [300, 820]) {
      sim.setEnv('sonar', 'distanceMm', mm);
      await every(sim, check, 0.5);
      await settle(sim, sim.net.phone.http('http://sonar.local/distance'));
      check();
    }
    return check();
  },
  async 'wl-03'(sim, check) {
    await every(sim, check, 1.5);
    const dev = sim.net.phone.bt.scan().find(d => d.kind === 'ble');
    if (dev) {
      const link = await settle(sim, sim.net.phone.bt.connect(dev.id));
      link.send('B30\n'); link.send('S130\n'); link.send('E50\n');
    }
    await every(sim, check, 3);
    return check();
  },
  async 'wl-04'(sim, check) {
    await every(sim, check, 1.5);
    for (let i = 0; i < 2; i++) {
      sim.setEnv('btn', 'pressed', true);
      await every(sim, check, 0.6);
      sim.setEnv('btn', 'pressed', false);
      await every(sim, check, 0.6);
    }
    return check();
  },
};

// plausible wrong builds: each must fail with a note that says what to fix
const mutate = (p, fn) => { const q = structuredClone(p); fn(q); return q; };
const solutionOf = id => WIRELESS_MISSIONS.find(m => m.id === id).solution;
const WRONG = {
  'wl-01': [{
    why: 'HC‑05 RXD wired straight to the Uno (5 V)', note: /divider/,
    project: mutate(solutionOf('wl-01'), p => {
      p.devices = p.devices.filter(d => d.id !== 'r1' && d.id !== 'r2');
      p.wires = p.wires.filter(w => !['r1', 'r2'].includes(w.a.dev) && !['r1', 'r2'].includes(w.b.dev));
      p.wires.push({ id: 'wx', a: { dev: 'uno', pin: 'D11' }, b: { dev: 'bt', pin: 'RXD' }, color: 'yellow' });
    }),
  }],
  'wl-02': [{
    why: 'forgot server.handleClient()', note: /handleClient/,
    project: mutate(solutionOf('wl-02'), p => { p.code.esp = p.code.esp.replace('  server.handleClient();\n', ''); }),
  }],
  'wl-03': [{
    why: 'BluetoothSerial on an ESP32‑C3', note: /Classic Bluetooth/,
    project: mutate(solutionOf('wl-03'), p => {
      p.devices.find(d => d.id === 'esp').type = 'esp32c3';
      const pin = { GPIO21: 'GPIO8', GPIO22: 'GPIO9', GND1: 'GND' };
      for (const w of p.wires) for (const e of [w.a, w.b]) if (e.dev === 'esp') e.pin = pin[e.pin] || e.pin;
      p.code.esp = `#include <BluetoothSerial.h>
#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>
BluetoothSerial SerialBT;
Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver();
void setup() { SerialBT.begin("RoboArm"); pwm.begin(); pwm.setPWMFreq(50); }
void loop() {
  if (SerialBT.available()) {
    String line = SerialBT.readStringUntil('\\n');
    int ch = String("BSEG").indexOf(line.charAt(0));
    if (ch >= 0) pwm.setPWM(ch, 0, map(line.substring(1).toInt(), 0, 180, 102, 512));
  }
}`;
    }),
  }],
  'wl-04': [{
    why: 'the sender uses a MAC address copied from a tutorial', note: /receiver's Wi‑Fi MAC address is|24:0A:C4:00:01:10/,
    project: mutate(solutionOf('wl-04'), p => {
      p.code.sender = p.code.sender.replace(/uint8_t receiverAddress\[\] = \{[^}]*\}/, 'uint8_t receiverAddress[] = {0x24, 0x0A, 0xC4, 0x00, 0x01, 0x10}');
    }),
  }],
};

test('every wireless mission: the solution passes, a plausible wrong build fails with a helpful note', async t => {
  assert.equal(WIRELESS_MISSIONS.length, 4);
  for (const m of WIRELESS_MISSIONS) {
    assert.ok(m.id && m.title && m.brief && m.learn && m.goal && m.hints.length && m.needs.length && m.starter && m.solution && typeof m.check === 'function', m.id);
    assert.ok(MISSION_PLAYS[m.id] && WRONG[m.id], `${m.id}: has a test drive and wrong builds`);
    await t.test(`${m.id} starter loads and does not pass by itself`, async () => {
      const sim = createRoboticsSim();
      sim.load(structuredClone(m.starter));
      sim.compile();
      sim.start();
      await run(sim, 1);
      assert.equal(m.check(sim, m.starter).pass, false);
    });
    await t.test(`${m.id} solution`, async () => {
      const sim = boot(m.solution);
      assert.deepEqual(designProblems(sim), [], 'design checks');
      const st = await MISSION_PLAYS[m.id](sim, () => m.check(sim, m.solution));
      assert.equal(st.pass, true, JSON.stringify(st));
      assert.ok(st.stars >= 2 && st.progress === 1, JSON.stringify(st));
      assert.deepEqual(bad(sim).map(e => e.msg), []);
    });
    for (const w of WRONG[m.id]) {
      await t.test(`${m.id} wrong build: ${w.why}`, async () => {
        const sim = createRoboticsSim();
        sim.load(structuredClone(w.project));
        sim.compile();
        sim.start();
        const st = await MISSION_PLAYS[m.id](sim, () => m.check(sim, w.project)).catch(() => m.check(sim, w.project));
        assert.equal(st.pass, false);
        assert.ok(st.notes.some(n => w.note.test(n)), `${w.why}: ${JSON.stringify(st.notes)}`);
      });
    }
  }
});

// ---------------------------------------------------------------- review fixes (R4)
test('a greeting sent the moment a link opens reaches the phone (WebSocket, TCP, Bluetooth), and the phone TCP link keeps no read buffer', async () => {
  const sim = one(`#include <WiFi.h>
#include <WebSocketsServer.h>
#include <BluetoothSerial.h>
BluetoothSerial SerialBT;
WebSocketsServer webSocket(81);
WiFiServer tcp(23);
WiFiClient c;
void onWs(uint8_t num, WStype_t type, uint8_t *payload, size_t length) {
  if (type == WStype_CONNECTED) webSocket.sendTXT(num, "Connected");
}
void onBt(esp_spp_cb_event_t event, esp_spp_cb_param_t *param) {
  if (event == ESP_SPP_SRV_OPEN_EVT) SerialBT.println("Hello from the robot");
}
void setup() {
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  webSocket.begin(); webSocket.onEvent(onWs); tcp.begin();
  SerialBT.register_callback(onBt); SerialBT.begin("Greeter");
}
void loop() {
  webSocket.loop();
  if (!c || !c.connected()) { c = tcp.available(); if (c) c.println("Welcome"); }
}`);
  await run(sim, 3.5);
  await joinLab(sim);
  const ip = ipOf(sim, 'e');
  // the phone subscribes only after the promise settles, a simulation step after the link opened
  const sock = await settle(sim, sim.net.phone.ws(`ws://${ip}:81/`));
  await run(sim, 0.2);
  const got = [];
  sock.onMessage(m => got.push(txt(m)));
  await Promise.resolve();
  assert.deepEqual(got, ['Connected']);
  const link = await settle(sim, sim.net.phone.tcp(ip, 23));
  await run(sim, 0.2);
  const rx = [];
  link.onData(b => rx.push(txt(b)));
  await run(sim, 0.05);
  assert.equal(rx.join(''), 'Welcome\r\n');
  const end = [...sim.net.ip.conns].find(cn => cn.a.key === 'phone').a;
  assert.equal(end.buf.length, 0, 'the phone end hands bytes to listeners instead of buffering them forever');
  const bt = await settle(sim, sim.net.phone.bt.connect(btFind(sim, 'Greeter').id));
  await run(sim, 0.3);
  const said = [];
  bt.onData(b => said.push(txt(b)));
  await Promise.resolve();
  assert.equal(said.join(''), 'Hello from the robot\r\n');
  // closing from the phone removes the TCP link from the phone's list; a close listener added later still hears it
  link.close();
  assert.ok(![...sim.net.phone.links].includes(link));
  const late = await new Promise(resolve => link.onClose(resolve));
  assert.match(late, /closed by the phone/);
});

const SSE_SKETCH = `#include <WiFi.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
AsyncWebServer server(80);
AsyncEventSource events("/events");
unsigned long lastTime = 0;
float temperature = 20.0;
void setup() {
  Serial.begin(115200);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  server.on("/", HTTP_GET, [](AsyncWebServerRequest *request) { request->send(200, "text/html", "<p id=t></p>"); });
  events.onConnect([](AsyncEventSourceClient *client) {
    if (client->lastId()) Serial.printf("Client reconnected! Last message ID that it got is: %u\\n", client->lastId());
    client->send("hello!", NULL, millis(), 10000);
  });
  server.addHandler(&events);
  server.begin();
}
void loop() {
  if (millis() - lastTime > 500) {
    temperature += 0.5;
    events.send("ping", NULL, millis());
    events.send(String(temperature).c_str(), "temperature", millis());
    lastTime = millis();
  }
}`;
test('server-sent events: AsyncEventSource streams to phone.sse, with event names, ids, retry and the last id after a reconnect', async () => {
  const sim = one(SSE_SKETCH);
  await run(sim, 3.5);
  await joinLab(sim);
  const ip = ipOf(sim, 'e');
  const src = await settle(sim, sim.net.phone.sse(`http://${ip}/events`));
  const got = [];
  src.onEvent(e => got.push(e));
  await run(sim, 1.2);
  assert.equal(got[0].event, 'message');
  assert.equal(got[0].data, 'hello!');
  assert.equal(got[0].retry, 10000);
  assert.match(got[0].id, /^\d+$/);
  const temps = got.filter(e => e.event === 'temperature');
  assert.ok(temps.length >= 2 && temps.every(e => /^\d+\.\d\d$/.test(e.data)), JSON.stringify(got));
  assert.equal(sim.net.phone.http && (await settle(sim, sim.net.phone.http(`http://${ip}/events`))).status, 200, 'opening the stream as a page explains it');
  const wrong = await settle(sim, sim.net.phone.sse(`http://${ip}/evts`).then(() => null, e => e));
  assert.equal(wrong.fatal, true);
  assert.match(wrong.message, /at \/events, not at \/evts/);
  // a reset closes the stream; once the board is back, a reconnect with the last id reaches client->lastId()
  let closed = false;
  src.onClose(() => { closed = true; });
  const lastId = got.at(-1).id;
  sim.reset();
  await run(sim, 0.1);
  assert.equal(closed, true);
  const early = await settle(sim, sim.net.phone.sse(`http://${ip}/events`).then(() => null, e => e));
  assert.equal(early.fatal, false, 'the board is still booting: a network error, the page retries');
  await run(sim, 3.5);
  const again = await settle(sim, sim.net.phone.sse(`http://${ip}/events`, { lastEventId: lastId }));
  await run(sim, 0.2);
  assert.match(serial(sim), new RegExp(`Client reconnected! Last message ID that it got is: ${lastId}`));
  again.close();
});

test('async web server templates work like ESPAsyncWebServer: any text between two % is a placeholder, %% is a %', async () => {
  const sim = one(`#include <WiFi.h>
#include <ESPAsyncWebServer.h>
AsyncWebServer server(80);
const char page[] PROGMEM = R"rawliteral(<style>body{width:100%;max-width:90%}</style><p>%STATE%</p><p>100%% sure</p>)rawliteral";
String processor(const String& var) { if (var == "STATE") return "ON"; return String(); }
void setup() {
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  server.on("/", HTTP_GET, [](AsyncWebServerRequest *request) { request->send_P(200, "text/html", page, processor); });
  server.begin();
}
void loop() {}`);
  await run(sim, 3.5);
  await joinLab(sim);
  const r = await settle(sim, sim.net.phone.http(`http://${ipOf(sim, 'e')}/`));
  assert.equal(r.body, '<style>body{width:100}</style><p>ON</p><p>100% sure</p>');
  const hint = sim.events.find(e => /% sign that is not a placeholder/.test(e.msg));
  assert.ok(hint && /;max-width:90/.test(hint.msg) && /%%/.test(hint.msg), JSON.stringify(hint));
});

test('BLE: setValue(&byte, 1) sends the byte; getValue() works as a String (core 3.x) and as a std::string (core 2.x)', async () => {
  const sim = one(`#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>
BLECharacteristic *tx, *rx;
uint8_t txValue = 0;
class CB : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) {
    String s = c->getValue();
    std::string t = c->getValue();
    Serial.printf("got %s %d %d\\n", s.c_str(), (int)t.length(), (int)c->getValue().toInt() * 2);
    if (c->getValue() == "21") Serial.println("match");
  }
};
void setup() {
  Serial.begin(115200);
  BLEDevice::init("Counter");
  BLEServer *server = BLEDevice::createServer();
  BLEService *svc = server->createService("6E400001-B5A3-F393-E0A9-E50E24DCCA9E");
  tx = svc->createCharacteristic("6E400003-B5A3-F393-E0A9-E50E24DCCA9E", BLECharacteristic::PROPERTY_NOTIFY);
  tx->addDescriptor(new BLE2902());
  rx = svc->createCharacteristic("6E400002-B5A3-F393-E0A9-E50E24DCCA9E", BLECharacteristic::PROPERTY_WRITE);
  rx->setCallbacks(new CB());
  svc->start();
  BLEDevice::startAdvertising();
}
void loop() { tx->setValue(&txValue, 1); tx->notify(); txValue++; delay(50); }`);
  await run(sim, 0.5);
  const gatt = await settle(sim, sim.net.phone.ble.connect(btFind(sim, 'Counter').id));
  const got = [];
  gatt.find('6E400003-B5A3-F393-E0A9-E50E24DCCA9E').subscribe(b => got.push(...b));
  await run(sim, 0.3);
  assert.ok(got.length >= 4 && got.every((v, i) => i === 0 || v === (got[i - 1] + 1) % 256), JSON.stringify(got));
  await settle(sim, gatt.find('6E400002-B5A3-F393-E0A9-E50E24DCCA9E').write('21'));
  await run(sim, 0.1);
  assert.match(serial(sim), /got 21 2 42\nmatch\r\n/);
});

test('char arrays: udp.read(char[]), client.readBytesUntil(char[]) and serializeJson(doc, char[]) fill the sketch\'s array', async () => {
  const sim = one(`#include <WiFi.h>
#include <WiFiUdp.h>
#include <ArduinoJson.h>
WiFiUDP udp;
WiFiServer tcp(23);
char packet[255];
char line[32];
char reply[64];
void setup() {
  Serial.begin(115200);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  udp.begin(4210); tcp.begin();
}
void loop() {
  if (udp.parsePacket()) {
    int len = udp.read(packet, 254);
    packet[len] = 0;
    JsonDocument doc;
    doc["got"] = packet;
    doc["n"] = len;
    serializeJson(doc, reply);
    udp.beginPacket(udp.remoteIP(), udp.remotePort());
    udp.print(reply);
    udp.endPacket();
  }
  WiFiClient c = tcp.available();
  if (c) {
    while (c.connected() && !c.available()) delay(1);
    size_t n = c.readBytesUntil('\\n', line, sizeof(line) - 1);
    line[n] = 0;
    c.print("line=");
    c.println(line);
    c.stop();
  }
}`);
  await run(sim, 3.5);
  await joinLab(sim);
  const ip = ipOf(sim, 'e');
  const back = [];
  sim.net.phone.udp.listen(50123, d => back.push(txt(d)));
  sim.net.phone.udp.send(ip, 4210, 'hello');
  await run(sim, 0.3);
  assert.deepEqual(back, ['{"got":"hello","n":5}']);
  const link = await settle(sim, sim.net.phone.tcp(ip, 23));
  const rx = [];
  link.onData(b => rx.push(txt(b)));
  link.send('forward 100\n');
  await run(sim, 0.3);
  assert.equal(rx.join(''), 'line=forward 100\r\n');
});

test('byte and char arrays end to end (BUFFER_ARGS): udp.read cuts at the buffer, client.read / readBytes / readBytesUntil, SerialBT.readBytesUntil, deserializeJson(char[]), serializeJson(doc, char[], size)', async () => {
  const sim = one(`#include <WiFi.h>
#include <WiFiUdp.h>
#include <ArduinoJson.h>
#include <BluetoothSerial.h>
BluetoothSerial SerialBT;
WiFiUDP udp;
WiFiServer tcp(23);
uint8_t small[4];
uint8_t bin[8];
char word5[6];
char json[24];
char pretty[64];
char cmd[16];
void setup() {
  Serial.begin(115200);
  SerialBT.begin("BufBot");
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  udp.begin(4210); tcp.begin();
}
void loop() {
  if (udp.parsePacket()) {
    int n = udp.read(small, sizeof(small));
    Serial.print("udp "); Serial.print(n); Serial.print(" "); Serial.print(small[0]); Serial.print(" "); Serial.print(small[3]);
    Serial.print(" left "); Serial.println(udp.available());
  }
  WiFiClient c = tcp.available();
  if (c) {
    while (c.connected() && c.available() < 13) delay(1);
    int n = c.read(bin, 3);
    Serial.print("bin "); Serial.print(n); Serial.print(" "); Serial.print(bin[0]); Serial.print(","); Serial.print(bin[1]); Serial.print(","); Serial.println(bin[2]);
    size_t k = c.readBytes(word5, 5);
    word5[k] = 0;
    Serial.print("word "); Serial.println(word5);
    size_t m = c.readBytesUntil('}', cmd, sizeof(cmd) - 1);
    cmd[m] = '}'; cmd[m + 1] = 0;
    JsonDocument in;
    DeserializationError err = deserializeJson(in, cmd);
    Serial.print("json in "); Serial.print(err.c_str()); Serial.print(" "); Serial.println((int)in["v"]);
    JsonDocument doc;
    doc["speed"] = 1234;
    doc["name"] = "a long robot name";
    size_t w = serializeJson(doc, json, sizeof(json));
    Serial.print("json "); Serial.print(w); Serial.print(" "); Serial.println(json);
    JsonDocument small2;
    small2["a"] = 1;
    serializeJsonPretty(small2, pretty);
    Serial.print("pretty "); Serial.println(strlen(pretty));
    c.stop();
  }
  if (SerialBT.available()) {
    size_t n = SerialBT.readBytesUntil('\\n', cmd, sizeof(cmd) - 1);
    cmd[n] = 0;
    Serial.print("bt "); Serial.print(n); Serial.print(" "); Serial.println(cmd);
  }
}`);
  await run(sim, 3.5);
  await joinLab(sim);
  const ip = ipOf(sim, 'e');
  sim.net.phone.udp.send(ip, 4210, Uint8Array.from([7, 8, 9, 10, 11, 12]));
  await run(sim, 0.3);
  const link = await settle(sim, sim.net.phone.tcp(ip, 23));
  link.send(Uint8Array.from([1, 2, 255]));
  link.send('hello{"v":42}');
  await run(sim, 0.5);
  const bt = await settle(sim, sim.net.phone.bt.connect(btFind(sim, 'BufBot').id));
  bt.send('forward 100\n');
  await run(sim, 0.5);
  const out = serial(sim);
  assert.match(out, /udp 4 7 10 left 2\r\n/, 'a 6-byte datagram into uint8_t[4]: 4 read, 2 left');
  assert.match(out, /bin 3 1,2,255\r\n/);
  assert.match(out, /word hello\r\n/);
  assert.match(out, /json in Ok 42\r\n/, 'deserializeJson reads the char[] that readBytesUntil filled');
  assert.match(out, /json 23 \{"speed":1234,"name":"a\r\n/, 'serializeJson(doc, char[24], 24) writes 23 characters and the terminating zero');
  assert.match(out, /pretty 14\r\n/, 'serializeJsonPretty: {, CRLF, two spaces, "a": 1, CRLF, }');
  assert.match(out, /bt 11 forward 100\r\n/);
  assert.deepEqual(bad(sim), []);
});

test('captive portal: DNSServer on the hotspot sends every name to the board; LabNet still knows no internet names', async () => {
  const sim = one(`#include <WiFi.h>
#include <DNSServer.h>
#include <WebServer.h>
DNSServer dnsServer;
WebServer server(80);
void setup() {
  WiFi.mode(WIFI_AP);
  WiFi.softAP("RobotSetup");
  dnsServer.setErrorReplyCode(DNSReplyCode::NoError);
  dnsServer.start(53, "*", WiFi.softAPIP());
  server.onNotFound([]() { server.send(200, "text/html", "<h1>Robot setup</h1>" + server.hostHeader()); });
  server.begin();
}
void loop() { dnsServer.processNextRequest(); server.handleClient(); }`);
  await run(sim, 0.5);
  assert.equal((await settle(sim, sim.net.phone.wifi.join('RobotSetup', ''))).ok, true);
  const r = await settle(sim, sim.net.phone.http('http://example.com/generate_204'));
  assert.equal(r.status, 200);
  assert.equal(r.body, '<h1>Robot setup</h1>example.com');
  assert.equal(sim.events.filter(e => /phone joined/i.test(e.msg)).length, 1, 'one log line for joining a hotspot');
  sim.net.phone.wifi.leave();
  await joinLab(sim);
  const lab = await settle(sim, sim.net.phone.http('http://example.com/'));
  assert.match(lab.error, /internet, which is not simulated/);
});

test('a delay() in loop() that keeps server.handleClient() waiting is explained once', async () => {
  const sim = one(`#include <WiFi.h>
#include <WebServer.h>
WebServer server(80);
void setup() {
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  server.on("/", []() { server.send(200, "text/plain", "hi"); });
  server.begin();
}
void loop() { server.handleClient(); delay(1000); }`);
  await run(sim, 3.5);
  await joinLab(sim);
  for (let i = 0; i < 2; i++) assert.equal((await settle(sim, sim.net.phone.http(`http://${ipOf(sim, 'e')}/`))).body, 'hi');
  const hints = sim.events.filter(e => /delay\(\) in loop\(\) makes the web page slow/.test(e.msg));
  assert.equal(hints.length, 1);
  assert.match(hints[0].msg, /server\.handleClient\(\)/);
});

test('ESP-NOW mission: quick presses between two once-a-second checks still count (the mission samples every substep)', async () => {
  const m = WIRELESS_MISSIONS.find(x => x.id === 'wl-04');
  const sim = boot(m.solution);
  const check = () => m.check(sim, m.solution);
  await run(sim, 2); check();
  // two quick presses (0.2 s) and releases (0.3 s), all inside one second: the app's next check comes after them
  for (let i = 0; i < 2; i++) {
    sim.setEnv('btn', 'pressed', true); await run(sim, 0.2);
    sim.setEnv('btn', 'pressed', false); await run(sim, 0.3);
  }
  const st = check();
  assert.equal(st.pass, true, JSON.stringify(st));
  assert.equal(st.stars, 3, JSON.stringify(st));
  // the sampler lets go once the mission is no longer checked (left), and comes back with the next check
  const steps = () => sim.listeners.get('step')?.size || 0;
  assert.equal(steps(), 1);
  await run(sim, 4);
  assert.equal(steps(), 0);
  check();
  assert.equal(steps(), 1);
});

test('ESP-NOW: a frame sent before the receiver is up fails once with an honest note, not a channel mismatch', async () => {
  const rx = `#include <esp_now.h>
#include <WiFi.h>
void onRecv(const uint8_t *mac, const uint8_t *data, int len) { Serial.print("got "); Serial.println(data[0]); }
void setup() { Serial.begin(115200); delay(400); WiFi.mode(WIFI_STA); esp_now_init(); esp_now_register_recv_cb(onRecv); }
void loop() {}`;
  const tx = `#include <esp_now.h>
#include <WiFi.h>
uint8_t peerMac[] = {${macFor('b', 'esp32').split(':').map(h => '0x' + h).join(', ')}};
esp_now_peer_info_t peer;
uint8_t n = 0;
void onSent(const uint8_t *mac, esp_now_send_status_t status) { Serial.println(status == ESP_NOW_SEND_SUCCESS ? "sent ok" : "sent FAIL"); }
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  esp_now_init();
  esp_now_register_send_cb(onSent);
  memcpy(peer.peer_addr, peerMac, 6);
  esp_now_add_peer(&peer);
}
void loop() { n++; esp_now_send(peerMac, &n, 1); delay(250); }`;
  const sim = boot(proj([['a', 'esp32'], ['b', 'esp32']], [], { a: tx, b: rx }));
  await run(sim, 2);
  assert.match(serial(sim, 'a'), /sent FAIL[\s\S]*sent ok/, 'the first frame fails, later ones get through');
  assert.match(serial(sim, 'b'), /got \d+/);
  const notes = sim.events.filter(e => /ESP.NOW/.test(e.msg)).map(e => `${e.level}: ${e.msg}`);
  assert.equal(notes.length, 1, notes.join('\n'));
  assert.match(notes[0], /^info: ESP‑NOW: b was not ready yet \(still starting up\)/);
  assert.doesNotMatch(notes.join(' '), /channel/);
});

test('the cars in the wireless examples and missions carry every part wired to them (no wire pulls tight when they drive)', () => {
  const projects = [...WIRELESS_EXAMPLES.map(e => [e.id, e.project]), ...WIRELESS_MISSIONS.flatMap(m => [[`${m.id} starter`, m.starter], [`${m.id} solution`, m.solution]])];
  let cars = 0;
  for (const [name, p] of projects) {
    const kits = p.devices.filter(d => isMovingKit(d.type)).map(d => d.id);
    if (!kits.length) continue;
    cars++;
    const riders = ridersOf(p), carrier = id => (kits.includes(id) ? id : riders.get(id) || null);
    for (const w of p.wires) {
      assert.equal(carrier(w.a.dev), carrier(w.b.dev), `${name}: ${w.a.dev}.${w.a.pin} → ${w.b.dev}.${w.b.pin} joins a part on the car to one left on the bench`);
    }
    // and they sit wholly on the 2WD car's acrylic plate (between the wheels: beside a wheel a part is drawn on the
    // floor), clear of its pin strips, without overlapping each other. Boxes follow each part's rotation.
    const box = d => {
      const [w, l] = MODULE[d.type].size, turned = ((d.pose.rot || 0) / 90) % 2 !== 0;
      const [bw, bl] = turned ? [l, w] : [w, l];
      return { x0: d.pose.x - bw / 2, x1: d.pose.x + bw / 2, z0: d.pose.z - bl / 2, z1: d.pose.z + bl / 2 };
    };
    const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
    const on = [...riders].filter(([id]) => !p.devices.find(d => d.id === id).mount).map(([id, kit]) => [p.devices.find(d => d.id === id), p.devices.find(d => d.id === kit)]);
    for (const [d, kit] of on) {
      assert.equal(kit.type, 'car_2wd', `${name}: the plate below is the 2WD car's`);
      assert.equal(kit.pose.rot || 0, 0, `${name}: the car starts facing −z`);
      const P = { ...MODULE.car_2wd.props, ...kit.props };
      const strips = [['left motor', -41.5, -38.5, 43, 49], ['right motor', 38.5, 41.5, 43, 49],
        ...(P.sonar !== false ? [['sonar', -6, 6, -36, -32]] : []), ...(P.lineSensors !== false ? [['line sensor', -7.5, 7.5, 52, 56]] : [])];
      const a0 = box(d), a = { x0: a0.x0 - kit.pose.x, x1: a0.x1 - kit.pose.x, z0: a0.z0 - kit.pose.z, z1: a0.z1 - kit.pose.z };
      assert.ok(a.x0 >= -72 && a.x1 <= 72 && a.z0 >= -68.5 && a.z1 <= 68.5, `${name}: ${d.id} sits wholly on the plate (|x| ≤ 71, |z| ≤ 67.5): ${JSON.stringify(a)}`);
      for (const [n, x0, x1, z0, z1] of strips) assert.ok(!hit(a, { x0, x1, z0, z1 }), `${name}: ${d.id} leaves the ${n} pin strip free`);
      for (const [e] of on) assert.ok(d === e || !hit(a0, box(e)), `${name}: ${d.id} and ${e.id} overlap`);
    }
  }
  assert.ok(cars >= 4, 'web car, RC car, ESP-NOW car and the car mission');
});

// ---------------------------------------------------------------- the phone's link hub and pages, with the real radio world
const TCP_ECHO = `#include <WiFi.h>
WiFiServer tcp(23);
WiFiClient client;
void setup() {
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  tcp.begin();
}
void loop() {
  if (!client || !client.connected()) client = tcp.available();
  while (client && client.available()) client.write(client.read());
}`;

test('phone hub: a dropped TCP link names the board, not its address; Reconnect only while that board is on the bench', async () => {
  const p = proj([['e', 'esp32']], [], { e: TCP_ECHO });
  p.devices[0].label = 'WebBot';
  const sim = boot(p);
  await run(sim, 4);
  await joinLab(sim);
  const ip = ipOf(sim, 'e');
  const hub = new PhoneHub(sim.net, () => sim.time);
  assert.equal(await settle(sim, hub.connectTcp(ip, 23)), true, hub.error);
  assert.equal(hub.link.board, 'WebBot');
  // the board restarts (Reset, an upload): the drop names it
  sim.restart(sim.devices.get('e'), 'reset', 'reset');
  await run(sim, 0.05);
  assert.equal(hub.link, null);
  assert.match(hub.error, /^WebBot restarted \(Reset, a new upload or a power dip\)/);
  assert.doesNotMatch(hub.error, /192\.168/);
  assert.equal(hub.gone, false);
  assert.equal(hub.reconnectTo, `${ip}:23`);
  await run(sim, 4);                                       // its sketch is back on LabNet
  assert.equal(await settle(sim, hub.reconnect()), true, hub.error);
  // the board leaves the bench: no Reconnect that cannot work, and the link bar says why
  sim.update({ ...p, devices: [] });
  await run(sim, 0.05);
  assert.equal(hub.link, null);
  assert.match(hub.error, /^WebBot was removed from the bench\./);
  assert.equal(hub.gone, true);
  assert.equal(hub.reconnectTo, null);
  assert.match(hub.problem, /^WebBot isn’t on the bench any more\. Tap Connect/);
  // the same board back on the bench (same id and type): Reconnect is offered again
  sim.update(structuredClone(p));
  assert.equal(hub.gone, false);
  assert.equal(hub.reconnectTo, `${ip}:23`);
});

test('phone hub: opening another design ends a Bluetooth module\'s link as a new design, and Reconnect goes with the module', async () => {
  const rc = WIRELESS_EXAMPLES.find(e => e.id === 'bt-rc-car').project;
  const sim = boot(rc);
  await run(sim, 1.5);
  const dev = btFind(sim, 'RC-Car');
  assert.equal((await settle(sim, sim.net.phone.bt.pair(dev.id, '1234'))).ok, true);
  const hub = new PhoneHub(sim.net, () => sim.time);
  assert.equal(await settle(sim, hub.connectBt(dev)), true, hub.error);
  const other = proj([['e', 'esp32']], [], { e: 'void setup() {}\nvoid loop() {}' });
  sim.load(structuredClone(other));
  assert.equal(hub.link, null);
  assert.match(hub.error, /simulation started again/, 'a new design, not "RC-Car restarted"');
  assert.equal(hub.gone, true, 'no HC-05 in the new design');
  assert.equal(hub.reconnectTo, null);
  assert.match(hub.problem, /isn’t on the bench any more/);
  sim.load(structuredClone(rc));                         // the RC car again: its HC-05 is back
  assert.equal(hub.gone, false);
  assert.equal(hub.reconnectTo, 'RC-Car');
});

test('phone hub: a WebSocket to a board (and so an event stream, the same connection) ends at once when another design is opened or the board is removed, even with the simulation stopped', async () => {
  const car = WIRELESS_EXAMPLES.find(e => e.id === 'wifi-web-car').project;
  const sim = boot(car);
  await run(sim, 4);
  await joinLab(sim);
  const ip = ipOf(sim, 'esp');
  const hub = new PhoneHub(sim.net, () => sim.time);
  assert.equal(await settle(sim, hub.connectWs(`ws://${ip}/ws`)), true, hub.error);
  assert.equal(hub.link.board, sim.devices.get('esp').label);
  sim.stop();                                            // what Load does first: nothing runs while it swaps designs
  sim.load(structuredClone(proj([['e', 'esp32']], [], { e: TCP_ECHO })));
  assert.equal(hub.link, null, 'the link ends now, not at the next Run');
  assert.match(hub.error, /simulation started again/);
  assert.equal(hub.gone, true);
  assert.equal(hub.reconnectTo, null);
  // removed from the bench (sim.update) while stopped: the same
  const sim2 = boot(car);
  await run(sim2, 4);
  await joinLab(sim2);
  const hub2 = new PhoneHub(sim2.net, () => sim2.time);
  assert.equal(await settle(sim2, hub2.connectWs(`ws://${ipOf(sim2, 'esp')}/ws`)), true, hub2.error);
  sim2.stop();
  sim2.update({ ...car, devices: car.devices.filter(d => d.id !== 'esp' && d.mount?.dev !== 'esp'), wires: car.wires.filter(w => w.a.dev !== 'esp' && w.b.dev !== 'esp') });
  assert.equal(hub2.link, null);
  assert.match(hub2.error, /was removed from the bench/);
  assert.equal(hub2.reconnectTo, null);
  // a board that only restarts still closes after the network's delay, while the simulation runs
  const sim3 = boot(car);
  await run(sim3, 4);
  await joinLab(sim3);
  const ws = await settle(sim3, sim3.net.phone.ws(`ws://${ipOf(sim3, 'esp')}/ws`));
  let why = null;
  ws.onClose(w => { why = w; });
  sim3.restart(sim3.devices.get('esp'), 'reset', 'reset');
  assert.equal(why, null, 'not at once');
  await run(sim3, 0.05);
  assert.equal(why, 'reset');
});

test('phone browser: a page whose board left the bench stops reconnecting after a few tries; a restarting board does not count', async () => {
  const car = WIRELESS_EXAMPLES.find(e => e.id === 'wifi-web-car').project;
  const sim = boot(car);
  await run(sim, 4);
  await joinLab(sim);
  const page = await settle(sim, sim.net.phone.http('http://webcar.local/'));
  assert.equal(page.status, 200);
  assert.equal(page.dev, 'esp', 'the phone knows which board served the page');
  const devType = sim.devices.get(page.dev).type;
  let wsCalls = 0, goneCalls = 0;
  const phone = { ...sim.net.phone, ws: url => { wsCalls++; return sim.net.phone.ws(url); }, http: r => sim.net.phone.http(r) };
  const replies = [];
  const bridge = createFrameBridge({
    phone, url: 'http://webcar.local/', post: m => replies.push(m), navigate() {},
    gone: () => { const d = sim.devices.get(page.dev); return !d || d.type !== devType; },
    onGone: () => goneCalls++,
  });
  let id = 0;
  const open = async () => { const n = ++id; bridge.handle({ t: 'ws-open', id: n, url: '/ws' }); await run(sim, 0.5); return replies.filter(r => r.id === n).map(r => r.t); };
  assert.deepEqual(await open(), ['ws-open']);
  // the board restarts: the socket closes and tries while it boots fail, but the board is still there
  sim.restart(sim.devices.get('esp'), 'reset', 'reset');
  await run(sim, 0.05);
  assert.ok(replies.some(r => r.t === 'ws-close' && r.id === 1));
  for (let i = 0; i < GONE_TRIES + 1; i++) assert.deepEqual(await open(), ['ws-close']);
  assert.equal(goneCalls, 0, 'a restarting board is not gone');
  await run(sim, 4);
  assert.deepEqual(await open(), ['ws-open'], 'back after the restart');
  // another design is opened: the page keeps retrying, then the phone stops it with a clear reason
  sim.load(structuredClone(proj([['e', 'esp32']], [], { e: TCP_ECHO })));
  sim.compile(); sim.start();
  await run(sim, 0.1);
  for (let i = 0; i < GONE_TRIES; i++) assert.deepEqual(await open(), ['ws-close']);
  assert.equal(goneCalls, 1);
  assert.equal(bridge.stopped, true);
  const calls = wsCalls;
  bridge.handle({ t: 'ws-open', id: ++id, url: '/ws' });
  assert.deepEqual(replies.at(-1), { t: 'ws-close', id, code: 1006, error: GONE_ERROR }, 'refused at once');
  bridge.handle({ t: 'http', id: ++id, url: '/state' });
  assert.deepEqual(replies.at(-1), { t: 'http', id, ok: false, error: GONE_ERROR });
  bridge.handle({ t: 'sse-open', id: ++id, url: '/events' });
  assert.deepEqual(replies.at(-1), { t: 'sse-error', id, fatal: true }, 'an EventSource is told not to retry');
  await run(sim, 0.5);
  assert.equal(wsCalls, calls, 'no more network attempts');
  assert.equal(goneCalls, 1, 'told once');
  bridge.dispose();
});

// ---------------------------------------------------------------- what the phone remembers across reloads
// The lab's controller, as far as the phone's memory goes: setPhoneConfig merges into project.phone, and the autosave
// keeps the project as JSON (a reload reads it back).
const fakeLab = project => ({ project, setPhoneConfig(patch) { this.project = { ...this.project, phone: { ...(this.project.phone || {}), ...structuredClone(patch) } }; } });
const reloadOf = lab => JSON.parse(JSON.stringify(lab.project));

test('phone memory: a paired module stays paired after a reload (no PIN again), and the phone joins a known network by itself while the simulation runs', async () => {
  const car = WIRELESS_EXAMPLES.find(e => e.id === 'bt-rc-car').project;
  const sim = boot(car);
  const lab = fakeLab(structuredClone(car));
  await run(sim, 1.5);
  const rc = btFind(sim, 'RC-Car');
  assert.ok(rc.needsPin && !rc.paired);
  assert.equal((await settle(sim, sim.net.phone.bt.pair(rc.id, '1234'))).ok, true);
  await joinLab(sim);
  assert.equal(rememberPhone(sim.net, lab), true, 'saved in the project');
  assert.equal(rememberPhone(sim.net, lab), false, 'nothing new to save');
  const saved = appConfig(lab.project.phone, 'settings');
  assert.deepEqual(saved.known, { LabNet: 'robotics123' });
  assert.equal(saved.lastWifi, 'LabNet');
  assert.deepEqual(Object.keys(saved.paired), [rc.id]);
  assert.equal(saved.paired[rc.id].name, 'RC-Car');

  // the page is reloaded: a new simulation of the saved project
  const again = boot(reloadOf(lab));
  assert.equal(again.net.phone.wifi.status.connected, false);
  const row = btFind(again, 'RC-Car') || again.net.phone.bt.scan().find(d => d.id === rc.id);
  assert.equal(row.paired, true, 'listed as paired, even before the module is up');
  await run(again, 1.5);
  assert.equal(btFind(again, 'RC-Car').paired, true);
  const link = await settle(again, again.net.phone.bt.connect(rc.id));
  assert.equal(link.kind, 'spp', 'connects without asking for the PIN again');
  link.close();
  // Wi‑Fi: the phone joins LabNet by itself within a few seconds of running (and says so in the log)
  await until(again, () => again.net.phone.wifi.status.connected, 5, 'the auto-join');
  assert.equal(again.net.phone.wifi.status.ssid, 'LabNet');
  assert.ok(again.events.some(e => /The phone joined "LabNet" again/.test(e.msg)));
  assert.equal(rememberPhone(again.net, fakeLab(reloadOf(lab))), false, 'the reloaded phone remembers what was saved');

  // leaving by hand keeps it off until the user joins again
  again.net.phone.wifi.leave();
  await run(again, 5);
  assert.equal(again.net.phone.wifi.status.connected, false, 'no auto-join after leaving by hand');
  await joinLab(again);
  // forgetting a network: no auto-join to it, and it is gone from the saved settings
  const lab2 = fakeLab(reloadOf(lab));
  again.net.phone.wifi.forget('LabNet');
  assert.equal(again.net.phone.wifi.status.connected, false);
  rememberPhone(again.net, lab2);
  assert.deepEqual(appConfig(lab2.project.phone, 'settings').known, {});
  assert.equal(appConfig(lab2.project.phone, 'settings').lastWifi, null);
  // forgetting the module: it asks for the PIN again
  again.net.phone.bt.unpair(rc.id);
  rememberPhone(again.net, lab2);
  assert.deepEqual(appConfig(lab2.project.phone, 'settings').paired, {});
  assert.equal(btFind(again, 'RC-Car').paired, false);
});

test('phone memory: no auto-join while the simulation is stopped; a board hotspot is joined again when it comes back; a wrong saved password is tried once', async () => {
  const ap = `#include <WiFi.h>
void setup() { WiFi.softAP("RoboAP", "12345678"); }
void loop() { delay(10); }`;
  const withPhone = settings => { const p = proj([['e', 'esp32']], [], { e: ap }); p.phone = { settings }; return p; };
  const sim = createRoboticsSim();
  sim.load(withPhone({ known: { LabNet: 'robotics123', RoboAP: '12345678' }, lastWifi: 'RoboAP' }));
  sim.compile();
  assert.equal(sim.net.phone.wifi.known.RoboAP, '12345678', 'known from the saved project');
  assert.equal(sim.net.phone.wifi.lastWifi, 'RoboAP');
  sim.step(0.5);
  assert.equal(sim.net.phone.wifi.status.connecting || sim.net.phone.wifi.status.connected, false, 'nothing happens while stopped');
  sim.start();
  await until(sim, () => sim.net.phone.wifi.status.connected, 6, 'joining the hotspot');
  assert.equal(sim.net.phone.wifi.status.ssid, 'RoboAP', 'the last network, still starting up, comes first (LabNet is known too)');
  // the board restarts after a while: the hotspot goes away and comes back, and the phone joins it again (not LabNet)
  await run(sim, 6);
  assert.equal(sim.net.phone.wifi.status.ssid, 'RoboAP', 'stays on the hotspot');
  sim.restart(sim.devices.get('e'), 'reset', 'reset');
  await run(sim, 0.1);
  assert.equal(sim.net.phone.wifi.status.connected, false, 'dropped while the board restarts');
  await until(sim, () => sim.net.phone.wifi.status.connected || sim.net.phone.wifi.status.connecting, 8, 'joining again');
  await until(sim, () => sim.net.phone.wifi.status.connected, 4, 'joined again');
  assert.equal(sim.net.phone.wifi.status.ssid, 'RoboAP');
  // a hotspot that does not come back: after a few seconds the phone joins another network it knows
  const quiet = createRoboticsSim();
  const noAp = withPhone({ known: { LabNet: 'robotics123', RoboAP: '12345678' }, lastWifi: 'RoboAP' });
  noAp.code.e = 'void setup() {}\nvoid loop() { delay(10); }';
  quiet.load(noAp); quiet.compile(); quiet.start();
  await run(quiet, 3);
  assert.equal(quiet.net.phone.wifi.status.connected || quiet.net.phone.wifi.status.connecting, false, 'waits for the last network first');
  await until(quiet, () => quiet.net.phone.wifi.status.connected, 7, 'joining LabNet instead');
  assert.equal(quiet.net.phone.wifi.status.ssid, 'LabNet');

  // a saved network that refuses the phone (the password changed) is tried once, then left alone
  const other = createRoboticsSim();
  other.load(withPhone({ known: { LabNet: 'wrong-pass' }, lastWifi: 'LabNet' }));
  other.compile(); other.start();
  let busy = 0;
  for (let k = 0; k < 100; k++) { await run(other, 0.1); if (other.net.phone.wifi.status.connecting) busy++; }
  assert.equal(other.net.phone.wifi.status.connected, false);
  assert.equal(other.net.wifi.station('phone').reason, 'password');
  assert.ok(busy >= 20 && busy <= 32, `one try of about 2.5–3 s, not one after another (${busy / 10} s spent joining)`);
  // joining by hand with the right password works, and replaces the saved one
  await joinLab(other);
  assert.equal(other.net.phone.wifi.known.LabNet, 'robotics123');
});

test('sliders: after the arm restarts, "Send all" puts every joint back where the sliders are', async () => {
  const sim = boot(WIRELESS_EXAMPLES.find(e => e.id === 'ble-arm').project);
  await run(sim, 1.5);
  const hub = new PhoneHub(sim.net, () => sim.time);
  const arm = btFind(sim, 'RoboArm');
  assert.ok(await settle(sim, hub.connectBt(arm)));
  const cfg = slidersConfig({ preset: 'arm_4dof', sliders: [{ name: 'Base', key: 'B', min: 0, max: 180, value: 29 }, { name: 'Shoulder', key: 'S', min: 0, max: 180, value: 120 }, { name: 'Elbow', key: 'E', min: 0, max: 180, value: 60 }, { name: 'Gripper', key: 'G', min: 30, max: 120, value: 100 }] });
  const ang = j => sim.devices.get('arm/' + j).phys.angle;
  assert.ok(hub.send(slidersAllMessage(cfg)));
  await run(sim, 3);
  assert.ok(Math.abs(ang('BASE') - 29) < 5, `base at ${ang('BASE')}`);
  // Reset: the sketch starts again with every joint at 90 (the gripper at 60), while the sliders still say 29…
  sim.restart(sim.devices.get('esp'), 'reset', 'reset');
  await run(sim, 3);
  assert.ok(Math.abs(ang('BASE') - 90) < 5, `base back at ${ang('BASE')} after the restart`);
  assert.ok(await settle(sim, hub.connectBt(btFind(sim, 'RoboArm'))), 'connect again');
  assert.ok(hub.send(slidersAllMessage(cfg)), 'one tap sends every slider');
  await run(sim, 3);
  for (const [j, want] of [['BASE', 29], ['SHOULDER', 120], ['ELBOW', 60], ['GRIP', 100]]) assert.ok(Math.abs(ang(j) - want) < 6, `${j} at ${ang(j)}, sliders at ${want}`);
  hub.disconnect();
});
