// Robotics Lab — pan-tilt bracket (two SG90s). pan = servo − 90 (yaw, + = left), tilt = servo − 90 (+ = up).
// The payload sits ~15 mm above the tilt axis, so tilting it adds a small gravity torque; a sonar or laser
// payload looks along the aim direction (raycast against the world, the floor included).
import { G, DEG, KGCM, kgcm, volts, servoParams } from './params.js';
import { toWorld, dirToWorld, raycast, NO_ECHO } from './world.js';
import { sonarRange } from './sensors.js';

const PAYLOAD_G = { none: 0, sonar: 9, laser: 4, camera: 20 };
const ARM = 0.015, ORIGIN_Y = 60;

export function panTiltAim(panDeg, tiltDeg, pose) {
  const p = panDeg * DEG, t = tiltDeg * DEG;
  const dLocal = [-Math.sin(p) * Math.cos(t), Math.sin(t), -Math.cos(p) * Math.cos(t)];
  const oLocal = [dLocal[0] * 10, ORIGIN_Y + dLocal[1] * 10, dLocal[2] * 10];
  return { origin: toWorld(pose, oLocal), dir: dirToWorld(pose, dLocal) };
}

export function stepPanTilt(kit, st, ctx) {
  const panDev = ctx.sub('PAN'), tiltDev = ctx.sub('TILT');
  const ps = panDev && ctx.st(panDev), ts = tiltDev && ctx.st(tiltDev);
  if (!ps || !ts) return;
  const payload = kit.props?.payload || 'none', m = (PAYLOAD_G[payload] || 0) / 1000;
  const pan = ps.angle - 90, tilt = ts.angle - 90;
  ts.load.active = m * G * ARM * Math.sin(tilt * DEG);
  ts.load.inertia = m * ARM * ARM;
  ps.load.inertia = (m + (servoParams(tiltDev.type)?.massG || 9) / 1000) * ARM * ARM;

  const ph = kit.phys || (kit.phys = {});
  ph.pan = pan;
  ph.tilt = tilt;
  ph.rangeMm = null;
  ph.ray = null;
  if (payload === 'sonar' || payload === 'laser') {
    const { origin, dir } = panTiltAim(pan, tilt, ctx.pose);
    const hit = raycast(ctx.world, origin, dir);
    ph.rangeMm = payload === 'sonar' ? sonarRange(ctx.world, origin, dir) : hit ? hit.dist : NO_ECHO;
    ph.ray = { origin, dir, hit: hit ? hit.point : null };
  }
}

export function panTiltReport(kit, sub) {
  const t = sub('TILT'), payload = kit.props?.payload || 'none', m = (PAYLOAD_G[payload] || 0) / 1000;
  const p = t && servoParams(t.type);
  if (!p) return { joints: [], notes: [] };
  const vs = t.drive?.vSupply, v = Number.isFinite(vs) && vs > 0.5 ? vs : 5;
  const need = m * G * ARM, have = p.torqueNm(v);
  return {
    joints: [{
      dev: kit.id, joint: 'tilt', servo: t.type, volts: v, needKgCm: need / KGCM, haveKgCm: have / KGCM, needNm: need, haveNm: have,
      ok: have >= need * 1.25,
      note: `Tilt needs ${kgcm(need)} to hold the ${payload === 'none' ? 'empty mount' : payload}; the ${p.short} gives ${kgcm(have)} at ${volts(v)}.`,
    }],
    notes: [],
  };
}
