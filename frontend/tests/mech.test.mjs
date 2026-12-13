// Mechanics Lab engine (M-core) tests: physics sanity, analysis problems, the public API and every mission
// (reference solution passes, wrong builds fail). Run: node tests/mech.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  PARTS, CATEGORIES, LINKS, MOTORS, MISSIONS, missionById, createMechSim, searchParts, previewPart, beltFor,
  countParts, GEAR_TEETH, normalizeDesign,
} from '../src/mech/engine/index.js';

const TAU = 2 * Math.PI;
const P = (id, type, i, j, layer = 0, props = {}, extra = {}) => ({ id, type, at: { i, j, layer }, props, ...extra });
const AX = (id, i, j, len = 3, layer = 0, axis) => P(id, 'axle', i, j, layer, { len }, axis ? { axis } : {});
const D = (parts, links = []) => ({ version: 1, parts, links });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const codes = sim => sim.analysis.problems.map(p => p.code);
const errors = sim => sim.analysis.problems.filter(p => p.level === 'error');
const run = (sim, s) => { for (let t = 0; t < s - 1e-9; t += 0.01) sim.step(0.01); };
const TT = (id = 'M1', i = 10, j = 10, props = {}) => P(id, 'motor', i, j, 0, { model: 'TT 1:48', ...props });

// ---------- gear ratios and directions ----------
test('8T driving 40T is 1:5 and reversed', () => {
  const sim = createMechSim(D([AX('A1', 10, 10), TT(), P('G1', 'gear', 10, 10, 1, { teeth: 8 }), AX('A2', 13, 10), P('G2', 'gear', 13, 10, 1, { teeth: 40 })]));
  assert.deepEqual(errors(sim), []);
  const mesh = sim.analysis.meshes.find(m => m.kind === 'spur');
  near(mesh.ratio, -0.2, 1e-12, 'mesh ratio');
  const out = sim.analysis.bodies.find(b => b.parts.includes('G2'));
  assert.equal(out.dir, -1); near(out.ratio, -0.2, 1e-12);
  run(sim, 1.5);
  near(sim.state('G2').omega / sim.state('M1').omega, -0.2, 1e-9, 'speed ratio');
  assert.match(sim.explain('G2').text, /^M1 200 rpm → 8T:40T = 1:5, reversed → 40 rpm, torque ×4\.9$/);
});

test('an idler keeps the direction and does not change the ratio', () => {
  const sim = createMechSim(D([AX('A1', 10, 10), TT(), P('G1', 'gear', 10, 10, 1, { teeth: 16 }), AX('A3', 12, 10, 2),
    P('G2', 'gear', 12, 10, 1, { teeth: 16, free: true }), AX('A2', 14, 10), P('G3', 'gear', 14, 10, 1, { teeth: 16 })]));
  assert.deepEqual(errors(sim), []);
  near(sim.analysis.bodies.find(b => b.parts.includes('G3')).ratio, 1, 1e-12);
  // an idler between different sizes: ratio is N1/N3 and direction is kept
  const s2 = createMechSim(D([AX('A1', 10, 10), TT(), P('G1', 'gear', 10, 10, 1, { teeth: 8 }), AX('A3', 11.5, 10, 2),
    P('G2', 'gear', 11.5, 10, 1, { teeth: 16, free: true }), AX('A2', 14, 10), P('G3', 'gear', 14, 10, 1, { teeth: 24 })]));
  assert.deepEqual(errors(s2), []);
  near(s2.analysis.bodies.find(b => b.parts.includes('G3')).ratio, 8 / 24, 1e-12);
});

test('compound trains multiply', () => {
  const m = missionById('mech-06');
  const sim = createMechSim(m.solution);
  near(sim.analysis.bodies.find(b => b.parts.includes('OUT')).ratio, 1 / 9, 1e-12);
  const clock = createMechSim(missionById('mech-14').solution);
  near(Math.abs(clock.analysis.bodies.find(b => b.parts.includes('OUT')).ratio), 1 / 60, 1e-12);
  near(clock.explain('OUT').efficiency, 0.98 ** 4, 1e-12, 'four spur stages');
});

test('bevel gears: 1:1 and 1:2 across a corner', () => {
  const sim = createMechSim(missionById('mech-05').solution);
  const m = sim.analysis.meshes.find(x => x.kind === 'bevel');
  near(Math.abs(m.ratio), 1, 1e-12);
  // 16T on the through-axle two layers from the crossing, 32T on the axle along the wall one hole from it
  const s2 = createMechSim(D([AX('A1', 10, 12, 5), TT('M1', 10, 12), AX('A2', 11, 12, 6, 2, 'x'),
    P('B1', 'bevel', 10, 12, 4, { teeth: 16 }), P('B2', 'bevel', 11, 12, 2, { teeth: 32 })]));
  assert.deepEqual(errors(s2), []);
  near(Math.abs(s2.analysis.meshes.find(x => x.kind === 'bevel').ratio), 0.5, 1e-12);
});

