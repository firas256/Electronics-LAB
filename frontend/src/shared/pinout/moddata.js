// Pinouts of the Robotics Lab modules (src/robotics/manifest.js). Pin ids, order and header sides come from the
// manifest; this file adds what each pin does. Board pin functions follow robotics/CONTRACTS.md §3 and the boards'
// datasheets (ATmega328P/2560, ESP32-WROOM-32, ESP32-C3, ESP8266EX, RP2040).
import { MODULE } from '../../robotics/manifest.js';
import { MANIFEST_KIND } from './kinds.js';

const F = (k, t) => ({ k, t });
const GND = 'Ground: join it to the ground of the board and of every supply (common ground).';

// ---------- microcontroller boards ----------
function avrBoard(c) {
  return id => {
    let m = id.match(/^D(\d+)$/);
    if (m) {
      const n = +m[1], fn = [], bits = [];
      if (c.serial[n]) {
        const [role, port] = c.serial[n];
        fn.push(F('uart', role + (port === 'Serial' ? '' : port.slice(-1))));
        bits.push(`${port} ${role}${port === 'Serial' ? ' — also the USB link: avoid it while you use the serial monitor or upload' : ''}`);
      }
      if (c.pwm.includes(n)) { fn.push(F('pwm', '~PWM')); bits.push(`PWM with analogWrite() at ${c.pwmHz[n] || 490} Hz`); }
      if (n in c.ints) { fn.push(F('int', `INT${c.ints[n]}`)); bits.push(`external interrupt ${c.ints[n]} (attachInterrupt)`); }
      if (c.spi[n]) { fn.push(F('spi', c.spi[n])); bits.push(`SPI ${c.spi[n]}`); }
      if (c.i2c[n]) { fn.push(F('i2c', c.i2c[n])); bits.push(`I2C ${c.i2c[n]} (Wire)`); }
      if (n === 13) { fn.push(F('led', 'LED')); bits.push('the on-board LED (LED_BUILTIN)'); }
      return { fn, desc: `Digital pin ${n}${bits.length ? ': ' + bits.join(', ') : ' — general input/output'}. 20 mA recommended, 40 mA max.` };
    }
    m = id.match(/^A(\d+)$/);
    if (m) {
      const k = +m[1], num = c.a0 + k, fn = [];
      if (c.analogOnly?.includes(k)) return { fn, desc: `Analog input A${k} (${num} in code), 10-bit: 0–1023 for 0–5 V. Analog only: no digitalRead/digitalWrite, no pull-up.` };
      let extra = '';
      if (c.i2c[num]) { fn.push(F('i2c', c.i2c[num])); extra = ` Also I2C ${c.i2c[num]}: the same signal as the ${c.i2c[num]} pin.`; }
      return { fn, desc: `Analog input A${k} (${num} in code), 10-bit: 0–1023 for 0–5 V. Also works as a digital pin.${extra}` };
    }
    for (const [re, d] of c.special) if (re.test(id)) return { fn: [], desc: d };
    return { fn: [], desc: '' };
  };
}
const AVR_COMMON = [
  [/^GND\d*$/, 'Ground. All GND pins are joined on the board.'],
  [/^AREF$/, 'Analog reference input for analogReference(EXTERNAL). Leave it unconnected otherwise.'],
  [/^IOREF$/, 'Tells shields the logic voltage (5 V on this board). Not a power input.'],
  [/^(RESET|RST\d)$/, 'Reset: pulling it LOW restarts the board, like the reset button.'],
  [/^VIN$/, 'Power in, 7–12 V, to the on-board 5 V regulator (the same path as the barrel jack, after its protection diode).'],
];
const UNO_5V = 'Regulated 5 V. An output when powered from USB or VIN (USB: 500 mA fuse for everything). Never feed 5 V here while USB or the jack is also connected.';
const UNO = avrBoard({
  a0: 14, pwm: [3, 5, 6, 9, 10, 11], pwmHz: { 5: 980, 6: 980 }, ints: { 2: 0, 3: 1 },
  serial: { 0: ['RX', 'Serial'], 1: ['TX', 'Serial'] }, spi: { 10: 'SS', 11: 'MOSI', 12: 'MISO', 13: 'SCK' }, i2c: { 18: 'SDA', 19: 'SCL' },
  special: [...AVR_COMMON, [/^5V$/, UNO_5V], [/^3V3$/, '3.3 V output from a small regulator: 50 mA at most. Not for servos or Wi-Fi modules.'],
    [/^SDA$/, 'I2C data (Wire): the same signal as A4 — use one or the other.'], [/^SCL$/, 'I2C clock (Wire): the same signal as A5 — use one or the other.']],
});
const NANO = avrBoard({
  a0: 14, analogOnly: [6, 7], pwm: [3, 5, 6, 9, 10, 11], pwmHz: { 5: 980, 6: 980 }, ints: { 2: 0, 3: 1 },
  serial: { 0: ['RX', 'Serial'], 1: ['TX', 'Serial'] }, spi: { 10: 'SS', 11: 'MOSI', 12: 'MISO', 13: 'SCK' }, i2c: { 18: 'SDA', 19: 'SCL' },
  special: [...AVR_COMMON, [/^5V$/, 'Regulated 5 V: an output when powered from USB (about 500 mA budget) or VIN. Feeding 5 V in here bypasses the regulator.'],
    [/^3V3$/, '3.3 V output from the USB-serial chip: only a few tens of mA. Not for servos or Wi-Fi modules.']],
});
const MEGA = avrBoard({
  a0: 54, pwm: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 44, 45, 46], pwmHz: { 4: 980, 13: 980 }, ints: { 2: 0, 3: 1, 21: 2, 20: 3, 19: 4, 18: 5 },
  serial: { 0: ['RX', 'Serial'], 1: ['TX', 'Serial'], 19: ['RX', 'Serial1'], 18: ['TX', 'Serial1'], 17: ['RX', 'Serial2'], 16: ['TX', 'Serial2'], 15: ['RX', 'Serial3'], 14: ['TX', 'Serial3'] },
  spi: { 53: 'SS', 51: 'MOSI', 50: 'MISO', 52: 'SCK' }, i2c: { 20: 'SDA', 21: 'SCL' },
  special: [...AVR_COMMON, [/^5V\d$/, UNO_5V + ' All 5V pins are joined.'], [/^3V3$/, '3.3 V output from a small regulator: 50 mA at most.'],
    [/^SDA$/, 'I2C data (Wire): the same signal as D20.'], [/^SCL$/, 'I2C clock (Wire): the same signal as D21.']],
});

