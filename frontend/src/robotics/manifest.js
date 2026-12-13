// Robotics Lab — module manifest. THE shared source of truth for every module type:
// identity, catalog grouping, real pin ids in real header order, physical size and editable props.
// Electrical behaviour (robotics/sim), physics (robotics/phys), 3D models (robotics/models) and the
// app (robotics/app) all key off `type` and the pin ids listed here. Do not rename ids without
// updating every consumer. See robotics/CONTRACTS.md.
//
// Pin kinds (for colour coding and quick checks):
//   pwr  supply input/output (VCC, 5V, 3V3, VIN, V+, VM…)    gnd  ground
//   io   general digital I/O                                 an   analog input/output
//   pwm  PWM-capable / PWM signal input                      i2c  SDA or SCL
//   spi  SPI line                                            uart TX/RX
//   in   input of a module (driven by the MCU)               out  output of a module (read by the MCU)
//   mot  motor/coil terminal                                 ctl  reset/enable/boot/config pin
//   nc   not connected / reserved
//
// headers: how pins are laid out on the real part, viewed from the top (component side up,
// USB/connector edge as described in `orient`). Each header lists pin ids in order:
// left/right sides top→bottom, top/bottom sides left→right.

const pin = (id, kind, label) => ({ id, kind, label: label ?? id });
const many = (ids, kind) => ids.map(id => (typeof id === 'string' ? pin(id, kind) : id));
const range = (prefix, a, b, kind) => Array.from({ length: b - a + 1 }, (_, i) => pin(prefix + (a + i), kind));

// ---------- microcontroller boards ----------
const UNO_DIGITAL = [
  pin('D0', 'uart', 'D0 RX'), pin('D1', 'uart', 'D1 TX'), pin('D2', 'io'), pin('D3', 'pwm', 'D3 ~'), pin('D4', 'io'),
  pin('D5', 'pwm', 'D5 ~'), pin('D6', 'pwm', 'D6 ~'), pin('D7', 'io'), pin('D8', 'io'), pin('D9', 'pwm', 'D9 ~'),
  pin('D10', 'pwm', 'D10 ~'), pin('D11', 'pwm', 'D11 ~'), pin('D12', 'io'), pin('D13', 'io', 'D13 LED'),
];
const UNO_ANALOG = [pin('A0', 'an'), pin('A1', 'an'), pin('A2', 'an'), pin('A3', 'an'), pin('A4', 'an', 'A4 SDA'), pin('A5', 'an', 'A5 SCL')];

