// The three labs of the site. Routes are hash-based so the static build works from any server.
export const LABS = [
  { id: 'electronics', route: '#/electronics', name: 'Electronics Lab', short: 'Electronics', color: '#ff5b45',
    blurb: 'A 3D breadboard and a real circuit simulator. LEDs, transistors, MOSFETs, 555 timers, logic chips, op-amps and 21 missions.' },
  { id: 'mechanics', route: '#/mechanics', name: 'Mechanics Lab', short: 'Mechanics', color: '#3fb6ff',
    blurb: 'Gears, racks, worms, belts, cams, cranks, lead screws, hinges and linkages on a 3D build plate, with real torque and speed.' },
  { id: 'robotics', route: '#/robotics', name: 'Robotics Lab', short: 'Robotics', color: '#9b7bff',
    blurb: 'Arduino Uno, ESP32 and ESP32-C3 boards, servos, motors, drivers, sensors and screens. Wire them, write the code, test the robot before you build it.' },
];
export const labById = id => LABS.find(l => l.id === id);

// Which lab a saved mission id belongs to. Every lab but Electronics prefixes its mission ids; Electronics missions
// have plain ids ('hello', 'choose', …), so anything without a known prefix counts as Electronics.
export const MISSION_PREFIXES = { mechanics: ['mech-'], robotics: ['robo-', 'wl-'] };
export function labOfMission(id) {
  for (const [lab, pre] of Object.entries(MISSION_PREFIXES)) if (pre.some(p => String(id).startsWith(p))) return lab;
  return 'electronics';
}
// stars earned per lab from the saved progress { missionId: stars }
export function starsByLab(progress = {}) {
  const out = Object.fromEntries(LABS.map(l => [l.id, 0]));
  for (const [id, n] of Object.entries(progress || {})) {
    const s = Number(n);
    if (Number.isFinite(s) && s > 0) out[labOfMission(id)] += s;
  }
  return out;
}
