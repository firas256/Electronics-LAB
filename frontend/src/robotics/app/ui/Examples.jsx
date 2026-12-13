// Robotics Lab UI — the examples gallery: complete, working projects (area C) as cards with level, board, tags and a
// short description. Opening one asks first when it would replace unsaved work. The list is loaded on first use: the
// dialog says "Loading…" until it is there (it used to say "No example matches" while the list was still on its way),
// and "Couldn't load the examples." with a Try again button when the load failed (robo.loadFailed).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MODULE } from '../../manifest.js';
import { robo, useRobo } from '../hooks.js';
import { filterExamples, boardsOf, partCount, LEVELS, levelName, lazyListState } from './logic.js';
import { okToReplace } from './guard.js';
import Modal from './Modal.jsx';
import Icon from './icons.jsx';
import { Thumb } from './Catalog.jsx';

// the part that shows what the example is about: a kit, else the most interesting module, else the board
function heroOf(project) {
  const devs = project?.devices || [];
  const score = d => { const g = MODULE[d.type]?.group; return g === 'Robot kits' ? 5 : g === 'Displays & LEDs' || g === 'Servos & motors' ? 4 : g === 'Sensors' || g === 'Communication' ? 3 : MODULE[d.type]?.mcu ? 1 : 2; };
  return devs.slice().sort((a, b) => score(b) - score(a))[0] || null;
}

const NONE = [];

// A list the controller loads on first use ('examples' | 'missions'): the dialog tries to load it when it opens (at
// once, even after an earlier failure) and again on Try again → { state: 'list' | 'loading' | 'failed', retry }.
// The dialog re-renders on 'ui', which the controller emits when a load succeeds or fails.
export function useLazyList(what) {
  const [busy, setBusy] = useState(true);
  const live = useRef(true);
  const retry = useCallback(() => {
    setBusy(true);
    const load = what === 'examples' ? robo.loadExamples : robo.loadMissions;
    return Promise.resolve(load?.call(robo)).catch(() => null).finally(() => { if (live.current) setBusy(false); });
  }, [what]);
  useEffect(() => {
    live.current = true;
    retry();
    return () => { live.current = false; };
  }, [retry]);
  return { state: lazyListState(robo, what, busy), retry };
}

// "Couldn't load the examples." and a button to try again
export function LoadFailed({ what, retry }) {
  return (
    <div className="rb-loadfail" role="alert">
      <Icon n="warn" size={18} />
      <p>Couldn’t load the {what}. Check your connection, then try again. Reloading the page also helps.</p>
      <button className="rb-btn sm" onClick={retry}><Icon n="rotate" size={14} />Try again</button>
    </div>
  );
}

export default function Examples({ onClose }) {
  useRobo('ui');
  const [level, setLevel] = useState('all');
  const [q, setQ] = useState('');
  const { state, retry } = useLazyList('examples');
  // (the list is read only once it is there: reading robo.examples starts a load of its own)
  const all = state === 'list' ? robo.examples : NONE;
  const list = useMemo(() => filterExamples(all, { level, q }), [all, level, q]);
  const open = async ex => {
    if (!(await okToReplace(`The example “${ex.title}”`))) return;
    if (await robo.loadExample(ex.id)) onClose();
  };
  return (
    <Modal title="Examples" sub="Complete projects that work: open one, press Run, then change it." onClose={onClose} size="rb-wide" className="rb-ex-dlg" initial="#rb-ex-q">
      <div className="rb-filter">
        <label className="rb-search rb-search-sm">
          <Icon n="search" size={16} />
          <input id="rb-ex-q" value={q} onChange={e => setQ(e.target.value)} placeholder="Search: arm, car, esp32, oled…" aria-label="Search the examples" />
        </label>
        <div className="rb-chips" role="group" aria-label="Level">
          {[['all', 'All'], ...LEVELS].map(([k, t]) => <button key={k} className={`rb-chip${level === k ? ' on' : ''}`} aria-pressed={level === k} onClick={() => setLevel(k)}>{t}</button>)}
        </div>
      </div>
      {state === 'failed' ? (
        <LoadFailed what="examples" retry={retry} />
      ) : state === 'loading' ? (
        <p className="rb-empty" role="status">Loading the examples…</p>
      ) : list.length ? (
        <ul className="rb-cards">
          {list.map(ex => {
            const hero = heroOf(ex.project);
            return (
              <li key={ex.id}>
                <button className="rb-xcard" onClick={() => open(ex)}>
                  <span className="rb-xcard-top">
                    {hero && <Thumb type={hero.type} props={hero.props} />}
                    <span className={`rb-level ${ex.level}`}>{levelName(ex.level)}</span>
                  </span>
                  <b className="rb-xcard-t">{ex.title}</b>
                  <span className="rb-xcard-board"><Icon n="cpu" size={14} />{boardsOf(ex.project) || 'No board'} · {partCount(ex.project)} part{partCount(ex.project) === 1 ? '' : 's'}</span>
                  <span className="rb-xcard-blurb">{ex.blurb}</span>
                  {ex.tags?.length > 0 && <span className="rb-tags">{ex.tags.slice(0, 5).map(t => <span key={t} className="rb-tagchip">{t}</span>)}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rb-empty">No example matches. Try another word or level.</p>
      )}
    </Modal>
  );
}
