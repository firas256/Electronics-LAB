// Gadgets: a NeoPixel (WS2812) ring with its own 5 V supply, a pan-tilt head steered with an IR remote, and a settings
// menu on an ESP32-C3 SuperMini driven by a rotary encoder.
import { part, wire, plug, project, railHole } from './build.js';

// ---------------------------------------------------------------------------------------------------------------
const RING = `/*
  NeoPixel ring
  -------------
  16 WS2812 LEDs, each with its own tiny chip: the Uno sends one long
  stream of colour data on a single wire and every LED keeps its 24 bits
  (green, red, blue) and passes the rest on.

  Wiring that keeps a ring alive (the classic NeoPixel rules):
  - Power from a 5 V supply, not the Uno: at full white each LED draws
    up to 60 mA, so 16 LEDs can want almost 1 A.
  - A 1000 uF capacitor across 5 V and GND (on the breadboard rails, next
    to the ring's power wires) soaks up the current surge at switch-on.
  - A 330 ohm resistor in the data line, near the ring, stops ringing on
    the wire and protects the first LED's input.
  - GND of the supply joined to the Uno's GND, so the data signal has a
    common reference.
  The sketch also keeps the brightness at 60/255 - plenty indoors.
*/
#include <Adafruit_NeoPixel.h>

const int RING_PIN = 6;
const int LEDS = 16;
Adafruit_NeoPixel ring(LEDS, RING_PIN, NEO_GRB + NEO_KHZ800);

void setup() {
  Serial.begin(9600);
  ring.begin();
  ring.setBrightness(60);
  ring.show();                                 // all off
  Serial.println("NeoPixel ring: rainbow, then a comet");
}

// colour wheel: 0..65535 around the rainbow
void rainbow(unsigned long ms) {
  unsigned long start = millis();
  while (millis() - start < ms) {
    unsigned int base = (millis() - start) * 30;   // spin speed
    for (int i = 0; i < LEDS; i++) {
      ring.setPixelColor(i, ring.gamma32(ring.ColorHSV(base + i * 65536L / LEDS)));
    }
    ring.show();
    delay(20);
  }
}

// one bright LED going round with a fading tail
void comet(uint32_t color, int laps) {
  for (int step = 0; step < laps * LEDS; step++) {
    for (int i = 0; i < LEDS; i++) {
      uint32_t c = ring.getPixelColor(i);      // fade everything a little
      uint8_t r = (c >> 16) & 0xFF, g = (c >> 8) & 0xFF, b = c & 0xFF;
      ring.setPixelColor(i, r * 6 / 10, g * 6 / 10, b * 6 / 10);
    }
    ring.setPixelColor(step % LEDS, color);
    ring.show();
    delay(50);
  }
}

void loop() {
  Serial.println("rainbow");
  rainbow(4000);
  Serial.println("comet");
  comet(ring.Color(0, 120, 255), 3);
}
`;

function ring() {
  const bb = part('bb', 'breadboard_half', 60, 30, { label: 'Breadboard' });
  return project({
    name: 'NeoPixel ring',
    parts: [
      part('ring', 'ws2812_strip', 60, -60, { props: { count: 16, shape: 'ring' }, label: 'NeoPixel ring (16)' }),
      part('psu', 'psu_5v', -150, -60, { props: { amps: 2 }, label: '5 V 2 A adapter' }),
      part('uno', 'uno', -40, 110, { label: 'Arduino Uno' }),
      bb,
      plug(bb, 'r1', 'resistor', { 1: 'c10', 2: 'c14' }, { props: { R: 330 }, label: '330 Ω data resistor' }),
      plug(bb, 'cap', 'capacitor', { '+': 'c24', '-': 'c26' }, { props: { C: 1000e-6, V: 10 }, label: '1000 µF capacitor' }),
    ],
    wires: [
      // 5 V supply on the breadboard rails, the capacitor across them, the ring's power from there
      wire('psu.V+', 'bb.TP1', 'red'),
      wire('psu.V-', 'bb.TN1', 'black'),
      wire('bb.a24', `bb.${railHole('TP', 24)}`, 'red'),
      wire('bb.a26', `bb.${railHole('TN', 26)}`, 'black'),
      wire(`bb.${railHole('TP', 28)}`, 'ring.5V', 'red'),
      wire(`bb.${railHole('TN', 29)}`, 'ring.GND', 'black'),
      // data: D6 → 330 Ω → DIN, and the Uno's GND on the same − rail
      wire('uno.D6', 'bb.a10', 'green'),
      wire('bb.a14', 'ring.DIN', 'green'),
      wire('uno.GND3', `bb.${railHole('TN', 4)}`, 'black'),
    ],
    code: { uno: RING },
  });
}

