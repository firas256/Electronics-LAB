// Basic parts: ¼ W resistor, electrolytic capacitor (polarity, voltage rating, ESR), 1N4007 / 1N5819 diode.
// Failures change the circuit: a burnt resistor opens, a shorted diode conducts both ways, a vented capacitor opens.
import { clamp, fin, fV, fA, fW, keep, handles, setEl, vd, cur, flag, damage, stress, heat, meanAvg } from './util.js';

// ¼ W carbon/metal-film resistor, one R element between its pins: the circuit carries a PWM pin's duty and the logic
// layer traces signals through exactly one resistor (an LED fading behind its 220 Ω, a 1 kΩ protection resistor), so
// there must be no hidden node in the middle. Heating: the film sits ~340 °C/W above the air (rated 0.25 W at 70 °C,
// 155 °C maximum) with a heat capacity of ~0.06 J/K (a 20 s time constant). Above its rating it gets very hot; once the
// film passes ~400 °C it burns open — after a few seconds at 10 W, in about 0.2 s at 100 W, never at 1 W.
const RES = { rth: 340, tau: 20, burnC: 400, open: 1e12 };
const resistor = {
  init(dev) { dev.state.R = fin(dev.props.R ?? 220) || 220; dev.state.tempC ??= 25; },
  build(dev, E) {
    keep(dev, E, { r: E.R('1', '2', dev.state.dead ? RES.open : dev.state.R) });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
    // fed from a PWM pin the circuit gives the ON-phase current: heating follows the average power
    const duty = S.duty ? S.duty(h.r) : 1;
    st.i = cur(S, h.r) * duty; st.v = vd(S, '1', '2'); st.p = S.p(h.r) * duty;
    if (dev.status.damaged) return;
    heat(st, st.p, dt, RES.rth, RES.tau);
    flag(dev, ctx, 'hot', st.p > 0.25, `The resistor dissipates ${fW(st.p)}, more than its ¼ W rating: it gets very hot.`, 'Use a bigger resistance or a resistor rated for more power (P = V²/R).', '1');
    if (st.tempC > RES.burnC) {
      damage(dev, ctx, `The ${fOhm(st.R)} resistor burnt open: ${fW(st.p)} in a ¼ W part overheated it until the film burnt through. It no longer conducts.`, `Check the value: P = V² / R must stay below 0.25 W (here ${fW(st.p)}). Replace the resistor.`, '1');
      setEl(dev, 'r', { ohms: RES.open }, ctx);
    }
  },
  step(dev, dt, ctx) {
    const R = fin(dev.props.R ?? 220) || 220;
    if (R !== dev.state.R) { dev.state.R = R; if (!dev.state.dead) setEl(dev, 'r', { ohms: R }, ctx); }
  },
  info(dev) {
    const st = dev.state, rows = [['Resistance', dev.status.damaged ? `${fOhm(st.R)} (burnt open)` : fOhm(st.R)], ['Voltage', fV(st.v || 0)], ['Current', fA(st.i || 0)], ['Power', `${fW(st.p || 0)} of 250 mW`]];
    if ((st.tempC ?? 25) > 60) rows.push(['Temperature', `${Math.round(st.tempC)} °C`]);
    return rows;
  },
};
const fOhm = R => (R >= 1e6 ? `${+(R / 1e6).toFixed(2)} MΩ` : R >= 1000 ? `${+(R / 1000).toFixed(2)} kΩ` : `${+(+R).toFixed(2)} Ω`);

