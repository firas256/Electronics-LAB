// Robotics Lab UI — the missions list: every mission open in a suggested order (none locked), stars earned so far,
// which missions have a half-built design waiting (opening one brings it back), and the way back to free building.
// Starting a mission keeps the free-build design safe (it comes back on exit).
import { robo, useRobo } from '../hooks.js';
import { levelName, missionLabel } from './logic.js';
import Modal from './Modal.jsx';
import { useLazyList, LoadFailed } from './Examples.jsx';
import Icon, { Stars } from './icons.jsx';

// a mission's half-built design kept by the controller ('robotics:mission:<id>'), if any
const NONE = [];
const keptBuild = id => {
  try { const k = robo.missionKey?.(id); return !!(k && robo.storage?.get?.(k, null)?.devices?.length); } catch { return false; }
};

export default function Missions({ onClose }) {
  useRobo('mission', 'ui');
  const { state, retry } = useLazyList('missions');
  const list = state === 'list' ? robo.missions : NONE, cur = robo.mission?.def?.id;
  const total = list.reduce((a, m) => a + (robo.progress[m.id] || 0), 0);
  const start = id => { if (id !== cur) robo.startMission(id); onClose(); };
  return (
    <Modal title="Missions" sub="Short challenges that teach what matters when you build robots for real. Do them in any order." onClose={onClose} size="rb-wide"
      head={list.length > 0 && <span className="rb-mute rb-total" aria-label={`${total} of ${list.length * 3} stars`}><Stars n={1} of={1} size={14} /> {total} / {list.length * 3}</span>}>
      {state === 'failed' ? (
        <LoadFailed what="missions" retry={retry} />
      ) : state === 'loading' ? (
        <p className="rb-empty" role="status">Loading the missions…</p>
      ) : (
        <ol className="rb-mlist">
          {list.map((m, i) => (
            <li key={m.id}>
              <button className={`rb-mcard${m.id === cur ? ' cur' : ''}`} onClick={() => start(m.id)} aria-current={m.id === cur ? 'true' : undefined}>
                <span className="rb-mcard-n">{i + 1}</span>
                <span className="rb-mcard-b">
                  <span className="rb-mcard-top"><b>{m.title}</b>{m.level && <span className={`rb-level ${m.level}`}>{levelName(m.level)}</span>}</span>
                  <span className="rb-mcard-brief">{m.brief}</span>
                </span>
                <span className="rb-mcard-r">
                  <Stars n={robo.progress[m.id] || 0} size={14} />
                  <span className="rb-small rb-mute">{missionLabel(m.id, cur, robo.progress[m.id] || 0, m.id !== cur && keptBuild(m.id))}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {cur && (
        <div className="rb-dlg-acts rb-end-acts">
          <button className="rb-btn" onClick={() => { robo.exitMission(); onClose(); }}><Icon n="close" size={16} />Exit the mission and go back to free building</button>
        </div>
      )}
    </Modal>
  );
}
