// Mechanics Lab app (M-app) tests: the pure helpers behind the page — ids, placing and snapping, moving axles with
// their parts, links, mission needs, mesh hints, tooth phasing (teeth stay interlocked while the engine turns them)
// and the store (edit → undo → redo, missions, saving, tests and stars) with a fake storage API.
// Run: node tests/mech-app.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createMechSim, missionById, MISSIONS, previewPart } from '../src/mech/engine/index.js';
import {
  nextId, partTitle, partsOnAxle, movePart, rotatePart, removePart, linkEnd, linkProblem, linkOrder, needStatus, setupIntact,
  snapAt, toolPart, meshSpots, toolFromNeed, cleanDesign, sig, axleFor, ghostWords, starList,
} from '../src/mech/ui/logic.js';
import { phasesFor, localAngle, P as PITCH_ARC } from '../src/mech/three/phase.js';
import { MechLab, planePoint, liveRows } from '../src/mech/ui/store.js';
import { bearingSpots, restPose, viewExtras } from '../src/mech/three/rest.js';
import { frameBox, project, unionBox } from '../src/mech/three/frame.js';
import { createView, applyPose } from '../src/mech/three/models.js';
import * as THREE from 'three';

const TAU = 2 * Math.PI;
const Pt = (id, type, i, j, layer = 0, props = {}, extra = {}) => ({ id, type, at: { i, j, layer }, props, ...extra });
const AX = (id, i, j, len = 3, layer = 0, axis) => Pt(id, 'axle', i, j, layer, { len }, axis ? { axis } : {});
const D = (parts, links = []) => ({ version: 1, parts, links });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const run = (sim, s) => { for (let t = 0; t < s - 1e-9; t += 0.01) sim.step(0.01); };
const frac = v => v - Math.floor(v);

// ---------- names, titles ----------
test('ids are unique across parts and links, titles read well', () => {
  const d = D([Pt('G1', 'gear', 0, 0), Pt('G2', 'gear', 3, 0)], [{ id: 'BT1', type: 'belt', a: 'x', b: 'y' }]);
  assert.equal(nextId(d, 'gear'), 'G3');
  assert.equal(nextId(d, 'axle'), 'A1');
  assert.equal(nextId(d, 'belt', true), 'BT2');
  assert.equal(partTitle(Pt('G', 'gear', 0, 0, 0, { teeth: 40, free: true })), '40T spur gear (idler)');
  assert.equal(partTitle(Pt('M', 'motor', 0, 0, 0, { model: 'N20 1:100' })), 'N20 1:100 motor');
  assert.equal(partTitle(Pt('A', 'axle', 0, 0, 0, { len: 7 }, { axis: 'x' })), 'Axle, 7 holes along x');
  assert.equal(partTitle(Pt('K', 'cam', 0, 0, 0, { lift: 15, profile: 'heart' })), 'Heart cam, 15 mm');
  assert.equal(sig(0.15696), '0.157'); assert.equal(sig(1234.5), '1235'); assert.equal(sig(0), '0');
});

// ---------- axles carry their parts ----------
test('moving an axle takes its gears and motor along; other parts stay', () => {
  const d = D([AX('A1', 10, 12, 3), Pt('M1', 'motor', 10, 12, 0), Pt('G1', 'gear', 10, 12, 1, { teeth: 24 }),
    AX('A2', 13, 12), Pt('G2', 'gear', 13, 12, 1, { teeth: 24 }), AX('A3', 11, 22, 7, 2, 'x'), Pt('B2', 'bevel', 14, 22, 2)]);
  assert.deepEqual(partsOnAxle(d, 'A1').sort(), ['G1', 'M1']);
  assert.deepEqual(partsOnAxle(d, 'A3'), ['B2']);
  assert.equal(axleFor(d, d.parts[6]).id, 'A3');
  const m = movePart(d, 'A1', { i: 6, j: 10, layer: 0 });
  const at = id => m.parts.find(p => p.id === id).at;
  assert.deepEqual(at('G1'), { i: 6, j: 10, layer: 1 });
  assert.deepEqual(at('M1'), { i: 6, j: 10, layer: 0 });
  assert.deepEqual(at('G2'), { i: 13, j: 12, layer: 1 });
  assert.deepEqual(d.parts[2].at, { i: 10, j: 12, layer: 1 }, 'the original design is untouched');
  const along = movePart(d, 'A3', { i: 11, j: 20, layer: 3 });
  assert.deepEqual(along.parts.find(p => p.id === 'B2').at, { i: 14, j: 20, layer: 3 });
});

