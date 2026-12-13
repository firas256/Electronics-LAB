// Code workspace — the side panels: the library list (every library this lab simulates, with the boards it works
// on and an Include button; well-known libraries it does not have, greyed out with the reason) and the Examples
// menu (File → Examples style), whose sketches open in the selected board's editor.
import { useState } from 'react';
import { robo, useRobo } from '../hooks.js';
import { BOARDS } from '../../sim/boards.js';
import { LIBS } from '../../libs/index.js';
import { ide } from './session.js';
import { EXAMPLE_GROUPS, exampleCode } from './examples.js';
import Icon from './Icon.jsx';

const CORE_NAMES = { avr: 'Uno / Nano / Mega', uno: 'Uno', nano: 'Nano', mega: 'Mega', esp32: 'ESP32', esp32c3: 'ESP32-C3', esp8266: 'ESP8266', rp2040: 'Pico', pico: 'Pico', picow: 'Pico W' };
const ALL_CORES = ['avr', 'esp32', 'esp32c3', 'esp8266', 'rp2040'];

// libraries people often look for that this lab does not simulate, and what to use instead
const UNSUPPORTED = [
  ['U8g2lib.h', 'Monochrome display driver. Not simulated: use Adafruit_SSD1306 for OLED screens.'],
  ['TFT_eSPI.h', 'Colour TFT screens are not part of this lab. Use an OLED (Adafruit_SSD1306) or an LCD.'],
  ['SD.h', 'There is no SD card module here. Keep small settings in EEPROM or send data out over Serial.'],
  ['PubSubClient.h', 'MQTT needs a broker on the internet, and the lab’s simulated Wi-Fi has no internet.'],
  ['ArduinoOTA.h', 'Over-the-air updates need a real network. Use Upload instead.'],
  ['RTClib.h', 'No real-time clock module in this lab. Use millis() to keep time while the board runs.'],
  ['MFRC522.h', 'RFID card readers are not simulated.'],
  ['TinyGPS++.h', 'There is no GPS module in this lab.'],
  ['Adafruit_BNO055.h', 'This orientation sensor is not simulated. The MPU6050 gives acceleration and rotation.'],
  ['TimerOne.h', 'Hardware timer interrupts are not simulated. Time things with millis() instead.'],
  ['LowPower.h', 'Sleep modes are not simulated: the board always runs at full speed.'],
  ['PID_v1.h', 'Not included. A PID loop is about ten lines of code, so you can write it in the sketch.'],
  ['ArduinoJson.h', 'Not included. Send simple text such as "speed:120" and split it with indexOf() and substring().'],
  ['Ethernet.h', 'There is no wired network module in this lab.'],
  ['freertos/task.h', 'FreeRTOS tasks are not simulated: one setup() and loop() run, so time things with millis().'],
];

const worksOn = (L, board) => !L.boards || !board || L.boards.includes(board.core) || L.boards.includes(board.type);
const boardNames = L => {
  if (!L.boards) return 'All boards';
  const cores = ALL_CORES.filter(c => L.boards.includes(c));
  const extra = L.boards.filter(x => !ALL_CORES.includes(x) && !Object.entries(BOARDS).some(([t, b]) => t === x && L.boards.includes(b.core)));
  return [...cores, ...extra].map(c => CORE_NAMES[c] || c).join(', ');
};

function Search({ value, onChange, label }) {
  return (
    <div className="ide-search">
      <Icon n="search" size={15} />
      <input className="ide-input" type="search" value={value} onChange={e => onChange(e.target.value)} placeholder={label} aria-label={label} autoFocus />
    </div>
  );
}