// ESP-style boards: a table of GPIO facts → badges and one-line descriptions
function espPin(n, f, adc2Wifi = true) {
  const fn = [], bits = [];
  if (f.inOnly) { fn.push(F('inonly', 'IN ONLY')); bits.push('input only — no output, no internal pull-up or pull-down'); }
  if (f.adc) {
    const two = f.adc.startsWith('ADC2');
    fn.push(F(two && adc2Wifi ? 'adc2' : 'adc', f.adc));
    bits.push(`analog input ${f.adc}${f.a ? ` (${f.a})` : ''}${two && adc2Wifi ? ' — unusable while Wi-Fi is on' : ''}`);
  }
  if (f.dac) { fn.push(F('dac', f.dac)); bits.push(`analog output ${f.dac} (dacWrite)`); }
  if (f.touch) { fn.push(F('touch', f.touch)); bits.push(`touch sensor ${f.touch}`); }
  if (f.i2c) { fn.push(F('i2c', f.i2c)); bits.push(`default I2C ${f.i2c} (Wire)`); }
  if (f.spi) { fn.push(F('spi', f.spi)); bits.push(`default SPI ${f.spi}`); }
  if (f.uart) { fn.push(F('uart', f.uart[0])); bits.push(f.uart[1]); }
  if (f.led) { fn.push(F('led', 'LED')); bits.push(f.led); }
  if (f.boot) { fn.push(F('boot', 'BOOT')); bits.push(`strapping pin: ${f.boot}`); }
  if (f.more) bits.push(f.more);
  return { fn, desc: `GPIO ${n}${f.alias ? ` (${f.alias})` : ''}${bits.length ? ': ' + bits.join('; ') : ' — general input/output'}.` };
}
const ESP32_IO = {
  36: { alias: 'VP', inOnly: 1, adc: 'ADC1_0', a: 'A0' }, 39: { alias: 'VN', inOnly: 1, adc: 'ADC1_3', a: 'A3' },
  34: { inOnly: 1, adc: 'ADC1_6', a: 'A6' }, 35: { inOnly: 1, adc: 'ADC1_7', a: 'A7' },
  32: { adc: 'ADC1_4', a: 'A4', touch: 'T9' }, 33: { adc: 'ADC1_5', a: 'A5', touch: 'T8' },
  25: { adc: 'ADC2_8', a: 'A18', dac: 'DAC1' }, 26: { adc: 'ADC2_9', a: 'A19', dac: 'DAC2' }, 27: { adc: 'ADC2_7', a: 'A17', touch: 'T7' },
  14: { adc: 'ADC2_6', a: 'A16', touch: 'T6', more: 'outputs a short PWM burst at boot' },
  12: { adc: 'ADC2_5', a: 'A15', touch: 'T5', boot: 'must be LOW at power-up (HIGH selects 1.8 V flash and the board will not start)' },
  13: { adc: 'ADC2_4', a: 'A14', touch: 'T4' },
  23: { spi: 'MOSI' }, 22: { i2c: 'SCL' }, 21: { i2c: 'SDA' }, 19: { spi: 'MISO' }, 18: { spi: 'SCK' },
  1: { uart: ['TX0', 'Serial TX — the USB serial monitor, prints the boot log'] }, 3: { uart: ['RX0', 'Serial RX — the USB serial monitor'] },
  5: { spi: 'SS', boot: 'must be HIGH at power-up (pulled up on the board); outputs PWM at boot' },
  17: { uart: ['TX2', 'Serial2 TX'] }, 16: { uart: ['RX2', 'Serial2 RX'] },
  4: { adc: 'ADC2_0', a: 'A10', touch: 'T0' },
  2: { adc: 'ADC2_2', a: 'A12', touch: 'T2', led: 'the blue on-board LED (HIGH = on)', boot: 'must be LOW or floating to upload' },
  15: { adc: 'ADC2_3', a: 'A13', touch: 'T3', boot: 'LOW at power-up silences the boot messages' },
};
function ESP32(id) {
  const m = id.match(/^GPIO(\d+)$/);
  if (m) return espPin(+m[1], ESP32_IO[+m[1]] || {});
  return { fn: [], desc: {
    EN: 'Enable: pulling it LOW resets the ESP32 (the EN button does this).',
    VIN: 'Power, 5 V: from USB when plugged in, or feed 5 V here for the on-board 3.3 V regulator (up to ~12 V, but the regulator gets hot).',
    '3V3': '3.3 V from the on-board regulator, shared with the ESP32 (Wi-Fi peaks draw ~350 mA). Or feed a regulated 3.3 V in here.',
  }[id] || (id.startsWith('GND') ? 'Ground. Both GND pins are joined.' : '') };
}
const C3_IO = {
  0: { adc: 'ADC1_0', a: 'A0' }, 1: { adc: 'ADC1_1', a: 'A1' }, 2: { adc: 'ADC1_2', a: 'A2', boot: 'keep it HIGH or floating at reset' },
  3: { adc: 'ADC1_3', a: 'A3' }, 4: { adc: 'ADC1_4', a: 'A4', spi: 'SCK' }, 5: { adc: 'ADC2_0', a: 'A5', spi: 'MISO' },
  6: { spi: 'MOSI' }, 7: { spi: 'SS' },
  8: { i2c: 'SDA', led: 'the blue on-board LED (on when LOW)', boot: 'must be HIGH at reset to upload over serial' },
  9: { i2c: 'SCL', boot: 'the BOOT button pulls it LOW; LOW at reset enters download mode' },
  10: {}, 20: { uart: ['RX', 'Serial1 RX'] }, 21: { uart: ['TX', 'Serial1 TX — also prints the ROM boot log'] },
};
function ESP32C3(id) {
  const m = id.match(/^GPIO(\d+)$/);
  if (m) return espPin(+m[1], C3_IO[+m[1]] || {});
  return { fn: [], desc: {
    '5V': 'USB 5 V (VBUS): an output when on USB, or a 5 V input for the on-board 3.3 V regulator.',
    GND: 'Ground. All GND pins are joined on the board.',
    '3V3': '3.3 V from the on-board regulator: a few hundred mA to spare. Or feed a regulated 3.3 V in here.',
  }[id] || '' };
}
const NODEMCU_IO = {
  D0: [16, { more: 'no PWM, no interrupts, no I2C; wakes the chip from deep sleep when wired to RST' }],
  D1: [5, { i2c: 'SCL', more: 'a safe general-purpose pin' }], D2: [4, { i2c: 'SDA', more: 'a safe general-purpose pin' }],
  D3: [0, { boot: 'the FLASH button; the board will not start if it is held LOW at power-up' }],
  D4: [2, { led: 'the blue on-board LED (on when LOW)', boot: 'must be HIGH at power-up', uart: ['TX1', 'Serial1 TX (transmit only)'] }],
  D5: [14, { spi: 'SCK' }], D6: [12, { spi: 'MISO' }], D7: [13, { spi: 'MOSI' }],
  D8: [15, { spi: 'CS', boot: 'must be LOW at power-up (pulled down on the board)' }],
  RX: [3, { uart: ['RX', 'Serial RX — the USB serial monitor'] }], TX: [1, { uart: ['TX', 'Serial TX — the USB serial monitor, prints the boot log'] }],
};
function NODEMCU(id) {
  if (NODEMCU_IO[id]) {
    const [n, f] = NODEMCU_IO[id], r = espPin(n, f, false);
    return { fn: r.fn, desc: `${id} = ${r.desc}` };
  }
  if (/^(SD[0-3]|CMD|CLK)$/.test(id)) return { fn: [], desc: 'Wired to the on-board flash memory chip: do not use.' };
  return { fn: [], desc: {
    A0: 'The only analog input, 10-bit: 0–3.3 V on this board (a divider feeds the chip’s 0–1 V input). 17 in code.',
    EN: 'Chip enable, pulled HIGH: LOW switches the ESP8266 off.', RST: 'Reset: LOW restarts the chip (wire D0 to it to wake from deep sleep).',
    VIN: 'Power, 5 V: from USB when plugged in, or feed 5 V here for the on-board 3.3 V regulator.',
  }[id] || (id.startsWith('RSV') ? 'Reserved: not connected.' : id.startsWith('GND') ? 'Ground. All GND pins are joined.' : id.startsWith('3V3') ? '3.3 V from the on-board regulator. All 3V3 pins are joined.' : '') };
}
function PICO(id) {
  const m = id.match(/^GP(\d+)$/);
  if (m) {
    const n = +m[1], fn = [], bits = [];
    const dflt = { 0: ['uart', 'TX', 'Serial1 TX (UART0)'], 1: ['uart', 'RX', 'Serial1 RX (UART0)'], 4: ['i2c', 'SDA', 'I2C SDA (Wire)'], 5: ['i2c', 'SCL', 'I2C SCL (Wire)'],
      8: ['uart', 'TX', 'Serial2 TX (UART1)'], 9: ['uart', 'RX', 'Serial2 RX (UART1)'], 16: ['spi', 'MISO', 'SPI MISO'], 17: ['spi', 'CS', 'SPI CS'],
      18: ['spi', 'SCK', 'SPI SCK'], 19: ['spi', 'MOSI', 'SPI MOSI'], 26: ['i2c', 'SDA1', 'Wire1 SDA'], 27: ['i2c', 'SCL1', 'Wire1 SCL'] }[n];
    if (n >= 26) { fn.push(F('adc', `A${n - 26}`)); bits.push(`analog input A${n - 26}`); }
    if (dflt) { fn.push(F(dflt[0], dflt[1])); bits.push(dflt[2]); }
    bits.push(`PWM slice ${(n >> 1) & 7} channel ${n & 1 ? 'B' : 'A'}`);
    return { fn, desc: `GPIO ${n}: ${bits.join('; ')}.` };
  }
  return { fn: [], desc: {
    RUN: 'Reset: pulling it LOW restarts the RP2040 (add a button to GND).', '3V3_EN': 'Pull it LOW to switch off the 3.3 V regulator (the board turns off).',
    '3V3': '3.3 V from the on-board buck-boost regulator: keep your load under 300 mA.', ADC_VREF: 'ADC reference (a filtered 3.3 V on the board).',
    AGND: 'Analog ground for the ADC inputs.', VSYS: 'Main power input, 1.8–5.5 V (batteries go here, through a Schottky diode if USB may also be plugged in).',
    VBUS: 'USB 5 V when plugged in: an output from the USB port, not regulated.',
  }[id] || (id.startsWith('GND') ? 'Ground. All GND pins are joined.' : '') };
}

