// Full pinout & schematic view in a dialog: tabs, the drawing, a pin table, datasheet notes and the part description.
//   <PinoutModal part={{ type, props }} onClose={…} />  or  <PinoutModal module="uno" props={…} onClose={…} />
// Optional: view ('pinout' | 'schematic', the first tab shown), highlight (pin id or number).
// Closes on Esc, a click on the backdrop and the close button. While it is open, keys never reach the lab behind it.
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Pinout, { usePinout, kindNote } from './Pinout.jsx';
import { findPin, PIN_KINDS, FN_KINDS } from './data.js';

const TABS = [['pinout', 'Pinout'], ['schematic', 'Schematic']];
const LONG = 48; // pin tables longer than this start folded
const FOCUSABLE = 'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

const CloseIcon = (
  <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" /></svg>
);

function PinTable({ po, on, onRow }) {
  const rows = po.pins.map(p => {
    const k = PIN_KINDS[p.kind] || PIN_KINDS.passive;
    return (
      <tr key={p.id} className={p.id === on ? 'on' : undefined} onPointerEnter={() => onRow(p.id)} onPointerLeave={() => onRow(null)}>
        <td className="po-n">{p.n}</td>
        <td><span className="po-chip" style={{ '--k': k.color, '--ki': k.ink }}>{p.name}</span></td>
        <td>
          {kindNote(p) && <><span className="po-kind">{kindNote(p)}</span> — </>}{p.desc}
          {p.fn?.length > 0 && (
            <span className="po-fns">{p.fn.map(f => <span key={f.t} className={FN_KINDS[f.k]?.warn ? 'warn' : undefined} style={{ '--k': FN_KINDS[f.k]?.color }} title={FN_KINDS[f.k]?.label}>{f.t}</span>)}</span>
          )}
        </td>
      </tr>
    );
  });
  const table = (
    <table className="po-table">
      <thead><tr><th scope="col">Pin</th><th scope="col">Name</th><th scope="col">Function</th></tr></thead>
      <tbody>{rows}</tbody>
    </table>
  );
  return po.pins.length > LONG ? <details><summary>Show all {po.pins.length} pins</summary>{table}</details> : table;
}

export default function PinoutModal({ part, module, props, view: firstView = 'pinout', highlight, onClose }) {
  const po = usePinout({ part, module, props });
  const [view, setView] = useState(firstView);
  const [hover, setHover] = useState(null), [row, setRow] = useState(null);
  const dlg = useRef(null), closeRef = useRef(onClose), downOnBackdrop = useRef(false), titleId = useId(), panelId = useId();
  closeRef.current = onClose;

  useEffect(() => {
    const back = document.activeElement;
    dlg.current?.querySelector('.po-x')?.focus();
    // Esc closes from anywhere, and no key reaches the lab's own shortcuts while the dialog is open
    const guard = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRef.current?.(); return; }
      if (!dlg.current?.contains(e.target)) { e.stopPropagation(); if (e.key === 'Tab') { e.preventDefault(); dlg.current?.querySelector('.po-x')?.focus(); } }
    };
    addEventListener('keydown', guard, true);
    return () => { removeEventListener('keydown', guard, true); if (back?.isConnected) back.focus?.(); };
  }, []);

  // keep Tab inside the dialog; stop keys here so the window shortcuts behind it stay quiet
  const onKey = e => {
    e.stopPropagation();
    if (e.key !== 'Tab') return;
    const f = [...dlg.current.querySelectorAll(FOCUSABLE)].filter(el => el.getClientRects().length);
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  const onTabKey = e => {
    const i = TABS.findIndex(([v]) => v === view), step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = TABS[(i + step + TABS.length) % TABS.length][0];
    setView(next);
    e.currentTarget.parentElement.querySelector(`[data-view="${next}"]`)?.focus();
  };

  const name = po ? po.title : part ? part.type : module;
  const shown = row ?? findPin(po, highlight)?.id ?? null;
  return createPortal(
    <div className="po-ov" onPointerDown={e => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={e => { if (downOnBackdrop.current && e.target === e.currentTarget) onClose?.(); }}>
      <div className="po-dlg" ref={dlg} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKey}>
        <div className="po-head">
          <div>
            <h2 id={titleId}>{name}</h2>
            {po && <p className="po-sub">{po.subtitle}</p>}
          </div>
          <button className="po-x" onClick={() => onClose?.()} aria-label="Close the pinout">{CloseIcon}</button>
        </div>
        {po ? (
          <>
            <div className="po-tabs" role="tablist" aria-label="Drawing">
              {TABS.map(([v, label]) => (
                <button key={v} role="tab" data-view={v} className="po-tab" aria-selected={view === v} aria-controls={panelId} tabIndex={view === v ? 0 : -1}
                  onClick={() => setView(v)} onKeyDown={onTabKey}>{label}</button>
              ))}
            </div>
            <div className="po-main">
              <div className="po-cols">
                <div id={panelId} role="tabpanel" aria-label={view === 'schematic' ? 'Schematic' : 'Pinout'}>
                  <Pinout pinout={po} view={view} highlight={shown} onPin={p => setHover(p?.id ?? null)} />
                </div>
                <div>
                  {po.desc && <p className="po-desc">{po.desc}</p>}
                  {po.notes.length > 0 && (
                    <section className="po-sec">
                      <h3>Good to know</h3>
                      <ul className="po-notes">{po.notes.map(n => <li key={n}>{n}</li>)}</ul>
                    </section>
                  )}
                </div>
              </div>
              <section>
                <h3>Pins</h3>
                <PinTable po={po} on={hover ?? shown} onRow={setRow} />
              </section>
            </div>
          </>
        ) : (
          <div className="po-main"><p className="po-desc">There is no pinout for “{name}” yet. Pick another part to see its pins.</p></div>
        )}
      </div>
    </div>,
    document.body,
  );
}
