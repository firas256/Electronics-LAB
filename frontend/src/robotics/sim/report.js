// Robotics Lab — build sheet (CONTRACTS.md §11) and the static power analysis the design checks share.
//
// The power analysis needs no simulation run: it follows the wiring from every supply (batteries, adapters, USB,
// regulator modules, the boards' own 5 V / 3.3 V regulators) to the parts on each rail, using datasheet currents:
// "typical" (normal running) and "worst" (servos stalled, motors starting, LEDs full white). Live currents from a
// running simulation replace the typical figure where a device model reports one (model.power()). "peak" is the
// realistic surge: motors start together, but of several servos one stalls while the others only strain (half their
// stall current each). `bulkF` is the capacitance across each output (electrolytics from + to a GND net).

import { BOARDS, pinLabel } from './boards.js';
import { MODULE } from '../manifest.js';
import { kgcmToNm, fmtA, fmtV, fmtTime, fmtHex } from '../shared/units.js';
import { pinRef } from '../shared/names.js';

// ---------- supplies ----------
const cellV = c => 3.0 + 1.2 * Math.min(1, Math.max(0, c ?? 0.9));
// fixed sources: pin, ground pin, volts, max current (A), capacity (mAh)
const SOURCES = {
  battery_9v: d => ({ pin: '+', gnd: '-', v: 9.0, imax: 0.5, mah: 500, kind: 'battery', note: '9 V alkaline: high internal resistance' }),
  battery_aa4: d => ({ pin: '+', gnd: '-', v: 6.0, imax: 2, mah: 2000, kind: 'battery' }),
  cell_18650: d => ({ pin: '+', gnd: '-', v: cellV(d.props.charge), imax: 10, mah: 2600, kind: 'battery' }),
  pack_18650_2s: d => ({ pin: '+', gnd: '-', v: 2 * cellV(d.props.charge), imax: 10, mah: 2600, kind: 'battery' }),
  lipo_2s: d => ({ pin: '+', gnd: '-', v: 2 * cellV(d.props.charge), imax: 55, mah: 2200, kind: 'battery' }),
  lipo_3s: d => ({ pin: '+', gnd: '-', v: 3 * cellV(d.props.charge), imax: 55, mah: 2200, kind: 'battery' }),
  psu_5v: d => ({ pin: 'V+', gnd: 'V-', v: 5.0, imax: +d.props.amps || 10, kind: 'supply' }),
  bench_psu: d => ({ pin: '+', gnd: '-', v: +d.props.volts || 0, imax: +d.props.amps || 1, kind: 'supply' }),
  tp4056: d => (d.props.usb ? { pin: 'IN+', gnd: 'IN-', v: 5.0, imax: 1, kind: 'usb', note: 'USB charger input' } : null),
};
// regulators: in → out. kind linear | buck | boost | buckboost
const REGS = {
  lm2596: d => ({ in: 'IN+', out: 'OUT+', gnd: 'IN-', ogn: 'OUT-', vout: +d.props.vout || 5, kind: 'buck', dropout: 1.5, vinMin: 4.5, vinMax: 40, imax: 2, eff: 0.85 }),
  mt3608: d => ({ in: 'VIN+', out: 'VOUT+', gnd: 'VIN-', ogn: 'VOUT-', vout: +d.props.vout || 5, kind: 'boost', vinMin: 2, vinMax: 24, imax: 2, eff: 0.88, switchA: 2 }),
  ams1117: () => ({ in: 'VIN', out: 'VOUT', gnd: 'GND', vout: 3.3, kind: 'linear', dropout: 1.1, vinMin: 4.5, vinMax: 15, imax: 0.8 }),
  ubec: d => ({ in: 'IN+', out: 'OUT+', gnd: 'IN-', ogn: 'OUT-', vout: +d.props.vout || 5, kind: 'buck', dropout: 1, vinMin: 6, vinMax: 23, imax: 3, eff: 0.9 }),
  l298n: d => (d.props.jumper5V ? { in: '12V', out: '5V', gnd: 'GND', vout: 5, kind: 'linear', dropout: 2, vinMin: 7, vinMax: 12, imax: 0.5, name: "L298N's 5 V regulator" } : null),
};
// pass-throughs: a → b minus a drop (switches, current sensors, protection boards, diodes)
const PASSES = {
  power_switch: d => (d.props.on === false ? [] : [['A', 'B', 0], ['B', 'A', 0]]),
  ina219: () => [['VIN+', 'VIN-', 0], ['VIN-', 'VIN+', 0]],
  acs712: () => [['IP+', 'IP-', 0], ['IP-', 'IP+', 0]],
  tp4056: () => [['B+', 'OUT+', 0]],
  diode: d => [['A', 'K', /58\d\d|schottky|ss/i.test(d.props.model || '') ? 0.4 : 0.8]],
};
const RADIO_CODE = /\b(WiFi|WiFiMulti|BluetoothSerial|BLEDevice|esp_now_init|ESP8266WiFi)\b/;
// each board: USB entry, its regulators, and what the board itself draws without its radio (typical, worst)
const BOARD_POWER = {
  uno: { usb: '5V', usbV: 5.0, jack: true, regs: [{ in: 'VIN', out: '5V', vout: 5, kind: 'linear', dropout: 1.1, vinMin: 6.5, vinMax: 20, imax: 1, thermal: 1.5, name: '5 V regulator' }, { in: '5V', out: '3V3', vout: 3.3, kind: 'linear', dropout: 0.3, imax: 0.15, name: '3.3 V regulator' }], self: ['5V', 0.05, 0.06] },
  mega: { usb: '5V1', usbV: 5.0, jack: true, regs: [{ in: 'VIN', out: '5V1', vout: 5, kind: 'linear', dropout: 1.1, vinMin: 6.5, vinMax: 20, imax: 1, thermal: 1.5, name: '5 V regulator' }, { in: '5V1', out: '3V3', vout: 3.3, kind: 'linear', dropout: 0.3, imax: 0.15, name: '3.3 V regulator' }], self: ['5V1', 0.08, 0.09] },
  nano: { usb: '5V', usbV: 4.7, regs: [{ in: 'VIN', out: '5V', vout: 5, kind: 'linear', dropout: 1.1, vinMin: 6.5, vinMax: 20, imax: 0.8, thermal: 1.0, name: '5 V regulator' }, { in: '5V', out: '3V3', vout: 3.3, kind: 'linear', dropout: 0.3, imax: 0.05, name: '3.3 V output' }], self: ['5V', 0.03, 0.04] },
  esp32: { usb: 'VIN', usbV: 4.7, regs: [{ in: 'VIN', out: '3V3', vout: 3.3, kind: 'linear', dropout: 1.1, vinMin: 4.4, vinMax: 15, imax: 1, thermal: 1.2, name: 'AMS1117 3.3 V regulator' }], self: ['3V3', 0.06, 0.08] },
  esp8266: { usb: 'VIN', usbV: 4.7, regs: [{ in: 'VIN', out: '3V3_1', vout: 3.3, kind: 'linear', dropout: 1.1, vinMin: 4.4, vinMax: 15, imax: 0.8, thermal: 1.2, name: 'AMS1117 3.3 V regulator' }], self: ['3V3_1', 0.08, 0.09] },
  esp32c3: { usb: '5V', usbV: 5.0, regs: [{ in: '5V', out: '3V3', vout: 3.3, kind: 'linear', dropout: 0.2, vinMin: 3.5, vinMax: 6.5, imax: 0.5, name: 'ME6211 3.3 V regulator' }], self: ['3V3', 0.03, 0.04] },
  pico: { usb: 'VBUS', usbV: 5.0, passes: [['VBUS', 'VSYS', 0.3]], regs: [{ in: 'VSYS', out: '3V3', vout: 3.3, kind: 'buckboost', vinMin: 1.8, vinMax: 5.5, imax: 0.8, eff: 0.9, name: 'RT6150 3.3 V regulator' }], self: ['3V3', 0.03, 0.05] },
};
BOARD_POWER.picow = BOARD_POWER.pico;                // same power tree; its radio comes from BOARDS.picow.radioA
export const BATTERY_TYPES = new Set(['battery_9v', 'battery_aa4', 'cell_18650', 'pack_18650_2s', 'lipo_2s', 'lipo_3s']);

