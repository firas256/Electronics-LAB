// Phone — shared widgets of the phone's own OS look: glyphs, app icons, signal bars, app bar, rows, switches,
// segmented controls and the bottom sheet. Every class starts with ph-.
import { useEffect, useId, useRef } from 'react';

const G = ({ d, fill, size = 18, sw = 1.8, ...r }) => (
  <svg viewBox="0 0 20 20" width={size} height={size} fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'}
    strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...r}>{d}</svg>
);

export const Ico = {
  back: <G d={<path d="M12.5 4.5 7 10l5.5 5.5" />} />,
  chevron: <G size={16} d={<path d="m8 5 5 5-5 5" />} />,
  recents: <G d={<rect x="5" y="5" width="10" height="10" rx="2.4" />} />,
  close: <G d={<path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />} />,
  refresh: <G d={<path d="M15.5 10a5.5 5.5 0 1 1-1.8-4.1M15.5 3.8v3.6h-3.6" />} />,
  stop: <G d={<path d="M6 6l8 8M14 6l-8 8" />} />,
  send: <G fill d={<path d="M3.2 9.2 16.4 3.6c.5-.2 1 .3.8.8L11.6 17.6c-.2.5-.9.5-1.1 0L8.6 12 3 10.4c-.5-.2-.5-1 .2-1.2z" />} />,
  edit: <G d={<path d="M4 16l.6-3.2 8.6-8.6a1.6 1.6 0 0 1 2.3 0l.3.3a1.6 1.6 0 0 1 0 2.3l-8.6 8.6zM11.6 5.8l2.6 2.6" />} />,
  plus: <G d={<path d="M10 4.5v11M4.5 10h11" />} />,
  minus: <G d={<path d="M4.5 10h11" />} />,
  trash: <G d={<path d="M4.5 6h11M8.2 6V4.3h3.6V6M6 6l.8 10h6.4L14 6" />} />,
  check: <G d={<path d="m4.5 10.5 3.5 3.5 7.5-8" />} />,
  lock: <G size={13} sw={2} d={<><rect x="5" y="9" width="10" height="7.5" rx="1.6" /><path d="M7 9V7a3 3 0 0 1 6 0v2" /></>} />,
  info: <G d={<><circle cx="10" cy="10" r="7" /><path d="M10 9v4.5M10 6.4v.1" /></>} />,
  play: <G fill d={<path d="M6.5 4.5l9 5.5-9 5.5z" />} />,
  globe: <G size={15} d={<><circle cx="10" cy="10" r="7" /><path d="M3 10h14M10 3c2.2 2.2 2.2 11.8 0 14M10 3c-2.2 2.2-2.2 11.8 0 14" /></>} />,
  link: <G d={<path d="M8.5 11.5l3-3M7 9.5 5.3 11.2a2.8 2.8 0 0 0 4 4L11 13.5M13 10.5l1.7-1.7a2.8 2.8 0 0 0-4-4L9 6.5" />} />,
  eye: <G d={<><path d="M2.5 10s2.7-5 7.5-5 7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5z" /><circle cx="10" cy="10" r="2.2" /></>} />,
  eyeOff: <G d={<><path d="M2.5 10s2.7-5 7.5-5c1.3 0 2.4.4 3.4.9M17.5 10s-2.7 5-7.5 5c-1.3 0-2.4-.4-3.4-.9" /><path d="M4 16 16 4" /></>} />,
  clock: <G d={<><circle cx="10" cy="10" r="7" /><path d="M10 6v4l2.6 1.6" /></>} />,
  bell: <G d={<path d="M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.3 1.5H4.2zM8.5 17h3" />} />,
  hex: <G d={<path d="M10 2.8l6.2 3.6v7.2L10 17.2l-6.2-3.6V6.4z" />} />,
};

