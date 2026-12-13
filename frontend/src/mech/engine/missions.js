// Mechanics Lab — missions, easiest first. Each goal test drives a fresh copy of the player's design (a probe:
// run / state / set / drive) and measures what really happens. `setup` parts are fixed in place; `solution` is a
// complete reference design and every `wrong` design must fail (tests/mech.test.mjs checks both).
import { TAU, rpmOf } from './geom.js';

const P = (id, type, i, j, layer = 0, props = {}, extra = {}) => ({ id, type, at: { i, j, layer }, props, ...extra });
const AX = (id, i, j, len = 3, layer = 0, axis) => P(id, 'axle', i, j, layer, { len }, axis ? { axis } : {});
const fixed = parts => parts.map(p => ({ ...p, fixed: true }));
const setup = (parts, links = []) => ({ version: 1, parts: fixed(parts), links });
const build = (base, parts, links = []) => ({ version: 1, parts: [...base.parts, ...parts], links: [...base.links, ...links] });
const need = (type, n, props, note) => ({ type, n, ...(props && { props }), ...(note && { note }) });
const fmt = (v, d = 1) => (Number.isFinite(v) ? (+v.toFixed(d)).toString() : '—');
const deg = r => r * 180 / Math.PI;

// ---------- measuring helpers ----------
const switchOn = (p, id, extra = {}) => { p.set(id, 'on', true); p.set(id, 'brake', false); for (const [k, v] of Object.entries(extra)) p.set(id, k, v); };
// average speed (rpm, signed) of a part over `span` seconds after `warm` seconds of spin-up
function avgRpm(p, id, warm = 1, span = 2) {
  p.run(warm);
  const a0 = p.state(id)?.angle ?? 0;
  p.run(span);
  return rpmOf(((p.state(id)?.angle ?? 0) - a0) / span);
}
const parts = (p, type) => p.sim.design.parts.filter(x => x.type === type).map(x => x.id);
const etaTo = (p, id) => p.sim.explain(id).efficiency ?? 0;

const motorSetup = (i, j, model = 'TT 1:48', len = 3) => [AX('A1', i, j, len), P('M1', 'motor', i, j, 0, { model })];

