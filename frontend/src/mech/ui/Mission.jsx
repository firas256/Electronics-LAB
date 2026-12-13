// Mechanics Lab — the mission panel (brief, parts needed, goal, test, stars, hints) and the sandbox panel (saved
// designs).
import { useState } from 'react';
import { PARTS } from '../engine/index.js';
import { partTitle, linkTitle, toolFromNeed, starList } from './logic.js';
import Icon, { Stars } from './icons.jsx';
import { useLab } from './hooks.js';

const needTitle = n => (n.link ? linkTitle({ type: n.type, props: n.props || {} }) : partTitle({ type: n.type, props: { ...PARTS[n.type].props, ...(n.props || {}) }, at: {} }));

function Needs({ lab, onPicked }) {
  useLab(lab, 'design', 'ui');
  const list = lab.needs(), t = lab.tool;
  return (
    <ul className="mech-needs">
      {list.map(({ need: n, have, ok }, k) => {
        const tool = toolFromNeed(n), on = t && t.kind === tool.kind && t.type === tool.type && JSON.stringify(t.props) === JSON.stringify(tool.props);
        return (
          <li key={k} className={ok ? 'ok' : ''}>
            <button onClick={() => { lab.pick(tool); onPicked?.(); }} className={on ? 'on' : ''} title={`Pick ${needTitle(n)} to place`}>
              <span className="mech-need-n">{Math.min(have, n.n)}/{n.n}</span>
              <span className="mech-need-t"><b>{needTitle(n)}</b>{n.note && <small>{n.note}</small>}</span>
              {ok ? <Icon n="check" size={16} /> : <span className="mech-need-go">Pick</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function MissionPanel({ lab, onPicked }) {
  useLab(lab, 'ui');
  const m = lab.mission, r = lab.result, k = lab.missionIndex;
  return (
    <div className="mech-mission">
      <div className="mech-mission-head">
        <span className="mech-mnum">Mission {k + 1} of {lab.missions.length}</span>
        <Stars n={lab.progress[m.id] || 0} />
      </div>
      <h2>{m.title}</h2>
      <p className="mech-brief">{m.brief}</p>
      <div className="mech-goal"><Icon n="flag" size={16} /><span><b>Goal</b>{m.goal.text}</span></div>
      <h3>Parts to add</h3>
      <Needs lab={lab} onPicked={onPicked} />
      <button className="mech-btn primary big" onClick={() => lab.runTest()}><Icon n="play" size={16} /> Run the test</button>
      {r && (
        <div className={`mech-result ${r.pass ? 'pass' : 'fail'}`} role="status">
          <b>{r.pass ? 'It works!' : 'Not yet'}</b>
          {r.notes.map((n, i) => <p key={i}>{n}</p>)}
          {r.pass && <ul className="mech-starlist">{starList(m, r).map((s, i) => <li key={i} className={s.got ? 'got' : ''}><Stars n={s.got ? 1 : 0} of={1} /> {s.text}</li>)}</ul>}
        </div>
      )}
      <h3>Stars</h3>
      <ul className="mech-starlist">{(m.stars || []).map((s, i) => <li key={i}><Icon n="star" size={13} /> {s.text}</li>)}</ul>
      <h3>Hints</h3>
      {lab.hints > 0 && <ol className="mech-hints">{m.hints.slice(0, lab.hints).map((h, i) => <li key={i}>{h}</li>)}</ol>}
      {lab.hints < m.hints.length
        ? <button className="mech-btn ghost" onClick={() => lab.showHint()}><Icon n="bulb" size={16} /> {lab.hints ? 'Another hint' : 'Show a hint'} ({lab.hints + 1} of {m.hints.length})</button>
        : <p className="mech-mute">That's every hint.</p>}
      {(r?.pass || (lab.progress[m.id] || 0) > 0) && (
        <details className="mech-learn" open={!!r?.pass}><summary>Why it works</summary><p>{m.learn}</p></details>
      )}
      <div className="mech-actions">
        <button className="mech-btn ghost" onClick={() => lab.openMission(lab.missions[k - 1]?.id)} disabled={k <= 0}><Icon n="left" size={16} /> Previous</button>
        <button className={`mech-btn ${lab.resetArmed ? 'danger' : 'ghost'}`} onClick={() => lab.resetMission()}><Icon n="restart" size={16} /> {lab.resetArmed ? 'Click again to clear your parts' : 'Start over'}</button>
        <button className="mech-btn ghost" onClick={() => lab.nextMission()}>{k + 1 < lab.missions.length ? 'Next' : 'Sandbox'} <Icon n="right" size={16} /></button>
      </div>
    </div>
  );
}

export function SandboxPanel({ lab }) {
  useLab(lab, 'ui');
  const [name, setName] = useState('');
  const [armed, setArm] = useState(null);           // a saved design is deleted on the second click
  const save = e => {
    e.preventDefault();
    const n = name.trim() || `Design ${new Date().toLocaleString()}`;
    lab.saveDesign(n.slice(0, 80)); setName('');
  };
  return (
    <div className="mech-mission">
      <div className="mech-mission-head"><span className="mech-mnum">Sandbox</span></div>
      <h2>Build anything</h2>
      <p className="mech-brief">Every part is here and nothing is fixed. Try a gear train, a belt drive, a crank and slider, or a winch. Click a part to see the ratios that drive it.</p>
      <h3>Save this design</h3>
      <form className="mech-inline mech-save" onSubmit={save}>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Name it, e.g. Clock train" aria-label="Design name" maxLength={80} />
        <button className="mech-btn primary"><Icon n="save" size={16} /> Save</button>
      </form>
      {lab.apiOnline === false && <p className="mech-note">The lab server isn't running, so designs are kept in this browser only.</p>}
      <h3>Saved designs</h3>
      {lab.designs.length ? (
        <ul className="mech-designs">
          {lab.designs.map(d => (
            <li key={d.id}>
              <button className="mech-dname" onClick={() => lab.openDesign(d.id)} title="Open this design"><Icon n="folder" size={15} /> {d.name}<small>{d.parts ?? ''}{d.parts != null ? ' parts' : ''}</small></button>
              {armed === d.id
                ? <button className="mech-chip danger" onClick={() => { setArm(null); lab.deleteDesign(d.id); }} onBlur={() => setArm(null)} autoFocus>Delete?</button>
                : <button className="mech-ib sm" onClick={() => setArm(d.id)} aria-label={`Delete ${d.name}`} title="Delete"><Icon n="trash" size={14} /></button>}
            </li>
          ))}
        </ul>
      ) : <p className="mech-mute">Nothing saved yet.</p>}
      <div className="mech-actions">
        <button className={`mech-btn ${lab.resetArmed ? 'danger' : 'ghost'}`} onClick={() => lab.resetMission()}><Icon n="trash" size={16} /> {lab.resetArmed ? 'Click again to clear the wall' : 'Clear the wall'}</button>
        <button className="mech-btn ghost" onClick={() => lab.show('missions')}><Icon n="flag" size={16} /> Missions</button>
      </div>
    </div>
  );
}

