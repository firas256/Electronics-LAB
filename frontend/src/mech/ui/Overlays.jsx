// Mechanics Lab — dialogs: the short help for first-time visitors, the mission picker and the win card.
import { useEffect, useRef } from 'react';
import Icon, { Stars } from './icons.jsx';
import { starList } from './logic.js';
import { useLab } from './hooks.js';

function Dialog({ lab, label, className = '', children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.querySelector('button, [href], input')?.focus(); }, []);
  return (
    <div className="mech-overlay" onPointerDown={e => { if (e.target === e.currentTarget) lab.show(null); }}>
      <div className={`mech-dialog ${className}`} role="dialog" aria-modal="true" aria-label={label} ref={ref}>
        <button className="mech-x mech-dialog-x" onClick={() => lab.show(null)} aria-label="Close"><Icon n="close" size={18} /></button>
        {children}
      </div>
    </div>
  );
}

const KEYS = [
  ['Space', 'Play or pause'], ['.', 'Step 0.05 s'], ['R', 'Turn the part (or the tool)'], ['Del', 'Remove the selected part'],
  ['0 – 5', 'Choose the layer to build in'], ['[  ]', 'Layer in / out'], ['Shift + [  ]', 'Move the selected part in / out'],
  ['H', 'Half holes (for odd gear pairs)'], ['L', 'Labels over axles'], ['F', 'Fit the view'], ['V', 'Front view'],
  ['M', 'Missions'], ['Ctrl + Z', 'Undo'], ['Ctrl + Shift + Z', 'Redo'], ['Esc', 'Cancel'],
];

function Help({ lab }) {
  return (
    <Dialog lab={lab} label="How the Mechanics Lab works" className="mech-help">
      <h2>Welcome to the Mechanics Lab</h2>
      <p className="mech-lead">Build real mechanisms on a pegboard wall: gears, belts, chains, cams, cranks, screws and winches. The motors and loads behave like the real ones, so a weak motor really stalls.</p>
      <ol className="mech-steps">
        <li><b>Pick a part</b> from the parts list (on the left, or the parts button on a phone). A see-through copy follows the pointer: <span className="mech-g">green</span> means it meshes with something, <span className="mech-r">red</span> means it can't go there.</li>
        <li><b>Click a hole</b> to put it down. Axles go through the wall; gears, pulleys and arms slide onto them in front, in <b>layers</b> 0–5 counted out from the wall. Parts mesh only in the same layer.</li>
        <li><b>Press play.</b> Click any part to see its speed, torque and the ratios that drive it. Drag a part to move it.</li>
      </ol>
      <p className="mech-note">Turn the view by dragging empty space, pan with the right button (or Shift + drag), zoom with the wheel or a pinch.</p>
      <h3>Keys</h3>
      <dl className="mech-keys">{KEYS.map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}</dl>
      <div className="mech-actions"><button className="mech-btn primary big" onClick={() => lab.show(null)}>Start building</button></div>
    </Dialog>
  );
}

function Missions({ lab }) {
  const total = lab.missions.reduce((s, m) => s + (lab.progress[m.id] || 0), 0);
  return (
    <Dialog lab={lab} label="Missions" className="mech-missions">
      <h2>Missions</h2>
      <p className="mech-lead">Each one teaches one idea, easiest first. <Stars n={1} of={1} /> {total} of {lab.missions.length * 3} stars.</p>
      <div className="mech-mgrid">
        {lab.missions.map((m, k) => (
          <button key={m.id} className={`mech-mcard ${lab.mission?.id === m.id ? 'cur' : ''}`} onClick={() => lab.openMission(m.id)}>
            <span className="mech-mcard-n">{k + 1}</span>
            <b>{m.title}</b>
            <small>{m.brief}</small>
            <Stars n={lab.progress[m.id] || 0} />
          </button>
        ))}
        <button className={`mech-mcard sandbox ${!lab.mission ? 'cur' : ''}`} onClick={() => lab.openSandbox()}>
          <span className="mech-mcard-n"><Icon n="parts" size={16} /></span>
          <b>Sandbox</b>
          <small>Every part, no goal. Save and open your own designs.</small>
        </button>
      </div>
    </Dialog>
  );
}

function Win({ lab }) {
  const m = lab.mission, r = lab.result;
  if (!m || !r) return null;
  const last = lab.missionIndex + 1 >= lab.missions.length;
  return (
    <Dialog lab={lab} label="Mission complete" className="mech-win">
      <div className="mech-win-stars"><Stars n={r.stars} size={34} /></div>
      <h2>{m.title}: done!</h2>
      {r.notes.map((n, i) => <p key={i} className="mech-lead">{n}</p>)}
      <ul className="mech-starlist">{starList(m, r).map((s, i) => <li key={i} className={s.got ? 'got' : ''}><Stars n={s.got ? 1 : 0} of={1} /> {s.text}</li>)}</ul>
      <p className="mech-learn-text"><b>Why it works.</b> {m.learn}</p>
      <div className="mech-actions">
        <button className="mech-btn ghost" onClick={() => lab.show(null)}>Keep tinkering</button>
        <button className="mech-btn primary big" onClick={() => lab.nextMission()}>{last ? 'Open the sandbox' : 'Next mission'} <Icon n="right" size={16} /></button>
      </div>
    </Dialog>
  );
}

export default function Overlays({ lab }) {
  useLab(lab, 'ui');
  if (lab.overlay === 'help') return <Help lab={lab} />;
  if (lab.overlay === 'missions') return <Missions lab={lab} />;
  if (lab.overlay === 'win') return <Win lab={lab} />;
  return null;
}
