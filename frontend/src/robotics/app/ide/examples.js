// Code workspace — the Examples menu (File → Examples in the IDE): short sketches written for this lab, opened in
// the editor of the selected board. Each example lists the boards it is written for and builds its code for one
// of them (pins that exist and are safe on that board, Servo.h vs ESP32Servo.h, the ADC range…). The full wired
// projects are the app's EXAMPLES (app/examples/); these are code only. tests/robotics-ide.test.mjs compiles every
// example for every board it lists with the real compiler.

const ALL = ['uno', 'nano', 'mega', 'esp32', 'esp32c3', 'esp8266', 'pico'];

// pins per board: chosen to be free, not boot-strapping pins, PWM-capable where needed
const AVR_PINS = { core: 'avr', pwm: 9, btn: 2, pot: 'A0', servo: 9, buzzer: 8, np: 6, steps: [8, 9, 10, 11], stepPin: 3, dirPin: 4, dht: 7, hxDout: 3, hxSck: 4, ir: 11, vref: '5.0', adcMax: 1023, name: 'Uno' };
const PINS = {
  uno: AVR_PINS,
  nano: { ...AVR_PINS, name: 'Nano' },
  mega: { ...AVR_PINS, name: 'Mega' },
  esp32: { core: 'esp32', pwm: 16, btn: 4, pot: 34, servo: 18, buzzer: 25, np: 13, steps: [32, 33, 25, 26], stepPin: 26, dirPin: 27, dht: 27, hxDout: 32, hxSck: 33, ir: 14, vref: '3.3', adcMax: 4095, name: 'ESP32' },
  esp32c3: { core: 'esp32c3', pwm: 10, btn: 4, pot: 'A0', servo: 7, buzzer: 6, np: 3, steps: [4, 5, 6, 7], stepPin: 5, dirPin: 6, dht: 3, hxDout: 5, hxSck: 6, ir: 4, vref: '3.3', adcMax: 4095, name: 'ESP32-C3' },
  esp8266: { core: 'esp8266', pwm: 'D5', btn: 'D6', pot: 'A0', servo: 'D7', buzzer: 'D5', np: 'D7', steps: ['D5', 'D6', 'D7', 'D0'], stepPin: 'D5', dirPin: 'D6', dht: 'D7', hxDout: 'D5', hxSck: 'D6', ir: 'D5', vref: '3.3', adcMax: 1023, name: 'ESP8266' },
  pico: { core: 'rp2040', pwm: 15, btn: 14, pot: 'A0', servo: 16, buzzer: 17, np: 6, steps: [2, 3, 4, 5], stepPin: 2, dirPin: 3, dht: 7, hxDout: 8, hxSck: 9, ir: 10, vref: '3.3', adcMax: 1023, name: 'Pico' },
};
export const examplePins = type => PINS[type] || PINS.uno;
const isEsp32 = P => P.core === 'esp32' || P.core === 'esp32c3';
const servoInclude = P => (isEsp32(P) ? '#include <ESP32Servo.h>   // on the ESP32 family servos use the ESP32Servo library' : '#include <Servo.h>');
const activeLow = P => P.core === 'esp32c3' || P.core === 'esp8266';
const baud = P => (P.core === 'avr' ? 9600 : 115200);