/** Status-bar and list glyphs drawn to scale (not from the 20-unit grid). */
export function WifiGlyph({ level = 4, size = 15 }) {
  const arc = (r, on) => <path d={`M${10 - r} ${14 - r * 0.55}a${r * 1.25} ${r * 1.25} 0 0 1 ${r * 2} 0`} opacity={on ? 1 : 0.28} />;
  return (
    <svg viewBox="0 0 20 18" width={size} height={size * 0.9} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false">
      {arc(7.5, level >= 4)}{arc(5, level >= 3)}{arc(2.6, level >= 2)}
      <circle cx="10" cy="14.6" r="1.3" fill="currentColor" stroke="none" opacity={level >= 1 ? 1 : 0.28} />
    </svg>
  );
}
export function BtGlyph({ size = 14 }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M5.5 6.5l9 7L10 17.5V2.5l4.5 4-9 7" />
    </svg>
  );
}
export function Battery({ pct }) {
  return (
    <span className="ph-batt" aria-label={`Battery ${pct}%`}>
      <svg viewBox="0 0 26 13" width="24" height="12" aria-hidden="true" focusable="false">
        <rect x="0.75" y="0.75" width="21.5" height="11.5" rx="3" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
        <rect x="23.4" y="4.2" width="2" height="4.6" rx="1" fill="currentColor" opacity="0.55" />
        <rect x="2.6" y="2.6" width={Math.max(1.5, 17.8 * pct / 100)} height="7.8" rx="1.6" fill={pct <= 20 ? '#ff6b5a' : 'currentColor'} />
      </svg>
    </span>
  );
}

/** RSSI (dBm) → 0–4 bars, the way phones draw them. */
export const rssiLevel = rssi => (rssi == null ? 0 : rssi >= -55 ? 4 : rssi >= -65 ? 3 : rssi >= -75 ? 2 : 1);

export function Bars({ rssi, title }) {
  const lv = rssiLevel(rssi);
  const label = rssi == null ? 'out of range' : `${rssi} dBm`;
  return (
    <span className="ph-bars" role="img" aria-label={title ? `${title}: ${label}` : `Signal ${label}`} title={label}>
      {[1, 2, 3, 4].map(i => <i key={i} className={i <= lv ? 'on' : ''} style={{ height: 3 + i * 3 }} />)}
    </span>
  );
}

