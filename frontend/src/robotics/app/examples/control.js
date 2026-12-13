// Control loops on an Arduino Uno: a fan thermostat (DHT22 + I2C LCD + relay, with hysteresis and a minimum switching
// time) and a 2-axis gimbal stabiliser (MPU6050 + two SG90 servos, complementary filter).
import { part, wire, plug, project, railHole } from './build.js';

// ---------------------------------------------------------------------------------------------------------------
const THERMOSTAT = `/*
  Fan thermostat
  --------------
  A DHT22 measures the room; when it gets warmer than the setpoint, a
  relay switches a fan on. The knob sets the target (15-35 C) and the
  16x2 LCD shows it all:
     24.6C   45%RH
     Set 25.0 FAN ON

  Two habits every real thermostat has:
  - Hysteresis: the fan goes on at setpoint + 0.5 C and off at
    setpoint - 0.5 C. Switching at one exact temperature would make the
    relay chatter on and off while the reading hovers around it.
  - A minimum time between switches (10 s), which spares the relay
    contacts and the fan motor.

  Wiring:
  - Relay module (switches when IN is LOW): DC+ 5V, DC- GND, IN -> D7.
  - The fan is a 3 V motor with its own supply: a 5 V adapter and an
    LM2596 buck converter trimmed to 3.0 V (turn its little brass screw
    while you measure OUT+ to OUT- before you connect the fan). The
    relay's contacts sit in that circuit: COM to the buck's OUT+, NO to
    the fan +. The fan circuit shares nothing with the Uno - that
    separation is what a relay is for.
  - A diode across the fan (stripe to +) catches the motor's voltage
    spike when the contacts open, so they do not spark and wear.
  - DHT22: + 5V, OUT -> D2, - GND (read it at most every 2 s).
  - LCD backpack: 5V, GND, SDA, SCL.   Knob: ends to 5V and GND, wiper A0.
*/
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>

const int DHT_PIN = 2;
const int RELAY_PIN = 7;
const int SET_PIN = A0;
const float HYSTERESIS = 0.5;                    // degrees C either side of the setpoint
const unsigned long MIN_SWITCH_MS = 10000;       // at most one relay change per 10 s
const unsigned long READ_MS = 2000;              // the DHT22 needs at least 2 s between readings

DHT dht(DHT_PIN, DHT22);
LiquidCrystal_I2C lcd(0x27, 16, 2);

float tempC = 0, humidity = 0, setC = 25;
bool haveReading = false;                        // no valid DHT22 reading yet
float knob = 0;                                  // smoothed setpoint knob reading, 0..1023
bool fanOn = false;
bool everSwitched = false;
unsigned long lastSwitch = 0, lastRead = 0, lastScreen = 0;

void fan(bool on) {
  fanOn = on;
  digitalWrite(RELAY_PIN, on ? LOW : HIGH);      // this module switches on when IN is LOW
  lastSwitch = millis();
  everSwitched = true;
  Serial.println(on ? "Fan on" : "Fan off");
}

bool maySwitch() {
  return !everSwitched || millis() - lastSwitch >= MIN_SWITCH_MS;
}

void setup() {
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, HIGH);                 // relay off (the LOW between these two lines lasts
                                                 // microseconds: far too short to pull the relay in)
  Serial.begin(9600);
  lcd.init();
  lcd.backlight();
  lcd.print("Thermostat");
  dht.begin();
  knob = analogRead(SET_PIN);
}

void loop() {
  // the knob sets 15-35 C in 0.5 C steps; its reading is smoothed so the
  // setpoint does not flicker between two steps
  knob += (analogRead(SET_PIN) - knob) * 0.1;
  setC = round((15 + knob * 20.0 / 1023) * 2) / 2.0;

  if (millis() - lastRead >= READ_MS) {
    lastRead = millis();
    float t = dht.readTemperature();
    float h = dht.readHumidity();
    if (isnan(t) || isnan(h)) {
      Serial.println("DHT22 did not answer: check OUT on D2, + and -.");
    } else {
      tempC = t;
      humidity = h;
      haveReading = true;
      Serial.print("tempC:");
      Serial.print(tempC, 1);
      Serial.print(",setC:");
      Serial.print(setC, 1);
      Serial.print(",fan:");
      Serial.println(fanOn ? 1 : 0);
    }
  }

  if (haveReading && maySwitch()) {
    if (!fanOn && tempC > setC + HYSTERESIS) fan(true);
    else if (fanOn && tempC < setC - HYSTERESIS) fan(false);
  }

  if (millis() - lastScreen >= 250) {
    lastScreen = millis();
    lcd.setCursor(0, 0);
    if (!haveReading) {
      lcd.print("Reading...      ");
    } else {
      lcd.print(tempC, 1);
      lcd.print((char)223);                      // the LCD's degree sign
      lcd.print("C   ");
      lcd.print(humidity, 0);
      lcd.print("%RH  ");
    }
    lcd.setCursor(0, 1);
    lcd.print("Set ");
    lcd.print(setC, 1);
    lcd.print(fanOn ? " FAN ON " : " FAN OFF");
  }
}
`;

