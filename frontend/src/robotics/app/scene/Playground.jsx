// Development only (#/robostage): the 3D workbench on its own, driven by a private controller that never touches
// the user's autosave, with a few test designs built through the controller API and buttons to run them.
import { useEffect, useState } from 'react';
import Stage from '../Stage.jsx';
import { useRoboOf } from '../hooks.js';
import { RoboController, memoryStorage } from '../controller.js';
import { MODULE } from '../../manifest.js';

const offlineApi = {
  init: async () => false, progress: async () => ({}), settings: async () => ({}), setSetting() {}, setStars() {},
  designs: async () => [], saveDesign: async (name) => ({ id: 1, name }), design: async () => null, deleteDesign: async () => {},
};

function wire(r, a, ap, b, bp, color) {
  r.setWireColor(color);
  r.startWire(a, ap);
  return r.finishWire(b, bp);
}
const holeOf = (r, id, pin) => r.dev(id).mount?.pins?.[pin];
// another hole in the same 5-hole strip as `hole` ('a12' → 'c12')
const sameStrip = (hole, row) => hole.replace(/^[a-j]/, row);

const BUILDS = {
  blink(r) {
    r.newProject('uno');
    r.setName('Blink on a breadboard');
    r.moveDevice('uno1', { x: -76.2, z: 0, rot: 0 });
    const bb = r.addDevice('breadboard_half', {}, { x: 38.1, z: 0, rot: 0 });
    const res = r.addDevice('resistor', { R: 220 }, { x: 26.67, z: -6.35, rot: 0 });
    const led = r.addDevice('led', { color: 'red' }, { x: 41.91, z: 3.81, rot: 0 });
    const rh = holeOf(r, res, '2'), la = holeOf(r, led, 'A');
    wire(r, 'uno1', 'D13', bb, sameStrip(holeOf(r, res, '1'), 'a'), 'yellow');
    if (rh && la) wire(r, bb, sameStrip(rh, 'b'), bb, sameStrip(la, 'g'), 'green');
    wire(r, 'uno1', 'GND3', bb, sameStrip(holeOf(r, led, 'K'), 'j'), 'black');
    r.setCode('uno1', 'void setup() {\n  pinMode(13, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(13, HIGH);\n  delay(500);\n  digitalWrite(13, LOW);\n  delay(500);\n}\n');
  },
  sweep(r) {
    r.newProject('uno');
    r.setName('Servo sweep');
    const s = r.addDevice('servo_sg90', {}, { x: 76.2, z: 10.16, rot: 0 });
    wire(r, 'uno1', 'GND1', s, 'GND', 'brown');
    wire(r, 'uno1', '5V', s, 'VCC', 'red');
    wire(r, 'uno1', 'D9', s, 'SIG', 'orange');
    r.setCode('uno1', '#include <Servo.h>\n\nServo arm;\n\nvoid setup() {\n  arm.attach(9);\n}\n\nvoid loop() {\n  for (int a = 0; a <= 180; a += 2) { arm.write(a); delay(15); }\n  for (int a = 180; a >= 0; a -= 2) { arm.write(a); delay(15); }\n}\n');
  },
  knob(r) {
    BUILDS.sweep(r);
    r.setName('Pot steers a servo');
    const p = r.addDevice('pot', {}, { x: 0, z: 76.2, rot: 0 });
    wire(r, 'uno1', 'GND2', p, '1', 'black');
    wire(r, 'uno1', 'A0', p, 'W', 'yellow');
    wire(r, 'uno1', '5V', p, '2', 'red');
    r.setCode('uno1', '#include <Servo.h>\n\nServo arm;\n\nvoid setup() {\n  arm.attach(9);\n  Serial.begin(9600);\n}\n\nvoid loop() {\n  int v = analogRead(A0);\n  arm.write(map(v, 0, 1023, 0, 180));\n  delay(15);\n}\n');
  },
  arm(r) {
    r.newProject('uno');
    r.setName('Arm demo');
    r.moveDevice('uno1', { x: -180, z: 60, rot: 0 });
    const arm = r.addDevice('arm_4dof', {}, { x: 30, z: -20, rot: 0 });
    const psu = r.addDevice('psu_5v', {}, { x: -200, z: -110, rot: 0 });
    const rail = r.addDevice('power_rail', {}, { x: -60, z: 120, rot: 0 });
    wire(r, psu, 'V+', rail, 'V1', 'red');
    wire(r, psu, 'V-', rail, 'G1', 'black');
    ['BASE', 'SHOULDER', 'ELBOW', 'GRIP'].forEach((j, k) => {
      wire(r, rail, 'V' + (k + 2), arm, j + '_VCC', 'red');
      wire(r, rail, 'G' + (k + 2), arm, j + '_GND', 'black');
    });
    wire(r, rail, 'G6', 'uno1', 'GND1', 'black');
    [['D3', 'BASE'], ['D5', 'SHOULDER'], ['D6', 'ELBOW'], ['D9', 'GRIP']].forEach(([pin, j]) => wire(r, 'uno1', pin, arm, j + '_SIG', 'orange'));
    r.addWorldObject('cube', [30, 0, -185]);
    r.setCode('uno1', '#include <Servo.h>\n\nServo base, shoulder, elbow, grip;\n\nvoid go(Servo &s, int from, int to) {\n  int step = from < to ? 1 : -1;\n  for (int a = from; a != to; a += step) { s.write(a); delay(12); }\n  s.write(to);\n}\n\nvoid setup() {\n  base.attach(3); shoulder.attach(5); elbow.attach(6); grip.attach(9);\n  base.write(90); shoulder.write(90); elbow.write(90); grip.write(30);\n  delay(800);\n}\n\nvoid loop() {\n  go(shoulder, 90, 60);\n  go(elbow, 90, 70);\n  go(grip, 30, 110);\n  go(shoulder, 60, 100);\n  go(base, 90, 140);\n  go(base, 140, 40);\n  go(base, 40, 90);\n  go(shoulder, 100, 60);\n  go(grip, 110, 30);\n  go(elbow, 70, 90);\n  go(shoulder, 60, 90);\n  delay(500);\n}\n');
  },
  car(r) {
    r.newProject('uno');
    r.setName('Car demo');
    r.setProp('uno1', 'usb', false);
    const car = r.addDevice('car_2wd', {}, { x: 0, z: 300, rot: 0 });
    r.moveDevice('uno1', { x: -20, z: 300, rot: 0 });
    const drv = r.addDevice('l298n', { enaJumper: true, enbJumper: true }, { x: 60, z: 320, rot: 0 });
    const bat = r.addDevice('pack_18650_2s', {}, { x: -10, z: 250, rot: 0 });
    wire(r, bat, '+', drv, '12V', 'red');
    wire(r, bat, '-', drv, 'GND', 'black');
    wire(r, drv, 'GND', 'uno1', 'GND1', 'black');
    wire(r, drv, '5V', 'uno1', '5V', 'red');
    [['D5', 'IN1'], ['D6', 'IN2'], ['D7', 'IN3'], ['D8', 'IN4']].forEach(([a, b]) => wire(r, 'uno1', a, drv, b, 'yellow'));
    wire(r, drv, 'OUT1', car, 'ML+', 'green');
    wire(r, drv, 'OUT2', car, 'ML-', 'blue');
    wire(r, drv, 'OUT3', car, 'MR+', 'green');
    wire(r, drv, 'OUT4', car, 'MR-', 'blue');
    r.setWorld({ obstacles: [{ x: 0, z: -500, w: 300, d: 40, h: 120 }], track: { points: [[0, 300], [0, -200], [400, -500], [700, -200]], width: 18, closed: false } });
    r.setCode('uno1', 'const int IN1 = 5, IN2 = 6, IN3 = 7, IN4 = 8;\n\nvoid drive(int l, int r) {\n  digitalWrite(IN1, l > 0); digitalWrite(IN2, l < 0);\n  digitalWrite(IN3, r > 0); digitalWrite(IN4, r < 0);\n}\n\nvoid setup() {\n  for (int p = 5; p <= 8; p++) pinMode(p, OUTPUT);\n}\n\nvoid loop() {\n  drive(1, 1); delay(2000);\n  drive(1, -1); delay(700);\n}\n');
  },
  // 25 modules and 60 wires: frame-time check
  stress(r) {
    r.newProject('uno');
    r.setName('Stress: 25 modules, 60 wires');
    const types = ['esp32', 'breadboard_half', 'breadboard_half', 'hcsr04', 'hcsr04', 'pot', 'pot', 'pot', 'pot', 'servo_sg90', 'servo_sg90', 'servo_mg996r', 'servo_sg90',
      'oled_ssd1306', 'mpu6050', 'pushbutton', 'pushbutton', 'joystick', 'l298n', 'pca9685', 'lcd_i2c', 'tp4056', 'relay_1ch', 'ws2812_strip'];
    const ids = types.map((t, k) => r.addDevice(t, {}, { x: -380 + (k % 6) * 150, z: -260 + Math.floor(k / 6) * 130, rot: 0 }));
    const uno = MODULE.uno.pins.map(p => p.id), esp = MODULE.esp32.pins.map(p => p.id);
    let n = 0, ui = 0, ei = 0;
    const colors = ['yellow', 'green', 'blue', 'orange', 'purple', 'white', 'red', 'black'];
    for (const id of ids) {
      const d = r.dev(id);
      if (d.type === 'breadboard_half' || d.type === 'esp32') continue;
      for (const p of MODULE[d.type].pins) {
        if (n >= 60) break;
        const toUno = n % 2 === 0;
        const target = toUno ? ['uno1', uno[ui++ % uno.length]] : [ids[0], esp[ei++ % esp.length]];
        if (wire(r, id, p.id, target[0], target[1], colors[n % colors.length])) n++;
      }
    }
  },
};