// board drawing hints: PCB colour, chip, header gaps (extra mm before a pin), header alignment, dual-row headers
const BOARD = {
  uno: { fn: UNO, pcb: '#0e6f82', chip: 'ATmega328P', usb: 'left', jack: true,
    layout: { top: { end: 3.8, gaps: { D7: 1.52 } }, bottom: { end: 3.8, gaps: { A0: 2.54 } } },
    notes: ['5 V logic: HIGH is 5 V. Each pin: 20 mA recommended, 40 mA absolute max, 200 mA for all pins together.',
      'PWM pins are marked ~: 3, 5, 6, 9, 10, 11 (490 Hz; 980 Hz on 5 and 6).', 'In code, A0–A5 are pins 14–19 and also work as digital pins. A4/A5 are the I2C pins (SDA/SCL).',
      'D0 and D1 are the USB serial link: keep them free while you upload or use Serial.', 'The Servo library uses Timer1, so analogWrite() stops working on 9 and 10. tone() uses Timer2 (pins 3 and 11).',
      'Power from USB (5 V, 500 mA fuse) or 7–12 V on the barrel jack / VIN. The 5V pin cannot feed big servos.'] },
  nano: { fn: NANO, pcb: '#1b4f9c', chip: 'ATmega328P', usb: 'top',
    notes: ['Same chip as the Uno: 5 V logic, 20 mA per pin recommended, 40 mA max.', 'PWM on 3, 5, 6, 9, 10, 11. A6 and A7 are analog inputs only.',
      'D0/D1 are the USB serial link. Power from USB or 7–12 V on VIN.'] },
  mega: { fn: MEGA, pcb: '#0e6f82', chip: 'ATmega2560', usb: 'left', jack: true,
    layout: { top: { end: 3.8, gaps: { D7: 1.52, D14: 2.54 } }, bottom: { end: 3.8, gaps: { A0: 2.54, A8: 2.54 } }, right: { dual: true } },
    notes: ['5 V logic. 54 digital pins: 15 PWM (2–13, 44–46), 16 analog inputs (A0–A15 = 54–69 in code).', 'Four hardware serial ports: Serial (0/1, USB), Serial1 (19 RX/18 TX), Serial2 (17/16), Serial3 (15/14).',
      'I2C is on 20 (SDA) and 21 (SCL), not on A4/A5 like the Uno. SPI: 50 MISO, 51 MOSI, 52 SCK, 53 SS.',
      'Interrupts on 2, 3, 18, 19, 20, 21.', 'The double header on the right holds D22–D53: even numbers on the inner row, odd on the outer row.'] },
  esp32: { fn: ESP32, pcb: '#1d1f23', chip: 'ESP32-WROOM-32', usb: 'bottom', antenna: 'top',
    notes: ['3.3 V logic and NOT 5 V tolerant: 5 V into any pin can destroy it. Use a divider or level shifter for 5 V sensors.',
      'GPIO 34, 35, 36 (VP) and 39 (VN) are input only and have no pull-up or pull-down.', 'ADC2 pins (0, 2, 4, 12–15, 25–27) cannot read analog while Wi-Fi is on: use ADC1 pins (32–39) for analog with Wi-Fi.',
      'Strapping pins 0, 2, 5, 12 and 15 are read at power-up: don’t let your circuit pull them the wrong way.', 'PWM (LEDC) and interrupts work on every output pin. 20 mA per pin recommended, 40 mA max.',
      'GPIO 6–11 are used by the flash chip and are not on the header.'] },
  esp32c3: { fn: ESP32C3, pcb: '#1b2433', chip: 'ESP32-C3', usb: 'top',
    notes: ['3.3 V logic, not 5 V tolerant.', 'GPIO 8 is the blue LED (on when LOW) and the I2C SDA pin; GPIO 9 is the BOOT button and I2C SCL.',
      'Strapping pins 2, 8 and 9 are read at reset: keep them HIGH (or floating) at power-up.', 'ADC on GPIO 0–4 (ADC1). GPIO 5 is ADC2: no readings while Wi-Fi is on.',
      'USB serial is built into the chip: Serial works over USB without using any pin.'] },
  esp8266: { fn: NODEMCU, pcb: '#1d1f23', chip: 'ESP-12E', usb: 'bottom', antenna: 'top',
    notes: ['3.3 V logic, not 5 V tolerant. 12 mA per pin recommended, 20 mA max.', 'Use D1, D2, D5, D6 and D7 freely. D3, D4 and D8 decide how the chip boots: avoid pulling them the wrong way at power-up.',
      'In code use D0…D8 (or the GPIO number). Only one analog input: A0.', 'SD0–SD3, CMD and CLK go to the flash chip: never use them.'] },
  pico: { fn: PICO, pcb: '#15613a', chip: 'RP2040', usb: 'top', physical: true,
    notes: ['3.3 V logic, not 5 V tolerant. 12 mA per pin recommended.', 'Pin numbers 1–40 are the physical pins; in code use the GP number (GP15 is 15).',
      'PWM on every GPIO: 8 slices with channels A and B. Two pins on the same slice share one frequency.', 'Only GP26–GP28 are analog inputs (A0–A2). LED_BUILTIN is GP25, not on a header.',
      'Power from USB (VBUS) or 1.8–5.5 V on VSYS.'] },
};

