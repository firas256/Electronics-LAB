// Motor drivers and power switches: L298N, L9110S, TB6612FNG, DRV8833 (H-bridges as averaged half-bridges with their
// real drops and limits), A4988 / DRV8825 (STEP/DIR translator + current-chopped coils), ULN2003 (Darlington low-side
// switches), relay module (opto + coil + contacts) and the IRF520 MOSFET module (not logic-level).
// Bridge inputs are read every substep and on every logic edge; outputs change with E.set (no rebuild).
// PWM on an enable/input pin gives an averaged output: duty × supply for slow-decay PWM, which is what a motor sees.
import {
  clamp, fin, fV, fA, fW, fC, fPct, keep, handles, setEl, vd, cur, avgCur, rail, sink, ledTo, input, flag,
  damage, stress, heat, supply, outPin, setOut, peerDevs, rmsAvg,
} from './util.js';

const OFF = ['off', 1];
// thermal shutdown with hysteresis; returns true while the chip is shut down
function thermal(dev, ctx, P, { Rth, tau, off = 150, on = 120, what = 'driver' }) {
  const st = dev.state, dt = ctx.dt ?? 0.001;
  heat(st, P, dt, Rth, tau);
  if (!st.tsd && st.tempC > off) st.tsd = true;
  else if (st.tsd && st.tempC < on) st.tsd = false;
  flag(dev, ctx, 'tsd', st.tsd, `The ${what} overheated (${Math.round(st.tempC)} °C) and switched its outputs off until it cools.`, 'Lower the motor current (lighter load, lower voltage), add a heatsink, or use a bigger driver.');
  return st.tsd;
}
function setBridge(dev, a, b, [ma, da], [mb, db], ctx) {
  setEl(dev, a, { mode: ma, duty: clamp(da, 0, 1) }, ctx);
  setEl(dev, b, { mode: mb, duty: clamp(db, 0, 1) }, ctx);
}
const dirText = (h1, h2) => {
  const s1 = h1?.mode === 'off' ? 0 : h1?.duty || 0, s2 = h2?.mode === 'off' ? 0 : h2?.duty || 0;
  if (h1?.mode === 'off' && h2?.mode === 'off') return 'off (coasting)';
  if (s1 > 0 && s2 > 0 && Math.abs(s1 - s2) < 1e-6) return 'brake';
  if (s1 > s2) return `forward ${fPct(s1 - s2)}`;
  if (s2 > s1) return `reverse ${fPct(s2 - s1)}`;
  return 'brake';
};
function bridgeInfo(dev, names) {
  const h = handles(dev), out = [];
  if (!h) return out;
  for (const [label, a, b] of names) out.push([label, `${dirText(h[a].p, h[b].p)}, ${fV(dev.state['v' + a] || 0)} / ${fA(dev.state['i' + a] || 0)}`]);
  return out;
}
// RMS current per channel over the last second: what the continuous rating limits (a motor's start-up surge is fine)
const chanRms = (dev, dt, chans) => Math.max(...chans.map(c => rmsAvg(dev.state, c, dev.state['i' + c] || 0, dt, 1)));
// remember output voltage/current per bridge for info rows
function readBridge(dev, S, a, b) {
  const h = handles(dev), st = dev.state;
  st['v' + a] = vd(S, a, b); st['i' + a] = cur(S, h[a]);
  return S.p(h[a]) + S.p(h[b]);
}

