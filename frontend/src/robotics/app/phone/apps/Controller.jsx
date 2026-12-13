// Phone app — Controller: a gamepad with a D-pad or an analog stick and six buttons. Presets "RC car" (F/B/L/R/G/I/H/J
// on press, S on release) and "Joystick" (X:..,Y:.. lines at 20 Hz), or a custom mapping. Sends over the active link
// (Bluetooth SPP, BLE UART, TCP or WebSocket).
import { useEffect, useRef, useState } from 'react';
import { useBack, useConfig, usePhone } from '../context.js';
import { DIRS, DIR_NAMES, PRESET_LIST, buttonMessage, controllerConfig, dirMessage, joyMessage, toCustom } from '../controls.js';
import { escapeMsg, unescapeMsg } from '../codec.js';
import { ConnectSheet, LinkBar, useSender } from '../links.jsx';
import { AppBar, Field, Ico, Seg, Sheet, Toggle } from '../ui.jsx';
import { DPad, HoldButton, Stick, useRepeater } from './pads.jsx';

const MODES = ['bt', 'ble', 'tcp', 'ws'];

export default function Controller({ active }) {
  const { robo } = usePhone();
  const [cfg, save] = useConfig('controller');
  const [connect, setConnect] = useState(false);
  const [editing, setEditing] = useState(false);
  const [toggled, setToggled] = useState({});
  const [send, last] = useSender();
  const time = () => robo.sim?.time || 0;
  const rep = useRepeater(send, time);
  const stick = useRef(false);

  // leaving the app (or switching pads) stops repeating
  useEffect(() => { if (!active) rep.stop(); }, [active, rep]);
  useEffect(() => () => rep.stop(), [rep, cfg.pad]);

  const onDir = d => {
    const msg = dirMessage(cfg, d);
    if (d && cfg.repeatMs) rep.set(msg, cfg.repeatMs / 1000, true);
    else { rep.stop(); send(msg); }
  };
  const onStick = (x, y) => {
    const moving = Math.hypot(x, y) > 0.02;
    if (moving) { stick.current = true; rep.set(joyMessage(cfg.joy.template, x, y, cfg.joy.range), 1 / cfg.joy.hz); }
    else if (stick.current) { stick.current = false; rep.stop(); send(joyMessage(cfg.joy.template, 0, 0, cfg.joy.range)); }
  };
  const btnDown = (b, i) => {
    send(buttonMessage(b, 'down', !!toggled[i]));
    if (b.toggle) setToggled(t => ({ ...t, [i]: !t[i] }));
  };
  const btnUp = b => send(buttonMessage(b, 'up'));
  const setPreset = p => save(p === 'custom' ? { ...toCustom(cfg), wsUrl: cfg.wsUrl } : { preset: p, wsUrl: cfg.wsUrl });
  useBack(() => { if (editing) { setEditing(false); return true; } return false; });

  return (
    <div className="ph-page">
      <AppBar title="Controller">
        <button type="button" className="ph-ib" onClick={() => setEditing(true)} aria-label="Edit the messages" title="Edit messages">{Ico.edit}</button>
      </AppBar>
      <div className="ph-toolbar">
        <Seg label="Layout" value={cfg.preset} onChange={setPreset} options={PRESET_LIST} small />
      </div>
      <LinkBar modes={MODES} onOpen={() => setConnect(true)} />
      <div className="ph-pad-area">
        {cfg.pad === 'joystick' ? <Stick onMove={onStick} /> : <DPad onDir={onDir} />}
        <div className="ph-btns" role="group" aria-label="Buttons">
          {cfg.buttons.map((b, i) => (
            <HoldButton key={i} className={`ph-gbtn${b.toggle && toggled[i] ? ' on' : ''}`} onDown={() => btnDown(b, i)} onUp={() => btnUp(b)}
              aria-pressed={b.toggle ? !!toggled[i] : undefined} aria-label={`${b.label || `Button ${i + 1}`}: sends ${escapeMsg(b.press) || 'nothing'}`}>
              {b.label || i + 1}
            </HoldButton>
          ))}
        </div>
      </div>
      <p className="ph-sent" aria-live="off">{last ? <>Sent <code>{escapeMsg(last)}</code></> : cfg.pad === 'joystick' ? `Drag the stick: sends ${escapeMsg(cfg.joy.template)} ${cfg.joy.hz} times a second` : 'Hold a direction to drive; let go to stop'}</p>
      {connect && <ConnectSheet modes={MODES} onClose={() => setConnect(false)} />}
      {editing && <MappingSheet cfg={cfg} onClose={() => setEditing(false)} onSave={next => { save({ ...next, wsUrl: cfg.wsUrl }); setEditing(false); }} />}
    </div>
  );
}

