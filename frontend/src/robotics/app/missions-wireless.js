// Robotics Lab — wireless missions (WIRELESS.md). Same shape as MISSIONS:
//   { id, title, level, brief, learn, needs: [{ type, n, note }], goal, hints: [], starter, check(sim, project), solution }
// check() runs about once a second while the simulation runs (app/controller.js); it watches what the phone did
// (sim.net.phone) and what the robot did, remembering progress per run. A button press can come and go between two
// checks, so the ESP‑NOW mission also samples after every 1 ms substep (sim.on('step') through missions.js
// sampleEveryStep, the one sampler per simulation that every mission module shares). tests/robotics-wireless.test.mjs
// drives each solution from a headless phone and also checks that plausible wrong builds fail with a helpful note.
import { part, wire, project } from './examples/build.js';
import { WIRELESS_EXAMPLES } from './examples/wireless.js';
import { sampleEveryStep } from './missions.js';
import { hardwareFirst } from './missions-hardware.js';
import { macFor } from '../sim/net/util.js';

const exampleProject = id => structuredClone(WIRELESS_EXAMPLES.find(e => e.id === id).project);
const devsOf = (project, ...types) => (project?.devices || []).filter(d => types.includes(d.type));
const ESP_BOARDS = ['esp32', 'esp32c3', 'esp8266'];

// progress that lasts for one run of the simulation (a new run starts when simulated time goes back)
const RUNS = new WeakMap();
function memory(sim, missionId, fresh) {
  let all = RUNS.get(sim);
  if (!all) RUNS.set(sim, (all = {}));
  let m = all[missionId];
  if (!m || sim.tUs < m.lastT) m = all[missionId] = { ...fresh(), lastT: 0 };
  m.lastT = sim.tUs;
  return m;
}
const status = (pass, progress, notes, stars = 0) => ({ pass, progress: pass ? 1 : Math.max(0, Math.min(0.95, progress)), notes, stars: pass ? Math.max(1, stars) : 0 });
const compileError = (sim, id) => {
  const r = sim.devices.get(id)?.mcu?.compiled;
  return r && !r.ok ? r.errors?.[0]?.msg || 'The sketch does not compile.' : null;
};
// the board a part is wired to (through other parts like resistors, but not through ground wires)
function ownerBoard(prj, partId, boardIds) {
  const ground = pin => /^(GND\w*|-|V-|K)$/.test(pin);
  const seen = new Set([partId]), queue = [partId];
  while (queue.length) {
    const id = queue.shift();
    for (const w of prj.wires) {
      for (const [from, to] of [[w.a, w.b], [w.b, w.a]]) {
        if (from.dev !== id || ground(from.pin) || ground(to.pin) || seen.has(to.dev)) continue;
        if (boardIds.includes(to.dev)) return to.dev;
        seen.add(to.dev);
        queue.push(to.dev);
      }
    }
  }
  return null;
}
const phoneLinkTo = (sim, devId) => [...sim.net.phone.links].some(l => l.dev === devId && l.connected !== false)
  || [...sim.net.phone.gatts].some(g => g.dev === devId && g.connected);

// ================================================================ 1. Drive the car from your phone
const BT_CAR = exampleProject('bt-rc-car');
const starterCar = (() => {
  const p = structuredClone(BT_CAR);
  const gone = new Set(['bt', 'r1', 'r2']);
  p.devices = p.devices.filter(d => !gone.has(d.id));
  p.wires = p.wires.filter(w => !gone.has(w.a.dev) && !gone.has(w.b.dev)).map((w, i) => ({ ...w, id: 'w' + (i + 1) }));
  p.name = 'Phone-driven car (start)';
  p.code = { uno: `// The car is wired: L298N on D5/D7/D8 (left) and D6/D9/D4 (right).
// Add a Bluetooth module and make the car obey the phone's Controller ("RC car" preset):
// F = forward, B = back, L = left, R = right, S = stop.

const int ENA = 5, IN1 = 7, IN2 = 8;    // left motor
const int ENB = 6, IN3 = 9, IN4 = 4;    // right motor

void motor(int en, int a, int b, int s) {   // s: -255 … 255
  digitalWrite(a, s > 0 ? HIGH : LOW);
  digitalWrite(b, s < 0 ? HIGH : LOW);
  analogWrite(en, abs(s));
}
void drive(int left, int right) {
  motor(ENA, IN1, IN2, left);
  motor(ENB, IN3, IN4, right);
}

void setup() {
  pinMode(ENA, OUTPUT); pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT);
  pinMode(ENB, OUTPUT); pinMode(IN3, OUTPUT); pinMode(IN4, OUTPUT);
  drive(0, 0);
}

void loop() {
  // read one command letter from the Bluetooth module and call drive(…)
}
` };
  return p;
})();

