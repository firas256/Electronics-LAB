// Robot cars in the arena: an obstacle-avoiding car (Uno + L298N + the car's HC-SR04) and a line follower (ESP32 +
// TB6612FNG + the car's three line sensors). Both run from a 2S 18650 pack through a power switch. Every part sits on
// the car's acrylic plate, so it rides along when the car drives (scene/layout.js ridersOf: a part whose centre is
// inside the kit's footprint rides on it) and no wire runs off the robot.
import { part, wire, project, world } from './build.js';

// A part on the car's deck, placed relative to the car (its front is −z). The 2WD plate spans |x| ≤ 71 between the
// wheels and |z| ≤ 67; keep parts on it (a part beside a wheel has no deck under it and sits on the floor) and clear
// of the pin strips: motors at x = ±40, z = 46, the sonar at the front (z = −34), the line sensors at the back (z = 54).
function onCar(car, id, type, dx, dz, opts = {}) {
  const a = (car.pose.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);   // phys/world.js rotY
  return part(id, type, car.pose.x + dx * c + dz * s, car.pose.z - dx * s + dz * c, { ...opts, rot: ((opts.rot || 0) + (car.pose.rot || 0)) % 360 });
}

// ---------------------------------------------------------------------------------------------------------------
const AVOIDER = `/*
  Obstacle-avoiding car
  ---------------------
  The ultrasonic sensor on the front measures the distance ahead. The car
  drives forward until something is closer than 25 cm, then backs up a
  little, turns right about a quarter turn and tries again.

  The sensor only "sees" a narrow cone straight ahead (about 15 degrees),
  and a wall met at a slant bounces the sound away instead of back. So a
  car that drives dead straight is blind to the end of a wall just beside
  its path, or a wall it slowly closes in on. Like sweeping a torch left
  and right, the car weaves gently while it cruises: the cone sweeps over
  the whole width of the car and catches those walls in time.

  HC-SR04: a 10 us pulse on TRIG sends a burst of ultrasound; ECHO then
  stays HIGH for as long as the sound took to get there and back.
  Sound travels 0.0343 cm per us, so distance = echo time * 0.0343 / 2.

  Power: the 2S 18650 pack (7.4 V) feeds the L298N's motor supply (12V
  terminal) and the Uno's VIN, through one switch. The L298N loses about
  2 V inside, so the 6 V TT motors get about 5.5 V at full speed.
  All grounds are joined.

  L298N: ENA/ENB take PWM (speed), IN1-IN4 choose the direction.
  Remove the ENA/ENB jumpers so the Uno can control the speed.
*/

// motor driver pins: left motor
const int ENA = 5;
const int IN1 = 7;
const int IN2 = 8;
// right motor
const int ENB = 6;
const int IN3 = 9;
const int IN4 = 4;
// ultrasonic sensor pins
const int TRIG = 12;
const int ECHO = 11;

const int CRUISE = 170;                 // forward speed (0-255)
const int TURN = 160;                   // speed while turning
const int SAFE_CM = 25;                 // closer than this: avoid
const int WEAVE = 80;                   // steer this much to one side while cruising...
const unsigned long WEAVE_MS = 400;     // ...and swap sides every 0.4 s

int weave = WEAVE;                      // > 0 curves right, < 0 curves left
unsigned long lastSwap = 0;

// speed -255..255 for each side (negative = backwards)
void drive(int left, int right) {
  digitalWrite(IN1, left > 0);
  digitalWrite(IN2, left < 0);
  analogWrite(ENA, min(abs(left), 255));
  digitalWrite(IN3, right > 0);
  digitalWrite(IN4, right < 0);
  analogWrite(ENB, min(abs(right), 255));
}

// distance ahead in cm, or 400 if nothing echoes back
long distanceCm() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long us = pulseIn(ECHO, HIGH, 25000);   // give up after 25 ms (about 4 m)
  if (us == 0) return 400;
  return us * 0.0343 / 2;
}

void setup() {
  pinMode(ENA, OUTPUT); pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT);
  pinMode(ENB, OUTPUT); pinMode(IN3, OUTPUT); pinMode(IN4, OUTPUT);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  Serial.begin(9600);
  Serial.println("Obstacle car: starting in 1 s");
  delay(1000);
}

void loop() {
  long cm = distanceCm();
  if (cm < SAFE_CM) {
    Serial.print("Obstacle at ");
    Serial.print(cm);
    Serial.println(" cm: backing up and turning right");
    drive(0, 0);                 // stop first: easier on the motors and the battery
    delay(150);
    drive(-TURN, -TURN);         // back up, so the corners clear the wall while it turns
    delay(400);
    drive(TURN, -TURN);          // spin right on the spot: 0.5 s is about a quarter turn
    delay(500);
    drive(0, 0);
    delay(100);
  } else {
    if (millis() - lastSwap > WEAVE_MS) {   // weave: sweep the sensor's cone left and right
      lastSwap = millis();
      weave = -weave;
    }
    drive(CRUISE + weave, CRUISE - weave);
  }
  delay(60);                     // HC-SR04: at least 60 ms between pings
}
`;

