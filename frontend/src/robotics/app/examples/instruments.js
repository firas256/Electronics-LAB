// Measuring instruments: a battery-powered tilt meter (ESP32-C3 SuperMini + MPU6050 + OLED, 18650 → TP4056 →
// switch → MT3608), a weather station (ESP32 + BMP280 + DHT22 + I2C OLED) and a kitchen scale (Uno + HX711 + load
// cell + TM1637).
import { part, wire, plug, project, railHole } from './build.js';

// ---------------------------------------------------------------------------------------------------------------
const TILT = `/*
  Tilt meter
  ----------
  A pocket spirit level: the MPU6050's accelerometer feels which way
  gravity points, and the OLED shows the pitch and roll in degrees with a
  bubble that drifts towards the high side.

  pitch = atan2(-ax, sqrt(ay^2 + az^2))   (nose up/down)
  roll  = atan2(ay, az)                   (left/right)

  Power, like a real handheld gadget:
  18650 cell -> TP4056 charger/protection board -> power switch ->
  MT3608 boost converter (set to 5.0 V) -> the SuperMini's 5V pin.
  - The TP4056 charges the cell from its USB-C socket and cuts the load
    off if the cell runs flat (below 2.4 V) or is shorted.
  - The board's 3.3 V regulator needs about 3.5 V in. A Li-ion cell spends
    much of its charge below that, so the MT3608 lifts it to a steady 5 V
    first: the gadget keeps working until the protection cuts off.
  - Set the MT3608's trimmer to 5.0 V with a multimeter BEFORE wiring the
    board: out of the box it can put out more than 12 V.

  I2C on GPIO 6 (SDA) and GPIO 7 (SCL): the pins printed SDA/SCL on the
  SuperMini (8 and 9) are also its boot pins (9 is the BOOT button, 8 the
  LED), and the C3 can put I2C on any free pin with Wire.begin(sda, scl).
*/
#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_MPU6050 mpu;
Adafruit_SSD1306 oled(128, 64, &Wire, -1);

float pitch = 0, roll = 0;
unsigned long lastReport = 0;

void setup() {
  Serial.begin(115200);
  Wire.begin(6, 7);                      // SDA = GPIO 6, SCL = GPIO 7
  if (!oled.begin(SSD1306_SWITCHCAPVCC, 0x3C)) Serial.println("OLED not found at 0x3C");
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  if (!mpu.begin()) {
    oled.setCursor(0, 0);
    oled.println("MPU6050 missing!");
    oled.display();
    Serial.println("MPU6050 not found: check SDA (6), SCL (7), 3.3 V and GND.");
    while (true) delay(1000);
  }
  mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);   // calm readings for a level
}

void loop() {
  sensors_event_t a, g, t;
  mpu.getEvent(&a, &g, &t);
  float ax = a.acceleration.x, ay = a.acceleration.y, az = a.acceleration.z;
  // a little smoothing so the numbers don't flicker
  pitch = 0.8 * pitch + 0.2 * atan2(-ax, sqrt(ay * ay + az * az)) * RAD_TO_DEG;
  roll  = 0.8 * roll  + 0.2 * atan2(ay, az) * RAD_TO_DEG;

  oled.clearDisplay();
  oled.setTextSize(1);
  oled.setCursor(0, 0);
  oled.print("TILT METER");
  oled.setTextSize(2);
  oled.setCursor(0, 16);
  oled.print("P");
  oled.setCursor(16, 16);
  oled.print(pitch, 1);
  oled.setCursor(0, 40);
  oled.print("R");
  oled.setCursor(16, 40);
  oled.print(roll, 1);
  // bubble level on the right: the bubble moves to the high side
  oled.drawCircle(104, 38, 22, SSD1306_WHITE);
  oled.drawFastHLine(98, 38, 13, SSD1306_WHITE);
  oled.drawFastVLine(104, 32, 13, SSD1306_WHITE);
  int bx = 104 + constrain(roll, -20, 20);
  int by = 38 - constrain(pitch, -20, 20);
  oled.fillCircle(bx, by, 4, SSD1306_WHITE);
  oled.display();

  if (millis() - lastReport >= 500) {
    lastReport = millis();
    Serial.print("pitch:");
    Serial.print(pitch, 1);
    Serial.print(",roll:");
    Serial.println(roll, 1);
  }
  delay(50);
}
`;

