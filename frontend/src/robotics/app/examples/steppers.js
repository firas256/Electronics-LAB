// Stepper motors: a 28BYJ-48 on a ULN2003 board (Stepper.h) and a NEMA 17 linear stage on an A4988 that homes
// against its limit switches (AccelStepper).
import { part, wire, project } from './build.js';

// ---------------------------------------------------------------------------------------------------------------
const BYJ = `/*
  Stepper motor: 28BYJ-48 + ULN2003
  ---------------------------------
  A stepper turns in small fixed steps, so the Uno knows exactly how far it
  has turned without any sensor. The 28BYJ-48 has a 1:64 gearbox:
  2048 full steps make one turn of the output shaft.

  The ULN2003 board is four transistor switches: the Uno's pins only carry
  a few mA, while each coil needs about 80 mA. The board's built-in diodes
  catch the voltage spikes when a coil switches off.

  Power: the motor runs from its own 5 V adapter (it draws about 0.2 A
  all the time it is energised); the adapter's GND joins the Uno's GND.
  The coils are released between moves so the motor stays cool.

  Stepper.h wants the pins in the order IN1, IN3, IN2, IN4 for this motor.
*/
#include <Stepper.h>

const int STEPS_PER_TURN = 2048;
Stepper motor(STEPS_PER_TURN, 8, 10, 9, 11);    // IN1, IN3, IN2, IN4

void release() {                 // all coils off: no holding torque, no heat
  for (int pin = 8; pin <= 11; pin++) digitalWrite(pin, LOW);
}

void setup() {
  Serial.begin(9600);
  motor.setSpeed(10);            // rpm: faster than about 12 and it starts skipping steps
}

void loop() {
  Serial.println("One turn clockwise");
  motor.step(STEPS_PER_TURN);
  release();
  delay(1000);

  Serial.println("Half a turn back");
  motor.step(-STEPS_PER_TURN / 2);
  release();
  delay(1000);
}
`;

function byj() {
  return project({
    name: 'Stepper 28BYJ-48',
    parts: [
      part('motor', 'stepper_28byj48', 40, -60, { label: '28BYJ-48 stepper' }),
      part('drv', 'uln2003', 40, 40, { label: 'ULN2003 driver' }),
      part('psu', 'psu_5v', -140, -30, { props: { amps: 2 }, label: '5 V 2 A adapter' }),
      part('uno', 'uno', -60, 120, { label: 'Arduino Uno' }),
    ],
    wires: [
      // motor cable
      wire('motor.A', 'drv.OUTA', 'blue'),
      wire('motor.B', 'drv.OUTB', 'purple'),
      wire('motor.C', 'drv.OUTC', 'yellow'),
      wire('motor.D', 'drv.OUTD', 'orange'),
      wire('motor.COM', 'drv.OUTCOM', 'red'),
      // power
      wire('psu.V+', 'drv.VCC', 'red'),
      wire('psu.V-', 'drv.GND', 'black'),
      wire('drv.GND', 'uno.GND3', 'black'),
      // control
      wire('uno.D8', 'drv.IN1', 'blue'),
      wire('uno.D9', 'drv.IN2', 'purple'),
      wire('uno.D10', 'drv.IN3', 'yellow'),
      wire('uno.D11', 'drv.IN4', 'orange'),
    ],
    code: { uno: BYJ },
  });
}

