// Robotics Lab — wireless examples (WIRELESS.md): complete wired projects driven from the lab's phone over Wi‑Fi,
// Bluetooth Classic, BLE and ESP‑NOW. Same shape as EXAMPLES: { id, title, blurb, level, tags, project }.
// tests/robotics-wireless.test.mjs runs every one headless, phone side included.
import { part, wire, project, world } from './build.js';
import { macFor } from '../../sim/net/util.js';

// ---------------------------------------------------------------- shared sketch pieces
// TB6612FNG motor helpers for an ESP32 (the driver needs STBY HIGH). drive() sets the wanted speeds and motorUpdate(),
// called often from loop(), ramps towards them: a sudden reverse would hit the motors and the driver with about twice
// the stall current.
const TB6612_HELPERS = `// TB6612FNG pins: A = left motor, B = right motor
const int PWMA = 25, AIN1 = 26, AIN2 = 27;
const int PWMB = 14, BIN1 = 33, BIN2 = 32;
const int STBY = 13;
const int MAX_PWM = 200;        // about 6 V on average from the 7.4 V pack: what TT motors are made for

int targetL = 0, targetR = 0;   // wanted speeds, -MAX_PWM … MAX_PWM
int speedL = 0, speedR = 0;     // speeds now: they ramp towards the targets

void motorSetup() {
  pinMode(AIN1, OUTPUT); pinMode(AIN2, OUTPUT); pinMode(PWMA, OUTPUT);
  pinMode(BIN1, OUTPUT); pinMode(BIN2, OUTPUT); pinMode(PWMB, OUTPUT);
  pinMode(STBY, OUTPUT);
  digitalWrite(STBY, HIGH);       // wake the driver up
}

// one motor: speed below 0 = reverse
void motor(int pwmPin, int in1, int in2, int speed) {
  digitalWrite(in1, speed > 0 ? HIGH : LOW);
  digitalWrite(in2, speed < 0 ? HIGH : LOW);
  analogWrite(pwmPin, abs(speed));
}

// x = turn, y = forward, both -100 … 100 (like a joystick)
void drive(int x, int y) {
  targetL = constrain(y + x, -100, 100) * MAX_PWM / 100;
  targetR = constrain(y - x, -100, 100) * MAX_PWM / 100;
}

// call every 10–20 ms: each call changes the speeds by at most 20
void motorUpdate() {
  speedL += constrain(targetL - speedL, -20, 20);
  speedR += constrain(targetR - speedR, -20, 20);
  motor(PWMA, AIN1, AIN2, speedL);
  motor(PWMB, BIN1, BIN2, speedR);
}
`;

// The 2WD car's acrylic plate spans |x| ≤ 71 between the wheels and |z| ≤ 67.5 (the front is −z). Every part sits
// wholly on it, so it rides along when the car drives (beside a wheel there is no plate: a part there is drawn on the
// floor), and clear of the car's pin strips: the motors' at x = ±40, z = 46, the sonar's at z = −34 and the line
// sensors' at z = 54. The layouts are the ones of the obstacle car (Uno) and the line follower (ESP32) in cars.js.

// ESP32 + TB6612FNG on the 2WD car, powered from a 2S 18650 pack through a switch and an LM2596 set to 5 V: the pack,
// buck and switch at the front, the ESP32 (turned a quarter) and the driver behind them.
function espCarParts(esp = 'esp', x = 0) {
  return [
    part('car', 'car_2wd', x, 0, { props: { sonar: false, lineSensors: false } }),
    part(esp, 'esp32', x - 30, 2, { rot: 90, props: { usb: false }, label: 'ESP32 (car)' }),
    part('drv', 'tb6612fng', x + 20, 5, { label: 'TB6612FNG' }),
    part('bat', 'pack_18650_2s', x - 30, -42, { label: '2S 18650 pack' }),
    part('sw', 'power_switch', x + 45, -25, { label: 'Power switch' }),
    part('buck', 'lm2596', x + 45, -50, { props: { vout: 5 }, label: 'LM2596 → 5 V' }),
  ];
}
function espCarWires(esp = 'esp') {
  return [
    // power: pack → switch → motor supply (VM) and the 5 V buck → ESP32 VIN; one common ground
    wire('bat.+', 'sw.A', 'red'), wire('sw.B', 'drv.VM', 'red'), wire('sw.B', 'buck.IN+', 'red'),
    wire('bat.-', 'buck.IN-', 'black'), wire('bat.-', 'drv.GND1', 'black'),
    wire('buck.OUT+', `${esp}.VIN`, 'red'), wire('buck.OUT-', `${esp}.GND1`, 'black'),
    wire(`${esp}.3V3`, 'drv.VCC', 'orange'), wire(`${esp}.GND2`, 'drv.GND2', 'black'),
    // control
    wire(`${esp}.GPIO25`, 'drv.PWMA', 'yellow'), wire(`${esp}.GPIO26`, 'drv.AIN1', 'green'), wire(`${esp}.GPIO27`, 'drv.AIN2', 'blue'),
    wire(`${esp}.GPIO14`, 'drv.PWMB', 'yellow'), wire(`${esp}.GPIO33`, 'drv.BIN1', 'green'), wire(`${esp}.GPIO32`, 'drv.BIN2', 'blue'),
    wire(`${esp}.GPIO13`, 'drv.STBY', 'white'),
    // motors
    wire('drv.AO1', 'car.ML+', 'red'), wire('drv.AO2', 'car.ML-', 'black'),
    wire('drv.BO1', 'car.MR+', 'red'), wire('drv.BO2', 'car.MR-', 'black'),
  ];
}

