// Mechanics Lab — parts catalog: real sizes (mm), masses (kg), inertias (kg·m²), efficiencies, motor curves.
// Gears are module 1 (pitch radius = teeth / 2 mm), 6 mm wide acetal (POM). Timing pulleys are GT2 (2 mm pitch),
// chain is ISO 04C / ANSI #25 (6.35 mm pitch), lead screws are T8 (8 mm, pitch diameter 7 mm).
import { TAU } from './geom.js';

const RHO = { pom: 1410, alu: 2700, steel: 7850, acrylic: 1190 };   // kg/m³
// solid disc (radius r mm, thickness t mm), `fill` = fraction of the disc that is material
const disc = (rho, r, t, fill = 1) => rho * Math.PI * (r / 1000) ** 2 * (t / 1000) * fill;
const discJ = (m, r) => 0.5 * m * (r / 1000) ** 2;
// flat bar pivoting at one end, reaching from −b to +a mm along its length
const barJ = (m, a, b) => m * ((a ** 3 + b ** 3) / (3 * (a + b))) * 1e-6;

export const GEAR_TEETH = [8, 12, 16, 20, 24, 36, 40, 56];
export const BEVEL_TEETH = [16, 32];
export const PULLEY_TEETH = [16, 20, 40, 60];
export const SPROCKET_TEETH = [10, 15, 20, 30];
export const GT2_PITCH = 2;          // mm
export const CHAIN_PITCH = 6.35;     // mm (#25 roller chain)
export const WORM_R = 4;             // worm pitch radius, mm (module 1, diameter quotient 8)
export const WORM_LEN = 16;
export const CAM_BASE = 16;          // base-circle radius of every cam, mm
export const GENEVA_PIN = 16;        // driver pin radius, mm
export const SCREW_PD = 7;           // T8 lead screw pitch diameter, mm

export const pulleyR = n => (n * GT2_PITCH) / TAU;
export const sprocketR = n => CHAIN_PITCH / (2 * Math.sin(Math.PI / n));
export const genevaC = slots => GENEVA_PIN / Math.sin(Math.PI / slots);          // centre distance
export const genevaWheelR = slots => Math.sqrt(genevaC(slots) ** 2 - GENEVA_PIN ** 2);

// Screw-thread efficiency (worms and lead screws). gamma = lead angle, mu = friction on the flank.
//   driving the screw:         eta  = tan γ / tan(γ + φ)
//   load pushing back on it:   eta' = tan(γ − φ) / tan γ   (≤ 0 means self-locking: the load can't turn it)
export function screwEff(gamma, mu) {
  const phi = Math.atan(mu);
  return { fwd: Math.tan(gamma) / Math.tan(gamma + phi), back: Math.tan(gamma - phi) / Math.tan(gamma) };
}
// steel worm on an acetal wheel, 20° pressure angle; lubricated
export const WORM_MU = { kinetic: 0.12 / Math.cos(20 * Math.PI / 180), static: 0.16 / Math.cos(20 * Math.PI / 180) };
// brass nut on a steel T8 screw, 30° trapezoidal thread
export const SCREW_MU = { kinetic: 0.15 / Math.cos(15 * Math.PI / 180), static: 0.2 / Math.cos(15 * Math.PI / 180) };
export const wormGamma = starts => Math.atan((starts * Math.PI) / (TAU * WORM_R));   // lead = starts·π·m
export const screwGamma = lead => Math.atan(lead / (Math.PI * SCREW_PD));

// efficiency of one stage, by mesh kind (forward = driver → driven)
export const ETA = { spur: 0.98, bevel: 0.95, belt: 0.96, chain: 0.97, rack: 0.95, rope: 0.98, cam: 0.9, crank: 0.97, hinge: 0.97, geneva: 0.9 };
export const BEARING_DRAG = 0.0004;  // N·m Coulomb friction per axle (plastic bushings in the wall)
export const GUIDE_MU = 0.1;         // sliding friction of linear guides
export const GUIDE_DRAG = 0.05;      // N, guide friction with no load

