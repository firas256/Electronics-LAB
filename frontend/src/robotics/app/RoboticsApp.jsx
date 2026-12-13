// Robotics Lab (route #/robotics): design a real robot, wire real modules to a real board, program it in Arduino C++,
// drive it from a phone and find out truthfully whether it would work. The controller (`robo`, app/controller.js)
// holds the design and the simulation; this page arranges the panels around the 3D bench:
//   header · module catalog (left) · bench + dock with code / checks / power / IR remote / events (centre) ·
//   phone (optional column) · inspector (right)
// Below 1100 px the catalog and inspector slide in as drawers; below 700 px the dock and the phone become full-screen
// sheets opened from a bottom bar, and the header folds into a menu.
import { useEffect, useRef } from 'react';
import { api } from '../../shared/api.js';
import { robo, useRobo } from './hooks.js';
import Stage from './Stage.jsx';
import { useUi, useMedia, NARROW, PHONE } from './ui/hooks.js';
import Header from './ui/Header.jsx';
import Catalog from './ui/Catalog.jsx';
import Inspector from './ui/Inspector.jsx';
import Dock from './ui/Dock.jsx';
import Toasts from './ui/Toasts.jsx';
import Overlays from './ui/Overlays.jsx';
import { Phone, warmUp } from './ui/lazy.jsx';
import Icon from './ui/icons.jsx';
import SheetGrip from './ui/Sheet.jsx';
import { issues } from './ui/live.js';
import { issueBadge } from './ui/logic.js';
import './robotics.css';

const typingIn = t => !!t?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], .cm-editor');

function BottomBar() {
  useRobo('events', 'project', 'compile', 'sel');
  const ui = useUi();
  const badge = issueBadge(issues());
  const items = [
    ['cat', 'Modules', 'parts', () => ui.set({ sheet: ui.sheet === 'cat' ? null : 'cat' })],
    ['side', robo.sel ? 'Inspect' : 'Design', 'sliders', () => ui.set({ sheet: ui.sheet === 'side' ? null : 'side' })],
    ['code', 'Code', 'code', () => (ui.sheet === 'dock' && ui.dockTab === 'code' ? ui.set({ sheet: null }) : ui.showTab('code', true))],
    ['checks', 'Checks', 'warn', () => (ui.sheet === 'dock' && ui.dockTab === 'checks' ? ui.set({ sheet: null }) : ui.showTab('checks', true))],
    ['phone', 'Phone', 'phone', () => ui.set({ sheet: ui.sheet === 'phone' ? null : 'phone' })],
  ];
  const on = k => (k === 'code' || k === 'checks' ? ui.sheet === 'dock' && ui.dockTab === k : ui.sheet === k);
  return (
    <nav className="rb-bottombar" aria-label="Panels">
      {items.map(([k, t, icon, fn]) => (
        <button key={k} className={on(k) ? 'on' : ''} aria-pressed={on(k)} onClick={fn}>
          <Icon n={icon} size={20} /><span>{t}</span>{k === 'checks' && badge && <span className={`rb-badge ${badge.tone}`} aria-label={`${badge.n} ${badge.tone === 'bad' ? 'problem' : 'warning'}${badge.n > 1 ? 's' : ''}`}>{badge.n}</span>}
        </button>
      ))}
    </nav>
  );
}

function PhonePanel({ sheet }) {
  const ui = useUi();
  const el = useRef(null);
  const close = () => (sheet ? ui.set({ sheet: null }) : ui.set({ phone: false }));
  return (
    <aside ref={el} className={`rb-phonecol${sheet ? ' sheet' : ''}`} aria-label="Phone">
      {sheet && <SheetGrip sheet={el} kind="phone" label="the phone" />}
      <div className="rb-phone-head">
        <h2><Icon n="phone" size={16} />Phone</h2>
        <button className="rb-ib sm" onClick={close} aria-label="Hide the phone"><Icon n="close" size={16} /></button>
      </div>
      <div className="rb-phone-body"><Phone frame={!sheet} /></div>
    </aside>
  );
}