// ---------------------------------------------------------------- 1. Wi‑Fi web car
const WEB_CAR_CODE = `// Wi-Fi web car: the ESP32 joins the lab Wi-Fi and serves a joystick page.
// On the phone: Settings → Wi-Fi → LabNet, then open http://webcar.local in the Browser and drag the blue knob.
// The page sends "x,y" (each -100…100) ten times a second over a WebSocket; the car stops if the phone goes quiet.
#include <WiFi.h>
#include <ESPmDNS.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>

const char* WIFI_NAME = "LabNet";
const char* WIFI_PASSWORD = "robotics123";

${TB6612_HELPERS}
AsyncWebServer server(80);
AsyncWebSocket ws("/ws");
unsigned long lastCommand = 0;     // millis() of the last joystick message (0 = stopped)

const char PAGE[] PROGMEM = R"rawliteral(
<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Web car</title>
<style>
  /* small enough for a phone held in one hand: the joystick comes first and the page fits in about 380 x 380 px */
  body { font-family: sans-serif; text-align: center; background: #f2f4f7; margin: 0; padding: 10px; }
  #pad { --size: min(240px, 86vw, calc(100vh - 80px)); width: var(--size); height: var(--size); min-width: 120px; min-height: 120px;
         border-radius: 50%; background: #dde3ea; margin: 0 auto; position: relative; touch-action: none; }
  #knob { width: 34%; height: 34%; border-radius: 50%; background: #2f6fde; position: absolute; left: 33%; top: 33%; }
  h1 { font-size: 18px; margin: 10px 0 2px; }
  #state { margin: 0; font-size: 14px; color: #444; }
</style></head><body>
<div id="pad" role="application" aria-label="Joystick: drag to drive"><div id="knob"></div></div>
<h1>Web car</h1>
<p id="state">Connecting…</p>
<script>
  const pad = document.getElementById('pad'), knob = document.getElementById('knob'), state = document.getElementById('state');
  // connect, and connect again whenever the link drops (the car restarted, or got a new upload)
  let ws;
  function connect() {
    ws = new WebSocket('ws://' + location.host + '/ws');
    ws.onopen = () => state.textContent = 'Connected: drag the blue knob to drive';
    ws.onclose = () => { state.textContent = 'Connection lost: trying again…'; setTimeout(connect, 2000); };
  }
  connect();
  let x = 0, y = 0;
  // the knob follows the finger inside the pad; x and y go from -100 to 100
  function place(px, py) {
    knob.style.left = (33 + px * 33) + '%';
    knob.style.top = (33 + py * 33) + '%';
  }
  function move(e) {
    const r = pad.getBoundingClientRect(), reach = r.width / 3;
    const px = Math.max(-1, Math.min(1, (e.clientX - r.left - r.width / 2) / reach));
    const py = Math.max(-1, Math.min(1, (e.clientY - r.top - r.height / 2) / reach));
    x = Math.round(px * 100); y = Math.round(-py * 100);
    place(px, py);
  }
  pad.onpointerdown = e => { pad.setPointerCapture(e.pointerId); move(e); };
  pad.onpointermove = e => { if (e.buttons) move(e); };
  pad.onpointerup = pad.onpointercancel = () => { x = 0; y = 0; place(0, 0); };
  setInterval(() => { if (ws.readyState === 1) ws.send(x + ',' + y); }, 100);
</script>
</body></html>
)rawliteral";

// a WebSocket event: a phone connected, left, or sent a joystick position
void onWsEvent(AsyncWebSocket *server, AsyncWebSocketClient *client, AwsEventType type, void *arg, uint8_t *data, size_t len) {
  if (type == WS_EVT_CONNECT) {
    Serial.println("Phone connected");
  } else if (type == WS_EVT_DISCONNECT) {
    drive(0, 0);
    lastCommand = 0;
    Serial.println("Phone disconnected: stop");
  } else if (type == WS_EVT_DATA) {
    AwsFrameInfo *info = (AwsFrameInfo *)arg;
    if (info->final && info->index == 0 && info->len == len && info->opcode == WS_TEXT) {
      String msg = "";
      for (size_t i = 0; i < len; i++) msg += (char)data[i];
      int comma = msg.indexOf(',');
      if (comma > 0) {
        drive(msg.substring(0, comma).toInt(), msg.substring(comma + 1).toInt());
        lastCommand = millis();
      }
    }
  }
}

void setup() {
  Serial.begin(115200);
  motorSetup();
  drive(0, 0);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  Serial.print("Joining Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  Serial.print("Open http://webcar.local or http://");
  Serial.println(WiFi.localIP());
  MDNS.begin("webcar");

  ws.onEvent(onWsEvent);
  server.addHandler(&ws);
  server.on("/", HTTP_GET, [](AsyncWebServerRequest *request) {
    request->send_P(200, "text/html", PAGE);
  });
  server.begin();
}

void loop() {
  // safety: stop when the joystick messages stop (phone out of range, screen locked …)
  if (lastCommand != 0 && millis() - lastCommand > 500) {
    drive(0, 0);
    lastCommand = 0;
  }
  motorUpdate();
  ws.cleanupClients();
  delay(10);
}
`;

