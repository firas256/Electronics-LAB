// Robotics Lab — MODULE_VIEWS: three.js views of every board and module that is not an actuator or a robot kit
// (CONTRACTS §9; actuators and kits live in kits.js). Each entry is (dev, ctx) → view.
//
// Readings of the contract made here (R-models-modules):
//   - Header pins stand up (tip 8.5 mm above the board) or, where the real module has a right-angle header, point out
//     over the board edge; the attach point is the pin tip, female headers (Uno, Mega) attach at the socket top, screw
//     terminals at the screw head, solder pads on the pad, bare through-hole parts at the foot of each leg.
//   - Clickable parts carry userData { control, key, … } on the object and all its meshes (see modules-sensors.js for
//     the list). `prop: true` means the key is a module prop (jumpers, current-limit trimmer, bench supply knobs) rather
//     than an env value. Reset buttons carry { control: 'button', key: 'reset', action: 'reset' }.
//   - view.update(dev, dt) returns true when a part moved (knob, lever, relay armature), a hint for shadow maps.
//   - ctx.envMap is not used: materials are PBR and pick up scene.environment.
import { ViewBuilder } from './materials.js';
import { defaultProps } from '../manifest.js';
import { BOARD_VIEWS } from './modules-boards.js';
import { DRIVER_VIEWS } from './modules-drivers.js';
import { SENSOR_VIEWS, INPUT_VIEWS } from './modules-sensors.js';
import { DISPLAY_VIEWS } from './modules-displays.js';
import { POWER_VIEWS, BASIC_VIEWS, WIRING_VIEWS } from './modules-power.js';
import { COMMS_VIEWS } from './modules-comms.js';

const DEFS = {
  ...BOARD_VIEWS, ...DRIVER_VIEWS, ...SENSOR_VIEWS, ...INPUT_VIEWS, ...DISPLAY_VIEWS, ...POWER_VIEWS, ...COMMS_VIEWS, ...BASIC_VIEWS,
  ...WIRING_VIEWS,
};

// Build a view from a definition { build(b, props), key?(props) }. The merged static geometry is cached per type and
// per the props that change it (def.key), so twenty identical modules share one set of buffers.
export function buildView(def, dev, ctx = {}) {
  const P = { ...defaultProps(dev.type), ...(dev.props || {}) };
  const b = new ViewBuilder(dev, ctx, `${dev.type}:${def.key ? def.key(P) : ''}`);
  def.build(b, b.P);
  const view = b.finish();
  view.update(dev, 0);
  return view;
}

export const MODULE_VIEWS = Object.fromEntries(Object.entries(DEFS).map(([type, def]) => [type, (dev, ctx) => buildView(def, dev, ctx)]));
