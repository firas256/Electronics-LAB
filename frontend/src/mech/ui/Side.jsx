// Mechanics Lab — the right-hand panel: mission (or sandbox), the inspector and the problem list, as tabs.
import Inspector from './Inspector.jsx';
import Problems from './Problems.jsx';
import { MissionPanel, SandboxPanel } from './Mission.jsx';
import Icon from './icons.jsx';
import { useLab } from './hooks.js';

export default function Side({ lab, tab, setTab, onPicked }) {
  useLab(lab, 'ui', 'design');
  const errs = lab.problems.filter(p => p.level === 'error').length, n = lab.problems.length;
  const tabs = [['mission', lab.mission ? 'Mission' : 'Sandbox'], ['part', lab.sel ? lab.sel : 'Part'], ['problems', 'Problems']];
  return (
    <div className="mech-side-in">
      <div className="mech-tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {label}{k === 'problems' && n > 0 && <span className={`mech-count ${errs ? 'bad' : 'warn'}`}>{n}</span>}
          </button>
        ))}
      </div>
      <div className="mech-tabbody" role="tabpanel">
        {tab === 'mission' && (lab.mission ? <MissionPanel lab={lab} onPicked={onPicked} /> : <SandboxPanel lab={lab} />)}
        {tab === 'part' && <Inspector lab={lab} />}
        {tab === 'problems' && <Problems lab={lab} />}
      </div>
      {/* on a phone the top bar has no room for these */}
      <div className="mech-side-foot">
        <button className={lab.labels ? 'on' : ''} onClick={() => lab.toggleLabels()}><Icon n="tag" size={16} /> Labels</button>
        <button onClick={() => lab.show('help')}><Icon n="help" size={16} /> Help</button>
      </div>
    </div>
  );
}