// ---------------------------------------------------------------------------------------------------------------
// L298N: bipolar (Darlington) bridges with the datasheet's typical saturation voltages: source VCEsat(H) 1.35 V at
// 1 A / 2.0 V at 2 A, sink VCEsat(L) 1.2 V at 1 A / 1.7 V at 2 A, so 2.55 V lost at 1 A and 3.7 V at 2 A
// (0.7 V + 0.575 Ω per side; the earlier 0.85/0.65 V + 0.25 Ω lost only 2.0 V and 2.5 V). No current limit, thermal
// shutdown. 78M05 regulator from VS to the 5V pin when the jumper is on (fine up to 12 V); without the jumper the
// 5V pin must be fed with 5 V for the logic. ENA/ENB jumpers tie the enables to the board's 5 V.
const L298 = { dropHi: 0.7, dropLo: 0.7, ron: 0.575 };
const l298n = {
  init(dev) { Object.assign(dev.state, { tempC: 25, tsd: false }); },
  build(dev, E) {
    const h = {};
    if (dev.props.jumper5V) h.reg = E.REG('12V', '5V', 'GND', { vout: 5, imax: 0.5, dropout: 2.0, iq: 0.005, kind: 'linear', enabled: !dev.state.regOff });
    const st = dev.state;
    h.logic = E.LOAD('5V', 'GND', sink(() => (st.enabled ? 0.024 : 0.006), 3));
    ledTo(E, '5V', 'GND', 1000, 'red', 'pwr');
    E.SW('ENA', '5V', !!dev.props.enaJumper, 0.02);
    E.SW('ENB', '5V', !!dev.props.enbJumper, 0.02);
    for (const o of ['OUT1', 'OUT2', 'OUT3', 'OUT4']) h[o] = E.HB('12V', 'GND', o, { mode: 'off', ...L298 });
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
    st.vs = vd(S, '12V', 'GND'); st.v5 = vd(S, '5V', 'GND');
    st.vbridge = Math.max(0, st.vs - L298.dropHi - L298.dropLo);     // what a coil/motor can get across it
    st.ivs = ['OUT1', 'OUT2', 'OUT3', 'OUT4'].reduce((a, o) => a + S.iin(h[o]), 0) + (h.reg ? S.iin(h.reg) : 0);
    st.i5 = h.reg ? cur(S, h.reg) : 0;
    if (dev.status.damaged) return;
    if (stress(dev, 'overV', st.vs > 40, dt, 0.1)) return damage(dev, ctx, `${fV(st.vs)} on +12V destroyed the board (its capacitors and the L298 are rated 35 V).`, 'Keep the motor supply between 7 and 35 V.', '12V');
    if (stress(dev, 'rev', st.vs < -1, dt, 0.05)) return damage(dev, ctx, 'The motor supply was connected backwards: the L298N board is destroyed.', 'Battery + to +12V, battery − to GND.', '12V');
    st.logicOk = st.v5 > 4.0;
    dev.status.powered = st.logicOk;
    const P = readBridge(dev, S, 'OUT1', 'OUT2') + readBridge(dev, S, 'OUT3', 'OUT4');
    const regP = h.reg ? S.p(h.reg) : 0;
    st.regT = heat({ tempC: st.regT }, regP, dt, 60, 15);
    if (h.reg) {
      if (!st.regOff && st.regT > 150) { st.regOff = true; setEl(dev, 'reg', { enabled: false }, ctx); }
      else if (st.regOff && st.regT < 120) { st.regOff = false; setEl(dev, 'reg', { enabled: true }, ctx); }
    }
    thermal(dev, ctx, P, { Rth: 13, tau: 40, what: 'L298 chip' });
    flag(dev, ctx, 'jumperHigh', !!dev.props.jumper5V && st.vs > 12.5, `The 5 V regulator jumper is on with ${fV(st.vs)} on +12V: the regulator overheats above 12 V.`, 'Remove the 5V jumper and feed 5 V from your board into the 5V pin.', '5V');
    flag(dev, ctx, 'noLogic', !st.logicOk && st.vs > 6, dev.props.jumper5V ? `The on-board 5 V regulator only makes ${fV(st.v5)} (supply too low), so the bridge logic is off.` : 'The 5 V jumper is off and nothing feeds the 5V pin, so the L298 logic has no power.', dev.props.jumper5V ? 'Use at least 7 V on +12V.' : 'Connect the 5V pin to your board\'s 5 V (and GND to GND), or put the jumper back for supplies ≤ 12 V.', '5V');
    flag(dev, ctx, 'lowVs', st.vs > 0.5 && st.vs < 6.5 && st.logicOk, `Only ${fV(st.vs)} on +12V: after the 2–3 V the L298 drops, the motors get very little.`, 'Use a 7–12 V motor supply, or a MOSFET driver (TB6612FNG) for low voltages.', '12V');
    const peak = Math.max(Math.abs(st.iOUT1 || 0), Math.abs(st.iOUT3 || 0)), rms = chanRms(dev, dt, ['OUT1', 'OUT3']);
    flag(dev, ctx, 'over', rms > 2, `A channel has been carrying more than the L298's 2 A continuous rating for about a second (${fA(peak)} now).`, 'Use smaller motors or a bigger driver.', 'OUT1');
    if (stress(dev, 'burn', peak > 4, dt, 0.5)) damage(dev, ctx, `The L298 output transistors failed at ${fA(peak)}.`, 'Never exceed 3 A peak per channel (a stalled motor on a high voltage can).', 'OUT1');
    l298n.update(dev, ctx);
  },
  update(dev, ctx) {
    const st = dev.state, p = dev.props;
    const on = st.logicOk && !st.tsd && !dev.status.damaged;
    const ch = (en, a, b) => {
      const e = p[en + 'Jumper'] ? { duty: 1 } : input(ctx, dev, en.toUpperCase(), 0);
      if (!on || e.duty <= 0) return [OFF, OFF];
      return [['high', e.duty * input(ctx, dev, a, 0).duty], ['high', e.duty * input(ctx, dev, b, 0).duty]];
    };
    const [a1, a2] = ch('ena', 'IN1', 'IN2'), [b1, b2] = ch('enb', 'IN3', 'IN4');
    st.enabled = a1 !== OFF || b1 !== OFF;
    setBridge(dev, 'OUT1', 'OUT2', a1, a2, ctx);
    setBridge(dev, 'OUT3', 'OUT4', b1, b2, ctx);
  },
  step(dev, dt, ctx) { l298n.update(dev, ctx); },
  onLogic(dev, pin, level, tUs, ctx) { if (pin !== '12V' && pin !== 'GND') l298n.update(dev, ctx); },
  info(dev, ctx) {
    const st = dev.state;
    return [['Motor supply', fV(st.vs)], ['5 V rail', `${fV(st.v5)}${dev.props.jumper5V ? ' (on-board regulator)' : ' (fed from outside)'}`],
      ...bridgeInfo(dev, [['Motor A', 'OUT1', 'OUT2'], ['Motor B', 'OUT3', 'OUT4']]), ['Chip', fC(st.tempC)]];
  },
  power(dev) {
    const st = dev.state;
    return dev.props.jumper5V
      ? { role: 'regulator', v: st.v5 || 0, i: st.i5 || 0, imax: 0.5, note: `78M05 on the L298N; motors draw ${fA(st.ivs || 0)} from +12V` }
      : { role: 'load', v: st.vs || 0, i: st.ivs || 0, note: 'L298N motor supply' };
  },
};

// ---------------------------------------------------------------------------------------------------------------
// L9110S: 2.5–12 V, 800 mA per channel. IA/IB high/low → OA/OB high/low; both high → outputs off.
const l9110s = {
  init(dev) { Object.assign(dev.state, { tempC: 25 }); },
  build(dev, E) {
    const h = {};
    for (const o of ['MA1', 'MA2', 'MB1', 'MB2']) h[o] = E.HB('VCC', 'GND', o, { mode: 'off', dropHi: 0.3, dropLo: 0.2, ron: 0.6 });
    ledTo(E, 'VCC', 'GND', 2200, 'red', 'pwr');
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
    st.vs = vd(S, 'VCC', 'GND'); st.vbridge = Math.max(0, st.vs - 0.5);
    st.ivs = ['MA1', 'MA2', 'MB1', 'MB2'].reduce((a, o) => a + S.iin(h[o]), 0);
    st.ok = supply(dev, ctx, st.vs, { min: 2.5, max: 12, abs: 13.5, on: 2.5, use: 'a 3–12 V motor supply' });
    const P = readBridge(dev, S, 'MA1', 'MA2') + readBridge(dev, S, 'MB1', 'MB2');
    thermal(dev, ctx, P, { Rth: 90, tau: 10, what: 'L9110 chip' });
    // 800 mA continuous, 1.5–2 A peak per channel
    const rms = chanRms(dev, dt, ['MA1', 'MB1']), now = Math.max(Math.abs(st.iMA1 || 0), Math.abs(st.iMB1 || 0));
    flag(dev, ctx, 'over', rms > 0.8, `A channel has been carrying more than the L9110's 800 mA continuous rating for about a second (${fA(now)} now).`, 'Use smaller motors or a TB6612FNG / DRV8833.', 'MA1');
    dev.status.powered = st.ok;
    l9110s.update(dev, ctx);
  },
  update(dev, ctx) {
    const st = dev.state, on = st.ok && !st.tsd && !dev.status.damaged;
    const ch = (ia, ib) => {
      const a = input(ctx, dev, ia, 0), b = input(ctx, dev, ib, 0);
      if (!on || (a.duty >= 1 && b.duty >= 1)) return [OFF, OFF];
      return [['high', a.duty], ['high', b.duty]];
    };
    const [a1, a2] = ch('A_IA', 'A_IB'), [b1, b2] = ch('B_IA', 'B_IB');
    setBridge(dev, 'MA1', 'MA2', a1, a2, ctx);
    setBridge(dev, 'MB1', 'MB2', b1, b2, ctx);
  },
  step(dev, dt, ctx) { l9110s.update(dev, ctx); },
  onLogic(dev, pin, level, tUs, ctx) { l9110s.update(dev, ctx); },
  info: dev => [['Supply', fV(dev.state.vs)], ...bridgeInfo(dev, [['Motor A', 'MA1', 'MA2'], ['Motor B', 'MB1', 'MB2']]), ['Chip', fC(dev.state.tempC)]],
  power: dev => ({ role: 'load', v: dev.state.vs || 0, i: dev.state.ivs || 0, note: 'L9110S motor supply' }),
};

