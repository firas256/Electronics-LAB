// Robotics Lab — the HAL (CONTRACTS.md §3): what an Arduino sketch's core calls and libraries talk to.
// Pins are Arduino pin numbers. Every call is checked against the real board (input-only pins, PWM pins, timer
// clashes, Serial pins, interrupt pins…) and misuse becomes a friendly runtime warning. Pin writes reach the logic
// layer at once (devices hear the edge with its exact time) and the analog circuit lazily.
//
// Extras beyond §3 (optional for callers): hal.radio(on) Wi-Fi/BT current, hal.touchRead(pin), hal.dacWrite(pin, v8),
// hal.analogReadResolution(bits), hal.analogReference('DEFAULT' | 'INTERNAL' | 'EXTERNAL'), hal.phone (the sim's phone
// hub), hal.net (this board's radios in the simulated radio world: sim/net RadioPort, used by the wireless libraries),
// hal.pins (pin states), and for the sim: hal.tick(tUs), hal.reset(), hal.receive(port, bytes, baud?), hal.portsOnRx(pinId).
// On-board pins that are not on a header (LED_BUILTIN 25 on the Pico, 64 on the Pico W where the LED hangs off the
// Wi‑Fi chip) keep their state for the board's LED but reach no circuit.
//
// Time costs (virtual µs, added with rt.advance): digital pin calls ~4 µs on AVR (the real digitalWrite), analogRead
// 112 µs on AVR / ~10 µs on ESP32, I2C (bytes + 1) × 9 / clock, protocol transfers as on the wire.

import { BOARDS, pinLabel } from './boards.js';

export const INPUT = 0, OUTPUT = 1, INPUT_PULLUP = 2, INPUT_PULLDOWN = 3;
const GenFn = Object.getPrototypeOf(function* gen() {}).constructor;
export const LOW_INT = 0, CHANGE = 1, FALLING = 2, RISING = 3;
export const LSBFIRST = 0, MSBFIRST = 1;

// device-side pin names for each protocol role (§5 table)
const PROTO_PINS = {
  ws2812: { din: 'DIN' }, dht: { data: 'DATA' }, hx711: { dout: 'DT', sck: 'SCK' }, tm1637: { clk: 'CLK', dio: 'DIO' },
  max7219: { din: 'DIN', clk: 'CLK', cs: 'CS' }, onewire: { dq: 'DQ' }, ir: { pin: 'S' },
};
// result when nobody answers
const NO_ANSWER = { ws2812: false, dht: null, hx711: null, tm1637: false, max7219: true, ir: null };
// wire time of one protocol transfer in µs
function protoCost(kind, payload, board) {
  const n = Array.isArray(payload) ? payload.length : payload?.length ?? 0;
  switch (kind) {
    case 'ws2812': return n * 1.25 * 8 + 50;                       // 800 kHz, 24 bits per LED + latch
    case 'dht': return 23000;                                       // 18 ms start pulse + 40 bits
    case 'hx711': return board.core === 'avr' ? 110 : 30;           // 25–27 clock pulses
    case 'tm1637': return n * 9 * 2 * 50 + 300;                     // library bit delay ≈ 50 µs per half clock
    case 'max7219': return n * 16 * 3 * board.ioUs + 10;
    case 'onewire': return payload?.op === 'reset' ? 960 : (payload?.op === 'write' ? (payload.bytes?.length || 0) : payload?.n || 0) * 8 * 70;
    default: return 10;
  }
}

