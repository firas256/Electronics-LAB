// Runs every mission's own test against a reference build (must pass) and known-wrong builds (must fail),
// then checks that parts placed straight from the catalog get the labels the tests look for.
// Usage: npm test            (or: node tests/levels.test.mjs [missionId])
import { LEVELS, SANDBOX, setupSim, autoBody } from '../src/sim/levels.js';
import { Tester, isHole } from '../src/sim/sim.js';
import { PARTS, pinsOf } from '../src/sim/parts.js';
import { Game } from '../src/game/Game.js';
import { searchCatalog } from '../src/game/catalog.js';
import { SOL, BAD } from './solutions.js';
import { pinoutForPart } from '../src/shared/pinout/data.js';
import { CATALOG, entryValue } from '../src/game/catalog.js';
import { LABS, starsByLab, labOfMission } from '../src/shared/labs.js';
import { MISSIONS as ROBO } from '../src/robotics/app/missions.js';
import { WIRELESS_MISSIONS as WL } from '../src/robotics/app/missions-wireless.js';
import { MISSIONS as MECH } from '../src/mech/engine/missions.js';
import * as THREE from 'three';
import { CamCtl, framing, rayPoints, sceneBounds, CHIP_TOP, Scene3D } from '../src/three/Scene3D.js';
import { readFileSync } from 'node:fs';
import { straddles, PIN_PEEK_LINGER } from '../src/game/Game.js';

const only = process.argv[2];
let failures = 0;
const log = (ok, msg) => { if (!ok) failures++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };

function build(sim, list, { stripLabels = false, game = null } = {}) {
  const problems = [];
  for (const c of list) {
    const occ = sim.occupancy();
    const comp = { ...c, props: { ...(c.props || {}) }, state: c.state ? { ...c.state } : {} };
    if (stripLabels) delete comp.label;
    if (game) { game.sim.add(comp); game.assignLabel(comp, null); }
    else sim.add(comp);
    if (PARTS[comp.type].kind === 'float' && !comp.body) comp.body = autoBody(sim, comp);
    for (const p of pinsOf(comp)) {
      if (!isHole(sim.cols, p.x, p.y)) problems.push(`${comp.type} pin ${p.x},${p.y} is not a hole`);
      if (occ.has(p.x + ',' + p.y)) problems.push(`${comp.type} pin ${p.x},${p.y} already used`);
    }
  }
  return problems;
}

for (const L of LEVELS) {
  if (only && L.id !== only) continue;
  // 1. reference build passes, wrong builds fail
  for (const [kind, set] of [['reference', SOL], ['wrong', BAD]]) {
    if (!set[L.id]) continue;
    const sim = setupSim(L);
    const problems = build(sim, set[L.id](sim));
    const T = new Tester(sim);
    await L.test(T);
    const ok = kind === 'reference' ? T.pass && !problems.length : !T.pass;
    log(ok, `${L.id.padEnd(10)} ${kind} build ${kind === 'reference' ? 'passes' : 'fails'} (${sim.t.toFixed(1)} s simulated)`);
    if (!ok) { problems.forEach(p => console.log('       layout: ' + p)); T.lines.forEach(l => console.log(`       ${l.ok === true ? '+' : l.ok === false ? '-' : '·'} ${l.msg}`)); }
  }
  // 2. the same parts placed from the catalog (no labels) still pass: labels come from the mission list
  if (SOL[L.id]) {
    const g = new Game();
    g.level = L; g.sim = setupSim(L);
    const list = SOL[L.id](g.sim);
    const problems = build(g.sim, list, { stripLabels: true, game: g });
    const T = new Tester(g.sim);
    await L.test(T);
    log(T.pass && !problems.length, `${L.id.padEnd(10)} unlabelled catalog parts get mission labels (${g.sim.comps.filter(c => c.label).map(c => c.label).join(' ')})`);
  }
}

// 3. catalog search
const first = q => searchCatalog(q)[0];
const checks = [
  ['330', e => e.type === 'resistor' && e.props.R === 330],
  ['4k7', e => e.type === 'resistor' && e.props.R === 4700],
  ['10 kΩ', e => e.type === 'resistor' && e.props.R === 10000],
  ['100uF', e => e.type === 'elcap' && Math.abs(e.props.C - 100e-6) < 1e-12],
  ['100n', e => e.type === 'ceramic' && Math.abs(e.props.C - 100e-9) < 1e-15],
  ['10mH', e => e.type === 'inductor' && e.props.L === 10e-3],
  ['blue led', e => e.type === 'led' && e.props.color === 'blue'],
  ['555', e => e.type === 'ne555'],
  ['mosfet', e => e.type === 'nmos' || e.type === 'pmos'],
  ['npn', e => e.type === 'npn'],
  ['zener', e => e.type === 'diode' && e.props.model.startsWith('Zener')],
  ['relay', e => e.type === 'relay'],
  ['op amp', e => e.type === 'lm358'],
];
if (!only) for (const [q, f] of checks) { const e = first(q); log(!!e && f(e), `search “${q}” → ${e ? e.name : 'nothing'}`); }

