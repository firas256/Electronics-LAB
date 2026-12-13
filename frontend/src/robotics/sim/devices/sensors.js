// Sensors. Every model reads what it senses from dev.env (set by the user with sim.setEnv, or by R-phys for sensors
// mounted on a kit) and produces real electrical outputs: ratiometric analog outputs (E.GPIO in analog mode with the
// module's real source resistance), open-collector comparator outputs with the module's 10 kΩ pull-up and LED, and
// the timing-based protocols (HC-SR04 echo, DHT, HX711, DS18B20 1-Wire).
import {
  clamp, fin, fV, fA, fC, fPct, hex, keep, handles, setEl, vd, cur, rail, sink, ledTo, input, flag, damage, stress,
  supply, outPin, setOut, envDefaults, rng, gauss, from3v3, loadRow,
} from './util.js';

// Ratiometric analog output: frac × the module supply, through `rout`. Updated only on a visible change.
function setFrac(dev, pin, frac, ctx) {
  const st = dev.state, f = st._frac || (st._frac = {});
  const q = Math.round(clamp(fin(frac), 0, 1) * 1e4) / 1e4;
  if (f[pin] === q) return;
  f[pin] = q;
  setEl(dev, pin, { frac: q }, ctx);
}

// ---------------------------------------------------------------------------------------------------------------
// Generic sensor module: supply (with sense resistor and power LED), optional analog output, optional digital output
// (open-collector with 10 kΩ pull-up and an indicator LED that lights when the output is LOW, or push-pull).
// o.read(dev, ctx, st) → { ao?: fraction of VCC, out?: 0 | 1 } is evaluated every substep.
function sensorModule(o) {
  const V = o.vcc || 'VCC', G = o.gnd || 'GND';
  const model = {
    init(dev, ctx) {
      envDefaults(dev, o.env || {});
      Object.assign(dev.state, { vcc: 0, i: 0, onAt: null });
      o.init?.(dev, ctx);
    },
    build(dev, E) {
      const st = dev.state, { n: vcc, sense } = rail(E, V);
      const h = { sense };
      E.LOAD(vcc, G, sink(typeof o.iq === 'function' ? v => o.iq(dev, v) : o.iq, o.vOn ?? 2));
      if (o.pwrLed !== false) ledTo(E, vcc, G, 2200, 'red', 'pwr');
      if (o.ao) h[o.ao] = E.GPIO(o.ao, vcc, G, { mode: 'analog', frac: st._frac?.[o.ao] ?? 0, rout: o.aoR ?? 1000 });
      if (o.out) {
        const orail = o.outRail ? o.outRail(E, vcc) : vcc;
        h[o.out] = outPin(E, o.out, orail, G, { od: !!o.od, level: st._out?.[o.out] ?? (o.od ? 1 : 0), rout: o.outR ?? 50 });
        if (o.od) { E.R(o.out, vcc, 10000); ledTo(E, vcc, o.out, 1000, 'green', 'outled'); }
      }
      o.build?.(dev, E, vcc, h);
      keep(dev, E, h);
    },
    after(dev, S, ctx) {
      const st = dev.state, h = handles(dev);
      st.vcc = vd(S, V, G); st.i = cur(S, h.sense);
      const ok = supply(dev, ctx, st.vcc, o.supply, V);
      if (ok && st.onAt === null) st.onAt = ctx.t || 0;
      if (!ok) st.onAt = null;
      dev.status.powered = ok;
      o.after?.(dev, S, ctx, st);
      model.update(dev, ctx);
    },
    update(dev, ctx) {
      const st = dev.state;
      const r = dev.status.powered ? o.read(dev, ctx, st) : { ao: 0, out: o.od ? 1 : 0 };
      if (o.ao) setFrac(dev, o.ao, r.ao, ctx);
      if (o.out) setOut(dev, o.out, r.out, ctx);
      st.read = r;
    },
    step(dev, dt, ctx) { o.step?.(dev, dt, ctx); model.update(dev, ctx); },
    info(dev, ctx) {
      const st = dev.state, r = st.read || {};
      const rows = o.info ? o.info(dev, st) : [];
      if (o.ao) rows.push([o.ao, fV((r.ao || 0) * st.vcc)]);
      if (o.out) rows.push([o.out, r.out ? 'HIGH' : 'LOW']);
      rows.push(['Supply', `${fV(st.vcc)}, ${fA(st.i)}`]);
      return rows;
    },
    power: dev => loadRow(dev, o.note),
  };
  return model;
}
// LM393 comparator (open collector) with ~1 % hysteresis: returns the output level, LOW when x is above the
// threshold (lowWhenAbove) or below it.
function compare(st, key, x, t, lowWhenAbove) {
  const k = '_cmp' + key, wasAbove = st[k] ?? false, hy = 0.01;
  const above = wasAbove ? x > t - hy : x > t + hy;
  st[k] = above;
  return above === lowWhenAbove ? 0 : 1;
}
const thr = dev => clamp(fin(dev.env.threshold ?? 0.5), 0, 1);
const MOD5 = { min: 3.0, max: 5.5, abs: 6.5, use: '3.3 V or 5 V' };

