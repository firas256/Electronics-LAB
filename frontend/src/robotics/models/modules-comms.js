// Robotics Lab — Bluetooth serial module views: HC-05 and HC-06 (Classic SPP) and HM-10 (BLE).
// All three are the same kind of part: a small castellated radio core soldered flat on a carrier board that adds a
// 3.3 V regulator, a status LED and a header. The core's printed antenna is at the −X end, the carrier's parts at the
// +X end, and the right-angle header points out over the +Z edge (the manifest puts these headers on the 'bottom' side).
// The status LEDs blink like the real firmware: dev.state.connected and .at come from sim/devices/comms.js.
import { M, pcb, crow, hdr, maleHeader, qfn, soic, sot23, crystal, smds, tact, smdLed, box, planeUp, decal } from './materials.js';

const on = dev => !!dev?.status?.powered;
const GOLD = '#c9a85a';

// Printed antennas, painted over the core's own colour. 'meander': the zig-zag of the HC-05/HC-06 core;
// 'ifa': the inverted-F with its folded arm used on CC2541 boards.
function antennaDecal(kind, color, w, d) {
  const W = 128, H = Math.round((128 * d) / w);
  return decal(`btAnt:${kind}:${color}:${w}x${d}`, W, H, (g) => {
    g.fillStyle = color; g.fillRect(0, 0, W, H);
    g.strokeStyle = GOLD; g.lineCap = 'square'; g.lineJoin = 'miter';
    g.beginPath();
    if (kind === 'meander') {
      g.lineWidth = W * 0.06;
      g.moveTo(W * 0.88, H * 0.92);
      for (let i = 0; i < 6; i++) { const y = H * (0.86 - i * 0.14); g.lineTo(W * 0.14, y); g.lineTo(W * 0.14, y - H * 0.07); g.lineTo(W * 0.86, y - H * 0.07); g.lineTo(W * 0.86, y - H * 0.14); }
    } else {
      g.lineWidth = W * 0.075;
      g.moveTo(W * 0.92, H * 0.6); g.lineTo(W * 0.62, H * 0.6); g.lineTo(W * 0.62, H * 0.12);       // feed into the arm
      g.moveTo(W * 0.92, H * 0.42); g.lineTo(W * 0.4, H * 0.42); g.lineTo(W * 0.4, H * 0.12);        // short to ground
      g.moveTo(W * 0.62, H * 0.12); g.lineTo(W * 0.14, H * 0.12); g.lineTo(W * 0.14, H * 0.88);     // radiating arm
      g.lineTo(W * 0.36, H * 0.88); g.lineTo(W * 0.36, H * 0.6);
    }
    g.stroke();
  }, { rough: 0.4 });
}

// The radio core: a thin castellated module soldered flat on the carrier, printed antenna at its −X end.
// o: { x, z, w, d, color, ant: antenna length (mm), kind: antenna kind, parts(b, x) — the core's chips, b.top on the core }
function btCore(b, o) {
  const y = b.top, { x, z, w, d } = o;
  b.box(w, 0.8, d, M.plastic(o.color, 0.45), x, y, z);
  // half-holes along both long sides every 1.5 mm, each with its solder fillet on the carrier
  const n = Math.floor((w - o.ant - 1) / 1.5);
  for (let k = 0; k < n; k++) {
    const px = x + w / 2 - 1.1 - k * 1.5;
    for (const s of [-1, 1]) {
      b.add(box(0.8, 0.82, 0.5), M.gold(), px, y + 0.41, z + s * (d / 2 - 0.2));
      b.add(box(1.0, 0.22, 0.6), M.tin(), px, y + 0.11, z + s * (d / 2 + 0.25));
    }
  }
  b.add(planeUp(o.ant - 0.4, d - 0.8), antennaDecal(o.kind, o.color, o.ant - 0.4, d - 0.8), x - w / 2 + o.ant / 2, y + 0.81, z);
  b.top = y + 0.8;
  o.parts(b, x);
  b.top = y;
}

// Carrier board with its header along the +Z edge (pins centred on pinsX) and the pin names printed just behind it,
// where they stay visible over the header from above; silk(p) adds the board's own markings.
function carrier(b, o) {
  const pins = crow(b, hdr(b, 'bottom'), o.pinsX, 6.7, 'x');
  const y = pcb(b, {
    w: o.w, d: 16, color: o.color || 'blue', r: 0.8, traces: 6,
    silk: p => { pins.forEach(q => p.text(q.label, q.x, 2.6, 0.66)); o.silk(p); },
  });
  maleHeader(b, pins, { style: 'out', dir: [0, 1] });
  return y;
}
// the carrier's markings, centred on x: module name, supply range and the 3.3 V logic warning
const markings = (p, x, name, power) => {
  p.text(name, x, -6.2, 1.2, { weight: 700 });
  p.text(power, x, -4.45, 0.55);
  p.text('LEVEL 3.3V', x, -3.3, 0.6, { weight: 700 });
};
const CORE_BLUE = '#2468c0';

