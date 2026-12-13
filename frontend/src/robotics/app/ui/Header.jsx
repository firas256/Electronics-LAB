// Robotics Lab UI — the top bar: lab switcher, the design's name (click to rename), Run / Stop / Reset with the
// simulation's state and speed, then Examples, Missions, Build sheet, Save, Open, Phone and Help. As the header gets
// narrower (it measures itself; logic.headerLayout decides) the buttons lose their words, then the less used ones fold
// into the "More" menu. The parts that must stay readable (the run state, the speed, the mission chip) never shrink.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import LabSwitch from '../../../shared/LabSwitch.jsx';
import { robo, useRobo } from '../hooks.js';
import { BLANK_SKETCH } from '../controller.js';
import { SPEEDS, fmtSpeed, fmtSimTime, cleanName, hasUnsavedWork, headerLayout } from './logic.js';
import { useUi } from './hooks.js';
import Icon, { Stars } from './icons.jsx';
import { preload } from './lazy.jsx';

function ProjectName() {
  useRobo('project', 'file');
  const [t, setT] = useState(null);
  const commit = () => { if (t != null) { const n = cleanName(t); if (n) robo.setName(n); setT(null); } };
  // the design differs from the saved design it came from (or real work was never saved as a design)
  const changed = hasUnsavedWork(robo.project, robo.dirty, BLANK_SKETCH);
  const why = robo.designId != null ? 'Changed since it was last saved (Save keeps the changes)' : 'Not saved as a design yet (it is autosaved in this browser)';
  return (
    <span className="rb-pname-wrap">
      <input className="rb-pname" value={t ?? robo.project.name} onChange={e => setT(e.target.value)} onBlur={commit} maxLength={80}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setT(null); e.stopPropagation(); setTimeout(() => e.target.blur()); } }}
        aria-label="Design name (click to rename)" aria-describedby={changed ? 'rb-pname-dirty' : undefined} title="Click to rename the design" spellCheck="false" />
      {changed && <span id="rb-pname-dirty" className="rb-pname-dot" title={why}><span className="rb-sr">{why}</span></span>}
    </span>
  );
}

// "Running · 12.4 s", "Stopped", "Code has errors" — what the simulation is doing right now, in a pill of fixed width
// (tabular figures) so the header does not shift as the time counts up; a longer text ends in an ellipsis and is
// shown whole in its tooltip
function RunState() {
  useRobo('run', 'tick', 'compile');
  const bad = Object.values(robo.compiled || {}).some(r => r && r.ok === false);
  const crashed = robo.sim.mcus?.some(d => d.mcu?.state === 'error');
  const t = robo.sim.time;
  const [cls, txt] = robo.running
    ? (crashed ? ['bad', 'Running · a sketch crashed'] : ['on', `Running · ${fmtSimTime(t)}`])
    : bad ? ['bad', 'Code has errors'] : t > 0 ? ['', `Paused · ${fmtSimTime(t)}`] : ['', 'Stopped'];
  return <span className={`rb-state ${cls}`} role="status" aria-live="polite" title={txt}><span className="rb-dot" aria-hidden="true" /><span className="rb-state-t">{txt}</span></span>;
}

function SpeedPicker() {
  useRobo('run');
  return (
    <label className="rb-speed" title="Simulation speed">
      <span className="rb-sr">Simulation speed</span>
      <select value={robo.speed} onChange={e => robo.setSpeed(+e.target.value)} aria-label="Simulation speed">
        {SPEEDS.map(s => <option key={s} value={s}>{fmtSpeed(s)}</option>)}
      </select>
    </label>
  );
}

// the main actions keep their words on wide screens; the rest are icons with tooltips
const LABELLED = new Set(['Examples', 'Missions', 'Build sheet']);

