// Robotics Lab — small helpers that build the example and mission projects (CONTRACTS §1) from compact, readable
// descriptions. Everything they return is plain data (the saved-design format), so a project built here can be
// cloned, saved, exported and loaded like any design a person makes.
//
//   part('uno', 'uno', 0, 140, { label: 'Arduino Uno' })              → a device on the bench (pose in mm)
//   wire('uno.D9', 'servo.SIG', 'orange')                              → a wire between two pins ("device.pin")
//   plug(bb, 'r1', 'resistor', { 1: 'c12', 2: 'c16' }, { props })      → a part plugged into breadboard holes
//   project({ name, parts, wires, code, env, world })                  → the project, wire ids w1, w2…
//
// Breadboard geometry (half breadboard, 400 points) matches the 3D model in models/: 30 columns 2.54 mm apart, rows
// a–e and f–j either side of the centre channel, + and − rails along the top (TP, TN) and bottom (BN, BP) edges in
// groups of five. tests/robotics-examples.test.mjs checks every plugged part against the scene's own hole finder.
import { MODULE, defaultProps } from '../../manifest.js';

const PITCH = 2.54;

// a short name for a part type ("SG90 micro servo" → "SG90")
const shortLabel = type => (MODULE[type]?.name || type).replace(/\s*\([^)]*\)/g, '').trim();

export function part(id, type, x, z, { rot = 0, props = {}, label } = {}) {
  if (!MODULE[type]) throw new Error(`build.part: unknown module type ${type}`);
  return { id, type, label: label || shortLabel(type), props: { ...defaultProps(type), ...props }, pose: { x, z, rot }, mount: null };
}

// "uno.D9" → { dev: 'uno', pin: 'D9' } (pin ids never contain a dot)
const end = s => { const i = s.indexOf('.'); return { dev: s.slice(0, i), pin: s.slice(i + 1) }; };
export const wire = (a, b, color) => ({ a: end(a), b: end(b), color });

export function world(kind = 'bench', more = {}) {
  return { kind, objects: [], obstacles: [], track: null, ...more };
}

export function project({ name, parts, wires, code, env = {}, world: w = world() }) {
  const ids = new Set(parts.map(p => p.id));
  if (ids.size !== parts.length) throw new Error(`build.project(${name}): duplicate part ids`);
  const ws = wires.map((x, i) => {
    for (const e of [x.a, x.b]) {
      const d = parts.find(p => p.id === e.dev);
      if (!d || !MODULE[d.type].pinMap[e.pin]) throw new Error(`build.project(${name}): no pin ${e.dev}.${e.pin}`);
    }
    return { id: 'w' + (i + 1), ...x };
  });
  return { version: 1, name, devices: parts, wires: ws, code, env, world: w };
}

// ---------- breadboards ----------
// hole id → [x, z] in the breadboard's own frame
export function holeXZ(id) {
  const m = /^([a-j])(\d+)$/.exec(id);
  if (m) {
    const r = 'abcdefghij'.indexOf(m[1]), c = +m[2];
    return [-36.83 + (c - 1) * PITCH, r < 5 ? -13.97 + r * PITCH : 3.81 + (r - 5) * PITCH];
  }
  const q = /^(TP|TN|BN|BP)(\d+)$/.exec(id);
  if (!q) throw new Error(`build.holeXZ: no hole ${id}`);
  const i = +q[2] - 1;
  return [-35.56 + (i + Math.floor(i / 5)) * PITCH, { TP: -24.13, TN: -21.59, BN: 21.59, BP: 24.13 }[q[1]]];
}

// The rail hole ('TP', 'TN', 'BN' or 'BP') right next to column `col` (rails have 25 holes in groups of five, so a
// few columns sit beside a gap: they get the closest hole)
export function railHole(rail, col) {
  const x = holeXZ('a' + col)[0];
  let best = 1, bd = Infinity;
  for (let n = 1; n <= 25; n++) {
    const d = Math.abs(holeXZ(rail + n)[0] - x);
    if (d < bd - 1e-6) { bd = d; best = n; }
  }
  return rail + best;
}

// Pin positions (x, z, mm, in the part's own frame) of the parts the examples plug into a breadboard — the same
// numbers as their 3D models' leads.
const LEADS = {
  resistor: { 1: [-5.08, 0], 2: [5.08, 0] },
  led: { A: [-1.27, 0], K: [1.27, 0] },
  capacitor: { '+': [-2.54, 0], '-': [2.54, 0] },
  diode: { A: [-3.81, 0], K: [3.81, 0] },
  pushbutton: { A: [-2.54, 8.75], B: [2.54, 8.75] },
  pot: { 1: [-5.08, 10.4], W: [0, 10.4], 2: [5.08, 10.4] },
};
const rotY = (deg, x, z) => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [x * c + z * s, -x * s + z * c];
};

// Plug a part into a (non-rotated) breadboard: `holes` names the hole of every lead. The pose follows from the first
// lead; the others must land exactly on the holes named (a typo throws here, not silently in the scene).
export function plug(bb, id, type, holes, { rot = 0, props = {}, label } = {}) {
  const leads = LEADS[type];
  if (!leads) throw new Error(`build.plug: no lead layout for ${type}`);
  const pins = Object.keys(leads);
  const [p0] = pins;
  const [hx, hz] = holeXZ(holes[p0]);
  const [ox, oz] = rotY(rot, ...leads[p0]);
  const pose = { x: +(bb.pose.x + hx - ox).toFixed(3), z: +(bb.pose.z + hz - oz).toFixed(3), rot };
  for (const p of pins) {
    const [lx, lz] = rotY(rot, ...leads[p]);
    const [wx, wz] = holeXZ(holes[p]);
    if (Math.abs(pose.x + lx - bb.pose.x - wx) > 0.05 || Math.abs(pose.z + lz - bb.pose.z - wz) > 0.05) {
      throw new Error(`build.plug: ${id}.${p} does not reach hole ${holes[p]}`);
    }
  }
  const d = part(id, type, pose.x, pose.z, { rot, props, label });
  d.mount = { dev: bb.id, pins: Object.fromEntries(pins.map(p => [p, holes[p]])) };
  return d;
}