// HC-05 / HC-06 core: Bluetooth 2.0 chip, its flash and crystal, meander antenna (the same core on both modules)
const sppCore = x => b => {
  qfn(b, x + 6.2, -2.4, 6.5, { text: 'BT\nSPP' });
  soic(b, x + 0.8, -2.4, 8, { pitch: 0.65, w: 3, h: 1, text: 'FLASH', ry: Math.PI / 2 });
  crystal(b, x - 3.4, -5.4, { kind: 'smd' });
  smds(b, [[x + 10.7, -5.6, 'c'], [x + 10.7, 0.8, 'r'], [x - 2.4, 1.2, 'c'], [x - 4.4, 0.6, 'r', Math.PI / 2]]);
};

// ---------- HC-05 (ZS-040 style): STATE LED patterns, KEY button for AT mode ----------
const hc05 = {
  build(b) {
    carrier(b, { w: 44, pinsX: 13.6, silk: p => { markings(p, 13.0, 'HC-05', 'POWER 3.6–6V'); p.text('KEY', 18.6, -2.55, 0.55); } });
    const cx = -8.35;
    btCore(b, { x: cx, z: -2.4, w: 26.9, d: 10.6, color: CORE_BLUE, ant: 7, kind: 'meander', parts: sppCore(cx) });
    sot23(b, 8.2, -0.3);
    smds(b, [[10.3, -0.3, 'c', Math.PI / 2], [11.6, -0.3, 'r', Math.PI / 2], [8.2, -2.3, 'd']]);
    const key = tact(b, 18.6, -0.4, { kind: 'smd', cap: '#d9d9d4' });
    b.control('key', key, { control: 'button', key: 'en' });
    const led = smdLed(b, 14.0, -0.3, 'red', { ry: Math.PI / 2 });
    b.on((dev, dt, t) => {
      const st = dev.state || {};
      let v = 0;
      if (on(dev)) {
        if (st.at) v = t % 2 < 1 ? 1 : 0;                                   // AT mode: slow, 1 s on / 1 s off
        else if (st.connected) { const ph = t % 2; v = ph < 0.1 || (ph > 0.25 && ph < 0.35) ? 1 : 0; }   // paired: double blink
        else v = t % 0.4 < 0.2 ? 1 : 0;                                    // waiting for pairing: fast blink
      }
      led.set(v);
    });
  },
};

// ---------- HC-06: the same core on a shorter carrier, four pins, no button ----------
const hc06 = {
  build(b) {
    carrier(b, { w: 37, pinsX: 13.2, silk: p => markings(p, 13.3, 'HC-06', 'POWER 3.6–6V') });
    const cx = -5.1;
    btCore(b, { x: cx, z: -2.1, w: 26.4, d: 11, color: CORE_BLUE, ant: 7, kind: 'meander', parts: sppCore(cx) });
    sot23(b, 10.3, -0.3);
    smds(b, [[12.5, -0.3, 'r', Math.PI / 2], [13.8, -0.3, 'c', Math.PI / 2], [15.1, -0.3, 'r', Math.PI / 2]]);
    const led = smdLed(b, 16.9, -0.3, 'red', { ry: Math.PI / 2 });
    // linvor firmware: blinks while it waits for a phone, steady once one is connected
    b.on((dev, dt, t) => led.set(on(dev) ? (dev.state?.connected ? 1 : t % 0.5 < 0.25 ? 1 : 0) : 0));
  },
};

// ---------- HM-10: CC2541 BLE core on its breakout, six pins ----------
const hm10 = {
  build(b) {
    carrier(b, { w: 43, pinsX: 13.4, silk: p => markings(p, 13.4, 'HM-10', 'BLE 4.0 · POWER 3.6–6V') });
    const cx = -8.0;
    btCore(b, {
      x: cx, z: -2.1, w: 26.9, d: 11, color: '#1a1c20', ant: 6.5, kind: 'ifa',
      parts: b => {
        qfn(b, cx + 4.6, -2.3, 6, { text: 'CC\n2541' });
        crystal(b, cx - 0.4, -5.3, { kind: 'smd' });                            // 32 MHz
        b.box(2.0, 0.6, 1.2, M.steel(), cx - 0.4, b.top, 0.9);                   // 32.768 kHz
        smds(b, [[cx + 9.4, -5.6, 'c'], [cx + 9.4, 1.4, 'c'], [cx + 10.9, -2.3, 'r', Math.PI / 2], [cx - 3.0, -2.2, 'c', Math.PI / 2], [cx - 1.6, -2.2, 'c', Math.PI / 2]]);
      },
    });
    sot23(b, 8.4, -0.3);
    smds(b, [[10.6, -0.3, 'c', Math.PI / 2], [11.9, -0.3, 'r', Math.PI / 2], [13.2, -0.3, 'r', Math.PI / 2], [14.5, -0.3, 'd', Math.PI / 2]]);
    const led = smdLed(b, 18.6, -0.3, 'blue', { ry: Math.PI / 2 });
    // HMSoft: 500 ms on / 500 ms off while advertising (the STATE pin does the same), steady while a phone is connected
    b.on((dev, dt, t) => led.set(on(dev) ? (dev.state?.connected ? 1 : t % 1 < 0.5 ? 1 : 0) : 0));
  },
};

export const COMMS_VIEWS = { hc05, hc06, hm10 };