// ---------------------------------------------------------------------------------------------------------------
const STAGE = `/*
  Linear stage with homing
  ------------------------
  A NEMA 17 stepper turns a lead screw that moves a carriage 8 mm per
  turn. A stepper only counts steps - it has no idea where the carriage
  is at power-up. So first it HOMES: it runs towards the MIN limit switch
  until it clicks, backs off and touches it again slowly (the switch
  clicks at the same spot every time at low speed), calls that position
  0, and parks a little away from it.
  From then on every position is exact: 200 steps per turn / 8 mm =
  25 steps per mm.

  A4988 driver: STEP (one pulse = one step), DIR (direction).
  RST is joined to SLP: RST has no pull-up of its own, SLP has one on the
  board, so the jumper keeps the driver awake and out of reset. MS1-MS3
  left open = full steps. The current limit is set with the small trimmer to
  1 A for this motor.
  Power: 12 V for the motor on VMOT with a 100 uF capacitor right at the
  driver (it absorbs the spikes the chopper makes); VDD = the Uno's 5 V.

  Limit switches: COM to GND, NO to a pin with INPUT_PULLUP:
  pressed = LOW.
*/
#include <AccelStepper.h>

const int STEP_PIN = 3;
const int DIR_PIN = 4;
const int MIN_PIN = 9;
const int MAX_PIN = 10;
const float STEPS_PER_MM = 25.0;          // 200 steps/turn, 8 mm/turn

AccelStepper stage(AccelStepper::DRIVER, STEP_PIN, DIR_PIN);

long mm(float x) { return x * STEPS_PER_MM; }

// run towards the MIN switch until it clicks
void seekMin() {
  stage.moveTo(mm(-250));                 // further than the whole travel
  while (digitalRead(MIN_PIN) == HIGH) stage.run();
  stage.setCurrentPosition(0);            // stop right here and call it 0
}

void home() {
  Serial.println("Homing...");
  stage.setMaxSpeed(mm(30));              // 1. fast approach
  seekMin();
  stage.runToNewPosition(mm(2));          // 2. back off the switch
  stage.setMaxSpeed(mm(3));               // 3. touch it again slowly:
  seekMin();                              //    now 0 is exact
  stage.setMaxSpeed(mm(40));              // normal speed: 40 mm/s
  stage.runToNewPosition(mm(3));          // park just off the switch
  Serial.println("Home found: carriage at 3 mm");
}

void goTo(float x) {
  Serial.print("Moving to ");
  Serial.print(x, 0);
  Serial.println(" mm");
  stage.moveTo(mm(x));
  while (stage.distanceToGo() != 0) {
    if (digitalRead(MAX_PIN) == LOW && stage.distanceToGo() > 0) {
      Serial.println("MAX switch hit: stopping!");
      stage.setCurrentPosition(stage.currentPosition());   // stop at once
      return;
    }
    stage.run();
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(MIN_PIN, INPUT_PULLUP);
  pinMode(MAX_PIN, INPUT_PULLUP);
  stage.setAcceleration(mm(150));         // 150 mm/s^2: no lost steps
  home();
}

void loop() {
  goTo(50);
  delay(500);
  goTo(150);
  delay(500);
  goTo(10);
  delay(500);
}
`;

function stage() {
  return project({
    name: 'Linear stage homing',
    parts: [
      part('stage', 'linear_stage', 0, -110, { label: 'Linear stage' }),
      part('drv', 'a4988', -110, 40, { label: 'A4988 driver' }),
      part('cap', 'capacitor', -70, 40, { props: { C: 100e-6, V: 35 }, label: '100 µF 35 V' }),
      part('psu', 'bench_psu', -280, 60, { props: { volts: 12, amps: 2 }, label: '12 V supply' }),
      part('uno', 'uno', 20, 120, { label: 'Arduino Uno' }),
    ],
    wires: [
      // motor coils
      wire('drv.1A', 'stage.A+', 'red'),
      wire('drv.1B', 'stage.A-', 'blue'),
      wire('drv.2A', 'stage.B+', 'green'),
      wire('drv.2B', 'stage.B-', 'black'),
      // motor power with its capacitor
      wire('psu.+', 'drv.VMOT', 'red'),
      wire('psu.-', 'drv.GND1', 'black'),
      wire('cap.+', 'drv.VMOT', 'red'),
      wire('cap.-', 'drv.GND1', 'black'),
      // logic
      wire('uno.5V', 'drv.VDD', 'red'),
      wire('uno.GND1', 'drv.GND2', 'black'),
      wire('drv.GND1', 'drv.GND2', 'black'),
      wire('drv.RST', 'drv.SLP', 'white'),
      wire('uno.D3', 'drv.STEP', 'yellow'),
      wire('uno.D4', 'drv.DIR', 'orange'),
      // limit switches
      wire('stage.MIN_COM', 'uno.GND2', 'black'),
      wire('stage.MIN_NO', 'uno.D9', 'purple'),
      wire('stage.MAX_COM', 'uno.GND3', 'black'),
      wire('stage.MAX_NO', 'uno.D10', 'grey'),
    ],
    code: { uno: STAGE },
  });
}

export const STEPPER_EXAMPLE = {
  id: 'stepper-28byj48',
  title: 'Stepper motor (28BYJ-48)',
  blurb: 'A geared 28BYJ-48 on a ULN2003 board turns exactly one revolution, then half a turn back, with the Stepper library.',
  level: 'starter',
  tags: ['Uno', 'stepper', '28BYJ-48', 'ULN2003', 'Stepper.h'],
  project: byj(),
};

export const STAGE_EXAMPLE = {
  id: 'linear-stage-homing',
  title: 'Linear stage with homing',
  blurb: 'A NEMA 17 on an A4988 drives a lead-screw carriage: it homes against the MIN switch, then moves to exact positions in millimetres with AccelStepper.',
  level: 'advanced',
  tags: ['Uno', 'stepper', 'NEMA 17', 'A4988', 'AccelStepper', 'limit switch', 'homing'],
  project: stage(),
};
