// The phone panel for the lab's controller. B mounts it in a dockable panel (with its frame) or in a full-screen
// sheet on small screens (frame={false}: the screen fills the sheet).
import { robo } from '../hooks.js';
import PhoneDevice from './PhoneDevice.jsx';
import { watchPhoneMemory } from './wifi.js';

// What the phone remembers (known Wi‑Fi networks, paired Bluetooth devices) is kept saved in the design while the
// phone is hidden too: this module loads soon after the lab opens (ui/lazy.jsx warmUp), and watches from then on.
if (typeof window !== 'undefined') watchPhoneMemory(robo);

export function Phone({ frame = true }) {
  return <PhoneDevice robo={robo} frame={frame} />;
}