// ---------- other modules: what each pin does ----------
function servo(s, cont) {
  const vr = `${s.torque[0][0]}–${s.torque[s.torque.length - 1][0]} V`;
  return {
    GND: 'Ground, brown wire: to the servo supply − and the board GND.',
    VCC: `Power, red wire: ${vr}. Draws up to ${s.stallA} A when stalled — big or many servos need their own supply.`,
    SIG: cont ? `Signal, orange wire: a pulse every 20 ms; ${s.stopUs} µs stops it, shorter or longer (${s.minUs}–${s.maxUs} µs) spins it either way. Any digital pin.`
      : `Signal, orange wire: a pulse every 20 ms, ${s.minUs}–${s.maxUs} µs wide, sets the angle (1500 µs = centre). Any digital pin.`,
  };
}
const dcMotor = s => ({
  'M+': `Motor terminal: positive here turns it forward. Stall current ${s.stallA} A — never from a GPIO pin, use a motor driver.`,
  'M-': 'Other motor terminal: swap the two leads to reverse it.',
});
const i2cPins = addr => ({ SDA: `I2C data: to the board’s SDA pin. Address ${addr}.`, SCL: 'I2C clock: to the board’s SCL pin.' });
const vcc = text => `Power: ${text}.`;
const bat = (full, flat) => ({ '+': `Positive terminal (red lead): ${full} full, ${flat} flat.`, '-': 'Negative terminal (black lead): your circuit’s ground.' });
const sensorDA = (on, an) => ({ VCC: vcc('3.3–5 V'), GND, DO: `Digital output: ${on} (threshold set by the trimmer).`, AO: `Analog output: ${an}.` });
const hex = v => '0x' + v.toString(16).toUpperCase().padStart(2, '0');

