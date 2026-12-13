// First steps: Blink, Servo sweep and Knob → servo, all on an Arduino Uno. The servo examples give the servo its own
// 5 V supply (joined to the Uno's GND) from the start, so nobody learns the brownout-prone habit of feeding servos
// from the board's 5 V pin.
import { part, wire, plug, project, railHole } from './build.js';

// ---------------------------------------------------------------------------------------------------------------
const BLINK = `/*
  Blink
  -----
  The "hello world" of electronics: an LED on pin 13 switches on for one
  second, then off for one second, forever.

  Wiring: pin 13 -> 220 ohm resistor -> LED long leg (anode, +);
          LED short leg (cathode, -) -> GND.
  The resistor limits the current to about (5 V - 2 V) / 220 ohm = 14 mA.
  Without it the LED would try to draw far too much and burn out.
  (The Uno's small on-board "L" LED is also on pin 13 and blinks along.)
*/

const int LED_PIN = 13;

void setup() {
  pinMode(LED_PIN, OUTPUT);     // the pin drives the LED, so it is an output
  Serial.begin(9600);
  Serial.println("Blink started");
}

void loop() {
  digitalWrite(LED_PIN, HIGH);  // 5 V on the pin: LED on
  Serial.println("on");
  delay(1000);                  // wait 1000 ms = 1 second
  digitalWrite(LED_PIN, LOW);   // 0 V: LED off
  Serial.println("off");
  delay(1000);
}
`;

function blink() {
  const bb = part('bb', 'breadboard_half', 70, 70, { label: 'Breadboard' });
  return project({
    name: 'Blink',
    parts: [
      part('uno', 'uno', -50, 70, { label: 'Arduino Uno' }),
      bb,
      plug(bb, 'r1', 'resistor', { 1: 'c10', 2: 'c14' }, { props: { R: 220 }, label: '220 Ω resistor' }),
      plug(bb, 'led', 'led', { A: 'e14', K: 'e15' }, { props: { color: 'red' }, label: 'Red LED' }),
    ],
    wires: [
      wire('uno.D13', 'bb.a10', 'green'),
      wire('bb.a15', `bb.${railHole('TN', 15)}`, 'black'),
      wire('uno.GND3', 'bb.TN1', 'black'),
    ],
    code: { uno: BLINK },
  });
}

// ---------------------------------------------------------------------------------------------------------------
const SWEEP = `/*
  Servo sweep
  -----------
  An SG90 micro servo turns slowly from 0 to 180 degrees and back.

  Power: the servo gets its own 5 V adapter instead of the Uno's 5 V pin.
  A moving servo draws a few hundred mA, up to about 650 mA when it starts
  or is blocked - enough to make the Uno's supply dip and the board reset.
  The adapter's - (GND) is joined to the Uno's GND: the servo measures its
  signal pulses against GND, so both must share it (common ground).

  Wires: servo brown = GND, red = +5 V, orange = signal (pin 9).
*/
#include <Servo.h>

Servo arm;                      // one Servo object per servo

void setup() {
  Serial.begin(9600);
  arm.attach(9, 500, 2400);     // signal on pin 9; the SG90 needs 500-2400 us for 0-180
  arm.write(0);                 // start at 0 degrees
  delay(500);                   // give it time to get there
}

void loop() {
  Serial.println("Sweeping to 180");
  for (int angle = 0; angle <= 180; angle++) {
    arm.write(angle);
    delay(15);                  // 15 ms per degree: about 2.7 s per sweep
  }
  Serial.println("Sweeping back to 0");
  for (int angle = 180; angle >= 0; angle--) {
    arm.write(angle);
    delay(15);
  }
}
`;

function sweep() {
  return project({
    name: 'Servo sweep',
    parts: [
      part('servo', 'servo_sg90', 0, -60, { label: 'SG90 servo' }),
      part('psu', 'psu_5v', -150, -60, { props: { amps: 2 }, label: '5 V 2 A adapter' }),
      part('rail', 'power_rail', -50, 10, { label: 'Servo power' }),
      part('uno', 'uno', 0, 110, { label: 'Arduino Uno' }),
    ],
    wires: [
      wire('psu.V+', 'rail.V1', 'red'),
      wire('psu.V-', 'rail.G1', 'black'),
      wire('servo.VCC', 'rail.V4', 'red'),
      wire('servo.GND', 'rail.G4', 'black'),
      wire('servo.SIG', 'uno.D9', 'orange'),
      wire('rail.G6', 'uno.GND3', 'black'),
    ],
    code: { uno: SWEEP },
  });
}

