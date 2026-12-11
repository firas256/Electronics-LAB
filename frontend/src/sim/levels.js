// Electronics Lab — level definitions. Each test drives the real simulation.
import { Sim } from './sim.js';
import { PARTS } from './parts.js';
const mA = 1e-3;
const B9 = (y = 'top') => (y === 'top'
  ? { type: 'bat9V', pins: [{ x: 0, y: 0 }, { x: 1, y: 1 }], body: { x: 10.5, y: -8.4 }, locked: true, label: 'B1' }
  : { type: 'bat9V', pins: [{ x: 0, y: 16 }, { x: 1, y: 17 }], body: { x: 10.5, y: 26.2 }, locked: true, label: 'B2' });
const BAA = (n, label = 'B1') => ({ type: `bat${n}xAA`, pins: [{ x: 0, y: 0 }, { x: 1, y: 1 }], body: { x: n * 3 - 1, y: -9.3 }, locked: true, label });
const TP = (x, y, tag) => ({ type: 'testpoint', at: { x, y }, rot: 0, locked: true, label: tag, tag });
const W = (n, color) => ({ type: 'wire', n, props: { color } });
const R = (R, n = 1) => ({ type: 'resistor', props: { R }, n });
const LED = (color, label, tag) => ({ type: 'led', props: { color }, n: 1, label, tag });
const BTN = (label, cap = '#d33a2c') => ({ type: 'button', props: { cap }, n: 1, label, tag: label });

const cur = (sim, label) => { const c = sim.comps.find(c => c.label === label); return c && !c.burned && c._d?.length ? (c._ai ?? c._d[0].i) : 0; };
const fried = sim => sim.comps.some(c => c.burned);
const tpV = (sim, label) => { const c = sim.comps.find(c => c.label === label); return c && c._n ? sim.E.x[c._n[0]] - sim.refV() : NaN; };
const rpm = c => (c ? Math.abs(c.state.w || 0) * 60 / (2 * Math.PI) : 0);

// count blinking of an LED-like current sampled at fixed intervals
function blinkStats(samples, dtS) {
  let on = null, rises = [], onN = 0;
  samples.forEach((I, k) => {
    if (I > 3 * mA) { if (on === false) rises.push(k * dtS); on = true; onN++; }
    else if (I < 0.5 * mA) on = false;
  });
  const f = rises.length > 1 ? (rises.length - 1) / (rises[rises.length - 1] - rises[0]) : 0;
  return { f, rises: rises.length, duty: onN / samples.length };
}