// ---------------------------------------------------------------- 2. Bluetooth RC car
const BT_CAR_CODE = `// Bluetooth RC car: an HC-05 module gives the Uno a wireless serial port.
// On the phone: Settings → Bluetooth → pair "RC-Car" (PIN 1234), then Controller → "RC car" preset.
// The Controller sends one letter per button: F B L R (forward, back, left, right), G I H J (diagonals), S (stop),
// and 0…9 / q to set the speed.
#include <SoftwareSerial.h>

SoftwareSerial bt(10, 11);   // RX = D10 (from HC-05 TXD), TX = D11 (to HC-05 RXD through the 1k/2k divider)

// L298N pins
const int ENA = 5, IN1 = 7, IN2 = 8;    // left motor
const int ENB = 6, IN3 = 9, IN4 = 4;    // right motor
int speed = 200;                        // 0…255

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
  Serial.begin(9600);
  bt.begin(9600);                     // the HC-05's data-mode speed
  pinMode(ENA, OUTPUT); pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT);
  pinMode(ENB, OUTPUT); pinMode(IN3, OUTPUT); pinMode(IN4, OUTPUT);
  drive(0, 0);
  Serial.println("Waiting for the phone…");
}

void loop() {
  if (bt.available()) {
    char c = bt.read();
    Serial.print("Command: ");
    Serial.println(c);
    switch (c) {
      case 'F': drive(speed, speed); break;
      case 'B': drive(-speed, -speed); break;
      case 'L': drive(-speed, speed); break;
      case 'R': drive(speed, -speed); break;
      case 'G': drive(speed / 3, speed); break;      // forward-left
      case 'I': drive(speed, speed / 3); break;      // forward-right
      case 'H': drive(-speed / 3, -speed); break;    // back-left
      case 'J': drive(-speed, -speed / 3); break;    // back-right
      case 'S': drive(0, 0); break;
      case 'q': speed = 255; break;
      default:
        if (c >= '0' && c <= '9') speed = map(c - '0', 0, 9, 100, 255);
    }
  }
}
`;

