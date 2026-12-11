// The parts each mission needs. Any part from the catalog can be used; this list is the
// shopping list shown in the mission panel. A part placed with a matching type takes the
// listed label (D1, Q1 …) that the level's test checks.
const R = (R, n = 1, note) => ({ type: 'resistor', props: { R }, n, note });
const Rpick = (opts, note, n = 1) => ({ type: 'resistor', props: { R: opts[0] }, n, choose: { k: 'R', opts }, note });
const LED = (color, label, tag) => ({ type: 'led', props: { color }, n: 1, label, tag });
const BTN = (label, cap = '#d33a2c') => ({ type: 'button', props: { cap }, n: 1, label, tag: label });
const Q = (type, model, label = 'Q1') => ({ type, props: { model }, n: 1, label });
const one = (type, label, props = {}, note) => ({ type, props, n: 1, label, note });
const WIRES = { type: 'wire', props: {}, n: 0, note: 'as many as you need' };

export const NEEDS = {
  hello: [R(1000), LED('red', 'D1'), WIRES],
  choose: [LED('red', 'D1'), Rpick([47, 470, 4700, 47000], 'work out which value gives 10–20 mA'), WIRES],
  push: [BTN('BTN'), R(470), LED('green', 'D1'), WIRES],
  and: [BTN('A', '#d33a2c'), BTN('B', '#2f6fd1'), R(470), LED('yellow', 'D1'), WIRES],
  or: [BTN('A', '#d33a2c'), BTN('B', '#2f6fd1'), R(470), LED('white', 'D1'), WIRES],
  string: [LED('red', 'D1'), LED('yellow', 'D2'), LED('green', 'D3'), Rpick([150, 1000], 'one resistor for the whole string'), WIRES],
  divider: [R(1000, 3, 'any 2 : 1 ratio works'), WIRES],
  seven: [one('sevenseg', 'DS1'), R(470, 4, 'one per lit segment'), WIRES],
  bridge: [Rpick([1000, 2200, 3300, 4700, 6800], 'match RX: measure it first'), WIRES],
  night: [one('ldr', 'LDR1'), Q('npn', '2N3904'), R(10000), R(1000), R(470), LED('blue', 'D1'), WIRES],
  motor: [one('motor', 'M1'), BTN('BTN'), Q('npn', '2N2222'), R(1000, 1, 'base resistor'), { type: 'diode', props: { model: '1N4007' }, n: 1, note: 'flyback, across the motor' }, WIRES],
  gate: [Q('nmos', 'IRLZ44N'), BTN('BTN'), one('lamp', 'LP1'), R(10000, 1, 'gate pull-down'), WIRES],
  afterglow: [BTN('BTN'), { type: 'elcap', props: { C: 100e-6, Vr: 16 }, n: 1, choose: { k: 'C', opts: [10e-6, 100e-6, 470e-6] }, note: 'sets how long it glows' },
    Q('npn', '2N3904'), Rpick([1000, 10000, 47000], 'base resistor: with the capacitor it sets the time'), R(470, 1, 'for the LED'), LED('yellow', 'D1'), WIRES],
  blinky: [one('ne555', 'U1'), R(10000, 1, 'R1, timing'), R(47000, 1, 'R2, timing'), { type: 'elcap', props: { C: 10e-6, Vr: 16 }, n: 1, note: 'timing capacitor' }, R(470, 1, 'for the LED'), LED('red', 'D1'), WIRES],
  police: [one('ne555', 'U1'), R(10000, 1, 'R1, timing'), R(47000, 1, 'R2, timing'), { type: 'elcap', props: { C: 10e-6, Vr: 16 }, n: 1, note: 'timing capacitor' },
    R(470, 2, 'one per LED'), LED('red', 'D1', 'RED'), LED('blue', 'D2', 'BLUE'), WIRES],
  pitch: [one('ne555', 'U1'), R(1000, 1, 'R1'), one('pot', 'VR1', { R: 50000 }, 'R2: tune with it'), { type: 'ceramic', props: { C: 100e-9 }, n: 1, note: 'timing capacitor' }, one('piezo', 'SPK'), WIRES],
  xor: [one('hc00', 'U1'), BTN('A', '#d33a2c'), BTN('B', '#2f6fd1'), R(10000, 2, 'pull-downs for the inputs'), R(470), LED('green', 'D1'), WIRES],
  frost: [one('lm393', 'U1'), one('ntc', 'TH1'), R(10000, 1, 'divider with the thermistor'), one('pot', 'VR1', { R: 10000 }, 'sets the threshold'), R(470), LED('blue', 'D1'), WIRES],
  amp: [one('lm358', 'U1'), R(10000, 3, 'feedback 20 kΩ (two in series) and 10 kΩ to ground'), WIRES],
  relay: [one('relay', 'K1'), Q('npn', '2N2222'), { type: 'diode', props: { model: '1N4007' }, n: 1, label: 'D1', note: 'flyback, across the coil' }, R(1000, 1, 'base resistor'), BTN('BTN'), one('lamp', 'LP1'), WIRES],
  chaser: [one('ne555', 'U1'), one('cd4017', 'U2'), R(1000, 1, 'R1, timing'), R(47000, 1, 'R2, timing'), { type: 'elcap', props: { C: 10e-6, Vr: 16 }, n: 1, note: 'timing capacitor' },
    ...['L1', 'L2', 'L3', 'L4', 'L5'].map(l => LED('red', l, l)), R(470, 1, 'shared by the LEDs'), WIRES],
};

// Brief wording that referred to the old fixed inventory.
export const BRIEFS = {
  choose: 'Make D1 bright but safe: 10–20 mA. Choose the resistor value yourself. A wrong one is too dim, or it smokes.',
  string: 'Three different LEDs and only one resistor. All three must glow equally (within 10%) and at least 5 mA.',
};

// identity props: a part counts as "the" listed part only if these match
export const IDENTITY = { led: ['color'], npn: ['model'], pnp: ['model'], nmos: ['model'], pmos: ['model'], diode: ['model'] };
export function sameIdentity(a, b) {
  const keys = IDENTITY[a.type] || [];
  return a.type === b.type && keys.every(k => String(a.props?.[k]) === String(b.props?.[k]));
}

// how many placed parts satisfy each need line (labels first, then by type)
export function needStatus(need, comps) {
  const used = new Set();
  return need.map(it => {
    if (it.type === 'wire') { const n = comps.filter(c => c.type === 'wire' && !c.locked).length; return { have: n, ok: n > 0 }; }
    let have = 0;
    for (const c of comps) {
      if (have >= it.n) break;
      if (used.has(c) || c.locked || c.burned) continue;
      if (it.label ? c.label === it.label : (c.type === it.type && sameIdentity(c, it) && (!('R' in it.props) || it.choose || c.props.R === it.props.R) && (!('C' in it.props) || it.choose || c.props.C === it.props.C))) { used.add(c); have++; }
    }
    return { have, ok: have >= it.n };
  });
}
