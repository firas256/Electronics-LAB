// Mechanics Lab: build mechanisms on a pegboard wall and watch them run. The store (ui/store.js) holds the state,
// the 3D workshop (three/MechScene.js) draws it, the panels around it edit and explain it.
import { useEffect, useMemo, useState } from 'react';
import { api } from '../shared/api.js';
import { MechLab } from './ui/store.js';
import { useLab } from './ui/hooks.js';
import Header from './ui/Header.jsx';
import Catalog from './ui/Catalog.jsx';
import Stage from './ui/Stage.jsx';
import Side from './ui/Side.jsx';
import Overlays from './ui/Overlays.jsx';
import './mech.css';

const narrow = () => matchMedia('(max-width: 999px)').matches;

export default function MechApp() {
  const lab = useMemo(() => new MechLab({ api }), []);
  useLab(lab, 'ui');
  const [drawer, setDrawer] = useState(null);           // 'cat' | 'side' on narrow screens
  const [tab, setTab] = useState('mission');

  useEffect(() => { lab.boot(); }, [lab]);
  useEffect(() => {
    const on = e => { if (lab.key(e)) e.preventDefault(); };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [lab]);
  // show the part that was just clicked (not one just placed: the parts list stays in view while building), and the
  // brief of a mission just opened
  const sel = lab.sel, mid = lab.mission?.id;
  useEffect(() => { if (sel && !lab.tool) setTab('part'); }, [sel, lab]);
  useEffect(() => { setTab('mission'); }, [mid]);

  const closeOnNarrow = () => { if (narrow()) setDrawer(null); };
  const openProblems = () => { setTab('problems'); if (narrow()) setDrawer('side'); };

  if (!lab.ready) return <div className="mech-app"><div className="boot">Loading the Mechanics Lab…</div></div>;
  return (
    <div className="mech-app">
      <Header lab={lab} drawers={drawer} setDrawer={setDrawer} />
      <main className="mech-main">
        <aside className={`mech-cat ${drawer === 'cat' ? 'open' : ''}`} aria-label="Parts catalog">
          <Catalog lab={lab} onPicked={closeOnNarrow} />
        </aside>
        <Stage lab={lab} openProblems={openProblems} />
        <aside className={`mech-side ${drawer === 'side' ? 'open' : ''}`} aria-label="Mission and details">
          <Side lab={lab} tab={tab} setTab={setTab} onPicked={closeOnNarrow} />
        </aside>
        {drawer && <div className="mech-scrim" onClick={() => setDrawer(null)} />}
      </main>
      <Overlays lab={lab} />
    </div>
  );
}
