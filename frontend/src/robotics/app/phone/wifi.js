// Phone — what the phone remembers, like a real phone: the Wi‑Fi networks it joined (with their passwords), the one it
// was on last, and the Bluetooth devices it paired with. The simulated phone (sim/net/phone.js) keeps them and joins a
// known network by itself whenever the simulation runs and that network is in range; the lab saves them in the project
// (project.phone.settings, through robo.setPhoneConfig), and a design load or a page reload gives them back to the phone.
// Leaving a network by hand stops the auto-join until the user joins one again.
import { appConfig } from './config.js';

const sortKeys = o => Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Save what the phone remembers in the project when it differs from what is saved there. → true when it saved. */
export function rememberPhone(net, robo) {
  const mem = net?.phone?.memory?.();
  if (!mem || !robo?.project) return false;
  const s = appConfig(robo.project.phone, 'settings');
  const next = { known: mem.known, lastWifi: mem.lastWifi, paired: mem.paired };
  if (same(sortKeys(s.known), sortKeys(next.known)) && s.lastWifi === next.lastWifi && same(sortKeys(s.paired), sortKeys(next.paired))) return false;
  robo.setPhoneConfig({ settings: { ...s, ...next } });
  return true;
}

/**
 * Keep a controller's phone memory saved from now on (for the life of the page), whether the phone is shown or not.
 * The lab's phone module calls it when it loads (soon after the lab opens), and the phone UI for its own controller.
 */
const watched = new WeakSet();
export function watchPhoneMemory(robo) {
  const net = robo?.sim?.net;
  if (!net || watched.has(robo)) return;
  watched.add(robo);
  const sync = () => { rememberPhone(net, robo); };
  net.on('change', sync);
  robo.on?.('project', sync);
  sync();
}

/** Join from Settings: the phone remembers the network (and its password) when it works. */
export async function joinWifi(net, robo, ssid, password) {
  const res = await net.phone.wifi.join(ssid, password);
  if (res.ok) rememberPhone(net, robo);
  return res;
}

/** Disconnect by hand: no auto-join until the user joins a network again. */
export function leaveWifi(net) {
  net.phone.wifi.leave();
}

/** Forget a network: its password goes, and the phone leaves it if it is on it. */
export function forgetWifi(net, robo, ssid) {
  net.phone.wifi.forget(ssid);
  rememberPhone(net, robo);
}

/** The text for the phone's Wi‑Fi state: "LabNet", "Joining LabNet…" or "Wi‑Fi not connected". */
export function wifiSummary(status) {
  if (status?.connected) return { title: status.ssid, sub: `IP ${status.ip}`, ok: true };
  if (status?.connecting) return { title: status.joining ? `Joining ${status.joining}…` : 'Joining Wi‑Fi…', sub: 'Getting an address', busy: true };
  return { title: 'Wi‑Fi not connected', sub: 'Tap to join a network', ok: false };
}
