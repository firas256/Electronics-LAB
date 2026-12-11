const P = ({ d, fill, ...r }) => (
  <svg viewBox="0 0 20 20" width="18" height="18" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...r}>{d}</svg>
);
export const I = {
  play: <P fill d={<path d="M6 4l10 6-10 6z" />} />,
  pause: <P fill d={<><rect x="5" y="4" width="3.5" height="12" rx="1" /><rect x="11.5" y="4" width="3.5" height="12" rx="1" /></>} />,
  undo: <P d={<path d="M7 5 3 9l4 4M3.5 9H12a5 5 0 0 1 0 10h-2" />} />,
  redo: <P d={<path d="M13 5l4 4-4 4M16.5 9H8a5 5 0 0 0 0 10h2" />} />,
  sound: <P d={<><path d="M3 8h3l4-3v10l-4-3H3z" fill="currentColor" /><path d="M13 7.5a3.5 3.5 0 0 1 0 5M15.5 5a7 7 0 0 1 0 10" /></>} />,
  mute: <P d={<><path d="M3 8h3l4-3v10l-4-3H3z" fill="currentColor" /><path d="M13 8l4 4M17 8l-4 4" /></>} />,
  flow: <P d={<><circle cx="4" cy="10" r="1.6" fill="currentColor" /><circle cx="10" cy="10" r="1.6" fill="currentColor" /><path d="M14 6l4 4-4 4" /></>} />,
  volt: <P fill d={<path d="M11 2 4 11h5l-1 7 7-9h-5z" />} />,
  search: <P d={<><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4.5 4.5" /></>} />,
  close: <P d={<path d="M5 5l10 10M15 5 5 15" />} />,
  grid: <P d={<><rect x="3" y="3" width="5.5" height="5.5" rx="1.2" /><rect x="11.5" y="3" width="5.5" height="5.5" rx="1.2" /><rect x="3" y="11.5" width="5.5" height="5.5" rx="1.2" /><rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1.2" /></>} />,
  cube: <P d={<><path d="M10 2.5 17 6.5v7L10 17.5 3 13.5v-7z" /><path d="M3 6.5l7 4 7-4M10 10.5v7" /></>} />,
  top: <P d={<><rect x="3" y="3" width="14" height="14" rx="2" /><path d="M3 8h14M3 12h14" /></>} />,
  fit: <P d={<path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />} />,
  parts: <P d={<><rect x="3" y="6" width="14" height="8" rx="2" /><path d="M6 6V3M10 6V3M14 6V3M6 17v-3M10 17v-3M14 17v-3" /></>} />,
  flag: <P d={<path d="M5 18V3m0 1h9l-2 3.5 2 3.5H5" />} />,
  check: <P d={<path d="m4.5 10.5 3.5 3.5 7.5-8" />} />,
  rotate: <P d={<path d="M16 10a6 6 0 1 1-2-4.5M16 3v3.5h-3.5" />} />,
  flip: <P d={<path d="M4 7h12l-3-3M16 13H4l3 3" />} />,
  trash: <P d={<path d="M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11" />} />,
  target: <P d={<><circle cx="10" cy="10" r="6" /><circle cx="10" cy="10" r="1.5" fill="currentColor" /></>} />,
  help: <P d={<><circle cx="10" cy="10" r="7.5" /><path d="M7.8 7.6a2.3 2.3 0 1 1 3 2.2c-.6.3-.8.7-.8 1.4M10 14v.1" /></>} />,
  save: <P d={<path d="M4 3h10l3 3v11H4zM7 3v5h6V3M7 17v-5h7v5" />} />,
  folder: <P d={<path d="M3 5h5l2 2h7v9H3z" />} />,
  chevron: <P d={<path d="m6 8 4 4 4-4" />} />,
  bulb: <P d={<path d="M7 14h6M8 17h4M10 3a5 5 0 0 0-3 9v2h6v-2a5 5 0 0 0-3-9z" />} />,
};
export function Stars({ n, of = 3, size = 16 }) {
  return (
    <span className="stars" aria-label={`${n} of ${of} stars`}>
      {Array.from({ length: of }, (_, i) => (
        <svg key={i} viewBox="0 0 20 20" width={size} height={size} aria-hidden="true"><path d="M10 1.8l2.5 5.2 5.7.7-4.2 3.9 1.1 5.6L10 14.4l-5.1 2.8L6 11.6 1.8 7.7l5.7-.7z" fill={i < n ? '#ffb23e' : 'none'} stroke={i < n ? '#ffb23e' : '#5d6670'} strokeWidth="1.4" strokeLinejoin="round" /></svg>
      ))}
    </span>
  );
}
export function Logo() {
  return (
    <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#ff5b45" /><path d="M18 4 8 18h7l-2 10 10-14h-7z" fill="#fff" /></svg>
  );
}