// TCRT5000 line sensor: IR LED (~20 mA) + phototransistor into 10 kΩ; AO high over black, low over white.
const irLine = sensorModule({
  ao: 'AO', out: 'DO', od: true, aoR: 10000, iq: 0.022, supply: MOD5, env: { reflect: 0.85, threshold: 0.5 },
  note: 'Line sensor (IR LED ~20 mA)',
  read(dev, ctx, st) {
    const e = dev.env, refl = typeof e.reflect === 'number' ? e.reflect : e.black ? 0.06 : 0.85;
    const ao = 0.97 - 0.92 * clamp(refl / 0.85, 0, 1.05);
    return { ao, out: compare(st, 'do', ao, thr(dev), false) };
  },
  info: dev => [['Surface', (dev.env.reflect ?? 0.85) < 0.4 ? 'dark (line)' : 'light']],
});
// FC-51 obstacle sensor: detection range set by the trimmer (≈ 2–30 cm on white), shorter for dark objects.
const irObstacle = sensorModule({
  out: 'OUT', od: true, iq: 0.02, supply: MOD5, env: { distanceMm: 2000, reflect: 0.8, threshold: 0.5 },
  note: 'Obstacle sensor (IR LED ~20 mA)',
  read(dev, ctx, st) {
    const e = dev.env, range = (20 + 280 * thr(dev)) * Math.sqrt(clamp(fin(e.reflect ?? 0.8), 0.02, 1) / 0.8);
    st.range = range;
    return { out: fin(e.distanceMm ?? 2000) < range ? 0 : 1 };
  },
  info: (dev, st) => [['Object at', `${Math.round(fin(dev.env.distanceMm))} mm`], ['Detects within', `${Math.round(st.range || 0)} mm`]],
});
// LDR module: GL5528-type LDR (R ≈ 70 kΩ · lux^−0.7) to GND with 10 kΩ to VCC: AO rises in the dark.
const ldrR = lux => 70e3 * Math.max(fin(lux), 0.005) ** -0.7;
const ldr = sensorModule({
  ao: 'AO', out: 'DO', od: true, iq: v => v / 20e3, supply: MOD5, env: { lux: 300, threshold: 0.5 },
  note: 'Light sensor module',
  read(dev, ctx, st) {
    const R = ldrR(dev.env.lux);
    st.ldrR = R;
    const ao = R / (R + 10e3);
    // Thevenin resistance of the divider seen at AO
    const rth = Math.round(R * 10e3 / (R + 10e3) / 100) * 100;
    if (st.rth !== rth) { st.rth = rth; setEl(dev, 'AO', { rout: Math.max(rth, 100) }, ctx); }
    return { ao, out: compare(st, 'do', ao, thr(dev), false) };
  },
  info: (dev, st) => [['Light', `${Math.round(fin(dev.env.lux))} lux`], ['LDR', `${(st.ldrR / 1000).toFixed(1)} kΩ`]],
});
// KY-038: electret capsule + LM393. AO sits at the trimmer bias (≈ VCC/2) and swings with sound; DO HIGH on loud sound.
// env.db = sound level at the microphone; env.clap = true makes one 50 ms clap (~95 dB), then clears itself.
const sound = sensorModule({
  vcc: '+', ao: 'AO', out: 'DO', od: true, aoR: 1000, iq: 0.004, supply: MOD5, env: { db: 40, clap: false, threshold: 0.55 },
  note: 'Sound sensor',
  init(dev, ctx) { dev.state.r = rng(dev, ctx); dev.state.clapUntil = 0; dev.state.nextAt = 0; },
  step(dev, dt, ctx) {
    const st = dev.state, t = ctx.t || 0;
    if (dev.env.clap) { dev.env.clap = false; st.clapUntil = t + 50e3; }
  },
  read(dev, ctx, st) {
    const t = ctx.t || 0, db = t < st.clapUntil ? 95 : fin(dev.env.db ?? 40);
    const amp = 0.5 * 10 ** ((db - 90) / 20);                       // ±VCC/2 swing at ~90 dB
    if (t >= st.nextAt) { st.nextAt = t + 5000; st.ao = clamp(0.5 + amp * Math.sin(2 * Math.PI * st.r()), 0, 1); st.peak = 0.5 + amp; }
    st.db = db;
    return { ao: st.ao ?? 0.5, out: st.peak > thr(dev) ? 1 : 0 };
  },
  info: (dev, st) => [['Sound level', `${Math.round(st.db ?? 40)} dB`]],
});
// Resistive soil probe: AO high when dry, lower as the soil gets wetter; DO LOW (LED on) when wetter than the trimmer.
const soil = sensorModule({
  ao: 'AO', out: 'DO', od: true, aoR: 10000, iq: v => 0.004 + 0.002 * v / 5, supply: MOD5, env: { moisture: 0.3, threshold: 0.5 },
  note: 'Soil moisture sensor',
  read(dev, ctx, st) {
    const ao = 0.98 - 0.68 * clamp(fin(dev.env.moisture), 0, 1);
    return { ao, out: compare(st, 'do', ao, thr(dev), false) };
  },
  info: dev => [['Moisture', fPct(dev.env.moisture)]],
});
// Water level sensor: exposed traces bias an NPN emitter follower; S rises with depth (0–40 mm), ~0.64 · VCC when full.
const water = sensorModule({
  vcc: '+', gnd: '-', ao: 'S', aoR: 100, iq: 0.004, supply: MOD5, env: { depthMm: 0 },
  note: 'Water level sensor',
  read: dev => ({ ao: 0.66 * (1 - Math.exp(-clamp(fin(dev.env.depthMm), 0, 45) / 12)) }),
  info: dev => [['Water depth', `${Math.round(fin(dev.env.depthMm))} mm`]],
});
// MQ-2: SnO2 element heated by a 33 Ω heater (150 mA at 5 V). Rs/R0 = 10^(1.38 − 0.47·log10 ppm) (LPG curve),
// 9.8 in clean air; R0 ≈ 0.75 kΩ, RL = 1 kΩ on the module. A cold element reads high and settles as it warms
// (τ ≈ 20 s, ~1 min to be stable). Too little heater voltage → it never gets hot enough to read correctly.
const mq2 = sensorModule({
  ao: 'AO', out: 'DO', od: true, aoR: 1000, iq: 0.005, supply: { min: 4.5, max: 5.5, abs: 6.5, use: '5 V' }, env: { ppm: 0, threshold: 0.5 },
  note: 'MQ-2 (heater 150 mA)',
  init(dev) { dev.state.warm = 0; },
  build(dev, E, vcc, h) { h.heater = E.R(vcc, 'GND', 33); },
  after(dev, S, ctx, st) {
    st.iHeat = cur(S, handles(dev).heater);
    flag(dev, ctx, 'cold', st.vcc > 2 && st.vcc < 4.5, `The MQ-2 heater only gets ${fV(st.vcc)}: the element stays too cold and its readings are wrong.`, 'Power the MQ-2 from 5 V (its heater needs ~150 mA).', 'VCC');
  },
  step(dev, dt, ctx) {
    const st = dev.state, target = clamp((st.vcc / 5) ** 2, 0, 1.2);
    st.warm += (target - st.warm) * Math.min(1, dt / 20);
    flag(dev, ctx, 'warming', dev.status.powered && st.warm < 0.9 * target, 'The MQ-2 is still warming up (about a minute): its reading is not settled yet.', 'Wait about a minute after power-on before trusting the value.', null, 'info');
  },
  read(dev, ctx, st) {
    const ppm = fin(dev.env.ppm);
    const ratio = ppm >= 1 ? Math.min(9.8, 10 ** (1.38 - 0.47 * Math.log10(ppm))) : 9.8;
    const rs = 750 * ratio * (0.12 + 0.88 * clamp(st.warm, 0, 1));
    st.rs = rs;
    const ao = 1000 / (1000 + rs);
    return { ao, out: compare(st, 'do', ao, thr(dev), true) };
  },
  info: (dev, st) => [['Gas', `${Math.round(fin(dev.env.ppm))} ppm`], ['Heater', `${fA(st.iHeat || 0)}${st.warm < 0.9 ? ', warming up' : ''}`]],
});
// IR flame sensor (photodiode + LM393): AO falls with IR from a flame; DO LOW when a flame is seen.
const flame = sensorModule({
  ao: 'AO', out: 'DO', od: true, aoR: 10000, iq: 0.004, supply: MOD5, env: { flame: 0, threshold: 0.5 },
  note: 'Flame sensor',
  read(dev, ctx, st) {
    const ao = 0.98 - 0.9 * clamp(fin(dev.env.flame), 0, 1);
    return { ao, out: compare(st, 'do', ao, thr(dev), false) };
  },
  info: dev => [['Flame (IR level)', fPct(dev.env.flame)]],
});
// A3144 Hall switch: open-collector, on (LOW) above ~20 mT of south-pole field, off below ~15 mT. Needs ≥ 4.5 V.
const hall = sensorModule({
  out: 'DO', od: true, iq: 0.0044, supply: { min: 4.5, max: 24, abs: 28, on: 3.5, use: '5 V' }, env: { fieldMt: 0 },
  note: 'Hall sensor',
  read(dev, ctx, st) {
    const b = typeof dev.env.magnet === 'boolean' ? (dev.env.magnet ? 50 : 0) : fin(dev.env.fieldMt);
    st.on = st.on ? b > 15 : b > 20;
    return { out: st.on ? 0 : 1 };
  },
  info: (dev, st) => [['Magnet', st.on ? 'detected' : 'none']],
});
// HC-SR501 PIR: on-board 3.3 V regulator, OUT push-pull 3.3 V. HIGH for env.delayS after the last motion
// (retriggering mode), then ~2.5 s blind time. Warms up for ~30 s after power-on (real modules: up to a minute).
const pir = sensorModule({
  out: 'OUT', outR: 200, pwrLed: false, iq: 0.00006, supply: { min: 4.5, max: 20, abs: 24, on: 4.0, use: '5 V' }, env: { motion: false, delayS: 5 },
  note: 'PIR sensor',
  outRail(E, vcc) {
    const v33 = E.node('v33');
    E.REG(vcc, v33, 'GND', { kind: 'linear', vout: 3.3, imax: 0.05, dropout: 0.3, iq: 0 });
    return v33;
  },
  init(dev) { Object.assign(dev.state, { highUntil: 0, blindUntil: 0 }); },
  read(dev, ctx, st) {
    const t = ctx.t || 0;
    const warming = st.onAt === null || t - st.onAt < 30e6;
    st.warming = warming;
    if (!warming && dev.env.motion && t >= st.blindUntil) st.highUntil = t + clamp(fin(dev.env.delayS ?? 5), 3, 300) * 1e6;
    const high = t < st.highUntil;
    if (st.wasHigh && !high) st.blindUntil = t + 2.5e6;
    st.wasHigh = high;
    return { out: high ? 1 : 0 };
  },
  info: (dev, st) => [['State', st.warming ? 'warming up (≈30 s)' : st.wasHigh ? 'motion — OUT HIGH' : 'watching']],
});
// SW-520D ball tilt switch: closed when upright (DO LOW), open when tipped past ~45° (DO HIGH). Contacts bounce.
const tilt = sensorModule({
  out: 'DO', od: true, iq: 0.003, supply: MOD5, env: { tiltDeg: 0 },
  note: 'Tilt switch',
  read(dev, ctx, st) {
    const e = dev.env, tipped = typeof e.tipped === 'boolean' ? e.tipped : Math.abs(fin(e.tiltDeg)) > 45;
    const t = ctx.t || 0;
    if (tipped !== st.tipped) { st.tipped = tipped; st.bounceUntil = t + 4000; }
    const bouncing = t < (st.bounceUntil || 0);
    return { out: bouncing ? ((t / 1000) | 0) & 1 : tipped ? 1 : 0 };
  },
  info: (dev, st) => [['Position', st.tipped ? 'tipped' : 'upright']],
});
// TTP223 capacitive touch: CMOS output, HIGH while touched (default jumpers). Calibrates for 0.5 s after power-on.
const touch = sensorModule({
  out: 'SIG', iq: v => (v > 2 ? 3.5e-6 : 0), pwrLed: false, supply: { min: 2.0, max: 5.5, abs: 6.5, use: '2–5.5 V' }, env: { touch: false },
  note: 'Touch sensor',
  build(dev, E, vcc) { E.LOAD(vcc, 'GND', sink(() => (dev.state.read?.out ? 0.0025 : 0), 1.8)); },   // LED lights while touched
  read(dev, ctx, st) {
    const t = ctx.t || 0;
    if (st.onAt !== null && t - st.onAt < 0.5e6) { st.base = !!dev.env.touch; return { out: 0 }; }
    // a finger on the pad during calibration becomes the baseline: the pad then only reacts after release
    if (st.base && !dev.env.touch) st.base = false;
    return { out: dev.env.touch && !st.base ? 1 : 0 };
  },
  info: dev => [['Pad', dev.env.touch ? 'touched' : 'not touched']],
});

