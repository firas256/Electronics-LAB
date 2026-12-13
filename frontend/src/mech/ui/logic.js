// Mechanics Lab app — pure design-editing helpers (no React, three.js or DOM), shared by the store, the 3D scene
// and tests/mech-app.test.mjs. Units: mm and holes (one hole = 8 mm), as in the engine (see engine/index.js).
import { PARTS, LINKS, WALL, PITCH, MESH_TOL, propsOf, genevaC, normalizeDesign } from '../engine/index.js';

// ---------- names ----------
export const PREFIX = {
  axle: 'A', motor: 'M', handcrank: 'C', gear: 'G', bevel: 'B', worm: 'WM', ratchet: 'RC', geneva_drive: 'GD',
  geneva_wheel: 'GW', pulley: 'P', sprocket: 'SP', cam: 'CM', crankarm: 'K', arm: 'L', door: 'DR', drum: 'D',
  dial: 'PT', leadscrew: 'LS', nut: 'N', rack: 'R', slider: 'S', follower: 'F', weight: 'W',
};
export const LINK_PREFIX = { belt: 'BT', chain: 'CH', rod: 'RD', rope: 'RP' };

// the first free id for a part or link type ("G3"); parts and links share one name space
export function nextId(design, type, link = false) {
  const pre = (link ? LINK_PREFIX : PREFIX)[type] || type.slice(0, 2).toUpperCase();
  const used = new Set([...(design.parts || []).map(p => p.id), ...(design.links || []).map(l => l.id)]);
  let n = 1;
  while (used.has(pre + n)) n++;
  return pre + n;
}

// "24T spur gear", "TT 1:48 motor", "30 mm crank arm" — the short title of a part or link
export function partTitle(p) {
  if (!p) return '';
  if (LINKS[p.type] && !PARTS[p.type]) return linkTitle(p);
  const def = PARTS[p.type], q = propsOf(p);
  if (!def) return p.type;
  switch (p.type) {
    case 'axle': return `Axle, ${q.len} ${(p.axis || 'z') === 'z' ? (q.len === 1 ? 'layer' : 'layers') : 'holes'}${(p.axis || 'z') !== 'z' ? ` along ${p.axis}` : ''}`;
    case 'motor': return `${q.model} motor`;
    case 'gear': return `${q.teeth}T spur gear${q.free ? ' (idler)' : ''}`;
    case 'bevel': return `${q.teeth}T bevel gear`;
    case 'worm': return `${q.starts}-start worm`;
    case 'pulley': return `${q.teeth}T pulley${q.free ? ' (idler)' : ''}`;
    case 'sprocket': return `${q.teeth}T sprocket${q.free ? ' (idler)' : ''}`;
    case 'geneva_drive': return `Geneva driver (${q.slots} slots)`;
    case 'geneva_wheel': return `${q.slots}-slot Geneva wheel`;
    case 'cam': return `${q.profile[0].toUpperCase() + q.profile.slice(1)} cam, ${q.lift} mm`;
    case 'crankarm': return `Crank arm, r ${q.r} mm`;
    case 'arm': return `Lever arm, r ${q.r} mm`;
    case 'door': return `Door, ${q.width} mm`;
    case 'drum': return `Winch drum, ⌀${q.d} mm`;
    case 'leadscrew': return `Lead screw, ${q.lead} mm lead`;
    case 'nut': return q.load ? `Nut carriage + ${q.load} kg` : 'Nut carriage';
    case 'rack': return `Rack, ${q.len} mm`;
    case 'slider': return `Slider, ${q.travel} mm guide`;
    case 'follower': return `Cam follower, ${q.travel} mm guide`;
    case 'weight': return `${q.kg} kg weight`;
    default: return def.name;
  }
}
export function linkTitle(l) {
  const q = { ...(LINKS[l.type]?.props || {}), ...(l.props || {}) };
  if (l.type === 'belt') return q.crossed ? 'Crossed GT2 belt' : 'GT2 belt';
  if (l.type === 'rod') return q.len ? `Connecting rod, ${q.len} mm` : 'Connecting rod';
  return LINKS[l.type]?.name || l.type;
}

