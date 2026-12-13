// Pinouts of the Electronics Lab parts (src/sim/parts.js). Pin numbers, names and figures follow the real datasheets
// (TI LM393/LM358/NE555/CD4017B/SN74HC/SN74HC595/L293D/ULN2003A/LM317, onsemi 2N3904/2N3906/2N7000/1N4148/1N4007/1N5819/BC547,
// Infineon IRLZ44N/IRF540N/IRF4905, Diodes Inc BS250, ST L7805, Songle SRD-05VDC relay, 5161AS-style 7-segment display).
import { PARTS, LEDS, DIODES, BJTS, FETS, BATTS, RVALS, fmt, fmtR, fmtC } from '../../sim/parts.js';

const P = (n, id, name, kind, desc) => ({ n, id, name, kind, desc });

// ---------- value markings ----------
const BAND = [['black', '#1b1b1b'], ['brown', '#7b4a22'], ['red', '#d8322a'], ['orange', '#ef7d22'], ['yellow', '#f1d12f'],
  ['green', '#2f9e46'], ['blue', '#2f6ed8'], ['violet', '#8b52d1'], ['grey', '#8c8c8c'], ['white', '#f1f1f1']];
const GOLD = ['gold', '#c9a43a'], SILVER = ['silver', '#b9bec4'];
// 4-band colour code: two digits, multiplier, ±5 % tolerance
export function resistorBands(R) {
  let e = Math.floor(Math.log10(R)) - 1;
  let sig = Math.round(R / 10 ** e);
  if (sig >= 100) { sig = Math.round(sig / 10); e++; }
  const mult = e >= 0 ? BAND[e] : e === -1 ? GOLD : SILVER;
  return [BAND[Math.floor(sig / 10)], BAND[sig % 10], mult, GOLD].map(([name, color]) => ({ name, color }));
}
// 3-digit ceramic capacitor code in pF: 104 = 10 × 10⁴ pF = 100 nF
export function capCode(C) {
  const pf = C / 1e-12;
  if (pf < 10) return `${+pf.toFixed(1)}`.replace('.', 'R');
  const e = Math.floor(Math.log10(pf)) - 1;
  return `${Math.round(pf / 10 ** e)}${e}`;
}
const potMark = R => 'B' + (R >= 1e6 ? `${R / 1e6}M` : `${R / 1e3}K`);
const DCR = { 1e-4: 0.3, 1e-3: 2, 1e-2: 20, 1e-1: 150 }; // winding resistance used by parts.js
const ledR = (Vs, Vf) => RVALS.find(r => r >= (Vs - Vf) / 0.015);
function ledSupplyNote(Vf) {
  const r5 = ledR(5, Vf), head3 = 3.3 - Vf;
  return `Series resistor for about 15 mA: ${fmtR(r5)} from 5 V` + (head3 >= 0.5 ? `, ${fmtR(ledR(3.3, Vf))} from 3.3 V.` : '. 3.3 V is barely enough to light it.');
}

// ---------- shared pin texts ----------
const either = what => `${what} — either way round.`;
const BOTH_ENDS = ['Lead 1 — either way round.', 'Lead 2 — either way round.'];

// ---------- logic chips ----------
const GATE = {
  nand: { name: 'NAND', out: 'LOW only when both inputs are HIGH' },
  and: { name: 'AND', out: 'HIGH only when both inputs are HIGH' },
  or: { name: 'OR', out: 'HIGH when either input is HIGH' },
  nor: { name: 'NOR', out: 'HIGH only when both inputs are LOW' },
  xor: { name: 'XOR', out: 'HIGH when the two inputs differ' },
  not: { name: 'inverter', out: 'always the opposite of its input' },
};
const QUAD = t => [[1, 2, 3], [4, 5, 6], [9, 10, 8], [12, 13, 11]].map(([a, b, y], i) => ({ type: t, g: i + 1, ins: [a, b], out: y }));
const QUAD_NOR = [[2, 3, 1], [5, 6, 4], [8, 9, 10], [11, 12, 13]].map(([a, b, y], i) => ({ type: 'nor', g: i + 1, ins: [a, b], out: y }));
const HEX_NOT = [[1, 2], [3, 4], [5, 6], [9, 8], [11, 10], [13, 12]].map(([a, y], i) => ({ type: 'not', g: i + 1, ins: [a], out: y }));
const HC = {
  hc00: { gates: QUAD('nand'), what: 'Quad 2-input NAND gate' },
  hc02: { gates: QUAD_NOR, what: 'Quad 2-input NOR gate' },
  hc04: { gates: HEX_NOT, what: 'Hex inverter (6 NOT gates)' },
  hc08: { gates: QUAD('and'), what: 'Quad 2-input AND gate' },
  hc32: { gates: QUAD('or'), what: 'Quad 2-input OR gate' },
  hc86: { gates: QUAD('xor'), what: 'Quad 2-input XOR gate' },
};
function hcPins(gates) {
  const pins = [];
  for (const g of gates) {
    const G = GATE[g.type];
    g.ins.forEach((n, k) => {
      const nm = `${g.g}${g.ins.length > 1 ? 'AB'[k] : 'A'}`;
      pins[n - 1] = P(n, nm, nm, 'input', `Input ${'AB'[k]} of ${G.name} ${g.g}. Never leave it floating: tie unused inputs to GND or VCC.`);
    });
    pins[g.out - 1] = P(g.out, `${g.g}Y`, `${g.g}Y`, 'output', `Output of ${G.name} ${g.g}: ${G.out}. Drives about 4 mA (25 mA absolute max).`);
  }
  pins[6] = P(7, 'GND', 'GND', 'ground', 'Ground (0 V).');
  pins[13] = P(14, 'VCC', 'VCC', 'power', 'Supply +, 2–6 V. Put a 100 nF capacitor from here to GND close to the chip.');
  return pins;
}
const HC_NOTES = [
  'Supply 2–6 V. Inputs read HIGH above 0.7 × VCC and LOW below 0.3 × VCC (3.15 V / 1.35 V at 4.5 V).',
  'Outputs give about 4 mA at full logic levels: enough for an LED with a 1 kΩ resistor, not for motors or relays.',
  'Floating CMOS inputs pick up noise and make the outputs chatter: tie every unused input to GND or VCC.',
  'Decouple with 100 nF between VCC (pin 14) and GND (pin 7).',
];

