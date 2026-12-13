// Phone — what the Controller, Sliders and Tilt apps send. Pure functions, tested in Node.
//
// Controller presets
// - "RC car": the convention most Bluetooth RC-car tutorials use. One character when a direction is pressed —
//   F forward, B back, L left, R right, G forward-left, I forward-right, H back-left, J back-right — and S when it is
//   released. Buttons: W/w front lights, U/u back lights, V/v horn, X/x extra, and the speed digits 0…9 / q (100 %).
// - "Joystick": "X:<-100..100>,Y:<-100..100>\n" 20 times a second while the stick is off centre, and once more at
//   X:0,Y:0 when it is let go. Up and right are positive.
// - "Custom": any message per direction/button, a joystick template with {x} {y} (scaled to ±range) or {l} {r}
//   (tank-drive mix for the left and right motors), and an optional repeat while a direction is held.
// Messages are stored with real control characters ("F", "X:{x},Y:{y}\n"); the editors show them escaped.

export const DIRS = ['F', 'B', 'L', 'R', 'FL', 'FR', 'BL', 'BR'];
export const DIR_NAMES = { F: 'Forward', B: 'Back', L: 'Left', R: 'Right', FL: 'Forward left', FR: 'Forward right', BL: 'Back left', BR: 'Back right' };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Direction of a stick/pad vector (x right, y up, both −1…1) in 8 sectors, or null inside the dead zone. */
export function dirFromVector(x, y, dead = 0.35) {
  if (Math.hypot(x, y) < dead) return null;
  const a = (Math.atan2(y, x) * 180) / Math.PI;                 // 0 = right, 90 = up
  const s = Math.round(((a + 360) % 360) / 45) % 8;
  return ['R', 'FR', 'F', 'FL', 'L', 'BL', 'B', 'BR'][s];
}

/** Direction from held arrow/WASD keys: { up, down, left, right } booleans. */
export function dirFromKeys(k) {
  const y = (k.up ? 1 : 0) - (k.down ? 1 : 0), x = (k.right ? 1 : 0) - (k.left ? 1 : 0);
  return dirFromVector(x, y, 0.5);
}

/** Tank-drive mix: stick (x, y in −1…1) → left/right motor commands in −1…1. */
export function mixTank(x, y) {
  let l = y + x, r = y - x;
  const m = Math.max(1, Math.abs(l), Math.abs(r));
  return { l: l / m, r: r / m };
}

/** Fill a joystick template: {x} {y} {l} {r} scaled to ±range and rounded. */
export function joyMessage(template, x, y, range = 100) {
  const s = v => String(Math.round(clamp(v, -1, 1) * range) || 0);
  const t = mixTank(x, y);
  return String(template).replace(/\{(x|y|l|r)\}/g, (_, k) => s({ x, y, l: t.l, r: t.r }[k]));
}

const RC_DIRS = { F: 'F', B: 'B', L: 'L', R: 'R', FL: 'G', FR: 'I', BL: 'H', BR: 'J' };

export const CONTROLLER_PRESETS = {
  rc: {
    preset: 'rc', name: 'RC car', pad: 'dpad', dirs: RC_DIRS, stop: 'S', repeatMs: 0,
    joy: { template: 'X:{x},Y:{y}\n', range: 100, hz: 20 },
    buttons: [
      { label: 'Lights', press: 'W', release: 'w', toggle: true },
      { label: 'Rear', press: 'U', release: 'u', toggle: true },
      { label: 'Horn', press: 'V', release: 'v', toggle: false },
      { label: 'Extra', press: 'X', release: 'x', toggle: true },
      { label: 'Slow', press: '3', release: '', toggle: false },
      { label: 'Fast', press: 'q', release: '', toggle: false },
    ],
  },
  joystick: {
    preset: 'joystick', name: 'Joystick', pad: 'joystick', dirs: RC_DIRS, stop: 'S', repeatMs: 0,
    joy: { template: 'X:{x},Y:{y}\n', range: 100, hz: 20 },
    buttons: [1, 2, 3, 4, 5, 6].map(n => ({ label: String(n), press: `B${n}:1\n`, release: `B${n}:0\n`, toggle: false })),
  },
};
export const PRESET_LIST = [
  { id: 'rc', label: 'RC car' },
  { id: 'joystick', label: 'Joystick' },
  { id: 'custom', label: 'Custom' },
];