function Bar({ r }) {
  useRoboOf(r, 'run', 'ui', 'project', 'events');
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let n = 0, raf = 0, t0 = performance.now();
    const loop = t => { n++; if (t - t0 > 1000) { setFps(Math.round((n * 1000) / (t - t0))); n = 0; t0 = t; } raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  const ev = r.events.slice(-4).reverse();
  const btn = { padding: '6px 10px', borderRadius: 8, border: '1px solid #3a4049', background: '#21252b', color: '#eceef1', fontSize: 13 };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', padding: 8, borderBottom: '1px solid #2f343c', background: '#1a1d22' }}>
      <b style={{ marginRight: 6 }}>Scene playground</b>
      {Object.keys(BUILDS).map(k => <button key={k} style={btn} onClick={() => { BUILDS[k](r); r.camera('fit'); }}>{k}</button>)}
      <span style={{ width: 12 }} />
      <button style={btn} onClick={() => (r.running ? r.stop() : r.run())}>{r.running ? 'Stop' : 'Run'}</button>
      <button style={btn} onClick={() => r.reset()}>Reset</button>
      <button style={btn} onClick={() => r.undo()} disabled={!r.canUndo}>Undo</button>
      <button style={btn} onClick={() => r.redo()} disabled={!r.canRedo}>Redo</button>
      {['servo_sg90', 'led', 'resistor', 'pot', 'pushbutton', 'mpu6050', 'breadboard_half'].map(t => <button key={t} style={btn} onClick={() => r.pick(t)}>+ {t}</button>)}
      <span style={{ marginLeft: 'auto', font: '12px ui-monospace', color: '#8f99a4' }}>{fps} fps · t = {r.sim.time.toFixed(1)} s · {r.project.devices.length} parts · {r.project.wires.length} wires</span>
      <div style={{ flexBasis: '100%', font: '12px ui-monospace', color: '#c4cad1' }}>
        {r.toasts.map(t => <div key={t.id}>[{t.kind}] {t.msg}</div>)}
        {ev.map((e, i) => <div key={i} style={{ color: e.level === 'error' ? '#ff8a7a' : e.level === 'warn' ? '#ffb23e' : '#8f99a4' }}>{e.level}: {e.msg}</div>)}
      </div>
    </div>
  );
}

export default function Playground() {
  // useState keeps the same controller through hot updates (a memo would be rebuilt with an empty bench)
  const [r] = useState(() => new RoboController({ storage: memoryStorage(), api: offlineApi, autosaveKey: null }));
  useEffect(() => {
    r.boot();
    window.__stage = r;
    return () => { r.stopLoop(); delete window.__stage; };
  }, [r]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Bar r={r} />
      <Stage robo={r} />
    </div>
  );
}