// 4. pointing at a pin in the selected part's pinout drawing lights the hole that pin is in (Scene3D draws pinHole())
if (!only) {
  const g = new Game();
  g.level = LEVELS[0]; g.sim = setupSim(LEVELS[0]);
  const u = { type: 'lm393', at: { x: 12, y: 7 }, rot: 0, props: {}, state: {} };
  g.sim.add(u);
  const thr = pinoutForPart('lm393').pins.find(p => p.n === 3);     // IN1+
  g.highlightPin(u, thr);
  log(g.pinHole() === null, 'a pin of a part that is not selected lights nothing');
  g.select(u); g.highlightPin(u, thr);
  const at = pinsOf(u)[thr.index], h = g.pinHole();
  log(!!h && h.x === at.x && h.y === at.y, `LM393 pin 3 (IN1+) lights hole ${h && `${h.x},${h.y}`}`);
  log(/^LM393 pin 3 \(IN1\+\) → f15/.test(g.tip), `tip names the pin and its hole: “${g.tip}”`);
  u.rot = 2; const at2 = pinsOf(u)[thr.index], h2 = g.pinHole();
  log(h2.x === at2.x && h2.y === at2.y, 'it follows the part when it turns');
  g.select(null);
  log(g.pinHole() === null, 'deselecting the part clears it');
  g.select(u); g.highlightPin(null);
  log(g.pinHole() === null && g.tip === '', 'leaving the pin clears it and its tip');
}

// 5. logic-level vs standard power MOSFET: gate straight to a 5 V (then 3.3 V) supply, 1 Ω load at 5 V
if (!only) {
  const drain = async (model, Vg) => {
    const sim = setupSim({ pre: [{ type: 'psu', props: { V: 5, I: 10 }, pins: [{ x: 0, y: 0 }, { x: 1, y: 1 }], locked: true, label: 'PS' },
      { type: 'psu', props: { V: Vg, I: 0.1 }, pins: [{ x: 0, y: 16 }, { x: 1, y: 17 }], locked: true, label: 'PG' }] });
    build(sim, [{ type: 'nmos', at: { x: 10, y: 7 }, rot: 0, props: { model }, label: 'Q1' }, { type: 'resistor', pins: [{ x: 11, y: 0 }, { x: 11, y: 3 }], props: { R: 1 } },
      { type: 'wire', pins: [{ x: 10, y: 3 }, { x: 10, y: 16 }], props: {} }, { type: 'wire', pins: [{ x: 12, y: 3 }, { x: 12, y: 1 }], props: {} },
      { type: 'wire', pins: [{ x: 1, y: 1 }, { x: 1, y: 17 }], props: {} }]);
    await new Tester(sim).run(0.05);
    return sim.comps.find(c => c.label === 'Q1')._d[0].id;
  };
  const [l5, s5, s33] = [await drain('IRLZ44N', 5), await drain('IRF540N', 5), await drain('IRF540N', 3.3)];
  log(l5 > 4.5, `IRLZ44N from a 5 V gate: fully on, ${l5.toFixed(2)} A through 1 Ω`);
  log(s5 > 2 && s5 < l5 - 0.2, `IRF540N from a 5 V gate: only partly on, ${s5.toFixed(2)} A`);
  log(s33 < 0.3, `IRF540N from a 3.3 V gate: barely conducts, ${s33.toFixed(3)} A`);
  log(searchCatalog('irf540')[0]?.props.model === 'IRF540N', 'search “irf540” finds the IRF540N');
}

// 6. the placing banner names the part the way it is written: part numbers and acronyms keep their capitals
if (!only) {
  const g = new Game();
  g.level = LEVELS[0]; g.sim = setupSim(LEVELS[0]);
  const mode = q => { const e = searchCatalog(q)[0]; g.tool = { type: e.type, props: e.props, name: e.name }; g.pending = null; return g.modeText; };
  for (const [q, want] of [['irf540', 'Place the IRF540N N-channel MOSFET · R rotates · Esc cancels'], ['555', 'Place the 555 timer · R rotates · Esc cancels'],
    ['red led', 'Click a hole for the A (+) lead of the red LED'], ['zener 5.1', 'Click a hole for the A (+) lead of the Zener 5.1V diode'],
    ['push button', 'Place the push button · R rotates · Esc cancels']]) log(mode(q) === want, `banner: “${mode(q)}”`);
  g.tool = null;
}

// 7. home page: stars are counted per lab by mission id (the robotics lab saves robo-* and wl-* missions)
if (!only) {
  const ids = { electronics: LEVELS.map(L => L.id), mechanics: MECH.map(m => m.id), robotics: [...ROBO, ...WL].map(m => m.id) };
  for (const [lab, list] of Object.entries(ids)) {
    const wrong = list.filter(id => labOfMission(id) !== lab);
    log(list.length > 0 && !wrong.length, `${list.length} ${lab} missions count for ${lab}${wrong.length ? ` (not: ${wrong.join(' ')})` : ''}`);
  }
  const progress = { hello: 3, choose: 2, 'mech-01': 3, 'robo-01': 1, 'wl-02': 3, 'wl-04': 2, junk: 'x', neg: -1 };
  const t = starsByLab(progress);
  log(t.electronics === 5 && t.mechanics === 3 && t.robotics === 6 && Object.keys(t).length === LABS.length,
    `star totals by lab: electronics ${t.electronics}, mechanics ${t.mechanics}, robotics ${t.robotics}`);
}

// a game on the sandbox board with only its locked parts, for the placing checks
const sandboxGame = () => {
  const g = new Game();
  g.snd = new Proxy({}, { get: () => () => {} }); // no sound in node
  g.level = SANDBOX; g.sim = setupSim(SANDBOX);
  for (const c of [...g.sim.comps]) if (!c.locked && PARTS[c.type].kind !== 'float') g.sim.remove(c);
  return g;
};

