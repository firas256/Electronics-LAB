import { useEffect, useRef } from 'react';
import { useGame, game } from './hooks.js';
import { Scene3D } from '../three/Scene3D.js';
import { voltColor } from '../three/board.js';
import Instruments from './Instruments.jsx';
import { I } from './icons.jsx';

function Mode() { useGame('ui'); const t = game.modeText; return t ? <div className="banner" role="status">{t}</div> : null; }
function Tip() { useGame('tip'); return game.tip ? <div className="tip">{game.tip}</div> : null; }
function Toasts() {
  useGame('toast');
  return <div className="toasts" aria-live="polite">{game.toasts.map(t => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}</div>;
}
function Env() {
  useGame('tick');
  const L = game.level, env = game.sim?.env;
  if (!L || !env || !(L.showLight || L.showTemp)) return null;
  return (
    <div className="env panel-float">
      {L.showLight && <label>Room light <b>{env.lux < 10 ? env.lux.toFixed(1) : Math.round(env.lux)} lux</b>
        <input type="range" min="-1" max="4" step="0.01" value={Math.log10(Math.max(0.1, env.lux))} onChange={e => { const v = 10 ** +e.target.value; game.setEnv('lux', v < 10 ? Math.round(v * 10) / 10 : Math.round(v)); }} /></label>}
      {L.showTemp && <label>Room temperature <b>{env.tempC.toFixed(1)} °C</b>
        <input type="range" min="-20" max="60" step="0.5" value={env.tempC} onChange={e => game.setEnv('tempC', +e.target.value)} /></label>}
    </div>
  );
}
function Status() { useGame('tick'); return game.status ? <div className="status">{game.status}</div> : null; }
function Legend() {
  useGame('ui', 'tick');
  if (!game.showVolt) return null;
  const vm = game.voltMax || 9;
  return (
    <div className="legend panel-float" aria-label="Voltage colours">
      <span>0 V</span><span className="bar" style={{ background: `linear-gradient(90deg, ${[0, 0.35, 0.7, 1].map(k => voltColor(k, 1)).join(',')})` }} /><span>{vm.toFixed(1)} V</span>
    </div>
  );
}
function CamBtns() {
  return (
    <div className="cam panel-float" role="group" aria-label="Camera">
      <button className="icon-btn" onClick={() => game.camera('persp')} title="3D view (V)" aria-label="3D view">{I.cube}</button>
      <button className="icon-btn" onClick={() => game.camera('top')} title="Top view (T)" aria-label="Top view">{I.top}</button>
      <button className="icon-btn" onClick={() => game.camera('fit')} title="Fit the board (0)" aria-label="Fit the board">{I.fit}</button>
    </div>
  );
}

export default function Stage() {
  const box = useRef(null);
  useEffect(() => {
    const s = new Scene3D(box.current, game);
    if (import.meta.env.DEV) window.__lab = { game, scene: s }; // dev-only handle for debugging in the browser console
    return () => s.dispose();
  }, []);
  return (
    <main className="stage">
      <div className="viewport" ref={box} />
      <Mode /><Env /><Status /><Legend /><Toasts /><Tip /><CamBtns />
      <Instruments />
    </main>
  );
}
