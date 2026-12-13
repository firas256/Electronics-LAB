// Robotics Lab UI — whichever dialog is open: examples, missions, build sheet, save/open, welcome, help, the full
// pinout of a module, and the confirmation questions.
import { api } from '../../../shared/api.js';
import { useUi } from './hooks.js';
import { Confirm } from './Modal.jsx';
import { BuildSheet, PinoutModal } from './lazy.jsx';
import Examples from './Examples.jsx';
import Missions from './Missions.jsx';
import Designs from './Designs.jsx';
import { Welcome, Help } from './Guide.jsx';

export default function Overlays() {
  const ui = useUi();
  const close = () => ui.close();
  const endWelcome = next => { api.setSetting('robo-seenIntro', true); ui.set({ modal: next }); };
  return (
    <>
      {ui.modal === 'examples' && <Examples onClose={close} />}
      {ui.modal === 'missions' && <Missions onClose={close} />}
      {ui.modal === 'build' && <BuildSheet onClose={close} />}
      {ui.modal === 'designs' && <Designs onClose={close} />}
      {ui.modal === 'help' && <Help onClose={close} onTour={() => ui.open('welcome')} />}
      {ui.modal === 'welcome' && <Welcome onClose={() => endWelcome(null)} onExamples={() => endWelcome('examples')} onMissions={() => endWelcome('missions')} />}
      {ui.pinout && <PinoutModal module={ui.pinout.module} props={ui.pinout.props} highlight={ui.pinout.highlight ?? undefined} onClose={() => ui.set({ pinout: null })} />}
      {ui.confirm && <Confirm c={ui.confirm} onAnswer={a => ui.answer(a)} />}
    </>
  );
}