const carMission = {
  id: 'wl-01', title: 'Drive the car from your phone', level: 'intermediate',
  brief: 'The car is built, but it only listens to its sketch. Give the Uno a Bluetooth serial module so you can drive it from the phone\'s Controller.',
  learn: 'A second serial port with SoftwareSerial, pairing with a PIN, a one-letter command protocol with a stop command, and why a 5 V Uno needs a voltage divider into a 3.3 V module\'s RXD.',
  needs: [
    { type: 'hc05', n: 1, note: 'HC‑05 or HC‑06 Bluetooth serial module (PIN 1234)' },
    { type: 'resistor', n: 2, note: '1 kΩ and 2 kΩ: a divider from the Uno\'s TX pin to the module\'s RXD' },
  ],
  goal: 'Pair with the module, then from the phone drive at least 30 cm forward, turn at least 45°, and stop with S.',
  hints: [
    'Put the module and its resistors on the car\'s chassis, next to the Uno, so they ride along when the car drives.',
    'Wire the module\'s VCC to 5V and GND to GND. Its TXD goes straight to the Uno pin you read from (for example D10).',
    'The Uno\'s TX pin (for example D11) gives 5 V, but the module\'s RXD is a 3.3 V input: D11 → 1 kΩ → RXD, and RXD → 2 kΩ → GND.',
    'SoftwareSerial bt(10, 11); then bt.begin(9600); — the HC‑05\'s data mode runs at 9600 baud.',
    'In loop(): if (bt.available()) { char c = bt.read(); … } and a switch on F, B, L, R and S.',
    'On the phone: Settings → Bluetooth → pair (PIN 1234), then Controller → "RC car".',
  ],
  starter: starterCar,
  solution: BT_CAR,
  check(sim, prj) {
    const mods = devsOf(prj, 'hc05', 'hc06', 'hm10');
    const car = devsOf(prj, 'car_2wd', 'car_4wd')[0];
    const notes = [];
    if (!car) return status(false, 0, ['The mission needs the robot car: put the starter project back (Missions → restart).']);
    if (!mods.length) return status(false, 0.05, ['Add a Bluetooth serial module (HC‑05 or HC‑06) and wire it to the Uno.']);
    const bt = mods[0];
    const err = compileError(sim, devsOf(prj, 'uno', 'nano', 'mega')[0]?.id);
    if (err) return status(false, 0.1, [`The sketch does not compile: ${err}`]);
    const m = memory(sim, 'wl-01', () => ({ pose: null, fwd: 0, back: 0, turn: 0, stopped: false, rx5v: false, still: 0 }));
    const dev = sim.devices.get(bt.id), carDev = sim.devices.get(car.id);
    if (dev?.state?._flags?.rx5v) m.rx5v = true;
    const linked = phoneLinkTo(sim, bt.id);
    const pose = carDev?.phys?.pose;
    if (pose) {
      if (m.pose && linked) {
        const dx = pose.x - m.pose.x, dz = pose.z - m.pose.z;
        const h = (m.pose.heading * Math.PI) / 180;
        const along = -(dx * Math.sin(h) + dz * Math.cos(h));          // heading 0 drives towards −z
        if (along > 0) m.fwd += along; else m.back -= along;
        m.turn += Math.abs(pose.heading - m.pose.heading);
        const quiet = Math.hypot(dx, dz) < 0.5 && Math.abs(pose.heading - m.pose.heading) < 0.2;
        m.still = quiet ? m.still + 1 : 0;
        if (m.fwd >= 300 && m.turn >= 45 && m.still >= 3) m.stopped = true;
      }
      m.pose = { ...pose };
    }
    if (!sim.net.phone.paired.size && !linked) notes.push('Pair the phone with the module: Settings → Bluetooth (PIN 1234).');
    else if (!linked) notes.push('Connect to the module from the phone (Controller or Terminal), then press the buttons.');
    if (linked && m.fwd < 300) notes.push(`Drive forward: ${Math.round(m.fwd / 10)} of 30 cm so far.`);
    if (linked && m.turn < 45) notes.push(`Turn left or right: ${Math.round(m.turn)}° of 45° so far.`);
    if (m.fwd >= 300 && m.turn >= 45 && !m.stopped) notes.push('Now stop the car with S (release the buttons).');
    if (m.rx5v) notes.push(`The ${bt.label || 'module'}'s RXD gets 5 V straight from the Uno: its input is 3.3 V and it can fail. Put a divider in that wire: Uno TX → 1 kΩ → RXD, and RXD → 2 kΩ → GND.`);
    const pass = m.stopped && !m.rx5v;
    const progress = 0.2 + (linked || m.fwd > 0 ? 0.2 : 0) + Math.min(1, m.fwd / 300) * 0.25 + Math.min(1, m.turn / 45) * 0.2 + (m.stopped ? 0.15 : 0);
    if (pass) notes.push(m.back >= 100 ? 'Great driving — forward, turning, reversing and stopping all work.' : 'It works! For the third star, reverse at least 10 cm with B.');
    return status(pass, progress, notes, m.back >= 100 ? 3 : 2);
  },
};

