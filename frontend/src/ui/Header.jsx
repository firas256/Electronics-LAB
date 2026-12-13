import { useGame, game } from './hooks.js';
import { LEVELS } from '../sim/levels.js';
import { I } from './icons.jsx';
import LabSwitch from '../shared/LabSwitch.jsx';

const B = ({ on, label, onClick, children, disabled, cls = '' }) => (
  <button className={`hbtn ${cls}${on ? ' on' : ''}`} onClick={onClick} aria-label={label} title={label} aria-pressed={on === undefined ? undefined : !!on} disabled={disabled}>{children}</button>
);

export default function Header({ drawer, setDrawer }) {
  useGame('ui');
  const L = game.level;
  return (
    <header className="top">
      <LabSwitch current="electronics" />
      <button className="lvbtn" onClick={() => game.openLevels()} aria-label="Choose a mission">
        <span className="ch">{L?.sandbox ? 'Free build' : `${L?.chapter ?? ''} · ${game.li + 1} / ${LEVELS.length}`}</span>
        <span className="ti">{L?.title ?? ''}</span>
        {I.grid}
      </button>
      <div className="tools">
        <B label={game.paused ? 'Run the simulation (Space)' : 'Pause the simulation (Space)'} on={game.paused} onClick={() => game.togglePause()}>{game.paused ? I.play : I.pause}</B>
        <B label="Simulation speed" onClick={() => game.cycleSpeed()} cls="txt">{game.speed === 1 ? '1×' : game.speed === 0.25 ? '¼×' : '⅒×'}</B>
        <span className="sep" />
        <B label="Show current flow" on={game.showFlow} onClick={() => game.toggleFlow()} cls="lab">{I.flow}<span>Current</span></B>
        <B label="Colour the board by voltage" on={game.showVolt} onClick={() => game.toggleVolt()} cls="lab">{I.volt}<span>Voltage</span></B>
        <span className="sep" />
        <B label="Undo (Ctrl+Z)" onClick={() => game.undo()} disabled={!game.undoS.length}>{I.undo}</B>
        <B label="Redo (Ctrl+Shift+Z)" onClick={() => game.redo()} disabled={!game.redoS.length}>{I.redo}</B>
        <B label={game.snd.on ? 'Mute' : 'Sound on'} onClick={() => game.toggleSound()}>{game.snd.on ? I.sound : I.mute}</B>
        <B label="How to play" onClick={() => { game.overlay = 'intro'; game.emit(); }}>{I.help}</B>
        <span className="drawers">
          <B label="Components" on={drawer === 'cat'} onClick={() => setDrawer(drawer === 'cat' ? null : 'cat')}>{I.parts}</B>
          <B label="Mission" on={drawer === 'side'} onClick={() => setDrawer(drawer === 'side' ? null : 'side')}>{I.flag}</B>
        </span>
      </div>
    </header>
  );
}