// ---------------------------------------------------------------------------------------------------------------
const KNOB = `/*
  Knob -> servo
  -------------
  Turn the knob and the servo follows: the potentiometer is a voltage
  divider, so its middle pin (the wiper) gives 0 V at one end of its travel
  and 5 V at the other. analogRead() turns that into 0..1023 and map()
  turns 0..1023 into 0..180 degrees.

  Wiring: knob ends to 5 V and GND, wiper to A0.
          Servo signal on pin 9; the servo runs from its own 5 V adapter,
          whose GND is joined to the Uno's GND.
*/
#include <Servo.h>

const int KNOB_PIN = A0;
Servo arm;
int lastAngle = -1;

void setup() {
  Serial.begin(9600);
  arm.attach(9, 500, 2400);              // SG90: 500-2400 us for 0-180 degrees
}

void loop() {
  int reading = analogRead(KNOB_PIN);    // 0..1023
  int angle = map(reading, 0, 1023, 0, 180);
  arm.write(angle);

  if (abs(angle - lastAngle) >= 2) {     // only report real changes
    Serial.print("knob ");
    Serial.print(reading);
    Serial.print(" -> ");
    Serial.print(angle);
    Serial.println(" deg");
    lastAngle = angle;
  }
  delay(20);                             // one servo frame
}
`;

function knob() {
  const bb = part('bb', 'breadboard_half', 110, 110, { label: 'Breadboard' });
  return project({
    name: 'Knob → servo',
    parts: [
      part('servo', 'servo_sg90', 0, -60, { label: 'SG90 servo' }),
      part('psu', 'psu_5v', -150, -60, { props: { amps: 2 }, label: '5 V 2 A adapter' }),
      part('rail', 'power_rail', -50, 10, { label: 'Servo power' }),
      part('uno', 'uno', -20, 110, { label: 'Arduino Uno' }),
      bb,
      plug(bb, 'knob', 'pot', { 1: 'f12', W: 'f14', 2: 'f16' }, { label: 'Knob' }),
    ],
    wires: [
      wire('psu.V+', 'rail.V1', 'red'),
      wire('psu.V-', 'rail.G1', 'black'),
      wire('servo.VCC', 'rail.V4', 'red'),
      wire('servo.GND', 'rail.G4', 'black'),
      wire('servo.SIG', 'uno.D9', 'orange'),
      wire('rail.G6', 'uno.GND3', 'black'),
      wire('uno.5V', 'bb.BP1', 'red'),
      wire('uno.GND2', 'bb.BN1', 'black'),
      wire('bb.j12', `bb.${railHole('BP', 12)}`, 'red'),
      wire('bb.j16', `bb.${railHole('BN', 16)}`, 'black'),
      wire('bb.h14', 'uno.A0', 'yellow'),
    ],
    code: { uno: KNOB },
    env: { knob: { pos: 0.5 } },
  });
}

export const BLINK_EXAMPLE = {
  id: 'blink',
  title: 'Blink',
  blurb: 'An LED and a resistor on pin 13: on for a second, off for a second. The first sketch everyone writes.',
  level: 'starter',
  tags: ['Uno', 'LED', 'resistor', 'digitalWrite', 'first steps'],
  project: blink(),
};

export const SWEEP_EXAMPLE = {
  id: 'servo-sweep',
  title: 'Servo sweep',
  blurb: 'An SG90 turns from 0° to 180° and back. The servo has its own 5 V supply and shares GND with the Uno: the right way from day one.',
  level: 'starter',
  tags: ['Uno', 'servo', 'SG90', 'Servo.h', 'common ground'],
  project: sweep(),
};

export const KNOB_EXAMPLE = {
  id: 'knob-servo',
  title: 'Knob → servo',
  blurb: 'Turn a potentiometer and the servo follows. analogRead() and map() turn a voltage into an angle.',
  level: 'starter',
  tags: ['Uno', 'servo', 'potentiometer', 'analogRead', 'map'],
  project: knob(),
};