test('belts keep the direction, crossed belts reverse, and the length must fit', () => {
  const base = [AX('A1', 10, 10), TT(), P('P1', 'pulley', 10, 10, 1, { teeth: 20 }), AX('A2', 15, 10), P('P2', 'pulley', 15, 10, 1, { teeth: 40 })];
  const open = createMechSim(D(base, [{ id: 'B1', type: 'belt', a: 'P1', b: 'P2' }]));
  assert.deepEqual(errors(open), []);
  near(open.analysis.meshes[0].ratio, 0.5, 1e-12);
  assert.equal(open.analysis.belts.B1.have % 2, 0, 'stock belts are an even number of mm');
  assert.equal(beltFor(D(base), 'P1', 'P2').length, open.analysis.belts.B1.have);
  const crossed = createMechSim(D(base, [{ id: 'B1', type: 'belt', a: 'P1', b: 'P2', props: { crossed: true } }]));
  near(crossed.analysis.meshes[0].ratio, -0.5, 1e-12);
  const short = createMechSim(D(base, [{ id: 'B1', type: 'belt', a: 'P1', b: 'P2', props: { length: 100 } }]));
  assert.ok(codes(short).includes('belt-short'));
  assert.match(short.analysis.problems.find(p => p.code === 'belt-short').fix, /Use a \d+ mm belt/);
  const loose = createMechSim(D(base, [{ id: 'B1', type: 'belt', a: 'P1', b: 'P2', props: { length: 200 } }]));
  assert.ok(codes(loose).includes('belt-loose'));
  const chain = createMechSim(D([AX('A1', 10, 10), TT(), P('S1', 'sprocket', 10, 10, 1, { teeth: 15 }), AX('A2', 17, 10), P('S2', 'sprocket', 17, 10, 1, { teeth: 30 })],
    [{ id: 'C1', type: 'chain', a: 'S1', b: 'S2' }]));
  assert.deepEqual(errors(chain), []);
  near(chain.analysis.meshes[0].ratio, 0.5, 1e-12);
});

// ---------- worms and lead screws ----------
const wormHoist = (starts, motor = true) => D([
  AX('A1', 8, 22, 12, 1, 'x'), ...(motor ? [P('M1', 'motor', 8, 22, 1, { model: 'TT 1:48' })] : []),
  P('WM1', 'worm', 16, 22, 1, { starts }), AX('A2', 16, 24, 3), P('G1', 'gear', 16, 24, 1, { teeth: 24 }),
  P('D1', 'drum', 16, 24, 0, { d: 16 }), P('W1', 'weight', 15, 8, 0, { kg: 1 }),
], [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]);

test('worm: 1 tooth per start per turn; a 1-start worm is self-locking, a 2-start one is not', () => {
  const one = createMechSim(wormHoist(1, false)), two = createMechSim(wormHoist(2, false));
  assert.deepEqual(errors(one), []);
  near(Math.abs(one.analysis.meshes.find(m => m.kind === 'worm').ratio), 1 / 24, 1e-12);
  near(Math.abs(two.analysis.meshes.find(m => m.kind === 'worm').ratio), 2 / 24, 1e-12);
  assert.deepEqual(one.analysis.selfLocking, ['WM1']);
  assert.deepEqual(two.analysis.selfLocking, []);
  const eta = one.analysis.meshes.find(m => m.kind === 'worm').eta;
  assert.ok(eta > 0.4 && eta < 0.7, `worm efficiency ${eta}`);
  // with no motor, the hanging weight can't turn a 1-start worm, but runs a 2-start one backwards
  run(one, 1); run(two, 1);
  near(one.state('W1').x, 0, 1e-9, '1-start holds');
  assert.ok(two.state('W1').x < -20, `2-start lets the weight fall (${two.state('W1').x})`);
  // driving the wheel side of a self-locking worm is blocked
  const back = createMechSim(D([AX('A1', 8, 22, 12, 1, 'x'), P('WM1', 'worm', 16, 22, 1, { starts: 1 }), AX('A2', 16, 24, 3),
    P('G1', 'gear', 16, 24, 1, { teeth: 24 }), P('M2', 'motor', 16, 24, 0, { model: 'TT 1:48' })]));
  assert.ok(codes(back).includes('worm-backdrive'));
  assert.equal(back.analysis.locked, true);
});

