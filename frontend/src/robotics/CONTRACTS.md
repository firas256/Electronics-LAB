# Robotics Lab — shared contracts

The Robotics Lab is built by several people at once. This file is the agreement between them. Each area owns its
own folder and must not edit another area's files. If a contract here is ambiguous, pick the most realistic reading,
write it down in a comment at the top of your main file, and keep the public names below unchanged.

Goal of the lab: a person designs a real robot (for example a robotic arm), wires real modules to a real board,
writes real Arduino code, and the simulation tells them truthfully whether it would work when built: wrong pins,
missing common ground, under-powered servos, brownouts, wrong I2C address, 5 V into a 3.3 V pin, too little torque,
and so on. Realism beats convenience, but every failure must explain itself in plain words with a fix.

```
src/robotics/
  manifest.js        SHARED (done). Module types, pins in real header order, props, kit sub-devices.
  CONTRACTS.md       this file
  shared/            small shared helpers: font5x7.js (owned by R-libs), units.js and names.js (owned by R-sim-core;
                     names.js: pinName(label) '1 (end)' → 'pin 1 (end)', pinRef(devLabel, label) → '<part> · <pin>', the
                     one way pins are named in the inspector, alerts, IDE and build sheet)
  lang/              R-lang      Arduino C++ compiler + runtime + core Arduino API
  libs/              R-libs      Arduino libraries (#include) written in JS against the HAL
  sim/               R-sim-core  nets, circuit builder, boards + HAL, logic layer, orchestrator, checks, report
  sim/devices/       R-sim-dev   electrical + protocol + display models of every non-board module
  phys/              R-phys      mechanics: servos, motors, steppers, kits (arm, car…), world, sensor environment
  models/            R-models    three.js views: models/modules.js (R-models-modules), models/kits.js (R-models-kits)
  app/               R-app       the page: scene, wiring, editor, serial monitor, inspector, examples, missions
frontend/tests/robotics-<area>.test.mjs   each area's Node tests (plain `node file` must exit 0 on success)
```

Rules for everyone:
- Plain modern JavaScript (ES modules), no TypeScript, no new npm packages. three.js 0.187 and CodeMirror 6 are installed.
- Pure logic (lang, libs, sim, phys) must not import three.js, React or touch the DOM, so it runs in Node tests.
- Units: millimetres, seconds (s), microseconds (µs) for MCU time, volts, amps, ohms, grams, degrees for servo angles
  and user-facing angles, radians internally where noted. Torque shown to users in kg·cm (also N·m in reports).
- Do not run `npm install`, do not edit package.json, vite config, or files outside your folder (except your own
  test file). Run your tests with `node tests/robotics-<area>.test.mjs` from `frontend/`.
- Everything a user can see must be in plain English, short, and say what to do.

---------------------------------------------------------------------------------------------------------------------

## 1. Project (saved design)

```js
project = {
  version: 1,
  name: 'My arm',
  devices: [
    { id: 'u1', type: 'uno', label: 'Arduino Uno', props: { usb: true, jackV: 0 },
      pose: { x: 0, z: 0, rot: 0 },            // mm on the bench (XZ plane), rot = degrees about +Y
      mount: null },                            // or { dev: 'bb1', pins: { VCC: 'a12', GND: 'a13', … } } (plugged into a breadboard)
  ],
  wires: [ { id: 'w1', a: { dev: 'u1', pin: 'D9' }, b: { dev: 's1', pin: 'SIG' }, color: 'orange' } ],
  code: { u1: 'void setup() {}\nvoid loop() {}\n' },     // one sketch per microcontroller device id
  env: { s3: { pos: 0.5 } },                    // user-set sensor inputs (see §6), saved with the design
  world: {
    kind: 'bench' | 'arena',
    objects: [ { id: 'o1', kind: 'cube' | 'ball' | 'cylinder', size: [30, 30, 30], mass: 20, pos: [120, 15, -80], color: '#e74c3c' } ],
    obstacles: [ { x: 0, z: -600, w: 300, d: 40, h: 120 } ],      // arena boxes (centre x,z; size w×d×h)
    track: { points: [[0, 0], [0, -500], [400, -700]], width: 18, closed: false } | null,   // black line on white floor
  },
}
```
- Device ids are short unique strings. Kit sub-devices get the id `${kit.id}/${sub.key}` and are never saved.
- Wire colours: 'red','black','orange','yellow','green','blue','purple','white','grey','brown'.

## 2. Manifest (done) — `manifest.js`

`MODULES`, `MODULE[type]`, `GROUPS`, `defaultProps(type)`, `validateManifest()`. Each module:
`{ type, name, group, kw, desc, size:[w(x), d(z), h(y)] mm, orient, pins:[{id, kind, label}], pinMap, headers:[{side, pins}],
internal?:[[pinId…]], props?, edit?, mcu?, power?, actuator?, kit?, joints?, subs?(props) }`.

Geometry convention for views (R-models) and anything spatial:
- Module root sits on the bench: origin at the footprint centre, bottom at y = 0, +Y up.
- Width `size[0]` along X, depth `size[1]` along Z, height `size[2]` along Y.
- Header sides as seen from above: 'top' = −Z edge, 'bottom' = +Z edge, 'left' = −X edge, 'right' = +X edge.
  Pins listed left→right (−X→+X) on top/bottom sides, top→bottom (−Z→+Z) on left/right sides. 2.54 mm pitch unless
  the real part differs (screw terminals 5.0 mm, JST 2.0 mm…).
- Kits face −Z ("forward" = −Z, away from the default camera); their left is −X.
- `internal` groups are pins shorted inside the module (all GND pins of a board, A4=SDA on the Uno…).

---------------------------------------------------------------------------------------------------------------------

## 3. Boards and the HAL (R-sim-core implements, R-lang and R-libs consume)