// ---------- loads (A at the part's supply pin): [pin, typical, worst] ----------
const servoLoad = d => { const s = d.def.spec || {}; const st = s.stallA || 0.65; return [['VCC', Math.max(s.idleA || 0.01, 0.2 * st), st]]; };
const LOADS = {
  hcsr04: [['VCC', 0.015, 0.02]], mpu6050: [['VCC', 0.005, 0.006]], bmp280: [['VCC', 0.001, 0.002]], vl53l0x: [['VIN', 0.02, 0.04]],
  oled_ssd1306: [['VCC', 0.02, 0.035]], lcd_i2c: [['VCC', 0.03, 0.05]], tm1637: [['VCC', 0.03, 0.08]], max7219_matrix: [['VCC', 0.1, 0.33]],
  dht11: [['VCC', 0.0025, 0.003]], dht22: [['VCC', 0.0015, 0.003]], hx711: [['VCC', 0.0015, 0.002]], ir_line: [['VCC', 0.02, 0.025]],
  ir_obstacle: [['VCC', 0.02, 0.025]], pir: [['VCC', 0.0001, 0.001]], acs712: [['VCC', 0.01, 0.013]], ina219: [['VCC', 0.001, 0.002]],
  touch_ttp223: [['VCC', 0.003, 0.005]], tilt_sw520d: [['VCC', 0.003, 0.005]], sound_ky038: [['+', 0.005, 0.006]], soil_moisture: [['VCC', 0.035, 0.04]],
  water_level: [['+', 0.02, 0.025]], mq2: [['VCC', 0.15, 0.18]], flame: [['VCC', 0.005, 0.006]], ir_receiver: [['VCC', 0.002, 0.003]],
  ds18b20: [['VDD', 0.0015, 0.0015]], lm35: [['VS', 0.0001, 0.0001]], hall_a3144: [['VCC', 0.004, 0.009]], ldr_module: [['VCC', 0.005, 0.006]],
  encoder_ky040: [['+', 0.001, 0.002]], joystick: [['+5V', 0.001, 0.001]], slide_pot: [['VCC', 0.0005, 0.0005]], hc05: [['VCC', 0.04, 0.05]],
  relay_1ch: [['DC+', 0.07, 0.075]], pca9685: [['VCC', 0.01, 0.01]], vibration_motor: [['VCC', 0.08, 0.12]], laser_ky008: [['S', 0.03, 0.03]],
  buzzer_active: [['+', 0.03, 0.03]], rgb_led: [], motor_n20_enc: [['VCC', 0.005, 0.005]], lcd_parallel: [['VDD', 0.002, 0.003], ['A', 0.02, 0.03]],
  ws2812_strip: d => { const n = +d.props.count || 8; return [['5V', n * 0.02 + 0.0006 * n, n * 0.06]]; },
  servo_sg90: servoLoad, servo_mg90s: servoLoad, servo_mg996r: servoLoad, servo_ds3218: servoLoad, servo_fs90r: servoLoad,
  tb6612fng: [['VCC', 0.002, 0.002]], a4988: [['VDD', 0.008, 0.008]], l298n: d => (d.props.jumper5V ? [] : [['5V', 0.036, 0.036]]),
};
// motor drivers: which supply pin feeds the outputs
const DRIVER_SUPPLY = { l298n: '12V', l9110s: 'VCC', tb6612fng: 'VM', drv8833: 'VCC', a4988: 'VMOT', drv8825: 'VMOT', uln2003: 'VCC', mosfet_irf520: 'VIN' };
const L298N_LOGIC = 0.036;
function actuatorLoad(d, driver, vSupply) {
  const s = d.def.spec || {};
  if (d.def.actuator === 'dc') {
    const scale = vSupply > 0 && s.vNom ? Math.min(2, vSupply / s.vNom) : 1;
    return [Math.min(s.stallA, (s.noLoadA || 0.1) * 1.5 * scale), (s.stallA || 1) * scale];
  }
  if (d.def.actuator === 'stepper') {
    if (s.kind === 'unipolar') return [0.2, 0.24];
    const cl = +driver?.props?.currentLimit || 1;
    return [0.3 * cl, 0.8 * cl];
  }
  return [0, 0];
}

