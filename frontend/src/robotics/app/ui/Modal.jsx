// Robotics Lab UI — accessible dialog: focus moves in and is trapped, Esc / the backdrop / the close button close it,
// focus returns where it was, and while it is open no key reaches the lab's shortcuts behind it.
// On phones it fills the screen as a sheet (robotics.css). A body taller than the dialog can be reached with Tab and
// scrolled with the arrow and page keys (the build sheet has no buttons in its tables, so it could not be scrolled
// from the keyboard before).
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './icons.jsx';

// where each open dialog sends the focus back to: a dialog opened from inside another one (Help → the welcome tour)
// outlives its opener, so it falls back to where that one came from (the header's Help button)
const openers = new WeakMap();

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export default function Modal({ title, sub, onClose, size = '', className = '', head, foot, children, initial }) {
  const box = useRef(null), body = useRef(null), closeRef = useRef(onClose), down = useRef(false), titleId = useId();
  const [scrolls, setScrolls] = useState(false);
  closeRef.current = onClose;

  useEffect(() => {
    const el = body.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    const check = () => setScrolls(el.scrollHeight > el.clientHeight + 4);
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    check();
    return () => ro.disconnect();
  }, [children]);

  useEffect(() => {
    const back = document.activeElement;
    const before = back?.closest?.('[role="dialog"]');
    const backs = [back, ...(before ? openers.get(before) || [] : [])];
    if (box.current) openers.set(box.current, backs);
    const first = (initial && box.current?.querySelector(initial)) || box.current?.querySelector('[data-autofocus]') || box.current?.querySelector('.rb-dlg-x');
    first?.focus();
    const guard = e => {
      if (!box.current) return;
      // a dialog opened on top of this one (the pinout, a confirmation) handles its own keys
      const top = [...document.querySelectorAll('[aria-modal="true"]')].pop();
      if (top && top !== box.current) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRef.current?.(); return; }
      if (e.key === 'Tab') {
        const list = [...box.current.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null || el === document.activeElement);
        if (!list.length) return;
        const a = list[0], z = list[list.length - 1];
        if (!box.current.contains(document.activeElement)) { e.preventDefault(); a.focus(); }
        else if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
        else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      }
      e.stopPropagation();
    };
    addEventListener('keydown', guard, true);
    return () => {
      removeEventListener('keydown', guard, true);
      // after the dialog is gone (a dialog that replaces this one keeps its own focus)
      requestAnimationFrame(() => {
        const a = document.activeElement;
        if (a && a !== document.body && a.isConnected) return;
        backs.find(x => x?.isConnected && x !== document.body && !x.closest?.('[aria-hidden="true"]'))?.focus?.();
      });
      if (back?.isConnected) back.focus?.();
    };
  }, [initial]);

  return createPortal(
    <div className="rb-ov" onPointerDown={e => { down.current = e.target === e.currentTarget; }} onClick={e => { if (down.current && e.target === e.currentTarget) onClose?.(); }}>
      <div ref={box} className={`rb-dlg ${size} ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="rb-dlg-head">
          <div className="rb-dlg-t">
            <h2 id={titleId}>{title}</h2>
            {sub && <p className="rb-dlg-sub">{sub}</p>}
          </div>
          {head}
          <button className="rb-ib rb-dlg-x" onClick={onClose} aria-label="Close" title="Close (Esc)"><Icon n="close" /></button>
        </div>
        <div ref={body} className="rb-dlg-body" tabIndex={scrolls ? 0 : undefined} role={scrolls ? 'region' : undefined} aria-label={scrolls ? `${title} (scroll with the arrow keys)` : undefined}>{children}</div>
        {foot && <div className="rb-dlg-foot">{foot}</div>}
      </div>
    </div>,
    document.body,
  );
}

// A small yes/no confirmation driven by ui.ask() (ui/store.js).
export function Confirm({ c, onAnswer }) {
  return (
    <Modal title={c.title} size="rb-compact" onClose={() => onAnswer(false)} initial=".rb-confirm-ok"
      foot={<>
        <button className="rb-btn" onClick={() => onAnswer(false)}>Cancel</button>
        {c.alt && <button className="rb-btn rb-primary" onClick={() => onAnswer('alt')}>{c.alt}</button>}
        <button className={`rb-btn ${c.danger ? 'rb-danger' : 'rb-primary'} rb-confirm-ok`} onClick={() => onAnswer(true)}>{c.ok}</button>
      </>}>
      {c.text && <p className="rb-confirm-text">{c.text}</p>}
    </Modal>
  );
}