export function LibraryList({ devId }) {
  useRobo('project', 'code');
  const [q, setQ] = useState('');
  const dev = robo.dev(devId);
  const board = dev ? BOARDS[dev.type] : null;
  const needle = q.trim().toLowerCase();
  const match = (h, doc) => !needle || h.toLowerCase().includes(needle) || String(doc || '').toLowerCase().includes(needle);
  const libs = Object.entries(LIBS).filter(([h]) => h !== 'Arduino.h').sort(([a], [b]) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  const shown = libs.filter(([h, L]) => match(h, L.doc));
  const missing = UNSUPPORTED.filter(([h]) => !LIBS[h] && match(h, ''));
  const text = devId ? ide.textOf(devId, ide.board(devId).tab) : '';
  const included = h => new RegExp(`^\\s*#\\s*include\\s*[<"]${h.replace(/[.+]/g, '\\$&')}[>"]`, 'm').test(text);
  const include = h => {
    if (ide.editor?.include(h)) ide.note(`Added #include <${h}>.`);
  };
  return (
    <div className="ide-side-body">
      <Search value={q} onChange={setQ} label="Search libraries" />
      <p className="ide-mute small">{board ? `Libraries for the ${board.name}. ` : ''}Include adds the #include line to the open tab.</p>
      <ul className="ide-libs">
        {shown.map(([h, L]) => {
          const ok = worksOn(L, board);
          const has = included(h);
          return (
            <li key={h} className={`ide-lib${ok ? '' : ' no'}`}>
              <div className="ide-lib-h">
                <code>{h}</code>
                <button className="ide-btn sm" disabled={!ok || has || !devId} onClick={() => include(h)} aria-label={`Include ${h}`}>{has ? 'Included' : 'Include'}</button>
              </div>
              {L.doc && <p className="ide-lib-d">{L.doc}</p>}
              <p className="ide-lib-b">{ok ? `Works on: ${boardNames(L)}` : (L.boardHint || `Does not work on the ${board?.name}. Works on: ${boardNames(L)}.`)}</p>
            </li>
          );
        })}
      </ul>
      {missing.length > 0 && (
        <>
          <h3 className="ide-h3">Not available in this lab</h3>
          <ul className="ide-libs">
            {missing.map(([h, why]) => (
              <li key={h} className="ide-lib off" aria-disabled="true">
                <div className="ide-lib-h"><code>{h}</code></div>
                <p className="ide-lib-d">{why}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      {!shown.length && !missing.length && <p className="ide-empty">No library matches “{q}”.</p>}
    </div>
  );
}

export function ExamplesMenu({ devId }) {
  useRobo('project');
  const [q, setQ] = useState('');
  const dev = robo.dev(devId);
  const needle = q.trim().toLowerCase();
  const open = ex => {
    const code = exampleCode(ex.id, dev.type);
    if (!code || !ide.editor) return;
    if (ide.board(devId).tab) ide.openTab(devId, ide.mainName());
    // after the main tab is on screen
    ide.side(null);
    setTimeout(() => {
      ide.editor?.replaceAll(code);
      ide.note(`Opened ${ex.title} in the ${dev.label}’s sketch. Press ${navigator.platform?.startsWith('Mac') ? '⌘' : 'Ctrl'}+Z in the editor to get your code back.`);
    });
  };
  return (
    <div className="ide-side-body">
      <Search value={q} onChange={setQ} label="Search examples" />
      <p className="ide-mute small">{dev ? `Opens in the ${dev.label}’s sketch, with pins chosen for this board.` : 'Add a board first.'}</p>
      {EXAMPLE_GROUPS.map(g => {
        const items = g.items.filter(e => !needle || e.title.toLowerCase().includes(needle) || e.blurb.toLowerCase().includes(needle) || e.cat.toLowerCase().includes(needle));
        if (!items.length) return null;
        return (
          <section key={g.title} className="ide-exg">
            <h3 className="ide-h3">{g.title}</h3>
            <ul className="ide-exs">
              {items.map(e => {
                const ok = dev && e.boards.includes(dev.type);
                return (
                  <li key={e.id}>
                    <button className="ide-ex" disabled={!ok} onClick={() => open(e)} title={ok ? e.blurb : `Not written for the ${BOARDS[dev?.type]?.name || 'this board'}`}>
                      <span className="ide-ex-t">{e.title}{g.title === 'From libraries' && <span className="ide-ex-lib">{e.cat}</span>}</span>
                      <span className="ide-ex-d">{ok ? e.blurb : `Not for the ${BOARDS[dev?.type]?.name || 'this board'}.`}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