// ---------- semiconductors ----------
const BJT_FACTS = {
  '2N3904': { ic: '200 mA', vce: '40 V', hfe: '100–300', pd: '625 mW', rb: '1 kΩ' },
  '2N2222': { ic: '600 mA', vce: '40 V', hfe: '100–300', pd: '625 mW', rb: '470 Ω–1 kΩ' },
  BC547: { ic: '100 mA', vce: '45 V', hfe: '110–800 (B grade 200–450)', pd: '500 mW', rb: '1–4.7 kΩ' },
  '2N3906': { ic: '200 mA', vce: '40 V', hfe: '100–300', pd: '625 mW', rb: '1 kΩ' },
};
const FET_FACTS = {
  '2N7000': { vds: '60 V', id: '200 mA (500 mA pulsed)', vth: '0.8–3 V', ron: 'up to 5.3 Ω at VGS = 4.5 V', vgs: '±20 V', pd: '400 mW',
    gate: 'Gate: 5 V turns it on well, 3.3 V only partly. No DC current flows in. Add 100 kΩ to the source so it never floats.' },
  IRLZ44N: { vds: '55 V', id: '47 A with a heatsink', vth: '1–2 V', ron: '25 mΩ at VGS = 5 V', vgs: '±16 V', pd: '110 W on a heatsink, ~2 W in free air',
    gate: 'Gate: logic level — 5 V from a pin turns it fully on. No DC current flows in. Add 100 kΩ to the source so it never floats.' },
  IRF540N: { vds: '100 V', id: '33 A with a heatsink', vth: '2–4 V', ron: '44 mΩ at VGS = 10 V', vgs: '±20 V', pd: '130 W on a heatsink, ~2 W in free air',
    gate: 'Gate: not logic level — it needs about 10 V to turn fully on. From a 5 V pin it only half conducts and gets hot; at 3.3 V it stays off. Add 100 kΩ to the source so it never floats.' },
  BS250: { vds: '−45 V', id: '−180 mA', vth: '−1 to −3.5 V', ron: 'up to 14 Ω at VGS = −10 V', vgs: '±20 V', pd: '700 mW',
    gate: 'Gate: pull it 5–10 V below the source to turn it on; a 10 kΩ pull-up to the source keeps it off.' },
  IRF4905: { vds: '−55 V', id: '−74 A with a heatsink', vth: '−2 to −4 V', ron: '20 mΩ at VGS = −10 V', vgs: '±20 V', pd: '200 W on a heatsink, ~2 W in free air',
    gate: 'Gate: about 10 V below the source turns it fully on. Above 5 V supplies, pull the gate down with an NPN transistor and up to the source with 10 kΩ.' },
};
const DIODE_FACTS = {
  '1N4148': { pkg: 'DO-35 glass', sym: 'diode', notes: ['100 V reverse, 200 mA continuous (4 A for 1 µs).', 'Forward drop ≈ 0.7 V at 5 mA, 1 V max at 10 mA. Switches in 4 ns.'] },
  '1N4007': { pkg: 'DO-41', sym: 'diode', notes: ['1000 V reverse, 1 A continuous, 30 A surge.', 'Forward drop ≈ 0.8 V at 100 mA, 1.1 V max at 1 A. Slow (rectifier): fine for flyback and mains.'] },
  '1N5819': { pkg: 'DO-41', sym: 'schottky', notes: ['Schottky: only ≈ 0.3–0.6 V forward drop, very fast. 40 V reverse, 1 A.', 'Leaks more current backwards than a silicon diode, more when hot.'] },
  'Zener 3.3V': { pkg: 'DO-41 glass, 1 W', sym: 'zener', vz: 3.3, izt: 76 },
  'Zener 5.1V': { pkg: 'DO-41 glass, 1 W', sym: 'zener', vz: 5.1, izt: 49 },
  'Zener 9.1V': { pkg: 'DO-41 glass, 1 W', sym: 'zener', vz: 9.1, izt: 28 },
};

