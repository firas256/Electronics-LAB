// Robotics Lab UI — the active mission at the top of the inspector: brief, parts needed (click to pick one), goal and
// live progress, what the check says, hints revealed one at a time, the stars, and the way out. It also says where
// the build on the bench came from: the mission's solution (which earns no stars), the half-built design from last
// time (the controller keeps each mission's work), the untouched starter, or the user's own work; "Start over"
// puts the starter back.
import { useState } from 'react';
import { MODULE } from '../../manifest.js';
import { robo, useRobo } from '../hooks.js';
import { normalizeProject, starterProject } from '../controller.js';
import { needStatus, levelName, buildSig, missionBuild, canBringBack } from './logic.js';
import { ui } from './hooks.js';
import Icon, { Stars } from './icons.jsx';
import { Thumb } from './Catalog.jsx';

const shownHints = new Map();          // mission id → hints revealed (kept while the page is open)

// the bench when each mission was opened (a mission object per opening), and each mission's starter as the bench shows it
const opened = new WeakMap(), starters = new WeakMap();
const remember = () => { const m = robo.mission; if (m && !opened.has(m)) opened.set(m, buildSig(robo.project)); };
robo.on('mission', remember);
remember();
const starterOf = def => (def.starter ? structuredClone(def.starter) : { ...starterProject(), name: def.title });
function starterSig(def) {
  if (!starters.has(def)) { let s = ''; try { s = buildSig(normalizeProject(starterOf(def)).project); } catch { /* none */ } starters.set(def, s); }
  return starters.get(def);
}
// put the mission's starter back on the bench (the controller's restartMission, which undo reverses, when it has one)
const canUndoRestart = () => typeof robo.restartMission === 'function';
const UNDO = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘Z' : 'Ctrl+Z';
export function restartMission(def) {
  if (canUndoRestart()) return robo.restartMission();
  return robo.loadProject(starterOf(def));
}
// the controller adds its own note about a loaded solution to the check's notes; the card already says it
const SOLUTION_NOTE = /solution you loaded/i;