const PINS = {
  vibration_motor: { IN: 'Control: HIGH (or PWM) switches the on-board transistor and the motor buzzes.', VCC: vcc('3–5 V'), GND },
  motor_n20_enc: { M1: 'Motor terminal 1: to a motor driver output.', M2: 'Motor terminal 2: swap M1 and M2 to reverse.', GND, VCC: vcc('3.3–5 V for the Hall encoder'),
    C1: 'Encoder channel A: 7 pulses per motor turn (open-drain, needs a pull-up). Use an interrupt pin.', C2: 'Encoder channel B: 90° shifted from A — which one leads gives the direction.' },
  stepper_28byj48: { A: 'Coil end A (blue): to the ULN2003 board’s motor connector.', B: 'Coil end B (pink).', C: 'Coil end C (yellow).', D: 'Coil end D (orange).',
    COM: 'Common of both coils (red): to + 5 V. Each coil end is pulled to GND by the driver in turn.' },
  stepper_nema17: { 'A+': 'Coil A, first wire (black). About 1.5 Ω to A−: measure to find the pairs.', 'A-': 'Coil A, second wire (green).', 'B+': 'Coil B, first wire (red).', 'B-': 'Coil B, second wire (blue).' },
  l298n: { OUT1: 'Motor A terminal 1.', OUT2: 'Motor A terminal 2.', OUT3: 'Motor B terminal 1.', OUT4: 'Motor B terminal 2.',
    '12V': 'Motor supply VS, 5–35 V. Keep it at 12 V or less while the 5 V jumper is fitted.', GND: 'Ground: the motor supply − AND the board GND.',
    '5V': 'With the jumper fitted: a 5 V output from the on-board regulator (VS ≤ 12 V). Without it: feed 5 V logic power in here.',
    ENA: 'Enable motor A: PWM here sets the speed (remove the jumper first; with it fitted the motor runs full speed).', IN1: 'Motor A direction: set IN1 and IN2 opposite to turn, equal to brake.', IN2: 'Motor A direction (with IN1).',
    IN3: 'Motor B direction: set IN3 and IN4 opposite to turn, equal to brake.', IN4: 'Motor B direction (with IN3).', ENB: 'Enable motor B: PWM here sets the speed (remove the jumper first).' },
  l9110s: { A_IA: 'Motor A input A: PWM it for speed while A-IB sets the direction.', A_IB: 'Motor A input B: LOW/HIGH picks the direction.', B_IA: 'Motor B input A: PWM for speed.', B_IB: 'Motor B input B: direction.',
    VCC: vcc('2.5–12 V for the motors and the chip (no separate logic supply)'), GND, MA1: 'Motor A terminal.', MA2: 'Motor A terminal.', MB1: 'Motor B terminal.', MB2: 'Motor B terminal.' },
  tb6612fng: { VM: vcc('motor supply, 4.5–13.5 V'), VCC: vcc('logic, 2.7–5.5 V (the board’s 3.3 V or 5 V)'), AO1: 'Motor A terminal.', AO2: 'Motor A terminal.', BO1: 'Motor B terminal.', BO2: 'Motor B terminal.',
    PWMA: 'Motor A speed: PWM up to 100 kHz.', AIN1: 'Motor A direction (with AIN2): opposite levels turn, both HIGH brakes.', AIN2: 'Motor A direction (with AIN1).',
    STBY: 'Standby: must be HIGH for the motors to run.', BIN1: 'Motor B direction (with BIN2).', BIN2: 'Motor B direction (with BIN1).', PWMB: 'Motor B speed: PWM up to 100 kHz.' },
  drv8833: { IN1: 'Motor A input 1: PWM one input and hold the other LOW for speed.', IN2: 'Motor A input 2.', IN3: 'Motor B input 1.', IN4: 'Motor B input 2.',
    VCC: vcc('VM, 2.7–10.8 V for the motors; the logic supply is made inside'), GND, OUT1: 'Motor A terminal.', OUT2: 'Motor A terminal.', OUT3: 'Motor B terminal.', OUT4: 'Motor B terminal.',
    EEP: 'Sleep / enable: HIGH (or the jumper) turns the driver on, LOW puts it to sleep.', ULT: 'Fault output (open-drain): LOW on over-current or over-temperature.' },
  a4988: { EN: 'Enable, active LOW (pulled low on the board): HIGH switches the motor off.', MS1: 'Microstep select 1: MS1–MS3 all LOW = full steps, all HIGH = 1/16 steps.', MS2: 'Microstep select 2.', MS3: 'Microstep select 3.',
    RST: 'Reset, active LOW and floating: tie it to SLP.', SLP: 'Sleep, active LOW: tie it to RST (or drive it HIGH) to run.', STEP: 'Step: each rising edge moves one (micro)step.', DIR: 'Direction: LOW or HIGH picks the rotation.',
    VMOT: vcc('motor supply, 8–35 V. Put a 100 µF capacitor across VMOT and GND right at the driver'), GND1: 'Motor supply ground.', '2B': 'Coil 2 terminal B.', '2A': 'Coil 2 terminal A.', '1A': 'Coil 1 terminal A.', '1B': 'Coil 1 terminal B.',
    VDD: vcc('logic, 3–5.5 V'), GND2: 'Logic ground: join it to the board GND.' },
  drv8825: { EN: 'Enable, active LOW (pulled low on the board): HIGH switches the motor off.', M0: 'Microstep select 0: M0–M2 set full to 1/32 steps.', M1: 'Microstep select 1.', M2: 'Microstep select 2.',
    RST: 'Reset, active LOW: tie it to SLP (or drive it HIGH).', SLP: 'Sleep, active LOW: tie it to RST (or drive it HIGH) to run.', STEP: 'Step: each rising edge moves one (micro)step.', DIR: 'Direction.',
    VMOT: vcc('motor supply, 8.2–45 V. Put a 100 µF capacitor across VMOT and GND right at the driver'), GND1: 'Motor supply ground.', B2: 'Coil B terminal 2.', B1: 'Coil B terminal 1.', A1: 'Coil A terminal 1.', A2: 'Coil A terminal 2.',
    FLT: 'Fault output: LOW on over-current or over-temperature. Where the A4988 has VDD — the DRV8825 takes no logic supply.', GND2: 'Logic ground: join it to the board GND.' },
  uln2003: { IN1: 'Input 1: HIGH pulls motor wire A to ground (energises that coil).', IN2: 'Input 2 → motor wire B.', IN3: 'Input 3 → motor wire C.', IN4: 'Input 4 → motor wire D.',
    VCC: vcc('5–12 V for the motor (5 V for a 28BYJ-48)'), GND, OUTA: 'Motor wire A (blue).', OUTB: 'Motor wire B (pink).', OUTC: 'Motor wire C (yellow).', OUTD: 'Motor wire D (orange).', OUTCOM: 'Motor common (red): + supply.' },
  relay_1ch: { 'DC+': vcc('5 V for the relay coil (about 70 mA)'), 'DC-': GND, IN: 'Control: on most boards LOW switches the relay on (active-low, set by the jumper).',
    COM: 'Common contact of the switch, up to 10 A.', NO: 'Normally open: joined to COM while the relay is on.', NC: 'Normally closed: joined to COM while the relay is off.' },
  mosfet_irf520: { SIG: 'Gate signal (PWM is fine). The IRF520 is not logic-level: 5 V turns it only partly on (about 1 A), 3.3 V barely at all.', VCC: 'Not used on this module.', GND,
    VIN: 'Load supply +, up to 24 V.', GNDP: 'Load supply −.', 'V+': 'Load + (straight from VIN).', 'V-': 'Load −: switched to ground by the MOSFET.' },
  mpu6050: { VCC: vcc('3.3–5 V (on-board 3.3 V regulator)'), GND, ...i2cPins('0x68 (0x69 with AD0 HIGH)'), XDA: 'Auxiliary I2C data for an extra sensor: leave it unconnected.', XCL: 'Auxiliary I2C clock: leave it unconnected.',
    AD0: 'Address select: LOW or unconnected = 0x68, HIGH = 0x69.', INT: 'Interrupt output: pulses when new data is ready.' },
  hcsr04: { VCC: vcc('5 V (4.5–5.5 V), about 15 mA'), TRIG: 'Trigger: a 10 µs HIGH pulse starts a measurement.', ECHO: 'Echo: HIGH for the round-trip time, 58 µs per cm. It is a 5 V signal: use a divider on 3.3 V boards.', GND },
  ir_line: sensorDA('LOW over a white surface, HIGH over a black line', 'the raw reflectance level'),
  ir_obstacle: { VCC: vcc('3.3–5 V'), GND, OUT: 'Output: LOW when something is 2–30 cm in front (distance set by the trimmer).' },
  pot: { 1: 'End of the track: to GND (or VCC).', W: 'Wiper: the knob’s voltage between the two ends — to an analog input.', 2: 'Other end of the track (pin 3): to VCC (or GND).' },
  slide_pot: { VCC: 'One end of the track: to VCC.', GND: 'Other end of the track: to GND.', W: 'Wiper: a voltage proportional to the slider position — to an analog input.' },
  joystick: { GND, '+5V': vcc('3.3–5 V: the X and Y outputs swing from 0 V to this'), VRx: 'X position: about half the supply when centred.', VRy: 'Y position: about half the supply when centred.',
    SW: 'Push switch to GND (press the stick): use INPUT_PULLUP.' },
  pushbutton: { A: 'One side: to a pin set to INPUT_PULLUP.', B: 'Other side: to GND. Pressed reads LOW.' },
  toggle_switch: { A: 'Joined to COM in one lever position.', COM: 'Common: connects to A or B.', B: 'Joined to COM in the other lever position.' },
  limit_switch: { COM: 'Common contact.', NO: 'Normally open: joined to COM while the lever is pressed. Use COM + NO with INPUT_PULLUP.', NC: 'Normally closed: joined to COM until the lever is pressed.' },
  encoder_ky040: { CLK: 'Channel A (10 kΩ pull-up on the board): pulses as you turn. Use an interrupt pin.', DT: 'Channel B: compare with CLK on each edge to get the direction.', SW: 'Push switch to GND: needs INPUT_PULLUP.',
    '+': vcc('3.3–5 V for the pull-ups'), GND },
  keypad_4x4: { R1: 'Row 1 (top: 1 2 3 A).', R2: 'Row 2 (4 5 6 B).', R3: 'Row 3 (7 8 9 C).', R4: 'Row 4 (bottom: * 0 # D).', C1: 'Column 1 (left: 1 4 7 *).', C2: 'Column 2 (2 5 8 0).', C3: 'Column 3 (3 6 9 #).', C4: 'Column 4 (right: A B C D).' },
  ldr_module: sensorDA('switches when the light crosses the threshold', 'rises in the dark on most boards'),
  dht11: { VCC: vcc('3.3–5.5 V'), DATA: 'Single-wire data (pull-up on the module): to any digital pin.', GND },
  dht22: { VCC: vcc('3.3–5.5 V'), DATA: 'Single-wire data (pull-up on the module): to any digital pin.', GND },
  bmp280: { VCC: vcc('3.3 V (most breakouts have no regulator)'), GND, ...i2cPins('0x76 (0x77 with SDO HIGH)'), CSB: 'Chip select: HIGH or unconnected = I2C mode, LOW = SPI.', SDO: 'I2C address select: LOW = 0x76, HIGH = 0x77.' },
  vl53l0x: { VIN: vcc('2.6–5.5 V (on-board regulator)'), GND, ...i2cPins('0x29'), GPIO1: 'Interrupt output: goes LOW when a measurement is ready.', XSHUT: 'Shutdown, active LOW: use it to give several sensors different addresses.' },
  hx711: { 'E+': 'Excitation +: to the load cell’s red wire.', 'E-': 'Excitation −: to the black wire.', 'A-': 'Channel A −: to the white wire.', 'A+': 'Channel A +: to the green wire.',
    'B-': 'Channel B − (gain 32): usually unused.', 'B+': 'Channel B +: usually unused.', GND, DT: 'Data out: goes LOW when a reading is ready.', SCK: 'Clock: 25–27 pulses read a value and set the gain. HIGH for over 60 µs powers it down.', VCC: vcc('2.6–5.5 V') },
  load_cell: { RED: 'Excitation + (red): to the HX711 E+.', BLK: 'Excitation − (black): to E−.', WHT: 'Signal − (white): to A−.', GRN: 'Signal + (green): to A+.' },
  hall_a3144: { VCC: vcc('5 V (the A3144 needs 4.5–24 V)'), GND, DO: 'Output: LOW near a magnet’s south pole (open-collector with a pull-up and an LED on the board).' },
  pir: { VCC: vcc('5–20 V (on-board 3.3 V regulator)'), OUT: 'Output: HIGH (3.3 V) for the hold time after motion, set by the trimmer.', GND },
  acs712: { VCC: vcc('5 V (4.5–5.5 V)'), OUT: 'Analog output: VCC/2 at 0 A, ±185 mV per amp (5 A version).', GND, 'IP+': 'Measured current in. Isolated from the sensor pins.', 'IP-': 'Measured current out.' },
  ina219: { VCC: vcc('3–5.5 V'), GND, ...i2cPins('0x40'), 'VIN+': 'To the supply + (current flows in through the 0.1 Ω shunt)…', 'VIN-': '…and out to the load +. Up to 26 V, ±3.2 A.' },
  touch_ttp223: { GND, VCC: vcc('2–5.5 V'), SIG: 'Output: HIGH while the pad is touched (default mode).' },
  tilt_sw520d: { VCC: vcc('3.3–5 V'), GND, DO: 'Output: LOW when upright, HIGH when tipped past about 45°.' },
  sound_ky038: { AO: 'Analog: the microphone level.', GND, '+': vcc('3.3–5 V'), DO: 'Digital: HIGH when the sound is above the trimmer threshold (a clap).' },
  soil_moisture: { ...sensorDA('LOW when wetter than the threshold', 'high when dry, falling as the soil gets wetter'), VCC: vcc('3.3–5 V. Power it from a pin only while reading: it corrodes slower') },
  water_level: { S: 'Analog output: rises with the depth of water on the traces.', '+': vcc('3–5 V'), '-': GND },
  mq2: { ...sensorDA('LOW when gas is above the threshold', 'rises with the gas concentration'), VCC: vcc('5 V. The heater draws about 150 mA and needs a minute to warm up') },
  flame: { ...sensorDA('LOW when a flame is in view', 'the infrared level') },
  ir_receiver: { S: 'Output: idles HIGH, LOW during each 38 kHz burst. Read it with the IRremote library.', VCC: vcc('2.7–5.5 V'), GND },
  ds18b20: { GND: 'Ground (black).', DQ: '1-Wire data (yellow): needs a 4.7 kΩ pull-up to VDD. Many sensors can share one pin.', VDD: vcc('3.0–5.5 V (red)') },
  lm35: { VS: vcc('4–30 V'), VOUT: 'Analog output: 10 mV per °C (0.25 V at 25 °C).', GND },
  fsr402: { 1: 'Lead 1 — either way round. Use it with a 10 kΩ resistor as a divider.', 2: 'Lead 2 — either way round.' },
  oled_ssd1306: { GND, VCC: vcc('3.3–5 V (on-board regulator)'), ...i2cPins('0x3C (some are 0x3D)') },
  lcd_i2c: { GND, VCC: vcc('5 V'), ...i2cPins('0x27 (0x3F with the PCF8574A chip)') },
  tm1637: { CLK: 'Clock: to any digital pin.', DIO: 'Data (open-drain with a pull-up on the board): to any digital pin.', VCC: vcc('3.3–5 V'), GND },
  max7219_matrix: { VCC: vcc('5 V: up to about 300 mA with every LED lit'), GND, DIN: 'Serial data in (MOSI).', CS: 'Chip select / LOAD: a rising edge latches the data.', CLK: 'Clock (SCK), up to 10 MHz.' },
  ws2812_strip: { '5V': vcc('5 V: up to 60 mA per LED at full white. Big strips need their own supply'), DIN: 'Data in: one wire at 800 kHz. Add 300–500 Ω in series; long strips on a 3.3 V board need a level shifter.', GND },
  led: { A: 'Anode (+, long leg): to the pin through a 220 Ω–1 kΩ resistor.', K: 'Cathode (−, short leg on the flat side): to GND.' },
  rgb_led: { R: 'Red: a PWM pin (resistor on the module).', G: 'Green: a PWM pin.', B: 'Blue: a PWM pin.', GND: 'Common cathode: to GND.' },
  lcd_parallel: { VSS: 'Ground (pin 1 of the 16-pin header).', VDD: vcc('5 V'), V0: 'Contrast: the wiper of a 10 kΩ pot (about 0.3–1 V). Wrong contrast shows nothing or solid blocks.',
    RS: 'Register select: LOW = command, HIGH = character data.', RW: 'Read/write: tie it to GND (write only).', E: 'Enable: data is latched on the falling edge.',
    D0: 'Data bit 0: unused in 4-bit mode.', D1: 'Data bit 1: unused in 4-bit mode.', D2: 'Data bit 2: unused in 4-bit mode.', D3: 'Data bit 3: unused in 4-bit mode.',
    D4: 'Data bit 4 (4-bit mode uses D4–D7).', D5: 'Data bit 5.', D6: 'Data bit 6.', D7: 'Data bit 7.', A: 'Backlight LED + (through about 220 Ω if the module has no resistor).', K: 'Backlight LED −: to GND.' },
  laser_ky008: { S: 'Signal: HIGH switches the laser on (about 30 mA). Never look into the beam.', VCC: 'Middle pin: not connected on this module.', '-': GND },
  buzzer_active: { '+': 'Positive: HIGH makes it beep (about 30 mA at 5 V).', '-': 'Negative: to GND.' },
  buzzer_passive: { '+': 'Signal: a square wave from tone() plays the note.', '-': 'Negative: to GND.' },
  battery_9v: bat('9.6 V', '6 V'), battery_aa4: bat('6.4 V', '4.4 V'), cell_18650: bat('4.2 V', '3.0 V'), pack_18650_2s: bat('8.4 V', '6.0 V'), lipo_2s: bat('8.4 V', '6.0 V'), lipo_3s: bat('12.6 V', '9.0 V'),
  tp4056: { 'IN+': 'Charger input +5 V (or use the USB-C socket).', 'IN-': 'Charger input −.', 'B+': 'To the cell +.', 'B-': 'To the cell −.',
    'OUT+': 'Protected output + to your circuit.', 'OUT-': 'Protected output −: switched by the protection MOSFETs. Never join it to B−.' },
  lm2596: { 'IN+': vcc('input +, 4.5–40 V (at least ~1.5 V above the output)'), 'IN-': 'Input −: the ground of the supply.', 'OUT+': 'Output +, set by the trimmer (1.25–37 V), 2 A continuous.', 'OUT-': 'Output −: the same ground as IN−.' },
  mt3608: { 'VIN+': vcc('input +, 2–24 V'), 'VIN-': 'Input −: the ground of the supply.', 'VOUT+': 'Output +, set by the trimmer: always above the input, up to 28 V.', 'VOUT-': 'Output −: the same ground as VIN−.' },
  ams1117: { VIN: vcc('4.5–12 V (at least 1.2 V above 3.3 V)'), GND, VOUT: '3.3 V output, up to about 800 mA. It gets hot: P = (Vin − 3.3 V) × I.' },
  ubec: { 'IN+': vcc('input + (red), 6–23 V — a 2S or 3S LiPo'), 'IN-': 'Input − (black).', 'OUT+': 'Output +: 5 V or 6 V, 3 A continuous (5 A bursts). The servo rail.', 'OUT-': 'Output −: join it to the board GND.' },
  psu_5v: { 'V+': 'Output +: 5.0 V regulated.', 'V-': 'Output −: join it to the board GND.' },
  bench_psu: { '+': 'Output + (red terminal).', '-': 'Output − (black terminal).' },
  power_switch: { A: 'Contact A: from the battery +.', B: 'Contact B: to the circuit. Rated 6 A.' },
  hc05: { STATE: 'Output: HIGH while a device is connected.', RXD: 'Serial in (3.3 V level): from the board’s TX through a 1 kΩ / 2 kΩ divider on 5 V boards.', TXD: 'Serial out (3.3 V): to the board’s RX.',
    GND, VCC: vcc('3.6–6 V (on-board regulator)'), EN: 'Hold it HIGH while powering on to enter AT command mode.' },
  resistor: { 1: 'Lead 1 — either way round.', 2: 'Lead 2 — either way round.' },
  capacitor: { '+': 'Positive, the longer leg: to the supply +.', '-': 'Negative, the striped side: to GND. Never reverse it.' },
  diode: { A: 'Anode: current flows in here.', K: 'Cathode (the striped end): current flows out here. Across a coil it goes to the + side.' },
};
for (const t of ['servo_sg90', 'servo_mg90s', 'servo_mg996r', 'servo_ds3218', 'servo_fs90r']) PINS[t] = servo(MODULE[t].spec, t === 'servo_fs90r');
for (const t of ['motor_tt', 'motor_n20', 'motor_130', 'pump_5v']) PINS[t] = dcMotor(MODULE[t].spec);
PINS.pca9685 = { GND, OE: 'Output enable, active LOW (pulled low on the board): HIGH turns every output off.', SCL: 'I2C clock: to the board’s SCL pin.', SDA: 'I2C data: to the board’s SDA pin. Address 0x40 (set by the A0–A5 pads).',
  VCC: vcc('logic, 3.3–5 V — not the servo power'), 'V+': 'Servo power on the header row (the same rail as the V+ terminal).', 'TV+': vcc('servo power terminal, 4.8–6 V from a supply sized for all the servos'), TGND: 'Servo supply ground: join it to the board GND.' };