function tiltMeter() {
  return project({
    name: 'Tilt meter',
    parts: [
      part('cell', 'cell_18650', -250, 60, { rot: 180, label: '18650 cell' }),
      part('chg', 'tp4056', -170, 60, { props: { usb: false }, label: 'TP4056 charger' }),
      part('sw', 'power_switch', -125, 60, { label: 'Power switch' }),
      part('boost', 'mt3608', -75, 60, { props: { vout: 5 }, label: 'MT3608 → 5 V' }),
      part('c3', 'esp32c3', 0, 60, { props: { usb: false }, label: 'ESP32-C3 SuperMini' }),
      part('imu', 'mpu6050', 90, 20, { label: 'MPU6050' }),
      part('oled', 'oled_ssd1306', 90, 100, { label: 'OLED 128×64' }),
    ],
    wires: [
      // power: cell → TP4056 (B+/B−), its protected OUT → switch → MT3608 → the board's 5V pin
      wire('cell.+', 'chg.B+', 'red'),
      wire('cell.-', 'chg.B-', 'black'),
      wire('chg.OUT+', 'sw.A', 'red'),
      wire('sw.B', 'boost.VIN+', 'red'),
      wire('chg.OUT-', 'boost.VIN-', 'black'),
      wire('boost.VOUT+', 'c3.5V', 'red'),
      wire('boost.VOUT-', 'c3.GND', 'black'),
      // 3.3 V and I2C to the sensor and the display
      wire('c3.3V3', 'imu.VCC', 'red'),
      wire('c3.GND', 'imu.GND', 'black'),
      wire('c3.GPIO6', 'imu.SDA', 'blue'),
      wire('c3.GPIO7', 'imu.SCL', 'yellow'),
      wire('imu.VCC', 'oled.VCC', 'red'),
      wire('imu.GND', 'oled.GND', 'black'),
      wire('imu.SDA', 'oled.SDA', 'blue'),
      wire('imu.SCL', 'oled.SCL', 'yellow'),
    ],
    code: { c3: TILT },
    // tipped forward by 10° and to the right by 5°: the accelerometer sees gravity at an angle
    env: { imu: { ax: -0.172, ay: 0.086, az: 0.981 } },
  });
}

// ---------------------------------------------------------------------------------------------------------------
const WEATHER = `/*
  Weather station
  ---------------
  BMP280: air pressure (and temperature) over I2C.
  DHT22: temperature and relative humidity over its own one-wire protocol.
  A 128x64 OLED on the same I2C bus shows it all:

    WEATHER STATION
    22.4 C                  <- DHT22, in big digits
    Humidity    45 %        <- DHT22
    Pressure 1013.2 hPa     <- BMP280
    Trend: steady           <- the change over the last 3 hours

  Falling pressure usually means worse weather is coming.

  Wiring notes:
  - Everything runs from the ESP32's 3.3 V, so the I2C lines never rise
    above 3.3 V. (A 16x2 LCD with an I2C backpack needs 5 V and pulls
    SDA/SCL up to 5 V: on an ESP32 it needs a level shifter.)
  - The BMP280 breakout has no regulator: 3.3 V only.
  - The DHT22 works from 3.3 V too; read it at most every 2 seconds.
*/
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Adafruit_BMP280.h>
#include <DHT.h>

Adafruit_SSD1306 oled(128, 64, &Wire, -1);
Adafruit_BMP280 bmp;
DHT dht(4, DHT22);                       // data on GPIO 4

const unsigned long EVERY_MS = 2000;     // the DHT22 needs at least 2 s between readings
const int HISTORY = 72;                  // 72 x 2.5 min = 3 hours
float history[HISTORY];                  // pressure every 2.5 minutes
int historyCount = 0;
unsigned long lastRead = 0, lastHistory = 0;
bool bmpOk = false;

void setup() {
  Serial.begin(115200);
  Wire.begin();                          // SDA 21, SCL 22
  if (!oled.begin(SSD1306_SWITCHCAPVCC, 0x3C)) Serial.println("OLED not found at 0x3C: check SDA, SCL, 3.3 V and GND.");
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setCursor(0, 0);
  oled.print("WEATHER STATION");
  bmpOk = bmp.begin(0x76);               // most BMP280 breakouts answer at 0x76
  if (!bmpOk) {
    oled.setCursor(0, 24);
    oled.print("BMP280 missing");
    Serial.println("BMP280 not found at 0x76: check wiring and 3.3 V.");
  }
  oled.display();
  dht.begin();
}

// "rising", "falling" or "steady" from the change over the stored history
const char* trend(float hPa) {
  if (historyCount < 2) return "steady";
  float change = hPa - history[0];
  if (change > 1.0) return "rising";
  if (change < -1.0) return "falling";
  return "steady";
}

void loop() {
  if (millis() - lastRead < EVERY_MS) return;
  lastRead = millis();

  float t = dht.readTemperature();
  float h = dht.readHumidity();
  float hPa = bmpOk ? bmp.readPressure() / 100.0 : 0;

  if (historyCount == 0 || millis() - lastHistory >= 150000UL) {
    lastHistory = millis();
    if (historyCount == HISTORY) {       // full: drop the oldest
      for (int i = 1; i < HISTORY; i++) history[i - 1] = history[i];
      historyCount--;
    }
    history[historyCount++] = hPa;
  }

  oled.clearDisplay();
  oled.setCursor(0, 0);
  oled.print("WEATHER STATION");
  if (isnan(t) || isnan(h)) {
    oled.setCursor(0, 16);
    oled.print("DHT22 error");
    Serial.println("DHT22 did not answer: check DATA on GPIO 4 and its power.");
  } else {
    oled.setTextSize(2);                 // big digits: 12 x 16 pixels each
    oled.setCursor(0, 14);
    oled.print(t, 1);
    int x = oled.getCursorX();
    oled.drawCircle(x + 3, 16, 2, SSD1306_WHITE);   // the degree sign
    oled.setCursor(x + 8, 14);
    oled.print("C");
    oled.setTextSize(1);
    oled.setCursor(0, 36);
    oled.printf("Humidity    %2.0f %%", h);
  }
  if (bmpOk) {
    oled.setCursor(0, 46);
    oled.printf("Pressure %6.1f hPa", hPa);
    oled.setCursor(0, 56);
    oled.print("Trend: ");
    oled.print(trend(hPa));
  }
  oled.display();

  Serial.print("tempC:");
  Serial.print(t, 1);
  Serial.print(",humidity:");
  Serial.print(h, 0);
  Serial.print(",hPa:");
  Serial.println(hPa, 1);
}
`;