// 8. a part in hand stays in hand after placing; a click on a placed part selects it and puts the part down
if (!only) {
  const g = sandboxGame();
  const pick555 = () => g.pickEntry(searchCatalog('555')[0]);
  const at = (x, y, comp = null) => ({ px: 0, py: 0, wx: x, wy: y, mx: x, my: y, bx: x, by: y, hole: isHole(g.sim.cols, Math.round(x), Math.round(y)) ? { x: Math.round(x), y: Math.round(y) } : null, comp, probe: null });
  const click = p => { g.pointerDown(p, { button: 0 }); g.pointerUp(p); };
  pick555();
  const n0 = g.sim.comps.length;
  g.pointerMove(at(21.5, 8.5)); click(at(21.5, 8.5));
  const u1 = g.sim.comps[g.sim.comps.length - 1];
  log(g.sim.comps.length === n0 + 1 && u1.type === 'ne555' && straddles(u1), `first click places a 555 across the gap at ${u1.at.x},${u1.at.y}`);
  log(!!g.tool && /^Click to place another 555 timer · click a part to select it · R rotates · Esc stops placing$/.test(g.modeText),
    `the 555 stays in hand and the banner says so: “${g.modeText}”`);
  // pointing at the chip just placed: no red ghost, the chip is outlined, the tip says a click selects it
  const onChip = at(21.5, 8.5, u1);
  g.pointerMove(onChip);
  log(!g.ghost && g.selectHint === u1 && /click to select it$/.test(g.tip), `over the placed chip: no ghost, it is outlined, tip “${g.tip}”`);
  click(onChip);
  log(!g.tool && g.sel === u1 && g.sim.comps.length === n0 + 1 && !g.toasts.some(t => /free hole/.test(t.msg)),
    'clicking the placed chip selects it and puts the 555 down (no “Every leg needs its own free hole”)');
  // a second click on empty board places another
  pick555(); g.pointerMove(at(30.5, 8.5)); click(at(30.5, 8.5));
  g.pointerMove(at(40.5, 8.5)); click(at(40.5, 8.5));
  log(g.sim.comps.filter(c => c.type === 'ne555').length === 3 && !!g.tool, 'two more clicks on empty board place two more 555s, still in hand');
  // a part with leads: after the first one, a click on a placed part selects it too
  g.pickEntry(searchCatalog('330')[0]);
  click(at(50, 3)); click(at(50, 0));
  const r1 = g.sim.comps[g.sim.comps.length - 1];
  log(r1.type === 'resistor' && /^Click to place another resistor 330Ω · click a part to select it · Esc stops placing$/.test(g.modeText), `resistor banner after placing: “${g.modeText}”`);
  const onR = at(50, 3, r1); g.pointerMove(onR); click(onR);
  log(!g.tool && g.sel === r1, 'with a resistor in hand, clicking a placed resistor’s taken hole selects it');
  g.pickEntry(searchCatalog('330')[0]);
  const free = at(52, 4, u1); g.pointerMove(free);
  log(!g.selectHint && g.ghost?.good?.length === 1, 'over a free hole the lead goes in even if a part is under the pointer');
  g.cancel(); g.cancel();
}

