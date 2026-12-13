// Example: a 4-axis desktop robotic arm (base, shoulder, elbow, gripper) on an Arduino Uno. It plays a taught
// pick-and-place when it starts, then four knobs steer it (they take over as soon as one is turned) and the Serial
// Monitor takes commands such as "B90 S60 G40". A 128×32 OLED shows the joint angles and what the arm is doing. Every
// move follows a minimum-jerk profile. The power design is the other lesson: 2S LiPo → power switch → UBEC (5 V, 3 A)
// → servo rail with a 1000 µF capacitor, all grounds joined to the Uno; the knobs and the OLED run from the Uno's 5 V.
import { part, wire, plug, project, world, railHole } from './build.js';

const SKETCH = `/*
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
`;

const bb = part('bb', 'breadboard_half', 10, 165, { label: 'Breadboard' });
const KNOBS = ['Base', 'Shoulder', 'Elbow', 'Gripper'];
const COLS = [2, 9, 16, 23];                     // first breadboard column of each knob
const WIPER_COLORS = ['yellow', 'green', 'blue', 'white'];

export default {
  id: 'arm-4dof-knobs',
  title: '4-axis robotic arm: knobs, serial, OLED',
  blurb: 'An Uno arm that picks up a cube by itself, then follows four knobs or serial commands ("B90 S60 G40") with smooth, minimum-jerk moves. An OLED shows the angles. Powered properly: LiPo, UBEC, bulk capacitor, common ground.',
  level: 'intermediate',
  tags: ['arm', 'servo', 'mg996r', 'potentiometer', 'OLED', 'serial commands', 'pick and place', 'ubec', 'lipo', 'uno'],
  project: project({
    name: '4-axis robotic arm',
    parts: [
      part('arm', 'arm_4dof', 0, -200, { label: 'Robotic arm' }),
      part('bat', 'lipo_2s', -330, -60, { rot: 180, label: 'LiPo 2S 2200 mAh' }),
      part('sw', 'power_switch', -230, -30, { label: 'Power switch' }),
      part('ubec', 'ubec', -150, -60, { label: 'UBEC 5 V 3 A', props: { vout: 5 } }),
      part('rail', 'power_rail', -40, -60, { label: 'Servo power rail' }),
      part('cap', 'capacitor', 10, -60, { label: '1000 µF capacitor', props: { C: 1000e-6, V: 16 } }),
      part('uno', 'uno', -120, 160, { label: 'Arduino Uno' }),
      part('oled', 'oled_ssd1306', -120, 95, { props: { height: 32 }, label: 'OLED 128×32' }),
      bb,
      ...COLS.map((c, k) => plug(bb, 'knob' + (k + 1), 'pot', { 1: 'f' + c, W: 'f' + (c + 2), 2: 'f' + (c + 4) }, { label: `${KNOBS[k]} knob` })),
    ],
    wires: [
      // battery → switch → UBEC → servo rail (+ capacitor)
      wire('bat.+', 'sw.A', 'red'),
      wire('sw.B', 'ubec.IN+', 'red'),
      wire('bat.-', 'ubec.IN-', 'black'),
      wire('ubec.OUT+', 'rail.V1', 'red'),
      wire('ubec.OUT-', 'rail.G1', 'black'),
      wire('cap.+', 'rail.V8', 'red'),
      wire('cap.-', 'rail.G8', 'black'),
      // servos: power from the rail, signal from the Uno
      ...['BASE', 'SHOULDER', 'ELBOW', 'GRIP'].flatMap((j, i) => [
        wire(`arm.${j}_VCC`, `rail.V${i + 3}`, 'red'),
        wire(`arm.${j}_GND`, `rail.G${i + 3}`, 'black'),
        wire(`arm.${j}_SIG`, `uno.D${[3, 5, 6, 9][i]}`, 'orange'),
      ]),
      // common ground: servo rail − to the Uno
      wire('rail.G7', 'uno.GND3', 'black'),
      // knobs: 5 V and GND from the Uno on the breadboard rails, wipers to A0–A3
      wire('uno.5V', 'bb.BP1', 'red'),
      wire('uno.GND2', 'bb.BN1', 'black'),
      ...COLS.flatMap((c, k) => [
        wire(`bb.j${c}`, `bb.${railHole('BP', c)}`, 'red'),
        wire(`bb.j${c + 4}`, `bb.${railHole('BN', c + 4)}`, 'black'),
        wire(`bb.h${c + 2}`, `uno.A${k}`, WIPER_COLORS[k]),
      ]),
      // OLED on the Uno's I2C pins (SDA = A4, SCL = A5), 5 V and GND
      wire('uno.5V', 'oled.VCC', 'red'),
      wire('uno.GND1', 'oled.GND', 'black'),
      wire('uno.SDA', 'oled.SDA', 'blue'),
      wire('uno.SCL', 'oled.SCL', 'yellow'),
    ],
    code: { uno: SKETCH },
    env: { knob1: { pos: 0.5 }, knob2: { pos: 0.5 }, knob3: { pos: 0.43 }, knob4: { pos: 0.1 } },
    world: world('bench', {
      objects: [{ id: 'cube', kind: 'cube', size: [25, 25, 25], mass: 20, pos: [0, 12.5, -410], color: '#e8553e' }],
    }),
  }),
};
