import { useEffect, useRef, useState } from 'react';
import { LABS, labById } from './labs.js';

export function LabIcon({ id, size = 30 }) {
  const lab = labById(id);
  const glyph = {
    electronics: <path d="M18 4 8 18h7l-2 10 10-14h-7z" fill="#fff" />,
    mechanics: <g fill="none" stroke="#fff" strokeWidth="2.4"><circle cx="16" cy="16" r="5" /><path d="M16 4v4M16 24v4M4 16h4M24 16h4M7.5 7.5l2.8 2.8M21.7 21.7l2.8 2.8M7.5 24.5l2.8-2.8M21.7 10.3l2.8-2.8" strokeLinecap="round" /></g>,
    robotics: <g fill="#fff"><rect x="8" y="11" width="16" height="12" rx="3" /><rect x="15" y="5" width="2" height="5" /><circle cx="16" cy="5" r="2" /><circle cx="12.5" cy="16.5" r="1.8" fill={lab?.color} /><circle cx="19.5" cy="16.5" r="1.8" fill={lab?.color} /><rect x="5" y="14" width="2.4" height="6" rx="1" /><rect x="24.6" y="14" width="2.4" height="6" rx="1" /></g>,
  }[id];
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill={lab?.color || '#888'} />{glyph}
    </svg>
  );
}

// Brand + lab menu shown at the left of every lab's header.
export default function LabSwitch({ current }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = e => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = e => { if (e.key === 'Escape') setOpen(false); };
    addEventListener('pointerdown', close); addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', close); removeEventListener('keydown', esc); };
  }, [open]);
  const lab = labById(current);
  return (
    <div className="labswitch" ref={ref}>
      <button className="brand" onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open} title="Switch lab">
        <LabIcon id={current} /><span>{lab?.name}</span>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="labmenu" role="menu">
          <a role="menuitem" href="#/" onClick={() => setOpen(false)}><span className="lm-home">⌂</span><span><b>Home</b><small>All labs</small></span></a>
          {LABS.map(l => (
            <a key={l.id} role="menuitem" href={l.route} className={l.id === current ? 'cur' : ''} onClick={() => setOpen(false)}>
              <LabIcon id={l.id} size={26} /><span><b>{l.name}</b><small>{l.short === 'Robotics' ? 'Boards, code, robots' : l.short === 'Mechanics' ? 'Gears and mechanisms' : 'Breadboard circuits'}</small></span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