export default function RoboticsApp() {
  useRobo('ui', 'tool');
  const ui = useUi();
  const narrow = useMedia(NARROW), phoneSize = useMedia(PHONE);

  // the code editor, phone, pinouts and build sheet load in the background once the bench is up
  useEffect(() => { warmUp(); }, []);

  // first visit: the welcome tour
  useEffect(() => {
    let live = true;
    api.init().then(() => api.settings()).then(s => { if (live && !s?.['robo-seenIntro'] && !ui.modal) ui.open('welcome'); }).catch(() => {});
    return () => { live = false; };
  }, [ui]);

  // picking a module or starting a wire on a narrow screen closes the drawer so the bench is visible
  const tool = robo.tool;
  useEffect(() => { if (tool && narrow && (ui.sheet === 'cat' || ui.sheet === 'side')) ui.set({ sheet: null }); }, [tool, narrow, ui]);
  // leaving the narrow layouts closes their sheets
  useEffect(() => { if (!narrow && ui.sheet) ui.set({ sheet: null, menu: false }); }, [narrow, ui]);
  useEffect(() => { if (!phoneSize && (ui.sheet === 'dock' || ui.sheet === 'phone')) ui.set({ sheet: null }); }, [phoneSize, ui]);
  // phones: the phone asks for more room when its Browser opens a page taller than the sheet ({ snap: 'full' }) and
  // gives it back ({ snap: 'half' }); a height the user picks with the grip wins (ui.requestSheet)
  useEffect(() => {
    const onAsk = e => ui.requestSheet('phone', e?.detail?.snap);
    addEventListener('robotics-phone-expand', onAsk);
    return () => removeEventListener('robotics-phone-expand', onAsk);
  }, [ui]);

  useEffect(() => {
    // Ctrl/Cmd+S saves over the saved design on the bench straight away (like an editor); a design that was never
    // saved, or Ctrl/Cmd+Shift+S, asks for a name first
    const saveAs = () => ui.open('designs', { designsTab: 'save' });
    const save = () => (robo.designId != null ? robo.saveOver() : saveAs());
    const open = () => ui.open('designs', { designsTab: 'open' });
    const onKey = e => {
      if (e.defaultPrevented || ui.modal || ui.confirm || ui.pinout) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (mod && k === 'Enter') { e.preventDefault(); robo.running ? robo.stop() : robo.run(); return; }
      if (mod && !e.altKey && k === 's') { e.preventDefault(); e.shiftKey ? saveAs() : save(); return; }
      if (mod && !e.shiftKey && !e.altKey && k === 'o') { e.preventDefault(); open(); return; }
      if (typingIn(e.target)) return;
      if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? robo.redo() : robo.undo(); return; }
      if (mod && k === 'y') { e.preventDefault(); robo.redo(); return; }
      if (mod || e.altKey) return;
      const t = e.target, onPage = t === document.body || t?.tagName === 'CANVAS' || !!t?.closest?.('.rb-stage-wrap');
      if (k === ' ' && onPage) { e.preventDefault(); robo.running ? robo.stop() : robo.run(); }
      else if (k === '/') { e.preventDefault(); if (narrow) ui.set({ sheet: 'cat' }); setTimeout(() => document.getElementById('rb-search')?.focus(), narrow ? 60 : 0); }
      else if (k === '?') { e.preventDefault(); ui.open('help'); }
      else if (k === 'e' || k === 'm' || k === 'b') { e.preventDefault(); ui.open({ e: 'examples', m: 'missions', b: 'build' }[k]); }
      else if (k === 'p') { e.preventDefault(); phoneSize ? ui.set({ sheet: ui.sheet === 'phone' ? null : 'phone' }) : ui.set({ phone: !ui.phone }); }
      else if (k === 'd') {
        e.preventDefault();
        if (phoneSize) ui.set({ sheet: ui.sheet === 'dock' ? null : 'dock' });
        else if (e.shiftKey) ui.toggleDockMax();
        else ui.toggleDock();
      }
      else if (k === 'Escape') {
        if (ui.menu) ui.set({ menu: false });
        else if (robo.tool) robo.tool.kind === 'wire' ? robo.cancelWire() : robo.cancelTool();
        else if (narrow && ui.sheet) ui.set({ sheet: null });
        else if (robo.sel) robo.cancel();
      }
      // the bench handles these itself while it has focus; the same keys work when nothing in particular has focus
      else if (t === document.body && k === 'r' && (robo.tool?.kind === 'place' || robo.sel?.kind === 'device')) {
        robo.tool?.kind === 'place' ? robo.rotateTool(e.shiftKey ? -90 : 90) : robo.rotateDevice(robo.sel.id, e.shiftKey ? -90 : 90);
      }
      else if (t === document.body && (k === 'Delete' || k === 'Backspace') && robo.sel) {
        e.preventDefault();
        robo.sel.kind === 'wire' ? robo.removeWire(robo.sel.id) : robo.removeDevice(robo.sel.id);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [ui, narrow, phoneSize]);

  const sheet = ui.sheet;
  const phoneCol = !phoneSize && ui.phone;
  // phones: a bottom sheet (dock or phone) is open at this height; the bench shrinks to the part above it
  const bottomSheet = phoneSize && (sheet === 'dock' || sheet === 'phone') ? ` rb-sheet-open rb-snap-${ui.sheetSize(sheet)}` : '';
  return (
    <div className={`rb-app${phoneCol ? ' rb-with-phone' : ''}${bottomSheet}`}>
      <Header narrow={narrow} phoneSize={phoneSize} onSave={() => ui.open('designs', { designsTab: 'save' })} onOpen={() => ui.open('designs', { designsTab: 'open' })} />
      {narrow && !phoneSize && (
        <div className="rb-drawer-btns">
          <button className={sheet === 'cat' ? 'on' : ''} aria-pressed={sheet === 'cat'} onClick={() => ui.set({ sheet: sheet === 'cat' ? null : 'cat' })}><Icon n="parts" size={16} />Modules</button>
          <button className={sheet === 'side' ? 'on' : ''} aria-pressed={sheet === 'side'} onClick={() => ui.set({ sheet: sheet === 'side' ? null : 'side' })}><Icon n="sliders" size={16} />{robo.sel ? 'Inspector' : 'Design'}</button>
        </div>
      )}
      <aside className={`rb-catcol${sheet === 'cat' ? ' open' : ''}`} aria-label="Module catalog">
        {narrow && <button className="rb-ib sm rb-drawer-x" onClick={() => ui.set({ sheet: null })} aria-label="Close the catalog"><Icon n="close" size={16} /></button>}
        <Catalog />
      </aside>
      <main className="rb-main">
        <div className="rb-stage-wrap">
          <Stage />
          <Toasts narrow={narrow} />
        </div>
        <Dock narrow={narrow} phoneSize={phoneSize} />
      </main>
      {phoneCol && <PhonePanel />}
      {phoneSize && sheet === 'phone' && <PhonePanel sheet />}
      <aside className={`rb-side${sheet === 'side' ? ' open' : ''}`} aria-label={robo.sel ? 'Inspector' : 'Design overview'}>
        {narrow && <button className="rb-ib sm rb-drawer-x" onClick={() => ui.set({ sheet: null })} aria-label="Close the inspector"><Icon n="close" size={16} /></button>}
        <Inspector narrow={narrow} />
      </aside>
      {narrow && (sheet === 'cat' || sheet === 'side') && <div className="rb-scrim" onClick={() => ui.set({ sheet: null })} aria-hidden="true" />}
      {phoneSize && <BottomBar />}
      <Overlays />
    </div>
  );
}