function thermostat() {
  const bb = part('bb', 'breadboard_half', 70, 150, { label: 'Breadboard' });
  return project({
    name: 'Fan thermostat',
    parts: [
      part('lcd', 'lcd_i2c', -150, 30, { label: 'LCD 16×2 (I2C)' }),
      part('psu', 'psu_5v', 10, -110, { props: { amps: 2 }, label: '5 V 2 A adapter (fan)' }),
      part('buck', 'lm2596', 110, -110, { props: { vout: 3 }, label: 'LM2596 → 3 V' }),
      part('fan', 'motor_130', 200, -110, { label: 'Fan (130 motor)' }),
      part('fd', 'diode', 200, -70, { label: 'Flyback diode' }),
      part('relay', 'relay_1ch', 160, 30, { label: 'Relay module' }),
      part('dht', 'dht22', -40, 40, { label: 'DHT22' }),
      part('uno', 'uno', -60, 150, { label: 'Arduino Uno' }),
      bb,
      plug(bb, 'knob', 'pot', { 1: 'f12', W: 'f14', 2: 'f16' }, { label: 'Setpoint knob' }),
    ],
    wires: [
      // 5 V and GND from the Uno on the breadboard's bottom rails
      wire('uno.5V', 'bb.BP1', 'red'),
      wire('uno.GND2', 'bb.BN1', 'black'),
      // setpoint knob
      wire('bb.j12', `bb.${railHole('BP', 12)}`, 'red'),
      wire('bb.j16', `bb.${railHole('BN', 16)}`, 'black'),
      wire('bb.h14', 'uno.A0', 'yellow'),
      // DHT22 on D2
      wire('dht.VCC', `bb.${railHole('BP', 3)}`, 'red'),
      wire('dht.GND', `bb.${railHole('BN', 3)}`, 'black'),
      wire('dht.DATA', 'uno.D2', 'green'),
      // LCD on I2C
      wire('lcd.VCC', 'uno.5V', 'red'),
      wire('lcd.GND', 'uno.GND1', 'black'),
      wire('lcd.SDA', 'uno.SDA', 'blue'),
      wire('lcd.SCL', 'uno.SCL', 'yellow'),
      // relay: coil side from the Uno
      wire('relay.DC+', `bb.${railHole('BP', 25)}`, 'red'),
      wire('relay.DC-', `bb.${railHole('BN', 25)}`, 'black'),
      wire('relay.IN', 'uno.D7', 'orange'),
      // fan circuit: adapter → LM2596 (3 V) → COM; NO → fan +; fan − → the buck's OUT−; diode across the fan
      wire('psu.V+', 'buck.IN+', 'red'),
      wire('psu.V-', 'buck.IN-', 'black'),
      wire('buck.OUT+', 'relay.COM', 'red'),
      wire('relay.NO', 'fan.M+', 'red'),
      wire('fan.M-', 'buck.OUT-', 'black'),
      wire('fd.K', 'fan.M+', 'red'),
      wire('fd.A', 'fan.M-', 'black'),
    ],
    code: { uno: THERMOSTAT },
    env: { dht: { tempC: 22.4, humidity: 45 }, knob: { pos: 0.5 } },
  });
}