/** Normalise a saved controller config (missing or broken fields fall back to the preset). */
export function controllerConfig(saved) {
  const preset = saved?.preset === 'custom' ? 'custom' : CONTROLLER_PRESETS[saved?.preset] ? saved.preset : 'rc';
  const src = preset === 'custom' ? saved : CONTROLLER_PRESETS[preset];   // presets are fixed: only "custom" keeps edits
  const buttons = Array.from({ length: 6 }, (_, i) => ({ ...CONTROLLER_PRESETS.rc.buttons[i], ...(src.buttons?.[i] || {}) }));
  return {
    preset,
    pad: src.pad === 'joystick' ? 'joystick' : 'dpad',
    dirs: Object.fromEntries(DIRS.map(d => [d, typeof src.dirs?.[d] === 'string' ? src.dirs[d] : RC_DIRS[d]])),
    stop: typeof src.stop === 'string' ? src.stop : 'S',
    repeatMs: [0, 100, 250, 500].includes(src.repeatMs) ? src.repeatMs : 0,
    joy: {
      template: typeof src.joy?.template === 'string' ? src.joy.template : 'X:{x},Y:{y}\n',
      range: [100, 127, 255, 1023].includes(src.joy?.range) ? src.joy.range : 100,
      hz: [5, 10, 20, 50].includes(src.joy?.hz) ? src.joy.hz : 20,
    },
    buttons: buttons.map(b => ({ label: String(b.label || '').slice(0, 8), press: String(b.press ?? ''), release: String(b.release ?? ''), toggle: !!b.toggle })),
  };
}

/** Start a custom mapping from whatever is on screen now. */
export const toCustom = cfg => ({ ...controllerConfig(cfg), preset: 'custom' });

/** Message for a direction (null = released → stop). */
export const dirMessage = (cfg, dir) => (dir ? cfg.dirs[dir] ?? '' : cfg.stop);

/** Message for a button: toggles alternate press/release on each tap. */
export function buttonMessage(btn, phase, wasOn = false) {
  if (btn.toggle) return phase === 'down' ? (wasOn ? btn.release : btn.press) : '';
  return phase === 'down' ? btn.press : btn.release;
}

// ---------------------------------------------------------------------------------------------------------------
// Sliders: "<key><value>\n" (e.g. B90) or JSON {"b":90}\n — JSON keys are the slider key in lower case.

export const SLIDER_PRESETS = {
  arm_4dof: {
    name: '4-axis arm',
    sliders: [
      { name: 'Base', key: 'B', min: 0, max: 180, value: 90 },
      { name: 'Shoulder', key: 'S', min: 0, max: 180, value: 90 },
      { name: 'Elbow', key: 'E', min: 0, max: 180, value: 90 },
      { name: 'Gripper', key: 'G', min: 30, max: 120, value: 60 },
    ],
  },
  arm_6dof: {
    name: '6-axis arm',
    sliders: [
      { name: 'Base', key: 'B', min: 0, max: 180, value: 90 },
      { name: 'Shoulder', key: 'S', min: 0, max: 180, value: 90 },
      { name: 'Elbow', key: 'E', min: 0, max: 180, value: 90 },
      { name: 'Wrist', key: 'W', min: 0, max: 180, value: 90 },
      { name: 'Roll', key: 'R', min: 0, max: 180, value: 90 },
      { name: 'Gripper', key: 'G', min: 30, max: 120, value: 60 },
    ],
  },
  pan_tilt: {
    name: 'Pan-tilt',
    sliders: [
      { name: 'Pan', key: 'P', min: 0, max: 180, value: 90 },
      { name: 'Tilt', key: 'T', min: 0, max: 180, value: 90 },
    ],
  },
};

export const MAX_SLIDERS = 6;

const num = (v, d) => (Number.isFinite(+v) && v !== '' && v !== null ? +v : d);