test('R rotates arms and linear parts, turns axles along the wall, ignores gears', () => {
  const d = D([AX('A1', 0, 0), Pt('K1', 'crankarm', 0, 0, 1), Pt('G1', 'gear', 4, 4, 1), Pt('S1', 'slider', 9, 0, 1, {}, { rot: 270 })]);
  assert.equal(rotatePart(d, 'K1').design.parts[1].rot, 90);
  assert.equal(rotatePart(d, 'S1').design.parts[3].rot, 0);
  assert.equal(rotatePart(d, 'G1').changed, false);
  const x = rotatePart(d, 'A1').design;
  assert.equal(x.parts[0].axis, 'x');
  assert.equal(rotatePart(rotatePart(x, 'A1').design, 'A1').design.parts[0].axis, undefined, 'z → x → y → z');
});

test('removing a part removes its links', () => {
  const d = D([Pt('K1', 'crankarm', 0, 0, 1), Pt('S1', 'slider', 9, 0, 1)], [{ id: 'RD1', type: 'rod', a: 'K1', b: 'S1' }]);
  const r = removePart(d, 'S1');
  assert.deepEqual(r.parts.map(p => p.id), ['K1']); assert.deepEqual(r.links, []);
});

// ---------- links ----------
test('links only join parts that fit, in the order the engine wants', () => {
  const drum = Pt('D1', 'drum', 0, 9), wt = Pt('W1', 'weight', 1, 0), g = Pt('G1', 'gear', 4, 4), k = Pt('K1', 'crankarm', 0, 0), s = Pt('S1', 'slider', 5, 0);
  assert.equal(linkProblem('rope', wt, drum, D([])), null);
  assert.deepEqual(linkOrder('rope', wt, drum), ['D1', 'W1']);
  assert.deepEqual(linkOrder('rod', s, k), ['K1', 'S1']);
  assert.match(linkProblem('belt', g, drum, D([])), /two timing pulleys/);
  assert.match(linkProblem('rod', k, k, D([])), /different part/);
  assert.match(linkProblem('rod', k, s, D([], [{ id: 'R', type: 'rod', a: 'K1', b: 'S1' }])), /already joined/);
  // a click on the axle, motor or another part under a crank arm means the crank arm
  const ax = AX('A1', 8, 16), m = Pt('M1', 'motor', 8, 16), arm = Pt('K2', 'crankarm', 8, 16, 1), g2 = Pt('G2', 'gear', 8, 16, 2);
  const d = D([ax, m, arm, g2, s]);
  for (const p of [ax, m, g2, arm]) assert.equal(linkEnd('rod', d, p).id, 'K2');
  assert.equal(linkEnd('rod', d, s).id, 'S1');
  assert.equal(linkEnd('belt', d, ax).id, 'A1', 'nothing on the axle fits: the clicked part is kept, so the reason can be shown');
  assert.equal(linkEnd('rod', d, null), null);
});