// Gear motors: numbers at the output shaft (gearbox included). DC motors follow the straight torque–speed line
// τ = τ_stall·(V/Vn) − b·ω with b = τ_stall / ω_noload (back-EMF damping; also the braking torque when shorted).
// J is the rotor inertia seen at the output (J_rotor × ratio²); drag is the torque it takes to turn the unpowered
// gearbox backwards from its output (about 10–12% of stall for these small spur gearboxes).
export const MOTORS = {
  'TT 1:48': { kind: 'dc', vn: 6, vmin: 3, vmax: 7.2, rpm: 200, stall: 0.08, amps: 1.5, J: 1.2e-4, drag: 0.010, mass: 0.029,
    size: [70, 22.5, 37], desc: 'Plastic hobby gear motor. 6 V: 200 rpm with no load, 0.08 N·m (0.8 kg·cm) when stalled.' },
  'N20 1:100': { kind: 'dc', vn: 6, vmin: 3, vmax: 7.2, rpm: 300, stall: 0.04, amps: 0.75, J: 2.5e-5, drag: 0.005, mass: 0.010,
    size: [34, 12, 10], desc: 'Tiny metal-gear motor. 6 V: 300 rpm with no load, 0.04 N·m when stalled.' },
  '37 mm 1:30': { kind: 'dc', vn: 12, vmin: 6, vmax: 13.2, rpm: 330, stall: 0.9, amps: 5.5, J: 1.35e-3, drag: 0.08, mass: 0.16,
    size: [70, 37, 37], desc: 'Strong 37 mm gear motor. 12 V: 330 rpm with no load, 0.9 N·m (9 kg·cm) when stalled.' },
  'NEMA 17': { kind: 'stepper', vn: 12, vmin: 12, vmax: 24, rpmMax: 600, hold: 0.45, detent: 0.02, J: 5.4e-6, mass: 0.28,
    size: [42, 42, 40], desc: 'Stepper motor, 200 steps per turn. Holds 0.45 N·m; pull-out torque falls to 0.2 N·m at 600 rpm.' },
};
// stepper pull-out torque: what it can deliver while running at a speed before it skips steps
export const pullOut = (m, rpm) => m.hold * (1 - 0.55 * Math.min(1, Math.abs(rpm) / m.rpmMax));
// the hand crank: a person turns it at a steady speed, up to 5 N·m (about 170 N on a 30 mm handle)
export const HAND = { rpm: 60, rpmMax: 120, limit: 5, J: 2e-5, mass: 0.025, arm: 30 };

const NUM = (key, label, options, unit = '') => ({ key, label, options, unit });

