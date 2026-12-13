// Robotics Lab — motor and power driver views: L298N, L9110S, TB6612FNG, DRV8833, A4988, DRV8825, ULN2003 board,
// PCA9685 servo board, relay module and IRF520 MOSFET module.
// Jumpers that are module props (L298N 5V-EN/ENA/ENB, DRV8833 EEP, relay H/L trigger) are clickable: userData
// { control: 'switch', key: <prop>, prop: true }. A removed jumper is shown "parked" on one pin, as people keep them on real boards.
import * as THREE from 'three';
import {
  M, PITCH, pcb, row, crow, hdr, maleHeader, screwTerminal, termRow, qfn, soic, dip, sot23, dpak, to220, smds, ecap,
  trimpot, smdLed, powerLed, heatsink, box, rbox, cyl, decal, planeZ, FONT, sticker,
} from './materials.js';

const on = dev => !!dev?.status?.powered;

// jumper cap over two pins (a → b, both {x, z}); `prop` true = bridging, false = parked on pin b only
function jumper(b, name, a, c, prop, y = b.top) {
  const mx = (a.x + c.x) / 2, mz = (a.z + c.z) / 2, ry = Math.atan2(c.x - a.x, c.z - a.z);
  const g = b.group(mx, y + 2.5, mz);
  g.rotation.y = ry;
  const capMesh = b.mesh(rbox(2.5, 6, 5.1, 0.3), M.plastic('#141517', 0.5), 0, 0, 0, g);
  b.control(name, g, { control: 'switch', key: prop, prop: true });
  b.move(capMesh, dev => {
    const v = dev.props?.[prop] ?? b.P[prop];
    capMesh.position.set(0, v ? 0 : 1.5, v ? 0 : 1.27);
  });
  return g;
}
function chipLabel(b, text, x, y, z, w, h) {
  b.add(planeZ(w, h), decal(`face:${text}`, 256, Math.round((256 * h) / w), (g, W, H) => {
    g.fillStyle = 'rgba(214,214,208,0.9)'; g.font = `600 ${H * 0.42}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, W / 2, H / 2);
  }, { transparent: true }), x, y, z);
}

// ---------- L298N: red board, finned heatsink, blue screw terminals, logic header with ENA/ENB jumpers ----------
const l298n = {
  build(b) {
    const [o1, o2] = hdr(b, 'left'), [o3, o4] = hdr(b, 'right'), bot = hdr(b, 'bottom');
    const left = termRow(b, [o1, o2], -17.6, -6.5, 'z'), right = termRow(b, [o3, o4], 17.6, -6.5, 'z');
    const pwr = termRow(b, bot.slice(0, 3), -15, 17.4, 'x');
    const logic = row(b, bot.slice(3), 1.2, 19.6, PITCH, 0);
    const y = pcb(b, {
      w: 43, d: 43, color: 'red', r: 1.5, traces: 22,
      silk: p => {
        p.text('OUT1', -12.6, -9.0, 1.1, { align: 'left' }); p.text('OUT2', -12.6, -4.0, 1.1, { align: 'left' });
        p.text('OUT3', 12.6, -9.0, 1.1, { align: 'right' }); p.text('OUT4', 12.6, -4.0, 1.1, { align: 'right' });
        p.text('MOTOR A', -17.6, -11.8, 1.0); p.text('MOTOR B', 17.6, -11.8, 1.0);
        p.text('+12V', -15, 12.5, 1.05); p.text('GND', -10, 12.5, 1.05); p.text('+5V', -5, 12.5, 1.05);
        logic.forEach(q => p.text(q.label, q.x, 14.0, 0.85, { rot: -90, align: 'left' }));
        p.text('5V-EN', -17.2, 6.8, 0.9);
        for (const [hx, hz] of [[-18.5, -18.5], [18.5, -18.5], [-18.5, 18.5], [18.5, 18.5]]) p.hole(hx, hz, 1.5);
      },
    });
    heatsink(b, 0, y, -14.2, { w: 23, d: 13, h: 25, fins: 9, mat: M.metal('#24262a', 0.55) });
    // L298 in its 15-lead package bolted to the heatsink, legs down into the board
    b.box(20, 10, 5, M.epoxy(), 0, y + 4.5, -5.3);
    for (let i = 0; i < 15; i++) b.box(0.6, 4.6, 0.4, M.tin(), -8.9 + i * 1.27, y, -3.4 + (i % 2) * 1.6);
    chipLabel(b, 'L298N', 0, y + 9.5, -2.78, 14, 3.6);
    screwTerminal(b, left, { face: [-1, 0] });
    screwTerminal(b, right, { face: [1, 0] });
    screwTerminal(b, pwr, { face: [0, 1] });
    maleHeader(b, logic);
    // the +5 V pins behind ENA and ENB, and the 5V-EN jumper pins
    const ena5 = { x: logic[0].x, z: logic[0].z - PITCH }, enb5 = { x: logic[5].x, z: logic[5].z - PITCH };
    const reg = [{ x: -17.2, z: 9.2 }, { x: -17.2, z: 9.2 - PITCH }];
    maleHeader(b, [ena5, enb5, ...reg]);
    jumper(b, 'jumper5V', reg[1], reg[0], 'jumper5V');
    jumper(b, 'enaJumper', ena5, logic[0], 'enaJumper');
    jumper(b, 'enbJumper', enb5, logic[5], 'enbJumper');
    dpak(b, -8.5, 7.5, { text: '78M05' });
    ecap(b, -12.8, 1.2, { r: 3.15, h: 8 });
    ecap(b, 12.8, 1.2, { r: 3.15, h: 8 });
    for (let i = 0; i < 8; i++) smds(b, [[-6.3 + i * 1.8, 1.8, 'd', Math.PI / 2]], { size: 'big' });
    smds(b, [[5, 7, 'r'], [7.5, 7, 'r'], [10, 7.5, 'c'], [1.5, 6.5, 'c']]);
    powerLed(b, 6.5, 10.8, 'red');
  },
};

// ---------- L9110S: two SOIC drivers, green screw terminals, right-angle logic header ----------
const l9110s = {
  build(b) {
    const L = crow(b, hdr(b, 'left'), -12.4, 0, 'z');
    const R = hdr(b, 'right'), mb = termRow(b, R.slice(0, 2), 11.4, -8.2, 'z'), ma = termRow(b, R.slice(2), 11.4, 3.2, 'z');
    pcb(b, {
      w: 29, d: 23, color: 'black', r: 1, traces: 10,
      silk: p => {
        p.pinLabels(L, 'left', { off: 2.0, h: 0.95 });
        p.text('MOTOR B', 4.4, -5.7, 0.9, { rot: -90 }); p.text('MOTOR A', 4.4, 5.7, 0.9, { rot: -90 });
      },
    });
    maleHeader(b, L, { style: 'out', dir: [-1, 0] });
    screwTerminal(b, mb, { face: [1, 0], color: 'green' });
    screwTerminal(b, ma, { face: [1, 0], color: 'green' });
    soic(b, -2.5, -5, 8, { text: 'L9110S', ry: Math.PI / 2 });
    soic(b, -2.5, 5, 8, { text: 'L9110S', ry: Math.PI / 2 });
    smds(b, [[-7.5, -2, 'c'], [-7.5, 2, 'c'], [1.6, 0, 'r', Math.PI / 2]]);
    powerLed(b, -7.5, 8.5, 'red');
  },
};

// ---------- carrier boards with two rows of pins (TB6612FNG, DRV8833, A4988, DRV8825) ----------
function carrier(b, o) {
  const L = hdr(b, 'left'), R = hdr(b, 'right');
  const left = crow(b, L, -o.rowX, o.zc || 0, 'z'), right = crow(b, R, o.rowX, o.zc || 0, 'z');
  const y = pcb(b, {
    w: o.w, d: o.d, color: o.color, r: 0.6, traces: 8,
    silk: p => {
      const t = { off: o.labelOff ?? 1.9, h: o.labelH ?? 0.8 };
      p.pinLabels(left, 'left', t); p.pinLabels(right, 'right', t); o.silk?.(p);
    },
  });
  maleHeader(b, left);
  maleHeader(b, right);
  return { y, left, right };
}
const tb6612fng = {
  build(b) {
    // the name sits on the bottom edge, between the two GND labels (the top edge is full: VM … PWMA)
    carrier(b, { w: 20.3, d: 20.3, rowX: 0.35 * 25.4, color: 'purple', silk: p => p.text('TB6612', 0, 8.7, 0.9, { weight: 700 }) });
    soic(b, 0, 0.5, 24, { pitch: 0.65, w: 5.3, h: 1.4, ry: Math.PI / 2, text: 'TB6612\nFNG' });
    smds(b, [[-2.8, -7, 'c'], [0, -7, 'c', Math.PI / 2], [2.8, -7, 'c'], [0, 6.4, 'c']]);
  },
};
const drv8833 = {
  build(b) {
    carrier(b, { w: 18.5, d: 16, rowX: 0.3 * 25.4, color: 'blue', silk: p => { p.text('DRV8833', 0, -6.6, 0.85, { weight: 700 }); p.text('EEP', 0, 4.4, 0.6); } });
    soic(b, 0, -0.5, 16, { pitch: 0.65, w: 4.4, h: 1.1, ry: Math.PI / 2, text: '8833' });
    smds(b, [[-2.9, 4.2, 'c'], [2.9, 4.2, 'c'], [-2.9, -4.5, 'r'], [2.9, -4.5, 'c']]);
    // EEP (sleep) enable jumper: two pins centred between the rows, clear of the EEP and IN4 pin names
    const jp = [{ x: PITCH / 2, z: 6.2 }, { x: -PITCH / 2, z: 6.2 }];
    maleHeader(b, jp);
    jumper(b, 'eepJumper', jp[1], jp[0], 'eepJumper');
  },
};
// stepper carriers: the real boards are 0.6" × 0.8" with the 8-pin rows along the long side, so the view is
// 15.2 mm wide (x) by 20.3 mm deep (z) even though the manifest lists 20.3 × 15.2.
function stepCarrier(b, color, text) {
  const { y } = carrier(b, {
    // compact pin names hug the rows so the current-limit trimmer fits between STEP and VDD / FAULT;
    // the name runs along the top edge, under the EN … VMOT names
    w: 15.24, d: 20.32, rowX: 0.25 * 25.4, color, labelOff: 1.6, labelH: 0.7, silk: p => p.text(text, 0, -9.72, 0.6, { weight: 700 }),
  });
  qfn(b, 0, -1.2, 5);
  heatsink(b, 0, y + 0.85, -1.2, { w: 9, d: 9, h: 6, fins: 6, base: 1.2, mat: M.alu() });
  b.add(box(9, 0.25, 9), M.plastic('#6b6f74', 0.8), 0, y + 0.86, -1.2);
  const rotor = trimpot(b, -0.3, 6.5, 'smd');
  b.control('currentLimit', rotor, { control: 'pot', key: 'currentLimit', prop: true });
  smds(b, [[-0.3, 4.05, 'c'], [2.3, 4.6, 'r', Math.PI / 2], [-0.3, 9.1, 'c']], { size: 'big' });
  const max = b.def.edit?.find(e => e.k === 'currentLimit')?.max || 2;
  b.move(rotor, dev => { rotor.rotation.y = -((dev.props?.currentLimit ?? b.P.currentLimit) / max) * Math.PI * 1.5; });
}
const a4988 = { build: b => stepCarrier(b, 'green', 'A4988') };
const drv8825 = { build: b => stepCarrier(b, 'purple', 'DRV8825') };

// ---------- ULN2003 stepper board: DIP chip, white 5-pin motor socket, four phase LEDs ----------
const uln2003 = {
  build(b) {
    const ins = crow(b, hdr(b, 'left'), -14.6, -1.5, 'z');
    const pw = crow(b, hdr(b, 'bottom'), -3.5, 13.6, 'x');
    const out = crow(b, hdr(b, 'top'), -2, -12.6, 'x', 2.5);
    const y = pcb(b, {
      w: 35, d: 32, color: 'green', r: 1.2, traces: 14,
      silk: p => {
        p.pinLabels(ins, 'left', { off: 2.0, h: 0.95 });
        p.text('−', pw[0].x, 10.9, 1.4, { weight: 700 }); p.text('+', pw[1].x, 10.9, 1.4, { weight: 700 }); p.text('5–12V', -3.5, 9.0, 0.85);
        p.text('ON', 6.2, 10.9, 0.8); p.text('OFF', 6.2, 16.2, 0.8);
        ['A', 'B', 'C', 'D'].forEach((s, k) => p.text(s, 9.3, -5.25 + k * 3.5, 1.0));
        for (const [hx, hz] of [[-14, -13], [14, -13], [-14, 13], [14, 13]]) p.hole(hx, hz, 1.4);
      },
    });
    maleHeader(b, ins);
    maleHeader(b, pw);
    maleHeader(b, [{ x: 6.2, z: 12.3 }, { x: 6.2, z: 14.8 }]);
    b.add(rbox(2.5, 6, 5.1, 0.3), M.plastic('#141517', 0.5), 6.2, y + 2.5, 13.55);
    // vertical JST-XH socket: the motor plug goes in from above
    b.box(13.5, 7, 5.8, M.white(), -2, y, -12.6);
    b.box(12.6, 0.3, 4.4, M.plastic('#cfccc2', 0.6), -2, y + 7, -12.4);
    for (const q of out) {
      b.box(1.6, 0.4, 1.6, M.dark(), q.x, y + 7.05, q.z + 0.4);
      b.pin(q.id, q.x, y + 7, q.z + 0.4);
    }
    dip(b, -2, 0.5, 16, { text: 'ULN2003', ry: 0 });
    smds(b, [[6, 4, 'c'], [6, 6.2, 'r'], [-8.2, 8, 'c']]);
    const leds = [0, 1, 2, 3].map(k => smdLed(b, 12, -5.25 + k * 3.5, 'red', { kind: 'dome' }));
    b.on(dev => { const L = dev.state?.leds || []; leds.forEach((l, k) => l.set(L[k] ? 1 : 0)); });
  },
};

// ---------- PCA9685: 16 servo triplets (PWM / V+ / GND from the inside out), I2C header, V+ terminal ----------
const pca9685 = {
  build(b) {
    const left = crow(b, hdr(b, 'left'), -28.6, -3.4, 'z');
    const term = termRow(b, hdr(b, 'top'), -2.5, -8.6, 'x');
    const chX = k => (k + Math.floor(k / 4) - 9.5) * PITCH + 4.2;
    const rowsZ = [4.4, 4.4 + PITCH, 4.4 + 2 * PITCH];
    const servo = hdr(b, 'bottom').map((id, i) => ({ id, x: chX(Math.floor(i / 3)), z: rowsZ[i % 3] }));
    pcb(b, {
      w: 62.5, d: 25.4, color: 'blue', r: 1.2, traces: 24,
      silk: p => {
        p.pinLabels(left, 'left', { off: 2.0, h: 0.85 });
        for (let k = 0; k < 16; k++) p.text(String(k), chX(k), 1.6, 0.9, { weight: 700 });
        p.text('PWM', chX(0) - 2.3, rowsZ[0], 0.7, { align: 'right' }); p.text('V+', chX(0) - 2.3, rowsZ[1], 0.7, { align: 'right' }); p.text('GND', chX(0) - 2.3, rowsZ[2], 0.7, { align: 'right' });
        p.text('V+', term[0].x, -3.2, 0.9); p.text('GND', term[1].x, -3.2, 0.9);
        p.text('16-CH 12-BIT PWM · I2C', 13, -10.4, 1.0, { weight: 700 });
        ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'].forEach((s, k) => { p.pad(14 + k * 2.4, -6.4, 1.0, 1.6); p.pad(14 + k * 2.4, -4.4, 1.0, 1.6); p.text(s, 14 + k * 2.4, -8.0, 0.6); });
        p.circle(-14, -6, 4.2);
        for (const [hx, hz] of [[-28.5, -10], [28.5, -10], [-28.5, 10], [28.5, 10]]) p.hole(hx, hz, 1.3);
      },
    });
    maleHeader(b, left);
    maleHeader(b, crow(b, ['', '', '', '', '', ''], 28.6, -3.4, 'z'));     // chain-out header (not a manifest pin)
    screwTerminal(b, term, { face: [0, -1] });
    const plastic = [M.plastic('#d2a91c', 0.5), M.plastic('#b3242a', 0.5), M.black()];
    servo.forEach((q, i) => maleHeader(b, [q], { plastic: plastic[i % 3] }));
    soic(b, 4, -5.6, 28, { pitch: 0.65, w: 4.4, h: 1.1, text: 'PCA9685' });
    smds(b, [[-6, -3.2, 'c'], [-4, -3.2, 'r'], [12, -3.2, 'r'], [-8, -10, 'c'], [21, -10, 'r']]);
    powerLed(b, -9.5, -8.4, 'red');
  },
};

// ---------- relay module: translucent relay with a visible armature, status LEDs, trigger jumper ----------
const relay_1ch = {
  build(b) {
    const L = crow(b, hdr(b, 'left'), -22.6, 0, 'z');
    const R = termRow(b, hdr(b, 'right'), 20.4, -5, 'z');
    const y = pcb(b, {
      w: 50, d: 26, color: 'blue', r: 1.2, traces: 12,
      silk: p => {
        p.pinLabels(L, 'left', { off: 2.0, h: 0.95 });
        p.text('NO', 15.5, -5, 0.9, { align: 'right' }); p.text('COM', 15.5, 0, 0.9, { align: 'right' }); p.text('NC', 15.5, 5, 0.9, { align: 'right' });
        p.text('H', -9.8, 11.4, 0.8); p.text('L', -4.8, 11.4, 0.8); p.text('TRIG', -7.3, 7.6, 0.75);
        p.text('PWR', -17, 9.4, 0.75); p.text('IN', -17, -9.4, 0.75);
        for (const [hx, hz] of [[-22.5, -10.5], [22.5, -10.5], [-22.5, 10.5], [22.5, 10.5]]) p.hole(hx, hz, 1.3);
      },
    });
    maleHeader(b, L);
    screwTerminal(b, R, { face: [1, 0] });
    // relay: translucent blue case; coil, yoke and the moving armature + contact inside
    const rx = 0, rz = -1, H = 15.3;
    b.box(10, 1, 12, M.plastic('#e9e6dc', 0.6), rx - 2, y, rz);
    b.add(cyl(3.4, 3.4, 8, 24), M.copper(), rx - 3.5, y + 6.2, rz, 0, 0, Math.PI / 2);
    b.box(1.2, 9, 8, M.steel(), rx + 1.5, y + 1, rz);
    b.box(1.2, 2, 6, M.tin(), rx + 7.2, y + 1, rz - 3);
    b.box(1.2, 2, 6, M.tin(), rx + 7.2, y + 9.2, rz - 3);
    const arm = b.group(rx + 1.5, y + 10.2, rz);
    b.mesh(box(6.4, 0.8, 7), M.steel(), 2.6, 0.4, 0, arm);
    b.mesh(cyl(0.9, 0.9, 0.6, 14), M.metal('#d8b779', 0.3), 5.6, -0.1, -2.6, arm);
    const caseMat = b.own(new THREE.MeshStandardMaterial({ color: '#2a63c9', roughness: 0.2, metalness: 0, transparent: true, opacity: 0.5, depthWrite: false }));
    const cs = b.mesh(rbox(19, H, 15.5, 0.6), caseMat, rx, y, rz);
    cs.castShadow = true; cs.renderOrder = 2;
    sticker(b, 'relay-top', 17, 13, rx, y + H + 0.02, rz, p => {
      p.text('RELAY', 0, -3.6, 1.9, { weight: 700, color: '#e9eef8' });
      p.text('COIL 5 V DC', 0, -0.6, 1.25, { color: '#e9eef8' });
      p.text('10 A 250 V AC', 0, 2.0, 1.15, { color: '#e9eef8', weight: 500 });
      p.text('10 A 30 V DC', 0, 4.3, 1.15, { color: '#e9eef8', weight: 500 });
    }, { transparent: true });
    // optocoupler, coil transistor, flyback diode, trigger jumper
    dip(b, -14, -5.8, 4, { text: '817' });
    sot23(b, -11, 3);
    smds(b, [[-15.5, 2, 'r'], [-15.5, 4, 'r'], [-12.5, 6, 'd', Math.PI / 2]]);
    const trig = [{ x: -9.8, z: 9.4 }, { x: -7.3, z: 9.4 }, { x: -4.8, z: 9.4 }];
    maleHeader(b, trig);
    const jcap = b.mesh(rbox(5.1, 6, 2.5, 0.3), M.plastic('#141517', 0.5), 0, y + 2.5, 9.4);
    b.control('trigJumper', jcap, { control: 'switch', key: 'activeLow', prop: true });
    const pwr = smdLed(b, -19, 7.5, 'red'), st = smdLed(b, -19, -7.5, 'green');
    b.move(jcap, dev => { jcap.position.x = (dev.props?.activeLow ?? b.P.activeLow) !== false ? -6.05 : -8.55; });
    b.on(dev => { pwr.set(on(dev) ? 1 : 0); st.set(dev.state?.drive ? 1 : 0); });
    // the armature pulls in within ~5 ms, well under a frame
    b.move(arm, dev => { arm.rotation.z = dev.state?.closed ? -0.22 : 0; });
  },
};

// ---------- IRF520 MOSFET module ----------
const mosfet_irf520 = {
  build(b) {
    const L = crow(b, hdr(b, 'left'), -14.6, 0, 'z');
    const R = hdr(b, 'right'), out = termRow(b, R.slice(0, 2), 12.4, -8.5, 'z'), inp = termRow(b, R.slice(2), 12.4, 3.5, 'z');
    pcb(b, {
      w: 33, d: 24, color: 'purple', r: 1, traces: 10,
      silk: p => {
        p.pinLabels(L, 'left', { off: 2.0, h: 0.95, names: { VCC: 'VCC', SIG: 'SIG', GND: 'GND' } });
        p.text('V+', 7.4, -8.5, 0.9, { align: 'right' }); p.text('V−', 7.4, -3.5, 0.9, { align: 'right' });
        p.text('VIN', 7.4, 3.5, 0.9, { align: 'right' }); p.text('GND', 7.4, 8.5, 0.9, { align: 'right' });
        p.text('LOAD', 3.2, -6.0, 0.8, { rot: -90 }); p.text('POWER', 3.2, 6.0, 0.8, { rot: -90 });
      },
    });
    maleHeader(b, L);
    screwTerminal(b, out, { face: [1, 0] });
    screwTerminal(b, inp, { face: [1, 0] });
    to220(b, -2.5, -5.5, { text: 'IRF520' });
    smds(b, [[-8.5, 4, 'r'], [-8.5, 6, 'r']]);
    const led = smdLed(b, -6, 9, 'red');
    b.on(dev => led.set(Math.min(1, Math.max(0, ((dev.state?.vg || 0) - 1.6) / 2)) * (dev.state?.duty ?? 1)));
  },
};
export const DRIVER_VIEWS = { l298n, l9110s, tb6612fng, drv8833, a4988, drv8825, uln2003, pca9685, relay_1ch, mosfet_irf520 };
export { jumper };
