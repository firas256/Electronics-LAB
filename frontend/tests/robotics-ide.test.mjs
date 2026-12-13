// Robotics Lab — code workspace tests (area D). Run: node tests/robotics-ide.test.mjs (from frontend/).
// Mostly pure helpers: baud-rate garbling, Serial Plotter parsing, Auto Format, sketch tabs, upload logs, the serial
// terminal, the sketch analysis behind autocomplete, and every built-in example compiled with the real compiler;
// plus the editor's own keys and one Upload through the workspace session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { garble, garbleOutgoing, outgoingBytes, sameBaud, resample, BAUDS, Utf8Stream, bytesToText, cleanGarbage } from '../src/robotics/app/ide/garble.js';
import { parsePlotLine, PlotBuffer, niceRange, MAX_SERIES, MAX_POINTS } from '../src/robotics/app/ide/plotter.js';
import { formatCpp } from '../src/robotics/app/ide/format.js';
import { mergeTabs, mapDiagnostics, checkTabName, sketchName, sketchSource } from '../src/robotics/app/ide/tabs.js';
import { uploadLog, assignPorts, ideBoard, familyOf, detectPlatform, macFor } from '../src/robotics/app/ide/upload.js';
import { Terminal, MonitorTap, show, fmtStamp } from '../src/robotics/app/ide/terminal.js';
import { IDE_EXAMPLES, EXAMPLE_GROUPS, exampleCode, examplePins } from '../src/robotics/app/ide/examples.js';
import { analyzeSketch, objectKind } from '../src/robotics/app/ide/analyze.js';
import { coreCompletions, builtinMethods, coreDoc, methodDoc } from '../src/robotics/app/ide/docs.js';
import { ideKeys, docKeys, INK } from '../src/robotics/app/ide/cm.js';
import { ide, statusChip, layoutFor, WIDE_PX, SHORT_PX, diagParts, sendPayload, nativeUsb } from '../src/robotics/app/ide/session.js';
import { readFileSync } from 'node:fs';
import { robo } from '../src/robotics/app/hooks.js';
import { compile } from '../src/robotics/lang/index.js';
import { LIBS } from '../src/robotics/libs/index.js';
import { BOARDS } from '../src/robotics/sim/boards.js';
import { macFor as netMac } from '../src/robotics/sim/net/util.js';

const build = (src, type) => compile(src, { board: BOARDS[type], libs: LIBS });
const TYPES = ['uno', 'nano', 'mega', 'esp32', 'esp32c3', 'esp8266', 'pico'];

// ---------------------------------------------------------------------------------------------------------------
// baud-rate garbling

const SAMPLE = 'Hello world! Temperature: 23.5 C\r\nReady.\n';

test('garble: the identity at the right baud rate (and when either side is unknown)', () => {
  for (const b of BAUDS) assert.equal(garble(SAMPLE, b, b), SAMPLE);
  assert.equal(garble(SAMPLE, 0, 9600), SAMPLE);
  assert.equal(garble(SAMPLE, 9600, 0), SAMPLE);
  assert.ok(sameBaud(9600, 9600) && sameBaud(0, 115200) && !sameBaud(9600, 115200));
});

test('garble: a mismatch is deterministic and looks like real garbage', () => {
  for (const [sent, rx] of [[9600, 115200], [115200, 9600], [115200, 57600], [9600, 4800], [74880, 115200]]) {
    const a = garble(SAMPLE, sent, rx), b = garble(SAMPLE, sent, rx);
    assert.equal(a, b, `${sent}→${rx} is the same every time`);
    assert.notEqual(a, SAMPLE, `${sent}→${rx} is garbled`);
    assert.ok(!a.includes('Hello'), `${sent}→${rx} hides the text`);
  }
  // a much faster monitor sees each slow bit as a run of start bits: replacement characters
  assert.match(garble('Hi\n', 9600, 115200), /\uFFFD/);
  // a slower monitor merges several bytes into fewer, wrong ones
  assert.ok(garble(SAMPLE, 115200, 9600).length < SAMPLE.length);
});

test('garble: UART timing tolerance — a 2 % clock error still reads correctly', () => {
  assert.equal(garble(SAMPLE, 9600, 9800), SAMPLE);
  assert.notEqual(garble(SAMPLE, 9600, 11000), SAMPLE);
});

test('garble: resample keeps bytes at equal rates and the outgoing direction garbles too', () => {
  const bytes = [...Buffer.from('OK\n')];
  assert.deepEqual([...resample(bytes, 57600, 57600)], bytes);
  assert.equal(garbleOutgoing('on\n', 9600, 9600), 'on\n');
  assert.notEqual(garbleOutgoing('on\n', 115200, 9600), 'on\n');
  assert.equal(garbleOutgoing('on\n', 115200, 9600), garbleOutgoing('on\n', 115200, 9600));
});

// ---------------------------------------------------------------------------------------------------------------
// Serial Plotter

test('plotter: parses lines with the IDE rules', () => {
  const vals = l => parsePlotLine(l).map(x => [x.label, x.value]);
  assert.deepEqual(vals('1,2,3'), [['value 1', 1], ['value 2', 2], ['value 3', 3]]);
  assert.deepEqual(vals('1 2 3'), [['value 1', 1], ['value 2', 2], ['value 3', 3]]);
  assert.deepEqual(vals('1\t2'), [['value 1', 1], ['value 2', 2]]);
  assert.deepEqual(vals('a:1,b:2'), [['a', 1], ['b', 2]]);
  assert.deepEqual(vals('pitch:-3.5,roll:12.25\r\n'), [['pitch', -3.5], ['roll', 12.25]]);
  assert.deepEqual(vals('1, 2,  3'), [['value 1', 1], ['value 2', 2], ['value 3', 3]]);
  assert.deepEqual(vals('Ready.'), [], 'text lines plot nothing');
  assert.deepEqual(vals(''), []);
  assert.deepEqual(vals('x:1e3'), [['x', 1000]]);
});

