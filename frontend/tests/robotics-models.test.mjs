// R-models tests: every manifest type gets a 3D view with pins where the manifest headers say, controls tagged,
// update() driven by fake devices (displays included), shared static geometry and a safe dispose().
// Usage: node tests/robotics-models.test.mjs   (exits 0 when everything passes; runs without a DOM)
import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Box3, Color, Vector3, BufferGeometry, BufferAttribute, Mesh, MeshStandardMaterial, ShaderLib } from 'three';
import { MODULES, MODULE, GROUPS, defaultProps } from '../src/robotics/manifest.js';
import { createModuleView, hasView, fallbackView, MODULE_VIEWS, KIT_VIEWS } from '../src/robotics/models/index.js';
import { SEG_CHARS, lcdRows } from '../src/robotics/models/modules-displays.js';
import { BB } from '../src/robotics/models/modules-power.js';
import { UNO_GRID } from '../src/robotics/models/modules-boards.js';
import { Painter, silkTraces, SOLDER, PlainMaterial, setPlainMerge } from '../src/robotics/models/materials.js';

const TOL = 1e-6;
const finite = v => [v.x, v.y, v.z].every(Number.isFinite);

// The shape RoboticsSim gives a device (CONTRACTS §4), with sensible fake state.
function fakeDev(type, extra = {}) {
  return {
    id: `t_${type}`, type, def: MODULE[type], props: { ...defaultProps(type), ...(extra.props || {}) }, label: MODULE[type].name,
    state: { leds: { power: true, builtin: true, tx: false, rx: false }, ...(extra.state || {}) },
    drive: {}, phys: {}, env: { ...(extra.env || {}) }, display: extra.display || null,
    status: { powered: true, damaged: null, warn: null },
  };
}
function build(type, extra) {
  const dev = fakeDev(type, extra);
  return { dev, view: createModuleView(dev, { quality: 'high', device: () => null }) };
}
function eachMesh(root, fn) { root.traverse(o => { if (o.isMesh || o.isInstancedMesh || o.isSprite) fn(o); }); }
// Static parts in plain opaque materials share one PlainMaterial mesh per view, each part's colour, roughness and
// metalness riding on its vertices (materials.js). For checks that find parts by their material, such a mesh is split
// back into one stand-in per original material: same parent and transform, a MeshStandardMaterial with its values.
function parts(root) {
  const out = [];
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry, C = g.attributes.color, RM = g.attributes.plainRM;
    if (!RM) { out.push(o); return; }
    const P = g.attributes.position, N = g.attributes.normal, by = new Map();
    for (let t = 0; t < P.count; t += 3) {
      const key = [C.getX(t), C.getY(t), C.getZ(t), RM.getX(t), RM.getY(t)].join();
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(t);
    }
    for (const [key, tris] of by) {
      const [r, gr, b, rough, metal] = key.split(',').map(Number);
      const pos = new Float32Array(tris.length * 9), nor = new Float32Array(tris.length * 9);
      tris.forEach((t, i) => { pos.set(P.array.subarray(t * 3, t * 3 + 9), i * 9); nor.set(N.array.subarray(t * 3, t * 3 + 9), i * 9); });
      const sub = new BufferGeometry();
      sub.setAttribute('position', new BufferAttribute(pos, 3)); sub.setAttribute('normal', new BufferAttribute(nor, 3));
      const f32 = x => Math.round(x * 1e6) / 1e6;                    // stored as 32-bit floats
      const m = new Mesh(sub, new MeshStandardMaterial({ roughness: f32(rough), metalness: f32(metal) }));
      m.material.color.setRGB(r, gr, b);
      m.matrixAutoUpdate = false; m.matrix.copy(o.matrix); m.matrixWorld.copy(o.matrixWorld); m.parent = o.parent; m.visible = o.visible;
      out.push(m);
    }
  });
  return out;
}

// Groups that need their own module views (actuators and kits come from the kits engineer).
const OWN = MODULES.filter(m => m.group !== 'Servos & motors' && m.group !== 'Robot kits');

test('every manifest type yields a view with the contract shape', () => {
  for (const m of MODULES) {
    const { view } = build(m.type);
    assert.ok(view.root?.isObject3D, `${m.type}: root`);
    assert.equal(typeof view.update, 'function', `${m.type}: update`);
    assert.equal(typeof view.dispose, 'function', `${m.type}: dispose`);
    assert.equal(typeof view.pins, 'object', `${m.type}: pins`);
    // module views always carry controls and pin normals; kit views (another area) may leave them out
    if (!KIT_VIEWS[m.type]) {
      assert.equal(typeof view.controls, 'object', `${m.type}: controls`);
      assert.equal(typeof view.pinNormals, 'object', `${m.type}: pinNormals`);
    }
    view.dispose();
  }
});

test('modules outside the actuator and kit groups have a real view, not the fallback box', () => {
  const missing = OWN.filter(m => !hasView(m.type) || !MODULE_VIEWS[m.type]).map(m => m.type);
  assert.deepEqual(missing, []);
  assert.ok(GROUPS.length > 0);
});

test('every pin has a finite attach point; normals are unit vectors', () => {
  for (const m of MODULES) {
    const { view } = build(m.type);
    for (const p of m.pins) {
      const v = view.pins[p.id];
      assert.ok(v, `${m.type}: pin ${p.id} has no position`);
      assert.ok(finite(v), `${m.type}: pin ${p.id} is not finite`);
      assert.ok(v.y >= -TOL, `${m.type}: pin ${p.id} is below the bench (y = ${v.y})`);
    }
    for (const [id, n] of Object.entries(view.pinNormals || {})) {
      assert.ok(finite(n) && Math.abs(n.length() - 1) < 1e-6, `${m.type}: normal of ${id}`);
    }
    view.dispose();
  }
});

test('no NaN in any geometry, transform or instance colour', () => {
  for (const m of MODULES) {
    const { view } = build(m.type);
    view.root.updateMatrixWorld(true);
    eachMesh(view.root, o => {
      assert.ok(o.matrixWorld.elements.every(Number.isFinite), `${m.type}: matrix of ${o.name || o.type}`);
      const pos = o.geometry?.attributes?.position;
      if (pos) for (let i = 0; i < pos.array.length; i++) assert.ok(Number.isFinite(pos.array[i]), `${m.type}: vertex ${i}`);
      if (o.instanceColor) assert.ok(o.instanceColor.array.every(Number.isFinite), `${m.type}: instance colours`);
    });
    view.dispose();
  }
});