export function createHal(host, dev) {
  const board = BOARDS[dev.type];
  const avr = board.core === 'avr';
  const pins = {};
  const warned = new Set();
  let adcBits = board.adcBits, adcRef = 'DEFAULT';
  const buses = [];
  const ports = new Map();
  const ints = {};
  const servos = new Set(), pwmPins = new Set();
  let tonePin = null;
  const floatState = {};
  // Pin-change interrupts are replayed edge by edge: several edges can arrive within one 1 ms substep (an encoder at
  // speed), after the sketch already ran to the end of it. Each edge is queued with its own time and runs the
  // interrupt function once, in order, as its own interrupt; during that run digitalRead gives every pin's level at the
  // edge's time (logic.levelAt), so a quadrature decoder sees the real A/B sequence. More than EDGE_CAP edges waiting
  // (interrupts kept off for a long time) collapse into one pending interrupt, as the chip's interrupt flag would.
  const EDGE_CAP = 256;
  const eqN = new Int32Array(EDGE_CAP), eqT = new Float64Array(EDGE_CAP), eqFn = new Array(EDGE_CAP).fill(null);
  let eqHead = 0, eqLen = 0, replayT = null;

  const lbl = n => pinLabel(board, n);
  const warn = (key, msg, fix, pin) => {
    if (warned.has(key)) return;
    warned.add(key);
    host.event('warn', dev, msg, { fix, pin, line: hal.rt?.line });
  };
  const ps = n => pins[n] || (pins[n] = { mode: 'input', pull: null, level: 0, duty: 0, frac: 0, dead: false, kind: 'digital', desc: null });
  const tNow = () => host.globalUs(dev);
  const cost = us => { if (us > 0 && hal.rt) hal.rt.advance(us); };
  const id = (pin, what) => {
    const n = Math.trunc(+pin);
    const pid = board.pins[n];
    if (pid !== undefined) return pid;
    if (n === board.ledBuiltin || n === board.bootPin || (board.type === 'pico' && n === 29)) return null;   // on the board, not on a header
    warn('nopin' + n, `${what}(${pin}): the ${board.name} has no pin ${pin}.`, avr ? `Use 0–${Math.max(...Object.keys(board.pins).map(Number))} (A0 = ${board.constants.A0}).` : 'Check the pinout: use the GPIO number printed next to the pin.');
    return null;
  };
  // push a pin's state to the circuit (its GPIO element) and the logic layer (digital driver)
  const apply = n => {
    const p = ps(n), pid = board.pins[n];
    if (!pid) return;
    const h = dev.mcu.hs?.gpio?.[n];
    if (h) host.circuit.set(h, { mode: p.dead ? 'input' : p.mode, duty: p.duty, pull: p.dead ? null : p.pull, frac: p.frac });
    host.logic.setDriver(dev, pid, !p.dead && p.mode === 'output' ? p.desc : null, { analog: !!h, t: tNow() });
  };
  // a pin that exists only on the board (the Pico's LED): remember its state for the LED, nothing else
  const onBoard = n => !board.pins[n] && n === board.ledBuiltin;
  const deadPin = (n, what) => { if (!ps(n).dead) return false; warn('dead' + n, `${what}: ${lbl(n)} is burnt out and no longer works.`, 'Use another pin (and fix what destroyed this one).'); return true; };
  const serialPinCheck = n => {
    for (const [k, prt] of ports) {
      if (!prt.begun || !prt.def.usb || typeof k !== 'number') continue;
      if (n === prt.rx || n === prt.tx) warn('serpin' + n, `${lbl(n)} is also the USB serial line (${prt.def.name}). Using it while Serial is running garbles the Serial Monitor and can block uploads.`, 'Move this wire to another pin, or don\'t use Serial.');
    }
  };
  const pwmFreq = n => board.pwmFreq?.[n] || board.pwmHz;
  const timerClash = (n, by) => {
    if (!avr) return false;
    if (by !== 'servo' && servos.size && board.timers.servo.includes(n)) {
      warn('timer-servo' + n, `analogWrite on ${lbl(n)} doesn't work while the Servo library is running: it uses the same timer as pins ${board.timers.servo.join(' and ')}.`, `Use another PWM pin (${board.pwm.filter(p => !board.timers.servo.includes(p) && !board.timers.tone.includes(p)).join(', ')}).`, board.pins[n]);
      return true;
    }
    if (by !== 'tone' && tonePin != null && board.timers.tone.includes(n)) {
      warn('timer-tone' + n, `analogWrite on ${lbl(n)} stops working while tone() is playing: they share a timer (pins ${board.timers.tone.join(' and ')}).`, 'Use another PWM pin for the LED/motor.', board.pins[n]);
      return true;
    }
    return false;
  };
  const channelCheck = n => {
    if (pwmPins.has(n) || servos.has(n) || pwmPins.size + servos.size < board.pwmChannels) return true;
    warn('chan', `The ${board.name} has ${board.pwmChannels} PWM channels and they are all in use: ${lbl(n)} gets no PWM.`, 'Use fewer PWM/servo pins or a PCA9685 servo driver.', board.pins[n]);
    return false;
  };
  const setOutput = (n, desc, kind, duty) => {
    const p = ps(n);
    p.mode = 'output'; p.pull = null; p.kind = kind; p.duty = duty; p.desc = desc; p.frac = 0;
    apply(n);
  };
  // pin reads: make sure the analog circuit is current when the net depends on it
  const fresh = pid => {
    if (!host.circuit.dirty) return;
    const k = host.graph.keyOf(dev.id, pid);
    if (k == null) return;
    const e = host.logic.byKey.get(k);
    if (!e || !host.logic.active(e)) host.solveNow(tNow());
  };
  const randomBit = n => {
    const t = tNow(), f = floatState[n] || (floatState[n] = { v: 0, t: -1e9 });
    if (t - f.t > 400) { f.v = host.rand() < 0.5 ? 0 : 1; f.t = t; }          // picks up mains hum and crosstalk
    return f.v;
  };
  const why = (n, pid, what) => {
    const reason = host.logic.nullReason(dev, pid);
    if (reason?.why === 'ground') warn('gnd' + n, `${what}(${n}): ${lbl(n)} gets its signal from ${reason.from || 'a module'} whose GND is not connected to the ${board.name}'s GND, so it reads garbage.`, `Connect a GND pin of the ${board.name} to the module's GND (or its supply's −).`, pid);
    else warn('float' + n, `${what}(${n}): nothing drives ${lbl(n)} (it is floating), so it reads random values.`, `Use pinMode(${n}, INPUT_PULLUP) and wire the button to GND, or add a 10 kΩ pull-up/pull-down resistor.`, pid);
  };

  const hal = {
    board, rt: null, pins,
    get adcBits() { return adcBits; },

    pinMode(pin, mode) {
      const n = Math.trunc(+pin);
      if (onBoard(n)) { const p = ps(n); p.mode = mode === OUTPUT ? 'output' : 'input'; p.duty = p.mode === 'output' ? p.level : 0; p.pull = null; return; }
      const pid = id(n, 'pinMode');
      if (!pid || deadPin(n, 'pinMode')) return;
      cost(board.ioUs);
      serialPinCheck(n);
      const p = ps(n);
      if (mode === OUTPUT && board.inputOnly.includes(n)) {
        warn('inonly' + n, board.analogOnly?.includes(n) ? `${lbl(n)} is an analog input only: it can't be an OUTPUT.` : `GPIO ${n} is input only on the ${board.name} (GPIO 34–39 have no output driver).`, 'Use an output-capable pin, e.g. GPIO 13, 14, 25, 26, 27, 32 or 33.', pid);
        mode = INPUT;
      }
      if (mode === INPUT_PULLUP && board.noPullup?.includes(n)) {
        warn('nopull' + n, `GPIO ${n} has no internal pull-up resistor on the ESP32: INPUT_PULLUP does nothing there.`, 'Add an external 10 kΩ pull-up to 3.3 V, or use another pin.', pid);
        mode = INPUT;
      }
      if (mode === INPUT_PULLDOWN && avr) {
        warn('pulldown', `AVR boards like the ${board.name} have no internal pull-down resistors: INPUT_PULLDOWN acts like INPUT.`, 'Use INPUT_PULLUP with the button to GND, or an external 10 kΩ pull-down.', pid);
        mode = INPUT;
      }
      if (mode === OUTPUT) {
        p.mode = 'output'; p.pull = null; p.kind = 'digital'; p.duty = p.level; p.desc = { level: p.level }; p.frac = 0;
      } else {
        p.mode = 'input'; p.kind = 'digital'; p.desc = null; p.duty = 0; p.frac = 0;
        p.pull = mode === INPUT_PULLUP ? 'up' : mode === INPUT_PULLDOWN ? 'down' : null;
        p.level = mode === INPUT_PULLUP ? 1 : 0;                  // the AVR output latch doubles as the pull-up bit
        servos.delete(n); pwmPins.delete(n);
      }
      apply(n);
    },

    digitalWrite(pin, v) {
      const n = Math.trunc(+pin);
      if (onBoard(n)) {
        const p = ps(n);
        p.level = v ? 1 : 0;
        if (p.mode === 'output') p.duty = p.level;
        else warn('wrin' + n, `digitalWrite(LED_BUILTIN) has no effect: the on-board LED pin is not an OUTPUT.`, 'Add pinMode(LED_BUILTIN, OUTPUT) in setup().');
        return;
      }
      const pid = id(n, 'digitalWrite');
      if (!pid || deadPin(n, 'digitalWrite')) return;
      cost(board.ioUs);
      serialPinCheck(n);
      const p = ps(n), lv = v ? 1 : 0;
      p.level = lv;
      if (p.mode === 'output') {
        servos.delete(n); pwmPins.delete(n);
        p.kind = 'digital'; p.duty = lv; p.desc = { level: lv };
        return apply(n);
      }
      if (avr) {                                                  // legacy AVR: writing an input sets its pull-up
        if (lv) warn('wrin' + n, `digitalWrite(${n}, HIGH) on a pin that is still an INPUT only turns on its weak pull-up (an LED glows dimly).`, `Add pinMode(${n}, OUTPUT) in setup().`, pid);
        p.pull = lv ? 'up' : null;
        return apply(n);
      }
      warn('wrin' + n, `digitalWrite(${n}) has no effect: ${lbl(n)} is not an OUTPUT.`, `Add pinMode(${n}, OUTPUT) in setup().`, pid);
    },

    digitalRead(pin) {
      const n = Math.trunc(+pin);
      if (n === board.bootPin && !board.pins[n]) return dev.env.boot ? 0 : 1;   // ESP32 BOOT button (GPIO0)
      if (onBoard(n)) return ps(n).mode === 'output' ? ps(n).level : 0;
      const pid = id(n, 'digitalRead');
      if (!pid || deadPin(n, 'digitalRead')) return 0;
      cost(board.ioUs);
      if (board.analogOnly?.includes(n)) {
        warn('aonly' + n, `${lbl(n)} is analog-only on the ${board.name}: digitalRead always returns 0.`, `Use analogRead(${lbl(n)}) and compare with a threshold.`, pid);
        return 0;
      }
      fresh(pid);
      if (!host.graph.wired(dev.id, pid)) {             // nothing attached: only the pin's own driver or pull resistor counts
        const p = ps(n);
        if (p.mode === 'output') return p.level;
        if (p.pull) return p.pull === 'up' ? 1 : 0;
      }
      const lv = replayT != null ? host.logic.levelAt(dev, pid, replayT) : host.logic.level(dev, pid, tNow(), true);
      if (lv == null) { why(n, pid, 'digitalRead'); return randomBit(n); }
      return lv;
    },

    analogRead(pin) {
      let n = Math.trunc(+pin);
      if (avr) { const first = Math.min(...board.analogPins); if (n < first) n += first; }   // analogRead(0) = A0
      if (!(n in board.analog)) {
        warn('noadc' + n, `analogRead(${pin}): ${lbl(n)} has no analog input on the ${board.name}.`, `Analog pins: ${board.analogPins.map(lbl).join(', ')}.`, board.pins[n]);
        return 0;
      }
      const pid = board.pins[n];
      cost(board.adcUs);
      const max = (1 << adcBits) - 1;
      if (board.adc2?.includes(n) && dev.mcu.radio) {
        warn('adc2' + n, `${lbl(n)} is on ADC2, which can't be read while Wi-Fi is on: analogRead returns 0.`, 'Move the sensor to an ADC1 pin (GPIO 32–39).', pid);
        return 0;
      }
      if (!pid || ps(n).dead) return Math.round(host.rand() * max);
      fresh(pid);
      const k = host.graph.keyOf(dev.id, pid);
      const vg = host.logic.groundV(dev) ?? 0;
      if (host.logic.nullReason(dev, pid)) {
        why(n, pid, 'analogRead');
        const f = floatState['a' + n] || (floatState['a' + n] = { v: 0.4 + 0.2 * host.rand() });
        f.v = Math.min(1, Math.max(0, f.v + (host.rand() - 0.5) * 0.05));
        return Math.round(f.v * max);
      }
      const v = host.circuit.vKey(k) - vg;
      return adcConvert(v, max);
    },
    analogReadMilliVolts(pin) {
      if (avr) { warn('mv', 'analogReadMilliVolts() only exists on ESP32 boards.', 'Use analogRead() and scale: volts = value * 5.0 / 1023.'); return 0; }
      const raw = hal.analogRead(pin), max = (1 << adcBits) - 1;
      if (board.core !== 'esp32' && board.core !== 'esp32c3') return Math.round(raw / max * 3300);
      // calibrated reading (eFuse two-point calibration): good to ~±30 mV between 0.15 V and 3.1 V
      return Math.round(Math.min(3100, Math.max(0, lastV * 1000 + (host.rand() - 0.5) * 20)));
    },
    analogReadResolution(bits) { adcBits = Math.min(16, Math.max(1, Math.trunc(bits))); },
    analogReference(mode) { adcRef = String(mode || 'DEFAULT').toUpperCase(); },

    analogWrite(pin, value, bits = 8) {
      const n0 = Math.trunc(+pin);
      if (onBoard(n0)) {
        const p = ps(n0), d = Math.min(1, Math.max(0, +value / (2 ** bits - 1) || 0));
        if (board.pwm.includes(n0)) { p.mode = 'output'; p.duty = d; p.level = d >= 0.5 ? 1 : 0; }
        else { p.mode = 'output'; p.level = d >= 0.5 ? 1 : 0; p.duty = p.level; warn('nopwm' + n0, `The ${board.name}'s on-board LED sits on the Wi‑Fi chip, which has no PWM: analogWrite(LED_BUILTIN, ${value}) just switches it ${p.level ? 'on' : 'off'}.`, 'Wire an LED (with a 220 Ω resistor) to a GP pin to dim it.'); }
        return;
      }
      const n = n0, pid = id(n, 'analogWrite');
      if (!pid || deadPin(n, 'analogWrite')) return;
      const max = 2 ** bits - 1, duty = Math.min(1, Math.max(0, +value / max || 0));
      if (board.inputOnly.includes(n)) { warn('inonly' + n, `GPIO ${n} is input only: analogWrite can't drive it.`, 'Use an output-capable pin.', pid); return; }
      serialPinCheck(n);
      const isPwm = board.pwm.includes(n);
      if (!isPwm || timerClash(n, 'pwm') || !channelCheck(n)) {
        if (!isPwm) warn('nopwm' + n, `${lbl(n)} can't do PWM on the ${board.name}: analogWrite(${n}, ${value}) just switches it ${duty >= 0.5 ? 'fully on' : 'off'}.`, `PWM pins: ${board.pwm.map(lbl).join(', ')}.`, pid);
        ps(n).level = duty >= 0.5 ? 1 : 0;
        return setOutput(n, { level: duty >= 0.5 ? 1 : 0 }, 'digital', duty >= 0.5 ? 1 : 0);
      }
      cost(board.ioUs);
      if (duty <= 0 || duty >= 1) { pwmPins.delete(n); ps(n).level = duty >= 1 ? 1 : 0; return setOutput(n, { level: ps(n).level }, 'digital', ps(n).level); }
      pwmPins.add(n);
      setOutput(n, { duty, freq: pwmFreq(n) }, 'pwm', duty);
    },
    pwm(pin, freqHz, duty01) {
      const n = Math.trunc(+pin), pid = id(n, 'ledcWrite');
      if (!pid || deadPin(n, 'PWM')) return;
      if (board.inputOnly.includes(n)) { warn('inonly' + n, `GPIO ${n} is input only: it can't output PWM.`, 'Use an output-capable pin.', pid); return; }
      const duty = Math.min(1, Math.max(0, +duty01 || 0));
      if (!channelCheck(n)) return;
      if (duty <= 0 || duty >= 1 || !(freqHz > 0)) { pwmPins.delete(n); return setOutput(n, { level: duty >= 1 ? 1 : 0 }, 'digital', duty >= 1 ? 1 : 0); }
      pwmPins.add(n);
      setOutput(n, { duty, freq: +freqHz }, 'pwm', duty);
    },
    servo(pin, pulseUs, periodUs = 20000) {
      const n = Math.trunc(+pin), pid = id(n, 'servo.attach');
      if (!pid || deadPin(n, 'Servo')) return;
      if (pulseUs == null) {
        servos.delete(n);
        return setOutput(n, { level: 0 }, 'digital', 0);
      }
      if (board.inputOnly.includes(n)) { warn('inonly' + n, `GPIO ${n} is input only: a servo signal needs an output pin.`, 'Use an output-capable pin such as GPIO 13, 14, 25, 26, 27, 32 or 33.', pid); return; }
      if (!servos.has(n) && !channelCheck(n)) return;
      if (avr && !servos.size) for (const q of board.timers.servo) if (pins[q]?.kind === 'pwm') timerClash(q, 'pwm');
      servos.add(n);
      const pw = Math.max(0, +pulseUs), per = Math.max(pw + 1, +periodUs || 20000);
      setOutput(n, { pulseUs: pw, periodUs: per, duty: pw / per, freq: 1e6 / per }, 'servo', pw / per);
    },
    tone(pin, freqHz, durationMs = 0) {
      const n = Math.trunc(+pin), pid = id(n, 'tone');
      if (!pid || deadPin(n, 'tone')) return;
      if (avr && tonePin != null && tonePin !== n) {
        warn('tone2', `tone() can play on only one pin at a time on the ${board.name}: call noTone(${tonePin}) first.`, null, pid);
        return;
      }
      if (avr && tonePin == null) for (const q of board.timers.tone) if (pins[q]?.kind === 'pwm') timerClash(q, 'pwm');
      const f = Math.max(0, +freqHz || 0);
      if (!f) return hal.noTone(n);
      tonePin = n;
      ps(n).toneEnd = durationMs > 0 ? tNow() + durationMs * 1000 : null;
      setOutput(n, { freq: f, duty: 0.5 }, 'tone', 0.5);
    },
    noTone(pin) {
      const n = Math.trunc(+pin);
      if (!board.pins[n]) return;
      if (tonePin === n) tonePin = null;
      if (ps(n).kind === 'tone') { ps(n).level = 0; setOutput(n, { level: 0 }, 'digital', 0); }
    },

    pulseIn(pin, level, timeoutUs = 1e6) {
      const n = Math.trunc(+pin), pid = id(n, 'pulseIn');
      const tmo = Math.max(1, +timeoutUs || 1e6);
      if (!pid || ps(n).dead) { cost(tmo); return 0; }
      fresh(pid);
      const want = level ? 1 : 0;
      for (const peer of host.seriesPeers ? host.seriesPeers(dev.id, pid) : host.graph.peers(dev.id, pid)) {
        const d = host.devices.get(peer.dev), m = d && host.modelOf(d);
        if (!m?.pulse || !host.graph.commonGround(d, dev)) continue;
        const r = m.pulse(d, peer.pin, want, tmo, host.ctx(tNow()));
        const us = typeof r === 'object' && r ? +r.us || 0 : +r || 0;
        const wait = typeof r === 'object' && r ? +r.waitUs || 0 : 0;
        if (us > 0 && us + wait <= tmo) { cost(wait + us); return Math.round(us); }
        cost(tmo); return 0;
      }
      const s = host.logic.sig(dev, pid, tNow());
      if (s && s.freq > 0) {
        const width = want ? s.pulseUs : s.periodUs - s.pulseUs;
        if (s.periodUs <= tmo) { cost(s.periodUs * (0.5 + host.rand() * 0.5) + width); return Math.round(width); }
      }
      cost(tmo);
      return 0;
    },
    shiftOut(dataPin, clockPin, bitOrder, val) {
      for (let i = 0; i < 8; i++) {
        const bit = bitOrder === LSBFIRST ? (val >> i) & 1 : (val >> (7 - i)) & 1;
        hal.digitalWrite(dataPin, bit); hal.digitalWrite(clockPin, 1); hal.digitalWrite(clockPin, 0);
      }
    },
    shiftIn(dataPin, clockPin, bitOrder) {
      let v = 0;
      for (let i = 0; i < 8; i++) {
        hal.digitalWrite(clockPin, 1);
        const bit = hal.digitalRead(dataPin);
        if (bitOrder === LSBFIRST) v |= bit << i; else v |= bit << (7 - i);
        hal.digitalWrite(clockPin, 0);
      }
      return v;
    },

    attachInterrupt(pin, fn, mode) {
      const n = Math.trunc(+pin);
      if (n < 0 || !(n in board.interrupts)) {
        const list = Object.keys(board.interrupts).map(Number);
        warn('noint' + n, n < 0 ? 'attachInterrupt got pin -1 (NOT_AN_INTERRUPT): that pin has no external interrupt.' : `${lbl(n)} can't trigger interrupts on the ${board.name}.`,
          avr ? `Interrupt pins: ${list.map(lbl).join(', ')}. Use attachInterrupt(digitalPinToInterrupt(2), …).` : 'Use another GPIO.', board.pins[n]);
        return;
      }
      const pid = board.pins[n];
      if (!pid) return;
      ints[n] = { fn, mode };
      host.logic.watch(dev, pid, (lv, old, t) => {
        const it = ints[n];
        if (!it || lv == null || old == null || !hal.rt) return;
        const m = it.mode;
        if (m === LOW_INT) { if (lv === 0) hal.rt.interrupt(it.fn); return; }
        if ((m === CHANGE && lv !== old) || (m === RISING && lv === 1) || (m === FALLING && lv === 0)) queueEdge(n, it.fn, t);
      });
    },
    detachInterrupt(pin) {
      const n = Math.trunc(+pin);
      if (!ints[n]) return;
      delete ints[n];
      host.logic.unwatch(dev, board.pins[n]);
    },

    i2c: {
      begin(sda, scl, bus = 0) {
        const def = board.i2c[bus];
        if (!def) { warn('i2cbus' + bus, `The ${board.name} has no I2C bus ${bus}.`); return; }
        let s = def.sda, c = def.scl;
        if (!avr && sda != null && scl != null && sda >= 0 && scl >= 0) { s = Math.trunc(sda); c = Math.trunc(scl); }
        if (s == null || c == null) { warn('i2cpins' + bus, `Wire${bus || ''} needs its pins: call Wire${bus || ''}.begin(SDA_PIN, SCL_PIN).`, 'For example Wire1.begin(25, 26).'); return; }
        if (!board.pins[s] || !board.pins[c]) { id(board.pins[s] ? c : s, 'Wire.begin'); return; }
        buses[bus] = { sda: s, scl: c, clock: 100000, begun: true };
        // the I2C peripheral takes both pins: open-drain with the internal pull-ups on
        for (const n of [s, c]) { const p = ps(n); p.mode = 'input'; p.pull = 'up'; p.kind = 'i2c'; p.desc = null; p.duty = 0; apply(n); }
      },
      setClock(hz, bus = 0) { if (buses[bus]) buses[bus].clock = Math.min(1e6, Math.max(10000, +hz || 100000)); },
      write(addr, bytes, bus = 0) {
        const B = buses[bus];
        if (!B?.begun) { warn('i2cnb' + bus, `I2C is used before Wire${bus || ''}.begin(): nothing is sent.`, `Call Wire${bus || ''}.begin() in setup().`); return 4; }
        const data = Array.from(bytes || [], b => b & 0xff);
        cost((data.length + 1) * 9 / B.clock * 1e6);
        const ts = targets(B, addr);
        if (!ts.length) return 2;
        let ok = true;
        const ctx = host.ctx(tNow());
        for (const d of ts) if (host.modelOf(d).i2c.write(d, data, ctx) === false) ok = false;
        return ok ? 0 : 3;
      },
      read(addr, n, bus = 0) {
        const B = buses[bus];
        if (!B?.begun) { warn('i2cnb' + bus, `I2C is used before Wire${bus || ''}.begin(): nothing is read.`, `Call Wire${bus || ''}.begin() in setup().`); return []; }
        const cnt = Math.max(0, Math.trunc(n));
        cost((cnt + 1) * 9 / B.clock * 1e6);
        const ts = targets(B, addr);
        if (!ts.length) return [];
        const ctx = host.ctx(tNow());
        let out = null;
        for (const d of ts) {                                         // several answering at once: open-drain AND
          const r = Array.from(host.modelOf(d).i2c.read(d, cnt, ctx) || []);
          const row = Array.from({ length: cnt }, (_, i) => (r[i] ?? 0xff) & 0xff);
          out = out ? out.map((b, i) => b & row[i]) : row;
        }
        return out;
      },
    },

    uart(port) {
      let key = port, def;
      if (port && typeof port === 'object') { key = `soft:${port.rx}:${port.tx}`; def = { name: 'SoftwareSerial', rx: port.rx, tx: port.tx, soft: true, buf: 64 }; }
      else {
        def = board.serial[port];
        if (!def) { warn('noser' + port, `The ${board.name} has no Serial${port}.`, `It has ${board.serial.map(s => s.name).join(', ')}.`); return makePort({ name: 'none', rx: null, tx: null, none: true, buf: 0 }); }
      }
      let prt = ports.get(key);
      if (!prt) { prt = makePort(def); ports.set(key, prt); }
      return prt;
    },

    protocol(kind, pinsArg = {}, payload) {
      const roles = PROTO_PINS[kind];
      if (!roles) { warn('proto' + kind, `Unknown protocol "${kind}".`); return null; }
      cost(protoCost(kind, payload, board));
      const first = Object.keys(roles)[0], n0 = Math.trunc(+pinsArg[first]);
      const pid0 = id(n0, kind);
      if (!pid0 || ps(n0).dead) return kind === 'onewire' ? oneWireIdle(payload) : NO_ANSWER[kind];
      // the part's pins on the same nets, or behind a series resistor (the 330 Ω in a NeoPixel data line), like logic.sig
      const reach = pid => (host.seriesPeers ? host.seriesPeers(dev.id, pid) : host.graph.peers(dev.id, pid));
      const found = [];
      for (const peer of reach(pid0)) {
        const d = host.devices.get(peer.dev), m = d && host.modelOf(d);
        if (!m?.proto || peer.pin !== roles[first] || found.includes(d)) continue;
        let ok = true;
        for (const [role, devPin] of Object.entries(roles)) {
          if (role === first || pinsArg[role] == null) continue;
          const pr = board.pins[Math.trunc(+pinsArg[role])];
          if (!pr || !reach(pr).some(x => x.dev === d.id && x.pin === devPin)) ok = false;
        }
        if (ok && host.graph.commonGround(d, dev)) found.push(d);
      }
      if (!found.length) return kind === 'onewire' ? oneWireIdle(payload) : NO_ANSWER[kind];
      const ctx = host.ctx(tNow());
      if (kind === 'onewire') {
        const rs = found.map(d => host.modelOf(d).proto(d, kind, payload, ctx));
        if (payload?.op === 'reset') return rs.some(Boolean);
        if (payload?.op === 'read') return Array.from({ length: payload.n || 0 }, (_, i) => rs.reduce((a, r) => a & ((r?.[i] ?? 0xff) & 0xff), 0xff));
        return true;
      }
      return host.modelOf(found[0]).proto(found[0], kind, payload, ctx);
    },

    now() { return hal.rt ? hal.rt.now : 0; },
    advance(us) { cost(us); },
    restart() { host.restartMcu(dev, 'restart() was called by the sketch'); },
    log(level, msg, line) { host.event(level === 'error' || level === 'info' ? level : 'warn', dev, String(msg), { line: line ?? hal.rt?.line }); },

    // ---- extras ----
    get phone() { return host.phone; },
    get net() { return host.net ? host.net.port(dev) : null; },
    radio(on) { dev.mcu.radio = !!on && !!board.wifi; },
    touchRead(pin) {
      const n = Math.trunc(+pin);
      if (!(n in (board.touch || {}))) { warn('touch' + n, `${lbl(n)} is not a touch pin.`, 'Touch pins: T0–T9 (GPIO 4, 0, 2, 15, 13, 12, 14, 27, 33, 32).'); return 0; }
      const t = dev.env.touch?.[n] ?? dev.env.touch;
      return typeof t === 'number' ? Math.round(t) : t ? 12 + Math.round(host.rand() * 4) : 70 + Math.round(host.rand() * 6);
    },
    dacWrite(pin, v) {
      const n = Math.trunc(+pin), pid = id(n, 'dacWrite');
      if (!pid) return;
      if (!board.dac?.includes(n)) { warn('dac' + n, `${lbl(n)} has no DAC: dacWrite only works on GPIO 25 and 26.`, 'Use GPIO 25 or 26, or analogWrite (PWM).', pid); return; }
      const p = ps(n);
      p.mode = 'analog'; p.pull = null; p.kind = 'dac'; p.duty = 0; p.frac = Math.min(255, Math.max(0, Math.trunc(v))) / 255; p.desc = null;
      apply(n);
    },
    // every substep: tone durations, LOW-level interrupts, timed UART bytes
    tick(tUs) {
      if (tonePin != null && pins[tonePin]?.toneEnd != null && tUs >= pins[tonePin].toneEnd) hal.noTone(tonePin);
      for (const [n, it] of Object.entries(ints)) {
        if (it.mode === LOW_INT && hal.rt && host.logic.level(dev, board.pins[n], tUs, true) === 0) hal.rt.interrupt(it.fn);
      }
    },
    // power-on / reset: every pin back to a floating input, peripherals off
    reset() {
      host.net?.ports.get(dev.id)?.down('reset');
      for (const n of Object.keys(ints)) hal.detachInterrupt(+n);
      eqFn.fill(null); eqHead = 0; eqLen = 0; replayT = null;
      buses.length = 0; ports.clear(); servos.clear(); pwmPins.clear(); tonePin = null; adcBits = board.adcBits; adcRef = 'DEFAULT';
      for (const n of Object.keys(pins)) {
        const dead = pins[n].dead;
        pins[n] = { mode: 'input', pull: null, level: 0, duty: 0, frac: 0, dead, kind: 'digital', desc: null };
        if (!onBoard(+n)) apply(+n);
      }
      warned.clear();
    },
    // bytes from the Serial Monitor (typed by the user) or from a module on an RX pin
    receive(portKey, bytes, baud = null) {
      const prt = ports.get(portKey);
      if (!prt || !prt.begun) return false;
      const t = tNow();
      for (const b of bytes) {
        const garbled = baud && Math.abs(baud / prt.baud - 1) > 0.05;
        prt.nextT = Math.max(t, prt.nextT || 0) + 10e6 / prt.baud;
        prt.q.push({ t: prt.nextT, b: garbled ? (host.rand() * 256) | 0 : b & 0xff });
        if (garbled) warn('baud' + portKey, `${prt.def.name} runs at ${prt.baud} baud but the module sends at ${baud}: the bytes arrive as garbage.`, `Use ${prt.def.name}.begin(${baud}).`);
      }
      return true;
    },
    portsOnRx(pid) {
      const out = [];
      for (const [k, prt] of ports) if (prt.begun && prt.rx != null && board.pins[prt.rx] === pid) out.push(k);
      return out;
    },
  };

  // ESP32 ADC is non-linear at the ends (dead below ~0.14 V, saturates near 3.1 V at 11 dB); others are linear
  let lastV = 0;
  function adcConvert(v, max) {
    lastV = Math.max(0, v);
    let x;
    if (board.core === 'esp32' || board.core === 'esp32c3') x = (v - 0.14) / (3.1 - 0.14);
    else if (board.core === 'esp8266') x = v / 3.3;                     // NodeMCU divider: 0–3.3 V on A0
    else if (avr) x = v / (adcRef === 'INTERNAL' || adcRef === 'INTERNAL1V1' ? 1.1 : adcRef === 'EXTERNAL' ? 5 : Math.max(dev.state.vcc || 5, 0.5));
    else x = v / 3.3;
    const noise = avr ? (host.rand() < 0.2 ? Math.sign(host.rand() - 0.5) : 0) : (host.rand() - 0.5) * (board.core === 'rp2040' ? 4 : 12) * (max / 4095);
    return Math.min(max, Math.max(0, Math.round(x * max + noise)));
  }

  // an edge for pin n's interrupt function `fn` at time t (µs): queued, then replayed (see EDGE_CAP above)
  function queueEdge(n, fn, t) {
    if (eqLen >= EDGE_CAP) { hal.rt.interrupt(fn); return; }
    const j = (eqHead + eqLen) % EDGE_CAP;
    eqN[j] = n; eqT[j] = Number.isFinite(t) ? t : tNow(); eqFn[j] = fn;
    if (++eqLen === 1) requeue();
  }
  // the replay for the oldest edge, queued as an interrupt function of the same kind as the sketch's: a generator
  // function for compiled sketch code (the runtime runs it to the end), a plain one for library and test functions
  const isGen = f => f instanceof GenFn;
  const target = fn => fn.$target || fn;
  function requeue() {
    if (eqLen && hal.rt) hal.rt.interrupt(isGen(target(eqFn[eqHead])) ? replayGen : replayPlain);
  }
  // take the oldest edge off the queue: its function (null when detached meanwhile) and time
  function nextEdge() {
    const n = eqN[eqHead], t = eqT[eqHead], fn = eqFn[eqHead];
    eqFn[eqHead] = null; eqHead = (eqHead + 1) % EDGE_CAP; eqLen--;
    replayAt = t;
    return ints[n]?.fn === fn ? target(fn) : null;
  }
  let replayAt = 0;
  // runs as an interrupt function: the oldest queued edge's function, with the pins read as they were at its edge;
  // the next edge then follows as an interrupt of its own (entry cost and all)
  function* replayGen() {
    if (!eqLen) return;
    const f = nextEdge(), was = replayT;
    try {
      replayT = replayAt;
      const r = f ? f() : null;
      if (r && typeof r.next === 'function' && typeof r[Symbol.iterator] === 'function') yield* r;
    } finally { replayT = was; requeue(); }
  }
  function replayPlain() {
    if (!eqLen) return undefined;
    if (isGen(target(eqFn[eqHead]))) { requeue(); return undefined; }   // a sketch function is next: its own kind
    const f = nextEdge(), was = replayT;
    try { replayT = replayAt; return f ? f() : undefined; } finally { replayT = was; requeue(); }
  }

  function targets(B, addr) {
    const ks = host.graph.keyOf(dev.id, board.pins[B.sda]), kc = host.graph.keyOf(dev.id, board.pins[B.scl]);
    const out = [];
    for (const d of host.i2cDevices()) {
      const m = host.modelOf(d), names = m.i2c.pins?.(d) || { sda: 'SDA', scl: 'SCL' };
      if (host.graph.keyOf(d.id, names.sda) !== ks || host.graph.keyOf(d.id, names.scl) !== kc) continue;
      if (!host.powered(d) || !host.graph.commonGround(d, dev)) continue;
      const a = m.i2c.addr(d);
      if (a === addr || (Array.isArray(a) && a.includes(addr))) out.push(d);
    }
    return out;
  }
  function oneWireIdle(payload) {
    if (payload?.op === 'reset') return false;
    if (payload?.op === 'read') return Array(payload.n || 0).fill(0xff);
    return true;
  }

  function makePort(def) {
    const prt = {
      def, baud: 0, begun: false, rx: def.rx, tx: def.tx, q: [], fifo: [], nextT: 0, txEnd: 0,
      begin(baud, rxPin, txPin) {
        if (def.none) return;
        prt.baud = Math.max(50, +baud || 9600);
        if (rxPin != null && rxPin >= 0) prt.rx = Math.trunc(rxPin);
        if (txPin != null && txPin >= 0) prt.tx = Math.trunc(txPin);
        if (def.flashPins && rxPin == null) {
          warn('ser1', `${def.name}'s default pins (GPIO 9 and 10) belong to the flash chip on ESP32 boards, so ${def.name} won't work.`, `Give it pins: ${def.name}.begin(9600, SERIAL_8N1, RX_PIN, TX_PIN), or use Serial2 (GPIO 16/17).`);
          return;
        }
        prt.begun = true;
        if (def.usb) host.serialBaud(dev, prt.baud);
        if (prt.tx != null && board.pins[prt.tx]) { const p = ps(prt.tx); p.level = 1; setOutput(prt.tx, { level: 1 }, 'uart', 1); }    // UART idles HIGH
        if (prt.rx != null && board.pins[prt.rx]) { const p = ps(prt.rx); p.mode = 'input'; p.pull = def.soft || avr ? p.pull : 'up'; p.kind = 'uart'; p.desc = null; apply(prt.rx); }
      },
      end() { prt.begun = false; prt.fifo.length = 0; prt.q.length = 0; },
      write(b) {
        if (def.none) return 0;
        if (!prt.begun) { warn('notbegun' + def.name, `${def.name}.print/write is used before ${def.name}.begin(): nothing is sent.`, `Call ${def.name}.begin(9600) in setup().`); return 0; }
        const byte = b & 0xff;
        // a UART sends one byte per 10 bit times; once its TX buffer is full, write() waits (native USB doesn't)
        if (!(def.usb && def.tx == null)) {
          const bt = 10e6 / prt.baud, now = tNow();
          prt.txEnd = Math.max(prt.txEnd || 0, now) + bt;
          const wait = prt.txEnd - now - def.buf * bt;
          if (wait > 0) cost(wait);
        }
        if (def.usb) host.serialOut(dev, byte);
        if (prt.tx != null && board.pins[prt.tx]) host.uartToModules(dev, board.pins[prt.tx], byte, prt.baud);
        return 1;
      },
      pump() {
        const t = tNow();
        while (prt.q.length && prt.q[0].t <= t) {
          const { b } = prt.q.shift();
          if (prt.fifo.length < def.buf) prt.fifo.push(b);
          else warn('ovf' + def.name, `${def.name}'s receive buffer (${def.buf} bytes) overflowed: bytes were lost.`, 'Read incoming data more often (avoid long delay() calls while data arrives).');
        }
      },
      available() { prt.pump(); return prt.fifo.length; },
      read() { prt.pump(); return prt.fifo.length ? prt.fifo.shift() : -1; },
      peek() { prt.pump(); return prt.fifo.length ? prt.fifo[0] : -1; },
      flush() {},
    };
    return prt;
  }

  return hal;
}
