# Electronics Lab

Three 3D labs that run in your browser. Use them to try out circuits, mechanisms and robots before you build them for real.

- **Electronics Lab**: a breadboard with a real circuit simulator. It has 60 catalog parts and 21 missions that get harder as you go.
- **Mechanics Lab**: gears, belts, cams, cranks, lead screws, racks and hinges. These turn rotation into other rotation or into linear motion. It has 23 parts and 14 missions.
- **Robotics Lab**: electronics and mechanics together. It has 105 modules: microcontroller boards, servos, motors, drivers, sensors, displays, power and radios. You program the boards in an IDE styled after the Arduino IDE and watch the robot move. It also has a phone you can use to control a robot over Wi‑Fi, Bluetooth or BLE.

Click any part in any lab to see its pinout, for example the LM393's 8 pins, or every header pin of an ESP32.

The site uses React, with a small Python server. Everything runs on your own computer.

## Quick start

You need **Python 3.10+** and **Node.js 18+**.

```bash
./start.sh
```

On Windows, run `start.bat`. The script:

1. creates a Python virtual environment in `backend/.venv` and installs FastAPI and Uvicorn,
2. installs the React app's packages and builds the site into `frontend/dist`,
3. starts the server at **http://127.0.0.1:8000** and opens it in your browser.

You can run it again any time. It only reinstalls or rebuilds when something has changed. To use a different port, run `./start.sh --port 9000`.

The home page links to the three labs. You can also open them directly at `#/electronics`, `#/mechanics` and `#/robotics`.

## Online version

The website also runs without the Python server, at **https://firas256.github.io/Electronics-LAB/**. There, progress and saved designs stay in each visitor's own browser.

To publish the current version, run `./publish-pages.sh`. It builds the site and pushes it to the `gh-pages` branch, which GitHub Pages serves.

## Electronics Lab

- **Components**: search the catalog by name, type or value, for example `led`, `mosfet`, `irf540n`, `zener`, `555`, `lm393`, `74hc595`, `330`, `4k7` or `100uF`.
  - Click a part, then click the breadboard holes for its legs.
  - Chips and transistors drop in with one click. Press **R** first to rotate them.
  - The catalog has 9 groups: wires, power, passives, lights, semiconductors, switches, sensors, chips, and sound & motion.
- **Pinouts**: the *Pinout & schematic* button on a catalog entry opens a part's pinout. The inspector also shows the pinout of the part you clicked. The pinout shows the package drawing, numbered pins, each pin's function and usage notes. Every catalog part has one.
- **Missions**: the panel lists the parts each mission needs. Click a listed part to pick it up with the right label (D1, Q1 …). Any other part from the catalog also works.
- **Editing**:
  - Click a part to inspect it: its live current, voltage and temperature.
  - In the inspector you can change its value, flip its leads (**F**), rotate it (**R**) or remove it (**Del**).
  - Drag parts or wire ends to move them. **Ctrl/Cmd+Z** undoes.
- **Instruments**:
  - A multimeter measures volts, mA, A, ohms and frequency, and has continuity and diode tests.
  - A two-channel oscilloscope shows waveforms.
  - Pick up a probe, then click a hole.
- **Views**: *Current* animates the current through wires and parts. *Voltage* colours every breadboard strip by its voltage.
- **Camera**:
  - Drag to orbit, right-drag or Shift-drag to pan, and scroll to zoom.
  - Use **T** for the top view, **V** for 3D and **0** to fit the board.
- **Stars**: you get one for solving a mission, one if nothing burned out, and one if you used no hints.

### The physics

The simulator is a modified nodal analysis (MNA) solver, the same approach SPICE uses. It solves with Newton–Raphson iteration and adaptive BDF2 time steps.

