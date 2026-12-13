// Phone app — Sliders: up to six labelled sliders for arms and pan-tilts. Each change sends "<key><value>\n" (B90) or
// JSON {"b":90}; ranges and keys are editable; presets for the 4- and 6-axis arms and the pan-tilt bracket.
import { useEffect, useRef, useState } from 'react';
import { useBack, useConfig, useHub, usePhone } from '../context.js';
import { MAX_SLIDERS, SLIDER_PRESETS, cleanSlider, sliderMessage, slidersAllMessage, slidersConfig, slidersHint } from '../controls.js';
import { escapeMsg } from '../codec.js';
import { ConnectSheet, LinkBar, useSender } from '../links.jsx';
import { AppBar, Ico, Seg, Sheet, Toggle } from '../ui.jsx';

const MODES = ['bt', 'ble', 'tcp', 'ws'];
const PRESETS = [...Object.entries(SLIDER_PRESETS).map(([id, p]) => ({ id, label: p.name })), { id: 'custom', label: 'Custom' }];
const SEND_EVERY_MS = 50;              // while dragging: at most 20 messages a second, then the final value
// per link hub, the link the sliders last sent over (kept while the phone is hidden): a link that just opened has had
// nothing yet, so the robot may not be where the sliders are (it started from its sketch's own angles)
const sentOn = new WeakMap();

export default function Sliders() {
  const [cfg, save] = useConfig('sliders');
  const [vals, setVals] = useState(() => cfg.sliders.map(s => s.value));
  const [connect, setConnect] = useState(false);
  const [editing, setEditing] = useState(false);
  const { hub } = usePhone();
  useHub(hub);
  const [sendRaw, last] = useSender();
  const send = msg => { const ok = sendRaw(msg); if (ok && hub.link) sentOn.set(hub, hub.link); return ok; };
  const hint = slidersHint({ linked: !!hub.link, fresh: !!hub.link && sentOn.get(hub) !== hub.link });
  const lastSent = useRef({});
  const pending = useRef({});
  const persist = useRef(0);
  useBack(() => { if (editing) { setEditing(false); return true; } return false; });

  // the saved sliders changed (preset, edit, another project): take their values
  const shape = cfg.sliders.map(s => `${s.key}:${s.min}:${s.max}:${s.value}`).join('|');
  useEffect(() => { setVals(cfg.sliders.map(s => s.value)); }, [shape]);
  useEffect(() => () => clearTimeout(persist.current), []);

  useEffect(() => () => Object.values(pending.current).forEach(clearTimeout), []);

  // one slider's value: at once if the last message was long enough ago, else a moment later (newest value wins)
  const sendValue = (i, v) => {
    const s = cfg.sliders[i];
    const out = () => {
      if (lastSent.current[i]?.v === v) return;
      if (send(sliderMessage(cfg, s, v))) lastSent.current[i] = { at: performance.now(), v };
    };
    clearTimeout(pending.current[i]);
    if (performance.now() - (lastSent.current[i]?.at || 0) >= SEND_EVERY_MS) out();
    else pending.current[i] = setTimeout(out, SEND_EVERY_MS);
  };
  const keep = next => {
    clearTimeout(persist.current);
    persist.current = setTimeout(() => save(c => ({ ...c, sliders: c.sliders.map((s, i) => ({ ...s, value: next[i] ?? s.value })) })), 400);
  };
  const change = (i, v, final) => {
    const next = vals.map((x, j) => (j === i ? v : x));
    setVals(next);
    keep(next);
    if (cfg.live || final) sendValue(i, v);
  };
  const step = (i, d) => { const s = cfg.sliders[i]; change(i, Math.max(s.min, Math.min(s.max, vals[i] + d)), true); };
  const current = { ...cfg, sliders: cfg.sliders.map((s, i) => ({ ...s, value: vals[i] ?? s.value })) };
  const setPreset = p => save(p === 'custom' ? { ...current, preset: 'custom' } : { ...cfg, preset: p, sliders: SLIDER_PRESETS[p].sliders });
  const home = () => {
    const base = cfg.preset === 'custom' ? cfg.sliders : SLIDER_PRESETS[cfg.preset].sliders;
    const next = cfg.sliders.map((s, i) => base[i]?.value ?? Math.round((s.min + s.max) / 2));
    setVals(next);
    keep(next);
    lastSent.current = {};
    send(slidersAllMessage({ ...cfg, sliders: cfg.sliders.map((s, i) => ({ ...s, value: next[i] })) }));
  };

  return (
    <div className="ph-page">
      <AppBar title="Sliders">
        <button type="button" className="ph-ib" onClick={() => setEditing(true)} aria-label="Edit the sliders" title="Edit sliders">{Ico.edit}</button>
      </AppBar>
      <div className="ph-toolbar">
        <Seg label="Preset" value={cfg.preset} onChange={setPreset} options={PRESETS} small />
      </div>
      <LinkBar modes={MODES} onOpen={() => setConnect(true)} />
      <div className="ph-scroll ph-sliders">
        {cfg.sliders.map((s, i) => (
          <div className="ph-slider" key={i}>
            <div className="ph-slider-h">
              <label htmlFor={`ph-sl-${i}`}><b>{s.name}</b><code>{s.key}</code></label>
              <output htmlFor={`ph-sl-${i}`}>{vals[i]}</output>
            </div>
            <div className="ph-slider-r">
              <button type="button" className="ph-ib sm" onClick={() => step(i, -1)} aria-label={`${s.name} down by 1`}>{Ico.minus}</button>
              <input id={`ph-sl-${i}`} type="range" min={s.min} max={s.max} step={1} value={vals[i] ?? s.value}
                style={{ '--p': `${((vals[i] - s.min) / (s.max - s.min)) * 100}%` }}
                onChange={e => change(i, +e.target.value, false)}
                onPointerUp={e => change(i, +e.target.value, true)}
                onKeyUp={e => change(i, +e.target.value, true)} />
              <button type="button" className="ph-ib sm" onClick={() => step(i, 1)} aria-label={`${s.name} up by 1`}>{Ico.plus}</button>
            </div>
            <small className="ph-slider-m"><span>{s.min}</span><span>{s.max}</span></small>
          </div>
        ))}
      </div>
      <p className={`ph-slhint${hint.warn ? ' warn' : ''}`} role="note" aria-live="polite">{hint.text}</p>
      <div className="ph-actions">
        <Seg label="Message format" value={cfg.format} onChange={f => save({ ...current, format: f })} options={[{ id: 'label', label: 'B90' }, { id: 'json', label: 'JSON' }]} small />
        <button type="button" className="ph-btn" onClick={home}>Home</button>
        <button type="button" className={`ph-btn acc${hint.warn ? ' ph-attn' : ''}`} onClick={() => { lastSent.current = {}; send(slidersAllMessage(current)); }}
          title="Send every slider's value, so the robot matches the sliders">Send all</button>
      </div>
      <p className="ph-sent">{last ? <>Sent <code>{escapeMsg(last)}</code></> : <>Sends <code>{escapeMsg(sliderMessage(current, current.sliders[0]))}</code> {cfg.live ? 'while you drag' : 'when you let go'}</>}</p>
      {connect && <ConnectSheet modes={MODES} onClose={() => setConnect(false)} />}
      {editing && <EditSheet cfg={current} onClose={() => setEditing(false)} onSave={next => { save(next); setEditing(false); }} />}
    </div>
  );
}