// ================================================================ 2. Web dashboard for the distance sensor
const SONAR_CODE = `// Distance dashboard: an ESP32 measures with an HC-SR04 and serves a page that updates itself.
// On the phone: join LabNet, open http://sonar.local in the Browser.
#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>

const int TRIG = 19, ECHO = 18;     // ECHO comes through a 1 kΩ / 2 kΩ divider (5 V → 3.3 V)
WebServer server(80);
float distanceCm = 0;

const char PAGE[] PROGMEM = R"rawliteral(
<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Distance</title>
<style>body{font-family:sans-serif;text-align:center;padding:24px} #d{font-size:64px;font-weight:bold}</style></head>
<body><h1>Distance</h1><div><span id="d">--</span> cm</div>
<script>
  async function update() {
    try {
      const r = await fetch('/distance');
      const j = await r.json();
      document.getElementById('d').textContent = j.cm.toFixed(1);
    } catch (e) {}
  }
  setInterval(update, 500);
  update();
</script></body></html>
)rawliteral";

float measureCm() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  unsigned long us = pulseIn(ECHO, HIGH, 30000);   // no echo within 30 ms: nothing in range
  return us == 0 ? -1 : us / 58.0;
}

void handleRoot() { server.send_P(200, "text/html", PAGE); }
void handleDistance() { server.send(200, "application/json", "{\\"cm\\":" + String(distanceCm, 1) + "}"); }

void setup() {
  Serial.begin(115200);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  WiFi.begin("LabNet", "robotics123");
  while (WiFi.status() != WL_CONNECTED) delay(250);
  Serial.print("Open http://sonar.local or http://");
  Serial.println(WiFi.localIP());
  MDNS.begin("sonar");
  server.on("/", handleRoot);
  server.on("/distance", handleDistance);
  server.begin();
}

unsigned long lastPing = 0;
void loop() {
  server.handleClient();
  if (millis() - lastPing > 100) {         // measure 10 times a second, between requests
    lastPing = millis();
    float d = measureCm();
    if (d > 0) distanceCm = d;
  }
}
`;
const sonarSolution = project({
  name: 'Distance dashboard',
  parts: [
    part('esp', 'esp32', -120, 0, { label: 'ESP32' }),
    part('sonar', 'hcsr04', 80, -40, { label: 'HC-SR04' }),
    part('r1', 'resistor', 40, 60, { props: { R: 1000 }, label: '1 kΩ' }),
    part('r2', 'resistor', 40, 100, { props: { R: 2000 }, label: '2 kΩ' }),
  ],
  wires: [
    wire('esp.VIN', 'sonar.VCC', 'red'), wire('esp.GND1', 'sonar.GND', 'black'),
    wire('esp.GPIO19', 'sonar.TRIG', 'yellow'),
    wire('sonar.ECHO', 'r1.1', 'green'), wire('r1.2', 'esp.GPIO18', 'green'), wire('esp.GPIO18', 'r2.1', 'green'), wire('r2.2', 'esp.GND2', 'black'),
  ],
  code: { esp: SONAR_CODE },
});
const sonarStarter = (() => {
  const p = structuredClone(sonarSolution);
  p.name = 'Distance dashboard (start)';
  p.devices = p.devices.filter(d => d.id === 'esp' || d.id === 'sonar');
  p.wires = [];
  p.code = { esp: `// Measure with the HC-SR04 and show the distance on a web page the phone can open.
#include <WiFi.h>
#include <WebServer.h>

WebServer server(80);

void setup() {
  Serial.begin(115200);
}

void loop() {
}
` };
  return p;
})();

