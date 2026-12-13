// Robotics Lab UI — the right-hand inspector: the active mission, then the selection — a device (name, description,
// settings from the manifest `edit` list, live readings from its model, sensor inputs, every pin with where it goes
// and its live voltage, the compact pinout, damage and warnings with their fixes) or a wire (ends, net, colour) — or,
// with nothing selected, the tool in hand and an overview of the design.
import { useEffect, useRef, useState } from 'react';
import { MODULE } from '../../manifest.js';
import { ENV } from '../../sim/devices/index.js';
import { robo, useRobo } from '../hooks.js';
import { WIRE_COLORS, WIRE_HEX } from '../controller.js';
import { isMovingKit } from '../scene/layout.js';
import { liveRows, pinRows, optLabel, fmtNum, clampNum, issueCounts, healthText, codeErrorCount, selectOptions } from './logic.js';
import { issues } from './live.js';
import { useUi } from './hooks.js';
import Icon from './icons.jsx';
import { Thumb } from './Catalog.jsx';
import MissionCard from './MissionCard.jsx';
import { Pinout } from './lazy.jsx';

const KIND_COLOR = {
  pwr: '#ff5b45', gnd: '#6b7480', io: '#29c7e6', an: '#34d17a', pwm: '#b68cff', i2c: '#ffb23e', spi: '#f78fb3', uart: '#5ab0ff',
  in: '#29c7e6', out: '#7be0a8', mot: '#ff9a3c', ctl: '#d0d6dc', nc: '#4a525c',
};
const vText = v => (v == null ? '' : `${Math.abs(v) < 0.005 ? '0.00' : v.toFixed(2)} V`);

// ---------------------------------------------------------------------------------------------------------------
// controls

function Toggle({ label, on, onChange, id }) {
  return (
    <label className="rb-field rb-toggle" htmlFor={id}>
      <span>{label}</span>
      <input id={id} type="checkbox" role="switch" checked={!!on} onChange={e => onChange(e.target.checked)} />
      <span className="rb-switch" aria-hidden="true" />
    </label>
  );
}

// A stored value that is not one of the choices (a 2 kΩ resistor from an example, a value from an older version) is
// still shown as it is, in its place among the choices, instead of silently showing the first choice.
function Select({ label, value, opts, edit, onChange, id }) {
  const list = selectOptions(opts, value);
  const idx = Math.max(0, list.findIndex(o => o.current));
  return (
    <label className="rb-field" htmlFor={id}>
      <span>{label}</span>
      <select id={id} value={idx} onChange={e => { const o = list[+e.target.value]; if (o && !o.current) onChange(o.value); }}>
        {list.map((o, i) => <option key={i} value={i}>{optLabel(edit, o.value)}</option>)}
      </select>
    </label>
  );
}

// A number with a slider when it has a range. `live`: every movement is applied (sensor inputs); otherwise the value
// is committed when the slider is released or the box loses focus (one undo step per change).
function NumberField({ label, value, edit, onChange, live = false, id }) {
  const [draft, setDraft] = useState(null);
  const [text, setText] = useState(null);
  const v = draft ?? (Number.isFinite(+value) ? +value : edit.min ?? 0);
  const ranged = Number.isFinite(edit.min) && Number.isFinite(edit.max);
  const commit = x => { const c = clampNum(x, edit); if (c != null && c !== +value) onChange(c); };
  const slide = e => { const x = +e.target.value; if (live) { setDraft(null); commit(x); } else setDraft(x); };
  const release = () => { if (draft != null) { commit(draft); setDraft(null); } };
  return (
    <div className="rb-field rb-num">
      <label htmlFor={id}>{label}</label>
      <div className="rb-num-row">
        {ranged && (
          <input type="range" min={edit.min} max={edit.max} step={edit.step || 'any'} value={v} aria-label={label}
            onChange={slide} onPointerUp={release} onKeyUp={release} onBlur={release} />
        )}
        <span className="rb-num-box">
          <input id={id} type="number" inputMode="decimal" min={edit.min} max={edit.max} step={edit.step || 'any'}
            value={text ?? fmtNum(v, { step: edit.step })}
            onChange={e => setText(e.target.value)}
            onBlur={() => { if (text != null) { commit(text); setText(null); } }}
            onKeyDown={e => { if (e.key === 'Enter') { e.currentTarget.blur(); } else if (e.key === 'Escape') { setText(null); } }} />
          {edit.unit && <span className="rb-unit">{edit.unit}</span>}
        </span>
      </div>
    </div>
  );
}