const BOARDS = [
  {
    type: 'uno', name: 'Arduino Uno R3', group: 'Boards', mcu: true,
    kw: 'arduino uno atmega328p microcontroller 5v avr r3',
    desc: 'ATmega328P at 16 MHz, 5 V logic. 14 digital pins (6 PWM), 6 analog inputs, 32 KB flash, 2 KB RAM. USB or 7–12 V barrel jack.',
    size: [68.6, 53.4, 15], orient: 'USB and barrel jack on the left edge',
    pins: [
      pin('IOREF', 'pwr'), pin('RESET', 'ctl'), pin('3V3', 'pwr', '3.3V'), pin('5V', 'pwr'), pin('GND1', 'gnd', 'GND'), pin('GND2', 'gnd', 'GND'), pin('VIN', 'pwr'),
      ...UNO_ANALOG, ...UNO_DIGITAL, pin('GND3', 'gnd', 'GND'), pin('AREF', 'an'), pin('SDA', 'i2c'), pin('SCL', 'i2c'),
    ],
    headers: [
      { side: 'top', pins: ['SCL', 'SDA', 'AREF', 'GND3', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'] },
      { side: 'bottom', pins: ['IOREF', 'RESET', '3V3', '5V', 'GND1', 'GND2', 'VIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'] },
    ],
    internal: [['GND1', 'GND2', 'GND3'], ['A4', 'SDA'], ['A5', 'SCL']],
    props: { usb: true, jackV: 0 }, // usb: plugged into a computer (5 V, 500 mA fuse). jackV: barrel jack volts (0 = none)
    edit: [{ k: 'usb', label: 'USB cable to computer', kind: 'bool' }, { k: 'jackV', label: 'Barrel jack', kind: 'select', opts: [0, 7, 9, 12], f: v => (v ? `${v} V adapter` : 'Nothing plugged in') }],
  },
  {
    type: 'nano', name: 'Arduino Nano', group: 'Boards', mcu: true,
    kw: 'arduino nano atmega328p microcontroller 5v avr small breadboard',
    desc: 'Same ATmega328P as the Uno on a breadboard-friendly board, plus analog inputs A6 and A7 (analog only).',
    size: [18, 45, 8], orient: 'USB on the top edge',
    pins: [
      ...UNO_DIGITAL, pin('A0', 'an'), pin('A1', 'an'), pin('A2', 'an'), pin('A3', 'an'), pin('A4', 'an', 'A4 SDA'), pin('A5', 'an', 'A5 SCL'), pin('A6', 'an'), pin('A7', 'an'),
      pin('3V3', 'pwr', '3V3'), pin('AREF', 'an'), pin('5V', 'pwr'), pin('VIN', 'pwr'), pin('RST1', 'ctl', 'RST'), pin('RST2', 'ctl', 'RST'), pin('GND1', 'gnd', 'GND'), pin('GND2', 'gnd', 'GND'),
    ],
    headers: [
      { side: 'left', pins: ['D13', '3V3', 'AREF', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', '5V', 'RST1', 'GND1', 'VIN'] },
      { side: 'right', pins: ['D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'GND2', 'RST2', 'D0', 'D1'] },
    ],
    internal: [['GND1', 'GND2'], ['RST1', 'RST2']],
    props: { usb: true }, edit: [{ k: 'usb', label: 'USB cable to computer', kind: 'bool' }],
  },
  {
    type: 'mega', name: 'Arduino Mega 2560', group: 'Boards', mcu: true,
    kw: 'arduino mega 2560 atmega2560 microcontroller 5v avr many pins',
    desc: 'ATmega2560: 54 digital pins (15 PWM), 16 analog inputs, 4 hardware serial ports, 256 KB flash. For robots with many servos and sensors.',
    size: [101.5, 53.3, 15], orient: 'USB and barrel jack on the left edge',
    pins: [
      pin('IOREF', 'pwr'), pin('RESET', 'ctl'), pin('3V3', 'pwr', '3.3V'), pin('5V1', 'pwr', '5V'), pin('GND1', 'gnd', 'GND'), pin('GND2', 'gnd', 'GND'), pin('VIN', 'pwr'),
      ...range('A', 0, 15, 'an'), ...range('D', 0, 53, 'io'),
      pin('5V2', 'pwr', '5V'), pin('5V3', 'pwr', '5V'), pin('GND3', 'gnd', 'GND'), pin('GND4', 'gnd', 'GND'), pin('GND5', 'gnd', 'GND'), pin('AREF', 'an'), pin('SDA', 'i2c'), pin('SCL', 'i2c'),
    ],
    headers: [
      { side: 'top', pins: ['SCL', 'SDA', 'AREF', 'GND3', ...range('D', 0, 13).map(p => p.id).reverse(), ...range('D', 14, 21).map(p => p.id)] },
      { side: 'bottom', pins: ['IOREF', 'RESET', '3V3', '5V1', 'GND1', 'GND2', 'VIN', ...range('A', 0, 15).map(p => p.id)] },
      { side: 'right', pins: ['5V2', '5V3', ...range('D', 22, 53).map(p => p.id), 'GND4', 'GND5'] },
    ],
    internal: [['GND1', 'GND2', 'GND3', 'GND4', 'GND5'], ['5V1', '5V2', '5V3'], ['D20', 'SDA'], ['D21', 'SCL']],
    props: { usb: true, jackV: 0 },
    edit: [{ k: 'usb', label: 'USB cable to computer', kind: 'bool' }, { k: 'jackV', label: 'Barrel jack', kind: 'select', opts: [0, 7, 9, 12], f: v => (v ? `${v} V adapter` : 'Nothing plugged in') }],
  },
  {
    type: 'esp32', radio: { wifi: true, bt: true, ble: true, espnow: true }, name: 'ESP32 DevKit V1 (30-pin)', group: 'Boards', mcu: true,
    kw: 'esp32 devkit wroom wifi bluetooth microcontroller 3.3v espressif doit',
    desc: 'Dual-core 240 MHz with Wi-Fi and Bluetooth, 3.3 V logic (not 5 V tolerant). 12-bit ADC, PWM on any output pin. GPIO 34–39 are input only.',
    size: [28, 51.5, 12], orient: 'USB on the bottom edge, antenna at the top',
    pins: [
      pin('EN', 'ctl'), pin('GPIO36', 'an', 'VP 36'), pin('GPIO39', 'an', 'VN 39'), pin('GPIO34', 'an', 'D34'), pin('GPIO35', 'an', 'D35'),
      pin('GPIO32', 'io', 'D32'), pin('GPIO33', 'io', 'D33'), pin('GPIO25', 'io', 'D25'), pin('GPIO26', 'io', 'D26'), pin('GPIO27', 'io', 'D27'),
      pin('GPIO14', 'io', 'D14'), pin('GPIO12', 'io', 'D12'), pin('GPIO13', 'io', 'D13'), pin('GND1', 'gnd', 'GND'), pin('VIN', 'pwr'),
      pin('GPIO23', 'spi', 'D23'), pin('GPIO22', 'i2c', 'D22 SCL'), pin('GPIO1', 'uart', 'TX0'), pin('GPIO3', 'uart', 'RX0'), pin('GPIO21', 'i2c', 'D21 SDA'),
      pin('GPIO19', 'spi', 'D19'), pin('GPIO18', 'spi', 'D18'), pin('GPIO5', 'io', 'D5'), pin('GPIO17', 'uart', 'TX2'), pin('GPIO16', 'uart', 'RX2'),
      pin('GPIO4', 'io', 'D4'), pin('GPIO2', 'io', 'D2 LED'), pin('GPIO15', 'io', 'D15'), pin('GND2', 'gnd', 'GND'), pin('3V3', 'pwr', '3V3'),
    ],
    headers: [
      { side: 'left', pins: ['EN', 'GPIO36', 'GPIO39', 'GPIO34', 'GPIO35', 'GPIO32', 'GPIO33', 'GPIO25', 'GPIO26', 'GPIO27', 'GPIO14', 'GPIO12', 'GPIO13', 'GND1', 'VIN'] },
      { side: 'right', pins: ['GPIO23', 'GPIO22', 'GPIO1', 'GPIO3', 'GPIO21', 'GPIO19', 'GPIO18', 'GPIO5', 'GPIO17', 'GPIO16', 'GPIO4', 'GPIO2', 'GPIO15', 'GND2', '3V3'] },
    ],
    internal: [['GND1', 'GND2']],
    props: { usb: true }, edit: [{ k: 'usb', label: 'USB cable to computer', kind: 'bool' }],
  },
  {
    type: 'esp32c3', radio: { wifi: true, bt: false, ble: true, espnow: true }, name: 'ESP32-C3 SuperMini', group: 'Boards', mcu: true,
    kw: 'esp32 c3 supermini super mini risc-v wifi bluetooth tiny 3.3v usb-c',
    desc: 'Tiny RISC-V board (22 × 18 mm) with Wi-Fi and BLE, 3.3 V logic. 13 GPIO, ADC on GPIO 0–4, blue LED on GPIO 8 (on when LOW), BOOT button on GPIO 9.',
    size: [18, 22.5, 7], orient: 'USB-C on the top edge',
    pins: [
      pin('5V', 'pwr'), pin('GND', 'gnd'), pin('3V3', 'pwr', '3.3'), pin('GPIO4', 'an', '4'), pin('GPIO3', 'an', '3'), pin('GPIO2', 'an', '2'), pin('GPIO1', 'an', '1'), pin('GPIO0', 'an', '0'),
      pin('GPIO5', 'an', '5'), pin('GPIO6', 'io', '6'), pin('GPIO7', 'io', '7'), pin('GPIO8', 'i2c', '8 SDA'), pin('GPIO9', 'i2c', '9 SCL'), pin('GPIO10', 'io', '10'), pin('GPIO20', 'uart', '20 RX'), pin('GPIO21', 'uart', '21 TX'),
    ],
    headers: [
      { side: 'left', pins: ['5V', 'GND', '3V3', 'GPIO4', 'GPIO3', 'GPIO2', 'GPIO1', 'GPIO0'] },
      { side: 'right', pins: ['GPIO5', 'GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO20', 'GPIO21'] },
    ],
    props: { usb: true }, edit: [{ k: 'usb', label: 'USB-C cable to computer', kind: 'bool' }],
  },
  {
    type: 'esp8266', radio: { wifi: true, bt: false, ble: false, espnow: true }, name: 'NodeMCU ESP8266 (v3)', group: 'Boards', mcu: true,
    kw: 'esp8266 nodemcu wifi microcontroller 3.3v lolin',
    desc: '80 MHz Wi-Fi microcontroller, 3.3 V logic, one 10-bit analog input (A0, 0–3.3 V on this board). Pins are labelled D0–D8.',
    size: [31, 58, 12], orient: 'USB on the bottom edge, antenna at the top',
    pins: [
      pin('A0', 'an'), pin('RSV1', 'nc', 'RSV'), pin('RSV2', 'nc', 'RSV'), pin('SD3', 'nc'), pin('SD2', 'nc'), pin('SD1', 'nc'), pin('CMD', 'nc'), pin('SD0', 'nc'), pin('CLK', 'nc'),
      pin('GND1', 'gnd', 'GND'), pin('3V3_1', 'pwr', '3V3'), pin('EN', 'ctl'), pin('RST', 'ctl'), pin('GND2', 'gnd', 'GND'), pin('VIN', 'pwr'),
      pin('D0', 'io', 'D0 16'), pin('D1', 'i2c', 'D1 SCL'), pin('D2', 'i2c', 'D2 SDA'), pin('D3', 'io', 'D3 0'), pin('D4', 'io', 'D4 LED'), pin('3V3_2', 'pwr', '3V3'), pin('GND3', 'gnd', 'GND'),
      pin('D5', 'spi', 'D5 SCK'), pin('D6', 'spi', 'D6 MISO'), pin('D7', 'spi', 'D7 MOSI'), pin('D8', 'spi', 'D8 CS'), pin('RX', 'uart'), pin('TX', 'uart'), pin('GND4', 'gnd', 'GND'), pin('3V3_3', 'pwr', '3V3'),
    ],
    headers: [
      { side: 'left', pins: ['A0', 'RSV1', 'RSV2', 'SD3', 'SD2', 'SD1', 'CMD', 'SD0', 'CLK', 'GND1', '3V3_1', 'EN', 'RST', 'GND2', 'VIN'] },
      { side: 'right', pins: ['D0', 'D1', 'D2', 'D3', 'D4', '3V3_2', 'GND3', 'D5', 'D6', 'D7', 'D8', 'RX', 'TX', 'GND4', '3V3_3'] },
    ],
    internal: [['GND1', 'GND2', 'GND3', 'GND4'], ['3V3_1', '3V3_2', '3V3_3']],
    props: { usb: true }, edit: [{ k: 'usb', label: 'USB cable to computer', kind: 'bool' }],
  },
  {
    type: 'pico', name: 'Raspberry Pi Pico', group: 'Boards', mcu: true,
    kw: 'raspberry pi pico rp2040 microcontroller 3.3v arduino-pico',
    desc: 'RP2040 dual-core 133 MHz, 3.3 V logic, 26 GPIO (3 analog inputs), PWM on every pin. Programmed here with the Arduino core.',
    size: [21, 51, 8], orient: 'USB on the top edge',
    pins: [
      pin('GP0', 'uart', 'GP0 TX'), pin('GP1', 'uart', 'GP1 RX'), pin('GND1', 'gnd', 'GND'), pin('GP2', 'io'), pin('GP3', 'io'), pin('GP4', 'i2c', 'GP4 SDA'), pin('GP5', 'i2c', 'GP5 SCL'), pin('GND2', 'gnd', 'GND'),
      pin('GP6', 'io'), pin('GP7', 'io'), pin('GP8', 'io'), pin('GP9', 'io'), pin('GND3', 'gnd', 'GND'), pin('GP10', 'io'), pin('GP11', 'io'), pin('GP12', 'io'), pin('GP13', 'io'), pin('GND4', 'gnd', 'GND'), pin('GP14', 'io'), pin('GP15', 'io'),
      pin('GP16', 'spi'), pin('GP17', 'spi'), pin('GND5', 'gnd', 'GND'), pin('GP18', 'spi'), pin('GP19', 'spi'), pin('GP20', 'io'), pin('GP21', 'io'), pin('GND6', 'gnd', 'GND'), pin('GP22', 'io'), pin('RUN', 'ctl'),
      pin('GP26', 'an', 'GP26 A0'), pin('GP27', 'an', 'GP27 A1'), pin('AGND', 'gnd'), pin('GP28', 'an', 'GP28 A2'), pin('ADC_VREF', 'an'), pin('3V3', 'pwr', '3V3 OUT'), pin('3V3_EN', 'ctl'), pin('GND7', 'gnd', 'GND'), pin('VSYS', 'pwr'), pin('VBUS', 'pwr'),
    ],
    headers: [
      { side: 'left', pins: ['GP0', 'GP1', 'GND1', 'GP2', 'GP3', 'GP4', 'GP5', 'GND2', 'GP6', 'GP7', 'GP8', 'GP9', 'GND3', 'GP10', 'GP11', 'GP12', 'GP13', 'GND4', 'GP14', 'GP15'] },
      { side: 'right', pins: ['VBUS', 'VSYS', 'GND7', '3V3_EN', '3V3', 'ADC_VREF', 'GP28', 'AGND', 'GP27', 'GP26', 'RUN', 'GP22', 'GND6', 'GP21', 'GP20', 'GP19', 'GP18', 'GND5', 'GP17', 'GP16'] },
    ],
    internal: [['GND1', 'GND2', 'GND3', 'GND4', 'GND5', 'GND6', 'GND7', 'AGND']],
    props: { usb: true }, edit: [{ k: 'usb', label: 'USB cable to computer', kind: 'bool' }],
  },
];

// ---------- servos, motors, steppers ----------
// spec = datasheet numbers shared by the electrical models (sim/devices) and the mechanics (phys):
//   servos: torque [[volts, kg·cm]], speed [[volts, s per 60°]] (continuous: rpm [[volts, rpm]]), stallA, idleA, massG, range°, minUs/maxUs (0°/180°), deadbandUs,
//     supply (datasheets): vOk = top of the normal range, vMax = maximum supply (above vOk and up to vMax it works but wears
//     sooner), vAbs = above this the electronics fail
//   DC motors: vNom, noLoadRpm (output shaft at vNom), noLoadA, stallA, stallKgCm (output shaft), gear ratio, massG,
//     vMin–vMax = the datasheet's operating range (above vMax it runs too fast and hot and wears its brushes out)
//     → winding R = vNom / stallA, kE (V·s/rad at the motor shaft) = (vNom − R·noLoadA) / (noLoadRpm · gear · 2π / 60)
//   steppers: kind, coil resistance, steps, gear (28BYJ-48), holding torque, rotor inertia
const SERVO_PINS = [pin('GND', 'gnd', 'GND (brown)'), pin('VCC', 'pwr', 'V+ (red)'), pin('SIG', 'pwm', 'Signal (orange)')];
const servo = (type, name, kw, desc, size, extra = {}) => ({
  type, name, group: 'Servos & motors', kw: 'servo motor ' + kw, desc, size, pins: SERVO_PINS,
  headers: [{ side: 'bottom', pins: ['GND', 'VCC', 'SIG'] }], actuator: 'servo', ...extra,
});
const MOTOR_PINS = [pin('M+', 'mot', 'M+'), pin('M-', 'mot', 'M−')];
const ACTUATORS = [
  servo('servo_sg90', 'SG90 micro servo', 'sg90 9g micro plastic', '9 g, 1.8 kg·cm at 4.8 V, 0.1 s/60°, 180°, 4.8–6 V (7.2 V max). Plastic gears. Draws up to ~650 mA when stalled.', [23, 12.2, 29], { spec: { torque: [[4.8, 1.8], [6, 2.2]], speed: [[4.8, 0.1], [6, 0.08]], stallA: 0.65, idleA: 0.006, vOk: 6, vMax: 7.2, vAbs: 7.2, massG: 9, range: 180, minUs: 500, maxUs: 2400, deadbandUs: 10, digital: false, gears: 'plastic' } }),
  servo('servo_mg90s', 'MG90S metal-gear micro servo', 'mg90s metal gear micro', '13.4 g, 1.8 kg·cm at 4.8 V (2.2 kg·cm at 6 V), 4.8–6 V (7.2 V max), metal gears, 180°. Up to ~700 mA stalled.', [23, 12.2, 29], { spec: { torque: [[4.8, 1.8], [6, 2.2]], speed: [[4.8, 0.1], [6, 0.08]], stallA: 0.7, idleA: 0.006, vOk: 6, vMax: 7.2, vAbs: 7.2, massG: 13.4, range: 180, minUs: 500, maxUs: 2400, deadbandUs: 5, digital: false, gears: 'metal' } }),
  servo('servo_mg996r', 'MG996R high-torque servo', 'mg996r standard metal high torque', '55 g, 9.4 kg·cm at 4.8 V / 11 kg·cm at 6 V, 0.17 s/60°, 180°, 4.8–7.2 V. Up to 2.5 A stalled at 6 V: needs its own supply.', [40.7, 19.7, 42.9], { spec: { torque: [[4.8, 9.4], [6, 11]], speed: [[4.8, 0.17], [6, 0.14]], stallA: 2.5, stallV: 6, idleA: 0.01, vOk: 7.2, vMax: 7.2, vAbs: 8.4, massG: 55, range: 180, minUs: 500, maxUs: 2500, deadbandUs: 5, digital: true, gears: 'metal' } }),
  servo('servo_ds3218', 'DS3218 20 kg servo', 'ds3218 20kg digital high torque waterproof', '60 g, 19 kg·cm at 5 V / 21.5 kg·cm at 6.8 V, 0.16 s/60°, 180° version, 4.8–6.8 V. Up to 3 A stalled.', [40, 20, 40.5], { spec: { torque: [[5, 19], [6.8, 21.5]], speed: [[5, 0.16], [6.8, 0.14]], stallA: 3.0, idleA: 0.01, vOk: 6.8, vMax: 6.8, vAbs: 8.4, massG: 60, range: 180, minUs: 500, maxUs: 2500, deadbandUs: 3, digital: true, gears: 'metal' } }),
  servo('servo_fs90r', 'FS90R continuous-rotation servo', 'fs90r continuous rotation 360 wheel', 'Spins instead of holding an angle: 1500 µs stops, shorter/longer pulses turn either way up to ~130 rpm.', [23, 12.2, 29], { continuous: true, spec: { torque: [[4.8, 1.3], [6, 1.5]], rpm: [[4.8, 110], [6, 130]], stallA: 0.55, idleA: 0.006, vOk: 6, vMax: 7.2, vAbs: 7.2, massG: 9, minUs: 700, maxUs: 2300, stopUs: 1500, deadbandUs: 20, digital: false, gears: 'plastic' } }),
  { type: 'motor_tt', spec: { vNom: 6, vMin: 3, vMax: 6, noLoadRpm: 200, noLoadA: 0.18, stallA: 1.5, stallKgCm: 0.8, gear: 48, massG: 30 }, name: 'TT gear motor (1:48)', group: 'Servos & motors', kw: 'tt dc gear motor yellow 1:48 robot car wheel', desc: '3–6 V brushed motor with 1:48 plastic gearbox: ~200 rpm and 0.8 kg·cm at 6 V, stall ~1.5 A.', size: [70, 22.5, 18.8], pins: MOTOR_PINS, headers: [{ side: 'left', pins: ['M+', 'M-'] }], actuator: 'dc' },
  { type: 'motor_n20', spec: { vNom: 6, vMin: 3, vMax: 6, noLoadRpm: 100, noLoadA: 0.04, stallA: 0.4, stallKgCm: 2.0, gear: 298, massG: 10 }, name: 'N20 micro gear motor (6 V, 100 rpm)', group: 'Servos & motors', kw: 'n20 micro metal gear motor small 6v', desc: '12 mm metal-gear motor for 3–6 V, 1:298 ratio, ~100 rpm, ~2 kg·cm stall at 6 V, stall ~0.4 A.', size: [12, 34, 10], pins: MOTOR_PINS, headers: [{ side: 'top', pins: ['M+', 'M-'] }], actuator: 'dc' },
  { type: 'motor_n20_enc', spec: { vNom: 6, vMin: 3, vMax: 6, noLoadRpm: 300, noLoadA: 0.05, stallA: 0.4, stallKgCm: 0.8, gear: 100, massG: 12, encoderPpr: 7 }, name: 'N20 gear motor with encoder', group: 'Servos & motors', kw: 'n20 encoder hall quadrature gear motor odometry', desc: 'N20 1:100 (~300 rpm at 6 V) with a 7-pulse magnetic quadrature encoder: 7 × 4 × 100 = 2800 counts per output turn in 4× mode.', size: [12, 42, 12],
    pins: [pin('M1', 'mot', 'M1'), pin('GND', 'gnd'), pin('C1', 'out', 'C1 (A)'), pin('C2', 'out', 'C2 (B)'), pin('VCC', 'pwr', 'VCC 3.3–5V'), pin('M2', 'mot', 'M2')], headers: [{ side: 'bottom', pins: ['M1', 'GND', 'C1', 'C2', 'VCC', 'M2'] }], actuator: 'dc' },
  { type: 'motor_130', spec: { vNom: 3, vMin: 3, vMax: 6, noLoadRpm: 8500, noLoadA: 0.15, stallA: 1.8, stallKgCm: 0.04, gear: 1, massG: 18 }, name: '130 DC motor (bare)', group: 'Servos & motors', kw: '130 dc motor hobby toy brushed fan', desc: '3–6 V brushed motor (rated 3 V): ~8500 rpm with no load at 3 V, about twice that at 6 V. Tiny torque: needs gearing for anything useful.', size: [25, 20, 15], pins: MOTOR_PINS, headers: [{ side: 'right', pins: ['M+', 'M-'] }], actuator: 'dc' },
  { type: 'pump_5v', spec: { vNom: 5, vMin: 3, vMax: 6, noLoadRpm: 7000, noLoadA: 0.18, stallA: 0.6, stallKgCm: 0.02, gear: 1, massG: 30, flowLph: 120 }, name: 'Mini water pump (3–6 V)', group: 'Servos & motors', kw: 'water pump submersible dc 5v irrigation plant', desc: 'Submersible brushed-motor pump for 3–6 V: ~120 L/h at 5 V, draws ~200 mA. Switch it with a MOSFET or relay, never straight from a pin.', size: [45, 24, 33], pins: MOTOR_PINS, headers: [{ side: 'top', pins: ['M+', 'M-'] }], actuator: 'dc' },
  { type: 'vibration_motor', spec: { vNom: 3, vMin: 2.5, vMax: 3.5, noLoadRpm: 12000, noLoadA: 0.06, stallA: 0.12, stallKgCm: 0.002, gear: 1, massG: 3 }, name: 'Vibration motor module', group: 'Servos & motors', kw: 'vibration motor coin haptic buzz module', desc: 'Coin vibration motor with a transistor driver on the module: IN HIGH (or PWM) makes it buzz.', size: [30, 21, 6], pins: [pin('IN', 'in'), pin('VCC', 'pwr'), pin('GND', 'gnd')], headers: [{ side: 'left', pins: ['IN', 'VCC', 'GND'] }], actuator: 'dc' },
  { type: 'stepper_28byj48', spec: { kind: 'unipolar', vNom: 5, coilOhm: 50, fullStepsMotor: 32, gear: 63.684, holdingKgCm: 0.35, maxRpm: 15, massG: 40 }, name: '28BYJ-48 stepper (5 V)', group: 'Servos & motors', kw: 'stepper 28byj-48 28byj48 unipolar geared 5v', desc: 'Unipolar geared stepper: 2048 full steps (4096 half steps) per output turn, ~300 g·cm, max ~15 rpm. Drive with a ULN2003 board.', size: [28, 28, 19],
    pins: [pin('A', 'mot', 'Blue (A)'), pin('B', 'mot', 'Pink (B)'), pin('C', 'mot', 'Yellow (C)'), pin('D', 'mot', 'Orange (D)'), pin('COM', 'pwr', 'Red (common)')], headers: [{ side: 'top', pins: ['A', 'B', 'C', 'D', 'COM'] }], actuator: 'stepper' },
  { type: 'stepper_nema17', spec: { kind: 'bipolar', stepsPerRev: 200, coilOhm: 1.5, coilmH: 2.8, ratedA: 1.7, holdingNcm: 45, rotorGcm2: 68, massG: 280 }, name: 'NEMA 17 stepper (1.7 A)', group: 'Servos & motors', kw: 'nema17 nema 17 bipolar stepper 3d printer 200 steps', desc: 'Bipolar 1.8° (200 steps/turn) stepper, 1.7 A per phase, ~45 N·cm holding torque. Drive with an A4988 or DRV8825 and 8–35 V.', size: [42.3, 42.3, 40],
    pins: [pin('A+', 'mot', 'A+ (black)'), pin('A-', 'mot', 'A− (green)'), pin('B+', 'mot', 'B+ (red)'), pin('B-', 'mot', 'B− (blue)')], headers: [{ side: 'top', pins: ['A+', 'A-', 'B+', 'B-'] }], actuator: 'stepper' },
];

// ---------- motor and power drivers ----------
const PCA_CH = [];
for (let i = 0; i < 16; i++) PCA_CH.push(pin(`PWM${i}`, 'pwm', `${i} PWM`), pin(`V+${i}`, 'pwr', `${i} V+`), pin(`GND${i}`, 'gnd', `${i} GND`));
const DRIVERS = [
  { type: 'l298n', name: 'L298N dual H-bridge', group: 'Motor drivers', kw: 'l298n h-bridge motor driver dual dc stepper red module', desc: 'Two H-bridges, 5–35 V, 2 A per channel. Its bipolar transistors drop about 2.5 V at 1 A (3.7 V at 2 A). Onboard 5 V regulator when the jumper is on and the supply is ≤ 12 V.', size: [43, 43, 27],
    pins: [pin('OUT1', 'mot'), pin('OUT2', 'mot'), pin('OUT3', 'mot'), pin('OUT4', 'mot'), pin('12V', 'pwr', '+12V (VS)'), pin('GND', 'gnd'), pin('5V', 'pwr', '+5V'), pin('ENA', 'pwm'), pin('IN1', 'in'), pin('IN2', 'in'), pin('IN3', 'in'), pin('IN4', 'in'), pin('ENB', 'pwm')],
    headers: [{ side: 'left', pins: ['OUT1', 'OUT2'] }, { side: 'right', pins: ['OUT3', 'OUT4'] }, { side: 'bottom', pins: ['12V', 'GND', '5V', 'ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB'] }],
    props: { jumper5V: true, enaJumper: false, enbJumper: false },
    edit: [{ k: 'jumper5V', label: '5 V regulator jumper', kind: 'bool' }, { k: 'enaJumper', label: 'ENA jumper (always on)', kind: 'bool' }, { k: 'enbJumper', label: 'ENB jumper (always on)', kind: 'bool' }] },
  { type: 'l9110s', name: 'L9110S dual motor driver', group: 'Motor drivers', kw: 'l9110s l9110 hg7881 motor driver small dual', desc: 'Small dual H-bridge, 2.5–12 V, 800 mA per channel. Two inputs per motor (IA/IB), PWM one of them for speed.', size: [29, 23, 12],
    pins: [pin('B_IA', 'in', 'B-IA'), pin('B_IB', 'in', 'B-IB'), pin('GND', 'gnd'), pin('VCC', 'pwr'), pin('A_IA', 'in', 'A-IA'), pin('A_IB', 'in', 'A-IB'), pin('MA1', 'mot', 'Motor A'), pin('MA2', 'mot', 'Motor A'), pin('MB1', 'mot', 'Motor B'), pin('MB2', 'mot', 'Motor B')],
    headers: [{ side: 'left', pins: ['B_IA', 'B_IB', 'GND', 'VCC', 'A_IA', 'A_IB'] }, { side: 'right', pins: ['MB1', 'MB2', 'MA1', 'MA2'] }] },
  { type: 'tb6612fng', name: 'TB6612FNG dual motor driver', group: 'Motor drivers', kw: 'tb6612fng tb6612 mosfet h-bridge motor driver efficient', desc: 'MOSFET dual H-bridge: 4.5–13.5 V motors, 1.2 A each (3.2 A peak), almost no voltage drop. Pull STBY high to enable.', size: [20.3, 20.3, 3],
    pins: [pin('VM', 'pwr'), pin('VCC', 'pwr'), pin('GND1', 'gnd', 'GND'), pin('AO1', 'mot'), pin('AO2', 'mot'), pin('BO2', 'mot'), pin('BO1', 'mot'), pin('GND2', 'gnd', 'GND'), pin('PWMA', 'pwm'), pin('AIN2', 'in'), pin('AIN1', 'in'), pin('STBY', 'in'), pin('BIN1', 'in'), pin('BIN2', 'in'), pin('PWMB', 'pwm'), pin('GND3', 'gnd', 'GND')],
    headers: [{ side: 'left', pins: ['VM', 'VCC', 'GND1', 'AO1', 'AO2', 'BO2', 'BO1', 'GND2'] }, { side: 'right', pins: ['PWMA', 'AIN2', 'AIN1', 'STBY', 'BIN1', 'BIN2', 'PWMB', 'GND3'] }], internal: [['GND1', 'GND2', 'GND3']] },
  { type: 'drv8833', name: 'DRV8833 dual motor driver', group: 'Motor drivers', kw: 'drv8833 motor driver mosfet low voltage dual', desc: 'MOSFET dual H-bridge for 2.7–10.8 V, 1.5 A per channel. Two inputs per motor (IN1/IN2): PWM one for speed.', size: [18.5, 16, 3],
    pins: [pin('IN1', 'in'), pin('IN2', 'in'), pin('IN3', 'in'), pin('IN4', 'in'), pin('VCC', 'pwr', 'VCC (VM)'), pin('GND', 'gnd'), pin('OUT1', 'mot'), pin('OUT2', 'mot'), pin('OUT3', 'mot'), pin('OUT4', 'mot'), pin('EEP', 'ctl', 'EEP (sleep)'), pin('ULT', 'out', 'ULT (fault)')],
    headers: [{ side: 'left', pins: ['ULT', 'OUT1', 'OUT2', 'OUT3', 'OUT4', 'EEP'] }, { side: 'right', pins: ['VCC', 'GND', 'IN1', 'IN2', 'IN3', 'IN4'] }], props: { eepJumper: true }, edit: [{ k: 'eepJumper', label: 'EEP jumper (enabled)', kind: 'bool' }] },
  { type: 'a4988', name: 'A4988 stepper driver', group: 'Motor drivers', kw: 'a4988 pololu stepper driver step dir microstep nema17', desc: 'Bipolar stepper driver, 8–35 V, up to 2 A per coil with cooling. STEP/DIR interface, up to 1/16 microstepping (MS1–MS3). Tie RST to SLP.', size: [20.3, 15.2, 10],
    pins: [pin('EN', 'in', 'EN (low = on)'), pin('MS1', 'in'), pin('MS2', 'in'), pin('MS3', 'in'), pin('RST', 'in'), pin('SLP', 'in'), pin('STEP', 'in'), pin('DIR', 'in'), pin('VMOT', 'pwr'), pin('GND1', 'gnd', 'GND'), pin('2B', 'mot'), pin('2A', 'mot'), pin('1A', 'mot'), pin('1B', 'mot'), pin('VDD', 'pwr'), pin('GND2', 'gnd', 'GND')],
    headers: [{ side: 'left', pins: ['EN', 'MS1', 'MS2', 'MS3', 'RST', 'SLP', 'STEP', 'DIR'] }, { side: 'right', pins: ['VMOT', 'GND1', '2B', '2A', '1A', '1B', 'VDD', 'GND2'] }], internal: [['GND1', 'GND2']],
    props: { currentLimit: 1.0 }, edit: [{ k: 'currentLimit', label: 'Current limit (A per coil)', kind: 'number', min: 0.1, max: 2, step: 0.1 }] },
  { type: 'drv8825', name: 'DRV8825 stepper driver', group: 'Motor drivers', kw: 'drv8825 stepper driver step dir microstep 32 nema17', desc: 'Bipolar stepper driver, 8.2–45 V, up to 2.2 A per coil, 1/32 microstepping (M0–M2). Pin-compatible with the A4988.', size: [20.3, 15.2, 10],
    pins: [pin('EN', 'in', 'EN (low = on)'), pin('M0', 'in'), pin('M1', 'in'), pin('M2', 'in'), pin('RST', 'in'), pin('SLP', 'in'), pin('STEP', 'in'), pin('DIR', 'in'), pin('VMOT', 'pwr'), pin('GND1', 'gnd', 'GND MOT'), pin('B2', 'mot'), pin('B1', 'mot'), pin('A1', 'mot'), pin('A2', 'mot'), pin('FLT', 'out', 'FAULT'), pin('GND2', 'gnd', 'GND LOGIC')],
    headers: [{ side: 'left', pins: ['EN', 'M0', 'M1', 'M2', 'RST', 'SLP', 'STEP', 'DIR'] }, { side: 'right', pins: ['VMOT', 'GND1', 'B2', 'B1', 'A1', 'A2', 'FLT', 'GND2'] }], internal: [['GND1', 'GND2']],
    props: { currentLimit: 1.2 }, edit: [{ k: 'currentLimit', label: 'Current limit (A per coil)', kind: 'number', min: 0.1, max: 2.2, step: 0.1 }] },
  { type: 'uln2003', name: 'ULN2003 stepper driver board', group: 'Motor drivers', kw: 'uln2003 darlington stepper driver 28byj-48 board', desc: 'Seven Darlington low-side switches with LEDs, made for the 28BYJ-48. 5–12 V motor supply, IN1–IN4 from the microcontroller.', size: [35, 32, 15],
    pins: [pin('IN1', 'in'), pin('IN2', 'in'), pin('IN3', 'in'), pin('IN4', 'in'), pin('VCC', 'pwr', '+ (5–12V)'), pin('GND', 'gnd', '−'), pin('OUTA', 'mot', 'Motor A'), pin('OUTB', 'mot', 'Motor B'), pin('OUTC', 'mot', 'Motor C'), pin('OUTD', 'mot', 'Motor D'), pin('OUTCOM', 'pwr', 'Motor +')],
    headers: [{ side: 'left', pins: ['IN1', 'IN2', 'IN3', 'IN4'] }, { side: 'bottom', pins: ['GND', 'VCC'] }, { side: 'top', pins: ['OUTA', 'OUTB', 'OUTC', 'OUTD', 'OUTCOM'] }], internal: [['VCC', 'OUTCOM']] },
  { type: 'pca9685', name: 'PCA9685 16-channel servo driver', group: 'Motor drivers', kw: 'pca9685 servo driver 16 channel i2c pwm adafruit', desc: 'I2C (address 0x40) 12-bit PWM for 16 servos. Logic VCC 3.3–5 V; servos get their own supply on the V+ terminal.', size: [62.5, 25.4, 12],
    pins: [pin('GND', 'gnd'), pin('OE', 'in', 'OE (low = on)'), pin('SCL', 'i2c'), pin('SDA', 'i2c'), pin('VCC', 'pwr'), pin('V+', 'pwr', 'V+ servo'), pin('TV+', 'pwr', 'V+ terminal'), pin('TGND', 'gnd', 'GND terminal'), ...PCA_CH],
    headers: [{ side: 'left', pins: ['GND', 'OE', 'SCL', 'SDA', 'VCC', 'V+'] }, { side: 'top', pins: ['TV+', 'TGND'] }, { side: 'bottom', pins: PCA_CH.map(p => p.id) }],
    internal: [['GND', 'TGND', ...PCA_CH.filter(p => p.id.startsWith('GND')).map(p => p.id)], ['V+', 'TV+', ...PCA_CH.filter(p => p.id.startsWith('V+')).map(p => p.id)]],
    props: { address: 0x40 }, edit: [{ k: 'address', label: 'I2C address', kind: 'select', opts: [0x40, 0x41, 0x42, 0x44, 0x48], f: v => '0x' + v.toString(16) }] },
  { type: 'relay_1ch', name: 'Relay module (1 channel, 5 V)', group: 'Motor drivers', kw: 'relay module 5v songle 1 channel switch mains', desc: 'Opto-isolated 5 V relay switching up to 10 A. Most boards switch on when IN is LOW (jumper selectable).', size: [50, 26, 18.5],
    pins: [pin('DC+', 'pwr', 'DC+ / VCC'), pin('DC-', 'gnd', 'DC− / GND'), pin('IN', 'in'), pin('COM', 'mot'), pin('NO', 'mot'), pin('NC', 'mot')],
    headers: [{ side: 'left', pins: ['DC+', 'DC-', 'IN'] }, { side: 'right', pins: ['NO', 'COM', 'NC'] }], props: { activeLow: true }, edit: [{ k: 'activeLow', label: 'Trigger', kind: 'select', opts: [true, false], f: v => (v ? 'Low level' : 'High level') }] },
  { type: 'mosfet_irf520', name: 'IRF520 MOSFET module', group: 'Motor drivers', kw: 'irf520 mosfet module switch pwm led strip pump', desc: 'Low-side MOSFET switch for loads up to 24 V. Note: the IRF520 is not logic-level: at 5 V gate it passes only ~1 A, at 3.3 V almost nothing.', size: [33, 24, 15],
    pins: [pin('SIG', 'pwm'), pin('VCC', 'pwr', 'VCC (unused)'), pin('GND', 'gnd'), pin('VIN', 'pwr', 'VIN (load +)'), pin('GNDP', 'gnd', 'GND (load)'), pin('V+', 'mot', 'V+ out'), pin('V-', 'mot', 'V− out')],
    headers: [{ side: 'left', pins: ['SIG', 'VCC', 'GND'] }, { side: 'right', pins: ['V+', 'V-', 'VIN', 'GNDP'] }], internal: [['GND', 'GNDP'], ['VIN', 'V+']] },
];

// ---------- sensors ----------
const SENSORS = [
  { type: 'mpu6050', name: 'MPU6050 accelerometer + gyro (GY-521)', group: 'Sensors', kw: 'mpu6050 gy-521 imu accelerometer gyroscope i2c tilt balance 6 axis', desc: '3-axis accelerometer and gyroscope on I2C (0x68, or 0x69 with AD0 high). Onboard 3.3 V regulator: power from 3.3–5 V.', size: [21, 16, 3],
    pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('SCL', 'i2c'), pin('SDA', 'i2c'), pin('XDA', 'i2c'), pin('XCL', 'i2c'), pin('AD0', 'in'), pin('INT', 'out')], headers: [{ side: 'bottom', pins: ['VCC', 'GND', 'SCL', 'SDA', 'XDA', 'XCL', 'AD0', 'INT'] }] },
  { type: 'hcsr04', name: 'HC-SR04 ultrasonic distance sensor', group: 'Sensors', kw: 'hc-sr04 hcsr04 ultrasonic sonar distance ping range', desc: '2–400 cm. A 10 µs pulse on TRIG sends a 40 kHz burst; ECHO stays high for the round trip (58 µs per cm). 5 V part: ECHO is 5 V.', size: [45, 20, 15],
    pins: [pin('VCC', 'pwr'), pin('TRIG', 'in'), pin('ECHO', 'out'), pin('GND', 'gnd')], headers: [{ side: 'bottom', pins: ['VCC', 'TRIG', 'ECHO', 'GND'] }] },
  { type: 'ir_line', name: 'TCRT5000 line sensor module', group: 'Sensors', kw: 'tcrt5000 ir line follower reflective sensor black white', desc: 'IR reflectance sensor: DO goes LOW over a white (reflective) surface and HIGH over a black line; AO gives the raw level. Threshold set by the trimmer.', size: [32, 14, 10],
    pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('DO', 'out'), pin('AO', 'an')], headers: [{ side: 'left', pins: ['VCC', 'GND', 'DO', 'AO'] }] },
  { type: 'ir_obstacle', name: 'IR obstacle sensor (FC-51)', group: 'Sensors', kw: 'fc-51 ir obstacle avoidance proximity infrared', desc: 'OUT goes LOW when something is 2–30 cm in front (adjustable).', size: [31, 14, 7], pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('OUT', 'out')], headers: [{ side: 'left', pins: ['OUT', 'GND', 'VCC'] }] },
  { type: 'pot', name: 'Potentiometer (10 kΩ)', group: 'Input', kw: 'potentiometer pot knob variable resistor 10k analog dial', desc: 'Rotary knob: the wiper (W) gives a voltage between the two ends. Classic way to steer a servo by hand.', size: [17, 20, 25],
    pins: [pin('1', 'pwr', '1 (end)'), pin('W', 'an', 'Wiper'), pin('2', 'gnd', '3 (end)')], headers: [{ side: 'bottom', pins: ['1', 'W', '2'] }], props: { R: 10000 }, edit: [{ k: 'R', label: 'Resistance', kind: 'select', opts: [1000, 5000, 10000, 50000, 100000], f: v => (v >= 1000 ? v / 1000 + ' kΩ' : v + ' Ω') }] },
  { type: 'slide_pot', name: 'Slide potentiometer (10 kΩ)', group: 'Input', kw: 'slide potentiometer fader linear slider', desc: 'Linear fader: the wiper (W) gives a voltage proportional to the slider position.', size: [75, 22, 18], pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('W', 'an', 'OTA (wiper)')], headers: [{ side: 'left', pins: ['VCC', 'GND', 'W'] }] },
  { type: 'joystick', name: 'Analog joystick (KY-023)', group: 'Input', kw: 'joystick ky-023 thumbstick analog xy ps2', desc: 'Two 10 kΩ pots (X, Y) centred at half supply, plus a push switch (SW) to GND (use INPUT_PULLUP).', size: [34, 26, 32],
    pins: [pin('GND', 'gnd'), pin('+5V', 'pwr', '+5V'), pin('VRx', 'an'), pin('VRy', 'an'), pin('SW', 'out')], headers: [{ side: 'left', pins: ['GND', '+5V', 'VRx', 'VRy', 'SW'] }] },
  { type: 'pushbutton', name: 'Push button', group: 'Input', kw: 'push button tactile switch momentary tact', desc: 'Momentary switch: connects A and B while pressed. Use INPUT_PULLUP and wire the other side to GND.', size: [12, 12, 8], pins: [pin('A', 'io'), pin('B', 'io')], headers: [{ side: 'bottom', pins: ['A', 'B'] }], props: { cap: 'red' }, edit: [{ k: 'cap', label: 'Cap colour', kind: 'select', opts: ['red', 'blue', 'yellow', 'green', 'black', 'white'] }] },
  { type: 'toggle_switch', name: 'Toggle switch (SPDT)', group: 'Input', kw: 'toggle switch spdt slide lever on off', desc: 'Lever switch: COM connects to A or B.', size: [13, 8, 20], pins: [pin('A', 'io'), pin('COM', 'io'), pin('B', 'io')], headers: [{ side: 'bottom', pins: ['A', 'COM', 'B'] }] },
  { type: 'limit_switch', name: 'Limit switch (micro switch)', group: 'Input', kw: 'limit switch micro switch endstop end stop lever', desc: 'Lever micro switch: COM–NO close when pressed, COM–NC open. Used as end stops on axes.', size: [20, 10, 15], pins: [pin('COM', 'io'), pin('NO', 'io'), pin('NC', 'io')], headers: [{ side: 'bottom', pins: ['COM', 'NO', 'NC'] }] },
  { type: 'encoder_ky040', name: 'Rotary encoder (KY-040)', group: 'Input', kw: 'rotary encoder ky-040 knob quadrature clk dt incremental', desc: '20 detents per turn, quadrature outputs CLK/DT (with pull-ups) and a push switch SW.', size: [32, 19, 30],
    pins: [pin('CLK', 'out'), pin('DT', 'out'), pin('SW', 'out'), pin('+', 'pwr'), pin('GND', 'gnd')], headers: [{ side: 'left', pins: ['CLK', 'DT', 'SW', '+', 'GND'] }] },
  { type: 'keypad_4x4', name: 'Keypad 4×4 (membrane)', group: 'Input', kw: 'keypad 4x4 membrane matrix keyboard 16 keys', desc: '16 keys in a 4 × 4 matrix: a pressed key connects its row to its column. Scan with the Keypad library.', size: [69, 76, 1],
    pins: [pin('R1', 'io'), pin('R2', 'io'), pin('R3', 'io'), pin('R4', 'io'), pin('C1', 'io'), pin('C2', 'io'), pin('C3', 'io'), pin('C4', 'io')], headers: [{ side: 'bottom', pins: ['R1', 'R2', 'R3', 'R4', 'C1', 'C2', 'C3', 'C4'] }] },
  { type: 'ldr_module', name: 'Light sensor module (LDR)', group: 'Sensors', kw: 'ldr photoresistor light sensor module brightness', desc: 'Photoresistor divider (AO, higher in the dark on most boards) plus a comparator output DO with a threshold trimmer.', size: [32, 14, 7],
    pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('DO', 'out'), pin('AO', 'an')], headers: [{ side: 'left', pins: ['VCC', 'GND', 'DO', 'AO'] }] },
  { type: 'dht11', name: 'DHT11 temperature & humidity', group: 'Sensors', kw: 'dht11 temperature humidity sensor single wire blue', desc: '0–50 °C (±2 °C), 20–90 % RH (±5 %). One-wire protocol, 1 reading per second. Module includes the pull-up.', size: [15.5, 12, 25],
    pins: [pin('VCC', 'pwr', '+'), pin('DATA', 'io', 'OUT'), pin('GND', 'gnd', '−')], headers: [{ side: 'bottom', pins: ['VCC', 'DATA', 'GND'] }] },
  { type: 'dht22', name: 'DHT22 / AM2302 temperature & humidity', group: 'Sensors', kw: 'dht22 am2302 temperature humidity sensor white accurate', desc: '−40–80 °C (±0.5 °C), 0–100 % RH (±2 %). One reading every 2 seconds.', size: [15.5, 7.7, 25],
    pins: [pin('VCC', 'pwr', '+'), pin('DATA', 'io', 'OUT'), pin('GND', 'gnd', '−')], headers: [{ side: 'bottom', pins: ['VCC', 'DATA', 'GND'] }] },
  { type: 'bmp280', name: 'BMP280 pressure & temperature', group: 'Sensors', kw: 'bmp280 barometer pressure altitude temperature i2c bosch', desc: 'Barometric pressure (±1 hPa) and temperature on I2C 0x76 (SDO low) or 0x77. 3.3 V part on most breakouts.', size: [11.5, 15, 3],
    pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('SCL', 'i2c'), pin('SDA', 'i2c'), pin('CSB', 'ctl'), pin('SDO', 'ctl')], headers: [{ side: 'bottom', pins: ['VCC', 'GND', 'SCL', 'SDA', 'CSB', 'SDO'] }] },
  { type: 'vl53l0x', name: 'VL53L0X laser distance (ToF)', group: 'Sensors', kw: 'vl53l0x tof time of flight laser distance lidar i2c', desc: 'Time-of-flight distance 30–1200 mm on I2C 0x29. Narrow beam, works on most surfaces.', size: [25, 10.7, 3],
    pins: [pin('VIN', 'pwr'), pin('GND', 'gnd'), pin('SCL', 'i2c'), pin('SDA', 'i2c'), pin('GPIO1', 'out'), pin('XSHUT', 'in')], headers: [{ side: 'bottom', pins: ['VIN', 'GND', 'SCL', 'SDA', 'GPIO1', 'XSHUT'] }] },
  { type: 'hx711', name: 'HX711 load-cell amplifier', group: 'Sensors', kw: 'hx711 load cell amplifier scale weight adc 24 bit', desc: '24-bit ADC for strain-gauge load cells. Two-wire interface (DT, SCK), gain 128 on channel A. 10 readings per second (80 with the RATE pad set HIGH).', size: [24, 16, 3],
    pins: [pin('E+', 'pwr'), pin('E-', 'gnd', 'E−'), pin('A-', 'an', 'A−'), pin('A+', 'an'), pin('B-', 'an', 'B−'), pin('B+', 'an'), pin('GND', 'gnd'), pin('DT', 'out', 'DT (DOUT)'), pin('SCK', 'in'), pin('VCC', 'pwr')],
    headers: [{ side: 'left', pins: ['E+', 'E-', 'A-', 'A+', 'B-', 'B+'] }, { side: 'right', pins: ['GND', 'DT', 'SCK', 'VCC'] }], internal: [['E-', 'GND']],
    props: { rate: 10 }, edit: [{ k: 'rate', label: 'RATE pad', kind: 'select', opts: [10, 80], f: v => (v === 80 ? 'HIGH: 80 readings/s' : 'LOW: 10 readings/s (usual)') }] },
  { type: 'load_cell', name: 'Load cell (5 kg bar)', group: 'Sensors', kw: 'load cell strain gauge weight scale 5kg bar', desc: 'Full-bridge strain gauge: ~1 mV/V at full load. Red E+, black E−, white A−, green A+.', size: [80, 12.7, 12.7],
    pins: [pin('RED', 'pwr', 'Red E+'), pin('BLK', 'gnd', 'Black E−'), pin('WHT', 'an', 'White A−'), pin('GRN', 'an', 'Green A+')], headers: [{ side: 'left', pins: ['RED', 'BLK', 'WHT', 'GRN'] }], props: { capacityKg: 5 }, edit: [{ k: 'capacityKg', label: 'Capacity', kind: 'select', opts: [1, 5, 10, 20], f: v => v + ' kg' }] },
  { type: 'hall_a3144', name: 'Hall sensor module (A3144)', group: 'Sensors', kw: 'hall effect a3144 magnet sensor switch', desc: 'Digital Hall switch: DO goes LOW near a magnet’s south pole.', size: [32, 14, 7], pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('DO', 'out')], headers: [{ side: 'left', pins: ['DO', 'VCC', 'GND'] }] },
  { type: 'pir', name: 'PIR motion sensor (HC-SR501)', group: 'Sensors', kw: 'pir hc-sr501 motion sensor infrared presence', desc: 'OUT goes HIGH (3.3 V) for a few seconds when a person moves within ~7 m. Needs 5–20 V supply.', size: [32, 24, 25], pins: [pin('VCC', 'pwr'), pin('OUT', 'out'), pin('GND', 'gnd')], headers: [{ side: 'bottom', pins: ['VCC', 'OUT', 'GND'] }] },
  { type: 'acs712', name: 'ACS712 current sensor (5 A)', group: 'Sensors', kw: 'acs712 current sensor hall 5a 20a 30a analog', desc: 'Measures current through IP+→IP− (isolated): OUT = VCC/2 + 185 mV/A (5 A version).', size: [31, 13, 10],
    pins: [pin('VCC', 'pwr'), pin('OUT', 'an'), pin('GND', 'gnd'), pin('IP+', 'mot', 'IP+'), pin('IP-', 'mot', 'IP−')], headers: [{ side: 'left', pins: ['VCC', 'OUT', 'GND'] }, { side: 'right', pins: ['IP+', 'IP-'] }], props: { range: 5 }, edit: [{ k: 'range', label: 'Version', kind: 'select', opts: [5, 20, 30], f: v => v + ' A' }] },
  { type: 'ina219', name: 'INA219 current & power monitor', group: 'Sensors', kw: 'ina219 current voltage power monitor i2c shunt battery', desc: 'High-side current (0.1 Ω shunt, ±3.2 A) and bus voltage (0–26 V) over I2C 0x40.', size: [25.5, 22.5, 3],
    pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('SCL', 'i2c'), pin('SDA', 'i2c'), pin('VIN+', 'mot', 'Vin+'), pin('VIN-', 'mot', 'Vin−')], headers: [{ side: 'bottom', pins: ['VCC', 'GND', 'SCL', 'SDA', 'VIN-', 'VIN+'] }], props: { address: 0x40 }, edit: [{ k: 'address', label: 'I2C address', kind: 'select', opts: [0x40, 0x41, 0x44, 0x45], f: v => '0x' + v.toString(16) }] },
  { type: 'touch_ttp223', name: 'Touch sensor (TTP223)', group: 'Input', kw: 'ttp223 capacitive touch sensor button pad', desc: 'Capacitive touch pad: SIG goes HIGH while touched (default mode). 2–5.5 V.', size: [24, 15, 3], pins: [pin('GND', 'gnd'), pin('VCC', 'pwr'), pin('SIG', 'out', 'I/O')], headers: [{ side: 'bottom', pins: ['GND', 'VCC', 'SIG'] }] },
  { type: 'tilt_sw520d', name: 'Tilt switch module (SW-520D)', group: 'Sensors', kw: 'tilt switch sw-520d ball vibration orientation', desc: 'Ball switch: DO is LOW when upright, HIGH when tipped more than ~45°.', size: [32, 14, 10], pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('DO', 'out')], headers: [{ side: 'left', pins: ['VCC', 'GND', 'DO'] }] },
  { type: 'sound_ky038', name: 'Sound sensor (KY-038)', group: 'Sensors', kw: 'sound sensor microphone ky-038 clap noise level', desc: 'Electret microphone with an amplifier: AO follows the sound level, DO goes HIGH above the trimmer threshold (a clap).', size: [40, 15, 8], pins: [pin('AO', 'an'), pin('GND', 'gnd'), pin('+', 'pwr'), pin('DO', 'out')], headers: [{ side: 'left', pins: ['AO', 'GND', '+', 'DO'] }] },
  { type: 'soil_moisture', name: 'Soil moisture sensor', group: 'Sensors', kw: 'soil moisture sensor hygrometer plant water capacitive', desc: 'Probe in the soil: AO is high when dry and drops as the soil gets wetter; DO switches at the trimmer threshold.', size: [60, 20, 5], pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('DO', 'out'), pin('AO', 'an')], headers: [{ side: 'left', pins: ['VCC', 'GND', 'DO', 'AO'] }] },
  { type: 'water_level', name: 'Water level sensor', group: 'Sensors', kw: 'water level sensor rain depth liquid', desc: 'Exposed traces: S rises with the depth of water on the board (0–40 mm).', size: [20, 62, 5], pins: [pin('S', 'an'), pin('+', 'pwr'), pin('-', 'gnd', '−')], headers: [{ side: 'top', pins: ['S', '+', '-'] }] },
  { type: 'mq2', name: 'Gas sensor (MQ-2)', group: 'Sensors', kw: 'mq2 mq-2 gas smoke lpg sensor', desc: 'Heated gas sensor for smoke/LPG: AO rises with gas concentration. The heater draws ~150 mA at 5 V and needs a minute to warm up.', size: [32, 22, 27], pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('DO', 'out'), pin('AO', 'an')], headers: [{ side: 'left', pins: ['VCC', 'GND', 'DO', 'AO'] }] },
  { type: 'flame', name: 'Flame sensor (IR)', group: 'Sensors', kw: 'flame fire sensor infrared ir detector', desc: 'IR photodiode tuned to flame light: DO goes LOW when a flame is in view (up to ~80 cm).', size: [32, 14, 10], pins: [pin('AO', 'an'), pin('GND', 'gnd'), pin('VCC', 'pwr'), pin('DO', 'out')], headers: [{ side: 'left', pins: ['AO', 'GND', 'VCC', 'DO'] }] },
  { type: 'ir_receiver', name: 'IR receiver (VS1838B) + remote', group: 'Input', kw: 'ir infrared receiver remote control vs1838b nec irremote tv', desc: '38 kHz IR receiver: decodes NEC codes from the 21-key remote with the IRremote library. Output idles HIGH.', size: [20, 15, 12], pins: [pin('S', 'out', 'Signal'), pin('VCC', 'pwr', '+'), pin('GND', 'gnd', '−')], headers: [{ side: 'bottom', pins: ['S', 'VCC', 'GND'] }] },
  { type: 'ds18b20', name: 'DS18B20 temperature probe', group: 'Sensors', kw: 'ds18b20 onewire one wire temperature probe waterproof dallas', desc: 'Digital thermometer on the 1-Wire bus (−55 to 125 °C, ±0.5 °C). Needs a 4.7 kΩ pull-up from DATA to VDD.', size: [6, 50, 6], pins: [pin('GND', 'gnd', 'Black GND'), pin('DQ', 'io', 'Yellow DATA'), pin('VDD', 'pwr', 'Red VDD')], headers: [{ side: 'top', pins: ['GND', 'DQ', 'VDD'] }] },
  { type: 'lm35', name: 'LM35 temperature sensor', group: 'Sensors', kw: 'lm35 analog temperature sensor to-92 10mv', desc: 'Analog: 10 mV per °C (250 mV at 25 °C). Needs 4–30 V supply. Flat face towards you: +VS, VOUT, GND.', size: [5, 4, 5], pins: [pin('VS', 'pwr', '+VS'), pin('VOUT', 'an'), pin('GND', 'gnd')], headers: [{ side: 'bottom', pins: ['VS', 'VOUT', 'GND'] }] },
  { type: 'fsr402', name: 'Force sensor (FSR 402)', group: 'Sensors', kw: 'fsr force sensitive resistor pressure grip touch', desc: 'Resistance drops from >1 MΩ to ~200 Ω as you press (0.2–20 N). Use with a 10 kΩ resistor as a divider.', size: [18, 60, 1], pins: [pin('1', 'io'), pin('2', 'io')], headers: [{ side: 'bottom', pins: ['1', '2'] }] },
];