// ---------------------------------------------------------------------------------------------------------------
// TB6612FNG: MOSFET bridges (0.5 Ω high + low), VM 4.5–13.5 V (15 V max), logic VCC 2.7–5.5 V. STBY, IN and PWM pins
// have internal 200 kΩ pull-downs: STBY left open = standby. IN1/IN2 = 1/0 forward, 0/1 reverse, 1/1 short brake,
// 0/0 stop (high impedance); PWM low = short brake, so PWM duty maps exactly onto the averaged half-bridge.
const tb6612 = {
  init(dev) { Object.assign(dev.state, { tempC: 25 }); },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    E.LOAD(vcc, 'GND1', sink(0.0011, 2));
    const h = { sense };
    for (const o of ['AO1', 'AO2', 'BO1', 'BO2']) h[o] = E.HB('VM', 'GND1', o, { mode: 'off', ron: 0.25 });
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
    st.vm = vd(S, 'VM', 'GND1'); st.vcc = vd(S, 'VCC', 'GND1'); st.vbridge = Math.max(0, st.vm);
    st.ivm = ['AO1', 'AO2', 'BO1', 'BO2'].reduce((a, o) => a + S.iin(h[o]), 0);
    if (dev.status.damaged) return;
    if (stress(dev, 'vm', st.vm > 15.5, dt, 0.1)) return damage(dev, ctx, `${fV(st.vm)} on VM destroyed the TB6612 (15 V maximum).`, 'Use a motor supply of 4.5–13.5 V (for example a 2S or 3S battery).', 'VM');
    st.logicOk = supply(dev, ctx, st.vcc, { min: 2.7, max: 5.5, abs: 6.5, on: 2.7, use: '3.3 V or 5 V from your board' });
    flag(dev, ctx, 'noVcc', !st.logicOk && st.vm > 3, 'VCC (logic supply) is not powered, so the TB6612 ignores its inputs.', 'Connect VCC to your board\'s 3.3 V or 5 V.', 'VCC');
    flag(dev, ctx, 'vmHigh', st.vm > 13.5, `VM is ${fV(st.vm)}: above the TB6612's 13.5 V rating.`, 'Use a motor supply of at most 13.5 V.', 'VM');
    const P = readBridge(dev, S, 'AO1', 'AO2') + readBridge(dev, S, 'BO1', 'BO2');
    thermal(dev, ctx, P, { Rth: 70, tau: 8, off: 160, on: 130, what: 'TB6612' });
    const peak = Math.max(Math.abs(st.iAO1 || 0), Math.abs(st.iBO1 || 0)), rms = chanRms(dev, dt, ['AO1', 'BO1']);
    flag(dev, ctx, 'over', rms > 1.2, `A channel has been carrying more than the TB6612's 1.2 A continuous rating for about a second (${fA(peak)} now; 3.2 A is only for short peaks).`, 'Use lighter loads or a bigger driver.', 'AO1');
    if (stress(dev, 'burn', peak > 3.5, dt, 0.3)) damage(dev, ctx, `The TB6612 output stage failed at ${fA(peak)}.`, 'Stay under 3.2 A peak per channel.', 'AO1');
    dev.status.powered = st.logicOk;
    tb6612.update(dev, ctx);
  },
  update(dev, ctx) {
    const st = dev.state;
    const stby = input(ctx, dev, 'STBY', 0);
    st.standby = !stby.on;
    const on = st.logicOk && stby.on && !st.tsd && !dev.status.damaged;
    const ch = (i1, i2, pwm) => {
      const a = input(ctx, dev, i1, 0).on, b = input(ctx, dev, i2, 0).on, p = input(ctx, dev, pwm, 0).duty;
      if (!on || (!a && !b)) return [OFF, OFF];
      if (a && b) return [['high', 0], ['high', 0]];
      return a ? [['high', p], ['high', 0]] : [['high', 0], ['high', p]];
    };
    const [a1, a2] = ch('AIN1', 'AIN2', 'PWMA'), [b1, b2] = ch('BIN1', 'BIN2', 'PWMB');
    setBridge(dev, 'AO1', 'AO2', a1, a2, ctx);
    setBridge(dev, 'BO1', 'BO2', b1, b2, ctx);
  },
  step(dev, dt, ctx) { tb6612.update(dev, ctx); },
  onLogic(dev, pin, level, tUs, ctx) { tb6612.update(dev, ctx); },
  info(dev) {
    const st = dev.state;
    return [['Motor supply VM', fV(st.vm)], ['Logic VCC', fV(st.vcc)], ['STBY', st.standby ? 'low — standby (outputs off)' : 'high — running'],
      ...bridgeInfo(dev, [['Motor A', 'AO1', 'AO2'], ['Motor B', 'BO1', 'BO2']]), ['Chip', fC(st.tempC)]];
  },
  power: dev => ({ role: 'load', v: dev.state.vm || 0, i: dev.state.ivm || 0, note: 'TB6612 motor supply (VM)' }),
};