test('lead screw: the nut moves one lead per turn', () => {
  const sim = createMechSim(D([AX('A1', 20, 2, 26, 2, 'y'), P('M1', 'motor', 20, 2, 2, { model: 'NEMA 17', rpm: 60 }),
    P('S1', 'leadscrew', 20, 4, 2, { lead: 8, len: 160 }), P('N1', 'nut', 20, 14, 2, { load: 0.2 })]));
  assert.deepEqual(errors(sim), []);
  run(sim, 2);
  const turns = sim.state('S1').angle / TAU;
  near(sim.state('N1').x, -8 * turns, 1e-6, 'x = −lead × turns (right-hand thread)');
  near(Math.abs(turns), 2, 0.05, 'stepper at 60 rpm');
  const slow = createMechSim(D([AX('A1', 20, 2, 26, 2, 'y'), P('S1', 'leadscrew', 20, 4, 2, { lead: 2, len: 160 }), P('N1', 'nut', 20, 6, 2, { load: 2 })]));
  assert.deepEqual(slow.analysis.selfLocking, ['S1'], 'a 2 mm lead is self-locking');
  run(slow, 0.5);
  near(slow.state('N1').x, 0, 1e-9, 'and its load can\'t push it down');
});

// ---------- rack, crank-slider, four-bar, cam, Geneva, ratchet ----------
test('rack displacement = r·θ, and it stops when it runs off the pinion', () => {
  const sim = createMechSim(D([AX('A1', 20, 10), P('C1', 'handcrank', 20, 10, 2, { rpm: 60 }), P('G1', 'gear', 20, 10, 1, { teeth: 16 }),
    P('R1', 'rack', 13, 9, 1, { len: 64 })]));
  assert.deepEqual(errors(sim), []);
  run(sim, 0.5);
  near(sim.state('R1').x, 8 * sim.state('G1').angle, 1e-9, 'x = r·θ');
  run(sim, 3);
  const s = sim.state('R1');
  near(s.x, 160 - 104 - 4, 1e-3, 'stops 4 mm before the rack end');
  assert.match(s.stop, /ran off the end of pinion G1/);
  assert.equal(sim.state('C1').stalled, true);
});

test('crank-slider stroke = 2 × crank radius', () => {
  for (const r of [15, 25, 30]) {
    const sim = createMechSim(D([AX('A1', 8, 16), TT('M1', 8, 16), P('K1', 'crankarm', 8, 16, 1, { r }), P('S1', 'slider', 22, 16, 1, { travel: 80 }, { rot: 180 })],
      [{ id: 'R1', type: 'rod', a: 'K1', b: 'S1' }]));
    assert.deepEqual(errors(sim), []);
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < 150; k++) { sim.step(0.01); const x = sim.state('S1').x; lo = Math.min(lo, x); hi = Math.max(hi, x); }
    near(hi - lo, 2 * r, 0.05, `stroke for r = ${r}`);
    assert.equal(sim.linkPose('R1').kind, 'rod');
  }
});

test('four-bar: Grashof crank-rocker turns fully, a non-Grashof one locks', () => {
  const good = createMechSim(missionById('mech-13').solution);
  assert.ok(!codes(good).includes('will-stop'));
  const hinge = good.A.edges.find(e => e.kind === 'hinge');
  assert.equal(hinge.grashof, true); assert.equal(hinge.full.a, true);
  const bad = createMechSim(missionById('mech-13').wrong[1].design);
  const p = bad.analysis.problems.find(q => q.code === 'will-stop' || q.code === 'rest');
  assert.ok(p, 'a problem explains the lock');
  const locky = createMechSim(D([AX('A1', 8, 12, 3), P('C1', 'handcrank', 8, 12, 2), AX('A2', 12, 12, 1, 1), P('DR1', 'door', 12, 12, 1, { width: 120, pin: 40 }, { rot: 90 }),
    P('K1', 'crankarm', 8, 12, 0, { r: 30 }, { rot: 90 })], [{ id: 'R1', type: 'rod', a: 'K1', b: 'DR1' }]));
  assert.equal(locky.A.edges.find(e => e.kind === 'hinge').grashof, false);
  const w = locky.analysis.problems.find(q => q.code === 'will-stop');
  assert.ok(w, 'non-Grashof crank warns'); assert.match(w.fix, /Grashof/);
  run(locky, 2);
  assert.equal(locky.state('C1').stalled, true, 'and the crank gets stuck');
  assert.match(locky.state('DR1').stop, /pulled the linkage straight/);
});

test('cam lifts its follower; a snail cam turned backwards jams', () => {
  const sim = createMechSim(missionById('mech-08').solution);
  let hi = 0;
  for (let k = 0; k < 100; k++) { sim.step(0.01); hi = Math.max(hi, sim.state('F1').x); }
  near(hi, 15, 0.05);
  const snail = dir => createMechSim(D([AX('A1', 12, 12, 3), P('C1', 'handcrank', 12, 12, 2, { rpm: 60, dir }), P('K1', 'cam', 12, 12, 1, { lift: 10, profile: 'snail' }),
    P('F1', 'follower', 12, 14, 1, { travel: 30 }, { rot: 90 })]));
  const fwd = snail(1), back = snail(-1);
  run(fwd, 2); run(back, 2);
  assert.equal(fwd.state('C1').stalled, false);
  assert.equal(back.state('C1').stalled, true);
  assert.match(back.state('F1').stop, /Snail cams must turn counter-clockwise/);
});