export const MISSIONS = [
  {
    id: 'mech-01', title: 'First mesh',
    brief: 'The motor turns axle A1. Make the pointer OUT on axle A2, three holes to the right, turn too.',
    learn: 'Module 1 gears mesh when their centres are (T1 + T2) ÷ 2 mm apart. Three holes is 24 mm, so the teeth must add up to 48: 24 + 24, 8 + 40 or 12 + 36. Meshing gears turn opposite ways.',
    setup: setup([...motorSetup(10, 12), AX('A2', 13, 12), P('OUT', 'dial', 13, 12, 2)]),
    needs: [need('gear', 2, { teeth: 24 }, 'any pair whose teeth add up to 48')],
    goal: {
      text: 'OUT turns at 10 rpm or more with the motor on.',
      test(p) {
        switchOn(p, 'M1');
        const rpm = Math.abs(avgRpm(p, 'OUT'));
        return { pass: rpm >= 10, measured: { rpm }, notes: [rpm >= 10 ? `OUT turns at ${fmt(rpm, 0)} rpm.` : `OUT turns at only ${fmt(rpm, 1)} rpm. Do the gears touch, in the same layer?`] };
      },
    },
    hints: ['Put a gear on A1 and another on A2, both in layer 1.', 'Check the gap: the two pitch radii (teeth ÷ 2) must add up to 24 mm.', 'Two 24-tooth gears are the simplest answer.'],
    stars: [{ text: 'OUT turns' }, { text: 'OUT turns at 150 rpm or more', test: m => m.rpm >= 150 }, { text: 'Use only 2 parts', test: m => m.parts <= 2 }],
    get solution() { return build(this.setup, [P('G1', 'gear', 10, 12, 1, { teeth: 24 }), P('G2', 'gear', 13, 12, 1, { teeth: 24 })]); },
    get wrong() {
      return [
        { why: 'gears in different layers', design: build(this.setup, [P('G1', 'gear', 10, 12, 0, { teeth: 24 }), P('G2', 'gear', 13, 12, 1, { teeth: 24 })]) },
        { why: 'teeth add up to 40, not 48: they collide', design: build(this.setup, [P('G1', 'gear', 10, 12, 1, { teeth: 24 }), P('G2', 'gear', 13, 12, 1, { teeth: 16 })]) },
      ];
    },
  },
  {
    id: 'mech-02', title: 'Same way round',
    brief: 'Make OUT, four holes from the motor, turn the same way as the motor does.',
    learn: 'Each mesh reverses the direction. An idler gear in between adds a second reversal, so the output turns the same way — and an idler never changes the overall ratio.',
    setup: setup([...motorSetup(10, 12), AX('A2', 14, 12), P('OUT', 'dial', 14, 12, 2)]),
    needs: [need('axle', 1, { len: 2 }, 'for the idler'), need('gear', 3, { teeth: 16 })],
    goal: {
      text: 'OUT turns the same way as M1, at 10 rpm or more.',
      test(p) {
        switchOn(p, 'M1');
        const rpm = avgRpm(p, 'OUT'), motor = p.state('M1').rpm;
        const same = Math.sign(rpm) === Math.sign(motor) && Math.abs(rpm) >= 10;
        return { pass: same, measured: { rpm, ratio: Math.abs(rpm / (motor || 1)) },
          notes: [Math.abs(rpm) < 10 ? `OUT turns at only ${fmt(rpm, 1)} rpm.` : same ? `OUT turns the same way at ${fmt(Math.abs(rpm), 0)} rpm.` : 'OUT turns the opposite way to the motor. Add an idler in between.'] };
      },
    },
    hints: ['Two meshing gears always turn opposite ways.', 'Put an extra axle halfway, at hole (12, 12), with a gear that meshes with both.', 'Three 16-tooth gears, 16 mm apart, do it. Set the middle one to "free" so it can spin on its own axle.'],
    stars: [{ text: 'OUT turns the motor\'s way' }, { text: 'Same speed as the motor (±5%)', test: m => Math.abs(m.ratio - 1) <= 0.05 }, { text: 'Use at most 4 parts', test: m => m.parts <= 4 }],
    get solution() { return build(this.setup, [AX('A3', 12, 12, 2), P('G1', 'gear', 10, 12, 1, { teeth: 16 }), P('G2', 'gear', 12, 12, 1, { teeth: 16, free: true }), P('G3', 'gear', 14, 12, 1, { teeth: 16 })]); },
    get wrong() { return [{ why: 'a single mesh reverses the direction', design: build(this.setup, [P('G1', 'gear', 10, 12, 1, { teeth: 24 }), P('G2', 'gear', 14, 12, 1, { teeth: 40 })]) }]; },
  },
  {
    id: 'mech-03', title: 'Three times faster',
    brief: 'You turn the hand crank at 60 rpm. Make OUT spin three times as fast: 180 rpm.',
    learn: 'A big gear driving a small one speeds up: ratio = driver teeth ÷ driven teeth. 36 ÷ 12 = 3. The torque goes down by the same factor (a bit more, for friction).',
    setup: setup([AX('A1', 10, 12, 3), P('C1', 'handcrank', 10, 12, 2, { rpm: 60 }), AX('A2', 13, 12, 2), P('OUT', 'dial', 13, 12, 0)]),
    needs: [need('gear', 1, { teeth: 36 }), need('gear', 1, { teeth: 12 })],
    goal: {
      text: 'OUT turns at 171–189 rpm while the crank turns at 60 rpm.',
      test(p) {
        switchOn(p, 'C1', { rpm: 60 });
        const rpm = Math.abs(avgRpm(p, 'OUT'));
        const ok = rpm >= 171 && rpm <= 189;
        return { pass: ok, measured: { rpm }, notes: [`OUT turns at ${fmt(rpm, 0)} rpm${ok ? '.' : ` — it needs 171–189 rpm (that's ${fmt(rpm / 60, 2)}× the crank, not 3×).`}`] };
      },
    },
    hints: ['A1 and A2 are 24 mm apart: the pitch radii must add up to 24.', 'The bigger gear goes on the crank\'s axle.', '36 teeth on A1 and 12 teeth on A2, both in layer 1.'],
    stars: [{ text: 'OUT at 180 rpm (±5%)' }, { text: 'Exactly 3× (±1%)', test: m => Math.abs(m.rpm - 180) <= 1.8 }, { text: 'Use only 2 parts', test: m => m.parts <= 2 }],
    get solution() { return build(this.setup, [P('G1', 'gear', 10, 12, 1, { teeth: 36 }), P('G2', 'gear', 13, 12, 1, { teeth: 12 })]); },
    get wrong() { return [{ why: '1:1 is not faster', design: build(this.setup, [P('G1', 'gear', 10, 12, 1, { teeth: 24 }), P('G2', 'gear', 13, 12, 1, { teeth: 24 })]) }]; },
  },
  {
    id: 'mech-04', title: 'Push the rack',
    brief: 'Turn the crank to push a rack 100 mm along. Build the rack and pinion.',
    learn: 'A pinion rolls along a rack: each turn moves it π × pitch diameter = π × teeth mm (module 1). A 16-tooth pinion moves the rack 50.3 mm per turn.',
    setup: setup([AX('A1', 20, 10, 3), P('C1', 'handcrank', 20, 10, 2, { rpm: 60 })]),
    needs: [need('gear', 1, { teeth: 16 }, 'the pinion'), need('rack', 1, { len: 128 })],
    goal: {
      text: 'A rack moves at least 100 mm within 10 s, with the crank at 60 rpm.',
      test(p) {
        switchOn(p, 'C1', { rpm: 60 });
        const racks = parts(p, 'rack');
        let best = 0, when = Infinity;
        p.run(10, t => { for (const id of racks) { const x = Math.abs(p.state(id).x); if (x > best) best = x; if (x >= 100 && t < when) when = t; } });
        const stop = racks.map(id => p.state(id).stop).find(Boolean);
        return { pass: best >= 100, measured: { travel: best, time: when },
          notes: [best >= 100 ? `The rack moved 100 mm after ${fmt(when, 1)} s.` : `The rack only moved ${fmt(best, 0)} mm.${stop ? ` ${stop}.` : ''}`] };
      },
    },
    hints: ['Put the pinion on A1 in layer 1, then the rack in layer 1 too.', 'The rack\'s line (through its hole, along its direction) must be exactly the pinion\'s pitch radius from the axle: 8 mm, one hole below, for 16 teeth.', 'Start the rack far enough to the left: it must still be under the pinion after moving 100 mm.'],
    stars: [{ text: 'Rack moves 100 mm' }, { text: 'Within 3 s', test: m => m.time <= 3 }, { text: 'Use only 2 parts', test: m => m.parts <= 2 }],
    get solution() { return build(this.setup, [P('G1', 'gear', 20, 10, 1, { teeth: 16 }), P('R1', 'rack', 5, 9, 1, { len: 128 })]); },
    get wrong() {
      return [
        { why: 'a 64 mm rack runs off the pinion', design: build(this.setup, [P('G1', 'gear', 20, 10, 1, { teeth: 16 }), P('R1', 'rack', 13, 9, 1, { len: 64 })]) },
        { why: 'the rack is one hole too low to mesh', design: build(this.setup, [P('G1', 'gear', 20, 10, 1, { teeth: 16 }), P('R1', 'rack', 5, 8, 1, { len: 128 })]) },
      ];
    },
  },
  {
    id: 'mech-05', title: 'Turn the corner',
    brief: 'The motor turns A1, which comes straight out of the wall. Make OUT turn on A2, which runs along the wall.',
    learn: 'Bevel gears join crossing axles. Each gear sits as far from the crossing point as the other gear\'s pitch radius; two 16-tooth bevels (8 mm radius) give 1:1.',
    setup: setup([...motorSetup(10, 12, 'TT 1:48', 4), AX('A2', 11, 12, 6, 2, 'x'), P('OUT', 'dial', 16, 12, 2)]),
    needs: [need('bevel', 2, { teeth: 16 })],
    goal: {
      text: 'OUT turns at 150 rpm or more.',
      test(p) {
        switchOn(p, 'M1');
        const rpm = Math.abs(avgRpm(p, 'OUT'));
        return { pass: rpm >= 150, measured: { rpm }, notes: [rpm >= 150 ? `OUT turns at ${fmt(rpm, 0)} rpm.` : `OUT turns at ${fmt(rpm, 0)} rpm. Do the bevel gears mesh?`] };
      },
    },
    hints: ['A2 crosses the line of A1 at layer 2. That crossing point is the corner.', 'Put one bevel on A1 one layer in front of the crossing (layer 3), and one on A2 one hole to the right of it.', 'Spur gears can\'t mesh across a corner.'],
    stars: [{ text: 'OUT turns at 150 rpm' }, { text: 'At 180 rpm or more', test: m => m.rpm >= 180 }, { text: 'Use only 2 parts', test: m => m.parts <= 2 }],
    get solution() { return build(this.setup, [P('B1', 'bevel', 10, 12, 3, { teeth: 16 }), P('B2', 'bevel', 11, 12, 2, { teeth: 16 })]); },
    get wrong() {
      return [
        { why: 'spur gears don\'t mesh across a corner', design: build(this.setup, [P('G1', 'gear', 10, 12, 3, { teeth: 16 }), P('G2', 'gear', 11, 12, 2, { teeth: 16 })]) },
        { why: 'the bevel on A1 is in the crossing layer', design: build(this.setup, [P('B1', 'bevel', 10, 12, 2, { teeth: 16 }), P('B2', 'bevel', 11, 12, 2, { teeth: 16 })]) },
      ];
    },
  },
  {
    id: 'mech-06', title: 'Slow and strong',
    brief: 'Slow the motor down 9 times: OUT should turn at 1/9 of the motor speed (about 22 rpm).',
    learn: 'Compound trains multiply: two 1:3 stages (8T → 24T, twice) make 1:9. Put the second small gear on the same axle as the first big one, in the next layer. Each stage costs about 2% to friction.',
    setup: setup([...motorSetup(10, 12), AX('A2', 14, 12), P('OUT', 'dial', 14, 12, 0)]),
    needs: [need('axle', 1, { len: 3 }), need('gear', 2, { teeth: 8 }), need('gear', 2, { teeth: 24 })],
    goal: {
      text: 'OUT turns at 1/9 of the motor speed (±3%).',
      test(p) {
        switchOn(p, 'M1');
        p.run(1);
        const a0 = p.state('OUT').angle, m0 = p.state('M1').angle;
        p.run(3);
        const ratio = Math.abs((p.state('M1').angle - m0) / ((p.state('OUT').angle - a0) || 1e-9));
        const rpm = Math.abs(rpmOf((p.state('OUT').angle - a0) / 3));
        const ok = Math.abs(ratio - 9) <= 0.27;
        return { pass: ok, measured: { ratio, rpm, efficiency: etaTo(p, 'OUT') }, notes: [`The train is 1:${fmt(ratio, 2)}${ok ? '.' : ', not 1:9.'} OUT turns at ${fmt(rpm, 1)} rpm.`] };
      },
    },
    hints: ['One stage can only fit 1:7 here (8T → 56T). You need two stages.', 'Put an axle at (12, 12). 8T on A1 drives 24T on it (layer 1); an 8T on the same axle (layer 2) drives 24T on A2 (layer 2).', 'A 24T gear needs 16 mm to an 8T gear: two holes.'],
    stars: [{ text: 'A 1:9 train' }, { text: 'Use at most 4 parts', test: m => m.parts <= 4 }, { text: 'Train efficiency 95% or better', test: m => m.efficiency >= 0.95 }],
    get solution() {
      return build(this.setup, [AX('A3', 12, 12, 3), P('G1', 'gear', 10, 12, 1, { teeth: 8 }), P('G2', 'gear', 12, 12, 1, { teeth: 24 }),
        P('G3', 'gear', 12, 12, 2, { teeth: 8 }), P('G4', 'gear', 14, 12, 2, { teeth: 24 })]);
    },
    get wrong() { return [{ why: 'one 8T → 56T stage is only 1:7', design: build(this.setup, [P('G1', 'gear', 10, 12, 1, { teeth: 8 }), P('G2', 'gear', 14, 12, 1, { teeth: 56 })]) }]; },
  },
  {
    id: 'mech-07', title: 'Lift with a weak motor',
    brief: 'The tiny N20 motor gives only 0.04 N·m. Gear it down so it can lift the 2 kg weight 40 mm.',
    learn: 'Lifting 2 kg on an 8 mm drum takes 2 × 9.81 × 0.008 = 0.157 N·m — four times what the motor has. A 1:25 train multiplies its torque 25 times (×0.96 for friction), so it runs easily at about 84% of its no-load speed.',
    setup: setup([...motorSetup(8, 24, 'N20 1:100'), AX('A2', 14, 24), P('D1', 'drum', 14, 24, 0, { d: 16 }), P('W1', 'weight', 15, 8, 0, { kg: 2 })],
      [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]),
    needs: [need('axle', 1, { len: 3 }), need('gear', 2, { teeth: 8 }), need('gear', 2, { teeth: 40 })],
    goal: {
      text: 'W1 rises 40 mm within 10 s.',
      test(p) {
        switchOn(p, 'M1');
        let when = Infinity, sum = 0, n = 0;
        p.run(10, t => {
          if (p.state('W1').x >= 40 && t < when) when = t;
          if (t > 0.5 && t < when) { sum += Math.abs(p.drive('M1').torque) / 0.04; n++; }     // running load, after spin-up
        });
        const x = p.state('W1').x, stalled = p.drive('M1').stalled;
        return { pass: when <= 10, measured: { time: when, height: x, load: n ? sum / n : 1 },
          notes: [when <= 10 ? `W1 rose 40 mm in ${fmt(when, 1)} s.` : stalled ? `The motor stalls: the weight needs more torque than it can give. Use a bigger reduction.` : x < 0 ? 'The weight went down: the drum turns the wrong way. Add or remove a stage, or flip the motor.' : `W1 only rose ${fmt(x, 0)} mm in 10 s.`] };
      },
    },
    hints: ['Torque needed at the drum: 0.157 N·m. The motor stalls at 0.04 N·m.', 'Two 8T → 40T stages give 1:25. Put an axle halfway, at (11, 24).', 'Count the meshes: the drum must turn counter-clockwise to lift a weight hanging on its right.'],
    stars: [{ text: 'Lift 40 mm' }, { text: 'Within 6 s', test: m => m.time <= 6 }, { text: 'Motor below half its stall torque', test: m => m.load <= 0.5 }],
    get solution() {
      return build(this.setup, [AX('A3', 11, 24, 3), P('G1', 'gear', 8, 24, 1, { teeth: 8 }), P('G2', 'gear', 11, 24, 1, { teeth: 40 }),
        P('G3', 'gear', 11, 24, 2, { teeth: 8 }), P('G4', 'gear', 14, 24, 2, { teeth: 40 })]);
    },
    get wrong() {
      return [{ why: 'a 1:1 train stalls the motor', design: build(this.setup, [AX('A3', 11, 24, 3), P('G1', 'gear', 8, 24, 1, { teeth: 24 }),
        P('G2', 'gear', 11, 24, 1, { teeth: 24, free: true }), P('G3', 'gear', 14, 24, 1, { teeth: 24 })]) }];
    },
  },
  {
    id: 'mech-08', title: 'Cam lifter',
    brief: 'Lift a follower 15 mm and let it down again, once for every turn of the crank.',
    learn: 'A cam turns rotation into a repeating lift. The profile sets how it moves: an eccentric rises smoothly, a heart cam at a steady speed (gentlest on the follower), a snail slowly then drops at once.',
    setup: setup([AX('A1', 12, 12, 3), P('C1', 'handcrank', 12, 12, 2, { rpm: 60 })]),
    needs: [need('cam', 1, { lift: 15, profile: 'heart' }), need('follower', 1, { travel: 30 })],
    goal: {
      text: 'A follower rises 14–16 mm once per turn.',
      test(p) {
        switchOn(p, 'C1', { rpm: 60 });
        const fs = parts(p, 'follower');
        if (!fs.length) return { pass: false, measured: {}, notes: ['There is no follower.'] };
        p.run(1);
        const id = fs[0], c0 = p.state('C1').angle;
        let lo = Infinity, hi = -Infinity, vmax = 0, rises = 0, up = false;
        p.run(3, () => {
          const s = p.state(id); lo = Math.min(lo, s.x); hi = Math.max(hi, s.x); vmax = Math.max(vmax, Math.abs(s.v));
          if (!up && s.x > 7.5) { up = true; rises++; } else if (up && s.x < 2) up = false;
        });
        const turns = Math.abs(p.state('C1').angle - c0) / TAU, lift = hi - lo;
        const ok = lift >= 14 && lift <= 16 && Math.abs(rises - Math.round(turns)) <= 1 && turns > 1;
        return { pass: ok, measured: { lift, rises, turns, vmax },
          notes: [`The follower moves ${fmt(lift, 1)} mm, ${rises} times in ${fmt(turns, 1)} turns.${ok ? '' : lift < 14 ? ' It needs 14–16 mm.' : ''}`] };
      },
    },
    hints: ['Put the cam on A1 in layer 1.', 'The follower goes in layer 1 too, pointing straight up (rot 90), with its tip 16 mm — two holes — above the cam\'s centre.', 'Choose 15 mm of lift. A heart profile lifts at a steady speed.'],
    stars: [{ text: 'Lift 15 mm once per turn' }, { text: 'Use only 2 parts', test: m => m.parts <= 2 }, { text: 'Gentle: follower never faster than 40 mm/s', test: m => m.vmax <= 40 }],
    get solution() { return build(this.setup, [P('K1', 'cam', 12, 12, 1, { lift: 15, profile: 'heart' }), P('F1', 'follower', 12, 14, 1, { travel: 30 }, { rot: 90 })]); },
    get wrong() { return [{ why: 'a 10 mm cam lifts only 10 mm', design: build(this.setup, [P('K1', 'cam', 12, 12, 1, { lift: 10, profile: 'heart' }), P('F1', 'follower', 12, 14, 1, { travel: 30 }, { rot: 90 })]) }]; },
  },
  {
    id: 'mech-09', title: 'Piston',
    brief: 'Build a crank and slider that moves a piston back and forth with a 60 mm stroke.',
    learn: 'A crank-slider\'s stroke is twice the crank radius, whatever the rod length. A longer rod (at least twice the crank) keeps the side push on the piston small.',
    setup: setup(motorSetup(8, 16)),
    needs: [need('crankarm', 1, { r: 30 }), need('slider', 1, { travel: 80 }), { type: 'rod', n: 1, link: true, note: 'from the crank pin to the slider' }],
    goal: {
      text: 'The slider\'s stroke is 58–62 mm, at 30 strokes a minute or more.',
      test(p) {
        switchOn(p, 'M1');
        const ss = parts(p, 'slider');
        if (!ss.length) return { pass: false, measured: {}, notes: ['There is no slider.'] };
        p.run(0.5);
        const m0 = p.state('M1').angle;
        let lo = Infinity, hi = -Infinity;
        p.run(2, () => { const x = p.state(ss[0]).x; lo = Math.min(lo, x); hi = Math.max(hi, x); });
        const stroke = hi - lo, perMin = Math.abs(p.state('M1').angle - m0) / TAU * 30;
        const rod = p.sim.design.links.find(l => l.type === 'rod' && (l.a === ss[0] || l.b === ss[0]));
        const rodLen = rod ? p.sim.linkPose(rod.id)?.len ?? 0 : 0;
        const crank = p.sim.design.parts.find(x => x.type === 'crankarm');
        const ok = stroke >= 58 && stroke <= 62 && perMin >= 30;
        const stop = p.state(ss[0]).stop;
        return { pass: ok, measured: { stroke, perMin, rodRatio: rodLen / (crank?.props?.r || 1) },
          notes: [`Stroke ${fmt(stroke, 1)} mm at ${fmt(perMin, 0)} strokes a minute.${stop ? ` ${stop}.` : ''}`] };
      },
    },
    hints: ['Stroke = 2 × crank radius, so use a 30 mm crank arm on A1 (layer 1).', 'Put the slider in layer 1 on the crank\'s line, pointing back toward the crank (rot 180), so it moves into its guide.', 'Join the crank pin to the slider with a rod.'],
    stars: [{ text: '60 mm stroke' }, { text: 'Rod at least 2× the crank radius', test: m => m.rodRatio >= 2 }, { text: 'Use only 3 parts', test: m => m.parts <= 3 }],
    get solution() { return build(this.setup, [P('K1', 'crankarm', 8, 16, 1, { r: 30 }), P('S1', 'slider', 20, 16, 1, { travel: 80 }, { rot: 180 })], [{ id: 'R1', type: 'rod', a: 'K1', b: 'S1' }]); },
    get wrong() {
      return [
        { why: 'a 20 mm crank gives a 40 mm stroke', design: build(this.setup, [P('K1', 'crankarm', 8, 16, 1, { r: 20 }), P('S1', 'slider', 20, 16, 1, { travel: 80 }, { rot: 180 })], [{ id: 'R1', type: 'rod', a: 'K1', b: 'S1' }]) },
        { why: 'the slider points away from its travel', design: build(this.setup, [P('K1', 'crankarm', 8, 16, 1, { r: 30 }), P('S1', 'slider', 20, 16, 1, { travel: 80 })], [{ id: 'R1', type: 'rod', a: 'K1', b: 'S1' }]) },
      ];
    },
  },
  {
    id: 'mech-10', title: 'Hoist that holds',
    brief: 'Lift the 2 kg weight 25 mm, then switch the motor off: the weight must stay where it is.',
    learn: 'Ordinary gears work both ways, so a hanging load turns them backwards as soon as the motor stops. A 1-start worm has a lead angle of only 7°, less than its friction angle, so the load can\'t turn it: it is self-locking. You pay for that with efficiency (about 50%).',
    setup: setup([AX('A1', 10, 22, 4), P('M1', 'motor', 10, 22, 0, { model: 'TT 1:48' }), AX('A2', 16, 24, 3), P('D1', 'drum', 16, 24, 0, { d: 24 }), P('W1', 'weight', 17.5, 8, 0, { kg: 2 })],
      [{ id: 'L1', type: 'rope', a: 'D1', b: 'W1' }]),
    needs: [need('bevel', 2, { teeth: 16 }), need('axle', 1, { len: 7 }, 'along the wall (axis x)'), need('worm', 1, { starts: 1 }), need('gear', 1, { teeth: 24 }, 'the worm wheel')],
    goal: {
      text: 'W1 rises 25 mm within 8 s, then drops less than 1 mm in 3 s with the motor off.',
      test(p) {
        switchOn(p, 'M1');
        const when = p.until(8, () => p.state('W1').x >= 25);
        const top = p.state('W1').x;
        p.set('M1', 'on', false);
        let low = top;
        p.run(3, () => { low = Math.min(low, p.state('W1').x); });
        const drop = top - low;                                       // it may coast up a little first
        const ok = when <= 8 && drop < 1;
        return { pass: ok, measured: { time: when, drop },
          notes: [when > 8 ? (top < 0 ? 'The weight went down: flip the motor direction.' : `W1 only rose ${fmt(top, 0)} mm.`) : drop < 1 ? `Lifted in ${fmt(when, 1)} s and it holds (dropped ${fmt(drop, 2)} mm).` : `With the motor off the weight ran back down ${fmt(drop, 0)} mm: the load turns your gears backwards.`] };
      },
    },
    hints: ['Spur gears lift it but can\'t hold it. A worm can, but its axle must cross the gear\'s axle.', 'Turn the corner first: a bevel on A1 in layer 3 drives a bevel on an axle along the wall, at layer 2 from hole (11, 22).', 'Put a 1-start worm on that axle at hole 16, under A2, and a 24-tooth gear on A2 in layer 2: 4 + 12 = 16 mm between the axles.'],
    stars: [{ text: 'Lift and hold' }, { text: 'Lift within 5 s', test: m => m.time <= 5 }, { text: 'Use at most 4 parts', test: m => m.parts <= 4 }],
    get solution() {
      return build(this.setup, [AX('A3', 11, 22, 7, 2, 'x'), P('B1', 'bevel', 10, 22, 3, { teeth: 16 }), P('B2', 'bevel', 11, 22, 2, { teeth: 16 }),
        P('WM1', 'worm', 16, 22, 2, { starts: 1 }), P('G1', 'gear', 16, 24, 2, { teeth: 24 })]);
    },
    get wrong() {
      return [{ why: 'a spur train lifts but runs back down', design: build(this.setup, [AX('A3', 12, 22, 3), P('G1', 'gear', 10, 22, 1, { teeth: 8 }),
        P('G2', 'gear', 12, 22, 1, { teeth: 24 }), P('G3', 'gear', 12, 22, 2, { teeth: 16 }), P('G4', 'gear', 16, 24, 2, { teeth: 56 })]) }];
    },
  },
  {
    id: 'mech-11', title: 'Lead screw lift',
    brief: 'Lift a carriage with a 0.5 kg load 80 mm up within 10 s, using a lead screw on the upright axle A1.',
    learn: 'A lead screw moves its nut one lead per turn: an 8 mm lead at 175 rpm is 23 mm/s. A 2 mm lead is four times slower but self-locking. An 8 mm lead can be pushed back by its load; here the motor\'s gearbox friction is enough to hold 0.5 kg.',
    // A1 starts two holes up so the TT gearbox under it clears the floor ledge
    setup: setup([AX('A1', 20, 4, 26, 2, 'y'), P('M1', 'motor', 20, 4, 2, { model: 'TT 1:48', dir: -1 })]),
    needs: [need('leadscrew', 1, { lead: 8, len: 160 }), need('nut', 1, { load: 0.5 })],
    goal: {
      text: 'A carriage carrying at least 0.5 kg rises 80 mm within 10 s.',
      test(p) {
        const nuts = p.sim.design.parts.filter(x => x.type === 'nut' && (x.props.load ?? 0) >= 0.5).map(x => x.id);
        if (!nuts.length) return { pass: false, measured: {}, notes: ['There is no nut carriage with a 0.5 kg load.'] };
        switchOn(p, 'M1');
        const when = p.until(10, () => p.state(nuts[0]).x >= 80);
        const top = p.state(nuts[0]).x;
        p.set('M1', 'on', false);
        let low = top;
        p.run(2, () => { low = Math.min(low, p.state(nuts[0]).x); });
        const drop = top - low;
        return { pass: when <= 10, measured: { time: when, drop },
          notes: [when <= 10 ? `The carriage rose 80 mm in ${fmt(when, 1)} s.` : top < 0 ? 'The carriage went down. Flip the motor direction.' : `The carriage only rose ${fmt(top, 0)} mm in 10 s.`,
            ...(when <= 10 ? [drop < 0.5 ? 'With the motor off it holds its height.' : `With the motor off it slides back down ${fmt(drop, 0)} mm.`] : [])] };
      },
    },
    hints: ['Put the lead screw on A1, starting at hole (20, 6), and the nut on it at (20, 8).', 'Each turn lifts the nut by the lead. 80 mm in 10 s needs 8 mm × at least 60 rpm.', 'The 2 mm lead holds any load by itself, but it is four times slower.'],
    stars: [{ text: '80 mm in 10 s' }, { text: 'Within 5 s', test: m => m.time <= 5 }, { text: 'Use only 2 parts', test: m => m.parts <= 2 }],
    get solution() {
      return build(this.setup, [P('S1', 'leadscrew', 20, 6, 2, { lead: 8, len: 160 }), P('N1', 'nut', 20, 8, 2, { load: 0.5 })]);
    },
    get wrong() { return [{ why: 'a 2 mm lead is too slow', design: build(this.setup, [P('S1', 'leadscrew', 20, 6, 2, { lead: 2, len: 160 }), P('N1', 'nut', 20, 8, 2, { load: 0.5 })]) }]; },
  },
  {
    id: 'mech-12', title: 'Step by step',
    brief: 'Make OUT move a quarter turn for every turn of the crank — and stand still in between.',
    learn: 'A Geneva drive turns steady rotation into steps: the pin enters a slot, turns the wheel 360° ÷ slots, and the locking disc holds it still for the rest of the turn. Film projectors and indexing tables use it.',
    setup: setup([AX('A1', 12, 12, 3), P('C1', 'handcrank', 12, 12, 2, { rpm: 60 }), AX('A2', 14, 14, 2), P('OUT', 'dial', 14, 14, 0)]),
    needs: [need('geneva_drive', 1, { slots: 4 }), need('geneva_wheel', 1, { slots: 4 })],
    goal: {
      text: 'In 4 crank turns OUT turns 360° (±5°) in steps, standing still at least half of the time.',
      test(p) {
        switchOn(p, 'C1', { rpm: 60 });
        p.run(0.6);
        const c0 = p.state('C1').angle, o0 = p.state('OUT').angle;
        let still = 0, n = 0, prev = o0;
        p.run(4, () => { const a = p.state('OUT').angle; if (Math.abs(a - prev) < 1e-5) still++; n++; prev = a; });
        const turns = Math.abs(p.state('C1').angle - c0) / TAU;
        const out = deg(Math.abs(p.state('OUT').angle - o0)) * 4 / Math.max(turns, 1e-6), dwell = still / n;
        const ok = Math.abs(out - 360) <= 5 && dwell >= 0.5;
        return { pass: ok, measured: { perTurn: out / 4, dwell },
          notes: [`OUT turns ${fmt(out / 4, 1)}° per crank turn and stands still ${fmt(dwell * 100, 0)}% of the time.`] };
      },
    },
    hints: ['A 4-slot wheel sits 22.6 mm from its driver: two holes across and two up.', 'Put the driver on A1 and the wheel on A2, both in layer 1.', 'Driver and wheel must both be set to 4 slots.'],
    stars: [{ text: 'Quarter-turn steps' }, { text: 'Use only 2 parts', test: m => m.parts <= 2 }, { text: 'Steps exact to 1°', test: m => Math.abs(m.perTurn - 90) <= 1 }],
    get solution() { return build(this.setup, [P('GD1', 'geneva_drive', 12, 12, 1, { slots: 4 }), P('GW1', 'geneva_wheel', 14, 14, 1, { slots: 4 })]); },
    get wrong() { return [{ why: 'slot counts don\'t match', design: build(this.setup, [P('GD1', 'geneva_drive', 12, 12, 1, { slots: 6 }), P('GW1', 'geneva_wheel', 14, 14, 1, { slots: 4 })]) }]; },
  },
  {
    id: 'mech-13', title: 'Open the door',
    brief: 'Turning the crank round and round should swing the door 90° open and closed again.',
    learn: 'A four-bar linkage turns a full rotation into a swing. The crank turns all the way only if it is the shortest link and shortest + longest ≤ the other two (Grashof\'s rule). With hinges 32 mm apart, a 20 mm crank, a 45 mm rod and the door pin at 40 mm, the door swings 90°.',
    setup: setup([AX('A1', 8, 12, 3), P('C1', 'handcrank', 8, 12, 2, { rpm: 60 }), AX('A2', 12, 12, 1, 1), P('DR1', 'door', 12, 12, 1, { width: 120, pin: 40 }, { rot: 90 })]),
    needs: [need('crankarm', 1, { r: 20 }), { type: 'rod', n: 1, link: true, props: { len: 45 }, note: '45 mm, from the crank pin to the door pin' }],
    goal: {
      text: 'The door swings 85–95° back and forth while the crank turns.',
      test(p) {
        switchOn(p, 'C1', { rpm: 60 });
        p.run(0.5);
        let lo = Infinity, hi = -Infinity;
        p.run(3, () => { const a = p.state('DR1').angle; lo = Math.min(lo, a); hi = Math.max(hi, a); });
        const swing = deg(hi - lo), stop = p.state('C1').stalled ? p.state('DR1').stop : null;
        const ok = swing >= 85 && swing <= 95 && !stop;
        return { pass: ok, measured: { swing },
          notes: [stop ? `${stop}. The crank can't go all the way round.` : `The door swings ${fmt(swing, 1)}°.${ok ? '' : ' It needs 85–95°.'}`] };
      },
    },
    hints: ['Put a crank arm on A1 in layer 1 and join its pin to the door\'s pin with a rod.', 'A bigger crank swings the door further. Check Grashof: the crank must be the shortest link.', 'Crank 20 mm, rod 45 mm.'],
    stars: [{ text: 'Swing 90°' }, { text: 'Use only 2 parts', test: m => m.parts <= 2 }, { text: 'Within 2° of 90°', test: m => Math.abs(m.swing - 90) <= 2 }],
    get solution() { return build(this.setup, [P('K1', 'crankarm', 8, 12, 1, { r: 20 })], [{ id: 'R1', type: 'rod', a: 'K1', b: 'DR1', props: { len: 45 } }]); },
    get wrong() {
      return [
        { why: 'a 10 mm crank swings it too little', design: build(this.setup, [P('K1', 'crankarm', 8, 12, 1, { r: 10 })], [{ id: 'R1', type: 'rod', a: 'K1', b: 'DR1', props: { len: 45 } }]) },
        { why: 'a 30 mm crank breaks Grashof\'s rule: it locks', design: build(this.setup, [P('K1', 'crankarm', 8, 12, 0, { r: 30 })], [{ id: 'R1', type: 'rod', a: 'K1', b: 'DR1', props: { len: 45 } }]) },
      ];
    },
  },
  {
    id: 'mech-14', title: 'Clock train',
    brief: 'The stepper turns once a second, like a seconds hand. Build a train so a pointer turns once a minute: 60:1.',
    learn: '60 = 5 × 3 × 2 × 2, so four spur stages (8T → 40T, 8T → 24T, 8T → 16T, 8T → 16T) make a clock\'s minute train. A worm (1:24) with one 1:2.5 spur stage is shorter, but wastes half the power in friction.',
    setup: setup([AX('A1', 10, 16, 2), P('M1', 'motor', 10, 16, 0, { model: 'NEMA 17', rpm: 60 })]),
    needs: [need('gear', 4, { teeth: 8 }), need('gear', 1, { teeth: 40 }), need('gear', 1, { teeth: 24 }), need('gear', 2, { teeth: 16 }), need('axle', 4), need('dial', 1, null, 'the minute hand')],
    goal: {
      text: 'A pointer turns at 1 rpm (±1%) while the stepper turns at 60 rpm.',
      test(p) {
        switchOn(p, 'M1', { rpm: 60 });
        const dials = parts(p, 'dial');
        if (!dials.length) return { pass: false, measured: {}, notes: ['Add an output pointer for the minute hand.'] };
        p.run(1);
        const a0 = dials.map(id => p.state(id).angle);
        p.run(4);
        const rpms = dials.map((id, k) => Math.abs(rpmOf((p.state(id).angle - a0[k]) / 4)));
        const k = rpms.findIndex(r => Math.abs(r - 1) <= 0.01), rpm = k >= 0 ? rpms[k] : rpms[0];
        return { pass: k >= 0, measured: { rpm, efficiency: k >= 0 ? etaTo(p, dials[k]) : 0 },
          notes: [k >= 0 ? `The minute hand turns at ${fmt(rpm, 3)} rpm.` : `The pointer turns at ${fmt(rpm, 3)} rpm, not 1 rpm.`] };
      },
    },
    hints: ['No single gear pair gives 60:1. Multiply stages: 60 = 5 × 3 × 2 × 2.', 'An 8T gear meshes with a 16T one 12 mm away: use the half-hole slots (e.g. hole 16.5).', 'Start each new axle one layer further out, so its gears clear the big gears behind.'],
    stars: [{ text: 'Exactly 60:1' }, { text: 'Train efficiency 90% or better', test: m => m.efficiency >= 0.9 }, { text: 'Use at most 9 parts', test: m => m.parts <= 9 }],
    get solution() {
      return build(this.setup, [
        AX('A3', 13, 16, 2), AX('A4', 15, 16, 2, 1), AX('A5', 16.5, 16, 2, 2), AX('A6', 18, 16, 2, 3),
        P('G1', 'gear', 10, 16, 0, { teeth: 8 }), P('G2', 'gear', 13, 16, 0, { teeth: 40 }),
        P('G3', 'gear', 13, 16, 1, { teeth: 8 }), P('G4', 'gear', 15, 16, 1, { teeth: 24 }),
        P('G5', 'gear', 15, 16, 2, { teeth: 8 }), P('G6', 'gear', 16.5, 16, 2, { teeth: 16 }),
        P('G7', 'gear', 16.5, 16, 3, { teeth: 8 }), P('G8', 'gear', 18, 16, 3, { teeth: 16 }),
        P('OUT', 'dial', 18, 16, 4),
      ]);
    },
    get wrong() {
      return [{ why: 'three stages make only 1:30', design: build(this.setup, [
        AX('A3', 13, 16, 2), AX('A4', 15, 16, 2, 1), AX('A5', 16.5, 16, 2, 2),
        P('G1', 'gear', 10, 16, 0, { teeth: 8 }), P('G2', 'gear', 13, 16, 0, { teeth: 40 }),
        P('G3', 'gear', 13, 16, 1, { teeth: 8 }), P('G4', 'gear', 15, 16, 1, { teeth: 24 }),
        P('G5', 'gear', 15, 16, 2, { teeth: 8 }), P('G6', 'gear', 16.5, 16, 2, { teeth: 16 }),
        P('OUT', 'dial', 16.5, 16, 3),
      ]) }];
    },
  },
];

export const missionById = id => MISSIONS.find(m => m.id === id);