// 9. chips go across the centre gap wherever they are aimed along the board, at every DIP width. Two checks:
//    a) aiming the body centre anywhere from row d to row h (a band of about 4 rows) puts the chip across the gap at
//       the column aimed at; b) through the real camera at the default view (desktop and phone), pointing at the top
//       face of the chip where it should go, up to 0.4 of a hole either side of its centre and a row up or down,
//       lands it exactly there. Before, the board plane under the pointer set the spot: the body stands 1.6 units
//       above it, so towards the sides of the view the chip came out a column off (and red where that hit a part).
if (!only) {
  const chips = Object.keys(PARTS).filter(t => PARTS[t].chip);
  const widths = [...new Set(chips.map(t => PARTS[t].dip))].sort((a, b) => a - b);
  log(widths.join(',') === '8,14,16', `DIP widths on the shelf: ${widths.join(', ')}`);
  for (const type of chips) {
    const g = sandboxGame(), m = PARTS[type].dip / 2, cols = g.sim.cols, bad = [];
    g.tool = { type, props: {} }; g.rot = 0;
    for (let x = 0; x + m <= cols; x++) for (const cy of [6.6, 7.4, 8.0, 8.5, 9.0, 9.6, 10.4]) for (const fx of [-0.45, 0, 0.45]) {
      const cx = x + (m - 1) / 2 + fx;
      g.mouse = { wx: cx, wy: cy, bx: cx, by: cy, mx: cx, my: cy }; g.computeGhost();
      const gh = g.ghost;
      if (!gh?.ok || gh.c.at.x !== x || gh.c.at.y !== 7) bad.push(`col ${x + 1} y${cy}→${gh?.c.at.x},${gh?.c.at.y}${gh?.ok ? '' : ' red'}`);
    }
    log(!bad.length, `${type} (DIP${m * 2}) goes across the gap at every column, aimed from row d to h${bad.length ? `: ${bad.slice(0, 4).join('; ')}` : ''}`);
  }
  // b) through the camera
  const g = sandboxGame(), ray = new THREE.Raycaster();
  for (const [W, H, name] of [[780, 842, 'desktop'], [390, 790, 'phone']]) {
    const cam = new THREE.PerspectiveCamera(32, W / H, 0.5, 1200), ctl = new CamCtl(cam);
    const f = framing(sceneBounds(g.sim), 'fit', 32, W / H); ctl.set(f.target, f.r, f.phi, 0, true); CamCtl.place(cam, ctl.cur);
    for (const type of ['ne555', 'hc00', 'hc595']) {
      const m = PARTS[type].dip / 2, bad = [], badBoardPlane = []; let n = 0;
      g.tool = { type, props: {} }; g.rot = 0;
      for (let x = 0; x + m <= g.sim.cols; x++) for (const fx of [-0.42, 0, 0.42]) for (const fz of [-1.2, 0, 1.2]) {
        const s = new THREE.Vector3(x + (m - 1) / 2 + fx, CHIP_TOP, 8.5 + fz).project(cam);
        if (Math.abs(s.x) > 1 || Math.abs(s.y) > 1) continue;
        n++;
        ray.setFromCamera(new THREE.Vector2(s.x, s.y), cam);
        const pk = rayPoints(ray.ray);
        for (const [mouse, list] of [[pk, bad], [{ ...pk, bx: undefined, by: undefined }, badBoardPlane]]) {
          g.mouse = mouse; g.computeGhost();
          if (!g.ghost?.ok || g.ghost.c.at.x !== x || g.ghost.c.at.y !== 7) list.push(`col ${x + 1}→${g.ghost?.c.at.x + 1}`);
        }
      }
      log(n > 100 && !bad.length, `${name}: pointing at ${n} spots on a ${type}’s top face puts it there${bad.length ? `: ${bad.slice(0, 4).join('; ')}` : ''} (aiming by the board under the pointer instead: ${badBoardPlane.length} off by a column)`);
    }
  }
  // a chip aimed inside one half sits there, and the tip says why that joins its legs
  const h = sandboxGame(); h.tool = { type: 'ne555', props: {} }; h.rot = 0;
  h.pointerMove({ px: 0, py: 0, wx: 20.5, wy: 12.4, bx: 20.5, by: 12.4, mx: 20.5, my: 12.4, hole: { x: 20, y: 12 }, comp: null });
  log(h.ghost?.ok && !straddles(h.ghost.c) && /^Not across the centre gap/.test(h.tip), `aimed inside the lower half: “${h.tip}”`);
  // a chip next to another one fits snugly, and goes red only where its legs really would share holes
  const k = sandboxGame(); k.sim.add({ type: 'ne555', at: { x: 20, y: 7 }, rot: 0, props: {}, state: {} });
  k.tool = { type: 'ne555', props: {} }; k.rot = 0;
  k.mouse = { wx: 25.5, wy: 8.5, bx: 25.5, by: 8.5 }; k.computeGhost();
  log(k.ghost?.ok && k.ghost.c.at.x === 24, `a second 555 right next to the first goes at column ${k.ghost?.c.at.x + 1}`);
}

// circuits on a bench: a PSU on the top rails (row 0 +, row 1 −) of a full-size board, parts added straight to the sim
const bench = (V = 5) => setupSim({ cols: 63, pre: [{ type: 'psu', props: { V, I: 2 }, pins: [{ x: 0, y: 0 }, { x: 1, y: 1 }], locked: true, label: 'PS' }] });
const put = (sim, c) => { c.props = c.props || {}; c.state = c.state || {}; sim.add(c); return c; };
const wire = (sim, a, b) => put(sim, { type: 'wire', pins: [a, b] });
const off = (p, k = 1) => ({ x: p.x, y: p.y >= 10 ? p.y + k : p.y - k });   // a free hole on the same strip as leg p
const rail = (x, y) => ({ x: x % 6 === 5 ? x + 1 : x, y });                    // rail rows skip every sixth hole
const legs = c => { const P = pinsOf(c); return n => P[n - 1]; };
// a bench supply used as a logic signal: 0 V or 5 V into the strip of leg p
const signal = (sim, x, p, label) => { const s = put(sim, { type: 'psu', props: { V: 0, I: 0.1 }, pins: [{ x, y: 3 }, rail(x + 1, 1)], label }); wire(sim, { x, y: 4 }, off(p, 2)); return s; };