test('Geneva: 90° steps and a dwell', () => {
  const sim = createMechSim(missionById('mech-12').solution);
  run(sim, 0.6);
  const a0 = sim.state('OUT').angle, c0 = sim.state('C1').angle;
  run(sim, 2);
  near(Math.abs(sim.state('OUT').angle - a0) / Math.abs(sim.state('C1').angle - c0), 0.25, 0.005);
  const back = createMechSim(D([AX('A1', 12, 12, 2), P('GD1', 'geneva_drive', 12, 12, 1), AX('A2', 14, 14, 2), P('GW1', 'geneva_wheel', 14, 14, 1), TT('M2', 14, 14)]));
  assert.ok(codes(back).includes('backdrive'), 'a Geneva wheel can\'t drive its driver');
});

test('ratchet only lets its axle turn one way', () => {
  const mk = dir => createMechSim(D([AX('A1', 10, 10), P('C1', 'handcrank', 10, 10, 2, { rpm: 30, dir }), P('RT1', 'ratchet', 10, 10, 1, { allow: 'ccw' })]));
  const ok = mk(1), no = mk(-1);
  run(ok, 1); run(no, 1);
  assert.ok(ok.state('RT1').angle > 2);
  near(no.state('RT1').angle, 0, 1e-12);
  assert.match(no.state('RT1').stop, /only lets its axle turn counter-clockwise/);
});

// ---------- drives, loads, energy ----------
test('DC motor follows its torque–speed line', () => {
  const m = MOTORS['TT 1:48'];
  const free = createMechSim(D([AX('A1', 10, 10), TT()]));
  run(free, 1);
  near(free.state('M1').rpm, m.rpm * (1 - 0.0004 / m.stall), 0.01, 'no-load speed (less the axle\'s bearing friction)');
  free.set('M1', 'volts', 3); run(free, 1);
  near(free.state('M1').rpm, m.rpm * (0.5 - 0.0004 / m.stall), 0.01, 'half voltage, half speed');
  for (const kg of [0.1, 0.3, 0.6]) {
    const sim = createMechSim(D([AX('A1', 10, 20), TT('M1', 10, 20), P('D1', 'drum', 10, 20, 1, { d: 16 }), P('W1', 'weight', 11, 2, 1, { kg })],
      [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]));
    run(sim, 0.4);
    assert.equal(sim.state('W1').stop, null);
    const s = sim.state('M1'), tau = s.torque, w = s.omega;
    near(w, (m.rpm * TAU / 60) * (1 - tau / m.stall), 1e-6, `on the line at ${kg} kg`);
    near(tau, kg * 9.81 * 0.008 / 0.98, 0.002, 'torque = m·g·r / η');
    // energy: the lifting power never exceeds the motor's output power
    const pOut = kg * 9.81 * sim.state('W1').v / 1000, pIn = tau * w;
    assert.ok(pOut > 0 && pOut <= pIn, `P_out ${pOut} ≤ P_in ${pIn}`);
    assert.ok(pOut / pIn > 0.9, 'rope drum is efficient');
  }
});

test('winch: a weak motor stalls on a heavy load, a gear train lifts it', () => {
  const direct = createMechSim(D([AX('A1', 10, 20), P('M1', 'motor', 10, 20, 0, { model: 'N20 1:100' }), P('D1', 'drum', 10, 20, 1, { d: 16 }), P('W1', 'weight', 11, 8, 1, { kg: 2 })],
    [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]));
  run(direct, 1);
  assert.equal(direct.state('M1').stalled, true);
  assert.ok(direct.state('W1').x <= 0, 'the weight does not rise');
  const geared = createMechSim(missionById('mech-07').solution);
  run(geared, 3);
  assert.equal(geared.state('M1').stalled, false);
  assert.ok(geared.state('W1').x > 20);
  // energy along a geared lift, after spin-up: P_out ≤ η_train · P_in
  const d = geared.drives[0], pIn = d.torque * d.omega, pOut = 2 * 9.81 * geared.state('W1').v / 1000;
  assert.ok(pOut <= pIn * 0.98 ** 2 * 0.98 + 1e-9, `P_out ${pOut} vs P_in ${pIn}`);
  assert.ok(pOut / pIn > 0.85);
});

test('energy: output never exceeds input in any mission solution', () => {
  for (const m of MISSIONS) {
    const sim = createMechSim(m.solution);
    for (let k = 0; k < 200; k++) {
      sim.step(0.01);
      for (const d of sim.drives) {
        if (!d.on || k < 50) continue;
        const pIn = d.torque * d.omega;
        let pOut = 0;
        for (const p of sim.design.parts) {
          const s = sim.state(p.id);
          if (p.type === 'weight') pOut += p.props.kg * 9.81 * s.v / 1000;
          if (p.type === 'nut') pOut += (0.06 + p.props.load) * 9.81 * s.v / 1000 * (sim.pose(p.id).u[1]);
        }
        assert.ok(pOut <= Math.max(0, pIn) + 1e-6, `${m.id}: P_out ${pOut} > P_in ${pIn} at ${sim.time}`);
      }
    }
  }
});