function avoider() {
  const car = part('car', 'car_2wd', 0, 200, { props: { lineSensors: false }, label: 'Robot car' });
  return project({
    name: 'Obstacle-avoiding car',
    parts: [
      car,
      // on the deck: the Uno and the L298N side by side behind the sonar, the pack at the back between the motor
      // strips and the switch beside it
      onCar(car, 'uno', 'uno', -33, -4, { props: { usb: false }, label: 'Arduino Uno' }),
      onCar(car, 'drv', 'l298n', 44, -8, { props: { enaJumper: false, enbJumper: false }, label: 'L298N motor driver' }),
      onCar(car, 'bat', 'pack_18650_2s', 0, 45, { label: '2S 18650 pack' }),
      onCar(car, 'sw', 'power_switch', 58, 26, { label: 'Power switch' }),
    ],
    wires: [
      // power: pack → switch → L298N motor supply and Uno VIN, one common ground
      wire('bat.+', 'sw.A', 'red'),
      wire('sw.B', 'drv.12V', 'red'),
      wire('sw.B', 'uno.VIN', 'red'),
      wire('bat.-', 'drv.GND', 'black'),
      wire('drv.GND', 'uno.GND1', 'black'),
      // motors
      wire('drv.OUT1', 'car.ML+', 'red'),
      wire('drv.OUT2', 'car.ML-', 'black'),
      wire('drv.OUT3', 'car.MR+', 'red'),
      wire('drv.OUT4', 'car.MR-', 'black'),
      // motor control
      wire('uno.D5', 'drv.ENA', 'white'),
      wire('uno.D7', 'drv.IN1', 'green'),
      wire('uno.D8', 'drv.IN2', 'blue'),
      wire('uno.D6', 'drv.ENB', 'white'),
      wire('uno.D9', 'drv.IN3', 'green'),
      wire('uno.D4', 'drv.IN4', 'blue'),
      // ultrasonic sensor on the car's front (5 V part, 5 V board: no divider needed)
      wire('uno.5V', 'car.US_VCC', 'red'),
      wire('uno.GND2', 'car.US_GND', 'black'),
      wire('uno.D12', 'car.US_TRIG', 'yellow'),
      wire('uno.D11', 'car.US_ECHO', 'purple'),
    ],
    code: { uno: AVOIDER },
    world: world('arena', {
      obstacles: [
        { x: 0, z: -400, w: 700, d: 40, h: 120 },
        { x: 650, z: -150, w: 40, d: 600, h: 120 },
      ],
    }),
  });
}

