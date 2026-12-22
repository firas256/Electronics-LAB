import{a as e,r as t,t as n}from"./build-BOPvHuQH.js";import{WIRELESS_EXAMPLES as r}from"./wireless-Df3oQzXC.js";import{n as i,sampleEveryStep as a}from"./missions-bYy4-ap7.js";import{G as o}from"./RoboticsApp-BR4yFI2S.js";var s=e=>structuredClone(r.find(t=>t.id===e).project),c=(e,...t)=>(e?.devices||[]).filter(e=>t.includes(e.type)),l=[`esp32`,`esp32c3`,`esp8266`],u=new WeakMap;function d(e,t,n){let r=u.get(e);r||u.set(e,r={});let i=r[t];return(!i||e.tUs<i.lastT)&&(i=r[t]={...n(),lastT:0}),i.lastT=e.tUs,i}var f=(e,t,n,r=0)=>({pass:e,progress:e?1:Math.max(0,Math.min(.95,t)),notes:n,stars:e?Math.max(1,r):0}),p=(e,t)=>{let n=e.devices.get(t)?.mcu?.compiled;return n&&!n.ok?n.errors?.[0]?.msg||`The sketch does not compile.`:null};function m(e,t,n){let r=e=>/^(GND\w*|-|V-|K)$/.test(e),i=new Set([t]),a=[t];for(;a.length;){let t=a.shift();for(let o of e.wires)for(let[e,s]of[[o.a,o.b],[o.b,o.a]])if(!(e.dev!==t||r(e.pin)||r(s.pin)||i.has(s.dev))){if(n.includes(s.dev))return s.dev;i.add(s.dev),a.push(s.dev)}}return null}var h=(e,t)=>[...e.net.phone.links].some(e=>e.dev===t&&e.connected!==!1)||[...e.net.phone.gatts].some(e=>e.dev===t&&e.connected),g=s(`bt-rc-car`),_={id:`wl-01`,title:`Drive the car from your phone`,level:`intermediate`,brief:`The car is built, but it only listens to its sketch. Give the Uno a Bluetooth serial module so you can drive it from the phone's Controller.`,learn:`A second serial port with SoftwareSerial, pairing with a PIN, a one-letter command protocol with a stop command, and why a 5 V Uno needs a voltage divider into a 3.3 V module's RXD.`,needs:[{type:`hc05`,n:1,note:`HC‑05 or HC‑06 Bluetooth serial module (PIN 1234)`},{type:`resistor`,n:2,note:`1 kΩ and 2 kΩ: a divider from the Uno's TX pin to the module's RXD`}],goal:`Pair with the module, then from the phone drive at least 30 cm forward, turn at least 45°, and stop with S.`,hints:[`Put the module and its resistors on the car's chassis, next to the Uno, so they ride along when the car drives.`,`Wire the module's VCC to 5V and GND to GND. Its TXD goes straight to the Uno pin you read from (for example D10).`,`The Uno's TX pin (for example D11) gives 5 V, but the module's RXD is a 3.3 V input: D11 → 1 kΩ → RXD, and RXD → 2 kΩ → GND.`,`SoftwareSerial bt(10, 11); then bt.begin(9600); — the HC‑05's data mode runs at 9600 baud.`,`In loop(): if (bt.available()) { char c = bt.read(); … } and a switch on F, B, L, R and S.`,`On the phone: Settings → Bluetooth → pair (PIN 1234), then Controller → "RC car".`],starter:(()=>{let e=structuredClone(g),t=new Set([`bt`,`r1`,`r2`]);return e.devices=e.devices.filter(e=>!t.has(e.id)),e.wires=e.wires.filter(e=>!t.has(e.a.dev)&&!t.has(e.b.dev)).map((e,t)=>({...e,id:`w`+(t+1)})),e.name=`Phone-driven car (start)`,e.code={uno:`// The car is wired: L298N on D5/D7/D8 (left) and D6/D9/D4 (right).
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
`},e})(),solution:g,check(e,t){let n=c(t,`hc05`,`hc06`,`hm10`),r=c(t,`car_2wd`,`car_4wd`)[0],i=[];if(!r)return f(!1,0,[`The mission needs the robot car: put the starter project back (Missions → restart).`]);if(!n.length)return f(!1,.05,[`Add a Bluetooth serial module (HC‑05 or HC‑06) and wire it to the Uno.`]);let a=n[0],o=p(e,c(t,`uno`,`nano`,`mega`)[0]?.id);if(o)return f(!1,.1,[`The sketch does not compile: ${o}`]);let s=d(e,`wl-01`,()=>({pose:null,fwd:0,back:0,turn:0,stopped:!1,rx5v:!1,still:0})),l=e.devices.get(a.id),u=e.devices.get(r.id);l?.state?._flags?.rx5v&&(s.rx5v=!0);let m=h(e,a.id),g=u?.phys?.pose;if(g){if(s.pose&&m){let e=g.x-s.pose.x,t=g.z-s.pose.z,n=s.pose.heading*Math.PI/180,r=-(e*Math.sin(n)+t*Math.cos(n));r>0?s.fwd+=r:s.back-=r,s.turn+=Math.abs(g.heading-s.pose.heading),s.still=Math.hypot(e,t)<.5&&Math.abs(g.heading-s.pose.heading)<.2?s.still+1:0,s.fwd>=300&&s.turn>=45&&s.still>=3&&(s.stopped=!0)}s.pose={...g}}!e.net.phone.paired.size&&!m?i.push(`Pair the phone with the module: Settings → Bluetooth (PIN 1234).`):m||i.push(`Connect to the module from the phone (Controller or Terminal), then press the buttons.`),m&&s.fwd<300&&i.push(`Drive forward: ${Math.round(s.fwd/10)} of 30 cm so far.`),m&&s.turn<45&&i.push(`Turn left or right: ${Math.round(s.turn)}° of 45° so far.`),s.fwd>=300&&s.turn>=45&&!s.stopped&&i.push(`Now stop the car with S (release the buttons).`),s.rx5v&&i.push(`The ${a.label||`module`}'s RXD gets 5 V straight from the Uno: its input is 3.3 V and it can fail. Put a divider in that wire: Uno TX → 1 kΩ → RXD, and RXD → 2 kΩ → GND.`);let _=s.stopped&&!s.rx5v,v=.2+(m||s.fwd>0?.2:0)+Math.min(1,s.fwd/300)*.25+Math.min(1,s.turn/45)*.2+(s.stopped?.15:0);return _&&i.push(s.back>=100?`Great driving — forward, turning, reversing and stopping all work.`:`It works! For the third star, reverse at least 10 cm with B.`),f(_,v,i,s.back>=100?3:2)}},v=t({name:`Distance dashboard`,parts:[n(`esp`,`esp32`,-120,0,{label:`ESP32`}),n(`sonar`,`hcsr04`,80,-40,{label:`HC-SR04`}),n(`r1`,`resistor`,40,60,{props:{R:1e3},label:`1 kΩ`}),n(`r2`,`resistor`,40,100,{props:{R:2e3},label:`2 kΩ`})],wires:[e(`esp.VIN`,`sonar.VCC`,`red`),e(`esp.GND1`,`sonar.GND`,`black`),e(`esp.GPIO19`,`sonar.TRIG`,`yellow`),e(`sonar.ECHO`,`r1.1`,`green`),e(`r1.2`,`esp.GPIO18`,`green`),e(`esp.GPIO18`,`r2.1`,`green`),e(`r2.2`,`esp.GND2`,`black`)],code:{esp:`// Distance dashboard: an ESP32 measures with an HC-SR04 and serves a page that updates itself.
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
<\/script></body></html>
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
`}}),y={id:`wl-02`,title:`Web dashboard for the distance sensor`,level:`intermediate`,brief:`Put the ESP32 on the lab Wi‑Fi and serve a page that shows what the HC‑SR04 measures — live, on the phone.`,learn:`Joining Wi‑Fi, a WebServer with handlers, why loop() must call server.handleClient(), a JSON endpoint for a self-updating page, and a divider for a 5 V sensor output into a 3.3 V board.`,needs:[{type:`esp32`,n:1,note:`ESP32 DevKit`},{type:`hcsr04`,n:1,note:`HC‑SR04 (runs on 5 V: VCC to VIN)`},{type:`resistor`,n:2,note:`1 kΩ + 2 kΩ divider on ECHO`}],goal:`Open the board's page on the phone and see the right distance for two different obstacle distances (move the obstacle with the sensor's slider).`,hints:[`WiFi.begin("LabNet", "robotics123"); then wait for WL_CONNECTED and print WiFi.localIP().`,`server.on("/", handleRoot); server.begin(); — and server.handleClient(); in loop(), or no page ever loads.`,`Return the distance as text or JSON: server.send(200, "application/json", "{\\"cm\\":" + String(cm, 1) + "}");`,`Keep loop() fast: measure every 100 ms with millis() instead of delay(1000).`,`The HC‑SR04's ECHO is 5 V: ECHO → 1 kΩ → GPIO18, GPIO18 → 2 kΩ → GND.`],starter:(()=>{let e=structuredClone(v);return e.name=`Distance dashboard (start)`,e.devices=e.devices.filter(e=>e.id===`esp`||e.id===`sonar`),e.wires=[],e.code={esp:`// Measure with the HC-SR04 and show the distance on a web page the phone can open.
#include <WiFi.h>
#include <WebServer.h>

WebServer server(80);

void setup() {
  Serial.begin(115200);
}

void loop() {
}
`},e})(),solution:v,check(e,t){let n=c(t,...l,`picow`)[0],r=c(t,`hcsr04`)[0];if(!n)return f(!1,0,[`Add a Wi‑Fi board (ESP32).`]);if(!r)return f(!1,.05,[`Add the HC‑SR04 distance sensor and wire it to the board.`]);let i=p(e,n.id);if(i)return f(!1,.1,[`The sketch does not compile: ${i}`]);let a=d(e,`wl-02`,()=>({lastH:-1,good:[],json:!1,echo5v:!1,timeout:``}));e.devices.get(r.id)?.state?._flags?.echo5v&&(a.echo5v=!0);let o=(e.devices.get(r.id)?.env?.distanceMm??1e3)/10,s=e.net.phone.history;for(let e of s)e.t<=a.lastH||(a.lastH=e.t,e.dev===n.id&&(e.error&&/handleClient|answer/i.test(e.error)&&(a.timeout=e.error),e.status===200&&(/json/.test(e.type)&&(a.json=!0),(e.body.replace(/<[^>]*>/g,` `).match(/-?\d+(\.\d+)?/g)||[]).map(Number).some(e=>Math.abs(e-o)<=2||Math.abs(e/10-o)<=2)&&(a.good.some(e=>Math.abs(e-o)<5)||a.good.push(o)))));let u=[],m=e.net.boards.find(e=>e.dev===n.id)?.wifi?.status===`connected`;m||u.push(`The board is not on Wi‑Fi yet: WiFi.begin("LabNet", "robotics123"); and wait for WL_CONNECTED.`),a.timeout&&u.push(`The phone's browser gave up: ${a.timeout}`),m&&!s.some(e=>e.dev===n.id)&&u.push(`On the phone: join LabNet in Settings, then open the board's address in the Browser.`),a.good.length===1&&u.push(`The page showed ${a.good[0].toFixed(0)} cm correctly. Now move the obstacle (the sensor's distance slider) and check the page follows.`),a.echo5v&&u.push(`ECHO is a 5 V output going straight into a 3.3 V pin: add the 1 kΩ / 2 kΩ divider for the second star.`);let h=a.good.length>=2;h&&!a.json&&u.push(`For the third star, serve the reading as JSON (application/json) and let the page fetch it.`);let g=1+ +!a.echo5v+ +!!a.json;return f(h,.2+(m?.25:0)+(s.some(e=>e.dev===n.id&&e.status===200)?.2:0)+a.good.length*.15,u,g)}},b=s(`ble-arm`),x=(()=>{let e=structuredClone(b);return e.name=`BLE arm (start)`,e.code={esp:`// The arm is wired to a PCA9685 (channels 0–3: base, shoulder, elbow, gripper) with its own 5 V supply.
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
`},e})(),S=[`BASE`,`SHOULDER`,`ELBOW`,`GRIP`],C={id:`wl-03`,title:`Control the arm over BLE`,level:`advanced`,brief:`Make the 4‑axis arm follow the phone's Sliders over Bluetooth Low Energy.`,learn:`A BLE GATT server (service, characteristics, callbacks, advertising), the Nordic UART UUIDs phones recognise, the 20-byte limit of one BLE write, and moving servos smoothly from a separate supply.`,needs:[{type:`esp32`,n:1,note:`ESP32 (Classic Bluetooth and BLE) or ESP32‑C3 (BLE only)`},{type:`pca9685`,n:1,note:`servo driver`},{type:`arm_4dof`,n:1,note:`4‑axis arm`},{type:`psu_5v`,n:1,note:`servo supply`}],goal:`Connect from the phone over BLE and move at least three joints by 20° or more with the sliders.`,hints:[`Use the BLE library: #include <BLEDevice.h>, <BLEServer.h>, <BLE2902.h>. BluetoothSerial is Classic Bluetooth, which the ESP32‑C3 does not have and phones' BLE apps cannot use.`,`Nordic UART Service: service 6E400001-B5A3-F393-E0A9-E50E24DCCA9E, RX (phone → board, WRITE) …0002, TX (board → phone, NOTIFY) …0003.`,`A class deriving from BLECharacteristicCallbacks with void onWrite(BLECharacteristic *c) receives every slider message.`,`Start advertising again in onDisconnect(), or the phone cannot reconnect.`,`Move servos a degree at a time in loop() (delay(15)) instead of jumping: gentler on the supply.`],starter:x,solution:b,check(e,t){let n=c(t,`esp32`,`esp32c3`)[0],r=c(t,`arm_4dof`,`arm_6dof`)[0];if(!n)return f(!1,0,[`The arm needs an ESP32 or ESP32‑C3: they have Bluetooth LE.`]);if(!r)return f(!1,0,[`Put the 4‑axis arm back (Missions → restart).`]);let i=p(e,n.id);if(i)return f(!1,.1,[/BluetoothSerial/.test(i)?`BluetoothSerial is Classic Bluetooth${n.type===`esp32c3`?`, which the ESP32‑C3 does not have`:``}, and the phone's Sliders talk BLE. Use BLEDevice.h with a Nordic UART service (see the hints). (${i})`:`The sketch does not compile: ${i}`]);let a=d(e,`wl-03`,()=>({start:null,moved:{},brownout:!1,linked:!1}));e.events.some(e=>e.dev===n.id&&/brownout/i.test(e.msg))&&(a.brownout=!0);let o=h(e,n.id);o&&(a.linked=!0);let s=Object.fromEntries(S.map(t=>[t,e.devices.get(`${r.id}/${t}`)?.phys?.angle]).filter(([,e])=>Number.isFinite(e)));if(a.start||={...s},o&&e.net.phone.sent.ble>0)for(let[e,t]of Object.entries(s))a.moved[e]=Math.max(a.moved[e]||0,Math.abs(t-a.start[e]));else a.linked||(a.start={...s});let l=Object.values(a.moved).filter(e=>e>=20).length,u=[];a.linked?l<3&&u.push(`Move the sliders: ${l} of 3 joints have moved 20° or more.`):u.push(`Connect from the phone: Sliders (or Terminal → BLE) and pick your board. It must advertise: BLEDevice::startAdvertising().`),a.brownout&&u.push(`The board reset itself (brownout) while the servos moved: give the servos their own 5 V supply into the PCA9685's V+ and connect only GND to the board.`);let m=l>=3&&!a.brownout,g=!e.events.some(e=>e.dev===r.id&&e.level===`warn`);return f(m,.2+(a.linked?.3:0)+l*.15,u,2+ +!!g)}},w=`sender`,T=`receiver`,E=e=>`// ESP-NOW sender: sends the button state to the receiver board when it changes (and every 200 ms anyway).
#include <esp_now.h>
#include <WiFi.h>

uint8_t receiverAddress[] = {${e.split(`:`).map(e=>`0x`+e).join(`, `)}};   // ${e}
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
`,D=`// ESP-NOW receiver: lights the LED while the sender's button is pressed.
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
`,O=()=>[n(w,`esp32`,-160,0,{label:`ESP32 sender`}),n(`btn`,`pushbutton`,-160,120,{label:`Button`}),n(T,`esp32`,160,0,{label:`ESP32 receiver`}),n(`r1`,`resistor`,240,100,{props:{R:220},label:`220 Ω`}),n(`led`,`led`,300,100,{props:{color:`green`},label:`LED`})],k=()=>[e(`${w}.GPIO4`,`btn.A`,`yellow`),e(`btn.B`,`${w}.GND1`,`black`),e(`${T}.GPIO16`,`r1.1`,`green`),e(`r1.2`,`led.A`,`green`),e(`led.K`,`${T}.GND1`,`black`)],A=t({name:`ESP-NOW button → LED`,parts:O(),wires:k(),code:{[w]:E(o(T,`esp32`)),[T]:D}}),j=[_,y,C,{id:`wl-04`,title:`Pair two ESP32s with ESP‑NOW`,level:`advanced`,brief:`Two ESP32s, no wires and no router between them: pressing the button on one lights the LED on the other.`,learn:`ESP‑NOW: Wi‑Fi station mode, MAC addresses, peers, sending a struct as bytes, the send callback that tells you whether the frame was delivered, and the receive callback.`,needs:[{type:`esp32`,n:2,note:`two ESP32 boards`},{type:`pushbutton`,n:1,note:`on the sender, GPIO to GND with INPUT_PULLUP`},{type:`led`,n:1,note:`on the receiver, with a 220 Ω resistor`}],goal:`Press and release the sender's button twice: the receiver's LED must follow each time within a fraction of a second.`,hints:[`Both boards: WiFi.mode(WIFI_STA); then esp_now_init(). The receiver prints its MAC with WiFi.macAddress().`,`The sender needs the receiver's MAC in uint8_t receiverAddress[] = {0x24, …}; and esp_now_add_peer() with that address.`,`Send a struct: esp_now_send(receiverAddress, (uint8_t *)&msg, sizeof(msg));`,`Receiver: esp_now_register_recv_cb(onReceive); and memcpy(&msg, data, sizeof(msg)); inside it. Keep the callback short: set a variable, use it in loop().`,`If the send callback reports a failure, the MAC address is wrong or the receiver is not running.`],starter:t({name:`ESP-NOW button → LED (start)`,parts:O(),wires:k(),code:{[w]:`// Send the button state (GPIO4, to GND) to the other ESP32 with ESP-NOW.
#include <esp_now.h>
#include <WiFi.h>

void setup() {
  Serial.begin(115200);
}

void loop() {
}
`,[T]:`// Light the LED on GPIO16 while the other board's button is pressed.
#include <esp_now.h>
#include <WiFi.h>

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  Serial.println(WiFi.macAddress());   // the sender needs this address
}

void loop() {
}
`}}),solution:A,check(e,t){let n=c(t,`esp32`,`esp32c3`,`esp8266`),r=c(t,`pushbutton`)[0],i=c(t,`led`)[0];if(n.length<2)return f(!1,0,[`ESP‑NOW needs two ESP boards: add a second ESP32.`]);if(!r||!i)return f(!1,.05,[`Add a pushbutton to one board and an LED (with a resistor) to the other.`]);let s=n.map(e=>e.id),l=n.find(e=>e.id===m(t,r.id,s)),u=n.find(e=>e.id===m(t,i.id,s));for(let r of n.map(e=>e.id)){let n=p(e,r);if(n)return f(!1,.1,[`The sketch of ${t.devices.find(e=>e.id===r).label} does not compile: ${n}`])}let h=[];l&&u&&l.id===u.id&&h.push(`The button and the LED are on the same board: put the LED on the other ESP32, so the message has to go over the air.`);let g=d(e,`wl-04`,()=>({pressed:!1,waiting:null,on:0,off:0,missed:0})),_=e.devices.get(r.id),v=e.devices.get(i.id),y=()=>{let t=!!_?.env?.pressed,n=(v?.state?.i||0)>.002,r=e.tUs/1e6;t!==g.pressed&&(g.waiting?.want===!0&&g.missed++,g.pressed=t,g.waiting=t||g.waiting?.lit?{want:t,at:r}:null),g.waiting&&(n===g.waiting.want?(n?g.on++:g.off++,g.waiting=n?{want:null,lit:!0,at:r}:null):g.waiting.want!==null&&r-g.waiting.at>.3&&(g.missed++,g.waiting=null))};if(y(),a(e,y),g.missed&&!g.on){let t=l&&e.events.find(e=>e.dev===l.id&&/ESP.NOW|delivered|MAC/i.test(e.msg));h.push(t?`The LED did not follow the button. ${t.msg}`:`The LED did not follow the button: check that the sender adds the receiver as a peer and sends when the button changes.`),u&&h.push(`The receiver's Wi‑Fi MAC address is ${o(u.id,u.type)}.`)}else(g.on<2||g.off<2)&&h.push(`Press and release the sender's button twice: the LED followed ${g.on} press${g.on===1?``:`es`} and ${g.off} release${g.off===1?``:`s`} so far.`);return f(g.on>=2&&g.off>=2&&!(l&&u&&l.id===u.id),.2+(g.on+g.off)*.18,h,3-Math.min(2,g.missed))}}].map(i);export{j as WIRELESS_MISSIONS};