// ---------------------------------------------------------------- 3. BLE robotic arm
const BLE_ARM_CODE = `// BLE robotic arm: the ESP32 offers a BLE UART (Nordic UART Service) and moves the arm's servos through a PCA9685.
// On the phone: Sliders → "Arm 4 axes" preset, connect to "RoboArm". Each slider sends a line like "B90":
// B = base, S = shoulder, E = elbow, G = gripper, then the angle 0…180.
// The servos get their own 5 V 10 A supply into the PCA9685's servo rail (never the ESP32's pins); grounds are shared.
#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

#define SERVICE_UUID "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"   // Nordic UART Service
#define RX_UUID      "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"   // phone → arm
#define TX_UUID      "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"   // arm → phone (notify)

Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver();
BLECharacteristic *txChar;
bool phoneConnected = false;

const char JOINTS[] = "BSEG";                  // base, shoulder, elbow, gripper on channels 0…3
int target[4] = {90, 90, 90, 60};
int angle[4] = {90, 90, 90, 60};

// 0…180° → PCA9685 counts at 50 Hz (0.5 ms … 2.5 ms of a 20 ms period = 102 … 512 of 4096)
int pulseFor(int deg) { return map(deg, 0, 180, 102, 512); }

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *server) {
    phoneConnected = true;
    Serial.println("Phone connected");
  }
  void onDisconnect(BLEServer *server) {
    phoneConnected = false;
    Serial.println("Phone disconnected: advertising again");
    server->startAdvertising();
  }
};

// one line from the phone, e.g. "B90"
void command(String line) {
  line.trim();
  if (line.length() < 2) return;
  int joint = String(JOINTS).indexOf(line.charAt(0));
  if (joint < 0) return;
  int deg = constrain(line.substring(1).toInt(), 0, 180);
  if (joint == 3) deg = constrain(deg, 20, 110);   // the gripper's own end stops
  target[joint] = deg;
  if (phoneConnected) {
    String reply = "OK " + line;
    txChar->setValue(reply.c_str());
    txChar->notify();
  }
}

class RxCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) {
    String text = c->getValue().c_str();
    int start = 0;
    while (start < (int)text.length()) {        // one write may hold several lines
      int end = text.indexOf('\\n', start);
      if (end < 0) end = text.length();
      command(text.substring(start, end));
      start = end + 1;
    }
  }
};

void setup() {
  Serial.begin(115200);
  pwm.begin();
  pwm.setPWMFreq(50);
  for (int i = 0; i < 4; i++) pwm.setPWM(i, 0, pulseFor(angle[i]));

  BLEDevice::init("RoboArm");
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());
  BLEService *service = server->createService(SERVICE_UUID);
  txChar = service->createCharacteristic(TX_UUID, BLECharacteristic::PROPERTY_NOTIFY);
  txChar->addDescriptor(new BLE2902());
  BLECharacteristic *rxChar = service->createCharacteristic(RX_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rxChar->setCallbacks(new RxCallbacks());
  service->start();
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_UUID);
  BLEDevice::startAdvertising();
  Serial.println("Advertising as RoboArm");
}

void loop() {
  // move every joint 1° per 15 ms towards its target: smooth, and gentle on the supply
  for (int i = 0; i < 4; i++) {
    if (angle[i] != target[i]) {
      angle[i] += angle[i] < target[i] ? 1 : -1;
      pwm.setPWM(i, 0, pulseFor(angle[i]));
    }
  }
  delay(15);
}
`;

// ---------------------------------------------------------------- 4. ESP32-C3 BLE servo
const C3_SERVO_CODE = `// ESP32-C3 SuperMini BLE servo. The C3 has Bluetooth LE only (no Classic Bluetooth, so no BluetoothSerial):
// it offers a BLE UART (Nordic UART Service). On the phone: Terminal → BLE → "C3-Servo", send an angle like 90
// (or S90). The board answers with the angle it moved to.
#include <ESP32Servo.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>

#define SERVICE_UUID "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define RX_UUID      "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"
#define TX_UUID      "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"

const int SERVO_PIN = 4;
Servo servo;
BLECharacteristic *txChar;
bool connected = false;
int wanted = -1;                 // new angle from the phone (-1 = none)

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *s) { connected = true; }
  void onDisconnect(BLEServer *s) { connected = false; s->startAdvertising(); }
};

class RxCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) {
    String text = c->getValue().c_str();
    text.trim();
    if (text.startsWith("S") || text.startsWith("s")) text = text.substring(1);
    if (text.length() > 0) wanted = constrain(text.toInt(), 0, 180);
  }
};

void setup() {
  Serial.begin(115200);
  servo.attach(SERVO_PIN, 500, 2400);
  servo.write(90);

  BLEDevice::init("C3-Servo");
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());
  BLEService *service = server->createService(SERVICE_UUID);
  txChar = service->createCharacteristic(TX_UUID, BLECharacteristic::PROPERTY_NOTIFY);
  txChar->addDescriptor(new BLE2902());
  BLECharacteristic *rx = service->createCharacteristic(RX_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rx->setCallbacks(new RxCallbacks());
  service->start();
  BLEDevice::getAdvertising()->addServiceUUID(SERVICE_UUID);
  BLEDevice::startAdvertising();
  Serial.println("BLE servo ready");
}

void loop() {
  if (wanted >= 0) {
    servo.write(wanted);
    Serial.print("Servo -> ");
    Serial.println(wanted);
    if (connected) {
      String reply = "Servo at " + String(wanted) + "\\n";
      txChar->setValue(reply.c_str());
      txChar->notify();
    }
    wanted = -1;
  }
  delay(10);
}
`;

// ---------------------------------------------------------------- 5. ESP-NOW remote + car
const REMOTE_ID = 'remote', CAR_ESP_ID = 'caresp';
const CAR_MAC = macFor(CAR_ESP_ID, 'esp32');
const macInit = mac => mac.split(':').map(h => '0x' + h).join(', ');

