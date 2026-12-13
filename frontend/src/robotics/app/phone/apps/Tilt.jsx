// Phone app — Tilt: steer by tilting the phone. Drag the level (the whole phone tilts with it) or use the pitch and
// roll sliders; tilting forward drives forward, tilting right turns right. Sends like the Controller: RC-car letters
// when the direction changes, or "X:..,Y:.." lines 20 times a second, or a custom line.
import { useEffect, useRef, useState } from 'react';
import { useBack, useConfig, usePhone } from '../context.js';
import { tiltConfig, tiltMessage } from '../controls.js';
import { escapeMsg, unescapeMsg } from '../codec.js';
import { ConnectSheet, LinkBar, useSender } from '../links.jsx';
import { AppBar, Field, Ico, Seg, Sheet, Toggle } from '../ui.jsx';
import { useRepeater } from './pads.jsx';

const MODES = ['bt', 'ble', 'tcp', 'ws'];
const LIMIT = 60;                       // the sliders go this far; messages are full scale at cfg.maxDeg
const clamp = v => Math.max(-LIMIT, Math.min(LIMIT, Math.round(v)));
const fill = v => ({ '--p': `${((v + LIMIT) / (2 * LIMIT)) * 100}%` });

export default function Tilt({ active }) {
  const { robo, setTilt } = usePhone();
  const [cfg, save] = useConfig('tilt');
  const [ang, setAng] = useState({ pitch: 0, roll: 0 });
  const [connect, setConnect] = useState(false);
  const [editing, setEditing] = useState(false);
  const [send, last] = useSender();
  const rep = useRepeater(send, () => robo.sim?.time || 0);
  const prev = useRef('');
  const drag = useRef(null);
  useBack(() => { if (editing) { setEditing(false); return true; } return false; });

  // the phone frame follows the angle while the app is on screen
  useEffect(() => { setTilt(active ? ang : null); }, [active, ang, setTilt]);
  useEffect(() => () => { setTilt(null); rep.stop(); }, [setTilt, rep]);
  useEffect(() => { if (!active) rep.stop(); }, [active, rep]);

  const apply = (pitch, roll) => {
    const a = { pitch: clamp(pitch), roll: clamp(roll) };
    setAng(a);
    const msg = tiltMessage(cfg, a.pitch, a.roll);
    if (cfg.mode === 'rc') { if (msg !== prev.current) { prev.current = msg; send(msg); } return; }
    const level = Math.abs(a.pitch) < 2 && Math.abs(a.roll) < 2;
    if (!level) rep.set(msg, 0.05);
    else { rep.stop(); if (prev.current !== msg) send(msg); }
    prev.current = level ? msg : '';
  };
  const release = () => { if (!cfg.hold) apply(0, 0); };

  const pad = useRef(null);
  const fromPointer = e => {
    const r = pad.current.getBoundingClientRect();
    const R = Math.min(r.width, r.height) / 2;
    return { roll: ((e.clientX - r.left - r.width / 2) / R) * LIMIT, pitch: (-(e.clientY - r.top - r.height / 2) / R) * LIMIT };
  };
  const down = e => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = true; const a = fromPointer(e); apply(a.pitch, a.roll); };
  const move = e => { if (drag.current) { const a = fromPointer(e); apply(a.pitch, a.roll); } };
  const up = () => { if (drag.current) { drag.current = false; release(); } };
  const key = e => {
    const d = { ArrowUp: [5, 0], ArrowDown: [-5, 0], ArrowLeft: [0, -5], ArrowRight: [0, 5] }[e.key];
    if (d) { e.preventDefault(); apply(ang.pitch + d[0], ang.roll + d[1]); }
    else if (e.key === ' ' || e.key === 'Home') { e.preventDefault(); apply(0, 0); }
  };
  const bx = (ang.roll / LIMIT) * 38, by = (-ang.pitch / LIMIT) * 38;

  return (
    <div className="ph-page">
      <AppBar title="Tilt">
        <button type="button" className="ph-ib" onClick={() => setEditing(true)} aria-label="Tilt settings" title="Settings">{Ico.edit}</button>
      </AppBar>
      <div className="ph-toolbar">
        <Seg label="Sends" value={cfg.mode} onChange={m => save({ ...cfg, mode: m })} options={[{ id: 'rc', label: 'RC car' }, { id: 'joystick', label: 'Joystick' }, { id: 'custom', label: 'Custom' }]} small />
      </div>
      <LinkBar modes={MODES} onOpen={() => setConnect(true)} />
      <div className="ph-tilt">
        <div ref={pad} className="ph-level" role="application" tabIndex={0}
          aria-label="Tilt pad: drag, or use the arrow keys to tilt by 5 degrees, Space to level"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onKeyDown={key}>
          <span className="ph-level-ring r1" aria-hidden="true" />
          <span className="ph-level-ring r2" aria-hidden="true" />
          <span className="ph-level-x" aria-hidden="true" />
          <span className="ph-level-dz" style={{ '--dz': `${(cfg.maxDeg * 0.3 / LIMIT) * 76}%` }} aria-hidden="true" />
          <span className="ph-bubble" style={{ transform: `translate(${bx}cqmin, ${by}cqmin)` }} aria-hidden="true" />
          <span className="ph-level-f" aria-hidden="true">Forward</span>
        </div>
        <div className="ph-tilt-s">
          <label>
            <span>Pitch <b>{ang.pitch}°</b></span>
            <input type="range" min={-LIMIT} max={LIMIT} value={ang.pitch} style={fill(ang.pitch)} onChange={e => apply(+e.target.value, ang.roll)} onPointerUp={release} aria-label="Pitch: positive tilts forward" />
          </label>
          <label>
            <span>Roll <b>{ang.roll}°</b></span>
            <input type="range" min={-LIMIT} max={LIMIT} value={ang.roll} style={fill(ang.roll)} onChange={e => apply(ang.pitch, +e.target.value)} onPointerUp={release} aria-label="Roll: positive tilts right" />
          </label>
        </div>
      </div>
      <p className="ph-sent">{last ? <>Sent <code>{escapeMsg(last)}</code></> : `Full speed at ${cfg.maxDeg}°${cfg.hold ? '' : ' · levels when you let go'}`}</p>
      {connect && <ConnectSheet modes={MODES} onClose={() => setConnect(false)} />}
      {editing && <TiltSheet cfg={cfg} onClose={() => setEditing(false)} onSave={c => { save(c); setEditing(false); }} />}
    </div>
  );
}