// ---------- builders, one per part type; pins are returned in the lab's pin order ----------
const B = {
  wire: () => ({
    title: 'Jumper wire', subtitle: 'Solid-core breadboard wire', package: 'wire', symbol: 'wire',
    pins: [P(1, 'A', 'A', 'passive', 'One end of the wire.'), P(2, 'B', 'B', 'passive', 'The other end of the wire.')],
    notes: ['About 0.03 Ω: treat it as a perfect connection.', 'Use colours to stay organised: red for +, black for ground.'],
  }),
  resistor: p => ({
    title: `Resistor ${fmtR(p.R)}`, subtitle: '¼ W carbon film · axial', package: 'resistor', symbol: 'resistor',
    pins: BOTH_ENDS.map((d, i) => P(i + 1, String(i + 1), String(i + 1), 'passive', d)),
    draw: { bands: resistorBands(p.R) },
    notes: [`Colour code: ${resistorBands(p.R).map(b => b.name).join(', ')} = ${fmtR(p.R)} ±5 %.`,
      'Power = I² × R: keep it under 250 mW (it gets hot well before it smokes).', 'Not polarised: it works either way round.'],
  }),
  mystery: () => ({
    title: 'Mystery resistor', subtitle: '¼ W · value hidden', package: 'resistor', symbol: 'resistor',
    pins: BOTH_ENDS.map((d, i) => P(i + 1, String(i + 1), String(i + 1), 'passive', d)),
    draw: { taped: true },
    notes: ['The colour bands are taped over: measure the resistance with the multimeter (Ω mode) with the resistor out of the circuit.'],
  }),
  led: p => {
    const L = LEDS[p.color];
    return {
      title: `${L.name} LED`, subtitle: `5 mm · Vf ≈ ${L.Vf} V${L.nm ? ` · ${L.nm} nm` : ''} · 20 mA`, package: 'led5', symbol: 'led',
      pins: [P(1, 'A', 'A', 'power', 'Anode (+), the long leg: to the positive side through a resistor.'),
        P(2, 'K', 'K', 'ground', 'Cathode (−), the short leg on the flat side of the rim: towards ground.')],
      draw: { lens: L.lens, glow: `rgb(${L.glow.join(',')})` },
      notes: [`About ${L.Vf} V across it when lit. 20 mA is full brightness, 30 mA the absolute maximum.`, ledSupplyNote(L.Vf),
        'Never connect an LED straight to a battery or a pin without a resistor: the current runs away and it burns.', 'Reverse voltage above 5 V can damage it.'],
    };
  },
  rgbled: () => ({
    title: 'RGB LED', subtitle: 'Common cathode · 5 mm · 4 legs', package: 'rgbled', symbol: 'rgbled',
    pins: [P(1, 'R', 'R', 'pwm', `Red anode (Vf ≈ ${LEDS.red.Vf} V): through its own resistor (${fmtR(ledR(5, LEDS.red.Vf))} from 5 V).`),
      P(2, 'K', 'K', 'ground', 'Common cathode, the longest leg: to GND.'),
      P(3, 'G', 'G', 'pwm', `Green anode (Vf ≈ 3.0 V): through its own resistor (${fmtR(ledR(5, 3.0))} from 5 V).`),
      P(4, 'B', 'B', 'pwm', `Blue anode (Vf ≈ ${LEDS.blue.Vf} V): through its own resistor (${fmtR(ledR(5, LEDS.blue.Vf))} from 5 V).`)],
    notes: ['Three LEDs in one package sharing the cathode: each colour needs its own resistor.', 'Mix colours with PWM on R, G and B. 20 mA per colour maximum.'],
  }),
  diode: p => {
    const f = DIODE_FACTS[p.model], zen = f.sym === 'zener';
    return {
      title: zen ? `Zener diode ${p.model.replace('Zener ', '')}` : p.model, subtitle: `${DIODES[p.model].desc} · ${f.pkg}`, package: 'diode', symbol: f.sym,
      pins: [P(1, 'A', 'A', 'power', 'Anode (+): current flows in here.'),
        P(2, 'K', 'K', 'ground', zen ? `Cathode (−, the striped end): to the + side to regulate — it conducts backwards at ${f.vz} V.` : 'Cathode (−, the striped end): current flows out here.')],
      draw: { glass: f.pkg.includes('glass'), text: p.model.replace('Zener ', '') },
      notes: zen ? [`Reverse breakdown at ${f.vz} V (±5 %), rated 1 W: at most ${Math.round(1000 / f.vz)} mA.`, `Datasheet test current ${f.izt} mA. Always use a series resistor: (Vin − ${f.vz} V) / I.`,
        'Forward it behaves like a normal diode (≈ 0.7 V).'] : [...f.notes, 'The stripe marks the cathode. Current only flows from anode to cathode.'],
    };
  },
  ceramic: p => ({
    title: `Ceramic capacitor ${fmtC(p.C)}`, subtitle: `Marked ${capCode(p.C)} · 50 V · non-polarised`, package: 'ceramic', symbol: 'cap',
    pins: [P(1, '1', '1', 'passive', either('Lead 1')), P(2, '2', '2', 'passive', either('Lead 2'))],
    draw: { code: capCode(p.C) },
    notes: [`The code ${capCode(p.C)} means ${capCode(p.C).slice(0, 2)} followed by ${capCode(p.C).slice(2)} zeros, in pF = ${fmtC(p.C)}.`,
      'Typical use: 100 nF from each chip’s supply pin to ground, as close to the chip as possible.', 'Rated 50 V. Not polarised.'],
  }),
  elcap: p => ({
    title: `Electrolytic capacitor ${fmtC(p.C)}`, subtitle: `${p.Vr} V · polarised · radial`, package: 'elcap', symbol: 'elcap',
    pins: [P(1, '+', '+', 'power', 'Positive lead, the longer leg: to the higher voltage.'), P(2, '−', '−', 'ground', 'Negative lead, the shorter leg on the striped side: to ground.')],
    draw: { text: `${fmtC(p.C)} ${p.Vr}V` },
    notes: [`Never reverse it or go above ${p.Vr} V: it heats up, vents and can pop.`, 'The stripe printed on the can (with − marks) is the negative side.',
      'Charging through a resistor R takes about 5 × R × C to fill up.'],
  }),
  inductor: p => ({
    title: `Inductor ${fmt(p.L, 'H').replace(' ', '')}`, subtitle: `Wire-wound · ${DCR[p.L] ?? 10} Ω winding`, package: 'inductor', symbol: 'inductor',
    pins: [P(1, '1', '1', 'passive', either('Lead 1')), P(2, '2', '2', 'passive', either('Lead 2'))],
    draw: { text: fmt(p.L, 'H').replace(' ', '') },
    notes: ['Current through a coil cannot change instantly: switching it off makes a large voltage spike. Add a flyback diode when you switch one.',
      `The winding has ${DCR[p.L] ?? 10} Ω of resistance: at DC it is just that resistor.`],
  }),
  pot: p => ({
    title: `Potentiometer ${fmtR(p.R)}`, subtitle: `Marked ${potMark(p.R)} · linear · 3 pins`, package: 'pot', symbol: 'pot',
    pins: [P(1, '1', '1', 'passive', 'End of the track: usually to GND.'), P(2, 'W', 'W', 'analog', 'Wiper: slides along the track as you turn the knob. Gives a voltage between pin 1 and pin 3.'),
      P(3, '3', '3', 'passive', 'Other end of the track: usually to +V.')],
    draw: { text: potMark(p.R) },
    notes: [`${fmtR(p.R)} between pins 1 and 3 always. Turning clockwise (shaft towards you) moves the wiper towards pin 3.`,
      'As a voltage divider: ends to + and GND, wiper to an input. As a variable resistor: use one end and the wiper.',
      'Small pots handle about 0.1–0.25 W: never put motor or LED current through the wiper without a resistor.'],
  }),
  ldr: () => ({
    title: 'Photoresistor (LDR)', subtitle: 'CdS light-dependent resistor · 5 mm', package: 'ldr', symbol: 'ldr',
    pins: [P(1, '1', '1', 'passive', either('Lead 1')), P(2, '2', '2', 'passive', either('Lead 2'))],
    notes: ['About 10 kΩ at 10 lux (indoor light), around 1 MΩ in the dark, a few hundred Ω in sunlight.',
      'Read it with a divider: LDR from +V to the input, 10 kΩ from the input to GND (the voltage rises with light).', 'It reacts in tens of milliseconds: too slow for data, fine for daylight sensing.'],
  }),
  ntc: () => ({
    title: 'NTC thermistor 10 kΩ', subtitle: 'B = 3950 K · epoxy bead', package: 'ntc', symbol: 'ntc',
    pins: [P(1, '1', '1', 'passive', either('Lead 1')), P(2, '2', '2', 'passive', either('Lead 2'))],
    notes: ['10 kΩ at 25 °C; the resistance falls as it warms: R = 10 kΩ × e^(3950 × (1/T − 1/298.15)) with T in kelvin.',
      'Use it in a divider with a 10 kΩ resistor. Keep the current small (under 0.1 mA) or it heats itself.'],
  }),
  button: () => ({
    title: 'Push button', subtitle: '6 × 6 mm tactile switch · 4 legs', package: 'button4', symbol: 'button',
    pins: [P(1, '1', '1', 'passive', 'Leg 1: always connected to leg 1′. Pressing connects it to legs 2 and 2′.'),
      P(2, '2', '2', 'passive', 'Leg 2: always connected to leg 2′.'),
      P(3, '1′', '1′', 'passive', 'Leg 1′: always connected to leg 1 (the leg facing it across the long side).'),
      P(4, '2′', '2′', 'passive', 'Leg 2′: always connected to leg 2.')],
    notes: ['The two legs on each long side are joined inside, so this is really a 2-terminal switch: use legs on opposite sides (1 and 2).',
      'Rated 50 mA, 12 V: switch signals, not loads.', 'An input wired only to the button floats when it is released: add a pull-up or pull-down resistor (or INPUT_PULLUP).'],
  }),
  slide: () => ({
    title: 'Slide switch', subtitle: 'SPDT · 3 pins', package: 'slide3', symbol: 'slide',
    pins: [P(1, 'A', 'A', 'passive', 'Connected to COM when the slider is towards A.'), P(2, 'COM', 'COM', 'passive', 'Common, the middle pin: switched to A or B.'),
      P(3, 'B', 'B', 'passive', 'Connected to COM when the slider is towards B.')],
    notes: ['Single-pole double-throw: COM always connects to exactly one side.', 'Small slide switches carry about 0.3–0.5 A at low voltage.'],
  }),
  relay: () => ({
    title: 'Relay 5 V', subtitle: 'SPDT · 70 Ω coil · 10 A contacts', package: 'relay5', symbol: 'relay',
    pins: [P(1, 'COIL1', 'Coil', 'control', 'Coil end. About 5 V across the two coil pins (≈ 71 mA) pulls the contacts over.'),
      P(2, 'NC', 'NC', 'motor', 'Normally closed: joined to COM while the coil is off.'),
      P(3, 'COIL2', 'Coil', 'control', 'Other coil end. The coil is not polarised, but the flyback diode is: cathode to the + side.'),
      P(4, 'COM', 'COM', 'motor', 'Common contact: switched between NC and NO.'),
      P(5, 'NO', 'NO', 'motor', 'Normally open: joined to COM while the coil is energised.')],
    notes: ['Pulls in at about 3.75 V (75 % of 5 V) and drops out below about 0.5 V.', 'The coil needs ≈ 71 mA: too much for a microcontroller pin. Drive it with an NPN transistor or a MOSFET.',
      'Always put a diode across the coil (cathode to +): switching the coil off makes a spike of tens of volts.', 'Contacts are rated 10 A at 30 V DC / 250 V AC and are isolated from the coil.',
      'Pin positions follow this board footprint, seen from the top.'],
  }),
  npn: p => bjt(p, 1),
  pnp: p => bjt(p, -1),
  nmos: p => fet(p),
  pmos: p => fet(p),
  reg7805: () => ({
    title: '7805 regulator', subtitle: '+5 V 1.5 A linear regulator · TO-220', package: 'to220', symbol: 'reg',
    pins: [P(1, 'IN', 'IN', 'power', 'Unregulated input, 7–25 V (it needs about 2 V more than its 5 V output). 0.33 µF to GND.'),
      P(2, 'GND', 'GND', 'ground', 'Ground, also connected to the metal tab.'),
      P(3, 'OUT', 'OUT', 'power', 'Regulated +5 V (±4 %), up to 1.5 A with a heatsink. 0.1 µF to GND.')],
    draw: { text: '7805', tab: 'GND' },
    notes: ['It burns the extra voltage as heat: P = (Vin − 5 V) × I. 9 V in at 500 mA is 2 W — it needs a heatsink.',
      'Thermal shutdown near 150 °C protects it: the output drops out until it cools.', 'Dropout ≈ 2 V: from 6 V in it no longer regulates.', 'Pins seen from the front (printed side): IN, GND, OUT.'],
  }),
  ne555: () => ({
    title: 'NE555 timer', subtitle: 'Timer / oscillator · DIP-8', package: 'dip8', symbol: 'ne555',
    pins: [P(1, 'GND', 'GND', 'ground', 'Ground (0 V).'),
      P(2, 'TRIG', 'TRIG', 'input', 'Trigger: when it falls below ⅓ VCC the output goes HIGH and the timing starts.'),
      P(3, 'OUT', 'OUT', 'output', 'Output: HIGH ≈ VCC − 1.7 V, LOW ≈ 0.1 V. Sinks or sources up to 200 mA.'),
      P(4, 'RESET', 'RESET', 'control', 'Reset, active LOW: below ~0.7 V it forces the output LOW. Tie it to VCC if unused.'),
      P(5, 'CTRL', 'CTRL', 'control', 'Control voltage: the ⅔ VCC threshold point. Decouple it with 10 nF to GND.'),
      P(6, 'THR', 'THR', 'input', 'Threshold: when it rises above ⅔ VCC the output goes LOW and DIS starts discharging.'),
      P(7, 'DIS', 'DIS', 'output', 'Discharge: open-collector transistor to GND, on while the output is LOW — it empties the timing capacitor.'),
      P(8, 'VCC', 'VCC', 'power', 'Supply +, 4.5–16 V.')],
    draw: { label: 'NE555' },
    notes: ['Astable (oscillator): f = 1.44 / ((R1 + 2·R2) × C), with R1 from VCC to DIS and R2 from DIS to THR/TRIG.', 'Monostable (one pulse): t = 1.1 × R × C after a LOW pulse on TRIG.',
      'Supply 4.5–16 V, about 3–10 mA quiescent. Decouple VCC with 100 nF plus 10 µF: the output stage draws big spikes when it switches.'],
  }),
  lm317: () => ({
    title: 'LM317', subtitle: 'Adjustable positive regulator, 1.25–37 V, 1.5 A · TO-220', package: 'to220', symbol: 'lm317',
    pins: [P(1, 'ADJ', 'ADJ', 'control', 'Adjust: the regulator holds OUT 1.25 V above this pin. R1 from OUT to ADJ, R2 from ADJ to GND set the output. About 50 µA flows out of it.'),
      P(2, 'OUT', 'OUT', 'power', 'Regulated output, up to 1.5 A with a heatsink. Also the metal tab. 1 µF (or more) to GND keeps it stable.'),
      P(3, 'IN', 'IN', 'power', 'Unregulated input: at least 3 V more than the output, at most 40 V more. 0.1 µF to GND close to the pin.')],
    draw: { text: 'LM317', tab: 'OUT' },
    notes: ['Vout = 1.25 V × (1 + R2 / R1) + 50 µA × R2. With R1 = 240 Ω: R2 = 720 Ω gives 5.0 V, R2 = 390 Ω gives 3.3 V, R2 = 1.5 kΩ gives 9.1 V.',
      'It needs at least 3.5 mA of load (10 mA worst case) or the output creeps up: R1 = 240 Ω takes 5.2 mA by itself.',
      'Dropout about 1.7 V at light load, nearly 3 V at 1.5 A: from 9 V in you get up to about 7 V out.',
      'It burns the difference as heat: P = (Vin − Vout) × I. Thermal shutdown and current limit protect it.',
      'There is no GND pin: the whole chip floats on the output. Pins seen from the front (printed side): ADJ, OUT, IN.'],
  }),
  hc595: () => {
    const pins = [];
    'BCDEFGH'.split('').forEach((L, i) => {
      pins[i] = P(i + 1, `Q${L}`, `Q${L}`, 'output', `Output Q${L}: the bit shifted in ${i + 1} clock${i ? 's' : ''} before QA's${L === 'H' ? ' (the first of the eight)' : ''}. About 6 mA, so an LED needs a resistor of 470 Ω or more.`);
    });
    pins[7] = P(8, 'GND', 'GND', 'ground', 'Ground (0 V).');
    pins[8] = P(9, 'QH′', 'QH′', 'output', 'Serial out: the last bit of the shift register, ahead of the latch. Chain it to SER of the next 74HC595 for 16, 24… outputs.');
    pins[9] = P(10, 'SRCLR', 'SRCLR', 'control', 'Shift register clear, active LOW (also called MR): LOW empties the shift register. Tie it to VCC.');
    pins[10] = P(11, 'SRCLK', 'SRCLK', 'input', 'Shift clock (SHCP): each rising edge moves every bit one place along and reads SER into QA.');
    pins[11] = P(12, 'RCLK', 'RCLK', 'input', 'Latch clock (STCP): a rising edge copies the shift register to the outputs all at once.');
    pins[12] = P(13, 'OE', 'OE', 'control', 'Output enable, active LOW: LOW shows the latch on QA–QH, HIGH turns them off (high impedance). Tie it to GND, or PWM it to dim LEDs.');
    pins[13] = P(14, 'SER', 'SER', 'input', 'Serial data in (DS): the bit read into QA on the next shift clock.');
    pins[14] = P(15, 'QA', 'QA', 'output', 'Output QA: the bit shifted in last. About 6 mA, so an LED needs a resistor of 470 Ω or more.');
    pins[15] = P(16, 'VCC', 'VCC', 'power', 'Supply +, 2–6 V. Put 100 nF from here to GND close to the chip.');
    return {
      title: '74HC595', subtitle: '8-bit shift register with output latch · DIP-16', package: 'dip16', symbol: 'hc595', pins, draw: { label: '74HC595' },
      notes: ['Three pins drive eight outputs: put a bit on SER and pulse SRCLK, eight times, then pulse RCLK to show all eight at once (shiftOut() does the first part).',
        'The outputs keep the old pattern while you shift a new one in, so nothing flickers.',
        'Each output gives about 6 mA (35 mA absolute max, 70 mA for the whole chip): enough for LEDs with resistors, not for motors or relays.',
        'Inputs read HIGH above 0.7 × VCC: at 5 V that is 3.5 V, so a 3.3 V board may not clock it reliably. Run the chip at 3.3 V too, or use a 74HCT595.',
        'Tie SRCLR (pin 10) to VCC and OE (pin 13) to GND, or the outputs stay off.'],
    };
  },
  l293d: () => {
    const ch = { 2: 1, 7: 2, 10: 3, 15: 4 }, out = { 3: 1, 6: 2, 11: 3, 14: 4 };
    const pins = [];
    for (const [n, k] of Object.entries(ch)) pins[n - 1] = P(+n, `${k}A`, `${k}A`, 'input', `Input of driver ${k}: HIGH drives ${k}Y up to VCC2, LOW pulls it to GND (while its enable is HIGH). Takes 3.3 V or 5 V logic.`);
    for (const [n, k] of Object.entries(out)) pins[n - 1] = P(+n, `${k}Y`, `${k}Y`, 'motor', `Output of driver ${k}: to a motor lead. Up to 600 mA (1.2 A peak). Drops about 1.4 V from VCC2 when HIGH and 1.2 V when LOW.`);
    for (const n of [4, 5, 12, 13]) pins[n - 1] = P(n, `GND${n}`, 'GND', 'ground', 'Ground, and the heat sink: all four GND pins are joined inside. Connect them all to ground.');
    pins[0] = P(1, '1,2EN', '1,2EN', 'control', 'Enable for drivers 1 and 2: HIGH turns them on, LOW lets 1Y and 2Y float (the motor coasts). PWM it to set the speed.');
    pins[8] = P(9, '3,4EN', '3,4EN', 'control', 'Enable for drivers 3 and 4: HIGH turns them on, LOW lets 3Y and 4Y float. PWM it to set the speed.');
    pins[7] = P(8, 'VCC2', 'VCC2', 'power', 'Motor supply, 4.5–36 V: the battery for the motors. 100 nF plus 100 µF to GND close to the chip.');
    pins[15] = P(16, 'VCC1', 'VCC1', 'power', 'Logic supply, 4.5–7 V (5 V from the board). Draws about 16–24 mA.');
    return {
      title: 'L293D', subtitle: 'Quadruple half-H driver (two H-bridges) with clamp diodes · DIP-16', package: 'dip16', symbol: 'l293d', pins, draw: { label: 'L293D' },
      notes: ['One H-bridge per motor: motor between 1Y and 2Y. 1A HIGH + 2A LOW turns it one way, 1A LOW + 2A HIGH the other way, both the same brakes it.',
        'Each output is good for 600 mA (1.2 A peak). A stalled motor can pull more: the chip then heats up and its thermal shutdown cuts the outputs.',
        'It loses about 2.6 V across the two outputs at 0.6 A: a 6 V supply gives the motor only about 3.5–4 V.',
        'The “D” version has the flyback diodes inside: no extra diodes needed for motors or relays.',
        'Two supplies: VCC1 for the logic (5 V), VCC2 for the motors. Join the grounds.'],
    };
  },
  uln2003: () => {
    const pins = [];
    for (let k = 1; k <= 7; k++) {
      pins[k - 1] = P(k, `${k}B`, `${k}B`, 'input', `Input ${k}: HIGH (above about 2.5 V, so 3.3 V or 5 V logic) turns output ${k}C on. Has its own 2.7 kΩ resistor: wire it straight to a pin.`);
      pins[16 - k] = P(17 - k, `${k}C`, `${k}C`, 'motor', `Output ${k}: switches its load to ground, up to 500 mA and 50 V. About 0.9 V left across it at 100 mA, 1.1 V at 350 mA.`);
    }
    pins[7] = P(8, 'E', 'E', 'ground', 'Common emitter: to ground (and to the board’s GND).');
    pins[8] = P(9, 'COM', 'COM', 'power', 'Common of the flyback diodes: to the + supply of the loads (motor, relay, solenoid) so their switch-off spikes are clamped.');
    return {
      title: 'ULN2003', subtitle: 'Seven Darlington transistor switches with clamp diodes · DIP-16', package: 'dip16', symbol: 'uln2003', pins, draw: { label: 'ULN2003' },
      notes: ['Each channel is a low-side switch: the load goes from + to the output, and a HIGH input connects that output to ground.',
        'Outputs can only sink current (pull to ground). They never drive HIGH: an output that is off just floats.',
        'Darlington outputs leave about 1 V across the switch: a 5 V relay gets about 4 V.',
        'Up to 500 mA per channel, but the chip can only lose about 1 W: all seven at 300 mA together would overheat it.',
        'Wire COM (pin 9) to the load supply when you drive motors, relays or solenoids: the built-in diodes then catch the spikes.'],
    };
  },
  cd4017: () => {
    const q = { 1: 5, 2: 1, 3: 0, 4: 2, 5: 6, 6: 7, 7: 3, 9: 8, 10: 4, 11: 9 };
    const pins = [];
    for (const [n, k] of Object.entries(q)) pins[n - 1] = P(+n, `Q${k}`, `Q${k}`, 'output', `Decoded output ${k}: HIGH while the count is ${k}, LOW otherwise.`);
    pins[7] = P(8, 'VSS', 'VSS', 'ground', 'Ground (0 V).');
    pins[11] = P(12, 'CO', 'CO', 'output', 'Carry out: HIGH for counts 0–4, LOW for 5–9. Clocks the next counter (÷10).');
    pins[12] = P(13, 'INH', 'INH', 'control', 'Clock inhibit: HIGH freezes the count. Tie it LOW to count.');
    pins[13] = P(14, 'CLK', 'CLK', 'input', 'Clock: the count advances on each rising edge (Schmitt-trigger input).');
    pins[14] = P(15, 'RST', 'RST', 'control', 'Reset: HIGH forces the count to 0 (Q0 HIGH). Tie it LOW to count.');
    pins[15] = P(16, 'VDD', 'VDD', 'power', 'Supply +, 3–15 V.');
    return {
      title: 'CD4017', subtitle: 'Decade counter with 10 decoded outputs · DIP-16', package: 'dip16', symbol: 'cd4017', pins, draw: { label: 'CD4017' },
      notes: ['Supply 3–15 V. One of Q0–Q9 is HIGH at a time; each clock edge moves it to the next.', 'The outputs are weak CMOS (about 1 mA at 5 V, a few mA at 10 V): use a resistor for LEDs and a transistor for anything bigger.',
        'RST and INH must not float: tie both LOW for normal counting. Connect a Q output to RST to count to fewer than 10.', 'Clocks up to about 2.5 MHz at 5 V.'],
    };
  },
  lm393: () => ({
    title: 'LM393', subtitle: 'Dual comparator, open-collector outputs · DIP-8', package: 'dip8', symbol: 'lm393',
    pins: [P(1, 'OUT1', 'OUT1', 'output', 'Open-collector output of comparator 1 — needs a pull-up resistor. Pulls LOW when IN1− is above IN1+.'),
      P(2, 'IN1−', 'IN1−', 'input', 'Inverting input of comparator 1.'),
      P(3, 'IN1+', 'IN1+', 'input', 'Non-inverting input of comparator 1. Keep both inputs between 0 V and VCC − 1.5 V.'),
      P(4, 'GND', 'GND', 'ground', 'Ground (0 V), the negative supply.'),
      P(5, 'IN2+', 'IN2+', 'input', 'Non-inverting input of comparator 2.'),
      P(6, 'IN2−', 'IN2−', 'input', 'Inverting input of comparator 2.'),
      P(7, 'OUT2', 'OUT2', 'output', 'Open-collector output of comparator 2 — needs a pull-up resistor. Pulls LOW when IN2− is above IN2+.'),
      P(8, 'VCC', 'VCC', 'power', 'Supply +, 2–36 V.')],
    draw: { label: 'LM393' },
    notes: ['The outputs can only pull LOW (sink about 16 mA, 6 mA guaranteed). Add a pull-up (e.g. 10 kΩ) from each output to the logic supply: that also sets the HIGH level.',
      'Input range: 0 V to VCC − 1.5 V. Offset is a few millivolts: add hysteresis (a large resistor from output to IN+) to stop chattering on slow signals.',
      'Supply 2–36 V, about 0.4 mA. Responds in about 1.3 µs.', 'Unused comparator: connect both inputs to GND.'],
  }),
  lm358: () => ({
    title: 'LM358', subtitle: 'Dual op-amp · DIP-8', package: 'dip8', symbol: 'lm358',
    pins: [P(1, 'OUT1', 'OUT1', 'output', 'Output of op-amp 1: swings from 0 V up to about VCC − 1.5 V.'),
      P(2, 'IN1−', 'IN1−', 'input', 'Inverting input of op-amp 1: the feedback network connects here.'),
      P(3, 'IN1+', 'IN1+', 'input', 'Non-inverting input of op-amp 1.'),
      P(4, 'GND', 'GND', 'ground', 'Ground (0 V), the negative supply.'),
      P(5, 'IN2+', 'IN2+', 'input', 'Non-inverting input of op-amp 2.'),
      P(6, 'IN2−', 'IN2−', 'input', 'Inverting input of op-amp 2.'),
      P(7, 'OUT2', 'OUT2', 'output', 'Output of op-amp 2: swings from 0 V up to about VCC − 1.5 V.'),
      P(8, 'VCC', 'VCC', 'power', 'Supply +, 3–32 V.')],
    draw: { label: 'LM358' },
    notes: ['Gain-bandwidth about 1 MHz, slew rate 0.3 V/µs: fine for audio and sensors, slow for fast edges.',
      'Inputs and output work down to 0 V but not up to VCC: both stay about 1.5 V below the supply.', 'The output sources about 30 mA and sinks about 20 mA.',
      'Non-inverting gain = 1 + Rf / Rg. Unused op-amp: connect it as a follower with IN+ at mid-supply.'],
  }),
  sevenseg: () => {
    const seg = { G: 'Segment g (middle)', F: 'Segment f (top left)', A: 'Segment a (top)', B: 'Segment b (top right)', E: 'Segment e (bottom left)', D: 'Segment d (bottom)', C: 'Segment c (bottom right)', DP: 'Decimal point' };
    const names = PARTS.sevenseg.pinNames;
    // lab pin order: top row (pins 10…6, left to right) then bottom row (pins 1…5); datasheet number from the position
    const pins = names.map((nm, i) => {
      const n = i >= 5 ? i - 4 : 10 - i;
      return nm === 'CC' ? P(n, `CC${n}`, 'CC', 'ground', `Common cathode (pins 3 and 8 are joined inside): to GND.`)
        : P(n, nm, nm.toLowerCase(), 'input', `${seg[nm]} anode: HIGH through its own resistor (≈ ${fmtR(ledR(5, LEDS.red.Vf))} from 5 V) lights it.`);
    });
    return {
      title: '7-segment display', subtitle: 'Common cathode · red · 10 pins', package: '7seg10', symbol: 'sevenseg', pins,
      draw: { segs: { a: 'A', b: 'B', c: 'C', d: 'D', e: 'E', f: 'F', g: 'G', dp: 'DP' } },
      notes: ['Eight LEDs (a–g and the decimal point) sharing a cathode. Each segment needs its own resistor — one shared resistor makes the brightness change with the digit.',
        `Each segment is a red LED: ≈ ${LEDS.red.Vf} V, 10–20 mA.`, 'Pin 1 is bottom left seen from the front; pins 1–5 run along the bottom, 6–10 along the top from right to left.'],
    };
  },
  lamp: () => ({
    title: 'Incandescent bulb', subtitle: '6 V 100 mA miniature lamp', package: 'lamp', symbol: 'lamp',
    pins: [P(1, '1', '1', 'passive', either('Contact 1')), P(2, '2', '2', 'passive', either('Contact 2'))],
    notes: ['The tungsten filament is about 4 Ω cold and 60 Ω hot: switching on draws a surge of over 1 A for a few milliseconds.', 'Above about 7 V the filament melts.'],
  }),
  motor: () => ({
    title: 'DC motor', subtitle: 'Brushed hobby motor · 3 Ω winding', package: 'motor', symbol: 'motor',
    pins: [P(1, '+', '+', 'motor', 'Terminal +, next to the red dot: positive here spins it forward.'), P(2, '−', '−', 'motor', 'Terminal −: swap the two leads to reverse it.')],
    notes: ['About 9000 rpm at 6 V. Stall current is about 2 A at 6 V (V ÷ 3 Ω): never drive it from a microcontroller pin.',
      'Switch it with a transistor or MOSFET and put a diode across it (cathode to +): the brushes make spikes.', 'A 100 nF capacitor across the terminals reduces electrical noise.'],
  }),
  buzzer: () => ({
    title: 'Active buzzer', subtitle: '3–6 V · 2.4 kHz · polarised', package: 'buzzer', symbol: 'buzzer',
    pins: [P(1, '+', '+', 'power', 'Positive, the longer leg (marked + on top).'), P(2, '−', '−', 'ground', 'Negative, the shorter leg: to GND.')],
    notes: ['It has its own oscillator: a steady DC voltage makes it beep at about 2.4 kHz.', 'Draws about 25–30 mA at 5 V: a pin can just drive it, a transistor is kinder.'],
  }),
  piezo: () => ({
    title: 'Piezo speaker', subtitle: 'Passive transducer', package: 'piezo', symbol: 'piezo',
    pins: [P(1, '1', '1', 'passive', either('Lead 1')), P(2, '2', '2', 'passive', either('Lead 2'))],
    notes: ['A piezo disc only moves when the voltage changes: drive it with a square wave (tone()) at 100 Hz – 10 kHz.', 'It behaves like a ~20 nF capacitor, so it draws almost no current at low frequencies.'],
  }),
  speaker: () => ({
    title: 'Speaker 8 Ω', subtitle: '0.5 W dynamic speaker', package: 'speaker', symbol: 'speaker',
    pins: [P(1, '+', '+', 'motor', 'Terminal + (red mark).'), P(2, '−', '−', 'motor', 'Terminal −.')],
    notes: ['Only 8 Ω: 5 V across it would be 625 mA and 3 W. Drive it through a transistor or an amplifier, with a series resistor or capacitor.',
      'Polarity only matters when using two speakers together (keep them in phase).'],
  }),
  testpoint: () => ({
    title: 'Test point', subtitle: 'Labelled probe pin', package: 'testpoint', symbol: 'testpoint',
    pins: [P(1, 'TP', 'TP', 'passive', 'Probe point: the mission checks the voltage here.')],
    notes: ['Clip the multimeter or scope probe here to measure the node.'],
  }),
  psu: p => ({
    title: 'Bench power supply', subtitle: '0–15 V adjustable · current limit to 2 A', package: 'psu', symbol: 'psu',
    pins: [P(1, '+', '+', 'power', 'Positive output (red terminal).'), P(2, '−', '−', 'ground', 'Negative output (black terminal): your circuit’s ground.')],
    draw: { V: p.V, I: p.I },
    notes: [`Set to ${(+p.V).toFixed(1)} V with a ${(+p.I).toFixed(2)} A limit.`, 'In constant-current mode (CC light on) it lowers the voltage to stop the current rising past the limit: a fast way to find short circuits safely.'],
  }),
};

