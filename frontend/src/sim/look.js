// Shared visual constants used by the 3D renderer and the UI.
export const WIRECOL = { red: '#e0392b', black: '#26272b', blue: '#2b6fe0', green: '#2aa34a', yellow: '#f2c418', orange: '#f07c1d', white: '#eceff2', purple: '#8a4fd6' };

const BAND = ['#1a1a1a', '#7a4a1e', '#d32f2f', '#f57c00', '#f9d71c', '#2e9a3e', '#2a62d1', '#8e3fbf', '#8d8d8d', '#f4f4f4'];
const GOLD = '#c9a23a', SILVER = '#b8bcc2';
// four-band colour code for a resistance in ohms: [digit1, digit2, multiplier, tolerance]
export function resBands(R) {
  const e = Math.floor(Math.log10(R) + 1e-9) - 1;
  const d = Math.round(R / 10 ** e);
  const d1 = Math.floor(d / 10) % 10, d2 = d % 10;
  const mul = e >= 0 ? BAND[e] : e === -1 ? GOLD : SILVER;
  return [BAND[d1], BAND[d2], mul, GOLD];
}
// LED current (A) → perceived brightness 0..1.15 (log scale, 30 µA dim to 20 mA full)
export function bright(I) {
  if (I < 3e-5) return 0;
  return Math.min(1.15, Math.max(0, (Math.log10(I) - Math.log10(3e-5)) / (Math.log10(0.02) - Math.log10(3e-5))));
}
// electrolytic can radius in grid units for a capacitance
export function elcapR(C) {
  const mm = C <= 10e-6 ? 5 : C <= 100e-6 ? 6.3 : C <= 220e-6 ? 8 : 10;
  return mm / 2 / 2.54;
}
// filament temperature (K) → RGB 0..255
export function filamentRGB(T) {
  const k = Math.min(1, Math.max(0, (T - 900) / 2000));
  return [255, 90 + 150 * k, 20 + 160 * k * k];
}
// ceramic capacitor 3-digit code (e.g. 104 for 100 nF)
export function capCode(C) {
  const pf = Math.round(C * 1e12);
  if (pf < 100) return String(pf);
  const e = Math.floor(Math.log10(pf)) - 1;
  return `${Math.round(pf / 10 ** e)}${e}`;
}
