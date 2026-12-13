// The component catalog: every part the player can take, with search keywords.
import { PARTS, LEDS, DIODES, FETS, BJTS, RVALS, CVALS_CER, CVALS_EL, LVALS, fmtR, fmtC, fmt } from '../sim/parts.js';

export const GROUPS = ['Wires', 'Power', 'Passives', 'Lights', 'Semiconductors', 'Switches', 'Sensors', 'Chips', 'Sound & motion'];

const E = (type, props, name, group, kw, extra = {}) => ({ key: type + ':' + JSON.stringify(props), type, props, name, group, kw, ...extra });
const ledKw = { red: 'red', orange: 'orange amber', yellow: 'yellow', green: 'green', blue: 'blue', white: 'white' };

export const CATALOG = [
  E('wire', {}, 'Jumper wire', 'Wires', 'wire jumper cable connect link lead'),
  E('bat9V', {}, '9 V battery', 'Power', 'battery 9v pp3 cell power source'),
  E('bat4xAA', {}, '4×AA pack · 6 V', 'Power', 'battery aa pack 6v cells holder power'),
  E('bat3xAA', {}, '3×AA pack · 4.5 V', 'Power', 'battery aa pack 4.5v cells holder power'),
  E('bat2xAA', {}, '2×AA pack · 3 V', 'Power', 'battery aa pack 3v cells holder power'),
  E('batCR2032', {}, 'CR2032 coin cell · 3 V', 'Power', 'battery coin cell button 3v cr2032 lithium'),
  E('psu', { V: 5, I: 0.5 }, 'Bench power supply', 'Power', 'power supply psu bench adjustable lab voltage current limit'),
  E('resistor', { R: 1000 }, 'Resistor', 'Passives', 'resistor ohm r carbon film current limit', { vk: 'R', quick: [100, 220, 330, 470, 1000, 2200, 4700, 10000, 47000, 100000] }),
  E('pot', { R: 10000 }, 'Potentiometer', 'Passives', 'potentiometer pot trimmer variable resistor knob rheostat', { vk: 'R', quick: [1000, 10000, 50000, 100000] }),
  E('ceramic', { C: 100e-9 }, 'Ceramic capacitor', 'Passives', 'capacitor cap ceramic disc nf pf non polarised decoupling', { vk: 'C', quick: [10e-9, 100e-9, 1e-6] }),
  E('elcap', { C: 100e-6, Vr: 16 }, 'Electrolytic capacitor', 'Passives', 'capacitor cap electrolytic uf polarised polarized can', { vk: 'C', quick: [1e-6, 10e-6, 100e-6, 470e-6, 1000e-6] }),
  E('inductor', { L: 10e-3 }, 'Inductor', 'Passives', 'inductor coil choke henry mh uh', { vk: 'L', quick: LVALS }),
  ...Object.keys(LEDS).map(k => E('led', { color: k }, `${LEDS[k].name} LED`, 'Lights', `led light emitting diode 5mm ${ledKw[k]}`)),
  E('rgbled', {}, 'RGB LED', 'Lights', 'rgb led common cathode colour color red green blue'),
  E('lamp', {}, 'Incandescent bulb', 'Lights', 'lamp bulb incandescent filament tungsten light'),
  E('sevenseg', {}, '7-segment display', 'Lights', '7 seven segment display digit number led'),
  ...Object.keys(DIODES).map(k => E('diode', { model: k }, `${k} diode`, 'Semiconductors',
    `diode ${k.toLowerCase()} ${DIODES[k].desc.toLowerCase()} ${k.startsWith('Zener') ? 'zener regulator reference' : k === '1N5819' ? 'schottky' : k === '1N4007' ? 'rectifier flyback' : 'signal switching'}`)),
  ...Object.keys(BJTS).map(k => E(BJTS[k].pol > 0 ? 'npn' : 'pnp', { model: k }, `${k} ${BJTS[k].pol > 0 ? 'NPN' : 'PNP'} transistor`, 'Semiconductors',
    `transistor bjt bipolar ${BJTS[k].pol > 0 ? 'npn' : 'pnp'} ${k.toLowerCase()} amplifier switch to92 ${BJTS[k].pins.join('').toLowerCase()}`)),
  ...Object.keys(FETS).map(k => E(FETS[k].pol > 0 ? 'nmos' : 'pmos', { model: k }, `${k} ${FETS[k].pol > 0 ? 'N' : 'P'}-channel MOSFET`, 'Semiconductors',
    `mosfet fet transistor ${FETS[k].pol > 0 ? 'n-channel nmos n channel' : 'p-channel pmos p channel high side'} ${k.toLowerCase()} ${FETS[k].pkg === 'TO220' ? 'power to220' : 'small to92'} gate`)),
  E('button', { cap: '#d33a2c' }, 'Push button', 'Switches', 'button push tactile switch momentary press'),
  E('slide', {}, 'Slide switch', 'Switches', 'slide switch spdt toggle selector'),
  E('relay', {}, 'Relay 5 V', 'Switches', 'relay coil spdt electromechanical switch 5v'),
  E('ldr', {}, 'Photoresistor (LDR)', 'Sensors', 'ldr photoresistor light sensor dependent resistor photocell cds'),
  E('ntc', {}, 'Thermistor (NTC)', 'Sensors', 'ntc thermistor temperature sensor 10k'),
  E('ne555', {}, '555 timer', 'Chips', 'ne555 555 timer oscillator astable monostable chip ic dip8'),
  E('hc00', {}, '74HC00 quad NAND', 'Chips', '74hc00 nand gate logic chip ic'),
  E('hc02', {}, '74HC02 quad NOR', 'Chips', '74hc02 nor gate logic chip ic'),
  E('hc04', {}, '74HC04 hex inverter', 'Chips', '74hc04 not inverter gate logic chip ic'),
  E('hc08', {}, '74HC08 quad AND', 'Chips', '74hc08 and gate logic chip ic'),
  E('hc32', {}, '74HC32 quad OR', 'Chips', '74hc32 or gate logic chip ic'),
  E('hc86', {}, '74HC86 quad XOR', 'Chips', '74hc86 xor exclusive gate logic chip ic'),
  E('cd4017', {}, '4017 decade counter', 'Chips', 'cd4017 4017 counter decade johnson chaser divider chip ic'),
  E('hc595', {}, '74HC595 shift register', 'Chips', '74hc595 595 shift register serial parallel latch output expander sipo 8 bit chip ic logic spi'),
  E('lm393', {}, 'LM393 comparator', 'Chips', 'lm393 comparator dual open collector chip ic analog'),
  E('lm358', {}, 'LM358 op-amp', 'Chips', 'lm358 op amp opamp operational amplifier dual chip ic analog'),
  E('reg7805', {}, '7805 regulator', 'Chips', '7805 regulator voltage 5v linear lm7805 to220'),
  E('lm317', {}, 'LM317 adjustable regulator', 'Chips', 'lm317 317 lm317t adjustable variable regulator voltage linear to220 power supply'),
  E('l293d', {}, 'L293D motor driver', 'Chips', 'l293d l293 293 motor driver h bridge hbridge dual dc motor stepper chip ic'),
  E('uln2003', {}, 'ULN2003 Darlington array', 'Chips', 'uln2003 uln2003a 2003 darlington transistor array driver sink relay stepper motor solenoid chip ic'),
  E('buzzer', {}, 'Active buzzer', 'Sound & motion', 'buzzer beeper active sound alarm'),
  E('piezo', {}, 'Piezo speaker', 'Sound & motion', 'piezo speaker passive transducer tone sound'),
  E('speaker', {}, 'Speaker 8 Ω', 'Sound & motion', 'speaker loudspeaker 8 ohm sound audio'),
  E('motor', {}, 'DC motor', 'Sound & motion', 'motor dc hobby spin fan rotation'),
];