for (let i = 0; i < 16; i++) Object.assign(PINS.pca9685, { [`PWM${i}`]: `Channel ${i} signal: to the servo’s orange wire.`, [`V+${i}`]: `Channel ${i} servo + (red wire).`, [`GND${i}`]: `Channel ${i} servo − (brown wire).` });
PINS.power_rail = {};
for (let i = 1; i <= 8; i++) Object.assign(PINS.power_rail, { [`V${i}`]: 'Supply bus: all eight V terminals are joined.', [`G${i}`]: 'Ground bus: all eight G terminals are joined.' });

// connector style of each pin on the drawing: pin header (default), screw terminal, wire lead or solder pad
const CONN = {
  l298n: { OUT1: 'screw', OUT2: 'screw', OUT3: 'screw', OUT4: 'screw', '12V': 'screw', GND: 'screw', '5V': 'screw' },
  relay_1ch: { COM: 'screw', NO: 'screw', NC: 'screw' }, mosfet_irf520: { VIN: 'screw', GNDP: 'screw', 'V+': 'screw', 'V-': 'screw' },
  pca9685: { 'TV+': 'screw', TGND: 'screw' }, acs712: { 'IP+': 'screw', 'IP-': 'screw' }, ina219: { 'VIN+': 'screw', 'VIN-': 'screw' },
  power_rail: '*screw', psu_5v: '*screw', bench_psu: '*screw', lm2596: '*pad', mt3608: '*pad', tp4056: '*pad', power_switch: '*pad',
  stepper_28byj48: '*wire', stepper_nema17: '*wire', load_cell: '*wire', ds18b20: '*wire', ubec: '*wire', pump_5v: '*wire', motor_tt: '*wire',
  battery_9v: '*wire', battery_aa4: '*wire', cell_18650: '*wire', pack_18650_2s: '*wire', lipo_2s: '*wire', lipo_3s: '*wire',
  servo_sg90: '*wire', servo_mg90s: '*wire', servo_mg996r: '*wire', servo_ds3218: '*wire', servo_fs90r: '*wire', motor_n20: '*pad', motor_130: '*pad',
};
const WIRE_COL = { brown: '#7b4a22', red: '#d8322a', orange: '#ef7d22', black: '#2a2a2a', green: '#2f9e46', blue: '#2f6ed8', yellow: '#f1d12f', white: '#ececec', pink: '#f28fb8' };
function wireColor(p) {
  const w = (p.label.match(/\b(brown|red|orange|black|green|blue|yellow|white|pink)\b/i) || [])[1];
  if (w) return WIRE_COL[w.toLowerCase()];
  return p.kind === 'gnd' || /-$/.test(p.id) ? WIRE_COL.black : p.kind === 'pwr' || /\+$/.test(p.id) ? WIRE_COL.red : '#c8ccd0';
}