// 10. no supply, no comparator: an unpowered LM393's open-collector outputs are open (they used to flicker LOW), and
//     a strip nothing drives reads “floating (not connected)” instead of the solver's leftover nanovolts
if (!only) {
  const sim = bench(5), u = put(sim, { type: 'lm393', at: { x: 10, y: 7 }, rot: 0, label: 'U1' }), pin = legs(u);
  put(sim, { type: 'resistor', props: { R: 10000 }, pins: [rail(pin(1).x, 16), off(pin(1), 2)] });   // pull-ups, VCC left open
  put(sim, { type: 'resistor', props: { R: 10000 }, pins: [rail(6, 0), off(pin(7), 2)] });
  wire(sim, rail(2, 0), rail(2, 16)); wire(sim, off(pin(4)), rail(3, 17)); wire(sim, rail(3, 1), rail(4, 17));
  const seen = new Set(), outs = [];
  await new Tester(sim).run(0.2, () => { seen.add(JSON.stringify(PARTS.lm393.info(u, sim))); outs.push(Math.min(sim.vAt(pin(1).x, pin(1).y), sim.vAt(pin(7).x, pin(7).y))); }, 1e-4);
  log(seen.size === 1 && [...seen][0].includes('open (chip unpowered)') && !u.state.lo.some(Boolean) && Math.min(...outs) > 4.9,
    `unpowered LM393: outputs stay open (pulled up to ${Math.min(...outs).toFixed(2)} V), inspector steady: ${[...seen].join(' | ')}`);

  const g = sandboxGame(), gs = g.sim;
  const lone = { type: 'wire', pins: [{ x: 30, y: 4 }, { x: 33, y: 4 }], props: {}, state: {} };  // two strips joined to nothing
  const fed = { type: 'resistor', pins: [{ x: 36, y: 0 }, { x: 36, y: 3 }], props: { R: 1000 }, state: {} };
  const held = { type: 'ceramic', pins: [{ x: 40, y: 1 }, { x: 40, y: 4 }], props: { C: 100e-9 }, state: {} };
  const amp = { type: 'lm393', at: { x: 44, y: 7 }, rot: 0, props: {}, state: {} };
  for (const c of [lone, fed, held, amp]) gs.add(c);
  wire(gs, off(legs(amp)(8)), rail(44, 0)); wire(gs, off(legs(amp)(4)), rail(47, 17)); wire(gs, rail(2, 1), rail(2, 17));
  await new Tester(gs).run(0.01);
  const tipAt = (x, y) => { g.pointerMove({ px: 0, py: 0, wx: x, wy: y, mx: x, my: y, hole: { x, y }, comp: null }); return g.tip; };
  const ip = legs(amp)(3);
  for (const [x, y, want, what] of [[30, 5, /· floating \(not connected\)/, 'a wire joined to nothing'], [ip.x, ip.y + 2, /· floating \(not connected\)/, 'an LM393 input with nothing on it'],
    [36, 5, /· [0-9.]+ V\b/, 'a strip fed through a resistor'], [40, 5, /· [0-9.]+ [mµn]?V\b/, 'a strip that only a capacitor holds'], [50, 5, /^[a-j]\d+$/, 'an empty strip']]) {
    const t = tipAt(x, y);
    log(want.test(t) && !/nV|pV/.test(t), `${what}: “${t}”`);
  }
}

// 10b. every chip unpowered (GND wired, VCC left open), a 1 kΩ pull-up to 5 V on each of its outputs: nothing drives
//      them (an unpowered LM358 held its outputs LOW, and its VCC wandered off to kilovolts and could burn it)
if (!only) {
  const powered = () => { const sim = bench(5); wire(sim, rail(2, 0), rail(2, 16)); wire(sim, rail(3, 1), rail(3, 17)); return sim; }; // all four rails
  for (const t of Object.keys(PARTS).filter(k => PARTS[k].dip)) {
    const po = pinoutForPart(t), sim = powered(), u = put(sim, { type: t, at: { x: 20, y: 7 }, rot: 0, label: 'U1', props: { ...(PARTS[t].props || {}) } }), P = pinsOf(u);
    for (const g of po.pins.filter(p => p.kind === 'ground')) wire(sim, off(P[g.index], 2), rail(P[g.index].x, P[g.index].y >= 10 ? 17 : 1));
    const outs = po.pins.filter(p => p.kind === 'output' || p.kind === 'motor');
    outs.forEach((p, k) => put(sim, { type: 'resistor', props: { R: 1000 }, pins: [off(P[p.index], 1), rail(P[p.index].x, P[p.index].y >= 10 ? 16 : 0)], label: 'R' + k }));
    const T = new Tester(sim); await T.run(0.05);
    const worst = Math.max(0, ...outs.map((p, k) => Math.abs(T.I('R' + k)))), low = Math.min(...outs.map(p => sim.vAt(P[p.index].x, P[p.index].y)));
    const info = JSON.stringify(PARTS[t].info?.(u, sim) || []);
    // the L293D's outputs have clamp diodes to VCC2, as the real chip does: a pull-up feeds the unpowered VCC2 through
    // them (a third of a milliamp here), which is not driving the output
    const clamp = t === 'l293d' ? 5e-4 : 1e-5;
    log(outs.length > 0 && worst < clamp && low > 4.5 && !sim.E.fails && !u.burned && !/\d{3,}\.\d+ V/.test(info),
      `unpowered ${t}: ${outs.length} outputs pulled up to 5 V stay at ${low.toFixed(2)} V or more (worst ${(worst * 1e6).toFixed(2)} µA), ${sim.E.fails || 0} solver failures${u.burned ? ', BURNED' : ''}`);
  }
  const sim = powered(), u = put(sim, { type: 'lm358', at: { x: 20, y: 7 }, rot: 0, label: 'U1' }), pin = legs(u);
  wire(sim, off(pin(4), 2), rail(pin(4).x, 17)); const T = new Tester(sim); await T.run(0.02);
  const info = PARTS.lm358.info(u, sim), vcc = sim.vAt(pin(8).x, pin(8).y);
  log(Math.abs(vcc) < 0.01 && /unpowered/.test(JSON.stringify(info)) && /off/.test(JSON.stringify(info)), `LM358 with VCC open: VCC at ${vcc.toFixed(3)} V, ${JSON.stringify(info)}`);
}

// 11. catalog lines: a short description per part, never a pin list or a cut-off sentence
if (!only) {
  const pinList = s => /\b1\s*[:=]?\s*[A-Z]{2,}\w*\b.*\b2\s*[:=]?\s*[A-Z]{2,}/.test(s);
  const bad = [];
  for (const e of CATALOG) {
    const v = entryValue(e);
    if (!v || v.length > 46 || pinList(v) || /[:·,]$/.test(v.trim())) bad.push(`${e.name}: “${v}”`);
  }
  log(!bad.length, `every catalog line is short and whole${bad.length ? `: ${bad.join('; ')}` : ''}`);
  log(entryValue(searchCatalog('555')[0]) === 'Timer and oscillator · 4.5–16 V', `555 timer line: “${entryValue(searchCatalog('555')[0])}”`);
  const longDesc = Object.entries(PARTS).filter(([, d]) => d.desc && pinList(d.desc)).map(([t]) => t);
  log(!longDesc.length, `no part description (shown in the pinout dialog) repeats the pin list${longDesc.length ? `: ${longDesc.join(', ')}` : ''}`);
}

