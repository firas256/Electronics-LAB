// Robotics Lab UI — the first-visit welcome (four short steps) and the help sheet with every shortcut.
import { useEffect, useState } from 'react';
import Modal from './Modal.jsx';
import Icon from './icons.jsx';
import { moveIndex } from './logic.js';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = MAC ? '⌘' : 'Ctrl';
const ALT = MAC ? 'Option' : 'Alt';

const STEPS = [
  { icon: 'parts', title: 'Pick real modules', text: 'The catalog on the left has real boards, servos, drivers, sensors, screens and batteries, each with its real pins. Search by name or part number (sg90, tp4056, esp32 c3), click one, then click the bench to place it. The ⓘ button shows its pinout.' },
  { icon: 'wire', title: 'Wire pin to pin', text: 'Click a pin, then another pin, to run a jumper wire. Red for +, black for GND. Drop small modules on a breadboard to plug them in. Select anything to see where each of its pins goes and the voltage on it.' },
  { icon: 'code', title: 'Program it like the real board', text: 'The Code tab is an Arduino-style editor: write C++, Verify, Upload, and watch the Serial Monitor. Run compiles every board and starts the simulation. The same sketch works on the real board.' },
  { icon: 'bolt', title: 'Find out if it would really work', text: 'Weak supplies brown out, missing grounds break signals, stalled servos overload the 5 V pin, and parts burn out just like on a real bench. Checks, Power and the Build sheet tell you why and how to fix it before you buy anything.' },
];

export function Welcome({ onClose, onExamples, onMissions }) {
  const [i, setI] = useState(0);
  const s = STEPS[i], last = i === STEPS.length - 1;
  // Next becomes "Start building" on the last step and Back becomes Skip on the first: the button that had the focus
  // is gone then, so the focus goes to the main button instead of being lost (keyboard users were stranded)
  useEffect(() => {
    const a = document.activeElement;
    if (!a || a === document.body || !a.isConnected) document.querySelector('.rb-welcome .rb-welcome-next')?.focus();
  }, [i]);
  // the step dots are one stop for Tab; ← → move between the steps
  const onDots = e => {
    const j = moveIndex(e.key, i, STEPS.length);
    if (j == null) return;
    e.preventDefault();
    setI(j);
    requestAnimationFrame(() => document.querySelectorAll('.rb-wdots [role=tab]')[j]?.focus());
  };
  return (
    <Modal title="Welcome to the Robotics Lab" onClose={onClose} size="rb-mid" className="rb-welcome" initial=".rb-welcome-next">
      <div className="rb-wstep" aria-live="polite">
        <span className="rb-wicon" aria-hidden="true"><Icon n={s.icon} size={34} /></span>
        <div>
          <span className="rb-eyebrow">Step {i + 1} of {STEPS.length}</span>
          <h3>{s.title}</h3>
          <p>{s.text}</p>
        </div>
      </div>
      <div className="rb-wdots" role="tablist" aria-label="Steps" onKeyDown={onDots}>
        {STEPS.map((x, k) => <button key={k} role="tab" aria-selected={k === i} tabIndex={k === i ? 0 : -1} aria-label={`Step ${k + 1}: ${x.title}`} className={k === i ? 'on' : ''} onClick={() => setI(k)} />)}
      </div>
      <div className="rb-dlg-acts rb-wacts">
        {i > 0 ? <button className="rb-btn" onClick={() => setI(i - 1)}><Icon n="left" size={16} />Back</button> : <button className="rb-btn rb-ghost" onClick={onClose}>Skip</button>}
        <span className="rb-dock-sp" />
        {last ? (
          <>
            <button className="rb-btn" onClick={onMissions}><Icon n="flag" size={16} />Try a mission</button>
            <button className="rb-btn" onClick={onExamples}><Icon n="book" size={16} />Open an example</button>
            <button className="rb-btn rb-primary rb-welcome-next" onClick={onClose}>Start building</button>
          </>
        ) : <button className="rb-btn rb-primary rb-welcome-next" onClick={() => setI(i + 1)}>Next<Icon n="right" size={16} /></button>}
      </div>
    </Modal>
  );
}