const sumBy = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
// one servo stalled, the others straining at half their stall current
const servoPeak = ws => (ws.length ? Math.max(...ws) + 0.5 * (sumBy(ws, w => w) - Math.max(...ws)) : 0);

// ---------- the analysis ----------
export function analyzePower(sim) {
  const g = sim.graph, devs = sim.all;
  const K = (d, pin) => (d.def.pinMap[pin] ? g.keyOf(d.id, pin) : null);
  const V = new Map();                     // + net key → { v, src }
  const rails = [];                        // every supply output: { id, dev, label, kind, key, gnd, v, imax, … }
  const regs = [], passes = [];

  for (const d of devs) {
    if (d.status?.damaged) continue;
    const src = SOURCES[d.type]?.(d);
    if (src && src.v > 0) rails.push({ ...src, dev: d, label: d.label, key: K(d, src.pin), gndKey: K(d, src.gnd), fixed: true });
    const rg = REGS[d.type]?.(d);
    if (rg) regs.push({ ...rg, dev: d, label: rg.name ? `${d.label} (${rg.name})` : d.label, inKey: K(d, rg.in), key: K(d, rg.out), gndKey: K(d, rg.ogn || rg.gnd) });
    for (const [a, b, drop] of PASSES[d.type]?.(d) || []) passes.push({ dev: d, a: K(d, a), b: K(d, b), drop });
    const bp = d.mcu && BOARD_POWER[d.type];
    if (bp) {
      const gk = K(d, BOARDS[d.type].rails.gnd);
      // Uno/Mega: a barrel jack above ~6.6 V switches the USB supply off
      if (d.props.usb !== false && !d.state.fuseTripped && !(bp.jack && +d.props.jackV >= 7)) rails.push({ dev: d, label: `${d.label} USB`, kind: 'usb', key: K(d, bp.usb), gndKey: gk, v: bp.usbV, imax: 0.5, fixed: true, note: 'computer USB port (500 mA)' });
      if (bp.jack && +d.props.jackV > 0) rails.push({ dev: d, label: `${d.label} barrel jack`, kind: 'supply', key: K(d, 'VIN'), gndKey: gk, v: +d.props.jackV - 0.8, imax: 1.5, fixed: true, note: `${d.props.jackV} V adapter` });
      for (const r of bp.regs) regs.push({ ...r, dev: d, label: `${d.label} ${r.name}`, inKey: K(d, r.in), key: K(d, r.out), gndKey: gk, board: true });
      for (const [a, b, drop] of bp.passes || []) passes.push({ dev: d, a: K(d, a), b: K(d, b), drop });
    }
  }
  // propagate voltages: fixed sources first, then regulators and pass-throughs until nothing changes
  for (const r of rails) if (r.key && (!V.has(r.key) || V.get(r.key).v < r.v)) V.set(r.key, { v: r.v, src: r });
  for (let it = 0, changed = true; changed && it < 20; it++) {
    changed = false;
    for (const r of regs) {
      const vin = V.get(r.inKey)?.v;
      r.vin = vin ?? 0;
      if (vin == null || !r.key) continue;
      let vout;
      if (r.kind === 'boost') vout = vin < r.vinMin ? 0 : Math.max(vin - 0.4, r.vout);
      else if (r.kind === 'buckboost') vout = vin >= r.vinMin ? r.vout : 0;
      else vout = vin < (r.vinMin ?? 0) * 0.7 ? 0 : Math.min(r.vout, vin - (r.dropout || 0));
      r.v = Math.max(0, vout);
      const cur = V.get(r.key);
      if (r.v > 0.5 && (!cur || (cur.src === r && Math.abs(cur.v - r.v) > 1e-6))) { V.set(r.key, { v: r.v, src: r }); changed = true; }
    }
    for (const p of passes) {
      const va = V.get(p.a)?.v;
      if (va == null || !p.b || V.has(p.b)) continue;
      V.set(p.b, { v: Math.max(0, va - p.drop), src: V.get(p.a).src }); changed = true;
    }
  }
  const outs = [...rails, ...regs.filter(r => r.v > 0.5)];
  for (const o of outs) o.v = o.v ?? V.get(o.key)?.v ?? 0;

  // loads: every device's draw at its supply pin
  const loads = [];
  const addLoad = (d, pin, typ, worst, label = d.label) => { const key = K(d, pin); if (key) loads.push({ dev: d, label, key, typ, worst }); };
  for (const d of devs) {
    if (d.def.kit || d.def.wiring || d.status?.damaged) continue;
    if (d.mcu) {
      const s = BOARD_POWER[d.type]?.self, radio = BOARDS[d.type]?.radioA;
      // Wi-Fi/Bluetooth in the sketch: add the radio's average draw and its transmit peaks
      const on = radio && RADIO_CODE.test(sim.project?.code?.[d.id] || '');
      if (s) addLoad(d, s[0], s[1] + (on ? radio.avg : 0), s[2] + (on ? radio.peak : 0), `${d.label} (the board itself${on ? ', radio on' : ''})`);
      continue;
    }
    const spec = LOADS[d.type];
    const rows = typeof spec === 'function' ? spec(d) : spec || [];
    for (const [pin, typ, worst] of rows) addLoad(d, pin, typ, worst);
    if (d.type === 'led') {
      const a = K(d, 'A'), vin = V.get(a)?.v;
      if (vin) addLoad(d, 'A', 0.01, 0.02);
    }
    const sp = DRIVER_SUPPLY[d.type];
    if (sp) {
      const seen = new Set(), vS = V.get(K(d, sp))?.v ?? 0;
      let typ = d.type === 'l298n' && d.props.jumper5V ? L298N_LOGIC : 0, worst = typ;
      for (const p of d.def.pins) {
        if (p.kind !== 'mot') continue;
        for (const peer of g.peers(d.id, p.id)) {
          const a = sim.devices.get(peer.dev);
          if (!a || seen.has(a) || !a.def.actuator || a === d) continue;
          seen.add(a);
          const [t, w] = actuatorLoad(a, d, vS);
          typ += t; worst += w;
        }
      }
      if (typ > 0 || worst > 0) addLoad(d, sp, typ, worst, `${d.label} (motors)`);
    }
  }
  // live currents from a running simulation (device model power rows)
  // A model reports one row: for a part with several supply pins (a motor driver's logic VCC and its motor supply VM)
  // it goes to the load on the rail at the row's voltage, never to a rail at another voltage (VM's 0.6 A is not the
  // TB6612's 3.3 V logic draw).
  if (sim.time > 0) {
    const ctx = sim.ctx, byDev = new Map();
    for (const l of loads) { if (!byDev.has(l.dev)) byDev.set(l.dev, []); byDev.get(l.dev).push(l); }
    for (const [d, ls] of byDev) {
      const m = sim.modelOf(d);
      if (!m?.power) continue;
      let r;
      try { r = m.power(d, ctx); } catch { continue; /* inspector data only */ }
      if (!r || r.role !== 'load' || !Number.isFinite(r.i)) continue;
      const off = l => (Number.isFinite(r.v) && V.get(l.key) ? Math.abs(V.get(l.key).v - r.v) : 0);
      const l = ls.reduce((a, b) => (off(b) < off(a) ? b : a));
      const vr = V.get(l.key)?.v;
      if (ls.length > 1 && Number.isFinite(r.v) && vr && off(l) > Math.max(0.6, 0.25 * vr)) continue;
      l.live = Math.abs(r.i);
    }
  }

  // which output feeds which load: the strongest (first) output on that net, or for a net behind a pass-through
  // (the Pico's VBUS → VSYS diode, a TP4056's B+ → OUT+, a power switch) the output that feeds the pass
  const feeder = new Map();
  for (const o of outs) if (o.key && (!feeder.has(o.key) || feeder.get(o.key).v < o.v)) feeder.set(o.key, o);
  const fedBy = key => feeder.get(key) || V.get(key)?.src || null;
  for (const o of outs) { o.loads = []; o.parallel = outs.filter(x => x !== o && x.key === o.key && x.v > 0.5); }
  for (const l of loads) { const o = fedBy(l.key); if (o) o.loads.push(l); }
  // regulators are loads on their input rail (input current from output current)
  const isServo = l => l.dev.def.actuator === 'servo';
  const total = (o, depth = 0) => {
    if (o.done || depth > 8) return o;
    const top = l => Math.max(l.worst, l.live ?? 0);
    let typ = sumBy(o.loads, l => l.live ?? l.typ), worst = sumBy(o.loads, top);
    let peak = servoPeak(o.loads.filter(isServo).map(top)) + sumBy(o.loads.filter(l => !isServo(l)), top);
    for (const r of regs) {
      if (r === o || !(r.v > 0.5) || fedBy(r.inKey) !== o) continue;
      total(r, depth + 1);
      if (!r.loads.length) continue;
      const k = r.kind === 'linear' ? 1 : (r.v / Math.max(r.vin, 0.5)) / (r.eff || 0.85);
      const it = r.typ * k + 0.005, iw = r.worst * k + 0.005, ip = r.peak * k + 0.005;
      o.loads.push({ dev: r.dev, label: r.label, key: o.key, typ: it, worst: iw, peak: ip, reg: r });
      typ += it; worst += iw; peak += ip;
    }
    o.typ = typ; o.worst = worst; o.peak = Math.min(peak, worst); o.done = true;
    return o;
  };
  for (const o of outs) total(o);
  const onGnd = key => key != null && (g.group(key)?.pins || []).some(p => sim.devices.get(p.dev)?.def.pinMap[p.pin]?.kind === 'gnd');
  const caps = devs.filter(d => d.type === 'capacitor' && !d.status?.damaged && onGnd(K(d, '-')));
  for (const o of outs) {
    o.bulkF = sumBy(caps.filter(d => o.key && K(d, '+') === o.key), d => +d.props.C || 0);
    let imax = o.imax;
    if (o.kind === 'boost' && o.switchA) imax = Math.min(imax, o.switchA * o.vin / o.v * (o.eff || 0.88));
    if (o.thermal && o.kind === 'linear' && o.vin > o.v) imax = Math.min(imax, o.thermal / (o.vin - o.v));
    o.imaxEff = imax;
    o.lifeH = o.mah ? (o.mah * 0.8) / Math.max(1, o.typ * 1000) : null;
  }
  return {
    V, outs, loads, regs, rails,
    volts: key => V.get(key)?.v ?? null,
    feederOf: fedBy,
    supplyOf(d, pin) { const k = K(d, pin); return k ? V.get(k)?.v ?? null : null; },
  };
}

