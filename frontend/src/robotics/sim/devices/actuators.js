// Servos, DC motors (incl. pump, vibration module, N20 with encoder) and steppers: the electrical side of the
// actuator hand-off (CONTRACTS §7). Datasheet constants come from the manifest `spec`, so R-phys derives torque and
// speed from the same numbers:
//   DC motor winding R = vNom / stallA, back-EMF kE (V·s/rad at the motor shaft) = (vNom − R·noLoadA) / ω_motor(no load)
// R-sim-dev writes dev.drive, R-phys writes dev.phys:
//   servo_*   drive { pulseUs | null, vSupply }          phys.iDemand (A) sets the supply current
//   motor_*   drive { v, i }                             phys.motorOmega (rad/s) gives the back-EMF
//   stepper_* drive { ia, ib, steps? } / { coils: [iA, iB, iC, iD] }
import { MODULE } from '../../manifest.js';
import {
  clamp, fin, fV, fA, fPct, keep, handles, setEl, vd, cur, avgCur, rail, sink, flag, damage, stress, heat,
  outPin, setOut, rng, peerDevs,
} from './util.js';

export function dcConstants(spec) {
  const R = spec.vNom / spec.stallA;
  const wNoLoad = spec.noLoadRpm * spec.gear * 2 * Math.PI / 60;
  return { R, kE: (spec.vNom - R * spec.noLoadA) / wNoLoad };
}