// 12. the new chips and transistor work like the real ones
if (!only) {
  // 74HC595: shift a pattern in, latch it, OE HIGH floats the outputs, SRCLR clears the shift register only
  {
    const sim = bench(5), u = put(sim, { type: 'hc595', at: { x: 10, y: 7 }, rot: 0, label: 'U1' }), pin = legs(u), T = new Tester(sim);
    wire(sim, off(pin(16)), rail(pin(16).x, 0)); wire(sim, off(pin(8)), rail(pin(8).x, 17)); wire(sim, rail(2, 1), rail(2, 17));
    const S = { SER: signal(sim, 30, pin(14)), SCK: signal(sim, 33, pin(11)), RCK: signal(sim, 36, pin(12)), CLR: signal(sim, 39, pin(10)), OE: signal(sim, 42, pin(13)) };
    S.CLR.props.V = 5;
    await T.run(0.002);
    const set = async (k, v) => { S[k].props.V = v ? 5 : 0; sim.kick(); await T.run(5e-4); };
    const Q = () => [15, 1, 2, 3, 4, 5, 6, 7].map(n => (sim.vAt(pin(n).x, pin(n).y) > 2.5 ? 1 : 0)).join('');
    for (const b of [1, 0, 1, 1, 0, 0, 1, 0]) { await set('SER', b); await set('SCK', 1); await set('SCK', 0); }
    const before = Q();
    await set('RCK', 1); await set('RCK', 0);
    const after = Q(), qh2 = sim.vAt(pin(9).x, pin(9).y);
    log(before === '00000000' && after === '01001101' && qh2 > 4.9, `74HC595: 8 bits shifted in stay hidden (${before}) until RCLK shows them on QA–QH (${after}), QH′ ${qh2.toFixed(2)} V`);
    await set('OE', 1);
    const fl = [15, 1, 7].every(n => sim.floatingAt(pin(n).x, pin(n).y));
    log(fl && /off: OE is HIGH/.test(JSON.stringify(PARTS.hc595.info(u, sim))), '74HC595: OE HIGH lets QA–QH float');
    await set('OE', 0); await set('CLR', 0);
    log(u.state.sr === 0 && Q() === after, '74HC595: SRCLR LOW clears the shift register, the outputs keep the latched bits');
  }
  // L293D driving a DC motor one way, the other way, then coasting with EN LOW
  {
    const sim = bench(5), u = put(sim, { type: 'l293d', at: { x: 10, y: 7 }, rot: 0, label: 'U1' }), pin = legs(u), T = new Tester(sim);
    wire(sim, rail(2, 1), rail(2, 17));
    put(sim, { type: 'psu', props: { V: 9, I: 2 }, pins: [{ x: 3, y: 16 }, { x: 4, y: 17 }], label: 'PM' });
    wire(sim, off(pin(16)), rail(pin(16).x, 0)); wire(sim, off(pin(8)), rail(pin(8).x, 16));
    for (const n of [4, 5, 12, 13]) wire(sim, off(pin(n)), rail(pin(n).x, n < 8 ? 17 : 1));
    const S = { EN: signal(sim, 30, pin(1)), A1: signal(sim, 33, pin(2)), A2: signal(sim, 36, pin(7)) };
    const m = put(sim, { type: 'motor', pins: [off(pin(3), 3), off(pin(6), 3)], label: 'M1', body: { x: 13, y: 24 } });
    const go = async (o, t) => { for (const k in o) S[k].props.V = o[k] ? 5 : 0; sim.kick(); await T.run(t); };
    const rpm = () => m.state.w * 60 / (2 * Math.PI);
    await go({ EN: 1, A1: 1, A2: 0 }, 0.6); const fwd = rpm(), y1 = sim.vAt(pin(3).x, pin(3).y);
    await go({ A1: 0, A2: 1 }, 0.6); const rev = rpm();
    await go({ A1: 1, A2: 0 }, 0.6); await go({ EN: 0 }, 0.05); const coast = rpm(), iOff = Math.abs(m._i);
    log(fwd > 5000 && rev < -5000 && y1 < 9 - 1 && y1 > 9 - 2, `L293D: motor ${fwd.toFixed(0)} rpm one way, ${rev.toFixed(0)} rpm the other; 1Y sits ${(9 - y1).toFixed(2)} V under VCC2`);
    log(coast > 0.8 * fwd && iOff < 1e-3 && /off \(high impedance\)/.test(JSON.stringify(PARTS.l293d.info(u, sim))), `L293D: EN LOW lets the motor coast (${coast.toFixed(0)} rpm, outputs off)`);
  }
  // LM317: 240 Ω / 720 Ω makes 5 V; the output sits 1.25 V over ADJ; a short is held to 1.5 A; too little input drops out
  {
    const run = async ({ Vin = 12, R2 = 720, RL = 100, C = 0 }) => {
      const sim = bench(Vin), u = put(sim, { type: 'lm317', at: { x: 20, y: 7 }, rot: 0, label: 'U1' }), [adj, out, inp] = pinsOf(u);
      wire(sim, off(inp), { x: inp.x, y: 0 });
      put(sim, { type: 'resistor', props: { R: 240 }, pins: [off(out, 2), { x: 25, y: 5 }] }); wire(sim, off(adj, 2), { x: 25, y: 4 });
      put(sim, { type: 'resistor', props: { R: R2 }, pins: [{ x: 25, y: 3 }, { x: 25, y: 1 }] });
      put(sim, { type: 'resistor', props: { R: RL }, pins: [off(out, 3), rail(out.x + 2, 1)] });
      if (C) put(sim, { type: 'elcap', props: { C, Vr: 25 }, pins: [off(out, 4), rail(out.x + 4, 1)] });
      const T = new Tester(sim), f0 = sim.E.fails; let lo = Infinity, hi = -Infinity;
      await T.run(0.1, t => { if (t > 0.05) { const v = sim.vAt(out.x, out.y); lo = Math.min(lo, v); hi = Math.max(hi, v); } }, 1e-3);
      return { v: sim.vAt(out.x, out.y), ref: sim.vAt(out.x, out.y) - sim.vAt(adj.x, adj.y), steady: hi - lo < 1e-3, fails: sim.E.fails - f0, info: JSON.stringify(PARTS.lm317.info(u, sim)) };
    };
    const a = await run({}), b = await run({ C: 100e-6, RL: 1e6 }), c = await run({ RL: 0.05 }), d = await run({ Vin: 6 }), e = await run({ R2: 2160 });
    log(Math.abs(a.v - 5.04) < 0.03 && Math.abs(a.ref - 1.25) < 0.01 && a.steady && !a.fails, `LM317 240 Ω / 720 Ω: ${a.v.toFixed(3)} V out, OUT − ADJ ${a.ref.toFixed(3)} V, steady`);
    log(Math.abs(b.v - 5.04) < 0.03 && b.steady && !b.fails, `LM317 with 100 µF and no load: ${b.v.toFixed(3)} V`);
    log(Math.abs(c.v / 0.05 - 1.5) < 0.1 && /Current limit/.test(c.info), `LM317 into a short: held to ${(c.v / 0.05).toFixed(2)} A`);
    log(Math.abs(d.v - 4.3) < 0.1 && /Dropout/.test(d.info), `LM317 from 6 V: drops out at ${d.v.toFixed(2)} V and says so`);
    log(Math.abs(e.v - 10.3) < 0.1 && !e.fails, `LM317 set to 12.6 V from 12 V: ${e.v.toFixed(2)} V (dropout)`);
  }
  // BC547 legs are C B E (the 2N3904's are E B C): wired C-B-E, only the BC547 switches the LED properly
  for (const [model, want] of [['BC547', I => I > 8e-3], ['2N3904', I => I < 3e-3]]) {
    const sim = bench(5), q = put(sim, { type: 'npn', at: { x: 20, y: 7 }, rot: 0, props: { model }, label: 'Q1' }), [pc, pb, pe] = pinsOf(q);
    put(sim, { type: 'resistor', props: { R: 330 }, pins: [{ x: 18, y: 0 }, { x: 18, y: 3 }] });
    put(sim, { type: 'led', props: { color: 'red' }, pins: [{ x: 18, y: 4 }, off(pc, 2)], label: 'D1' });
    const base = put(sim, { type: 'psu', props: { V: 0, I: 0.1 }, pins: [{ x: 30, y: 3 }, { x: 31, y: 1 }], label: 'B' });
    put(sim, { type: 'resistor', props: { R: 10000 }, pins: [{ x: 30, y: 4 }, off(pb, 2)] }); wire(sim, off(pe, 2), rail(pe.x, 1));
    const T = new Tester(sim); await T.run(0.02); const dark = T.I('D1');
    base.props.V = 5; sim.kick(); await T.run(0.02);
    log(dark < 1e-5 && want(T.I('D1')), `${model} wired C-B-E: LED ${(T.I('D1') * 1e3).toFixed(2)} mA with base drive, ${(dark * 1e3).toFixed(3)} mA without`);
  }
  log(searchCatalog('bc547')[0]?.props.model === 'BC547' && PARTS.npn.pinNamesOf({ props: { model: 'BC547' } }).join('') === 'CBE', 'search “bc547” finds it, legs C B E');
  // ULN2003: a 3.3 V input pulls its output low and sinks the LED current; COM to the load supply
  {
    const sim = bench(5), u = put(sim, { type: 'uln2003', at: { x: 10, y: 7 }, rot: 0, label: 'U1' }), pin = legs(u);
    wire(sim, off(pin(8)), rail(2, 17)); wire(sim, rail(3, 1), rail(3, 17)); wire(sim, off(pin(9)), rail(pin(9).x, 0));
    const b = put(sim, { type: 'psu', props: { V: 0, I: 0.1 }, pins: [{ x: 30, y: 13 }, rail(31, 17)], label: 'B' }); wire(sim, off(pin(1), 2), { x: 30, y: 14 });
    put(sim, { type: 'resistor', props: { R: 330 }, pins: [{ x: 8, y: 0 }, { x: 8, y: 3 }] });
    put(sim, { type: 'led', props: { color: 'red' }, pins: [{ x: 8, y: 4 }, off(pin(16), 2)], label: 'D1' });
    const T = new Tester(sim); await T.run(0.02); const dark = T.I('D1');
    b.props.V = 3.3; sim.kick(); await T.run(0.02);
    const v1c = sim.vAt(pin(16).x, pin(16).y);
    log(dark < 1e-5 && T.I('D1') > 6e-3 && v1c < 1.2 && /sinking/.test(JSON.stringify(PARTS.uln2003.info(u, sim))),
      `ULN2003: 3.3 V on 1B pulls 1C to ${v1c.toFixed(2)} V, LED ${(T.I('D1') * 1e3).toFixed(2)} mA (dark without input)`);
  }
  for (const [q, t] of [['74hc595', 'hc595'], ['shift register', 'hc595'], ['l293d', 'l293d'], ['h bridge', 'l293d'], ['lm317', 'lm317'], ['adjustable regulator', 'lm317'], ['uln2003', 'uln2003'], ['darlington', 'uln2003']])
    log(searchCatalog(q)[0]?.type === t, `search “${q}” → ${searchCatalog(q)[0]?.name}`);
}

