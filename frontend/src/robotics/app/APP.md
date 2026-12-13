# Robotics Lab app — contract between the scene/controller, the UI, and examples/missions

Three engineers build `src/robotics/app/` at the same time. Read `../CONTRACTS.md` first (project format §1, sim API §6,
views §9, kit motion §8). Ownership:

| Area | Files |
|---|---|
| A · controller + scene | `app/controller.js`, `app/hooks.js`, `app/scene/*` (three.js bench, arena, wires, picking), `app/Stage.jsx` |
| B · UI | `app/RoboticsApp.jsx` (default export, replaces the placeholder), `app/ui/*` (React panels), `app/robotics.css` (classes prefixed `rb-`) |
| D · code workspace (Arduino-IDE style) | `app/ide/*` (editor, toolbar, output console, serial monitor, serial plotter, library list, examples menu), `app/ide/ide.css` (classes prefixed `ide-`), `tests/robotics-ide.test.mjs` |
| E · wireless sim + libraries | `sim/net/*`, the Wi‑Fi/Bluetooth/BLE/web/ESP‑NOW libraries in `libs/` — see `../WIRELESS.md` |
| F · phone | `app/phone/*` — the virtual phone `<Phone />` (a button in the header and a dockable panel), see `../WIRELESS.md` |
| C · examples + missions | `app/examples/*.js` + `app/examples/index.js` (EXAMPLES), `app/missions.js` (MISSIONS), `tests/robotics-examples.test.mjs` |