// ---------- what sits where ----------
const PT_EPS = 0.075;                 // holes (0.6 mm), the engine's tolerance for "on the axle's line"
const axisOf = p => (p.axis === 'x' || p.axis === 'y' ? p.axis : 'z');

// is the point (i, j, layer) on this axle's line, within its span (ext extra holes at either end)?
export function onAxleLine(ax, at, ext = 0) {
  const a = axisOf(ax), L = Math.max(1, Math.round(propsOf(ax).len)), s = ax.at;
  if (a === 'z') return Math.abs(at.i - s.i) < PT_EPS && Math.abs(at.j - s.j) < PT_EPS && at.layer >= s.layer && at.layer <= s.layer + L - 1;
  if (at.layer !== s.layer) return false;
  const [u, v, u0, v0] = a === 'x' ? [at.i, at.j, s.i, s.j] : [at.j, at.i, s.j, s.i];
  return Math.abs(v - v0) < PT_EPS && u >= u0 - PT_EPS - ext && u <= u0 + L + PT_EPS + ext;
}

// the axle a rotating part (or motor) would sit on, like the engine finds it
export function axleFor(design, part) {
  const axles = design.parts.filter(p => p.type === 'axle' && p.id !== part.id);
  if (part.type === 'motor') {
    return axles.find(a => axisOf(a) === 'z' && a.at.i === part.at.i && a.at.j === part.at.j && a.at.layer === 0)
      || axles.find(a => axisOf(a) !== 'z' && onAxleLine(a, part.at, 1)) || null;
  }
  return axles.find(a => onAxleLine(a, part.at)) || null;
}

// ids of the parts that ride on an axle (they move with it)
export function partsOnAxle(design, axleId) {
  const ax = design.parts.find(p => p.id === axleId);
  if (!ax || ax.type !== 'axle') return [];
  return design.parts.filter(p => p.id !== axleId && (PARTS[p.type]?.mount === 'axle' || p.type === 'motor') && axleFor(design, p)?.id === axleId).map(p => p.id);
}

const clone = d => JSON.parse(JSON.stringify(d));

// move a part to a new spot; an axle takes the parts on it along. Returns a new design.
export function movePart(design, id, at) {
  const d = clone(design), p = d.parts.find(x => x.id === id);
  if (!p) return d;
  const di = at.i - p.at.i, dj = at.j - p.at.j, dl = at.layer - p.at.layer;
  const riders = p.type === 'axle' ? new Set(partsOnAxle(design, id)) : new Set();
  p.at = { ...at };
  for (const q of d.parts) if (riders.has(q.id)) q.at = { i: q.at.i + di, j: q.at.j + dj, layer: q.type === 'motor' && axisOf(p) === 'z' ? 0 : q.at.layer + dl };
  return d;
}

// part types whose rest angle (rot) matters, and what R does to each kind
export const ROT_TYPES = new Set(['crankarm', 'arm', 'door', 'cam', 'handcrank', 'dial', 'geneva_drive', 'rack', 'slider', 'follower']);
export function rotatePart(design, id) {
  const d = clone(design), p = d.parts.find(x => x.id === id);
  if (!p) return { design: d, changed: false };
  if (p.type === 'axle') {
    const next = { z: 'x', x: 'y', y: 'z' }[axisOf(p)];
    if (next === 'z') delete p.axis; else p.axis = next;
    return { design: d, changed: true };
  }
  if (!ROT_TYPES.has(p.type)) return { design: d, changed: false };
  p.rot = ((Number(p.rot) || 0) + 90) % 360;
  return { design: d, changed: true };
}

// remove a part and every link tied to it
export function removePart(design, id) {
  const d = clone(design);
  d.parts = d.parts.filter(p => p.id !== id);
  d.links = (d.links || []).filter(l => l.id !== id && l.a !== id && l.b !== id);
  return d;
}