function bjt(p, pol) {
  const f = BJT_FACTS[p.model], npn = pol > 0, order = BJTS[p.model].pins;
  const desc = {
    E: [npn ? 'ground' : 'power', npn ? 'Emitter: to GND when used as a low-side switch.' : 'Emitter: to the + supply when used as a high-side switch.'],
    B: ['input', npn ? `Base: drive it through a resistor (≈ ${f.rb} from a 5 V pin); about 0.7 V above the emitter turns it on.` : `Base: pull it about 0.7 V below the emitter through a resistor (≈ ${f.rb}) to turn it on.`],
    C: ['output', `Collector: the load connects here (up to ${f.ic}, ${f.vce}).`],
  };
  return {
    title: p.model, subtitle: `${npn ? 'NPN' : 'PNP'} bipolar transistor · TO-92`, package: 'to92', symbol: npn ? 'npn' : 'pnp',
    pins: order.map((id, i) => P(i + 1, id, id, ...desc[id])),
    draw: { text: p.model.replace('2N', '') },
    notes: [`${f.vce} and ${f.ic} maximum, ${f.pd} dissipation, current gain hFE ${f.hfe}.`,
      npn ? 'As a switch: emitter to GND, load between + and the collector, base resistor from the control pin.' : 'As a high-side switch: emitter to +, load from the collector to GND; pulling the base LOW turns it on.',
      'Fully on it drops about 0.2 V collector to emitter. Give the base about 1/10 of the load current.',
      `Leads ${order.join(', ')} from left to right with the flat face towards you.` + (order[0] === 'C' ? ' Careful: the 2N3904 and 2N2222 are the other way round (E, B, C).' : '')],
  };
}
function fet(p) {
  const m = FETS[p.model], f = FET_FACTS[p.model], n = m.pol > 0, big = m.pkg === 'TO220';
  const desc = {
    S: n ? 'Source: to GND when used as a low-side switch.' : 'Source: to the + supply when used as a high-side switch.',
    G: f.gate,
    D: `Drain: the load connects here (up to ${f.id}, ${f.vds}).${big ? ' Also the metal tab.' : ''}`,
  };
  const kinds = { S: n ? 'ground' : 'power', G: 'input', D: 'output' };
  return {
    title: p.model, subtitle: `${n ? 'N' : 'P'}-channel MOSFET · ${big ? 'TO-220' : 'TO-92'}`, package: big ? 'to220' : 'to92', symbol: n ? 'nmos' : 'pmos',
    pins: m.pins.map((id, i) => P(i + 1, id, id, kinds[id], desc[id])),
    draw: { text: p.model, tab: big ? 'Drain' : null },
    notes: [`${f.vds}, ${f.id}. On-resistance ${f.ron}. Threshold VGS(th) ${f.vth}.`, `Gate–source maximum ${f.vgs}: beyond that the thin gate oxide punches through.`,
      'Inside there is a body diode from source to drain (drain to source for P-channel): it conducts backwards.',
      `Leads ${m.pins.join(', ')} from left to right ${big ? 'looking at the printed front, tab at the back' : 'with the flat face towards you'}.`, ...(big ? [`Dissipation ${f.pd}.`] : [])],
  };
}