`sim/boards.js` exports `BOARDS[type]` for every `mcu: true` module:
```js
{
  type: 'uno', core: 'avr' | 'esp32' | 'esp32c3' | 'esp8266' | 'rp2040',
  cpuMHz: 16, intBits: 16 | 32, doubleBits: 32 | 64, adcBits: 10 | 12, adcMaxV: 5 /* volts at full scale */,
  vcc: 5 | 3.3,                       // logic level
  pins: { 13: 'D13', 14: 'A0', … },   // Arduino pin NUMBER (as used in code) → manifest pin id
  pwm: [3, 5, 6, 9, 10, 11],          // numbers that can do analogWrite (ESP32/C3/RP2040: every output pin)
  inputOnly: [34, 35, 36, 39],        // ESP32
  analog: { 14: 0, … },               // pin number → ADC channel; analogRead(0) on AVR also means A0
  interrupts: { 2: 0, 3: 1 },         // pin → interrupt number (ESP32 etc.: every pin)
  constants: { LED_BUILTIN: 13, A0: 14, …, SDA: 18, SCL: 19 },   // injected as globals by the compiler
  i2c: [{ sda: 18, scl: 19 }],        // default Wire pins (ESP32 has Wire and Wire1)
  serial: [{ name: 'Serial', rx: 0, tx: 1, usb: true }, …],     // hardware UARTs; Serial is also the USB serial monitor
  strapping: [0, 2, 5, 12, 15],       // ESP32 boot-mode pins (checks warn)
  flashKB: 32, ramKB: 2,
  maxPinmA: 40, recPinmA: 20,         // absolute max / recommended per pin
}
```
Pin numbers per board (use exactly these):
- uno: D0–D13 = 0–13, A0–A5 = 14–19. LED_BUILTIN 13. SDA = 18 (A4), SCL = 19 (A5). PWM 3,5,6,9,10,11. Interrupts 2→0, 3→1.
- nano: as uno plus A6 = 20, A7 = 21 (analog input only).
- mega: D0–D53 = 0–53, A0–A15 = 54–69. LED_BUILTIN 13. SDA 20, SCL 21. PWM 2–13, 44–46. Serial1 19/18, Serial2 17/16, Serial3 15/14. Interrupts 2,3,18,19,20,21.
- esp32: GPIO n = n (pin id `GPIOn`). LED_BUILTIN 2. SDA 21, SCL 22. A0 = 36, A3 = 39, A4 = 32, A5 = 33, A6 = 34, A7 = 35,
  A10 = 4, A11 = 0, A12 = 2, A13 = 15, A14 = 13, A15 = 12, A16 = 14, A17 = 27, A18 = 25, A19 = 26. Input only 34–39.
  Serial = GPIO3/1 (USB), Serial2 = GPIO16/17. DAC 25, 26. ADC2 pins (0,2,4,12–15,25–27) stop working while Wi‑Fi is on.
- esp32c3: GPIO n = n. LED_BUILTIN 8 (on when LOW). BOOT button on 9. SDA 8, SCL 9. A0–A5 = 0–5. USB serial is native (Serial),
  Serial1 on 20/21. Strapping 2, 8, 9.
- esp8266: D0 = 16, D1 = 5, D2 = 4, D3 = 0, D4 = 2, D5 = 14, D6 = 12, D7 = 13, D8 = 15, RX = 3, TX = 1, A0 = 17.
  Constants D0…D8, A0. LED_BUILTIN 2 (on when LOW). SDA 4, SCL 5. PWM on all digital pins (10-bit analogWrite range 0–1023 in core ≥3: use 255 default 8-bit).
- pico: GPn = n. LED_BUILTIN 25 (on-board, not on a header). A0 = 26, A1 = 27, A2 = 28. SDA 4, SCL 5. Serial = USB, Serial1 = GP0/GP1.

### HAL object (one per microcontroller device)
Pins are always given as Arduino pin numbers. The HAL maps them, validates them, and reports misuse as runtime
warnings (see `log`). Mode/level constants are the AVR values everywhere: `INPUT 0, OUTPUT 1, INPUT_PULLUP 2,
INPUT_PULLDOWN 3; LOW 0, HIGH 1; CHANGE 1, FALLING 2, RISING 3; LSBFIRST 0, MSBFIRST 1`.
```js
hal = {
  board,                                    // the BOARDS entry
  rt: null,                                 // set by createRuntime: the runtime (gives now/advance/interrupt)
  pinMode(pin, mode), digitalWrite(pin, v), digitalRead(pin) → 0 | 1,
  analogRead(pin) → int,                    // 0 … 2^adcBits − 1, AVR accepts channel numbers 0–7 as A0–A7
  analogReadMilliVolts(pin) → int,          // ESP32 only
  analogWrite(pin, value, bits = 8),        // PWM duty; on AVR a non-PWM pin acts like digitalWrite(value >= 128)
  pwm(pin, freqHz, duty01),                 // generic PWM (ESP32 LEDC); duty 0…1
  servo(pin, pulseUs | null, periodUs = 20000),   // servo pulse train; null stops it
  tone(pin, freqHz, durationMs = 0), noTone(pin),
  pulseIn(pin, level, timeoutUs = 1e6) → µs (0 on timeout). Advances virtual time by the time it waits.
  shiftOut(dataPin, clockPin, bitOrder, byte), shiftIn(dataPin, clockPin, bitOrder) → byte,
  attachInterrupt(pin, fn, mode), detachInterrupt(pin),  // fn: compiled user function or plain JS function
                                            // CHANGE/RISING/FALLING: every edge is queued with its time (up to 256 waiting) and
                                            // fn runs once per edge, in order; digitalRead inside fn reads the pins as they were
                                            // at that edge (a quadrature encoder at full speed counts every step, right sign)
  i2c: { begin(sda?, scl?, bus = 0), setClock(hz, bus = 0),
         write(addr, bytes, bus = 0) → 0 ok | 2 address NACK | 3 data NACK | 4 other error (bus not begun, no power),
         read(addr, n, bus = 0) → number[] (empty array on NACK) },
  uart(port) → { begin(baud, rxPin?, txPin?), end(), write(byte), available() → n, read() → byte | −1, peek() → byte | −1, flush() },
                                            // port: 0,1,2… hardware UARTs in board.serial order, or { rx, tx } for SoftwareSerial
  protocol(kind, pins, payload) → result,   // see §5 "protocols"
  now() → µs, advance(us),                  // forwards to rt
  restart(),                                // ESP.restart(), watchdog
  log(level, msg, line?),                   // 'warn' | 'error' | 'info' runtime messages shown in the app
}
```
I2C and time: each I2C transfer costs `(bytes + 1) × 9 / clockHz` seconds of virtual time (100 kHz default) — the HAL
calls `rt.advance()` itself. Display refreshes therefore take realistic time (an SSD1306 full frame ≈ 23 ms at 100 kHz).

---------------------------------------------------------------------------------------------------------------------

## 4. Language and runtime (R-lang) — `lang/index.js`

```js
import { compile, createRuntime } from '../lang/index.js';
const res = compile(source, { board /* BOARDS entry */, libs /* LIBS from libs/index.js */ });
// res = { ok, errors: [{ line, col, msg }], warnings: [{ line, col, msg }], includes: ['Servo.h'],
//         usage: { flashBytes, ramBytes }, program, js /* generated JS, for debugging */ }
const rt = createRuntime(res.program, hal, { libs });
rt.runUntil(tUs);     // run until the virtual clock reaches tUs (or error); global init + setup() run first
rt.now; rt.state;     // 'ready' | 'running' | 'error' | 'halted' (returned from loop via exit / crashed)
rt.error;             // { line, msg } | null — runtime error (shown at the line in the editor)
rt.line;              // source line currently executing (for highlighting)
rt.advance(us); rt.sleep(us) /* generator */; rt.interrupt(fn); rt.reset();
rt.stats = { statements, loops, loopHz };
```
Language subset (the common Arduino sketch surface, Arduino-IDE-like error wording):
- Preprocessor: `#include <X.h>`/`"X.h"` (unknown library → error "X.h: No such file or directory" plus a hint listing
  supported libraries), object- and function-like `#define`, `#ifdef/#ifndef/#if/#elif/#else/#endif` with defined(),
  `#pragma`, `#undef`. Board macros: `ARDUINO_AVR_UNO`, `ESP32`, `ARDUINO_ARCH_ESP32`, `ESP8266`, `ARDUINO_ARCH_RP2040`, `CONFIG_IDF_TARGET_ESP32C3`.