// ---------------------------------------------------------------------------------------------------------------
// HC-SR04: TRIG HIGH ≥ 10 µs then LOW arms a ping; ECHO goes HIGH ~450 µs later for the round trip (2000 / c µs per
// mm, c = 331.3 + 0.606·T m/s → 58.2 µs per cm at 20 °C). Nothing in 4 m → a 38 ms time-out pulse. Below ~3.8 V the
// sensor does not answer. pulse() answers pulseIn(ECHO, HIGH) at µs precision; ECHO is also driven at substep rate.
const hcsr04 = {
  init(dev, ctx) {
    envDefaults(dev, { distanceMm: 1000, tempC: 20 });
    Object.assign(dev.state, { vcc: 0, i: 0, trigAt: null, echoStart: null, echoEnd: 0, lastUs: 0, pings: 0, r: rng(dev, ctx) });
  },
  build(dev, E) {
    const st = dev.state, { n: vcc, sense } = rail(E, 'VCC');
    E.LOAD(vcc, 'GND', sink(() => (st.echoStart !== null ? 0.015 : 0.002), 3));
    keep(dev, E, { sense, ECHO: outPin(E, 'ECHO', vcc, 'GND', { rout: 100 }) });
  },
  after(dev, S, ctx) {
    const st = dev.state;
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, handles(dev).sense);
    const ok = supply(dev, ctx, st.vcc, { min: 4.5, max: 5.5, abs: 7, on: 3.8, use: '5 V' });
    dev.status.powered = ok;
    flag(dev, ctx, 'v33', st.vcc > 2.5 && st.vcc < 4.5, `The HC-SR04 runs on 5 V; at ${fV(st.vcc)} it gives no or random echoes.`, 'Power it from 5 V (VIN/5V pin), and use a divider on ECHO for a 3.3 V board.', 'VCC');
    flag(dev, ctx, 'echo5v', ok && st.vcc > 4.5 && from3v3(ctx, dev, 'ECHO'), 'ECHO is a 5 V output going into a 3.3 V board.', 'Use a voltage divider on ECHO (e.g. 1 kΩ + 2 kΩ) or a level shifter.', 'ECHO', 'info');
  },
  onLogic(dev, pin, level, tUs, ctx) {
    if (pin !== 'TRIG') return;
    const st = dev.state;
    if (level === 1) { st.trigAt = tUs; return; }
    if (level !== 0 || st.trigAt === null) return;
    const w = tUs - st.trigAt;
    st.trigAt = null;
    if (w < 10 || !dev.status.powered || st.echoStart !== null) return;
    if (st.vcc < 4.5 && st.r() < 0.5) return;                       // weak supply: misses pings
    const d = fin(dev.env.distanceMm ?? 1000), c = 331.3 + 0.606 * fin(dev.env.tempC ?? 20);
    const usPerMm = 2000 / c;
    let us;
    if (!(d <= 4000)) us = 38000;                                   // no echo: the sensor gives up after ~38 ms
    else us = Math.max(20, d + gauss(st.r) * 1.5) * usPerMm;
    st.echoStart = tUs + 450; st.echoEnd = st.echoStart + us; st.lastUs = us; st.pings++;
  },
  step(dev, dt, ctx) {
    const st = dev.state, t = ctx.t || 0;
    const high = st.echoStart !== null && t >= st.echoStart && t < st.echoEnd;
    if (st.echoStart !== null && t >= st.echoEnd) st.echoStart = null;
    setOut(dev, 'ECHO', high ? 1 : 0, ctx);
  },
  pulse(dev, pin, level, timeoutUs, ctx) {
    const st = dev.state, t = ctx.t || 0;
    if (pin !== 'ECHO' || level !== 1 || st.echoStart === null || t > st.echoStart) return 0;
    return { us: st.echoEnd - st.echoStart, waitUs: st.echoStart - t };
  },
  info(dev) {
    const st = dev.state;
    return [['Distance', `${Math.round(fin(dev.env.distanceMm) / 10)} cm`], ['Last echo', st.lastUs ? `${Math.round(st.lastUs)} µs` : '—'], ['Supply', `${fV(st.vcc)}, ${fA(st.i)}`]];
  },
  power: dev => loadRow(dev, 'HC-SR04 (15 mA while pinging)'),
};