// ---------- displays, LEDs and sound ----------
const DISPLAYS = [
  { type: 'oled_ssd1306', name: 'OLED 0.96" 128×64 (SSD1306, I2C)', group: 'Displays & LEDs', kw: 'oled ssd1306 0.96 128x64 i2c display screen monochrome', desc: 'Monochrome OLED on I2C 0x3C. Works from 3.3–5 V. Use Adafruit_SSD1306 + Adafruit_GFX.', size: [27.3, 27.8, 4],
    pins: [pin('GND', 'gnd'), pin('VCC', 'pwr'), pin('SCL', 'i2c'), pin('SDA', 'i2c')], headers: [{ side: 'top', pins: ['GND', 'VCC', 'SCL', 'SDA'] }], props: { height: 64, address: 0x3c, color: 'white' },
    edit: [{ k: 'height', label: 'Size', kind: 'select', opts: [64, 32], f: v => `128 × ${v}` }, { k: 'address', label: 'I2C address', kind: 'select', opts: [0x3c, 0x3d], f: v => '0x' + v.toString(16) }, { k: 'color', label: 'Colour', kind: 'select', opts: ['white', 'blue', 'yellow-blue'] }] },
  { type: 'lcd_i2c', name: 'LCD 16×2 with I2C backpack', group: 'Displays & LEDs', kw: 'lcd 1602 16x2 2004 20x4 i2c pcf8574 character display hd44780 liquidcrystal', desc: 'HD44780 character LCD driven through a PCF8574 I2C backpack (0x27 or 0x3F). Needs 5 V. Contrast trimmer on the back.', size: [80, 36, 20],
    pins: [pin('GND', 'gnd'), pin('VCC', 'pwr'), pin('SDA', 'i2c'), pin('SCL', 'i2c')], headers: [{ side: 'left', pins: ['GND', 'VCC', 'SDA', 'SCL'] }], props: { size: '16x2', address: 0x27 },
    edit: [{ k: 'size', label: 'Size', kind: 'select', opts: ['16x2', '20x4'] }, { k: 'address', label: 'I2C address', kind: 'select', opts: [0x27, 0x3f], f: v => '0x' + v.toString(16) }] },
  { type: 'tm1637', name: '4-digit display (TM1637)', group: 'Displays & LEDs', kw: 'tm1637 4 digit 7 segment display clock colon', desc: '4-digit 7-segment display with colon, two-wire interface (CLK, DIO). Use the TM1637Display library.', size: [42, 24, 12],
    pins: [pin('CLK', 'in'), pin('DIO', 'io'), pin('VCC', 'pwr'), pin('GND', 'gnd')], headers: [{ side: 'right', pins: ['CLK', 'DIO', 'VCC', 'GND'] }] },
  { type: 'max7219_matrix', name: '8×8 LED matrix (MAX7219)', group: 'Displays & LEDs', kw: 'max7219 8x8 led matrix dot display spi ledcontrol', desc: 'Red 8 × 8 dot matrix with a MAX7219 driver (DIN, CS, CLK). Use the LedControl library.', size: [32, 32, 15],
    pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('DIN', 'in'), pin('CS', 'in'), pin('CLK', 'in')], headers: [{ side: 'bottom', pins: ['VCC', 'GND', 'DIN', 'CS', 'CLK'] }] },
  { type: 'ws2812_strip', name: 'WS2812B RGB LEDs (NeoPixel)', group: 'Displays & LEDs', kw: 'ws2812 ws2812b neopixel addressable rgb led strip ring', desc: 'Addressable RGB LEDs on one data wire (DIN), 5 V, up to 60 mA per LED at full white. Use Adafruit_NeoPixel or FastLED.', size: [80, 10, 3],
    pins: [pin('5V', 'pwr', '+5V'), pin('DIN', 'in'), pin('GND', 'gnd')], headers: [{ side: 'left', pins: ['5V', 'DIN', 'GND'] }], props: { count: 8, shape: 'strip' },
    edit: [{ k: 'count', label: 'LEDs', kind: 'select', opts: [1, 8, 12, 16, 24, 30, 60] }, { k: 'shape', label: 'Shape', kind: 'select', opts: ['strip', 'ring'] }] },
  { type: 'led', name: 'LED (5 mm)', group: 'Displays & LEDs', kw: 'led light emitting diode 5mm indicator red green blue yellow white', desc: 'Long leg (A, anode) to + through a resistor (220–1 kΩ), short leg (K) to GND. ~2 V (red) to 3 V (blue/white) forward voltage, 20 mA max.', size: [5, 5, 9],
    pins: [pin('A', 'io', 'Anode (+, long)'), pin('K', 'gnd', 'Cathode (−)')], headers: [{ side: 'bottom', pins: ['A', 'K'] }], props: { color: 'red' }, edit: [{ k: 'color', label: 'Colour', kind: 'select', opts: ['red', 'green', 'blue', 'yellow', 'white', 'orange'] }] },
  { type: 'rgb_led', name: 'RGB LED module (common cathode)', group: 'Displays & LEDs', kw: 'rgb led ky-016 common cathode color mixing', desc: 'Three LEDs in one (with series resistors on the module). Drive R, G, B with PWM.', size: [19, 15, 10],
    pins: [pin('R', 'pwm'), pin('G', 'pwm'), pin('B', 'pwm'), pin('GND', 'gnd', '−')], headers: [{ side: 'bottom', pins: ['B', 'G', 'R', 'GND'] }] },
  { type: 'lcd_parallel', name: 'LCD 16×2 (parallel, HD44780)', group: 'Displays & LEDs', kw: 'lcd 1602 16x2 parallel hd44780 liquidcrystal character display', desc: 'The classic character LCD wired directly: RS, E and D4–D7 for 4-bit mode, RW to GND, a 10 kΩ pot on V0 for contrast, A/K for the backlight (through ~220 Ω).', size: [80, 36, 12],
    pins: [pin('VSS', 'gnd'), pin('VDD', 'pwr'), pin('V0', 'an', 'V0 contrast'), pin('RS', 'in'), pin('RW', 'in'), pin('E', 'in'), pin('D0', 'io'), pin('D1', 'io'), pin('D2', 'io'), pin('D3', 'io'), pin('D4', 'io'), pin('D5', 'io'), pin('D6', 'io'), pin('D7', 'io'), pin('A', 'pwr', 'A (LED+)'), pin('K', 'gnd', 'K (LED−)')],
    headers: [{ side: 'top', pins: ['VSS', 'VDD', 'V0', 'RS', 'RW', 'E', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A', 'K'] }] },
  { type: 'laser_ky008', name: 'Laser module (KY-008)', group: 'Displays & LEDs', kw: 'laser diode module ky-008 red dot pointer', desc: '5 mW red laser diode with its resistor: drive S HIGH to switch it on (~30 mA).', size: [24, 15, 8], pins: [pin('S', 'in'), pin('VCC', 'nc', 'middle (unused)'), pin('-', 'gnd', '−')], headers: [{ side: 'bottom', pins: ['S', 'VCC', '-'] }] },
  { type: 'buzzer_active', name: 'Active buzzer (5 V)', group: 'Displays & LEDs', kw: 'active buzzer beeper alarm sound 5v', desc: 'Beeps at ~2.3 kHz whenever powered: just drive + HIGH.', size: [12, 12, 9.5], pins: [pin('+', 'in'), pin('-', 'gnd', '−')], headers: [{ side: 'bottom', pins: ['+', '-'] }] },
  { type: 'buzzer_passive', name: 'Passive buzzer', group: 'Displays & LEDs', kw: 'passive buzzer piezo speaker tone melody', desc: 'Needs a square wave: play notes with tone(pin, frequency).', size: [12, 12, 8], pins: [pin('+', 'in'), pin('-', 'gnd', '−')], headers: [{ side: 'bottom', pins: ['+', '-'] }] },
];

// ---------- power ----------
const PLUSMINUS = [pin('+', 'pwr'), pin('-', 'gnd', '−')];
const POWER = [
  { type: 'battery_9v', name: '9 V battery', group: 'Power', kw: '9v battery pp3 alkaline', desc: 'Alkaline 9 V (~500 mAh), internal resistance ~1.5–2 Ω: fine for an Arduino, far too weak for motors and servos.', size: [26.5, 17.5, 48.5], pins: PLUSMINUS, headers: [{ side: 'top', pins: ['+', '-'] }], power: true },
  { type: 'battery_aa4', name: '4 × AA battery holder (6 V)', group: 'Power', kw: 'aa battery holder 4xaa 6v pack switch', desc: 'Four alkaline AA cells: 6 V fresh, ~4.8 V flat, ~2000 mAh, ~0.6 Ω. A common servo/motor supply for small robots.', size: [62, 58, 15], pins: PLUSMINUS, headers: [{ side: 'top', pins: ['+', '-'] }], power: true },
  { type: 'cell_18650', name: '18650 Li-ion cell + holder', group: 'Power', kw: '18650 lithium li-ion cell battery 3.7v holder', desc: 'One Li-ion cell: 4.2 V full, 3.7 V nominal, 3.0 V empty, ~2600 mAh, up to ~10 A. Charge with a TP4056.', size: [77, 21, 20], pins: PLUSMINUS, headers: [{ side: 'left', pins: ['+', '-'] }], power: true, props: { charge: 0.9 }, edit: [{ k: 'charge', label: 'State of charge', kind: 'number', min: 0, max: 1, step: 0.05 }] },
  { type: 'pack_18650_2s', name: '2 × 18650 pack (7.4 V)', group: 'Power', kw: '2s 18650 battery pack 7.4v 8.4v holder lithium', desc: 'Two Li-ion cells in series: 8.4 V full, 7.4 V nominal, 6 V empty. Feeds a buck converter or an L298N.', size: [77, 42, 20], pins: PLUSMINUS, headers: [{ side: 'left', pins: ['+', '-'] }], power: true, props: { charge: 0.9 }, edit: [{ k: 'charge', label: 'State of charge', kind: 'number', min: 0, max: 1, step: 0.05 }] },
  { type: 'lipo_2s', name: 'LiPo 2S 7.4 V 2200 mAh', group: 'Power', kw: 'lipo 2s 7.4v 2200mah rc battery xt60', desc: 'RC LiPo: 8.4 V full, very low internal resistance (~20 mΩ), 25C (55 A). Never discharge below 6.0 V.', size: [105, 34, 18], pins: PLUSMINUS, headers: [{ side: 'left', pins: ['+', '-'] }], power: true, props: { charge: 0.9 }, edit: [{ k: 'charge', label: 'State of charge', kind: 'number', min: 0, max: 1, step: 0.05 }] },
  { type: 'lipo_3s', name: 'LiPo 3S 11.1 V 2200 mAh', group: 'Power', kw: 'lipo 3s 11.1v 12v 2200mah rc battery xt60', desc: '12.6 V full, 11.1 V nominal, 9 V empty. For 12 V motors and steppers.', size: [105, 34, 25], pins: PLUSMINUS, headers: [{ side: 'left', pins: ['+', '-'] }], power: true, props: { charge: 0.9 }, edit: [{ k: 'charge', label: 'State of charge', kind: 'number', min: 0, max: 1, step: 0.05 }] },
  { type: 'tp4056', name: 'TP4056 Li-ion charger (with protection)', group: 'Power', kw: 'tp4056 lithium charger 18650 usb-c protection dw01 1a', desc: 'Charges one Li-ion cell at up to 1 A from USB (CC/CV to 4.2 V). The protected version cuts the load off below 2.5 V and above ~3 A.', size: [26, 17, 4],
    pins: [pin('IN+', 'pwr', 'IN+'), pin('IN-', 'gnd', 'IN−'), pin('B+', 'pwr', 'B+'), pin('B-', 'gnd', 'B−'), pin('OUT+', 'pwr', 'OUT+'), pin('OUT-', 'gnd', 'OUT−')],
    headers: [{ side: 'left', pins: ['IN+', 'IN-'] }, { side: 'right', pins: ['OUT+', 'B+', 'B-', 'OUT-'] }], internal: [['IN-', 'B-'], ['B+', 'OUT+']], power: true, props: { usb: true }, edit: [{ k: 'usb', label: 'USB-C charger plugged in', kind: 'bool' }] },
  { type: 'lm2596', name: 'LM2596 buck converter (adjustable)', group: 'Power', kw: 'lm2596 buck step down converter dc-dc regulator adjustable 3a', desc: 'Step-down switching regulator: 4.5–40 V in, 1.25–37 V out (set to 5 V here), 2 A continuous (3 A peak), ~85 % efficient.', size: [43, 21, 14],
    pins: [pin('IN+', 'pwr'), pin('IN-', 'gnd', 'IN−'), pin('OUT+', 'pwr'), pin('OUT-', 'gnd', 'OUT−')], headers: [{ side: 'left', pins: ['IN+', 'IN-'] }, { side: 'right', pins: ['OUT+', 'OUT-'] }], internal: [['IN-', 'OUT-']], power: true,
    props: { vout: 5 }, edit: [{ k: 'vout', label: 'Output voltage', kind: 'number', min: 1.25, max: 30, step: 0.05, unit: 'V' }] },
  { type: 'mt3608', name: 'MT3608 boost converter', group: 'Power', kw: 'mt3608 boost step up converter dc-dc', desc: 'Step-up: 2–24 V in, up to 28 V out (set to 5 V here), 2 A switch current (≈ 0.5–1 A output at 5 V from a Li-ion cell).', size: [36, 17, 6],
    pins: [pin('VIN+', 'pwr'), pin('VIN-', 'gnd', 'VIN−'), pin('VOUT+', 'pwr'), pin('VOUT-', 'gnd', 'VOUT−')], headers: [{ side: 'left', pins: ['VIN+', 'VIN-'] }, { side: 'right', pins: ['VOUT+', 'VOUT-'] }], internal: [['VIN-', 'VOUT-']], power: true,
    props: { vout: 5 }, edit: [{ k: 'vout', label: 'Output voltage', kind: 'number', min: 3, max: 28, step: 0.1, unit: 'V' }] },
  { type: 'ams1117', name: 'AMS1117 3.3 V regulator module', group: 'Power', kw: 'ams1117 3.3v ldo linear regulator', desc: 'Linear 3.3 V regulator, 4.5–12 V in, up to ~800 mA (it gets hot: power = (Vin − 3.3) × I).', size: [22, 11, 5],
    pins: [pin('VIN', 'pwr'), pin('GND', 'gnd'), pin('VOUT', 'pwr', '3.3V OUT')], headers: [{ side: 'left', pins: ['VIN', 'GND', 'VOUT'] }], power: true },
  { type: 'ubec', name: 'UBEC 5 V / 6 V 3 A', group: 'Power', kw: 'ubec bec 5v 6v 3a switching regulator servo power rc', desc: 'RC-style switching regulator: 6–23 V in, 5 V or 6 V out, 3 A continuous (5 A burst). The usual way to power several servos from a LiPo.', size: [40, 18, 8],
    pins: [pin('IN+', 'pwr', 'IN+ (red)'), pin('IN-', 'gnd', 'IN− (black)'), pin('OUT+', 'pwr', 'OUT+'), pin('OUT-', 'gnd', 'OUT−')], headers: [{ side: 'left', pins: ['IN+', 'IN-'] }, { side: 'right', pins: ['OUT+', 'OUT-'] }], internal: [['IN-', 'OUT-']], power: true,
    props: { vout: 5 }, edit: [{ k: 'vout', label: 'Output', kind: 'select', opts: [5, 6], f: v => v + ' V' }] },
  { type: 'psu_5v', name: '5 V 10 A power supply', group: 'Power', kw: 'power supply 5v 10a smps mains adapter brick led strip', desc: 'Mains switching supply: 5.0 V regulated, 10 A. Plenty for 6 high-torque servos or LED strips.', size: [110, 78, 36], pins: [pin('V+', 'pwr'), pin('V-', 'gnd', 'V−')], headers: [{ side: 'right', pins: ['V+', 'V-'] }], power: true, props: { amps: 10 }, edit: [{ k: 'amps', label: 'Rating', kind: 'select', opts: [2, 3, 5, 10, 20], f: v => `5 V ${v} A` }] },
  { type: 'bench_psu', name: 'Bench power supply', group: 'Power', kw: 'bench power supply lab adjustable current limit cc cv', desc: 'Adjustable 0–30 V with a current limit: drops the voltage instead of letting the current run away.', size: [130, 95, 60], pins: [pin('+', 'pwr'), pin('-', 'gnd', '−')], headers: [{ side: 'bottom', pins: ['+', '-'] }], power: true,
    props: { volts: 6, amps: 3 }, edit: [{ k: 'volts', label: 'Voltage', kind: 'number', min: 0, max: 30, step: 0.1, unit: 'V' }, { k: 'amps', label: 'Current limit', kind: 'number', min: 0.05, max: 5, step: 0.05, unit: 'A' }] },
  { type: 'power_switch', name: 'Power switch (rocker)', group: 'Power', kw: 'power switch rocker on off kcd1', desc: 'On/off switch rated 6 A: put it in the + lead of a battery.', size: [21, 15, 18], pins: [pin('A', 'pwr'), pin('B', 'pwr')], headers: [{ side: 'bottom', pins: ['A', 'B'] }], power: true, props: { on: true }, edit: [{ k: 'on', label: 'Switched on', kind: 'bool' }] },
];

// ---------- communication ----------
const COMMS = [
  { type: 'hc05', name: 'HC-05 Bluetooth serial module', group: 'Communication', kw: 'hc-05 hc05 bluetooth serial uart wireless phone app', desc: 'Classic Bluetooth serial link at 9600 baud: pair a phone and send text/joystick commands to your robot. RXD is 3.3 V: use a divider from a 5 V TX.', size: [44, 16, 5],
    pins: [pin('STATE', 'out'), pin('RXD', 'uart'), pin('TXD', 'uart'), pin('GND', 'gnd'), pin('VCC', 'pwr'), pin('EN', 'ctl')], headers: [{ side: 'bottom', pins: ['STATE', 'RXD', 'TXD', 'GND', 'VCC', 'EN'] }], props: { baud: 9600, name: 'HC-05', pin: '1234' }, edit: [{ k: 'baud', label: 'Baud rate', kind: 'select', opts: [9600, 38400, 115200] }, { k: 'name', label: 'Bluetooth name', kind: 'text' }, { k: 'pin', label: 'Pairing PIN', kind: 'text' }] },
  { type: 'hc06', name: 'HC-06 Bluetooth serial module', group: 'Communication', kw: 'hc-06 hc06 bluetooth serial slave uart wireless phone app', desc: 'Slave-only classic Bluetooth serial link (name "HC-06", PIN 1234, 9600 baud): always ready for a phone to pair. RXD is 3.3 V: use a divider from a 5 V TX. Not for iPhones (they only speak BLE).', size: [37, 16, 5],
    pins: [pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('TXD', 'uart'), pin('RXD', 'uart')], headers: [{ side: 'bottom', pins: ['VCC', 'GND', 'TXD', 'RXD'] }],
    props: { baud: 9600, name: 'HC-06', pin: '1234' }, edit: [{ k: 'baud', label: 'Baud rate', kind: 'select', opts: [9600, 38400, 115200] }, { k: 'name', label: 'Bluetooth name', kind: 'text' }, { k: 'pin', label: 'Pairing PIN', kind: 'text' }] },
  { type: 'hm10', name: 'HM-10 BLE module', group: 'Communication', kw: 'hm-10 hm10 ble bluetooth low energy 4.0 uart iphone android cc2541', desc: 'Bluetooth Low Energy serial bridge that works with iPhones and Android: it appears as "HMSoft" with service FFE0 and characteristic FFE1. 9600 baud; AT commands while no phone is connected. RXD is 3.3 V.', size: [43, 16, 5],
    pins: [pin('STATE', 'out'), pin('VCC', 'pwr'), pin('GND', 'gnd'), pin('TXD', 'uart'), pin('RXD', 'uart'), pin('BRK', 'in')], headers: [{ side: 'bottom', pins: ['STATE', 'VCC', 'GND', 'TXD', 'RXD', 'BRK'] }],
    props: { baud: 9600, name: 'HMSoft' }, edit: [{ k: 'baud', label: 'Baud rate', kind: 'select', opts: [9600, 19200, 38400, 57600, 115200] }, { k: 'name', label: 'BLE name', kind: 'text' }] },
];

// ---------- basic parts and wiring ----------
const BREADBOARD_HALF = (() => {
  // 400 points: 30 columns × rows a–e and f–j, plus two + and two − rails (25 holes each)
  const pins = [], internal = [];
  for (let c = 1; c <= 30; c++) {
    const top = [], bot = [];
    for (const r of 'abcde') { pins.push(pin(`${r}${c}`, 'io')); top.push(`${r}${c}`); }
    for (const r of 'fghij') { pins.push(pin(`${r}${c}`, 'io')); bot.push(`${r}${c}`); }
    internal.push(top, bot);
  }
  for (const rail of ['TP', 'TN', 'BP', 'BN']) {
    const ids = [];
    for (let i = 1; i <= 25; i++) { pins.push(pin(`${rail}${i}`, rail.endsWith('P') ? 'pwr' : 'gnd', `${rail.endsWith('P') ? '+' : '−'}${i}`)); ids.push(`${rail}${i}`); }
    internal.push(ids);
  }
  return { pins, internal };
})();
// Resistor values: the E12 series from 10 Ω to 1 MΩ plus the other values found in starter kits and divider recipes
// (200 Ω, 2 kΩ for a 1 kΩ + 2 kΩ 5 V → 3.3 V divider, 5.1 kΩ, 20 kΩ). A saved value that is not listed still shows.
const E12 = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82];
const RESISTOR_VALUES = [...[1, 10, 100, 1000, 10000].flatMap(d => E12.map(m => m * d)), 1e6, 200, 2000, 5100, 20000].sort((a, b) => a - b);
const fmtOhm = v => (v >= 1e6 ? `${+(v / 1e6).toFixed(2)} MΩ` : v >= 1000 ? `${+(v / 1000).toFixed(2)} kΩ` : `${+(+v).toFixed(2)} Ω`);
const BASIC = [
  { type: 'resistor', name: 'Resistor', group: 'Basic parts', kw: 'resistor ohm 220 330 1k 2k 10k pull-up divider e12', desc: 'Limits current: 220–330 Ω for LEDs, 10 kΩ for pull-ups, 1 kΩ + 2 kΩ to divide 5 V down to 3.3 V. ¼ W: keep V² / R below 0.25 W.', size: [10, 2.5, 2.5], pins: [pin('1', 'io'), pin('2', 'io')], headers: [{ side: 'left', pins: ['1'] }, { side: 'right', pins: ['2'] }],
    props: { R: 220 }, edit: [{ k: 'R', label: 'Resistance', kind: 'select', opts: RESISTOR_VALUES, f: fmtOhm }] },
  { type: 'capacitor', name: 'Electrolytic capacitor', group: 'Basic parts', kw: 'capacitor electrolytic 100uf 470uf 1000uf decoupling servo smoothing', desc: 'Smooths supply dips: put 470–1000 µF across a servo supply. Mind the polarity (− stripe).', size: [10, 10, 16], pins: [pin('+', 'pwr'), pin('-', 'gnd', '−')], headers: [{ side: 'bottom', pins: ['+', '-'] }],
    props: { C: 470e-6, V: 16 }, edit: [{ k: 'C', label: 'Capacitance', kind: 'select', opts: [10e-6, 100e-6, 470e-6, 1000e-6, 2200e-6], f: v => Math.round(v * 1e6) + ' µF' }, { k: 'V', label: 'Voltage rating', kind: 'select', opts: [6.3, 10, 16, 25, 35], f: v => v + ' V' }] },
  { type: 'diode', name: 'Diode (1N4007)', group: 'Basic parts', kw: 'diode 1n4007 1n5819 schottky flyback reverse polarity', desc: 'One-way valve for current: flyback protection across relay coils and motors, reverse-polarity protection.', size: [9, 3, 3], pins: [pin('A', 'io', 'Anode'), pin('K', 'io', 'Cathode (stripe)')], headers: [{ side: 'left', pins: ['A'] }, { side: 'right', pins: ['K'] }],
    props: { model: '1N4007' }, edit: [{ k: 'model', label: 'Type', kind: 'select', opts: ['1N4007', '1N5819'], f: v => (v === '1N5819' ? '1N5819 Schottky' : '1N4007 silicon') }] },
  { type: 'breadboard_half', name: 'Half breadboard (400 points)', group: 'Wiring', kw: 'breadboard half 400 points prototyping solderless', desc: '30 columns of 5 connected holes on each side of the gap, plus + and − rails top and bottom.', size: [82, 55, 8.5], pins: BREADBOARD_HALF.pins, internal: BREADBOARD_HALF.internal, wiring: true },
  { type: 'power_rail', name: 'Power distribution board', group: 'Wiring', kw: 'power distribution bus terminal block rail servo power hub', desc: 'Two bus bars with 8 screw terminals each: share one supply and one ground among many servos and modules.', size: [60, 30, 12],
    pins: [...range('V', 1, 8, 'pwr'), ...range('G', 1, 8, 'gnd')], headers: [{ side: 'top', pins: range('V', 1, 8).map(p => p.id) }, { side: 'bottom', pins: range('G', 1, 8).map(p => p.id) }], internal: [range('V', 1, 8).map(p => p.id), range('G', 1, 8).map(p => p.id)], wiring: true },
];

// ---------- robot kits (mechanical assemblies with actuators and sensors built in) ----------
// subs(props) → sub-devices the kit contains. Each sub is a full device of an ordinary module type whose pins are
// joined to the kit's pins by `map` (sub pin id → kit pin id). Sub-device id = `${kit.id}/${key}`.
// Sub pins not named in map stay internal and unconnected (e.g. a limit switch's NC).
const servoPins = prefix => [pin(`${prefix}_GND`, 'gnd', `${prefix} GND`), pin(`${prefix}_VCC`, 'pwr', `${prefix} V+`), pin(`${prefix}_SIG`, 'pwm', `${prefix} signal`)];
// Balance-bot motor choices as the inspector lists them (what each does for balancing)
const BALANCE_MOTOR = {
  motor_n20_enc: 'N20 1:100, 300 rpm (balances well)',
  motor_tt: 'TT 1:48, 200 rpm, 65 mm wheels (balances well)',
  motor_n20: 'N20 1:298, 100 rpm (too slow to balance)',
};
const KITS = [
  { type: 'arm_4dof', name: 'Robotic arm, 4 axes (base, shoulder, elbow, gripper)', group: 'Robot kits', kit: true,
    kw: 'robotic arm robot arm 4dof meArm gripper servo kinematics pick place',
    desc: 'Desktop arm with a rotating base, shoulder, elbow and a gear-driven gripper, one servo per axis. Choose the servos and link lengths; the sim checks the torque each joint needs.',
    size: [160, 160, 300],
    pins: [...servoPins('BASE'), ...servoPins('SHOULDER'), ...servoPins('ELBOW'), ...servoPins('GRIP')],
    headers: ['BASE', 'SHOULDER', 'ELBOW', 'GRIP'].map(j => ({ side: 'bottom', pins: [`${j}_GND`, `${j}_VCC`, `${j}_SIG`] })),
    joints: ['base', 'shoulder', 'elbow', 'grip'],
    subs: p => ['BASE', 'SHOULDER', 'ELBOW', 'GRIP'].map(j => ({ key: j, type: p['servo' + j[0] + j.slice(1).toLowerCase()], map: { GND: `${j}_GND`, VCC: `${j}_VCC`, SIG: `${j}_SIG` } })),
    props: { servoBase: 'servo_mg996r', servoShoulder: 'servo_mg996r', servoElbow: 'servo_mg996r', servoGrip: 'servo_sg90', h0: 70, l1: 105, l2: 100, l3: 70, material: 'pla', payload: 50 },
    edit: [
      ...['Base', 'Shoulder', 'Elbow', 'Grip'].map(j => ({ k: 'servo' + j, label: `${j} servo`, kind: 'select', opts: ['servo_sg90', 'servo_mg90s', 'servo_mg996r', 'servo_ds3218'] })),
      { k: 'h0', label: 'Base height (mm)', kind: 'number', min: 40, max: 150, step: 5 }, { k: 'l1', label: 'Upper arm (mm)', kind: 'number', min: 50, max: 250, step: 5 },
      { k: 'l2', label: 'Forearm (mm)', kind: 'number', min: 50, max: 250, step: 5 }, { k: 'l3', label: 'Gripper length (mm)', kind: 'number', min: 40, max: 120, step: 5 },
      { k: 'material', label: 'Links', kind: 'select', opts: ['pla', 'aluminium', 'acrylic'], f: v => ({ pla: '3D-printed PLA', aluminium: 'Aluminium brackets', acrylic: 'Laser-cut acrylic' })[v] },
      { k: 'payload', label: 'Payload (g)', kind: 'number', min: 0, max: 1000, step: 10 },
    ] },
  { type: 'arm_6dof', name: 'Robotic arm, 6 axes (with wrist pitch and roll)', group: 'Robot kits', kit: true,
    kw: 'robotic arm 6dof six axis wrist roll pitch mg996r aluminium',
    desc: 'The common aluminium 6-servo arm: base, shoulder, elbow, wrist pitch, wrist roll and gripper. Needs a strong 5–6 V supply (several amps).',
    size: [200, 200, 420],
    pins: [...servoPins('BASE'), ...servoPins('SHOULDER'), ...servoPins('ELBOW'), ...servoPins('WRIST'), ...servoPins('ROLL'), ...servoPins('GRIP')],
    headers: ['BASE', 'SHOULDER', 'ELBOW', 'WRIST', 'ROLL', 'GRIP'].map(j => ({ side: 'bottom', pins: [`${j}_GND`, `${j}_VCC`, `${j}_SIG`] })),
    joints: ['base', 'shoulder', 'elbow', 'wrist', 'roll', 'grip'],
    subs: p => ['BASE', 'SHOULDER', 'ELBOW', 'WRIST', 'ROLL', 'GRIP'].map(j => ({ key: j, type: p['servo' + j[0] + j.slice(1).toLowerCase()], map: { GND: `${j}_GND`, VCC: `${j}_VCC`, SIG: `${j}_SIG` } })),
    props: { servoBase: 'servo_mg996r', servoShoulder: 'servo_ds3218', servoElbow: 'servo_mg996r', servoWrist: 'servo_mg996r', servoRoll: 'servo_mg90s', servoGrip: 'servo_mg996r', h0: 90, l1: 105, l2: 98, l3: 150, material: 'aluminium', payload: 100 },
    edit: [
      ...['Base', 'Shoulder', 'Elbow', 'Wrist', 'Roll', 'Grip'].map(j => ({ k: 'servo' + j, label: `${j} servo`, kind: 'select', opts: ['servo_sg90', 'servo_mg90s', 'servo_mg996r', 'servo_ds3218'] })),
      { k: 'h0', label: 'Base height (mm)', kind: 'number', min: 40, max: 150, step: 5 }, { k: 'l1', label: 'Upper arm (mm)', kind: 'number', min: 50, max: 250, step: 5 },
      { k: 'l2', label: 'Forearm (mm)', kind: 'number', min: 50, max: 250, step: 5 }, { k: 'l3', label: 'Wrist to gripper tip (mm)', kind: 'number', min: 60, max: 200, step: 5 },
      { k: 'material', label: 'Links', kind: 'select', opts: ['pla', 'aluminium', 'acrylic'], f: v => ({ pla: '3D-printed PLA', aluminium: 'Aluminium brackets', acrylic: 'Laser-cut acrylic' })[v] },
      { k: 'payload', label: 'Payload (g)', kind: 'number', min: 0, max: 1500, step: 10 },
    ] },
  { type: 'car_2wd', name: 'Robot car, 2WD', group: 'Robot kits', kit: true,
    kw: 'robot car 2wd chassis differential drive tt motor obstacle avoiding line follower',
    desc: 'Acrylic chassis with two TT gear motors, 65 mm wheels and a caster. Optional front ultrasonic sensor and 3 line sensors underneath. Drives in the arena.',
    size: [200, 135, 70],
    pins: [pin('ML+', 'mot', 'Left motor +'), pin('ML-', 'mot', 'Left motor −'), pin('MR+', 'mot', 'Right motor +'), pin('MR-', 'mot', 'Right motor −'),
      pin('US_VCC', 'pwr', 'Sonar VCC'), pin('US_TRIG', 'in', 'Sonar TRIG'), pin('US_ECHO', 'out', 'Sonar ECHO'), pin('US_GND', 'gnd', 'Sonar GND'),
      pin('LS_VCC', 'pwr', 'Line sensors VCC'), pin('LS_GND', 'gnd', 'Line sensors GND'), pin('LS_L', 'out', 'Line left'), pin('LS_C', 'out', 'Line centre'), pin('LS_R', 'out', 'Line right')],
    headers: [{ side: 'left', pins: ['ML+', 'ML-'] }, { side: 'right', pins: ['MR+', 'MR-'] }, { side: 'top', pins: ['US_VCC', 'US_TRIG', 'US_ECHO', 'US_GND'] }, { side: 'bottom', pins: ['LS_VCC', 'LS_GND', 'LS_L', 'LS_C', 'LS_R'] }],
    subs: p => [{ key: 'ML', type: 'motor_tt', map: { 'M+': 'ML+', 'M-': 'ML-' } }, { key: 'MR', type: 'motor_tt', map: { 'M+': 'MR+', 'M-': 'MR-' } },
      ...(p.sonar ? [{ key: 'US', type: 'hcsr04', map: { VCC: 'US_VCC', TRIG: 'US_TRIG', ECHO: 'US_ECHO', GND: 'US_GND' } }] : []),
      ...(p.lineSensors ? ['L', 'C', 'R'].map(k => ({ key: 'LS' + k, type: 'ir_line', map: { VCC: 'LS_VCC', GND: 'LS_GND', DO: 'LS_' + k } })) : [])],
    props: { sonar: true, lineSensors: true, wheelD: 65, mass: 600 },
    edit: [{ k: 'sonar', label: 'Front ultrasonic sensor', kind: 'bool' }, { k: 'lineSensors', label: 'Line sensors (3)', kind: 'bool' }, { k: 'wheelD', label: 'Wheel diameter (mm)', kind: 'select', opts: [43, 65, 85] }, { k: 'mass', label: 'Total mass (g)', kind: 'number', min: 200, max: 3000, step: 50 }] },
  { type: 'car_4wd', name: 'Robot car, 4WD', group: 'Robot kits', kit: true,
    kw: 'robot car 4wd four wheel drive chassis tt motors skid steer',
    desc: 'Two-deck chassis with four TT motors (wire left pair and right pair together), skid steering. Optional front ultrasonic sensor.',
    size: [255, 155, 90],
    pins: [pin('FL+', 'mot', 'Front-left +'), pin('FL-', 'mot', 'Front-left −'), pin('RL+', 'mot', 'Rear-left +'), pin('RL-', 'mot', 'Rear-left −'), pin('FR+', 'mot', 'Front-right +'), pin('FR-', 'mot', 'Front-right −'), pin('RR+', 'mot', 'Rear-right +'), pin('RR-', 'mot', 'Rear-right −'),
      pin('US_VCC', 'pwr', 'Sonar VCC'), pin('US_TRIG', 'in', 'Sonar TRIG'), pin('US_ECHO', 'out', 'Sonar ECHO'), pin('US_GND', 'gnd', 'Sonar GND')],
    headers: [{ side: 'left', pins: ['FL+', 'FL-', 'RL+', 'RL-'] }, { side: 'right', pins: ['FR+', 'FR-', 'RR+', 'RR-'] }, { side: 'top', pins: ['US_VCC', 'US_TRIG', 'US_ECHO', 'US_GND'] }],
    subs: p => [...['FL', 'RL', 'FR', 'RR'].map(k => ({ key: k, type: 'motor_tt', map: { 'M+': k + '+', 'M-': k + '-' } })),
      ...(p.sonar ? [{ key: 'US', type: 'hcsr04', map: { VCC: 'US_VCC', TRIG: 'US_TRIG', ECHO: 'US_ECHO', GND: 'US_GND' } }] : [])],
    props: { sonar: true, wheelD: 65, mass: 900 }, edit: [{ k: 'sonar', label: 'Front ultrasonic sensor', kind: 'bool' }, { k: 'wheelD', label: 'Wheel diameter (mm)', kind: 'select', opts: [65, 85] }, { k: 'mass', label: 'Total mass (g)', kind: 'number', min: 300, max: 4000, step: 50 }] },
  { type: 'pan_tilt', name: 'Pan-tilt bracket (2 × SG90)', group: 'Robot kits', kit: true,
    kw: 'pan tilt bracket camera mount sg90 turret',
    desc: 'Two micro servos in a bracket: pan (left–right) and tilt (up–down), with a sensor/laser mount on top.',
    size: [40, 40, 75], pins: [...servoPins('PAN'), ...servoPins('TILT')], headers: [{ side: 'bottom', pins: ['PAN_GND', 'PAN_VCC', 'PAN_SIG', 'TILT_GND', 'TILT_VCC', 'TILT_SIG'] }],
    joints: ['pan', 'tilt'], subs: () => ['PAN', 'TILT'].map(j => ({ key: j, type: 'servo_sg90', map: { GND: `${j}_GND`, VCC: `${j}_VCC`, SIG: `${j}_SIG` } })),
    props: { payload: 'sonar' }, edit: [{ k: 'payload', label: 'Mounted on top', kind: 'select', opts: ['none', 'sonar', 'laser', 'camera'] }] },
  { type: 'linear_stage', name: 'Linear stage (lead screw + NEMA 17)', group: 'Robot kits', kit: true,
    kw: 'linear actuator stage lead screw t8 nema17 cnc axis carriage rotary to linear',
    desc: 'NEMA 17 turning a T8 lead screw (8 mm per turn) that moves a carriage along two rods, with limit switches at both ends.',
    size: [300, 60, 60],
    pins: [pin('A+', 'mot', 'Motor A+'), pin('A-', 'mot', 'Motor A−'), pin('B+', 'mot', 'Motor B+'), pin('B-', 'mot', 'Motor B−'),
      pin('MIN_COM', 'io', 'Min switch COM'), pin('MIN_NO', 'io', 'Min switch NO'), pin('MAX_COM', 'io', 'Max switch COM'), pin('MAX_NO', 'io', 'Max switch NO')],
    headers: [{ side: 'left', pins: ['A+', 'A-', 'B+', 'B-'] }, { side: 'bottom', pins: ['MIN_COM', 'MIN_NO', 'MAX_COM', 'MAX_NO'] }],
    subs: () => [{ key: 'MOT', type: 'stepper_nema17', map: { 'A+': 'A+', 'A-': 'A-', 'B+': 'B+', 'B-': 'B-' } }, { key: 'MIN', type: 'limit_switch', map: { COM: 'MIN_COM', NO: 'MIN_NO' } }, { key: 'MAX', type: 'limit_switch', map: { COM: 'MAX_COM', NO: 'MAX_NO' } }],
    props: { lead: 8, travel: 200, load: 500, vertical: false },
    edit: [{ k: 'lead', label: 'Lead (mm per turn)', kind: 'select', opts: [2, 4, 8] }, { k: 'travel', label: 'Travel (mm)', kind: 'number', min: 50, max: 500, step: 10 }, { k: 'load', label: 'Carriage load (g)', kind: 'number', min: 0, max: 5000, step: 50 }, { k: 'vertical', label: 'Mounted vertically (lifts the load)', kind: 'bool' }] },
  { type: 'balance_bot', name: 'Self-balancing robot', group: 'Robot kits', kit: true,
    kw: 'self balancing robot two wheel inverted pendulum mpu6050 pid segway',
    desc: 'Two-wheeled inverted pendulum with N20 gear motors (1:100, 300 rpm) and an MPU6050 on the frame. Falls over unless your PID loop keeps it upright. With these encoder motors (the default) the ENCODERS strip at the back brings out both Hall encoders (GND, left A and B, right A and B, VCC 3.3–5 V): 2800 counts per wheel turn, so the sketch can measure wheel speed. No battery included: put a 2S pack (e.g. 2 × 18650) on the top deck and wire it to your motor driver; the 450 g default mass counts one.',
    size: [130, 80, 180],
    // pins are only ever appended (saved designs refer to them; views lay headers out in this order)
    pins: [pin('ML+', 'mot', 'Left motor +'), pin('ML-', 'mot', 'Left motor −'), pin('MR+', 'mot', 'Right motor +'), pin('MR-', 'mot', 'Right motor −'),
      pin('IMU_VCC', 'pwr', 'IMU VCC'), pin('IMU_GND', 'gnd', 'IMU GND'), pin('IMU_SCL', 'i2c', 'IMU SCL'), pin('IMU_SDA', 'i2c', 'IMU SDA'), pin('IMU_INT', 'out', 'IMU INT'),
      pin('ENC_GND', 'gnd', 'Encoder GND'), pin('EL_A', 'out', 'Left encoder A'), pin('EL_B', 'out', 'Left encoder B'), pin('ER_A', 'out', 'Right encoder A'), pin('ER_B', 'out', 'Right encoder B'), pin('ENC_VCC', 'pwr', 'Encoder VCC 3.3–5V')],
    // ENCODERS strip in the order of the N20's own 6-pin cable (M1, GND, C1, C2, VCC, M2): GND, then each motor's
    // C1 (A) and C2 (B), then VCC; the two encoders share GND and VCC
    headers: [{ side: 'left', pins: ['ML+', 'ML-'] }, { side: 'right', pins: ['MR+', 'MR-'] }, { side: 'top', pins: ['IMU_VCC', 'IMU_GND', 'IMU_SCL', 'IMU_SDA', 'IMU_INT'] },
      { side: 'bottom', pins: ['ENC_GND', 'EL_A', 'EL_B', 'ER_A', 'ER_B', 'ENC_VCC'] }],
    subs: p => {
      // the encoder N20 names its motor pins M1/M2 and brings out its encoder (GND, C1 = A, C2 = B, VCC). Both motors
      // count up when their wheel rolls forward: the kit mirrors the right motor's leads and its A/B wires alike.
      const enc = p.motor === 'motor_n20_enc', [a, b] = enc ? ['M1', 'M2'] : ['M+', 'M-'];
      const encMap = side => (enc ? { GND: 'ENC_GND', C1: `E${side}_A`, C2: `E${side}_B`, VCC: 'ENC_VCC' } : {});
      return [{ key: 'ML', type: p.motor, map: { [a]: 'ML+', [b]: 'ML-', ...encMap('L') } }, { key: 'MR', type: p.motor, map: { [a]: 'MR+', [b]: 'MR-', ...encMap('R') } },
        { key: 'IMU', type: 'mpu6050', map: { VCC: 'IMU_VCC', GND: 'IMU_GND', SCL: 'IMU_SCL', SDA: 'IMU_SDA', INT: 'IMU_INT' } }];
    },
    // the wheels must outrun the fall: the 300 rpm N20 (1:100) and the TT reach ~0.65 m/s, the 100 rpm N20 (1:298) only 0.22 m/s
    // Power is a separate part, as on the cars: the kit has no battery of its own (a pack drawn on the deck had no pins,
    // so it could not be wired). The default mass includes a ~100 g 2S pack on the top deck.
    props: { motor: 'motor_n20_enc', mass: 450, height: 180 },
    edit: [{ k: 'motor', label: 'Motors', kind: 'select', opts: ['motor_n20_enc', 'motor_tt', 'motor_n20'], f: v => BALANCE_MOTOR[v] || v }, { k: 'mass', label: 'Mass (g)', kind: 'number', min: 200, max: 1500, step: 25 }, { k: 'height', label: 'Centre of mass height (mm)', kind: 'number', min: 60, max: 300, step: 10 }] },
];

// Raspberry Pi Pico W: same board and pinout as the Pico plus the CYW43439 Wi‑Fi chip (the on-board LED hangs off it)
{
  const pico = BOARDS.find(b => b.type === 'pico');
  BOARDS.splice(BOARDS.indexOf(pico) + 1, 0, {
    ...pico, type: 'picow', name: 'Raspberry Pi Pico W', radio: { wifi: true, bt: false, ble: false, espnow: false },
    kw: 'raspberry pi pico w wifi wireless rp2040 cyw43 microcontroller 3.3v arduino-pico',
    desc: 'The Pico with 2.4 GHz Wi‑Fi (CYW43439): host web pages or join your network. 3.3 V logic, 26 GPIO, 3 analog inputs. The on-board LED is wired to the Wi‑Fi chip (LED_BUILTIN still works).',
  });
}

export const MODULES = [...BOARDS, ...ACTUATORS, ...DRIVERS, ...SENSORS, ...DISPLAYS, ...POWER, ...COMMS, ...BASIC, ...KITS];
export const MODULE = Object.fromEntries(MODULES.map(m => [m.type, m]));
export const GROUPS = ['Boards', 'Servos & motors', 'Motor drivers', 'Sensors', 'Input', 'Displays & LEDs', 'Power', 'Communication', 'Basic parts', 'Wiring', 'Robot kits'];

// default props for a new instance
export function defaultProps(type) { return JSON.parse(JSON.stringify(MODULE[type]?.props || {})); }
// pin lookup: MODULE[type].pinMap[pinId] → { id, kind, label }
for (const m of MODULES) m.pinMap = Object.fromEntries(m.pins.map(p => [p.id, p]));
// every pin id must be unique per module, every header pin must exist, every internal group pin must exist
export function validateManifest() {
  const errs = [];
  for (const m of MODULES) {
    const ids = m.pins.map(p => p.id);
    if (new Set(ids).size !== ids.length) errs.push(`${m.type}: duplicate pin ids`);
    for (const h of m.headers || []) for (const id of h.pins) if (!m.pinMap[id]) errs.push(`${m.type}: header pin ${id} missing`);
    for (const g of m.internal || []) for (const id of g) if (!m.pinMap[id]) errs.push(`${m.type}: internal pin ${id} missing`);
  }
  return errs;
}