const MOD_NOTES = {
  l298n: ['Bipolar H-bridges drop about 2 V: a 6 V supply gives the motors only about 4 V.', 'Join the L298N GND to the board GND or the inputs do nothing.'],
  tb6612fng: ['MOSFET outputs drop almost nothing: a better choice than the L298N for small motors.'],
  a4988: ['Set the current limit with the trimmer before connecting the motor. Never unplug the motor while powered: it kills the driver.'],
  drv8825: ['Set the current limit with the trimmer before connecting the motor. Never unplug the motor while powered: it kills the driver.'],
  pca9685: ['The board’s VCC powers only the chip: servos need their own 5–6 V supply on the V+ terminal, with a big capacitor (470–1000 µF).'],
  hcsr04: ['On a 3.3 V board, divide ECHO with 1 kΩ / 2 kΩ: its 5 V HIGH can damage the input.'],
  relay_1ch: ['Switching mains is dangerous: keep the high-voltage side enclosed and away from your circuit.'],
  hc05: ['Its RXD is 3.3 V: from a 5 V board’s TX use a 1 kΩ / 2 kΩ divider. TXD → board RX works directly.'],
  ws2812_strip: ['Put a 470–1000 µF capacitor across 5V and GND at the strip, and a resistor in the data line.'],
  breadboard_half: ['Each column of five holes (a–e or f–j) is one connection; the gap in the middle separates the two halves.',
    'The long + and − rails run along the top and bottom edges. Put chips across the middle gap so each leg gets its own column.'],
};