// ---------------------------------------------------------------------------------------------------------------
// DHT11 / DHT22 through the 'dht' protocol. The sensor sends 5 bytes; the requested type decides how the library
// decodes them (a DHT22 read as a DHT11 gives nonsense, like on the bench). Too-frequent reads get no answer.
// Sampling period (datasheets): DHT22/AM2302 2 s, DHT11 1 s, also after power-up. The sensor has no exact clock: a sketch
// that reads every 2000 ms by millis() lands a few µs to a millisecond either side of 2 s and is answered every time,
// so a read counts as too soon only when it comes more than 5 % early (DHT22 before 1.9 s, DHT11 before 0.95 s).
const DHT_SLACK = 0.95;
function dht(kind) {
  const is22 = kind === 22, gapS = is22 ? 2 : 1, minGapS = gapS * DHT_SLACK;
  return {
    init(dev, ctx) {
      envDefaults(dev, { tempC: 22, humidity: 45 });
      const r = rng(dev, ctx);
      Object.assign(dev.state, { vcc: 0, i: 0, onAt: null, lastRead: null, last: null, r, offT: (r() - 0.5) * (is22 ? 0.4 : 2), offH: (r() - 0.5) * (is22 ? 3 : 8) });
    },
    build(dev, E) {
      const st = dev.state, { n: vcc, sense } = rail(E, 'VCC');
      E.LOAD(vcc, 'GND', sink(() => (st.lastRead !== null && st.t - st.lastRead < 0.03 ? 0.0015 : 0.00005), 2.5));
      E.R('DATA', vcc, 10000);                                      // the module's pull-up
      keep(dev, E, { sense });
    },
    after(dev, S, ctx) {
      const st = dev.state;
      st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, handles(dev).sense); st.t = (ctx.t || 0) / 1e6;
      const ok = supply(dev, ctx, st.vcc, { min: 3.0, max: 5.5, abs: 6.5, use: '3.3 V or 5 V' });
      if (ok && st.onAt === null) st.onAt = st.t;
      if (!ok) st.onAt = null;
      dev.status.powered = ok;
    },
    proto(dev, kind, payload, ctx) {
      if (kind !== 'dht') return undefined;
      const st = dev.state, t = (ctx.t || 0) / 1e6;
      st.t = t;
      if (!dev.status.powered || st.onAt === null || t - st.onAt < minGapS) return null;
      if (st.lastRead !== null && t - st.lastRead < minGapS) return null;
      st.lastRead = t;
      const e = dev.env;
      const tc = clamp(fin(e.tempC) + st.offT + gauss(st.r) * (is22 ? 0.05 : 0.2), is22 ? -40 : 0, is22 ? 80 : 50);
      const rh = clamp(fin(e.humidity) + st.offH + gauss(st.r) * (is22 ? 0.2 : 1), is22 ? 0 : 20, is22 ? 99.9 : 90);
      let b;
      if (is22) {
        const h10 = Math.round(rh * 10), t10 = Math.round(Math.abs(tc) * 10);
        b = [h10 >> 8, h10 & 255, (t10 >> 8) | (tc < 0 ? 0x80 : 0), t10 & 255];
      } else b = [Math.round(rh), 0, Math.floor(tc), Math.round((tc - Math.floor(tc)) * 10) % 10];
      // decode the way the library will for the type it asked for
      const as22 = +payload?.type === 22 || +payload?.type === 21;
      const r = as22
        ? { h: ((b[0] << 8) | b[1]) / 10, t: (((b[2] & 0x7f) << 8) | b[3]) / 10 * (b[2] & 0x80 ? -1 : 1) }
        : { h: b[0] + b[1] / 10, t: (b[2] + (b[3] & 0x7f) / 10) * (b[3] & 0x80 ? -1 : 1) };
      st.last = r;
      return r;
    },
    info(dev) {
      const st = dev.state;
      return [['Temperature', fC(dev.env.tempC)], ['Humidity', `${Math.round(fin(dev.env.humidity))} %`], ['Last reading', st.last ? `${st.last.t} °C, ${st.last.h} %` : '—'], ['Supply', fV(st.vcc)]];
    },
    power: dev => loadRow(dev, `DHT${kind}`),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// HX711: 24-bit ΔΣ ADC converting continuously at 10 samples/s (RATE pin LOW, as on the usual green board) or 80
// samples/s (RATE HIGH). DOUT goes LOW when a conversion is ready and back HIGH once it has been clocked out, until the
// next conversion finishes. The board's PNP regulator makes AVDD = E+ ≈ 4.3 V from 5 V (VCC − 0.2 V from 3.3 V).
// Full scale ±0.5·AVDD/gain; channel A gain 128 or 64, channel B gain 32. The gain/channel chosen by the number of
// clock pulses applies to the NEXT conversion; after power-up, wake-up or a gain/channel change the digital filter
// needs 4 conversion periods to settle (400 ms at 10 SPS, 50 ms at 80 SPS). SCK HIGH for > 60 µs powers it down.
const HX_NOISE = { 10: 50e-9, 80: 90e-9 };          // input-referred rms noise at gain 128 (datasheet), V
const hxRate = dev => (+dev.props.rate === 80 ? 80 : 10);
const hxSettle = (dev, st, t, gain = 128) => { st.gain = gain; st.ready = false; st.nextAt = t + 4e6 / hxRate(dev); };
const hx711 = {
  init(dev, ctx) {
    Object.assign(dev.state, { vcc: 0, avdd: 0, i: 0, gain: 128, ready: false, nextAt: Infinity, down: false, sckHighAt: null, r: rng(dev, ctx), raw: 0 });
  },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    E.LOAD(vcc, 'GND', sink(() => (dev.state.down ? 1e-6 : 0.0015), 2.5));
    E.R('E-', 'GND', 0.02);
    const reg = E.REG(vcc, 'E+', 'GND', { kind: 'linear', vout: 4.3, imax: 0.1, dropout: 0.2, iq: 0 });
    keep(dev, E, { sense, reg, DT: outPin(E, 'DT', vcc, 'GND', { level: 1 }) });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense); st.avdd = vd(S, 'E+', 'E-');
    st.va = vd(S, 'A+', 'A-'); st.vb = vd(S, 'B+', 'B-');
    const ok = supply(dev, ctx, st.vcc, { min: 2.6, max: 5.5, abs: 6.0, use: '3.3 V or 5 V' });
    if (ok && !dev.status.powered) hxSettle(dev, st, ctx.t || 0);           // power-on reset and settling
    if (!ok) { st.ready = false; st.nextAt = Infinity; }
    dev.status.powered = ok;
  },
  onLogic(dev, pin, level, tUs) {
    if (pin !== 'SCK') return;
    const st = dev.state;
    if (level === 1) st.sckHighAt = tUs;
    else {
      if (st.down) { st.down = false; hxSettle(dev, st, tUs); }           // wakes up reset to channel A, gain 128
      st.sckHighAt = null;
    }
  },
  step(dev, dt, ctx) {
    const st = dev.state, t = ctx.t || 0, T = 1e6 / hxRate(dev);
    if (st.sckHighAt !== null && t - st.sckHighAt > 60) { st.down = true; st.ready = false; }
    if (dev.status.powered && !st.down) while (t >= st.nextAt) { st.ready = true; st.nextAt += T; }
    setOut(dev, 'DT', st.ready && !st.down ? 0 : 1, ctx);               // DOUT LOW = conversion ready
  },
  proto(dev, kind, payload, ctx) {
    if (kind !== 'hx711') return undefined;
    const st = dev.state, t = ctx.t || 0;
    if (!dev.status.powered || st.down) return null;
    if (st.ready) {                                                     // clocking out a fresh conversion
      const gain = st.gain, v = gain === 32 ? st.vb : st.va;
      const lsb = 0.5 * Math.max(st.avdd, 0.5) / gain / 0x800000;
      const noise = gauss(st.r) * HX_NOISE[hxRate(dev)] * (gain === 128 ? 1 : gain === 64 ? 1.6 : 2.5) / lsb;
      st.raw = clamp(Math.round(v / lsb + noise + 2048), -0x800000, 0x7fffff);   // +2048: input offset
    }                                                                   // (not ready: the old result shifts out again)
    st.ready = false;
    const next = [128, 64, 32].includes(+payload?.gain) ? +payload.gain : 128;
    if (next !== st.gain) hxSettle(dev, st, t, next);
    setOut(dev, 'DT', 1, ctx);                                          // DOUT HIGH until the next conversion
    return st.raw;
  },
  info(dev) {
    const st = dev.state;
    return [['Excitation E+', fV(st.avdd)], ['Input A', `${((st.va || 0) * 1000).toFixed(3)} mV`], ['Gain', String(st.gain)], ['Last value', String(st.raw)],
      ['State', st.down ? 'powered down' : `running (${hxRate(dev)} samples/s)`]];
  },
  power: dev => loadRow(dev, 'HX711 + load cell excitation'),
};
// Load cell: full bridge of four 1 kΩ gauges, 1 mV/V at rated load: A+ − A− = Vex · (load / capacity) · 1 mV/V,
// plus this cell's zero-balance error. Overloading beyond 150 % bends it permanently.
const loadCell = {
  init(dev, ctx) {
    envDefaults(dev, { loadKg: 0 });
    const r = rng(dev, ctx);
    Object.assign(dev.state, { x: 0, zero: dev.state.zero ?? gauss(r) * 6e-5 });
  },
  build(dev, E) {
    const st = dev.state, x = st.x + st.zero, h = {};
    h.a = E.R('RED', 'GRN', 1000 * (1 - x)); h.b = E.R('GRN', 'BLK', 1000 * (1 + x));
    h.c = E.R('RED', 'WHT', 1000 * (1 + x)); h.d = E.R('WHT', 'BLK', 1000 * (1 - x));
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state;
    st.vex = vd(S, 'RED', 'BLK'); st.vout = vd(S, 'GRN', 'WHT');
    dev.status.powered = st.vex > 0.5;
    flag(dev, ctx, 'vex', st.vex > 10, `${fV(st.vex)} across the load cell: it is rated for 5–10 V excitation.`, 'Feed it from the HX711 (E+/E−).', 'RED');
  },
  step(dev, dt, ctx) {
    const st = dev.state, cap = fin(dev.props.capacityKg ?? 5) || 5, kg = fin(dev.env.loadKg);
    flag(dev, ctx, 'over', kg > cap, `${kg} kg is above the ${cap} kg rating of this load cell.`, 'Use a load cell with a higher capacity.', null);
    if (!st.bent && kg > cap * 1.5) { st.bent = true; st.zero += 0.0004; damage(dev, ctx, `Overloaded to ${kg} kg: the ${cap} kg load cell is bent and its zero has shifted.`, 'Use a higher-capacity cell and add a mechanical overload stop.', null); }
    const x = +(0.001 * kg / cap).toFixed(7);
    if (x !== st.x) {
      st.x = x;
      const y = x + st.zero;
      setEl(dev, 'a', { ohms: 1000 * (1 - y) }, null); setEl(dev, 'b', { ohms: 1000 * (1 + y) }, null);
      setEl(dev, 'c', { ohms: 1000 * (1 + y) }, null); setEl(dev, 'd', { ohms: 1000 * (1 - y) }, ctx);
    }
  },
  info(dev) {
    const st = dev.state;
    return [['Load', `${fin(dev.env.loadKg)} kg of ${dev.props.capacityKg ?? 5} kg`], ['Excitation', fV(st.vex || 0)], ['Output', `${((st.vout || 0) * 1000).toFixed(3)} mV`]];
  },
};