// ---------- links ----------
// which parts a link can join: [first end types, second end types]
const PIN = ['crankarm', 'arm', 'door'];
export const LINK_ENDS = {
  belt: [['pulley'], ['pulley']],
  chain: [['sprocket'], ['sprocket']],
  rod: [PIN, [...PIN, 'slider']],
  rope: [['drum'], ['weight']],
};
// can this part start a link of this type? (either end order is fine)
export function linkStart(type, p) { const e = LINK_ENDS[type]; return !!e && !!p && (e[0].includes(p.type) || e[1].includes(p.type)); }
// the part a click meant to join: the one clicked, or, when that was its axle, motor or another part on the same axle
// (easy to hit on a small, spinning crank), the first part on that axle the link can attach to
export function linkEnd(type, design, p) {
  if (!p || linkStart(type, p)) return p;
  const ax = p.type === 'axle' ? p : axleFor(design, p);
  const ids = ax ? partsOnAxle(design, ax.id) : [];
  return design.parts.find(q => ids.includes(q.id) && linkStart(type, q)) || p;
}
// → null when fine, or a plain-English reason why these two can't be joined
export function linkProblem(type, a, b, design) {
  const e = LINK_ENDS[type], name = LINKS[type]?.name.toLowerCase() || type;
  if (!e) return `There is no "${type}" link.`;
  if (!a || !b) return 'Click two parts to join.';
  if (a.id === b.id) return `Pick a different part for the other end of the ${name}.`;
  const fits = (e[0].includes(a.type) && e[1].includes(b.type)) || (e[0].includes(b.type) && e[1].includes(a.type));
  if (!fits) {
    return {
      belt: 'A belt goes around two timing pulleys.', chain: 'A chain goes around two sprockets.',
      rod: 'A rod joins a crank arm, lever or door pin to another pin or to a slider.', rope: 'A rope goes from a winch drum to a weight.',
    }[type];
  }
  if ((design.links || []).some(l => l.type === type && ((l.a === a.id && l.b === b.id) || (l.a === b.id && l.b === a.id)))) return `${a.id} and ${b.id} are already joined by a ${name}.`;
  return null;
}
// order the ends like the engine expects (drum first for ropes, pin first for rods)
export function linkOrder(type, a, b) {
  const e = LINK_ENDS[type];
  return e && e[0].includes(a.type) && e[1].includes(b.type) ? [a.id, b.id] : [b.id, a.id];
}

// ---------- missions ----------
const same = (a, b) => a === b || (a != null && b != null && String(a) === String(b));
const propsMatch = (have, want) => !want || Object.entries(want).every(([k, v]) => same(have?.[k], v));

// which stars a test result earned: the first for passing, the others for their own conditions
export function starList(mission, result) {
  return (mission.stars || []).map((s, k) => ({ text: s.text, got: !!result?.pass && (k === 0 || !!s.test?.(result.measured || {})) }));
}

// how many of each needed part the player has added (setup parts don't count)
export function needStatus(mission, design) {
  if (!mission) return [];
  const fixedP = new Set(mission.setup.parts.map(p => p.id)), fixedL = new Set((mission.setup.links || []).map(l => l.id));
  return mission.needs.map(n => {
    const have = n.link
      ? (design.links || []).filter(l => !fixedL.has(l.id) && l.type === n.type && propsMatch({ ...LINKS[l.type]?.props, ...l.props }, n.props)).length
      : design.parts.filter(p => !fixedP.has(p.id) && p.type === n.type && propsMatch(propsOf(p), n.props)).length;
    return { need: n, have, ok: have >= n.n };
  });
}