// ---------------------------------------------------------------------------------------------------------------
const GIMBAL = `/*
  2-axis gimbal stabiliser
  ------------------------
  The MPU6050 sits on the gimbal's base. When the base tips, two servos
  turn the platform the other way so it stays level - the idea behind
  every camera gimbal. To tilt the base, select the MPU6050 and set
  Acceleration Y in the Inspector to 0.34 g (about 20 degrees of roll)
  or X to 0.26 g (15 degrees of pitch), then watch the servos lean the
  other way.

  Keep the base still and level for the first second: the sketch
  measures the gyro's drift and the sensor's small mounting tilt then,
  and subtracts them from then on. Every MPU6050 has both.

  Angles, 100 times a second, with a complementary filter:
     angle = 0.98 * (angle + gyroRate * dt) + 0.02 * accelAngle
  The gyro is smooth but drifts; the accelerometer never drifts but
  shakes with every bump. Together: smooth AND drift-free.
     roll  = atan2(ay, az)                    (tipping left/right)
     pitch = atan2(-ax, sqrt(ay^2 + az^2))    (nose up/down)

  Wiring:
  - MPU6050 (GY-521): VCC -> 5V (it has its own 3.3 V regulator), GND,
    SDA -> SDA, SCL -> SCL.
  - Both SG90s run from their own 5 V adapter with a 470 uF capacitor
    across it; the adapter's GND is joined to the Uno's GND.
    Roll servo signal -> D9, pitch servo signal -> D10.
  - Each servo corrects at most 60 degrees either way: beyond that the
    platform would hit its frame.

  The Serial Plotter draws roll and pitch.
*/
#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Servo.h>

const int ROLL_PIN = 9;
const int PITCH_PIN = 10;
const int LEVEL = 90;                // servo angle that holds the platform level
const int RANGE = 60;                // degrees of correction either way
const float ALPHA = 0.98;            // complementary filter: how much to trust the gyro
const unsigned long LOOP_US = 10000; // 100 Hz

Adafruit_MPU6050 mpu;
Servo rollServo;
Servo pitchServo;

float roll = 0, pitch = 0;
float gyroBiasX = 0, gyroBiasY = 0;  // deg/s the gyro reads while still
float levelRoll = 0, levelPitch = 0; // the angles the sensor reads while level
unsigned long lastLoop = 0, lastReport = 0;

// the tilt the accelerometer alone sees (degrees)
void accelAngles(sensors_event_t& a, float& r, float& p) {
  float ax = a.acceleration.x, ay = a.acceleration.y, az = a.acceleration.z;
  r = atan2(ay, az) * RAD_TO_DEG;
  p = atan2(-ax, sqrt(ay * ay + az * az)) * RAD_TO_DEG;
}

void setup() {
  Serial.begin(115200);
  rollServo.attach(ROLL_PIN, 500, 2400);     // SG90: 500-2400 us
  pitchServo.attach(PITCH_PIN, 500, 2400);
  rollServo.write(LEVEL);
  pitchServo.write(LEVEL);
  if (!mpu.begin()) {
    Serial.println("MPU6050 not found: check SDA, SCL, VCC and GND.");
    while (true) delay(1000);
  }
  mpu.setGyroRange(MPU6050_RANGE_250_DEG);
  mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);

  Serial.println("Calibrating: keep the base still and level...");
  const int N = 200;
  for (int i = 0; i < N; i++) {
    sensors_event_t a, g, t;
    mpu.getEvent(&a, &g, &t);
    float r, p;
    accelAngles(a, r, p);
    levelRoll += r / N;
    levelPitch += p / N;
    gyroBiasX += g.gyro.x * RAD_TO_DEG / N;
    gyroBiasY += g.gyro.y * RAD_TO_DEG / N;
    delay(5);
  }
  Serial.print("Gyro drift ");
  Serial.print(gyroBiasX, 2);
  Serial.print(", ");
  Serial.print(gyroBiasY, 2);
  Serial.println(" deg/s removed. Gimbal ready: tilt the sensor.");
  lastLoop = micros();
}

void loop() {
  if (micros() - lastLoop < LOOP_US) return;
  float dt = (micros() - lastLoop) / 1000000.0;
  lastLoop = micros();

  sensors_event_t a, g, t;
  mpu.getEvent(&a, &g, &t);
  float accRoll, accPitch;
  accelAngles(a, accRoll, accPitch);
  float rollRate = g.gyro.x * RAD_TO_DEG - gyroBiasX;
  float pitchRate = g.gyro.y * RAD_TO_DEG - gyroBiasY;
  roll = ALPHA * (roll + rollRate * dt) + (1 - ALPHA) * (accRoll - levelRoll);
  pitch = ALPHA * (pitch + pitchRate * dt) + (1 - ALPHA) * (accPitch - levelPitch);

  // turn the platform the opposite way
  rollServo.write(LEVEL - constrain(roll, -RANGE, RANGE));
  pitchServo.write(LEVEL - constrain(pitch, -RANGE, RANGE));

  if (millis() - lastReport >= 200) {
    lastReport = millis();
    Serial.print("roll:");
    Serial.print(roll, 1);
    Serial.print(",pitch:");
    Serial.println(pitch, 1);
  }
}
`;

