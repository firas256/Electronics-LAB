// Robotics Lab — built-in example projects (APP.md "Examples (C)"), easiest first. Each entry:
//   { id, title, blurb, level: 'starter' | 'intermediate' | 'advanced', tags, project }
// where project is a complete CONTRACTS §1 project. tests/robotics-examples.test.mjs runs every one of them headless.
// The wireless examples (Bluetooth car, Wi-Fi dashboards, ESP-NOW) live in ./wireless.js.
import { BLINK_EXAMPLE, SWEEP_EXAMPLE, KNOB_EXAMPLE } from './basics.js';
import ARM4_EXAMPLE from './arm4.js';
import ARM6_EXAMPLE from './arm6.js';
import { AVOIDER_EXAMPLE, FOLLOWER_EXAMPLE } from './cars.js';
import BALANCE_EXAMPLE from './balance.js';
import { TILT_EXAMPLE, WEATHER_EXAMPLE, SCALE_EXAMPLE } from './instruments.js';
import { STEPPER_EXAMPLE, STAGE_EXAMPLE } from './steppers.js';
import { RING_EXAMPLE, PAN_TILT_EXAMPLE, MENU_EXAMPLE } from './gadgets.js';
import { THERMOSTAT_EXAMPLE, GIMBAL_EXAMPLE } from './control.js';

export const EXAMPLES = [
  BLINK_EXAMPLE,
  SWEEP_EXAMPLE,
  KNOB_EXAMPLE,
  RING_EXAMPLE,
  STEPPER_EXAMPLE,
  PAN_TILT_EXAMPLE,
  WEATHER_EXAMPLE,
  SCALE_EXAMPLE,
  TILT_EXAMPLE,
  THERMOSTAT_EXAMPLE,
  MENU_EXAMPLE,
  GIMBAL_EXAMPLE,
  AVOIDER_EXAMPLE,
  FOLLOWER_EXAMPLE,
  ARM4_EXAMPLE,
  STAGE_EXAMPLE,
  ARM6_EXAMPLE,
  BALANCE_EXAMPLE,
];