// ---------------------------------------------------------------------------------------------------------------
// DRV8833: 2.7–10.8 V, 1.5 A RMS per bridge, 360 mΩ high + low. xIN1/xIN2: 0/0 coast, 1/0 forward, 0/1 reverse,
// 1/1 brake. EEP = nSLEEP (internal pull-down; the board's EEP jumper ties it to VCC). Over-current (> ~2.5 A)
// disables the outputs for 1.3 ms and retries (hiccup); ULT = nFAULT, open-drain, low on fault.
const drv8833 = {
  init(dev) { Object.assign(dev.state, { tempC: 25, ocpUntil: 0 }); },
  build(dev, E) {
    const h = {};
    for (const o of ['OUT1', 'OUT2', 'OUT3', 'OUT4']) h[o] = E.HB('VCC', 'GND', o, { mode: 'off', ron: 0.18 });
    E.SW('EEP', 'VCC', !!dev.props.eepJumper, 0.02);
    E.LOAD('VCC', 'GND', sink(() => (dev.state.sleep ? 2e-6 : 0.0017), 2));
    h.ULT = outPin(E, 'ULT', 'VCC', 'GND', { od: true });
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), t = ctx.t || 0;
    st.vs = vd(S, 'VCC', 'GND'); st.vbridge = Math.max(0, st.vs);
    st.ivs = ['OUT1', 'OUT2', 'OUT3', 'OUT4'].reduce((a, o) => a + S.iin(h[o]), 0);
    st.ok = supply(dev, ctx, st.vs, { min: 2.7, max: 10.8, abs: 11.8, on: 2.6, use: 'a 3–10 V motor supply (1S/2S Li-ion, 4 × AA)' });
    dev.status.powered = st.ok;
    const P = readBridge(dev, S, 'OUT1', 'OUT2') + readBridge(dev, S, 'OUT3', 'OUT4');
    thermal(dev, ctx, P, { Rth: 45, tau: 6, what: 'DRV8833' });
    const peak = Math.max(Math.abs(st.iOUT1 || 0), Math.abs(st.iOUT3 || 0));
    if (peak > 2.5 && t >= st.ocpUntil) st.ocpUntil = t + 1300;
    flag(dev, ctx, 'ocp', t < st.ocpUntil, 'Over-current: the DRV8833 keeps cutting out (motor stalled or too big).', 'Use smaller motors (≤ 1.5 A each) or a lower supply voltage.', 'OUT1');
    flag(dev, ctx, 'sleep', st.ok && st.sleep, 'EEP (nSLEEP) is low, so the DRV8833 is asleep and the motors are off.', 'Fit the EEP jumper, or drive EEP HIGH from a pin.', 'EEP', 'info');
    drv8833.update(dev, ctx);
  },
  update(dev, ctx) {
    const st = dev.state, t = ctx.t || 0;
    st.sleep = !input(ctx, dev, 'EEP', dev.props.eepJumper ? 1 : 0).on;
    const fault = t < st.ocpUntil || st.tsd;
    const on = st.ok && !st.sleep && !fault && !dev.status.damaged;
    const ch = (i1, i2) => {
      const d1 = input(ctx, dev, i1, 0).duty, d2 = input(ctx, dev, i2, 0).duty;
      if (!on || (d1 <= 0 && d2 <= 0)) return [OFF, OFF];
      if (d1 >= 1 && d2 >= 1) return [['high', 0], ['high', 0]];
      if (d1 >= 1) return [['high', 1 - d2], ['high', 0]];          // slow decay: PWM on the other input
      if (d2 >= 1) return [['high', 0], ['high', 1 - d1]];
      return [['high', d1], ['high', d2]];
    };
    const [a1, a2] = ch('IN1', 'IN2'), [b1, b2] = ch('IN3', 'IN4');
    setBridge(dev, 'OUT1', 'OUT2', a1, a2, ctx);
    setBridge(dev, 'OUT3', 'OUT4', b1, b2, ctx);
    setOut(dev, 'ULT', fault ? 0 : 1, ctx, { float: true });
  },
  step(dev, dt, ctx) { drv8833.update(dev, ctx); },
  onLogic(dev, pin, level, tUs, ctx) { if (pin.startsWith('IN') || pin === 'EEP') drv8833.update(dev, ctx); },
  info(dev) {
    const st = dev.state;
    return [['Supply', fV(st.vs)], ['State', st.sleep ? 'asleep (EEP low)' : 'awake'], ...bridgeInfo(dev, [['Motor A', 'OUT1', 'OUT2'], ['Motor B', 'OUT3', 'OUT4']]), ['Chip', fC(st.tempC)]];
  },
  power: dev => ({ role: 'load', v: dev.state.vs || 0, i: dev.state.ivs || 0, note: 'DRV8833 motor supply' }),
};

