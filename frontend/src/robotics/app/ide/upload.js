// Code workspace — boards as the IDE's board menu names them, the serial ports they appear on, and the upload logs
// each board family prints: avrdude for AVR boards, esptool for ESP32 / ESP32-C3 / ESP8266, a UF2 copy for the
// RP2040. Pure functions: a log is a list of timed steps the workspace plays back over ~1–3 s of real time.
// The numbers in the logs follow the real tools (avrdude page writes at the bootloader's baud rate, esptool's
// compressed 16 KB blocks at 921 600 / 460 800 baud, UF2 blocks of 256 payload bytes in 512-byte sectors).
import { macFor as netMac } from '../../sim/net/util.js';

export const IDE_BOARDS = {
  uno: { name: 'Arduino Uno', family: 'avr', usb: 'acm', sig: '0x1e950f', part: 'm328p', wps: 7400, rps: 10200 },
  nano: { name: 'Arduino Nano', family: 'avr', usb: 'ch340', sig: '0x1e950f', part: 'm328p', wps: 3700, rps: 5100 },
  mega: { name: 'Arduino Mega or Mega 2560', family: 'avr', usb: 'acm', sig: '0x1e9801', part: 'm2560', wps: 6100, rps: 9800, v2: true },
  esp32: {
    name: 'ESP32 Dev Module', family: 'esp32', usb: 'cp210x', chip: 'ESP32-D0WD-V3 (revision v3.0)', label: 'ESP32',
    features: 'WiFi, BT, Dual Core, 240MHz, VRef calibration in efuse, Coding Scheme None', crystal: '40MHz',
    boot: [0x1000, 17440, 12090], baud: 921600,
  },
  esp32c3: {
    name: 'ESP32C3 Dev Module', family: 'esp32', usb: 'native', chip: 'ESP32-C3 (QFN32) (revision v0.4)', label: 'ESP32-C3',
    features: 'WiFi, BLE, Embedded Flash 4MB (XMC)', crystal: '40MHz', boot: [0x0, 13216, 9528], baud: 921600,
  },
  esp8266: {
    name: 'NodeMCU 1.0 (ESP-12E Module)', family: 'esp8266', usb: 'ch340', chip: 'ESP8266EX', label: 'ESP8266',
    features: 'WiFi', crystal: '26MHz', baud: 460800,
  },
  pico: { name: 'Raspberry Pi Pico', family: 'rp2040', usb: 'native' },
  picow: { name: 'Raspberry Pi Pico W', family: 'rp2040', usb: 'native' },
};

const CORE_FAMILY = { avr: 'avr', esp32: 'esp32', esp32c3: 'esp32', esp8266: 'esp8266', rp2040: 'rp2040' };
export const ideBoard = (type, core) => IDE_BOARDS[type] || { name: type, family: CORE_FAMILY[core] || 'avr', usb: 'acm', sig: '0x1e950f', part: 'm328p', wps: 7400, rps: 10200 };
export const familyOf = (type, core) => ideBoard(type, core).family;

export function detectPlatform(nav = globalThis.navigator) {
  const p = String(nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '').toLowerCase();
  if (p.includes('win')) return 'win';
  if (p.includes('mac') || p.includes('iphone') || p.includes('ipad')) return 'mac';
  return 'linux';
}

// Serial port names for the boards whose USB cable is plugged in, in project order: { [devId]: port }.
// boards: [{ id, type, usb: bool }]
export function assignPorts(boards, platform = 'mac') {
  const out = {};
  const n = { acm: 0, usb: 0, modem: 0, wch: 0, cp: 0, com: 3 };
  for (const b of boards) {
    if (!b.usb) continue;
    const kind = ideBoard(b.type).usb;
    if (platform === 'win') out[b.id] = `COM${n.com++}`;
    else if (platform === 'linux') out[b.id] = kind === 'acm' || kind === 'native' ? `/dev/ttyACM${n.acm++}` : `/dev/ttyUSB${n.usb++}`;
    else if (kind === 'cp210x') out[b.id] = `/dev/cu.usbserial-${String(++n.cp).padStart(4, '0')}`;
    else if (kind === 'ch340') out[b.id] = `/dev/cu.wchusbserial14${++n.wch}0`;
    else out[b.id] = kind === 'acm' ? `/dev/cu.usbmodem1${++n.modem}01` : `/dev/cu.usbmodem${++n.modem}01`;
  }
  return out;
}

const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const hex = (v, w = 8) => `0x${v.toString(16).padStart(w, '0')}`;
const sec = s => s.toFixed(s < 10 ? 2 : 1);

// the chip's base MAC, as esptool prints it: the same address the simulated radio uses (sim/net/util.js)
export const macFor = (devId, type) => netMac(devId, type).toLowerCase();

