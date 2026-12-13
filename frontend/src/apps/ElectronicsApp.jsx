import { useEffect, useState } from 'react';
import { useGame, game } from '../ui/hooks.js';
import { PIN_PEEK_LINGER } from '../game/Game.js';
import Header from '../ui/Header.jsx';
import Catalog from '../ui/Catalog.jsx';
import Stage from '../ui/Stage.jsx';
import Side from '../ui/Side.jsx';
import Overlays from '../ui/Overlays.jsx';
import '../styles.css';

// The breadboard electronics lab (route #/electronics).
// true while the media query matches
function useMedia(q) {
  const [on, setOn] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q), f = () => setOn(m.matches); m.addEventListener('change', f); f(); return () => m.removeEventListener('change', f); }, [q]);
  return on;
}

export default function ElectronicsApp() {
  useGame('ui', 'pin');
  const [drawer, setDrawer] = useState(null);
  const narrow = useMedia('(max-width: 1000px)');
  useEffect(() => {
    if (!game.ready && !game.booting) { game.booting = true; game.boot(); }
    const k = e => game.key(e);
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  // close drawers once a part is picked or the board is touched
  useEffect(() => game.subscribe('ui', () => { if (game.tool || game.drag) setDrawer(null); }), []);
  // the inspector drawer covers the board on a narrow screen: while one of its pins is pointed at, only the pinout
  // card stays and the lit hole on the board shows around it (a tap beside the card brings the drawer back). It lingers
  // a moment after the pin is let go (PIN_PEEK_LINGER), so sliding the mouse from pin to pin doesn't flicker.
  const want = narrow && drawer === 'side' && !!(game.ready && game.pinHole());
  const [linger, setLinger] = useState(false);
  useEffect(() => {
    if (want) { setLinger(false); return () => { if (!game.peekEnded) setLinger(true); }; } // none after a tap beside the card
    const t = setTimeout(() => setLinger(false), PIN_PEEK_LINGER);
    return () => clearTimeout(t);
  }, [want]);
  const peek = want || (linger && narrow && drawer === 'side');
  game.pinPeek = peek;
  if (!game.ready) return <div className="boot">Loading the lab…</div>;
  const endPeek = e => { if (e.target.closest('.side') && !e.target.closest('.po-insp')) { e.preventDefault(); e.stopPropagation(); game.endPinPeek(); } };
  return (
    <div className={`app${drawer ? ' drawer-' + drawer : ''}${peek ? ' pin-peek' : ''}`} onPointerDownCapture={peek ? endPeek : undefined}>
      <Header drawer={drawer} setDrawer={setDrawer} />
      <Catalog />
      <Stage />
      <Side />
      <Overlays />
    </div>
  );
}
