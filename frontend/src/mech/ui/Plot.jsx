// Mechanics Lab — live plot of the selected part over the last 10 s: speed (rpm or mm/s) or position (° or mm).
import { useEffect, useRef, useState } from 'react';
import { PARTS } from '../engine/index.js';
import { sig } from './logic.js';
import { useLab } from './hooks.js';

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// [t, value] series from the trace [t, position]: position in ° or mm, or speed by finite differences
function series(trace, lin, mode) {
  if (mode === 'position') return trace.map(([t, x]) => [t, lin ? x : (x * 180) / Math.PI]);
  const out = [];
  for (let k = 1; k < trace.length; k++) {
    const [t0, x0] = trace[k - 1], [t1, x1] = trace[k], dt = t1 - t0;
    if (dt > 1e-9) out.push([t1, lin ? (x1 - x0) / dt : ((x1 - x0) / dt) * (60 / (2 * Math.PI))]);
  }
  return out;
}

export default function Plot({ lab, id }) {
  useLab(lab, 'tick');
  const [mode, setMode] = useState('speed');
  const ref = useRef(null);
  const p = lab.part(id), lin = PARTS[p?.type]?.mount === 'guide';
  const data = p ? series(lab.sim.trace(id), lin, mode) : [];
  const unit = mode === 'speed' ? (lin ? 'mm/s' : 'rpm') : lin ? 'mm' : '°';
  const last = data.length ? data[data.length - 1][1] : NaN;

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const pad = { l: 40, r: 8, t: 8, b: 16 }, w = W - pad.l - pad.r, h = H - pad.t - pad.b;
    g.font = '10px system-ui, sans-serif'; g.fillStyle = css('--mute') || '#8f99a4'; g.strokeStyle = css('--line') || '#2f343c';
    if (data.length < 2) { g.fillText('Press play to see it move.', pad.l, pad.t + h / 2); return; }
    const t1 = data[data.length - 1][0], t0 = Math.max(data[0][0], t1 - 10);
    let lo = Infinity, hi = -Infinity;
    for (const [t, v] of data) if (t >= t0) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    // a steady value is drawn as a flat line, not as magnified noise
    const span = Math.max(hi - lo, 1, 0.1 * Math.max(Math.abs(lo), Math.abs(hi))), mid = (hi + lo) / 2;
    lo = mid - span * 0.6; hi = mid + span * 0.6;
    const X = t => pad.l + ((t - t0) / Math.max(1e-6, t1 - t0)) * w, Y = v => pad.t + (1 - (v - lo) / (hi - lo)) * h;
    g.lineWidth = 1; g.beginPath();
    for (const v of [lo, (lo + hi) / 2, hi]) { g.moveTo(pad.l, Y(v)); g.lineTo(pad.l + w, Y(v)); g.fillText(sig(v, 3), 2, Y(v) + 3); }
    if (lo < 0 && hi > 0) { g.moveTo(pad.l, Y(0)); g.lineTo(pad.l + w, Y(0)); }
    g.stroke();
    g.fillText(`${sig(t1 - t0, 2)} s`, pad.l + w - 24, H - 3);
    g.strokeStyle = '#3fb6ff'; g.lineWidth = 1.6; g.beginPath();
    let first = true;
    for (const [t, v] of data) { if (t < t0) continue; if (first) { g.moveTo(X(t), Y(v)); first = false; } else g.lineTo(X(t), Y(v)); }
    g.stroke();
  });

  if (!p) return null;
  return (
    <div className="mech-plot">
      <div className="mech-plot-head">
        <div className="mech-seg" role="group" aria-label="Plot">
          <button className={mode === 'speed' ? 'on' : ''} onClick={() => setMode('speed')}>Speed</button>
          <button className={mode === 'position' ? 'on' : ''} onClick={() => setMode('position')}>{lin ? 'Position' : 'Angle'}</button>
        </div>
        <span className="mech-plot-now">{sig(last, 3)} {unit}</span>
      </div>
      <canvas ref={ref} aria-label={`Plot of ${id}'s ${mode} over time`} />
    </div>
  );
}