function TiltSheet({ cfg, onSave, onClose }) {
  const [c, setC] = useState({ ...cfg, template: escapeMsg(cfg.template) });
  const submit = e => { e.preventDefault(); onSave(tiltConfig({ ...c, template: unescapeMsg(c.template) })); };
  return (
    <Sheet title="Tilt settings" onClose={onClose}>
      <form className="ph-form" onSubmit={submit}>
        <Field label="Full scale at">
          {id => (
            <select id={id} className="ph-select" value={c.maxDeg} onChange={e => setC(x => ({ ...x, maxDeg: +e.target.value }))}>
              {[20, 30, 45, 60].map(v => <option key={v} value={v}>{v}° of tilt</option>)}
            </select>
          )}
        </Field>
        <div className="ph-optrow"><span>Hold the angle<small>Otherwise the phone levels (and stops) when you let go</small></span><Toggle on={c.hold} onChange={v => setC(x => ({ ...x, hold: v }))} label="Hold the angle" /></div>
        <Field label="Custom line" hint="Used in Custom mode, 20 times a second: {x} roll, {y} pitch, {l} {r} motor mix. \n ends the line.">
          {id => <input id={id} className="ph-input mono" value={c.template} onChange={e => setC(x => ({ ...x, template: e.target.value }))} spellCheck="false" />}
        </Field>
        <Field label="Custom range">
          {id => (
            <select id={id} className="ph-select" value={c.range} onChange={e => setC(x => ({ ...x, range: +e.target.value }))}>
              {[100, 127, 255, 1023].map(v => <option key={v} value={v}>−{v} … {v}</option>)}
            </select>
          )}
        </Field>
        <button type="submit" className="ph-btn acc wide">Save</button>
      </form>
    </Sheet>
  );
}