// ---------------------------------------------------------------------------------------------------------------
// A4988 / DRV8825 stepper drivers. The translator keeps an electrical index in 1/16 (A4988) or 1/32 (DRV8825) of a
// full step; home is 45° (both coils at 70.7 %). Each STEP rising edge moves it by one microstep in the DIR
// direction. Coil currents follow I_limit·cos/sin of the electrical angle: each coil end is a half-bridge whose
// current limit is the chopper target and whose duty is the PWM the chopper settles at (so VMOT only supplies
// I·V_coil/V_MOT, like the real chopper). If VMOT cannot push the current through the coil, the current is lower.
// RST floating = held in reset (the classic "connect RST to SLP" mistake); EN has a pull-down (enabled).
// Timing (datasheets): STEP must stay HIGH and LOW for at least 1 µs (A4988) / 1.9 µs (DRV8825), so at most 500 /
// 250 kHz; a shorter pulse is not seen (the step is lost). After SLP goes HIGH the charge pump and regulators need
// 1 ms (A4988) / 1.7 ms (DRV8825, tWAKE) before STEP is accepted; steps sent earlier are lost.
const MICRO = {
  a4988: bits => ({ 0: 1, 1: 2, 2: 4, 3: 8, 7: 16 })[bits] ?? 1,
  drv8825: bits => [1, 2, 4, 8, 16, 32, 32, 32][bits],
};
function stepDriver(kind) {
  const A = kind === 'a4988';
  const P = A
    ? { coils: [['1A', '1B'], ['2A', '2B']], ms: ['MS1', 'MS2', 'MS3'], vmin: 8, vmax: 35, vabs: 40, U: 16, rds: 0.32, name: 'A4988', iq: 0.004, minPulseUs: 1, wakeUs: 1000 }
    : { coils: [['A1', 'A2'], ['B1', 'B2']], ms: ['M0', 'M1', 'M2'], vmin: 8.2, vmax: 45, vabs: 47, U: 32, rds: 0.2, name: 'DRV8825', iq: 0.008, minPulseUs: 1.9, wakeUs: 1700 };
  const SLACK_US = 0.05;                                           // timing jitter we forgive
  const home = P.U / 2;
  const model = {
    init(dev) {
      Object.assign(dev.state, { index: home, micro: 1, tempC: 25, awake: true, reset: false, en: true, elecSteps: 0, rc: [0, 0], ic: [0, 0], ok: false,
        wakeAt: -Infinity, riseAt: null, fallAt: null, lastStep: 0, shortAt: -Infinity, shortUs: 0, earlyAt: -Infinity, earlyMs: 0 });
    },
    build(dev, E) {
      const h = {};
      let logic;
      if (A) { const r = rail(E, 'VDD'); logic = r.n; h.sense = r.sense; E.LOAD(logic, 'GND2', sink(0.005, 2.5)); }
      else { logic = E.node('v3p3'); E.REG('VMOT', logic, 'GND1', { vout: 3.3, imax: 0.001, dropout: 4, iq: 0, kind: 'linear' }); }
      E.R('SLP', logic, A ? 100000 : 1e6);                           // internal pull-ups: SLEEP inactive when open
      E.R('EN', 'GND2', 100000);                                    // EN pulled down on the carrier: enabled
      E.LOAD('VMOT', 'GND1', sink(() => (dev.state.awake ? P.iq : 1e-5), 4));
      for (const [a, b] of P.coils) for (const x of [a, b]) h[x] = E.HB('VMOT', 'GND1', x, { mode: 'off', ron: P.rds });
      if (!A) h.FLT = outPin(E, 'FLT', logic, 'GND2', { od: true });
      keep(dev, E, h);
    },
    // re-read the slow control pins (called every substep and on logic edges)
    controls(dev, ctx, tUs = ctx.t || 0) {
      const st = dev.state;
      const rst = input(ctx, dev, 'RST', 0);
      st.rstFloating = rst.floating;
      st.reset = !rst.on;
      const awake = !!input(ctx, dev, 'SLP', 1).on;
      if (awake && !st.awake) st.wakeAt = tUs;                     // waking up: STEP is ignored for wakeUs
      st.awake = awake;
      st.en = !input(ctx, dev, 'EN', 0).on;
      st.micro = MICRO[kind](P.ms.reduce((b, m, k) => b | (input(ctx, dev, m, 0).on << k), 0));
      if (st.reset || !st.awake) st.index = home;                    // sleep and reset both return to home
    },
    coils(dev, ctx) {
      const st = dev.state;
      const lim = clamp(fin(dev.props.currentLimit ?? 1), 0, 3);
      const active = st.ok && st.awake && !st.reset && st.en && !st.tsd && !dev.status.damaged;
      const th = st.index * (Math.PI / 2) / P.U;
      const target = [lim * Math.cos(th), lim * Math.sin(th)];
      P.coils.forEach(([a, b], k) => {
        const t = target[k];
        if (!active || Math.abs(t) < 0.005) { setEl(dev, a, { mode: 'off' }, ctx); setEl(dev, b, { mode: 'off' }, ctx); return; }
        // chopper duty for the measured coil resistance (+3 % so the current limit, not the duty, sets the current)
        const rc = st.rc[k], vm = Math.max(st.vmot, 1);
        const duty = rc > 0 ? clamp(Math.abs(t) * (rc + 2 * P.rds) / vm * 1.03 + 0.01, 0, 1) : 1;
        const [hi, lo] = t > 0 ? [a, b] : [b, a];
        setEl(dev, hi, { mode: 'high', duty: +duty.toFixed(3), imax: +Math.abs(t).toFixed(4) }, ctx);
        setEl(dev, lo, { mode: 'high', duty: 0, imax: Infinity }, ctx);
      });
      st.elecSteps = (st.index - home) / P.U;
    },
    after(dev, S, ctx) {
      const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
      st.vmot = vd(S, 'VMOT', 'GND1'); st.vbridge = Math.max(0, st.vmot);
      if (A) st.vdd = vd(S, 'VDD', 'GND2');
      if (dev.status.damaged) return;
      if (stress(dev, 'overV', st.vmot > P.vabs, dt, 0.05)) return damage(dev, ctx, `${fV(st.vmot)} on VMOT destroyed the ${P.name} (${P.vmax} V maximum).`, `Use a ${P.vmin}–${P.vmax} V motor supply.`, 'VMOT');
      if (stress(dev, 'rev', st.vmot < -1, dt, 0.05)) return damage(dev, ctx, `VMOT was connected backwards: the ${P.name} is destroyed.`, 'Supply + to VMOT, − to GND.', 'VMOT');
      const logicOk = A ? supply(dev, ctx, st.vdd, { min: 3, max: 5.5, abs: 6.5, on: 2.8, use: '3.3 V or 5 V from your board' }, 'VDD') : true;
      st.ok = logicOk && st.vmot > P.vmin - 1.5;
      dev.status.powered = st.ok;
      // RST/SLP/EN/MSx are often only held by a pull-up through another pin (RST joined to SLP): read them from this solve
      model.controls(dev, ctx);
      flag(dev, ctx, 'noVdd', A && !logicOk && st.vmot > 5, 'VDD (logic supply) is not powered, so the A4988 does nothing.', "Connect VDD to your board's 5 V or 3.3 V and GND to GND.", 'VDD');
      flag(dev, ctx, 'lowVmot', logicOk && st.vmot > 0.5 && st.vmot < P.vmin, `VMOT is only ${fV(st.vmot)}; the ${P.name} needs at least ${P.vmin} V.`, `Use an ${P.vmin}–${P.vmax} V motor supply (12 V is typical).`, 'VMOT');
      flag(dev, ctx, 'rst', st.ok && st.rstFloating, 'RST is not connected, so the driver is held in reset and ignores STEP.', 'Connect RST to the SLP pin next to it.', 'RST');
      flag(dev, ctx, 'sleep', st.ok && !st.awake, 'SLP is LOW: the driver is asleep.', 'Drive SLP HIGH (or tie RST and SLP together).', 'SLP', 'info');
      // coil currents (signed, 1A→1B positive), measured resistance for the chopper duty, losses
      let ploss = 0;
      P.coils.forEach(([a, b], k) => {
        const i = cur(S, h[a]), v = vd(S, a, b);
        st.ic[k] = Math.abs(i) > 1e-4 ? i : 0;
        if (Math.abs(i) > 0.02) st.rc[k] = clamp(v / i, 0.1, 1000);
        ploss += S.p(h[a]) + S.p(h[b]);
      });
      st.ivm = P.coils.reduce((acc, [a, b]) => acc + S.iin(h[a]) + S.iin(h[b]), 0) + P.iq;
      thermal(dev, ctx, ploss + P.iq * st.vmot, { Rth: 45, tau: 5, off: 165, on: 140, what: P.name });
      const limit = fin(dev.props.currentLimit ?? 1), safe = A ? 1.2 : 1.5;
      flag(dev, ctx, 'limit', limit > safe, `Current limit ${limit} A per coil: without a heatsink and a fan the ${P.name} overheats above about ${safe} A.`, "Lower the limit to the motor's rating, or add a heatsink and airflow.", null, 'info');
      const hasCap = peerDevs(ctx, dev, 'VMOT').some(d => d.type === 'capacitor');
      flag(dev, ctx, 'cap', st.ok && !hasCap, `No capacitor across VMOT: voltage spikes from the motor leads can destroy the ${P.name}.`, 'Put a 100 µF electrolytic capacitor across VMOT and GND, right at the driver.', 'VMOT', 'info');
      const now = ctx.t || 0;
      flag(dev, ctx, 'pulse', now - st.shortAt < 500000, `STEP pulses are only ${+st.shortUs.toFixed(2)} µs long: the ${P.name} needs them at least ${P.minPulseUs} µs HIGH and ${P.minPulseUs} µs LOW, so it misses steps.`, `Hold STEP HIGH for ${Math.ceil(P.minPulseUs + 0.1)} µs or more (delayMicroseconds(${Math.ceil(P.minPulseUs + 0.1)}) between the two digitalWrite calls; with AccelStepper: stepper.setMinPulseWidth(${Math.ceil(P.minPulseUs + 0.1)})).`, 'STEP');
      flag(dev, ctx, 'wake', now - st.earlyAt < 500000, `STEP pulses came ${+st.earlyMs.toFixed(2)} ms after SLP went HIGH: the ${P.name} needs ${P.wakeUs / 1000} ms to wake up and ignored them.`, `Wait at least ${Math.ceil(P.wakeUs / 1000)} ms after waking the driver (SLP HIGH) before sending steps.`, 'SLP', 'info');
      if (!A) setOut(dev, 'FLT', st.tsd ? 0 : 1, ctx, { float: true });
      model.coils(dev, ctx);
    },
    step(dev, dt, ctx) { model.controls(dev, ctx); model.coils(dev, ctx); },
    onLogic(dev, pin, level, tUs, ctx) {
      const st = dev.state;
      if (pin !== 'STEP') { model.controls(dev, ctx, tUs); model.coils(dev, ctx); return; }
      const prev = st.stepLevel;
      st.stepLevel = level;
      if (level === 0 && prev === 1) {                             // falling edge: was the HIGH time long enough?
        st.fallAt = tUs;
        const w = st.riseAt === null ? Infinity : tUs - st.riseAt;
        if (st.lastStep && w < P.minPulseUs - SLACK_US) { st.index -= st.lastStep; st.shortAt = ctx.t || 0; st.shortUs = w; model.coils(dev, ctx); }
        st.riseAt = null; st.lastStep = 0;
        return;
      }
      if (level !== 1 || prev === 1) return;
      st.riseAt = tUs; st.lastStep = 0;
      if (!st.ok || !st.awake || st.reset) return;
      if (st.fallAt !== null && tUs - st.fallAt < P.minPulseUs - SLACK_US) { st.shortAt = ctx.t || 0; st.shortUs = tUs - st.fallAt; return; }   // LOW too short
      if (tUs - st.wakeAt < P.wakeUs) { st.earlyAt = ctx.t || 0; st.earlyMs = (tUs - st.wakeAt) / 1000; return; }   // still waking up
      const dir = input(ctx, dev, 'DIR', 0).on ? 1 : -1;
      st.lastStep = dir * P.U / st.micro;
      st.index += st.lastStep;
      model.coils(dev, ctx);
    },
    info(dev) {
      const st = dev.state;
      const state = !st.ok ? 'no power' : st.reset ? 'held in reset' : !st.awake ? 'asleep' : !st.en ? 'outputs disabled (EN high)' : st.tsd ? 'thermal shutdown' : 'running';
      return [['State', state], ['Microstep', st.micro === 1 ? 'full step' : `1/${st.micro}`], ['Position', `${st.elecSteps.toFixed(st.micro > 1 ? 2 : 0)} full steps`],
        ['Current limit', `${fin(dev.props.currentLimit ?? 1).toFixed(2)} A`], ['Coils', `${fA(st.ic[0])} / ${fA(st.ic[1])}`], ['VMOT', fV(st.vmot)], ['Chip', fC(st.tempC)]];
    },
    power: dev => ({ role: 'load', v: dev.state.vmot || 0, i: dev.state.ivm || 0, note: `${P.name} motor supply` }),
  };
  return model;
}