/** Edit every message. Editing a preset turns it into a custom mapping. */
function MappingSheet({ cfg, onSave, onClose }) {
  const [m, setM] = useState(() => toCustom(cfg));
  const esc = v => escapeMsg(v);
  const setDir = (d, v) => setM(x => ({ ...x, dirs: { ...x.dirs, [d]: unescapeMsg(v) } }));
  const setBtn = (i, k, v) => setM(x => ({ ...x, buttons: x.buttons.map((b, j) => (j === i ? { ...b, [k]: k === 'label' ? v.slice(0, 8) : k === 'toggle' ? v : unescapeMsg(v) } : b)) }));
  const submit = e => { e.preventDefault(); onSave(controllerConfig(m)); };
  return (
    <Sheet title="Custom messages" onClose={onClose}>
      <form className="ph-form" onSubmit={submit}>
        <p className="ph-note">Messages are sent exactly as typed: \n is a new line, \r a carriage return, \xNN any byte.</p>
        <Field label="Control">
          {id => (
            <select id={id} className="ph-select" value={m.pad} onChange={e => setM(x => ({ ...x, pad: e.target.value }))}>
              <option value="dpad">D-pad (a message per direction)</option>
              <option value="joystick">Analog stick (a line many times a second)</option>
            </select>
          )}
        </Field>
        {m.pad === 'dpad' ? (
          <>
            <div className="ph-grid2">
              {DIRS.map(d => (
                <Field key={d} label={DIR_NAMES[d]}>{id => <input id={id} className="ph-input mono" value={esc(m.dirs[d])} onChange={e => setDir(d, e.target.value)} spellCheck="false" />}</Field>
              ))}
              <Field label="Released (stop)">{id => <input id={id} className="ph-input mono" value={esc(m.stop)} onChange={e => setM(x => ({ ...x, stop: unescapeMsg(e.target.value) }))} spellCheck="false" />}</Field>
              <Field label="Repeat while held">
                {id => (
                  <select id={id} className="ph-select" value={m.repeatMs} onChange={e => setM(x => ({ ...x, repeatMs: +e.target.value }))}>
                    <option value={0}>Off (send once)</option><option value={100}>Every 100 ms</option><option value={250}>Every 250 ms</option><option value={500}>Every 500 ms</option>
                  </select>
                )}
              </Field>
            </div>
          </>
        ) : (
          <>
            <Field label="Line" hint="{x} and {y}: stick position (up and right are positive). {l} and {r}: left and right motor speeds (tank mix).">
              {id => <input id={id} className="ph-input mono" value={esc(m.joy.template)} onChange={e => setM(x => ({ ...x, joy: { ...x.joy, template: unescapeMsg(e.target.value) } }))} spellCheck="false" />}
            </Field>
            <div className="ph-grid2">
              <Field label="Range">
                {id => (
                  <select id={id} className="ph-select" value={m.joy.range} onChange={e => setM(x => ({ ...x, joy: { ...x.joy, range: +e.target.value } }))}>
                    {[100, 127, 255, 1023].map(v => <option key={v} value={v}>−{v} … {v}</option>)}
                  </select>
                )}
              </Field>
              <Field label="Rate">
                {id => (
                  <select id={id} className="ph-select" value={m.joy.hz} onChange={e => setM(x => ({ ...x, joy: { ...x.joy, hz: +e.target.value } }))}>
                    {[5, 10, 20, 50].map(v => <option key={v} value={v}>{v} per second</option>)}
                  </select>
                )}
              </Field>
            </div>
          </>
        )}
        <h4 className="ph-sub">Buttons</h4>
        {m.buttons.map((b, i) => (
          <fieldset key={i} className="ph-btnrow">
            <legend>Button {i + 1}</legend>
            <input className="ph-input" aria-label={`Button ${i + 1} label`} value={b.label} onChange={e => setBtn(i, 'label', e.target.value)} />
            <input className="ph-input mono" aria-label={`Button ${i + 1} sends when pressed`} placeholder="press" value={esc(b.press)} onChange={e => setBtn(i, 'press', e.target.value)} spellCheck="false" />
            <input className="ph-input mono" aria-label={`Button ${i + 1} sends when released (or turned off)`} placeholder={b.toggle ? 'off' : 'release'} value={esc(b.release)} onChange={e => setBtn(i, 'release', e.target.value)} spellCheck="false" />
            <span className="ph-btnrow-t"><Toggle on={b.toggle} label={`Button ${i + 1} toggles on and off`} onChange={v => setBtn(i, 'toggle', v)} /><small>Toggle</small></span>
          </fieldset>
        ))}
        <button type="submit" className="ph-btn acc wide">Save as custom</button>
      </form>
    </Sheet>
  );
}
