// Robotics Lab — hardware-first missions: every mission starts with its finished sketch already on the board, and the
// player builds and wires the hardware. hardwareFirst(mission) returns the mission with
//   starter       its starter build with the solution's sketch (and, for missions that used to be code only, without
//                 the wires the player now connects)
//   connect       [[part pin, board pin]] the connections the finished sketch relies on, shown on the mission card
//   replacedCode  { board: the starter sketch used before }, so a half-built design kept from then gets the finished
//                 sketch too when its code was never touched (controller.js startMission)
// and the texts below, which talk about wiring instead of programming. Power and ground are left for the player to
// work out (the hints cover them).
const HARDWARE = {
  'robo-01': {
    learn: 'Which leg of an LED is which, and Ohm\'s law for the series resistor: (5 V − 2 V) ÷ 15 mA ≈ 200 Ω → 220 Ω.',
    connect: [['Resistor, then LED anode', 'D13']],
    hints: { 2: 'Current flows only one way through an LED. If it stays dark, turn it round: long leg towards D13, short leg towards GND.' },
  },
  'robo-02': {
    connect: [['Button', 'D2'], ['LED (already wired)', 'D8']],
    hints: { 1: 'No resistor is needed at the button: the sketch switches on the pull-up inside the Uno, so D2 reads HIGH until the button joins it to GND.' },
  },
  'robo-03': {
    learn: 'Servo power, and why the servo\'s supply and the Uno must share a ground.',
    connect: [['Servo signal (orange)', 'D9']],
    hints: { 2: 'The signal is measured against ground: without a wire between the adapter\'s − and the Uno\'s GND the servo cannot read it.', 3: null },
  },
  'robo-04': {
    brief: 'The servo is already powered from its own supply. Wire the potentiometer so the servo follows the knob.',
    learn: 'A potentiometer as a voltage divider, and why the knob may share the Uno\'s 5 V while the servo may not.',
    connect: [['Knob wiper (middle leg)', 'A0'], ['Servo signal (already wired)', 'D9']],
    hints: { 1: 'If the servo turns the wrong way, swap the knob\'s two outer legs.' },
  },
  'robo-05': {
    connect: [['Driver ENA (jumper off)', 'D5'], ['Driver IN1', 'D7'], ['Driver IN2', 'D8']],
    hints: { 2: 'If the motor turns the wrong way first, swap its two leads on OUT1 and OUT2.', 3: null },
  },
  'robo-06': {},
  'robo-07': {
    connect: [['OLED SDA', 'GPIO8'], ['OLED SCL', 'GPIO9']],
    hints: { 1: 'SDA → GPIO8 and SCL → GPIO9. If the screen stays dark, check that these two are not swapped.', 2: null, 3: null },
  },
  'robo-08': {
    brief: 'Add the MPU6050 to make a tilt meter: at rest it measures gravity, and the direction of gravity tells how far it leans.',
    learn: 'Several I2C devices sharing one bus, and what an accelerometer measures at rest.',
    connect: [['MPU6050 SDA', 'GPIO6'], ['MPU6050 SCL', 'GPIO7'], ['OLED SDA, SCL (already wired)', 'GPIO6, GPIO7']],
    hints: { 1: 'I2C is a shared bus: the sensor and the OLED sit on the same two wires, each with its own address.', 2: null, 3: 'Select the MPU6050 and tilt it in the Inspector: Acceleration X 0.5 g first, then a second angle, for example X −0.5 g.', 4: 'For three stars keep the OLED connected: it shows the angle too.' },
  },
  'robo-09': {
    connect: [['Joint signals: base, shoulder, elbow, gripper (already wired)', 'D3, D5, D6, D9'], ['Knobs 1–4 (already wired)', 'A0–A3']],
  },
  'robo-10': {
    connect: [['Base, shoulder, elbow', 'PCA9685 channels 0, 1, 2'], ['Wrist, roll, gripper', 'PCA9685 channels 3, 4, 5']],
  },
  'robo-11': {
    needs: [],                                   // the sensor is part of the car
    brief: 'The car drives, but it is blind and runs straight into the wall. Wire the ultrasonic sensor on its front so it can turn away in time.',
    learn: 'How an HC-SR04 measures distance: a 10 µs trigger pulse goes out, and the length of the ECHO pulse is the time the sound took to come back.',
    connect: [['Sensor TRIG', 'D12'], ['Sensor ECHO', 'D11'], ['Motor driver (already wired)', 'D4–D9']],
    hints: { 1: 'If the car never turns away, TRIG and ECHO may be swapped, or the sensor has no 5 V.', 2: null, 3: 'The car weaves on purpose: the sensor sees only a narrow cone, and weaving sweeps it over the whole width of the car.' },
  },
  'robo-12': {
    needs: [],                                   // so are the line sensors
    brief: 'The car sits on a black line. Wire the three line sensors under its front so it can steer round the whole track.',
    connect: [['Left sensor', 'GPIO34'], ['Centre sensor', 'GPIO35'], ['Right sensor', 'GPIO4'], ['Motor driver (already wired)', 'GPIO13, 14, 25–27, 32, 33']],
    hints: {
      0: 'Line sensors: VCC → 3V3, GND → GND, L → GPIO34, C → GPIO35, R → GPIO4. Over the black line they read HIGH.',
      1: 'If the car turns away from the line instead of towards it, the left and right sensors are swapped.',
      2: 'Power the sensors from 3V3, not 5 V: their outputs go straight into the ESP32, which takes 3.3 V at most.', 3: null,
    },
  },
  'robo-13': {
    brief: 'The two-wheeled robot has its power wired. Connect its motors, motor driver, tilt sensor and wheel encoders so it can keep itself upright.',
    learn: 'What a balancing robot needs: a tilt sensor, two motors that both push the right way, and encoders that tell how far it rolled.',
    connect: [
      ['Driver IN1, IN2 (left motor)', 'GPIO25, GPIO26'], ['Driver IN3, IN4 (right motor)', 'GPIO27, GPIO14'],
      ['Left motor +, −', 'driver OUT1, OUT2'], ['Right motor +, −', 'driver OUT3, OUT4'],
      ['Tilt sensor SDA, SCL', 'GPIO21, GPIO22'],
      ['Left encoder A, B', 'GPIO32, GPIO33'], ['Right encoder A, B', 'GPIO18, GPIO19'],
    ],
    hints: [
      'The tilt sensor (IMU) and the encoders run from 3V3 and GND, so their signals are safe for the ESP32.',
      'Each motor\'s + goes to the first output of its pair: ML+ → OUT1, ML− → OUT2, MR+ → OUT3, MR− → OUT4. Swapped leads make that wheel drive away from the lean.',
      'If the robot pushes back but runs off, an encoder\'s A and B may be swapped, or it has no 3V3.',
      'After a fall, fix the wiring, stand the robot up with the button above the 3D view, then press Reset.',
    ],
    unwire: w => ['bot'].includes(w.a.dev) || ['bot'].includes(w.b.dev) || /^drv\.IN\d$/.test(`${w.b.dev}.${w.b.pin}`) || /^drv\.IN\d$/.test(`${w.a.dev}.${w.a.pin}`),
  },
  'wl-01': {
    learn: 'Pairing a Bluetooth serial module with a PIN, and why a 5 V Uno needs a voltage divider into a 3.3 V module\'s RXD.',
    connect: [['Module TXD', 'D10'], ['Module RXD, through the 1 kΩ / 2 kΩ divider', 'D11'], ['Motor driver (already wired)', 'D4–D9']],
    hints: { 1: 'Wire the module\'s VCC to 5V and GND to GND. Its TXD goes straight to D10.', 2: 'D11 gives 5 V, but the module\'s RXD is a 3.3 V input: D11 → 1 kΩ → RXD, and RXD → 2 kΩ → GND.', 3: null, 4: null },
  },
  'wl-02': {
    brief: 'Wire the HC‑SR04 to the ESP32. The board joins the lab Wi‑Fi and serves a page that shows the distance live on the phone.',
    learn: 'Running a 5 V sensor from a 3.3 V board, with a voltage divider that brings its output down to a safe level.',
    connect: [['Sensor TRIG', 'GPIO19'], ['Sensor ECHO, through the 1 kΩ / 2 kΩ divider', 'GPIO18']],
    hints: [
      'The HC‑SR04 needs 5 V: VCC → VIN, GND → GND. TRIG goes straight to GPIO19.',
      'Its ECHO is 5 V, too much for the ESP32: ECHO → 1 kΩ → GPIO18, and GPIO18 → 2 kΩ → GND.',
      'On the phone: Settings → Wi‑Fi → join LabNet (password robotics123), then open http://sonar.local in the Browser.',
      'Move the obstacle with the sensor\'s slider and watch the page follow.',
    ],
  },
  'wl-03': {
    brief: 'Wire the 4‑axis arm, its servo driver and its supply so the arm follows the phone\'s Sliders over Bluetooth Low Energy.',
    learn: 'A PCA9685 servo driver: two I2C wires for control, a low-power logic supply, and a separate strong supply for the servos.',
    connect: [['PCA9685 SDA, SCL', 'GPIO21, GPIO22'], ['Base, shoulder', 'PCA9685 channels 0, 1'], ['Elbow, gripper', 'PCA9685 channels 2, 3']],
    hints: [
      'The PCA9685\'s VCC powers only its chip: 3V3 → VCC and GND → GND.',
      'The servos\' power is separate: 5 V supply + → V+ (or TV+), − → GND. Never feed them from the ESP32.',
      'Each joint\'s three wires go to one channel: signal → PWMn, red → V+n, brown → GNDn.',
      'On the phone: Sliders → "Arm 4 axes" preset, then connect to "RoboArm".',
    ],
    unwire: () => true,
  },
  'wl-04': {
    brief: 'Two ESP32s, no wires and no router between them: pressing the button on one lights the LED on the other. Wire the button and the LED.',
    learn: 'ESP‑NOW lets two ESP32s talk directly, without a router. Each board needs only its own part wired to it.',
    connect: [['Button', 'GPIO4 of the sender'], ['220 Ω resistor, then LED anode', 'GPIO16 of the receiver']],
    hints: [
      'Button: one side → GPIO4 of the sender, the other side → GND of the same board. The sketch uses the pull-up inside the ESP32.',
      'LED: GPIO16 of the receiver → 220 Ω → long leg (anode); short leg (cathode) → the receiver\'s GND.',
      'Run, then press and hold the button in the 3D view, or tick "Pressed" in the Inspector.',
    ],
    unwire: () => true,
  },
};

const READY = 'The finished sketch is already on the board: you only connect the hardware.';

export function hardwareFirst(m) {
  const { hints = {}, unwire = null, connect = [], ...texts } = HARDWARE[m.id] || {};
  const starter = structuredClone(m.starter);
  const replacedCode = starter.code;
  starter.code = structuredClone(m.solution.code);
  if (m.solution.tabs) starter.tabs = structuredClone(m.solution.tabs);
  if (unwire) starter.wires = starter.wires.filter(w => !unwire(w)).map((w, i) => ({ ...w, id: 'w' + (i + 1) }));
  // hints: a new list, or { index: text | null (leave it out) } changes to the mission's own
  const list = Array.isArray(hints) ? hints : m.hints.map((h, i) => (i in hints ? hints[i] : h)).filter(Boolean);
  return { ...m, ...texts, hints: list, starter, connect, replacedCode, ready: READY };
}