export const LEVELS = [
  {
    id: 'hello', title: 'First light', chapter: 'Basics',
    brief: 'The battery is already plugged into the top power rails. Light the red LED without frying it.',
    pre: [B9()],
    inv: [R(1000), LED('red', 'D1'), W(4, 'red')],
    goals: ['LED D1 glows at 2–25 mA', 'Nothing burns out'],
    live: s => [cur(s, 'D1') > 2 * mA && cur(s, 'D1') < 25 * mA, !fried(s)],
    async test(T) {
      await T.run(0.5);
      const I = T.I('D1');
      T.ok(I > 2 * mA && I < 25 * mA, `D1 current ${(I * 1000).toFixed(1)} mA`, I <= 2 * mA ? `D1 is dark (${(I * 1000).toFixed(2)} mA). Is the loop closed and the LED the right way round?` : `D1 current ${(I * 1000).toFixed(1)} mA is too high`);
    },
    hints: [
      'Every column of five holes (a–e, and f–j) is one connected strip. The long rows at the top are the battery rails: + and −.',
      'An LED only conducts one way. Its anode (+) is the first lead you place; select it and press F to flip it.',
      'Make one loop: + rail → resistor → LED anode … LED cathode → wire → − rail.',
    ],
    learn: 'Ohm’s law sets the current: I = (9 V − 2 V LED drop) ÷ 1 kΩ ≈ 7 mA. Without the resistor only the battery’s internal resistance limits it — hundreds of milliamps.',
  },
  {
    id: 'choose', title: 'Pick the resistor', chapter: 'Basics',
    brief: 'Make D1 bright but safe: 10–20 mA. Four resistors, one right answer. Wrong ones will be too dim — or will smoke.',
    pre: [B9()],
    inv: [R(47), R(470), R(4700), R(47000), LED('red', 'D1'), W(4, 'blue')],
    goals: ['D1 current between 10 and 20 mA', 'Nothing burns out'],
    live: s => [cur(s, 'D1') > 10 * mA && cur(s, 'D1') < 20 * mA, !fried(s)],
    async test(T) {
      await T.run(1);
      const I = T.I('D1');
      T.ok(I > 10 * mA && I < 20 * mA, `D1 at ${(I * 1000).toFixed(1)} mA`, `D1 at ${(I * 1000).toFixed(1)} mA — aim for 10–20 mA`);
    },
    hints: ['Work it out: R = (9 V − 2 V) ÷ I. For 15 mA that is about 470 Ω.', 'Use the multimeter in mA mode in series with the LED to check.'],
    learn: 'A red LED drops about 2 V. Rearranged Ohm’s law, R = V ÷ I, picks the resistor. A ¼ W resistor carrying 120 mA would dissipate 0.7 W — far beyond its rating.',
  },
  {
    id: 'push', title: 'Push to light', chapter: 'Switches',
    brief: 'The LED must light only while the button is held. Careful — the push button has four legs.',
    pre: [B9()],
    inv: [BTN('BTN'), R(470), LED('green', 'D1'), W(6, 'yellow')],
    goals: ['D1 off when released', 'D1 on (> 3 mA) when pressed'],
    live: s => { const b = s.comps.find(c => c.label === 'BTN'); const I = cur(s, 'D1'); return [b && !b.state.pressed ? I < 0.3 * mA : null, b && b.state.pressed ? I > 3 * mA : null]; },
    async test(T) {
      T.press('BTN', false); await T.run(0.3);
      T.ok(T.I('D1') < 0.3 * mA, 'Released: LED off', 'Released: LED is still on — the button is bypassed');
      T.press('BTN', true); await T.run(0.3);
      T.ok(T.I('D1') > 3 * mA, 'Pressed: LED on', 'Pressed: LED stays dark');
      T.press('BTN', false); await T.run(0.3);
      T.ok(T.I('D1') < 0.3 * mA, 'Released again: LED off');
    },
    hints: ['Hover the button to see its pins: legs 1 and 1′ are always joined, as are 2 and 2′. Pressing joins side 1 to side 2.', 'Put the button across the centre channel, then wire into a column on each side.'],
    learn: 'A tactile switch is two strips of metal that touch only while pressed. Its rating is small — 50 mA — so it switches signals, not motors.',
  },
  {
    id: 'and', title: 'Two-key lock', chapter: 'Switches',
    brief: 'A vault light: D1 may glow only when buttons A and B are both held.',
    pre: [B9()],
    inv: [BTN('A', '#d33a2c'), BTN('B', '#2f6fd1'), R(470), LED('yellow', 'D1'), W(8, 'green')],
    goals: ['Only A+B together light D1'],
    live: s => [null],
    async test(T) {
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        T.press('A', a).press('B', b); await T.run(0.2);
        const on = T.I('D1') > 3 * mA, want = !!(a && b);
        T.ok(on === want, `A=${a} B=${b} → ${on ? 'on' : 'off'}`, `A=${a} B=${b} → LED ${on ? 'on' : 'off'}, should be ${want ? 'on' : 'off'}`);
      }
    },
    hints: ['Current has to pass through A and then through B: that is a series connection.'],
    learn: 'Switches in series behave like logical AND — every one must close for current to flow.',
  },
  {
    id: 'or', title: 'Either door', chapter: 'Switches',
    brief: 'A porch light that turns on from either door: A or B (or both).',
    pre: [B9()],
    inv: [BTN('A', '#d33a2c'), BTN('B', '#2f6fd1'), R(470), LED('white', 'D1'), W(8, 'orange')],
    goals: ['A or B lights D1'],
    live: s => [null],
    async test(T) {
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        T.press('A', a).press('B', b); await T.run(0.2);
        const on = T.I('D1') > 3 * mA, want = !!(a || b);
        T.ok(on === want, `A=${a} B=${b} → ${on ? 'on' : 'off'}`, `A=${a} B=${b} → LED ${on ? 'on' : 'off'}, should be ${want ? 'on' : 'off'}`);
      }
    },
    hints: ['Give the current two alternative paths: the buttons go side by side, in parallel.'],
    learn: 'Parallel switches act like logical OR. White LEDs drop about 3.2 V, so the 470 Ω gives roughly 12 mA.',
  },
  {
    id: 'string', title: 'Holiday string', chapter: 'Basics',
    brief: 'Three different LEDs, one resistor. All three must glow equally (within 10%) and at least 5 mA.',
    pre: [B9()],
    inv: [LED('red', 'D1'), LED('yellow', 'D2'), LED('green', 'D3'), R(150), R(1000), W(6, 'white')],
    goals: ['Each LED ≥ 5 mA', 'All three within 10% of each other'],
    live: s => { const I = ['D1', 'D2', 'D3'].map(l => cur(s, l)); const mx = Math.max(...I), mn = Math.min(...I); return [mn >= 5 * mA, mn > 1e-4 && (mx - mn) / mx < 0.1]; },
    async test(T) {
      await T.run(0.6);
      const I = ['D1', 'D2', 'D3'].map(l => T.I(l)), mx = Math.max(...I), mn = Math.min(...I);
      T.note(`Currents: ${I.map(i => (i * 1000).toFixed(1) + ' mA').join(', ')}`);
      T.ok(mn >= 5 * mA, 'All at least 5 mA', 'One LED is under 5 mA');
      T.ok(mn > 1e-4 && (mx - mn) / mx < 0.1, 'Equal brightness', 'Brightness differs by more than 10% — the red LED is hogging the current');
    },
    hints: ['In parallel, the LED with the lowest forward voltage (red) steals most of the current.', 'In series, the same current flows through every part. 9 V is enough for three LEDs (about 6 V) plus the resistor.'],
    learn: 'Series parts share current; parallel parts share voltage. LEDs of different colours have different forward voltages, so they cannot share one resistor in parallel fairly.',
  },
  {
    id: 'divider', title: 'Divide and conquer', chapter: 'Measuring',
    brief: 'A sensor needs exactly 3.0 V (±0.15 V) on test point TP1. Build a voltage divider. Use the multimeter!',
    pre: [B9(), TP(20, 3, 'TP1')],
    inv: [R(1000, 3), R(4700), R(10000), W(6, 'purple')],
    goals: ['TP1 reads 2.85–3.15 V'],
    live: s => { const v = tpV(s, 'TP1'); return [v > 2.85 && v < 3.15]; },
    async test(T) {
      await T.run(0.3);
      const v = T.V('TP1');
      T.ok(v > 2.85 && v < 3.15, `TP1 = ${v.toFixed(3)} V`, `TP1 = ${Number.isFinite(v) ? v.toFixed(3) : '—'} V, need 3.00 ± 0.15 V`);
    },
    hints: ['Two resistors in series from + to −: the joint sits at 9 V × R_bottom ÷ (R_top + R_bottom).', '3 V is one third of 9 V, so R_top must be twice R_bottom. Two 1 kΩ in series make 2 kΩ.'],
    learn: 'A voltage divider scales a voltage by a resistor ratio. It only stays accurate if whatever you connect draws much less current than the divider itself.',
  },
  {
    id: 'seven', title: 'Show a four', chapter: 'Displays',
    brief: 'Make the 7-segment display show “4”: segments B, C, F and G lit, everything else dark.',
    pre: [B9()],
    inv: [{ type: 'sevenseg', n: 1, label: 'DS1' }, R(470, 4), W(10, 'red')],
    goals: ['B, C, F, G lit (> 2 mA)', 'A, D, E, DP dark'],
    live: s => { const d = s.comps.find(c => c.label === 'DS1'); if (!d || !d._d?.length) return [false, false]; const I = k => d._d[d._segs.indexOf(k) + 1].i; return [['B', 'C', 'F', 'G'].every(k => I(k) > 2 * mA), ['A', 'D', 'E', 'DP'].every(k => I(k) < 0.1 * mA)]; },
    async test(T) {
      await T.run(0.4);
      const d = T.c('DS1');
      if (!d || d.burned) return T.fail('The display is missing or burned');
      const I = k => d._d[d._segs.indexOf(k) + 1].i;
      for (const k of ['B', 'C', 'F', 'G']) T.ok(I(k) > 2 * mA, `Segment ${k} on`, `Segment ${k} should be lit`);
      for (const k of ['A', 'D', 'E', 'DP']) T.ok(I(k) < 0.1 * mA, `Segment ${k} off`, `Segment ${k} should be dark`);
    },
    hints: ['Hover the display to read its pins. Top row: G F CC A B. Bottom row: E D CC C DP.', 'CC (common cathode) goes to −. Each wanted segment pin gets its own 470 Ω to +.'],
    learn: 'A 7-segment display is eight LEDs sharing one cathode. Each segment needs its own current-limiting resistor for even brightness.',
  },
  {
    id: 'bridge', title: 'Bridge detective', chapter: 'Measuring',
    brief: 'RX has its colour bands taped over. Balance the Wheatstone bridge: make TP1 and TP2 match within 0.1 V by adding the matching resistor between TP2’s column and the bottom half.',
    pre: [B9(),
      { type: 'wire', pins: [{ x: 2, y: 1 }, { x: 2, y: 17 }], props: { color: 'black' }, locked: true },
      { type: 'resistor', props: { R: 10000 }, pins: [{ x: 4, y: 0 }, { x: 4, y: 3 }], locked: true, label: 'R1' },
      { type: 'mystery', props: { R: 4700 }, pins: [{ x: 4, y: 4 }, { x: 4, y: 10 }], locked: true, label: 'RX', tag: 'RX', random: [2200, 3300, 4700, 6800] },
      { type: 'wire', pins: [{ x: 4, y: 14 }, { x: 4, y: 17 }], props: { color: 'black' }, locked: true },
      TP(4, 7, 'TP1'),
      { type: 'resistor', props: { R: 10000 }, pins: [{ x: 12, y: 0 }, { x: 12, y: 3 }], locked: true, label: 'R2' },
      { type: 'wire', pins: [{ x: 12, y: 14 }, { x: 12, y: 17 }], props: { color: 'black' }, locked: true },
      TP(12, 7, 'TP2')],
    inv: [R(1000), R(2200), R(3300), R(4700), R(6800), W(2, 'blue')],
    goals: ['|TP1 − TP2| < 0.1 V'],
    live: s => [Math.abs(tpV(s, 'TP1') - tpV(s, 'TP2')) < 0.1],
    async test(T) {
      await T.run(0.3);
      const d = Math.abs(T.V('TP1') - T.V('TP2'));
      T.ok(d < 0.1, `Bridge balanced: ${(d * 1000).toFixed(0)} mV`, `Bridge off by ${Number.isFinite(d) ? d.toFixed(2) : '—'} V`);
    },
    hints: ['Measure TP1 with the multimeter (V mode, black probe on the − rail). V = 9 × RX ÷ (10k + RX).', 'Solve for RX = 10k × V ÷ (9 − V), then pick the closest resistor.'],
    learn: 'A balanced bridge has zero volts across its middle no matter how the supply drifts — the classic way to measure an unknown resistance precisely.',
  },
  {
    id: 'night', title: 'Night light', chapter: 'Transistors',
    brief: 'The LED must switch on by itself when the room goes dark, and off in daylight. Use the light slider to test.',
    env: { lux: 800 }, showLight: true,
    pre: [B9()],
    inv: [{ type: 'ldr', n: 1, label: 'LDR1' }, { type: 'npn', props: { model: '2N3904' }, n: 1, label: 'Q1' }, R(10000), R(1000), R(470), LED('blue', 'D1'), W(8, 'green')],
    goals: ['Bright room (800 lux): D1 off', 'Dark room (1 lux): D1 on > 5 mA'],
    live: s => [s.env.lux >= 600 ? cur(s, 'D1') < 1 * mA : null, s.env.lux <= 5 ? cur(s, 'D1') > 5 * mA : null],
    async test(T) {
      T.light(800); await T.run(0.6);
      T.ok(T.I('D1') < 1 * mA, 'Daylight: off', `Daylight: LED on at ${(T.I('D1') * 1000).toFixed(1)} mA`);
      T.light(1); await T.run(0.8);
      T.ok(T.I('D1') > 5 * mA, `Dark: on at ${(T.I('D1') * 1000).toFixed(1)} mA`, `Dark: LED only ${(T.I('D1') * 1000).toFixed(2)} mA`);
      T.light(800); await T.run(0.6);
      T.ok(T.I('D1') < 1 * mA, 'Daylight again: off');
    },
    hints: ['A photoresistor’s resistance rises in the dark. Put it in a divider with the 10 kΩ so the midpoint rises when it gets dark.', 'Feed that midpoint through 1 kΩ into the transistor’s base. The LED and 470 Ω go from + to the collector; the emitter goes to −.'],
    learn: 'A bipolar transistor amplifies current: a fraction of a milliamp into the base lets ~200× more flow from collector to emitter.',
  },
  {
    id: 'motor', title: 'Muscle switch', chapter: 'Transistors',
    brief: 'The button is rated for only 50 mA but the motor wants over an amp to start. Make the button control the motor through a transistor.',
    pre: [BAA(4)],
    inv: [{ type: 'motor', n: 1, label: 'M1' }, BTN('BTN'), { type: 'npn', props: { model: '2N2222' }, n: 1, label: 'Q1' }, R(1000), R(10000), { type: 'diode', props: { model: '1N4007' }, n: 1 }, W(8, 'red')],
    goals: ['Motor stopped when released', 'Motor spins > 5000 rpm when pressed', 'Button current stays under 50 mA'],
    live: s => { const m = s.comps.find(c => c.type === 'motor'), b = s.comps.find(c => c.label === 'BTN'); return [b && !b.state.pressed ? rpm(m) < 300 : null, b && b.state.pressed ? rpm(m) > 5000 : null, b ? (b.state.imax || 0) < 0.05 : null]; },
    async test(T) {
      const m = T.c('motor'), b = T.c('BTN');
      T.press('BTN', false); await T.run(1);
      T.ok(rpm(m) < 300, 'Released: motor still', 'Released: the motor is running');
      if (b) b.state.imax = 0;
      T.press('BTN', true); await T.run(1.5);
      T.ok(rpm(m) > 5000, `Pressed: ${rpm(m).toFixed(0)} rpm`, `Pressed: only ${rpm(m).toFixed(0)} rpm`);
      T.ok(b && b.state.imax < 0.05, `Button carried ${((b?.state.imax || 0) * 1000).toFixed(1)} mA`, `The button carried ${((b?.state.imax || 0) * 1000).toFixed(0)} mA — over its 50 mA rating`);
      T.press('BTN', false); await T.run(2.5);
      T.ok(rpm(m) < 300, 'Released: motor coasts to a stop');
    },
    hints: ['The motor goes between + and the collector of Q1; Q1’s emitter goes to −.', 'The button and 1 kΩ feed only the small base current: + → button → 1 kΩ → base.'],
    learn: 'Starting current is set by the winding resistance (3 Ω → 2 A at 6 V). As the motor speeds up its back-EMF opposes the supply and the current falls to ~0.15 A.',
  },
  {
    id: 'gate', title: 'The floating gate', chapter: 'Transistors',
    brief: 'Switch the bulb with a MOSFET. It must turn off within half a second of letting go — a MOSFET gate remembers its charge.',
    pre: [B9()],
    inv: [{ type: 'nmos', props: { model: 'IRLZ44N' }, n: 1, label: 'Q1' }, BTN('BTN'), { type: 'lamp', n: 1, label: 'LP1' }, R(10000), R(100), W(8, 'yellow')],
    goals: ['Bulb lights while pressed', 'Bulb goes dark within 0.5 s of release'],
    live: s => { const l = s.comps.find(c => c.label === 'LP1'), b = s.comps.find(c => c.label === 'BTN'); const T = l && !l.burned ? l.state.Tf : 300; return [b && b.state.pressed ? T > 1500 : null, b && !b.state.pressed ? T < 1200 : null]; },
    async test(T) {
      const l = T.c('LP1');
      T.press('BTN', true); await T.run(0.4);
      T.ok(l && !l.burned && l.state.Tf > 1500, 'Pressed: bulb lit', 'Pressed: bulb dark');
      T.press('BTN', false); await T.run(0.5);
      T.ok(l && l.state.Tf < 1200, 'Released: bulb off', 'Released: bulb still glowing — the gate is floating and still charged. Give it a pull-down resistor');
    },
    hints: ['Bulb between + and the drain; source to −. The button connects the gate to +.', 'When the button opens, nothing removes the gate charge. A 10 kΩ from gate to − (a pull-down) drains it.'],
    learn: 'A MOSFET gate is a tiny capacitor (1.7 nF here) insulated by glass-thin oxide. Once charged it stays on until something discharges it.',
  },
  {
    id: 'afterglow', title: 'Afterglow', chapter: 'Capacitors',
    brief: 'A hallway light: after the button is released D1 must stay on for a moment, then fade out. Still on 1 s after release, dark 10 s after.',
    pre: [B9()],
    inv: [BTN('BTN'), { type: 'elcap', props: { C: 10e-6 }, n: 1 }, { type: 'elcap', props: { C: 100e-6 }, n: 1 }, { type: 'elcap', props: { C: 470e-6 }, n: 1 }, { type: 'npn', props: { model: '2N3904' }, n: 1, label: 'Q1' }, R(1000), R(10000), R(47000), R(470), LED('yellow', 'D1'), W(10, 'blue')],
    goals: ['On while pressed', 'Still on (> 3 mA) 1 s after release', 'Dark (< 0.5 mA) 10 s after release'],
    live: s => [null, null, null],
    async test(T) {
      T.press('BTN', true); await T.run(0.6);
      T.ok(T.I('D1') > 3 * mA, 'Pressed: on', 'Pressed: LED dark');
      T.press('BTN', false); await T.run(1.0);
      T.ok(T.I('D1') > 3 * mA, `1 s later: ${(T.I('D1') * 1000).toFixed(1)} mA`, `1 s after release the LED is only ${(T.I('D1') * 1000).toFixed(2)} mA — the timing is too short`);
      await T.run(9);
      T.ok(T.I('D1') < 0.5 * mA, '10 s later: dark', `10 s after release the LED still draws ${(T.I('D1') * 1000).toFixed(1)} mA — too long`);
    },
    hints: ['The button charges the capacitor straight from +. Mind the stripe: it marks the capacitor’s − lead.', 'The capacitor then feeds the transistor base through a resistor. Time constant τ = R × C. Around half a second works well: the transistor keeps the LED lit for several τ.'],
    learn: 'A capacitor stores charge: V falls as e^(−t/RC). With 10 kΩ and 100 µF, τ = 1 s. The transistor keeps the LED bright until the base current gets too small.',
  },
  {
    id: 'blinky', title: 'Blinky', chapter: 'Timers',
    brief: 'Build a 555 astable oscillator that flashes D1 between 0.8 and 2.5 times per second.',
    pre: [B9()],
    inv: [{ type: 'ne555', n: 1, label: 'U1' }, R(1000), R(10000), R(47000), R(100000), { type: 'elcap', props: { C: 10e-6 }, n: 1 }, { type: 'elcap', props: { C: 100e-6 }, n: 1 }, { type: 'ceramic', props: { C: 10e-9 }, n: 1 }, LED('red', 'D1'), R(470), W(14, 'orange')],
    goals: ['D1 flashes at 0.8–2.5 Hz'],
    live: s => [null],
    async test(T) {
      await T.run(1.5);
      const sm = [];
      await T.run(6, () => sm.push(T.I('D1')), 0.002);
      const b = blinkStats(sm, 0.002);
      T.ok(b.rises >= 2, `Blinks counted: ${b.rises}`, 'D1 is not blinking');
      if (b.rises >= 2) T.ok(b.f > 0.8 && b.f < 2.5, `Frequency ${b.f.toFixed(2)} Hz`, `Frequency ${b.f.toFixed(2)} Hz is out of range`);
    },
    hints: ['555 basics: pin 8 → +, pin 1 → −, pin 4 (RESET) → + so it never resets.', 'Astable: R1 from + to pin 7, R2 from pin 7 to pin 6, join pin 6 and pin 2, capacitor from pin 2 to −. Output is pin 3.', 'f = 1.44 ÷ ((R1 + 2·R2) × C). With 10 kΩ, 47 kΩ and 10 µF that is about 1.4 Hz.'],
    learn: 'The 555 charges a capacitor through R1+R2 until it reaches ⅔ of the supply, then discharges it through R2 until ⅓. The output flips each time.',
  },
  {
    id: 'police', title: 'Police lights', chapter: 'Timers',
    brief: 'Red and blue must flash alternately, 1–4 times a second — never both on together. You get only one 555.',
    pre: [B9()],
    inv: [{ type: 'ne555', n: 1, label: 'U1' }, LED('red', 'D1', 'RED'), LED('blue', 'D2', 'BLUE'), R(470, 2), R(1000), R(10000), R(47000), { type: 'elcap', props: { C: 10e-6 }, n: 1 }, { type: 'ceramic', props: { C: 10e-9 }, n: 1 }, W(16, 'blue')],
    goals: ['Both LEDs flash at 1–4 Hz', 'They alternate (almost never both on)'],
    live: s => [null, null],
    async test(T) {
      await T.run(1.5);
      const r = [], b = []; let both = 0;
      await T.run(4, () => { const a = T.I('D1'), c = T.I('D2'); r.push(a); b.push(c); if (a > 2 * mA && c > 2 * mA) both++; }, 0.002);
      const sr = blinkStats(r, 0.002), sb = blinkStats(b, 0.002);
      T.ok(sr.f > 1 && sr.f < 4 && sb.f > 1 && sb.f < 4, `Red ${sr.f.toFixed(2)} Hz, blue ${sb.f.toFixed(2)} Hz`, `Red ${sr.f.toFixed(2)} Hz, blue ${sb.f.toFixed(2)} Hz — both must flash at 1–4 Hz`);
      T.ok(both / r.length < 0.05, 'They alternate', `Both were on together ${(100 * both / r.length).toFixed(0)}% of the time`);
    },
    hints: ['Pin 3 can both source current (when high) and sink it (when low).', 'Hang one LED from pin 3 down to −, and the other from + down to pin 3. Each needs its 470 Ω.'],
    learn: 'A push-pull output drives a load to either rail, so one output can light two LEDs in opposite phases.',
  },
  {
    id: 'pitch', title: 'Perfect pitch', chapter: 'Timers',
    brief: 'Tune a 555 tone generator to concert A: 440 Hz ± 12 Hz on the piezo. The multimeter has a Hz mode — and you can hear it.',
    pre: [B9()],
    inv: [{ type: 'ne555', n: 1, label: 'U1' }, { type: 'piezo', n: 1, label: 'SPK' }, { type: 'ceramic', props: { C: 100e-9 }, n: 1 }, { type: 'ceramic', props: { C: 10e-9 }, n: 1 }, R(1000), R(4700), R(10000), { type: 'pot', props: { R: 50000 }, n: 1, label: 'VR1' }, W(16, 'white')],
    goals: ['Piezo plays 428–452 Hz'],
    live: s => { const p = s.comps.find(c => c.label === 'SPK'); const f = p ? p.state.freq || 0 : 0; return [f > 428 && f < 452]; },
    async test(T) {
      await T.run(0.3);
      const p = T.c('SPK'); let f = 0, n = 0;
      await T.run(0.6, () => { if (p.state.freq) { f += p.state.freq; n++; } }, 0.13);
      f = n ? f / n : 0;
      T.ok(f > 428 && f < 452, `Tone ${f.toFixed(1)} Hz`, f ? `Tone ${f.toFixed(1)} Hz — turn the pot` : 'No tone at the piezo');
    },
    hints: ['Same astable as Blinky, with 100 nF timing capacitor. Use the pot as a variable resistor: one end pin and the wiper.', 'For 440 Hz with R1 = 1 kΩ and C = 100 nF you need R2 ≈ 15.9 kΩ.', 'Piezo from pin 3 to −. Put the multimeter in Hz mode across it and turn the knob.'],
    learn: 'Frequency is set by R and C only, not the supply voltage — that is why the 555 compares against fractions of the supply.',
  },
  {
    id: 'xor', title: 'Exclusive', chapter: 'Logic',
    brief: 'With only NAND gates (one 74HC00), light D1 when exactly one of A and B is pressed. Unconnected CMOS inputs float — and flicker.',
    pre: [BAA(3)],
    inv: [{ type: 'hc00', n: 1, label: 'U1' }, BTN('A', '#d33a2c'), BTN('B', '#2f6fd1'), R(10000, 2), R(470), LED('green', 'D1'), W(22, 'green')],
    goals: ['D1 = A XOR B, steady'],
    live: s => [null],
    async test(T) {
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1], [0, 0]]) {
        T.press('A', a).press('B', b); await T.run(0.05);
        let lo = 1, hi = 0;
        await T.run(0.15, () => { const i = T.I('D1'); lo = Math.min(lo, i); hi = Math.max(hi, i); }, 0.005);
        const want = !!(a ^ b);
        const ok = want ? lo > 2 * mA : hi < 0.2 * mA;
        T.ok(ok, `A=${a} B=${b} → ${want ? 'on' : 'off'}`, `A=${a} B=${b}: D1 should be ${want ? 'on' : 'off'}${hi > 2 * mA && lo < 0.2 * mA ? ' (it flickers: a floating input?)' : ''}`);
      }
    },
    hints: ['Power first: pin 14 → +, pin 7 → −. The 74HC runs on 2–6 V, which is why this level has a 4.5 V pack.', 'Each button pulls an input up to +; a 10 kΩ pull-down holds it low when released.', 'XOR from NANDs: N1 = NAND(A,B); N2 = NAND(A,N1); N3 = NAND(B,N1); Y = NAND(N2,N3).'],
    learn: 'NAND is universal: any logic function can be built from it. CMOS inputs draw no current, so an unconnected input picks up noise and switches randomly.',
  },
  {
    id: 'frost', title: 'Frost alarm', chapter: 'Analog',
    brief: 'Warn the gardener: D1 lights when the temperature falls below about 5 °C and stays off at 20 °C. Test with the temperature slider.',
    env: { tempC: 20 }, showTemp: true,
    pre: [B9()],
    inv: [{ type: 'lm393', n: 1, label: 'U1' }, { type: 'ntc', n: 1, label: 'TH1' }, R(10000, 3), { type: 'pot', props: { R: 10000 }, n: 1, label: 'VR1' }, R(470), LED('blue', 'D1'), W(16, 'purple')],
    goals: ['20 °C: D1 off', '0 °C: D1 on (> 3 mA)'],
    live: s => [s.env.tempC >= 15 ? cur(s, 'D1') < 0.5 * mA : null, s.env.tempC <= 2 ? cur(s, 'D1') > 3 * mA : null],
    async test(T) {
      const th = T.c('TH1');
      T.sim.env.tempC = 20; if (th) th.state.T = 20; await T.run(3);
      T.ok(T.I('D1') < 0.5 * mA, '20 °C: off', '20 °C: the alarm is on');
      T.sim.env.tempC = 0; await T.run(10);
      T.ok(T.I('D1') > 3 * mA, '0 °C: alarm on', '0 °C: the alarm stays dark');
      T.sim.env.tempC = 20; await T.run(10);
      T.ok(T.I('D1') < 0.5 * mA, 'Warm again: off');
    },
    hints: ['Make two dividers: one with the thermistor (its resistance rises as it cools), one with the pot as an adjustable reference.', 'The LM393 output is open-collector: it can only pull down. Hang the LED and 470 Ω from + to the output.', 'The output goes low when IN− is above IN+. Power the chip: pin 8 → +, pin 4 → −.'],
    learn: 'An NTC thermistor follows R = R₂₅·e^(B(1/T − 1/298 K)): 10 kΩ at 25 °C, about 26 kΩ at 5 °C. A comparator turns that slow change into a clean on/off.',
  },
  {
    id: 'amp', title: 'Times three', chapter: 'Analog',
    brief: 'Build a non-inverting amplifier with the LM358 so OUT is exactly 3× TP IN (±4%), wherever the input knob is set.',
    cols: 34,
    pre: [B9(),
      { type: 'wire', pins: [{ x: 2, y: 1 }, { x: 2, y: 17 }], props: { color: 'black' }, locked: true },
      { type: 'resistor', props: { R: 33000 }, pins: [{ x: 4, y: 0 }, { x: 4, y: 3 }], locked: true, label: 'R1' },
      { type: 'pot', props: { R: 10000 }, at: { x: 4, y: 12 }, rot: 0, locked: true, label: 'VR1', tag: 'INPUT' },
      { type: 'wire', pins: [{ x: 4, y: 4 }, { x: 4, y: 11 }], props: { color: 'orange' }, locked: true },
      { type: 'wire', pins: [{ x: 6, y: 13 }, { x: 6, y: 17 }], props: { color: 'black' }, locked: true },
      TP(5, 14, 'IN'), TP(26, 3, 'OUT')],
    inv: [{ type: 'lm358', n: 1, label: 'U1' }, R(10000, 3), R(4700), W(14, 'green')],
    goals: ['OUT = 3 × IN within 4%'],
    live: s => { const i = tpV(s, 'IN'), o = tpV(s, 'OUT'); return [i > 0.05 && Math.abs(o / i - 3) < 0.12]; },
    async test(T) {
      const vr = T.c('VR1');
      for (const p of [0.2, 0.55, 0.9]) {
        vr.state.pos = p; T.sim.kick(); await T.run(0.2);
        const i = T.V('IN'), o = T.V('OUT');
        T.ok(i > 0.05 && Math.abs(o / i - 3) < 0.12, `IN ${i.toFixed(2)} V → OUT ${o.toFixed(2)} V`, `IN ${i.toFixed(2)} V → OUT ${Number.isFinite(o) ? o.toFixed(2) : '—'} V (gain ${(o / i).toFixed(2)}, need 3)`);
      }
    },
    hints: ['Power: pin 8 → +, pin 4 → −. Input to IN1+ (pin 3). Output is pin 1.', 'Gain = 1 + Rf ÷ Rg. Rf from pin 1 to pin 2, Rg from pin 2 to −. For 3× you need Rf = 2 × Rg: two 10 kΩ in series.'],
    learn: 'Negative feedback makes the op-amp do whatever keeps its two inputs equal. With a 2:1 divider in the feedback path, the output must be 3× the input.',
  },
  {
    id: 'relay', title: 'Click-clack', chapter: 'Power',
    brief: 'Use the relay so the small 6 V circuit switches a lamp on a separate 9 V battery. The transistor must never see more than 15 V.',
    cols: 34,
    pre: [BAA(4), B9('bottom')],
    inv: [{ type: 'relay', n: 1, label: 'K1' }, { type: 'npn', props: { model: '2N2222' }, n: 1, label: 'Q1' }, { type: 'diode', props: { model: '1N4007' }, n: 1, label: 'D1' }, R(1000), BTN('BTN'), { type: 'lamp', n: 1, label: 'LP1' }, W(12, 'red')],
    goals: ['Lamp follows the button', 'Q1 never exceeds 15 V'],
    live: s => { const q = s.comps.find(c => c.label === 'Q1'), l = s.comps.find(c => c.label === 'LP1'), b = s.comps.find(c => c.label === 'BTN'); return [b && l ? (b.state.pressed ? l.state.Tf > 1500 : l.state.Tf < 1200) : null, q ? (q.state.vcemax || 0) < 15 : null]; },
    async test(T) {
      const l = T.c('LP1'), q = T.c('Q1');
      if (q) q.state.vcemax = 0;
      for (let k = 0; k < 3; k++) {
        T.press('BTN', true); await T.run(0.25);
        T.ok(l && !l.burned && l.state.Tf > 1500, `Press ${k + 1}: lamp on`, `Press ${k + 1}: lamp dark`);
        T.press('BTN', false); await T.run(0.4);
        T.ok(l && l.state.Tf < 1200, `Release ${k + 1}: lamp off`, `Release ${k + 1}: lamp stays on`);
      }
      const v = q ? q.state.vcemax : 0;
      T.ok(v < 15, `Q1 peak ${v.toFixed(1)} V`, `Q1 was hit by a ${v.toFixed(0)} V spike when the coil switched off. Add a flyback diode across the coil`);
    },
    hints: ['Coil from + (6 V) to Q1 collector. Button → 1 kΩ → base, emitter to −.', 'The 9 V battery, the lamp and the COM/NO contacts form their own loop.', 'A coil fights any change in current: V = L·di/dt. A diode across it (stripe toward +) gives that current somewhere to go.'],
    learn: 'Relays isolate circuits completely — the 6 V side never touches the 9 V side. Collapsing coil current makes a voltage spike; the flyback diode clamps it to ~0.7 V above the supply.',
  },
  {
    id: 'chaser', title: 'Chaser', chapter: 'Logic',
    brief: 'The final build: a 555 clocks a 4017 counter so L1→L5 light one after another, 1–5 steps a second.',
    cols: 40,
    pre: [B9()],
    inv: [{ type: 'ne555', n: 1, label: 'U1' }, { type: 'cd4017', n: 1, label: 'U2' }, ...['L1', 'L2', 'L3', 'L4', 'L5'].map(l => LED('red', l, l)), R(470), R(1000), R(47000), { type: 'elcap', props: { C: 10e-6 }, n: 1 }, { type: 'ceramic', props: { C: 10e-9 }, n: 1 }, W(26, 'yellow')],
    goals: ['L1 → L5 light in order', 'Only one at a time, 1–5 steps/s'],
    live: s => [null, null],
    async test(T) {
      await T.run(1);
      const labels = ['L1', 'L2', 'L3', 'L4', 'L5'], seq = [], ts = []; let multi = 0, n = 0;
      await T.run(8, t => {
        n++;
        const on = labels.map(l => T.I(l) > 2 * mA);
        const k = on.filter(Boolean).length;
        if (k > 1) multi++;
        if (k === 1) { const i = on.indexOf(true); if (i !== seq[seq.length - 1]) { seq.push(i); ts.push(t); } }
      }, 0.005);
      let run = 0, best = 0;
      for (let i = 1; i < seq.length; i++) { if (seq[i] === (seq[i - 1] + 1) % 5 || (seq[i] === 0 && seq[i - 1] === 4)) run++; else run = 0; best = Math.max(best, run); }
      T.ok(best >= 4, `Sequence ${seq.slice(0, 10).map(i => 'L' + (i + 1)).join(' ')}`, seq.length ? `Order seen: ${seq.slice(0, 10).map(i => 'L' + (i + 1)).join(' ')} — need L1 L2 L3 L4 L5` : 'No LED lit on its own');
      T.ok(multi / n < 0.02, 'One at a time', 'Several LEDs were lit together');
      const iv = [];
      for (let i = 1; i < seq.length; i++) if (seq[i] === seq[i - 1] + 1) iv.push(ts[i] - ts[i - 1]);
      iv.sort((a, b) => a - b);
      const rate = iv.length ? 1 / iv[iv.length >> 1] : 0;
      T.ok(rate > 0.9 && rate < 5.5, `${rate.toFixed(2)} steps/s`, `Stepping at ${rate.toFixed(2)} per second — aim for 1–5`);
    },
    hints: ['Build Blinky first: 555 output (pin 3) → 4017 CLK (pin 14).', '4017: pin 16 → +, pin 8 → −, and tie CLK-INH (13) and RESET (15) to −.', 'Outputs: Q0 pin 3, Q1 pin 2, Q2 pin 4, Q3 pin 7, Q4 pin 10. Only one LED is lit at a time, so all cathodes can share one 470 Ω.'],
    learn: 'The 4017 is a Johnson counter with decoded outputs: each clock edge moves a single “high” to the next pin — the heart of countless LED chasers.',
  },
];