| Part | Model |
|---|---|
| Resistors, pots, LDR, NTC thermistor | Ohm's law. The LDR follows the light level and the NTC follows the room temperature (B = 3950). |
| LEDs, diodes, Zener, Schottky | Shockley diode equation with series resistance and reverse breakdown |
| NPN / PNP transistors | Ebers–Moll with high-injection roll-off |
| N / P MOSFETs | Square-law model with a body diode and gate capacitance. A floating gate keeps its charge. |
| Capacitors, inductors, relay coil | Companion models. Electrolytics vent when reversed or over-volted. |
| 555, 74HC logic, 74HC595, 4017, LM393, LM358, L293D, ULN2003, 7805, LM317 | Behavioural models with realistic supply limits and output drive |
| Motor, bulb, speaker, piezo, buzzer | Back-EMF motor, tungsten filament heating, tones at the simulated frequency |

Every part also has a thermal model. Push too much current through a part and it heats up, smokes and fails open, as the real part would.

## Mechanics Lab

Put axles through a pegboard wall, mount gears, pulleys, cams and cranks on them, and link them with belts, chains and rods. A kinematic and static solver then shows what every part does.

- **Speeds and torques**: the solver works out each part's speed and torque from gear ratios, efficiencies and friction.
- **Holding**: it shows whether a mechanism can hold its load. A single-start worm self-locks, and a ratchet holds one way.
- **Problems**: it finds what cannot move, such as a locked gear train or a stalled motor.

The parts come in 7 groups:

- **Drives**: TT, N20, 37 mm and NEMA 17 motors, and a hand crank.
- **Axles**
- **Gears**: spur, bevel, worm, ratchet, and Geneva drive and wheel.
- **Belts & chains**: GT2 pulleys and belts, sprockets and chains.
- **Cams & linkages**: cams, crank arms, rods and followers.
- **Linear motion**: rack, lead screw and nut, and slider.
- **Loads & outputs**: a hinged door, a hoist drum with a weight, an arm and a dial.

The 14 missions go from *First mesh* to a *Clock train*. They include a rack-and-pinion push, a piston, a hoist that holds its load, a lead-screw lift, a Geneva step drive and a door on a hinge.

## Robotics Lab

Build a robot on the bench or in the arena, wire it, program its board, and run it. The simulation runs every board's program and the circuit and physics together, in 1 ms steps.

### Modules (105)

| Group | Count | Includes |
|---|---|---|
| Boards | 8 | Arduino Uno, Nano and Mega 2560; ESP32 DevKit; ESP32‑C3 SuperMini; ESP8266 NodeMCU; Raspberry Pi Pico and Pico W |
| Servos & motors | 13 | SG90, MG90S, MG996R, DS3218 and FS90R continuous servos; TT, N20 (also with encoder) and 130 motors; pump; vibration motor; 28BYJ‑48 and NEMA 17 steppers |
| Motor drivers | 10 | L298N, L9110S, TB6612FNG, DRV8833, A4988, DRV8825, ULN2003, PCA9685 16‑channel servo driver, relay, IRF520 MOSFET module |
| Sensors | 24 | MPU6050, HC‑SR04, VL53L0X, IR line and obstacle sensors, LDR, DHT11/22, BMP280, DS18B20, LM35, HX711 and load cell, INA219, ACS712, Hall effect sensor, PIR, sound, soil moisture, water level, MQ‑2, flame, tilt switch, FSR |
| Input | 10 | potentiometer, slide pot, joystick, push button, toggle switch, limit switch, KY‑040 encoder, 4×4 keypad, touch pad, IR receiver and remote |
| Displays & LEDs | 11 | SSD1306 OLED, I²C and parallel character LCDs, TM1637 4‑digit display, MAX7219 matrix, WS2812 strip, LED, RGB LED, laser, active and passive buzzers |
| Power | 14 | 9 V, 4×AA, 18650 cell and 2S pack, 2S and 3S LiPo, TP4056 charger, LM2596 buck, MT3608 boost, AMS1117, UBEC, 5 V supply, bench supply, power switch |
| Communication | 3 | HC‑05 and HC‑06 Bluetooth, HM‑10 BLE |
| Basic parts | 3 | resistor, capacitor, diode |
| Wiring | 2 | half breadboard, power rail |
| Robot kits | 7 | 4‑axis and 6‑axis robotic arms, 2WD and 4WD cars, pan‑tilt head, linear stage, self‑balancing robot |