// ---------------------------------------------------------------------------------------------------------------
// ULN2003 board: each input drives a Darlington through 2.7 kΩ (2 × Vbe); the output sinks to GND with ~0.9 V
// saturation. Clamp diodes return to the motor + (OUTCOM = VCC on the board). LEDs A–D light when a channel sinks.
const ULN = [['IN1', 'OUTA'], ['IN2', 'OUTB'], ['IN3', 'OUTC'], ['IN4', 'OUTD']];
const uln2003 = {
  init(dev) { Object.assign(dev.state, { leds: [false, false, false, false], tempC: 25 }); },
  build(dev, E) {
    const h = {};
    E.R('VCC', 'OUTCOM', 0.01);
    ULN.forEach(([i, o], k) => {
      const b = E.node('b' + k), e = E.node('e' + k);
      h['r' + k] = E.R(i, b, 2700);
      E.D(b, e, 'si'); E.D(e, 'GND', 'si');
      h[o] = E.HB('OUTCOM', 'GND', o, { mode: 'off', dropLo: 0.85, ron: 1.0, imax: 0.6 });
      const n = E.node('led' + k);
      E.R('OUTCOM', n, 1000);
      h['led' + k] = E.D(n, o, 'led:red');
    });
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VCC', 'GND');
    st.iout = ULN.map(([, o]) => -cur(S, h[o]));
    st.ib = ULN.map((_, k) => cur(S, h['r' + k]));
    st.leds = ULN.map((_, k) => avgCur(S, h['led' + k]) > 5e-4);
    dev.status.powered = st.vcc > 4;
    const P = ULN.reduce((a, [, o]) => a + S.p(h[o]), 0);
    thermal(dev, ctx, P, { Rth: 70, tau: 15, off: 150, on: 120, what: 'ULN2003' });
    const peak = Math.max(...st.iout.map(Math.abs));
    flag(dev, ctx, 'over', peak > 0.5, `${fA(peak)} through one channel: the ULN2003 handles 500 mA per channel.`, 'Use a smaller load or a MOSFET.', 'OUTA');
    flag(dev, ctx, 'vcc', st.vcc > 12.5, `VCC is ${fV(st.vcc)}: the board is meant for 5–12 V motors.`, 'Use 5 V for the 28BYJ-48 (5 V version).', 'VCC');
    uln2003.update(dev, ctx);
  },
  update(dev, ctx) {
    const st = dev.state;
    ULN.forEach(([i, o], k) => {
      const s = input(ctx, dev, i, 0);
      // base current needs about 2 V at the input (2.7 kΩ + two diode drops) for a saturated output
      const on = s.on && (st.ib?.[k] ?? 1) > 2e-4 && !st.tsd && !dev.status.damaged;
      setEl(dev, o, on ? { mode: 'low', duty: s.duty } : { mode: 'off', duty: 1 }, ctx);
    });
  },
  step(dev, dt, ctx) { uln2003.update(dev, ctx); },
  onLogic(dev, pin, level, tUs, ctx) { if (pin.startsWith('IN')) uln2003.update(dev, ctx); },
  info(dev) {
    const st = dev.state;
    return [['Supply', fV(st.vcc)], ['LEDs A B C D', st.leds.map(x => (x ? '●' : '○')).join(' ')], ['Channel current', (st.iout || []).map(i => fA(Math.max(0, i))).join(', ')]];
  },
  power: dev => ({ role: 'load', v: dev.state.vcc || 0, i: (dev.state.iout || []).reduce((a, b) => a + Math.max(0, b), 0), note: 'Stepper coils through the ULN2003' }),
};

