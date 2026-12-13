// Code workspace (area D): the sketch editor of the project's boards, modelled on the Arduino IDE.
//   toolbar: Verify, Upload, board + port, Examples, Libraries, Auto Format, Find, Serial Plotter, Serial Monitor
//   tabs of the sketch (extra .ino / .h files) · the editor · bottom panel: Output | Serial Monitor | Serial Plotter
// Shortcuts (while the workspace is on screen and has focus, or nothing else has): Ctrl/Cmd+R Verify, +U Upload,
// +Shift+M Serial Monitor, +/ comment, +F find, Shift+Alt+F Auto Format (the IDE's Ctrl/Cmd+T belongs to the browser,
// which opens a new tab with it and never lets a page have it); Ctrl/Cmd+S writes the editor out before the app's
// Save opens.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { robo, useRobo } from '../hooks.js';
import { ui } from '../ui/store.js';
import { ide, useIde, statusChip, layoutFor } from './session.js';
import { checkTabName } from './tabs.js';
import Editor from './Editor.jsx';
import Output from './Output.jsx';
import { SerialMonitor, SerialPlotter } from './Serial.jsx';
import { LibraryList, ExamplesMenu } from './Side.jsx';
import Icon from './Icon.jsx';
import './ide.css';

const MAC = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || '');
const MOD = MAC ? '⌘' : 'Ctrl+';
const SHIFT = MAC ? '⇧' : 'Shift+';
const ALT = MAC ? '⌥' : 'Alt+';

// ---------------------------------------------------------------------------------------------------------------

