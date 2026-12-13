// Robotics Lab — what kit-mounted sensors physically sense. Stand-alone sensors are left alone: their env
// is whatever the user set with sim.setEnv.
import { raycastInto, trackDistance, NO_ECHO } from './world.js';
import { DEG, G, clamp } from './params.js';

// HC-SR04: the 40 kHz beam is a cone of about ±7.5°. The nearest echo inside the cone wins. A surface hit at
// more than ~55° from head-on reflects the sound away and returns no echo (a real sonar blind spot).
// Runs every physics step for every sonar: the rays and the hit go into reused scratch (no allocation).
const CONE = [-7.5, -3.75, 0, 3.75, 7.5].map(a => a * DEG);
const CONE_COS = CONE.map(a => Math.cos(a)), CONE_SIN = CONE.map(a => Math.sin(a));
const MAX_INCIDENCE_COS = Math.cos(55 * DEG);
const RAY_D = [0, 0, 0], HIT = { dist: 0, normal: [0, 0, 0], kind: null, id: null };
export function sonarRange(world, origin, dir, opts) {
  let best = NO_ECHO;
  for (let k = 0; k < CONE.length; k++) {
    const c = CONE_COS[k], s = CONE_SIN[k], d = RAY_D;
    d[0] = dir[0] * c + dir[2] * s; d[1] = dir[1]; d[2] = -dir[0] * s + dir[2] * c;      // turn the ray about +Y
    const hit = raycastInto(world, origin, d, opts, HIT);
    if (!hit) continue;
    const n = hit.normal, cosInc = -(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]);
    if (cosInc >= MAX_INCIDENCE_COS && hit.dist < best) best = hit.dist;
  }
  return best;
}

// TCRT5000 over the floor: white floor reflects ~85 % of the IR, black tape ~6 %. The sensor sees a spot about
// 4 mm across, so straddling the tape edge gives an in-between value.
const SPOT_R = 2, WHITE = 0.85, BLACK = 0.06;
// writes { reflect, black } into `out` (a line sensor's env, every physics step)
export function lineReadingInto(world, x, z, out) {
  const d = trackDistance(world.track, x, z);
  if (!Number.isFinite(d)) { out.reflect = WHITE; out.black = false; return out; }
  const cover = clamp((world.track.width / 2 + SPOT_R - d) / (2 * SPOT_R), 0, 1);
  out.reflect = WHITE * (1 - cover) + BLACK * cover; out.black = cover > 0.5;
  return out;
}
export const lineReading = (world, x, z) => lineReadingInto(world, x, z, { reflect: 0, black: false });

// MPU6050 lying flat on a body that pitches by `tilt` (rad, + = top leaning forward) about the kit's X axis.
// Chip axes: +X to the kit's right (+X), +Y forward (kit −Z), +Z up. The accelerometer reads specific force
// (acceleration minus gravity) in g, the gyro °/s. aFwd/aUp: acceleration of the chip in m/s² (world frame,
// forward = direction of travel); latAcc: sideways acceleration to the left (turning); yawRate rad/s.
export function imuReading({ tilt, tiltRate, aFwd = 0, aUp = 0, latAcc = 0, yawRate = 0, tempC = 25 }) {
  const c = Math.cos(tilt), s = Math.sin(tilt);
  const fF = aFwd, fU = aUp + G;
  return {
    ax: -latAcc / G,
    ay: (fF * c - fU * s) / G,
    az: (fF * s + fU * c) / G,
    gx: -tiltRate / DEG,
    gy: -yawRate * s / DEG,
    gz: yawRate * c / DEG,
    tempC,
  };
}