// ---------- placing ----------
test('snapping: holes, half holes, mesh-hint spots, motors behind the wall, z axles start at layer 0', () => {
  const d = D([AX('A1', 10, 12, 3), Pt('G1', 'gear', 10, 12, 1, { teeth: 8 })]);
  const gear = { kind: 'part', type: 'gear', props: { teeth: 16 } };
  assert.deepEqual(snapAt(d, gear, 1, { plane: [83, 97], wall: [80, 96] }), { i: 10, j: 12, layer: 1 });
  assert.deepEqual(snapAt(d, gear, 1, { plane: [91.5, 96] }, { half: true }), { i: 11.5, j: 12, layer: 1 });
  const spots = meshSpots(d, gear, 1);
  assert.ok(spots.some(s => s.i === 11.5 && s.j === 12 && s.half), '8T + 16T are 12 mm apart: a half hole');
  assert.deepEqual(snapAt(d, gear, 1, { plane: [90, 97] }, { spots }), { i: 11.5, j: 12, layer: 1 }, 'snaps to the spot');
  for (const s of spots) {
    const pr = previewPart({ ...d, parts: [...d.parts, AX('AX', s.i, s.j, 3)] }, toolPart(gear, { i: s.i, j: s.j, layer: 1 }));
    assert.equal(pr.meshes.length, 1, `spot ${s.i},${s.j} really meshes`); assert.ok(pr.ok);
  }
  assert.deepEqual(snapAt(d, { type: 'axle', axis: 'z' }, 3, { wall: [40, 40], plane: [99, 99] }), { i: 5, j: 5, layer: 0 });
  assert.deepEqual(snapAt(d, { type: 'motor' }, 2, { plane: [80, 96] }), { i: 10, j: 12, layer: 0 });
  assert.equal(snapAt(d, gear, 1, { plane: [-40, 10] }), null, 'off the wall');
  assert.deepEqual(snapAt(d, { type: 'motor' }, 2, { plane: [99, 99], wall: [81, 95] }), { i: 10, j: 12, layer: 0 }, 'motors pick the hole on the wall');
  assert.deepEqual(snapAt(d, gear, 2, { plane: [99, 99], axle: { i: 10, j: 12 } }), { i: 10, j: 12, layer: 2 }, 'pointing at an axle puts the gear on it');
  assert.deepEqual(snapAt(d, { type: 'motor' }, 1, { wall: [99, 99], axle: { i: 10, j: 12 } }), { i: 10, j: 12, layer: 0 });
  assert.deepEqual(snapAt(d, { type: 'rack' }, 1, { plane: [99, 99], axle: { i: 10, j: 12 } }), { i: 12, j: 12, layer: 1 }, 'racks ride guides, not axles');
  const s1 = toolPart({ type: 'slider', props: { travel: 80 }, rot: 180 }, { i: 1, j: 2, layer: 1 });
  assert.equal(s1.rot, 180); assert.equal(s1.props.travel, 80);
});

test('problems about the part being placed read naturally', () => {
  assert.equal(ghostWords('Motor __ghost has no axle to drive.'), 'This motor has no axle to drive.');
  assert.equal(ghostWords('__ghost (24T spur gear) isn\'t on an axle.'), 'This 24T spur gear isn\'t on an axle.');
  assert.equal(ghostWords('Follower F1 doesn\'t rest on cam __ghost.'), 'Follower F1 doesn\'t rest on this cam.');
  assert.equal(ghostWords('Geneva driver __ghost is made for 4 slots but wheel GW1 has 6.'), 'This Geneva driver is made for 4 slots but wheel GW1 has 6.');
  assert.equal(ghostWords('__ghost is between holes at (3.5, 4).'), 'This part is between holes at (3.5, 4).');
  assert.equal(ghostWords('Motors M1 and __ghost bump into each other behind the wall.'), 'Motors M1 and this part bump into each other behind the wall.');
  const d = D([]), r = previewPart(d, toolPart({ type: 'motor' }, { i: 4, j: 4, layer: 1 }));
  for (const p of r.problems) assert.ok(!/__ghost/.test(ghostWords(p.msg)) && !/^[A-Z][a-z]+ this /.test(ghostWords(p.msg)), ghostWords(p.msg));
});

test('mesh hints skip taken and blocked spots', () => {
  const d = D([AX('A1', 10, 12), Pt('G1', 'gear', 10, 12, 1, { teeth: 24 }), AX('A2', 13, 12), Pt('G2', 'gear', 13, 12, 1, { teeth: 24 })]);
  const spots = meshSpots(d, { type: 'gear', props: { teeth: 24 } }, 1);
  assert.ok(!spots.some(s => s.i === 13 && s.j === 12), 'occupied');
  assert.ok(!spots.some(s => s.i === 7 && s.j === 12) === false, 'free spot on the far side is offered');
  assert.equal(meshSpots(d, { type: 'gear', props: { teeth: 24 } }, 2).length, 0, 'nothing in layer 2');
});