// ---- app icons: original glyphs on tinted squircles ----
const APP_GLYPHS = {
  settings: <><circle cx="16" cy="16" r="4.2" /><path d="M16 5.5v3M16 23.5v3M5.5 16h3M23.5 16h3M8.6 8.6l2.1 2.1M21.3 21.3l2.1 2.1M8.6 23.4l2.1-2.1M21.3 10.7l2.1-2.1" /></>,
  terminal: <><rect x="5" y="7" width="22" height="18" rx="3.5" /><path d="M9.5 13l3.5 3-3.5 3M15.5 20h6" /></>,
  controller: <><path d="M9.5 10.5h13a5.5 5.5 0 0 1 5.3 6.9l-.9 3.4a3 3 0 0 1-5 1.3l-2.4-2.6h-7l-2.4 2.6a3 3 0 0 1-5-1.3l-.9-3.4a5.5 5.5 0 0 1 5.3-6.9z" /><path d="M11 14v4.5M8.8 16.2h4.4" /><circle cx="21" cy="14.5" r="0.9" fill="currentColor" /><circle cx="23.2" cy="17.2" r="0.9" fill="currentColor" /></>,
  sliders: <><path d="M9 6v20M16 6v20M23 6v20" opacity="0.45" /><rect x="6.5" y="17" width="5" height="3.6" rx="1.4" fill="currentColor" /><rect x="13.5" y="10" width="5" height="3.6" rx="1.4" fill="currentColor" /><rect x="20.5" y="19.5" width="5" height="3.6" rx="1.4" fill="currentColor" /></>,
  browser: <><circle cx="16" cy="16" r="10" /><path d="M6 16h20M16 6c3.4 3 3.4 17 0 20M16 6c-3.4 3-3.4 17 0 20" /></>,
  ble: <><path d="M10.5 11l10 9.5-5 4.5V7l5 4.5-10 9.5" /><circle cx="25" cy="9" r="1.4" fill="currentColor" /><path d="M23 6.5a4 4 0 0 1 4.6 4.6" opacity="0.6" /></>,
  tilt: <><rect x="11" y="5" width="11" height="21" rx="2.6" transform="rotate(16 16.5 15.5)" /><path d="M5.5 25.5h21" opacity="0.5" /><path d="M7.5 9.5a8 8 0 0 0-1 6" opacity="0.6" /></>,
};
export function AppIcon({ app, size = 52 }) {
  return (
    <span className="ph-appicon" style={{ '--tint': app.tint, width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 32 32" width={size * 0.62} height={size * 0.62} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
        {APP_GLYPHS[app.id]}
      </svg>
    </span>
  );
}

// ---- layout pieces ----
export function AppBar({ title, sub, onBack, backLabel = 'Back', children }) {
  return (
    <header className="ph-appbar">
      {onBack && <button type="button" className="ph-ib" onClick={onBack} aria-label={backLabel}>{Ico.back}</button>}
      <div className="ph-appbar-t">
        <h2>{title}</h2>
        {sub && <small>{sub}</small>}
      </div>
      {children && <div className="ph-appbar-a">{children}</div>}
    </header>
  );
}

export function Section({ title, aside, children, className = '' }) {
  return (
    <section className={`ph-sec ${className}`}>
      {(title || aside) && <div className="ph-sec-h"><h3>{title}</h3>{aside}</div>}
      {children}
    </section>
  );
}

export function Empty({ icon, title, children }) {
  return (
    <div className="ph-empty">
      {icon && <span className="ph-empty-i">{icon}</span>}
      <b>{title}</b>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Toggle({ on, onChange, label, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} className={`ph-switch${on ? ' on' : ''}`} onClick={() => onChange(!on)} disabled={disabled}>
      <i />
    </button>
  );
}

/** A row of mutually exclusive choices (radio group semantics, arrow keys move). */
export function Seg({ value, options, onChange, label, small }) {
  const refs = useRef([]);
  const idx = Math.max(0, options.findIndex(o => o.id === value));
  const key = e => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (idx + d + options.length) % options.length;
    onChange(options[n].id);
    refs.current[n]?.focus();
  };
  return (
    <div className={`ph-seg${small ? ' sm' : ''}`} role="radiogroup" aria-label={label} onKeyDown={key}>
      {options.map((o, i) => (
        <button type="button" key={o.id} ref={el => { refs.current[i] = el; }} role="radio" aria-checked={o.id === value} tabIndex={i === idx ? 0 : -1}
          className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Field({ label, hint, error, children }) {
  const id = useId();
  return (
    <div className="ph-field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {error ? <small className="ph-err" role="alert">{error}</small> : hint ? <small>{hint}</small> : null}
    </div>
  );
}

/**
 * A sheet that slides up inside the phone screen. Esc or the scrim closes it; focus moves into it and returns to
 * where it came from. Focus never scrolls: the sheet is still below the screen while it slides in, and a plain
 * focus() would scroll the app underneath up and leave it there (worst in the short bottom-sheet phone).
 */
export function Sheet({ title, onClose, children, actions }) {
  const box = useRef(null);
  useEffect(() => {
    const back = document.activeElement;
    const first = box.current?.querySelector('input, select, textarea, button:not(.ph-sheet-x)');
    (first || box.current)?.focus({ preventScroll: true });
    return () => { if (back && back.isConnected) back.focus({ preventScroll: true }); };
  }, []);
  const key = e => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    if (e.key === 'Tab') {
      const f = [...box.current.querySelectorAll('button, input, select, textarea, [tabindex="0"]')].filter(el => !el.disabled);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  };
  return (
    <div className="ph-sheet-wrap" onKeyDown={key}>
      <div className="ph-scrim" onClick={onClose} aria-hidden="true" />
      <div className="ph-sheet" ref={box} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="ph-sheet-h">
          <h3>{title}</h3>
          <button type="button" className="ph-ib sm ph-sheet-x" onClick={onClose} aria-label="Close">{Ico.close}</button>
        </div>
        <div className="ph-sheet-b">{children}</div>
        {actions && <div className="ph-sheet-a">{actions}</div>}
      </div>
    </div>
  );
}

export const Spinner = ({ label = 'Working' }) => <span className="ph-spin" role="status" aria-label={label} />;