const BASICS = [
  {
    id: 'blink', title: 'Blink', cat: 'Basics', blurb: 'Turn the on-board LED on and off every second.',
    code: P => `/*
  Blink
  The board's own LED goes on for one second, then off for one second, forever.
  LED_BUILTIN is the pin of that LED on every board, so this runs anywhere.${activeLow(P) ? `
  On the ${P.name} the LED is wired the other way round: LOW lights it.` : ''}
*/

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);     // the LED pin drives current out
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);  // ${activeLow(P) ? 'LED off (active LOW)' : 'LED on'}
  delay(1000);                      // wait a second
  digitalWrite(LED_BUILTIN, LOW);   // ${activeLow(P) ? 'LED on' : 'LED off'}
  delay(1000);
}
`,
  },
  {
    id: 'analog-read-serial', title: 'AnalogReadSerial', cat: 'Basics', blurb: 'Read a potentiometer and print the number.',
    code: P => `/*
  AnalogReadSerial
  Prints the value of a potentiometer (or any analog sensor) ten times a second.
  Wiring: pot outer legs to ${P.vref} V and GND, middle leg (wiper) to ${P.pot}.
  Open the Serial Monitor at ${baud(P)} baud, or the Serial Plotter to see a graph.
*/

void setup() {
  Serial.begin(${baud(P)});
}

void loop() {
  int raw = analogRead(${P.pot});   // 0 … ${P.adcMax}
  Serial.println(raw);
  delay(100);
}
`,
  },
  {
    id: 'digital-read-serial', title: 'DigitalReadSerial', cat: 'Basics', blurb: 'Print whether a push button is pressed.',
    code: P => `/*
  DigitalReadSerial
  Prints 1 while a button is up and 0 while it is pressed.
  Wiring: one side of the button to pin ${P.btn}, the other side to GND.
  INPUT_PULLUP switches on the chip's own pull-up resistor, so no resistor is needed
  and the pin reads HIGH until the button connects it to GND.
*/

const int buttonPin = ${P.btn};

void setup() {
  Serial.begin(${baud(P)});
  pinMode(buttonPin, INPUT_PULLUP);
}

void loop() {
  int state = digitalRead(buttonPin);
  Serial.println(state);
  delay(50);
}
`,
  },
  {
    id: 'fade', title: 'Fade', cat: 'Basics', blurb: 'Fade an LED up and down with PWM.',
    code: P => `/*
  Fade
  Brightens and dims an LED smoothly with analogWrite() (PWM).
  Wiring: pin ${P.pwm} → 220 Ω resistor → LED long leg; LED short leg → GND.${P.core === 'avr' ? '\n  Only pins with a ~ next to them (3, 5, 6, 9, 10, 11 on the Uno) can do PWM.' : ''}
*/

const int ledPin = ${P.pwm};
int brightness = 0;   // 0 = off, 255 = full
int step = 5;         // how much it changes each time

void setup() {
  pinMode(ledPin, OUTPUT);
}

void loop() {
  analogWrite(ledPin, brightness);
  brightness = brightness + step;
  if (brightness <= 0 || brightness >= 255) {
    step = -step;     // turn around at either end
  }
  delay(30);
}
`,
  },
  {
    id: 'read-analog-voltage', title: 'ReadAnalogVoltage', cat: 'Basics', blurb: 'Turn an analog reading into volts.',
    code: P => `/*
  ReadAnalogVoltage
  Converts the reading on ${P.pot} into volts and prints it.
  The ${P.name}'s ADC turns 0 … ${P.vref} V into 0 … ${P.adcMax}.${P.core === 'avr' ? '' : '\n  Never put more than 3.3 V on a pin of this board.'}
*/

void setup() {
  Serial.begin(${baud(P)});
}

void loop() {
  int raw = analogRead(${P.pot});
  float volts = raw * (${P.vref} / ${P.adcMax}.0);
  Serial.print("Voltage: ");
  Serial.print(volts, 2);
  Serial.println(" V");
  delay(200);
}
`,
  },
  {
    id: 'blink-without-delay', title: 'BlinkWithoutDelay', cat: 'Digital', blurb: 'Blink with millis() so loop() stays free.',
    code: () => `/*
  BlinkWithoutDelay
  Blinks the LED without delay(): loop() keeps running, so the board can read
  sensors or buttons at the same time. It checks the clock instead of waiting.
*/

const unsigned long interval = 500;   // ms between changes
unsigned long lastChange = 0;
bool ledOn = false;

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  unsigned long now = millis();
  if (now - lastChange >= interval) {   // this subtraction still works when millis() rolls over
    lastChange = now;
    ledOn = !ledOn;
    digitalWrite(LED_BUILTIN, ledOn ? HIGH : LOW);
  }
  // other work can go here — it runs thousands of times a second
}
`,
  },
  {
    id: 'button', title: 'Button', cat: 'Digital', blurb: 'Light the LED while a button is pressed.',
    code: P => `/*
  Button
  The on-board LED follows a push button.
  Wiring: button between pin ${P.btn} and GND (INPUT_PULLUP: pressed reads LOW).
*/

const int buttonPin = ${P.btn};

void setup() {
  pinMode(buttonPin, INPUT_PULLUP);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  bool pressed = digitalRead(buttonPin) == LOW;
  digitalWrite(LED_BUILTIN, pressed ? ${activeLow(P) ? 'LOW : HIGH);   // this board\'s LED lights on LOW' : 'HIGH : LOW);'}
}
`,
  },
  {
    id: 'state-change', title: 'StateChangeDetection', cat: 'Digital', blurb: 'Count button presses (edges, not levels).',
    code: P => `/*
  StateChangeDetection
  Counts how many times a button is pressed. It reacts to the moment the button
  goes down (the edge), not to it being held. Every 4th press toggles the LED.
  Wiring: button between pin ${P.btn} and GND.
*/

const int buttonPin = ${P.btn};
int presses = 0;
int lastState = HIGH;

void setup() {
  Serial.begin(${baud(P)});
  pinMode(buttonPin, INPUT_PULLUP);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  int state = digitalRead(buttonPin);
  if (state != lastState) {
    if (state == LOW) {             // it just went down
      presses++;
      Serial.print("Presses: ");
      Serial.println(presses);
    }
    delay(20);                      // let the contacts settle
  }
  lastState = state;
  digitalWrite(LED_BUILTIN, (presses / 4) % 2 ? HIGH : LOW);
}
`,
  },
  {
    id: 'debounce', title: 'Debounce', cat: 'Digital', blurb: 'Toggle the LED cleanly from a bouncy button.',
    code: P => `/*
  Debounce
  Real button contacts bounce for a few milliseconds, which looks like many presses.
  A new level only counts after it has stayed the same for 50 ms. Each press toggles the LED.
  Wiring: button between pin ${P.btn} and GND.
*/

const int buttonPin = ${P.btn};
const unsigned long settleMs = 50;

int stableState = HIGH;     // the debounced level
int lastReading = HIGH;     // the raw level last time
unsigned long changedAt = 0;
bool ledOn = false;

void setup() {
  pinMode(buttonPin, INPUT_PULLUP);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  int reading = digitalRead(buttonPin);
  if (reading != lastReading) {
    changedAt = millis();     // still bouncing: restart the wait
    lastReading = reading;
  }
  if (millis() - changedAt > settleMs && reading != stableState) {
    stableState = reading;
    if (stableState == LOW) ledOn = !ledOn;   // count presses, not releases
  }
  digitalWrite(LED_BUILTIN, ledOn ? HIGH : LOW);
}
`,
  },
  {
    id: 'tone', title: 'Tone', cat: 'Digital', blurb: 'Play a short tune on a buzzer.',
    code: P => `/*
  Tone
  Plays a short rising tune on a passive buzzer, then waits and repeats.
  Wiring: buzzer + to pin ${P.buzzer}, buzzer − to GND (a 100 Ω resistor in series keeps the pin safe).
  An active buzzer (one that beeps on its own) only needs HIGH/LOW, not tone().
*/

const int buzzerPin = ${P.buzzer};
// note frequencies in Hz: C5 D5 E5 G5 C6
const int notes[] = { 523, 587, 659, 784, 1047 };
const int noteMs[] = { 200, 200, 200, 300, 500 };
const int count = sizeof(notes) / sizeof(notes[0]);

void setup() {
  pinMode(buzzerPin, OUTPUT);
}

void loop() {
  for (int i = 0; i < count; i++) {
    tone(buzzerPin, notes[i], noteMs[i]);
    delay(noteMs[i] * 13 / 10);   // a small gap between notes
  }
  noTone(buzzerPin);
  delay(2000);
}
`,
  },
  {
    id: 'calibration', title: 'Calibration', cat: 'Analog', blurb: 'Learn a sensor\'s range in the first 5 seconds.',
    code: P => `/*
  Calibration
  For the first five seconds, move the sensor through its whole range (turn the pot,
  shade and light a photoresistor). The sketch remembers the lowest and highest
  readings, then maps that range to 0–255 for the LED brightness.
  Wiring: sensor on ${P.pot}; LED with 220 Ω resistor on pin ${P.pwm}.
*/

const int sensorPin = ${P.pot};
const int ledPin = ${P.pwm};
int lowest = ${P.adcMax};
int highest = 0;

void setup() {
  Serial.begin(${baud(P)});
  pinMode(ledPin, OUTPUT);
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);   // the on-board LED shows that calibration is running
  unsigned long start = millis();
  while (millis() - start < 5000) {
    int v = analogRead(sensorPin);
    if (v < lowest) lowest = v;
    if (v > highest) highest = v;
  }
  digitalWrite(LED_BUILTIN, LOW);
  if (highest <= lowest) highest = lowest + 1;   // avoid dividing by zero in map()
  Serial.print("Range: ");
  Serial.print(lowest);
  Serial.print(" to ");
  Serial.println(highest);
}

void loop() {
  int v = constrain(analogRead(sensorPin), lowest, highest);
  int level = map(v, lowest, highest, 0, 255);
  analogWrite(ledPin, level);
  Serial.println(level);
  delay(50);
}
`,
  },
  {
    id: 'smoothing', title: 'Smoothing', cat: 'Analog', blurb: 'Average the last 10 readings of a noisy sensor.',
    code: P => `/*
  Smoothing
  Keeps the last 10 readings in a ring and prints their average next to the raw value.
  Open the Serial Plotter to see the smooth line follow the noisy one.
  Wiring: sensor or pot on ${P.pot}.
*/

const int numReadings = 10;
int readings[numReadings];   // starts as all zeros
int index = 0;
long total = 0;

void setup() {
  Serial.begin(${baud(P)});
}

void loop() {
  int raw = analogRead(${P.pot});
  total = total - readings[index];   // drop the oldest
  readings[index] = raw;
  total = total + raw;               // add the newest
  index = (index + 1) % numReadings;
  int average = total / numReadings;
  Serial.print("raw:");
  Serial.print(raw);
  Serial.print(",average:");
  Serial.println(average);
  delay(20);
}
`,
  },
  {
    id: 'serial-commands', title: 'SerialEvent (commands)', cat: 'Communication', blurb: 'Type commands in the Serial Monitor to control the LED.',
    code: P => `/*
  SerialEvent — serial commands
  Type a command in the Serial Monitor (line ending: Newline) and press Enter:
    on          LED on
    off         LED off
    blink 200   blink every 200 ms
    help        list the commands
  serialEvent() runs between loop() calls whenever bytes have arrived.
*/

char line[32];          // the command being typed
byte length = 0;
bool lineReady = false;
unsigned long blinkMs = 0;   // 0 = not blinking
unsigned long lastBlink = 0;
bool ledOn = false;

void setup() {
  Serial.begin(${baud(P)});
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.println("Ready. Type help and press Enter.");
}

void serialEvent() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '\\r') continue;                 // ignore carriage returns
    if (c == '\\n') { line[length] = 0; lineReady = true; return; }
    if (length < sizeof(line) - 1) line[length++] = c;
  }
}

void setLed(bool on) {
  ledOn = on;
  digitalWrite(LED_BUILTIN, on ? HIGH : LOW);
}

void handle(const char *cmd) {
  if (strcmp(cmd, "on") == 0) { blinkMs = 0; setLed(true); Serial.println("LED on"); }
  else if (strcmp(cmd, "off") == 0) { blinkMs = 0; setLed(false); Serial.println("LED off"); }
  else if (strncmp(cmd, "blink ", 6) == 0) {
    blinkMs = atol(cmd + 6);
    if (blinkMs < 20) blinkMs = 20;
    Serial.print("Blinking every ");
    Serial.print(blinkMs);
    Serial.println(" ms");
  }
  else if (strcmp(cmd, "help") == 0) Serial.println("Commands: on, off, blink <ms>, help");
  else { Serial.print("Unknown command: "); Serial.println(cmd); }
}

void loop() {
  if (lineReady) {
    handle(line);
    length = 0;
    lineReady = false;
  }
  if (blinkMs > 0 && millis() - lastBlink >= blinkMs) {
    lastBlink = millis();
    setLed(!ledOn);
  }
}
`,
  },
  {
    id: 'sweep', title: 'Sweep', cat: 'Servo', lib: 'servo', blurb: 'Sweep a servo from 0° to 180° and back.',
    code: P => `/*
  Sweep
  Moves a hobby servo slowly from 0° to 180° and back.
  Wiring: servo signal (orange/yellow) to pin ${P.servo}, red to a 5 V supply, brown/black to GND.
  Power: one small SG90 can run from the board's 5 V while it moves gently; bigger or
  several servos need their own 5–6 V supply with its GND joined to the board's GND.
*/

${servoInclude(P)}

Servo arm;

void setup() {${isEsp32(P) ? '\n  arm.setPeriodHertz(50);          // standard 50 Hz servo pulses' : ''}
  arm.attach(${P.servo});
}

void loop() {
  for (int angle = 0; angle <= 180; angle++) {
    arm.write(angle);
    delay(15);   // about 2.7 s for the half turn
  }
  for (int angle = 180; angle >= 0; angle--) {
    arm.write(angle);
    delay(15);
  }
}
`,
  },
  {
    id: 'knob', title: 'Knob', cat: 'Servo', lib: 'servo', blurb: 'Point a servo where a potentiometer points.',
    code: P => `/*
  Knob
  A potentiometer sets the servo angle.
  Wiring: pot wiper to ${P.pot} (outer legs to ${P.vref} V and GND); servo signal to pin ${P.servo}.
*/

${servoInclude(P)}

Servo arm;

void setup() {${isEsp32(P) ? '\n  arm.setPeriodHertz(50);' : ''}
  arm.attach(${P.servo});
}

void loop() {
  int raw = analogRead(${P.pot});              // 0 … ${P.adcMax}
  int angle = map(raw, 0, ${P.adcMax}, 0, 180);
  arm.write(angle);
  delay(15);                             // servos update every 20 ms anyway
}
`,
  },
];