// ---------- missions ----------
test('needs count only what the player added, with matching props', () => {
  const m = missionById('mech-09');
  const st0 = needStatus(m, m.setup);
  assert.deepEqual(st0.map(s => s.have), [0, 0, 0]);
  const st = needStatus(m, m.solution);
  assert.ok(st.every(s => s.ok), JSON.stringify(st));
  assert.deepEqual(toolFromNeed(m.needs[2]), { kind: 'link', type: 'rod', props: {} });
  assert.equal(toolFromNeed(missionById('mech-10').needs[1]).axis, 'x');
  assert.ok(setupIntact(m, m.solution));
  assert.ok(!setupIntact(m, movePart(m.solution, 'A1', { i: 9, j: 16, layer: 0 })));
});

test('saved designs are cleaned up', () => {
  const d = cleanDesign({ parts: [Pt('G1', 'gear', 1, 1), Pt('G1', 'gear', 2, 2), Pt('X', 'banana', 0, 0)], links: [{ id: 'L', type: 'glue', a: 'G1', b: 'G1' }] });
  assert.deepEqual(d.parts.map(p => p.id), ['G1']); assert.deepEqual(d.links, []);
  assert.equal(cleanDesign(null).parts.length, 0);
});

// ---------- tooth phasing ----------
// tooth phase at the pitch point of a part turned to `ang` (local angle of its tooth 0 = off + ang)
function toothPhase(sim, id, Q, ph) {
  const p = sim.design.parts.find(x => x.id === id), ps = sim.pose(id);
  return (localAngle(ps.axis, ps.pos, Q) - (ph.off + ps.spin)) / (TAU / p.props.teeth);
}
test('spur, idler and compound gears stay interlocked while they turn', () => {
  for (const id of ['mech-01', 'mech-02', 'mech-06', 'mech-14']) {
    const sim = createMechSim(missionById(id).solution);
    const ph = phasesFor(sim);
    for (const t of [0, 0.37, 1.13]) {
      run(sim, t - sim.time);
      for (const m of sim.analysis.meshes.filter(x => x.kind === 'spur')) {
        const A = sim.pose(m.a), B = sim.pose(m.b), ta = sim.design.parts.find(p => p.id === m.a).props.teeth;
        const dir = [B.pos[0] - A.pos[0], B.pos[1] - A.pos[1]], L = Math.hypot(...dir);
        const Q = [A.pos[0] + dir[0] / L * ta / 2, A.pos[1] + dir[1] / L * ta / 2, A.pos[2]];
        // both turn opposite ways, so the condition is u_A + u_B ≡ ½
        near(frac(toothPhase(sim, m.a, Q, ph.get(m.a)) + toothPhase(sim, m.b, Q, ph.get(m.b)) + 1e-9), 0.5, 1e-6, `${id} ${m.a}–${m.b} at ${t}s`);
      }
    }
  }
});

test('bevels, worm, rack and Geneva get phases', () => {
  const bevel = createMechSim(missionById('mech-05').solution), pb = phasesFor(bevel);
  assert.ok(pb.has('B1') && pb.has('B2'));
  const worm = createMechSim(missionById('mech-10').solution), pw = phasesFor(worm);
  assert.ok(Number.isFinite(pw.get('WM1').psi0) && Number.isFinite(pw.get('G1').off));
  const rack = createMechSim(missionById('mech-04').solution), pr = phasesFor(rack).get('R1');
  assert.ok(pr.s0 >= 0 && pr.s0 < PITCH_ARC); assert.equal(pr.side, 1, 'the pinion is above a rack pointing +x, so its teeth face up');
  // rack teeth at s0 + k·p from the hole, pinion teeth must sit in the gaps between them as it rolls
  const g = rack.pose('G1'), r = rack.pose('R1'), pg = phasesFor(rack).get('G1');
  for (const t of [0, 0.5, 1.2]) {
    run(rack, t - rack.time);
    const Q = [rack.pose('G1').pos[0], r.home[1], g.pos[2]];
    const uG = (localAngle('z', g.pos, Q) - (pg.off + rack.pose('G1').spin)) / (TAU / 16);
    const sQ = Q[0] - r.home[0] - rack.pose('R1').x;          // along the rack, from its (moved) hole
    // the pinion's bottom moves +x when it turns CCW (e = +1): rack tooth ≡ pinion gap ⇔ (sQ − s0)/p − u ≡ ½
    near(frac((sQ - pr.s0) / PITCH_ARC - uG + 1e-9), 0.5, 1e-6, `rack at ${t}s`);
  }
  const gen = createMechSim(missionById('mech-12').solution), pg2 = phasesFor(gen).get('GW1');
  assert.ok(Number.isFinite(pg2.off));
});

