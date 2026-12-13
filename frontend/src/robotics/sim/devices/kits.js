// Robot kits. A kit has no electronics of its own: its pins are joined to its sub-devices (servos, motors, sensors,
// stepper, switches), which are ordinary devices with their own models. The kit model only summarises the
// mechanics R-phys reports in dev.phys and whether its parts are powered.
import { fin, fA } from './util.js';
import { MODULE } from '../../manifest.js';

// A kit's sub-devices, found once per kit and simulation (its props and the devices only change with a new load:
// asking the manifest every step made a fresh list each time).
const SUBS = new WeakMap();
const subsOf = (dev, ctx) => {
  const devices = ctx?.sim?.devices;
  let c = SUBS.get(dev);
  if (!c || c.props !== dev.props || c.devices !== devices) {
    const def = MODULE[dev.type];
    c = { props: dev.props, devices, list: (def.subs ? def.subs(dev.props) : []).map(s => devices?.get(`${dev.id}/${s.key}`)).filter(Boolean) };
    SUBS.set(dev, c);
  }
  return c.list;
};
const deg = v => (Number.isFinite(v) ? `${Math.round(v)}°` : '—');
const mm = v => (Number.isFinite(v) ? `${Math.round(v)} mm` : '—');

function kit(rows) {
  return {
    step(dev, dt, ctx) {
      const subs = subsOf(dev, ctx);
      if (!subs.length) return;
      let on = false;
      for (let k = 0; k < subs.length && !on; k++) on = !!subs[k].status.powered;
      dev.status.powered = on;
    },
    info(dev, ctx) {
      const ph = dev.phys || {}, subs = subsOf(dev, ctx);
      const out = rows(ph, dev);
      const amps = subs.reduce((a, s) => a + Math.abs(fin(s.state?.i)), 0);
      if (subs.length) out.push(['Parts drawing', fA(amps)]);
      const bad = subs.filter(s => s.status.damaged || s.status.warn);
      if (bad.length) out.push(['Check', bad.map(s => `${s.id.split('/').pop()}: ${s.status.damaged || s.status.warn}`).join(' · ')]);
      return out;
    },
  };
}
const arm = kit(ph => {
  const j = ph.joints || {};
  const rows = Object.entries(j).map(([k, v]) => [k[0].toUpperCase() + k.slice(1), deg(v)]);
  if (Array.isArray(ph.tip)) rows.push(['Tip (x, y, z)', ph.tip.map(v => Math.round(v)).join(', ') + ' mm']);
  rows.push(['Gripper gap', mm(ph.gapMm)], ['Holding', ph.holding ? String(ph.holding) : 'nothing']);
  if (ph.blocked) rows.push(['Blocked', 'the tip would go below the table']);
  return rows;
});
const car = kit(ph => {
  const p = ph.pose || {};
  return [['Position', Number.isFinite(p.x) ? `${Math.round(p.x)}, ${Math.round(p.z)} mm` : '—'], ['Heading', deg(p.heading)],
    ['Speed', Number.isFinite(ph.v) ? `${Math.round(ph.v)} mm/s` : '—'], ...(ph.bumped ? [['Bumped', 'touching an obstacle']] : [])];
});
const panTilt = kit(ph => [['Pan', deg(ph.pan)], ['Tilt', deg(ph.tilt)]]);
const linearStage = kit(ph => [['Carriage', mm(ph.x)], ['End stops', ph.atMin ? 'at MIN' : ph.atMax ? 'at MAX' : 'free']]);
const balanceBot = kit(ph => {
  const p = ph.pose || {};
  return [['Tilt', Number.isFinite(ph.tilt) ? `${ph.tilt.toFixed(1)}°` : '—'], ['Tilt rate', Number.isFinite(ph.tiltRate) ? `${Math.round(ph.tiltRate)}°/s` : '—'],
    ['Position', Number.isFinite(p.x) ? `${Math.round(p.x)}, ${Math.round(p.z)} mm` : '—'], ['State', ph.fallen ? 'fallen over' : 'upright']];
});

export const KITS = { arm_4dof: arm, arm_6dof: arm, car_2wd: car, car_4wd: car, pan_tilt: panTilt, linear_stage: linearStage, balance_bot: balanceBot };