// where the IDE puts the compiled sketch (shown by avrdude)
function buildFile(sketch, platform) {
  const dir = [0, 1, 2, 3].map(i => hash(`${sketch}#${i}`).toString(16).toUpperCase().padStart(8, '0')).join('');
  return platform === 'win' ? `C:\\Temp\\arduino\\sketches\\${dir}\\${sketch}.hex` : `/tmp/arduino/sketches/${dir}/${sketch}.hex`;
}

const bar = (frac, secs) => `${'#'.repeat(Math.round(frac * 50)).padEnd(50, ' ')} | ${String(Math.round(frac * 100)).padStart(3, ' ')}% ${sec(secs)}s`;

// Upload log for one board.
//   opts = { type, core?, bytes (program storage), port, sketch (file name), platform, mac?, fail?: 'noresponse' }
// → { ok, ms (total real time), steps: [{ t (ms from start), text, kind?: 'muted' | 'error' | 'ok', replace?, progress? (0–1) }] }
export function uploadLog(opts) {
  const b = ideBoard(opts.type, opts.core);
  if (b.family === 'avr') return avrLog(b, opts);
  if (b.family === 'rp2040') return uf2Log(b, opts);
  return espLog(b, opts);
}

function player() {
  const steps = [];
  let t = 0;
  const at = (dt, text, extra = {}) => { t += dt; steps.push({ t: Math.round(t), text, ...extra }); };
  return { steps, at, now: () => t };
}

function avrLog(b, { bytes, sketch = 'sketch.ino', platform = 'mac', fail }) {
  const { steps, at, now } = player();
  const hexFile = buildFile(sketch, platform);
  if (fail) {
    for (let i = 1; i <= 10; i++) {
      at(i === 1 ? 260 : 140, b.v2 ? 'avrdude: stk500v2_ReceiveMessage(): timeout' : 'avrdude: stk500_recv(): programmer is not responding', { kind: 'error', progress: i / 12 });
      at(0, b.v2 ? `avrdude: stk500v2_getsync(): timeout communicating with programmer` : `avrdude: stk500_getsync() attempt ${i} of 10: not in sync: resp=0x00`, { kind: 'error' });
      if (b.v2) break;
    }
    at(120, '');
    at(0, 'avrdude done.  Thank you.');
    at(40, '');
    at(0, 'Failed uploading: uploading error: exit status 1', { kind: 'error', progress: 1 });
    return { ok: false, ms: now(), steps };
  }
  const wS = bytes / b.wps, rS = bytes / b.rps;
  // real time: a quick sync, then the write and verify bars paced to the real speed, kept within ~1–3 s
  const pace = Math.min(1, 2.1 / (wS + rS + 0.01));
  at(260, '');
  at(0, 'avrdude: AVR device initialized and ready to accept instructions', { progress: 0.06 });
  at(60, '');
  at(0, `Reading | ${bar(1, 0)}`, { progress: 0.08 });
  at(40, '');
  at(0, `avrdude: Device signature = ${b.sig} (probably ${b.part})`);
  at(40, `avrdude: reading input file "${hexFile}"`);
  at(30, `avrdude: writing flash (${bytes} bytes):`);
  at(20, '');
  const frames = 12;
  at(0, `Writing | ${bar(0, 0)}`, { progress: 0.1 });
  for (let i = 1; i <= frames; i++) at((wS * 1000 * pace) / frames, `Writing | ${bar(i / frames, (wS * i) / frames)}`, { replace: true, progress: 0.1 + 0.5 * (i / frames) });
  at(30, '');
  at(0, `avrdude: ${bytes} bytes of flash written`);
  at(40, `avrdude: verifying flash memory against ${hexFile}:`);
  at(20, '');
  at(0, `Reading | ${bar(0, 0)}`);
  for (let i = 1; i <= frames; i++) at((rS * 1000 * pace) / frames, `Reading | ${bar(i / frames, (rS * i) / frames)}`, { replace: true, progress: 0.6 + 0.35 * (i / frames) });
  at(30, '');
  at(0, `avrdude: ${bytes} bytes of flash verified`);
  at(40, '');
  at(0, 'avrdude done.  Thank you.', { progress: 1 });
  return { ok: true, ms: now(), steps };
}