// ESR of a general-purpose electrolytic: roughly 0.08 Ω at 1000 µF, higher for small values.
const esrOf = C => clamp(0.08 * Math.sqrt(1e-3 / Math.max(C, 1e-7)), 0.02, 3);
const capacitor = {
  init(dev) { dev.state.C = fin(dev.props.C ?? 470e-6) || 470e-6; },
  build(dev, E) {
    const st = dev.state, m = E.node('m');
    keep(dev, E, { c: E.C('+', m, st.C, esrOf(st.C)), ok: E.SW(m, '-', !st.dead, 1e-3) });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001, rating = fin(dev.props.V ?? 16) || 16;
    st.v = vd(S, '+', '-'); st.i = cur(S, h.c);
    if (dev.status.damaged) return;
    flag(dev, ctx, 'rev', st.v < -0.5, `The capacitor is reversed (${fV(st.v)}): electrolytics heat up and can burst when connected backwards.`, 'Turn it round: the stripe (−) goes to GND, the long leg (+) to the positive side.', '-');
    flag(dev, ctx, 'overV', st.v > rating, `${fV(st.v)} across a ${rating} V capacitor.`, `Use a capacitor rated at least ${Math.ceil(st.v * 1.25)} V.`, '+');
    if (stress(dev, 'pop', st.v < -1.5 || st.v > rating * 1.3, dt, 2)) {
      damage(dev, ctx, st.v < 0 ? 'The reversed capacitor overheated and vented (popped).' : `The capacitor vented: ${fV(st.v)} is far above its ${rating} V rating.`, 'Mind the polarity and use a capacitor rated above the supply voltage.', st.v < 0 ? '-' : '+');
      setEl(dev, 'ok', { on: false }, ctx);
    }
  },
  step(dev, dt, ctx) {
    const C = fin(dev.props.C ?? 470e-6) || 470e-6;
    if (C !== dev.state.C) { dev.state.C = C; setEl(dev, 'c', { farads: C, esr: esrOf(C) }, ctx); }
  },
  info(dev) {
    const st = dev.state, e = 0.5 * st.C * (st.v || 0) ** 2;
    return [['Capacitance', `${Math.round(st.C * 1e6)} µF / ${dev.props.V ?? 16} V`], ['Voltage', fV(st.v || 0)], ['Current', fA(st.i || 0)], ['Stored energy', e < 1 ? `${(e * 1000).toFixed(1)} mJ` : `${e.toFixed(2)} J`]];
  },
};

// 1N4007: IF(AV) 1 A, IFSM 30 A, 1000 V. 1N5819 Schottky: IF(AV) 1 A, IFSM 25 A, 40 V, lower drop. The 1 A is an
// average (heating) rating: it is compared with the current averaged over ~1 s (PWM duty included), so a flyback
// or inrush spike well inside the surge rating is not an overload. Diodes usually fail short.
const DIODES = { '1N4007': { model: 'si', amps: 1, vr: 1000 }, '1N5819': { model: 'schottky', amps: 1, vr: 40 } };
const diode = {
  build(dev, E) {
    const d = DIODES[dev.props.model] || DIODES['1N4007'];
    keep(dev, E, { d: E.D('A', 'K', d.model), short: E.SW('A', 'K', !!dev.state.dead, 0.05) });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001, d = DIODES[dev.props.model] || DIODES['1N4007'];
    st.i = cur(S, h.d) + cur(S, h.short); st.v = vd(S, 'A', 'K');
    st.iav = meanAvg(st, 'i', Math.abs(st.i) * (S.duty ? S.duty(h.d) : 1), dt, 1);
    if (dev.status.damaged) return;
    flag(dev, ctx, 'over', st.iav > d.amps, `More than the ${dev.props.model || '1N4007'}'s ${d.amps} A average rating has been flowing through it for about a second (${fA(Math.abs(st.i))} now), so it overheats.`, 'Use a bigger diode (e.g. 1N5408, 3 A).', 'A');
    const fail = stress(dev, 'burn', st.i > d.amps * 3, dt, 0.5) || stress(dev, 'vr', -st.v > d.vr, dt, 0.01);
    if (fail) {
      damage(dev, ctx, st.v < 0 ? `${fV(-st.v)} in reverse broke down the ${dev.props.model || '1N4007'} (rated ${d.vr} V): it is now shorted.` : `The diode overheated at ${fA(st.i)} and failed shorted.`, 'Use a diode rated for the current and voltage.', 'A');
      setEl(dev, 'short', { on: true }, ctx);
    }
  },
  info: dev => [['Type', dev.props.model || '1N4007'], ['Forward voltage', fV(dev.state.v || 0)], ['Current', fA(dev.state.i || 0)]],
};

export const BASIC = { resistor, capacitor, diode };
