// Mechanics Lab — small line icons (24 × 24, drawn with currentColor).
const P = {
  play: <path d="M7 5v14l12-7z" fill="currentColor" stroke="none" />,
  pause: <g fill="currentColor" stroke="none"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></g>,
  step: <g><path d="M6 5v14l9-7z" fill="currentColor" stroke="none" /><path d="M18 5v14" /></g>,
  restart: <g><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v5h5" /></g>,
  undo: <g><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></g>,
  redo: <g><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></g>,
  tag: <g><path d="M3 12V4h8l9 9-8 8z" /><circle cx="7.5" cy="8.5" r="1.4" /></g>,
  help: <g><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.6v.6" /><circle cx="12" cy="17" r=".6" fill="currentColor" /></g>,
  trash: <g><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></g>,
  rotate: <g><path d="M20 12a8 8 0 1 1-2.4-5.7" /><path d="M20 4v5h-5" /></g>,
  fit: <g><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></g>,
  front: <g><rect x="5" y="5" width="14" height="14" rx="2" /><circle cx="12" cy="12" r="2" /></g>,
  focus: <g><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3" /></g>,
  flag: <g><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></g>,
  search: <g><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></g>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  star: <path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8 6.6 19.7l1.1-6.1-4.5-4.2 6.1-.8z" />,
  layers: <g><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></g>,
  parts: <g><circle cx="8" cy="8" r="4" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><circle cx="16.5" cy="16.5" r="3.5" /></g>,
  panel: <g><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M14 4v16" /></g>,
  check: <path d="m5 12 4.5 4.5L19 7" />,
  warn: <g><path d="M12 3 2 20h20z" /><path d="M12 10v4" /><circle cx="12" cy="17" r=".6" fill="currentColor" /></g>,
  info: <g><circle cx="12" cy="12" r="9" /><path d="M12 11v6" /><circle cx="12" cy="7.5" r=".6" fill="currentColor" /></g>,
  save: <g><path d="M5 4h11l3 3v13H5z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></g>,
  folder: <path d="M3 6h6l2 2h10v11H3z" />,
  link: <g><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></g>,
  bulb: <g><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" /></g>,
  up: <path d="m6 15 6-6 6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  left: <path d="m15 6-6 6 6 6" />,
  right: <path d="m9 6 6 6-6 6" />,
  gauge: <g><path d="M4 18a8 8 0 1 1 16 0" /><path d="m12 18 4-6" /></g>,
};

export default function Icon({ n, size = 18, title }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : 'true'} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      {P[n]}
    </svg>
  );
}

export function Stars({ n = 0, of = 3, size = 14 }) {
  return (
    <span className="mech-stars" aria-label={`${n} of ${of} stars`}>
      {Array.from({ length: of }, (_, k) => (
        <svg key={k} viewBox="0 0 24 24" width={size} height={size} className={k < n ? 'on' : ''} aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8 6.6 19.7l1.1-6.1-4.5-4.2 6.1-.8z" /></svg>
      ))}
    </span>
  );
}