// ---------------------------------------------------------------------------------------------------------------
// 5 V relay module: IN drives an opto LED through 1 kΩ (active-low: from DC+ into IN; active-high: from IN to DC−);
// the opto turns on the low-side coil transistor (70 Ω coil, 71 mA at 5 V, 1N4148 flyback diode across the coil).
// The armature pulls in above 3.75 V (75 %) after ~10 ms and drops out below ~1 V after ~5 ms. A 3.3 V board driving
// an active-low module powered from 5 V leaves ~0.5 mA in the opto at HIGH — often not enough to switch it off.
const relay = {
  init(dev) { Object.assign(dev.state, { drive: false, closed: false, clicks: 0, moveAt: null, vcoil: 0 }); },
  build(dev, E) {
    const st = dev.state, low = dev.props.activeLow !== false;
    const a = E.node('opto');
    let opto;
    if (low) { E.R('DC+', a, 1000); opto = E.D(a, 'IN', 'led:ir'); }
    else { E.R('IN', a, 1000); opto = E.D(a, 'DC-', 'led:ir'); }
    const c = E.node('coil');
    const coil = E.R('DC+', c, 70);
    E.D(c, 'DC+', 'si');                                             // flyback diode
    const coilSw = E.SW(c, 'DC-', st.drive, 0.3);                   // coil transistor (≈0.1 V at 70 mA)
    ledTo(E, 'DC+', c, 1000, 'red', 'on');
    ledTo(E, 'DC+', 'DC-', 1000, 'red', 'pwr');
    const no = E.SW('COM', 'NO', st.closed, 0.03), nc = E.SW('COM', 'NC', !st.closed, 0.03);
    keep(dev, E, { opto, coilSw, coil, no, nc, c });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
    st.vcc = vd(S, 'DC+', 'DC-');
    st.iopto = avgCur(S, h.opto);
    st.icoil = cur(S, h.coil);
    st.vcoil = fin(S.vd('DC+', h.c));
    st.ok = supply(dev, ctx, st.vcc, { min: 4.5, max: 5.5, abs: 8, on: 0.5, use: '5 V' }, 'DC+');
    dev.status.powered = st.vcc > 3;
    // opto + transistor: on above ~1 mA of LED current, off below ~0.4 mA
    const drive = st.iopto > 1e-3 ? true : st.iopto < 4e-4 ? false : st.drive;
    if (drive !== st.drive) { st.drive = drive; setEl(dev, 'coilSw', { on: drive }, ctx); }
    flag(dev, ctx, 'weak', drive && st.vcoil > 0.5 && st.vcoil < 3.75, `The relay coil only gets ${fV(st.vcoil)}: a 5 V relay needs at least 3.75 V to pull in.`, 'Power DC+ from 5 V (not 3.3 V).', 'DC+');
    flag(dev, ctx, 'stuck', st.ok && dev.props.activeLow !== false && st.iopto > 3e-4 && st.iopto < 1e-3 && st.drive, 'IN is HIGH but only reaches ~3.3 V, so the opto still conducts and the relay will not switch off.', 'Power the relay module\'s opto side from 3.3 V (separate JD-VCC), use an active-high module, or add a transistor.', 'IN');
    const iContact = Math.max(Math.abs(cur(S, h.no)), Math.abs(cur(S, h.nc))), iRms = rmsAvg(st, 'contact', iContact, dt, 1);
    flag(dev, ctx, 'contact', iRms > 10, `More than 10 A has been flowing through the relay contacts for about a second (${fA(iContact)} now): they are rated 10 A.`, 'Switch smaller loads or use a bigger relay/contactor.', 'COM');
    if (stress(dev, 'weld', iContact > 15, dt, 1)) damage(dev, ctx, `The relay contacts welded shut at ${fA(iContact)}.`, 'Keep the switched current under 10 A.', 'COM');
  },
  step(dev, dt, ctx) {
    const st = dev.state, t = ctx.t || 0;
    if (dev.status.damaged) return;
    const want = st.drive && st.vcoil >= 3.75 ? true : st.vcoil < 1.0 ? false : st.closed;
    if (want === st.closed) { st.moveAt = null; return; }
    if (st.moveAt === null) st.moveAt = t + (want ? 10000 : 5000);   // armature travel time
    if (t >= st.moveAt) {
      st.closed = want; st.moveAt = null; st.clicks++;
      setEl(dev, 'no', { on: want }, null); setEl(dev, 'nc', { on: !want }, ctx);
    }
  },
  info(dev) {
    const st = dev.state;
    return [['Contacts', st.closed ? 'COM–NO closed' : 'COM–NC closed'], ['Coil', `${fV(st.vcoil || 0)}, ${fA(st.icoil || 0)}`], ['Input (opto)', fA(st.iopto || 0)],
      ['Trigger', dev.props.activeLow !== false ? 'LOW = on' : 'HIGH = on']];
  },
  power: dev => ({ role: 'load', v: dev.state.vcc || 0, i: (dev.state.icoil || 0) + 0.004, note: 'Relay coil ~71 mA at 5 V' }),
};

