// Robotics Lab — 3D views of the actuators and robot kits (CONTRACTS §9): KIT_VIEWS[type](dev, ctx) → view.
// view = { root, pins, pinNormals, update(dev, dt) → true when something moved, dispose(), …extras }.
// root.userData = { type, devId } like the module views; dispose() frees only the view's own geometry (shared
// cached geometry/materials stay), detaches the root and is safe to call twice.
//   servos  (kits-servos.js)   horn angle from dev.phys.angle (continuous FS90R: spins from dev.phys.speed at the
//                              datasheet rpm for drive.vSupply); 3-wire lead ending in a female GND/VCC/SIG
//                              connector, pins at its openings. Extras: horn.
//   motors  (kits-motors.js)   shafts turn from dev.phys.angle (rad for DC motors, deg for steppers); pins at the
//                              solder tabs / connector openings.
//   arms    (kits-arms.js)     joint chain identical to the §8 forward kinematics; jaws exactly phys.gapMm apart.
//                              Extras: tip, grip (Object3D markers), jaws { L, R }. Draws the held object only
//                              when ctx.object(id) → { kind, size, color, pos?, rot? } is given (at pos/rot, the
//                              phys.world.objects fields, when present, else between the jaws).
//   cars, balance bot (kits-vehicles.js)  wheels from dev.phys.wheels, body tilt from dev.phys.tilt.
//                              Extras: wheels { L, R } / { FL, RL, FR, RR }, body (balance bot).
//   pan-tilt, linear stage (kits-rigs.js)  Extras: pan, tilt groups; carriage, screw groups, levers { MIN, MAX }.
// Kits read dev.phys first and fall back to their sub-devices through ctx.device(`${dev.id}/${KEY}`). Each kit's
// manifest pins stand on small header strips on the kit base, in manifest order per header side. The root never
// moves (the app places it from phys.pose); only parts inside it do. The balance bot's pins ride on its tilting body,
// so its pins/pinNormals vectors are updated in place by update().
import { SERVO_VIEWS } from './kits-servos.js';
import { MOTOR_VIEWS } from './kits-motors.js';
import { ARM_VIEWS } from './kits-arms.js';
import { VEHICLE_VIEWS } from './kits-vehicles.js';
import { RIG_VIEWS } from './kits-rigs.js';

export const KIT_VIEWS = { ...SERVO_VIEWS, ...MOTOR_VIEWS, ...ARM_VIEWS, ...VEHICLE_VIEWS, ...RIG_VIEWS };
