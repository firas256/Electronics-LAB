# Mechanics Lab — spec and the contract between M-core and M-app

A separate page of the site (`#/mechanics`) where people build real mechanisms in 3D and see exactly how they move:
gears, idlers and compound trains, bevel and worm gears, rack and pinion, belts and chains, cams, crank-slider,
four-bar linkages, hinges and doors, lead screws, Geneva drives, ratchets, levers, winches lifting weights — driven by a
hand crank or a DC gear motor with a real torque–speed curve. Missions get harder step by step; a sandbox has everything.
It is an original game in the same spirit as the Electronics Lab — no copied names, art or levels from any product.

```
src/mech/
  SPEC.md                 this file
  engine/                 M-core: pure JS, no three.js/React/DOM (runs in Node)
    parts.js              PART definitions (catalog data, geometry numbers, ports)
    solve.js              kinematics + dynamics solver
    missions.js           MISSIONS (ids 'mech-…') with goal checks and reference solutions
    index.js              re-exports + createMechSim()
  three/                  M-app: 3D models and the scene
  ui/                     M-app: React components
  MechApp.jsx             M-app: the page (default export, replaces the placeholder)
  mech.css                M-app: styles, every class prefixed `mech-`, using the shared CSS variables
frontend/tests/mech.test.mjs   M-core tests (`node tests/mech.test.mjs` exits 0) — every mission's reference solution passes, wrong builds fail
```

## World and placement
- A vertical build wall (pegboard) in the XY plane facing +Z, holes on an 8 mm grid; parts sit in layers in front of it
  (layer k at z = 8·k + 4 mm, k = 0…5). Units mm, radians internally, rpm/N·m/N/mm/s for users.
- An axle goes through a hole (grid i, j) and spans layers [z0, z1]. Rotating parts (gears, pulleys, cams, cranks,
  drums, wheels, Geneva, ratchet) mount on an axle at a layer and turn with it (unless marked `free` = idler on bearing).
- Perpendicular axles for bevel and worm gears run parallel to the wall in bearing blocks (axis 'x' or 'y').
- Linear parts (rack, slider/piston, follower, lead-screw nut, carriage) run on a guide placed on the grid.
- Gears are module 1 (pitch radius = teeth / 2 mm): 8, 12, 16, 20, 24, 36, 40, 56 teeth. Two gears mesh when they are in the
  same layer and the centre distance equals the sum of pitch radii within ±0.3 mm (on an 8 mm grid that includes diagonals:
  √2·8, √5·8 …; also allow half-hole slotted beams at 4 mm if you need more pairs — document it). Overlapping gears that do
  not mesh collide (an error the UI shows in red).

## M-core API (engine/index.js)
```js
export { PARTS, CATEGORIES } from './parts.js';   // PARTS[type] = { type, name, cat, desc, kw, props, edit, ports, size, … }
export { MISSIONS } from './missions.js';         // [{ id: 'mech-01', title, brief, needs: [{ type, props?, n }], goal, hints, stars, setup?, solution }]
export function createMechSim(design) → sim
// design = { version: 1, parts: [{ id, type, props, at: { i, j, layer }, rot?: 0|90|180|270, axis?: 'z'|'x'|'y', axle?: id }], links: [{ id, type: 'belt'|'chain'|'rod', a, b }] }
sim.rebuild(design)                  // re-analyse after an edit
sim.analysis → {
  bodies: [{ id, parts: [ids], kind: 'rot' | 'lin' | 'link', ratio /* d(body)/d(input) */, dir: ±1, driven: bool }],
  meshes: [{ a, b, kind: 'spur' | 'bevel' | 'worm' | 'rack' | 'belt' | 'chain' | 'screw' | 'cam' | 'crank' | 'hinge', ratio }],
  problems: [{ level: 'error' | 'warn', parts: [ids], msg, fix }],   // jammed loops, collisions, two drives fighting, nothing driven, belt too long…
  locked: bool,                       // jammed (over-constrained) → nothing moves
  selfLocking: [ids],                 // worm stages that the load cannot back-drive
}
sim.step(dt)                         // advance dynamics: drives (motor torque–speed, hand crank speed), inertia, loads, friction, efficiencies
sim.state(partId) → { angle, omega /* rad/s */, rpm, torque /* N·m on that part */, x /* mm */, v /* mm/s */, force /* N */, power /* W */, stalled }
sim.drives                           // [{ id, type: 'motor' | 'crank', on, volts, … }]
sim.set(partId, key, value)          // live controls: motor on/off/volts/direction, crank speed, brake
sim.time
sim.trace(partId) → [[t, value]]     // last ~10 s for plots (angle or position)
sim.checkMission(mission) → { pass, stars, notes: [string], measured: { … } }
```
- Kinematics: one driving degree of freedom per connected mechanism (a motor or a crank). Ratios propagate through the
  graph (spur −N1/N2, idler keeps magnitude, belt/chain +r1/r2 (crossed belt −), bevel 90°, worm 1/Nwheel per start, rack
  x = r·θ, lead screw x = lead·θ/2π, crank-slider and four-bar in closed form (non-linear: report instantaneous ratio),
  cam follower lift from the cam profile, Geneva intermittent, ratchet one-way). Loops with consistent ratios are fine;
  inconsistent loops jam.
