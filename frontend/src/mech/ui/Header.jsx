// Mechanics Lab — top bar: lab switcher, mission picker, run controls, undo/redo, labels, help and the drawer
// buttons used on narrow screens.
import LabSwitch from '../../shared/LabSwitch.jsx';
import Icon, { Stars } from './icons.jsx';
import { useLab } from './hooks.js';

function SimTime({ lab }) {
  useLab(lab, 'tick');
  return <span className="mech-time" aria-label="Simulated time">{lab.sim.time.toFixed(1)} s</span>;
}

function Btn({ icon, label, kbd, onClick, on, disabled, className = '' }) {
  return (
    <button className={`mech-ib ${on ? 'on' : ''} ${className}`} onClick={onClick} disabled={disabled} title={kbd ? `${label} (${kbd})` : label} aria-label={label} aria-pressed={on === undefined ? undefined : !!on}>
      <Icon n={icon} />
    </button>
  );
}

export default function Header({ lab, drawers, setDrawer }) {
  useLab(lab, 'ui');
  const m = lab.mission, k = lab.missionIndex;
  return (
    <header className="mech-head">
      <LabSwitch current="mechanics" />
      <button className="mech-mission-btn" onClick={() => lab.show('missions')} title="Choose a mission (M)">
        <Icon n="flag" size={16} />
        {m ? (<><span className="mech-mbn">{k + 1}</span><span className="mech-mtitle">{m.title}</span><Stars n={lab.progress[m.id] || 0} size={12} /></>) : <span className="mech-mtitle">Sandbox</span>}
        <Icon n="down" size={14} />
      </button>
      <div className="mech-run" role="group" aria-label="Simulation">
        <button className={`mech-play ${lab.playing ? 'on' : ''}`} onClick={() => lab.togglePlay()} title={lab.playing ? 'Pause (Space)' : 'Play (Space)'} aria-label={lab.playing ? 'Pause' : 'Play'}>
          <Icon n={lab.playing ? 'pause' : 'play'} />
        </button>
        <Btn icon="step" label="Step 0.05 s" kbd="." onClick={() => lab.stepOnce()} />
        <Btn icon="restart" label="Restart from the start pose" onClick={() => lab.restart()} />
        <button className="mech-speed" onClick={() => lab.cycleSpeed()} title="Simulation speed (click to change)" aria-label={`Speed ${lab.speed} times`}>{lab.speed}×</button>
        <SimTime lab={lab} />
      </div>
      <div className="mech-tools" role="group" aria-label="Edit">
        <Btn icon="undo" label="Undo" kbd="Ctrl+Z" onClick={() => lab.undo()} disabled={!lab.undoS.length} />
        <Btn icon="redo" label="Redo" kbd="Ctrl+Shift+Z" onClick={() => lab.redo()} disabled={!lab.redoS.length} />
        <Btn icon="tag" label="Labels over axles" kbd="L" onClick={() => lab.toggleLabels()} on={lab.labels} className="mech-wide" />
        <Btn icon="help" label="Help and shortcuts" kbd="?" onClick={() => lab.show('help')} className="mech-wide" />
      </div>
      <div className="mech-drawer-btns">
        <Btn icon="parts" label="Parts" onClick={() => setDrawer(drawers === 'cat' ? null : 'cat')} on={drawers === 'cat'} />
        <Btn icon="panel" label="Mission and details" onClick={() => setDrawer(drawers === 'side' ? null : 'side')} on={drawers === 'side'} />
      </div>
    </header>
  );
}