function weather() {
  return project({
    name: 'Weather station',
    parts: [
      part('oled', 'oled_ssd1306', -60, 10, { label: 'OLED 128×64' }),
      part('esp', 'esp32', -60, 80, { label: 'ESP32' }),
      part('bmp', 'bmp280', 30, 20, { label: 'BMP280' }),
      part('dht', 'dht22', 30, 70, { label: 'DHT22' }),
    ],
    wires: [
      wire('esp.3V3', 'bmp.VCC', 'red'),
      wire('esp.GND2', 'bmp.GND', 'black'),
      wire('esp.GPIO21', 'bmp.SDA', 'blue'),
      wire('esp.GPIO22', 'bmp.SCL', 'yellow'),
      wire('esp.3V3', 'dht.VCC', 'red'),
      wire('esp.GND2', 'dht.GND', 'black'),
      wire('esp.GPIO4', 'dht.DATA', 'green'),
      wire('esp.3V3', 'oled.VCC', 'red'),
      wire('esp.GND1', 'oled.GND', 'black'),
      wire('esp.GPIO21', 'oled.SDA', 'blue'),
      wire('esp.GPIO22', 'oled.SCL', 'yellow'),
    ],
    code: { esp: WEATHER },
    env: { bmp: { tempC: 21.5, pressurePa: 101320 }, dht: { tempC: 22.4, humidity: 45 } },
  });
}