- Dynamics: input equation J_eff·dω/dt = τ_drive(ω) − Σ τ_load reflected / η, with J_eff = Σ J_i·ratio_i² + Σ m_j·(dx_j/dθ)²;
  gear efficiency (spur 0.98, bevel 0.95, worm 0.4–0.7 by lead angle, belt 0.96, chain 0.97, lead screw 0.3–0.7, rack 0.95),
  static friction, gravity on hanging weights (winch drum radius), springs, end stops on linear parts, stall when the
  required torque exceeds the motor stall torque. Motors: 'TT 1:48' (6 V: 200 rpm, 0.08 N·m stall), 'N20 1:100' (6 V: 300 rpm,
  0.04 N·m), '37 mm 1:30' (12 V: 330 rpm, 0.9 N·m), 'NEMA 17' (holding 0.45 N·m, max 600 rpm), hand crank (60 rpm, effectively
  unlimited torque up to 5 N·m before "too hard to turn").
- 10–14 missions in rising difficulty, e.g. turn the output; make it turn the same way (idler); 3× faster; 1:9 compound
  reduction; lift 2 kg with a weak motor; turn the corner (bevel); a hoist that holds its load with the motor off (worm);
  move a rack 100 mm (rack & pinion); a piston with a 60 mm stroke (crank-slider); open a door 90° (hinge + four-bar);
  lift a follower 15 mm once per turn (cam); a clock train 60:1; a Geneva step-advance; lift a carriage 80 mm in 10 s
  (lead screw). Each lists the parts it needs, a goal measured by the sim, hints, and 3-star criteria (fewest parts,
  efficiency, speed). Mission ids 'mech-01'…; progress via `api.setStars(id, stars)` from `src/shared/api.js`.

## M-app
- Same quality bar and look as the Electronics Lab (`src/apps/ElectronicsApp.jsx`, `src/three/Scene3D.js` for the renderer
  setup: tone mapping, MSAA + outline + bloom composer, pixel-ratio cap, on-demand shadows). Header with
  `<LabSwitch current="mechanics" />` (src/shared/LabSwitch.jsx), shared CSS variables (src/shared/shell.css). Do not import
  the Electronics Lab's styles.css; write `mech.css` with `mech-` prefixed classes.
- 3D: real-looking parts — involute-style gear teeth extruded (ExtrudeGeometry), meshing gears phased so teeth interlock
  while turning, metal axles, perforated wall, belts/chains that wrap and move, racks with teeth, cams and followers,
  connecting rods, hinged doors, lead screw threads, weights on ropes, motor housings, hand crank. Rotation and
  translation come only from the engine state each frame.
- Interaction: catalog with search and categories; click a hole to place, ghost preview that turns green when a gear will
  mesh; drag to move; rotate; delete; undo/redo; inspector with props, live rpm/torque/force and an explanation of the ratio
  chain ("Motor 200 rpm → 8T:40T = 1:5 → 40 rpm, torque ×4.9"); play/pause/step, speed; live plot of an output; labels over
  axles; problem list with highlight; missions panel with brief, needed parts, goal progress, stars; sandbox; save/load
  designs via `api.saveDesign(name, data, 'mechanics')` / `api.designs('mechanics')`; responsive down to 390 px wide.
