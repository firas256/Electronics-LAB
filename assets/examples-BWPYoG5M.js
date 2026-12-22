import{c as e}from"./index-40JsjYJS.js";import{a as t,i as n,n as r,o as i,r as a,t as o}from"./build-BOPvHuQH.js";var s=`/*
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
`;function c(){let e=o(`bb`,`breadboard_half`,70,70,{label:`Breadboard`});return a({name:`Blink`,parts:[o(`uno`,`uno`,-50,70,{label:`Arduino Uno`}),e,r(e,`r1`,`resistor`,{1:`c10`,2:`c14`},{props:{R:220},label:`220 Ω resistor`}),r(e,`led`,`led`,{A:`e14`,K:`e15`},{props:{color:`red`},label:`Red LED`})],wires:[t(`uno.D13`,`bb.a10`,`green`),t(`bb.a15`,`bb.${n(`TN`,15)}`,`black`),t(`uno.GND3`,`bb.TN1`,`black`)],code:{uno:s}})}var l=`/*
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
`;function u(){return a({name:`Servo sweep`,parts:[o(`servo`,`servo_sg90`,0,-60,{label:`SG90 servo`}),o(`psu`,`psu_5v`,-150,-60,{props:{amps:2},label:`5 V 2 A adapter`}),o(`rail`,`power_rail`,-50,10,{label:`Servo power`}),o(`uno`,`uno`,0,110,{label:`Arduino Uno`})],wires:[t(`psu.V+`,`rail.V1`,`red`),t(`psu.V-`,`rail.G1`,`black`),t(`servo.VCC`,`rail.V4`,`red`),t(`servo.GND`,`rail.G4`,`black`),t(`servo.SIG`,`uno.D9`,`orange`),t(`rail.G6`,`uno.GND3`,`black`)],code:{uno:l}})}var d=`/*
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
`;function f(){let e=o(`bb`,`breadboard_half`,110,110,{label:`Breadboard`});return a({name:`Knob → servo`,parts:[o(`servo`,`servo_sg90`,0,-60,{label:`SG90 servo`}),o(`psu`,`psu_5v`,-150,-60,{props:{amps:2},label:`5 V 2 A adapter`}),o(`rail`,`power_rail`,-50,10,{label:`Servo power`}),o(`uno`,`uno`,-20,110,{label:`Arduino Uno`}),e,r(e,`knob`,`pot`,{1:`f12`,W:`f14`,2:`f16`},{label:`Knob`})],wires:[t(`psu.V+`,`rail.V1`,`red`),t(`psu.V-`,`rail.G1`,`black`),t(`servo.VCC`,`rail.V4`,`red`),t(`servo.GND`,`rail.G4`,`black`),t(`servo.SIG`,`uno.D9`,`orange`),t(`rail.G6`,`uno.GND3`,`black`),t(`uno.5V`,`bb.BP1`,`red`),t(`uno.GND2`,`bb.BN1`,`black`),t(`bb.j12`,`bb.${n(`BP`,12)}`,`red`),t(`bb.j16`,`bb.${n(`BN`,16)}`,`black`),t(`bb.h14`,`uno.A0`,`yellow`)],code:{uno:d},env:{knob:{pos:.5}}})}var ee={id:`blink`,title:`Blink`,blurb:`An LED and a resistor on pin 13: on for a second, off for a second. The first sketch everyone writes.`,level:`starter`,tags:[`Uno`,`LED`,`resistor`,`digitalWrite`,`first steps`],project:c()},te={id:`servo-sweep`,title:`Servo sweep`,blurb:`An SG90 turns from 0° to 180° and back. The servo has its own 5 V supply and shares GND with the Uno: the right way from day one.`,level:`starter`,tags:[`Uno`,`servo`,`SG90`,`Servo.h`,`common ground`],project:u()},p={id:`knob-servo`,title:`Knob → servo`,blurb:`Turn a potentiometer and the servo follows. analogRead() and map() turn a voltage into an angle.`,level:`starter`,tags:[`Uno`,`servo`,`potentiometer`,`analogRead`,`map`],project:f()},m=`/*
  4-axis robotic arm: knobs, serial commands, OLED and a pick-and-place
  ---------------------------------------------------------------------
  Base, shoulder and elbow are MG996R servos, the gripper is an SG90.
  Press Run and watch: the arm picks up the red cube in front of it and
  puts it down on its left. Then it is yours.

  Knobs (A0-A3): base, shoulder, elbow, gripper. Turn any knob and the
  knobs take over; the arm glides to where they point.

  Serial Monitor (9600 baud, "Newline") - type a command, press Enter:
    B90 S60 E120 G40   move joints: (B)ase (S)houlder (E)lbow (G)rip, in
                       degrees; any of them, in any order
    DEMO               play the pick-and-place again
    HOME               park the arm upright with the gripper open
    KNOBS              let the knobs steer again
    ?                  list the commands
  Gripper: 30 = wide open, 120 = closed. The jaws touch the 25 mm cube at
  75, so 78 holds it firmly without stalling the little servo.

  OLED (128x32 on SDA/SCL): the four angles and what the arm is doing.
  The Servo library makes the pulses with a timer interrupt, so drawing
  the screen never makes the arm twitch.

  Smooth motion: every move is a "minimum-jerk" curve - it starts and
  ends with zero speed AND zero acceleration, so the arm never lurches
  and the cube does not swing out of the gripper. All joints of a move
  arrive together. Big servos draw amps whenever they jerk: moving
  smoothly also keeps the whole arm under the UBEC's 3 A.

  Power (what makes or breaks an arm build):
  - The servos do NOT run from the Uno's 5 V pin. One MG996R can pull
    2.5 A when it starts or strains; the Uno on USB gives about 0.5 A.
  - A 2S LiPo (7.4 V) feeds a UBEC that makes a steady 5 V for the servo
    rail, with a 1000 uF capacitor across the rail for current peaks.
  - The UBEC's GND, every servo's GND and the Uno's GND are joined (common
    ground): without it the servos cannot read their signal pulses.
  - The knobs (2 mA) and the OLED (about 20 mA) use the Uno's own 5 V.

  The Serial Plotter can draw the four angles (labelled output).
*/
#include <Servo.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

const int JOINTS = 4;
const int GRIP = 3;                          // the gripper's joint number
const char LETTER[JOINTS] = {'B', 'S', 'E', 'G'};
const char* const NAME[JOINTS] = {"base", "shoulder", "elbow", "grip"};
const byte SERVO_PIN[JOINTS] = {3, 5, 6, 9};
const byte KNOB_PIN[JOINTS] = {A0, A1, A2, A3};

// Safe travel of each joint in degrees: the shoulder never folds down onto
// the table and the gripper stops at "closed" instead of grinding.
const int MIN_DEG[JOINTS] = {0, 15, 30, 30};
const int MAX_DEG[JOINTS] = {180, 165, 170, 120};

// Pulse range of each servo (from its datasheet): MG996R 500-2500 us,
// SG90 500-2400 us. Telling attach() makes 0-180 here match the real horn
// angle (the library's default 544-2400 us is a few degrees off).
const int PULSE_MIN[JOINTS] = {500, 500, 500, 500};
const int PULSE_MAX[JOINTS] = {2500, 2500, 2500, 2400};

// Top speed of each joint (degrees per second) and how hard the knobs may
// accelerate it (degrees per second, per second).
const float SPEED[JOINTS] = {60, 60, 60, 150};
const float ACCEL[JOINTS] = {150, 150, 150, 600};

const int HOME[JOINTS] = {90, 90, 90, 40};

// The taught pick-and-place: each pose was found with serial commands.
const int STEPS = 9;
const int DEMO[STEPS][JOINTS] = {
  { 90, 45, 112, 30},                        // 1 over the cube, gripper open
  { 90, 27, 112, 30},                        // 2 down, jaws around the cube
  { 90, 27, 112, 78},                        // 3 squeeze
  { 90, 70, 112, 78},                        // 4 lift
  {150, 70, 112, 78},                        // 5 swing to the left
  {150, 27, 112, 78},                        // 6 lower it onto the table
  {150, 27, 112, 30},                        // 7 let go
  {150, 50, 112, 30},                        // 8 back up
  { 90, 90, 90, 40},                         // 9 home
};
const char* const STEP_NAME[STEPS] = {"over the cube", "down", "squeeze", "lift", "swing left",
                                      "lower", "let go", "back up", "home"};

Servo joint[JOINTS];
Adafruit_SSD1306 oled(128, 32, &Wire, -1);

enum Mode { KNOBS, DEMO_RUN, HOLD };         // who is steering (HOLD: serial commands, or nobody)
Mode mode = DEMO_RUN;

float now[JOINTS];                           // the angle each servo is told right now
float from[JOINTS], to[JOINTS];              // the current move
unsigned long moveStart = 0, moveMs = 0;
float vel[JOINTS];                           // joint speeds while the knobs steer
float knob[JOINTS];                          // smoothed knob readings, 0..1023
float knobAtStart[JOINTS];                   // where the knobs were when they lost control
int step = -1;                               // demo step being played
unsigned long pauseUntil = 0;

char line[32];                               // the serial command being typed
byte lineLen = 0;
unsigned long lastScreen = 0, lastReport = 0, lastLoop = 0;

// ---- moves: all joints start and arrive together ----
void moveTo(const int pose[]) {
  float longest = 0.15;                      // seconds
  for (int j = 0; j < JOINTS; j++) {
    from[j] = now[j];
    to[j] = constrain(pose[j], MIN_DEG[j], MAX_DEG[j]);
    // a minimum-jerk move peaks at 1.875 x its average speed
    longest = max(longest, 1.875f * fabsf(to[j] - from[j]) / SPEED[j]);
  }
  moveStart = millis();
  moveMs = longest * 1000;
}

bool moving() { return millis() - moveStart < moveMs; }

void updateMove() {
  float t = min(1.0f, (float)(millis() - moveStart) / moveMs);
  float s = t * t * t * (10 - 15 * t + 6 * t * t);       // minimum jerk: 0 -> 1
  for (int j = 0; j < JOINTS; j++) now[j] = from[j] + (to[j] - from[j]) * s;
}

// ---- knobs: chase each knob with limited speed and acceleration ----
float knobAngle(int j) {
  return MIN_DEG[j] + (MAX_DEG[j] - MIN_DEG[j]) * knob[j] / 1023.0;
}

void followKnobs(float dt) {
  for (int j = 0; j < JOINTS; j++) {
    float error = knobAngle(j) - now[j];
    float want = constrain(error * 4, -SPEED[j], SPEED[j]);  // slow down near the target
    vel[j] += constrain(want - vel[j], -ACCEL[j] * dt, ACCEL[j] * dt);
    now[j] += vel[j] * dt;
  }
}

void readKnobs() {
  for (int j = 0; j < JOINTS; j++) knob[j] += (analogRead(KNOB_PIN[j]) - knob[j]) * 0.25;  // moving average
}

void releaseKnobs() {                        // the knobs give up control until one is turned
  for (int j = 0; j < JOINTS; j++) knobAtStart[j] = knob[j];
}

bool knobTurned() {
  for (int j = 0; j < JOINTS; j++) if (abs(knob[j] - knobAtStart[j]) > 40) return true;
  return false;
}

void takeKnobs() {
  mode = KNOBS;
  for (int j = 0; j < JOINTS; j++) vel[j] = 0;
  Serial.println(F("Knobs in control."));
}

// ---- the demo ----
void startDemo() {
  mode = DEMO_RUN;
  step = -1;
  pauseUntil = 0;
  releaseKnobs();
  Serial.println(F("Pick-and-place demo"));
}

void updateDemo() {
  if (moving() || millis() < pauseUntil) return;
  if (step >= 0 && pauseUntil == 0) { pauseUntil = millis() + 250; return; }   // a short pause at every pose
  pauseUntil = 0;
  step++;
  if (step >= STEPS) {
    mode = HOLD;
    Serial.println(F("Done. Turn a knob or type a command (? for help)."));
    return;
  }
  Serial.print(F("Step "));
  Serial.print(step + 1);
  Serial.print(F(": "));
  Serial.println(STEP_NAME[step]);
  moveTo(DEMO[step]);
}

// ---- serial commands ----
int jointOf(char c) {
  for (int j = 0; j < JOINTS; j++) if (LETTER[j] == c) return j;
  return -1;
}

// "B90 S60 G40" -> pose; false unless every part is a joint letter and a number
bool parseMove(const char* s, int pose[]) {
  bool any = false;
  while (*s) {
    if (*s == ' ' || *s == ',') { s++; continue; }
    int j = jointOf(*s++);
    while (*s == ' ') s++;                   // "B 90" is fine too
    if (j < 0 || !isdigit(*s)) return false;
    pose[j] = atoi(s);
    any = true;
    while (isdigit(*s)) s++;
  }
  return any;
}

void help() {
  Serial.println(F("Commands: B90 S60 E120 G40 (any joints, degrees), DEMO, HOME, KNOBS, ?"));
}

void handleCommand(char* cmd) {
  for (char* p = cmd; *p; p++) *p = toupper(*p);
  if (cmd[0] == 0) return;
  if (strcmp(cmd, "?") == 0 || strcmp(cmd, "HELP") == 0) { help(); return; }
  if (strcmp(cmd, "DEMO") == 0) { startDemo(); return; }
  if (strcmp(cmd, "KNOBS") == 0) { takeKnobs(); return; }
  int pose[JOINTS];
  for (int j = 0; j < JOINTS; j++) pose[j] = round(now[j]);
  if (strcmp(cmd, "HOME") == 0) {
    for (int j = 0; j < JOINTS; j++) pose[j] = HOME[j];
  } else if (!parseMove(cmd, pose)) {
    Serial.print(F("Unknown command: "));
    Serial.println(cmd);
    help();
    return;
  }
  for (int j = 0; j < JOINTS; j++) {
    if (pose[j] >= MIN_DEG[j] && pose[j] <= MAX_DEG[j]) continue;
    Serial.print(F("The "));
    Serial.print(NAME[j]);
    Serial.print(F(" stays inside its safe range, "));
    Serial.print(MIN_DEG[j]);
    Serial.print(F(" to "));
    Serial.println(MAX_DEG[j]);
  }
  mode = HOLD;                               // a command stops the demo and the knobs
  releaseKnobs();
  moveTo(pose);
  Serial.println(F("Moving."));
}

void readSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\\n' || c == '\\r') {
      line[lineLen] = 0;
      handleCommand(line);
      lineLen = 0;
    } else if (lineLen < sizeof(line) - 1) {
      line[lineLen++] = c;
    }
  }
}

// ---- OLED: 4 lines of 21 characters ----
void print3(int v) {                         // a number in 3 columns, right-aligned
  if (v < 100) oled.print(' ');
  if (v < 10) oled.print(' ');
  oled.print(v);
}

void drawScreen() {
  oled.clearDisplay();
  oled.setCursor(0, 0);
  oled.print(F("4-AXIS ARM"));
  oled.setCursor(84, 0);
  oled.print(mode == KNOBS ? F(" KNOBS") : mode == DEMO_RUN ? F("  DEMO") : F(" READY"));
  for (int j = 0; j < JOINTS; j++) {
    oled.setCursor((j % 2) * 66, 8 + (j / 2) * 8);
    oled.print(LETTER[j]);
    oled.print(' ');
    print3(round(now[j]));
  }
  oled.setCursor(0, 24);
  if (mode == DEMO_RUN && step >= 0) {
    oled.print(step + 1);
    oled.print(F("/9 "));
    oled.print(STEP_NAME[step]);
  } else if (mode == HOLD) {
    oled.print(moving() ? F("moving...") : F("turn a knob or type ?"));
  }
  oled.display();
}

void report() {                              // for the Serial Plotter
  for (int j = 0; j < JOINTS; j++) {
    Serial.print(NAME[j]);
    Serial.print(':');
    Serial.print(round(now[j]));
    Serial.print(j < JOINTS - 1 ? ',' : '\\n');
  }
}

void setup() {
  Serial.begin(9600);
  for (int j = 0; j < JOINTS; j++) {
    now[j] = HOME[j];
    to[j] = HOME[j];
    joint[j].attach(SERVO_PIN[j], PULSE_MIN[j], PULSE_MAX[j]);
    joint[j].write(HOME[j]);                 // straight to HOME, no jump to 90 first
    delay(250);                              // wake the servos one at a time: smaller current peak
  }
  if (!oled.begin(SSD1306_SWITCHCAPVCC, 0x3C)) Serial.println(F("OLED not found at 0x3C."));
  oled.setTextSize(1);
  oled.setTextColor(SSD1306_WHITE);
  for (int j = 0; j < JOINTS; j++) knob[j] = analogRead(KNOB_PIN[j]);
  Serial.println(F("Arm ready. Watch the demo, then turn a knob or type ? for help."));
  startDemo();
  lastLoop = millis();
}

void loop() {
  unsigned long ms = millis();
  float dt = (ms - lastLoop) / 1000.0;
  lastLoop = ms;

  readSerial();
  readKnobs();
  if (mode != KNOBS && knobTurned()) takeKnobs();

  if (mode == KNOBS) followKnobs(dt);
  else {
    if (mode == DEMO_RUN) updateDemo();
    updateMove();
  }
  for (int j = 0; j < JOINTS; j++) joint[j].write(round(now[j]));

  if (ms - lastScreen >= 200) { lastScreen = ms; drawScreen(); }
  if (ms - lastReport >= 250) { lastReport = ms; report(); }
  delay(20);                                 // one servo frame
}
`,h=o(`bb`,`breadboard_half`,10,165,{label:`Breadboard`}),g=[`Base`,`Shoulder`,`Elbow`,`Gripper`],_=[2,9,16,23],v=[`yellow`,`green`,`blue`,`white`],y={id:`arm-4dof-knobs`,title:`4-axis robotic arm: knobs, serial, OLED`,blurb:`An Uno arm that picks up a cube by itself, then follows four knobs or serial commands ("B90 S60 G40") with smooth, minimum-jerk moves. An OLED shows the angles. Powered properly: LiPo, UBEC, bulk capacitor, common ground.`,level:`intermediate`,tags:[`arm`,`servo`,`mg996r`,`potentiometer`,`OLED`,`serial commands`,`pick and place`,`ubec`,`lipo`,`uno`],project:a({name:`4-axis robotic arm`,parts:[o(`arm`,`arm_4dof`,0,-200,{label:`Robotic arm`}),o(`bat`,`lipo_2s`,-330,-60,{rot:180,label:`LiPo 2S 2200 mAh`}),o(`sw`,`power_switch`,-230,-30,{label:`Power switch`}),o(`ubec`,`ubec`,-150,-60,{label:`UBEC 5 V 3 A`,props:{vout:5}}),o(`rail`,`power_rail`,-40,-60,{label:`Servo power rail`}),o(`cap`,`capacitor`,10,-60,{label:`1000 µF capacitor`,props:{C:.001,V:16}}),o(`uno`,`uno`,-120,160,{label:`Arduino Uno`}),o(`oled`,`oled_ssd1306`,-120,95,{props:{height:32},label:`OLED 128×32`}),h,..._.map((e,t)=>r(h,`knob`+(t+1),`pot`,{1:`f`+e,W:`f`+(e+2),2:`f`+(e+4)},{label:`${g[t]} knob`}))],wires:[t(`bat.+`,`sw.A`,`red`),t(`sw.B`,`ubec.IN+`,`red`),t(`bat.-`,`ubec.IN-`,`black`),t(`ubec.OUT+`,`rail.V1`,`red`),t(`ubec.OUT-`,`rail.G1`,`black`),t(`cap.+`,`rail.V8`,`red`),t(`cap.-`,`rail.G8`,`black`),...[`BASE`,`SHOULDER`,`ELBOW`,`GRIP`].flatMap((e,n)=>[t(`arm.${e}_VCC`,`rail.V${n+3}`,`red`),t(`arm.${e}_GND`,`rail.G${n+3}`,`black`),t(`arm.${e}_SIG`,`uno.D${[3,5,6,9][n]}`,`orange`)]),t(`rail.G7`,`uno.GND3`,`black`),t(`uno.5V`,`bb.BP1`,`red`),t(`uno.GND2`,`bb.BN1`,`black`),..._.flatMap((e,r)=>[t(`bb.j${e}`,`bb.${n(`BP`,e)}`,`red`),t(`bb.j${e+4}`,`bb.${n(`BN`,e+4)}`,`black`),t(`bb.h${e+2}`,`uno.A${r}`,v[r])]),t(`uno.5V`,`oled.VCC`,`red`),t(`uno.GND1`,`oled.GND`,`black`),t(`uno.SDA`,`oled.SDA`,`blue`),t(`uno.SCL`,`oled.SCL`,`yellow`)],code:{uno:m},env:{knob1:{pos:.5},knob2:{pos:.5},knob3:{pos:.43},knob4:{pos:.1}},world:i(`bench`,{objects:[{id:`cube`,kind:`cube`,size:[25,25,25],mass:20,pos:[0,12.5,-410],color:`#e8553e`}]})})},b=`/*
  6-axis robotic arm: serial commands, OLED and a taught pick-and-place
  ---------------------------------------------------------------------
  Six servos (base, shoulder, elbow, wrist, roll, gripper) hang on a
  PCA9685 servo driver. The ESP32 only sends it I2C messages; the driver
  makes all six pulses by itself, so the arm never twitches while the
  ESP32 is busy updating the screen.

  Press Run and watch: the arm goes HOME, then plays the taught
  pick-and-place once - it picks up the blue cube in front of it and puts
  it down on its right. The OLED shows the six angles and the step.

  Serial Monitor (115200 baud, "Newline") - type a command, press Enter:
    B90 S60 E100 W90 R90 G40   move joints: (B)ase (S)houlder (E)lbow
                               (W)rist (R)oll (G)rip, in degrees; any of
                               them, in any order ("B 90" works too)
    HOME      straight up, gripper open
    REC       remember the current pose as the next step
    LIST      print the remembered steps (paste them into TAUGHT below!)
    PLAY      play the remembered steps (or the taught demo if none)
    CLEAR     forget the remembered steps
    DEMO      play the taught pick-and-place again
    ?         list the commands
  Gripper: 30 = wide open, 110 = squeezed shut.

  Smooth motion: every move is a "minimum-jerk" curve - zero speed and
  zero acceleration at both ends, so the heavy arm never lurches and the
  cube does not swing. All six joints of a move arrive together, and the
  move takes as long as the joint with the furthest to go needs.

  Power:
  - The servos run from a 5 V 10 A supply on the driver's screw terminal
    (V+ / GND). The DS3218 shoulder alone can draw 3 A when it strains.
  - The ESP32 runs from USB. The driver's logic (VCC) uses its 3.3 V.
  - GND of the supply, the driver and the ESP32 are all joined.

  On a real board: PCA9685 boards run their clock a few % off 25 MHz.
  Measure a pulse once and correct it with driver.setOscillatorFrequency()
  if the angles are off.
*/
#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_PWMServoDriver driver(0x40);
Adafruit_SSD1306 oled(128, 64, &Wire, -1);

const int N = 6;                       // joints, on driver channels 0..5
const int GRIP = 5;                    // the gripper's joint number
const char LETTER[N] = {'B', 'S', 'E', 'W', 'R', 'G'};
const char* const NAME[N] = {"base", "shoulder", "elbow", "wrist", "roll", "grip"};

// Pulse widths for 0 and 180 degrees, from each servo's datasheet:
// MG996R and DS3218 500-2500 us, MG90S (roll) 500-2400 us.
const int US_MIN[N] = {500, 500, 500, 500, 500, 500};
const int US_MAX[N] = {2500, 2500, 2500, 2500, 2400, 2500};

// Safe range of each joint (keeps the arm off its end stops and the table).
const int LO[N] = {0, 20, 0, 0, 0, 30};
const int HI[N] = {180, 160, 180, 180, 180, 110};
// Top speed of each joint in degrees per second (the gripper is quicker).
const float SPEED[N] = {60, 60, 60, 60, 90, 150};

const int HOME[N] = {90, 90, 90, 90, 90, 40};

// The taught pick-and-place. Each step was found by moving the arm with
// serial commands and typing REC; LIST printed these lines.
// Grip 76: the jaws touch the 25 mm cube at 75, so 76 squeezes it firmly
// without stalling the gripper servo (100 would hold it too, but the
// servo would push at full strength, draw 2.5 A and get hot).
const int TAUGHT_STEPS = 9;
const int TAUGHT[TAUGHT_STEPS][N] = {
  { 90, 85, 83, 56, 90, 40},           // 1 over the cube, gripper open
  { 90, 69, 64, 93, 90, 40},           // 2 down, jaws around the cube
  { 90, 69, 64, 93, 90, 76},           // 3 squeeze
  { 90, 85, 83, 56, 90, 76},           // 4 lift
  { 30, 85, 83, 56, 90, 76},           // 5 swing to the right
  { 30, 69, 64, 93, 90, 76},           // 6 lower it onto the table
  { 30, 69, 64, 93, 90, 40},           // 7 let go
  { 30, 85, 83, 56, 90, 40},           // 8 back up
  { 90, 90, 90, 90, 90, 40},           // 9 home
};
const char* const STEP_NAME[TAUGHT_STEPS] = {"over the cube", "down", "squeeze", "lift", "swing right",
                                             "lower", "let go", "back up", "home"};

const int MAX_REC = 20;
int rec[MAX_REC][N];                   // steps remembered with REC
int recCount = 0;

// ---- motion: every move is coordinated, all joints arrive together ----
float from[N], to[N], now[N];
unsigned long moveStart = 0, moveMs = 0;

// playback: the taught steps or the ones remembered with REC
bool playing = false, playingTaught = true;
int playCount = 0, playIndex = -1;
unsigned long holdUntil = 0;

char line[48];                         // the serial command being typed
int lineLen = 0;
unsigned long lastScreen = 0;

void writeJoint(int j, float deg) {
  float us = US_MIN[j] + (US_MAX[j] - US_MIN[j]) * deg / 180.0;
  driver.writeMicroseconds(j, round(us));
}

void moveTo(const int pose[N]) {
  float longest = 0.15;                // seconds
  for (int j = 0; j < N; j++) {
    from[j] = now[j];
    to[j] = constrain(pose[j], LO[j], HI[j]);
    // a minimum-jerk move peaks at 1.875 x its average speed
    longest = max(longest, 1.875f * fabsf(to[j] - from[j]) / SPEED[j]);
  }
  moveStart = millis();
  moveMs = longest * 1000;
}

bool moving() { return millis() - moveStart < moveMs; }

void updateMotion() {
  float t = min(1.0f, (float)(millis() - moveStart) / moveMs);
  float s = t * t * t * (10 - 15 * t + 6 * t * t);      // minimum jerk: 0 -> 1
  for (int j = 0; j < N; j++) {
    now[j] = from[j] + (to[j] - from[j]) * s;
    writeJoint(j, now[j]);
  }
}

void play(bool taught) {
  playing = true;
  playingTaught = taught;
  playCount = taught ? TAUGHT_STEPS : recCount;
  playIndex = -1;
  holdUntil = 0;
}

void updatePlayback() {
  if (!playing || moving()) return;
  if (playIndex >= 0 && holdUntil == 0) { holdUntil = millis() + 300; return; }   // short pause at every step
  if (millis() < holdUntil) return;
  holdUntil = 0;
  playIndex++;
  if (playIndex >= playCount) {
    playing = false;
    Serial.println("Done.");
    return;
  }
  Serial.print("Step ");
  Serial.print(playIndex + 1);
  Serial.print('/');
  Serial.print(playCount);
  if (playingTaught) {
    Serial.print(": ");
    Serial.print(STEP_NAME[playIndex]);
  }
  Serial.println();
  moveTo(playingTaught ? TAUGHT[playIndex] : rec[playIndex]);
}

void printPose(const int pose[N]) {
  Serial.print("  {");
  for (int j = 0; j < N; j++) {
    Serial.print(pose[j]);
    if (j < N - 1) Serial.print(", ");
  }
  Serial.println("},");
}

int jointOf(char c) {
  for (int j = 0; j < N; j++) if (LETTER[j] == c) return j;
  return -1;
}

// "B90 S60 G40" -> pose; false unless every part is a joint letter and a number
bool parseMove(const char* s, int pose[N]) {
  bool any = false;
  while (*s) {
    if (*s == ' ' || *s == ',') { s++; continue; }
    int j = jointOf(*s++);
    while (*s == ' ') s++;
    if (j < 0 || !isdigit(*s)) return false;
    pose[j] = atoi(s);
    any = true;
    while (isdigit(*s)) s++;
  }
  return any;
}

void help() {
  Serial.println("Commands: B90 S60 E100 W90 R90 G40 (any joints, degrees), HOME, REC, LIST, PLAY, CLEAR, DEMO, ?");
}

void handleCommand(char* cmd) {
  for (char* p = cmd; *p; p++) *p = toupper(*p);
  if (cmd[0] == 0) return;
  if (strcmp(cmd, "?") == 0 || strcmp(cmd, "HELP") == 0) { help(); return; }
  if (strcmp(cmd, "DEMO") == 0) { play(true); return; }
  if (strcmp(cmd, "PLAY") == 0) { play(recCount == 0); return; }     // the taught demo if nothing was remembered
  if (strcmp(cmd, "CLEAR") == 0) { recCount = 0; Serial.println("Steps cleared."); return; }
  if (strcmp(cmd, "REC") == 0) {
    if (recCount >= MAX_REC) { Serial.println("Memory full: type CLEAR first."); return; }
    for (int j = 0; j < N; j++) rec[recCount][j] = round(to[j]);
    recCount++;
    Serial.print("Step ");
    Serial.print(recCount);
    Serial.println(" remembered.");
    return;
  }
  if (strcmp(cmd, "LIST") == 0) {
    for (int i = 0; i < recCount; i++) printPose(rec[i]);
    if (recCount == 0) Serial.println("No steps yet: move the arm, then type REC.");
    return;
  }

  int pose[N];
  for (int j = 0; j < N; j++) pose[j] = round(to[j]);
  if (strcmp(cmd, "HOME") == 0) {
    for (int j = 0; j < N; j++) pose[j] = HOME[j];
    Serial.println("Going home.");
  } else if (!parseMove(cmd, pose)) {
    Serial.print("Unknown command: ");
    Serial.println(cmd);
    help();
    return;
  }
  for (int j = 0; j < N; j++) {
    if (pose[j] >= LO[j] && pose[j] <= HI[j]) continue;
    Serial.printf("The %s stays inside its safe range, %d to %d\\n", NAME[j], LO[j], HI[j]);
  }
  playing = false;                     // a manual move stops any playback
  moveTo(pose);
}

void readSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\\n' || c == '\\r') {
      line[lineLen] = 0;
      handleCommand(line);
      lineLen = 0;
    } else if (lineLen < (int)sizeof(line) - 1) {
      line[lineLen++] = c;
    }
  }
}

void drawScreen() {
  oled.clearDisplay();
  oled.setCursor(0, 0);
  oled.print("6-AXIS ARM");
  for (int j = 0; j < N; j++) {
    oled.setCursor((j % 2) * 64, 14 + (j / 2) * 12);
    oled.printf("%c %3d", LETTER[j], (int)round(now[j]));
  }
  oled.setCursor(0, 54);
  if (playing && playIndex >= 0) {
    oled.printf("%d/%d ", playIndex + 1, playCount);
    oled.print(playingTaught ? STEP_NAME[playIndex] : "playing");
  } else {
    oled.print(moving() ? "moving..." : "ready - type ?");
  }
  oled.display();
}

void setup() {
  Serial.begin(115200);
  Wire.begin();                        // ESP32: SDA = GPIO 21, SCL = GPIO 22

  driver.begin();
  driver.setPWMFreq(50);               // servos want a pulse every 20 ms
  for (int j = 0; j < N; j++) { now[j] = HOME[j]; to[j] = HOME[j]; writeJoint(j, now[j]); }

  if (!oled.begin(SSD1306_SWITCHCAPVCC, 0x3C)) Serial.println("OLED not found at 0x3C.");
  oled.setTextSize(1);
  oled.setTextColor(SSD1306_WHITE);
  drawScreen();                        // its memory is random at power-up

  Serial.println("6-axis arm ready. Type ? for the commands.");
  delay(1000);
  Serial.println("Pick-and-place demo");
  play(true);                          // show the taught pick-and-place once
}

void loop() {
  readSerial();
  updatePlayback();
  updateMotion();
  if (millis() - lastScreen >= 200) { lastScreen = millis(); drawScreen(); }
  delay(20);
}
`,x={id:`arm-6dof-pca9685`,title:`6-axis arm: commands, OLED, pick-and-place`,blurb:`An ESP32 drives six servos through a PCA9685 on a 5 V 10 A supply. It starts by moving the cube with smooth, minimum-jerk moves; then type "B90 S60 G40" to move it, REC and PLAY to teach it. The OLED shows every angle.`,level:`advanced`,tags:[`ESP32`,`arm`,`PCA9685`,`OLED`,`I2C`,`serial commands`,`pick and place`],project:a({name:`6-axis robotic arm`,parts:[o(`arm`,`arm_6dof`,0,-190,{label:`6-axis arm`}),o(`psu`,`psu_5v`,-250,-30,{props:{amps:10},label:`5 V 10 A supply`}),o(`pca`,`pca9685`,20,30,{label:`PCA9685 servo driver`}),o(`esp`,`esp32`,-110,100,{label:`ESP32`}),o(`oled`,`oled_ssd1306`,-40,120,{label:`OLED 128×64`})],wires:[t(`psu.V+`,`pca.TV+`,`red`),t(`psu.V-`,`pca.TGND`,`black`),t(`esp.3V3`,`pca.VCC`,`red`),t(`esp.GND2`,`pca.GND`,`black`),t(`esp.GPIO21`,`pca.SDA`,`blue`),t(`esp.GPIO22`,`pca.SCL`,`yellow`),t(`pca.VCC`,`oled.VCC`,`red`),t(`pca.GND`,`oled.GND`,`black`),t(`pca.SDA`,`oled.SDA`,`blue`),t(`pca.SCL`,`oled.SCL`,`yellow`),...[`BASE`,`SHOULDER`,`ELBOW`,`WRIST`,`ROLL`,`GRIP`].flatMap((e,n)=>[t(`arm.${e}_SIG`,`pca.PWM${n}`,`orange`),t(`arm.${e}_VCC`,`pca.V+${n}`,`red`),t(`arm.${e}_GND`,`pca.GND${n}`,`black`)])],code:{esp:b},world:i(`bench`,{objects:[{id:`cube`,kind:`cube`,size:[25,25,25],mass:30,pos:[0,12.5,-390],color:`#3a8ee6`}]})})};function S(e,t,n,r,i,a={}){let s=(e.pose.rot||0)*Math.PI/180,c=Math.cos(s),l=Math.sin(s);return o(t,n,e.pose.x+r*c+i*l,e.pose.z-r*l+i*c,{...a,rot:((a.rot||0)+(e.pose.rot||0))%360})}var C=`/*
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
`;function w(){let e=o(`car`,`car_2wd`,0,200,{props:{lineSensors:!1},label:`Robot car`});return a({name:`Obstacle-avoiding car`,parts:[e,S(e,`uno`,`uno`,-33,-4,{props:{usb:!1},label:`Arduino Uno`}),S(e,`drv`,`l298n`,44,-8,{props:{enaJumper:!1,enbJumper:!1},label:`L298N motor driver`}),S(e,`bat`,`pack_18650_2s`,0,45,{label:`2S 18650 pack`}),S(e,`sw`,`power_switch`,58,26,{label:`Power switch`})],wires:[t(`bat.+`,`sw.A`,`red`),t(`sw.B`,`drv.12V`,`red`),t(`sw.B`,`uno.VIN`,`red`),t(`bat.-`,`drv.GND`,`black`),t(`drv.GND`,`uno.GND1`,`black`),t(`drv.OUT1`,`car.ML+`,`red`),t(`drv.OUT2`,`car.ML-`,`black`),t(`drv.OUT3`,`car.MR+`,`red`),t(`drv.OUT4`,`car.MR-`,`black`),t(`uno.D5`,`drv.ENA`,`white`),t(`uno.D7`,`drv.IN1`,`green`),t(`uno.D8`,`drv.IN2`,`blue`),t(`uno.D6`,`drv.ENB`,`white`),t(`uno.D9`,`drv.IN3`,`green`),t(`uno.D4`,`drv.IN4`,`blue`),t(`uno.5V`,`car.US_VCC`,`red`),t(`uno.GND2`,`car.US_GND`,`black`),t(`uno.D12`,`car.US_TRIG`,`yellow`),t(`uno.D11`,`car.US_ECHO`,`purple`)],code:{uno:C},world:i(`arena`,{obstacles:[{x:0,z:-400,w:700,d:40,h:120},{x:650,z:-150,w:40,d:600,h:120}]})})}var T=`/*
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
`;function E(e,t,n,r,i=40){let a=[],o=(e,t,n,o)=>{let s=Math.ceil(Math.abs(o-n)*r/i);for(let i=0;i<s;i++){let c=n+(o-n)*i/s;a.push([+(e+r*Math.cos(c)).toFixed(1),+(t+r*Math.sin(c)).toFixed(1)])}},s=(e,t,n,r)=>{let o=Math.ceil(Math.hypot(n-e,r-t)/i);for(let i=0;i<o;i++)a.push([+(e+(n-e)*i/o).toFixed(1),+(t+(r-t)*i/o).toFixed(1)])};return s(e+r,t+n,e+r,t-n),o(e,t-n,0,-Math.PI),s(e-r,t-n,e-r,t+n),o(e,t+n,Math.PI,0),a}function D(){let e=o(`car`,`car_2wd`,300,150,{props:{sonar:!1},label:`Robot car`});return a({name:`Line follower`,parts:[e,S(e,`esp`,`esp32`,-30,2,{rot:90,props:{usb:!1},label:`ESP32`}),S(e,`drv`,`tb6612fng`,20,5,{label:`TB6612FNG`}),S(e,`buck`,`lm2596`,45,-50,{props:{vout:5},label:`LM2596 → 5 V`}),S(e,`bat`,`pack_18650_2s`,-30,-42,{label:`2S 18650 pack`}),S(e,`sw`,`power_switch`,45,-25,{label:`Power switch`})],wires:[t(`bat.+`,`sw.A`,`red`),t(`sw.B`,`drv.VM`,`red`),t(`sw.B`,`buck.IN+`,`red`),t(`bat.-`,`buck.IN-`,`black`),t(`bat.-`,`drv.GND1`,`black`),t(`buck.OUT+`,`esp.VIN`,`red`),t(`buck.OUT-`,`esp.GND1`,`black`),t(`esp.3V3`,`drv.VCC`,`red`),t(`esp.GND2`,`drv.GND2`,`black`),t(`esp.GPIO25`,`drv.PWMA`,`white`),t(`esp.GPIO26`,`drv.AIN1`,`green`),t(`esp.GPIO27`,`drv.AIN2`,`blue`),t(`esp.GPIO14`,`drv.PWMB`,`white`),t(`esp.GPIO33`,`drv.BIN1`,`green`),t(`esp.GPIO32`,`drv.BIN2`,`blue`),t(`esp.GPIO13`,`drv.STBY`,`orange`),t(`drv.AO1`,`car.ML+`,`red`),t(`drv.AO2`,`car.ML-`,`black`),t(`drv.BO1`,`car.MR+`,`red`),t(`drv.BO2`,`car.MR-`,`black`),t(`esp.3V3`,`car.LS_VCC`,`red`),t(`esp.GND2`,`car.LS_GND`,`black`),t(`esp.GPIO34`,`car.LS_L`,`yellow`),t(`esp.GPIO35`,`car.LS_C`,`purple`),t(`esp.GPIO4`,`car.LS_R`,`grey`)],code:{esp:T},world:i(`arena`,{track:{points:E(0,0,350,300),width:19,closed:!0}})})}var O={id:`obstacle-car`,title:`Obstacle-avoiding car`,blurb:`An Uno, an L298N and the car's ultrasonic sensor: weave gently so the sensor sweeps the way ahead, and back up and turn when a wall is 25 cm away.`,level:`intermediate`,tags:[`Uno`,`car`,`L298N`,`HC-SR04`,`ultrasonic`,`18650`],project:w()},k={id:`line-follower`,title:`Line follower`,blurb:`An ESP32 and a TB6612FNG steer the car around a black loop using its three infrared line sensors.`,level:`intermediate`,tags:[`ESP32`,`car`,`TB6612FNG`,`line sensor`,`LM2596`,`18650`],project:D()},A={id:`balance-bot`,title:`Self-balancing robot`,blurb:`An ESP32 reads the MPU6050, fuses gyro and accelerometer with a complementary filter, counts the wheel encoders and drives two N20 motors to keep the two-wheeler upright and on its spot, even after a push.`,level:`advanced`,tags:[`ESP32`,`MPU6050`,`DRV8833`,`N20`,`encoder`,`PID`,`balance`,`I2C registers`,`18650`],project:a({name:`Self-balancing robot`,parts:[o(`bot`,`balance_bot`,0,0,{props:{motor:`motor_n20_enc`},label:`Balance bot`}),o(`bat`,`pack_18650_2s`,0,-14.5,{label:`2S 18650 pack`}),o(`esp`,`esp32`,-17,21.5,{rot:90,props:{usb:!1},label:`ESP32`}),o(`drv`,`drv8833`,18.5,18,{label:`DRV8833 motor driver`}),o(`sw`,`power_switch`,36.5,21,{rot:90,label:`Power switch`})],wires:[t(`bat.+`,`sw.A`,`red`),t(`sw.B`,`drv.VCC`,`red`),t(`sw.B`,`esp.VIN`,`red`),t(`bat.-`,`drv.GND`,`black`),t(`drv.GND`,`esp.GND1`,`black`),t(`esp.GPIO25`,`drv.IN1`,`green`),t(`esp.GPIO26`,`drv.IN2`,`blue`),t(`esp.GPIO27`,`drv.IN3`,`green`),t(`esp.GPIO14`,`drv.IN4`,`blue`),t(`drv.OUT1`,`bot.ML+`,`red`),t(`drv.OUT2`,`bot.ML-`,`black`),t(`drv.OUT3`,`bot.MR+`,`red`),t(`drv.OUT4`,`bot.MR-`,`black`),t(`esp.3V3`,`bot.IMU_VCC`,`red`),t(`esp.GND2`,`bot.IMU_GND`,`black`),t(`esp.GPIO21`,`bot.IMU_SDA`,`blue`),t(`esp.GPIO22`,`bot.IMU_SCL`,`yellow`),t(`esp.3V3`,`bot.ENC_VCC`,`red`),t(`esp.GND2`,`bot.ENC_GND`,`black`),t(`esp.GPIO32`,`bot.EL_A`,`yellow`),t(`esp.GPIO33`,`bot.EL_B`,`green`),t(`esp.GPIO18`,`bot.ER_A`,`yellow`),t(`esp.GPIO19`,`bot.ER_B`,`green`)],code:{esp:`/*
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
`},world:i(`arena`)})},j=`/*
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
`;function M(){return a({name:`Tilt meter`,parts:[o(`cell`,`cell_18650`,-250,60,{rot:180,label:`18650 cell`}),o(`chg`,`tp4056`,-170,60,{props:{usb:!1},label:`TP4056 charger`}),o(`sw`,`power_switch`,-125,60,{label:`Power switch`}),o(`boost`,`mt3608`,-75,60,{props:{vout:5},label:`MT3608 → 5 V`}),o(`c3`,`esp32c3`,0,60,{props:{usb:!1},label:`ESP32-C3 SuperMini`}),o(`imu`,`mpu6050`,90,20,{label:`MPU6050`}),o(`oled`,`oled_ssd1306`,90,100,{label:`OLED 128×64`})],wires:[t(`cell.+`,`chg.B+`,`red`),t(`cell.-`,`chg.B-`,`black`),t(`chg.OUT+`,`sw.A`,`red`),t(`sw.B`,`boost.VIN+`,`red`),t(`chg.OUT-`,`boost.VIN-`,`black`),t(`boost.VOUT+`,`c3.5V`,`red`),t(`boost.VOUT-`,`c3.GND`,`black`),t(`c3.3V3`,`imu.VCC`,`red`),t(`c3.GND`,`imu.GND`,`black`),t(`c3.GPIO6`,`imu.SDA`,`blue`),t(`c3.GPIO7`,`imu.SCL`,`yellow`),t(`imu.VCC`,`oled.VCC`,`red`),t(`imu.GND`,`oled.GND`,`black`),t(`imu.SDA`,`oled.SDA`,`blue`),t(`imu.SCL`,`oled.SCL`,`yellow`)],code:{c3:j},env:{imu:{ax:-.172,ay:.086,az:.981}}})}var N=`/*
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
`;function P(){return a({name:`Weather station`,parts:[o(`oled`,`oled_ssd1306`,-60,10,{label:`OLED 128×64`}),o(`esp`,`esp32`,-60,80,{label:`ESP32`}),o(`bmp`,`bmp280`,30,20,{label:`BMP280`}),o(`dht`,`dht22`,30,70,{label:`DHT22`})],wires:[t(`esp.3V3`,`bmp.VCC`,`red`),t(`esp.GND2`,`bmp.GND`,`black`),t(`esp.GPIO21`,`bmp.SDA`,`blue`),t(`esp.GPIO22`,`bmp.SCL`,`yellow`),t(`esp.3V3`,`dht.VCC`,`red`),t(`esp.GND2`,`dht.GND`,`black`),t(`esp.GPIO4`,`dht.DATA`,`green`),t(`esp.3V3`,`oled.VCC`,`red`),t(`esp.GND1`,`oled.GND`,`black`),t(`esp.GPIO21`,`oled.SDA`,`blue`),t(`esp.GPIO22`,`oled.SCL`,`yellow`)],code:{esp:N},env:{bmp:{tempC:21.5,pressurePa:101320},dht:{tempC:22.4,humidity:45}}})}var F=`/*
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
`;function I(){let e=o(`bb`,`breadboard_half`,110,150,{label:`Breadboard`});return a({name:`Kitchen scale`,parts:[o(`cell`,`load_cell`,40,-80,{props:{capacityKg:5},label:`Load cell 5 kg`}),o(`hx`,`hx711`,-60,-40,{rot:180,label:`HX711`}),o(`uno`,`uno`,-40,150,{label:`Arduino Uno`}),o(`disp`,`tm1637`,100,40,{rot:180,label:`TM1637 display`}),e,r(e,`tare`,`pushbutton`,{A:`e14`,B:`e16`},{props:{cap:`black`},label:`TARE button`})],wires:[t(`cell.RED`,`hx.E+`,`red`),t(`cell.BLK`,`hx.E-`,`black`),t(`cell.WHT`,`hx.A-`,`white`),t(`cell.GRN`,`hx.A+`,`green`),t(`uno.5V`,`hx.VCC`,`red`),t(`uno.GND1`,`hx.GND`,`black`),t(`uno.D3`,`hx.DT`,`yellow`),t(`uno.D2`,`hx.SCK`,`orange`),t(`uno.5V`,`disp.VCC`,`red`),t(`uno.GND2`,`disp.GND`,`black`),t(`uno.D5`,`disp.CLK`,`purple`),t(`uno.D4`,`disp.DIO`,`blue`),t(`uno.D7`,`bb.a14`,`green`),t(`bb.a16`,`bb.${n(`TN`,16)}`,`black`),t(`uno.GND3`,`bb.TN1`,`black`)],code:{uno:F},env:{cell:{loadKg:0}}})}var ne={id:`tilt-meter`,title:`Tilt meter (battery powered)`,blurb:`An ESP32-C3 SuperMini shows pitch and roll from an MPU6050 on an OLED. It runs from an 18650 cell through a TP4056 charger, a power switch and an MT3608 boost converter.`,level:`intermediate`,tags:[`ESP32-C3`,`MPU6050`,`OLED`,`I2C`,`TP4056`,`MT3608`,`18650`],project:M()},L={id:`weather-station`,title:`Weather station`,blurb:`Temperature, humidity and air pressure (with a 3-hour trend) from a DHT22 and a BMP280, on an OLED that shares their 3.3 V I2C bus.`,level:`intermediate`,tags:[`ESP32`,`BMP280`,`DHT22`,`OLED`,`I2C`],project:P()},R={id:`kitchen-scale`,title:`Kitchen scale`,blurb:`A 5 kg load cell and an HX711 weigh things to the gram; a TM1637 display shows the result and a button tares it.`,level:`intermediate`,tags:[`Uno`,`HX711`,`load cell`,`TM1637`,`calibration`],project:I()},z=`/*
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
`;function B(){return a({name:`Stepper 28BYJ-48`,parts:[o(`motor`,`stepper_28byj48`,40,-60,{label:`28BYJ-48 stepper`}),o(`drv`,`uln2003`,40,40,{label:`ULN2003 driver`}),o(`psu`,`psu_5v`,-140,-30,{props:{amps:2},label:`5 V 2 A adapter`}),o(`uno`,`uno`,-60,120,{label:`Arduino Uno`})],wires:[t(`motor.A`,`drv.OUTA`,`blue`),t(`motor.B`,`drv.OUTB`,`purple`),t(`motor.C`,`drv.OUTC`,`yellow`),t(`motor.D`,`drv.OUTD`,`orange`),t(`motor.COM`,`drv.OUTCOM`,`red`),t(`psu.V+`,`drv.VCC`,`red`),t(`psu.V-`,`drv.GND`,`black`),t(`drv.GND`,`uno.GND3`,`black`),t(`uno.D8`,`drv.IN1`,`blue`),t(`uno.D9`,`drv.IN2`,`purple`),t(`uno.D10`,`drv.IN3`,`yellow`),t(`uno.D11`,`drv.IN4`,`orange`)],code:{uno:z}})}var V=`/*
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
`;function H(){return a({name:`Linear stage homing`,parts:[o(`stage`,`linear_stage`,0,-110,{label:`Linear stage`}),o(`drv`,`a4988`,-110,40,{label:`A4988 driver`}),o(`cap`,`capacitor`,-70,40,{props:{C:1e-4,V:35},label:`100 µF 35 V`}),o(`psu`,`bench_psu`,-280,60,{props:{volts:12,amps:2},label:`12 V supply`}),o(`uno`,`uno`,20,120,{label:`Arduino Uno`})],wires:[t(`drv.1A`,`stage.A+`,`red`),t(`drv.1B`,`stage.A-`,`blue`),t(`drv.2A`,`stage.B+`,`green`),t(`drv.2B`,`stage.B-`,`black`),t(`psu.+`,`drv.VMOT`,`red`),t(`psu.-`,`drv.GND1`,`black`),t(`cap.+`,`drv.VMOT`,`red`),t(`cap.-`,`drv.GND1`,`black`),t(`uno.5V`,`drv.VDD`,`red`),t(`uno.GND1`,`drv.GND2`,`black`),t(`drv.GND1`,`drv.GND2`,`black`),t(`drv.RST`,`drv.SLP`,`white`),t(`uno.D3`,`drv.STEP`,`yellow`),t(`uno.D4`,`drv.DIR`,`orange`),t(`stage.MIN_COM`,`uno.GND2`,`black`),t(`stage.MIN_NO`,`uno.D9`,`purple`),t(`stage.MAX_COM`,`uno.GND3`,`black`),t(`stage.MAX_NO`,`uno.D10`,`grey`)],code:{uno:V}})}var U={id:`stepper-28byj48`,title:`Stepper motor (28BYJ-48)`,blurb:`A geared 28BYJ-48 on a ULN2003 board turns exactly one revolution, then half a turn back, with the Stepper library.`,level:`starter`,tags:[`Uno`,`stepper`,`28BYJ-48`,`ULN2003`,`Stepper.h`],project:B()},W={id:`linear-stage-homing`,title:`Linear stage with homing`,blurb:`A NEMA 17 on an A4988 drives a lead-screw carriage: it homes against the MIN switch, then moves to exact positions in millimetres with AccelStepper.`,level:`advanced`,tags:[`Uno`,`stepper`,`NEMA 17`,`A4988`,`AccelStepper`,`limit switch`,`homing`],project:H()},G=`/*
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
`;function K(){let e=o(`bb`,`breadboard_half`,60,30,{label:`Breadboard`});return a({name:`NeoPixel ring`,parts:[o(`ring`,`ws2812_strip`,60,-60,{props:{count:16,shape:`ring`},label:`NeoPixel ring (16)`}),o(`psu`,`psu_5v`,-150,-60,{props:{amps:2},label:`5 V 2 A adapter`}),o(`uno`,`uno`,-40,110,{label:`Arduino Uno`}),e,r(e,`r1`,`resistor`,{1:`c10`,2:`c14`},{props:{R:330},label:`330 Ω data resistor`}),r(e,`cap`,`capacitor`,{"+":`c24`,"-":`c26`},{props:{C:.001,V:10},label:`1000 µF capacitor`})],wires:[t(`psu.V+`,`bb.TP1`,`red`),t(`psu.V-`,`bb.TN1`,`black`),t(`bb.a24`,`bb.${n(`TP`,24)}`,`red`),t(`bb.a26`,`bb.${n(`TN`,26)}`,`black`),t(`bb.${n(`TP`,28)}`,`ring.5V`,`red`),t(`bb.${n(`TN`,29)}`,`ring.GND`,`black`),t(`uno.D6`,`bb.a10`,`green`),t(`bb.a14`,`ring.DIN`,`green`),t(`uno.GND3`,`bb.${n(`TN`,4)}`,`black`)],code:{uno:G}})}var q=`/*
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
`;function J(){return a({name:`IR remote pan-tilt`,parts:[o(`head`,`pan_tilt`,40,-80,{props:{payload:`laser`},label:`Pan-tilt head`}),o(`psu`,`psu_5v`,-130,-60,{props:{amps:2},label:`5 V 2 A adapter`}),o(`rail`,`power_rail`,-40,0,{label:`Servo power`}),o(`ir`,`ir_receiver`,90,60,{label:`IR receiver`}),o(`uno`,`uno`,0,120,{label:`Arduino Uno`})],wires:[t(`psu.V+`,`rail.V1`,`red`),t(`psu.V-`,`rail.G1`,`black`),t(`head.PAN_VCC`,`rail.V4`,`red`),t(`head.PAN_GND`,`rail.G4`,`black`),t(`head.TILT_VCC`,`rail.V5`,`red`),t(`head.TILT_GND`,`rail.G5`,`black`),t(`rail.G8`,`uno.GND3`,`black`),t(`head.PAN_SIG`,`uno.D9`,`orange`),t(`head.TILT_SIG`,`uno.D10`,`yellow`),t(`ir.VCC`,`uno.5V`,`red`),t(`ir.GND`,`uno.GND1`,`black`),t(`ir.S`,`uno.D2`,`green`)],code:{uno:q}})}var Y=`/*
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
`;function X(){let e=o(`bb`,`breadboard_half`,60,70,{label:`Breadboard`});return a({name:`Rotary encoder menu`,parts:[o(`c3`,`esp32c3`,-60,-40,{label:`ESP32-C3 SuperMini`}),o(`oled`,`oled_ssd1306`,-60,40,{label:`OLED 128×64`}),o(`enc`,`encoder_ky040`,40,-30,{label:`Rotary encoder`}),e,r(e,`r1`,`resistor`,{1:`c10`,2:`c14`},{props:{R:100},label:`100 Ω resistor`}),r(e,`led`,`led`,{A:`e14`,K:`e15`},{props:{color:`red`},label:`Red LED`})],wires:[t(`c3.3V3`,`oled.VCC`,`red`),t(`c3.GND`,`oled.GND`,`black`),t(`c3.GPIO8`,`oled.SDA`,`blue`),t(`c3.GPIO9`,`oled.SCL`,`yellow`),t(`enc.+`,`c3.3V3`,`red`),t(`enc.GND`,`c3.GND`,`black`),t(`enc.CLK`,`c3.GPIO3`,`green`),t(`enc.DT`,`c3.GPIO4`,`purple`),t(`enc.SW`,`c3.GPIO5`,`white`),t(`c3.GPIO10`,`bb.a10`,`orange`),t(`bb.a15`,`bb.${n(`TN`,15)}`,`black`),t(`c3.GND`,`bb.TN1`,`black`)],code:{c3:Y},env:{enc:{position:0,pressed:!1}}})}var Z={id:`neopixel-ring`,title:`NeoPixel ring`,blurb:`A 16-LED WS2812 ring spins a rainbow and a comet. Wired by the rules: its own 5 V supply, a 1000 µF capacitor, a 330 Ω data resistor and a shared ground.`,level:`starter`,tags:[`Uno`,`NeoPixel`,`WS2812`,`LED`,`Adafruit_NeoPixel`],project:K()},re={id:`ir-pan-tilt`,title:`IR remote pan-tilt`,blurb:`Steer a two-servo pan-tilt head with the IR remote: the IRremote library decodes the key presses into angles.`,level:`intermediate`,tags:[`Uno`,`IR remote`,`IRremote`,`servo`,`pan-tilt`],project:J()},ie={id:`encoder-menu`,title:`Rotary encoder menu`,blurb:`An ESP32-C3 SuperMini, an OLED and a KY-040 knob: turn to pick a setting, press to change it. The settings drive an LED (brightness, blinking).`,level:`intermediate`,tags:[`ESP32-C3`,`rotary encoder`,`KY-040`,`OLED`,`menu`,`Encoder.h`],project:X()},ae=`/*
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
`;function oe(){let e=o(`bb`,`breadboard_half`,70,150,{label:`Breadboard`});return a({name:`Fan thermostat`,parts:[o(`lcd`,`lcd_i2c`,-150,30,{label:`LCD 16×2 (I2C)`}),o(`psu`,`psu_5v`,10,-110,{props:{amps:2},label:`5 V 2 A adapter (fan)`}),o(`buck`,`lm2596`,110,-110,{props:{vout:3},label:`LM2596 → 3 V`}),o(`fan`,`motor_130`,200,-110,{label:`Fan (130 motor)`}),o(`fd`,`diode`,200,-70,{label:`Flyback diode`}),o(`relay`,`relay_1ch`,160,30,{label:`Relay module`}),o(`dht`,`dht22`,-40,40,{label:`DHT22`}),o(`uno`,`uno`,-60,150,{label:`Arduino Uno`}),e,r(e,`knob`,`pot`,{1:`f12`,W:`f14`,2:`f16`},{label:`Setpoint knob`})],wires:[t(`uno.5V`,`bb.BP1`,`red`),t(`uno.GND2`,`bb.BN1`,`black`),t(`bb.j12`,`bb.${n(`BP`,12)}`,`red`),t(`bb.j16`,`bb.${n(`BN`,16)}`,`black`),t(`bb.h14`,`uno.A0`,`yellow`),t(`dht.VCC`,`bb.${n(`BP`,3)}`,`red`),t(`dht.GND`,`bb.${n(`BN`,3)}`,`black`),t(`dht.DATA`,`uno.D2`,`green`),t(`lcd.VCC`,`uno.5V`,`red`),t(`lcd.GND`,`uno.GND1`,`black`),t(`lcd.SDA`,`uno.SDA`,`blue`),t(`lcd.SCL`,`uno.SCL`,`yellow`),t(`relay.DC+`,`bb.${n(`BP`,25)}`,`red`),t(`relay.DC-`,`bb.${n(`BN`,25)}`,`black`),t(`relay.IN`,`uno.D7`,`orange`),t(`psu.V+`,`buck.IN+`,`red`),t(`psu.V-`,`buck.IN-`,`black`),t(`buck.OUT+`,`relay.COM`,`red`),t(`relay.NO`,`fan.M+`,`red`),t(`fan.M-`,`buck.OUT-`,`black`),t(`fd.K`,`fan.M+`,`red`),t(`fd.A`,`fan.M-`,`black`)],code:{uno:ae},env:{dht:{tempC:22.4,humidity:45},knob:{pos:.5}}})}var se=`/*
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
`;function Q(){return a({name:`Gimbal stabiliser`,parts:[o(`roll`,`servo_sg90`,40,-90,{label:`Roll servo`}),o(`pitch`,`servo_sg90`,100,-90,{label:`Pitch servo`}),o(`psu`,`psu_5v`,-150,-70,{props:{amps:2},label:`5 V 2 A adapter`}),o(`rail`,`power_rail`,-40,-20,{label:`Servo power`}),o(`cap`,`capacitor`,10,-20,{props:{C:47e-5,V:16},label:`470 µF capacitor`}),o(`imu`,`mpu6050`,110,40,{label:`MPU6050 (on the base)`}),o(`uno`,`uno`,0,120,{label:`Arduino Uno`})],wires:[t(`psu.V+`,`rail.V1`,`red`),t(`psu.V-`,`rail.G1`,`black`),t(`cap.+`,`rail.V8`,`red`),t(`cap.-`,`rail.G8`,`black`),t(`roll.VCC`,`rail.V4`,`red`),t(`roll.GND`,`rail.G4`,`black`),t(`pitch.VCC`,`rail.V5`,`red`),t(`pitch.GND`,`rail.G5`,`black`),t(`rail.G6`,`uno.GND3`,`black`),t(`roll.SIG`,`uno.D9`,`orange`),t(`pitch.SIG`,`uno.D10`,`yellow`),t(`imu.VCC`,`uno.5V`,`red`),t(`imu.GND`,`uno.GND2`,`black`),t(`imu.SDA`,`uno.SDA`,`blue`),t(`imu.SCL`,`uno.SCL`,`green`)],code:{uno:se},env:{imu:{ax:0,ay:0,az:1}}})}var ce={id:`fan-thermostat`,title:`Fan thermostat`,blurb:`A DHT22, a 16×2 LCD and a relay: the fan switches on above the setpoint you pick with a knob, with hysteresis so the relay never chatters. The relay keeps the fan circuit separate from the Uno.`,level:`intermediate`,tags:[`Uno`,`relay`,`DHT22`,`LCD`,`hysteresis`,`flyback diode`,`LM2596`],project:oe()},le={id:`gimbal-stabiliser`,title:`Gimbal stabiliser`,blurb:`An MPU6050 on the base and two servos keep a platform level: a complementary filter fuses gyro and accelerometer 100 times a second. Tilt the sensor and the servos lean the other way.`,level:`intermediate`,tags:[`Uno`,`MPU6050`,`servo`,`gimbal`,`complementary filter`],project:Q()},ue=e({EXAMPLES:()=>$}),$=[ee,te,p,Z,U,re,L,R,ne,ce,ie,le,O,k,y,W,x,A];export{ue as n,$ as t};