test('stepper keeps exact speed until the load is too much, hand crank gets too hard', () => {
  const sim = createMechSim(D([AX('A1', 10, 10), P('M1', 'motor', 10, 10, 0, { model: 'NEMA 17', rpm: 120 })]));
  run(sim, 1);
  near(sim.state('M1').rpm, 120, 1e-9);
  // 2 kg on a 32 mm drum needs 0.31 N·m; at 600 rpm the stepper only gives 0.2 N·m → it loses steps
  const heavy = rpm => createMechSim(D([AX('A1', 10, 20), P('M1', 'motor', 10, 20, 0, { model: 'NEMA 17', rpm }), P('D1', 'drum', 10, 20, 1, { d: 32 }), P('W1', 'weight', 12, 8, 1, { kg: 2 })],
    [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]));
  const slow = heavy(30), fast = heavy(600);
  let slips = 0;
  run(slow, 1);
  for (let k = 0; k < 200; k++) { fast.step(0.01); if (fast.state('M1').stalled) slips++; }
  near(slow.state('M1').rpm, 30, 1e-6); assert.equal(slow.state('M1').stalled, false);
  assert.ok(slips > 100, `the fast stepper keeps losing steps (${slips} of 200 samples)`);
  assert.ok(fast.state('W1').x < 0.5 * 600 / 60 * TAU * 16 * 2, 'and lifts far less than it would at 600 rpm');
  // a hand crank geared UP 7× to a 2 kg winch needs 2.2 N·m: fine. Geared up 35× it needs 11 N·m: too hard.
  const up7 = createMechSim(D([AX('A1', 10, 30, 4), P('C1', 'handcrank', 10, 30, 3, { rpm: 10 }), P('G1', 'gear', 10, 30, 1, { teeth: 56 }),
    AX('A2', 14, 30, 2), P('G2', 'gear', 14, 30, 1, { teeth: 8 }), P('D1', 'drum', 14, 30, 0, { d: 32 }), P('W1', 'weight', 12, 8, 0, { kg: 2 })],
  [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]));
  assert.deepEqual(errors(up7), []);
  run(up7, 1);
  assert.equal(up7.state('C1').stalled, false);
  assert.ok(up7.state('W1').x > 50, 'one mesh reverses: the rope hangs on the drum\'s left so it lifts');
  near(up7.state('C1').torque, 2 * 9.81 * 0.016 * 7 / 0.98 / 0.98, 0.02, 'crank torque = m·g·r·7 / η');
  const up35 = createMechSim(D([AX('A1', 10, 30, 4), P('C1', 'handcrank', 10, 30, 3, { rpm: 10 }), P('G1', 'gear', 10, 30, 1, { teeth: 56 }),
    AX('A2', 14, 30, 3), P('G2', 'gear', 14, 30, 1, { teeth: 8 }), P('G3', 'gear', 14, 30, 2, { teeth: 40 }),
    AX('A3', 17, 30, 3), P('G4', 'gear', 17, 30, 2, { teeth: 8 }), P('D1', 'drum', 17, 30, 0, { d: 32 }), P('W1', 'weight', 19, 8, 0, { kg: 2 })],
  [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]));
  assert.deepEqual(errors(up35), []);
  run(up35, 1);
  assert.equal(up35.state('C1').stalled, true);
  near(Math.abs(up35.state('C1').torque), 5, 1e-9, 'a person gives up at 5 N·m');
});

test('gravity: an undriven spur hoist runs down, a ratchet holds it, a shorted motor slows it', () => {
  const hoist = extra => createMechSim(D([AX('A1', 10, 20), P('G1', 'gear', 10, 20, 1, { teeth: 8 }), AX('A2', 13, 20), P('G2', 'gear', 13, 20, 1, { teeth: 40 }),
    P('D1', 'drum', 13, 20, 0, { d: 16 }), P('W1', 'weight', 14, 8, 0, { kg: 1 }), ...extra], [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]));
  const free = hoist([]);
  assert.ok(codes(free).includes('no-drive'));
  run(free, 0.5);
  assert.ok(free.state('W1').x < -5, 'falls');
  const held = hoist([P('RT1', 'ratchet', 13, 20, 2, { allow: 'ccw' })]);
  run(held, 0.5);
  near(held.state('W1').x, 0, 1e-9, 'the ratchet holds it');
  const motorOff = brake => { const s = hoist([P('M1', 'motor', 10, 20, 0, { model: 'TT 1:48' })]); s.set('M1', 'on', false); s.set('M1', 'brake', brake); run(s, 1); return s.state('W1').v; };
  const coast = motorOff(false), braked = motorOff(true);
  assert.ok(coast < 0 && braked < 0, 'the gearbox friction alone can\'t hold 1 kg through 1:5');
  assert.ok(Math.abs(braked) < Math.abs(coast) / 3, `shorted windings slow the fall (${braked} vs ${coast} mm/s)`);
});