const ESPNOW_REMOTE_CODE = `// ESP-NOW remote: a joystick on this ESP32 drives the ESP32 car directly, board to board (no router, no phone).
// The car's Wi-Fi MAC address is below: each ESP32 prints its own at start-up (WiFi.macAddress()).
// The built-in LED shows whether the car received the last packet.
#include <esp_now.h>
#include <WiFi.h>

uint8_t carAddress[] = {${macInit(CAR_MAC)}};   // ${CAR_MAC}

const int JOY_X = 34, JOY_Y = 35;   // ADC1 pins (ADC2 does not work while Wi-Fi is on)
const int LED = 2;

typedef struct {
  int16_t x;      // -100 … 100 (turn)
  int16_t y;      // -100 … 100 (forward)
} Command;

Command cmd;
esp_now_peer_info_t peer;

// 0…4095 → -100 … 100 with a dead zone around the centre
int axis(int raw) {
  int v = map(raw, 0, 4095, -100, 100);
  return abs(v) < 8 ? 0 : v;
}

void onSent(const uint8_t *mac, esp_now_send_status_t status) {
  digitalWrite(LED, status == ESP_NOW_SEND_SUCCESS ? HIGH : LOW);
}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  WiFi.mode(WIFI_STA);
  Serial.print("Remote MAC: ");
  Serial.println(WiFi.macAddress());
  if (esp_now_init() != ESP_OK) {
    Serial.println("ESP-NOW did not start");
    return;
  }
  esp_now_register_send_cb(onSent);
  memcpy(peer.peer_addr, carAddress, 6);
  peer.channel = 0;          // the current Wi-Fi channel
  peer.encrypt = false;
  if (esp_now_add_peer(&peer) != ESP_OK) Serial.println("Could not add the car as a peer");
}

void loop() {
  cmd.x = axis(analogRead(JOY_X));        // stick right = high reading = turn right
  cmd.y = axis(analogRead(JOY_Y));        // stick up = high reading = forward
  esp_now_send(carAddress, (uint8_t *)&cmd, sizeof(cmd));
  delay(50);                              // 20 packets a second
}
`;

const ESPNOW_CAR_CODE = `// ESP-NOW car: drives from the packets of the ESP-NOW remote and stops when they stop arriving.
#include <esp_now.h>
#include <WiFi.h>

${TB6612_HELPERS}
typedef struct {
  int16_t x;
  int16_t y;
} Command;

volatile int16_t joyX = 0, joyY = 0;
volatile unsigned long lastPacket = 0;

// ESP32 core 3.x receive callback (core 2.x passes const uint8_t *mac instead of the info)
void onReceive(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  if (len != sizeof(Command)) return;
  Command c;
  memcpy(&c, data, sizeof(c));
  joyX = c.x;
  joyY = c.y;
  lastPacket = millis();
}

void setup() {
  Serial.begin(115200);
  motorSetup();
  drive(0, 0);
  WiFi.mode(WIFI_STA);
  Serial.print("Car MAC: ");
  Serial.println(WiFi.macAddress());      // put this address in the remote's sketch
  if (esp_now_init() != ESP_OK) {
    Serial.println("ESP-NOW did not start");
    return;
  }
  esp_now_register_recv_cb(onReceive);
}

void loop() {
  if (millis() - lastPacket < 300) drive(joyX, joyY);
  else drive(0, 0);                       // lost the remote: stop
  motorUpdate();
  delay(20);
}
`;

// ---------------------------------------------------------------- 6. ESP8266 web relay
const RELAY_CODE = `// ESP8266 web relay switch: a NodeMCU serves a page with ON / OFF buttons for a relay.
// On the phone: join LabNet, then open http://relay.local in the Browser.
// The relay module is set to HIGH-level trigger (its H/L jumper on H): a 3.3 V output can switch it on and off.
#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <ESP8266mDNS.h>

const char* WIFI_NAME = "LabNet";
const char* WIFI_PASSWORD = "robotics123";
const int RELAY = D1;              // GPIO5
bool relayOn = false;

ESP8266WebServer server(80);

String page() {
  String html = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width, initial-scale=1'>";
  html += "<title>Relay</title><style>body{font-family:sans-serif;text-align:center;padding:20px}";
  html += "a{display:inline-block;margin:8px;padding:16px 28px;border-radius:10px;color:#fff;text-decoration:none;font-size:20px}";
  html += ".on{background:#1f9d55}.off{background:#c0392b}</style></head><body>";
  html += "<h1>Relay is ";
  html += relayOn ? "ON" : "OFF";
  html += "</h1><a class='on' href='/on'>ON</a><a class='off' href='/off'>OFF</a></body></html>";
  return html;
}

void setRelay(bool on) {
  relayOn = on;
  digitalWrite(RELAY, on ? HIGH : LOW);
  Serial.println(on ? "Relay ON" : "Relay OFF");
}

void handleRoot() { server.send(200, "text/html", page()); }
void handleOn() { setRelay(true); server.send(200, "text/html", page()); }
void handleOff() { setRelay(false); server.send(200, "text/html", page()); }
void handleState() { server.send(200, "application/json", relayOn ? "{\\"relay\\":true}" : "{\\"relay\\":false}"); }

void setup() {
  Serial.begin(115200);
  pinMode(RELAY, OUTPUT);
  setRelay(false);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  Serial.print("Open http://relay.local or http://");
  Serial.println(WiFi.localIP());
  MDNS.begin("relay");
  server.on("/", handleRoot);
  server.on("/on", handleOn);
  server.on("/off", handleOff);
  server.on("/state", handleState);
  server.begin();
}

void loop() {
  server.handleClient();     // answers the phone: without this line the page never loads
  MDNS.update();
}
`;

