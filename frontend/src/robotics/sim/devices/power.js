// Power sources and converters: batteries (open-circuit voltage vs state of charge + internal resistance, charge
// counted in step()), the TP4056 charger with its DW01 protection, LM2596 / MT3608 / UBEC switching regulators
// (efficiency from their real losses, so the input current is honest), the AMS1117 linear regulator (dropout and
// heat), the 5 V mains supply, the bench supply (CV/CC) and the rocker switch.
import {
  clamp, fin, lerpTable, fV, fA, fW, fC, fPct, keep, handles, setEl, vd, cur, flag, damage, stress, heat, rmsAvg,
} from './util.js';

// ---------------------------------------------------------------------------------------------------------------
// Batteries. Per-cell open-circuit voltage tables (resting voltage vs state of charge, 0…1). A Li-ion cell called
// "empty" (0 %, 3.0 V at rest) still holds a few % on the steep knee below: kept discharging it falls to 2.4 V (where a
// DW01 protection cuts it off) and on towards 2.0 V, where it is damaged for good.
const LI_FLOOR = -0.04;
const OCV = {
  liion: [[LI_FLOOR, 2.0], [-0.03, 2.4], [-0.015, 2.75], [0, 3.0], [0.03, 3.25], [0.08, 3.45], [0.15, 3.58], [0.25, 3.66], [0.4, 3.74], [0.55, 3.82], [0.7, 3.93], [0.85, 4.05], [0.95, 4.14], [1, 4.2]],
  alkaline: [[0, 0.95], [0.05, 1.08], [0.15, 1.17], [0.3, 1.24], [0.5, 1.3], [0.7, 1.37], [0.85, 1.45], [0.95, 1.53], [1, 1.6]],
};
const BATTERY = {
  battery_9v: { chem: 'alkaline', cells: 6, mAh: 500, r: 1.7, maxA: 0.8, fresh: 1, name: '9 V battery' },
  battery_aa4: { chem: 'alkaline', cells: 4, mAh: 2000, r: 0.6, maxA: 3, fresh: 1, name: '4 × AA pack' },
  cell_18650: { chem: 'liion', cells: 1, mAh: 2600, r: 0.07, maxA: 10, name: '18650 cell' },
  pack_18650_2s: { chem: 'liion', cells: 2, mAh: 2600, r: 0.14, maxA: 10, name: '2S 18650 pack' },
  lipo_2s: { chem: 'liion', cells: 2, mAh: 2200, r: 0.02, maxA: 55, name: '2S LiPo' },
  lipo_3s: { chem: 'liion', cells: 3, mAh: 2200, r: 0.03, maxA: 55, name: '3S LiPo' },
};
function battery(type) {
  const B = BATTERY[type], li = B.chem === 'liion', floor = li ? LI_FLOOR : 0;
  const ocv = soc => B.cells * lerpTable(OCV[B.chem], soc);
  // internal resistance rises towards empty (and for alkaline cells as they are used)
  const rint = soc => B.r * (1 + (li ? 1.2 : 3) * (1 - soc) ** 3);
  return {
    init(dev) {
      const soc = Number.isFinite(dev.state.soc) ? dev.state.soc : clamp(fin(dev.props.charge ?? B.fresh ?? 0.9), floor, 1);   // a power cycle keeps the charge
      Object.assign(dev.state, { soc, charge: dev.props.charge, i: 0, v: ocv(soc), ocv: ocv(soc), r: rint(soc), tempC: 25, emptyT: 0 });
    },
    build(dev, E) {
      const st = dev.state;
      keep(dev, E, { src: E.V('+', '-', ocv(st.soc), rint(st.soc)) });
    },
    after(dev, S, ctx) {
      const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
      st.i = cur(S, h.src); st.v = vd(S, '+', '-');
      dev.status.powered = st.v > 0.5;
      if (dev.status.damaged) return;
      const ia = Math.abs(st.i);
      heat(st, st.i * st.i * st.r, dt, li ? 12 : 25, 60);
      if (li) {
        // a capacitor charging at switch-on draws tens of amps for a millisecond: only a current that lasts is a short
        st.overT = st.i > B.maxA ? (st.overT || 0) + dt : 0;
        flag(dev, ctx, 'short', st.overT >= 0.02, `${fA(st.i)} from the ${B.name}: that is a short circuit or a far too big load. A real Li-ion/LiPo can get hot enough to catch fire.`, 'Disconnect it now and check the wiring for a short (+ touching −). Add a fuse.', '+');
        if (stress(dev, 'shortD', st.i > B.maxA, dt, 1)) damage(dev, ctx, `The ${B.name} was shorted (${fA(st.i)}) and overheated — in real life this is a fire risk.`, 'Always add a fuse or a protection board, and double-check + and − before connecting.', '+');
        const vcell = st.v / B.cells;
        flag(dev, ctx, 'low', st.i > 0.01 && vcell < 3.2 && vcell > 0.5, `The ${B.name} is almost empty (${fV(vcell)} per cell under load).`, 'Recharge it now: below about 2.5 V per cell a Li-ion cell loses capacity for good.', '+');
        st.emptyT = st.soc <= floor + 1e-4 && st.i > 0.005 ? st.emptyT + dt : 0;
        if (st.emptyT > 5) damage(dev, ctx, `The ${B.name} was drained down to 2 V per cell and is now damaged (it may swell).`, 'Use a protection board (TP4056 with DW01, a BMS) or a low-voltage cut-off, and recharge earlier.', '+');
        flag(dev, ctx, 'over', st.i < -0.01 && st.v / B.cells > 4.25, `The ${B.name} is being charged above 4.2 V per cell.`, 'Charge Li-ion/LiPo only with a proper charger (TP4056 for one cell, a balance charger for packs).', '+');
      } else {
        const irms = rmsAvg(st, 'bat', ia, dt, 1);                   // a motor's start-up surge is fine; a steady overload is not
        flag(dev, ctx, 'heavy', irms > B.maxA, `${fA(ia)} for a second and more is a lot for ${B.name === '9 V battery' ? 'a 9 V battery' : 'AA cells'}: the voltage collapses and the cells get hot.`, B.name === '9 V battery' ? 'Power motors and servos from 4 × AA, a Li-ion pack or a supply; keep the 9 V battery for small loads.' : 'Use a Li-ion pack or a supply for big loads.', '+');
        flag(dev, ctx, 'charge', st.i < -0.01, `Current is being pushed into the ${B.name}: alkaline cells are not rechargeable and can leak.`, 'Do not connect a supply or charger to alkaline batteries.', '+');
        flag(dev, ctx, 'flat', st.soc < 0.05 && ia > 0.005, `The ${B.name} is flat.`, 'Replace the batteries.', '+', 'info');
      }
    },
    step(dev, dt, ctx) {
      const st = dev.state;
      if (dev.props.charge !== st.charge) { st.charge = dev.props.charge; st.soc = clamp(fin(dev.props.charge), floor, 1); }   // edited in the inspector
      else st.soc = clamp(st.soc - st.i * dt / (B.mAh * 3.6) * (st.i < 0 ? 0.97 : 1), floor, 1);
      const v = ocv(st.soc), r = rint(st.soc);
      // update the source only when it moved noticeably (each change costs a re-solve)
      if (Math.abs(v - st.ocv) > 0.002 || Math.abs(r - st.r) > B.r * 0.02) {
        st.ocv = v; st.r = r;
        setEl(dev, 'src', { volts: v, rs: r }, ctx);
      }
    },
    info(dev) {
      const st = dev.state;
      const rows = [['Voltage', fV(st.v)], ['Charge', fPct(Math.max(0, st.soc))], ['Current', fA(st.i)], ['Internal resistance', `${(st.r * 1000).toFixed(0)} mΩ`]];
      if (st.i > 0.005 && st.soc > 0) {
        const h = st.soc * B.mAh / 1000 / st.i;
        rows.push(['Time left', h >= 1 ? `${h.toFixed(1)} h` : `${Math.round(h * 60)} min`]);
      }
      if (li && st.tempC > 35) rows.push(['Temperature', fC(st.tempC)]);
      return rows;
    },
    power: dev => ({ role: 'source', v: dev.state.v || 0, i: dev.state.i || 0, imax: B.maxA, note: `${B.name}, ${Math.round(Math.max(0, dev.state.soc) * 100)} % charged, ${B.mAh} mAh` }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// TP4056 + DW01 + FS8205: linear CC/CV charger (1 A set by RPROG 1.2 kΩ, 4.2 V ± 1 %, 130 mA pre-charge below 2.9 V,
// stops below Iset/10 in CV, restarts below 4.05 V, thermal fold-back above 120 °C) from IN+/IN− or the USB socket.
// IN− and B− are the same net. The protection FETs sit between B− and OUT−: over-discharge 2.4 V (release 3.0 V),
// over-current ~3 A, short circuit (instant), over-charge 4.3 V. OUT+ is B+.
// Without input power (below the 3.8/4.0 V UVLO) and once charged the TP4056 sleeps: its output is cut off from the cell
// (switch `en`), so no current flows from the cell back into IN+ (a few µA, here the 100 kΩ of the chip input and LEDs).
const tp4056 = {
  init(dev) { Object.assign(dev.state, { phase: 'idle', prot: null, protUntil: 0, tempC: 25, iset: 1, vbat: 0, vin: 0, ichg: 0, iout: 0, inOn: false, en: false }); },
  build(dev, E) {
    const st = dev.state;
    const h = {};
    if (dev.props.usb) h.usb = E.V('IN+', 'IN-', 5.05, 0.15);          // charger + cable
    E.R('IN+', 'IN-', 100e3);                                           // chip input + LED leakage: IN+ never floats
    E.R('IN-', 'B-', 0.005);
    st.en = st.phase !== 'done' && (!!dev.props.usb || st.inOn);
    const n = E.node('chg');
    h.chg = E.REG('IN+', n, 'B-', { kind: 'linear', vout: 4.2, imax: st.iset, dropout: 0.15, iq: 0.0003, rout: 0.02, uvlo: 3.9 });
    h.en = E.SW(n, 'B+', st.en, 0.001);
    E.R('B+', 'OUT+', 0.005);
    h.fet = E.SW('B-', 'OUT-', !st.prot, 0.05);
    E.LOAD('IN+', 'IN-', v => (v > 4 ? 0.002 : 0));                   // the red or blue status LED
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001, t = (ctx.t || 0) / 1e6;
    st.vin = vd(S, 'IN+', 'IN-'); st.vbat = vd(S, 'B+', 'B-');
    const g = S.get(h.chg) || {};
    st.ichg = fin(g.iout); st.iout = cur(S, h.fet) * -1;
    dev.status.powered = st.vin > 3.9 || st.vbat > 2.5;
    if (dev.status.damaged) return;
    if (stress(dev, 'inV', st.vin > 8, dt, 0.05)) return damage(dev, ctx, `${fV(st.vin)} on IN+ destroyed the TP4056 (8 V maximum).`, 'Feed it 5 V only (USB or a 5 V supply).', 'IN+');
    if (stress(dev, 'bRev', st.vbat < -0.5, dt, 0.05)) return damage(dev, ctx, 'The cell was connected backwards on B+/B−: the charger is destroyed.', 'Red wire / cell + to B+, black / cell − to B−.', 'B+');
    flag(dev, ctx, 'outLoad', st.vbat < 0.5 && st.vin > 4 && Math.abs(st.iout) > 0.05, 'Nothing is connected to B+/B−, so the charger output feeds the load directly and keeps switching between charging modes.', 'Connect the Li-ion cell to B+ and B−; the load goes on OUT+ and OUT−.', 'B+');
    // charge state machine (UVLO with hysteresis: on above 4.0 V, off below 3.8 V)
    st.inOn = st.vin > (st.inOn ? 3.8 : 4.0);
    const inOk = st.inOn && st.vin > st.vbat + 0.1;
    if (!inOk) st.phase = 'idle';
    else if (st.phase === 'done') { if (st.vbat < 4.05) st.phase = 'cc'; }
    else if (st.vbat < 2.9) st.phase = 'pre';
    else if (g.iout < 0.1 && st.vbat > 4.15 && !g.limited) { st.doneT = (st.doneT || 0) + dt; if (st.doneT > 0.5) st.phase = 'done'; }
    else { st.phase = g.limited ? 'cc' : 'cv'; st.doneT = 0; }
    heat(st, fin(g.p), dt, 55, 8);
    // thermal regulation: the TP4056 lowers the current to hold ~120 °C
    const full = st.phase === 'pre' ? 0.13 : 1.0;
    const iset = st.tempC > 120 ? Math.max(0.1, full * (1 - (st.tempC - 120) / 30)) : full;
    if (Math.abs(iset - st.iset) > 0.01) { st.iset = iset; setEl(dev, 'chg', { imax: iset }, ctx); }
    const en = st.phase !== 'done' && st.inOn;
    if (en !== st.en) { st.en = en; setEl(dev, 'en', { on: en }, ctx); }
    flag(dev, ctx, 'hotChg', st.tempC > 115, 'The TP4056 is hot and has reduced the charging current.', 'Normal when charging a flat cell from 5 V; give it airflow.', null, 'info');
    // DW01 protection. Over-current (150 mV across the ~50 mΩ FS8205 FETs ≈ 3 A) must last the DW01's ~10 ms detection
    // delay, so a motor's start-up surge does not trip it; a dead short (1.35 V across them, ~20 A) trips at once.
    let trip = null;
    st.ocT = st.iout > 3.0 ? (st.ocT || 0) + dt : 0;
    if (st.vbat > 0.5 && st.vbat < 2.4) trip = 'under';
    else if (st.ocT >= 0.0095 || st.iout > 20) trip = 'over';
    else if (st.vbat > 4.3) trip = 'charge';
    if (trip && !st.prot) { st.prot = trip; st.protUntil = t + 0.5; setEl(dev, 'fet', { on: false }, ctx); }
    else if (st.prot && t >= st.protUntil) {
      const release = st.prot === 'under' ? st.vbat > 3.0 : st.prot === 'charge' ? st.vbat < 4.1 : true;
      if (release) { st.prot = null; setEl(dev, 'fet', { on: true }, ctx); }
    }
    flag(dev, ctx, 'prot', !!st.prot, { under: 'Battery protection: the cell fell below 2.4 V, so OUT is switched off.', over: 'Battery protection: more than 3 A was drawn from OUT, so it switched off (it retries).', charge: 'Battery protection: the cell is above 4.3 V, so OUT is switched off.' }[st.prot] || '',
      { under: 'Recharge the cell (plug in USB); OUT comes back above 3.0 V.', over: 'Reduce the load (motors and servos often need a bigger battery / a 2S pack).', charge: 'Something other than the TP4056 is charging the cell: check the wiring.' }[st.prot] || '', 'OUT+');
  },
  info(dev) {
    const st = dev.state;
    const phase = { idle: 'not charging', pre: 'pre-charge (cell very low)', cc: 'charging (constant current)', cv: 'charging (constant voltage)', done: 'charged' }[st.phase];
    return [['Input', fV(st.vin)], ['Cell', fV(st.vbat)], ['Charger', phase], ['Charge current', fA(Math.max(0, st.ichg))], ['Output', st.prot ? 'cut off by the protection' : `on, ${fA(st.iout)}`],
      ['LEDs', st.phase === 'done' ? 'blue (done)' : st.phase === 'cc' || st.phase === 'cv' || st.phase === 'pre' ? 'red (charging)' : 'off']];
  },
  power(dev) {
    const st = dev.state;
    return { role: 'regulator', v: st.vbat || 0, i: Math.max(0, st.ichg) + Math.max(0, st.iout), imax: 1, note: `TP4056: ${st.phase === 'cc' || st.phase === 'cv' ? `charging at ${fA(st.ichg)}` : 'not charging'}, load ${fA(st.iout)}` };
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Regulator modules. `eff(vin, vout, iout)` comes from the real loss terms of each design that grow with the load
// current (switch and inductor I²R, the catch diode, switching); the fixed controller losses are the quiescent current
// `iq`. It is pushed into the REG element (rounded, so it does not cause endless re-solves). The REG takes the input
// current as Pout / (eff · Vin), so `eff` must stay sensible at no load too: a load switched on lands on the value of
// the step before, and a light-load efficiency of 30 % would ask a 5 V adapter for three times the real current, which
// pushed it into its current limit and left the solver with no solution ('could not settle', 'current flowing back
// into the supply', megavolts on the input). At no load `eff` is the small-current limit of the load losses (≈ 90 %).
// `cont` is a heating limit: it is compared with the RMS output current of the last second, not one 1 ms sample.
function regulator(o) {
  return {
    init(dev) { Object.assign(dev.state, { tempC: 25, vin: 0, vout: 0, iout: 0, iin: 0, eff: o.eff0 || 0.85, tsd: false }); },
    build(dev, E) {
      const st = dev.state, vset = o.vset(dev);
      if (o.ground) E.R(o.pins[1], o.ground, 0.005);
      keep(dev, E, { reg: E.REG(o.pins[0], o.pins[2], o.pins[1], { kind: o.kind, vout: vset, imax: st.imax ?? o.imax, dropout: o.dropout, iq: o.iq, eff: st.eff, uvlo: o.uvlo, rout: 0.03, enabled: !st.tsd && !st.dead }) });
      st.vset = vset;
    },
    after(dev, S, ctx) {
      const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
      const g = S.get(h.reg) || {};
      st.vin = fin(g.vin); st.vout = fin(g.vout); st.iout = fin(g.iout); st.iin = fin(g.iin); st.p = fin(g.p);
      st.limited = !!g.limited; st.dropout = !!g.dropout;
      dev.status.powered = !!g.on && st.vout > 0.5;
      if (dev.status.damaged) return;
      if (stress(dev, 'rev', st.vin < -1, dt, 0.05)) return damage(dev, ctx, `The input was connected backwards: the ${o.name} is destroyed.`, `+ to ${o.pins[0]}, − to ${o.pins[1]}.`, o.pins[0]);
      if (stress(dev, 'overV', st.vin > o.vabs, dt, 0.1)) return damage(dev, ctx, `${fV(st.vin)} on the input destroyed the ${o.name} (${o.vabs} V maximum).`, `Keep the input between ${o.vmin} and ${o.vmax} V.`, o.pins[0]);
      // efficiency for the present operating point
      if (o.eff) {
        const vi = Math.max(st.vin, 0.1), vo = clamp(st.vout, 0.1, vi);
        const e = +clamp(o.eff(vi, vo, Math.max(st.iout, 0.01)), 0.3, 0.97).toFixed(2);
        if (e !== st.eff) { st.eff = e; setEl(dev, 'reg', { eff: e }, ctx); }
      }
      if (o.imaxAt) {
        const im = +o.imaxAt(Math.max(st.vin, 0), st.vset, st.eff).toFixed(2);
        if (im !== st.imax) { st.imax = im; setEl(dev, 'reg', { imax: im }, ctx); }
      }
      heat(st, st.p, dt, o.rth, o.tau);
      if (!st.tsd && st.tempC > 150) { st.tsd = true; setEl(dev, 'reg', { enabled: false }, ctx); }
      else if (st.tsd && st.tempC < 120) { st.tsd = false; setEl(dev, 'reg', { enabled: true }, ctx); }
      flag(dev, ctx, 'tsd', st.tsd, `The ${o.name} overheated (${Math.round(st.tempC)} °C) and shut down until it cools.`, o.hotFix, o.pins[2]);
      flag(dev, ctx, 'hot', !st.tsd && st.tempC > 100, `The ${o.name} is running hot (${Math.round(st.tempC)} °C, ${fW(st.p)} lost).`, o.hotFix, o.pins[2]);
      flag(dev, ctx, 'drop', st.dropout && st.vin > 1 && st.iout > 0.005, `The input (${fV(st.vin)}) is too low to make ${fV(st.vset)}: ${o.kind === 'linear' ? `the ${o.name} needs about ${o.dropout} V more than its output` : 'the output follows the input down'}.`, `Use at least ${fV(st.vset + o.dropout)} on the input.`, o.pins[0]);
      flag(dev, ctx, 'limit', st.limited, `The ${o.name} is at its current limit (${fA(st.iout)}): the output voltage sags.`, o.limitFix, o.pins[2]);
      flag(dev, ctx, 'high', st.vin > o.vmax, `${fV(st.vin)} on the input is above the ${o.name}'s ${o.vmax} V rating.`, `Keep the input between ${o.vmin} and ${o.vmax} V.`, o.pins[0]);
      if (o.cont) {
        st.irms = rmsAvg(st, 'out', Math.max(st.iout, 0), dt, 1);
        flag(dev, ctx, 'cont', st.irms > o.cont, `The ${o.name} has been delivering more than its ${o.cont} A continuous rating for about a second (${fA(st.iout)} now)${o.burst ? `; ${o.burst} A is only for short bursts` : ''}.`, o.limitFix, o.pins[2]);
      }
    },
    step(dev, dt, ctx) {
      const v = o.vset(dev), st = dev.state;
      if (v !== st.vset) { st.vset = v; setEl(dev, 'reg', { vout: v }, ctx); }
    },
    info(dev) {
      const st = dev.state;
      const rows = [['Input', `${fV(st.vin)}, ${fA(st.iin)}`], ['Output', `${fV(st.vout)}, ${fA(st.iout)}`], ['Set to', fV(st.vset)]];
      if (o.kind !== 'linear' && st.iout > 0.005) rows.push(['Efficiency', fPct(st.vout * st.iout / Math.max(st.vin * st.iin, 1e-6))]);
      rows.push(['Losses', `${fW(st.p)}, ${fC(st.tempC)}`]);
      return rows;
    },
    power: dev => ({ role: 'regulator', v: dev.state.vout || 0, i: dev.state.iout || 0, imax: o.cont || o.imax, note: `${o.name}: ${fV(dev.state.vin)} in, ${fA(dev.state.iin)} from the input` }),
  };
}
const lm2596 = regulator({
  name: 'LM2596', kind: 'buck', pins: ['IN+', 'IN-', 'OUT+'], ground: 'OUT-', vset: d => clamp(fin(d.props.vout ?? 5), 1.25, 37),
  imax: 3.0, cont: 2.0, dropout: 1.5, iq: 0.005, uvlo: 4.5, vmin: 4.5, vmax: 40, vabs: 45, rth: 30, tau: 40,
  // switch 0.16 Ω + inductor 0.06 Ω, catch diode ~0.5 V for (1 − D), switching ~1.2 % of Vin·I; control 5 mA (iq)
  eff: (vi, vo, io) => { const pout = vo * io, D = Math.min(1, vo / vi); const loss = io * io * 0.22 + 0.5 * io * (1 - D) + 0.012 * vi * io; return pout / (pout + loss); },
  hotFix: 'Keep it under 2 A continuous, add a heatsink, or use a bigger converter.', limitFix: 'Reduce the load or use a higher-current converter.',
});
const mt3608 = regulator({
  name: 'MT3608', kind: 'boost', pins: ['VIN+', 'VIN-', 'VOUT+'], ground: 'VOUT-', vset: d => clamp(fin(d.props.vout ?? 5), 3, 28),
  imax: 1.0, dropout: 0.4, iq: 0.003, uvlo: 2.0, vmin: 2, vmax: 24, vabs: 26, rth: 60, tau: 20,
  // input current flows through the 0.1 Ω switch + 0.08 Ω inductor; Schottky ~0.4 V on the output current; control iq
  eff: (vi, vo, io) => { const pout = vo * io, iin = pout / (0.9 * vi); const loss = iin * iin * 0.18 + 0.4 * io; return pout / (pout + loss); },
  // the 2 A switch current limit sets the output current: Iout ≈ 2 A · Vin · η / Vout
  imaxAt: (vi, vo, eff) => clamp(2.0 * Math.max(vi, 2) * eff / Math.max(vo, 1), 0.05, 2),
  hotFix: 'Reduce the load; a boost converter from a single cell only gives about 0.5–1 A at 5 V.', limitFix: 'The 2 A switch limit caps the output (≈ 2 A × Vin / Vout). Reduce the load or start from a higher voltage.',
});
const ubec = regulator({
  name: 'UBEC', kind: 'buck', pins: ['IN+', 'IN-', 'OUT+'], ground: 'OUT-', vset: d => (+d.props.vout === 6 ? 6 : 5),
  imax: 5.0, cont: 3.0, burst: 5, dropout: 1.0, iq: 0.01, uvlo: 5.5, vmin: 6, vmax: 23, vabs: 26, rth: 18, tau: 30, eff0: 0.9,
  eff: (vi, vo, io) => { const pout = vo * io; const loss = io * io * 0.05 + 0.006 * vi * io; return pout / (pout + loss); },
  hotFix: 'Stay under 3 A continuous (5 A only in short bursts).', limitFix: 'Several big servos stalling together exceed 5 A: use a bigger UBEC or split the servos across two.',
});
const ams1117 = regulator({
  name: 'AMS1117', kind: 'linear', pins: ['VIN', 'GND', 'VOUT'], vset: () => 3.3,
  // datasheet: dropout 1.1 V at 800 mA, current limit 0.9 A min / 1.1 A typ, quiescent 5 mA, θJA 90 °C/W (SOT-223)
  imax: 1.1, cont: 0.8, dropout: 1.1, iq: 0.005, uvlo: 0, vmin: 4.5, vmax: 12, vabs: 15, rth: 90, tau: 15,
  hotFix: 'A linear regulator burns (Vin − 3.3 V) × I as heat: lower the input voltage (5 V is ideal) or use a buck converter.', limitFix: 'Keep the 3.3 V load under about 800 mA.',
});

// ---------------------------------------------------------------------------------------------------------------
// 5 V mains supply (constant voltage up to its rating, then it folds back) and the bench supply (CV/CC).
function cvcc(o) {
  return {
    init(dev) { Object.assign(dev.state, { v: 0, i: 0, cc: false }); },
    build(dev, E) {
      const { volts, amps } = o.set(dev);
      dev.state.set = `${volts}|${amps}`;
      keep(dev, E, { s: E.SUPPLY(o.p, o.n, volts, amps, o.rs) });
    },
    after(dev, S, ctx) {
      const st = dev.state, g = S.get(handles(dev).s) || {};
      st.v = fin(g.v); st.i = fin(g.i); st.cc = !!g.cc;
      dev.status.powered = st.v > 0.2;
      flag(dev, ctx, 'cc', st.cc && st.i > 0.01, o.ccMsg(dev, st), o.ccFix, o.p, o.ccLevel);
      // a source wired against the supply pushes current back for good; a motor braking or a solver step that has not
      // settled yet does so for a few ms at most, so only ~20 ms of reverse current counts
      st.backT = st.i < -0.05 ? (st.backT || 0) + (ctx.dt ?? 0.001) : 0;
      flag(dev, ctx, 'back', st.backT >= 0.0195, 'Current is flowing back into the supply: another source is connected against it.', 'Do not connect two supplies or a battery and a supply directly together.', o.p);
    },
    step(dev, dt, ctx) {
      const { volts, amps } = o.set(dev), key = `${volts}|${amps}`;
      if (key !== dev.state.set) { dev.state.set = key; setEl(dev, 's', { volts, imax: amps }, ctx); }
    },
    info(dev) {
      const st = dev.state, { volts, amps } = o.set(dev);
      return [['Output', `${fV(st.v)}, ${fA(st.i)}`], ['Setting', `${fV(volts)}, ${fA(amps)} max`], ['Mode', st.cc ? 'current limit (CC)' : 'constant voltage (CV)']];
    },
    power: dev => ({ role: 'source', v: dev.state.v || 0, i: dev.state.i || 0, imax: o.set(dev).amps, note: o.note(dev) }),
  };
}
const psu5 = cvcc({
  p: 'V+', n: 'V-', rs: 0.008, set: d => ({ volts: 5.0, amps: clamp(fin(d.props.amps ?? 10), 0.5, 40) }),
  ccMsg: d => `The ${d.props.amps ?? 10} A supply is overloaded and its voltage is dropping.`, ccFix: 'Use a bigger supply or reduce the load (stalled servos draw their stall current).', ccLevel: 'warn',
  note: d => `5 V ${d.props.amps ?? 10} A supply`,
});
const bench = cvcc({
  p: '+', n: '-', rs: 0.005, set: d => ({ volts: clamp(fin(d.props.volts ?? 6), 0, 30), amps: clamp(fin(d.props.amps ?? 3), 0.01, 5) }),
  ccMsg: (d, st) => `The bench supply is current-limiting at ${fA(st.i)}: the voltage dropped to ${fV(st.v)}.`, ccFix: 'Raise the current limit if the load really needs it, or look for a short.', ccLevel: 'info',
  note: d => `Bench supply ${fV(d.props.volts ?? 6)}, limit ${fA(d.props.amps ?? 3)}`,
});

// Rocker switch, 6 A contacts.
const powerSwitch = {
  init(dev) { dev.state.i = 0; },
  build(dev, E) { dev.state.on = dev.props.on !== false && !dev.state.dead; keep(dev, E, { sw: E.SW('A', 'B', dev.state.on, 0.02) }); },
  after(dev, S, ctx) {
    const st = dev.state, dt = ctx.dt ?? 0.001;
    st.i = Math.abs(cur(S, handles(dev).sw));
    dev.status.powered = st.on;
    const irms = rmsAvg(st, 'sw', st.i, dt, 1);                       // the 6 A rating is a heating limit
    flag(dev, ctx, 'over', irms > 6, `More than 6 A has been flowing through the 6 A switch for about a second (${fA(st.i)} now): the contacts overheat.`, 'Use a switch rated for the current, or switch a relay/MOSFET instead.', 'A');
    if (stress(dev, 'burn', st.i > 12, dt, 2)) { damage(dev, ctx, `The switch contacts burnt open at ${fA(st.i)}.`, 'Use a higher-rated switch.', 'A'); st.on = false; setEl(dev, 'sw', { on: false }, ctx); }
  },
  step(dev, dt, ctx) {
    const on = dev.props.on !== false && !dev.state.dead;
    if (on !== dev.state.on) { dev.state.on = on; setEl(dev, 'sw', { on }, ctx); }
  },
  info: dev => [['Switch', dev.state.on ? 'on' : 'off'], ['Current', fA(dev.state.i)]],
};

export const POWER = {
  battery_9v: battery('battery_9v'), battery_aa4: battery('battery_aa4'), cell_18650: battery('cell_18650'),
  pack_18650_2s: battery('pack_18650_2s'), lipo_2s: battery('lipo_2s'), lipo_3s: battery('lipo_3s'),
  tp4056, lm2596, mt3608, ams1117, ubec, psu_5v: psu5, bench_psu: bench, power_switch: powerSwitch,
};