// ---------------------------------------------------------------------------------------------------------------
const SCALE = `/*
  Kitchen scale
  -------------
  A load cell is a metal bar with four strain gauges glued on: weight
  bends it a tiny bit and its output changes by about 1 mV per volt of
  supply at full load (5 kg here). The HX711 amplifies that 128 times and
  turns it into a 24-bit number; the TM1637 display shows grams.

  Calibration: put a known weight on (1 kg), read the raw value
  (scale.get_value()) and divide by 1000: that is CAL below.
  The TARE button (D7) zeroes the scale with a bowl on it.

  Wiring: load cell red E+, black E-, white A-, green A+.
          HX711 DT -> D3, SCK -> D2.  TM1637 CLK -> D5, DIO -> D4.
*/
#include <HX711.h>
#include <TM1637Display.h>

const int DT_PIN = 3;
const int SCK_PIN = 2;
const int CLK_PIN = 5;
const int DIO_PIN = 4;
const int TARE_PIN = 7;

const float CAL = 429.5;                 // raw counts per gram (see above)

HX711 scale;
TM1637Display display(CLK_PIN, DIO_PIN);
const uint8_t DASHES[] = {SEG_G, SEG_G, SEG_G, SEG_G};

void tare() {
  display.setSegments(DASHES);           // "----" while zeroing
  scale.tare(5);                         // average 5 readings (half a second)
  Serial.println("Tared");
}

void setup() {
  Serial.begin(9600);
  pinMode(TARE_PIN, INPUT_PULLUP);       // button to GND: pressed = LOW
  display.setBrightness(5);
  scale.begin(DT_PIN, SCK_PIN);
  scale.set_scale(CAL);
  tare();                                // the scale must be empty at power-up
}

void loop() {
  if (digitalRead(TARE_PIN) == LOW) tare();

  float grams = scale.get_units(3);      // average of 3 readings
  if (abs(grams) < 0.5) grams = 0;       // hide the last flicker around zero
  display.showNumberDec(round(grams));
  Serial.print(grams, 0);
  Serial.println(" g");
}
`;

function kitchenScale() {
  const bb = part('bb', 'breadboard_half', 110, 150, { label: 'Breadboard' });
  return project({
    name: 'Kitchen scale',
    parts: [
      part('cell', 'load_cell', 40, -80, { props: { capacityKg: 5 }, label: 'Load cell 5 kg' }),
      part('hx', 'hx711', -60, -40, { rot: 180, label: 'HX711' }),
      part('uno', 'uno', -40, 150, { label: 'Arduino Uno' }),
      part('disp', 'tm1637', 100, 40, { rot: 180, label: 'TM1637 display' }),
      bb,
      plug(bb, 'tare', 'pushbutton', { A: 'e14', B: 'e16' }, { props: { cap: 'black' }, label: 'TARE button' }),
    ],
    wires: [
      // load cell → HX711
      wire('cell.RED', 'hx.E+', 'red'),
      wire('cell.BLK', 'hx.E-', 'black'),
      wire('cell.WHT', 'hx.A-', 'white'),
      wire('cell.GRN', 'hx.A+', 'green'),
      // HX711 → Uno
      wire('uno.5V', 'hx.VCC', 'red'),
      wire('uno.GND1', 'hx.GND', 'black'),
      wire('uno.D3', 'hx.DT', 'yellow'),
      wire('uno.D2', 'hx.SCK', 'orange'),
      // display
      wire('uno.5V', 'disp.VCC', 'red'),
      wire('uno.GND2', 'disp.GND', 'black'),
      wire('uno.D5', 'disp.CLK', 'purple'),
      wire('uno.D4', 'disp.DIO', 'blue'),
      // tare button: D7 to GND when pressed
      wire('uno.D7', 'bb.a14', 'green'),
      wire('bb.a16', `bb.${railHole('TN', 16)}`, 'black'),
      wire('uno.GND3', 'bb.TN1', 'black'),
    ],
    code: { uno: SCALE },
    env: { cell: { loadKg: 0 } },
  });
}

export const TILT_EXAMPLE = {
  id: 'tilt-meter',
  title: 'Tilt meter (battery powered)',
  blurb: 'An ESP32-C3 SuperMini shows pitch and roll from an MPU6050 on an OLED. It runs from an 18650 cell through a TP4056 charger, a power switch and an MT3608 boost converter.',
  level: 'intermediate',
  tags: ['ESP32-C3', 'MPU6050', 'OLED', 'I2C', 'TP4056', 'MT3608', '18650'],
  project: tiltMeter(),
};

export const WEATHER_EXAMPLE = {
  id: 'weather-station',
  title: 'Weather station',
  blurb: 'Temperature, humidity and air pressure (with a 3-hour trend) from a DHT22 and a BMP280, on an OLED that shares their 3.3 V I2C bus.',
  level: 'intermediate',
  tags: ['ESP32', 'BMP280', 'DHT22', 'OLED', 'I2C'],
  project: weather(),
};

export const SCALE_EXAMPLE = {
  id: 'kitchen-scale',
  title: 'Kitchen scale',
  blurb: 'A 5 kg load cell and an HX711 weigh things to the gram; a TM1637 display shows the result and a button tares it.',
  level: 'intermediate',
  tags: ['Uno', 'HX711', 'load cell', 'TM1637', 'calibration'],
  project: kitchenScale(),
};