// What a board pin's net is tied to straight away (no resistor, no part in between), for the "an output must never
// connect directly to a supply" findings and pin-damage advice: { kind: 'gnd' | 'supply' | 'output', name, v? } or
// null when the net is an ordinary signal. isOutput(board, n) says whether another board's (or the same board's)
// pin n is an output (the sketch scan for the checks, the live pin mode while running). pa: analyzePower(sim).
export function shortOn(sim, pa, devId, pin, isOutput = () => false) {
  const g = sim.graph, key = g.keyOf(devId, pin);
  if (key == null || !g.net(key)) return null;
  const pins = (g.group(key)?.pins || []).filter(p => p.dev !== devId || p.pin !== pin)
    .map(p => ({ d: sim.devices.get(p.dev), pin: p.pin })).filter(x => x.d && !x.d.def.wiring);
  const kindOf = x => x.d.def.pinMap[x.pin]?.kind;
  // a real ground: a board's GND or the − of a supply (a module's GND on a pin is the "pin as ground" trick: fine)
  const mcuGnd = pins.find(x => x.d.mcu && kindOf(x) === 'gnd');
  const src = !mcuGnd && [...pa.rails, ...pa.regs].find(r => r.gndKey === key && r.dev);
  if (mcuGnd || src) return { kind: 'gnd', name: mcuGnd ? 'GND' : `the − of ${src.dev.label}` };
  const v = pa.volts(key);
  if (v != null && v > 0.5) {
    const o = pa.feederOf(key);
    const at = pins.find(x => o && x.d === o.dev) || pins.find(x => kindOf(x) === 'pwr');
    const where = at ? (at.d.mcu ? `the ${at.d.def.pinMap[at.pin]?.label || at.pin} pin` : `${at.d.label} ${at.d.def.pinMap[at.pin]?.label || at.pin}`) : 'a supply';
    return { kind: 'supply', name: `${where} (${fmtV(v)})`, v };
  }
  for (const x of pins) {
    if (!x.d.mcu) continue;
    const B = BOARDS[x.d.type], n = B?.pinIds?.[x.pin];
    if (n !== undefined && isOutput(x.d, n)) return { kind: 'output', name: `${pinLabel(B, n)}${x.d.id === devId ? '' : ` of the ${x.d.label}`}`, board: x.d, n };
  }
  return null;
}
// the advice for a pin tied to a supply, GND or another output (see shortOn)
export function shortAdvice(s, lbl = 'This pin') {
  if (s.kind === 'output') return `${lbl} is wired straight to ${s.name}, another output: when one is HIGH and the other LOW they short each other out. Two outputs must never be joined — remove that wire.`;
  return `${lbl} is wired straight to ${s.name}; an output must never connect directly to a supply${s.kind === 'gnd' ? ' or GND' : ''} — remove that wire.`;
}