// ---------------------------------------------------------------------------------------------------------------
// ACS712 Hall current sensor: 1.2 mΩ primary path IP+ → IP−; OUT = VCC/2 + sensitivity · I (ratiometric to 5 V:
// 185 / 100 / 66 mV/A for the 5 / 20 / 30 A versions), ~4 mV rms noise, clips ~0.3 V from the rails.
const ACS_SENS = { 5: 0.185, 20: 0.1, 30: 0.066 };
const acs712 = {
  init(dev, ctx) { const r = rng(dev, ctx); Object.assign(dev.state, { vcc: 0, i: 0, ip: 0, r, offset: (r() - 0.5) * 0.004 }); },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    E.LOAD(vcc, 'GND', sink(0.010, 3));
    keep(dev, E, { sense, ip: E.R('IP+', 'IP-', 0.0012), OUT: E.GPIO('OUT', vcc, 'GND', { mode: 'analog', frac: dev.state._frac?.OUT ?? 0.5, rout: 2 }) });
  },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev), dt = ctx.dt ?? 0.001;
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, h.sense); st.ip = cur(S, h.ip);
    const ok = supply(dev, ctx, st.vcc, { min: 4.5, max: 5.5, abs: 8, on: 3, use: '5 V' });
    dev.status.powered = ok;
    const range = +dev.props.range || 5;
    flag(dev, ctx, 'range', Math.abs(st.ip) > range, `${fA(st.ip)} is beyond the ±${range} A range: the output is clipped.`, `Use the ${range === 5 ? '20 A' : '30 A'} version for bigger currents.`, 'IP+');
    if (stress(dev, 'burn', Math.abs(st.ip) > range * 6, dt, 1)) damage(dev, ctx, `${fA(st.ip)} through the ACS712 burnt its current path.`, 'Fuse the measured circuit.', 'IP+');
    acs712.update(dev, ctx);
  },
  update(dev, ctx) {
    const st = dev.state, sens = ACS_SENS[+dev.props.range || 5] || 0.185;
    const v = 0.5 + st.offset + (sens * st.ip + gauss(st.r) * 0.004) / 5;
    setFrac(dev, 'OUT', clamp(v, 0.06, 0.94), ctx);
  },
  info(dev) {
    const st = dev.state;
    return [['Measured current', fA(st.ip)], ['OUT', fV((st._frac?.OUT ?? 0.5) * st.vcc)], ['Version', `±${+dev.props.range || 5} A`], ['Supply', fV(st.vcc)]];
  },
  power: dev => loadRow(dev, 'ACS712 (10 mA)'),
};

