// Example: a two-wheeled self-balancing robot. ESP32 + the kit's MPU6050 + a DRV8833 driving the kit's two N20 gear
// motors from a 2S 18650 pack on the top deck: a complementary filter for the tilt, a learnt "upright" angle (the IMU
// is never mounted quite level), the wheel speed and distance from the N20 motors' encoders, and a controller on lean,
// tipping speed, wheel speed and distance that keeps the wheels under the robot and holds it on its spot.
import { part, wire, project, world } from './build.js';

const SKETCH = `/*
  Self-balancing robot
  --------------------
  An inverted pendulum: left alone it falls over. 200 times a second the
  ESP32 measures how far it leans and drives the wheels the same way,
  so they roll back under the centre of mass - like balancing a broom on
  your hand.

  1. Tilt angle (complementary filter)
     The gyro measures how fast the robot tips: smooth, but adding it up
     drifts. The accelerometer sees which way gravity points: no drift,
     but noisy and fooled by every jolt. Mix them: 99 % "last angle + gyro
     rate x time" and 1 % accelerometer angle.

  2. Where is "upright"?
     No sensor is mounted perfectly level, and the gyro's zero drifts a
     little: this robot's angle reads a degree or two off. Balancing on
     the wrong "upright" makes a robot creep away. But on average a
     robot that stays in one place stands exactly upright, so the sketch
     learns "upright" as a slow average (about 4 s) of the measured angle.

  3. The controller adds up four pushes (in PWM steps):
     Kp x lean            drive under the lean
     Kd x tipping speed   react before it has fallen far (damping)
     Kv x rolling speed   to stop rolling forward it must first lean back
     Kx x distance        ... and roll back to where it started

  4. Speed and distance from the wheel encoders
     Each N20 motor has a magnetic encoder on its shaft: two signals, A
     and B, a quarter of a pulse apart (which one changes first gives the
     direction). The Encoder library counts every change of both on
     interrupts: 7 pulses x 4 changes x 100 (the gearbox) = 2800 counts
     per wheel turn, so one count is 3.14 x 42 mm / 2800 = 0.047 mm.
     The distance is the two wheels' average count, the speed how much
     it changed since the last loop - smoothed, because one count more or
     less in 5 ms would already read as 9 mm/s.

  Motors: N20 gear motors (1:100, 300 rpm) with 42 mm wheels, about
  0.65 m/s: fast enough to catch a fall. They are 6 V motors and the
  pack gives 8 V, so the sketch never asks for more than 190/255 (6 V).

  Power: the 2S 18650 pack (7.4 V) on the top deck feeds the DRV8833
  motor driver (VCC) and the ESP32's VIN (its AMS1117 regulator takes up
  to about 12 V and only gets warm here). The MPU6050 runs from the
  ESP32's 3.3 V on I2C (SDA = GPIO 21, SCL = GPIO 22). The encoders
  (the kit's encoder pins at the back) run from 3.3 V too, so their
  signals suit the ESP32's inputs: left A/B on GPIO 32/33, right A/B on
  GPIO 18/19. Everything rides on the robot's top deck: a robot carries
  its own electronics.

  The sketch talks to the MPU6050's registers directly instead of using
  a library: it is only a few lines, and the robot starts balancing the
  moment the ESP32 boots (a library's begin() waits about 0.3 s).

  Tuning a real robot: hold it upright and raise Kp until it pushes back
  firmly, add Kd until the wobble calms down, then Kv until it stops
  running off (without it the robot speeds up until it falls), and Kx
  until it comes back to its spot.
*/
#include <Wire.h>
#include <Encoder.h>

// MPU6050 registers (from its register map)
const int MPU = 0x68;                  // I2C address (AD0 low)
const byte PWR_MGMT_1 = 0x6B, CONFIG = 0x1A, GYRO_CONFIG = 0x1B, ACCEL_CONFIG = 0x1C, ACCEL_XOUT_H = 0x3B;

// DRV8833: IN1/IN2 drive OUT1/OUT2 (left motor), IN3/IN4 OUT3/OUT4 (right)
const int L_IN1 = 25;
const int L_IN2 = 26;
const int R_IN1 = 27;
const int R_IN2 = 14;

// the wheel encoders, B before A: in this order both count up as the robot rolls forward
Encoder leftWheel(33, 32);       // EL_B, EL_A
Encoder rightWheel(19, 18);      // ER_B, ER_A
const float MM_PER_COUNT = 3.14159 * 42.0 / 2800.0;   // 42 mm wheel, 2800 counts per turn

// the controller: PWM steps per ...
const float Kp = 55.0;           // ... degree of lean
const float Kd = 5.3;            // ... degree/second of tipping
const float Kv = 1.9;            // ... mm/s of rolling speed
const float Kx = 3.5;            // ... mm away from the start

const float UPRIGHT_S = 4.0;     // "upright" is the average angle over about this long
const int MAX_PWM = 190;         // 190/255 of 8 V = 6 V: the motors' rating
const float GIVE_UP = 40.0;      // beyond this lean it can't recover: stop the motors

const unsigned long LOOP_US = 5000;    // 200 Hz control loop
float angle = 0;                 // filtered tilt, degrees (+ = leaning forward)
float rate = 0;                  // how fast it tips, degrees per second
float accAngle = 0;              // tilt seen by the accelerometer alone
float upright = 0;               // the learnt upright angle, degrees
float speed = 0;                 // wheel speed, mm/s (+ = forward)
float position = 0;              // distance from the start, mm
int pwm = 0;                     // the last motor command
unsigned long lastLoop = 0, lastReport = 0;

void mpuWrite(byte reg, byte value) {
  Wire.beginTransmission(MPU);
  Wire.write(reg);
  Wire.write(value);
  Wire.endTransmission();
}

// Read the accelerometer and gyro (14 bytes from ACCEL_XOUT_H on).
// The board lies flat with its X axis along the axle: leaning forward
// makes the Y acceleration negative and the X rotation rate negative.
void readImu() {
  Wire.beginTransmission(MPU);
  Wire.write(ACCEL_XOUT_H);
  Wire.endTransmission(false);           // repeated start: keep the bus
  Wire.requestFrom(MPU, 14);
  int16_t ax = Wire.read() << 8 | Wire.read();
  int16_t ay = Wire.read() << 8 | Wire.read();
  int16_t az = Wire.read() << 8 | Wire.read();
  int16_t temp = Wire.read() << 8 | Wire.read();
  int16_t gx = Wire.read() << 8 | Wire.read();
  int16_t gy = Wire.read() << 8 | Wire.read();
  int16_t gz = Wire.read() << 8 | Wire.read();
  accAngle = atan2(-ay, az) * RAD_TO_DEG;
  rate = -gx / 65.5;                     // +-500 deg/s range: 65.5 counts per deg/s
}

// one motor: -255 (full back) .. 255 (full forward)
void motor(int in1, int in2, int p) {
  if (p >= 0) { analogWrite(in1, p); analogWrite(in2, 0); }
  else        { analogWrite(in1, 0); analogWrite(in2, -p); }
}

void setup() {
  pinMode(L_IN1, OUTPUT); pinMode(L_IN2, OUTPUT);
  pinMode(R_IN1, OUTPUT); pinMode(R_IN2, OUTPUT);
  Serial.begin(115200);
  Wire.begin();                          // SDA = GPIO 21, SCL = GPIO 22
  Wire.setClock(400000);                 // fast I2C: a reading takes 0.4 ms

  // no library: four register writes and the MPU6050 is ready at once
  mpuWrite(PWR_MGMT_1, 0x00);            // wake up (it starts asleep)
  mpuWrite(CONFIG, 0x03);                // 44 Hz low-pass filter against motor vibration
  mpuWrite(GYRO_CONFIG, 0x08);           // +-500 deg/s
  mpuWrite(ACCEL_CONFIG, 0x00);          // +-2 g

  readImu();
  angle = accAngle;                      // start from the accelerometer's angle
  Serial.println("Balancing!");
  lastLoop = micros();
}

void loop() {
  if (micros() - lastLoop < LOOP_US) return;
  float dt = (micros() - lastLoop) / 1000000.0;
  lastLoop = micros();

  readImu();
  angle = 0.99 * (angle + rate * dt) + 0.01 * accAngle;    // complementary filter

  // where the wheels are (the encoders), and how fast they roll: 70 % the
  // last speed, 30 % the change since the last loop
  float pos = (leftWheel.read() + rightWheel.read()) * 0.5 * MM_PER_COUNT;
  speed = 0.7 * speed + 0.3 * (pos - position) / dt;
  position = pos;

  if (abs(angle) > GIVE_UP) {            // fallen over: don't fight the floor
    motor(L_IN1, L_IN2, 0);
    motor(R_IN1, R_IN2, 0);
    pwm = 0;
    speed = 0;
    leftWheel.write(0);                  // stood back up, its spot is wherever it is then
    rightWheel.write(0);
    position = 0;
    upright = 0;
    return;
  }

  upright += (angle - upright) * dt / UPRIGHT_S;           // slow average: the true upright
  float lean = angle - upright;
  pwm = constrain((int)(Kp * lean + Kd * rate + Kv * speed + Kx * position), -MAX_PWM, MAX_PWM);
  motor(L_IN1, L_IN2, pwm);
  motor(R_IN1, R_IN2, pwm);

  if (millis() - lastReport >= 250) {    // Serial Plotter: lean, motor command, distance
    lastReport = millis();
    Serial.print("angle:");
    Serial.print(lean, 2);
    Serial.print(",pwm:");
    Serial.print(pwm);
    Serial.print(",mm:");
    Serial.println(position, 0);
  }
}
`;

