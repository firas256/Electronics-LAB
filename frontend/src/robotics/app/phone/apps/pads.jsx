// Phone — the touch controls shared by Controller and Tilt: a D-pad (8 directions by sliding a finger, arrows/WASD
// on the keyboard) and an analog stick (drag the knob, or hold arrow keys for full deflection).
import { useEffect, useMemo, useRef, useState } from 'react';
import { DIR_NAMES, dirFromKeys, dirFromVector } from '../controls.js';

const KEYS = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };

/** Vector of a pointer from an element's centre: x right, y up, length 1 at the rim. */
function vec(el, e) {
  const r = el.getBoundingClientRect();
  const R = Math.min(r.width, r.height) / 2;
  return { x: (e.clientX - r.left - r.width / 2) / R, y: -(e.clientY - r.top - r.height / 2) / R };
}

function useKeys(onVec) {
  const held = useRef({});
  const apply = () => { const k = held.current; onVec((k.right ? 1 : 0) - (k.left ? 1 : 0), (k.up ? 1 : 0) - (k.down ? 1 : 0), k); };
  return {
    onKeyDown: e => {
      const k = KEYS[e.code] || KEYS[e.key];
      if (!k) return;
      e.preventDefault();
      if (e.repeat || held.current[k]) return;
      held.current = { ...held.current, [k]: true };
      apply();
    },
    onKeyUp: e => {
      const k = KEYS[e.code] || KEYS[e.key];
      if (!k) return;
      held.current = { ...held.current, [k]: false };
      apply();
    },
    onBlur: () => { if (Object.values(held.current).some(Boolean)) { held.current = {}; apply(); } },
  };
}

export function DPad({ onDir, label = 'Direction pad' }) {
  const [dir, setDir] = useState(null);
  const cur = useRef(null);
  const set = d => { if (d === cur.current) return; cur.current = d; setDir(d); onDir(d); };
  const keys = useKeys((x, y, k) => set(dirFromKeys(k)));
  const down = e => { e.currentTarget.setPointerCapture(e.pointerId); const v = vec(e.currentTarget, e); set(dirFromVector(v.x, v.y, 0.28)); };
  const move = e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { const v = vec(e.currentTarget, e); set(dirFromVector(v.x, v.y, 0.28)); } };
  const up = () => set(null);
  const lit = k => !!dir && dir.includes(k);          // 'FL' lights F and L
  return (
    <div className="ph-dpad" role="application" tabIndex={0} aria-label={`${label}. Hold the arrow keys or W A S D to drive.`}
      aria-roledescription="direction pad" aria-valuetext={dir ? DIR_NAMES[dir] : 'Stopped'}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} {...keys}>
      {[['F', 'up'], ['R', 'right'], ['B', 'down'], ['L', 'left']].map(([k, cls]) => (
        <span key={k} className={`ph-dpad-arm ${cls}${lit(k) ? ' on' : ''}`} aria-hidden="true">
          <svg viewBox="0 0 20 20" width="22" height="22"><path d="M10 5l5.5 7h-11z" fill="currentColor" /></svg>
        </span>
      ))}
      <span className={`ph-dpad-c${dir ? ' on' : ''}`} aria-hidden="true" />
      <span className="ph-sr" aria-live="polite">{dir ? DIR_NAMES[dir] : 'Stopped'}</span>
    </div>
  );
}

/** Analog stick. onMove(x, y) while held (−1…1, y up), onMove(0, 0) on release. */
export function Stick({ onMove, label = 'Joystick' }) {
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const el = useRef(null);
  const set = (x, y) => {
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    setPos({ x, y });
    onMove(x, y);
  };
  const keys = useKeys((x, y) => set(x * (y ? Math.SQRT1_2 : 1) || 0, y * (x ? Math.SQRT1_2 : 1) || 0));
  const down = e => { e.currentTarget.setPointerCapture(e.pointerId); const v = vec(el.current, e); set(v.x * 1.15, v.y * 1.15); };
  const move = e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { const v = vec(el.current, e); set(v.x * 1.15, v.y * 1.15); } };
  const up = () => set(0, 0);
  const pct = v => Math.round(v * 100);
  return (
    <div ref={el} className="ph-stick" role="application" tabIndex={0} aria-label={`${label}. Hold the arrow keys to push it.`}
      aria-roledescription="joystick" aria-valuetext={`X ${pct(pos.x)}, Y ${pct(pos.y)}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} {...keys}>
      <span className="ph-stick-ring" aria-hidden="true" />
      <span className="ph-stick-knob" style={{ transform: `translate(${pos.x * 36}cqmin, ${-pos.y * 36}cqmin)` }} aria-hidden="true" />
    </div>
  );
}

/** A press-and-hold button (pointer or Space/Enter); fires down/up once per press. */
export function HoldButton({ onDown, onUp, className = '', children, ...rest }) {
  const held = useRef(false);
  const press = () => { if (held.current) return; held.current = true; onDown(); };
  const release = () => { if (!held.current) return; held.current = false; onUp(); };
  return (
    <button type="button" className={className} {...rest}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); press(); }}
      onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
      onKeyDown={e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); press(); } }}
      onKeyUp={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); release(); } }}
      onBlur={release}
      onContextMenu={e => e.preventDefault()}>
      {children}
    </button>
  );
}

/**
 * Sends a message again and again in simulated time (joystick lines at 20 Hz, a held direction every 250 ms…):
 * set(msg, periodS, now) starts or updates it (sending at once when it starts or when `now`), stop() ends it.
 * Nothing repeats while the simulation is paused, as the phone's radio time stands still too.
 */
export function useRepeater(send, time) {
  const r = useRef({ msg: null, period: 0, last: -Infinity });
  r.current.send = send;
  r.current.time = time;
  useEffect(() => {
    const id = setInterval(() => {
      const s = r.current;
      if (!s.msg || !s.period) return;
      const t = s.time();
      if (t - s.last >= s.period - 1e-9) { s.last = t; s.send(s.msg); }
    }, 8);
    return () => clearInterval(id);
  }, []);
  return useMemo(() => ({
    set(msg, period, now = false) {
      const s = r.current, was = s.msg;
      s.msg = msg || null;
      s.period = period;
      if (s.msg && (!was || now)) { s.last = s.time(); s.send(s.msg); }
    },
    stop() { r.current.msg = null; },
  }), []);
}