Every module has a pinout. The **Checks** tab reviews the design as you build: missing grounds, 5 V into a 3.3 V pin, an LED without a resistor, too many servos on a USB port, a regulator past its current limit, and more. Each check says how to fix the problem.

While the robot runs, power trouble and damage show up as alerts: brownouts, a tripped USB fuse, burnt pins. They also appear in the **Events** list. The **Power** tab shows the live rails. The **Build sheet** prints a parts list and wiring table you can build from.

### Code: an IDE in the style of the Arduino IDE

- **Editor**: C++ highlighting, autocomplete, help for the word under the cursor (**Ctrl+Shift+Space**), auto-format (**Ctrl/Cmd+T**), and extra `.ino` and `.h` tabs.
- **Verify and Upload**: **Ctrl/Cmd+R** verifies and **Ctrl/Cmd+U** uploads. Errors and warnings come out GCC-style, with line, column, caret and notes. The panel also shows the sketch's flash and RAM use for the board.
- **Serial Monitor**: set the baud rate and line ending, send text, and see timestamps. A wrong baud garbles the text, as on a real UART bridge. The ESP32‑C3 and Pico talk over native USB, so any baud works for them.
- **Serial Plotter**: plots numbers the sketch prints, with labels.
- **Libraries**: 66 headers work as their real counterparts do. They cover:
  - servos and drivers: Servo, ESP32Servo, Adafruit PWM servo driver;
  - displays: Adafruit GFX and SSD1306, LiquidCrystal and LiquidCrystal I2C;
  - IMUs: MPU6050 (three variants);
  - LEDs: NeoPixel, FastLED, TM1637, LedControl;
  - motors: Stepper, AccelStepper;
  - sensors: DHT, HX711, NewPing, BMP280, INA219, VL53L0X, OneWire, DallasTemperature;
  - inputs and ports: Keypad, Encoder, IRremote, SoftwareSerial, Wire, SPI, EEPROM;
  - Wi‑Fi and web: WiFi, WebServer, HTTPClient, mDNS, AsyncWebServer and WebSockets;
  - radios: BluetoothSerial, BLE, ESP‑NOW;
  - data: ArduinoJson.
- **Examples**: there are 25 ready to run. They include Blink, Servo sweep, a 4‑axis arm with knobs, Serial and OLED, a 6‑axis arm on a PCA9685 doing pick‑and‑place, an obstacle‑avoiding car, a line follower, a self‑balancing robot, a gimbal, a linear stage with homing, a weather station and a kitchen scale. The 7 wireless examples are listed below.

The compiler is the lab's own. It turns a sketch into a program for the simulated board: the real pin map, timers, PWM, interrupts, I²C, SPI and UARTs, with `millis()` running on simulated time.

### Wi‑Fi, Bluetooth and the phone

The ESP32, ESP32‑C3, ESP8266 and Pico W have their radios, and any board can use an HC‑05, HC‑06 or HM‑10. Open the **phone** and control the robot from it:

- **Settings**: scan for and join Wi‑Fi networks or the robot's own access point, and pair Bluetooth devices. The phone remembers networks and pairings.
- **Controller**: a D‑pad and buttons over classic Bluetooth, BLE or Wi‑Fi.
- **Sliders**, **Tilt** (the phone's own motion sensor) and a **Terminal** for serial‑over‑Bluetooth.
- **Browser**: opens the web pages the board serves, including live WebSocket dashboards.
- **BLE explorer**: lists services and characteristics, and lets you read, write and subscribe.

Two ESP32s can also talk to each other over ESP‑NOW.

The wireless examples are a Wi‑Fi web car, a Bluetooth RC car, a BLE robotic arm, an ESP32‑C3 BLE servo, an ESP‑NOW remote car, an ESP8266 web relay switch and a Pico W LED dashboard.

### Missions

There are 17 robotics missions, scored with up to three stars. Every mission starts with its finished sketch already on the board and lists the pins it uses, so you only build and wire the hardware.

The 13 core missions:

1. Blink an LED with the right resistor.
2. Read a button with INPUT_PULLUP.
3. Move a servo to 90°, powered properly.
4. Steer a servo with a knob.
5. Drive a DC motor through a driver, both ways.
6. Power an ESP32 from a Li‑ion cell, safely.
7. Put an I²C OLED on the ESP32‑C3 SuperMini.
8. Read an MPU6050 and show the tilt.
9. Make a 4‑axis arm lift a cube without stalling.
10. Drive six servos from a PCA9685 with the right supply.
11. Make a car avoid walls.
12. Make a car follow a line.
13. Balance the robot for 10 seconds.

The 4 wireless missions:

1. Drive the car from your phone.
2. Build a web dashboard for a distance sensor.
3. Control the arm over BLE.
4. Pair two ESP32s with ESP‑NOW.

## Development

Run the Python server and the React dev server (with hot reload) side by side:

```bash
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/python run.py --reload --no-browser
```

```bash
cd frontend && npm install && npm run dev
```

Then open http://localhost:5173. The dev server forwards `/api` to the Python server on port 8000. In development, `#/gallery` shows every 3D model and `#/robostage` is a scene playground.

Tests:

```bash
cd frontend && npm test
```

```bash
cd backend && .venv/bin/python -m pytest
```

`npm test` runs about 730 tests across 18 files. They cover:

- every electronics mission, against its reference solution and against known-wrong circuits;
- the mechanics solver and missions;
- every pinout;
- the C++ compiler and runtime, and every library;
- the device models and physics;
- every robotics example and mission;
- the wireless stack and the phone;
- the controller and the UI logic.

### Layout

```
backend/                 FastAPI server: serves the built site and a JSON API
  app/main.py            progress, saved boards, designs (per lab) and settings in SQLite (backend/data/lab.db)
  run.py                 starts Uvicorn and opens the browser
frontend/                React + three.js app (Vite)
  src/home/              home page
  src/apps/, src/ui/, src/three/, src/game/, src/sim/
                         Electronics Lab: UI, 3D bench, game controller and catalog, circuit engine and missions
  src/shared/pinout/     pinout data and drawings for every part and module
  src/mech/              Mechanics Lab: engine (parts, solver, missions), UI and 3D
  src/robotics/
    manifest.js          the 105 modules: pins, props, power
    lang/                C++ preprocessor, parser, compiler and runtime
    libs/                the 66 library headers
    sim/                 board, circuit and device simulation, checks, sim/net (Wi‑Fi, Bluetooth, BLE, ESP‑NOW)
    phys/                arm, car, balance, stepper, servo and sensor physics
    models/              3D models of modules and kits
    app/                 controller, scene, UI, IDE (ide/), phone (phone/), examples and missions
    CONTRACTS.md, WIRELESS.md, app/APP.md   internal API notes
  tests/                 Node tests
start.sh, start.bat      one-command install, build and run
```

### API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | server status |
| GET | `/api/progress` | stars per mission |
| PUT | `/api/progress/{mission}` | save stars (keeps the best) |
| DELETE | `/api/progress` | reset progress |
| GET, PUT, DELETE | `/api/boards/{mission}` | the autosaved board of a mission |
| GET | `/api/designs?kind=electronics\|mechanics\|robotics\|all` | list saved designs, newest first (default `electronics`) |
| POST | `/api/designs` | save a design: `{ name, kind, data }` |
| GET, PUT, DELETE | `/api/designs/{id}` | open, update and delete a design |
| GET, PUT | `/api/settings[/{key}]` | sound, wire colour, last mission and other settings |

If the Python server isn't running, the site keeps everything in the browser's local storage instead. This happens, for example, when the built `frontend/dist` folder is opened by another static server.

## About

This is an original project. Its parts, 3D models, look, missions and code were all made for it. Board and part names (Arduino Uno, ESP32, LM393, …) refer to the real products the simulator models. The project is not affiliated with their makers.