const dashboardMission = {
  id: 'wl-02', title: 'Web dashboard for the distance sensor', level: 'intermediate',
  brief: 'Put the ESP32 on the lab Wi‑Fi and serve a page that shows what the HC‑SR04 measures — live, on the phone.',
  learn: 'Joining Wi‑Fi, a WebServer with handlers, why loop() must call server.handleClient(), a JSON endpoint for a self-updating page, and a divider for a 5 V sensor output into a 3.3 V board.',
  needs: [
    { type: 'esp32', n: 1, note: 'ESP32 DevKit' },
    { type: 'hcsr04', n: 1, note: 'HC‑SR04 (runs on 5 V: VCC to VIN)' },
    { type: 'resistor', n: 2, note: '1 kΩ + 2 kΩ divider on ECHO' },
  ],
  goal: 'Open the board\'s page on the phone and see the right distance for two different obstacle distances (move the obstacle with the sensor\'s slider).',
  hints: [
    'WiFi.begin("LabNet", "robotics123"); then wait for WL_CONNECTED and print WiFi.localIP().',
    'server.on("/", handleRoot); server.begin(); — and server.handleClient(); in loop(), or no page ever loads.',
    'Return the distance as text or JSON: server.send(200, "application/json", "{\\"cm\\":" + String(cm, 1) + "}");',
    'Keep loop() fast: measure every 100 ms with millis() instead of delay(1000).',
    'The HC‑SR04\'s ECHO is 5 V: ECHO → 1 kΩ → GPIO18, GPIO18 → 2 kΩ → GND.',
  ],
  starter: sonarStarter,
  solution: sonarSolution,
  check(sim, prj) {
    const board = devsOf(prj, ...ESP_BOARDS, 'picow')[0], sonar = devsOf(prj, 'hcsr04')[0];
    if (!board) return status(false, 0, ['Add a Wi‑Fi board (ESP32).']);
    if (!sonar) return status(false, 0.05, ['Add the HC‑SR04 distance sensor and wire it to the board.']);
    const err = compileError(sim, board.id);
    if (err) return status(false, 0.1, [`The sketch does not compile: ${err}`]);
    const m = memory(sim, 'wl-02', () => ({ lastH: -1, good: [], json: false, echo5v: false, timeout: '' }));
    if (sim.devices.get(sonar.id)?.state?._flags?.echo5v) m.echo5v = true;
    const trueCm = (sim.devices.get(sonar.id)?.env?.distanceMm ?? 1000) / 10;
    const hist = sim.net.phone.history;
    for (const h of hist) {
      if (h.t <= m.lastH) continue;
      m.lastH = h.t;
      if (h.dev !== board.id) continue;
      if (h.error && /handleClient|answer/i.test(h.error)) m.timeout = h.error;
      if (h.status !== 200) continue;
      if (/json/.test(h.type)) m.json = true;
      const nums = (h.body.replace(/<[^>]*>/g, ' ').match(/-?\d+(\.\d+)?/g) || []).map(Number);
      // the page may show cm or mm
      if (nums.some(n => Math.abs(n - trueCm) <= 2 || Math.abs(n / 10 - trueCm) <= 2)) {
        if (!m.good.some(c => Math.abs(c - trueCm) < 5)) m.good.push(trueCm);
      }
    }
    const notes = [];
    const online = sim.net.boards.find(b => b.dev === board.id)?.wifi?.status === 'connected';
    if (!online) notes.push('The board is not on Wi‑Fi yet: WiFi.begin("LabNet", "robotics123"); and wait for WL_CONNECTED.');
    if (m.timeout) notes.push(`The phone's browser gave up: ${m.timeout}`);
    if (online && !hist.some(h => h.dev === board.id)) notes.push('On the phone: join LabNet in Settings, then open the board\'s address in the Browser.');
    if (m.good.length === 1) notes.push(`The page showed ${m.good[0].toFixed(0)} cm correctly. Now move the obstacle (the sensor's distance slider) and check the page follows.`);
    if (m.echo5v) notes.push('ECHO is a 5 V output going straight into a 3.3 V pin: add the 1 kΩ / 2 kΩ divider for the second star.');
    const pass = m.good.length >= 2;
    if (pass && !m.json) notes.push('For the third star, serve the reading as JSON (application/json) and let the page fetch it.');
    const stars = 1 + (m.echo5v ? 0 : 1) + (m.json ? 1 : 0);
    return status(pass, 0.2 + (online ? 0.25 : 0) + (hist.some(h => h.dev === board.id && h.status === 200) ? 0.2 : 0) + m.good.length * 0.15, notes, stars);
  },
};