function TextField({ label, value, onChange, id }) {
  const [t, setT] = useState(null);
  return (
    <label className="rb-field" htmlFor={id}>
      <span>{label}</span>
      <input id={id} type="text" value={t ?? value ?? ''} onChange={e => setT(e.target.value)}
        onBlur={() => { if (t != null) { onChange(t); setT(null); } }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setT(null); }} />
    </label>
  );
}

// a momentary input (a clap, a push): true while held
function Momentary({ label, onChange }) {
  const [on, setOn] = useState(false);
  const set = x => { if (x !== on) { setOn(x); onChange(x); } };
  return (
    <div className="rb-field">
      <span>{label}</span>
      <button className={`rb-btn sm${on ? ' rb-held' : ''}`} aria-pressed={on}
        onPointerDown={() => set(true)} onPointerUp={() => set(false)} onPointerLeave={() => on && set(false)}
        onKeyDown={e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); set(true); } }}
        onKeyUp={e => { if (e.key === ' ' || e.key === 'Enter') set(false); }}>Hold to {label.toLowerCase()}</button>
    </div>
  );
}

function Control({ edit, value, onChange, live, idp }) {
  const id = `${idp}-${edit.k}`;
  if (edit.kind === 'bool') return <Toggle id={id} label={edit.label} on={value} onChange={onChange} />;
  if (edit.kind === 'select') return <Select id={id} label={edit.label} value={value} opts={edit.opts || []} edit={edit} onChange={onChange} />;
  if (edit.kind === 'number') return <NumberField id={id} label={edit.label} value={value} edit={edit} onChange={onChange} live={live} />;
  if (edit.kind === 'button') return <Momentary label={edit.label} onChange={onChange} />;
  return <TextField id={id} label={edit.label} value={value} onChange={onChange} />;
}