test('bearing blocks of axles along the wall stay clear of the parts riding on them', () => {
  // mech-05: B2 sits at A2's very start and the dial near its end; mech-10: the 22 mm worm near A3's end
  assert.deepEqual(bearingSpots(missionById('mech-05').solution, missionById('mech-05').solution.parts.find(p => p.id === 'A2')), [8.5, 48]);
  assert.deepEqual(bearingSpots(missionById('mech-10').solution, missionById('mech-10').solution.parts.find(p => p.id === 'A3')), [8.5, 54.5]);
  // the lead screw spans most of its upright axle: the blocks sit at both ends, outside the thread
  const ls = missionById('mech-11').solution, [b0, b1] = bearingSpots(ls, ls.parts.find(p => p.id === 'A1'));
  assert.ok(b0 + 3.5 <= 16 - 2 && b1 - 3.5 >= 16 + 160, `${b0}, ${b1}`);
  const short = D([AX('A', 0, 0, 1, 2, 'x')]);
  assert.deepEqual(bearingSpots(short, short.parts[0]), [3.5], 'one hole: one block');
});

// ---------- the panel buttons keep their padding ----------
// '.mech-app button { padding: 0 }' (one class and one element) outweighed '.mech-btn { padding: 0 12px }' (one class),
// so every button in the mission panel lost its sides. The reset now has no more weight than its class part.
test('the button reset in mech.css cannot take the padding off .mech-btn buttons', () => {
  const css = readFileSync(new URL('../src/mech/mech.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim(), body: m[2], at: m.index }));
  // [ids, classes / attributes / pseudo-classes, elements]; :where() adds nothing
  const spec = sel => {
    let t = sel; while (/:where\([^()]*\)/.test(t)) t = t.replace(/:where\([^()]*\)/g, '');
    t = t.replace(/::?[a-z-]+\(([^()]*)\)/g, ' $1 ');   // :not(x) / :is(x) count as what is inside
    return [(t.match(/#[\w-]+/g) || []).length, (t.match(/\.[\w-]+|\[[^\]]*\]|(?<!:):[a-z-]+/g) || []).length, (t.match(/(^|[\s>+~(])[a-z][\w-]*/g) || []).length];
  };
  const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  assert.deepEqual(spec('.mech-app button'), [0, 1, 1]);
  assert.deepEqual(spec('.mech-app :where(button)'), [0, 1, 0]);
  const btn = rules.find(r => r.sel === '.mech-btn');
  const pad = btn.body.match(/padding:\s*([^;]+)/)[1].trim().split(/\s+/);
  assert.ok(parseFloat(pad[1] ?? pad[0]) >= 10, `.mech-btn has room at its sides: padding ${pad.join(' ')}`);
  const resets = rules.filter(r => /padding:\s*0\s*(;|$)/.test(r.body)).flatMap(r => r.sel.split(',').map(sel => ({ sel: sel.trim(), at: r.at }))).filter(r => /\bbutton\b/.test(r.sel));
  assert.ok(resets.length > 0, 'the reset is there');
  for (const r of resets) {
    const c = cmp(spec(r.sel), spec('.mech-btn'));
    assert.ok(c < 0 || (c === 0 && r.at < btn.at), `“${r.sel}” (${spec(r.sel)}) would beat .mech-btn's padding`);
  }
});

// ---------- 'Fit view' and the floor ----------
test("'Fit view' frames a design snugly from the fit angle, and keeps a small one from filling the screen", () => {
  const view = { yaw: 0.3, pitch: 0.2, fov: 40, aspect: 1.6, fill: 0.84 };
  const corners = (lo, hi) => Array.from({ length: 8 }, (_, k) => [k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]]);
  for (const [lo, hi] of [[[40, 40, -60], [200, 160, 40]], [[0, 0, -5], [300, 40, 60]], [[100, 100, 0], [110, 250, 10]]]) {
    const f = frameBox(lo, hi, { ...view, minW: 96, minH: 64 });
    const pts = corners(lo, hi).map(p => project(p, f.target, f.r, view)), m = Math.max(...pts.flat().map(Math.abs));
    assert.ok(m <= 0.84 + 1e-9 && m > 0.8, `whole box in view, using the frame: max ${m.toFixed(3)}`);
  }
  // a small mechanism (a crank and two gears, 90 × 60 mm, 20 mm deep) now fills most of the view; the old fit (width
  // and height as if seen straight on, at least 240 × 170 mm of wall, plus 18 mm all round) left it small
  const lo = [80, 80, 0], hi = [170, 140, 20], c = [125, 110, 10], f = frameBox(lo, hi, { ...view, minW: 96, minH: 64 });
  const tv = Math.tan((view.fov * Math.PI) / 360), th = tv * view.aspect;
  const oldR = Math.max(Math.max(60 + 36, 170) / 2 / tv, Math.max(90 + 36, 240) / 2 / th) * 1.05 + 20;
  const span = r => { const p = corners(lo, hi).map(q => project(q, c, r, view)); return Math.max(Math.max(...p.map(q => q[0])) - Math.min(...p.map(q => q[0])), Math.max(...p.map(q => q[1])) - Math.min(...p.map(q => q[1]))) / 2; };
  assert.ok(span(f.r) > 0.7 && span(f.r) > 1.9 * span(oldR), `fills ${(span(f.r) * 100).toFixed(0)} % of the view (was ${(span(oldR) * 100).toFixed(0)} %)`);
  // one gear alone: the 96 × 64 mm minimum frame
  const g = frameBox([100, 100, 0], [124, 124, 8], { ...view, minW: 96, minH: 64 });
  const gx = corners([100, 100, 0], [124, 124, 8]).map(p => project(p, g.target, g.r, view)[0]);
  assert.ok(Math.max(...gx) - Math.min(...gx) < 0.5, 'a single small gear is not blown up');
});

test("'Fit view' frames what shows in front of the wall: mission 1's motor body is behind it", () => {
  const meshBoxes = design => {
    const out = [], b = new THREE.Box3();
    for (const p of design.parts) {
      const pose = restPose(design, p), { ex } = viewExtras(design, p, pose, undefined, []), v = createView(p, ex);
      applyPose(v, pose); v.root.updateMatrixWorld(true);   // as MechScene places it
      v.root.traverseVisible(o => { if (o.isMesh && o.material?.visible !== false && o.geometry) { b.setFromObject(o); if (!b.isEmpty()) out.push([b.min.toArray(), b.max.toArray()]); } });
      v.dispose?.();
    }
    return out;
  };
  assert.equal(unionBox([]), null);
  assert.deepEqual(unionBox([[[0, 0, -30], [10, 10, -2]], [[5, 5, -4], [8, 9, 20]]], { front: true }), [[5, 5, 0], [8, 9, 20]], 'a box wholly behind the wall is left out, one through it is cut at the face');
  const m1 = MISSIONS.find(m => m.id === 'mech-01'), boxes = meshBoxes(m1.setup);
  const all = unionBox(boxes), seen = unionBox(boxes, { front: true });
  const w = u => u[1][0] - u[0][0];
  assert.ok(seen[0][2] >= 0 && w(seen) < 0.6 * w(all), `mission 1: ${w(seen).toFixed(0)} mm wide in front of the wall (${w(all).toFixed(0)} mm with the motor behind it)`);
  // on a phone held upright (MechScene: a frame at least 64 mm across, room for the gears still to come) the axles and
  // the dial take half the width instead of under a third, and a hole (8 mm) is over 34 px wide on a 390 px screen
  const view = { yaw: 0.3, pitch: 0.2, fov: 34, aspect: 390 / 792 }, f = frameBox(seen[0], seen[1], { ...view, fill: 0.84, minW: 64, minH: 96 });
  const xs = boxes.filter(([, b]) => b[2] > 0).flatMap(([a, b]) => [a, b]).map(p => project(p, f.target, f.r, view)[0]);
  const old = frameBox(all[0], all[1], { ...view, fill: 0.84, minW: 80, minH: 96 }), span = r => { const q = boxes.filter(([, b]) => b[2] > 0).flatMap(([a, b]) => [a, b]).map(p => project(p, f.target, r, view)[0]); return (Math.max(...q) - Math.min(...q)) / 2; };
  const px = 8 / (2 * f.r * Math.tan((view.fov * Math.PI) / 360) * view.aspect) * 390;
  assert.ok(span(f.r) > 0.45 && span(f.r) > 1.4 * span(old.r) && px > 34, `spans ${(span(f.r) * 100).toFixed(0)} % of the width (was ${(span(old.r) * 100).toFixed(0)} %); a hole is ${px.toFixed(0)} px`);
  assert.ok(Math.max(...xs.map(Math.abs)) <= 0.84 + 1e-9);
  for (const m of MISSIONS) for (const d of [m.setup, m.solution]) assert.ok(unionBox(meshBoxes(d), { front: true }), `${m.id}: something shows in front of the wall`);
});

test('no mission motor pokes through the floor ledge (its top is y = 0)', () => {
  for (const m of MISSIONS) for (const design of [m.setup, m.solution]) {
    for (const p of design.parts.filter(q => q.type === 'motor')) {
      const pose = restPose(design, p), { ex } = viewExtras(design, p, pose, undefined, []);
      const v = createView(p, ex), box = new THREE.Box3(), b = new THREE.Box3();
      v.root.updateMatrixWorld(true);
      v.root.traverseVisible(o => { if (o.isMesh && o.material?.visible !== false) { b.setFromObject(o); box.union(b); } });
      assert.ok(box.min.y >= 0, `${m.id} ${p.id} (${p.props.model}) reaches down to y = ${box.min.y.toFixed(1)} mm`);
      v.dispose?.();
    }
  }
});

// ---------- the store, driven like the page drives it ----------
function fakeApi() {
  const db = { boards: {}, stars: {}, settings: {}, designs: [] };
  return {
    db,
    init: async () => false,
    progress: async () => ({ ...db.stars }),
    settings: async () => ({ ...db.settings }),
    setSetting: (k, v) => { db.settings[k] = v; },
    setStars: async (id, n) => { db.stars[id] = Math.max(db.stars[id] || 0, n); },
    board: async id => db.boards[id] ?? null,
    saveBoard: (id, data) => { db.boards[id] = JSON.parse(JSON.stringify(data)); },
    deleteBoard: id => { delete db.boards[id]; },
    designs: async kind => db.designs.filter(d => d.kind === kind).map(({ data, ...m }) => m),
    saveDesign: async (name, data, kind) => { const d = { id: db.designs.length + 1, name, data: JSON.parse(JSON.stringify(data)), kind, parts: data.parts.length, updated: 0 }; db.designs.push(d); return d; },
    design: async id => db.designs.find(d => d.id === id) || null,
    deleteDesign: async id => { db.designs = db.designs.filter(d => d.id !== id); },
  };
}
// a pointer ray straight at the wall through hole (i, j)
const at = (i, j, part = null) => ({ ray: { o: [i * 8, j * 8, 600], d: [0, 0, -1] }, part, link: null });

test('store: mission 1 built by clicking, tested, starred; undo and redo', async () => {
  const api = fakeApi(), lab = new MechLab({ api });
  await lab.boot();
  assert.equal(lab.mission.id, 'mech-01'); assert.equal(lab.overlay, 'help', 'first visit shows the help');
  assert.equal(api.db.settings['mech-seenIntro'], true);
  lab.cancel(); assert.equal(lab.overlay, null);
  lab.setLayer(1);
  lab.pick({ kind: 'part', type: 'gear', props: { teeth: 24 } });
  lab.pointerMove(at(10, 12));
  assert.ok(lab.ghost && lab.ghost.part.at.i === 10 && lab.ghost.ok, 'ghost over A1');
  lab.click(at(10, 12));
  lab.pointerMove(at(13, 12));
  assert.deepEqual(lab.ghost.meshes.map(m => m.with), ['G1'], 'the ghost shows it will mesh with G1');
  lab.click(at(13, 12));
  assert.deepEqual(lab.design.parts.filter(p => p.type === 'gear').map(p => p.id), ['G1', 'G2']);
  assert.ok(lab.needs()[0].ok);
  const r = lab.runTest();
  assert.equal(r.pass, true, r.notes.join(' ')); assert.equal(r.stars, 3);
  assert.equal(starList(lab.mission, r).filter(s => s.got).length, r.stars, 'the star list shows the stars earned');
  assert.equal(api.db.stars['mech-01'], 3); assert.equal(lab.overlay, 'win');
  lab.cancel();
  lab.undo(); assert.equal(lab.design.parts.filter(p => p.type === 'gear').length, 1);
  lab.redo(); assert.equal(lab.design.parts.filter(p => p.type === 'gear').length, 2);
  // fixed parts stay put; keys work
  lab.cancel();
  lab.select('A1'); lab.remove(); assert.ok(lab.part('A1'), 'mission parts can\'t be deleted');
  lab.select('G2'); assert.equal(lab.key({ key: 'Delete' }), true); assert.equal(lab.part('G2'), null);
  lab.key({ key: 'z', ctrlKey: true }); assert.ok(lab.part('G2'));
  for (let k = 0; k < 60; k++) lab.frame(1 / 60);
  assert.ok(liveRows(lab.sim, 'OUT').some(([k, v]) => k === 'Speed' && Math.abs(parseFloat(v)) > 100), 'OUT turns fast, the other way');
  await new Promise(res => setTimeout(res, 600));
  assert.equal(api.db.boards['mech-01'].design.parts.length, lab.design.parts.length, 'autosaved');
});

test('store: drag to move, links by clicking two parts, saved designs', async () => {
  const api = fakeApi(), lab = new MechLab({ api });
  await lab.boot();
  await lab.openMission('mech-09');
  lab.setLayer(1);
  lab.pick({ kind: 'part', type: 'crankarm', props: { r: 30 } }); lab.click(at(8, 16));
  lab.pick({ kind: 'part', type: 'slider', props: { travel: 80 } });
  lab.rotate(); lab.rotate();
  assert.equal(lab.tool.rot, 180);
  lab.click(at(21, 16));
  lab.cancel();
  // drag S1 one hole left
  assert.equal(lab.pointerDown(at(21, 16, 'S1')), 'part');
  lab.pointerMove(at(20, 16, 'S1'));
  assert.ok(lab.ghost?.move);
  lab.pointerUp(at(20, 16, 'S1'));
  assert.deepEqual(lab.part('S1').at, { i: 20, j: 16, layer: 1 });
  lab.pick({ kind: 'link', type: 'rod' });
  lab.click(at(0, 0, 'S1')); lab.click(at(0, 0, 'K1'));
  assert.deepEqual(lab.design.links.map(l => [l.a, l.b]), [['K1', 'S1']], 'rod runs crank → slider');
  const r = lab.runTest();
  assert.equal(r.pass, true, r.notes.join(' '));
  await lab.saveDesign('My piston');
  assert.equal(lab.designs.length, 1);
  await lab.openDesign(lab.designs[0].id);
  assert.equal(lab.mission, null); assert.ok(lab.design.parts.every(p => !p.fixed), 'a loaded design is all yours');
  assert.equal(lab.design.links.length, 1);
  assert.deepEqual(planePoint({ o: [0, 0, 100], d: [0.5, 0, -1] }, 20), [40, 0]);
});

test('store: a moved setup part is refused and a stale saved board is ignored', async () => {
  const api = fakeApi(), lab = new MechLab({ api });
  api.db.boards['mech-02'] = { design: { version: 1, parts: [{ id: 'A1', type: 'axle', at: { i: 0, j: 0, layer: 0 }, props: { len: 3 } }], links: [] } };
  await lab.boot();
  await lab.openMission('mech-02');
  assert.ok(setupIntact(lab.mission, lab.design), 'the broken board was replaced by the setup');
  lab.moveTo('M1', { i: 1, j: 1, layer: 0 });
  assert.equal(lab.part('M1').at.i, 10);
  assert.equal(lab.toasts.length, 1);
});

// ---------- the app's code stays out of three/React where it must ----------
test('logic and phasing import no three.js, React or DOM', () => {
  for (const f of ['../src/mech/ui/logic.js', '../src/mech/three/phase.js', '../src/mech/three/rest.js', '../src/mech/ui/store.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(!/from ['"](three|react)/.test(src) && !/\b(document|window)\./.test(src), f);
  }
  assert.ok(readdirSync(new URL('../src/mech/ui/', import.meta.url)).includes('store.js'));
  assert.equal(MISSIONS.length, 14);
});