// ---------- assembly ----------
const nameOf = p => {
  const n = p.label.length <= 8 && !/[ (]/.test(p.label) ? p.label : p.id;
  return n.replace(/-$/, '−');
};

function genericDesc(m, p) {
  const id = p.id.toUpperCase();
  if (p.kind === 'gnd') return GND;
  if (id === 'SDA' || id === 'SCL') return `I2C ${id === 'SDA' ? 'data' : 'clock'}: to the board’s ${id} pin${m.props?.address ? `. Address ${hex(m.props.address)}` : ''}.`;
  return {
    pwr: 'Power input: see the description for the voltage range.', io: 'Signal pin.', an: 'Analog signal: read it with analogRead().', pwm: 'PWM signal.',
    uart: 'Serial line.', spi: 'SPI line.', in: 'Input: driven by the microcontroller.', out: 'Output: read it with a microcontroller input.',
    mot: 'Motor or load terminal.', ctl: 'Control pin.', nc: 'Not connected: leave it unconnected.', i2c: 'I2C line.',
  }[p.kind];
}

const KIT_PART = {
  BASE: 'Base servo', SHOULDER: 'Shoulder servo', ELBOW: 'Elbow servo', WRIST: 'Wrist servo', ROLL: 'Wrist-roll servo', GRIP: 'Gripper servo', PAN: 'Pan servo', TILT: 'Tilt servo',
  ML: 'Left motor', MR: 'Right motor', FL: 'Front-left motor', RL: 'Rear-left motor', FR: 'Front-right motor', RR: 'Rear-right motor', MOT: 'Stepper motor',
  US: 'Ultrasonic sensor', LSL: 'Left line sensor', LSC: 'Centre line sensor', LSR: 'Right line sensor', IMU: 'IMU', MIN: 'Min end switch', MAX: 'Max end switch',
};
// a kit pin is the pin of one of its sub-devices (or of several, e.g. the shared line-sensor supply)
function kitDesc(m, p, props) {
  const hits = m.subs({ ...m.props, ...props }).map(s => [s, Object.keys(s.map).find(k => s.map[k] === p.id)]).filter(([, k]) => k != null);
  if (!hits.length) return 'Not fitted with the current options.';
  const [s, from] = hits[0], sm = MODULE[s.type], short = sm.name.replace(/\s*\(.*\)$/, '');
  const who = hits.length > 1 ? `Shared by ${hits.length} × ${short}` : `${KIT_PART[s.key] || s.key} (${short})`;
  return `${who} — ${PINS[s.type]?.[from] || genericDesc(sm, sm.pinMap[from])}`;
}

// caption for a kit's connector: which sub-device(s) its pins belong to
function kitHeaderLabel(m, h, props) {
  const subs = m.subs({ ...m.props, ...props });
  const keys = [...new Set(h.pins.flatMap(id => subs.filter(s => Object.values(s.map).includes(id)).map(s => s.key)))];
  if (!keys.length) return 'Not fitted';
  if (keys.length > 1 && keys.every(k => k.startsWith('LS'))) return 'Line sensors';
  const names = keys.map(k => KIT_PART[k] || k);
  if (names.length > 1 && names.every(n => n.endsWith(' motor'))) return names.map(n => n.replace(' motor', '')).join(' + ') + ' motors';
  return names.join(' + ');
}

function breadboardDesc(id) {
  const rail = id.match(/^([TB])([PN])(\d+)$/);
  if (rail) return `${rail[1] === 'T' ? 'Top' : 'Bottom'} ${rail[2] === 'P' ? '+' : '−'} rail, hole ${rail[3]}: all 25 holes of this rail are joined.`;
  const [, r, c] = id.match(/^([a-j])(\d+)$/);
  const half = 'abcde'.includes(r) ? 'abcde' : 'fghij';
  return `Row ${r}, column ${c}: joined to ${half[0]}${c}–${half[4]}${c} (this column, this side of the gap).`;
}

// Pinout of a Robotics Lab module, or null for an unknown type.
export function modulePinout(type, props = {}) {
  const m = MODULE[type];
  if (!m) return null;
  const board = BOARD[type], bb = type === 'breadboard_half';
  const headers = (m.headers || []).map(h => ({ side: h.side, pins: h.pins.slice(), ...(m.kit ? { label: kitHeaderLabel(m, h, props) } : {}) }));
  // physical numbering: header walk order (Pico: its printed pins 1–40, counter-clockwise from GP0)
  const order = [];
  headers.forEach((h, hi) => h.pins.forEach((id, i) => order.push([id, board?.physical && hi === 1 ? 40 - i : null])));
  for (const p of m.pins) if (!order.some(o => o[0] === p.id)) order.push([p.id, null]);
  const conn = CONN[type];
  const pins = order.map(([id, phys], i) => {
    const mp = m.pinMap[id];
    const pin = { n: phys ?? i + 1, id, name: board ? (/^\d/.test(mp.label) ? id : mp.label.split(' ')[0]) : nameOf(mp), label: mp.label, kind: MANIFEST_KIND[mp.kind] || 'io', fn: [] };
    if (board) Object.assign(pin, board.fn(id));
    else if (bb) pin.desc = breadboardDesc(id);
    else if (m.kit) pin.desc = kitDesc(m, mp, props);
    else pin.desc = PINS[type]?.[id] || genericDesc(m, mp);
    if (!pin.desc) pin.desc = genericDesc(m, mp);
    const style = typeof conn === 'string' ? conn.slice(1) : conn?.[id];
    if (style) pin.conn = style;
    if (style === 'wire') pin.wire = wireColor(mp);
    return pin;
  });
  pins.sort((a, b) => a.n - b.n);
  const subs = m.kit ? m.subs({ ...m.props, ...props }) : [];
  const counts = {};
  for (const s of subs) counts[MODULE[s.type].name] = (counts[MODULE[s.type].name] || 0) + 1;
  return {
    source: 'module', type, props: { ...(m.props || {}), ...props }, title: m.name, group: m.group,
    subtitle: `${m.group}${board ? ` · ${board.chip}` : ''} · ${m.pins.length} pins`,
    desc: m.desc, package: board ? 'board' : bb ? 'breadboard' : 'module', symbol: bb ? 'breadboard' : 'block',
    pins, headers, size: m.size.slice(), orient: m.orient || '', internal: (m.internal || []).map(g => g.slice()),
    kit: !!m.kit, mcu: !!m.mcu,
    draw: board ? { pcb: board.pcb, chip: board.chip, usb: board.usb, jack: !!board.jack, antenna: board.antenna || null, layout: board.layout || {} } : {},
    notes: [...(board?.notes || []), ...(MOD_NOTES[type] || []), ...(subs.length ? [`Contains: ${Object.entries(counts).map(([n, c]) => `${c} × ${n}`).join(', ')}.`] : [])],
  };
}