// ================================================================ 3. Control the arm over BLE
const ARM = exampleProject('ble-arm');
const armStarter = (() => {
  const p = structuredClone(ARM);
  p.name = 'BLE arm (start)';
  p.code = { esp: `// The arm is wired to a PCA9685 (channels 0–3: base, shoulder, elbow, gripper) with its own 5 V supply.
// Make it move from the phone over Bluetooth LE: the Sliders app sends lines like "B90" (base to 90°).
#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>

Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver();

int pulseFor(int deg) { return map(deg, 0, 180, 102, 512); }   // 0.5 … 2.5 ms at 50 Hz

void setup() {
  pwm.begin();
  pwm.setPWMFreq(50);
  for (int i = 0; i < 4; i++) pwm.setPWM(i, 0, pulseFor(90));
}

void loop() {
}
` };
  return p;
})();
const JOINTS = ['BASE', 'SHOULDER', 'ELBOW', 'GRIP'];

const armMission = {
  id: 'wl-03', title: 'Control the arm over BLE', level: 'advanced',
  brief: 'Make the 4‑axis arm follow the phone\'s Sliders over Bluetooth Low Energy.',
  learn: 'A BLE GATT server (service, characteristics, callbacks, advertising), the Nordic UART UUIDs phones recognise, the 20-byte limit of one BLE write, and moving servos smoothly from a separate supply.',
  needs: [
    { type: 'esp32', n: 1, note: 'ESP32 (Classic Bluetooth and BLE) or ESP32‑C3 (BLE only)' },
    { type: 'pca9685', n: 1, note: 'servo driver' },
    { type: 'arm_4dof', n: 1, note: '4‑axis arm' },
    { type: 'psu_5v', n: 1, note: 'servo supply' },
  ],
  goal: 'Connect from the phone over BLE and move at least three joints by 20° or more with the sliders.',
  hints: [
    'Use the BLE library: #include <BLEDevice.h>, <BLEServer.h>, <BLE2902.h>. BluetoothSerial is Classic Bluetooth, which the ESP32‑C3 does not have and phones\' BLE apps cannot use.',
    'Nordic UART Service: service 6E400001-B5A3-F393-E0A9-E50E24DCCA9E, RX (phone → board, WRITE) …0002, TX (board → phone, NOTIFY) …0003.',
    'A class deriving from BLECharacteristicCallbacks with void onWrite(BLECharacteristic *c) receives every slider message.',
    'Start advertising again in onDisconnect(), or the phone cannot reconnect.',
    'Move servos a degree at a time in loop() (delay(15)) instead of jumping: gentler on the supply.',
  ],
  starter: armStarter,
  solution: ARM,
  check(sim, prj) {
    const board = devsOf(prj, 'esp32', 'esp32c3')[0], arm = devsOf(prj, 'arm_4dof', 'arm_6dof')[0];
    if (!board) return status(false, 0, ['The arm needs an ESP32 or ESP32‑C3: they have Bluetooth LE.']);
    if (!arm) return status(false, 0, ['Put the 4‑axis arm back (Missions → restart).']);
    const err = compileError(sim, board.id);
    if (err) {
      const classic = /BluetoothSerial/.test(err);
      return status(false, 0.1, [classic
        ? `BluetoothSerial is Classic Bluetooth${board.type === 'esp32c3' ? ', which the ESP32‑C3 does not have' : ''}, and the phone's Sliders talk BLE. Use BLEDevice.h with a Nordic UART service (see the hints). (${err})`
        : `The sketch does not compile: ${err}`]);
    }
    const m = memory(sim, 'wl-03', () => ({ start: null, moved: {}, brownout: false, linked: false }));
    if (sim.events.some(e => e.dev === board.id && /brownout/i.test(e.msg))) m.brownout = true;
    const linked = phoneLinkTo(sim, board.id);
    if (linked) m.linked = true;
    const angles = Object.fromEntries(JOINTS.map(j => [j, sim.devices.get(`${arm.id}/${j}`)?.phys?.angle]).filter(([, a]) => Number.isFinite(a)));
    if (!m.start) m.start = { ...angles };
    if (linked && sim.net.phone.sent.ble > 0) {
      for (const [j, a] of Object.entries(angles)) m.moved[j] = Math.max(m.moved[j] || 0, Math.abs(a - m.start[j]));
    } else if (!m.linked) m.start = { ...angles };
    const done = Object.values(m.moved).filter(d => d >= 20).length;
    const notes = [];
    if (!m.linked) notes.push('Connect from the phone: Sliders (or Terminal → BLE) and pick your board. It must advertise: BLEDevice::startAdvertising().');
    else if (done < 3) notes.push(`Move the sliders: ${done} of 3 joints have moved 20° or more.`);
    if (m.brownout) notes.push('The board reset itself (brownout) while the servos moved: give the servos their own 5 V supply into the PCA9685\'s V+ and connect only GND to the board.');
    const pass = done >= 3 && !m.brownout;
    const smooth = !sim.events.some(e => e.dev === arm.id && e.level === 'warn');
    return status(pass, 0.2 + (m.linked ? 0.3 : 0) + done * 0.15, notes, 2 + (smooth ? 1 : 0));
  },
};