// ---------------------------------------------------------------------------------------------------------------
const FOLLOWER = `/*
  Line follower
  -------------
  Three infrared sensors under the front of the car look at the floor:
  white reflects the light (output LOW), the black line does not (HIGH).

    left  centre  right
     0      1      0     on the line: straight on
     1      x      0     line is to the left: turn left
     0      x      1     line is to the right: turn right
     0      0      0     lost it: keep turning the way we last saw it

  Power: the 2S 18650 pack feeds the TB6612FNG's motor supply (VM) and an
  LM2596 set to 5 V for the ESP32's VIN. The TB6612 drops very little, so
  full PWM would put 8 V on the 6 V motors: the sketch never goes above
  170/255. The line sensors and the driver's logic run from the ESP32's
  3.3 V, so their outputs are safe for its 3.3 V pins.
*/

// TB6612FNG pins: A = left motor, B = right motor
const int PWMA = 25;
const int AIN1 = 26;
const int AIN2 = 27;
const int PWMB = 14;
const int BIN1 = 33;
const int BIN2 = 32;
const int STBY = 13;
// line sensors (HIGH = black line under it)
const int LINE_L = 34;
const int LINE_C = 35;
const int LINE_R = 4;

const int FAST = 160;        // straight on
const int SLOW = 40;         // inner wheel in a turn
const int SPIN = 140;        // searching for a lost line

int lastSeen = 0;            // -1 = line was last on the left, +1 = on the right
unsigned long lastReport = 0;

void motor(int pwmPin, int in1, int in2, int speed) {
  digitalWrite(in1, speed > 0 ? HIGH : LOW);
  digitalWrite(in2, speed < 0 ? HIGH : LOW);
  analogWrite(pwmPin, min(abs(speed), 170));     // cap: about 5 V average on the motors
}

void drive(int left, int right) {
  motor(PWMA, AIN1, AIN2, left);
  motor(PWMB, BIN1, BIN2, right);
}

void setup() {
  pinMode(AIN1, OUTPUT); pinMode(AIN2, OUTPUT); pinMode(PWMA, OUTPUT);
  pinMode(BIN1, OUTPUT); pinMode(BIN2, OUTPUT); pinMode(PWMB, OUTPUT);
  pinMode(STBY, OUTPUT);
  digitalWrite(STBY, HIGH);                      // wake the driver up
  pinMode(LINE_L, INPUT);
  pinMode(LINE_C, INPUT);
  pinMode(LINE_R, INPUT);
  Serial.begin(115200);
  Serial.println("Line follower ready");
}

void loop() {
  bool l = digitalRead(LINE_L);
  bool c = digitalRead(LINE_C);
  bool r = digitalRead(LINE_R);

  if (l && !r) { drive(SLOW, FAST); lastSeen = -1; }        // line on the left
  else if (r && !l) { drive(FAST, SLOW); lastSeen = 1; }    // line on the right
  else if (c) drive(FAST, FAST);                            // centred
  else if (lastSeen < 0) drive(-SPIN / 2, SPIN);            // lost: turn back towards it
  else drive(SPIN, -SPIN / 2);

  if (millis() - lastReport >= 500) {
    lastReport = millis();
    Serial.print("L:"); Serial.print(l);
    Serial.print(" C:"); Serial.print(c);
    Serial.print(" R:"); Serial.println(r);
  }
  delay(5);
}
`;

// a rounded-rectangle loop of black tape: straights joined by half circles (radius 300 mm)
function stadium(cx, cz, halfLen, r, step = 40) {
  const pts = [];
  const arc = (ax, az, from, to) => {
    const n = Math.ceil((Math.abs(to - from) * r) / step);
    for (let i = 0; i < n; i++) {
      const a = from + ((to - from) * i) / n;
      pts.push([+(ax + r * Math.cos(a)).toFixed(1), +(az + r * Math.sin(a)).toFixed(1)]);
    }
  };
  const line = (x0, z0, x1, z1) => {
    const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step);
    for (let i = 0; i < n; i++) pts.push([+(x0 + ((x1 - x0) * i) / n).toFixed(1), +(z0 + ((z1 - z0) * i) / n).toFixed(1)]);
  };
  // right straight going −Z (the car starts on it facing −Z), top arc, left straight, bottom arc
  line(cx + r, cz + halfLen, cx + r, cz - halfLen);
  arc(cx, cz - halfLen, 0, -Math.PI);
  line(cx - r, cz - halfLen, cx - r, cz + halfLen);
  arc(cx, cz + halfLen, Math.PI, 0);
  return pts;
}