- Types: void, bool/boolean, char, unsigned char, byte, int, unsigned (int), short, long, unsigned long, long long,
  int8/16/32/64_t, uint8/16/32/64_t, size_t, float, double, String, `const`, `static`, `volatile`, `unsigned`, arrays
  (multi-dimensional, initialiser lists, sizes from `#define`), `char[]` strings, `const char*`, `struct` (with member
  init), `enum` (and `enum class`), `typedef`, simple `class` with members/methods/constructors, references (`int &x`
  parameters), pointers to variables/arrays (`&x`, `*p`, `p[i]`, `p->m`), function prototypes, default arguments,
  overloads by argument count, `auto` for locals, templates only for known library calls (`FastLED.addLeds<…>(…)`).
- Integer semantics are exact: `int` wraps at 16 bits on AVR (32 elsewhere), integer division truncates, unsigned
  wraps, `%` follows C, shifts, char arithmetic, implicit conversions, `float` rounds with Math.fround on AVR (double = float on AVR).
- Statements: everything incl. switch fall-through, labelled break/continue, do-while, `goto` not supported (error).
- `Serial.print/println` and any `.print/.println` on any object: the compiler formats the value itself from its static
  type (`print(3.14159)` → "3.14", `print(x, 4)`, `print(n, HEX|BIN|OCT|DEC)`, `print(char)` prints the character,
  `print(byte)` prints the number) and calls the object's `print(str)`/`println(str)` with ONE string argument (or none).
  Libraries never format numbers for print.
- Calls into libraries: `obj.method(args)`. A library method may be a generator function (blocking calls such as
  `stepper.step()`); the compiler must `yield*` into it. Library return types come from the class's `methods` map
  (see §5) so integer maths stays exact.
- Core API (built into lang, no include needed): pinMode, digitalWrite, digitalRead, analogRead, analogWrite,
  analogReadResolution, analogWriteResolution, analogReadMilliVolts, delay, delayMicroseconds, millis, micros, pulseIn,
  pulseInLong, tone, noTone, shiftOut, shiftIn, attachInterrupt, detachInterrupt, digitalPinToInterrupt, interrupts,
  noInterrupts, yield, map, constrain, min, max, abs, sq, sqrt, pow, sin, cos, tan, asin, acos, atan, atan2, exp, log,
  log10, floor, ceil, round, fabs, fmod, fmin, fmax, isnan, isinf, random, randomSeed, bit, bitRead, bitWrite, bitSet,
  bitClear, lowByte, highByte, word, F(), PSTR, PROGMEM (ignored), pgm_read_byte/word/float, sizeof, strlen, strcmp,
  strncmp, strcpy, strncpy, strcat, strstr, strchr, memset, memcpy, atoi, atol, atof, itoa, dtostrf, sprintf, snprintf
  (%d %i %u %ld %lu %x %X %c %s %f* %%), String (constructor from number/char/str, +, +=, ==, length, charAt, substring,
  indexOf, lastIndexOf, toInt, toFloat, trim, toUpperCase, toLowerCase, startsWith, endsWith, equals, equalsIgnoreCase,
  replace, remove, concat, c_str, reserve, setCharAt, operator[]), Serial/Serial1/Serial2 per board (begin, print,
  println, write, available, read, peek, parseInt, parseFloat, readString, readStringUntil, setTimeout, flush, `if (Serial)`),
  ESP32 LEDC (ledcSetup/ledcAttachPin/ledcWrite for core 2.x, ledcAttach(pin, freq, bits)/ledcWrite(pin, duty) for 3.x),
  dacWrite, touchRead (returns a value from env), ESP.restart(), ESP.getFreeHeap(), esp_random(), WiFi stub lives in libs.
  (*) `%f` in sprintf on AVR prints "?" exactly like the real AVR libc — teach dtostrf.
- Timing: each statement/expression step costs virtual CPU time from `board.cpuMHz` (≈ 0.6 µs per simple statement on a
  16 MHz AVR, ≈ 0.05 µs on a 240 MHz ESP32). `while (true) {}` never freezes the page: the runtime yields when the frame's
  time is used up. delay() sleeps virtually. Interrupt functions run between statements.