// ================================================================ 4. Pair two ESP32s with ESP‑NOW
const SENDER = 'sender', RECEIVER = 'receiver';
const espnowSender = mac => `// ESP-NOW sender: sends the button state to the receiver board when it changes (and every 200 ms anyway).
#include <esp_now.h>
#include <WiFi.h>

uint8_t receiverAddress[] = {${mac.split(':').map(h => '0x' + h).join(', ')}};   // ${mac}
const int BUTTON = 4;           // to GND, with the internal pull-up

typedef struct { bool pressed; } Message;
Message msg;
esp_now_peer_info_t peer;
bool last = false;
unsigned long lastSend = 0;

void onSent(const uint8_t *mac, esp_now_send_status_t status) {
  if (status != ESP_NOW_SEND_SUCCESS) Serial.println("Delivery failed");
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
  WiFi.mode(WIFI_STA);
  Serial.print("Sender MAC: ");
  Serial.println(WiFi.macAddress());
  if (esp_now_init() != ESP_OK) { Serial.println("ESP-NOW failed to start"); return; }
  esp_now_register_send_cb(onSent);
  memcpy(peer.peer_addr, receiverAddress, 6);
  peer.channel = 0;
  peer.encrypt = false;
  esp_now_add_peer(&peer);
}

void loop() {
  bool pressed = digitalRead(BUTTON) == LOW;
  if (pressed != last || millis() - lastSend > 200) {
    last = pressed;
    lastSend = millis();
    msg.pressed = pressed;
    esp_now_send(receiverAddress, (uint8_t *)&msg, sizeof(msg));
  }
  delay(10);
}
`;
const ESPNOW_RECEIVER = `// ESP-NOW receiver: lights the LED while the sender's button is pressed.
#include <esp_now.h>
#include <WiFi.h>

const int LED = 16;
typedef struct { bool pressed; } Message;
volatile bool pressed = false;

void onReceive(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  Message m;
  if (len != sizeof(m)) return;
  memcpy(&m, data, sizeof(m));
  pressed = m.pressed;
}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  WiFi.mode(WIFI_STA);
  Serial.print("Receiver MAC: ");
  Serial.println(WiFi.macAddress());       // copy this into the sender's sketch
  if (esp_now_init() != ESP_OK) { Serial.println("ESP-NOW failed to start"); return; }
  esp_now_register_recv_cb(onReceive);
}

void loop() {
  digitalWrite(LED, pressed ? HIGH : LOW);
  delay(5);
}
`;
const pairParts = () => [
  part(SENDER, 'esp32', -160, 0, { label: 'ESP32 sender' }),
  part('btn', 'pushbutton', -160, 120, { label: 'Button' }),
  part(RECEIVER, 'esp32', 160, 0, { label: 'ESP32 receiver' }),
  part('r1', 'resistor', 240, 100, { props: { R: 220 }, label: '220 Ω' }),
  part('led', 'led', 300, 100, { props: { color: 'green' }, label: 'LED' }),
];
const pairWires = () => [
  wire(`${SENDER}.GPIO4`, 'btn.A', 'yellow'), wire('btn.B', `${SENDER}.GND1`, 'black'),
  wire(`${RECEIVER}.GPIO16`, 'r1.1', 'green'), wire('r1.2', 'led.A', 'green'), wire('led.K', `${RECEIVER}.GND1`, 'black'),
];
const pairSolution = project({
  name: 'ESP-NOW button → LED',
  parts: pairParts(),
  wires: pairWires(),
  code: { [SENDER]: espnowSender(macFor(RECEIVER, 'esp32')), [RECEIVER]: ESPNOW_RECEIVER },
});
const pairStarter = project({
  name: 'ESP-NOW button → LED (start)',
  parts: pairParts(),
  wires: pairWires(),
  code: {
    [SENDER]: '// Send the button state (GPIO4, to GND) to the other ESP32 with ESP-NOW.\n#include <esp_now.h>\n#include <WiFi.h>\n\nvoid setup() {\n  Serial.begin(115200);\n}\n\nvoid loop() {\n}\n',
    [RECEIVER]: '// Light the LED on GPIO16 while the other board\'s button is pressed.\n#include <esp_now.h>\n#include <WiFi.h>\n\nvoid setup() {\n  Serial.begin(115200);\n  WiFi.mode(WIFI_STA);\n  Serial.println(WiFi.macAddress());   // the sender needs this address\n}\n\nvoid loop() {\n}\n',
  },
});

