import { useEffect, useState } from 'react';
import { useGame, game } from './ui/hooks.js';
import Header from './ui/Header.jsx';
import Catalog from './ui/Catalog.jsx';
import Stage from './ui/Stage.jsx';
import Side from './ui/Side.jsx';
import Overlays from './ui/Overlays.jsx';

export default function App() {
  useGame('ui');
  const [drawer, setDrawer] = useState(null);
  useEffect(() => {
    game.boot();
    const k = e => game.key(e);
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  // close drawers once a part is picked or the board is touched
  useEffect(() => game.subscribe('ui', () => { if (game.tool || game.drag) setDrawer(null); }), []);
  if (!game.ready) return <div className="boot">Loading the lab…</div>;
  return (
    <div className={`app${drawer ? ' drawer-' + drawer : ''}`}>
      <Header drawer={drawer} setDrawer={setDrawer} />
      <Catalog />
      <Stage />
      <Side />
      <Overlays />
    </div>
  );
}