// were the mission's fixed parts left where they belong? (a saved board from an older version may not be)
export function setupIntact(mission, design) {
  const by = new Map(design.parts.map(p => [p.id, p]));
  return mission.setup.parts.every(s => {
    const p = by.get(s.id);
    return p && p.type === s.type && p.at.i === s.at.i && p.at.j === s.at.j && p.at.layer === s.at.layer && axisOf(p) === axisOf(s)
      && JSON.stringify(propsOf(p)) === JSON.stringify(propsOf(s));
  });
}

// ---------- placing ----------
// the 'at' a tool would use for a pointer hit. hit = { wall: [x, y] (on the wall, z = 0), plane: [x, y] (on the
// active layer's plane), axle?: { i, j } (an axle through the wall under the pointer) }. Snaps to whole holes, half
// holes when `half`, or a mesh-hint spot near the pointer. Pointing at an axle puts a motor or an axle-mounted part
// on that axle, whatever the layer plane says (seen at an angle, an axle's tip is in front of a different hole).
export function snapAt(design, tool, layer, hit, { half = false, spots = [] } = {}) {
  if (!tool || !hit) return null;
  const zAxle = tool.type === 'axle' && (tool.axis || 'z') === 'z';
  const pt = zAxle || tool.type === 'motor' ? hit.wall ?? hit.plane : hit.plane;
  if (!pt || !pt.every(Number.isFinite)) return null;
  const fx = pt[0] / PITCH, fy = pt[1] / PITCH;
  if (fx < -1 || fy < -1 || fx > WALL.cols || fy > WALL.rows) return null;
  const step = half ? 0.5 : 1;
  let i = Math.round(fx / step) * step, j = Math.round(fy / step) * step;
  let best = Infinity;
  for (const s of spots) {
    const d = Math.hypot(s.i - fx, s.j - fy) * PITCH;
    if (d < 4.2 && d < best) { best = d; i = s.i; j = s.j; }
  }
  if (hit.axle && (tool.type === 'motor' || PARTS[tool.type]?.mount === 'axle')) ({ i, j } = hit.axle);
  i = Math.max(0, Math.min(WALL.cols - 1, i)); j = Math.max(0, Math.min(WALL.rows - 1, j));
  let L = layer;
  if (zAxle) L = Math.min(tool.startLayer ?? 0, WALL.layers - 1);
  if (tool.type === 'motor') {
    const ax = design.parts.find(p => p.type === 'axle' && axisOf(p) === 'z' && p.at.i === i && p.at.j === j && p.at.layer === 0);
    if (ax) L = 0;
  }
  return { i, j, layer: L };
}

// The engine's preview names the part being placed "__ghost": say "this motor" or "this 24T spur gear" instead.
const GHOST_NOUN = /\b(Geneva driver|lead screw|motor|axle|rack|nut|follower|cam|wheel|drum|weight) __ghost\b/gi;
export function ghostWords(msg) {
  const s = msg.replace(/__ghost \(([^)]*)\)/g, 'this $1')
    .replace(GHOST_NOUN, (_, n) => `this ${n === 'Geneva driver' ? n : n.toLowerCase()}`)
    .replace(/__ghost/g, 'this part');
  return s.startsWith('this ') ? `T${s.slice(1)}` : s;
}

// the new part a tool makes at a spot (no id yet)
export function toolPart(tool, at) {
  const p = { type: tool.type, props: { ...(PARTS[tool.type]?.props || {}), ...(tool.props || {}) }, at: { ...at } };
  if (tool.type === 'axle' && tool.axis && tool.axis !== 'z') p.axis = tool.axis;
  if (tool.rot) p.rot = tool.rot;
  return p;
}