// ---------------------------------------------------------------- 7. Pico W LED dashboard
const PICO_CODE = `// Pico W Wi-Fi LED dashboard: three LEDs and the on-board LED, switched from a web page.
// On the phone: join LabNet, then open http://picoleds.local (or the IP from the serial monitor).
#include <WiFi.h>
#include <WebServer.h>
#include <LEAmDNS.h>

const char* WIFI_NAME = "LabNet";
const char* WIFI_PASSWORD = "robotics123";

const int PINS[] = {13, 14, 15, LED_BUILTIN};
const char* NAMES[] = {"Red", "Yellow", "Green", "Board"};
bool state[] = {false, false, false, false};

WebServer server(80);

String page() {
  String html = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width, initial-scale=1'>";
  html += "<title>LED dashboard</title><style>body{font-family:sans-serif;padding:16px}";
  html += "a{display:block;margin:10px 0;padding:14px;border-radius:10px;background:#e4e8ee;color:#111;text-decoration:none;font-size:18px}";
  html += "a.on{background:#ffd34d}</style></head><body><h1>LED dashboard</h1>";
  for (int i = 0; i < 4; i++) {
    html += "<a href='/toggle?led=" + String(i) + "'" + (state[i] ? " class='on'" : "") + ">";
    html += String(NAMES[i]) + (state[i] ? ": on" : ": off") + "</a>";
  }
  html += "</body></html>";
  return html;
}

void handleRoot() { server.send(200, "text/html", page()); }

void handleToggle() {
  int i = server.arg("led").toInt();
  if (server.hasArg("led") && i >= 0 && i < 4) {
    state[i] = !state[i];
    digitalWrite(PINS[i], state[i] ? HIGH : LOW);
  }
  server.sendHeader("Location", "/");   // back to the dashboard
  server.send(303);
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 4; i++) pinMode(PINS[i], OUTPUT);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);   // waits until joined (or ~10 s)
  while (WiFi.status() != WL_CONNECTED) delay(200);
  Serial.print("Open http://picoleds.local or http://");
  Serial.println(WiFi.localIP());
  MDNS.begin("picoleds");
  server.on("/", handleRoot);
  server.on("/toggle", handleToggle);
  server.begin();
}

void loop() {
  server.handleClient();
  MDNS.update();
}
`;

// ---------------------------------------------------------------- projects
const webCar = project({
  name: 'Wi-Fi web car',
  parts: espCarParts(),
  wires: espCarWires(),
  code: { esp: WEB_CAR_CODE },
  world: world('arena'),
});