// A zero-length normal lights to NaN in the shader, and the bloom pass smears that pixel into a big white blob.
test('module views have no zero-length vertex normals', () => {
  for (const m of OWN) {
    const { view } = build(m.type);
    eachMesh(view.root, o => {
      const n = o.geometry?.attributes?.normal;
      if (!n) return;
      for (let i = 0; i < n.count; i++) {
        assert.ok(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) > 1e-6, `${m.type}: zero normal at vertex ${i} of ${o.name || o.geometry.type}`);
      }
    });
    view.dispose();
  }
});

test('header order and side: top/bottom run −X→+X, left/right run −Z→+Z, each on its own half', () => {
  for (const m of MODULES) {
    const { view } = build(m.type);
    for (const h of m.headers || []) {
      const along = h.side === 'top' || h.side === 'bottom' ? 'x' : 'z';
      const ps = h.pins.map(id => view.pins[id]);
      for (let i = 1; i < ps.length; i++) {
        assert.ok(ps[i][along] >= ps[i - 1][along] - TOL, `${m.type} ${h.side}: ${h.pins[i - 1]} → ${h.pins[i]} goes backwards`);
      }
      if (ps.length > 1) assert.ok(ps.at(-1)[along] > ps[0][along], `${m.type} ${h.side}: header does not advance`);
      const ok = { top: p => p.z <= TOL, bottom: p => p.z >= -TOL, left: p => p.x <= TOL, right: p => p.x >= -TOL }[h.side];
      ps.forEach((p, i) => assert.ok(ok(p), `${m.type}: ${h.pins[i]} is not on the ${h.side} half`));
    }
    view.dispose();
  }
});

test('Uno: top header SCL…D0 runs −X→+X on the −Z edge at the real 0.1" grid; bottom header on +Z', () => {
  const { view } = build('uno');
  const top = MODULE.uno.headers.find(h => h.side === 'top').pins, bot = MODULE.uno.headers.find(h => h.side === 'bottom').pins;
  assert.equal(top[0], 'SCL'); assert.equal(top.at(-1), 'D0');
  const [w] = MODULE.uno.size;
  top.forEach((id, i) => {
    const p = view.pins[id];
    assert.ok(p.z < -20, `${id} should be on the far (−Z) edge`);
    assert.ok(Math.abs(p.x - (UNO_GRID.top[i] * 25.4 - w / 2)) < 0.01, `${id} x`);
  });
  bot.forEach(id => assert.ok(view.pins[id].z > 20, `${id} should be on the near (+Z) edge`));
  // the 0.16" gap between D8 and D7 (the famous offset)
  assert.ok(Math.abs(view.pins.D7.x - view.pins.D8.x - 0.16 * 25.4) < 0.01);
  view.dispose();
});

test('breadboard holes follow the 2.54 mm grid with the centre channel and split rails', () => {
  const { view } = build('breadboard_half');
  assert.equal(Object.keys(view.pins).length, 400);
  const P = view.pins;
  assert.ok(Math.abs(P.a2.x - P.a1.x - 2.54) < 1e-6);
  assert.ok(Math.abs(P.a30.x - P.a1.x - 29 * 2.54) < 1e-6);
  assert.ok(Math.abs(P.b1.z - P.a1.z - 2.54) < 1e-6);
  assert.ok(P.f1.z - P.e1.z > 2.54 * 2, 'centre channel between e and f');
  for (const id of ['a1', 'j30', 'TP1', 'TN25', 'BN1', 'BP25']) {
    assert.ok(P[id] && Math.abs(P[id].y - BB.H) < 1e-6, `${id} on the top surface`);
  }
  // rails come in groups of five with a gap
  assert.ok(P.TP6.x - P.TP5.x > P.TP5.x - P.TP4.x + 1);
  assert.ok(P.TP1.z < P.a1.z && P.BP1.z > P.j1.z, 'top rails above row a, bottom rails below row j');
  view.dispose();
});

test('controls are tagged in userData on the object and every mesh under it', () => {
  const expect = {
    uno: ['reset'], esp32: ['boot', 'reset'], pot: ['knob'], joystick: ['stick'], encoder_ky040: ['knob'],
    keypad_4x4: ['key1', 'keyD'], bench_psu: ['volts', 'amps'], l298n: ['jumper5V'], a4988: ['currentLimit'], power_switch: ['rocker'],
    pico: ['bootsel'], picow: ['bootsel'], hc05: ['key'],
  };
  for (const [type, names] of Object.entries(expect)) {
    const { view } = build(type);
    for (const n of names) {
      const c = view.controls[n];
      assert.ok(c, `${type}: control ${n}`);
      assert.ok(c.userData.control, `${type}: ${n} has no control tag`);
      c.traverse(o => assert.equal(o.userData.control, c.userData.control, `${type}: ${n} child not tagged`));
    }
    view.dispose();
  }
  for (const m of MODULES) {
    const { view } = build(m.type);
    for (const [n, c] of Object.entries(view.controls || {})) assert.ok(c.userData.control && c.userData.key !== undefined, `${m.type}: ${n} tag`);
    view.dispose();
  }
});