// Mesh hints: holes (and half holes) in a layer where a gear or Geneva wheel of this tool would mesh with a part
// already there. → [{ i, j, with, half }]. Purely geometric; the engine's preview confirms the one under the pointer.
export function meshSpots(design, tool, layer) {
  if (!tool || !['gear', 'geneva_wheel', 'geneva_drive'].includes(tool.type)) return [];
  const q = { ...PARTS[tool.type].props, ...(tool.props || {}) };
  const inLayer = design.parts.filter(p => p.at.layer === layer && PARTS[p.type]?.mount === 'axle' && axisOf(axleFor(design, p) || {}) === 'z');
  const partners = [];
  for (const p of inLayer) {
    const pq = propsOf(p);
    if (tool.type === 'gear' && p.type === 'gear') partners.push([p, (q.teeth + pq.teeth) / 2]);
    if (tool.type === 'geneva_wheel' && p.type === 'geneva_drive' && pq.slots === q.slots) partners.push([p, genevaC(q.slots)]);
    if (tool.type === 'geneva_drive' && p.type === 'geneva_wheel' && pq.slots === q.slots) partners.push([p, genevaC(q.slots)]);
  }
  const myR = PARTS[tool.type].geo(q).ro;
  const out = new Map();
  for (const [p, need] of partners) {
    const n = Math.ceil(need / 4) + 1;
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
      if (Math.abs(4 * Math.hypot(a, b) - need) > MESH_TOL) continue;
      const i = p.at.i + a / 2, j = p.at.j + b / 2;
      if (i < 0 || j < 0 || i > WALL.cols - 1 || j > WALL.rows - 1) continue;
      // skip spots taken or overlapped by another part in this layer
      const clash = inLayer.some(o => {
        if (o.id === p.id) return false;
        const d = Math.hypot(o.at.i - i, o.at.j - j) * PITCH;
        if (d < 0.5) return true;
        const oq = propsOf(o);
        const meshes = (o.type === 'gear' && tool.type === 'gear' && Math.abs(d - (oq.teeth + q.teeth) / 2) <= MESH_TOL);
        return !meshes && d < myR + PARTS[o.type].geo(oq).ro - 0.05;
      });
      if (clash) continue;
      const key = `${i},${j}`;
      if (!out.has(key)) out.set(key, { i, j, with: p.id, half: !Number.isInteger(i) || !Number.isInteger(j) });
    }
  }
  return [...out.values()];
}

// ---------- tools ----------
// a tool from a mission's "needs" entry
export function toolFromNeed(n) {
  if (n.link) return { kind: 'link', type: n.type, props: { ...(n.props || {}) } };
  const t = { kind: 'part', type: n.type, props: { ...(n.props || {}) } };
  if (n.type === 'axle' && /axis x/.test(n.note || '')) t.axis = 'x';
  return t;
}

// ---------- design files ----------
// a saved or loaded design, cleaned up: known part types only, ids unique
export function cleanDesign(data) {
  const d = normalizeDesign(data && typeof data === 'object' ? data : {});
  const seen = new Set();
  d.parts = d.parts.filter(p => PARTS[p.type] && !seen.has(p.id) && seen.add(p.id));
  d.links = d.links.filter(l => LINKS[l.type] && !seen.has(l.id) && seen.add(l.id));
  for (const p of d.parts) { if (!p.fixed) delete p.fixed; if (!p.rot) delete p.rot; }
  return d;
}

// ---------- numbers for people ----------
// 3 significant figures, no trailing zeros
export function sig(v, n = 3) {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const d = Math.max(0, n - 1 - Math.floor(Math.log10(Math.abs(v))));
  return (+v.toFixed(Math.min(d, 6))).toString();
}
// how an option of a part reads in the editor: "24", "12 V", "Yes", "Counter-clockwise"
export function optionLabel(edit, v) {
  if (v === null || v === undefined) return edit.key === 'volts' ? 'Rated' : '—';
  if (v === true) return 'Yes';
  if (v === false) return 'No';
  if (edit.key === 'dir') return v > 0 ? '↺ Counter-clockwise' : '↻ Clockwise';
  if (v === 'ccw') return '↺ Counter-clockwise';
  if (v === 'cw') return '↻ Clockwise';
  if (typeof v === 'string') return v[0].toUpperCase() + v.slice(1);
  return edit.unit ? `${v} ${edit.unit}` : String(v);
}