// one short line under each catalog name: what the part is for, never the name again or a pin list
const SUB = {
  wire: 'Connects any two holes', psu: 'Adjustable 0–15 V with a current limit',
  rgbled: 'Common cathode · one leg per colour', lamp: '6 V 100 mA · glows from its hot filament', sevenseg: 'Common cathode · shows one digit',
  button: 'Momentary push switch · 50 mA', slide: 'Switches its middle pin to A or B', relay: '5 V coil · switches 10 A contacts',
  ldr: '~10 kΩ in room light, ~1 MΩ in the dark', ntc: '10 kΩ at 25 °C, less when warmer',
  ne555: 'Timer and oscillator · 4.5–16 V', cd4017: 'Counts pulses: one of 10 outputs HIGH', hc595: '8 outputs from 3 pins · with a latch',
  hc00: 'Four 2-input NAND gates', hc02: 'Four 2-input NOR gates', hc04: 'Six NOT gates', hc08: 'Four 2-input AND gates', hc32: 'Four 2-input OR gates', hc86: 'Four 2-input XOR gates',
  lm393: 'Dual comparator · open-collector outputs', lm358: 'Dual op-amp · runs from one supply', reg7805: 'Fixed 5 V, 1.5 A · needs 7 V or more in',
  lm317: 'Set 1.25–37 V with two resistors · 1.5 A', l293d: 'Runs 2 DC motors both ways · 600 mA', uln2003: '7 switches to ground · 500 mA each',
  buzzer: 'Beeps at 2.4 kHz on 3–6 V DC', piezo: 'Plays a tone from a square wave', speaker: '8 Ω, 0.5 W · needs a driver', motor: 'About 9000 rpm at 6 V · 3 Ω',
};
// value text for an entry (shown under the name)
export function entryValue(e) {
  const def = PARTS[e.type];
  const c = { type: e.type, props: { ...(def.props || {}), ...e.props }, state: {} };
  if (e.vk) return def.value ? def.value(c) : '';
  if (SUB[e.type]) return SUB[e.type];
  if (e.type === 'led') return `5 mm · about ${LEDS[c.props.color].Vf} V at 20 mA`;
  const model = c.props.model && (DIODES[c.props.model] || BJTS[c.props.model] || FETS[c.props.model]);
  if (model) return model.desc;
  if (def.batt) return `${def.batt.V} V · ${def.batt.r} Ω internal resistance`;
  return (def.desc || '').split(/\.\s|\s·\s|!|:/)[0];
}

