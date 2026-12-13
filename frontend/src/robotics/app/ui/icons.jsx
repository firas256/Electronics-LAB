// Robotics Lab UI — line icons (20 × 20 grid, original drawings in the same style as the other labs).
const P = ({ d, fill, size = 18 }) => (
  <svg viewBox="0 0 20 20" width={size} height={size} fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{d}</svg>
);

const D = {
  play: [true, <path d="M6 4l10 6-10 6z" />],
  stop: [true, <rect x="5" y="5" width="10" height="10" rx="1.6" />],
  reset: [false, <><path d="M10 3v6" /><path d="M6.2 5.6a6 6 0 1 0 7.6 0" /></>],
  undo: [false, <path d="M7 5 3 9l4 4M3.5 9H12a5 5 0 0 1 0 10h-2" />],
  redo: [false, <path d="M13 5l4 4-4 4M16.5 9H8a5 5 0 0 0 0 10h2" />],
  book: [false, <><path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H16v12H5.5A1.5 1.5 0 0 0 4 16.5z" /><path d="M4 16.5A1.5 1.5 0 0 0 5.5 18H16v-3" /><path d="M8 7h5" /></>],
  flag: [false, <path d="M5 18V3m0 1h9l-2 3.5 2 3.5H5" />],
  sheet: [false, <><rect x="4" y="3" width="12" height="15" rx="1.6" /><path d="M7 7h6M7 10h6M7 13h4" /></>],
  save: [false, <path d="M4 3h10l3 3v11H4zM7 3v5h6V3M7 17v-5h7v5" />],
  folder: [false, <path d="M3 5h5l2 2h7v9H3z" />],
  phone: [false, <><rect x="5.5" y="2.5" width="9" height="15" rx="2" /><path d="M9 15h2" /></>],
  help: [false, <><circle cx="10" cy="10" r="7.5" /><path d="M7.8 7.6a2.3 2.3 0 1 1 3 2.2c-.6.3-.8.7-.8 1.4M10 14v.1" /></>],
  menu: [false, <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />],
  more: [true, <><circle cx="4.5" cy="10" r="1.6" /><circle cx="10" cy="10" r="1.6" /><circle cx="15.5" cy="10" r="1.6" /></>],
  close: [false, <path d="M5 5l10 10M15 5 5 15" />],
  search: [false, <><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4.5 4.5" /></>],
  info: [false, <><circle cx="10" cy="10" r="7.5" /><path d="M10 9v5M10 6.2v.1" /></>],
  rotate: [false, <path d="M16 10a6 6 0 1 1-2-4.5M16 3v3.5h-3.5" />],
  copy: [false, <><rect x="7" y="7" width="10" height="10" rx="1.6" /><path d="M13 7V4.6A1.6 1.6 0 0 0 11.4 3H4.6A1.6 1.6 0 0 0 3 4.6v6.8A1.6 1.6 0 0 0 4.6 13H7" /></>],
  trash: [false, <path d="M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11" />],
  wire: [false, <><circle cx="4.5" cy="15.5" r="1.8" /><circle cx="15.5" cy="4.5" r="1.8" /><path d="M6 14c3-1 2-6 5-8s3-.5 3-.5" /></>],
  chevron: [false, <path d="m6 8 4 4 4-4" />],
  right: [false, <path d="m8 5 5 5-5 5" />],
  left: [false, <path d="m12 5-5 5 5 5" />],
  check: [false, <path d="m4.5 10.5 3.5 3.5 7.5-8" />],
  warn: [false, <><path d="M10 3 2.5 16.5h15z" /><path d="M10 8v4M10 14.4v.1" /></>],
  error: [false, <><circle cx="10" cy="10" r="7.5" /><path d="M7.2 7.2l5.6 5.6M12.8 7.2l-5.6 5.6" /></>],
  bolt: [true, <path d="M11 2 4 11h5l-1 7 7-9h-5z" />],
  remote: [false, <><rect x="6" y="2.5" width="8" height="15" rx="2.2" /><circle cx="10" cy="6" r="1.2" /><path d="M8.3 10h.1M11.7 10h.1M8.3 12.6h.1M11.7 12.6h.1M8.3 15h.1M11.7 15h.1" /></>],
  list: [false, <path d="M7 5h10M7 10h10M7 15h10M3.5 5h.1M3.5 10h.1M3.5 15h.1" />],
  code: [false, <path d="m7 5-4.5 5L7 15M13 5l4.5 5L13 15" />],
  parts: [false, <><rect x="3" y="6" width="14" height="8" rx="2" /><path d="M6 6V3M10 6V3M14 6V3M6 17v-3M10 17v-3M14 17v-3" /></>],
  sliders: [false, <><path d="M3 5h4M11 5h6M3 10h9M16 10h1M3 15h2M9 15h8" /><circle cx="9" cy="5" r="2" /><circle cx="14" cy="10" r="2" /><circle cx="7" cy="15" r="2" /></>],
  wrench: [false, <path d="M12.5 3.2a4 4 0 0 0-4.8 5.3L3 13.2 4.8 17l4.7-4.7a4 4 0 0 0 5.3-4.8l-2.4 2.4-2.3-.4-.4-2.3z" />],
  print: [false, <><path d="M6 7V3h8v4" /><rect x="3" y="7" width="14" height="7" rx="1.5" /><path d="M6 12h8v5H6z" /></>],
  download: [false, <path d="M10 3v10M6 9l4 4 4-4M4 17h12" />],
  pencil: [false, <path d="M13.5 3.5l3 3L7 16l-3.8.8L4 13z" />],
  plus: [false, <path d="M10 4v12M4 10h12" />],
  bulb: [false, <path d="M7 14h6M8 17h4M10 3a5 5 0 0 0-3 9v2h6v-2a5 5 0 0 0-3-9z" />],
  target: [false, <><circle cx="10" cy="10" r="6" /><circle cx="10" cy="10" r="1.5" fill="currentColor" /></>],
  grip: [true, <><circle cx="7.5" cy="6" r="1.2" /><circle cx="12.5" cy="6" r="1.2" /><circle cx="7.5" cy="10" r="1.2" /><circle cx="12.5" cy="10" r="1.2" /><circle cx="7.5" cy="14" r="1.2" /><circle cx="12.5" cy="14" r="1.2" /></>],
  up: [false, <path d="m6 12 4-4 4 4" />],
  maximize: [false, <path d="M4 8V4h4M16 8V4h-4M4 12v4h4M16 12v4h-4" />],
  restore: [false, <path d="M8 4v4H4M12 4v4h4M8 16v-4H4M12 16v-4h4" />],
  down: [false, <path d="m6 8 4 4 4-4" />],
  cpu: [false, <><rect x="5" y="5" width="10" height="10" rx="1.5" /><path d="M8 2.5V5M12 2.5V5M8 15v2.5M12 15v2.5M2.5 8H5M2.5 12H5M15 8h2.5M15 12h2.5" /></>],
};

export default function Icon({ n, size }) {
  const d = D[n];
  if (!d) return null;
  return <P fill={d[0]} d={d[1]} size={size} />;
}

export function Stars({ n = 0, of = 3, size = 16 }) {
  return (
    <span className="rb-stars" role="img" aria-label={`${n} of ${of} stars`}>
      {Array.from({ length: of }, (_, i) => (
        <svg key={i} viewBox="0 0 20 20" width={size} height={size} aria-hidden="true"><path d="M10 1.8l2.5 5.2 5.7.7-4.2 3.9 1.1 5.6L10 14.4l-5.1 2.8L6 11.6 1.8 7.7l5.7-.7z" fill={i < n ? '#ffb23e' : 'none'} stroke={i < n ? '#ffb23e' : '#5d6670'} strokeWidth="1.4" strokeLinejoin="round" /></svg>
      ))}
    </span>
  );
}