function follower() {
  const car = part('car', 'car_2wd', 300, 150, { props: { sonar: false }, label: 'Robot car' });
  return project({
    name: 'Line follower',
    parts: [
      car,
      // on the deck: the pack, buck and switch at the front, the ESP32 and the driver behind them (the line
      // sensors' strip at the back stays free)
      onCar(car, 'esp', 'esp32', -30, 2, { rot: 90, props: { usb: false }, label: 'ESP32' }),
      onCar(car, 'drv', 'tb6612fng', 20, 5, { label: 'TB6612FNG' }),
      onCar(car, 'buck', 'lm2596', 45, -50, { props: { vout: 5 }, label: 'LM2596 → 5 V' }),
      onCar(car, 'bat', 'pack_18650_2s', -30, -42, { label: '2S 18650 pack' }),
      onCar(car, 'sw', 'power_switch', 45, -25, { label: 'Power switch' }),
    ],
    wires: [
      // power: pack → switch → motor supply (VM) and the 5 V buck → ESP32 VIN, one common ground
      wire('bat.+', 'sw.A', 'red'),
      wire('sw.B', 'drv.VM', 'red'),
      wire('sw.B', 'buck.IN+', 'red'),
      wire('bat.-', 'buck.IN-', 'black'),
      wire('bat.-', 'drv.GND1', 'black'),
      wire('buck.OUT+', 'esp.VIN', 'red'),
      wire('buck.OUT-', 'esp.GND1', 'black'),
      wire('esp.3V3', 'drv.VCC', 'red'),
      wire('esp.GND2', 'drv.GND2', 'black'),
      // driver control
      wire('esp.GPIO25', 'drv.PWMA', 'white'),
      wire('esp.GPIO26', 'drv.AIN1', 'green'),
      wire('esp.GPIO27', 'drv.AIN2', 'blue'),
      wire('esp.GPIO14', 'drv.PWMB', 'white'),
      wire('esp.GPIO33', 'drv.BIN1', 'green'),
      wire('esp.GPIO32', 'drv.BIN2', 'blue'),
      wire('esp.GPIO13', 'drv.STBY', 'orange'),
      // motors
      wire('drv.AO1', 'car.ML+', 'red'),
      wire('drv.AO2', 'car.ML-', 'black'),
      wire('drv.BO1', 'car.MR+', 'red'),
      wire('drv.BO2', 'car.MR-', 'black'),
      // line sensors at 3.3 V
      wire('esp.3V3', 'car.LS_VCC', 'red'),
      wire('esp.GND2', 'car.LS_GND', 'black'),
      wire('esp.GPIO34', 'car.LS_L', 'yellow'),
      wire('esp.GPIO35', 'car.LS_C', 'purple'),
      wire('esp.GPIO4', 'car.LS_R', 'grey'),
    ],
    code: { esp: FOLLOWER },
    world: world('arena', { track: { points: stadium(0, 0, 350, 300), width: 19, closed: true } }),
  });
}

export const AVOIDER_EXAMPLE = {
  id: 'obstacle-car',
  title: 'Obstacle-avoiding car',
  blurb: 'An Uno, an L298N and the car\'s ultrasonic sensor: weave gently so the sensor sweeps the way ahead, and back up and turn when a wall is 25 cm away.',
  level: 'intermediate',
  tags: ['Uno', 'car', 'L298N', 'HC-SR04', 'ultrasonic', '18650'],
  project: avoider(),
};

export const FOLLOWER_EXAMPLE = {
  id: 'line-follower',
  title: 'Line follower',
  blurb: 'An ESP32 and a TB6612FNG steer the car around a black loop using its three infrared line sensors.',
  level: 'intermediate',
  tags: ['ESP32', 'car', 'TB6612FNG', 'line sensor', 'LM2596', '18650'],
  project: follower(),
};