// ---------------------------------------------------------------------------------------------------------------
// IRF520 module: SIG → 1 kΩ → gate, 10 kΩ gate pull-down; low-side switch between V− and GND (load from VIN/V+).
// The IRF520 is not logic-level: drain current is limited by the gate voltage (Vth ≈ 3.6 V, ~1 A at the 4.5 V a
// 5 V pin gives through the divider, almost nothing from 3.3 V), and in that half-on state it gets hot.
// Fully on (10 V gate) it is 0.27 Ω. With PWM the averaged switch gives duty × supply to the load.
const isat = vg => 1.0 * Math.max(0, vg - 3.55) ** 2;
const irf520 = {
  init(dev) { Object.assign(dev.state, { tempC: 25 }); },
  build(dev, E) {
    E.R('VIN', 'V+', 0.005); E.R('GND', 'GNDP', 0.005);
    const g = E.node('g');
    const rg = E.R('SIG', g, 1000);
    E.R(g, 'GND', 10000);
    E.D('GNDP', 'V-', 'si');                                         // body diode
    const st = dev.state;
    const fet = E.HB('V+', 'GNDP', 'V-', st.shorted ? { mode: 'low', duty: 1, ron: 0.05 } : { mode: 'off', ron: 0.27 });
    keep(dev, E, { rg, fet, g });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
    st.vg = fin(S.vd(h.g, 'GND')); st.duty = S.duty ? S.duty(h.rg) : 1;
    st.vin = vd(S, 'VIN', 'GNDP');
    const g = S.get(h.fet);
    st.id = g ? -g.i : 0; st.pd = S.p(h.fet);
    if (st.shorted) return;
    st.isat = isat(st.vg);
    const on = st.isat > 1e-3;
    setEl(dev, 'fet', on ? { mode: 'low', duty: st.duty, imax: Math.max(st.isat, 1e-3), ron: 0.27 } : { mode: 'off' }, ctx);
    heat(st, st.pd, dt, 65, 30);
    flag(dev, ctx, 'half', on && st.id > 0.3 && st.isat < 8 && Math.abs(st.id) > 0.7 * st.isat, `The MOSFET is only half on (gate ${fV(st.vg)}): it limits the load to about ${fA(st.isat)} and heats up.`, 'The IRF520 needs ~10 V on its gate. Use a logic-level MOSFET module (IRLZ44N, AO3400) or a gate driver.', 'SIG');
    flag(dev, ctx, 'hot', st.tempC > 110, `The MOSFET is at ${Math.round(st.tempC)} °C (${fW(st.pd)} lost in it).`, 'Fit a heatsink, or use a logic-level MOSFET that switches fully on.', 'V-');
    flag(dev, ctx, 'vin', st.vin > 24.5, `${fV(st.vin)} on VIN: the module is rated for loads up to 24 V.`, 'Keep the load supply at 24 V or less.', 'VIN');
    if (stress(dev, 'burn', st.tempC > 175, dt, 0.5)) {
      // a MOSFET that dies from heat usually fails short: the load stays on
      st.shorted = true;
      setEl(dev, 'fet', { mode: 'low', duty: 1, imax: Infinity, ron: 0.05 }, ctx);
      damage(dev, ctx, 'The IRF520 overheated and failed shorted: the load is now always on.', 'Use a logic-level MOSFET (or 10 V gate drive) and a heatsink for big loads.', 'V-');
    }
    dev.status.powered = st.vin > 1;
  },
  info(dev) {
    const st = dev.state;
    return [['Gate', `${fV(st.vg || 0)}${st.duty < 1 ? ` (PWM ${fPct(st.duty)})` : ''}`], ['Load current', fA(st.id || 0)], ['Max at this gate', st.shorted ? 'failed short' : fA(st.isat || 0)],
      ['MOSFET', `${fW(st.pd || 0)}, ${fC(st.tempC)}`]];
  },
  power: dev => ({ role: 'load', v: dev.state.vin || 0, i: Math.abs(dev.state.id || 0), note: 'Load switched by the IRF520' }),
};

export const DRIVERS = {
  l298n, l9110s, tb6612fng: tb6612, drv8833, a4988: stepDriver('a4988'), drv8825: stepDriver('drv8825'), uln2003,
  relay_1ch: relay, mosfet_irf520: irf520,
};