// ---------- the build sheet ----------
const ALTERNATIVES = {
  uno: 'Nano (same chip, breadboard size), Mega 2560 (more pins)', nano: 'Uno, Pro Mini 5 V', mega: 'Uno (fewer pins)',
  esp32: 'ESP32-C3 SuperMini (smaller), NodeMCU ESP8266', esp32c3: 'ESP32 DevKit (more pins)', esp8266: 'ESP32 DevKit', pico: 'Pico W (Wi-Fi), ESP32', picow: 'ESP32 (Wi-Fi and Bluetooth), Pico (no radio)',
  servo_sg90: 'MG90S (metal gears, same size)', servo_mg90s: 'SG90 (cheaper, plastic gears)', servo_mg996r: 'DS3218 (more torque)', servo_ds3218: 'MG996R (cheaper, less torque)',
  l298n: 'TB6612FNG (MOSFET, no 2 V loss)', l9110s: 'DRV8833', tb6612fng: 'DRV8833', drv8833: 'TB6612FNG', a4988: 'DRV8825 (1/32 steps)', drv8825: 'A4988, TMC2208 (quiet)',
  hcsr04: 'VL53L0X (I2C, small), HC-SR04P (3.3 V version)', lm2596: 'XL4015 (5 A), UBEC', mt3608: 'XL6009 (more current)', ubec: 'LM2596, 5 V 10 A adapter',
  battery_9v: '6×AA pack or a 2S Li-ion pack (much more capacity)', battery_aa4: 'NiMH AA (rechargeable), 2S Li-ion + buck', oled_ssd1306: 'SH1106 1.3" OLED (different driver)',
  lcd_i2c: '20×4 I2C LCD, OLED', mpu6050: 'MPU9250, BNO055 (absolute orientation)', pca9685: 'Direct servo pins (up to 2–4 servos)', relay_1ch: 'MOSFET module for DC loads',
  mosfet_irf520: 'IRLZ44N or AO3400 module (logic-level MOSFET)', dht11: 'DHT22 (more accurate)', dht22: 'BME280 (I2C)', ds18b20: 'DHT22', psu_5v: 'UBEC from a LiPo',
};
// A part's name with its variant put in place of the default one (an OLED's 128×64 → 128×32, an LCD's 16×2 → 20×4),
// not added after it ("OLED 0.96" 128×64 (SSD1306, I2C) 128×32")
function variantName(name, re, now, extra = '') {
  return re.test(name) ? name.replace(re, now) : `${name} ${now}${extra}`;
}
function partNotes(d) {
  const p = d.props || {};
  switch (d.type) {
    case 'resistor': return { key: `resistor:${p.R}`, part: `Resistor ${p.R >= 1000 ? `${p.R / 1000} kΩ` : `${p.R} Ω`}`, notes: '1/4 W' };
    case 'capacitor': return { key: `cap:${p.C}:${p.V}`, part: `Capacitor ${p.C >= 1e-6 ? `${Math.round(p.C * 1e6)} µF` : `${Math.round(p.C * 1e9)} nF`}`, notes: `${p.V} V or more` };
    case 'led': return { key: `led:${p.color}`, part: `LED ${p.color} 5 mm`, notes: '' };
    case 'diode': return { key: `diode:${p.model}`, part: `Diode ${p.model}`, notes: '' };
    case 'oled_ssd1306': {
      const h = +p.height || 64, name = variantName(d.def.name, /128×\d+/, `128×${h}`);
      return { key: `oled:${h}`, part: h === 32 ? name.replace('0.96"', '0.91"') : name, notes: `I2C ${fmtHex(p.address ?? 0x3c)}` };
    }
    case 'lcd_i2c': {
      const size = String(p.size || '16x2').replace(/x/i, '×');
      return { key: `lcd:${size}`, part: variantName(d.def.name, /\d+×\d+/, size), notes: `I2C ${fmtHex(p.address ?? 0x27)}` };
    }
    case 'ws2812_strip': return { key: `ws:${p.count}`, part: `${d.def.name} (${p.count} LEDs)`, notes: `up to ${(p.count * 0.06).toFixed(1)} A at full white` };
    default: {
      if (d.def.kit) {
        // what is in the kit, by name and count: "with 3 × MG996R high-torque servo, 1 × SG90 micro servo"
        const n = new Map();
        for (const s of d.def.subs?.(p) || []) if (s.type) n.set(s.type, (n.get(s.type) || 0) + 1);
        return { key: d.type + JSON.stringify(p), part: d.def.name, notes: n.size ? `with ${[...n].map(([t, k]) => `${k} × ${MODULE[t]?.name || t}`).join(', ')}` : '' };
      }
      return { key: d.type, part: d.def.name, notes: '' };
    }
  }
}
const wireColorCount = wires => {
  const c = {};
  for (const w of wires) c[w.color || 'grey'] = (c[w.color || 'grey'] || 0) + 1;
  return Object.entries(c).map(([k, n]) => `${n} ${k}`).join(', ');
};