// ---------------------------------------------------------------------------------------------------------------
// DS18B20 on 1-Wire. ROM = family 0x28 + 48-bit serial + CRC-8 (x^8 + x^5 + x^4 + 1). Commands: READ ROM 0x33,
// MATCH ROM 0x55, SKIP ROM 0xCC, SEARCH ROM 0xF0, ALARM SEARCH 0xEC, CONVERT T 0x44 (93.75 / 187.5 / 375 / 750 ms for
// 9–12 bits; reads 0 while busy), READ SCRATCHPAD 0xBE, WRITE SCRATCHPAD 0x4E, COPY 0x48, RECALL 0xB8,
// READ POWER SUPPLY 0xB4. Power-on temperature register = 85 °C. Without a pull-up on DQ the line never goes HIGH,
// so the master sees no presence pulse.
// Bit-level extras for SEARCH ROM (the HAL ANDs every device's answer, which is exactly the wired-AND bus):
//   { op: 'read', n, bits: true } → n single bits (0/1); { op: 'write', bits: [b…] } → single bits.
export function crc8(bytes) {
  let crc = 0;
  for (const b0 of bytes) {
    let b = b0;
    for (let i = 0; i < 8; i++) {
      const mix = (crc ^ b) & 1;
      crc >>= 1;
      if (mix) crc ^= 0x8c;
      b >>= 1;
    }
  }
  return crc;
}
const CONV_MS = [93.75, 187.5, 375, 750];
function dsTempRaw(st, tc) {
  const res = (st.sp[4] >> 5) & 3, mask = ~((1 << (3 - res)) - 1);
  return Math.round(clamp(tc, -55, 125) * 16) & mask & 0xffff;
}
const ds18b20 = {
  init(dev, ctx) {
    envDefaults(dev, { tempC: 22 });
    const r = rng(dev, ctx);
    const rom = [0x28, ...Array.from({ length: 6 }, () => Math.floor(r() * 256))];
    rom.push(crc8(rom));
    const sp = [0x50, 0x05, 0x4b, 0x46, 0x7f, 0xff, 0x0c, 0x10, 0];
    sp[8] = crc8(sp.slice(0, 8));
    Object.assign(dev.state, { rom, sp, ee: [0x4b, 0x46, 0x7f], mode: 'idle', sel: false, out: [], busyUntil: 0, pending: null, off: gauss(r) * 0.15, vdd: 0, pullup: false, parasite: false });
  },
  build(dev, E) {
    const st = dev.state, { n: vdd, sense } = rail(E, 'VDD');
    E.LOAD(vdd, 'GND', sink(() => ((st.now ?? 0) < st.busyUntil ? 0.001 : 1e-6), 2.5));
    keep(dev, E, { sense });
  },
  after(dev, S, ctx) {
    const st = dev.state;
    st.vdd = vd(S, 'VDD', 'GND'); st.i = cur(S, handles(dev).sense);
    const vdq = vd(S, 'DQ', 'GND'), floating = S.floating ? S.floating('DQ') : false;
    st.pullup = !floating && vdq > 2.2;
    st.parasite = Math.abs(st.vdd) < 0.3 && st.pullup;
    const ok = st.parasite || supply(dev, ctx, st.vdd, { min: 3.0, max: 5.5, abs: 6.5, use: '3.3 V or 5 V' }, 'VDD');
    dev.status.powered = ok && st.pullup;
    flag(dev, ctx, 'pullup', ok && !st.pullup, 'No pull-up on DQ: the DS18B20 cannot answer (DallasTemperature reads −127 °C).', 'Add a 4.7 kΩ resistor between DQ and VDD (3.3 V or 5 V).', 'DQ');
    flag(dev, ctx, 'parasite', st.parasite, 'The DS18B20 runs in parasite-power mode (VDD to GND): it needs a strong pull-up during conversions.', 'For reliable readings, connect VDD to 3.3 V or 5 V.', 'VDD', 'info');
  },
  // finish a conversion whose time has come (called before any bus access)
  settle(dev, t) {
    const st = dev.state;
    if (st.pending !== null && t >= st.busyUntil) {
      const raw = st.pending;
      st.sp[0] = raw & 0xff; st.sp[1] = (raw >> 8) & 0xff; st.sp[8] = crc8(st.sp.slice(0, 8));
      st.pending = null;
    }
  },
  writeByte(dev, b, t) {
    const st = dev.state;
    switch (st.mode) {
      case 'rom':
        if (b === 0xcc) { st.sel = true; st.mode = 'fn'; }
        else if (b === 0x33) { st.sel = true; st.mode = 'fn'; st.out = st.rom.slice(); }
        else if (b === 0x55) { st.mode = 'match'; st.match = []; }
        else if (b === 0xf0 || b === 0xec) {
          const alarm = b === 0xec, tc = (((st.sp[1] << 8) | st.sp[0]) << 16 >> 16) / 16;
          const inAlarm = tc >= (st.sp[2] << 24 >> 24) || tc <= (st.sp[3] << 24 >> 24);
          st.mode = !alarm || inAlarm ? 'search' : 'idle'; st.sBit = 0; st.sPhase = 0;
        } else st.mode = 'idle';
        break;
      case 'match':
        st.match.push(b);
        if (st.match.length === 8) { const me = st.match.every((x, i) => x === st.rom[i]); st.sel = me; st.mode = me ? 'fn' : 'idle'; }
        break;
      case 'fn':
        if (b === 0x44) {
          const res = (st.sp[4] >> 5) & 3;
          st.busyUntil = t + CONV_MS[res] * 1000;
          st.pending = dsTempRaw(st, fin(dev.env.tempC) + st.off);
          st.mode = 'conv';
        } else if (b === 0xbe) { st.out = st.sp.slice(); st.mode = 'read'; }
        else if (b === 0x4e) { st.mode = 'wsp'; st.wsp = []; }
        else if (b === 0x48) { st.ee = [st.sp[2], st.sp[3], st.sp[4]]; st.busyUntil = t + 10000; st.mode = 'idle'; }
        else if (b === 0xb8) { [st.sp[2], st.sp[3], st.sp[4]] = st.ee; st.sp[8] = crc8(st.sp.slice(0, 8)); st.mode = 'idle'; }
        else if (b === 0xb4) { st.mode = 'power'; }
        else st.mode = 'idle';
        break;
      case 'wsp':
        st.wsp.push(b);
        if (st.wsp.length === 3) { st.sp[2] = st.wsp[0]; st.sp[3] = st.wsp[1]; st.sp[4] = (st.wsp[2] & 0x60) | 0x1f; st.sp[8] = crc8(st.sp.slice(0, 8)); st.mode = 'idle'; }
        break;
      default:
    }
  },
  readByte(dev, t) {
    const st = dev.state;
    if (st.out.length) return st.out.shift();
    if (st.mode === 'conv') return t < st.busyUntil ? 0x00 : 0xff;
    if (st.mode === 'power') return st.parasite ? 0x00 : 0xff;
    return 0xff;
  },
  // SEARCH ROM: for each ROM bit the device sends the bit, then its complement, then follows the master's choice
  searchRead(dev) {
    const st = dev.state, bit = (st.rom[st.sBit >> 3] >> (st.sBit & 7)) & 1;
    if (st.mode !== 'search') return 1;
    if (st.sPhase === 0) { st.sPhase = 1; return bit; }
    if (st.sPhase === 1) { st.sPhase = 2; return bit ^ 1; }
    return 1;
  },
  searchWrite(dev, b) {
    const st = dev.state;
    if (st.mode !== 'search' || st.sPhase !== 2) return;
    const bit = (st.rom[st.sBit >> 3] >> (st.sBit & 7)) & 1;
    if ((b & 1) !== bit) { st.mode = 'idle'; return; }
    st.sBit++; st.sPhase = 0;
    if (st.sBit === 64) { st.sel = true; st.mode = 'fn'; }
  },
  proto(dev, kind, payload, ctx) {
    if (kind !== 'onewire') return undefined;
    const st = dev.state, t = ctx.t || 0;
    ds18b20.settle(dev, t);
    if (!dev.status.powered) return payload?.op === 'reset' ? false : payload?.op === 'read' ? Array(payload.n || 0).fill(payload.bits ? 1 : 0xff) : true;
    switch (payload?.op) {
      case 'reset': st.mode = 'rom'; st.sel = false; st.out = []; return true;
      case 'write':
        if (payload.bits) for (const b of payload.bits) ds18b20.searchWrite(dev, b);
        for (const b of payload.bytes || []) ds18b20.writeByte(dev, b & 0xff, t);
        return true;
      case 'read': {
        const n = payload.n || 0;
        if (payload.bits) {
          return Array.from({ length: n }, () => {
            if (st.mode === 'search') return ds18b20.searchRead(dev);
            if (st.mode === 'conv') return t < st.busyUntil ? 0 : 1;
            if (st.mode === 'power') return st.parasite ? 0 : 1;
            return 1;
          });
        }
        return Array.from({ length: n }, () => ds18b20.readByte(dev, t));
      }
      default: return true;
    }
  },
  step(dev, dt, ctx) { dev.state.now = ctx.t || 0; ds18b20.settle(dev, ctx.t || 0); },
  info(dev) {
    const st = dev.state, raw = ((st.sp[1] << 8) | st.sp[0]) << 16 >> 16;
    return [['Temperature', fC(dev.env.tempC)], ['Register', `${(raw / 16).toFixed(2)} °C`], ['Resolution', `${9 + ((st.sp[4] >> 5) & 3)} bit`],
      ['ROM', st.rom.map(b => hex(b).slice(2)).join(' ')], ['Pull-up on DQ', st.pullup ? 'yes' : 'missing'], ['Power', st.parasite ? 'parasite (from DQ)' : fV(st.vdd)]];
  },
  power: dev => ({ role: 'load', v: dev.state.vdd || 0, i: dev.state.i || 0, note: 'DS18B20 (1 mA while converting)' }),
};

