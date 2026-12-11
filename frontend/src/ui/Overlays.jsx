import { useGame, game } from './hooks.js';
import { ALL } from '../game/Game.js';
import { LEVELS } from '../sim/levels.js';
import { I, Stars, Logo } from './icons.jsx';

function Levels({ intro }) {
  const total = LEVELS.reduce((a, L) => a + (game.progress[L.id] || 0), 0);
  return (
    <div className="dlg" role="dialog" aria-modal="true" aria-label={intro ? 'Welcome' : 'Missions'}>
      <div className="dlg-head">
        {intro ? <h1 className="hero"><Logo /> Electronics Lab</h1> : <h1>Missions</h1>}
        <span className="dlg-r"><span className="mute">{total} / {LEVELS.length * 3} stars</span><button className="icon-btn" onClick={() => game.closeOverlay()} aria-label="Close">{I.close}</button></span>
      </div>
      <div className="dlg-body">
        {intro && (
          <div className="how">
            <div><b>A real breadboard, in 3D</b>Each column of five holes is one connected strip; the long rows along the edges are the power rails. Drag to orbit, right-drag to pan, scroll to zoom.</div>
            <div><b>Any component</b>Search the catalog for anything: <i>led</i>, <i>mosfet</i>, <i>330</i>, <i>100uF</i>. Click it, then click holes for its legs. Each mission lists the parts it needs.</div>
            <div><b>Real physics</b>A circuit solver runs every part. LEDs burn without a resistor, capacitors charge, coils kick back. Measure with the multimeter and scope, then press <i>Run the test</i>.</div>
          </div>
        )}
        <div className="lgrid">
          {LEVELS.map((L, i) => (
            <button key={L.id} className={`lcard${i === game.li ? ' cur' : ''}`} onClick={() => game.go(i)}>
              <span className="n"><span>{i + 1} · {L.chapter}</span><Stars n={game.progress[L.id] || 0} size={13} /></span>
              <span className="t">{L.title}</span>
            </button>
          ))}
          <button className={`lcard sb${game.level?.sandbox ? ' cur' : ''}`} onClick={() => game.go(ALL.length - 1)}>
            <span className="n"><span>Free build</span></span><span className="t">Sandbox</span><span className="c">Every part, unlimited</span>
          </button>
        </div>
        {intro && <div className="dlg-foot"><button className="btn primary" onClick={() => game.go(game.li)}>{game.li ? `Continue: ${ALL[game.li].title}` : 'Start mission 1'}</button></div>}
      </div>
    </div>
  );
}

function Win() {
  const L = game.level, n = game.win.stars, next = game.li + 1 < LEVELS.length ? game.li + 1 : ALL.length - 1;
  return (
    <div className="dlg small" role="dialog" aria-modal="true" aria-label="Circuit complete">
      <div className="win">
        <Stars n={n} size={34} />
        <h1>Circuit complete</h1>
        <p>{L.learn}</p>
        <p className="mute">{n < 3 ? [game.burnt ? 'A part burned out on this mission.' : '', game.hints ? 'Hints were used.' : ''].filter(Boolean).join(' ') + ' Replay for all three stars.' : 'Perfect: nothing burned and no hints.'}</p>
        <div className="acts"><button className="btn" onClick={() => game.closeOverlay()}>Stay here</button><button className="btn primary" onClick={() => game.go(next)}>{next === ALL.length - 1 ? 'Open the sandbox' : 'Next mission'}</button></div>
      </div>
    </div>
  );
}

export default function Overlays() {
  useGame('ui');
  if (!game.overlay) return null;
  return (
    <div className="ov" onClick={e => { if (e.target === e.currentTarget) game.closeOverlay(); }}>
      {game.overlay === 'win' && game.win ? <Win /> : <Levels intro={game.overlay === 'intro'} />}
    </div>
  );
}