export default {
  id: 'balance-bot',
  title: 'Self-balancing robot',
  blurb: 'An ESP32 reads the MPU6050, fuses gyro and accelerometer with a complementary filter, counts the wheel encoders and drives two N20 motors to keep the two-wheeler upright and on its spot, even after a push.',
  level: 'advanced',
  tags: ['ESP32', 'MPU6050', 'DRV8833', 'N20', 'encoder', 'PID', 'balance', 'I2C registers', '18650'],
  project: project({
    name: 'Self-balancing robot',
    parts: [
      part('bot', 'balance_bot', 0, 0, { props: { motor: 'motor_n20_enc' }, label: 'Balance bot' }),
      // on the 88 × 70 mm top deck (it rides on the robot and leans with it): the pack across the front, the
      // ESP32 across the back, the driver and the switch beside it
      part('bat', 'pack_18650_2s', 0, -14.5, { label: '2S 18650 pack' }),
      part('esp', 'esp32', -17, 21.5, { rot: 90, props: { usb: false }, label: 'ESP32' }),
      part('drv', 'drv8833', 18.5, 18, { label: 'DRV8833 motor driver' }),
      part('sw', 'power_switch', 36.5, 21, { rot: 90, label: 'Power switch' }),
    ],
    wires: [
      // power: pack → switch → DRV8833 motor supply and the ESP32's VIN, one common ground
      wire('bat.+', 'sw.A', 'red'),
      wire('sw.B', 'drv.VCC', 'red'),
      wire('sw.B', 'esp.VIN', 'red'),
      wire('bat.-', 'drv.GND', 'black'),
      wire('drv.GND', 'esp.GND1', 'black'),
      // motor control and motors
      wire('esp.GPIO25', 'drv.IN1', 'green'),
      wire('esp.GPIO26', 'drv.IN2', 'blue'),
      wire('esp.GPIO27', 'drv.IN3', 'green'),
      wire('esp.GPIO14', 'drv.IN4', 'blue'),
      wire('drv.OUT1', 'bot.ML+', 'red'),
      wire('drv.OUT2', 'bot.ML-', 'black'),
      wire('drv.OUT3', 'bot.MR+', 'red'),
      wire('drv.OUT4', 'bot.MR-', 'black'),
      // the kit's MPU6050 on I2C at 3.3 V
      wire('esp.3V3', 'bot.IMU_VCC', 'red'),
      wire('esp.GND2', 'bot.IMU_GND', 'black'),
      wire('esp.GPIO21', 'bot.IMU_SDA', 'blue'),
      wire('esp.GPIO22', 'bot.IMU_SCL', 'yellow'),
      // the wheel encoders at 3.3 V: left A/B → GPIO32/33, right A/B → GPIO18/19
      wire('esp.3V3', 'bot.ENC_VCC', 'red'),
      wire('esp.GND2', 'bot.ENC_GND', 'black'),
      wire('esp.GPIO32', 'bot.EL_A', 'yellow'),
      wire('esp.GPIO33', 'bot.EL_B', 'green'),
      wire('esp.GPIO18', 'bot.ER_A', 'yellow'),
      wire('esp.GPIO19', 'bot.ER_B', 'green'),
    ],
    code: { esp: SKETCH },
    world: world('arena'),
  }),
};