test('a rope only pulls: lowered onto the floor it goes slack, and the slack is taken up before the weight lifts', () => {
  const sim = createMechSim(D([AX('A1', 10, 20, 2), TT('M1', 10, 20), P('D1', 'drum', 10, 20, 1, { d: 16 }), P('W1', 'weight', 11, 2, 1, { kg: 0.2 })],
    [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]));
  assert.deepEqual(errors(sim), []);
  const floor = PARTS.weight.geo({ kg: 0.2 }).h / 2 - 16;            // the weight's centre hangs 16 mm up
  sim.set('M1', 'dir', -1);
  run(sim, 2);
  near(sim.state('W1').x, floor, 1e-9, 'the weight rests on the floor');
  assert.equal(sim.state('M1').stalled, false, 'the motor keeps unwinding: the floor is no end stop');
  assert.equal(sim.state('W1').stop, null);
  assert.ok(sim.state('D1').rpm < -150, `the drum runs at its no-load speed (${sim.state('D1').rpm} rpm)`);
  const slack = sim.linkPose('L1').slack;
  assert.ok(slack > 250, `slack rope paid out (${slack} mm)`);
  sim.set('M1', 'dir', 1);
  run(sim, 0.5);
  near(sim.state('W1').x, floor, 1e-9, 'turning back first takes up the slack');
  assert.ok(sim.linkPose('L1').slack < slack - 50);
  run(sim, 4);
  assert.ok(sim.state('W1').x > 50, `then it lifts (${sim.state('W1').x} mm)`);
  near(sim.linkPose('L1').slack, 0, 1e-9, 'taut again');
});

test('racks, sliders and weights against parts in their way: a guide that hits something is an error, a moving part stops where it runs into something', () => {
  // a 128 mm rack from hole (6, 9) along +x, driven by a 16T pinion at (10, 10); axle A9 crosses its layer further on
  const rack = (i9, extra = []) => createMechSim(D([AX('A1', 10, 10, 3), P('C1', 'handcrank', 10, 10, 2, { rpm: 60 }), P('G1', 'gear', 10, 10, 1, { teeth: 16 }),
    P('R1', 'rack', 6, 9, 1, { len: 128 }), AX('A9', i9, 9, 3), ...extra]));
  const free = rack(30);
  assert.deepEqual(errors(free), [], 'nothing in its way');
  const far = rack(25);
  assert.deepEqual(errors(far), [], 'the axle is only in the way at the end of the travel');
  const stops = [1, -1].map(dir => { const s = rack(25); s.set('C1', 'dir', dir); run(s, 4); return s.state('R1'); });
  const hit = stops.find(st => /ran into axle A9/.test(st.stop || ''));
  assert.ok(hit, `one way it runs into A9: ${JSON.stringify(stops.map(st => st.stop))}`);
  near(hit.x, 200 - 2 - 48 - 128, 0.1, 'it stops with its end against the axle');
  assert.ok(stops.some(st => /ran off the end of pinion G1/.test(st.stop || '')), 'the other way it runs off its pinion');
  const now = rack(18);
  assert.ok(errors(now).some(p => p.code === 'collide' && /R1 \(gear rack\) and axle A9 hit each other/.test(p.msg)), 'an axle through the rack itself');
  // a gear overlapping a slider's guide rails
  const slider = j => createMechSim(D([AX('A1', 8, 16, 3), TT('M1', 8, 16), P('K1', 'crankarm', 8, 16, 1, { r: 30 }), P('S1', 'slider', 20, 16, 1, { travel: 80 }, { rot: 180 }),
    AX('A9', 15, j, 2), P('G9', 'gear', 15, j, 1, { teeth: 24, free: true })], [{ id: 'R1', type: 'rod', a: 'K1', b: 'S1' }]));
  assert.ok(errors(slider(18)).some(p => p.code === 'collide' && p.parts.includes('S1') && p.parts.includes('G9')), 'gear on the guide');
  assert.ok(!errors(slider(20)).some(p => p.code === 'collide'), 'clear of the guide');
  // a weight hanging under a gear stops when it reaches it, not at the drum
  const hoist = createMechSim(D([AX('A1', 10, 24, 2), TT('M1', 10, 24), P('D1', 'drum', 10, 24, 1, { d: 16 }), P('W1', 'weight', 11, 4, 1, { kg: 0.2 }),
    AX('A2', 14, 13, 2), P('G2', 'gear', 14, 13, 1, { teeth: 36, free: true })], [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]));
  assert.deepEqual(errors(hoist), []);
  run(hoist, 3);
  assert.match(hoist.state('W1').stop || '', /W1 \(weight\) ran into G2 \(36T gear\)/);
});

