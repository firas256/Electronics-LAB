// Robotics Lab — unit conversions and number formatting shared by the sim, reports and the app.
// Internal units: mm, s, µs (MCU time), V, A, Ω, g, degrees. Torque for people: kg·cm (and N·m in reports).

export const G = 9.80665;                          // m/s²
export const KGCM_NM = G / 100;                    // 1 kg·cm = 0.0980665 N·m
export const kgcmToNm = kgcm => kgcm * KGCM_NM;
export const nmToKgcm = nm => nm / KGCM_NM;
export const degToRad = d => (d * Math.PI) / 180;
export const radToDeg = r => (r * 180) / Math.PI;
export const rpmToRadS = rpm => (rpm * 2 * Math.PI) / 60;
export const radSToRpm = w => (w * 60) / (2 * Math.PI);

// trims trailing zeros: 1.50 → "1.5", 2.00 → "2"
export const trim = (v, digits = 2) => String(+(+v).toFixed(digits));

const PFX = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n']];
// engineering format with SI prefix: fmtSI(0.0213, 'A') → "21.3 mA"
export function fmtSI(v, unit, digits = 3) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a < 1e-12) return `0 ${unit}`;
  for (const [m, p] of PFX) if (a >= m * 0.9995) return `${+(v / m).toPrecision(digits)} ${p}${unit}`;
  return `${+(v / 1e-9).toPrecision(digits)} n${unit}`;
}
export const fmtV = v => (Number.isFinite(v) ? `${trim(v, Math.abs(v) < 10 ? 2 : 1)} V` : '—');
export const fmtA = a => (!Number.isFinite(a) ? '—' : Math.abs(a) >= 1 ? `${trim(a, 2)} A` : `${trim(a * 1000, Math.abs(a) < 0.01 ? 1 : 0)} mA`);
export const fmtW = w => (!Number.isFinite(w) ? '—' : Math.abs(w) >= 1 ? `${trim(w, 2)} W` : `${trim(w * 1000, 0)} mW`);
export const fmtOhm = r => (r >= 1e6 ? `${trim(r / 1e6, 2)} MΩ` : r >= 1000 ? `${trim(r / 1000, 2)} kΩ` : `${trim(r, 1)} Ω`);
export const fmtHz = f => (f >= 1000 ? `${trim(f / 1000, 2)} kHz` : `${trim(f, 1)} Hz`);
export const fmtMah = mah => `${Math.round(mah)} mAh`;
export const fmtPct = x => `${Math.round(x * 100)} %`;
export const fmtHex = n => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(2, '0');
export const fmtKgcm = k => `${trim(k, 1)} kg·cm`;
export const fmtTorque = kgcm => `${trim(kgcm, 1)} kg·cm (${trim(kgcmToNm(kgcm), 2)} N·m)`;
// durations: 0.004 → "4 ms", 95 → "1 min 35 s", 7200 → "2 h"
export function fmtTime(s) {
  if (!Number.isFinite(s)) return '—';
  if (s < 1) return `${trim(s * 1000, 1)} ms`;
  if (s < 60) return `${trim(s, 1)} s`;
  if (s < 3600) { const m = Math.floor(s / 60), r = Math.round(s - m * 60); return r ? `${m} min ${r} s` : `${m} min`; }
  const h = s / 3600;
  return h < 48 ? `${trim(h, 1)} h` : `${trim(h / 24, 1)} days`;
}