// ---------------------------------------------------------------------------------------------------------------
const PAN_TILT = `/*
  IR remote pan-tilt
  ------------------
  Point the pan-tilt head with the little IR remote:
     2 = up     8 = down     4 = left     6 = right     5 = centre
  Every press moves the head 5 degrees.

  The IR receiver (VS1838B) turns the remote's 38 kHz light flashes into
  pulses; the IRremote library decodes them into key codes (NEC protocol).

  Power: the two SG90 servos run from a 5 V adapter, GND joined to the
  Uno's GND. The IR receiver runs from the Uno's 5 V.
*/
#include <IRremote.hpp>
#include <Servo.h>

const int IR_PIN = 2;
const int PAN_PIN = 9;
const int TILT_PIN = 10;

// the remote's command codes
const byte KEY_UP = 0x18;       // 2
const byte KEY_DOWN = 0x52;     // 8
const byte KEY_LEFT = 0x08;     // 4
const byte KEY_RIGHT = 0x5A;    // 6
const byte KEY_CENTRE = 0x1C;   // 5

const int STEP = 5;             // degrees per key press

Servo pan, tilt;
int panAngle = 90, tiltAngle = 90;

void setup() {
  Serial.begin(9600);
  pan.attach(PAN_PIN, 500, 2400);     // SG90: 500-2400 us
  tilt.attach(TILT_PIN, 500, 2400);
  pan.write(panAngle);
  tilt.write(tiltAngle);
  IrReceiver.begin(IR_PIN);
  Serial.println("Pan-tilt ready: 2/4/6/8 to move, 5 to centre");
}

void loop() {
  if (!IrReceiver.decode()) return;
  byte key = IrReceiver.decodedIRData.command;
  IrReceiver.resume();                  // ready for the next code

  if (key == KEY_UP) tiltAngle += STEP;
  else if (key == KEY_DOWN) tiltAngle -= STEP;
  else if (key == KEY_LEFT) panAngle += STEP;
  else if (key == KEY_RIGHT) panAngle -= STEP;
  else if (key == KEY_CENTRE) { panAngle = 90; tiltAngle = 90; }
  else {
    Serial.print("Unused key 0x");
    Serial.println(key, HEX);
    return;
  }
  panAngle = constrain(panAngle, 0, 180);
  tiltAngle = constrain(tiltAngle, 45, 135);    // the bracket hits its stops beyond this
  pan.write(panAngle);
  tilt.write(tiltAngle);
  Serial.print("pan ");
  Serial.print(panAngle);
  Serial.print("  tilt ");
  Serial.println(tiltAngle);
}
`;

function panTilt() {
  return project({
    name: 'IR remote pan-tilt',
    parts: [
      part('head', 'pan_tilt', 40, -80, { props: { payload: 'laser' }, label: 'Pan-tilt head' }),
      part('psu', 'psu_5v', -130, -60, { props: { amps: 2 }, label: '5 V 2 A adapter' }),
      part('rail', 'power_rail', -40, 0, { label: 'Servo power' }),
      part('ir', 'ir_receiver', 90, 60, { label: 'IR receiver' }),
      part('uno', 'uno', 0, 120, { label: 'Arduino Uno' }),
    ],
    wires: [
      wire('psu.V+', 'rail.V1', 'red'),
      wire('psu.V-', 'rail.G1', 'black'),
      wire('head.PAN_VCC', 'rail.V4', 'red'),
      wire('head.PAN_GND', 'rail.G4', 'black'),
      wire('head.TILT_VCC', 'rail.V5', 'red'),
      wire('head.TILT_GND', 'rail.G5', 'black'),
      wire('rail.G8', 'uno.GND3', 'black'),
      wire('head.PAN_SIG', 'uno.D9', 'orange'),
      wire('head.TILT_SIG', 'uno.D10', 'yellow'),
      wire('ir.VCC', 'uno.5V', 'red'),
      wire('ir.GND', 'uno.GND1', 'black'),
      wire('ir.S', 'uno.D2', 'green'),
    ],
    code: { uno: PAN_TILT },
  });
}