// 13. a phone (390 px): pointing at a pin in the inspector's pinout lights a hole the drawer used to cover. Now the drawer
// turns see-through around the pinout card (ElectronicsApp adds .pin-peek) and the board slides, and comes closer, until
// the lit hole is clear of the card; it goes back when the pin is let go.
if (!only) {
  const g = sandboxGame(), u = { type: 'ne555', at: { x: 12, y: 7 }, rot: 0, props: {}, state: {} };
  g.sim.add(u); g.select(u);
  let pinEmits = 0; g.subscribe('pin', () => pinEmits++);
  const W = 390, H = 786, TOP = 58, card = { left: 59, top: 283, right: 363, bottom: 620 }; // as measured in the browser
  const cam = new THREE.PerspectiveCamera(32, W / H, 0.5, 1200), ctl = new CamCtl(cam);
  const f = framing(sceneBounds(g.sim), 'fit', 32, W / H); ctl.set(f.target, f.r, f.phi, 0, true); ctl.update(0);
  const home = { t: ctl.goal.target.clone(), r: ctl.goal.r };
  const sc = { game: g, cam, ctl, renderer: { domElement: { getBoundingClientRect: () => ({ left: 0, top: TOP, width: W, height: H, right: W, bottom: TOP + H }) } } };
  let now = 1000;
  const frames = (n, pin = g.pinHole()) => { for (let i = 0; i < n; i++) { Scene3D.prototype.keepPinInView.call(sc, pin, now += 16); ctl.update(0.016); } };
  const screen = h => { const p = new THREE.Vector3(h.x, 0, h.y).project(cam); return { x: (p.x + 1) / 2 * W, y: TOP + (1 - p.y) / 2 * H }; };
  const out = pinoutForPart('ne555').pins.find(p => p.n === 3);
  g.pinPeek = true; g.pinCard = { getBoundingClientRect: () => card };
  g.highlightPin(u, out);
  const hole = g.pinHole(), s0 = screen(hole);
  const under = s => s.x > card.left - 30 && s.x < card.right + 30 && s.y > card.top - 30 && s.y < card.bottom + 30;
  log(pinEmits === 1 && under(s0), `pin 3 of the 555 (${hole.x},${hole.y}) starts under the pinout card at ${s0.x.toFixed(0)},${s0.y.toFixed(0)} px; the app is told (one 'pin' change)`);
  frames(90);
  const s1 = screen(hole), across = 2 * ctl.cur.r * Math.tan(16 * Math.PI / 180) * (W / H);
  log(!under(s1) && s1.x > 30 && s1.x < W - 30 && s1.y > TOP + 30 && s1.y < TOP + H - 30, `the board slides: the lit hole shows at ${s1.x.toFixed(0)},${s1.y.toFixed(0)} px, clear of the card`);
  log(across < 30 && across > 20, `and comes close enough to see it: ${across.toFixed(1)} columns across the view (the whole board was ${(2 * home.r * Math.tan(16 * Math.PI / 180) * (W / H)).toFixed(0)})`);
  g.highlightPin(u, pinoutForPart('ne555').pins.find(p => p.n === 2)); frames(60);
  log(!under(screen(g.pinHole())), 'the next pin (2, TRIG) shows too');
  g.highlightPin(null); frames(Math.floor(PIN_PEEK_LINGER / 16) - 4, null);
  log(sc.peek && ctl.goal.r < home.r, `a moment between two pins of the drawing (< ${PIN_PEEK_LINGER} ms) keeps the view still`);
  frames(10, null);
  log(!sc.peek && ctl.goal.target.distanceTo(home.t) < 1e-9 && ctl.goal.r === home.r, 'letting go of the pin puts the camera back where it was');
  g.highlightPin(u, out); frames(60); log(!!sc.peek && !g.peekEnded, 'pointing again slides it again');
  g.endPinPeek(); frames(1, null);
  log(!g.pinHL && g.peekEnded && !sc.peek && ctl.goal.r === home.r, 'a tap beside the card ends it at once (pin let go, camera back)');
  g.highlightPin(u, out); log(!g.peekEnded, 'a new pin starts a new peek');
  // a wide screen: the pinout sits in the side panel, beside the board — nothing moves while the hole is in view
  g.pinPeek = false; g.highlightPin(null); frames(60, null);
  sc.peek = null; const t0 = ctl.goal.target.clone(); g.highlightPin(u, out); frames(30);
  log(!sc.peek && ctl.goal.target.equals(t0), 'on a wide screen the camera stays put when the lit hole is already in view');
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  log(/\.pin-peek \.side \* \{ visibility: hidden; \}/.test(css) && /\.pin-peek \.side \.po-insp, \.pin-peek \.side \.po-insp \* \{ visibility: visible; \}/.test(css),
    'styles: the see-through drawer keeps only its pinout card');
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
