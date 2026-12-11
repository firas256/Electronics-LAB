// Runs every mission's own test against a reference build (must pass) and known-wrong builds (must fail),
// then checks that parts placed straight from the catalog get the labels the tests look for.
// Usage: npm test            (or: node tests/levels.test.mjs [missionId])
import { LEVELS, setupSim, autoBody } from '../src/sim/levels.js';
import { Tester, isHole } from '../src/sim/sim.js';
import { PARTS, pinsOf } from '../src/sim/parts.js';
import { Game } from '../src/game/Game.js';
import { searchCatalog } from '../src/game/catalog.js';
import { SOL, BAD } from './solutions.js';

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

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