// ---------------------------------------------------------------------------------------------------------------
const MENU = `/*
  Rotary encoder menu
  -------------------
  The interface of countless gadgets: one knob that turns and clicks.
  Turn it to move the highlight, press it to change a setting (the value
  is then shown inverted), turn to adjust, press again to keep it.

    SETTINGS
    > Brightness   60%
      Blink        Off
      Screen    Normal
      Reset

  The settings drive the LED on GPIO10 (brightness with PWM, blinking).
  PWM switches the pin fully on and off 1000 times a second; the eye
  averages the flashes, so at 30% the LED gives a third of its light.

  KY-040 encoder: CLK and DT give two square waves a quarter step apart
  (quadrature); which one changes first tells the direction. The module
  has 10 kOhm pull-ups on CLK and DT (powered from 3.3 V here, so the
  C3's pins only ever see 3.3 V); its push switch SW has none, so the
  sketch uses INPUT_PULLUP. The Encoder library counts every edge with
  interrupts: 4 counts per click. Turning clockwise, CLK changes before
  DT; giving the library DT first makes clockwise count up.

  SuperMini pins: OLED on its I2C pins GPIO8 (SDA) and GPIO9 (SCL),
  encoder CLK GPIO3, DT GPIO4, SW GPIO5, LED + 100 ohm on GPIO10.
  On a 3.3 V pin a red LED (about 2 V) gets (3.3 - 2) / 100 = about
  12 mA through 100 ohm: bright, and well inside the pin's 20 mA. The
  220 ohm usual on a 5 V Arduino would leave it at a dim 6 mA.
*/
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Encoder.h>

const int CLK_PIN = 3;
const int DT_PIN = 4;
const int SW_PIN = 5;
const int LED_PIN = 10;

Adafruit_SSD1306 oled(128, 64, &Wire, -1);
Encoder knob(DT_PIN, CLK_PIN);      // DT first: clockwise then counts up

const int ITEMS = 4;
const char* const LABEL[ITEMS] = {"Brightness", "Blink", "Screen", "Reset"};
const char* const BLINK_NAME[3] = {"Off", "Slow", "Fast"};

int brightness = 60;          // percent
int blinkMode = 0;            // 0 off, 1 slow (1 Hz), 2 fast (4 Hz)
bool dimScreen = false;

int cursor = 0;               // highlighted item
bool editing = false;
long lastCount = 0;           // encoder counts already used
bool lastButton = HIGH;
unsigned long buttonAt = 0;
bool redraw = true;

void defaults() {
  brightness = 60;
  blinkMode = 0;
  dimScreen = false;
}

// turn = clicks since last time (+ clockwise)
void turned(int turn) {
  if (!editing) {
    cursor = constrain(cursor + turn, 0, ITEMS - 1);
  } else if (cursor == 0) {
    brightness = constrain(brightness + turn * 5, 0, 100);
  } else if (cursor == 1) {
    blinkMode = constrain(blinkMode + turn, 0, 2);
  } else if (cursor == 2) {
    dimScreen = !dimScreen;
  }
  redraw = true;
}

void pressed() {
  if (cursor == 3) {
    defaults();
    Serial.println("Settings reset");
  } else {
    editing = !editing;
  }
  redraw = true;
}

void valueText(int i, char* out) {
  if (i == 0) sprintf(out, "%d%%", brightness);
  else if (i == 1) strcpy(out, BLINK_NAME[blinkMode]);
  else if (i == 2) strcpy(out, dimScreen ? "Dim" : "Normal");
  else out[0] = 0;
}

void draw() {
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setCursor(0, 0);
  oled.print("SETTINGS");
  for (int i = 0; i < ITEMS; i++) {
    int y = 16 + i * 12;
    char value[8];
    valueText(i, value);
    oled.setCursor(0, y);
    oled.print(i == cursor ? "> " : "  ");
    oled.print(LABEL[i]);
    int x = 128 - 6 * strlen(value);
    if (i == cursor && editing) {              // the value being changed: inverted
      oled.fillRect(x - 2, y - 1, 6 * strlen(value) + 2, 10, SSD1306_WHITE);
      oled.setTextColor(SSD1306_BLACK);
    }
    oled.setCursor(x, y);
    oled.print(value);
    oled.setTextColor(SSD1306_WHITE);
  }
  oled.display();
  oled.dim(dimScreen);
}

void setup() {
  Serial.begin(115200);
  pinMode(SW_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
  Wire.begin(8, 9);                            // the SuperMini's SDA, SCL
  if (!oled.begin(SSD1306_SWITCHCAPVCC, 0x3C)) Serial.println("OLED not found at 0x3C");
  Serial.println("Menu ready: turn and press the knob");
}

void loop() {
  // the encoder: act on whole clicks (4 counts each)
  long count = knob.read();
  int turn = 0;
  while (count - lastCount >= 4) { turn++; lastCount += 4; }
  while (count - lastCount <= -4) { turn--; lastCount -= 4; }
  if (turn) turned(turn);

  // the push switch: LOW while pressed; ignore bounces for 30 ms
  bool b = digitalRead(SW_PIN);
  if (b != lastButton && millis() - buttonAt > 30) {
    buttonAt = millis();
    lastButton = b;
    if (b == LOW) pressed();
  }

  // the LED follows the settings
  bool lit = true;
  if (blinkMode == 1) lit = millis() % 1000 < 500;
  if (blinkMode == 2) lit = millis() % 250 < 125;
  analogWrite(LED_PIN, lit ? brightness * 255 / 100 : 0);

  if (redraw) {
    redraw = false;
    draw();
    Serial.printf("brightness:%d,blink:%d,dim:%d\\n", brightness, blinkMode, dimScreen);
  }
  delay(2);
}
`;