const KEYS = [
  ['Run or stop the simulation', ['Space'], [`${MOD}`, 'Enter']],
  ['Undo / redo', [`${MOD}`, 'Z'], [`${MOD}`, 'Shift', 'Z']],
  ['Save · save as a new design · open a design', [`${MOD}`, 'S'], [`${MOD}`, 'Shift', 'S'], [`${MOD}`, 'O']],
  ['Turn the part in hand or the selected part', ['R']],
  ['Delete the selected part or wire', ['Del']],
  ['Duplicate the selected part', [`${MOD}`, 'D']],
  ['Camera: the whole design · from the top (on the bench)', ['F'], ['T']],
  ['Stop placing or wiring, then clear the selection', ['Esc']],
  ['Search the modules', ['/']],
  ['Examples · Missions · Build sheet', ['E'], ['M'], ['B']],
  ['Show or hide the phone', ['P']],
  ['Fold the bottom panel down or open it · full height', ['D'], ['Shift', 'D']],
  ['This help', ['?']],
];
const CODE_KEYS = [
  ['Verify (compile)', [`${MOD}`, 'R']], ['Upload to the board', [`${MOD}`, 'U']], ['Serial Monitor', [`${MOD}`, 'Shift', 'M']],
  ['Auto Format', ['Shift', ALT, 'F']], ['Comment / uncomment', [`${MOD}`, '/']], ['Find and replace', [`${MOD}`, 'F']],
  ['Suggestions (they also appear as you type)', ['Ctrl', 'Space']],
  ['Help for the word at the cursor (as when hovering it)', ['Ctrl', 'Shift', 'Space']],
  ['Leave the editor with the keyboard (Tab indents inside it)', ['Esc'], ['Tab']],
];
const Keys = ({ k }) => <span className="rb-keys">{k.map((x, i) => <kbd key={i}>{x}</kbd>)}</span>;

export function Help({ onClose, onTour }) {
  return (
    <Modal title="Help" sub="How the lab works, and every shortcut." onClose={onClose} size="rb-mid">
      <div className="rb-help">
        <section>
          <h3 className="rb-h3">On the bench</h3>
          <ul className="rb-help-list">
            <li>Drag to orbit the camera, right-drag (or two fingers) to pan, scroll or pinch to zoom.</li>
            <li>Click a module in the catalog, then the bench, to place it. Drag a part to move it.</li>
            <li>Click a pin, then another pin, to wire them. Click a wire to recolour or delete it.</li>
            <li>Knobs, sliders, buttons and joysticks work with the mouse; sensors are set in the inspector.</li>
          </ul>
        </section>
        <section>
          <h3 className="rb-h3">Shortcuts</h3>
          <dl className="rb-shortcuts">
            {KEYS.map(([t, ...ks]) => <div key={t}><dt>{t}</dt><dd>{ks.map((k, i) => <span key={i}>{i > 0 && <span className="rb-mute"> · </span>}<Keys k={k} /></span>)}</dd></div>)}
          </dl>
          <h3 className="rb-h3">In the code editor</h3>
          <dl className="rb-shortcuts">
            {CODE_KEYS.map(([t, ...ks]) => <div key={t}><dt>{t}</dt><dd>{ks.map((k, i) => <span key={i}>{i > 0 && <span className="rb-mute"> then </span>}<Keys k={k} /></span>)}</dd></div>)}
          </dl>
        </section>
        <section>
          <h3 className="rb-h3">When something goes wrong</h3>
          <ul className="rb-help-list">
            <li><b>Checks</b> lists design mistakes (missing ground, wrong voltage, no resistor…) and anything that failed while running, each with a fix.</li>
            <li><b>Power</b> shows every supply, what it delivers now and the worst case it must survive.</li>
            <li>A burnt part stays burnt until you fix the cause and press <b>Replace with a new one</b> in the inspector — like buying a new one.</li>
            <li><b>Reset</b> power-cycles the boards; your sketch runs again from the start.</li>
          </ul>
        </section>
      </div>
      <div className="rb-dlg-acts"><button className="rb-btn" onClick={onTour}>Show the welcome tour again</button></div>
    </Modal>
  );
}
