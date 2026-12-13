// Code workspace — the small line icons of the workspace's toolbars (drawn for this lab, 24×24 grid).
const P = {
  verify: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  upload: <><path d="M4 12h14" /><path d="M13 6l6 6-6 6" /></>,
  monitor: <><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5.5 5.5" /><path d="M8 10.5h.01M10.5 10.5h.01M13 10.5h.01" strokeWidth="2.6" /></>,
  plotter: <><path d="M3 20h18" /><path d="M4 16l4-6 4 4 4-8 4 5" /></>,
  examples: <><path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5z" /><path d="M4 20.5A2.5 2.5 0 016.5 18H20v3H6.5A2.5 2.5 0 014 20.5z" /><path d="M9 8h7M9 11.5h5" /></>,
  libraries: <><rect x="3.5" y="4" width="4" height="16" rx="1" /><rect x="9.5" y="4" width="4" height="16" rx="1" /><path d="M15.6 5.2l3.8-1 4 15.4-3.8 1z" transform="translate(-1.5 0)" /></>,
  format: <><path d="M4 6h16M8 10h12M8 14h12M4 18h16" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  pencil: <><path d="M4 20l4-1 11-11-3-3L5 16z" /><path d="M14 7l3 3" /></>,
  trash: <><path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13" /></>,
  up: <path d="M6 15l6-6 6 6" />,
  down: <path d="M6 9l6 6 6-6" />,
  left: <path d="M15 6l-6 6 6 6" />,
  right: <path d="M9 6l6 6-6 6" />,
  error: <><circle cx="12" cy="12" r="8.5" /><path d="M9 9l6 6M15 9l-6 6" /></>,
  warn: <><path d="M12 4L3 19.5h18z" /><path d="M12 10v4.5M12 17h.01" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3" /></>,
  clear: <><circle cx="12" cy="12" r="8" /><path d="M6.5 17.5l11-11" /></>,
  pause: <path d="M8 5v14M16 5v14" />,
  play: <path d="M7 5l12 7-12 7z" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  scroll: <><path d="M12 4v12" /><path d="M7 11l5 5 5-5" /><path d="M5 20h14" /></>,
  send: <><path d="M4 12l16-8-6 16-3-6z" /><path d="M11 14l9-10" /></>,
  usb: <><path d="M12 3v14" /><path d="M9 6l3-3 3 3" /><circle cx="12" cy="19" r="2" /><path d="M12 13l-4-2V8M12 11l4-2V7" /><rect x="14.5" y="5" width="3" height="2.5" /><circle cx="8" cy="7" r="1.2" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></>,
  spline: <path d="M3 17c4 0 4-10 9-10s5 10 9 10" />,
};

export default function Icon({ n, size = 18 }) {
  return (
    <svg className="ide-ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {P[n]}
    </svg>
  );
}