export const SANDBOX = {
  id: 'sandbox', title: 'Sandbox', chapter: 'Free build', cols: 63, sandbox: true, showLight: true, showTemp: true,
  brief: 'Unlimited parts. Click a part to change its value in the inspector. A 555 blinker is already running.',
  pre: [
    { type: 'bat9V', pins: [{ x: 0, y: 0 }, { x: 1, y: 1 }], body: { x: 10.5, y: -8.4 }, label: 'B1' },
    { type: 'wire', pins: [{ x: 3, y: 0 }, { x: 3, y: 16 }], props: { color: 'red' } },
    { type: 'wire', pins: [{ x: 4, y: 1 }, { x: 4, y: 17 }], props: { color: 'black' } },
    { type: 'ne555', at: { x: 12, y: 7 }, rot: 0, label: 'U1' },
    { type: 'wire', pins: [{ x: 12, y: 0 }, { x: 12, y: 6 }], props: { color: 'red' } },
    { type: 'resistor', props: { R: 10000 }, pins: [{ x: 13, y: 0 }, { x: 13, y: 3 }], label: 'R1' },
    { type: 'resistor', props: { R: 47000 }, pins: [{ x: 13, y: 5 }, { x: 14, y: 3 }], label: 'R2' },
    { type: 'wire', pins: [{ x: 14, y: 4 }, { x: 13, y: 12 }], props: { color: 'yellow' } },
    { type: 'wire', pins: [{ x: 12, y: 11 }, { x: 12, y: 17 }], props: { color: 'black' } },
    { type: 'wire', pins: [{ x: 15, y: 11 }, { x: 15, y: 16 }], props: { color: 'red' } },
    { type: 'elcap', props: { C: 10e-6 }, pins: [{ x: 13, y: 14 }, { x: 14, y: 17 }], label: 'C1' },
    { type: 'resistor', props: { R: 470 }, pins: [{ x: 14, y: 12 }, { x: 19, y: 12 }], label: 'R3' },
    { type: 'led', props: { color: 'red' }, pins: [{ x: 19, y: 13 }, { x: 20, y: 13 }], label: 'D1' },
    { type: 'wire', pins: [{ x: 20, y: 14 }, { x: 20, y: 17 }], props: { color: 'black' } },
  ],
  inv: null, goals: [], hints: [],
};