export default function MissionCard({ narrow }) {
  useRobo('mission', 'project', 'run');
  const m = robo.mission;
  const [, setN] = useState(0);
  if (!m) return null;
  const def = m.def, st = m.status || {}, k = robo.missions.indexOf(def);
  const hints = def.hints || [], shown = Math.min(hints.length, shownHints.get(def.id) || 0);
  const best = robo.progress[def.id] || 0;
  const reveal = () => { shownHints.set(def.id, shown + 1); setN(n => n + 1); };
  if (!opened.has(m)) opened.set(m, buildSig(robo.project));
  const build = missionBuild(m, buildSig(robo.project), starterSig(def), opened.get(m));
  const sol = build === 'solution';
  const notes = (st.notes || []).filter(x => !(sol && SOLUTION_NOTE.test(x)));
  const solution = async () => {
    const own = build === 'own' || build === 'resumed', keep = typeof robo.restoreMyBuild === 'function';
    const back = !own ? 'start over from the starter to build it yourself'
      : keep ? '“Bring back my build” on this card puts your own build back, even after you leave the mission, or start over from the starter'
        : `undo (${UNDO}) brings your own build back, or start over from the starter and build it yourself`;
    const text = `${own ? 'Your build for this mission' : 'The starter on the bench'} is replaced by a working one, so you can study how it is wired. `
      + `While the solution is on the bench the mission earns no stars: ${back}.`;
    if (await ui.ask({ title: 'Load the solution?', text, ok: 'Load the solution' })) robo.loadProject(structuredClone(def.solution));
  };
  // the controller says what happened (a toast either way) and one undo puts the solution back
  const bringBack = () => robo.restoreMyBuild();
  const startOver = async () => {
    if ((build === 'own' || build === 'resumed') && !(await ui.ask({
      title: 'Start this mission over?', ok: 'Start over', danger: true,
      text: `Your build for this mission is replaced by the mission’s starter design.${canUndoRestart() ? ` Undo (${UNDO}) brings your build back.` : ''}`,
    }))) return;
    restartMission(def);
  };
  return (
    <div className={`rb-card rb-mission${st.pass && !sol ? ' pass' : ''}`}>
      <div className="rb-m-top">
        <span className="rb-eyebrow">Mission {k + 1}{def.level ? ` · ${levelName(def.level)}` : ''}</span>
        <span className="rb-m-score">
          {sol && <span className="rb-tag note" title="The mission’s solution is on the bench: it earns no stars">Solution loaded</span>}
          <Stars n={sol ? best : Math.max(best, st.stars || 0)} size={14} />
        </span>
      </div>
      <h2>{def.title}</h2>
      <p className="rb-brief">{def.brief}</p>
      {def.needs?.length > 0 && (
        <>
          <h3 className="rb-h3">Parts needed</h3>
          <ul className="rb-needs">
            {def.needs.map((n, i) => {
              const s = needStatus(n, robo.project);
              return (
                <li key={`${def.id}:${n.type}:${i}`} className={s.ok ? 'ok' : ''}>
                  <button className="rb-need" onClick={() => { robo.pick(n.type); if (narrow) ui.set({ sheet: null }); }} title={`Pick a ${MODULE[n.type]?.name}`}>
                    <Thumb type={n.type} size="s" />
                    <span className="rb-need-t"><b>{MODULE[n.type]?.name || n.type}</b>{n.note && <small>{n.note}</small>}</span>
                    <span className="rb-have">{s.have}/{s.n}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {def.ready && (
        <>
          <h3 className="rb-h3">Code is ready</h3>
          <p className="rb-mute rb-small">{def.ready}{def.connect?.length > 0 ? ' It uses these pins:' : ''}</p>
          {def.connect?.length > 0 && (
            <dl className="rb-connect">
              {def.connect.map(([from, to]) => <div key={from}><dt>{from}</dt><dd>{to}</dd></div>)}
            </dl>
          )}
        </>
      )}
      {def.goal && <p className="rb-goal"><Icon n="target" size={16} /><span>{def.goal}</span></p>}
      <div className="rb-progress" role="progressbar" aria-label="Mission progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((st.progress || 0) * 100)}>
        <span style={{ width: `${Math.round((st.progress || 0) * 100)}%` }} />
      </div>
      {sol && (
        <div className="rb-m-state sol" role="status">
          <p><Icon n="info" size={16} /><span><b>Solution loaded</b> — rebuild it yourself or start over to earn stars.{st.pass ? ' It passes the check, but stars only come from your own build.' : ''}</span></p>
          <div className="rb-m-state-acts">
            {canBringBack(m, robo) && <button className="rb-btn sm rb-primary" onClick={bringBack}><Icon n="undo" size={15} />Bring back my build</button>}
            <button className="rb-btn sm" onClick={startOver}><Icon n="reset" size={15} />Start over from the starter</button>
          </div>
        </div>
      )}
      {build === 'resumed' && (
        <div className="rb-m-state" role="status">
          <p><Icon n="check" size={16} /><span><b>Welcome back:</b> your build from last time is on the bench.</span></p>
          <button className="rb-btn sm" onClick={startOver}><Icon n="reset" size={15} />Start over from the starter</button>
        </div>
      )}
      {st.pass && !sol ? (
        <p className="rb-verdict pass"><Icon n="check" size={16} />Mission complete! <Stars n={st.stars} size={14} /></p>
      ) : st.pass ? null : (
        <p className="rb-mute rb-small">{robo.running ? 'Checking while it runs…' : 'Build it, then press Run: the mission is checked once a second while it runs.'}</p>
      )}
      {notes.length > 0 && <ul className="rb-notes">{notes.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      {shown > 0 && <div className="rb-hints">{hints.slice(0, shown).map((h, i) => <p key={i} className="rb-hint"><Icon n="bulb" size={16} />{h}</p>)}</div>}
      <div className="rb-acts">
        {shown < hints.length && <button className="rb-btn sm" onClick={reveal}><Icon n="bulb" size={16} />{shown ? 'Another hint' : 'Show a hint'}</button>}
        {shown >= hints.length && def.solution && <button className="rb-btn sm" onClick={solution}>Load the solution</button>}
        {build === 'own' && <button className="rb-btn sm" onClick={startOver}>Start over</button>}
        <button className="rb-btn sm" onClick={() => ui.open('missions')}>All missions</button>
        <button className="rb-btn sm rb-ghost" onClick={() => robo.exitMission()}>Exit mission</button>
      </div>
      {def.learn && <details className="rb-learn"><summary>What this teaches</summary><p>{def.learn}</p></details>}
    </div>
  );
}
