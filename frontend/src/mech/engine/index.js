// Mechanics Lab engine (M-core) — pure JavaScript, no three.js / React / DOM, runs in Node.
//
// DESIGN RULES (what the 3D app follows)
// World: the build wall is the XY plane, x right, y up (gravity −y), z out of the wall, all in mm.
//   Holes are 8 mm apart: hole (i, j) is at x = 8i, y = 8j; i = 0…47, j = 0…35. Half holes (i or j ending in .5)
//   are slotted-beam positions, for gear pairs 12 / 20 / 28 mm apart. Layer k (0…5) is the slice z = 8k … 8k+8,
//   centred at z = 8k + 4. Every part has at: { i, j, layer } and an optional rot (0 | 90 | 180 | 270, degrees).
// Axles (type 'axle', props.len): axis 'z' (default) goes through hole (i, j) and spans layers layer … layer+len−1.
//   axis 'x' / 'y' runs along the wall in bearing blocks at height z = 8·layer + 4, from hole (i, j) for len holes
//   in +x / +y.
// Rotating parts (mount 'axle': gears, bevels, worms, pulleys, sprockets, cams, crank arms, levers, doors, drums,
//   dials, ratchets, Geneva parts, lead screws, the hand crank) sit at a point on an axle: for z axles that is hole
//   (i, j) at their layer; on x/y axles it is the point (8i, 8j, 8·layer+4) on the axle's line. The axle is found
//   automatically (or named with part.axle). They turn with the axle unless props.free (an idler on a bearing).
//   rot is the part's angle at rest (where a crank pin, lever, door, cam lobe or Geneva pin points; 0 = +x).
//   A lead screw starts at its point and runs props.len mm along its axle (+axis).
// Motors (type 'motor') drive the axle in their hole: for a z axle the motor is behind the wall and the axle must
//   start at layer 0; for an x/y axle the motor sits at the axle's end (its point within 8 mm of the axle's line).
// Linear parts (mount 'guide': rack, slider, follower, nut, weight) move along u = direction of rot in the wall
//   plane (0 → +x, 90 → +y, 180 → −x, 270 → −y). Their position x (mm) is measured from their hole along u.
//   Rack: its pitch line runs through its hole along u; it spans props.len mm from the hole. It must stay under its
//     pinion (x is limited so the pinion stays 4 mm inside either end).
//   Slider: guide from its hole to props.travel mm along u. Its wrist pin is at its hole + x·u.
//   Follower: its hole is its tip, fully down; u points away from the cam centre; it lifts x = R(cam) − distance.
//   Nut: rides the lead screw it sits on (its u becomes the screw's +axis); weight: hangs, u is always +y.
// What "mesh" means (tolerance ±0.3 mm on centre distances):
//   spur–spur: parallel axles, same layer, centres (T1 + T2)/2 apart → ratio −T1/T2.
//   bevel–bevel: crossing axles (lines meet); each gear sits the OTHER gear's pitch radius from the crossing point.
//     16T bevels have 8 mm radius, so: one layer in front of / one hole beside the crossing point.
//   worm–spur gear: crossing axles, the gear's mid-plane contains the worm axis, worm centred on the gear
//     (±6 mm), axis distance 4 + T/2 mm. Ratio starts/T per turn. 1-start worms are self-locking.
//   rack–pinion: pinion on a z axle in the rack's layer, pinion centre T/2 mm from the rack line → x = r·θ.
//   lead screw–nut: nut on the screw's line in its span → x = −lead·θ/2π (right-hand thread).
//   cam–follower: same layer, follower line through the cam centre, tip between 16 mm and 16 + lift from it.
//   Geneva: driver and wheel on z axles in one layer, centres 16/sin(180°/slots) apart (22.6 mm = 2 holes
//     diagonally for 4 slots; 32 mm for 6), same slot count.
// Links (design.links, { id, type, a, b, props }):
//   belt  — two GT2 pulleys on parallel axles in one layer. props.crossed reverses. props.length = pitch length in
//     mm (even); leave it out and the right stock belt is used (analysis.belts[id] says which). Wrong length → error.
//   chain — two sprockets, same rules; props.links = number of links (default: what fits).
//   rod   — crank arm / lever / door pin to another such pin (four-bar, 'hinge') or to a slider ('crank').
//     props.len = centre-to-centre mm; default = the distance between the pins as placed. Both ends in the same or
//     next-door layers; the cranks must be on z axles.
//   rope  — winch drum (z axle) to a weight hanging below it, rope on the side nearest the weight. It only pulls:
//     with the weight down on the floor the drum keeps paying out slack rope (linkPose(id).slack, mm).
//
// API (see solve.js for the sim object, missions.js for MISSIONS):
//   createMechSim(design) → sim: rebuild, analysis, step, state, drives, set, time, trace, pose, linkPose, explain,
//   checkMission. design = { version: 1, parts: [{ id, type, props, at: { i, j, layer }, rot?, axis?, axle?,
//   fixed? }], links: [{ id, type, a, b, props? }] }.
export { PARTS, CATEGORIES, LINKS, MOTORS, HAND, GEAR_TEETH, BEVEL_TEETH, PULLEY_TEETH, SPROCKET_TEETH, CAM_BASE,
  WORM_R, GENEVA_PIN, isRotary, isLinear, propsOf, searchParts, pulleyR, sprocketR, genevaC } from './parts.js';
export { MISSIONS, missionById } from './missions.js';
export { WALL, PITCH, MESH_TOL, layerZ, pointOf, dirOfRot } from './geom.js';
export { normalizeDesign, wrapLength, stockBelt, stockChain, camRadius } from './analyze.js';
export { createMechSim, countParts, makeProbe } from './solve.js';
export { previewPart, beltFor } from './preview.js';