// the header's own width (it is the window's width today, but it is the header that has to fit)
function useWidth(ref) {
  const [w, setW] = useState(() => (typeof innerWidth === 'number' ? innerWidth : 1440));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setW(el.clientWidth);
    if (typeof ResizeObserver !== 'function') return undefined;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function Btn({ icon, label, kbd, onClick, on, cls = '', text, disabled, pre }) {
  const warm = pre ? () => preload(pre) : undefined;
  return (
    <button className={`rb-hb ${cls}${on ? ' on' : ''}`} onClick={onClick} disabled={disabled} aria-label={label} title={kbd ? `${label} (${kbd})` : label} aria-pressed={on === undefined ? undefined : !!on}
      onPointerEnter={warm} onFocus={warm}>
      <Icon n={icon} />{text && <span className="rb-hb-t">{text}</span>}
    </button>
  );
}

const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl+';

export default function Header({ narrow, phoneSize, onSave, onOpen }) {
  useRobo('run', 'mission', 'project', 'ui');
  const ui = useUi();
  const menu = useRef(null);
  const head = useRef(null);
  const width = useWidth(head);
  useEffect(() => {
    if (!ui.menu) return undefined;
    const close = e => { if (!menu.current?.contains(e.target)) ui.set({ menu: false }); };
    const esc = e => { if (e.key === 'Escape') { ui.set({ menu: false }); menu.current?.querySelector('.rb-menu-btn')?.focus(); } };
    addEventListener('pointerdown', close); addEventListener('keydown', esc);
    menu.current?.querySelector('[role="menuitem"]')?.focus();
    return () => { removeEventListener('pointerdown', close); removeEventListener('keydown', esc); };
  }, [ui.menu, ui]);

  const m = robo.mission;
  // which buttons keep their words and which fold into the menu (the run-state pill is hidden below 1100 px by CSS)
  const lay = headerLayout(width, { mission: !!m, phone: !phoneSize, pill: !narrow, phoneSize });
  const folded = lay.menu.length > 0 || !lay.undo;
  useEffect(() => { if (!folded && ui.menu) ui.set({ menu: false }); }, [folded, ui, ui.menu]);
  const items = [
    ['book', 'Examples', () => ui.open('examples'), 'E'],
    ['flag', 'Missions', () => ui.open('missions'), 'M'],
    ['sheet', 'Build sheet', () => ui.open('build'), 'B'],
    ['save', 'Save', onSave, `${MOD}S`],
    ['folder', 'Open', onOpen, `${MOD}O`],
    ['help', 'Help and shortcuts', () => ui.open('help'), '?'],
  ];
  const menuKey = e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = [...menu.current.querySelectorAll('[role="menuitem"]')], i = list.indexOf(document.activeElement);
    list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
  };

  return (
    <header className="rb-head" ref={head}>
      <LabSwitch current="robotics" />
      <div className="rb-head-name">
        <ProjectName />
        {m && (
          <button className={`rb-mchip${lay.chip ? '' : ' rb-mchip-sm'}`} onClick={() => ui.open('missions')} title="Missions"
            aria-label={lay.chip ? undefined : `Mission ${robo.missions.indexOf(m.def) + 1}: all missions`}>
            <Icon n="flag" size={14} /><span className="rb-mchip-t">Mission {robo.missions.indexOf(m.def) + 1}</span><Stars n={robo.progress[m.def.id] || 0} size={11} />
          </button>
        )}
      </div>

      <div className="rb-run" role="group" aria-label="Simulation">
        <button className={`rb-runbtn${robo.running ? ' stop' : ''}`} onClick={() => (robo.running ? robo.stop() : robo.run())} title={robo.running ? `Stop (Space or ${MOD}Enter)` : `Run: compile every sketch and start (Space or ${MOD}Enter)`}>
          <Icon n={robo.running ? 'stop' : 'play'} /><span>{robo.running ? 'Stop' : 'Run'}</span>
        </button>
        <Btn icon="reset" label="Reset: power-cycle every board (the sketches start again)" onClick={() => robo.reset()} />
        <SpeedPicker />
        <RunState />
      </div>

      <div className="rb-tools">
        {lay.undo && (
          <>
            <Btn icon="undo" label="Undo" kbd={`${MOD}Z`} onClick={() => robo.undo()} disabled={!robo.canUndo} cls="rb-hide-sm" />
            <Btn icon="redo" label="Redo" kbd={`${MOD}Shift+Z`} onClick={() => robo.redo()} disabled={!robo.canRedo} cls="rb-hide-sm" />
            <span className="rb-sep rb-hide-sm" />
          </>
        )}
        {items.filter(([, label]) => lay.bar.includes(label)).map(([icon, label, fn, kbd]) => {
          const word = lay.labels && LABELLED.has(label);
          return <Btn key={label} icon={icon} label={label} kbd={kbd} onClick={fn} text={word ? label : null} cls={word ? 'rb-labelled' : ''} pre={icon === 'sheet' ? 'build' : undefined} />;
        })}
        {!phoneSize && <Btn icon="phone" label={ui.phone ? 'Hide the phone' : 'Show the phone'} kbd="P" onClick={() => ui.set({ phone: !ui.phone, menu: false })} on={ui.phone} text={lay.labels ? 'Phone' : null} cls={lay.labels ? 'rb-labelled' : ''} />}
        {folded && (
          <div className="rb-menu" ref={menu}>
            <Btn icon="menu" label="More" onClick={() => ui.set({ menu: !ui.menu })} on={ui.menu} cls="rb-menu-btn" />
            {ui.menu && (
              <div className="rb-menu-list" role="menu" aria-label="More" onKeyDown={menuKey}>
                {!lay.undo && (
                  <>
                    <button role="menuitem" onClick={() => { ui.set({ menu: false }); robo.undo(); }} disabled={!robo.canUndo}><Icon n="undo" /><span>Undo</span></button>
                    <button role="menuitem" onClick={() => { ui.set({ menu: false }); robo.redo(); }} disabled={!robo.canRedo}><Icon n="redo" /><span>Redo</span></button>
                  </>
                )}
                {items.filter(([, label]) => lay.menu.includes(label)).map(([icon, label, fn, kbd]) => (
                  <button key={label} role="menuitem" onClick={() => { ui.set({ menu: false }); fn(); }}><Icon n={icon} /><span>{label}</span>{kbd && <kbd>{kbd}</kbd>}</button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