test('update() animates from state and display without throwing, and reports movement', () => {
  const data = new Uint8Array(128 * 64); data.fill(1, 0, 128);
  const cases = [
    ['oled_ssd1306', { display: { kind: 'mono', w: 128, h: 64, data, on: true, contrast: 200, invert: false, color: 'white', version: 1 } }],
    ['lcd_i2c', { display: { kind: 'chars', cols: 16, rows: 2, text: ['Hello', 'world'], cgram: new Uint8Array(64), cursor: { col: 0, row: 0, on: true, blink: true }, backlight: true, on: true, contrast: 0.6, version: 1 } }],
    ['tm1637', { display: { kind: 'seg', digits: [0x06, 0x5b | 0x80, 0x4f, 0x66], brightness: 7, on: true, version: 1 } }],
    ['max7219_matrix', { display: { kind: 'matrix', data: new Uint8Array(64).fill(1), intensity: 8, on: true, version: 1 } }],
    ['ws2812_strip', { display: { kind: 'rgb', n: 8, data: new Uint8Array(24).fill(200), dim: 1, version: 1 } }],
    ['led', { state: { brightness: 0.8 } }],
    ['rgb_led', { state: { rgb: [1, 0.2, 0] } }],
    ['relay_1ch', { state: { closed: true, drive: true } }],
    ['bench_psu', { state: { v: 5, i: 0.4, cc: false } }],
    ['tp4056', { state: { phase: 'cc' } }],
    ['hc05', { state: { at: false, connected: true } }],
    ['hc06', { state: { connected: true } }],
    ['hm10', { state: { connected: false } }],
    ['picow', { state: { leds: { builtin: 1 } } }],
    ['uln2003', { state: { leds: [true, false, true, false] } }],
  ];
  for (const [type, extra] of cases) {
    const { dev, view } = build(type, extra);
    for (let i = 0; i < 5; i++) view.update(dev, 0.016);
    view.dispose();
  }
  // a pot knob turns when env.pos changes, and update says so (shadow hint)
  const { dev, view } = build('pot', { env: { pos: 0 } });
  view.update(dev, 0.016);
  const rot = view.controls.knob.rotation.y;
  dev.env.pos = 1;
  assert.equal(view.update(dev, 0.016), true);
  assert.notEqual(view.controls.knob.rotation.y, rot);
  assert.equal(view.update(dev, 0.016), false, 'nothing moved the second time');
  view.dispose();
});

test('dispose() is idempotent, detaches the root and makes update() a no-op', () => {
  for (const m of OWN) {
    const { dev, view } = build(m.type);
    const holder = new Group();
    holder.add(view.root);
    view.dispose();
    view.dispose();
    assert.equal(view.root.parent, null);
    assert.equal(holder.children.length, 0);
    assert.equal(view.update(dev, 0.016), false);
  }
});

test('static geometry is shared between two views of the same type and survives one dispose', () => {
  const a = build('l298n').view, b = build('l298n').view;
  const geoms = v => { const s = new Set(); v.root.traverse(o => { if (o.name === 'static') s.add(o.geometry); }); return s; };
  const ga = geoms(a), gb = geoms(b);
  assert.ok(ga.size > 0);
  for (const g of ga) assert.ok(gb.has(g), 'second view reuses the baked geometry');
  a.dispose();
  for (const g of gb) assert.ok(g.attributes.position.count > 0);
  b.dispose();
});

test('the fallback box keeps header order and sides, and copes with unknown types', () => {
  for (const type of ['uno', 'l298n', 'hcsr04']) {
    const view = fallbackView(fakeDev(type), {});
    for (const h of MODULE[type].headers) {
      const along = h.side === 'top' || h.side === 'bottom' ? 'x' : 'z', ps = h.pins.map(id => view.pins[id]);
      for (let i = 1; i < ps.length; i++) assert.ok(ps[i][along] > ps[i - 1][along], `${type} fallback ${h.side} order`);
    }
    for (const p of MODULE[type].pins) assert.ok(view.pins[p.id] && finite(view.pins[p.id]), `${type} fallback pin ${p.id}`);
    view.dispose(); view.dispose();
  }
  const view = createModuleView({ id: 'm', type: 'mystery', props: {}, state: {}, status: {} }, {});
  assert.ok(view.root.isObject3D);
  view.dispose();
});

