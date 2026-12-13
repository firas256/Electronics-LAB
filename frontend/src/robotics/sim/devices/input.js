// Human inputs: potentiometers and joystick (resistive dividers from env positions), switches with contact bounce,
// the KY-040 rotary encoder (quadrature edges spaced in time), the 4×4 membrane keypad (16 row–column switches that
// the sketch scans), and the IR receiver with its remote (NEC frames queued for the 'ir' protocol).
import { clamp, fin, fV, fA, hex, keep, handles, setEl, vd, cur, rail, sink, flag, damage, stress, supply, outPin, envDefaults, rng, gauss, rmsAvg } from './util.js';

// ---------------------------------------------------------------------------------------------------------------
// Potentiometer track: end-to-wiper resistances from the position (linear taper, 0.5 % end resistance). A 10 kΩ
// pot is rated ~0.1 W: a wiper wired straight to a supply end burns the track when turned to the other end.
function track(name, ends, wiper, R, posKey = 'pos', posFn = p => p) {
  const split = (dev, pos) => {
    const r = fin(dev.props.R ?? R) || R, p = clamp(posFn(pos), 0, 1);
    return [Math.max(r * 0.005, r * (1 - p)), Math.max(r * 0.005, r * p)];
  };
  return {
    split,
    build(dev, E, key) {
      const [hi, lo] = split(dev, dev.env[posKey]);
      return { [key + 'hi']: E.R(ends[0], wiper, hi), [key + 'lo']: E.R(wiper, ends[1], lo) };
    },
    update(dev, ctx, key) {
      const st = dev.state, pos = +fin(dev.env[posKey]).toFixed(4);
      if (st['_' + key] === pos) return;
      st['_' + key] = pos;
      const [hi, lo] = split(dev, pos);
      setEl(dev, key + 'hi', { ohms: hi }, null); setEl(dev, key + 'lo', { ohms: lo }, ctx);
    },
    check(dev, S, ctx, key) {
      const h = handles(dev), p = Math.max(S.p(h[key + 'hi']), S.p(h[key + 'lo']));
      if (stress(dev, 'burn' + key, p > 0.5, ctx.dt ?? 0.001, 0.5)) damage(dev, ctx, `The ${name} track burnt (${p.toFixed(1)} W in a part rated 0.1 W).`, 'Never wire the wiper straight to + or −: the two ends go to the supply, the wiper to the analog input.', wiper);
      flag(dev, ctx, 'hot' + key, p > 0.12 && p <= 0.5, `The ${name} is dissipating ${p.toFixed(2)} W — it is rated about 0.1 W.`, 'Use the pot only as a voltage divider (ends to the supply, wiper to a high-impedance input).', wiper);
    },
  };
}
function pot(type, ends, wiper, R) {
  const t = track(type === 'pot' ? 'potentiometer' : 'slide potentiometer', ends, wiper, R);
  return {
    init(dev) { envDefaults(dev, { pos: 0.5 }); },
    build(dev, E) { keep(dev, E, t.build(dev, E, 'p')); },
    after(dev, S, ctx) {
      dev.state.vw = vd(S, wiper, ends[1]); dev.state.vend = vd(S, ends[0], ends[1]);
      dev.status.powered = Math.abs(dev.state.vend) > 0.1;
      t.check(dev, S, ctx, 'p');
    },
    step(dev, dt, ctx) { t.update(dev, ctx, 'p'); },
    info: dev => [['Position', `${Math.round(fin(dev.env.pos) * 100)} %`], ['Wiper', fV(dev.state.vw || 0)], ['Resistance', `${((fin(dev.props.R ?? R) || R) / 1000).toFixed(0)} kΩ`]],
  };
}

