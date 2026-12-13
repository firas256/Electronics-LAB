// Phone — the apps and their saved settings (project.phone, through robo.phoneConfig / robo.setPhoneConfig).
// project.phone = { settings, terminal, controller, sliders, browser, ble, tilt } — each key belongs to one app and
// is always normalised here, so an old or hand-edited project never breaks the phone.
import { controllerConfig, slidersConfig, tiltConfig } from './controls.js';
import { LINE_ENDINGS, VALUE_FORMATS } from './codec.js';
import { savedMemory } from '../../sim/net/phone.js';

export const APPS = [
  { id: 'settings', name: 'Settings', tint: '#5d6778' },
  { id: 'terminal', name: 'Terminal', tint: '#1f9d6a' },
  { id: 'controller', name: 'Controller', tint: '#e2573b' },
  { id: 'sliders', name: 'Sliders', tint: '#d79a1c' },
  { id: 'browser', name: 'Browser', tint: '#2f7fe0' },
  { id: 'ble', name: 'BLE Explorer', tint: '#7a5cf0' },
  { id: 'tilt', name: 'Tilt', tint: '#d2468f' },
];
export const APP_IDS = APPS.map(a => a.id);
export const appById = id => APPS.find(a => a.id === id);
/**
 * The order the phone keeps open apps in the page: always the home screen's order, never "most recent last".
 * Moving an app's element in the page reloads any iframe inside it, so a Browser page would start over (and look
 * as if it had navigated away) each time you came back to it from another app.
 */
export const stackOrder = opened => APPS.map(a => a.id).filter(id => opened.includes(id));

const DEFAULT_MACROS = [
  { label: 'Hello', text: 'hello\n' },
  { label: 'Status', text: '?\n' },
  { label: 'LED on', text: 'ON\n' },
  { label: 'LED off', text: 'OFF\n' },
  { label: 'Stop', text: 'S' },
  { label: 'AT', text: 'AT\r\n' },
];

const TERMINAL_MODES = [
  { id: 'bt', label: 'Classic', long: 'Bluetooth Classic (SPP)' },
  { id: 'ble', label: 'BLE UART', long: 'BLE UART' },
  { id: 'tcp', label: 'TCP', long: 'TCP over Wi‑Fi' },
  { id: 'udp', label: 'UDP', long: 'UDP over Wi‑Fi' },
];

const port = (v, d) => (Number.isInteger(+v) && +v > 0 && +v < 65536 ? +v : d);
const str = (v, d, max = 120) => (typeof v === 'string' ? v.slice(0, max) : d);

const NORMALISE = {
  // what the phone remembers (sim/net/phone.js savedMemory reads the same): known Wi‑Fi networks with their passwords,
  // the last one joined, and paired Bluetooth devices by address
  settings: s => {
    const m = savedMemory({ phone: { settings: s } });
    return { known: Object.fromEntries(m.known), lastWifi: m.lastWifi, paired: Object.fromEntries(m.paired) };
  },
  terminal: s => ({
    mode: TERMINAL_MODES.some(m => m.id === s?.mode) ? s.mode : 'bt',
    ending: LINE_ENDINGS.some(l => l.id === s?.ending) ? s.ending : 'lf',
    hex: !!s?.hex,
    stamps: s?.stamps !== false,
    macros: DEFAULT_MACROS.map((m, i) => ({ label: str(s?.macros?.[i]?.label, m.label, 10), text: str(s?.macros?.[i]?.text, m.text, 200) })),
    host: str(s?.host, '192.168.4.1', 64),
    port: port(s?.port, 23),
    udpPort: port(s?.udpPort, 4210),
    listenPort: port(s?.listenPort, 4210),
  }),
  controller: s => ({ ...controllerConfig(s), wsUrl: str(s?.wsUrl, 'ws://192.168.4.1:81/', 200) }),
  sliders: s => slidersConfig(s),
  browser: s => ({
    url: str(s?.url, '', 400),
    recent: Array.isArray(s?.recent) ? s.recent.filter(u => typeof u === 'string' && /^http:\/\//.test(u)).slice(0, 6).map(u => u.slice(0, 400)) : [],
  }),
  ble: s => ({ format: VALUE_FORMATS.some(f => f.id === s?.format) ? s.format : 'text' }),
  tilt: s => tiltConfig(s),
};

/** The saved settings of one app, with defaults for anything missing. */
export const appConfig = (phoneConfig, id) => NORMALISE[id](phoneConfig?.[id]);