function EditSheet({ cfg, onSave, onClose }) {
  const [list, setList] = useState(cfg.sliders.map(s => ({ ...s, min: String(s.min), max: String(s.max) })));
  const [live, setLive] = useState(cfg.live);
  const [newline, setNewline] = useState(cfg.newline);
  const set = (i, k, v) => setList(l => l.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const submit = e => {
    e.preventDefault();
    onSave(slidersConfig({ ...cfg, preset: 'custom', live, newline, sliders: list.map((s, i) => cleanSlider({ ...s, value: s.value }, i)) }));
  };
  return (
    <Sheet title="Edit sliders" onClose={onClose}>
      <form className="ph-form" onSubmit={submit}>
        {list.map((s, i) => (
          <fieldset key={i} className="ph-slrow">
            <legend>Slider {i + 1}</legend>
            <input className="ph-input" aria-label={`Slider ${i + 1} name`} value={s.name} maxLength={16} onChange={e => set(i, 'name', e.target.value)} />
            <input className="ph-input mono" aria-label={`Slider ${i + 1} key (message prefix)`} value={s.key} maxLength={8} onChange={e => set(i, 'key', e.target.value.replace(/[^\w]/g, ''))} />
            <input className="ph-input" aria-label={`Slider ${i + 1} minimum`} value={s.min} inputMode="numeric" onChange={e => set(i, 'min', e.target.value)} />
            <input className="ph-input" aria-label={`Slider ${i + 1} maximum`} value={s.max} inputMode="numeric" onChange={e => set(i, 'max', e.target.value)} />
            <button type="button" className="ph-ib sm" onClick={() => setList(l => l.filter((_, j) => j !== i))} disabled={list.length <= 1} aria-label={`Remove slider ${i + 1}`}>{Ico.trash}</button>
          </fieldset>
        ))}
        <p className="ph-note">Name · key (what the message starts with) · minimum · maximum.</p>
        <button type="button" className="ph-btn wide" disabled={list.length >= MAX_SLIDERS}
          onClick={() => setList(l => [...l, { name: `Slider ${l.length + 1}`, key: String.fromCharCode(65 + l.length), min: '0', max: '180', value: 90 }])}>
          {Ico.plus} Add a slider
        </button>
        <div className="ph-optrow"><span>Send while dragging<small>Otherwise only when you let go</small></span><Toggle on={live} onChange={setLive} label="Send while dragging" /></div>
        <div className="ph-optrow"><span>End each message with \n<small>Most sketches read up to the newline</small></span><Toggle on={newline} onChange={setNewline} label="End each message with a newline" /></div>
        <button type="submit" className="ph-btn acc wide">Save</button>
      </form>
    </Sheet>
  );
}