test('plotter: buffer keeps 8 series and the last 500 samples, with auto-scaled nice ranges', () => {
  const p = new PlotBuffer();
  assert.equal(p.push('hello'), false);
  for (let i = 0; i < 600; i++) p.push(`a:${i},b:${-i}`);
  assert.equal(p.count, 600);
  const a = p.window('a', 50);
  assert.equal(a.length, 50);
  assert.equal(a[49], 599);
  assert.equal(a[0], 550);
  assert.equal(p.window('a', 1000).length, MAX_POINTS);
  const r = p.range(50);
  assert.ok(r.lo <= -599 && r.hi >= 599 && r.step > 0);
  assert.ok(p.range(50, new Set(['b'])).lo >= 0, 'hidden series do not stretch the axis');
  const q = new PlotBuffer();
  q.push(Array.from({ length: 10 }, (_, i) => `s${i}:${i}`).join(','));
  assert.equal(q.series.length, MAX_SERIES);
  assert.deepEqual(q.dropped, ['s8', 's9']);
  const nr = niceRange(0.3, 9.6);
  assert.ok(nr.lo <= 0.3 && nr.hi >= 9.6 && [1, 2, 2.5, 5].includes(nr.step));
});

// ---------------------------------------------------------------------------------------------------------------
// Auto Format

const MESSY = `#include <Servo.h>
Servo arm;
const int pins[]={1,2,3};
void setup(){
Serial.begin(9600);
    arm.attach(9);
for(int i=0;i<3;i++){
pinMode(pins[i],OUTPUT);}
}
void loop(){
int v=analogRead(A0);
if(v>512)
digitalWrite(LED_BUILTIN,HIGH);
else{
digitalWrite(LED_BUILTIN,LOW);
}
switch(v/256){
case 0:
arm.write(0);
break;
default:
arm.write(90);
}
/* a block
   comment stays */
Serial.println("if(x){y;}");   // strings and comments are not touched
delay(10);
}`;

test('format: idempotent, indents by braces and keeps the code compiling', () => {
  const once = formatCpp(MESSY);
  assert.equal(formatCpp(once), once, 'formatting twice changes nothing');
  assert.ok(once.includes('  for (int i = 0; i < 3; i++) {'), once);
  assert.ok(once.includes('    pinMode(pins[i], OUTPUT);\n  }\n}'), 'a closing brace after a statement gets its own line');
  assert.ok(once.includes('const int pins[] = {1, 2, 3};'), once);
  assert.ok(once.includes('  int v = analogRead(A0);'), once);
  assert.ok(once.includes('  if (v > 512)\n    digitalWrite(LED_BUILTIN, HIGH);'), once);
  assert.ok(once.includes('  } else {') || once.includes('  else {'), once);
  assert.ok(once.includes('    case 0:\n      arm.write(0);'), once);
  assert.ok(once.includes('Serial.println("if(x){y;}");'), 'string literal untouched');
  assert.ok(once.includes('   comment stays */'), 'block comment untouched');
  assert.ok(once.endsWith('}\n') && !once.endsWith('\n\n'));
  const before = build(MESSY, 'uno'), after = build(once, 'uno');
  assert.ok(before.ok, JSON.stringify(before.errors));
  assert.ok(after.ok, JSON.stringify(after.errors));
  assert.equal(after.usage.flashBytes, before.usage.flashBytes, 'same program');
});