// Part fields
//   mount: 'axle'  rotating part on an axle (turns with it unless props.free)
//          'shaft' the axle itself      'motor' drives the axle at its hole      'guide' linear part
//   ports: what links or meshes it takes ('teeth', 'belt', 'chain', 'pin', 'rope', 'thread')
//   geo(props) → sizes for meshing, collisions and drawing (mm): r pitch radius, ro outer radius, w thickness
//   mass(props) kg, J(props) kg·m² about its own axle, cg(props) mm offset of the centre of mass from the axle
export const PARTS = {
  axle: {
    type: 'axle', name: 'Axle', cat: 'frame', mount: 'shaft', kw: 'axle shaft rod steel bearing',
    desc: '4 mm steel axle. Through a wall hole it spans `len` layers; along the wall (axis x or y) it sits in bearing blocks and spans `len` holes.',
    props: { len: 3 }, edit: [NUM('len', 'Length (layers or holes)', [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 30])],
    geo: p => ({ r: 2, ro: 2, len: p.len * 8 }),
    mass: p => 7850 * Math.PI * 0.002 ** 2 * (p.len * 8) / 1000, J: p => 0.5 * (7850 * Math.PI * 0.002 ** 2 * p.len * 0.008) * 0.002 ** 2, cg: () => 0,
  },
  motor: {
    type: 'motor', name: 'Gear motor', cat: 'drive', mount: 'motor', kw: 'motor dc gear tt n20 37mm stepper nema drive power',
    desc: 'Drives the axle in its hole. DC gear motors slow down as the load rises and stall at their stall torque; the stepper keeps an exact speed until the load is more than it can pull.',
    props: { model: 'TT 1:48', volts: null, dir: 1, rpm: 60 },             // volts null = the model's rated voltage
    edit: [NUM('model', 'Model', Object.keys(MOTORS)), NUM('volts', 'Supply', [3, 4.5, 6, 7.2, 9, 12, 13.2, 24], 'V'),
      NUM('dir', 'Direction', [1, -1]), NUM('rpm', 'Stepper speed', [10, 30, 60, 120, 200, 300, 450, 600], 'rpm')],
    geo: p => { const s = MOTORS[p.model]?.size || [40, 40, 40]; return { r: 2, ro: Math.max(s[1], s[2]) / 2, len: s[0], body: s }; },
    mass: p => MOTORS[p.model]?.mass ?? 0.05, J: p => MOTORS[p.model]?.J ?? 1e-5, cg: () => 0,
  },
  handcrank: {
    type: 'handcrank', name: 'Hand crank', cat: 'drive', mount: 'axle', kw: 'crank handle hand manual turn drive',
    desc: 'A handle you turn yourself at a steady speed (60 rpm by default). It gets too hard to turn above 5 N·m.',
    props: { rpm: 60, dir: 1 }, edit: [NUM('rpm', 'Speed', [10, 20, 30, 60, 90, 120], 'rpm'), NUM('dir', 'Direction', [1, -1])],
    geo: () => ({ r: HAND.arm, ro: HAND.arm + 4, w: 6 }), mass: () => HAND.mass, J: () => HAND.J, cg: () => 0,
  },
  gear: {
    type: 'gear', name: 'Spur gear', cat: 'gear', mount: 'axle', ports: ['teeth'], kw: 'gear spur cog teeth pinion idler wheel',
    desc: 'Module 1 spur gear, 6 mm wide. Two gears mesh when their centres are exactly (T1 + T2) / 2 mm apart in the same layer. Set "free" to make it an idler that spins on its axle.',
    props: { teeth: 24, free: false }, edit: [NUM('teeth', 'Teeth', GEAR_TEETH), NUM('free', 'Free on axle (idler)', [false, true])],
    geo: p => ({ r: p.teeth / 2, ro: p.teeth / 2 + 1, ri: p.teeth / 2 - 1.25, w: 6, teeth: p.teeth }),
    mass: p => disc(RHO.pom, p.teeth / 2, 6, 0.8) + 0.0005, J: p => discJ(disc(RHO.pom, p.teeth / 2, 6, 0.8) + 0.0005, p.teeth / 2), cg: () => 0,
  },
  bevel: {
    type: 'bevel', name: 'Bevel gear', cat: 'gear', mount: 'axle', ports: ['teeth'], kw: 'bevel gear corner 90 right angle mitre',
    desc: 'Turns motion through 90° between an axle through the wall and one along it. Each gear sits as far from the crossing point of the two axles as the other gear\'s pitch radius.',
    props: { teeth: 16, free: false }, edit: [NUM('teeth', 'Teeth', BEVEL_TEETH), NUM('free', 'Free on axle', [false, true])],
    geo: p => ({ r: p.teeth / 2, ro: p.teeth / 2 + 1, w: 6, teeth: p.teeth }),
    mass: p => disc(RHO.pom, p.teeth / 2, 6, 0.6), J: p => discJ(disc(RHO.pom, p.teeth / 2, 6, 0.6), p.teeth / 2), cg: () => 0,
  },
  worm: {
    type: 'worm', name: 'Worm', cat: 'gear', mount: 'axle', ports: ['thread'], kw: 'worm screw self-locking reduction',
    desc: 'Steel worm, 8 mm pitch diameter, 16 mm long. One turn moves a spur gear on a crossing axle by one tooth per start. A 1-start worm is self-locking: the load cannot turn it backwards.',
    props: { starts: 1 }, edit: [NUM('starts', 'Starts', [1, 2])],
    geo: () => ({ r: WORM_R, ro: WORM_R + 1, w: WORM_LEN }),
    mass: () => disc(RHO.steel, 5, WORM_LEN), J: () => discJ(disc(RHO.steel, 5, WORM_LEN), 4), cg: () => 0,
  },
  ratchet: {
    type: 'ratchet', name: 'Ratchet and pawl', cat: 'gear', mount: 'axle', kw: 'ratchet pawl one way clutch hold brake',
    desc: '24-tooth steel ratchet with a spring pawl fixed to the wall: its axle can only turn one way.',
    props: { allow: 'ccw' }, edit: [NUM('allow', 'Lets the axle turn', ['ccw', 'cw'])],
    geo: () => ({ r: 12, ro: 14, w: 4 }), mass: () => disc(RHO.steel, 14, 4, 0.7), J: () => discJ(disc(RHO.steel, 14, 4, 0.7), 14), cg: () => 0,
  },
  geneva_drive: {
    type: 'geneva_drive', name: 'Geneva driver', cat: 'gear', mount: 'axle', kw: 'geneva intermittent step index driver pin',
    desc: 'Disc with a drive pin at 16 mm and a locking cam. Each turn it steps the matching Geneva wheel by one slot, then holds it still.',
    props: { slots: 4 }, edit: [NUM('slots', 'For a wheel with', [4, 6], 'slots')],
    geo: () => ({ r: GENEVA_PIN, ro: GENEVA_PIN + 4, w: 5 }),
    mass: () => disc(RHO.alu, 20, 5, 0.6), J: () => discJ(disc(RHO.alu, 20, 5, 0.6), 20), cg: () => 0,
  },
  geneva_wheel: {
    type: 'geneva_wheel', name: 'Geneva wheel', cat: 'gear', mount: 'axle', kw: 'geneva intermittent step index wheel slots',
    desc: 'Slotted wheel stepped by a Geneva driver. Its centre must be 16 mm ÷ sin(180°/slots) from the driver: 22.6 mm (2 holes diagonally) for 4 slots, 32 mm (4 holes) for 6.',
    props: { slots: 4 }, edit: [NUM('slots', 'Slots', [4, 6])],
    geo: p => ({ r: genevaWheelR(p.slots), ro: genevaWheelR(p.slots), w: 5 }),
    mass: p => disc(RHO.pom, genevaWheelR(p.slots), 5, 0.75), J: p => discJ(disc(RHO.pom, genevaWheelR(p.slots), 5, 0.75), genevaWheelR(p.slots)), cg: () => 0,
  },
  pulley: {
    type: 'pulley', name: 'Timing pulley', cat: 'belt', mount: 'axle', ports: ['belt'], kw: 'pulley gt2 timing belt toothed',
    desc: 'GT2 timing pulley (2 mm pitch). Two pulleys in the same layer joined by a closed belt turn the same way; a crossed belt reverses.',
    props: { teeth: 20, free: false }, edit: [NUM('teeth', 'Teeth', PULLEY_TEETH), NUM('free', 'Free on axle (idler)', [false, true])],
    geo: p => ({ r: pulleyR(p.teeth), ro: pulleyR(p.teeth) + 2.5, w: 7, teeth: p.teeth }),
    mass: p => disc(RHO.alu, pulleyR(p.teeth) + 1, 12, 0.55), J: p => discJ(disc(RHO.alu, pulleyR(p.teeth) + 1, 12, 0.55), pulleyR(p.teeth) + 1), cg: () => 0,
  },
  sprocket: {
    type: 'sprocket', name: 'Chain sprocket', cat: 'belt', mount: 'axle', ports: ['chain'], kw: 'sprocket chain roller 25',
    desc: 'Steel sprocket for #25 roller chain (6.35 mm pitch). Chains carry more force than belts and never slip.',
    props: { teeth: 15, free: false }, edit: [NUM('teeth', 'Teeth', SPROCKET_TEETH), NUM('free', 'Free on axle (idler)', [false, true])],
    geo: p => ({ r: sprocketR(p.teeth), ro: sprocketR(p.teeth) + 3, w: 3, teeth: p.teeth }),
    mass: p => disc(RHO.steel, sprocketR(p.teeth), 3, 0.6), J: p => discJ(disc(RHO.steel, sprocketR(p.teeth), 3, 0.6), sprocketR(p.teeth)), cg: () => 0,
  },
  cam: {
    type: 'cam', name: 'Cam', cat: 'link', mount: 'axle', kw: 'cam eccentric heart snail lobe follower lift',
    desc: 'Lifts a follower once per turn. Base radius 16 mm. Eccentric: smooth up and down. Heart: steady speed up and down. Snail: slow rise then a sudden drop (turn it counter-clockwise).',
    props: { lift: 10, profile: 'eccentric' }, edit: [NUM('lift', 'Lift', [5, 10, 15, 20], 'mm'), NUM('profile', 'Profile', ['eccentric', 'heart', 'snail'])],
    geo: p => ({ r: CAM_BASE, ro: CAM_BASE + p.lift, w: 6 }),
    mass: p => disc(RHO.pom, CAM_BASE + p.lift / 2, 6), J: p => discJ(disc(RHO.pom, CAM_BASE + p.lift / 2, 6), CAM_BASE + p.lift / 2), cg: () => 0,
  },
  crankarm: {
    type: 'crankarm', name: 'Crank arm', cat: 'link', mount: 'axle', ports: ['pin'], kw: 'crank arm throw pin eccentric connecting',
    desc: 'Aluminium arm with a pin at radius r. With a rod to a slider it makes a piston (stroke = 2 × r); with a rod to a rocker it makes a four-bar linkage.',
    props: { r: 20 }, edit: [NUM('r', 'Pin radius', [10, 15, 20, 25, 30, 40], 'mm')],
    geo: p => ({ r: p.r, ro: p.r + 6, w: 3 }),
    mass: p => RHO.alu * (p.r + 12) * 10 * 3e-9, J: p => barJ(RHO.alu * (p.r + 12) * 10 * 3e-9, p.r + 6, 6), cg: p => p.r / 2,
  },
  arm: {
    type: 'arm', name: 'Lever arm', cat: 'link', mount: 'axle', ports: ['pin'], kw: 'lever arm rocker link beam',
    desc: 'A lever fixed to its axle with a pin at radius r. Used as the rocker of a four-bar linkage.',
    props: { r: 30 }, edit: [NUM('r', 'Pin radius', [20, 30, 40, 50, 60], 'mm')],
    geo: p => ({ r: p.r, ro: p.r + 6, w: 3 }),
    mass: p => RHO.alu * (p.r + 12) * 10 * 3e-9, J: p => barJ(RHO.alu * (p.r + 12) * 10 * 3e-9, p.r + 6, 6), cg: p => p.r / 2,
  },
  door: {
    type: 'door', name: 'Hinged door', cat: 'link', mount: 'axle', ports: ['pin'], kw: 'door flap gate hinge barrier panel',
    desc: 'A 40 mm tall, 3 mm acrylic door hinged on its axle. A rod on its pin (at `pin` mm from the hinge) swings it; gravity pulls on it.',
    props: { width: 120, pin: 30 }, edit: [NUM('width', 'Width', [80, 120, 160], 'mm'), NUM('pin', 'Rod pin at', [20, 30, 40], 'mm')],
    geo: p => ({ r: p.pin, ro: p.width, w: 3, h: 40 }),
    mass: p => RHO.acrylic * p.width * 40 * 3e-9, J: p => barJ(RHO.acrylic * p.width * 40 * 3e-9, p.width, 0) + 1e-7, cg: p => p.width / 2,
  },
  drum: {
    type: 'drum', name: 'Winch drum', cat: 'load', mount: 'axle', ports: ['rope'], kw: 'winch drum spool rope hoist lift',
    desc: 'Rope drum with flanges. The rope leaves the side nearest its weight; lifting torque = weight × g × drum radius.',
    props: { d: 16 }, edit: [NUM('d', 'Diameter', [16, 24, 32], 'mm')],
    geo: p => ({ r: p.d / 2, ro: p.d / 2 + 3, w: 10 }),
    mass: p => disc(RHO.pom, p.d / 2 + 3, 10, 0.7), J: p => discJ(disc(RHO.pom, p.d / 2 + 3, 10, 0.7), p.d / 2 + 3), cg: () => 0,
  },
  dial: {
    type: 'dial', name: 'Output pointer', cat: 'load', mount: 'axle', kw: 'pointer dial hand indicator output clock',
    desc: 'A light pointer that shows how an axle turns.', props: {}, edit: [],
    geo: () => ({ r: 10, ro: 12, w: 2 }), mass: () => 0.002, J: () => barJ(0.002, 12, 3), cg: () => 4,
  },
  leadscrew: {
    type: 'leadscrew', name: 'Lead screw', cat: 'linear', mount: 'axle', ports: ['thread'], kw: 'lead screw t8 thread nut linear',
    desc: 'T8 lead screw on an axle along the wall. Each turn moves its nut by the lead: 8 mm (fast, can be pushed back) or 2 mm (slow, self-locking).',
    props: { lead: 8, len: 160 }, edit: [NUM('lead', 'Lead', [2, 8], 'mm'), NUM('len', 'Length', [96, 160, 240], 'mm')],
    geo: p => ({ r: SCREW_PD / 2, ro: 4, len: p.len }),
    mass: p => disc(RHO.steel, 3.6, p.len), J: p => discJ(disc(RHO.steel, 3.6, p.len), 3.6), cg: () => 0,
  },
  nut: {
    type: 'nut', name: 'Nut carriage', cat: 'linear', mount: 'guide', ports: ['thread'], kw: 'nut carriage lift platform stage',
    desc: 'A 60 mm carriage with a brass T8 nut, riding on its lead screw. Put it on the screw\'s line; it can carry a load.',
    props: { load: 0 }, edit: [NUM('load', 'Load carried', [0, 0.2, 0.5, 1, 2], 'kg')],
    geo: () => ({ len: 20, w: 60, h: 30 }), mass: p => 0.06 + (p.load || 0), J: () => 0, cg: () => 0,
  },
  rack: {
    type: 'rack', name: 'Gear rack', cat: 'linear', mount: 'guide', ports: ['teeth'], kw: 'rack linear gear teeth straight push',
    desc: 'Module 1 rack in a guide. A pinion of T teeth moves it π·T mm per turn. Its pitch line runs through its hole in the direction it points.',
    props: { len: 128 }, edit: [NUM('len', 'Length', [64, 128, 192], 'mm')],
    geo: p => ({ len: p.len, w: 6, h: 8 }), mass: p => RHO.pom * p.len * 48e-9, J: () => 0, cg: () => 0,
  },
  slider: {
    type: 'slider', name: 'Slider (piston)', cat: 'linear', mount: 'guide', ports: ['pin'], kw: 'slider piston crosshead carriage guide',
    desc: 'A 30 g block in a straight guide. It travels from its hole up to `travel` mm in the direction it points; drive it with a rod from a crank.',
    props: { travel: 80 }, edit: [NUM('travel', 'Guide length', [40, 80, 120, 160], 'mm')],
    geo: p => ({ len: 16, w: 12, h: 12, travel: p.travel }), mass: () => 0.03, J: () => 0, cg: () => 0,
  },
  follower: {
    type: 'follower', name: 'Cam follower', cat: 'linear', mount: 'guide', kw: 'follower cam push rod tappet spring',
    desc: 'A 15 g push rod in a guide, pressed onto its cam by a spring (1 N + 0.15 N/mm). Its hole is its tip when fully down; point it away from the cam.',
    props: { travel: 30 }, edit: [NUM('travel', 'Guide length', [20, 30, 40], 'mm')],
    geo: p => ({ len: 40, w: 6, h: 6, travel: p.travel }), mass: () => 0.015, J: () => 0, cg: () => 0,
  },
  weight: {
    type: 'weight', name: 'Weight', cat: 'load', mount: 'guide', ports: ['rope'], kw: 'weight mass load kg hanging hook',
    desc: 'A hanging weight. Tie it to a winch drum with a rope; it rests on the floor of the wall (y = 0).',
    props: { kg: 0.5 }, edit: [NUM('kg', 'Mass', [0.1, 0.2, 0.5, 1, 2], 'kg')],
    geo: p => ({ len: 20 + 10 * Math.cbrt(p.kg), w: 20 + 10 * Math.cbrt(p.kg), h: 20 + 10 * Math.cbrt(p.kg) }), mass: p => p.kg, J: () => 0, cg: () => 0,
  },
};