function espLog(b, { bytes, port, mac, devId = 'board', type, fail }) {
  const { steps, at, now } = player();
  const esp8266 = b.family === 'esp8266';
  at(120, esp8266 ? 'esptool.py v3.0' : 'esptool.py v4.6', { progress: 0.02 });
  at(40, `Serial port ${port}`);
  if (fail) {
    at(200, 'Connecting', { progress: 0.1 });
    // esptool alternates five dots and five underscores while it toggles the boot pins
    for (let i = 1; i <= 20; i++) at(70, `Connecting${Array.from({ length: i }, (_, k) => (Math.floor(k / 5) % 2 ? '_' : '.')).join('')}`, { replace: true, progress: 0.1 + 0.8 * (i / 20) });
    at(80, '');
    at(0, `A fatal error occurred: Failed to connect to ${b.label}: No serial data received.`, { kind: 'error' });
    at(40, 'Failed uploading: uploading error: exit status 2', { kind: 'error', progress: 1 });
    return { ok: false, ms: now(), steps };
  }
  at(150, 'Connecting....', { progress: 0.06 });
  at(90, `Chip is ${b.chip}`);
  at(20, `Features: ${b.features}`);
  at(20, `Crystal is ${b.crystal}`);
  at(20, `MAC: ${mac || macFor(devId, type)}`);
  at(40, 'Uploading stub...');
  at(80, 'Running stub...');
  at(40, 'Stub running...', { progress: 0.12 });
  if (b.usb !== 'native') {
    at(40, `Changing baud rate to ${b.baud}`);
    at(60, 'Changed.');
  }
  at(30, 'Configuring flash size...');
  const kbps = (b.baud * (esp8266 ? 0.75 : 0.6)) / 8;  // compressed bytes per second over the link (SLIP framing, acks)
  const images = esp8266
    ? [[0x0, bytes, Math.round(bytes * 0.737)]]
    : [b.boot, [0x8000, 3072, 146], [0xe000, 8192, 47], [0x10000, bytes, Math.round(bytes * 0.557)]];
  if (esp8266) at(30, 'Auto-detected Flash size: 4MB');
  else for (const [addr, n] of images) at(10, `Flash will be erased from ${hex(addr)} to ${hex(addr + Math.ceil(n / 4096) * 4096 - 1)}...`);
  // real time: the big image dominates; keep the whole log within ~3 s
  const app = images[images.length - 1];
  const appS = app[2] / kbps + 0.25;
  const pace = Math.min(1, 1.4 / appS);
  let done = 0;
  const total = images.reduce((s, im) => s + im[2], 0);
  for (const [addr, n, z] of images) {
    at(40, `Compressed ${n} bytes to ${z}...`);
    const blocks = Math.max(1, Math.ceil(z / 16384));
    const secs = z / kbps + 0.05 + (n < 20000 ? n / 80000 : 0.02 * blocks);   // small images: erase time shows
    for (let i = 0; i < blocks; i++) {
      const pct = Math.floor(((i + 1) * 100) / blocks);
      at(((secs * 1000 * pace) / blocks) * (z > 2000 ? 1 : 0.4), `Writing at ${hex(addr + Math.floor((i * n) / blocks))}... (${pct} %)`, { progress: 0.15 + 0.8 * ((done + (z * (i + 1)) / blocks) / total) });
    }
    done += z;
    at(30, `Wrote ${n} bytes (${z} compressed) at ${hex(addr)} in ${secs.toFixed(1)} seconds (effective ${((n * 8) / secs / 1000).toFixed(1)} kbit/s)...`);
    at(20, 'Hash of data verified.');
  }
  at(60, '');
  at(0, 'Leaving...');
  at(60, 'Hard resetting via RTS pin...', { progress: 1 });
  return { ok: true, ms: now(), steps };
}

function uf2Log(b, { bytes, port, platform = 'mac', fail }) {
  const { steps, at, now } = player();
  const uf2 = Math.ceil(bytes / 256) * 512;
  const drive = platform === 'win' ? 'D:' : platform === 'linux' ? '/media/RPI-RP2' : '/Volumes/RPI-RP2';
  at(120, `Resetting ${port}`, { progress: 0.05 });
  at(260, `Converting to uf2, output size: ${uf2}, start address: 0x2000`, { progress: 0.2 });
  at(120, 'Scanning for RP2040 devices', { progress: 0.3 });
  if (fail) {
    at(900, 'No drive to deploy.', { kind: 'error', progress: 0.9 });
    at(40, 'Failed uploading: uploading error: exit status 1', { kind: 'error', progress: 1 });
    return { ok: false, ms: now(), steps };
  }
  at(500, `Flashing ${drive} (RPI-RP2)`, { progress: 0.45 });
  const copyMs = Math.min(1100, 250 + uf2 / 400);
  const frames = 8;
  for (let i = 1; i <= frames; i++) steps.push({ t: Math.round(now() + (copyMs * i) / frames), text: null, progress: 0.45 + 0.5 * (i / frames) });
  at(copyMs, `Wrote ${uf2} bytes to ${drive}${platform === 'win' ? '\\' : '/'}NEW.UF2`, { progress: 1 });
  return { ok: true, ms: now(), steps };
}