function Rows({ rows, label }) {
  if (!rows.length) return null;
  return (
    <dl className="rb-rows" aria-label={label}>
      {rows.map(([k, v], i) => <div key={k + i}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

function Section({ title, children, right, open: open0 = true }) {
  const [open, setOpen] = useState(open0);
  return (
    <section className="rb-sec">
      <h3>
        <button onClick={() => setOpen(o => !o)} aria-expanded={open}><Icon n={open ? 'down' : 'right'} size={14} />{title}</button>
        {right}
      </h3>
      {open && children}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// device

function LiveReadings({ id }) {
  useRobo('tick', 'run');
  const dev = robo.sim.devices.get(id);
  return <Rows rows={liveRows(robo.sim, dev)} label="Live readings" />;
}

function SubDevices({ id }) {
  useRobo('tick');
  const subs = [...robo.sim.devices.values()].filter(d => d.kitOf === id);
  if (!subs.length) return null;
  return (
    <div className="rb-subs">
      {subs.map(s => {
        const rows = liveRows(robo.sim, s).slice(0, 4);
        return (
          <div key={s.id} className={`rb-sub${s.status?.damaged ? ' bad' : ''}`}>
            <b>{s.label}</b>
            <span>{rows.map(r => `${r[0]} ${r[1]}`).join(' · ') || MODULE[s.type]?.name}</span>
          </div>
        );
      })}
    </div>
  );
}

function EnvControls({ id, type }) {
  useRobo('tick');
  const env = ENV[type];
  const dev = robo.sim.devices.get(id);
  if (!env?.length || !dev) return null;
  const val = k => dev.env?.[k] ?? robo.project.env?.[id]?.[k];
  return (
    <div className="rb-fields">
      {env.map(e => <Control key={e.k} idp={`env-${id}`} edit={e} value={val(e.k)} live onChange={v => robo.setEnv(id, e.k, v)} />)}
    </div>
  );
}

function PinList({ id, hl, setHl }) {
  useRobo('tick', 'project');
  const dev = robo.sim.devices.get(id);
  const rows = pinRows(robo.sim, dev);
  const [all, setAll] = useState(false);
  const wired = rows.filter(r => r.peers.length || r.via.length);
  const shown = all || rows.length <= 12 ? rows : wired;
  const running = robo.running || robo.sim.time > 0;
  return (
    <>
      <ul className="rb-pins">
        {shown.map(r => (
          <li key={r.id} className={hl === r.id ? 'on' : ''}>
            <button className="rb-pin" onClick={() => setHl(hl === r.id ? null : r.id)} onMouseEnter={() => robo.setHover({ dev: id, pin: r.id })} onMouseLeave={() => robo.setHover(null)}
              aria-label={`${r.label}: ${r.peers.length ? 'wired to ' + r.peers.map(p => p.text).join(', ') : r.via.length ? 'plugged into ' + r.via.join(', ') : 'not connected'}${running && r.v != null ? `, ${vText(r.v)}` : ''}`}>
              <span className="rb-kdot" style={{ background: KIND_COLOR[r.kind] || '#777' }} aria-hidden="true" />
              <span className="rb-pin-n">{r.label}</span>
              <span className="rb-pin-to">
                {r.peers.length ? r.peers.map(p => p.text).join(', ') : r.via.length ? `via ${r.via.join(', ')}` : <i>not connected</i>}
              </span>
              {running && r.v != null && <span className={`rb-pin-v${r.v > 0.2 ? ' hi' : ''}`}>{vText(r.v)}</span>}
            </button>
            <button className="rb-ib xs" onClick={() => robo.startWire(id, r.id)} aria-label={`Start a wire from ${r.label}`} title="Start a wire from this pin"><Icon n="wire" size={14} /></button>
          </li>
        ))}
      </ul>
      {rows.length > 12 && (
        <button className="rb-link" onClick={() => setAll(a => !a)}>{all ? `Show only the ${wired.length} wired pins` : `Show all ${rows.length} pins (${wired.length} wired)`}</button>
      )}
    </>
  );
}

function DeviceIssues({ id }) {
  useRobo('events', 'project', 'compile');
  const list = issues().filter(x => x.dev === id || x.dev?.split('/')[0] === id);
  if (!list.length) return null;
  return (
    <ul className="rb-issues">
      {list.slice(0, 6).map((x, i) => (
        <li key={i} className={x.level}>
          <Icon n={x.level === 'error' ? 'error' : x.level === 'warn' ? 'warn' : 'info'} size={16} />
          <div><p>{x.msg}{x.count > 1 ? ` (×${x.count})` : ''}</p>{x.fix && <p className="rb-fix"><Icon n="bulb" size={14} />{x.fix}</p>}</div>
        </li>
      ))}
    </ul>
  );
}

function Damage({ id }) {
  useRobo('tick', 'events');
  const dev = robo.sim.devices.get(id);
  const subs = [...robo.sim.devices.values()].filter(d => d.kitOf === id && d.status?.damaged);
  const msg = dev?.status?.damaged || subs[0]?.status?.damaged;
  if (!msg) return dev?.status?.warn ? <p className="rb-warnbox"><Icon n="warn" size={16} />{dev.status.warn}</p> : null;
  const ev = [...robo.events].reverse().find(e => e.level === 'error' && (e.dev === id || e.dev?.split('/')[0] === id));
  return (
    <div className="rb-burn" role="alert">
      <p><b>Damaged.</b> {msg}</p>
      {ev?.fix && <p className="rb-fix"><Icon n="bulb" size={14} />{ev.fix}</p>}
      <button className="rb-btn sm" onClick={() => { robo.repair(id); subs.forEach(s => robo.repair(s.id)); }}><Icon n="wrench" size={16} />Replace with a new one</button>
    </div>
  );
}

function DeviceCard({ id, narrow }) {
  useRobo('project', 'view');
  const ui = useUi();
  const d = robo.dev(id);
  const [hl, setHl] = useState(null);
  const [name, setName] = useState(null);
  const focus = ui.focus;
  useEffect(() => { setHl(focus?.dev === id ? focus.pin || null : null); setName(null); }, [id, focus]);
  if (!d) return null;
  const def = MODULE[d.type];
  const isBoard = !!def.mcu, moving = isMovingKit(d.type);
  return (
    <div className="rb-card rb-insp">
      <div className="rb-insp-head">
        <Thumb type={d.type} props={d.props} />
        <div className="rb-insp-t">
          <span className="rb-eyebrow">{def.group}</span>
          <input className="rb-label-in" value={name ?? d.label} aria-label="Name of this part" onChange={e => setName(e.target.value)}
            onBlur={() => { if (name != null) { robo.setLabel(id, name); setName(null); } }}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(null); e.stopPropagation(); } }} />
          <span className="rb-mute rb-type">{def.name}</span>
        </div>
      </div>
      <div className="rb-acts">
        {isBoard && <button className="rb-btn sm rb-primary" onClick={() => { robo.showCode(id); ui.showTab('code', narrow); }}><Icon n="code" size={16} />Code</button>}
        <button className="rb-btn sm" onClick={() => robo.rotateDevice(id, 90)} title="Turn 90° (R)"><Icon n="rotate" size={16} />Turn</button>
        <button className="rb-btn sm" onClick={() => robo.duplicate(id)} title="Duplicate"><Icon n="copy" size={16} />Copy</button>
        {d.mount && <button className="rb-btn sm" onClick={() => robo.unmount(id)} title="Lift it off the breadboard">Unplug</button>}
        {moving && <button className={`rb-btn sm${robo.view.follow === id ? ' rb-on' : ''}`} aria-pressed={robo.view.follow === id} onClick={() => robo.follow(robo.view.follow === id ? null : id)}>Follow</button>}
        <button className="rb-btn sm rb-danger-ghost" onClick={() => robo.removeDevice(id)} title="Delete (Del)"><Icon n="trash" size={16} />Delete</button>
      </div>
      <Damage id={id} />
      <p className="rb-desc">{def.desc}</p>

      <Section title="Live readings"><LiveReadings id={id} />{def.kit && <SubDevices id={id} />}</Section>
      {ENV[d.type]?.length > 0 && <Section title={ENV_TITLE[def.group] || 'Conditions'}><EnvControls id={id} type={d.type} /></Section>}
      {def.edit?.length > 0 && (
        <Section title="Settings">
          <div className="rb-fields">
            {def.edit.map(e => <Control key={e.k} idp={`prop-${id}`} edit={e} value={d.props?.[e.k]} onChange={v => robo.setProp(id, e.k, v)} />)}
          </div>
        </Section>
      )}
      <Section title="Pins and wiring" right={<button className="rb-ib xs" onClick={() => ui.showPinout(d.type, d.props, hl)} aria-label="Open the full pinout" title="Full pinout"><Icon n="info" size={14} /></button>}>
        <PinList id={id} hl={hl} setHl={setHl} />
        <div className="rb-pinout"><Pinout module={d.type} props={d.props} compact highlight={hl ?? undefined} onPin={p => p && setHl(p.id)} /></div>
      </Section>
      <DeviceIssues id={id} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// wire

function WireEnd({ end }) {
  const d = robo.sim.devices.get(end.dev) || robo.dev(end.dev);
  const def = MODULE[d?.type];
  return (
    <button className="rb-end" onClick={() => robo.select({ kind: 'device', id: end.dev.split('/')[0] })}>
      <b>{d?.label || end.dev}</b><span>{def?.pinMap?.[end.pin]?.label || end.pin}</span>
    </button>
  );
}

// wire colours; with `auto` (the colour auto mode picked for this wire) an Auto choice comes first
function Swatches({ value, onPick, label, auto }) {
  return (
    <div className="rb-swatches" role="radiogroup" aria-label={label}>
      {auto && (
        <button role="radio" aria-checked={value === 'auto'} className={`rb-sw-auto${value === 'auto' ? ' on' : ''}`} onClick={() => onPick('auto')} title="Automatic: red for supply pins, black for ground, varied colours for signals">
          <i style={{ background: WIRE_HEX[auto] }} />Auto
        </button>
      )}
      {WIRE_COLORS.map(c => (
        <button key={c} role="radio" aria-checked={value === c} aria-label={c} title={c} className={`rb-sw${value === c ? ' on' : ''}`} style={{ background: WIRE_HEX[c] }} onClick={() => onPick(c)} />
      ))}
    </div>
  );
}

function WireCard({ id }) {
  useRobo('project', 'tick');
  const w = robo.wire(id);
  if (!w) return null;
  const net = robo.sim.netOf(w.a.dev, w.a.pin);
  const live = robo.sim.nets.find(n => n.id === net?.id);
  const others = (net?.pins || []).filter(p => !robo.sim.devices.get(p.dev)?.def?.wiring && !(p.dev === w.a.dev && p.pin === w.a.pin) && !(p.dev === w.b.dev && p.pin === w.b.pin) && !p.dev.includes('/'));
  const running = robo.running || robo.sim.time > 0;
  return (
    <div className="rb-card rb-insp">
      <span className="rb-eyebrow">Wire</span>
      <div className="rb-wire-ends"><WireEnd end={w.a} /><span className="rb-wire-line" style={{ background: WIRE_HEX[w.color] }} aria-hidden="true" /><WireEnd end={w.b} /></div>
      <Rows label="Net" rows={[
        ['Net', net?.name || '—'],
        ...(running && live && Number.isFinite(live.v) ? [['Voltage now', vText(live.v)]] : []),
        ...(others.length ? [['Also on this net', others.map(p => `${robo.sim.devices.get(p.dev)?.label || p.dev} ${MODULE[robo.sim.devices.get(p.dev)?.type]?.pinMap?.[p.pin]?.label || p.pin}`).join(', ')]] : []),
      ]} />
      <h3 className="rb-h3">Colour</h3>
      <Swatches label="Wire colour" value={w.color} onPick={c => robo.setWireColor(c, true)} />
      <p className="rb-mute rb-small">Red for +, black for GND, other colours for signals: it makes a real build much easier to check.</p>
      <div className="rb-acts"><button className="rb-btn sm rb-danger-ghost" onClick={() => robo.removeWire(id)}><Icon n="trash" size={16} />Delete wire</button></div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// nothing selected

function ToolCard() {
  useRobo('tool');
  const t = robo.tool;
  if (!t) return null;
  if (t.kind === 'wire') {
    const from = robo.pinInfo(t.from.dev, t.from.pin);
    return (
      <div className="rb-card rb-tool" role="status">
        <span className="rb-eyebrow">Wiring</span>
        <p>From <b>{from ? from.ref : t.from.pin}</b>. Click another pin to finish the wire. <kbd>Esc</kbd> cancels.</p>
        <Swatches label="Colour of this wire" value={robo.wirePinned ? t.color : 'auto'} auto={robo.wirePinned ? robo.autoWireColor(t.from.dev, t.from.pin) : t.color} onPick={c => robo.setWireColor(c)} />
        <button className="rb-btn sm" onClick={() => robo.cancelWire()}>Cancel</button>
      </div>
    );
  }
  const def = MODULE[t.type];
  return (
    <div className="rb-card rb-tool" role="status">
      <span className="rb-eyebrow">Placing</span>
      <div className="rb-tool-row"><Thumb type={t.type} props={t.props} size="s" /><b>{def?.name}</b></div>
      <p>Click the bench to put it down. Drop it on a breadboard to plug it in. <kbd>R</kbd> turns it, <kbd>Esc</kbd> stops.</p>
      <button className="rb-btn sm" onClick={() => robo.cancelTool()}>Stop placing</button>
    </div>
  );
}

function HoverCard() {
  useRobo('hover', 'tick');
  const h = robo.hoverPin;
  const info = h && robo.pinInfo(h.dev, h.pin);
  if (!info) return null;
  return (
    <div className="rb-card rb-hover" aria-live="polite">
      <span className="rb-eyebrow">Pin</span>
      <p><b>{info.ref}</b>{info.gpio && info.gpio !== info.label ? ` (${info.gpio})` : ''}{info.v != null ? ` · ${vText(info.v)}` : ''}</p>
      <p className="rb-mute rb-small">{info.net.length ? 'Wired to ' + info.net.map(n => n.ref).join(', ') : 'Not connected yet. Click it to start a wire.'}</p>
    </div>
  );
}

function Overview({ narrow }) {
  useRobo('project', 'events', 'compile');
  const ui = useUi();
  const p = robo.project;
  const boards = robo.boards;
  const list = issues();
  const { errors: designErrs, warnings: warns } = issueCounts(list);
  const codeErrs = codeErrorCount(robo.compiled), errs = designErrs + codeErrs;
  // a sketch that does not compile is fixed in the code, anything else in Checks
  const goTo = codeErrs && !designErrs ? 'code' : 'checks';
  const arm = p.devices.some(d => d.type.startsWith('arm_'));
  const objects = p.world?.objects || [];
  return (
    <div className="rb-card">
      <span className="rb-eyebrow">Your design</span>
      <h2 className="rb-ov-name">{p.name}</h2>
      <Rows label="Design summary" rows={[
        ['Parts', String(p.devices.length)], ['Wires', String(p.wires.length)],
        ['Boards', boards.length ? boards.map(b => b.label).join(', ') : 'none yet'],
      ]} />
      <button className={`rb-health ${errs ? 'bad' : warns ? 'warn' : 'ok'}`} onClick={() => { if (goTo === 'code' && boards[0]) robo.showCode(Object.keys(robo.compiled).find(id => robo.compiled[id]?.ok === false) || boards[0].id); ui.showTab(goTo, narrow); }}>
        <Icon n={errs ? 'error' : warns ? 'warn' : 'check'} size={16} />
        {errs || warns ? `${healthText(list, codeErrs)} — open ${goTo === 'code' ? 'the code' : 'Checks'}` : healthText(list)}
      </button>
      {boards.length > 0 && (
        <div className="rb-acts">
          {boards.map(b => <button key={b.id} className="rb-btn sm" onClick={() => { robo.showCode(b.id); ui.showTab('code', narrow); }}><Icon n="code" size={16} />{boards.length > 1 ? b.label : 'Edit the sketch'}</button>)}
        </div>
      )}
      {p.devices.length <= 1 && (
        <ol className="rb-steps">
          <li>Pick a module in the catalog, then click the bench to place it.</li>
          <li>Click a pin, then another pin, to run a wire between them.</li>
          <li>Write the sketch in the Code tab and press <b>Run</b>.</li>
          <li>Read Checks and Power: they tell you what would fail on the real bench.</li>
        </ol>
      )}
      {arm && (
        <Section title="Objects on the bench">
          <ul className="rb-objs">
            {objects.map(o => (
              <li key={o.id}><span className="rb-obj-sw" style={{ background: o.color }} aria-hidden="true" />{String(o.kind).replace(/^./, c => c.toUpperCase())} · {o.mass} g<button className="rb-ib xs" onClick={() => robo.removeWorldObject(o.id)} aria-label={`Remove the ${o.kind}`}><Icon n="close" size={14} /></button></li>
            ))}
          </ul>
          <div className="rb-acts">{['cube', 'ball', 'cylinder'].map(k => <button key={k} className="rb-btn sm" onClick={() => robo.addWorldObject(k)}><Icon n="plus" size={14} />{k}</button>)}</div>
        </Section>
      )}
    </div>
  );
}

// what the hands-on controls of a part are called: you use an input, a sensor senses, a motor carries a load
const ENV_TITLE = { Input: 'Use it', Sensors: 'What it senses', 'Servos & motors': 'Load on it' };

export default function Inspector({ narrow }) {
  useRobo('sel', 'mission', 'tool');
  const sel = robo.sel;
  const box = useRef(null);
  useEffect(() => { box.current?.scrollTo?.({ top: 0 }); }, [sel?.id]);
  return (
    <div className="rb-side-in" ref={box}>
      {robo.mission && <MissionCard narrow={narrow} />}
      <ToolCard />
      {sel?.kind === 'device' ? <DeviceCard key={sel.id} id={sel.id} narrow={narrow} /> : sel?.kind === 'wire' ? <WireCard id={sel.id} /> : (
        <>
          <HoverCard />
          <Overview narrow={narrow} />
        </>
      )}
    </div>
  );
}