export const CATEGORIES = [
  { id: 'drive', name: 'Drives' },
  { id: 'frame', name: 'Axles' },
  { id: 'gear', name: 'Gears' },
  { id: 'belt', name: 'Belts & chains' },
  { id: 'link', name: 'Cams & linkages' },
  { id: 'linear', name: 'Linear motion' },
  { id: 'load', name: 'Loads & outputs' },
];

// Links join two parts: belt (two pulleys), chain (two sprockets), rod (crank arm / lever / door pin to another pin
// or a slider), rope (drum to weight).
export const LINKS = {
  belt: { name: 'GT2 belt', props: { crossed: false }, desc: 'Closed GT2 timing belt, 6 mm wide. Its length is the pitch length in mm (an even number).' },
  chain: { name: 'Roller chain', props: {}, desc: '#25 roller chain. Its length is a whole number of 6.35 mm links.' },
  rod: { name: 'Connecting rod', props: {}, desc: 'Aluminium rod between two pins. Length is centre-to-centre in mm.' },
  rope: { name: 'Rope', props: {}, desc: 'Braided rope from a winch drum to a weight. It winds onto the drum.' },
};

export const isRotary = type => PARTS[type]?.mount === 'axle';
export const isLinear = type => PARTS[type]?.mount === 'guide';
export function propsOf(part) { return { ...(PARTS[part.type]?.props || {}), ...(part.props || {}) }; }

// catalog search: name, keywords and description, best match first
export function searchParts(q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const all = Object.values(PARTS);
  if (!words.length) return all;
  const hit = (p, w) => (p.name.toLowerCase().includes(w) ? 3 : 0) + (p.kw.includes(w) ? 2 : 0) + (p.desc.toLowerCase().includes(w) ? 1 : 0);
  return all.map(p => [words.map(w => hit(p, w)), p]).filter(([h]) => h.every(v => v > 0))
    .map(([h, p]) => [h.reduce((s, v) => s + v, 0), p]).sort((a, b) => b[0] - a[0]).map(([, p]) => p);
}
