// Robotics Lab — createModuleView(dev, ctx): the one entry point for module views (CONTRACTS §9).
// Kits and actuators come from kits.js, every other module from modules.js; anything without a view yet gets a
// labelled box of the right size with its header pins in manifest order, so wiring still works.
import { KIT_VIEWS } from './kits.js';
import { MODULE_VIEWS } from './modules.js';
import { ViewBuilder, M, PITCH, crow, maleHeader, sticker, rbox } from './materials.js';

export { MODULE_VIEWS, KIT_VIEWS };

const GROUP_COLOR = {
  Boards: '#1b4d9e', 'Servos & motors': '#2a2c30', 'Motor drivers': '#a8222b', Sensors: '#1b4d9e', Input: '#2a2c30',
  'Displays & LEDs': '#17191c', Power: '#3a3d42', Communication: '#1b4d9e', 'Basic parts': '#6b5a3a', Wiring: '#e9e7e1', 'Robot kits': '#3a3d42',
};

// Labelled box with the header pins of the manifest (pins on no header are spread along the top face).
export function fallbackView(dev, ctx = {}) {
  const b = new ViewBuilder(dev, ctx, null), def = b.def;
  const [w, d, h] = def?.size || [20, 20, 5], hh = Math.max(1.6, Math.min(h, 12));
  const col = GROUP_COLOR[def?.group] || '#3a3d42';
  b.add(rbox(w, hh, d, Math.min(1, w / 8, d / 8)), M.plastic(col, 0.55), 0, 0, 0);
  sticker(b, `fallback:${dev.type}`, w * 0.9, d * 0.9, 0, hh + 0.02, 0, p => {
    p.text(def?.name || dev.type, 0, 0, Math.max(1.2, Math.min(w, d) / 9), { weight: 700, color: def?.group === 'Wiring' ? '#202124' : '#f2f1ec' });
  }, { transparent: true });
  b.top = hh;
  const placed = new Set();
  for (const hd of def?.headers || []) {
    const { side, pins } = hd, n = pins.length;
    const along = side === 'top' || side === 'bottom' ? 'x' : 'z';
    const off = along === 'x' ? (side === 'top' ? -d / 2 + 1.5 : d / 2 - 1.5) : side === 'left' ? -w / 2 + 1.5 : w / 2 - 1.5;
    const list = along === 'x' ? crow(b, pins, 0, off, 'x', Math.min(PITCH, (w - 2) / Math.max(1, n))) : crow(b, pins, off, 0, 'z', Math.min(PITCH, (d - 2) / Math.max(1, n)));
    maleHeader(b, list);
    for (const id of pins) placed.add(id);
  }
  const rest = (def?.pins || []).filter(p => !placed.has(p.id));
  rest.forEach((p, k) => b.pin(p.id, -w / 2 + ((k + 0.5) * w) / rest.length, hh, 0));
  return b.finish();
}

export function createModuleView(dev, ctx = {}) {
  const make = KIT_VIEWS[dev.type] || MODULE_VIEWS[dev.type];
  return make ? make(dev, ctx || {}) : fallbackView(dev, ctx || {});
}

// true when the type has a real view (not the fallback box)
export const hasView = type => !!(KIT_VIEWS[type] || MODULE_VIEWS[type]);