// ---------- problems ----------
test('problems: jams, collisions, two drives, no axle, nothing driven', () => {
  const ring = createMechSim(D([AX('A1', 10, 10), TT(), P('G1', 'gear', 10, 10, 1, { teeth: 24 }), AX('A2', 13, 10), P('G2', 'gear', 13, 10, 1, { teeth: 24 }),
    AX('A3', 11.5, 12), P('G3', 'gear', 11.5, 12, 1, { teeth: 16 })]));
  const jam = ring.analysis.problems.find(p => p.code === 'jam');
  assert.ok(jam && /odd number of gears/.test(jam.msg));
  assert.equal(ring.analysis.locked, true);
  run(ring, 0.5);
  near(ring.state('G2').omega, 0, 0); assert.equal(ring.state('M1').stalled, true);
  // two paths with different ratios jam; with the same ratio they are fine
  const paths = crossed => createMechSim(D([AX('A1', 10, 10), TT(), P('G1', 'gear', 10, 10, 1, { teeth: 24 }), P('P1', 'pulley', 10, 10, 2, { teeth: 20 }),
    AX('A2', 14, 10), P('G2', 'gear', 14, 10, 1, { teeth: 40 }), P('P2', 'pulley', 14, 10, 2, { teeth: 20 })], [{ id: 'B1', type: 'belt', a: 'P1', b: 'P2', props: { crossed } }]));
  assert.ok(codes(paths(false)).includes('jam'));
  const same = createMechSim(D([AX('A1', 10, 10), TT(), P('G1', 'gear', 10, 10, 1, { teeth: 24 }), P('P1', 'pulley', 10, 10, 2, { teeth: 20 }),
    AX('A2', 13, 10), P('G2', 'gear', 13, 10, 1, { teeth: 24 }), P('P2', 'pulley', 13, 10, 2, { teeth: 20 })], [{ id: 'B1', type: 'belt', a: 'P1', b: 'P2', props: { crossed: true } }]));
  assert.ok(!codes(same).includes('jam'), 'consistent loops are fine');
  const hit = createMechSim(D([AX('A1', 10, 10), TT(), P('G1', 'gear', 10, 10, 1, { teeth: 24 }), AX('A2', 12.5, 10), P('G2', 'gear', 12.5, 10, 1, { teeth: 24 })]));
  const col = hit.analysis.problems.find(p => p.code === 'collide');
  assert.ok(col && /20 mm apart and these two need exactly 24 mm/.test(col.msg) && col.fix, JSON.stringify(col));
  const two = createMechSim(D([AX('A1', 10, 10), TT(), P('G1', 'gear', 10, 10, 1, { teeth: 24 }), AX('A2', 13, 10), P('G2', 'gear', 13, 10, 1, { teeth: 24 }), P('C1', 'handcrank', 13, 10, 2)]));
  assert.ok(codes(two).includes('two-drives'));
  const lone = createMechSim(D([P('G1', 'gear', 10, 10, 1, { teeth: 24 })]));
  assert.ok(codes(lone).includes('no-axle'));
  const idle = createMechSim(D([AX('A1', 10, 10), P('G1', 'gear', 10, 10, 1, { teeth: 24 }), AX('A2', 13, 10), P('G2', 'gear', 13, 10, 1, { teeth: 24 })]));
  assert.ok(codes(idle).includes('no-drive'));
  const offWall = createMechSim(D([AX('A1', 60, 10)]));
  assert.ok(codes(offWall).includes('wall'));
  const layerMiss = createMechSim(D([AX('A1', 10, 10), TT(), P('G1', 'gear', 10, 10, 0, { teeth: 24 }), AX('A2', 13, 10), P('G2', 'gear', 13, 10, 1, { teeth: 24 })]));
  assert.ok(codes(layerMiss).includes('layer-miss'));
  for (const s of [ring, hit, two, lone, idle, offWall, layerMiss]) for (const p of s.analysis.problems) {
    assert.ok(['error', 'warn'].includes(p.level) && p.msg.length > 10 && p.fix.length > 10 && Array.isArray(p.parts), JSON.stringify(p));
  }
});

// ---------- catalog and API ----------
test('every part has catalog data and sane physical numbers', () => {
  const cats = new Set(CATEGORIES.map(c => c.id));
  for (const [type, def] of Object.entries(PARTS)) {
    assert.equal(def.type, type);
    assert.ok(def.name && def.desc && def.kw && cats.has(def.cat), type);
    assert.ok(['axle', 'shaft', 'motor', 'guide'].includes(def.mount), type);
    const variants = [def.props, ...def.edit.flatMap(e => e.options.map(o => ({ ...def.props, [e.key]: o })))];
    for (const props of variants) {
      const geo = def.geo(props);
      for (const v of Object.values(geo)) if (typeof v === 'number') assert.ok(Number.isFinite(v) && v >= 0, `${type} geo`);
      assert.ok(def.mass(props) > 0 && def.mass(props) < 3, `${type} mass ${def.mass(props)}`);
      assert.ok(def.J(props) >= 0 && def.J(props) < 0.01, `${type} J`);
    }
  }
  for (const t of GEAR_TEETH) near(PARTS.gear.geo({ teeth: t }).r, t / 2, 0, 'module 1');
  near(PARTS.gear.mass({ teeth: 40 }), 0.009, 0.002, '40T POM gear ≈ 9 g');
  assert.equal(searchParts('worm')[0].type, 'worm');
  assert.equal(searchParts('lead screw')[0].type, 'leadscrew');
  assert.ok(searchParts('').length === Object.keys(PARTS).length);
  assert.deepEqual(Object.keys(LINKS).sort(), ['belt', 'chain', 'rod', 'rope']);
});