// the port chip opens the port menu (like the IDE's Tools → Port): the ports of the project's boards whose USB cable is
// plugged in (picking one shows that board's sketch), and "Plug in the USB cable" for the others
function PortMenu({ devId, boards }) {
  const [at, setAt] = useState(null);           // where the menu opens (it lives on <body>: the toolbar scrolls)
  const btn = useRef(null), list = useRef(null);
  const cur = boards.find(x => x.id === devId);
  const close = (refocus = true) => { setAt(null); if (refocus) btn.current?.focus(); };
  useEffect(() => {
    if (!at) return undefined;
    const away = e => { if (!list.current?.contains(e.target) && !btn.current?.contains(e.target)) setAt(null); };
    const gone = () => setAt(null);
    addEventListener('pointerdown', away, true);
    addEventListener('resize', gone);
    list.current?.querySelector('[aria-checked=true], button')?.focus();
    return () => { removeEventListener('pointerdown', away, true); removeEventListener('resize', gone); };
  }, [at]);
  const toggle = () => {
    if (at) return close();
    const r = btn.current.getBoundingClientRect();
    setAt({ left: Math.max(8, Math.min(r.left, innerWidth - 328)), top: r.bottom + 4 });
  };
  const onKey = e => {
    const items = [...list.current.querySelectorAll('button')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') close(false);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); }
  };
  const pick = fn => { close(); fn(); };
  const plugged = boards.filter(x => x.port), unplugged = boards.filter(x => !x.port);
  return (
    <>
      <button
        ref={btn} className={`ide-port${cur?.port ? '' : ' none'}`} onClick={toggle} aria-haspopup="menu" aria-expanded={!!at}
        aria-label={cur?.port ? `Port: ${cur.port}` : `No port: the ${cur?.label}’s USB cable is unplugged`}
        title={cur?.port ? `Serial port of the ${cur.label}` : 'No serial port: the USB cable is unplugged. Click to plug it in.'}
      >
        <Icon n="usb" size={14} /><span>{cur?.port || 'No port'}</span><Icon n="down" size={12} />
      </button>
      {at && createPortal(
        <div className="ide-pop" role="menu" aria-label="Serial ports" ref={list} style={at} onKeyDown={onKey}>
          <p className="ide-pop-h">Ports</p>
          {plugged.length ? plugged.map(x => (
            <button key={x.id} role="menuitemradio" aria-checked={x.id === devId} onClick={() => pick(() => robo.showCode(x.id))}>
              <span className="ide-pop-mark" aria-hidden="true">{x.id === devId ? '✓' : ''}</span>
              <span className="ide-pop-t"><code>{x.port}</code><small>{x.label} · {x.name}</small></span>
            </button>
          )) : <p className="ide-pop-none">No ports discovered: no board has its USB cable plugged in.</p>}
          {unplugged.length > 0 && <p className="ide-pop-h">USB cable unplugged</p>}
          {unplugged.map(x => (
            <button key={x.id} role="menuitem" onClick={() => pick(() => { if (x.id !== devId) robo.showCode(x.id); ide.plugUsb(x.id); })}>
              <span className="ide-pop-mark" aria-hidden="true"><Icon n="usb" size={14} /></span>
              <span className="ide-pop-t"><b>Plug in USB cable</b><small>{x.label} · {x.name}</small></span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

// what the last Verify / Upload did, in the toolbar, so it is seen even with the Output panel folded: click it to
// open the Output
function StatusChip({ devId }) {
  useIde('status', 'ui');
  useRobo('code');
  const st = devId ? ide.board(devId).status : null;
  const c = statusChip(st, st?.result === 'ok' && devId ? ide.merged(devId).source : null);
  const open = () => { ide.panel('output'); ide.collapse(false); };
  return (
    <span className="ide-status-w" role="status" aria-live="polite">
      {c && (
        <button className={`ide-status ${c.tone}`} onClick={open} title={c.title} aria-label={`${c.text}. ${c.title}`}>
          {c.tone === 'busy' ? <span className="ide-busy sm" aria-hidden="true" /> : <Icon n={c.tone === 'bad' ? 'error' : c.tone === 'warn' ? 'warn' : 'verify'} size={14} />}
          <span className="ide-status-t">{c.text}</span>
        </button>
      )}
    </span>
  );
}

function Toolbar({ devId }) {
  useRobo('project', 'code', 'run');
  useIde('status', 'ui');
  const boards = ide.boardList();
  const cur = boards.find(x => x.id === devId);
  const st = devId ? ide.board(devId).status : {};
  const busy = !!st.busy;
  const v = ide.view;
  return (
    <div className="ide-bar" role="toolbar" aria-label="Sketch">
      <button className={`ide-round${st.busy === 'verify' ? ' busy' : ''}`} onClick={() => ide.verify(devId)} disabled={!devId || busy} title={`Verify (${MOD}R)`} aria-label="Verify"><Icon n="verify" size={19} /></button>
      <button className={`ide-round${st.busy === 'upload' ? ' busy' : ''}`} onClick={() => ide.upload(devId)} disabled={!devId || busy} title={`Upload (${MOD}U)`} aria-label="Upload"><Icon n="upload" size={19} /></button>
      {boards.length > 0 && (
        <div className="ide-board">
          {/* the native select keeps the keyboard and screen readers happy; the label over it ellipsizes cleanly
              (a select's own text is cut mid-letter when it is narrow) */}
          <span className="ide-pick" title={cur ? `${cur.label} · ${cur.name}` : ''}>
            <span className="ide-pick-t" aria-hidden="true"><b>{cur?.label}</b><span> · {cur?.name}</span></span>
            <Icon n="down" size={14} />
            <select className="ide-pick-s" value={devId || ''} onChange={e => robo.showCode(e.target.value)} aria-label="Board">
              {boards.map(x => <option key={x.id} value={x.id}>{x.label} · {x.name}</option>)}
            </select>
          </span>
          <PortMenu devId={devId} boards={boards} />
        </div>
      )}
      <StatusChip devId={devId} />
      <span className="ide-sp" />
      <button className={`ide-ib${v.side === 'examples' ? ' on' : ''}`} aria-pressed={v.side === 'examples'} onClick={() => ide.side('examples')} title="Examples" aria-label="Examples"><Icon n="examples" /></button>
      <button className={`ide-ib${v.side === 'libraries' ? ' on' : ''}`} aria-pressed={v.side === 'libraries'} onClick={() => ide.side('libraries')} title="Library list" aria-label="Library list"><Icon n="libraries" /></button>
      <button className="ide-ib ide-hide-xs" onClick={() => ide.editor?.format()} title={`Auto Format (${SHIFT}${ALT}F)`} aria-label="Auto Format"><Icon n="format" /></button>
      <button className="ide-ib ide-hide-xs" onClick={() => ide.editor?.search()} title={`Find and replace (${MOD}F)`} aria-label="Find and replace"><Icon n="search" /></button>
      <span className="ide-vsep" />
      <button className={`ide-ib${v.plotter && v.panel === 'plotter' ? ' on' : ''}`} onClick={() => ide.openPlotter(devId)} disabled={!devId} title="Serial Plotter" aria-label="Serial Plotter"><Icon n="plotter" /></button>
      <button className={`ide-ib${v.monitor && v.panel === 'monitor' ? ' on' : ''}`} onClick={() => ide.openMonitor(devId)} disabled={!devId} title={`Serial Monitor (${MOD}${SHIFT}M)`} aria-label="Serial Monitor"><Icon n="monitor" /></button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function TabName({ initial, existing, onDone, label }) {
  const [v, setV] = useState(initial);
  const [err, setErr] = useState('');
  const main = ide.mainName();
  const submit = () => {
    if (v.trim() === initial && initial) return onDone(null);
    const r = checkTabName(v, existing, main);
    if (!r.ok) { setErr(r.error); return; }
    onDone(r.name);
  };
  return (
    <span className="ide-tabname">
      <input
        className="ide-input sm" value={v} autoFocus aria-label={label} aria-invalid={!!err} spellCheck="false" autoComplete="off"
        onChange={e => { setV(e.target.value); setErr(''); }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onDone(null); } }}
        onBlur={() => (v.trim() ? submit() : onDone(null))}
        placeholder="name.ino or name.h"
      />
      {err && <span className="ide-tab-err" role="alert">{err}</span>}
    </span>
  );
}

function Tabs({ devId }) {
  useRobo('code', 'project');
  useIde('tabs', 'diag');
  const [edit, setEdit] = useState(null);       // null | 'new' | tab name being renamed
  if (!devId) return null;
  const main = ide.mainName();
  const list = ide.tabsOf(devId);
  const b = ide.board(devId);
  const open = b.tab || main;
  const names = [main, ...list.map(t => t.name)];
  const errs = new Set(b.diag.filter(d => d.severity === 'error').map(d => d.tab));
  const others = n => names.filter(x => x !== n && x !== main);

  // after a tab name is typed (or the typing cancelled) the name field goes away: put the focus somewhere useful
  // instead of losing it to the page — the new tab's code, the renamed tab, or the button that started it
  // (only when the focus was really lost: a click elsewhere that ended the typing keeps its own focus). The target may
  // appear a few frames later (a renamed tab) or a closing confirmation may still hold the focus: try for half a second.
  // The editor may swap its view just after (a new tab): keep at it until the focus has stayed put for a few frames.
  const refocus = sel => {
    let n = 0, mine = false, calm = 0;
    const tick = () => {
      const a = document.activeElement, lost = !a || a === document.body;
      if (!lost && !mine && !a.closest('[role=dialog]')) return;          // the user put the focus somewhere
      if (lost) {
        const el = typeof sel === 'function' ? sel() : document.querySelector(sel);
        if (el?.focus) { el.focus(); mine = true; calm = 0; }
      } else if (mine && ++calm >= 3) return;
      if (++n < 40) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const add = name => {
    setEdit(null);
    if (!name) { refocus('.ide-addtab'); return; }
    const text = /\.h$/i.test(name) ? `#pragma once\n\n// ${name}: declarations shared by the sketch's tabs.\n// Use it from the main tab with: #include "${name}"\n` : `// ${name}: more code for this sketch. Functions written here can be used from any tab.\n`;
    robo.setTabs(devId, [...list, { name, text }]);
    ide.openTab(devId, name);
    refocus(() => ide.editor || document.querySelector('.ide .cm-content'));
  };
  const rename = (from, to) => {
    setEdit(null);
    refocus(() => document.getElementById(`ide-tab-${to && to !== from ? to : from}`));
    if (!to || to === from) return;
    ide.flush();
    ide.editor?.rename(devId, from, to);
    const re = new RegExp(`(#\\s*include\\s*")${from.replace(/[.+]/g, '\\$&')}(")`, 'g');
    const fix = t => (/\.h$/i.test(from) ? t.replace(re, `$1${to}$2`) : t);
    robo.setTabs(devId, list.map(t => ({ name: t.name === from ? to : t.name, text: fix(t.text) })));
    if (/\.h$/i.test(from)) robo.setCode(devId, fix(ide.textOf(devId, main)));
    if (b.tab === from) ide.openTab(devId, to);
  };
  const remove = async name => {
    ide.flush();
    const t = list.find(x => x.name === name);
    if (t?.text.trim() && !(await ui.ask({ title: `Delete the tab ${name}?`, text: 'Its code is removed from the sketch.', ok: 'Delete', danger: true }))) return;
    ide.editor?.forget(devId, name);
    robo.setTabs(devId, list.filter(x => x.name !== name));
    if (b.tab === name) ide.openTab(devId, main);
    refocus(() => document.getElementById(`ide-tab-${main}`));
  };
  const onKey = e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = names.indexOf(open);
    const next = names[(i + (e.key === 'ArrowRight' ? 1 : -1) + names.length) % names.length];
    ide.openTab(devId, next);
    e.preventDefault();
    requestAnimationFrame(() => document.getElementById(`ide-tab-${next}`)?.focus());
  };

  return (
    <div className="ide-tabs">
      <div className="ide-tablist" role="tablist" aria-label="Sketch tabs" onKeyDown={onKey}>
        {names.map(n => {
          if (edit === n) return <TabName key={n} initial={n} existing={others(n)} label={`New name for ${n}`} onDone={to => rename(n, to)} />;
          const on = n === open;
          const dirty = ide.isDirty(devId, n);
          return (
            <span key={n} className={`ide-tab${on ? ' on' : ''}${errs.has(n) ? ' err' : ''}`}>
              <button
                id={`ide-tab-${n}`} role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className="ide-tab-b"
                onClick={() => ide.openTab(devId, n)} onDoubleClick={() => n !== main && setEdit(n)}
                title={`${n}${dirty ? ' (changed since it was opened or saved)' : ''}`}
              >
                {n}{dirty && <span className="ide-dot" aria-label="changed" />}
              </button>
              {on && n !== main && (
                <>
                  <button className="ide-ib xs" onClick={() => setEdit(n)} aria-label={`Rename ${n}`} title="Rename"><Icon n="pencil" size={13} /></button>
                  <button className="ide-ib xs" onClick={() => remove(n)} aria-label={`Delete ${n}`} title="Delete tab"><Icon n="close" size={13} /></button>
                </>
              )}
            </span>
          );
        })}
        {edit === 'new'
          ? <TabName initial="" existing={others('')} label="Name of the new tab" onDone={add} />
          : <button className="ide-ib xs ide-addtab" onClick={() => setEdit('new')} aria-label="New tab" title="New tab (.ino or .h)"><Icon n="plus" size={15} /></button>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Bottom({ devId }) {
  useIde('ui', 'status');
  const v = ide.view;
  const st = devId ? ide.board(devId).status : {};
  const tabs = [['output', 'Output', null]];
  if (v.monitor) tabs.push(['monitor', 'Serial Monitor', () => ide.closeMonitor()]);
  if (v.plotter) tabs.push(['plotter', 'Serial Plotter', () => ide.closePlotter()]);
  const panel = tabs.some(t => t[0] === v.panel) ? v.panel : 'output';
  return (
    <section className={`ide-bottom${v.collapsed ? ' collapsed' : ''}`} aria-label="Output and serial">
      <div className="ide-btm-head">
        <div className="ide-btm-tabs" role="tablist" aria-label="Bottom panel">
          {tabs.map(([k, t, close]) => (
            <span key={k} className={`ide-btm-tab${panel === k ? ' on' : ''}`}>
              <button role="tab" id={`ide-btm-${k}`} aria-selected={panel === k} aria-controls={`ide-btmp-${k}`} onClick={() => { ide.panel(k); if (v.collapsed) ide.collapse(false); }}>
                {t}{k === 'output' && st.result === 'error' && <span className="ide-dot bad" aria-label="has errors" />}
              </button>
              {close && <button className="ide-ib xs" onClick={close} aria-label={`Close the ${t}`} title={`Close the ${t}`}><Icon n="close" size={12} /></button>}
            </span>
          ))}
        </div>
        <span className="ide-sp" />
        {st.busy && st.progress != null && <span className="ide-mini-prog" aria-hidden="true"><span style={{ width: `${Math.round(st.progress * 100)}%` }} /></span>}
        <button className="ide-ib xs ide-fold" onClick={() => ide.collapse(!v.collapsed)} aria-expanded={!v.collapsed} aria-label={v.collapsed ? 'Show the Output panel' : 'Hide the Output panel'} title={v.collapsed ? 'Show the panel' : 'Hide the panel'}>
          <Icon n={v.wide ? (v.collapsed ? 'left' : 'right') : v.collapsed ? 'up' : 'down'} size={15} />
        </button>
      </div>
      <div className="ide-btm-body" id={`ide-btmp-${panel}`} role="tabpanel" aria-labelledby={`ide-btm-${panel}`} hidden={v.collapsed}>
        {panel === 'output' && <Output devId={devId} />}
        {panel === 'monitor' && <SerialMonitor embedded />}
        {panel === 'plotter' && <SerialPlotter embedded />}
      </div>
    </section>
  );
}

// the bar between the editor and the bottom panel (beside it in a wide workspace): drag it, or focus it and use the
// arrow keys
function Splitter({ host }) {
  useIde('ui');
  const v = ide.view;
  if (v.collapsed) return null;
  const wide = v.wide;
  const set = f => (wide ? ide.splitWidth(f) : ide.split(Math.min(0.85, Math.max(0.15, f))));
  const down = e => {
    const el = host.current;
    if (!el) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const move = ev => set(wide ? (r.right - ev.clientX) / r.width : (r.bottom - ev.clientY) / r.height);
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.classList.remove('ide-resizing', 'x'); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    document.body.classList.add('ide-resizing', ...(wide ? ['x'] : []));
  };
  const cur = wide ? v.splitX : v.split;
  const key = e => {
    const grow = wide ? 'ArrowLeft' : 'ArrowUp', shrink = wide ? 'ArrowRight' : 'ArrowDown';
    if (e.key === grow) { e.preventDefault(); set(cur + 0.05); }
    if (e.key === shrink) { e.preventDefault(); set(cur - 0.05); }
  };
  return (
    <div
      className="ide-split" role="separator" aria-orientation={wide ? 'vertical' : 'horizontal'} aria-label="Resize the Output panel" tabIndex={0}
      aria-valuenow={Math.round(cur * 100)} aria-valuemin={wide ? 20 : 15} aria-valuemax={wide ? 60 : 85} onPointerDown={down} onKeyDown={key}
    />
  );
}

function Note() {
  useIde('ui');
  const n = ide.view.note;
  const [shown, setShown] = useState(null);
  useEffect(() => {
    // a note shows for 3.5 s from when it was made, so coming back to the Code tab does not repeat an old one
    const left = n ? n.at + 3500 - Date.now() : 0;
    setShown(left > 0 ? n : null);
    if (left <= 0) return undefined;
    const t = setTimeout(() => setShown(s => (s === n ? null : s)), left);
    return () => clearTimeout(t);
  }, [n]);
  return <div className={`ide-note${shown ? ' on' : ''}`} role="status" aria-live="polite">{shown?.text || ''}</div>;
}

// ---------------------------------------------------------------------------------------------------------------

export function CodeWorkspace() {
  useRobo('code', 'project');
  useIde('ui', 'tabs');
  const root = useRef(null);
  const center = useRef(null);
  const devId = robo.codeDev && robo.dev(robo.codeDev) ? robo.codeDev : null;
  const tab = devId ? ide.board(devId).tab : null;
  const v = ide.view;

  useEffect(() => {
    const onKey = e => {
      const el = root.current;
      const mod = e.ctrlKey || e.metaKey;
      const format = e.shiftKey && e.altKey && !mod && e.code === 'KeyF';    // e.code: Option+Shift+F types "Ï" on a Mac
      if (!el || e.defaultPrevented || !(mod || format)) return;
      if (!el.offsetParent && el.getClientRects().length === 0) return;      // the workspace is hidden
      const a = document.activeElement;
      const inside = el.contains(a);
      if (!inside && a && a !== document.body) return;
      if (a?.closest?.('[role=dialog]') || document.querySelector('[aria-modal=true]')) return;
      if (format) {
        if (!a?.closest?.('.cm-editor')) { e.preventDefault(); ide.editor?.format(); }   // in the editor, its keymap does it
        return;
      }
      if (e.altKey) return;
      const k = e.key.toLowerCase();
      const id = robo.codeDev;
      if (k === 's') { ide.flush(); return; }                                // the app's Save takes it from here
      if (k === 'r' && !e.shiftKey) { e.preventDefault(); ide.verify(id); }
      else if (k === 'u' && !e.shiftKey) { e.preventDefault(); ide.upload(id); }
      else if (k === 'm' && e.shiftKey) { e.preventDefault(); ide.openMonitor(id); }
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, []);

  // a short dock folds the bottom panel away (it covers the editor when opened); a tall one shows both
  const hasBoards = robo.boards.length > 0;
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    // hidden (height 0): keep the layout as it was
    const ro = new ResizeObserver(() => { if (el.clientHeight && el.clientWidth) ide.setLayout(layoutFor(el.clientWidth, el.clientHeight)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasBoards]);

  if (!hasBoards) {
    return (
      <div className="ide ide-none" ref={root}>
        <p className="ide-empty">Add a microcontroller board (an Arduino Uno, ESP32, Pico…) from the module catalog to write its program here.</p>
      </div>
    );
  }
  return (
    <div className={`ide${v.short ? ' short' : ''}${v.wide ? ' wide' : ''}`} ref={root} style={{ '--ide-split': `${Math.round(v.split * 100)}%`, '--ide-split-x': `${Math.round(v.splitX * 100)}%` }}>
      <Toolbar devId={devId} />
      <div className={`ide-main${v.side ? ' with-side' : ''}`}>
        <div className="ide-center" ref={center}>
          <Tabs devId={devId} />
          <Editor devId={devId} tab={tab} />
          <Splitter host={center} />
          <Bottom devId={devId} />
          <Note />
        </div>
        {v.side && (
          <aside
            className="ide-side" aria-label={v.side === 'examples' ? 'Examples' : 'Library list'}
            onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ide.side(null); ide.editor?.focus(); } }}
          >
            <div className="ide-side-head">
              <h2>{v.side === 'examples' ? 'Examples' : 'Libraries'}</h2>
              <button className="ide-ib sm" onClick={() => ide.side(v.side)} aria-label="Close the panel" title="Close"><Icon n="close" size={16} /></button>
            </div>
            {v.side === 'examples' ? <ExamplesMenu devId={devId} /> : <LibraryList devId={devId} />}
          </aside>
        )}
      </div>
    </div>
  );
}