## Controller (A) — `app/controller.js`
Framework-free, like the Electronics Lab's `src/game/Game.js`: one instance `robo` exported from `app/hooks.js` together with
`useRobo(...channels)` (useSyncExternalStore re-render on those channels).
```js
robo.project            // current project (CONTRACTS §1) — treat as read-only outside the controller
robo.sim                // the RoboticsSim (createRoboticsSim from ../sim/index.js)
robo.sel                // { kind: 'device' | 'wire', id } | null
robo.tool               // null | { kind: 'place', type, props } | { kind: 'wire', from: { dev, pin } }
robo.hoverPin           // { dev, pin } | null   (the UI shows the pin name / net)
robo.wireColor          // next wire colour
robo.running            // simulation running?
robo.codeDev            // id of the board whose sketch the editor shows (first MCU by default)
robo.compiled           // { [devId]: compile result } from the last compile
robo.mission            // active mission | null: { def, status: { pass, progress, notes, stars, usedSolution? }, awarded,
                        //   usedSolution (the mission's solution was loaded: no stars until Start over, or undo back to
                        //   the user's own build; status.usedSolution + a note say so), resumed (the kept build came back),
                        //   mine (the user's own build from before the solution was loaded, kept with the mission) }
robo.canRestoreMyBuild  // true when the solution is on the bench and the user's own build is kept: show "Bring back my build"
robo.view               // { mode: 'bench' | 'arena', follow: devId | null, cam: { n, kind: 'fit' | 'top' | 'focus' | 'follow' } }
robo.ready              // boot finished
robo.designId           // id of the saved design on the bench (null: never saved, or a new/example design)
robo.savedAt            // ms timestamp of the last save of that design (0 when none)
robo.dirty              // true when the bench differs from that saved design (parts, wires, sketches, tabs, world, name)
robo.loadN              // counts designs put on the bench (open, example, new, mission, loadProject): "a design was loaded"
robo.pace               // { factor, slow, note }: simulated ÷ real time while running, judged in 0.5 s windows;
                        //   slow only after it stays below 0.8 for 3 s of wall time (a short stall says nothing), and fine
                        //   again only after 1 s at 0.9 or better (no flicker at the edge). slow → note = 'running slower
                        //   than real time (×0.4)' (frozen PACE_OK object when fine). The first 1.5 s after Run / Upload
                        //   are not judged (shaders, boards booting: a pause that passes)
robo.alerts             // what went wrong while running, for the toasts: [{ id, tone: 'bad' | 'warn', cause, count, title,
                        //   text, fix, dev, pin, ev }], newest last, at most 4. One alert per cause: 'damage|<part>' (a
                        //   part, or its kit, was damaged: 'bad', title "<part> damaged") or 'power|<net>' (a supply
                        //   sagged, browned out, a USB fuse tripped, a USB port cut the power… on one rail; title "Power
                        //   problem on Arduino Uno R3 · 5V"). Power warnings are 'warn'; power errors are 'bad' ("The USB
                        //   fuse on the Arduino Uno tripped …": the board stays off until Reset). A repeat of the same
                        //   cause is merged (count + 1) instead of a new toast; a power error merged into a 'warn' alert
                        //   turns it 'bad' and it shows the error (text, fix, ev) from then on. text is the message of
                        //   the same event object the Events panel shows (ev), refreshed when that event's message
                        //   changes, so the toast and the Events panel never disagree. Alerts go away after 9 s (bad) /
                        //   6 s (warn) without a repeat
robo.dismissAlert(id)   // the user closed it: that cause stays quiet until 4 s pass without another report of it (a
                        //   closed warning does not keep a power error quiet; loading a design clears alerts and mutes)
robo.clearAlerts()      // drop every alert and mute (loadProject does)
robo.toasts             // [{ id, msg, kind: 'info' | 'warn' | 'error' }], at most 4, each gone after 4 s (7 s for errors);
                        //   robo.toast(msg, kind) adds one, robo.dismissToast(id) closes it ('ui')
robo.simDt              // simulated seconds advanced in the current frame (the scene animates by this, not real time)
robo.events             // the simulation's event list (sim.events: runtime warnings, errors, damage)
robo.canUndo, robo.canRedo, robo.boards (the design's microcontrollers), robo.arena (true in the arena)
robo.dev(id), robo.wire(id)   // the design's device / wire with that id, or undefined
robo.apiOnline, robo.designList   // the server answered at boot; the saved designs listed last (robo.designs())
// editing (all undoable, all emit 'project')
robo.pick(type, props?)            // choose a module to place (tool), Esc cancels (robo.cancel(); robo.cancelTool() keeps the
                                   // selection); robo.rotateTool(deg = 90) turns the part in hand (R)
robo.dropAt(type, props, pose, ignoreId?) → layout.js fitDrop: where a drop lands (snapped, or plugged into a breadboard)
robo.addDevice(type, props, pose) → id
robo.moveDevice(id, pose), robo.rotateDevice(id, deg = 90), robo.removeDevice(id), robo.duplicate(id)
robo.setProp(id, key, value), robo.setLabel(id, text)   // while stopped, an edit re-solves the circuit at once, so the
                                                        // inspector's readings (current, voltage…) match the new value
robo.pinInfo(dev, pin) → { ref, label, kind, devLabel, gpio, v, net: [{ dev, pin, devLabel, label, ref }] } | null
                        // ref = "Potentiometer 2 · pin 3 (end)": one name per pin (a kit's pins without its sub-parts);
                        // exports pinName(label) ("pin 3 (end)", "5V") and pinRef(devLabel, label) build the same text
                        // (the lab's shared helpers from ../shared/names.js, re-exported: the sim and the UI use them too)
robo.startWire(dev, pin), robo.finishWire(dev, pin) → wireId | null, robo.cancelWire(), robo.removeWire(id), robo.setWireColor(color, applyToSelected)
robo.mount(devId, breadboardId) / robo.unmount(devId)    // plug a module into the breadboard under it
robo.select(sel), robo.undo(), robo.redo(), robo.clear(), robo.setName(name), robo.setHover(pin | null)
robo.setWorld(patch), robo.addWorldObject(kind = 'cube', at?) → id, robo.removeWorldObject(id)   // the arena / bench world
robo.setCode(devId, source), robo.setTabs(devId, tabs), robo.showCode(devId)
robo.merged(devId) → { source, lines, map(line) → { tab, line } }   // ide/tabs.js mergeTabs: main sketch + tabs, as compiled
robo.sourceOf(devId) → merged(devId).source                         // what Run compiles; Run names the tab of an error
// running
robo.compile(devId?) → results, robo.upload(devId), robo.run() (compiles first; refuses with a clear message when compile
fails), robo.stop(), robo.reset(), robo.repair(devId) (replace a damaged part)
robo.setEnv(devId, key, value)     // sensor inputs and controls (pot, button, joystick, temperature…), saved in project.env so a
                                   // reload keeps them. 'push' (a one-off shove of a car or balance bot, CONTRACTS §8) only goes
                                   // to sim.setEnv and is never saved (an old save that kept one is cleaned when it loads)
robo.serialWrite(devId, data)      // data: text, or a Uint8Array that reaches the monitor's write() unchanged (raw bytes)
robo.phoneWrite(text), robo.remoteKey(key)
robo.setSpeed(x)
robo.phoneConfig / robo.setPhoneConfig(patch)   // phone apps' saved settings, stored in project.phone (not part of undo);
                                                // unset → one stable frozen {} (safe in useSyncExternalStore selectors)
// project.phone.settings is what the phone remembers ({ known: { ssid: password }, lastWifi, paired: { address: { name,
// pin, dev, label } } }, WIRELESS.md): it belongs to the phone, not the design, so loadProject (and newProject, examples,
// missions) carries it into the design it opens, merged with what that design saved (the phone's own entries win, the
// design adds what the phone doesn't know yet; capped and checked by sim/net/phone.js savedMemory). The other apps'
// settings stay with their design. Exported: carryPhoneMemory(fromProject, toProject) → toProject or a merged copy
robo.camera('fit' | 'top'), robo.follow(devId | null), robo.resetWorld()   // camera buttons; resetWorld puts robots back
// 'fit' frames everything; in the arena with a robot: the robot where it stands now and a 60 cm square of floor centred
// on it (and what stands there), so the robot is readable even in a wide, low bench (a 20 cm car is about 125 × 85 px in
// an 832 × 384 px view); the view then moves with the robot as it drives, until the camera is moved by hand or following
// is turned off. 'top' looks straight down at the whole arena (walls, obstacles, track): "View the whole arena from
// above". In the arena without a robot, and on the bench, 'fit' shows everything. Run in the arena follows the driving
// robot on its own (cam.kind 'follow': the camera comes close) unless the user turned following off.
// files
robo.newProject(board = 'uno'), robo.loadProject(project), robo.exportIno(devId) → { name, text }
robo.loadExample(id) → true | false (a Promise of that while the examples are still loading)
robo.save(name, { asNew = true }) → meta | null   // asNew: a new saved design (Save as); else api.updateDesign(designId)
robo.saveOver() → meta | null                     // "Save": over the open design (a new one when never saved or deleted)
robo.designs() / robo.open(id) / robo.deleteDesign(id)    // via src/shared/api.js with kind 'robotics'
robo.renameDesign(id, name) → Promise<boolean>   // api.updateDesign(id, { name }); the open design takes the name and stays
                                                 // clean; toasts "Renamed to “X”." or what went wrong (deleted: 404, no server)
// autosave: 'robotics:autosave' (+ ':meta' = { designId, clean, savedAt, mission }, so a reload keeps "saved / changed" and
// the open mission). Each mission keeps its own build under 'robotics:mission:<id>' (+ ':meta' = { usedSolution }, and
// ':mine' = the user's own build while the solution is loaded)
robo.report() → sim.report(), robo.checks() → sim.checks()
// examples and missions: imported on first use (their own chunks). Reading robo.examples / robo.missions starts the
// load and gives a stable [] until the list arrives ('ui' and 'mission' are emitted then; subscribe to 'ui').
robo.examplesLoaded, robo.missionsLoaded            // true once the list is there (then robo.examples is a plain array)
robo.loadExamples(), robo.loadMissions() → Promise<list>   // "Try again" (always tries at once)
robo.loadFailed         // { examples, missions }: the last load of that list failed. One toast when it starts failing;
                        //   reading robo.examples / robo.missions retries on its own only after a back-off (2, 5, 15,
                        //   30, then every 60 s), so a broken chunk is not fetched (and toasted) on every render
// new RoboController({ loaders: { examples, missions } }): () => Promise<list> (tests; default: the lazy chunks)
// missions
robo.startMission(id, { fresh = false }) → true | false (a Promise of that while the missions load)
                        // brings back the build kept for that mission (toast says so); fresh: from the starter
robo.restartMission()   // "Start over from the starter" (clears usedSolution; one undo brings the build back)
robo.restoreMyBuild()   // "Bring back my build": the user's own build replaces the loaded solution (stars count again);
                        //   one undo puts the solution back. Works after leaving the mission and after a reload: loading
                        //   the solution keeps the build under 'robotics:mission:<id>:mine' (dropped when it was only the
                        //   starter). → true | false
robo.missionStatus()    // also checked once as Run starts, so a mission's samplers watch from t = 0
robo.exitMission()      // back to the free design (the mission's build stays kept)
robo.resuming           // Promise → true when a mission that was open at the last reload came back (null: none was open)
robo.on(channel, fn) → off; robo.emit(channel)
// channels: 'project', 'sel', 'tool', 'hover', 'run' (also when robo.pace changes), 'tick' (~10 Hz while running), 'serial',
// 'events', 'compile', 'mission', 'view', 'ui', 'file' (a save finished, a design was loaded, robo.dirty flipped),
// 'alerts' (robo.alerts changed)
```
The controller owns the animation loop (requestAnimationFrame): while running it advances the simulation by the real
frame time, catching up at most 250 ms per frame in 50 ms chunks and stopping after ~45 ms of work (a slow computer runs
in slow motion and `robo.pace` says so; a hidden tab doesn't count), then the scene updates views by `robo.simDt`.

Robots carry what sits on them: a part rides along with a driving robot (car, balance bot) only when its centre is on
the robot's chassis footprint, or when it is plugged into a breadboard that rides (`scene/layout.js ridersOf`). A wire
from a riding part to one left on the bench stretches as the robot drives; past a jumper's length (20 cm, or the
wire's own length if longer) the controller warns once per robot and part (event + toast, naming both and the fix).
`robo.tethers()` lists those wires (measured once per wiring).

Placeholders exist for files other areas import before they are written: `app/Stage.jsx`, `app/ide/index.js`,
`app/phone/index.js`, `app/examples/index.js` (EXAMPLES), `app/examples/wireless.js` (WIRELESS_EXAMPLES), `app/missions.js`
(MISSIONS), `app/missions-wireless.js` (WIRELESS_MISSIONS). The controller imports them on first use and lists
`[...EXAMPLES, ...WIRELESS_EXAMPLES]` and `[...MISSIONS, ...WIRELESS_MISSIONS]` (robo.loadExamples / robo.loadMissions). Dev-only page for the scene engineer: `#/robostage` → `app/scene/Playground.jsx`.

## Scene (A) — `app/scene/` and `app/Stage.jsx`
`<Stage />` mounts the three.js canvas (`scene/RoboScene.js`, its own lazily loaded chunk; same renderer quality as
`src/three/Scene3D.js`) with what floats over it: what a click will do now (placing / wiring banner), the camera buttons and
the "slower than real time" note. Pass `robo` to drive another controller (the dev playground `#/robostage` does).
- **Start-up:** every shader the bench needs is compiled with `renderer.compileAsync` before the first frame ("Setting up the
  bench…" shows until then; `scene.ready` resolves after it). A kind of part the bench has not drawn yet, and the ghost of a
  part being placed, appear once their own shaders are ready, so the page never stalls while they link.
- **Drawing:** on demand while idle, every frame while the simulation runs. Under a full-screen dialog (`aria-modal` on an
  overlay that covers the whole bench) it does not draw while idle and draws about 4 frames a second while running; a
  phone sheet or a small dialog beside the bench changes nothing.
- **Bench mode:** a large workbench with a cutting-mat grid in mm, devices from `createModuleView`, wires as soft sagging
  tubes between `view.pins` positions (colour per wire, bundled neatly, highlight on hover, the whole net highlighted when a
  pin is hovered), pins glow on hover with a label (DOM, read by assistive tech), outline on selection. Click-to-place with
  a ghost, drag to move (snap to 2.54 mm), R turns, Del deletes, Ctrl/Cmd+D duplicates, Ctrl/Cmd+Z / Shift+Z undo / redo,
  F and T for the camera, double-click comes close to a part, click a pin then another pin to wire (Esc cancels), click a
  wire to select it. Interactive controls (`view.controls`): drag pot knobs and sliders, press buttons, flick switches,
  push the joystick, turn and press the encoder.
- **Where a part lands:** where the pointer meets the surface it is put down on: a breadboard's top (a module whose pins
  land on free holes plugs in; the preview shows which holes, green or red), a driving robot's deck, or the floor. Parts
  never overlap: a drop on a taken spot goes to the nearest free place (5.08 mm steps, up to 60 cm away, inside the arena
  when aimed there); when there is none the ghost turns red and the drop is refused with a message naming what is in the
  way.
- **A robot's deck:** a part aimed anywhere over a car's or balance bot's chassis lands on its deck (a flat surface at the
  deck height, like a breadboard's top), even where the pointer first meets a wheel or a sensor, and rides the robot (its
  centre is on the chassis: `layout.js ridersOf`). It stays on that deck: when the spot is taken, the free place is looked
  for only on the deck (centre on the chassis, also after snapping); a deck with no room refuses it ("There's no room left
  for the LED on the Robot car, 2WD: it would overlap the …") instead of dropping it on the floor beside the robot. A part
  dropped on a robot standing away from its design pose (after a run) is stored relative to the chassis, so it rides where
  it was aimed. What rides a balance bot leans with its body.
- **Arena mode** (`project.world.kind === 'arena'` or any car / balance bot present): floor with the track, walls,
  obstacles, objects; moving kits' roots follow `dev.phys.pose`. A wire from a riding part to one left on the floor is
  drawn pulled tight once the robot is further away than the wire is long.
- **Camera** (`robo.view.cam`, the buttons bottom right): the first button frames everything ("Show everything"); in the
  arena with a robot it frames the robot and a 60 cm square of floor around it, with what stands there ("Show the Robot
  car, 2WD and the floor around it", also the view a design opens with), and then moves with the robot as it drives. The
  second looks straight down: in the arena at the whole arena ("View the whole arena from above"). Follow (with a robot)
  stays close to it as it drives; the last button puts the robot and objects back where they started.
- World objects for the arm on the bench (cubes, balls) are drawn from `phys.world.objects`. Damage effects (smoke puff +
  red highlight on a damaged device), LED/laser light, OLED/LCD textures come from the views.

## UI (B) — `RoboticsApp.jsx`, `app/ui/*`
Header (`<LabSwitch current="robotics" />`, project name, Run/Stop/Reset, speed, Examples, Missions, Build sheet, Save/Open,
help). Left: module catalog by group with search (name, part number, keyword — e.g. "tp4056", "mpu", "servo"), each row with a
thumbnail (`models/thumbs.js`), one-line spec and an info button opening the pinout (`src/shared/pinout`, `<PinoutModal module=… />`).
Centre: `<Stage />`. Right: inspector for the selection (name, description, props editor from manifest `edit`, live info
rows, env controls for sensors, pin list with what each pin is wired to, the compact pinout diagram, damage/warnings), or for a
wire (ends, net, colour). A resizable dock (bottom on wide screens, full-screen sheet on phones) holds the code workspace
`<CodeWorkspace />` from area D plus these tabs: IR remote, Checks (live list of `checks()` and runtime events, click to select the device), Power (live rail voltages/currents).
Build sheet modal: BOM, wiring table, power budget, torque table, pin map, warnings, Print and "Download .ino".
Missions panel: brief, parts needed, goal progress, hints, stars (`api.setStars`). First-visit welcome with a 4-step
walkthrough. Responsive down to 390 px (panels become sheets). Keyboard shortcuts listed in help.

## Examples (C) — `app/examples/index.js`
`EXAMPLES = [{ id, title, blurb, level: 'starter' | 'intermediate' | 'advanced', tags, project }]` — complete, correct,
realistic projects with tidy layouts (poses), sensible wire colours (red +, black GND, others by signal) and well-commented
sketches. Required: Blink (Uno); Servo sweep (Uno + SG90, powered correctly); Pot → servo (Uno); 4-axis robotic arm
controlled by 4 pots (Uno + arm_4dof with MG996R/SG90 + 2S LiPo → UBEC 5 V 3 A + 1000 µF across the servo rail, common
ground); 6-axis arm on an ESP32 with a PCA9685 + 5 V 10 A supply and an OLED showing joint angles, with a serial command
interface ("B90 S45 …") and a recorded pick-and-place sequence; Obstacle-avoiding car (Uno + L298N + HC-SR04 on car_2wd + 2S
18650); Line follower (ESP32 + TB6612 + car_2wd line sensors); Self-balancing robot (ESP32 + MPU6050 + DRV8833 on balance_bot,
PID); Tilt meter (ESP32-C3 SuperMini + MPU6050 + SSD1306, battery-powered from an 18650 through a TP4056 and an MT3608);
Weather station (ESP32 + BMP280 + DHT22 + LCD 16×2 I2C); Stepper (28BYJ-48 + ULN2003); Linear stage homing (NEMA 17 +
A4988 + limit switches, AccelStepper); NeoPixel ring (Uno + WS2812 + 5 V supply); Bluetooth car (Uno + HC-05 + L298N);
IR-remote pan-tilt (Uno + IR receiver + pan_tilt); Kitchen scale (HX711 + load cell + TM1637). Every example must compile, run
without damage or error events, and do what it says — verified by `tests/robotics-examples.test.mjs` running each one headless
with `createRoboticsSim` for a few simulated seconds and checking concrete outcomes (servo angles, LED states, serial text,
car moved, arm holds a cube…).

## Missions (C) — `app/missions.js`
`MISSIONS = [{ id: 'robo-01', title, level, brief, learn, needs: [{ type, n, note }], goal, hints: [], starter: project | null,
check(sim, project) → { pass, progress (0–1), notes: [], stars (1–3) }, solution: project }]` — 10–14 missions in rising
difficulty that teach what matters when building for real: blink an LED with the right resistor; read a button with
INPUT_PULLUP; move a servo to 90° and power it properly; steer a servo with a pot; drive a DC motor through a driver (never
from a pin) and reverse it; power an ESP32 project from a Li-ion cell safely (TP4056 + boost/LDO); wire an I2C OLED to an
ESP32-C3 SuperMini on the right pins; read an MPU6050 and show the tilt; build a 4-axis arm that reaches a target and lifts a
cube without stalling; drive 6 servos with a PCA9685 and the right supply; make the car avoid a wall; follow a line;
balance the robot for 10 s. Each `solution` must pass its own check in the test; a plausible wrong build must fail with a
helpful note (e.g. servo powered from the Uno 5 V pin → brownout).

## Code workspace (D) — `app/ide/`, modelled on the Arduino IDE
The user asked to program the microcontrollers and receive their output in a terminal, "similar to the Arduino IDE".
Export `<CodeWorkspace />` (and `<SerialMonitor devId />`, `<SerialPlotter devId />` for reuse). It talks only to `robo`
(area A) and the sim/lang APIs. Must feel like the real IDE 2.x while being original in look (no Arduino logo/branding):
- **Toolbar**: Verify (✓, Ctrl/Cmd+R), Upload (→, Ctrl/Cmd+U), board + port selector ("Arduino Uno on COM3", "ESP32 Dev Module on
  /dev/cu.usbserial-0001", "ESP32C3 Dev Module", "NodeMCU 1.0 (ESP-12E)", "Raspberry Pi Pico") listing the project's boards;
  the port exists only while that board's USB cable is plugged in (`props.usb`), otherwise upload fails like the IDE ("Failed
  uploading: no upload port provided"). Serial Monitor (Ctrl/Cmd+Shift+M) and Serial Plotter buttons on the right.
- **Editor**: CodeMirror 6 (installed: codemirror, @codemirror/lang-cpp, @codemirror/theme-one-dark or an original dark theme
  in the site's colours), line numbers, bracket matching, auto-indent, comment toggle (Ctrl/Cmd+/), find/replace, Auto Format
  (Ctrl/Cmd+T, a small built-in C++ formatter), autocomplete for the Arduino core API, board constants and the methods of
  included libraries (from `LIBS`), hover help with one-line docs, compile errors and warnings as inline diagnostics with the
  message at the line, the line currently executing faintly highlighted while running. Sketch tabs: the main `.ino` plus extra
  tabs (`.ino` concatenated after the main file like the IDE does, `.h` tabs resolved for `#include "name.h"`), errors mapped
  back to the right tab and line; stored in the project (`project.code[devId]` stays the main file's text; extra tabs in
  `project.tabs[devId] = [{ name, text }]`). Unsaved-change dot on the tab; Ctrl/Cmd+S saves the design.
- **Output console** (below the editor): IDE-style compile log for the selected board ("Sketch uses 1 030 bytes (3%) of program
  storage space. Maximum is 32 256 bytes. Global variables use 9 bytes (0%) of dynamic memory, leaving 2 039 bytes for local
  variables. Maximum is 2 048 bytes."), errors in red as `sketch.ino:12:5: error: …` with a click to jump, and realistic upload
  logs per board family — avrdude-style for AVR, esptool-style for ESP32/ESP32-C3/ESP8266 (connecting, chip type, writing at
  0x00010000… (n %), hard resetting via RTS pin), UF2 copy for the Pico — paced over ~1–3 s of real time with a progress bar.
  Upload = `sim.upload(devId)`: the board restarts and runs the new program; if the simulation is not running, uploading powers
  it up over USB (like plugging the board in).
- **Serial Monitor** (a terminal, like the IDE 2.x panel): message input line + Send (Enter), line-ending select (No Line Ending,
  Newline, Carriage Return, Both NL & CR), baud select (300 … 2 000 000); a baud that differs from the sketch's `Serial.begin`
  shows garbled characters exactly like a real mismatch, with a hint chip "Sketch uses 9600 baud"; autoscroll toggle, timestamps
  toggle (hh:mm:ss.mmm ->), clear, copy; opening it resets AVR boards (DTR) and shows the ESP32 ROM boot log at 115200; output
  is per board (one tab per board when there are several); fast output is batched so 10 000 lines/s never freezes the page
  (virtualised list, cap with "older lines trimmed").
- **Serial Plotter**: same parsing rules as the IDE ("1,2,3", "1 2 3", "a:1,b:2" labelled series), up to 8 series, auto-scaling
  Y axis, a scrolling window of the last 50–500 points, legend with toggles, pause, interpolate toggle; canvas-drawn, 60 fps.
- **Library list** (side panel, like the Library Manager but read-only): every supported library from `LIBS` with its one-line
  doc, the boards it works on, and an "Include" button that inserts the `#include` line; unsupported common libraries are
  listed greyed with an explanation.
- **Examples menu** (File → Examples style): built-in basics written by us (Blink, BlinkWithoutDelay, Button, DigitalReadSerial,
  AnalogReadSerial, Fade, ReadAnalogVoltage, StateChangeDetection, Debounce, Tone, SerialEvent/serial commands, Sweep, Knob,
  Calibration, Smoothing) and per-library examples (OLED text/graphics, LCD hello, MPU6050 readings, PCA9685 servos, NeoPixel
  rainbow, Stepper, AccelStepper, DHT, HX711, VL53L0X, BMP280, IR remote, HC-05) that open in the editor of the current board
  (the full wired projects are area C's EXAMPLES).
- Tests (`tests/robotics-ide.test.mjs`, pure helpers only): baud-mismatch garbling is deterministic and identity at the right
  baud, plotter line parsing matches the IDE rules, the formatter is idempotent and keeps code compiling, tab merging maps
  error lines back correctly, upload-log generator output for each board family.
