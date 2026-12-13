// Robotics Lab — device models (R-sim-dev): electrical, protocol and display behaviour of every non-board module.
// DEVICES[type] follows CONTRACTS.md §7. ENV describes the env keys each model reads, for the inspector's controls.
import { ACTUATORS } from './actuators.js';
import { DRIVERS } from './drivers.js';
import { I2C_DEVICES } from './i2c.js';
import { DISPLAYS } from './displays.js';
import { SENSORS } from './sensors.js';
import { INPUTS } from './input.js';
import { POWER } from './power.js';
import { COMMS } from './comms.js';
import { BASIC } from './basic.js';
import { KITS } from './kits.js';

// The simulator calls init() again on the existing device for a power cycle (sim.reset) and after a repair. Every
// init therefore starts from a clean state, keeping only what survives switching off: the battery charge, the
// per-part random seed and calibration, and — while the part is still damaged — the damage itself.
const SURVIVES = ['_seed', 'soc', 'charge', 'zero', 'factory', 'bias'];
const DAMAGE = ['dead', 'shorted', 'bent', 'burnt'];      // burnt: the RGB module's dies, one by one
function freshInit(model) {
  const init = model.init;
  return {
    ...model,
    init(dev, ctx) {
      const st = dev.state || {}, keep = {};
      for (const k of dev.status?.damaged ? [...SURVIVES, ...DAMAGE] : SURVIVES) if (k in st) keep[k] = st[k];
      dev.state = keep;
      init?.(dev, ctx);
    },
  };
}
const ALL = { ...ACTUATORS, ...DRIVERS, ...I2C_DEVICES, ...DISPLAYS, ...SENSORS, ...INPUTS, ...POWER, ...COMMS, ...BASIC, ...KITS };
export const DEVICES = Object.fromEntries(Object.entries(ALL).map(([type, m]) => [type, freshInit(m)]));

export { REMOTE_KEYS, KEYPAD } from './input.js';
export { dcConstants } from './actuators.js';
export { crc8 } from './sensors.js';

// env controls: { k, label, kind: 'number' | 'bool' | 'select' | 'button', min?, max?, step?, unit?, opts? }
const num = (k, label, min, max, step, unit) => ({ k, label, kind: 'number', min, max, step, unit });
const bool = (k, label) => ({ k, label, kind: 'bool' });
const trimmer = num('threshold', 'Trimmer (threshold)', 0, 1, 0.01);
const load = num('loadKgCm', 'Load on the shaft', 0, 30, 0.1, 'kg·cm');
const ACT = ['servo_sg90', 'servo_mg90s', 'servo_mg996r', 'servo_ds3218', 'servo_fs90r', 'motor_tt', 'motor_n20', 'motor_n20_enc', 'motor_130', 'stepper_28byj48', 'stepper_nema17'];
export const ENV = {
  ...Object.fromEntries(ACT.map(t => [t, [load]])),
  mpu6050: [num('ax', 'Acceleration X', -4, 4, 0.01, 'g'), num('ay', 'Acceleration Y', -4, 4, 0.01, 'g'), num('az', 'Acceleration Z', -4, 4, 0.01, 'g'),
    num('gx', 'Rotation X', -500, 500, 1, '°/s'), num('gy', 'Rotation Y', -500, 500, 1, '°/s'), num('gz', 'Rotation Z', -500, 500, 1, '°/s'), num('tempC', 'Temperature', -20, 60, 0.5, '°C')],
  bmp280: [num('tempC', 'Temperature', -40, 85, 0.1, '°C'), num('pressurePa', 'Pressure', 30000, 110000, 10, 'Pa')],
  vl53l0x: [num('distanceMm', 'Distance', 0, 2500, 1, 'mm')],
  hcsr04: [num('distanceMm', 'Distance (> 4000 = nothing)', 10, 4500, 1, 'mm'), num('tempC', 'Air temperature', -10, 45, 1, '°C')],
  ir_line: [num('reflect', 'Surface reflectance (0.06 black tape, 0.85 white)', 0, 1, 0.01), trimmer],
  ir_obstacle: [num('distanceMm', 'Object distance', 0, 2000, 5, 'mm'), num('reflect', 'Object reflectance', 0, 1, 0.05), trimmer],
  ldr_module: [num('lux', 'Light', 0, 20000, 1, 'lux'), trimmer],
  dht11: [num('tempC', 'Temperature', -10, 60, 0.5, '°C'), num('humidity', 'Humidity', 0, 100, 1, '%')],
  dht22: [num('tempC', 'Temperature', -40, 80, 0.1, '°C'), num('humidity', 'Humidity', 0, 100, 0.5, '%')],
  load_cell: [num('loadKg', 'Load', 0, 40, 0.01, 'kg')],
  hall_a3144: [num('fieldMt', 'Magnetic field (south pole +)', -100, 100, 1, 'mT')],
  pir: [bool('motion', 'Someone moving'), num('delayS', 'Hold-time trimmer', 3, 300, 1, 's')],
  touch_ttp223: [bool('touch', 'Finger on the pad')],
  tilt_sw520d: [num('tiltDeg', 'Tilt', 0, 180, 1, '°')],
  sound_ky038: [num('db', 'Sound level', 30, 110, 1, 'dB'), { k: 'clap', label: 'Clap', kind: 'button' }, trimmer],
  soil_moisture: [num('moisture', 'Soil moisture', 0, 1, 0.01), trimmer],
  water_level: [num('depthMm', 'Water depth', 0, 40, 1, 'mm')],
  mq2: [num('ppm', 'Gas (LPG / smoke)', 0, 10000, 10, 'ppm'), trimmer],
  flame: [num('flame', 'Flame IR level', 0, 1, 0.01), trimmer],
  ds18b20: [num('tempC', 'Temperature', -55, 125, 0.1, '°C')],
  lm35: [num('tempC', 'Temperature', 0, 150, 0.5, '°C')],
  fsr402: [num('forceN', 'Force', 0, 20, 0.1, 'N')],
  pot: [num('pos', 'Knob position', 0, 1, 0.001)],
  slide_pot: [num('pos', 'Slider position', 0, 1, 0.001)],
  joystick: [num('x', 'X', -1, 1, 0.01), num('y', 'Y', -1, 1, 0.01), bool('pressed', 'Button pressed')],
  pushbutton: [bool('pressed', 'Pressed')],
  toggle_switch: [{ k: 'side', label: 'Lever', kind: 'select', opts: ['A', 'B'] }],
  limit_switch: [bool('pressed', 'Lever pressed')],
  encoder_ky040: [num('position', 'Clicks turned (clockwise +)', -1000, 1000, 1), bool('pressed', 'Button pressed')],
  keypad_4x4: [{ k: 'key', label: 'Key held down', kind: 'select', opts: ['', '1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D'] }],
};