// place a floating part's body off the board, near its cable ends, without overlapping other bodies
export function autoBody(sim, c) {
  const def = PARTS[c.type], b = def.box;
  const top = c.pins.every(p => p.y < 9);
  const y = top ? -1.8 - b.h / 2 - 1.6 : 18.8 + b.h / 2 + 1.6;
  let x = (c.pins[0].x + c.pins[1].x) / 2;
  const others = sim.comps.filter(o => o !== c && PARTS[o.type].kind === 'float' && o.body);
  const hit = x0 => others.some(o => { const ob = PARTS[o.type].box; return Math.abs(o.body.x - x0) < (ob.w + b.w) / 2 + 0.5 && Math.abs(o.body.y - y) < (ob.h + b.h) / 2 + 0.5; });
  for (let k = 0; k < 40 && hit(x); k++) x += (k % 2 ? -1 : 1) * (k + 1) * 2;
  return { x, y };
}

export function setupSim(level, rnd = Math.random) {
  const sim = new Sim(level.cols || 30);
  Object.assign(sim.env, level.env || {});
  for (const p of level.pre || []) {
    const c = { type: p.type, props: { ...(p.props || {}) }, label: p.label, tag: p.tag, locked: !!p.locked };
    if (p.pins) c.pins = p.pins.map(q => ({ ...q }));
    if (p.at) { c.at = { ...p.at }; c.rot = p.rot || 0; }
    if (p.random) c.props.R = p.random[Math.floor(rnd() * p.random.length)];
    sim.add(c);
    if (PARTS[c.type].kind === 'float') c.body = p.body ? { ...p.body } : autoBody(sim, c);
  }
  return sim;
}