const btCar = project({
  name: 'Bluetooth RC car',
  parts: [
    // on the car's plate (see espCarParts): the Uno and the L298N side by side, the HC-05 and its divider in front of
    // the Uno's pin header, the pack at the back between the motor strips and the switch beside it
    part('car', 'car_2wd', 0, 0, { props: { sonar: false, lineSensors: false } }),
    part('uno', 'uno', -33, -4, { props: { usb: false }, label: 'Arduino Uno' }),
    part('drv', 'l298n', 44, -8, { label: 'L298N' }),
    part('bt', 'hc05', -32, -50, { props: { name: 'RC-Car' }, label: 'HC-05' }),
    part('r1', 'resistor', 18, -46, { props: { R: 1000 }, label: '1 kΩ' }),
    part('r2', 'resistor', 18, -54, { props: { R: 2000 }, label: '2 kΩ' }),
    part('bat', 'pack_18650_2s', 0, 45, { label: '2S 18650 pack' }),
    part('sw', 'power_switch', 58, 26, { label: 'Power switch' }),
  ],
  wires: [
    // power: pack → switch → L298N 12V (motors) and Uno VIN; common ground
    wire('bat.+', 'sw.A', 'red'), wire('sw.B', 'drv.12V', 'red'), wire('sw.B', 'uno.VIN', 'red'),
    wire('bat.-', 'drv.GND', 'black'), wire('drv.GND', 'uno.GND1', 'black'),
    // HC-05: 5 V supply; its TXD (3.3 V) goes straight to D10; D11 (5 V) reaches RXD through a 1 k / 2 k divider (≈3.3 V)
    wire('uno.5V', 'bt.VCC', 'red'), wire('uno.GND2', 'bt.GND', 'black'),
    wire('bt.TXD', 'uno.D10', 'green'),
    wire('uno.D11', 'r1.1', 'yellow'), wire('r1.2', 'bt.RXD', 'yellow'), wire('bt.RXD', 'r2.1', 'yellow'), wire('r2.2', 'uno.GND3', 'black'),
    // L298N control
    wire('uno.D5', 'drv.ENA', 'white'), wire('uno.D7', 'drv.IN1', 'green'), wire('uno.D8', 'drv.IN2', 'blue'),
    wire('uno.D6', 'drv.ENB', 'white'), wire('uno.D9', 'drv.IN3', 'green'), wire('uno.D4', 'drv.IN4', 'blue'),
    // motors
    wire('drv.OUT1', 'car.ML+', 'red'), wire('drv.OUT2', 'car.ML-', 'black'),
    wire('drv.OUT3', 'car.MR+', 'red'), wire('drv.OUT4', 'car.MR-', 'black'),
  ],
  code: { uno: BT_CAR_CODE },
  world: world('arena'),
});

const ARM_JOINTS = [['BASE', 0], ['SHOULDER', 1], ['ELBOW', 2], ['GRIP', 3]];
const bleArm = project({
  name: 'BLE robotic arm',
  parts: [
    part('arm', 'arm_4dof', 0, 0),
    part('esp', 'esp32', -200, 160, { label: 'ESP32' }),
    part('pca', 'pca9685', -20, 170, { label: 'PCA9685' }),
    part('psu', 'psu_5v', 200, 170, { label: '5 V 10 A supply' }),
  ],
  wires: [
    // logic: I2C from the ESP32, PCA9685 logic on 3.3 V
    wire('esp.GPIO21', 'pca.SDA', 'blue'), wire('esp.GPIO22', 'pca.SCL', 'yellow'),
    wire('esp.3V3', 'pca.VCC', 'orange'), wire('esp.GND1', 'pca.GND', 'black'),
    // servo power: the 5 V supply into the PCA9685's servo rail; ground shared with the ESP32
    wire('psu.V+', 'pca.V+', 'red'), wire('psu.V-', 'pca.GND', 'black'),
    ...ARM_JOINTS.flatMap(([j, ch]) => [
      wire(`pca.PWM${ch}`, `arm.${j}_SIG`, 'orange'), wire(`pca.V+${ch}`, `arm.${j}_VCC`, 'red'), wire(`pca.GND${ch}`, `arm.${j}_GND`, 'brown'),
    ]),
  ],
  code: { esp: BLE_ARM_CODE },
});

const c3Servo = project({
  name: 'ESP32-C3 BLE servo',
  parts: [
    part('c3', 'esp32c3', -60, 0, { label: 'ESP32-C3 SuperMini' }),
    part('servo', 'servo_sg90', 80, 0, { label: 'SG90' }),
    part('psu', 'psu_5v', 80, 110, { props: { amps: 2 }, label: '5 V 2 A supply' }),
  ],
  wires: [
    // the servo takes up to 650 mA when it starts or stalls: more than the C3's USB port gives, so it has its own
    // 5 V supply; the grounds are joined so the signal has a reference
    wire('c3.GPIO4', 'servo.SIG', 'orange'), wire('psu.V+', 'servo.VCC', 'red'), wire('psu.V-', 'servo.GND', 'brown'),
    wire('c3.GND', 'psu.V-', 'black'),
  ],
  code: { c3: C3_SERVO_CODE },
});

const espnowRemote = project({
  name: 'ESP-NOW remote car',
  parts: [
    ...espCarParts(CAR_ESP_ID),
    part(REMOTE_ID, 'esp32', -420, 120, { label: 'ESP32 (remote)' }),
    part('joy', 'joystick', -420, 230, { label: 'Joystick' }),
  ],
  wires: [
    ...espCarWires(CAR_ESP_ID),
    wire(`${REMOTE_ID}.3V3`, 'joy.+5V', 'red'), wire(`${REMOTE_ID}.GND1`, 'joy.GND', 'black'),
    wire(`${REMOTE_ID}.GPIO34`, 'joy.VRx', 'green'), wire(`${REMOTE_ID}.GPIO35`, 'joy.VRy', 'blue'),
  ],
  code: { [REMOTE_ID]: ESPNOW_REMOTE_CODE, [CAR_ESP_ID]: ESPNOW_CAR_CODE },
  world: world('arena'),
});