// The name of the net a wire is on, the way a builder thinks of it: a supply rail after the supply's own output pin
// ("UBEC 5 V OUT+", not the first part plugged into it, "Robotic arm BASE V+"), a ground net "GND", anything else
// after its most telling pin: a board's, then a module's, then a basic part's (resistor, LED), a robot kit's, a
// breadboard's. An LED's cathode, a buzzer's − or a capacitor's − only mark which way round the part goes: on their
// own they do not make a net a ground (an LED switched by a MOSFET module's V− is on "IRF520 V− out", not "GND").
const POLARITY_ONLY = new Set(['led', 'buzzer_active', 'buzzer_passive', 'capacitor']);
const BASIC = new Set(['resistor', 'capacitor', 'diode', 'led', 'pushbutton', 'toggle_switch', 'limit_switch', 'buzzer_active', 'buzzer_passive']);
function netName(sim, pa, devId, pin, pinName) {
  const g = sim.graph, key = g.keyOf(devId, pin);
  const pins = (key && g.group(key)?.pins) || [];
  if (!pins.length) return g.netOf(devId, pin)?.name || '';
  const src = pa.feederOf(key);
  const own = src?.dev && src.v > 0.5 ? pins.find(p => p.dev === src.dev.id) : null;
  if (own) return pinName(own.dev, own.pin);
  const devOf = p => sim.devices.get(p.dev);
  if (pins.some(p => { const d = devOf(p); return d && d.def.pinMap[p.pin]?.kind === 'gnd' && !POLARITY_ONLY.has(d.type); })) return 'GND';
  const rank = p => { const d = devOf(p); return !d ? 9 : d.def.mcu ? 0 : d.def.wiring ? 6 : d.kitOf ? 5 : d.def.kit ? 4 : BASIC.has(d.type) ? 2 : 1; };
  const best = pins.reduce((a, p) => (rank(p) < rank(a) ? p : a));
  return pinName(best.dev, best.pin);
}