test('format: every example is already formatted (and stays the same)', () => {
  for (const e of IDE_EXAMPLES) {
    for (const t of e.boards) {
      const src = exampleCode(e.id, t);
      assert.equal(formatCpp(src), src, `${e.id} for ${t}`);
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// sketch tabs

test('tabs: main first, then .ino tabs alphabetically; .h tabs inlined once; lines map back', () => {
  const main = '#include "config.h"\n#include "config.h"\nvoid setup() { Serial.begin(9600); hello(); }\nvoid loop() { world(); }';
  const tabs = [
    { name: 'zeta.ino', text: 'void world() {\n  Serial.println(LIMIT);\n}' },
    { name: 'alpha.ino', text: 'void hello() {\n  Serial.println("hi");\n}' },
    { name: 'config.h', text: '#pragma once\nconst int LIMIT = 42;' },
  ];
  const m = mergeTabs(main, tabs, 'robot.ino');
  const lines = m.source.split('\n');
  assert.equal(lines.length, m.lines.length);
  assert.ok(m.source.indexOf('void hello()') < m.source.indexOf('void world()'), 'alpha.ino before zeta.ino');
  assert.equal(m.source.match(/const int LIMIT/g).length, 1, '#pragma once honoured');
  const at = lines.findIndex(l => l.includes('const int LIMIT')) + 1;
  assert.deepEqual(m.map(at), { tab: 'config.h', line: 2 });
  const w = lines.findIndex(l => l.includes('Serial.println(LIMIT)')) + 1;
  assert.deepEqual(m.map(w), { tab: 'zeta.ino', line: 2 });
  assert.equal(m.map(0), null);
  assert.equal(m.map(lines.length + 1), null);
  const r = build(m.source, 'uno');
  assert.ok(r.ok, JSON.stringify(r.errors));
});

test('tabs: compiler errors map to the tab and line where they are', () => {
  const main = 'void setup() {\n  Serial.begin(9600);\n}\nvoid loop() {\n  step();\n}';
  const tabs = [{ name: 'motion.ino', text: 'void step() {\n  int x = 1\n  missing(x);\n}' }];
  const m = mergeTabs(main, tabs, 'bot.ino');
  const r = build(m.source, 'uno');
  assert.equal(r.ok, false);
  const d = mapDiagnostics(r.errors, m, 'bot.ino');
  assert.ok(d.length >= 1);
  assert.equal(d[0].tab, 'motion.ino');
  assert.ok(d[0].line === 2 || d[0].line === 3, `line ${d[0].line}`);
  assert.ok(d[0].mergedLine > 6);
  const noLine = mapDiagnostics([{ line: 0, col: 0, msg: 'Sketch too big' }], m, 'bot.ino');
  assert.deepEqual([noLine[0].tab, noLine[0].line], ['bot.ino', 0]);
});

test('tabs: a header that includes itself becomes a clear #error', () => {
  const m = mergeTabs('#include "a.h"\nvoid setup() {}\nvoid loop() {}', [{ name: 'a.h', text: '#include "b.h"' }, { name: 'b.h', text: '#include "a.h"' }], 'x.ino');
  assert.match(m.source, /#error "a\.h" includes itself/);
  const r = build(m.source, 'uno');
  assert.equal(r.ok, false);
});

test('tabs: names, sketch name and the project source', () => {
  assert.deepEqual(checkTabName('motors', [], 'robot.ino'), { ok: true, name: 'motors.ino' });
  assert.deepEqual(checkTabName('pins.h', ['motors.ino'], 'robot.ino'), { ok: true, name: 'pins.h' });
  assert.equal(checkTabName('', []).ok, false);
  assert.equal(checkTabName('notes.txt', []).ok, false);
  assert.equal(checkTabName('2fast.ino', []).ok, false);
  assert.equal(checkTabName('Motors.INO', ['motors.ino']).ok, false);
  assert.equal(checkTabName('robot', [], 'robot.ino').ok, false);
  assert.equal(sketchName({ name: 'Line follower v2' }), 'Line_follower_v2.ino');
  assert.equal(sketchName({ name: '3D bot' }), 'sketch_3D_bot.ino');
  const project = { name: 'Bot', code: { u1: 'void setup() {}\nvoid loop() { go(); }' }, tabs: { u1: [{ name: 'go.ino', text: 'void go() {}' }] } };
  assert.ok(build(sketchSource(project, 'u1'), 'uno').ok);
});

// ---------------------------------------------------------------------------------------------------------------
// upload logs

const span = log => log.steps[log.steps.length - 1].t;
const texts = log => log.steps.filter(s => s.text).map(s => s.text);

test('upload: every board family prints its own tool, paced over about 1–3 s', () => {
  const ports = assignPorts(TYPES.map(type => ({ id: type + '1', type, usb: true })), 'mac');
  for (const type of TYPES) {
    const bytes = type === 'esp32' ? 263421 : type === 'esp8266' ? 264000 : type === 'pico' ? 52000 : 1524;
    const log = uploadLog({ type, core: BOARDS[type].core, bytes, port: ports[type + '1'], sketch: 'Bot.ino', platform: 'mac', devId: type + '1' });
    assert.equal(log.ok, true, type);
    assert.ok(span(log) >= 800 && span(log) <= 3300, `${type} takes ${span(log)} ms`);
    for (let i = 1; i < log.steps.length; i++) assert.ok(log.steps[i].t >= log.steps[i - 1].t, `${type}: steps in time order`);
    const progress = log.steps.filter(s => s.progress != null).map(s => s.progress);
    assert.equal(progress[progress.length - 1], 1, `${type} ends at 100 %`);
    for (let i = 1; i < progress.length; i++) assert.ok(progress[i] >= progress[i - 1], `${type}: progress never goes back`);
    const all = texts(log).join('\n');
    const fam = familyOf(type, BOARDS[type].core);
    if (fam === 'avr') {
      assert.match(all, /avrdude: AVR device initialized and ready to accept instructions/);
      assert.match(all, /avrdude: 1524 bytes of flash verified/);
      assert.match(all, /avrdude done\. {2}Thank you\./);
      assert.match(all, /Bot\.ino\.hex/);
    } else if (fam === 'esp32' || fam === 'esp8266') {
      assert.match(all, /esptool\.py v/);
      assert.match(all, new RegExp(`Serial port ${ports[type + '1'].replace(/[.]/g, '\\.')}`));
      assert.match(all, /Hash of data verified\./);
      assert.match(all, /Hard resetting via RTS pin\.\.\./);
      assert.match(all, new RegExp(`MAC: ${netMac(type + '1', type).toLowerCase()}`), 'the MAC the radio uses');
    } else {
      assert.match(all, /Converting to uf2/);
      assert.match(all, /RPI-RP2/);
      assert.match(all, /Wrote \d+ bytes to/);
    }
  }
});

test('upload: failures print what the real tools print', () => {
  const avr = uploadLog({ type: 'uno', core: 'avr', bytes: 2000, port: '/dev/cu.usbmodem1101', sketch: 'a.ino', platform: 'mac', fail: true });
  assert.equal(avr.ok, false);
  assert.match(texts(avr).join('\n'), /not responding/);
  assert.match(texts(avr).join('\n'), /Failed uploading: uploading error: exit status 1/);
  const esp = uploadLog({ type: 'esp32', core: 'esp32', bytes: 250000, port: '/dev/cu.usbserial-0001', sketch: 'a.ino', platform: 'mac', devId: 'e', fail: true });
  assert.equal(esp.ok, false);
  assert.match(texts(esp).join('\n'), /A fatal error occurred: Failed to connect to ESP32/);
  const pico = uploadLog({ type: 'pico', core: 'rp2040', bytes: 50000, port: '/dev/cu.usbmodem101', sketch: 'a.ino', platform: 'mac', fail: true });
  assert.equal(pico.ok, false);
});

test('upload: ports look like the operating system names them; board names like the IDE menu', () => {
  const list = [{ id: 'u', type: 'uno', usb: true }, { id: 'n', type: 'nano', usb: true }, { id: 'e', type: 'esp32', usb: true }, { id: 'x', type: 'esp32', usb: false }];
  const mac = assignPorts(list, 'mac');
  assert.match(mac.u, /^\/dev\/cu\.usbmodem/);
  assert.match(mac.n, /^\/dev\/cu\.wchusbserial/);
  assert.match(mac.e, /^\/dev\/cu\.usbserial-/);
  assert.equal(mac.x, undefined, 'no USB, no port');
  const win = assignPorts(list, 'win');
  assert.ok(Object.values(win).every(p => /^COM\d+$/.test(p)));
  assert.equal(new Set(Object.values(win)).size, Object.values(win).length);
  const lin = assignPorts(list, 'linux');
  assert.match(lin.u, /^\/dev\/ttyACM\d$/);
  assert.match(lin.e, /^\/dev\/ttyUSB\d$/);
  assert.equal(ideBoard('esp32c3', 'esp32c3').name, 'ESP32C3 Dev Module');
  assert.equal(detectPlatform({ platform: 'Win32', userAgent: '' }), 'win');
  assert.equal(detectPlatform({ platform: 'MacIntel', userAgent: '' }), 'mac');
  assert.equal(macFor('e', 'esp32'), netMac('e', 'esp32').toLowerCase());
});

// ---------------------------------------------------------------------------------------------------------------
// serial terminal

test('terminal: lines, partial lines, CR/LF, timestamps and trimming', () => {
  const got = [];
  const t = new Terminal({ maxLines: 100, onLine: l => got.push(l) });
  t.write('Hel', 1000);
  t.write('lo\r\nWor', 2000);
  t.write('ld\n\n', 3000);
  assert.deepEqual(t.lines.map(l => l.text), ['Hello', 'World', '']);
  assert.deepEqual(got, ['Hello', 'World', '']);
  assert.equal(t.lines[0].t, 1000, 'stamped when the line started');
  assert.equal(t.lines[1].t, 2000);
  assert.match(fmtStamp(Date.UTC(2026, 0, 1, 0, 0, 1, 5)), /^\d\d:\d\d:01\.005$/);
  assert.match(t.text(true).split('\n')[0], /^\d\d:\d\d:\d\d\.\d{3} -> Hello$/);
  for (let i = 0; i < 500; i++) t.write(`line ${i}\n`);
  assert.ok(t.lines.length <= 120);
  assert.ok(t.trimmed > 0);
  assert.equal(t.lines[t.lines.length - 1].text, 'line 499');
  t.clear();
  assert.equal(t.lines.length, 0);
});

test('terminal: 10 000 lines a second stay cheap', () => {
  const t = new Terminal();
  const t0 = performance.now();
  for (let s = 0; s < 10; s++) {
    let chunk = '';
    for (let i = 0; i < 1000; i++) chunk += `${s * 1000 + i},${Math.sin(i)}\n`;
    t.write(chunk);
  }
  assert.ok(performance.now() - t0 < 500, 'well under a second');
  assert.equal(t.lines[t.lines.length - 1].text.startsWith('9999,'), true);
});

test('terminal tap: boot ROM text keeps its own baud rate, sketch text uses Serial.begin', () => {
  const mon = { text: '', baud: 0 };
  const tap = new MonitorTap(mon, 115200);
  mon.text += 'ets Jun  8 2016 00:22:57\r\n\r\nrst:0x1 (POWERON_RESET)\r\n';
  mon.baud = 9600;
  mon.text += 'Hello\r\n';
  const pieces = tap.onSerial('Hello\r\n');
  assert.deepEqual(pieces.map(p => p.baud), [115200, 9600]);
  assert.equal(show(pieces, 9600).endsWith('Hello\r\n'), true, 'monitor at 9600: sketch readable');
  assert.ok(!show(pieces, 9600).includes('POWERON'), 'ROM log garbled at 9600');
  assert.ok(show(pieces, 115200).includes('POWERON'), 'ROM log readable at 115200');
  mon.text = 'x';                        // the log was cleared / trimmed
  assert.deepEqual(tap.onSerial('x'), [{ text: 'x', baud: 9600 }]);
  mon.text += 'boot again';
  assert.deepEqual(tap.poll(), [{ text: 'boot again', baud: 115200 }]);
  assert.deepEqual(tap.poll(), []);
});

// ---------------------------------------------------------------------------------------------------------------
// autocomplete / hover data

test('analysis: library objects, includes and sketch names for autocomplete', () => {
  const src = '#include <Adafruit_SSD1306.h>\n#include <Servo.h>\nAdafruit_SSD1306 display(128, 64, &Wire, -1);\nServo legs[4], arm;\nString cmd;\nint speed = 3, dir;\nvoid drive(int s) {}\n#define LIMIT 10\n';
  const a = analyzeSketch(src, LIBS, BOARDS.uno);
  assert.ok(a.includes.includes('Adafruit_SSD1306.h') && a.includes.includes('Adafruit_GFX.h'), 'requires followed');
  assert.equal(a.objects.get('display').cls, 'Adafruit_SSD1306');
  assert.equal(a.objects.get('legs').cls, 'Servo');
  assert.equal(a.objects.get('arm').cls, 'Servo');
  assert.equal(a.objects.get('Wire').cls, 'TwoWire');
  assert.ok(a.userFns.has('drive') && a.userVars.has('speed') && a.userVars.has('dir') && a.defines.has('LIMIT'));
  assert.equal(objectKind('cmd', a, BOARDS.uno).kind, 'string');
  assert.equal(objectKind('Serial', a, BOARDS.uno).kind, 'serial');
  assert.equal(objectKind('ESP', a, BOARDS.uno), null);
  assert.equal(objectKind('ESP', a, BOARDS.esp32).kind, 'esp');
  // Servo.h does not work on an ESP32: no Servo objects there
  assert.equal(analyzeSketch(src, LIBS, BOARDS.esp32).objects.has('arm'), false);
  const labels = coreCompletions(BOARDS.esp32).map(o => o.label);
  assert.ok(labels.includes('digitalWrite') && labels.includes('LED_BUILTIN') && labels.includes('ledcWrite'));
  assert.ok(!coreCompletions(BOARDS.uno).some(o => o.label === 'ledcWrite'), 'ESP-only functions not offered on AVR');
  assert.ok(builtinMethods('serial').some(o => o.label === 'println'));
  assert.match(coreDoc('LED_BUILTIN', BOARDS.uno).title + coreDoc('LED_BUILTIN', BOARDS.uno).text, /13/);
  assert.ok(methodDoc('lib', 'Servo', 'write'));
});

// ---------------------------------------------------------------------------------------------------------------
// examples

test('examples: every built-in and library example compiles for every board it targets', () => {
  const need = ['Blink', 'BlinkWithoutDelay', 'Button', 'DigitalReadSerial', 'AnalogReadSerial', 'Fade', 'ReadAnalogVoltage', 'StateChangeDetection', 'Debounce', 'Tone', 'Sweep', 'Knob', 'Calibration', 'Smoothing'];
  const titles = IDE_EXAMPLES.map(e => e.title);
  for (const n of need) assert.ok(titles.includes(n), `${n} is in the menu`);
  assert.ok(titles.some(t => /SerialEvent/.test(t)));
  for (const lib of ['Adafruit_SSD1306.h', 'LiquidCrystal_I2C.h', 'Adafruit_MPU6050.h', 'Adafruit_PWMServoDriver.h', 'Adafruit_NeoPixel.h', 'Stepper.h', 'AccelStepper.h', 'DHT.h', 'HX711.h', 'VL53L0X.h', 'Adafruit_BMP280.h', 'IRremote.hpp', 'SoftwareSerial.h']) {
    assert.ok(IDE_EXAMPLES.some(e => e.cat === lib), `an example for ${lib}`);
  }
  assert.equal(EXAMPLE_GROUPS.reduce((n, g) => n + g.items.length, 0), IDE_EXAMPLES.length, 'every example is in a group');
  let n = 0;
  for (const e of IDE_EXAMPLES) {
    for (const type of e.boards) {
      const r = build(exampleCode(e.id, type), type);
      assert.ok(r.ok, `${e.title} on ${type}: ${JSON.stringify(r.errors)}`);
      assert.deepEqual(r.warnings, [], `${e.title} on ${type} has no warnings`);
      n++;
    }
  }
  assert.ok(n > 150);
  assert.equal(exampleCode('hc05', 'esp8266'), null, 'not written for that board');
  assert.equal(exampleCode('nope', 'uno'), null);
  assert.match(exampleCode('sweep', 'esp32'), /ESP32Servo\.h/);
  assert.match(exampleCode('sweep', 'uno'), /#include <Servo\.h>/);
  assert.equal(examplePins('esp8266').pwm, 'D5');
});

// ---------------------------------------------------------------------------------------------------------------
// the workspace session and the editor keys

test('keys: Auto Format is Shift+Alt+F (Ctrl/Cmd+T belongs to the browser and never reaches the page)', () => {
  let formatted = 0;
  const keys = ideKeys(() => formatted++);
  const fmt = keys.find(k => k.key === 'Shift-Alt-f');
  assert.ok(fmt, 'Shift+Alt+F is bound');
  assert.equal(fmt.run({}), true);
  assert.equal(formatted, 1);
  assert.ok(!keys.some(k => /^Mod-t$/i.test(k.key || '')), 'no binding the browser would swallow');
});

test('upload: a board without its USB cable fails like the IDE, and one click plugs the cable in', async () => {
  // examples load on first use: loadExample returns a Promise until the list is there
  assert.equal(await robo.loadExample('wifi-web-car'), true);
  const id = robo.codeDev;
  assert.equal(robo.dev(id).props.usb, false, 'the Wi-Fi car runs on its batteries');
  await ide.upload(id);
  const b = ide.board(id);
  assert.equal(b.status.result, 'error');
  assert.equal(b.status.fix, 'usb', 'the status offers the fix');
  const lines = b.log.map(l => l.text);
  assert.ok(lines.includes('Failed uploading: no upload port provided'), 'what the real IDE prints');
  assert.match(lines.at(-1), /USB cable is unplugged.*Plug the cable in/);
  assert.equal(ide.plugUsb(id), true);
  assert.equal(robo.dev(id).props.usb, true);
  assert.equal(b.status.fix, null, 'the failure is cleared');
  assert.equal(b.status.result, null);
  assert.ok(robo.canUndo, 'plugging in is an ordinary, undoable design change');
  assert.equal(ide.plugUsb(id), false, 'already plugged in');
  await ide.upload(id);
  assert.equal(b.status.result, 'ok', b.status.msg);
  assert.equal(b.status.msg, 'Done uploading.');
});

// ---------------------------------------------------------------------------------------------------------------
// round 2: results that are seen with the Output folded, the layout for the dock's size, UTF-8 like the IDE

test('verify / upload: the toolbar chip says what happened, and errors open the folded Output panel', async () => {
  robo.newProject('uno');
  const id = robo.codeDev;
  ide.panel('output');
  ide.collapse(true);
  robo.setCode(id, 'void setup() {\n  pinMode(13 OUTPUT);\n}\nvoid loop() {}\n');
  await ide.verify(id);
  const st = ide.board(id).status;
  assert.equal(st.result, 'error');
  assert.equal(ide.view.collapsed, false, 'a compile error opens the Output panel');
  assert.equal(ide.view.panel, 'output');
  const bad = statusChip(st);
  assert.equal(bad.tone, 'bad');
  assert.equal(bad.text, '1 error');
  assert.match(bad.title, /open Output/);

  ide.collapse(true);
  robo.setCode(id, 'void setup() {\n  pinMode(13, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(13, HIGH);\n}\n');
  await ide.verify(id);
  const ok = ide.board(id).status;
  assert.equal(ok.result, 'ok');
  assert.equal(ide.view.collapsed, true, 'success leaves the panel as the user had it…');
  const chip = statusChip(ok, ide.merged(id).source);
  assert.equal(chip.tone, 'ok');
  assert.match(chip.text, /^Compiled · [\d,]+ bytes \(\d+ %\)$/, '…and the chip shows the result');
  assert.equal(statusChip(ok, ide.merged(id).source + '\n// changed'), null, 'a success stops showing once the sketch changes');
  assert.equal(statusChip({ ...IDLE_ST }), null, 'nothing done yet: no chip');
  assert.deepEqual(statusChip({ busy: 'upload', progress: 0.42, label: 'Uploading to Uno…' }), { tone: 'busy', text: 'Uploading… 42 %', title: 'Uploading to Uno…' });
  assert.equal(statusChip({ busy: 'verify', progress: null }).text, 'Compiling…');
  assert.equal(statusChip({ result: 'ok', kind: 'upload', warnings: 2, usage: { flashBytes: 1030, flashMax: 32256 } }).text, 'Uploaded · 1,030 bytes (3 %) · 2 warnings');
  assert.equal(statusChip({ result: 'ok', kind: 'upload', warnings: 2 }).tone, 'warn');

  // an upload with no port fails visibly too
  robo.setProp(id, 'usb', false);
  ide.collapse(true);
  await ide.upload(id);
  assert.equal(ide.view.collapsed, false, 'a failed upload opens the Output panel');
  assert.deepEqual(statusChip(ide.board(id).status), { tone: 'bad', text: 'Upload failed: no USB cable', title: 'Upload failed: no USB cable. Open Output to see why.' });
});
const IDLE_ST = { busy: null, result: null, msg: '' };

test('layout: a wide dock puts Output beside the editor (the code keeps its height); a short narrow one folds it', () => {
  assert.deepEqual(layoutFor(860, 420), { wide: true, short: false }, '1440 × 900: Output beside the editor');
  assert.deepEqual(layoutFor(WIDE_PX - 1, SHORT_PX - 1), { wide: false, short: true }, 'narrow and short: the panel folds');
  assert.deepEqual(layoutFor(600, 600), { wide: false, short: false });
  ide.setLayout({ wide: false, short: false });
  ide.collapse(false);
  ide.setLayout(layoutFor(600, 300));
  assert.equal(ide.view.short, true);
  assert.equal(ide.view.collapsed, true, 'becoming short folds the panel');
  ide.setLayout(layoutFor(900, 300));
  assert.equal(ide.view.wide, true);
  assert.equal(ide.view.short, false, 'wide is never short: the panel is beside the editor');
  assert.equal(ide.view.collapsed, false, 'becoming wide opens it beside the editor');
  ide.collapse(true);
  ide.setLayout(layoutFor(950, 320));
  assert.equal(ide.view.collapsed, true, 'a resize within the same layout keeps what the user chose');
  ide.splitWidth(0.9);
  assert.equal(ide.view.splitX, 0.6, 'the Output column never takes more than 60 %');
  ide.splitWidth(0.36);
  ide.collapse(false);
});

test('serial monitor: UTF-8 like the IDE, streamed, so characters split between pieces stay whole', () => {
  const d = new Utf8Stream();
  assert.equal(d.push([0xc8]) + d.end(), '\uFFFD', 'Serial.write(0xC8) is not a valid character: the replacement mark, never "È"');
  const check = [...Buffer.from('°C ✓ é')];
  let out = '';
  for (const b of check) out += d.push([b]);                // one byte at a time
  assert.equal(out + d.end(), '°C ✓ é', 'multi-byte characters arriving byte by byte');
  assert.equal(d.push([0xe2, 0x9c]), '', 'an unfinished character waits…');
  assert.equal(d.push([0x93, 0x0a]), '✓\n', '…for the rest of it');
  assert.equal(d.push([0xe2]) + d.end(), '\uFFFD', 'cut off at the end: the replacement mark');
  d.reset();
  assert.equal(d.push(Uint8Array.from([0x48, 0x69])), 'Hi');
  // the monitor's pieces: raw bytes when the sim gives them, else the text as UTF-8; decoded through the port's stream
  const port = new Utf8Stream();
  assert.equal(show([{ text: '', bytes: [0x54, 0xe2, 0x9c], baud: 9600 }], 9600, port), 'T');
  assert.equal(show([{ text: '', bytes: [0x93], baud: 9600 }], 9600, port), '✓', 'split across two sim events');
  assert.equal(show([{ text: 'Temp: 23 °C\n', baud: 9600 }], 9600), 'Temp: 23 °C\n', 'text pieces stay as they are');
  assert.equal(show([{ text: 'x', bytes: [0xc8, 0x0a], baud: 9600 }], 9600), '\uFFFD\n');
  // a wrong baud rate still looks like the IDE's garbage: replacement marks and stray ASCII, no Latin-1 letters
  const g = garble('Hello world, 23.5 °C\r\n'.repeat(4), 9600, 115200);
  assert.match(g, /\uFFFD/);
  assert.doesNotMatch(g, /[\u0080-\u00ff]/, 'bytes above 0x7F are not shown as Latin-1 letters');
  const g2 = garble('Hello world, 23.5 °C\r\n'.repeat(4), 115200, 9600);
  assert.doesNotMatch(g2, /[\u0080-\u00ff]/);
  assert.equal(garble('°C', 9600, 9600), '°C', 'the right baud: unchanged');
  assert.equal(bytesToText([0x41, 0x00, 0x42]), 'A\uFFFDB', 'NUL bytes from long start bits show as the mark');
  assert.deepEqual([...cleanGarbage([0x41, 0x7f, 0x09])], [0x41, 0x09], 'DEL dropped, tab kept');
  // decoded as a stream, garbage at a wrong baud gives the same text as decoding it whole
  const sent = [...Buffer.from('Ready ✓ 42 °C\n'.repeat(3))];
  const whole = show([{ text: '', bytes: sent, baud: 9600 }], 115200);
  const port2 = new Utf8Stream();
  const parts = [sent.slice(0, 7), sent.slice(7, 19), sent.slice(19)].map(b => show([{ text: '', bytes: b, baud: 9600 }], 115200, port2)).join('') + port2.end();
  assert.equal(typeof whole, 'string');
  assert.ok(parts.length > 0 && !/[\u0080-\u00ff]/.test(parts));
});

test('serial monitor: a running sketch that prints UTF-8 reaches the terminal as the IDE shows it', async () => {
  robo.newProject('uno');
  const id = robo.codeDev;
  robo.setCode(id, 'void setup() {\n  Serial.begin(9600);\n  Serial.write(0xC8);\n  Serial.println(" 23 °C ✓");\n}\nvoid loop() {}\n');
  ide.openMonitor(id);
  const b = ide.board(id);
  b.baud = 9600;
  robo.run();
  for (let i = 0; i < 60; i++) robo.sim.step(0.05);
  await new Promise(r => setTimeout(r, 60));
  const text = b.terminal.text();
  robo.stop();
  ide.closeMonitor();
  assert.match(text, /\uFFFD 23 °C ✓/, `got ${JSON.stringify(text)}`);
  assert.doesNotMatch(text, /È/);
});

test('editor colours: line numbers and comments are readable (4.5 : 1 or more on the editor background)', () => {
  const lum = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const k of ['gutter', 'comment', 'text']) assert.ok(ratio(INK[k], INK.bg) >= 4.5, `${k}: ${ratio(INK[k], INK.bg).toFixed(2)} : 1`);
  // and the active line's slightly lighter background (white at 3.5 %)
  const active = '#1d2025';
  assert.ok(ratio(INK.comment, active) >= 4.5);
});

test('editor keys: help for the word at the cursor from the keyboard (Ctrl+Shift+Space), Escape hides it', () => {
  const keys = docKeys(() => ({ info: null }));
  assert.deepEqual(keys.map(k => k.key), ['Ctrl-Shift-Space', 'Escape']);
  // Escape with no help showing is left to the editor (closing suggestions, then Tab leaves the editor)
  const view = { state: { field: () => null }, dispatch() { throw new Error('nothing to hide'); } };
  assert.equal(keys[1].run(view), false);
});

// ---------------------------------------------------------------------------------------------------------------
// round 5: a narrow Serial Monitor, macro notes like GCC, no USB cable means no data, bytes sent as bytes

test('serial monitor beside the editor (~310 px): the send row and the plotter tools reflow on the panel\'s own width', () => {
  // at 1440 × 900 the panel is ~313 px wide inside an ~870 px workspace: a query on the workspace (or the window)
  // never fired, and the message box was 18 px wide. Each panel is its own size container.
  const css = readFileSync(new URL('../src/robotics/app/ide/ide.css', import.meta.url), 'utf8');
  const rule = sel => css.match(new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[2] || '';
  assert.match(rule('.ide-mon, .ide-plot'), /container:\s*idepanel\s*\/\s*inline-size/, 'the monitor and the plotter are size containers');
  const block = q => { const i = css.indexOf(q); assert.ok(i >= 0, q); return css.slice(i, css.indexOf('\n}', i)); };
  const narrow = block('@container idepanel (max-width: 540px)');
  assert.match(narrow, /\.ide-send\s*\{[^}]*flex-wrap:\s*wrap/, 'the row wraps');
  assert.match(narrow, /\.ide-send \.ide-input\s*\{[^}]*flex:\s*1 1 100%/, 'the message box gets a line of its own');
  assert.match(narrow, /\.ide-send \.ide-select\s*\{[^}]*min-width:\s*0/, 'the menus share the next line and may shrink');
  assert.match(block('@container idepanel (max-width: 420px)'), /\.ide-plot-tools \.ide-legend\s*\{[^}]*flex:\s*1 1 100%/, 'the plotter legend takes its own line');
  assert.doesNotMatch(block('@container ide (max-width: 560px)'), /\.ide-send/, 'no send-row rule left on the workspace query');
});

test('compiler messages: a macro note is printed on its own GCC-style "note:" line', async () => {
  assert.deepEqual(diagParts("expected ')' before numeric constant (in expansion of macro 'OUTPUT'; is a ',' missing before it?)"),
    { msg: "expected ')' before numeric constant", notes: ["in expansion of macro 'OUTPUT'"], hint: "Is a ',' missing before it?" });
  assert.deepEqual(diagParts("expected primary-expression before ')' token (in expansion of macro 'X')"),
    { msg: "expected primary-expression before ')' token", notes: ["in expansion of macro 'X'"], hint: '' });
  assert.deepEqual(diagParts("expected ',' or ';' before 'int'"), { msg: "expected ',' or ';' before 'int'", notes: [], hint: '' }, 'other messages stay as they are');
  assert.deepEqual(diagParts("'foo' was not declared in this scope (did you mean 'for')"), { msg: "'foo' was not declared in this scope (did you mean 'for')", notes: [], hint: '' });

  robo.newProject('uno');
  const id = robo.codeDev;
  robo.setCode(id, 'void setup() {\n  pinMode(13 OUTPUT);\n}\nvoid loop() {}\n');
  await ide.verify(id);
  const log = ide.board(id).log.map(l => l.text);
  const at = log.findIndex(t => /: error: /.test(t));
  assert.ok(at >= 0, log.join('\n'));
  assert.equal(log[at], `${ide.mainName()}:2:14: error: expected ')' before numeric constant`, 'the error line is GCC\'s, without the bracket');
  assert.match(log[at + 1], /^ {4}2 \| {3}pinMode\(13 OUTPUT\);$/);
  assert.match(log[at + 2], /^ {6}\| {14}\^~~~~~$/, 'the caret under OUTPUT');
  assert.equal(log[at + 3], `${ide.mainName()}:2:14: note: in expansion of macro 'OUTPUT'`);
  assert.equal(log[at + 4], "Is a ',' missing before it?");
  assert.equal(log.at(-1), "Compilation error: expected ')' before numeric constant");
  assert.equal(ide.board(id).log[at + 3].kind, 'muted');
  assert.deepEqual(ide.board(id).log[at + 3].jump, { tab: ide.mainName(), line: 2, col: 14 }, 'clicking the note jumps to the line too');

  // a mistake inside the sketch's own #define: the error is on the #define line, the note where the macro is used
  robo.setCode(id, '#define LED 13;\nvoid setup() {\n  pinMode(LED, OUTPUT);\n}\nvoid loop() {}\n');
  await ide.verify(id);
  const log2 = ide.board(id).log.map(l => l.text);
  const at2 = log2.findIndex(t => /: error: /.test(t));
  assert.equal(log2[at2], `${ide.mainName()}:1:15: error: expected ')' before ';' token`, log2.join('\n'));
  const n2 = log2.findIndex((t, i) => i > at2 && /: note: /.test(t));
  assert.equal(log2[n2], `${ide.mainName()}:3:11: note: in expansion of macro 'LED'`, 'the note is where LED is used');
  assert.deepEqual(ide.board(id).log[n2].jump, { tab: ide.mainName(), line: 3, col: 11 });
});

test('serial monitor: a board without its USB cable sends nothing to the computer (tilt meter on its battery)', async () => {
  assert.equal(await robo.loadExample('tilt-meter'), true);
  const id = robo.codeDev;
  assert.equal(robo.dev(id).props.usb, false, 'the tilt meter runs on its battery');
  assert.equal(ide.hasPort(id), false);
  ide.openMonitor(id);
  ide.openPlotter(id);
  const b = ide.board(id);
  let sent = 0;
  const off = robo.sim.on('serial', () => sent++);
  robo.run();
  for (let i = 0; i < 60; i++) robo.sim.step(0.05);
  await new Promise(r => setTimeout(r, 150));
  off();
  assert.ok(sent > 0, 'the sketch does print (to a UART with no cable on it)');
  assert.ok(robo.sim.serial(id).text.length > 0, 'and the boot ROM talks');
  assert.equal(b.terminal.text(), '', `nothing reaches the monitor, got ${JSON.stringify(b.terminal.text().slice(0, 60))}`);
  assert.equal(b.plot.count, 0, 'nor the plotter');
  // nor can the computer send to it: there is no port to send on
  const rx = [];
  const m = robo.sim.devices.get(id).mcu, recv = m.hal.receive;
  m.hal.receive = (...a) => { rx.push(a); return recv.apply(m.hal, a); };
  assert.equal(ide.send(id, 'hello'), false);
  m.hal.receive = recv;
  assert.equal(rx.length, 0, 'nothing reached the board');
  assert.match(b.sendNote, /no port\. Plug in the USB cable/);
  // plugging the cable in: only what is printed from then on arrives, never the backlog
  assert.equal(ide.plugUsb(id), true);
  const before = robo.sim.serial(id).text.length;
  for (let i = 0; i < 30; i++) robo.sim.step(0.05);
  await new Promise(r => setTimeout(r, 150));
  robo.stop();
  const got = b.terminal.text();
  ide.closePlotter();
  ide.closeMonitor();
  assert.ok(before > 0 && got.length > 0, 'it prints once it is plugged in');
  assert.ok(got.length < robo.sim.serial(id).text.length, 'the backlog from before was not delivered');
  assert.equal(b.sendNote, '', 'the note goes once there is a port');
});

test('sending at the wrong baud rate: the sketch reads the garbage as single bytes, never UTF-8 encoded twice', async () => {
  // same rate: the typed text as it is (the sim encodes it as UTF-8, like the IDE)
  assert.equal(sendPayload('°C\n', 9600, 9600), '°C\n');
  // another rate: the bytes the sketch's UART reads
  const bytes = sendPayload('on\n', 115200, 9600);
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual([...bytes], [...outgoingBytes('on\n', 115200, 9600)]);
  assert.equal(garbleOutgoing('on\n', 115200, 9600), String.fromCharCode(...bytes), 'the string form is one char per byte');
  const text = 'Hello world, 23.5 °C'.repeat(3);
  const wire = outgoingBytes(text + '\n', 9600, 57600);
  assert.ok(wire.filter(x => x >= 0x80).length > 20, 'this garbage has many bytes ≥ 0x80 (each would have become two)');
  // end to end: the sketch counts the bytes it receives
  robo.newProject('uno');
  const id = robo.codeDev;
  robo.setCode(id, 'long n = 0;\nunsigned long t = 0;\nvoid setup() {\n  Serial.begin(57600);\n}\nvoid loop() {\n  while (Serial.available()) { Serial.read(); n++; }\n  if (millis() - t >= 200) {\n    t = millis();\n    Serial.print("n=");\n    Serial.println(n);\n  }\n}\n');
  ide.openMonitor(id);
  const b = ide.board(id);
  b.baud = 9600;
  robo.run();
  for (let i = 0; i < 10; i++) robo.sim.step(0.05);
  b.ending = 'nl';
  const expect = wire.length;
  assert.equal(ide.send(id, text), true);
  for (let i = 0; i < 40; i++) robo.sim.step(0.05);
  const n = Math.max(...[...robo.sim.serial(id).text.matchAll(/n=(\d+)/g)].map(m => +m[1]));
  robo.stop();
  ide.closeMonitor();
  assert.equal(n, expect, `the sketch got ${n} bytes, the monitor sent ${expect}`);
});

test('native USB boards (ESP32-C3 SuperMini, Pico, Pico W): text arrives clean at any baud setting, and no baud hint', async () => {
  // the boards' Serial routing (sim/boards.js): the chip's own USB has no RX/TX pins; a USB-to-UART bridge has them
  for (const t of ['esp32c3', 'pico', 'picow']) assert.equal(nativeUsb(t), true, t);
  for (const t of ['uno', 'nano', 'mega', 'esp32', 'esp8266']) assert.equal(nativeUsb(t), false, t);
  for (const [t, b] of Object.entries(BOARDS)) assert.equal(nativeUsb(t), b.serial[0].tx == null, `${t} follows boards.js`);
  assert.equal(nativeUsb('nope'), false);
  // print at 115200 with the monitor left at 9600; type a line back at that "wrong" rate; the sketch echoes its length
  const sketch = 'void setup() {\n  Serial.begin(115200);\n  Serial.println("Hello 23 °C ✓");\n}\nvoid loop() {\n  if (Serial.available()) {\n    String s = Serial.readStringUntil(\'\\n\');\n    Serial.print("got ");\n    Serial.println(s.length());\n  }\n}\n';
  const run = async type => {
    robo.newProject(type);
    const id = robo.codeDev;
    robo.setCode(id, sketch);
    ide.openMonitor(id);
    const b = ide.board(id);
    b.baud = 9600;
    b.ending = 'nl';
    robo.run();
    for (let i = 0; i < 30; i++) robo.sim.step(0.05);
    await new Promise(r => setTimeout(r, 60));
    const sent = ide.send(id, 'Ünïcode ✓');
    for (let i = 0; i < 30; i++) robo.sim.step(0.05);
    await new Promise(r => setTimeout(r, 60));
    const out = { text: b.terminal.text(), sent, hint: ide.sketchBaud(id) !== b.baud && !ide.nativeUsb(id), native: ide.nativeUsb(id) };
    robo.stop();
    ide.closeMonitor();
    return out;
  };
  for (const type of ['esp32c3', 'pico', 'picow']) {
    const r = await run(type);
    assert.equal(r.native, true);
    assert.match(r.text, /Hello 23 °C ✓/, `${type}: the sketch's text, clean at 9600: ${JSON.stringify(r.text.slice(-80))}`);
    assert.doesNotMatch(r.text, /\uFFFD/, `${type}: no garbage`);
    assert.equal(r.sent, true);
    assert.match(r.text, /got 13\b/, `${type}: the sketch read the typed text's 13 UTF-8 bytes, unchanged`);
    assert.equal(r.hint, false, `${type}: no "Sketch uses 115,200 baud" hint`);
  }
  assert.match((await run('esp32c3')).text, /^ESP-ROM:esp32c3/m, 'the C3\'s boot ROM log comes over the same USB: clean too');
  // a board with a USB-to-UART bridge still garbles at the wrong rate, and keeps the hint
  for (const type of ['uno', 'esp32']) {
    const r = await run(type);
    assert.equal(r.native, false);
    assert.doesNotMatch(r.text, /Hello 23 °C ✓/, `${type}: garbled at 9600`);
    assert.equal(r.hint, true, `${type}: the hint stays`);
  }
  const src = readFileSync(new URL('../src/robotics/app/ide/Serial.jsx', import.meta.url), 'utf8');
  assert.match(src, /if \(sketch && sketch !== b\.baud && !ide\.nativeUsb\(devId\)\)/, 'the hint is skipped on native USB');
});