const LIBRARY = [
  {
    id: 'oled-text', title: 'OLED text and graphics', cat: 'Adafruit_SSD1306.h', blurb: 'Text, shapes and a live counter on a 128×64 OLED.',
    code: P => `/*
  OLED text and graphics (SSD1306, 128×64, I2C)
  Wiring: VCC to ${P.core === 'avr' ? '5 V' : '3.3 V'}, GND to GND, SDA and SCL to the board's I2C pins
  (${P.core === 'avr' ? 'A4 = SDA, A5 = SCL on the Uno/Nano; 20/21 on the Mega' : P.core === 'esp32' ? 'GPIO21 = SDA, GPIO22 = SCL' : P.core === 'esp32c3' ? 'GPIO8 = SDA, GPIO9 = SCL' : P.core === 'esp8266' ? 'D2 = SDA, D1 = SCL' : 'GP4 = SDA, GP5 = SCL'}).
  Most of these modules answer at address 0x3C.
*/

#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 display(128, 64, &Wire, -1);   // -1: no reset pin

void setup() {
  Serial.begin(${baud(P)});
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("OLED not found: check SDA/SCL, power and the address (0x3C or 0x3D).");
    while (true) delay(100);
  }
  display.clearDisplay();
  display.drawRect(0, 0, 128, 64, SSD1306_WHITE);   // a frame round the edge
  display.setTextSize(2);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(10, 8);
  display.println("Hello!");
  display.fillCircle(108, 18, 8, SSD1306_WHITE);
  display.display();                                 // nothing shows until display()
}

void loop() {
  // a counter on the bottom line, redrawn twice a second
  display.fillRect(2, 40, 124, 20, SSD1306_BLACK);
  display.setTextSize(1);
  display.setCursor(10, 46);
  display.print("Uptime: ");
  display.print(millis() / 1000);
  display.print(" s");
  display.display();
  delay(500);
}
`,
  },
  {
    id: 'lcd-hello', title: 'LCD hello', cat: 'LiquidCrystal_I2C.h', blurb: '16×2 LCD with an I2C backpack.',
    code: P => `/*
  LCD hello (16×2 with a PCF8574 I2C backpack)
  Wiring: GND, VCC (5 V), SDA, SCL to the board's I2C pins.
  The backpack is usually at 0x27 (some are 0x3F). If you see only blocks,
  turn the blue contrast screw on the back.
*/

#include <Wire.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);   // address, columns, rows

void setup() {
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);                // column 0, row 0
  lcd.print("Hello, robot!");
}

void loop() {
  lcd.setCursor(0, 1);
  lcd.print("Up ");
  lcd.print(millis() / 1000);
  lcd.print(" s   ");                 // spaces wipe old digits
  delay(250);
}
`,
  },
  {
    id: 'mpu6050', title: 'MPU6050 readings', cat: 'Adafruit_MPU6050.h', blurb: 'Acceleration, rotation and tilt angles.',
    code: P => `/*
  MPU6050 readings (accelerometer + gyroscope, I2C address 0x68)
  Prints labelled values the Serial Plotter can draw: open it and tilt the sensor.
  Wiring: VCC to ${P.core === 'avr' ? '5 V (the GY-521 board has its own 3.3 V regulator)' : '3.3 V'}, GND, SDA, SCL.
*/

#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>

Adafruit_MPU6050 mpu;

void setup() {
  Serial.begin(${baud(P)});
  if (!mpu.begin()) {
    Serial.println("MPU6050 not found: check the wiring and that AD0 is low (address 0x68).");
    while (true) delay(100);
  }
  mpu.setAccelerometerRange(MPU6050_RANGE_4_G);
  mpu.setGyroRange(MPU6050_RANGE_500_DEG);
  mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);   // smooths out vibration
}

void loop() {
  sensors_event_t a, g, temp;
  mpu.getEvent(&a, &g, &temp);
  // tilt from gravity: pitch around Y, roll around X, in degrees
  float pitch = atan2(-a.acceleration.x, sqrt(a.acceleration.y * a.acceleration.y + a.acceleration.z * a.acceleration.z)) * RAD_TO_DEG;
  float roll = atan2(a.acceleration.y, a.acceleration.z) * RAD_TO_DEG;
  Serial.print("pitch:");
  Serial.print(pitch, 1);
  Serial.print(",roll:");
  Serial.print(roll, 1);
  Serial.print(",gyroZ:");
  Serial.println(g.gyro.z * RAD_TO_DEG, 1);   // rad/s → °/s
  delay(50);
}
`,
  },
  {
    id: 'pca9685-servos', title: 'PCA9685 servos', cat: 'Adafruit_PWMServoDriver.h', blurb: 'Drive 4 servos from a 16-channel PCA9685.',
    code: () => `/*
  PCA9685 servos
  Moves the servos on channels 0–3 of a PCA9685 board one after another.
  Wiring: VCC to the board's logic voltage, GND, SDA, SCL. The servos' power goes
  into the green V+ terminal from a separate 5–6 V supply (2 A or more for 4 servos),
  with its GND joined to the board's GND.
*/

#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>

Adafruit_PWMServoDriver pwm;   // address 0x40

const int servoCount = 4;
const int minUs = 600;         // pulse for 0°   (adjust for your servos)
const int maxUs = 2400;        // pulse for 180°

void setAngle(int channel, int angle) {
  pwm.writeMicroseconds(channel, map(angle, 0, 180, minUs, maxUs));
}

void setup() {
  pwm.begin();
  pwm.setOscillatorFrequency(27000000);   // this chip's clock is a little fast: keeps pulse widths right
  pwm.setPWMFreq(50);                     // 50 Hz for servos
  for (int ch = 0; ch < servoCount; ch++) setAngle(ch, 90);
  delay(500);
}

void loop() {
  for (int ch = 0; ch < servoCount; ch++) {
    setAngle(ch, 30);
    delay(400);
    setAngle(ch, 150);
    delay(400);
    setAngle(ch, 90);
    delay(200);
  }
}
`,
  },
  {
    id: 'neopixel-rainbow', title: 'NeoPixel rainbow', cat: 'Adafruit_NeoPixel.h', blurb: 'A moving rainbow on 8 WS2812B LEDs.',
    code: P => `/*
  NeoPixel rainbow
  A rainbow that slides along a strip or ring of 8 WS2812B LEDs.
  Wiring: DIN to pin ${P.np} through a 330 Ω resistor, 5 V and GND to a supply that can give
  60 mA per LED at full white (with a 1000 µF capacitor across it). Brightness is kept low.
*/

#include <Adafruit_NeoPixel.h>

const int ledPin = ${P.np};
const int ledCount = 8;
Adafruit_NeoPixel strip(ledCount, ledPin, NEO_GRB + NEO_KHZ800);

unsigned int firstHue = 0;   // 0 … 65535 goes once round the colour wheel

void setup() {
  strip.begin();
  strip.setBrightness(60);   // about a quarter: easier on the eyes and the supply
  strip.show();              // all off
}

void loop() {
  for (int i = 0; i < ledCount; i++) {
    unsigned int hue = firstHue + i * (65536L / ledCount);
    strip.setPixelColor(i, strip.gamma32(strip.ColorHSV(hue)));
  }
  strip.show();
  firstHue += 256;
  delay(20);
}
`,
  },
  {
    id: 'stepper-28byj', title: 'Stepper (28BYJ-48)', cat: 'Stepper.h', blurb: 'Turn a 28BYJ-48 one turn each way through a ULN2003.',
    code: P => `/*
  Stepper (28BYJ-48 + ULN2003 driver)
  Turns the motor one full turn forward, then one back.
  Wiring: IN1 ${P.steps[0]}, IN2 ${P.steps[1]}, IN3 ${P.steps[2]}, IN4 ${P.steps[3]}; driver + to 5 V, − to GND.
  The library wants the coils in the order IN1, IN3, IN2, IN4 — that is why the pins are swapped below.
*/

#include <Stepper.h>

const int stepsPerTurn = 2048;   // 28BYJ-48 in full-step mode (32 steps × 64:1 gearbox)
Stepper motor(stepsPerTurn, ${P.steps[0]}, ${P.steps[2]}, ${P.steps[1]}, ${P.steps[3]});

void setup() {
  Serial.begin(${baud(P)});
  motor.setSpeed(10);            // rpm; this motor manages about 15 at most
}

void loop() {
  Serial.println("One turn forward");
  motor.step(stepsPerTurn);      // blocks until the turn is done (about 6 s)
  delay(500);
  Serial.println("One turn back");
  motor.step(-stepsPerTurn);
  delay(500);
}
`,
  },
  {
    id: 'accelstepper', title: 'AccelStepper back and forth', cat: 'AccelStepper.h', blurb: 'Smooth moves with acceleration on an A4988 / DRV8825.',
    code: P => `/*
  AccelStepper back and forth (A4988 or DRV8825 driver, NEMA 17)
  Moves 800 steps out and back with smooth acceleration, without blocking loop().
  Wiring: STEP to pin ${P.stepPin}, DIR to pin ${P.dirPin}; RESET joined to SLEEP; motor supply 8–35 V on VMOT
  with a 100 µF capacitor; set the driver's current limit before connecting the motor.
*/

#include <AccelStepper.h>

AccelStepper stepper(AccelStepper::DRIVER, ${P.stepPin}, ${P.dirPin});   // STEP, DIR

void setup() {
  stepper.setMaxSpeed(1000);      // steps per second
  stepper.setAcceleration(500);   // steps per second²
  stepper.moveTo(800);
}

void loop() {
  if (stepper.distanceToGo() == 0) {
    stepper.moveTo(-stepper.currentPosition());   // arrived: go back the other way
  }
  stepper.run();                  // call as often as possible: it makes at most one step
}
`,
  },
  {
    id: 'dht', title: 'DHT22 temperature and humidity', cat: 'DHT.h', blurb: 'Read a DHT22 every two seconds.',
    code: P => `/*
  DHT22 temperature and humidity
  Wiring: + to ${P.core === 'avr' ? '5 V' : '3.3 V'}, − to GND, out to pin ${P.dht} (modules have the 10 kΩ pull-up on board).
  The DHT22 can be read once every 2 seconds; a DHT11 once a second.
*/

#include <DHT.h>

DHT dht(${P.dht}, DHT22);   // pin, sensor type (DHT11 or DHT22)

void setup() {
  Serial.begin(${baud(P)});
  dht.begin();
}

void loop() {
  delay(2000);
  float humidity = dht.readHumidity();
  float temperature = dht.readTemperature();   // °C
  if (isnan(humidity) || isnan(temperature)) {
    Serial.println("No answer from the DHT22: check its wiring and power.");
    return;
  }
  Serial.print("Temperature: ");
  Serial.print(temperature, 1);
  Serial.print(" °C  Humidity: ");
  Serial.print(humidity, 0);
  Serial.println(" %");
}
`,
  },
  {
    id: 'hx711-scale', title: 'HX711 scale', cat: 'HX711.h', blurb: 'Weigh things with a load cell.',
    code: P => `/*
  HX711 scale
  Zeroes the scale at start-up (keep it empty), then prints the weight.
  Calibrate: put a known weight on it and change calibration until it reads right.
  Wiring: HX711 DT to pin ${P.hxDout}, SCK to pin ${P.hxSck}, VCC and GND; load cell E+ E− A+ A− to the HX711.
*/

#include <HX711.h>

HX711 scale;
float calibration = 420.0;   // raw counts per gram for your load cell

void setup() {
  Serial.begin(${baud(P)});
  scale.begin(${P.hxDout}, ${P.hxSck});
  scale.set_scale(calibration);
  scale.tare();              // "this is zero"
  Serial.println("Scale ready. Put something on it.");
}

void loop() {
  if (scale.is_ready()) {
    float grams = scale.get_units(5);   // average of 5 readings
    Serial.print("Weight: ");
    Serial.print(grams, 1);
    Serial.println(" g");
  } else {
    Serial.println("HX711 not ready: check DT and SCK.");
  }
  delay(500);
}
`,
  },
  {
    id: 'vl53l0x', title: 'VL53L0X distance', cat: 'VL53L0X.h', blurb: 'Laser distance in millimetres.',
    code: P => `/*
  VL53L0X laser distance (Pololu library)
  Prints the distance to whatever is in front of the sensor, 30 mm … about 1.2 m.
  Wiring: VIN, GND, SDA, SCL (address 0x29).
*/

#include <Wire.h>
#include <VL53L0X.h>

VL53L0X sensor;

void setup() {
  Serial.begin(${baud(P)});
  Wire.begin();
  sensor.setTimeout(500);
  if (!sensor.init()) {
    Serial.println("VL53L0X not found: check SDA/SCL and power.");
    while (true) delay(100);
  }
}

void loop() {
  int mm = sensor.readRangeSingleMillimeters();
  if (sensor.timeoutOccurred()) Serial.println("Timeout");
  else if (mm >= 8190) Serial.println("Nothing in range");
  else {
    Serial.print("Distance: ");
    Serial.print(mm);
    Serial.println(" mm");
  }
  delay(100);
}
`,
  },
  {
    id: 'bmp280', title: 'BMP280 pressure and altitude', cat: 'Adafruit_BMP280.h', blurb: 'Temperature, air pressure and altitude.',
    code: P => `/*
  BMP280 pressure and altitude
  Wiring: VCC to 3.3 V, GND, SDA, SCL. Most purple/blue modules are at address 0x76
  (SDO to GND); 0x77 when SDO is high.
*/

#include <Wire.h>
#include <Adafruit_BMP280.h>

Adafruit_BMP280 bmp;

void setup() {
  Serial.begin(${baud(P)});
  if (!bmp.begin(0x76)) {
    Serial.println("BMP280 not found at 0x76: try bmp.begin(0x77) or check the wiring.");
    while (true) delay(100);
  }
}

void loop() {
  Serial.print("Temperature: ");
  Serial.print(bmp.readTemperature(), 1);
  Serial.print(" °C  Pressure: ");
  Serial.print(bmp.readPressure() / 100.0, 1);   // Pa → hPa
  Serial.print(" hPa  Altitude: ");
  Serial.print(bmp.readAltitude(1013.25), 0);    // use today's sea-level pressure for accuracy
  Serial.println(" m");
  delay(1000);
}
`,
  },
  {
    id: 'ir-remote', title: 'IR remote codes', cat: 'IRremote.hpp', blurb: 'Print the code of every remote button.',
    code: P => `/*
  IR remote codes
  Point a remote at the receiver and press buttons: each command code is printed.
  Use those codes in a switch (...) to make buttons do things.
  Wiring: receiver OUT to pin ${P.ir}, VCC and GND (check the pin order of your receiver).
*/

#include <IRremote.hpp>

const int irPin = ${P.ir};

void setup() {
  Serial.begin(${baud(P)});
  IrReceiver.begin(irPin);
  Serial.println("Press a button on the remote.");
}

void loop() {
  if (IrReceiver.decode()) {
    Serial.print("Command 0x");
    Serial.print(IrReceiver.decodedIRData.command, HEX);
    Serial.print("  address 0x");
    Serial.println(IrReceiver.decodedIRData.address, HEX);
    IrReceiver.resume();   // ready for the next button
  }
}
`,
  },
  {
    id: 'hc05', title: 'HC-05 Bluetooth bridge', cat: 'SoftwareSerial.h', blurb: 'Pass text between the Serial Monitor and an HC-05.', boards: ['uno', 'nano', 'mega', 'esp32', 'pico'],
    code: P => {
      const sw = P.core === 'avr';
      const port = sw ? 'bt' : P.core === 'esp32' ? 'Serial2' : 'Serial1';
      return `/*
  HC-05 Bluetooth bridge
  Text from the phone appears in the Serial Monitor and the other way round.
  Send "1" from the phone to light the LED, "0" to turn it off.
  Wiring: HC-05 VCC to 5 V, GND to GND, ${sw ? 'TXD to pin 10, RXD to pin 11 through a 1 kΩ / 2 kΩ divider (the HC-05 RX is 3.3 V)' : P.core === 'esp32' ? 'TXD to GPIO16 (RX2), RXD to GPIO17 (TX2)' : 'TXD to GP1 (RX), RXD to GP0 (TX)'}.
  The HC-05 talks at 9600 baud by default; pair the phone with PIN 1234.
*/
${sw ? `
#include <SoftwareSerial.h>

SoftwareSerial bt(10, 11);   // RX, TX
` : ''}
void setup() {
  Serial.begin(${baud(P)});
  ${port}.begin(9600);
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.println("Bridge ready.");
}

void loop() {
  if (${port}.available()) {
    char c = ${port}.read();
    Serial.write(c);
    if (c == '1') digitalWrite(LED_BUILTIN, HIGH);
    if (c == '0') digitalWrite(LED_BUILTIN, LOW);
  }
  if (Serial.available()) {
    ${port}.write(Serial.read());
  }
}
`;
    },
  },
];

function finish(list) {
  return list.map(e => ({ ...e, boards: e.boards || ALL }));
}
export const IDE_EXAMPLES = [...finish(BASICS), ...finish(LIBRARY)];
export const EXAMPLE_GROUPS = [
  { title: 'Basics', items: IDE_EXAMPLES.filter(e => e.cat === 'Basics') },
  { title: 'Digital', items: IDE_EXAMPLES.filter(e => e.cat === 'Digital') },
  { title: 'Analog', items: IDE_EXAMPLES.filter(e => e.cat === 'Analog') },
  { title: 'Communication', items: IDE_EXAMPLES.filter(e => e.cat === 'Communication') },
  { title: 'Servo', items: IDE_EXAMPLES.filter(e => e.cat === 'Servo') },
  { title: 'From libraries', items: IDE_EXAMPLES.filter(e => e.cat.endsWith('.h') || e.cat.endsWith('.hpp')) },
];

// the code of an example for one board type (null when the example is not written for it)
export function exampleCode(id, type) {
  const e = IDE_EXAMPLES.find(x => x.id === id);
  if (!e || !e.boards.includes(type)) return null;
  return e.code(examplePins(type));
}