function menu() {
  const bb = part('bb', 'breadboard_half', 60, 70, { label: 'Breadboard' });
  return project({
    name: 'Rotary encoder menu',
    parts: [
      // the board behind the screen, so no wire crosses it
      part('c3', 'esp32c3', -60, -40, { label: 'ESP32-C3 SuperMini' }),
      part('oled', 'oled_ssd1306', -60, 40, { label: 'OLED 128×64' }),
      part('enc', 'encoder_ky040', 40, -30, { label: 'Rotary encoder' }),
      bb,
      plug(bb, 'r1', 'resistor', { 1: 'c10', 2: 'c14' }, { props: { R: 100 }, label: '100 Ω resistor' }),
      plug(bb, 'led', 'led', { A: 'e14', K: 'e15' }, { props: { color: 'red' }, label: 'Red LED' }),
    ],
    wires: [
      // OLED on the SuperMini's I2C pins
      wire('c3.3V3', 'oled.VCC', 'red'),
      wire('c3.GND', 'oled.GND', 'black'),
      wire('c3.GPIO8', 'oled.SDA', 'blue'),
      wire('c3.GPIO9', 'oled.SCL', 'yellow'),
      // encoder at 3.3 V
      wire('enc.+', 'c3.3V3', 'red'),
      wire('enc.GND', 'c3.GND', 'black'),
      wire('enc.CLK', 'c3.GPIO3', 'green'),
      wire('enc.DT', 'c3.GPIO4', 'purple'),
      wire('enc.SW', 'c3.GPIO5', 'white'),
      // LED: GPIO10 → 100 Ω → LED → GND (about 12 mA from 3.3 V)
      wire('c3.GPIO10', 'bb.a10', 'orange'),
      wire('bb.a15', `bb.${railHole('TN', 15)}`, 'black'),
      wire('c3.GND', 'bb.TN1', 'black'),
    ],
    code: { c3: MENU },
    env: { enc: { position: 0, pressed: false } },
  });
}

export const RING_EXAMPLE = {
  id: 'neopixel-ring',
  title: 'NeoPixel ring',
  blurb: 'A 16-LED WS2812 ring spins a rainbow and a comet. Wired by the rules: its own 5 V supply, a 1000 µF capacitor, a 330 Ω data resistor and a shared ground.',
  level: 'starter',
  tags: ['Uno', 'NeoPixel', 'WS2812', 'LED', 'Adafruit_NeoPixel'],
  project: ring(),
};

export const PAN_TILT_EXAMPLE = {
  id: 'ir-pan-tilt',
  title: 'IR remote pan-tilt',
  blurb: 'Steer a two-servo pan-tilt head with the IR remote: the IRremote library decodes the key presses into angles.',
  level: 'intermediate',
  tags: ['Uno', 'IR remote', 'IRremote', 'servo', 'pan-tilt'],
  project: panTilt(),
};

export const MENU_EXAMPLE = {
  id: 'encoder-menu',
  title: 'Rotary encoder menu',
  blurb: 'An ESP32-C3 SuperMini, an OLED and a KY-040 knob: turn to pick a setting, press to change it. The settings drive an LED (brightness, blinking).',
  level: 'intermediate',
  tags: ['ESP32-C3', 'rotary encoder', 'KY-040', 'OLED', 'menu', 'Encoder.h'],
  project: menu(),
};