test('engine code stays free of three.js, React and the DOM', () => {
  const dir = new URL('../src/mech/engine/', import.meta.url);
  for (const f of readdirSync(dir)) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    assert.ok(!/from ['"](three|react)/.test(src) && !/\b(document|window)\./.test(src), f);
  }
});

test('API: previews, poses, traces, live controls, rebuild', () => {
  const base = D([AX('A1', 10, 10), TT(), P('G1', 'gear', 10, 10, 1, { teeth: 8 }), AX('A2', 13, 10)]);
  const good = previewPart(base, P('', 'gear', 13, 10, 1, { teeth: 40 }));
  assert.equal(good.ok, true); assert.deepEqual(good.meshes.map(m => m.with), ['G1']);
  const bad = previewPart(base, P('', 'gear', 13, 10, 1, { teeth: 56 }));
  assert.equal(bad.ok, false); assert.equal(bad.meshes.length, 0);
  const sim = createMechSim(D([...base.parts, P('G2', 'gear', 13, 10, 1, { teeth: 40 })]));
  run(sim, 1);
  assert.equal(sim.pose('G2').kind, 'rot'); near(sim.pose('G2').angle, sim.state('G2').angle, 1e-12);
  assert.deepEqual(sim.pose('A1').axis, 'z');
  const tr = sim.trace('G2');
  assert.ok(tr.length >= 49 && tr.length <= 52 && tr[tr.length - 1][0] <= sim.time + 1e-9);
  assert.ok(sim.set('M1', 'dir', -1) && sim.set('M1', 'volts', 99));
  assert.equal(sim.drives[0].volts, MOTORS['TT 1:48'].vmax, 'volts are clamped to the motor\'s maximum');
  sim.set('M1', 'volts', 6);
  run(sim, 1);
  assert.ok(sim.state('M1').omega < 0, 'direction flips');
  sim.rebuild(D([...base.parts, P('G2', 'gear', 13, 10, 2, { teeth: 40 })]));
  assert.equal(sim.time, 0); assert.equal(sim.drives[0].dir, -1, 'live settings survive a rebuild');
  assert.ok(sim.analysis.problems.some(p => p.code === 'layer-miss'));
  assert.equal(sim.state('nope'), null);
  // design JSON round-trips
  const sol = missionById('mech-09').solution;
  assert.deepEqual(normalizeDesign(JSON.parse(JSON.stringify(sol))), normalizeDesign(sol));
});

// ---------- missions ----------
test('missions: 10–14, in order, complete', () => {
  assert.ok(MISSIONS.length >= 10 && MISSIONS.length <= 14);
  MISSIONS.forEach((m, k) => {
    assert.equal(m.id, `mech-${String(k + 1).padStart(2, '0')}`);
    assert.ok(m.title && m.brief && m.learn && m.goal.text && m.hints.length >= 2 && m.stars.length === 3, m.id);
    assert.ok(m.wrong.length >= 1, `${m.id} has a wrong build`);
    for (const n of m.needs) assert.ok(n.link ? LINKS[n.type] : PARTS[n.type], `${m.id} needs ${n.type}`);
    for (const p of m.setup.parts) assert.equal(p.fixed, true);
  });
});

for (const m of MISSIONS) {
  test(`${m.id} ${m.title}: reference passes, wrong builds fail`, () => {
    const sim = createMechSim(m.solution);
    assert.deepEqual(errors(sim), [], `${m.id} reference has no errors`);
    const r = sim.checkMission(m);
    assert.equal(r.pass, true, `${m.id} reference: ${r.notes.join(' | ')}`);
    assert.ok(r.stars >= 1 && r.stars <= 3);
    assert.equal(r.measured.parts, countParts(m.solution, m));
    for (const w of m.wrong) {
      const ws = createMechSim(w.design);
      const wr = ws.checkMission(m);
      assert.equal(wr.pass, false, `${m.id} wrong build "${w.why}" must fail: ${wr.notes.join(' | ')}`);
      assert.equal(wr.stars, 0);
      assert.ok(wr.notes.length > 0);
    }
    // moving a fixed mission part is caught
    const moved = JSON.parse(JSON.stringify(m.solution));
    moved.parts[0].at.i += 1;
    assert.equal(createMechSim(moved).checkMission(m).pass, false);
  });
}