// LM35: VOUT = 10 mV/°C (basic circuit: 2–150 °C, cannot go below 0 V). Needs VS ≥ 4 V.
const lm35 = {
  init(dev, ctx) { envDefaults(dev, { tempC: 22 }); Object.assign(dev.state, { vs: 0, i: 0, off: gauss(rng(dev, ctx)) * 0.2 }); },
  build(dev, E) {
    const { n: vs, sense } = rail(E, 'VS');
    E.LOAD(vs, 'GND', sink(60e-6, 1));
    keep(dev, E, { sense, VOUT: E.GPIO('VOUT', vs, 'GND', { mode: 'analog', frac: dev.state._frac?.VOUT ?? 0, rout: 1 }) });
  },
  after(dev, S, ctx) {
    const st = dev.state;
    st.vs = vd(S, 'VS', 'GND'); st.i = cur(S, handles(dev).sense);
    const ok = supply(dev, ctx, st.vs, { min: 4, max: 30, abs: 35, on: 2.5, use: '5 V' }, 'VS');
    dev.status.powered = ok;
    if (stress(dev, 'rev', st.vs < -0.3, ctx.dt ?? 0.001, 0.5)) damage(dev, ctx, 'The LM35 was connected the wrong way round and overheated.', 'Flat face towards you: left +VS, middle VOUT, right GND.', 'VS');
    lm35.update(dev, ctx);
  },
  update(dev, ctx) {
    const st = dev.state;
    let v = clamp((fin(dev.env.tempC) + st.off) * 0.01, 0, 1.5);
    if (st.vs < 4) v = Math.min(v, Math.max(0, st.vs - 2.5));         // too little headroom: the output collapses
    setFrac(dev, 'VOUT', st.vs > 0.5 ? v / st.vs : 0, ctx);
  },
  step(dev, dt, ctx) { lm35.update(dev, ctx); },
  info: dev => [['Temperature', fC(dev.env.tempC)], ['VOUT', fV((dev.state._frac?.VOUT || 0) * dev.state.vs)], ['Supply', fV(dev.state.vs)]],
  power: dev => ({ role: 'load', v: dev.state.vs || 0, i: dev.state.i || 0, note: 'LM35 (60 µA)' }),
};