function gimbal() {
  return project({
    name: 'Gimbal stabiliser',
    parts: [
      part('roll', 'servo_sg90', 40, -90, { label: 'Roll servo' }),
      part('pitch', 'servo_sg90', 100, -90, { label: 'Pitch servo' }),
      part('psu', 'psu_5v', -150, -70, { props: { amps: 2 }, label: '5 V 2 A adapter' }),
      part('rail', 'power_rail', -40, -20, { label: 'Servo power' }),
      part('cap', 'capacitor', 10, -20, { props: { C: 470e-6, V: 16 }, label: '470 µF capacitor' }),
      part('imu', 'mpu6050', 110, 40, { label: 'MPU6050 (on the base)' }),
      part('uno', 'uno', 0, 120, { label: 'Arduino Uno' }),
    ],
    wires: [
      // servo supply with its capacitor, ground joined to the Uno
      wire('psu.V+', 'rail.V1', 'red'),
      wire('psu.V-', 'rail.G1', 'black'),
      wire('cap.+', 'rail.V8', 'red'),
      wire('cap.-', 'rail.G8', 'black'),
      wire('roll.VCC', 'rail.V4', 'red'),
      wire('roll.GND', 'rail.G4', 'black'),
      wire('pitch.VCC', 'rail.V5', 'red'),
      wire('pitch.GND', 'rail.G5', 'black'),
      wire('rail.G6', 'uno.GND3', 'black'),
      wire('roll.SIG', 'uno.D9', 'orange'),
      wire('pitch.SIG', 'uno.D10', 'yellow'),
      // MPU6050 on I2C
      wire('imu.VCC', 'uno.5V', 'red'),
      wire('imu.GND', 'uno.GND2', 'black'),
      wire('imu.SDA', 'uno.SDA', 'blue'),
      wire('imu.SCL', 'uno.SCL', 'green'),
    ],
    code: { uno: GIMBAL },
    env: { imu: { ax: 0, ay: 0, az: 1 } },
  });
}

export const THERMOSTAT_EXAMPLE = {
  id: 'fan-thermostat',
  title: 'Fan thermostat',
  blurb: 'A DHT22, a 16×2 LCD and a relay: the fan switches on above the setpoint you pick with a knob, with hysteresis so the relay never chatters. The relay keeps the fan circuit separate from the Uno.',
  level: 'intermediate',
  tags: ['Uno', 'relay', 'DHT22', 'LCD', 'hysteresis', 'flyback diode', 'LM2596'],
  project: thermostat(),
};

export const GIMBAL_EXAMPLE = {
  id: 'gimbal-stabiliser',
  title: 'Gimbal stabiliser',
  blurb: 'An MPU6050 on the base and two servos keep a platform level: a complementary filter fuses gyro and accelerometer 100 times a second. Tilt the sensor and the servos lean the other way.',
  level: 'intermediate',
  tags: ['Uno', 'MPU6050', 'servo', 'gimbal', 'complementary filter'],
  project: gimbal(),
};
