// Robotics Lab UI — phones (below 700 px): the Code / Checks dock and the phone open as bottom sheets over the bench,
// with three heights (logic.SHEET_SNAPS): peek (just the top of the panel), half (the default: the robot stays in
// view above it while you drive it or read its code) and full. The grip at the top of the sheet: drag it (it snaps
// to the nearest height; dragged below the peek it closes the sheet), tap it for half ↔ full, or focus it and use
// the arrow keys (Home = peek, End = full). The bench shrinks to the part above a peek or half sheet, so the 3D view
// centres on what can be seen.
import { useRef } from 'react';
import { useUi } from './hooks.js';
import { SHEET_SNAPS, nearestSnap } from './logic.js';

const NAMES = { peek: 'peek', half: 'half height', full: 'full height' };
const avail = () => document.querySelector('.rb-main')?.getBoundingClientRect().height || innerHeight - 112;

export default function SheetGrip({ sheet, kind, label = 'the panel' }) {
  const ui = useUi();
  const drag = useRef(null);
  const size = ui.sheetSize(kind);
  const setSize = s => ui.setSheetSize(kind, s);
  const step = d => setSize(SHEET_SNAPS[Math.min(SHEET_SNAPS.length - 1, Math.max(0, SHEET_SNAPS.indexOf(size) + d))]);

  const down = e => {
    if (e.button !== 0) return;
    const el = sheet.current;
    if (!el) return;
    const y0 = e.clientY, h0 = el.getBoundingClientRect().height, A = avail();
    drag.current = { moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const move = ev => {
      const dy = y0 - ev.clientY;
      if (Math.abs(dy) > 6) drag.current.moved = true;
      if (!drag.current.moved) return;
      el.classList.add('rb-dragging');
      el.style.height = `${Math.round(Math.min(A, Math.max(48, h0 + dy)))}px`;
    };
    const up = ev => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      el.classList.remove('rb-dragging');
      const moved = drag.current?.moved;
      drag.current = null;
      if (!moved) { setSize(size === 'half' ? 'full' : 'half'); el.style.height = ''; return; }
      const h = Math.min(A, Math.max(0, h0 + (y0 - ev.clientY)));
      el.style.height = '';
      const snap = nearestSnap(h, A);
      if (snap === 'close') ui.set({ sheet: null });
      else setSize(snap);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };
  const key = e => {
    const k = { ArrowUp: 1, ArrowDown: -1, PageUp: 1, PageDown: -1 }[e.key];
    if (k) { e.preventDefault(); step(k); }
    else if (e.key === 'Home') { e.preventDefault(); setSize('peek'); }
    else if (e.key === 'End') { e.preventDefault(); setSize('full'); }
  };
  return (
    <div className="rb-sheet-grip" onPointerDown={down}>
      <button
        className="rb-sheet-knob" onKeyDown={key}
        onClick={e => { if (e.detail === 0) setSize(size === 'half' ? 'full' : 'half'); }}
        aria-label={`Height of ${label}: ${NAMES[size]}. Press to switch between half and full height, or use the up and down arrow keys.`}
        title={`Drag to resize ${label} · tap for ${size === 'half' ? 'full' : 'half'} height`}
      >
        <span aria-hidden="true" />
      </button>
    </div>
  );
}