test('seven-segment table and LCD glyph rows', () => {
  assert.equal(SEG_CHARS[8], 0x7f);
  assert.equal(SEG_CHARS[1], 0x06);
  const cg = new Uint8Array(64); cg.set([1, 2, 3, 4, 5, 6, 7, 8], 8);
  assert.deepEqual([...lcdRows(1, cg)], [1, 2, 3, 4, 5, 6, 7, 8], 'CGRAM slot 1');
  assert.deepEqual([...lcdRows(9, cg)], [1, 2, 3, 4, 5, 6, 7, 8], 'codes 8–15 mirror 0–7');
  assert.deepEqual([...lcdRows(0xff)], [31, 31, 31, 31, 31, 31, 31, 31]);
  assert.deepEqual([...lcdRows(32)], [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.ok(lcdRows(65).some(r => r), "'A' has dots");
});

test('thumbnails load without a DOM and refuse politely', async () => {
  const t = await import('../src/robotics/models/thumbs.js');
  assert.equal(t.THUMB_W, 128); assert.equal(t.THUMB_H, 96);
  assert.equal(t.cachedThumb('uno'), null);
});

test('Pico W: the Pico\'s 40 pins in the same places (it fits the same breadboard rows), plus the radio can', () => {
  const a = build('pico').view, b = build('picow').view;
  assert.deepEqual(MODULE.picow.pins.map(p => p.id), MODULE.pico.pins.map(p => p.id));
  for (const p of MODULE.pico.pins) assert.ok(a.pins[p.id].distanceTo(b.pins[p.id]) < 1e-9, `${p.id} moved`);
  // 0.7" between the two rows, 2.54 mm along each row
  assert.ok(Math.abs(b.pins.VBUS.x - b.pins.GP0.x - 0.7 * 25.4) < 1e-6);
  assert.ok(Math.abs(b.pins.GP1.z - b.pins.GP0.z - 2.54) < 1e-6);
  // different static geometry: the W is not drawn as a plain Pico
  const verts = v => { let n = 0; v.root.traverse(o => { if (o.name === 'static') n += o.geometry.attributes.position.count; }); return n; };
  assert.notEqual(verts(a), verts(b));
  a.dispose(); b.dispose();
});

// the lens of the status LED: the one non-shared material with an emissive colour
function ledLevel(view) {
  let e = null;
  view.root.traverse(o => { if (o.isMesh && !o.material.userData.shared && o.material.emissive && o.material.transparent) e = o.material; });
  return () => e.emissiveIntensity;
}
test('HC-06 and HM-10: header along the front (+Z) edge at 2.54 mm, pins pointing out, status LED like the firmware', () => {
  for (const type of ['hc06', 'hm10']) {
    const { dev, view } = build(type);
    const ids = MODULE[type].headers[0].pins, ps = ids.map(id => view.pins[id]);
    for (let i = 1; i < ps.length; i++) assert.ok(Math.abs(ps[i].x - ps[i - 1].x - 2.54) < 1e-6, `${type}: pitch`);
    for (const id of ids) {
      assert.ok(view.pins[id].z > MODULE[type].size[1] / 2, `${type}: ${id} tip beyond the board edge`);
      assert.deepEqual(view.pinNormals[id].toArray().map(v => Math.round(v * 1e6) / 1e6), [0, 0, 1], `${type}: ${id} points out`);
    }
    const lvl = ledLevel(view), seen = new Set();
    // waiting for a phone: the LED blinks
    dev.state.connected = false;
    for (let i = 0; i < 40; i++) { view.update(dev, 0.05); seen.add(lvl() > 0); }
    assert.deepEqual([...seen].sort(), [false, true], `${type}: blinks while waiting`);
    // connected: steady on
    dev.state.connected = true;
    for (let i = 0; i < 40; i++) { view.update(dev, 0.05); assert.ok(lvl() > 0, `${type}: steady while connected`); }
    // unpowered: dark
    dev.status.powered = false;
    view.update(dev, 0.05);
    assert.equal(lvl(), 0, `${type}: dark without power`);
    view.dispose();
  }
});

// A Painter on a stand-in 2D context: text is measured at 0.62 em per character.
function keepOut(drawSilk, w, d) {
  const g = { px: 10, save() {}, restore() {}, translate() {}, rotate() {}, fillText() {}, beginPath() {}, roundRect() {}, arc() {}, fill() {}, stroke() {},
    set font(f) { this.px = parseFloat(f.split(' ')[1]); }, get font() { return ''; }, measureText(t) { return { width: t.length * this.px * 0.62 }; } };
  const keep = [];
  drawSilk(new Painter(g, w, d, 40, keep));
  return keep;
}
const crosses = (traces, keep, m = 0.5) => traces.some(({ pts }) => pts.some(([x1, z1], j) => {
  const [x0, z0] = pts[Math.max(0, j - 1)];
  return keep.some(([a, b, c, e]) => Math.min(x0, x1) < c + m && Math.max(x0, x1) > a - m && Math.min(z0, z1) < e + m && Math.max(z0, z1) > b - m);
}));

test('silkscreen traces and their vias keep clear of the printing (no via dot on the BMP280 name)', () => {
  const name = keepOut(p => p.text('BMP280', 3.2, -4.6, 0.8, { weight: 700 }), 15.5, 11.5);
  assert.equal(name.length, 1, 'the name records its footprint');
  assert.ok(crosses(silkTraces('bmp280', 15.5, 11.5, 8), name), 'without a keep-out the board\'s seeded traces run over the name');
  assert.ok(!crosses(silkTraces('bmp280', 15.5, 11.5, 8, name), name), 'with it they stay 0.5 mm clear');
  for (let i = 0; i < 200; i++) {
    const keep = keepOut(p => {
      p.text('LABEL', (i % 7) - 3, (i % 5) - 2, 1, { rot: i % 2 ? -90 : 0, align: i % 3 ? 'left' : 'center' });
      p.hole(-4, 3, 1.4);
      p.pad(4, 3, 1.6);
    }, 24, 18);
    assert.equal(keep.length, 4, 'text, hole (ring and drill) and pad all record a footprint');
    assert.ok(!crosses(silkTraces(`board${i}`, 24, 18, 12, keep), keep), `board${i}: a trace or via touches the printing`);
  }
});

// A 16 mm pot carries a ~12 mm fluted knob: the knob must not outgrow the pot can or tower over it.
test('pot and rotary encoder knobs are panel-knob sized and turn with the input', () => {
  for (const [type, maxD, maxTop] of [['pot', 13, 22], ['encoder_ky040', 13.5, 24]]) {
    const { dev, view } = build(type);
    const all = new Box3().setFromObject(view.root), knob = new Box3().setFromObject(view.controls.knob);
    const dia = knob.max.x - knob.min.x;
    assert.ok(dia <= maxD, `${type}: knob ${dia.toFixed(1)} mm across`);
    assert.ok(knob.max.y <= maxTop, `${type}: knob top at ${knob.max.y.toFixed(1)} mm`);
    if (type === 'pot') {
      assert.ok(dia < all.max.x - all.min.x, 'pot: the can is wider than the knob');
      dev.env.pos = 0; view.update(dev, 0.016);
      const a = view.controls.knob.rotation.y;
      dev.env.pos = 1; view.update(dev, 0.016);
      assert.ok(Math.abs(Math.abs(view.controls.knob.rotation.y - a) - (300 * Math.PI) / 180) < 1e-9, 'pot: 300° of travel');
    }
    view.dispose();
  }
});

const lum = c => { const x = new Color(c); return 0.2126 * x.r + 0.7152 * x.g + 0.0722 * x.b; };
// KY-023: a ~18 mm thumb cap over a stamped-steel gimbal frame; the cap must stand out from the black board.
test('joystick: thumb cap sized like the real one, over a steel frame, lighter than the board', () => {
  const { view } = build('joystick');
  const stick = view.controls.stick, cap = new Box3().setFromObject(stick);
  const dia = cap.max.x - cap.min.x;
  assert.ok(dia >= 15 && dia <= 19, `cap ${dia.toFixed(1)} mm across`);
  let frame = false, capLum = 0;
  parts(view.root).forEach(o => {
    let inStick = false;
    for (let p = o; p; p = p.parent) if (p === stick) inStick = true;
    const bb = new Box3().setFromObject(o);
    if (inStick) { if (bb.max.x - bb.min.x > dia - 0.5) capLum = Math.max(capLum, lum(o.material.color)); return; }
    if (o.material.metalness >= 0.5 && bb.max.y > cap.min.y - 4 && bb.min.x < cap.max.x && bb.max.x > cap.min.x) frame = true;
  });
  assert.ok(frame, 'a metal frame sits under the cap');
  assert.ok(capLum > lum(SOLDER.black) * 1.5, 'the cap is not black on black');
  view.dispose();
});

// ---------- plain materials: fewer draw calls, the same look ----------
// The static parts of a group that use plain opaque materials are drawn as one mesh whose PlainMaterial takes colour,
// roughness and metalness from the vertices. Built both ways, every view must hold exactly the same parts (same group,
// colour, roughness, metalness, triangles and place), in fewer meshes.
test('plain materials: every module and kit holds the same parts drawn as one mesh per group', () => {
  const ancestry = o => { const path = []; for (let p = o.parent; p && p.parent; p = p.parent) path.push(p.parent.children.indexOf(p)); return path.join('/'); };
  const sig = m => `${m.material.type}|${m.material.color?.getHexString()}|${m.material.roughness}|${m.material.metalness}|${m.material.transparent}|${!!m.material.map}`;
  const describe = view => {
    const out = new Map();
    for (const m of parts(view.root)) {
      const k = `${ancestry(m)}|${sig(m)}`, g = m.geometry, tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
      const e = out.get(k) || { tris: 0, box: new Box3() };
      e.tris += tris; e.box.union(new Box3().setFromObject(m, true));
      out.set(k, e);
    }
    return out;
  };
  const count = view => { let n = 0; view.root.traverse(o => { if (o.isMesh) n++; }); return n; };
  let before = 0, after = 0;
  try {
    for (const { type } of MODULES) {
      setPlainMerge(false);
      const a = build(type).view;
      setPlainMerge(true);
      const b = build(type).view;
      const A = describe(a), B = describe(b);
      assert.deepEqual([...B.keys()].sort(), [...A.keys()].sort(), `${type}: the same parts in the same groups`);
      for (const [k, e] of A) {
        const f = B.get(k);
        assert.equal(f.tris, e.tris, `${type}: ${k} keeps its triangles`);
        for (const c of ['min', 'max']) assert.ok(f.box[c].distanceTo(e.box[c]) < 1e-3, `${type}: ${k} stays where it was`);
      }
      const perGroup = new Map();
      b.root.traverse(o => { if (o.isMesh && o.material instanceof PlainMaterial) perGroup.set(o.parent, (perGroup.get(o.parent) || 0) + 1); });
      assert.ok([...perGroup.values()].every(n => n === 1), `${type}: one PlainMaterial mesh per group`);
      before += count(a); after += count(b);
      a.dispose(); b.dispose();
    }
  } finally { setPlainMerge(true); }
  assert.ok(after < before * 0.7, `meshes over the whole catalogue: ${before} → ${after}`);
});

test('PlainMaterial: three\'s shader reads colour, roughness and metalness from the vertices, and a clone keeps it', () => {
  const m = new PlainMaterial({ envMapIntensity: 1 });
  const sh = { vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
  m.onBeforeCompile(sh);
  assert.match(sh.vertexShader, /attribute vec2 plainRM;[\s\S]*vPlainRM = plainRM;/, 'the vertex shader passes plainRM on');
  assert.match(sh.fragmentShader, /varying vec2 vPlainRM;[\s\S]*float roughnessFactor = vPlainRM\.x;[\s\S]*float metalnessFactor = vPlainRM\.y;/, 'the fragment shader uses it');
  assert.ok(!/#include <(roughness|metalness)map_fragment>/.test(sh.fragmentShader), 'three\'s own roughness and metalness reads are replaced');
  assert.equal(m.vertexColors, true, 'the colour comes from the vertices');
  const c = m.clone();                                   // the app's ghost preview clones every material
  assert.ok(c instanceof PlainMaterial && c.vertexColors && c.customProgramCacheKey() === m.customProgramCacheKey());
  const sh2 = { vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
  c.onBeforeCompile(sh2);
  assert.equal(sh2.fragmentShader, sh.fragmentShader);
  // a merged mesh carries both attributes on every vertex
  const { view } = build('uno');
  let plain = 0;
  view.root.traverse(o => {
    if (!o.isMesh || !(o.material instanceof PlainMaterial)) return;
    plain++;
    const g = o.geometry, n = g.attributes.position.count;
    assert.equal(g.attributes.color?.count, n); assert.equal(g.attributes.color.itemSize, 3);
    assert.equal(g.attributes.plainRM?.count, n); assert.equal(g.attributes.plainRM.itemSize, 2);
  });
  assert.ok(plain >= 1, 'the Uno has a PlainMaterial mesh');
  view.dispose();
});

// ---------- catalog thumbnails: lazy, idle-time, cached in memory and across reloads ----------
// A browser is simulated just enough for thumbs.js (a document, requestIdleCallback, an in-memory IndexedDB and an
// IntersectionObserver); the WebGL renderer is swapped for a stub that records what it was asked to draw. Each
// "page load" is a fresh instance of the module (a different query string).
function fakeIndexedDB() {
  const dbs = new Map();
  const later = f => setTimeout(f, 0);
  const request = run => { const r = {}; later(() => { try { r.result = run(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } }); return r; };
  const storeOf = (db, name) => {
    const rows = db.stores.get(name);
    return {
      put: v => request(() => { rows.set(v[db.keys.get(name)], structuredClone(v)); }),
      delete: k => request(() => { rows.delete(k); }),
      clear: () => request(() => { rows.clear(); }),
      openCursor() {
        const keys = [...rows.keys()].sort(), r = {};
        let i = 0;
        const step = () => later(() => {
          while (i < keys.length && !rows.has(keys[i])) i++;
          if (i >= keys.length) { r.result = null; r.onsuccess?.(); return; }
          const k = keys[i++];
          r.result = { value: structuredClone(rows.get(k)), delete: () => rows.delete(k), continue: step };
          r.onsuccess?.();
        });
        step();
        return r;
      },
    };
  };
  return {
    dbs,
    open(name) {
      const r = {};
      later(() => {
        let db = dbs.get(name);
        const fresh = !db;
        if (fresh) {
          db = { stores: new Map(), keys: new Map() };
          db.objectStoreNames = { contains: n => db.stores.has(n) };
          db.createObjectStore = (n, o) => { db.stores.set(n, new Map()); db.keys.set(n, o.keyPath); };
          db.transaction = n => ({ objectStore: () => storeOf(db, n) });
          dbs.set(name, db);
        }
        r.result = db;
        if (fresh) r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r;
    },
  };
}
// opts.bench: '' = no bench on the page, 'starting' = the lab's .rbs-gl element without data-ready yet, 'ready' = with it
function fakeBrowser(opts = {}) {
  const idb = fakeIndexedDB(), seen = new Set(), win = new EventTarget();
  const bench = opts.bench ? { dataset: opts.bench === 'ready' ? { ready: '1' } : {} } : null;
  let slices = 0, onPage = !!bench;
  class IO {
    constructor(cb) { this.cb = cb; this.els = new Set(); IO.all.push(this); }
    observe(el) { this.els.add(el); }
    unobserve(el) { this.els.delete(el); }
    show(el, on) { if (this.els.has(el)) this.cb([{ target: el, isIntersecting: on }]); }
  }
  IO.all = [];
  const g = {
    document: { createElement: () => ({}), querySelector: sel => (sel === '.rbs-gl' && onPage ? bench : null) },
    addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win),
    indexedDB: idb,
    requestIdleCallback: f => { slices++; return setTimeout(() => f({ timeRemaining: () => 10, didTimeout: false }), 1); },
    IntersectionObserver: IO,
  };
  const saved = Object.fromEntries(Object.keys(g).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.assign(globalThis, g);
  return {
    idb, IO, seen, get slices() { return slices; },
    // RoboScene.firstFrame(): data-ready on the element, then the window event
    benchReady() { bench.dataset.ready = '1'; win.dispatchEvent(new Event('robotics-bench-ready')); },
    leave() { onPage = false; },                       // the lab is left before its bench got ready
    restart() { delete bench.dataset.ready; onPage = true; },   // back to the lab: a new bench is starting
    restore() { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; } },
  };
}
let pageN = 0;
async function loadThumbs(drawn) {
  const t = await import(`../src/robotics/models/thumbs.js?page=${++pageN}`);
  t.setThumbRenderer(async (type, props) => { drawn.push(type + JSON.stringify(props)); return `data:image/webp;base64,${type}`; });
  await t.thumbsReady;
  return t;
}
const settle = ms => new Promise(r => setTimeout(r, ms));

test('thumbnails render once per type and props, one per idle slice, and a reload paints them from the stored copy', async () => {
  const B = fakeBrowser();
  try {
    const drawn = [], t = await loadThumbs(drawn);
    assert.equal(t.cachedThumb('uno'), null);
    const s0 = B.slices;
    const [a, b, c, d] = await Promise.all([t.thumb('uno'), t.thumb('uno'), t.thumb('esp32'), t.thumb('led', { color: 'green' })]);
    assert.equal(a, 'data:image/webp;base64,uno'); assert.equal(b, a); assert.equal(c, 'data:image/webp;base64,esp32'); assert.ok(d);
    assert.deepEqual(drawn, ['uno{}', 'esp32{}', 'led{"color":"green"}'], 'each type + props is drawn once, in request order');
    assert.ok(B.slices - s0 >= 3, 'each thumbnail waits for its own idle slice');
    assert.equal(t.cachedThumb('uno'), a, 'ready thumbnails come back synchronously');
    assert.equal(await t.thumb('uno'), a); assert.equal(drawn.length, 3, 'a ready thumbnail is not drawn again');
    await settle(700);                                       // the stored copies are written in one batch
    const rows = [...B.idb.dbs.get('robotics-thumbs').stores.get('thumbs').values()];
    assert.equal(rows.length, 3);
    assert.ok(rows.every(r => r.tag.startsWith(`v${t.THUMB_VERSION}:`) && r.url.startsWith('data:image/')), 'stored under the model version');

    // "reload": a fresh module instance has them at once, without drawing anything
    const drawn2 = [], t2 = await loadThumbs(drawn2);
    assert.equal(t2.cachedThumb('uno'), a, 'the stored thumbnail is there synchronously after thumbsReady');
    assert.equal(t2.cachedThumb('led', { color: 'green' }), d);
    assert.equal(await t2.thumb('esp32'), c);
    assert.deepEqual(drawn2, [], 'nothing is rendered on a reload');

    // thumbnails stored by another model version are dropped, not shown
    const store = B.idb.dbs.get('robotics-thumbs').stores.get('thumbs');
    store.set('old\nuno{}', { k: 'old\nuno{}', tag: 'v0:stale', key: 'pico{}', url: 'data:image/webp;base64,OLD', t: 1 });
    const drawn3 = [], t3 = await loadThumbs(drawn3);
    assert.equal(t3.cachedThumb('pico'), null, 'a thumbnail from another version is not used');
    assert.ok(!store.has('old\nuno{}'), 'and it is deleted');
  } finally { B.restore(); }
});

test('thumbnails: a withdrawn request is never rendered, and watchThumb asks only while the row is on screen', async () => {
  const B = fakeBrowser();
  try {
    const drawn = [], t = await loadThumbs(drawn);
    const ac = new AbortController();
    const p1 = t.thumb('mega', {}, { signal: ac.signal }), p2 = t.thumb('nano');
    ac.abort();
    assert.equal(await p1, '', 'a withdrawn request resolves empty');
    assert.equal(await p2, 'data:image/webp;base64,nano');
    assert.ok(!drawn.includes('mega{}'), 'and is not rendered');

    // watchThumb: nothing until the element is in sight; scrolled away before its turn → withdrawn
    const got = [], elA = { id: 'a' }, elB = { id: 'b' };
    const stopA = t.watchThumb(elA, 'pico', {}, u => got.push(['a', u]));
    t.watchThumb(elB, 'hc05', {}, u => got.push(['b', u]));
    await settle(30);
    assert.deepEqual(got, []); assert.ok(!drawn.includes('pico{}') && !drawn.includes('hc05{}'), 'rows out of sight are not rendered');
    const io = B.IO.all.at(-1);
    io.show(elA, true); io.show(elB, true); io.show(elB, false);     // B scrolls past before its turn
    await settle(60);
    assert.deepEqual(got, [['a', 'data:image/webp;base64,pico']]);
    assert.ok(!drawn.includes('hc05{}'), 'a row that scrolled away is not rendered');
    stopA();
    // a cached thumbnail is handed over at once
    const now = [];
    t.watchThumb({ id: 'c' }, 'pico', {}, u => now.push(u));
    assert.deepEqual(now, ['data:image/webp;base64,pico']);
  } finally { B.restore(); }
});

// The bench's first frame compiles many shaders; thumbnails rendered meanwhile slowed it down on a cold load. Nothing is
// rendered until the bench is ready (window 'robotics-bench-ready', or data-ready on .rbs-gl), stored thumbnails still
// paint at once, and the gate holds again while a new bench starts.
test('thumbnails wait for the bench\'s first frame, but stored ones paint at once', async () => {
  const B = fakeBrowser({ bench: 'starting' });
  try {
    const drawn = [], t = await loadThumbs(drawn);
    assert.equal(t.benchState(), 'starting');
    const got = [];
    const pUno = t.thumb('uno').then(u => got.push(u));
    await settle(60);
    assert.deepEqual(drawn, [], 'nothing is rendered while the bench is starting');
    assert.deepEqual(got, []);
    B.benchReady();
    await pUno;
    assert.deepEqual(drawn, ['uno{}'], 'it renders once the bench is ready');
    assert.equal(t.benchState(), 'ready');
    // with the bench already up (data-ready), a new request renders without waiting for another event
    assert.equal(await t.thumb('esp32'), 'data:image/webp;base64,esp32');
    await settle(700);                                       // stored in one batch

    // back in the lab after a reload: the new bench is starting again
    B.restart();
    const drawn2 = [], t2 = await loadThumbs(drawn2);
    const fresh = t2.thumb('nano'), early = [];
    const stored = await Promise.race([t2.thumb('uno'), settle(40).then(() => 'late')]);
    assert.equal(stored, 'data:image/webp;base64,uno', 'a stored thumbnail is handed over at once, the bench still starting');
    fresh.then(u => early.push(u));
    await settle(60);
    assert.deepEqual(drawn2, [], 'the new one waits for the new bench');
    assert.deepEqual(early, []);
    B.benchReady();
    assert.equal(await fresh, 'data:image/webp;base64,nano');
    assert.deepEqual(drawn2, ['nano{}']);
  } finally { B.restore(); }
});

test('thumbnails: a page without a bench renders at once; leaving the lab before its bench was ready lets them go', async () => {
  const B = fakeBrowser({ bench: 'starting' });
  try {
    const drawn = [], t = await loadThumbs(drawn);
    const p = t.thumb('mega');
    await settle(60);
    assert.deepEqual(drawn, []);
    B.leave();                                                // the bench element is gone: nothing to wait for
    assert.equal(t.benchState(), 'none');
    assert.equal(await p, 'data:image/webp;base64,mega');
    assert.ok(t.BENCH_WAIT_MS <= 15000, 'a bench that never gets ready holds them back only a few seconds');
  } finally { B.restore(); }
});

// QA saw the HC-05 row of a mission's parts list show the LED's picture. In thumbs.js every picture goes only to the
// requests for its own key (type + props), whatever order the renders finish in and however requests are withdrawn
// and repeated; the mix-up was a list row that kept its old picture when its part changed (see thumbs.js header).
test('thumbnails: every request gets the picture of its own type and props, with overlapping and withdrawn requests', async () => {
  const B = fakeBrowser();
  try {
    const t = await import(`../src/robotics/models/thumbs.js?page=${++pageN}`);
    const drawn = [];
    // renders finish slowly and in varying times; the url names what was drawn
    t.setThumbRenderer(async (type, props) => { drawn.push(t.keyOf(type, props)); await settle(type === 'led' ? 25 : 5); return `data:${t.keyOf(type, props)}`; });
    await t.thumbsReady;
    const ac = new AbortController();
    const reqs = [['led', {}], ['hc05', {}], ['resistor', {}], ['led', { color: 'green' }], ['hc05', {}], ['led', {}]];
    const first = t.thumb('hc05', {}, { signal: ac.signal });
    ac.abort();                                               // withdrawn, then asked again below
    const out = await Promise.all(reqs.map(([type, props]) => t.thumb(type, props)));
    assert.equal(await first, '');
    reqs.forEach(([type, props], i) => assert.equal(out[i], `data:${t.keyOf(type, props)}`, `${type} ${JSON.stringify(props)} gets its own picture`));
    // the withdrawn hc05 request was asked again before its turn, so it keeps its place in the queue
    assert.deepEqual(drawn, ['hc05{}', 'led{}', 'resistor{}', 'led{"color":"green"}'], 'each type + props is drawn once');
    // a request made while its picture is being drawn joins that render
    const a = t.thumb('pico'), mid = settle(2).then(() => t.thumb('pico'));
    assert.equal(await a, 'data:pico{}'); assert.equal(await mid, 'data:pico{}');
    assert.equal(drawn.filter(k => k === 'pico{}').length, 1);
    assert.equal(t.cachedThumb('hc05'), 'data:hc05{}'); assert.equal(t.cachedThumb('led'), 'data:led{}');
  } finally { B.restore(); }
});

// Thumbnail framing: tight on the visible corners (tall arms used to be cut off top and bottom by the sphere framing),
// and long flat parts seen from higher up with their long axis across the diagonal (the LED strip was a thin line).
test('thumbnail framing: every part fits inside the picture and fills it; long flat parts lie across the diagonal', async () => {
  const { frameView, viewDir, THUMB_W, THUMB_H } = await import('../src/robotics/models/thumbs.js');
  const { PerspectiveCamera } = await import('three');
  const cam = new PerspectiveCamera(26, THUMB_W / THUMB_H, 1, 5000);
  for (const { type } of MODULES) {
    const { view } = build(type);
    frameView(view.root, cam);
    cam.updateMatrixWorld(true);
    // what is visible (hidden glows and beams do not count, as for the thumbnail)
    const box = new Box3(), v = new Vector3();
    view.root.updateMatrixWorld(true);
    view.root.traverse(o => { if (!o.isMesh) return; for (let p = o; p; p = p.parent) if (!p.visible) return; box.union(new Box3().setFromObject(o)); });
    let x0 = 1, x1 = -1, y0 = 1, y1 = -1;
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
    }
    assert.ok(x0 >= -0.97 && x1 <= 0.97 && y0 >= -0.97 && y1 <= 0.97, `${type}: fits (${[x0, x1, y0, y1].map(n => n.toFixed(2))})`);
    assert.ok(Math.max(x1 - x0, y1 - y0) >= 1.6, `${type}: fills the picture (${Math.max(x1 - x0, y1 - y0).toFixed(2)} of 2)`);
    assert.ok(Math.abs(x0 + x1) < 0.08 && Math.abs(y0 + y1) < 0.08, `${type}: centred`);
    view.dispose();
  }
  // the strip: seen from at least 50° up, its long axis at 20–60° to the picture's horizontal
  const d = viewDir(new Vector3(80, 3, 10));
  assert.ok(Math.asin(d.y) > 50 * Math.PI / 180, 'a long flat part is seen from higher up');
  const { view } = build('ws2812_strip');
  frameView(view.root, cam); cam.updateMatrixWorld(true);
  const a = new Vector3(-40, 0, 0).project(cam), b = new Vector3(40, 0, 0).project(cam);
  const ang = Math.abs(Math.atan2((b.y - a.y) * THUMB_H, (b.x - a.x) * THUMB_W)) * 180 / Math.PI;
  assert.ok(ang > 20 && ang < 60, `the strip runs across the diagonal (${ang.toFixed(0)}°)`);
  view.dispose();
});

// A lit WS2812B shows its colour: the pale die window under a lit LED takes the LED's hue (added to the bright window
// alone the light washed out to white or pastel), even when dim, and the thumbnail shows the strip lit in a rainbow.
test('WS2812B: a lit LED tints its die window so its colour shows; the thumbnail demo lights the strip', async () => {
  const { demoState } = await import('../src/robotics/models/thumbs.js');
  for (const shape of ['strip', 'ring']) {
    const { dev, view } = build('ws2812_strip', { props: { count: 8, shape } });
    let dies = null, lights = null;
    view.root.traverse(o => { if (o.isInstancedMesh) { if (o.material.blending === 2) lights = o; else dies = o; } });   // 2: additive
    assert.ok(dies && lights && dies.count === 8 && lights.count === 8, `${shape}: a die window and a light per LED`);
    const c = new Color(), lumAt = (m, i) => { m.getColorAt(i, c); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
    const off = lumAt(dies, 0);
    const data = new Uint8Array(24); data.set([255, 0, 0], 0);
    dev.display = { kind: 'rgb', data, version: 1, dim: 1 };
    view.update(dev, 0.016);
    assert.ok(lumAt(dies, 0) < off * 0.3 && c.r > 5 * c.g && c.r > 5 * c.b, `${shape}: the lit LED's window turns red`);
    assert.equal(lumAt(dies, 1), off, `${shape}: an unlit LED keeps its pale window`);
    lights.getColorAt(0, c); assert.ok(c.r > 0.5 && c.g < 0.1, `${shape}: and its light is red`);
    // dim (brightness 40 of 255) still reads as colour
    const dimData = new Uint8Array(24); dimData.set([0, 40, 0], 3);
    dev.display = { kind: 'rgb', data: dimData, version: 3, dim: 1 };
    view.update(dev, 0.016);
    dies.getColorAt(1, c); assert.ok(c.g > 3 * c.r && c.g > 3 * c.b, `${shape}: a dim green LED still looks green`);
    dev.display = { kind: 'rgb', data: new Uint8Array(24), version: 2, dim: 1 };
    view.update(dev, 0.016);
    assert.equal(lumAt(dies, 0), off, `${shape}: off again, pale again`);
    view.dispose();
  }
  const demo = demoState('ws2812_strip', { count: 8 });
  assert.equal(demo.dev.status.powered, true);
  assert.equal(demo.dev.display.kind, 'rgb');
  assert.equal(new Set(Array.from({ length: 8 }, (_, i) => demo.dev.display.data.slice(i * 3, i * 3 + 3).join())).size, 8, 'eight different colours');
  assert.deepEqual(demoState('uno', {}).dev, {}, 'other parts are drawn as they are');
});

// KY-023: the stick tilts about the centre of the gimbal ball (it used to pivot at the top of the frame).
test('joystick: the stick pivots at the centre of the gimbal ball', () => {
  const { dev, view } = build('joystick');
  const ball = parts(view.root).filter(m => m.material.color?.getHexString() === '202226');
  assert.equal(ball.length, 1, 'the gimbal ball');
  const bb = new Box3().setFromObject(ball[0], true), centre = new Box3().setFromObject(ball[0], true).getCenter(bb.min.clone()).setY(bb.min.y);
  const stick = view.controls.stick, pivot = stick.getWorldPosition(centre.clone());
  assert.ok(pivot.distanceTo(centre) < 0.05, `pivot ${pivot.toArray().map(n => n.toFixed(2))}, ball centre ${centre.toArray().map(n => n.toFixed(2))}`);
  // the cap rests where it did (its top 18.6 mm over the ball centre plus its 5.4 mm rim), and full tilt swings the
  // stick's axis 25° about the ball centre
  const top = new Box3().setFromObject(stick).max.y;
  assert.ok(Math.abs(top - (pivot.y + 13.2 + 5.55)) < 0.3, `cap top ${top.toFixed(2)} mm`);
  const tip = () => stick.localToWorld(new Vector3(0, 18, 0)).sub(pivot);
  const a = tip();
  dev.env = { x: 1, y: 0 };
  view.update(dev, 0.016);
  const b2 = tip();
  assert.ok(Math.abs(a.angleTo(b2) * 180 / Math.PI - 25) < 0.01, `full tilt is 25° about the ball centre (${(a.angleTo(b2) * 180 / Math.PI).toFixed(2)}°)`);
  stick.updateMatrixWorld(true);
  const cap = stick.children[0].children.reduce((w, o) => { const x = new Box3().setFromObject(o, true); return x.max.x - x.min.x > w[0] ? [x.max.x - x.min.x, x] : w; }, [0, null])[1];
  assert.ok(cap.min.y > pivot.y + 4.7 + 3, `the tilted cap stays well clear of the frame top (${(cap.min.y - pivot.y).toFixed(1)} mm over the ball centre)`);
  view.dispose();
});