// ---------------------------------------------------------------------------------------------------------------
// Servo: E.LOAD(VCC, GND) whose current follows the mechanics' demand (phys.iDemand), scaled with the actual supply
// voltage (stall current = V / R_winding). Pulses are decoded from the SIG driver; a valid servo frame is a 400–2700 µs
// pulse every 2.5–40 ms. Below ~3.5 V the servo's electronics jitter, below ~3 V they reset (no pulses reach the motor).
// Supply (datasheets, manifest spec): SG90 / MG90S / FS90R 4.8–6 V, up to 7.2 V with a shorter life (an info note: a
// fresh 4 × AA pack gives 6.3–6.4 V and is a perfectly good servo supply); MG996R 4.8–7.2 V; DS3218 4.8–6.8 V. Above
// the maximum it warns; above the absolute limit (vAbs) for half a second the electronics fail.
function servo(type) {
  const def = MODULE[type], spec = def.spec;
  const vLow = Math.min(...spec.torque.map(t => t[0]));
  const vOk = spec.vOk ?? Math.max(...spec.torque.map(t => t[0])), vMax = spec.vMax ?? vOk, vAbs = spec.vAbs ?? vMax + 1.2;
  const short = def.name.split(' ')[0];
  // the fixes are the same every time; a message with a reading in it is only written when its warning starts
  const FIX_HIGH = `Use a ${vLow}–${vOk} V supply (a UBEC or 4 × AA).`, FIX_WARM = `For a long life use ${vLow}–${vOk} V (a 5 V or 6 V UBEC).`;
  const FIX_BROWN = `Give the servos their own 5–6 V supply that can deliver ${fA(spec.stallA)} per servo, and join its GND to the board's GND.`;
  return {
    init(dev, ctx) {
      dev.drive = { pulseUs: null, vSupply: 0 };
      Object.assign(dev.state, { vcc: 0, i: 0, pulseUs: null, why: 'nosig', jit: rng(dev, ctx) });
    },
    build(dev, E) {
      const { n: vcc, sense } = rail(E, 'VCC');
      E.LOAD(vcc, 'GND', v => {
        const ph = dev.phys || {}, vRef = dev.drive.vSupply > 3 ? dev.drive.vSupply : spec.torque[0][0];
        const demand = Number.isFinite(ph.iDemand) ? ph.iDemand : dev.drive.pulseUs ? spec.idleA * 2 : spec.idleA;
        return spec.idleA * clamp(v / 2.5, 0, 1) + Math.max(0, demand - spec.idleA) * clamp(v / vRef, 0, 1.5);
      });
      keep(dev, E, { sense });
    },
    after(dev, S, ctx) {
      const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
      st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense);
      dev.drive.vSupply = Math.max(0, st.vcc);
      if (dev.status.damaged) return;
      if (stress(dev, 'rev', st.vcc < -1, dt, 0.05)) return damage(dev, ctx, 'The servo was powered backwards (red and brown wires swapped): its electronics are destroyed.', 'Brown/black = GND, red = V+, orange/yellow = signal. Replace the servo.', 'VCC');
      if (stress(dev, 'over', st.vcc > vAbs + 0.05, dt, 0.5)) return damage(dev, ctx, `${fV(st.vcc)} burnt out the ${short} (${vLow}–${vMax} V).`, `Power servos from ${vOk <= 6 ? '5–6 V' : `5–${vMax} V`}, e.g. a UBEC or 4 × AA.`, 'VCC');
      const high = st.vcc > vMax + 0.05, warm = vMax > vOk && st.vcc > vOk + 0.1 && st.vcc <= vMax + 0.05;
      flag(dev, ctx, 'high', high, high ? `Servo supply is ${fV(st.vcc)}, above the ${short}'s ${vMax} V maximum: it can fail.` : '', FIX_HIGH, 'VCC');
      flag(dev, ctx, 'warm', warm, warm ? `Servo supply is ${fV(st.vcc)}: a little above the ${short}'s ${vLow}–${vOk} V range. It works up to ${vMax} V, a bit faster, but wears sooner.` : '', FIX_WARM, 'VCC', 'info');
      dev.status.powered = st.vcc > 3.0;
      const sagging = st.vcc > 0.5 && st.vcc < 3.5 && (dev.drive.pulseUs || st.i > spec.idleA * 3);
      flag(dev, ctx, 'brown', sagging, sagging ? `The servo's supply sagged to ${fV(st.vcc)}: it twitches and resets instead of moving.` : '', FIX_BROWN, 'VCC');
      const stall = !!dev.phys?.stalled && st.i > spec.stallA * 0.6;
      flag(dev, ctx, 'stall', stall, stall ? `Stalled: drawing ${fA(st.i)} and getting hot.` : '', 'Reduce the load, shorten the arm, or use a stronger servo.', null, 'info');
    },
    step(dev, dt, ctx) {
      const st = dev.state;
      const lv = ctx.level(dev, 'SIG'), s = ctx.sig(dev, 'SIG');
      let pulse = null, why = 'ok';
      if (dev.status.damaged) why = 'dead';
      else if (!dev.status.powered) why = 'nopower';
      else if (!s) why = 'nosig';
      else if (lv === null || lv === undefined) why = 'nognd';
      else {
        let periodUs = s.periodUs || (s.freq > 0 ? 1e6 / s.freq : 0);
        let p = s.pulseUs || (s.duty > 0 && s.duty < 1 && periodUs ? s.duty * periodUs : 0);
        if (!p || !periodUs) why = 'steady';
        else if (periodUs < 2500 || periodUs > 40000) why = 'freq';
        else if (p < 400 || p > 2700) why = 'range';
        else {
          if (st.vcc < 3.5) p += (st.jit() - 0.5) * 120;            // weak supply: the servo amplifier jitters
          pulse = p;
        }
        if (st.vcc < 3.0) pulse = null;
      }
      st.pulseUs = pulse; st.why = why;
      dev.drive.pulseUs = pulse;
      flag(dev, ctx, 'nognd', why === 'nognd', 'The servo sees no signal: its GND is not joined to the GND of the board that sends the pulses.', 'Connect the servo supply GND to the board GND (common ground).', 'SIG');
      flag(dev, ctx, 'freq', why === 'freq', why === 'freq' ? `SIG carries ${Math.round(s?.freq || 0)} Hz PWM, not 50 Hz servo pulses (analogWrite() is not a servo signal).` : '', 'Use the Servo library: myServo.attach(pin); myServo.write(90);', 'SIG');
      flag(dev, ctx, 'range', why === 'range', why === 'range' ? `Pulse of ${Math.round(s?.pulseUs || 0)} µs is outside what a servo understands (≈500–2500 µs).` : '', 'Send pulses between 500 and 2500 µs (Servo.write(0…180) does this).', 'SIG');
    },
    info(dev) {
      const st = dev.state, ph = dev.phys || {};
      const rows = [];
      if (def.continuous) rows.push(['Speed', Number.isFinite(ph.speed) ? fPct(ph.speed) : '—']);
      else rows.push(['Angle', Number.isFinite(ph.angle) ? `${Math.round(ph.angle)}°` : '—']);
      rows.push(['Pulse', st.pulseUs ? `${Math.round(st.pulseUs)} µs` : { nosig: 'no signal', nognd: 'no common ground', steady: 'steady level (no pulses)', freq: 'wrong PWM frequency', range: 'pulse out of range', nopower: 'no power', dead: 'damaged', ok: 'reset (low voltage)' }[st.why]],
        ['Supply', fV(st.vcc)], ['Current', fA(st.i)]);
      if (Number.isFinite(ph.loadKgCm)) rows.push(['Load', `${ph.loadKgCm.toFixed(2)} kg·cm${ph.stalled ? ' (stalled)' : ''}`]);
      return rows;
    },
    power: dev => ({ role: 'load', v: dev.state.vcc || 0, i: dev.state.i || 0, imax: spec.stallA, note: `${def.name.split(' ')[0]}: up to ${fA(spec.stallA)} when stalled` }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Brushed DC motor: winding R + back-EMF from the mechanics. Over-volting and long stalls heat the winding.
// Over-voltage is judged on the average voltage over about a second, against the datasheet's operating range
// (vMin–vMax: 3–6 V for the TT, N20, 130 motor and pump) plus 10 % for a fresh battery: a PWM-driven motor or a
// balance bot's short full-power bursts are fine; a 6 V motor run steadily from 8 V wears out quickly.
function dcMotor(type, a = 'M+', b = 'M-') {
  const spec = MODULE[type].spec, k = dcConstants(spec);
  return {
    k,
    init(dev) { dev.drive = { v: 0, i: 0 }; Object.assign(dev.state, { v: 0, i: 0, tempC: 25 }); },
    build(dev, E) { keep(dev, E, { m: E.MOTOR(a, b, { R: k.R, kE: k.kE }, dev.phys) }); },
    after(dev, S, ctx) { motorAfter(dev, S, ctx, spec, k, handles(dev).m, a, b); },
    info: dev => motorInfo(dev),
    power: dev => ({ role: 'load', v: Math.abs(dev.state.v), i: Math.abs(dev.state.i), imax: spec.stallA, note: `motor: ${fA(spec.noLoadA)} free, ${fA(spec.stallA)} stalled at ${spec.vNom} V` }),
  };
}
function motorAfter(dev, S, ctx, spec, k, h, a, b) {
  const st = dev.state, dt = ctx.dt ?? 0.001;
  const duty = S.duty ? S.duty(h) : 1;
  st.v = vd(S, a, b) * duty; st.i = avgCur(S, h);
  dev.drive.v = st.v; dev.drive.i = st.i;
  dev.status.powered = Math.abs(st.i) > spec.noLoadA * 0.2;
  heat(st, st.i * st.i * k.R, dt, 30, 20);                       // winding: ~30 °C/W, 20 s time constant
  const vMax = spec.vMax ?? spec.vNom, vAvg = (st.vAvg = (st.vAvg || 0) + (Math.abs(st.v) - (st.vAvg || 0)) * Math.min(1, dt / 1));
  flag(dev, ctx, 'overV', vAvg > vMax * 1.1, `${fV(vAvg)} across a ${spec.vMin ?? 0}–${vMax} V motor: it spins faster than it is built for, runs hot and wears out its brushes and gears.`, `Keep it at ${vMax} V or below: use a lower supply, or a smaller PWM duty (analogWrite) for this motor.`, a);
  flag(dev, ctx, 'hot', st.tempC > 110, 'The motor winding is getting very hot (stalled or overloaded).', 'Reduce the load or the voltage; do not keep a motor stalled.', a);
  if (stress(dev, 'burn', st.tempC > 160, dt, 2)) damage(dev, ctx, 'The motor winding overheated and burnt out.', 'Avoid long stalls and over-voltage; add a current limit.', a);
}
function motorInfo(dev) {
  const st = dev.state, ph = dev.phys || {};
  return [['Voltage', fV(st.v)], ['Current', fA(st.i)], ['Speed', Number.isFinite(ph.rpm) ? `${Math.round(ph.rpm)} rpm` : '—'], ['Winding', `${Math.round(st.tempC)} °C`]];
}

// N20 with a magnetic quadrature encoder (two Hall sensors, open-drain outputs with 10 kΩ pull-ups on the board).
// phys.encoderCount is the 4× count; C1 leads C2 for positive counts. Every count is one edge on C1 or C2, sent in
// order with its own time inside the substep (ctx.driveAt), so interrupt code and the Encoder library count every one
// of them, at any speed the motor reaches (up to EDGE_BUDGET edges per 1 ms; beyond that the outputs jump to the
// right state). While it turns faster than one edge per substep the outputs also describe the channel frequency, with
// C2 a quarter period behind C1 (pulseIn() and polling see a real quadrature signal).
const QA = [0, 1, 1, 0], QB = [0, 0, 1, 1];
const EDGE_BUDGET = 200;
const LV = [{ level: 0 }, { level: 1 }];              // shared patches / descriptors (read, never kept)
const quad = c => ((c % 4) + 4) % 4;
// one output edge at time t (µs): the open-drain stage in the circuit, the level for the logic layer
function encEdge(dev, pin, level, ctx, t, powered) {
  const o = dev.state._out || (dev.state._out = {});
  if (o[pin] === level && o[pin + '#p'] === powered) return;
  o[pin] = level; o[pin + '#p'] = powered;
  setEl(dev, pin, LV[level], ctx);
  if (ctx.driveAt) ctx.driveAt(dev, pin, powered ? LV[level] : null, t);
  else ctx.drive?.(dev, pin, powered ? LV[level] : null);
}
// the channel's square wave (duty 0.5) for sampled reads: high over [a, a + ½) of the quadrature cycle x (q = ⌊4x⌋)
function encWave(q, dir, f, t1, a, level) {
  const x1 = (q + 0.5) / 4, u = t1 * 1e-6 * f;
  return { level, freq: f, duty: 0.5, phase: dir > 0 ? x1 - u - a : a + 0.5 - x1 - u, edges: true };
}
function n20enc() {
  const base = dcMotor('motor_n20_enc', 'M1', 'M2');
  return {
    ...base,
    init(dev) { base.init(dev); dev.state.count = 0; },
    build(dev, E) {
      const { n: vcc, sense } = rail(E, 'VCC');
      E.LOAD(vcc, 'GND', sink(0.006, 2.5));
      E.R('C1', vcc, 10000); E.R('C2', vcc, 10000);
      keep(dev, E, { m: E.MOTOR('M1', 'M2', { R: base.k.R, kE: base.k.kE }, dev.phys), sense, C1: outPin(E, 'C1', vcc, 'GND', { od: true }), C2: outPin(E, 'C2', vcc, 'GND', { od: true }) });
    },
    after(dev, S, ctx) {
      const h = handles(dev), st = dev.state;
      motorAfter(dev, S, ctx, MODULE.motor_n20_enc.spec, base.k, h.m, 'M1', 'M2');
      st.vcc = vd(S, 'VCC', 'GND'); st.ienc = cur(S, h.sense);
      st.encOn = st.vcc > 2.7;
    },
    step(dev, dt, ctx) {
      const st = dev.state, target = Math.round(fin(dev.phys?.encoderCount));
      const diff = target - st.count, powered = !!st.encOn;    // the outputs follow the encoder supply
      if (diff === 0) {
        if (st.fast) {
          st.fast = false;
          const q = quad(st.count);
          ctx.drive(dev, 'C1', powered ? LV[QA[q]] : null); ctx.drive(dev, 'C2', powered ? LV[QB[q]] : null);
        }
        return;
      }
      const n = Math.abs(diff), dir = diff > 0 ? 1 : -1, t1 = ctx.t, span = dt * 1e6;
      if (powered && n <= EDGE_BUDGET) {
        // the edges of the last substep in order, evenly spread, the last one half an edge before its end
        for (let k = 1; k <= n; k++) {
          st.count += dir;
          const q = quad(st.count), tk = t1 - span * (n - k + 0.5) / n;
          encEdge(dev, 'C1', QA[q], ctx, tk, true); encEdge(dev, 'C2', QB[q], ctx, tk, true);
        }
      } else {
        st.count = target;
        const q = quad(st.count);
        setOut(dev, 'C1', QA[q], ctx, { powered }); setOut(dev, 'C2', QB[q], ctx, { powered });
      }
      if (n > 1 && powered) {
        const q = quad(st.count), f = n / dt / 4;
        ctx.drive(dev, 'C1', encWave(q, dir, f, t1, 0.25, QA[q]));
        ctx.drive(dev, 'C2', encWave(q, dir, f, t1, 0.5, QB[q]));
        st.fast = true;
      } else if (st.fast) {
        st.fast = false;
        const q = quad(st.count);
        ctx.drive(dev, 'C1', powered ? LV[QA[q]] : null); ctx.drive(dev, 'C2', powered ? LV[QB[q]] : null);
      }
    },
    info: dev => [...motorInfo(dev), ['Encoder count', String(dev.state.count)], ['Encoder supply', dev.state.encOn ? fV(dev.state.vcc) : 'not powered']],
  };
}

// Vibration motor module: IN → 1 kΩ → NPN; the motor (with a 33 Ω series resistor so 5 V suits the 3 V motor)
// runs from VCC through the transistor. PWM on IN gives a proportional average voltage.
function vibration() {
  const spec = MODULE.vibration_motor.spec, k = dcConstants(spec);
  return {
    init(dev) { dev.drive = { v: 0, i: 0 }; Object.assign(dev.state, { v: 0, i: 0, tempC: 25 }); },
    build(dev, E) {
      const b = E.node('b'), m = E.node('m'), c = E.node('c');
      const rb = E.R('IN', b, 1000);
      E.D(b, 'GND', 'si');
      E.R('VCC', m, 33);
      const mot = E.MOTOR(m, c, { R: k.R, kE: k.kE }, dev.phys);
      const sw = E.HB('VCC', 'GND', c, { mode: 'off', ron: 0.5, dropLo: 0.15 });
      keep(dev, E, { rb, mot, sw, c, m });
    },
    after(dev, S, ctx) {
      const st = dev.state, h = handles(dev);
      const ib = cur(S, h.rb), duty = S.duty ? S.duty(h.rb) : 1;
      const on = ib > 3e-4;
      setEl(dev, 'sw', { mode: on ? 'low' : 'off', duty: on ? duty : 1 }, ctx);
      st.v = vd(S, h.m, h.c); st.i = cur(S, h.mot); st.ib = ib * duty;
      dev.drive.v = st.v; dev.drive.i = st.i;
      st.vcc = vd(S, 'VCC', 'GND');
      dev.status.powered = st.vcc > 2;
      st.on = Math.abs(st.i) > spec.noLoadA * 0.3;
    },
    info: dev => [['Input', fA(dev.state.ib || 0)], ...motorInfo(dev)],
    power: dev => ({ role: 'load', v: dev.state.vcc || 0, i: Math.abs(dev.state.i), note: 'Vibration motor ~60–120 mA' }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Steppers. The motor only stamps its coils; the driver decides the currents. Coil currents go to dev.drive.
// A STEP/DIR driver also reports its electrical position (full steps, unwrapped) as drive.steps, so fast step rates
// are not aliased by the 1 ms solve.
const stepper28 = {
  init(dev) { dev.drive = { coils: [0, 0, 0, 0] }; dev.state.coils = [0, 0, 0, 0]; },
  build(dev, E) {
    const s = MODULE.stepper_28byj48.spec, h = {};
    for (const p of ['A', 'B', 'C', 'D']) h[p] = E.R('COM', p, s.coilOhm);
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), s = MODULE.stepper_28byj48.spec;
    st.coils = ['A', 'B', 'C', 'D'].map(p => avgCur(S, h[p]));
    dev.drive.coils = st.coils.slice();
    st.vcom = Math.max(...['A', 'B', 'C', 'D'].map(p => Math.abs(vd(S, 'COM', p))));
    dev.status.powered = st.coils.some(i => Math.abs(i) > 0.02);
    const iMax = Math.max(...st.coils.map(Math.abs));
    flag(dev, ctx, 'hot', iMax > 1.6 * s.vNom / s.coilOhm, `Coil current ${fA(iMax)} is far above the 5 V rating: the motor overheats.`, 'Run the 5 V 28BYJ-48 from 5 V.', 'COM');
  },
  info(dev) {
    const ph = dev.phys || {}, c = dev.state.coils;
    return [['Coils A B C D', c.map(i => (Math.abs(i) > 0.02 ? '●' : '○')).join(' ')], ['Coil current', fA(Math.max(...c.map(Math.abs)))],
      ['Angle', Number.isFinite(ph.angle) ? `${ph.angle.toFixed(1)}°` : '—'], ['Steps', Number.isFinite(ph.steps) ? String(ph.steps) : '—']];
  },
  power: dev => ({ role: 'load', v: dev.state.vcom || 0, i: dev.state.coils.reduce((a, b) => a + Math.abs(b), 0), note: '28BYJ-48: ~100 mA per energised coil at 5 V' }),
};
const nema17 = {
  init(dev) { dev.drive = { ia: 0, ib: 0 }; Object.assign(dev.state, { ia: 0, ib: 0, tempC: 25 }); },
  build(dev, E) {
    const s = MODULE.stepper_nema17.spec;
    keep(dev, E, { a: E.R('A+', 'A-', s.coilOhm), b: E.R('B+', 'B-', s.coilOhm) });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), s = MODULE.stepper_nema17.spec, dt = ctx.dt ?? 0.001;
    st.ia = avgCur(S, h.a); st.ib = avgCur(S, h.b);
    dev.drive.ia = st.ia; dev.drive.ib = st.ib;
    // the bridge voltage the driver can put across a coil limits the current at speed (R-phys reads vSupply)
    const drv = peerDevs(ctx, dev, 'A+').find(d => Number.isFinite(d.state?.vbridge));
    dev.drive.vSupply = drv ? drv.state.vbridge : Math.max(Math.abs(vd(S, 'A+', 'A-')), Math.abs(vd(S, 'B+', 'B-')));
    dev.status.powered = Math.abs(st.ia) + Math.abs(st.ib) > 0.05;
    heat(st, (st.ia ** 2 + st.ib ** 2) * s.coilOhm, dt, 15, 120);
    const peak = Math.max(Math.abs(st.ia), Math.abs(st.ib));
    flag(dev, ctx, 'over', peak > s.ratedA * 1.3, `Coil current ${fA(peak)} is above the motor's ${s.ratedA} A rating.`, `Set the driver's current limit to ${s.ratedA} A or less.`, 'A+');
    flag(dev, ctx, 'hot', st.tempC > 90, `The stepper body is at ${Math.round(st.tempC)} °C.`, 'Lower the driver current limit.', 'A+');
  },
  info(dev) {
    const st = dev.state, ph = dev.phys || {};
    return [['Coil A', fA(st.ia)], ['Coil B', fA(st.ib)], ['Angle', Number.isFinite(ph.angle) ? `${ph.angle.toFixed(1)}°` : '—'],
      ['Missed steps', Number.isFinite(ph.missed) ? String(ph.missed) : '—'], ['Temperature', `${Math.round(st.tempC)} °C`]];
  },
  power: dev => ({ role: 'load', v: 0, i: Math.abs(dev.state.ia) + Math.abs(dev.state.ib), note: 'NEMA 17 coils (fed by the driver)' }),
};

export const ACTUATORS = {
  servo_sg90: servo('servo_sg90'), servo_mg90s: servo('servo_mg90s'), servo_mg996r: servo('servo_mg996r'),
  servo_ds3218: servo('servo_ds3218'), servo_fs90r: servo('servo_fs90r'),
  motor_tt: dcMotor('motor_tt'), motor_n20: dcMotor('motor_n20'), motor_n20_enc: n20enc(), motor_130: dcMotor('motor_130'),
  pump_5v: dcMotor('pump_5v'), vibration_motor: vibration(),
  stepper_28byj48: stepper28, stepper_nema17: nema17,
};