// KY-023 joystick: two 10 kΩ pots between +5V and GND, centred at half supply (each unit's centre is a little
// off), and a push switch from SW to GND (no pull-up on the board: use INPUT_PULLUP).
const jx = track('joystick X pot', ['+5V', 'GND'], 'VRx', 10000, 'x', x => (x + 1) / 2);
const jy = track('joystick Y pot', ['+5V', 'GND'], 'VRy', 10000, 'y', y => (y + 1) / 2);
const joystick = {
  init(dev, ctx) {
    envDefaults(dev, { x: 0, y: 0, pressed: false });
    const r = rng(dev, ctx);
    dev.state.cx = gauss(r) * 0.01; dev.state.cy = gauss(r) * 0.01;
  },
  build(dev, E) {
    const h = { ...jx.build(dev, E, 'x'), ...jy.build(dev, E, 'y') };
    h.sw = E.SW('SW', 'GND', !!dev.env.pressed, 1);
    keep(dev, E, h);
  },
  after(dev, S, ctx) {
    const st = dev.state;
    st.vx = vd(S, 'VRx', 'GND'); st.vy = vd(S, 'VRy', 'GND'); st.vcc = vd(S, '+5V', 'GND');
    dev.status.powered = st.vcc > 0.5;
    jx.check(dev, S, ctx, 'x'); jy.check(dev, S, ctx, 'y');
  },
  step(dev, dt, ctx) {
    const st = dev.state, e = dev.env;
    // the centring springs leave each axis a little off-centre
    const x = clamp(fin(e.x) + (Math.abs(fin(e.x)) < 0.02 ? st.cx : 0), -1, 1), y = clamp(fin(e.y) + (Math.abs(fin(e.y)) < 0.02 ? st.cy : 0), -1, 1);
    const keyX = +x.toFixed(4), keyY = +y.toFixed(4);
    if (st._x !== keyX) { st._x = keyX; const [a, b] = jx.split(dev, x); setEl(dev, 'xhi', { ohms: a }, null); setEl(dev, 'xlo', { ohms: b }, ctx); }
    if (st._y !== keyY) { st._y = keyY; const [a, b] = jy.split(dev, y); setEl(dev, 'yhi', { ohms: a }, null); setEl(dev, 'ylo', { ohms: b }, ctx); }
    bounce(dev, 'sw', !!e.pressed, ctx);
  },
  info(dev) {
    const st = dev.state;
    return [['X', `${fV(st.vx || 0)} (${Math.round(fin(dev.env.x) * 100)} %)`], ['Y', `${fV(st.vy || 0)} (${Math.round(fin(dev.env.y) * 100)} %)`], ['Button', dev.env.pressed ? 'pressed' : 'released'], ['Supply', fV(st.vcc || 0)]];
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Mechanical contacts bounce for a few milliseconds when they change (one substep = 1 ms): the switch flips a few
// times before settling, which is why sketches debounce. `inv` lists switches that are open when `want` is true.
function bounce(dev, name, want, ctx, { ms = 4, inv = null } = {}) {
  const st = dev.state, b = st._bounce || (st._bounce = {}), t = ctx.t || 0;
  const s = b[name] || (b[name] = { want, until: 0, on: want });
  if (s.want !== want) { s.want = want; s.until = t + ms * 1000; s.r = s.r || rng(dev, ctx); }
  const on = t < s.until ? s.r() < 0.5 : want;
  if (on === s.on) return;
  s.on = on;
  setEl(dev, name, { on }, inv ? null : ctx);
  if (inv) setEl(dev, inv, { on: !on }, ctx);
}

const pushbutton = {
  init(dev) { envDefaults(dev, { pressed: false }); },
  build(dev, E) { keep(dev, E, { sw: E.SW('A', 'B', !!dev.env.pressed, 0.05) }); },
  after(dev, S, ctx) {
    const st = dev.state, h = handles(dev);
    st.i = Math.abs(cur(S, h.sw)); st.v = vd(S, 'A', 'B');
    // contact ratings are heating limits: compare the current over the last second (PWM duty included), not one sample
    const irms = rmsAvg(st, 'sw', st.i * Math.sqrt(S.duty ? S.duty(h.sw) : 1), ctx.dt ?? 0.001, 1);
    flag(dev, ctx, 'over', irms > 0.05, `More than 50 mA has been flowing through a small push button for about a second (${fA(st.i)} now): it is only rated 50 mA.`, 'Use the button to signal a pin (with a pull-up), not to switch a load directly.', 'A');
  },
  step(dev, dt, ctx) { bounce(dev, 'sw', !!dev.env.pressed, ctx); },
  info: dev => [['Button', dev.env.pressed ? 'pressed' : 'released'], ['Across it', fV(dev.state.v || 0)]],
};
const toggleSwitch = {
  init(dev) { envDefaults(dev, { side: 'A' }); },
  build(dev, E) { const a = dev.env.side !== 'B'; keep(dev, E, { a: E.SW('COM', 'A', a, 0.02), b: E.SW('COM', 'B', !a, 0.02) }); },
  after(dev, S, ctx) {
    const h = handles(dev), now = Math.max(Math.abs(cur(S, h.a)), Math.abs(cur(S, h.b))), i = rmsAvg(dev.state, 'sw', now, ctx.dt ?? 0.001, 1);
    flag(dev, ctx, 'over', i > 3, `More than 3 A has been flowing through a small toggle switch for about a second (${fA(now)} now): it is rated about 3 A.`, 'Use a bigger switch or a relay for this current.', 'COM');
  },
  step(dev, dt, ctx) { bounce(dev, 'a', dev.env.side !== 'B', ctx, { inv: 'b' }); },
  info: dev => [['Position', `COM–${dev.env.side === 'B' ? 'B' : 'A'}`]],
};
const limitSwitch = {
  init(dev) { envDefaults(dev, { pressed: false }); },
  build(dev, E) { const p = !!dev.env.pressed; keep(dev, E, { no: E.SW('COM', 'NO', p, 0.03), nc: E.SW('COM', 'NC', !p, 0.03) }); },
  after(dev, S, ctx) {
    const h = handles(dev), now = Math.max(Math.abs(cur(S, h.no)), Math.abs(cur(S, h.nc))), i = rmsAvg(dev.state, 'sw', now, ctx.dt ?? 0.001, 1);
    flag(dev, ctx, 'over', i > 5, `More than 5 A has been flowing through a micro switch for about a second (${fA(now)} now): it is rated 5 A.`, 'Use it as a signal to the board, not to switch a motor directly.', 'COM');
  },
  step(dev, dt, ctx) { bounce(dev, 'no', !!dev.env.pressed, ctx, { ms: 2, inv: 'nc' }); },
  info: dev => [['Lever', dev.env.pressed ? 'pressed (COM–NO closed)' : 'released (COM–NC closed)']],
};

// ---------------------------------------------------------------------------------------------------------------
// KY-040: 20 detents per turn, one full quadrature cycle per detent; both contacts open (HIGH through the board's
// 10 kΩ pull-ups) at rest. Turning clockwise, CLK closes first (CLK leads DT). env.position is the detent count the
// user turned to; the model plays the edges one every 2 ms so interrupt and polling code both see real sequences.
// The SW contact has no pull-up on the board (use INPUT_PULLUP).
const QUAD = [[1, 1], [0, 1], [0, 0], [1, 0]];                       // [CLK, DT] for phase 0…3 going clockwise
const encoder = {
  init(dev) { envDefaults(dev, { position: 0, pressed: false }); Object.assign(dev.state, { phase: Math.round(fin(dev.env.position)) * 4, acc: 0 }); },
  build(dev, E) {
    const q = QUAD[((dev.state.phase % 4) + 4) % 4];
    E.R('CLK', '+', 10000); E.R('DT', '+', 10000);
    keep(dev, E, { clk: E.SW('CLK', 'GND', !q[0], 1), dt: E.SW('DT', 'GND', !q[1], 1), sw: E.SW('SW', 'GND', !!dev.env.pressed, 1) });
  },
  after(dev, S) { dev.state.vcc = vd(S, '+', 'GND'); dev.status.powered = dev.state.vcc > 0.5; },
  step(dev, dt, ctx) {
    const st = dev.state, target = Math.round(fin(dev.env.position)) * 4;
    if (st.phase !== target) {
      st.acc += dt;
      if (st.acc >= 0.002) {
        st.acc = 0;
        st.phase += Math.sign(target - st.phase);
        const q = QUAD[((st.phase % 4) + 4) % 4];
        setEl(dev, 'clk', { on: !q[0] }, null); setEl(dev, 'dt', { on: !q[1] }, ctx);
      }
    } else st.acc = 0;
    bounce(dev, 'sw', !!dev.env.pressed, ctx);
  },
  info(dev) {
    const st = dev.state, q = QUAD[((st.phase % 4) + 4) % 4];
    return [['Position', `${Math.round(st.phase / 4)} clicks`], ['CLK / DT', `${q[0] ? 'HIGH' : 'LOW'} / ${q[1] ? 'HIGH' : 'LOW'}`], ['Button', dev.env.pressed ? 'pressed' : 'released'], ['Pull-ups (+)', st.vcc > 2 ? fV(st.vcc) : 'not powered — CLK/DT float']];
  },
};

// 4×4 membrane keypad: a pressed key joins its row to its column (~200 Ω through the printed contacts).
export const KEYPAD = [['1', '2', '3', 'A'], ['4', '5', '6', 'B'], ['7', '8', '9', 'C'], ['*', '0', '#', 'D']];
const keysDown = dev => {
  const k = dev.env.keys ?? dev.env.key;
  return new Set((Array.isArray(k) ? k : k ? [k] : []).map(String));
};
const keypad = {
  init(dev) { envDefaults(dev, { key: '' }); },
  build(dev, E) {
    const down = keysDown(dev), h = {};
    KEYPAD.forEach((row, r) => row.forEach((k, c) => { h['k' + k] = E.SW('R' + (r + 1), 'C' + (c + 1), down.has(k), 200); }));
    keep(dev, E, h);
  },
  step(dev, dt, ctx) {
    const down = keysDown(dev);
    for (const row of KEYPAD) for (const k of row) bounce(dev, 'k' + k, down.has(k), ctx, { ms: 3 });
  },
  info: dev => [['Pressed', [...keysDown(dev)].join(' ') || 'none']],
};

// ---------------------------------------------------------------------------------------------------------------
// VS1838B IR receiver + the 21-key remote (NEC, address 0x00). A key press is a 67.5 ms NEC frame: during it the
// S output (active LOW, idles HIGH) carries the demodulated bursts; when it is complete the frame is queued for the
// 'ir' protocol. raw = the 32 received bits LSB first, as IRremote's decodedRawData (e.g. 0xBA45FF00).
export const REMOTE_KEYS = [
  ['CH-', 0x45], ['CH', 0x46], ['CH+', 0x47], ['PREV', 0x44], ['NEXT', 0x40], ['PLAY', 0x43], ['VOL-', 0x07], ['VOL+', 0x15], ['EQ', 0x09],
  ['0', 0x16], ['100+', 0x19], ['200+', 0x0d], ['1', 0x0c], ['2', 0x18], ['3', 0x5e], ['4', 0x08], ['5', 0x1c], ['6', 0x5a], ['7', 0x42], ['8', 0x52], ['9', 0x4a],
].map(([key, command]) => ({ key, command }));
const necRaw = (addr, cmd) => (((~cmd & 0xff) << 24) | (cmd << 16) | ((~addr & 0xff) << 8) | addr) >>> 0;
const irReceiver = {
  init(dev) { Object.assign(dev.state, { queue: [], busyUntil: 0, last: null, vcc: 0 }); },
  build(dev, E) {
    const { n: vcc, sense } = rail(E, 'VCC');
    E.LOAD(vcc, 'GND', sink(0.0015, 2));
    E.R('S', vcc, 33000);                                           // internal pull-up of the receiver's output
    keep(dev, E, { sense, S: outPin(E, 'S', vcc, 'GND', { od: true }) });
  },
  after(dev, S, ctx) {
    const st = dev.state;
    st.vcc = vd(S, 'VCC', 'GND'); st.i = cur(S, handles(dev).sense);
    dev.status.powered = supply(dev, ctx, st.vcc, { min: 2.7, max: 5.5, abs: 6, use: '3.3 V or 5 V' });
  },
  // a key press on the remote: key name from REMOTE_KEYS or a command number; `repeat` = key held (repeat code)
  remote(dev, key, ctx, { repeat = false } = {}) {
    const st = dev.state, t = ctx?.t || 0;
    const k = REMOTE_KEYS.find(x => x.key === String(key).toUpperCase()) || (Number.isInteger(key) ? { key: hex(key), command: key & 0xff } : null);
    if (!k || !dev.status.powered) return false;
    const start = Math.max(t, st.busyUntil), len = repeat ? 11.25e3 : 67.5e3;
    st.busyUntil = start + len;
    st.queue.push({ at: start + len, startAt: start, frame: { protocol: 'NEC', address: 0x00, command: k.command, raw: repeat ? 0 : necRaw(0, k.command), repeat }, key: k.key });
    if (st.queue.length > 8) st.queue.shift();
    return true;
  },
  step(dev, dt, ctx) {
    const st = dev.state, t = ctx.t || 0;
    const active = st.queue.some(q => t >= q.startAt && t < q.at);
    const key = dev.status.powered ? (active ? 2 : 1) : 0;
    if (key !== st.sKey) {
      st.sKey = key;
      // demodulated NEC bursts: 562.5 µs LOW pulses, about 1.1–2.2 ms apart
      ctx.drive(dev, 'S', !dev.status.powered ? null : active ? { level: 0, freq: 600, duty: 0.66, pulseUs: 1100, periodUs: 1667 } : { level: 1 });
    }
  },
  proto(dev, kind, payload, ctx) {
    if (kind !== 'ir' || payload?.op !== 'poll') return undefined;
    const st = dev.state, t = ctx.t || 0;
    if (!dev.status.powered || !st.queue.length || st.queue[0].at > t) return null;
    const q = st.queue.shift();
    st.last = q;
    return { ...q.frame };
  },
  info(dev) {
    const st = dev.state;
    return [['Last key', st.last ? `${st.last.key} (command ${hex(st.last.frame.command)})` : '—'], ['Waiting', String(st.queue.length)], ['Supply', fV(st.vcc)]];
  },
  power: dev => ({ role: 'load', v: dev.state.vcc || 0, i: dev.state.i || 0, note: 'IR receiver' }),
};

export const INPUTS = {
  pot: pot('pot', ['1', '2'], 'W', 10000), slide_pot: pot('slide_pot', ['VCC', 'GND'], 'W', 10000), joystick,
  pushbutton, toggle_switch: toggleSwitch, limit_switch: limitSwitch, encoder_ky040: encoder, keypad_4x4: keypad, ir_receiver: irReceiver,
};