for (const [k, b] of Object.entries(BATTS)) {
  B['bat' + k] = () => ({
    title: b.name, subtitle: `${b.V} V · ${b.r} Ω internal resistance`, package: 'battery', symbol: 'battery',
    pins: [P(1, '+', '+', 'power', b.look === 'nine' ? 'Positive: the smaller, round snap terminal (red lead).' : 'Positive terminal (red lead).'),
      P(2, '−', '−', 'ground', b.look === 'nine' ? 'Negative: the larger, hexagonal snap terminal (black lead). Your circuit’s ground.' : 'Negative terminal (black lead): your circuit’s ground.')],
    draw: { look: b.look, cells: b.cells || 1, V: b.V },
    notes: [
      `The internal ${b.r} Ω means the voltage sags by ${b.r} V for every amp drawn.`,
      { nine: 'About 500 mAh: fine for small circuits, weak for motors.', aa: `${b.cells} cells in series: about 2000 mAh, good for motors and LEDs.`, coin: 'About 220 mAh but only a few mA: a coin cell cannot drive motors or bright LEDs.' }[b.look],
      'Never short the terminals: the wire and the battery get hot fast.',
    ],
  });
}
for (const t of Object.keys(HC)) {
  B[t] = () => {
    const def = PARTS[t];
    return {
      title: def.label, subtitle: `${HC[t].what} · DIP-14`, package: 'dip14', symbol: 'gates', pins: hcPins(HC[t].gates),
      gates: HC[t].gates, draw: { label: def.label }, notes: HC_NOTES,
    };
  };
}

// Pinout of an Electronics Lab part, or null for an unknown type.
export function partPinout(type, props = {}) {
  const def = PARTS[type], build = B[type];
  if (!def || !build) return null;
  const p = { ...(def.props || {}), ...props };
  const po = build(p);
  const pins = po.pins.map((pin, index) => ({ ...pin, index }));
  return {
    source: 'part', type, props: p, desc: def.desc || '', notes: [], draw: {}, ...po,
    pins: pins.sort((a, b) => a.n - b.n),
  };
}