// ---------- value search: "330", "4k7", "10 kΩ", "100uF", "100n", "10mH" ----------
const PFX = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };
export function parseValue(q) {
  const s = q.trim().replace(/\s+/g, '').replace(/ohms?|Ω/gi, 'r');
  let m = s.match(/^(\d+)([pnuµmkKMG])(\d+)([fFhH]?)$/); // 4k7 style
  if (m) return { v: parseFloat(`${m[1]}.${m[3]}`) * PFX[m[2]], unit: unitOf(m[4], m[2]) };
  m = s.match(/^(\d+(?:\.\d+)?)([pnuµmkKMG]?)([fFhHrR]?)$/);
  if (!m) return null;
  const mult = m[2] ? PFX[m[2]] : 1;
  return { v: parseFloat(m[1]) * mult, unit: unitOf(m[3], m[2]) };
}
function unitOf(u, p) {
  if (/[fF]/.test(u)) return 'F';
  if (/[hH]/.test(u)) return 'H';
  if (/[rR]/.test(u)) return 'R';
  if (p && 'pnuµ'.includes(p)) return 'F'; // 100n, 10u, 22p are capacitors
  return 'R';
}
const nearest = (opts, v) => opts.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));

function valueHits(q) {
  const pv = parseValue(q);
  if (!pv || !(pv.v > 0)) return [];
  const out = [];
  if (pv.unit === 'R' && pv.v >= 1 && pv.v <= 1e8) {
    const R = nearest(RVALS, pv.v);
    out.push(E('resistor', { R }, `Resistor ${fmtR(R)}`, 'Passives', '', { vk: 'R', exactValue: true }));
    const potR = [1000, 5000, 10000, 50000, 100000, 1e6];
    if (potR.includes(R)) out.push(E('pot', { R }, `Potentiometer ${fmtR(R)}`, 'Passives', '', { vk: 'R', exactValue: true }));
  }
  if (pv.unit === 'F') {
    const v = pv.v;
    if (v < 1e-6 + 1e-12) { const C = nearest(CVALS_CER, v); out.push(E('ceramic', { C }, `Ceramic capacitor ${fmtC(C)}`, 'Passives', '', { vk: 'C', exactValue: true })); }
    if (v >= 1e-6 - 1e-12) { const C = nearest(CVALS_EL, v); out.push(E('elcap', { C, Vr: 16 }, `Electrolytic capacitor ${fmtC(C)}`, 'Passives', '', { vk: 'C', exactValue: true })); }
  }
  if (pv.unit === 'H') { const L = nearest(LVALS, pv.v); out.push(E('inductor', { L }, `Inductor ${fmt(L, 'H').replace(' ', '')}`, 'Passives', '', { vk: 'L', exactValue: true })); }
  return out;
}

// ranked search over the catalog
export function searchCatalog(query) {
  const q = query.trim().toLowerCase();
  if (!q) return CATALOG;
  const toks = q.split(/[\s,]+/).filter(Boolean);
  const scored = [];
  for (const e of CATALOG) {
    const name = e.name.toLowerCase(), hay = `${name} ${e.kw} ${e.group.toLowerCase()} ${e.props.model ? String(e.props.model).toLowerCase() : ''}`;
    let s = 0, all = true;
    for (const t of toks) {
      if (name.startsWith(t)) s += 6;
      else if (name.includes(t)) s += 4;
      else if (hay.split(/\s+/).some(w => w.startsWith(t))) s += 3;
      else if (hay.includes(t)) s += 1;
      else all = false;
    }
    if (all && s) scored.push([s, e]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  const vh = valueHits(query);
  const seen = new Set(vh.map(e => e.key));
  const named = scored.map(x => x[1]).filter(e => !seen.has(e.key));
  // a part number such as 555, 4017 or 7805 beats reading the query as a resistor value
  const exact = named.filter(e => `${e.name} ${e.kw}`.toLowerCase().split(/[\s·]+/).includes(q));
  return exact.length ? [...exact, ...vh, ...named.filter(e => !exact.includes(e))] : [...vh, ...named];
}