/** Normalise one slider: key = letters/digits/_ (1–8), min < max, value inside. */
export function cleanSlider(s, i = 0) {
  const name = String(s?.name ?? `Slider ${i + 1}`).slice(0, 16) || `Slider ${i + 1}`;
  const key = String(s?.key ?? '').replace(/[^\w]/g, '').slice(0, 8) || String.fromCharCode(65 + i);
  let min = Math.round(num(s?.min, 0)), max = Math.round(num(s?.max, 180));
  if (min > max) [min, max] = [max, min];
  if (min === max) max = min + 1;
  const value = clamp(Math.round(num(s?.value, (min + max) / 2)), min, max);
  return { name, key, min, max, value };
}

export function slidersConfig(saved) {
  const preset = SLIDER_PRESETS[saved?.preset] ? saved.preset : saved?.preset === 'custom' ? 'custom' : 'arm_4dof';
  const list = Array.isArray(saved?.sliders) && saved.sliders.length ? saved.sliders : SLIDER_PRESETS[preset === 'custom' ? 'arm_4dof' : preset].sliders;
  return {
    preset,
    format: saved?.format === 'json' ? 'json' : 'label',
    newline: saved?.newline !== false,
    live: saved?.live !== false,
    sliders: list.slice(0, MAX_SLIDERS).map(cleanSlider),
  };
}

/** One slider's message. */
export function sliderMessage(cfg, s, value = s.value) {
  const nl = cfg.newline ? '\n' : '';
  if (cfg.format === 'json') return `{${JSON.stringify(s.key.toLowerCase())}:${Math.round(value)}}${nl}`;
  return `${s.key}${Math.round(value)}${nl}`;
}

/**
 * The line under the sliders. A slider app cannot read where the robot is: the sliders show what was last sent, and a
 * robot that restarted (Reset, a new upload, Stop and Run) is back at its sketch's start angles. "Send all" puts it
 * back where the sliders are. fresh = a link is open but nothing was sent over it yet (it just connected).
 */
export function slidersHint({ linked = false, fresh = false } = {}) {
  if (linked && fresh) return { warn: true, text: 'Just connected: the robot may not match the sliders. Tap Send all.' };
  return { warn: false, text: 'The sliders show what you last sent, not where the robot is. After a restart, tap Send all.' };
}

/** Every slider at once ("Send all"). */
export function slidersAllMessage(cfg) {
  if (cfg.format === 'json') {
    const o = {};
    for (const s of cfg.sliders) o[s.key.toLowerCase()] = Math.round(s.value);
    return JSON.stringify(o) + (cfg.newline ? '\n' : '');
  }
  return cfg.sliders.map(s => sliderMessage(cfg, s)).join(cfg.newline ? '' : ' ');
}

// ---------------------------------------------------------------------------------------------------------------
// Tilt: pitch forward (top edge away from you) drives forward, roll right turns right. ±maxDeg = full scale.

const TILT_MAX = 45;

/** pitch/roll in degrees → stick vector (x right, y forward), −1…1. */
export function tiltToVector(pitch, roll, maxDeg = TILT_MAX) {
  return { x: clamp(roll / maxDeg, -1, 1), y: clamp(pitch / maxDeg, -1, 1) };
}

export function tiltConfig(saved) {
  return {
    mode: ['rc', 'joystick', 'custom'].includes(saved?.mode) ? saved.mode : 'rc',
    template: typeof saved?.template === 'string' ? saved.template : 'X:{x},Y:{y}\n',
    range: [100, 127, 255, 1023].includes(saved?.range) ? saved.range : 100,
    maxDeg: [20, 30, 45, 60].includes(saved?.maxDeg) ? saved.maxDeg : TILT_MAX,
    hold: !!saved?.hold,
  };
}

/** What Tilt sends for an angle: RC chars on a direction change, or a joystick/custom line every tick. */
export function tiltMessage(cfg, pitch, roll) {
  const v = tiltToVector(pitch, roll, cfg.maxDeg);
  if (cfg.mode === 'rc') return dirMessage(CONTROLLER_PRESETS.rc, dirFromVector(v.x, v.y, 0.3));
  return joyMessage(cfg.mode === 'custom' ? cfg.template : 'X:{x},Y:{y}\n', v.x, v.y, cfg.mode === 'custom' ? cfg.range : 100);
}
