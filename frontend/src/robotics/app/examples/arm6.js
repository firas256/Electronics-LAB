// Example: the 6-axis aluminium arm on an ESP32 with a PCA9685 servo driver, a 5 V 10 A supply and an OLED that shows
// the joint angles and the step. Type commands in the serial monitor ("B90 S45 G30", REC, PLAY…); on start it plays a
// taught pick-and-place with minimum-jerk moves: the cube in front of the arm is moved to the right.
import { part, wire, project, world } from './build.js';

const SKETCH = `/*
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
`;

export default {
  id: 'arm-6dof-pca9685',
  title: '6-axis arm: commands, OLED, pick-and-place',
  blurb: 'An ESP32 drives six servos through a PCA9685 on a 5 V 10 A supply. It starts by moving the cube with smooth, minimum-jerk moves; then type "B90 S60 G40" to move it, REC and PLAY to teach it. The OLED shows every angle.',
  level: 'advanced',
  tags: ['ESP32', 'arm', 'PCA9685', 'OLED', 'I2C', 'serial commands', 'pick and place'],
  project: project({
    name: '6-axis robotic arm',
    parts: [
      part('arm', 'arm_6dof', 0, -190, { label: '6-axis arm' }),
      part('psu', 'psu_5v', -250, -30, { props: { amps: 10 }, label: '5 V 10 A supply' }),
      part('pca', 'pca9685', 20, 30, { label: 'PCA9685 servo driver' }),
      part('esp', 'esp32', -110, 100, { label: 'ESP32' }),
      part('oled', 'oled_ssd1306', -40, 120, { label: 'OLED 128×64' }),
    ],
    wires: [
      // servo power: supply → driver screw terminal
      wire('psu.V+', 'pca.TV+', 'red'),
      wire('psu.V-', 'pca.TGND', 'black'),
      // logic: ESP32 3.3 V and I2C to the driver and the OLED
      wire('esp.3V3', 'pca.VCC', 'red'),
      wire('esp.GND2', 'pca.GND', 'black'),
      wire('esp.GPIO21', 'pca.SDA', 'blue'),
      wire('esp.GPIO22', 'pca.SCL', 'yellow'),
      wire('pca.VCC', 'oled.VCC', 'red'),
      wire('pca.GND', 'oled.GND', 'black'),
      wire('pca.SDA', 'oled.SDA', 'blue'),
      wire('pca.SCL', 'oled.SCL', 'yellow'),
      // the six servo cables, channels 0–5
      ...['BASE', 'SHOULDER', 'ELBOW', 'WRIST', 'ROLL', 'GRIP'].flatMap((j, c) => [
        wire(`arm.${j}_SIG`, `pca.PWM${c}`, 'orange'),
        wire(`arm.${j}_VCC`, `pca.V+${c}`, 'red'),
        wire(`arm.${j}_GND`, `pca.GND${c}`, 'black'),
      ]),
    ],
    code: { esp: SKETCH },
    world: world('bench', {
      objects: [{ id: 'cube', kind: 'cube', size: [25, 25, 25], mass: 30, pos: [0, 12.5, -390], color: '#3a8ee6' }],
    }),
  }),
};