const relaySwitch = project({
  name: 'ESP8266 web relay',
  parts: [
    part('node', 'esp8266', -80, 0, { label: 'NodeMCU ESP8266' }),
    part('relay', 'relay_1ch', 80, 0, { props: { activeLow: false }, label: 'Relay (H trigger)' }),
    part('lamp', 'led', 180, 90, { props: { color: 'yellow' }, label: 'Lamp (LED)' }),
    part('r1', 'resistor', 120, 90, { props: { R: 220 }, label: '220 Ω' }),
  ],
  wires: [
    wire('node.VIN', 'relay.DC+', 'red'), wire('node.GND1', 'relay.DC-', 'black'), wire('node.D1', 'relay.IN', 'yellow'),
    // the switched load: 5 V → COM, NO → resistor → LED → GND
    wire('node.VIN', 'relay.COM', 'red'), wire('relay.NO', 'r1.1', 'orange'), wire('r1.2', 'lamp.A', 'orange'), wire('lamp.K', 'node.GND2', 'black'),
  ],
  code: { node: RELAY_CODE },
});

const LED_PINS = [['red', 'GP13'], ['yellow', 'GP14'], ['green', 'GP15']];
const picoDashboard = project({
  name: 'Pico W LED dashboard',
  parts: [
    part('pico', 'picow', -80, 0, { label: 'Pico W' }),
    ...LED_PINS.flatMap(([color], i) => [
      part(`r${i}`, 'resistor', 40, -40 + i * 40, { props: { R: 220 }, label: '220 Ω' }),
      part(`led${i}`, 'led', 100, -40 + i * 40, { props: { color }, label: `${color} LED` }),
    ]),
  ],
  wires: LED_PINS.flatMap(([, pin], i) => [
    wire(`pico.${pin}`, `r${i}.1`, 'yellow'), wire(`r${i}.2`, `led${i}.A`, 'yellow'), wire(`led${i}.K`, `pico.GND${4 + i}`, 'black'),
  ]),
  code: { pico: PICO_CODE },
});

export const WIRELESS_EXAMPLES = [
  {
    id: 'wifi-web-car', title: 'Wi‑Fi web car', level: 'advanced', tags: ['ESP32', 'Wi‑Fi', 'WebSocket', 'TB6612', 'car'],
    blurb: 'An ESP32 car that serves its own joystick page: join LabNet on the phone, open webcar.local and drive over a WebSocket.',
    project: webCar,
  },
  {
    id: 'bt-rc-car', title: 'Bluetooth RC car', level: 'intermediate', tags: ['Uno', 'HC-05', 'Bluetooth', 'L298N', 'car'],
    blurb: 'Uno + HC‑05 + L298N: pair "RC-Car" (PIN 1234) and drive with the Controller\'s RC car buttons. The divider keeps the HC‑05\'s RXD at 3.3 V.',
    project: btCar,
  },
  {
    id: 'ble-arm', title: 'BLE robotic arm', level: 'advanced', tags: ['ESP32', 'BLE', 'PCA9685', 'arm'],
    blurb: 'Move a 4‑axis arm with the phone\'s sliders over BLE (Nordic UART). The servos run from their own 5 V 10 A supply through a PCA9685.',
    project: bleArm,
  },
  {
    id: 'c3-ble-servo', title: 'ESP32‑C3 BLE servo', level: 'starter', tags: ['ESP32-C3', 'BLE', 'servo'],
    blurb: 'The C3 SuperMini has BLE only: send an angle from the phone\'s BLE terminal and the servo follows. The servo runs from its own 5 V supply.',
    project: c3Servo,
  },
  {
    id: 'espnow-remote', title: 'ESP‑NOW remote car', level: 'advanced', tags: ['ESP32', 'ESP-NOW', 'joystick', 'car'],
    blurb: 'Two ESP32s talking directly: a joystick remote sends packets to the car\'s MAC address 20 times a second; the car stops if they stop.',
    project: espnowRemote,
  },
  {
    id: 'esp8266-relay', title: 'ESP8266 web relay switch', level: 'starter', tags: ['ESP8266', 'Wi‑Fi', 'relay', 'web server'],
    blurb: 'A NodeMCU page with ON / OFF buttons for a relay at relay.local, served by ESP8266WebServer with handleClient() in loop().',
    project: relaySwitch,
  },
  {
    id: 'picow-dashboard', title: 'Pico W LED dashboard', level: 'starter', tags: ['Pico W', 'Wi‑Fi', 'LED', 'web server'],
    blurb: 'Three LEDs and the Pico W\'s on-board LED, switched from a phone web page at picoleds.local.',
    project: picoDashboard,
  },
];