export function buildReport(sim) {
  const g = sim.graph, project = sim.project || {};
  // a pin named the way the rest of the lab names it (shared/names.js): "Arduino Uno R3 · D9", "Resistor · pin 1"
  const pinName = (devId, pin) => {
    const d = sim.devices.get(devId);
    return d ? pinRef(d.label, d.def.pinMap[pin]?.label || pin) : pinRef(devId, pin);
  };

  // BOM
  const rows = new Map();
  for (const d of sim.top) {
    const { key, part, notes } = partNotes(d);
    const r = rows.get(key) || { qty: 0, part, type: d.type, notes, alternatives: ALTERNATIVES[d.type] || '' };
    r.qty++;
    rows.set(key, r);
  }
  const bom = [...rows.values()];
  const wires = project.wires || [];
  if (wires.length) bom.push({ qty: wires.length, part: 'Jumper wires', type: 'wire', notes: wireColorCount(wires), alternatives: 'Dupont male–male / male–female as the pins need' });

  // wiring table
  const pa = analyzePower(sim);
  const wiring = wires.map(w => ({
    id: w.id, from: pinName(w.a.dev, w.a.pin), to: pinName(w.b.dev, w.b.pin), color: w.color || 'grey',
    net: netName(sim, pa, w.a.dev, w.a.pin, pinName),
  }));
  for (const d of sim.top) {
    if (!d.mount?.dev) continue;
    const bb = sim.devices.get(d.mount.dev);
    wiring.push({ id: `mount:${d.id}`, from: d.label, to: `${bb?.label || d.mount.dev} (plugged in)`, color: '', net: Object.entries(d.mount.pins || {}).map(([p, h]) => `${p}→${h}`).join(' ') });
  }

  // power budget
  const power = pa.outs.filter(o => o.loads.length || o.fixed).map(o => {
    const ok = o.worst <= o.imaxEff * 1.001, okTyp = o.typ <= o.imaxEff * 1.001;
    return {
      source: o.label, type: o.dev.type, kind: o.kind || 'regulator', v: +o.v.toFixed(2), typA: +o.typ.toFixed(3), worstA: +o.worst.toFixed(3),
      ratingA: +o.imaxEff.toFixed(3), ok: ok && okTyp, status: !okTyp ? 'overloaded' : !ok ? 'peaks too high' : 'ok',
      peakA: Number.isFinite(o.peak) ? +o.peak.toFixed(3) : null, bulkF: o.bulkF || 0, dev: o.dev.id,
      batteryLife: o.lifeH != null ? fmtTime(o.lifeH * 3600) : null, batteryLifeH: o.lifeH,
      loads: o.loads.map(l => ({ dev: l.dev.id, label: l.label, typA: +(l.live ?? l.typ).toFixed(3), worstA: +l.worst.toFixed(3) })),
      note: [o.note, o.parallel.length ? `in parallel with ${o.parallel.map(x => x.label).join(', ')}` : ''].filter(Boolean).join('; '),
      text: `${o.label}: ${fmtV(o.v)}, ${fmtA(o.typ)} typical / ${fmtA(o.worst)} worst of ${fmtA(o.imaxEff)}`,
    };
  });

  // pin map per board: what each pin reaches (a kit's own pin, not also the servo inside the kit joined to it); header
  // pins that are one piece of copper with the same connections (GND, GND, GND) are one row with a count
  const reach = (dev, id) => {
    const peers = g.peers(dev.id, id).filter(p => p.dev !== dev.id && !sim.devices.get(p.dev)?.def.wiring);
    const kits = new Set(peers.map(p => p.dev).filter(x => sim.devices.get(x)?.def.kit));
    return [...new Set(peers.filter(p => !kits.has(sim.devices.get(p.dev)?.kitOf)).map(p => pinName(p.dev, p.pin)))].join(', ');
  };
  const PIN_KIND = { gnd: 'ground', pwr: 'power', i2c: 'I2C', an: 'analog reference' };
  const pins = sim.mcus.map(dev => {
    const b = BOARDS[dev.type];
    const rowsP = [];
    for (const [n, id] of Object.entries(b.pins)) {
      const to = reach(dev, id);
      if (!to) continue;
      const caps = [b.pwm.includes(+n) ? 'PWM' : '', n in b.analog ? 'analog' : '', b.inputOnly.includes(+n) ? 'input only' : '', b.strapping.includes(+n) ? 'boot pin' : '',
        n in b.interrupts && b.core === 'avr' ? `interrupt ${b.interrupts[n]}` : ''].filter(Boolean).join(', ');
      rowsP.push({ pin: pinLabel(b, +n), number: +n, id, to, caps, count: 1 });
    }
    for (const id of Object.keys(dev.def.pinMap)) {
      if (Object.values(b.pins).includes(id)) continue;
      const to = reach(dev, id);
      if (!to) continue;
      const pm = dev.def.pinMap[id], twin = rowsP.find(r => r.number == null && r.pin === pm.label && r.to === to);
      if (twin) { twin.count++; continue; }
      rowsP.push({ pin: pm.label, number: null, id, to, caps: PIN_KIND[pm.kind] || pm.kind || '', count: 1 });
    }
    return { board: dev.id, label: dev.label, type: dev.type, rows: rowsP };
  });

  // torque table
  let torque = [];
  try {
    const rep = sim.phys?.report?.();
    torque = (rep?.joints || []).map(j => ({
      ...j, label: sim.devices.get(j.dev)?.label || j.dev,
      needNm: +kgcmToNm(j.needKgCm || 0).toFixed(3), haveNm: +kgcmToNm(j.haveKgCm || 0).toFixed(3),
      margin: j.haveKgCm > 0 ? +(j.haveKgCm / Math.max(j.needKgCm, 1e-6)).toFixed(2) : 0,
    }));
  } catch { torque = []; }

  // warnings: design checks plus what happened while running
  const warnings = sim.checks().map(c => ({ ...c, source: 'check' }));
  const seen = new Set(warnings.map(w => w.msg));
  for (const e of sim.events) {
    if (e.level === 'info' || seen.has(e.msg)) continue;
    seen.add(e.msg);
    warnings.push({ level: e.level, dev: e.dev, pin: e.pin, msg: e.msg, fix: e.fix || '', source: 'run' });
  }
  return { bom, wiring, power, pins, torque, warnings };
}