const espnowMission = {
  id: 'wl-04', title: 'Pair two ESP32s with ESP‑NOW', level: 'advanced',
  brief: 'Two ESP32s, no wires and no router between them: pressing the button on one lights the LED on the other.',
  learn: 'ESP‑NOW: Wi‑Fi station mode, MAC addresses, peers, sending a struct as bytes, the send callback that tells you whether the frame was delivered, and the receive callback.',
  needs: [
    { type: 'esp32', n: 2, note: 'two ESP32 boards' },
    { type: 'pushbutton', n: 1, note: 'on the sender, GPIO to GND with INPUT_PULLUP' },
    { type: 'led', n: 1, note: 'on the receiver, with a 220 Ω resistor' },
  ],
  goal: 'Press and release the sender\'s button twice: the receiver\'s LED must follow each time within a fraction of a second.',
  hints: [
    'Both boards: WiFi.mode(WIFI_STA); then esp_now_init(). The receiver prints its MAC with WiFi.macAddress().',
    'The sender needs the receiver\'s MAC in uint8_t receiverAddress[] = {0x24, …}; and esp_now_add_peer() with that address.',
    'Send a struct: esp_now_send(receiverAddress, (uint8_t *)&msg, sizeof(msg));',
    'Receiver: esp_now_register_recv_cb(onReceive); and memcpy(&msg, data, sizeof(msg)); inside it. Keep the callback short: set a variable, use it in loop().',
    'If the send callback reports a failure, the MAC address is wrong or the receiver is not running.',
  ],
  starter: pairStarter,
  solution: pairSolution,
  check(sim, prj) {
    const boards = devsOf(prj, 'esp32', 'esp32c3', 'esp8266');
    const btn = devsOf(prj, 'pushbutton')[0], led = devsOf(prj, 'led')[0];
    if (boards.length < 2) return status(false, 0, ['ESP‑NOW needs two ESP boards: add a second ESP32.']);
    if (!btn || !led) return status(false, 0.05, ['Add a pushbutton to one board and an LED (with a resistor) to the other.']);
    const ids = boards.map(b => b.id);
    const btnBoard = boards.find(b => b.id === ownerBoard(prj, btn.id, ids));
    const ledBoard = boards.find(b => b.id === ownerBoard(prj, led.id, ids));
    for (const id of boards.map(b => b.id)) { const err = compileError(sim, id); if (err) return status(false, 0.1, [`The sketch of ${prj.devices.find(d => d.id === id).label} does not compile: ${err}`]); }
    const notes = [];
    if (btnBoard && ledBoard && btnBoard.id === ledBoard.id) notes.push('The button and the LED are on the same board: put the LED on the other ESP32, so the message has to go over the air.');
    const m = memory(sim, 'wl-04', () => ({ pressed: false, waiting: null, on: 0, off: 0, missed: 0 }));
    const btnDev = sim.devices.get(btn.id), ledDev = sim.devices.get(led.id);
    // each press must light the LED, and each release after a lit press must put it out, within 0.3 s
    const follow = () => {
      const pressed = !!btnDev?.env?.pressed;
      const lit = (ledDev?.state?.i || 0) > 0.002;
      const t = sim.tUs / 1e6;
      if (pressed !== m.pressed) {
        if (m.waiting?.want === true) m.missed++;               // released before the LED ever came on
        m.pressed = pressed;
        m.waiting = pressed || m.waiting?.lit ? { want: pressed, at: t } : null;
      }
      if (m.waiting) {
        if (lit === m.waiting.want) { if (lit) m.on++; else m.off++; m.waiting = lit ? { want: null, lit: true, at: t } : null; }
        else if (m.waiting.want !== null && t - m.waiting.at > 0.3) { m.missed++; m.waiting = null; }
      }
    };
    follow();
    sampleEveryStep(sim, follow);
    if (m.missed && !m.on) {
      const fail = btnBoard && sim.events.find(e => e.dev === btnBoard.id && /ESP.NOW|delivered|MAC/i.test(e.msg));
      notes.push(fail ? `The LED did not follow the button. ${fail.msg}` : 'The LED did not follow the button: check that the sender adds the receiver as a peer and sends when the button changes.');
      if (ledBoard) notes.push(`The receiver's Wi‑Fi MAC address is ${macFor(ledBoard.id, ledBoard.type)}.`);
    } else if (m.on < 2 || m.off < 2) notes.push(`Press and release the sender's button twice: the LED followed ${m.on} press${m.on === 1 ? '' : 'es'} and ${m.off} release${m.off === 1 ? '' : 's'} so far.`);
    const pass = m.on >= 2 && m.off >= 2 && !(btnBoard && ledBoard && btnBoard.id === ledBoard.id);
    return status(pass, 0.2 + (m.on + m.off) * 0.18, notes, 3 - Math.min(2, m.missed));
  },
};

export const WIRELESS_MISSIONS = [carMission, dashboardMission, armMission, espnowMission].map(hardwareFirst);