- Runtime errors and warnings, phrased for beginners, with the line: array index out of range ("On a real board this
  silently corrupts memory"), division by zero, recursion too deep, null/invalid pointer, calling a method on a library
  object that was never begun, RAM over budget (AVR: globals + Strings > 2 KB), stack/heap fragmentation warnings for
  Strings in loop on AVR (warning only).
- Compile result `usage`: an estimate like the Arduino IDE ("Sketch uses 4 210 bytes (13 %) … Global variables use 312 bytes (15 %)").

R-lang ships `lang/mockhal.js` (a simple in-memory HAL used by its own tests and available to others' tests).

---------------------------------------------------------------------------------------------------------------------

## 5. Libraries (R-libs) — `libs/index.js`

```js
export const LIBS = {
  'Servo.h': {
    classes: {
      Servo: {
        create(ctx, args) → instance,            // ctx = { hal, rt, board, libs, globals }
        methods: { attach: 'uint8_t', write: 'void', writeMicroseconds: 'void', read: 'int', readMicroseconds: 'int', attached: 'bool', detach: 'void' },
        statics?: { … },                         // Class::method or Class::CONST
      },
    },
    globals?: { Wire: { cls: 'TwoWire', create(ctx) } },   // objects that exist once included (Wire, Wire1, SerialBT, WiFi, FastLED, IrReceiver…)
    constants?: { NEO_GRB: 0x52, … },           // numeric/string constants and enum values
    functions?: { makeKeymap: { ret: 'auto', fn(ctx, ...args) } },
    types?: { sensors_event_t: () => ({ acceleration: { x: 0, y: 0, z: 0 }, gyro: { x: 0, y: 0, z: 0 }, temperature: 0 }) },
    requires?: ['Wire.h'],                       // implicitly included
    boards?: ['esp32'],                          // only available on these cores ("BluetoothSerial.h" → esp32)
    doc: 'one line shown in the library list',
  },
};
```
- An instance is a plain JS object; methods are normal functions or generator functions (`function*`) when they block
  and need simulated time to pass (they `yield* ctx.rt.sleep(us)`). Methods called with `print/println` receive one
  pre-formatted string (see §4). Out-parameters (`&ax`) arrive as ref objects `{ get(), set(v) }`; struct pointers
  arrive as the struct object itself.
- Libraries talk to hardware ONLY through `ctx.hal` (pins, i2c, uart, protocol). They send the real bytes a real library
  would send (SSD1306 command/data stream, PCA9685 registers, PCF8574 nibbles for the LCD backpack, HD44780 4-bit
  writes for the parallel LCD through digitalWrite, MAX7219 words, TM1637 commands). A wrong address, swapped SDA/SCL,
  no power or no pull-up therefore fails exactly like in real life (begin() returns false, NaN readings, etc.).
- Required libraries and their real public APIs: Servo.h, ESP32Servo.h, Wire.h, SPI.h (stub), EEPROM.h, Adafruit_GFX.h,
  Adafruit_SSD1306.h, LiquidCrystal_I2C.h, LiquidCrystal.h, Adafruit_PWMServoDriver.h, Adafruit_MPU6050.h (+ Adafruit_Sensor.h),
  MPU6050.h (i2cdevlib style: initialize, testConnection, getMotion6, getAcceleration, getRotation, get*X/Y/Z, set*Offset),
  MPU6050_light.h (begin, calcOffsets, update, getAngleX/Y/Z, getAccX…, getGyroX…, getTemp), Adafruit_NeoPixel.h,
  FastLED.h (CRGB, CHSV, addLeds<…>, show, setBrightness, clear, fill_solid, fill_rainbow), TM1637Display.h, LedControl.h,
  Stepper.h, AccelStepper.h, DHT.h, HX711.h, NewPing.h, VL53L0X.h (Pololu), Adafruit_VL53L0X.h, Adafruit_BMP280.h,
  Adafruit_INA219.h, SoftwareSerial.h, BluetoothSerial.h (ESP32; talks to the app's phone terminal), WiFi.h (connects to a
  simulated access point; networking beyond that is not simulated — say so), Keypad.h, Encoder.h, OneWire.h +
  DallasTemperature.h, IRremote.hpp / IRremote.h (new IrReceiver API and old IRrecv/decode_results API), Arduino.h (no-op).
- `shared/font5x7.js` (R-libs owns): an ORIGINAL 5×7 ASCII font (32–126 plus ° at 0xF7 / 0xDF for the LCD), exported as
  `FONT5X7: Uint8Array` (5 column bytes per glyph, LSB = top row) and `glyph(code) → [5 bytes]`. Adafruit_GFX text and the
  LCD character renderer (R-models) both use it.

### Protocols carried by `hal.protocol(kind, pins, payload)`
| kind | pins | payload | result | device side |
|---|---|---|---|---|
| 'ws2812' | { din } | Uint8Array GRB (or RGB per type) bytes | true if a strip received it | strip reads its colours |
| 'dht' | { data } | { type: 11 or 22 } | { t, h } or null (no reply) | DHT11/22, needs power and ≥ 1 s/2 s between reads |
| 'hx711' | { dout, sck } | { gain: 128 / 64 / 32 } | signed 24-bit int or null | HX711 + load cell |
| 'tm1637' | { clk, dio } | number[] (command bytes of one start…stop) | ack bool | TM1637 |
| 'max7219' | { din, clk, cs } | number[] 16-bit words, one per chained device (first word = last device) | true | MAX7219 matrix |
| 'onewire' | { dq } | { op: 'reset' } / { op: 'write', bytes } / { op: 'read', n } | presence bool / true / number[] | DS18B20 (needs 4.7 kΩ pull-up) |
| 'ir' | { pin } | { op: 'poll' } | { protocol: 'NEC', address, command, raw, repeat } or null | IR receiver queue |
`pulseIn` is not a protocol: the HAL asks device models with `pulse()` (HC-SR04 echo).

---------------------------------------------------------------------------------------------------------------------

## 6. Simulation core (R-sim-core) — `sim/RoboticsSim.js`

```js
import { RoboticsSim } from './sim/RoboticsSim.js';
const sim = new RoboticsSim();              // pure JS, no DOM
sim.load(project);                          // (re)build everything; keeps nothing from before
sim.update(project);                        // after an edit: rebuild nets/devices, keep runtime state where possible
sim.compile(devId?) → { [devId]: compileResult }
sim.start(); sim.stop(); sim.reset();       // reset = power-cycle: MCUs restart, actuators keep their pose
sim.running; sim.time;                      // seconds of simulated time
sim.step(frameSeconds);                     // called every animation frame (clamped to ≤ 0.05 s); runs substeps
sim.speed = 1;                              // 0.1 … 2 time scale
sim.devices;                                // Map id → runtime device (below), includes kit sub-devices
sim.top;                                    // array of top-level runtime devices in project order
sim.nets;                                   // [{ id, pins: [{ dev, pin }], v (volts, last solve), logic: 0 | 1 | null, i? }]
sim.netOf(devId, pinId) → net | null; sim.connected(a, b) → bool
sim.setEnv(devId, key, value);              // user inputs: pot position, button press, temperature…
sim.serial(devId) → { text, lines, baud /* set by Serial.begin, 0 before */, write(data), clear(), open(), close() }
                                            // USB serial monitor of that board; write = typed input: a string goes out as UTF-8,
                                            // a Uint8Array or an array of byte values unchanged (hex / binary sends). What a
                                            // board prints is recorded (and sent as 'serial' events) even with props.usb === false:
                                            // the IDE shows nothing for a board without a port. open() asserts DTR like the
                                            // Arduino IDE: AVR boards (Uno/Nano/Mega) reset; ESP32 boards print their ROM boot log at 115200
sim.upload(devId, source?) → compileResult  // "flash" the sketch: the board keeps running the last UPLOADED program (across resets
                                            // and power cycles) until the next upload — editing code changes nothing until then
sim.phone → { text, write(str) }            // Bluetooth/HC-05 terminal (whatever module/library is paired)
sim.remote(devId?, key)                     // IR remote key press for ir_receiver devices
sim.events;                                 // [{ t, level: 'error'|'warn'|'info', dev, pin?, msg, fix?, count? }] newest last (capped);
                                            // a repeat (same device and level, numbers may differ) is counted on the
                                            // existing entry — but not across pins: "D5 burnt out" and "D6 burnt out" stay two
sim.on(name, fn) → off;                     // 'event', 'serial', 'reset', 'damage', 'compile', 'run', 'step'
                                            // 'step': fn({ t, tUs, dt }) after every 1 ms substep, once boards, models,
                                            // circuit, physics and serial output of that substep are done (t, dt in s);
                                            // free while nobody listens
sim.repair(devId?)                          // replace damaged parts (burnt pins, pin wear and the chip's VCC/GND wear reset)
sim.checks() → [{ level, dev, pin?, msg, fix }]    // static design checks (no running needed) — see §9
sim.report() → { bom, wiring, power, pins, torque, warnings }  // build sheet — see §9; wiring from/to, net names and
                                            // the pin map's `to` name pins with shared/names.js pinRef ("Resistor · pin 1")
sim.measure(a, b?) → { v, i? }              // multimeter between two pins (volts relative to b or to the board GND)
```

### Runtime device (shared object, every area reads/writes its own fields)
```js
dev = {
  id, type, def /* MODULE[type] */, props, label, kitOf /* parent kit id or null */,
  state: {},      // R-sim-dev / R-sim-core: electrical/logic state (brightness, on, coil currents, powered, vcc…)
  drive: {},      // R-sim-dev → R-phys: what the electronics ask the mechanics to do (servo pulse, motor volts…)
  phys: {},       // R-phys → everyone: mechanical state (angles, speeds, positions, current demand, stalled…)
  env: {},        // R-phys or the user (sim.setEnv): what the sensor physically senses
  display: null,  // R-sim-dev → R-models: framebuffer (see §8)
  status: { powered: false, damaged: null /* string */, warn: null /* string */ },
  mcu: null,      // boards only: { runtime, compiled, state, error, line, serialOut }
}
```
Substep loop (R-sim-core), dt = 1 ms of simulated time:
1. For each running MCU: `rt.runUntil(t + dt)`. GPIO writes update the logic layer immediately and notify devices
   (`onLogic`); the analog circuit is marked dirty only when an element really changes (`E.set` returns whether it
   did), and not at all for a push-pull output alone on its net (STEP/DIR into a driver's logic input: its node moves
   to the new level directly). digitalRead/analogRead on a dirty circuit re-solve lazily.
2. `devices.step(dt)` for every device model that has `step`.
3. Analog solve when dirty, at least every 5 ms, and every substep while a DC motor's speed still differs from its
   back-EMF element's by more than 1 mV of back-EMF (`circuit.motorsMoved()`): build/stamp → Newton solve (reusing `src/sim/engine.js`) →
   every model's `after()` → boards check brownout/over-current → HAL edge detection → interrupts queued.
4. `phys.step(dt)`.
Keep a typical project (Uno + 4 servos + pots, or ESP32 + PCA9685 + 6 servos + OLED) under ~4 ms of real CPU per
60 Hz frame. Nets with only one pin and unconnected MCU pins get no circuit node.

### Circuit element builder `E` (R-sim-core provides, device models use in `build(dev, E)`)
Endpoints are this device's pin ids (strings) or private nodes from `E.node(name)`.
```js
E.node(name) → node                 // private internal node of this device
E.R(a, b, ohms) → h
E.V(p, n, volts, rs = 0.01) → h     // Thevenin source (batteries, USB, logic outputs)
E.I(from, to, amps) → h             // current flows from → to through the element (i.e. out of `to` into the circuit)
E.D(a, k, model) → h                // 'si' (1N4007) | 'schottky' (1N5819/SS34) | 'led:red|green|blue|yellow|white|orange|ir' | 'zener:5.1' | 'esd' (MCU clamp)
E.SW(a, b, on, ron = 0.05) → h
E.SUPPLY(p, n, volts, imax, rs = 0.005) → h      // CV/CC source (bench supply, USB port with its fuse, A4988 coil chopper)
E.REG(inp, out, gnd, { vout, imax, dropout, iq, kind: 'linear' | 'buck' | 'boost', eff }) → h   // draws realistic input current
E.HB(vs, gnd, out, { mode: 'high' | 'low' | 'off', duty = 1, dropHi = 0, dropLo = 0, ron = 0.2, imax? }) → h
                                     // half-bridge output (motor drivers): input current is drawn from vs
E.GPIO(pin, vcc, gnd, { mode, level, duty, pull: 'up' | 'down' | null, rpull = 35e3, rout = 30 }) → h   // MCU pin incl. ESD clamps
E.LOAD(p, n, amps | (v) => amps) → h            // constant or voltage-dependent current sink (MCU core, servo motor demand, heater)
E.MOTOR(a, b, { R, kE }, phys) → h              // winding R + back-EMF kE·phys.motorOmega (rad/s at the motor shaft)
E.C(a, b, farads, esr = 0.05) → h
E.set(h, patch) → changed                       // change parameters between solves without a rebuild (level, duty, on, volts, amps…);
                                                 // asks for a re-solve only when something really changed: setting the
                                                 // same values every substep costs nothing (util.setEl returns the same)
// after a solve (S passed to after()):
S.v(pinOrNode) → volts (ground = 0 V of the solve), S.vd(a, b), S.i(h) → amps (a→b / out of p), S.p(h) → watts dissipated
S.get(h, into?) → details (see circuit.js); with `into` (GPIO) that object is filled instead of a new one
```

### Context `ctx` passed to device models
```js
ctx = { sim, t /* µs */, dt /* s */,
  level(dev, pin) → 0 | 1 | null,        // digital level of that pin relative to the device's own GND; null = floating or no common ground
  volts(dev, pin, ref = 'GND') → V,       // from the last analog solve
  sig(dev, pin) → { level, duty, freq, pulseUs, periodUs } | null,   // the digital driver of that pin's net (GPIO, PCA9685 channel…);
                                          // one object reused by every call: read it at once, copy what you keep
  drive(dev, pin, { level, duty, freq, pulseUs, periodUs, phase?, edges? } | null),  // this device drives a digital output (PCA9685,
                                          // encoders, HC-SR04 echo…). phase (0…1) shifts a periodic wave in time (an encoder's
                                          // A and B a quarter period apart); edges: true marks a wave summing up edges that were
                                          // also sent one by one: its level stays the real level it was set with (what an
                                          // interrupt replaying those edges reads), digitalRead samples the wave
  driveAt(dev, pin, desc, tUs),           // the same at an earlier moment of this substep (tUs ≤ t): several edges in one
                                          // substep, each at its own time (the N20 encoder replays every count this way)
  peers(dev, pin) → [{ dev, pin }],       // everything on the same net
  dirty(),                                // ask for an analog re-solve
  damage(dev, msg, { pin, fix }), warn(dev, msg, { pin, fix }), info(dev, msg),
  uartSend(dev, pin, byte),               // a module transmits a byte on its TX pin (HC-05 → MCU RX)
  rand() → [0, 1)                         // deterministic per project
}
```
Ground/logic rule: a digital input sees a driver's level only if the driver's ground and the device's ground are joined
by wires (union of nets through wires and `internal` groups). Otherwise `level()` returns null — the classic
"forgot to connect the grounds" failure. A potentiometer (`pot`, `slide_pot`) works either way round: whichever end is
on a ground net is its ground (`sim.graph.groundKeys(dev)` lists the grounded end first).

Open grounds: a ground net (a net touched by some part's `gnd` pin) that leads back to no source — it reaches no
battery/supply/USB and no active part through a non-ground pin, walking through passive parts (R, D, switches,
capacitors, motors) and through a module's other GND pins — is left out of the solve with everything on it. Its parts
are simply unpowered: `S.v()` reads NaN there, `ctx.volts()` reads 0, no reverse-polarity or pin-overload events
(an MPU6050 whose GND sits in an empty breadboard hole, or two modules whose GNDs are only joined to each other). While
that lasts the part's `status.warn` reads "Not powered: its GND isn't connected to the board's GND or the − of a
supply." `new Circuit({ …, isGroundPin(dev, pin) })` tells the circuit which pins are grounds (the sim passes the
manifest's `kind === 'gnd'`).

PWM pins in the circuit: a GPIO with 0 < duty < 1 (analogWrite, tone, servo pulses) is solved in its ON phase; when
something else is on its net the circuit also re-solves the OFF phase every 50 ms and keeps it as `S.get(h).off =
{ idrive, v }`, so a servo pin (LOW 88–97 % of the time) tied to a 5 V supply shows as the dead short it is.

Pin over-current is wear, not a trip (`boards.js`: `pinWear(x)`, `PIN_WEAR_DEAD`): at x = I / absolute-maximum (40 mA
per AVR/ESP32 pin, 25 mA RP2040) above 1 a pin wears at x⁶ − 1 per second and recovers at 1 per second below it; it
dies at 3000. An LED with no resistor (~87 mA on an Uno) lasts about half a minute, 60 mA about 5 minutes, a dead
short against a stiff 5 V (~200 mA) about 0.2 s. PWM pins weigh their HIGH and LOW phases by duty. The chip's VCC/GND
pins wear the same way on the total all outputs source or sink (`board.totalmA`, 200 mA on an ATmega328P) and then
the whole board is damaged (`dev.state.pinWear`). The burnt-pin event's fix fits the wiring: a pin wired straight to
a supply rail, to GND or to another output gets "D9 is wired straight to <rail>; an output must never connect
directly to a supply — remove that wire." (`report.js` `shortOn()` / `shortAdvice()`), anything else the
resistor/transistor advice.

Damage (must be implemented, each with a clear message and fix): GPIO current over board.maxPinmA (the pin wears out
over seconds to minutes depending on how far over it is — see "Pin over-current is wear" above — then reads/writes
stop working), > VCC + 0.5 V on a 3.3 V board's pin (ESD clamp current > 10 mA → damaged pin, > 50 mA → board dies),
reverse battery polarity on modules without protection, USB polyfuse trip (> 500 mA for > 1 s → board resets/turns off),
on-board regulator overload/overheating (thermal shutdown), brownout reset (AVR VCC < 2.7 V; ESP32 < 2.45 V; ESP chips also
reset when Wi‑Fi peaks sag the 3.3 V rail), LiPo/18650 over-discharge and short circuit (fire warning), LED without a
resistor, motor straight from a pin, servo stall current through the board's 5 V pin, 12 V into a 5 V module.

---------------------------------------------------------------------------------------------------------------------

## 7. Device models (R-sim-dev) — `sim/devices/index.js`

```js
export const DEVICES = { [type]: {
  init?(dev, ctx),                        // defaults for dev.state, dev.env, dev.display, dev.drive
  build?(dev, E),                         // stamp electrical elements (called on every circuit rebuild)
  after?(dev, S, ctx),                    // read the solve: powered?, brightness, currents → state/drive/damage
  onLogic?(dev, pin, level, tUs, ctx),    // a digital level change arrived on one of this device's pins
  step?(dev, dt, ctx),                    // every substep
  i2c?: { addr(dev) → number | number[], write(dev, bytes, ctx) → bool, read(dev, n, ctx) → number[] },  // pins 'SDA'/'SCL' by default
  proto?(dev, kind, payload, ctx) → any,  // §5 table
  pulse?(dev, pin, level, timeoutUs, ctx) → µs | 0,
  uartRx?(dev, pin, byte, ctx),           // a byte arrived on this device's RX pin
  info?(dev, ctx) → [[label, value]],     // inspector rows ("Angle 87°", "Current 0.42 A", "Address 0x3C")
  power?(dev, ctx) → { role: 'source' | 'load' | 'regulator', v, i, imax?, note? },   // power budget rows
} };
```
Every module in the manifest except `mcu` boards (R-sim-core) and pure wiring (`breadboard_half`, `power_rail` —
internal groups only) needs a model, including kit sub-device types (servos, TT motor, HC-SR04, line sensor,
limit switch, MPU6050, NEMA17). Real register maps (implement the bytes the libraries send):
- MPU6050: 0x68 (AD0 low) / 0x69; WHO_AM_I 0x75 → 0x68; PWR_MGMT_1 0x6B (sleep bit 6 set at reset: data reads 0 until
  cleared); ACCEL_XOUT_H 0x3B…0x48 (accel, temp, gyro, big-endian int16); ACCEL_CONFIG 0x1C (±2/4/8/16 g → 16384/8192/4096/2048 LSB/g),
  GYRO_CONFIG 0x1B (±250/500/1000/2000 °/s → 131/65.5/32.8/16.4 LSB/(°/s)); CONFIG 0x1A, SMPLRT_DIV 0x19; temp = raw/340 + 36.53;
  realistic noise + small offsets. env = { ax, ay, az (g), gx, gy, gz (°/s), tempC } — or orientation from phys.
- PCA9685: 0x40 + A0–A5; MODE1 0x00 (SLEEP bit 4, AI bit 5, RESTART bit 7), MODE2 0x01, PRESCALE 0xFE (only writable in sleep),
  LED0_ON_L 0x06 + 4·ch, ALL_LED 0xFA–0xFD; freq = 25 MHz / (4096 · (prescale + 1)). Each channel drives its PWMn pin with
  `ctx.drive` (pulseUs = (off − on) mod 4096 / 4096 · period). Its V+ rail is separate from VCC (real board).
- SSD1306: 0x3C/0x3D, control byte 0x00 commands / 0x40 data (Co bit honoured), commands incl. 0xAE/0xAF on/off, 0x8D charge
  pump (0x14 on — without it the panel stays dark), 0x20 addressing mode (horizontal/vertical/page), 0x21 column range,
  0x22 page range, 0xB0–0xB7 page start, 0x81 contrast, 0xA6/0xA7 invert, 0xA0/A1, 0xC0/C8 flips, 0xA8 multiplex, 0xD3, 0x40–0x7F.
- LCD + PCF8574 backpack: 0x27 or 0x3F. P0 RS, P1 RW, P2 EN, P3 backlight, P4–P7 = D4–D7; latch on EN falling edge; full
  HD44780 command set (clear 0x01, home 0x02, entry mode 0x04, display ctrl 0x08, shift 0x10, function set 0x20 incl.
  the 8→4-bit init sequence, CGRAM 0x40, DDRAM 0x80; row offsets 0x00, 0x40, 0x14, 0x54). Parallel LCD: same controller
  latched from RS/E/D4–D7 logic levels via `onLogic` (E falling edge). Contrast: V0 near GND shows text; V0 at VDD shows
  nothing (common beginner bug) — and an LCD backpack has its own trimmer (assume set right).
- BMP280: 0x76 (SDO low) / 0x77; chip id 0xD0 → 0x58; reset 0xE0; ctrl_meas 0xF4; config 0xF5; status 0xF3; data 0xF7–0xFC;
  calibration 0x88–0x9F using the datasheet example trimming values (dig_T1 27504, T2 26435, T3 −1000, P1 36477,
  P2 −10685, P3 3024, P4 2855, P5 140, P6 −7, P7 15500, P8 −14600, P9 6000); the device inverts the datasheet compensation
  so the libraries' compensation returns env.tempC / env.pressurePa.
- INA219: 0x40…; regs 0x00 config, 0x01 shunt (10 µV LSB, signed), 0x02 bus (bits 15–3, 4 mV LSB; CNVR bit 1, OVF bit 0),
  0x03 power, 0x04 current, 0x05 calibration. Shunt 0.1 Ω. Current is the real current flowing VIN+ → VIN− in the circuit.
- VL53L0X (simplified): 0x29; id reg 0xC0 → 0xEE; write 0x01 to 0x00 starts a measurement; 0x13 bit-field `& 0x07` ≠ 0 when
  ready; range mm big-endian at 0x14 + 10 (0x1E); clear interrupt by writing 0x01 to 0x0B. R-libs implement both VL53L0X
  libraries on top of exactly this map (document any extra registers you add in both files).
- HC-SR04: TRIG high ≥ 10 µs then low arms a measurement; ECHO goes high ~450 µs later for 58 µs·cm (env.distanceMm, 20–4000,
  beyond → 38 ms timeout pulse). Needs 5 V (at 3.3 V supply: unreliable/no echo). ECHO is a 5 V output (3.3 V board warning).
- DHT11/22 through 'dht': answers only when powered and ≥ 1 s (DHT11) / 2 s (DHT22) since last read; values from env with
  sensor resolution (DHT11 integers).
- Everything else: realistic datasheet behaviour (module pull-ups, active-low outputs, comparator thresholds, LED forward
  voltages, relay coil 70 mA and the flyback diode on the module, L298N ~2 V drop and its 5 V regulator jumper, IRF520 not
  logic-level, TP4056 CC/CV 1 A to 4.2 V and protection, LM2596/MT3608 efficiency and limits, UBEC, battery internal
  resistance and state-of-charge discharge curves).

Actuator hand-off (R-sim-dev writes `drive`, R-phys writes `phys`):
| actuator | dev.drive (R-sim-dev) | dev.phys (R-phys) |
|---|---|---|
| servo_* | { pulseUs: number \| null, vSupply } | { angle (deg), target, omega (deg/s), iDemand (A), stalled, loadKgCm, speed (continuous servos, −1…1) } |
| motor_* / pump / vibration | { v (volts across the motor), i (A) } — motor element uses phys.motorOmega | { motorOmega (rad/s, motor shaft), omega (rad/s, output), angle (rad), rpm, loadNm, encoderCount (motor_n20_enc) } |
| stepper_* | { ia, ib } (bipolar coil currents, signed A) or { coils: [iA, iB, iC, iD] } (28BYJ-48) | { angle (deg, output shaft), steps, missed, holding (bool) } |
The servo model's electrical side is `E.LOAD(VCC, GND, v => …)` using `dev.phys.iDemand`; below ~3.5 V the servo
jitters/resets. A servo reads pulses only when SIG is valid relative to its own GND (see ground rule).

---------------------------------------------------------------------------------------------------------------------

## 8. Physics and world (R-phys) — `phys/index.js`

```js
import { createPhysics } from './phys/index.js';
const phys = createPhysics(sim);     // sim.devices, sim.project.world
phys.reset(); phys.step(dt);         // steps all non-kit devices first (servos, motors, steppers, sensors), then kits
phys.world;                          // live world: objects (with poses, held-by), obstacles, track, floor
phys.report() → { joints: [{ dev, joint, needKgCm, haveKgCm, ok, note }], notes: [] }   // used by sim.report().torque
phys.reach(devId) → { points: [[x, y, z]], maxReachMm }  // arm workspace for the app overlay
```
- Servo: proportional position control toward the pulse target (pulse 544–2400 µs → 0–180° for Servo.h defaults; real
  servos 500–2500), max speed from the datasheet (e.g. SG90 0.1 s/60° at 4.8 V), torque and speed scale with supply volts,
  stall when the load torque exceeds the available torque (`stalled`, current = stall current), deadband, no pulses →
  holds nothing (goes limp after ~1 s for digital servos, analog keep last). Continuous servos: speed from pulse.
- DC motors: τ = kT·i·gear·η − friction − load, back-EMF kE·ω, gear ratios, wheel/pump/vibration loads; N20 encoder counts.
- Steppers: rotor follows the coil field if torque allows; missed steps when the load or step rate is too high
  (pull-out curve), 28BYJ-48 half/full step from the actual coil sequence (a wrong IN1–IN4 order makes it buzz in place).
- Sensors' env from the world when the sensor belongs to a kit (car sonar raycast against obstacles/walls, line
  sensors sample the track under them, balance-bot IMU from its tilt). Stand-alone sensors keep user-set env (sim.setEnv).
- Kits (conventions shared with R-models-kits, keep them identical):
  - arm_4dof/arm_6dof: base yaw ψ = servoBase − 90° about +Y (positive = turn left / counter-clockwise from above;
    at ψ = 0 the arm reaches along −Z). Shoulder pivot at height h0. Upper arm elevation α = servoShoulder (deg from
    horizontal-forward: 90 = straight up). Forearm elevation φ2 = α + servoElbow − 180 (servo 180 = straight in line,
    all servos at 90° = upper arm vertical + forearm horizontal forward). 4dof: gripper continues along the forearm
    (tip = shoulder + l1·dir(α) + (l2 + l3)·dir(φ2)). 6dof: wrist pitch φ3 = φ2 + servoWrist − 90, tip = … + l2·dir(φ2) + l3·dir(φ3),
    roll = servoRoll − 90 about the gripper axis. Gripper jaw gap = 50 mm · clamp((120 − grip) / 90, 0, 1) (30° open, 120° closed;
    squeezing an object stalls the servo). Static joint torques from link masses (PLA 0.12, acrylic 0.15, aluminium 0.20
    g per mm of link, plus each servo's own mass: SG90 9 g, MG90S 13.4 g, MG996R 55 g, DS3218 60 g) and payload; the
    arm can pick up world objects with the gripper (closing within reach of an object's centre attaches it), and the
    tip cannot go below the table (blocks and warns).
  - car_2wd/car_4wd: differential drive from wheel speeds (wheelD), mass, rolling resistance, motor stall on walls,
    pose { x, z, heading } in the arena, with heading measured like ψ above (0 = facing −Z). Line sensors at the front
    (x offsets −15, 0, +15 mm), sonar at the front centre.
  - pan_tilt: pan = servo − 90 (yaw), tilt = servo − 90 (pitch up positive). The payload (sonar) raycasts if present.
  - linear_stage: carriage x = steps / (200 · microsteps) · lead, limit switches pressed at both ends, load lifted when vertical.
  - balance_bot: inverted pendulum (height of centre of mass, mass, wheel radius), motor torque from the electronics; it
    falls over without control. IMU env from its actual tilt/rate.
- Kit `dev.phys` fields (R-phys writes, R-models-kits and R-app read):
  - arm_4dof/arm_6dof: `{ joints: { base, shoulder, elbow, wrist?, roll?, grip } (servo angles in degrees, from the sub-servos),
    tip: [x, y, z] (mm, kit-local), gapMm, holding: objectId | null, blocked: bool }`
  - car_2wd/car_4wd: `{ pose: { x, z, heading (deg) }, v (mm/s), wheels: { L, R } or { FL, RL, FR, RR } (wheel angles, rad), bumped }`
  - pan_tilt: `{ pan, tilt }` (deg, 0 = centred) · linear_stage: `{ x (mm from the min end), atMin, atMax, screwAngle (rad) }`
  - balance_bot: `{ pose: { x, z, heading }, tilt (deg, + = leaning forward), tiltRate (deg/s), fallen, wheels: { L, R } }`
  Kits that drive around (cars, balance bot) never move their own view root: R-app places the root from `dev.phys.pose`.
  The cars update `pose` and `wheels` in place every step (same objects, no per-step garbage): copy them to keep a value.
- Balance-bot encoders: with the default `motor_n20_enc` the kit brings both encoders out on its 'bottom' header
  (ENCODERS strip, N20 cable order): ENC_GND, EL_A, EL_B, ER_A, ER_B, ENC_VCC (3.3–5 V). 2800 counts per wheel turn
  relative to the body; both count up when the robot rolls forward. With TT motors the strip connects to nothing.
- Pushes (a shove from outside, e.g. a test or a "poke" button): `sim.setEnv(kitId, 'push', { mmps, degps })` on a car
  or the balance bot; a number is shorthand for `{ mmps: n }`. mmps is a speed change along the heading (+ = forward,
  mm/s), degps a turn-rate change (+ = to the left, deg/s). The physics takes it at its next step and sets `env.push`
  back to null: one shove per setEnv, no reset of physics time, events or the sketch. A car's body speed jumps, then
  its tyres and gearbox (back-driven, or the motors under power) bring it back. The balance bot gets the impulse at its
  centre of mass: the geared rotors resist the wheels, so it mostly tips (≈ 54 °/s per 150 mm/s) and a good loop
  catches it; a fallen robot ignores pushes. It is not saved with the project (R-app: don't persist this key).
- Actuator datasheet numbers live in the manifest (`spec` on every `actuator` module, documented there). Both R-sim-dev
  (winding resistance, back-EMF, stall current) and R-phys (torque, speed) derive their constants from it so they agree.
- Display framebuffers (R-sim-dev writes, R-models reads): `dev.display = { kind, w, h, data, version, on, … }`
  - 'mono' (SSD1306): data Uint8Array(w·h) of 0/1, contrast, invert, colour 'white' | 'blue' | 'yellow-blue'
  - 'chars' (LCD): cols, rows, text: string[rows], cgram: Uint8Array(64), cursor { col, row, on, blink }, backlight, on
  - 'seg' (TM1637): digits: number[4] segment bitmasks (bit 0 = a … bit 6 = g, bit 7 = colon on digit 1), brightness 0–7, on
  - 'matrix' (MAX7219): data Uint8Array(64) row-major, intensity 0–15, on
  - 'rgb' (WS2812): n, data Uint8Array(n·3) RGB 0–255
  Bump `version` whenever data changes.

---------------------------------------------------------------------------------------------------------------------

## 9. Views (R-models) — `models/index.js`

```js
import { createModuleView } from './models/index.js';   // index.js dispatches to modules.js or kits.js by type
const view = createModuleView(dev /* runtime device or { type, props, id } */, ctx /* { envMap?, quality: 'high' | 'low', device?(id) → runtime device } */);
view.root;                       // THREE.Group, origin/axes per §2, units mm
view.pins;                       // { [pinId]: THREE.Vector3 } local wire attach points (tip of the header pin / terminal)
view.pinNormals?;                // { [pinId]: THREE.Vector3 } direction a wire leaves the pin (default +Y)
view.controls?;                  // { [name]: Object3D } clickable parts with userData = { control: 'pot' | 'button' | 'slider' | 'switch' | 'joystick' | 'encoder', key }
view.update(dev, dt);            // animate from dev.state / dev.phys / dev.display (LED glow, servo horn, OLED pixels, motor spin, arm joints)
view.dispose();
```
- Split: `models/modules.js` exports `MODULE_VIEWS` (boards, drivers, sensors, input, displays, power, comms, basic parts,
  wiring) and `models/kits.js` exports `KIT_VIEWS` (servos, DC motors, pump, vibration motor, steppers and all kits);
  `models/index.js` picks `KIT_VIEWS[type] || MODULE_VIEWS[type]` (a labelled box with correct pins as the fallback).
- Realistic, recognisable PCB-style models: correct board colours (Uno teal-blue, ESP32 black, C3 SuperMini blue-black,
  GY-521 blue, PCA9685 blue, L298N red with heatsink, TP4056 blue with USB-C…), silkscreen labels drawn on canvas textures,
  header pins in real order and pitch, chips, connectors, mounting holes. Original drawings — no logos or trademarks.
- Shared materials/textures from one module so many devices stay fast; geometry merged where possible; `quality: 'low'`
  for thumbnails. Kits animate joints from their sub-devices: `sim.devices.get(`${dev.id}/${key}`).phys.angle`.
- Pin attach points must match `manifest` headers exactly; R-app draws wires between `view.pins` positions.
- Thumbnails: `models/thumbs.js` (R-models-modules) renders a 128×96 WebP data URL per type (offscreen renderer, queued).

## 10. App (R-app) — `app/`

Built in a second phase against the real modules above: bench scene (three.js, same look and post-processing quality as
the Electronics Lab), module catalog with search (by name, part number, keyword) and pinout popover, placing/rotating/
moving modules, pin-to-pin wiring with colours and live pin highlights, breadboard mounting, CodeMirror 6 editor with
Arduino C++ highlighting + compile errors at the line + example sketches, Upload/Run/Stop/Reset, serial monitor and plotter,
phone terminal, inspector with live values and env controls and the pinout diagram (`src/shared/pinout`), design checks,
build sheet (BOM, wiring table, power budget, torque check, pin map, .ino export), example projects including a robotic
arm, and guided missions (ids `robo-…`).

## 11. Checks and report (R-sim-core) — `sim/checks.js`, `sim/report.js`

Static checks (examples, all required): board not powered; module without power or ground; no common ground between a
signal and its receiver; 5 V output (HC-SR04 ECHO, 5 V-powered module I2C pull-ups) into a 3.3 V board pin; servo/motor
powered from a board pin or the 5 V pin beyond the USB budget; motor wired straight to a GPIO; LED without a resistor;
I2C devices with the same address on one bus; SDA/SCL swapped or on non-I2C pins (AVR); ESP32 strapping pins / input-only
pins used as outputs / ADC2 pins with Wi‑Fi; Uno pins 0/1 used while Serial is in use; PWM on a non-PWM pin; battery
voltage outside a module's range; regulator dropout (e.g. 2 × AA into an LM2596 set to 5 V); supply current budget per
rail; servo torque check from phys.report(); pull-up missing (DS18B20, bare buttons without INPUT_PULLUP in code — code-aware
where possible using the compile includes/calls). Each: `{ level, dev, pin?, msg, fix }`.
Also (round 2): a pin the sketch drives (pinMode OUTPUT, digitalWrite, analogWrite, tone, `Servo.attach` on a `Servo`
object) wired straight to a supply rail, GND or another output → error with the `shortAdvice()` fix (two joined outputs
are one finding); a servo (also a kit's servo) with VCC wired but its signal unwired → warning, one per kit; a part
whose GND is wired but leads to no ground (empty breadboard holes, another module's loose GND) → one "is not powered:
its GND only goes to …" error instead of per-signal common-ground errors; more than 9 V on an ESP32/NodeMCU VIN →
warning that the AMS1117 burns (Vin − 3.3 V) × I and may shut down; a battery that is connected backwards or shorted is
one error (the board it feeds is not also reported as "has no power"); the torque rule uses a joint's `note` as the
message when there is one (`<label> (<joint>): <note>`) and asks for faster motors when `needMs > haveMs`.
Report: BOM (qty, part, notes, typical alternatives), wiring table (from → to, colour, net), power budget (each source:
voltage, worst-case and typical current vs. rating, battery life estimate), pin map per board, torque table, warnings.
