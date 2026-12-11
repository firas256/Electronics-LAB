# Electronics Lab

A 3D breadboard electronics lab that runs in your browser. Search for any component, plug it into a breadboard, wire it up, and a real circuit simulator runs what you built: LEDs light up (or burn out), motors spin, 555 timers oscillate and relays click. Measure everything with a multimeter and a two-channel oscilloscope, and work through 21 missions that get harder as you go, or build anything you like in the sandbox.

It's a React site with a small Python server, and it all runs on your own computer.

## Quick start

You need **Python 3.10+** and **Node.js 18+**.

```bash
./start.sh
```

On Windows, run `start.bat`. The script:

1. creates a Python virtual environment in `backend/.venv` and installs FastAPI and Uvicorn,
2. installs the React app's packages and builds the site into `frontend/dist`,
3. starts the server at **http://127.0.0.1:8000** and opens it in your browser.

Run it again any time; it only reinstalls or rebuilds when something changed. Use `./start.sh --port 9000` for another port.

## Playing

- **Camera**: drag to orbit, right-drag (or Shift-drag) to pan, scroll to zoom, double-click a part to focus on it. Use **T** for the top view, **V** for the 3D view and **0** to fit the board.
- **Components**: search the catalog on the left by name, type or value, for example `led`, `mosfet`, `zener`, `555`, `330`, `4k7`, `100uF` or `10nF`. Click a part, then click the breadboard holes for its legs. Chips and transistors drop in with one click; press **R** to rotate them first.
- **Missions**: the panel on the right lists the parts each mission needs. Click a listed part to pick it up with the right label (D1, Q1 …). Any other part from the catalog also works.
- **Editing**: click a part to inspect it (live current, voltage, temperature), change its value, flip its leads (**F**), rotate it (**R**) or remove it (**Del**). Drag parts or wire ends to move them. **Ctrl/Cmd+Z** undoes.
- **Instruments**: the multimeter (volts, mA, A, ohms, continuity, diode test, frequency) and the oscilloscope sit at the bottom of the bench. Pick up a probe, then click a hole.
- **Views**: *Current* animates the current through wires and parts; *Voltage* colours every breadboard strip by its voltage.
- **Stars**: one for solving a mission, one if nothing burned out, one if you used no hints.

## The physics

The simulator is a modified nodal analysis (MNA) solver with Newton–Raphson iteration and adaptive BDF2 time steps, the same approach as SPICE. Every part has a real model:

| Part | Model |
|---|---|
| Resistors, pots, LDR, NTC thermistor | Ohm's law; the LDR follows the light level and the NTC the room temperature (B = 3950) |
| LEDs, diodes, Zener, Schottky | Shockley diode equation with series resistance and reverse breakdown |
| NPN / PNP transistors | Ebers–Moll with high-injection roll-off |
| N / P MOSFETs | Square-law model with body diode and gate capacitance (a floating gate keeps its charge) |
| Capacitors, inductors, relay coil | Companion models; electrolytics vent when reversed or over-volted |
| 555, 74HC logic, 4017, LM393, LM358, 7805 | Behavioural models with realistic supply limits and output drive |
| Motor, bulb, speaker, piezo, buzzer | Back-EMF motor, tungsten filament heating, tones at the simulated frequency |

Every part also has a thermal model: push too much current through it and it heats up, smokes and fails open, just like the real thing.

## Development

Run the Python server and the React dev server (with hot reload) side by side:

```bash
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/python run.py --reload --no-browser
```

```bash
cd frontend && npm install && npm run dev
```

Then open http://localhost:5173. The dev server forwards `/api` to the Python server on port 8000.

Tests:

```bash
cd frontend && npm test
```

```bash
cd backend && .venv/bin/python -m pytest
```

`npm test` builds a reference solution for every mission and runs the mission's own test against it, checks that known-wrong circuits fail, checks that parts taken straight from the catalog get the labels each mission expects, and checks the catalog search.

### Layout

```
backend/            FastAPI server: serves the built site and a JSON API
  app/main.py       progress, saved boards, sandbox designs and settings in SQLite (backend/data/lab.db)
  run.py            starts Uvicorn and opens the browser
frontend/           React + three.js app (Vite)
  src/sim/          circuit engine, part catalog with physics models, missions
  src/game/         game controller, component catalog and search, mission parts lists, storage client
  src/three/        3D bench: scene, camera, breadboard, part models, thumbnails
  src/ui/           React components: catalog, mission and inspector panels, instruments, dialogs
  tests/            mission tests and reference solutions
start.sh, start.bat one-command install, build and run
```

### API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | server status |
| GET | `/api/progress` | stars per mission |
| PUT | `/api/progress/{mission}` | save stars (keeps the best) |
| GET, PUT, DELETE | `/api/boards/{mission}` | the autosaved board of a mission |
| GET, POST | `/api/designs` | list and save sandbox designs |
| GET, PUT, DELETE | `/api/designs/{id}` | open, rename and delete a design |
| GET, PUT | `/api/settings[/{key}]` | sound, wire colour, last mission |

If the Python server isn't running (for example when the built `frontend/dist` folder is opened by another static server), the site keeps everything in the browser's local storage instead.