// FSR 402: open (~10 MΩ) below the 0.2 N actuation force, then conductance roughly proportional to force:
// ≈ 10 kΩ at 1 N, ≈ 1 kΩ at 10 N, ≈ 0.4 kΩ at 20 N.
const fsrR = f => (f < 0.2 ? 10e6 : clamp(1e4 / f ** 1.1, 200, 1e6));
const fsr = {
  init(dev) { envDefaults(dev, { forceN: 0 }); dev.state.R = fsrR(0); },
  build(dev, E) { keep(dev, E, { r: E.R('1', '2', dev.state.R) }); },
  after(dev, S) { dev.state.i = cur(S, handles(dev).r); },
  step(dev, dt, ctx) {
    const R = Math.round(fsrR(fin(dev.env.forceN)));
    if (R !== dev.state.R) { dev.state.R = R; setEl(dev, 'r', { ohms: R }, ctx); }
  },
  info: dev => [['Force', `${fin(dev.env.forceN).toFixed(1)} N`], ['Resistance', dev.state.R >= 1e6 ? '> 1 MΩ' : `${(dev.state.R / 1000).toFixed(2)} kΩ`]],
};

export const SENSORS = {
  hcsr04, ir_line: irLine, ir_obstacle: irObstacle, ldr_module: ldr, dht11: dht(11), dht22: dht(22), hx711, load_cell: loadCell,
  hall_a3144: hall, pir, acs712, touch_ttp223: touch, tilt_sw520d: tilt, sound_ky038: sound, soil_moisture: soil,
  water_level: water, mq2, flame, ds18b20, lm35, fsr402: fsr,
};
