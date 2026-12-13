// Mechanics Lab — the inspector: what the selected part or link is, its live readings, its drive controls, the
// ratio chain from the drive to it, what it meshes with, its options and its problems.
import { useState } from 'react';
import { PARTS, LINKS, MOTORS, HAND, WALL, propsOf } from '../engine/index.js';
import { liveRows } from './store.js';
import { optionLabel, sig, ROT_TYPES } from './logic.js';
import Icon from './icons.jsx';
import Plot from './Plot.jsx';
import { useLab } from './hooks.js';

function Live({ lab, id }) {
  useLab(lab, 'tick');
  const rows = liveRows(lab.sim, id), s = lab.sim.state(id);
  if (!rows.length) return <p className="mech-mute">Not connected to anything yet, so it can't move.</p>;
  return (
    <>
      <dl className="mech-live">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {s?.stalled && <p className="mech-bad"><Icon n="warn" size={14} /> Stalled: the load is more than this drive can turn.</p>}
      {s?.stop && <p className="mech-warn"><Icon n="info" size={14} /> {s.stop}.</p>}
    </>
  );
}

// live controls of a motor or hand crank (they change the running simulation, not the saved design)
function Drive({ lab, id }) {
  useLab(lab, 'tick');
  const d = lab.sim.drives.find(x => x.id === id);
  if (!d) return <p className="mech-mute">It has no axle to drive yet.</p>;
  const m = MOTORS[d.model];
  const set = (k, v) => lab.setDrive(id, k, v);
  const volts = m ? [...new Set([m.vmin, m.vn, m.vmax, ...PARTS.motor.edit.find(e => e.key === 'volts').options])].filter(v => v >= m.vmin && v <= m.vmax).sort((a, b) => a - b) : [];
  const rpms = d.kind === 'hand' ? PARTS.handcrank.edit[0].options : PARTS.motor.edit.find(e => e.key === 'rpm').options.filter(r => r <= (m?.rpmMax ?? HAND.rpmMax));
  return (
    <div className="mech-drive">
      <div className="mech-seg" role="group" aria-label="Power">
        <button className={d.on && !d.brake ? 'on' : ''} onClick={() => { set('on', true); set('brake', false); }}>Run</button>
        <button className={!d.on && !d.brake ? 'on' : ''} onClick={() => { set('on', false); set('brake', false); }}>Off</button>
        {d.type === 'motor' && <button className={d.brake ? 'on' : ''} onClick={() => { set('on', false); set('brake', true); }} title="Short the motor: it resists turning">Brake</button>}
      </div>
      <div className="mech-seg" role="group" aria-label="Direction">
        <button className={d.dir > 0 ? 'on' : ''} onClick={() => set('dir', 1)}>↺ CCW</button>
        <button className={d.dir < 0 ? 'on' : ''} onClick={() => set('dir', -1)}>↻ CW</button>
      </div>
      {d.kind === 'dc' && (
        <label className="mech-field">Supply
          <select value={d.volts} onChange={e => set('volts', +e.target.value)}>{volts.map(v => <option key={v} value={v}>{v} V{v === m.vn ? ' (rated)' : ''}</option>)}</select>
        </label>
      )}
      {d.kind !== 'dc' && (
        <label className="mech-field">Speed
          <select value={d.rpm} onChange={e => set('rpm', +e.target.value)}>{rpms.map(v => <option key={v} value={v}>{v} rpm</option>)}</select>
        </label>
      )}
      <p className="mech-note">{d.kind === 'hand' ? `Your hand turns it steadily; above ${HAND.limit} N·m it is too hard to turn.` : m.desc} These controls change the running test, not the saved design.</p>
    </div>
  );
}

function Chain({ lab, id }) {
  useLab(lab, 'tick');
  const x = lab.sim.explain(id);
  const items = x.text.split(' → ');
  return (
    <div className="mech-chain">
      {x.steps.length || items.length > 1 ? (
        <ol>{items.map((t, k) => <li key={k} className={k === 0 ? 'mech-chain-in' : k === items.length - 1 ? 'mech-chain-out' : ''}>{t}</li>)}</ol>
      ) : <p className="mech-mute">{x.text}</p>}
      {Number.isFinite(x.efficiency) && x.steps.length > 0 && <p className="mech-note">Efficiency from the drive to here: {Math.round(x.efficiency * 100)}% (each mesh, belt or thread loses a little to friction).</p>}
    </div>
  );
}

function Options({ lab, id, fixed }) {
  const p = lab.part(id), l = lab.link(id);
  const [len, setLen] = useState('');
  if (fixed) return <p className="mech-note">This part belongs to the mission, so its settings are fixed.</p>;
  if (l) {
    const q = { ...(LINKS[l.type].props || {}), ...(l.props || {}) };
    if (l.type === 'belt') return <OptRow label="Run" value={!!q.crossed} options={[false, true]} fmt={v => (v ? 'Crossed (reverses)' : 'Open')} onPick={v => lab.editProp(id, 'crossed', v)} />;
    if (l.type === 'rod') {
      return (
        <form className="mech-field" onSubmit={e => { e.preventDefault(); const v = parseFloat(len); lab.editProp(id, 'len', Number.isFinite(v) && v > 0 ? v : null); setLen(''); }}>
          Length (centre to centre)
          <span className="mech-inline">
            <input inputMode="decimal" value={len} onChange={e => setLen(e.target.value)} placeholder={q.len ? `${q.len} mm` : `${sig(lab.sim.linkPose(id)?.len ?? 0, 3)} mm (fits as placed)`} aria-label="Rod length in mm" />
            <button className="mech-btn">Set</button>
            {q.len != null && <button type="button" className="mech-btn ghost" onClick={() => lab.editProp(id, 'len', null)}>Fit</button>}
          </span>
        </form>
      );
    }
    return null;
  }
  const def = PARTS[p.type], q = propsOf(p);
  return (
    <div className="mech-opts">
      {p.type === 'axle' && <OptRow label="Direction" value={p.axis || 'z'} options={['z', 'x', 'y']} fmt={v => ({ z: 'Through the wall', x: 'Along x', y: 'Along y' })[v]} onPick={v => lab.setAxis(id, v)} />}
      {def.edit.map(e => <OptRow key={e.key} label={e.label} value={q[e.key]} options={e.key === 'volts' ? [null, ...e.options] : e.options} fmt={v => optionLabel(e, v)} onPick={v => lab.editProp(id, e.key, v)} />)}
    </div>
  );
}
function OptRow({ label, value, options, fmt, onPick }) {
  return (
    <div className="mech-opt">
      <span className="mech-opt-l">{label}</span>
      <div className="mech-chips">{options.map(o => <button key={String(o)} className={`mech-chip ${String(o) === String(value) ? 'on' : ''}`} onClick={() => onPick(o)}>{fmt(o)}</button>)}</div>
    </div>
  );
}

export default function Inspector({ lab }) {
  useLab(lab, 'ui', 'design');
  const id = lab.sel, p = lab.part(id), l = lab.link(id);
  if (!p && !l) {
    return (
      <div className="mech-empty">
        <Icon n="gauge" size={28} />
        <p>Click a part on the wall to see its speed, torque and the gear ratios that drive it.</p>
        <p className="mech-mute">Drag a part to move it. Drag empty space to turn the view.</p>
      </div>
    );
  }
  const fixed = lab.isFixed(id);
  const def = p ? PARTS[p.type] : LINKS[l.type];
  const meshes = lab.sim.analysis.meshes.filter(m => m.a === id || m.b === id || m.link === id);
  const probs = lab.problems.filter(x => x.parts.includes(id));
  const belt = l ? lab.beltInfo(id) : null;
  const isDrive = p && (p.type === 'motor' || p.type === 'handcrank');
  return (
    <div className="mech-insp">
      <div className="mech-insp-head">
        <span className="mech-id">{id}</span>
        <h2>{lab.title(id)}</h2>
        {fixed && <span className="mech-badge">Mission part</span>}
      </div>
      <p className="mech-desc">{def.desc.replace(/`/g, '')}</p>

      {p && <section><h3>Now</h3><Live lab={lab} id={id} /></section>}
      {isDrive && <section><h3>Drive</h3><Drive lab={lab} id={id} /></section>}
      {p && p.type !== 'motor' && <section><h3>How it is driven</h3><Chain lab={lab} id={id} /></section>}
      {meshes.length > 0 && (
        <section><h3>Connected to</h3>
          <ul className="mech-meshes">
            {meshes.map((m, k) => {
              const other = m.link === id ? `${m.a} ↔ ${m.b}` : m.a === id ? m.b : m.a;
              const ratio = Number.isFinite(m.ratio) && m.ratio !== 0 ? (m.a === id ? m.ratio : 1 / m.ratio) : null;
              const turns = ratio !== null && m.link !== id && ['spur', 'bevel', 'worm', 'belt', 'chain'].includes(m.kind);
              return <li key={k}><button onClick={() => lab.select(m.link === id ? m.a : other)}>{other}</button><span>{m.kind}{m.link && m.link !== id ? ` (${m.link})` : ''}{turns ? ` · turns ×${sig(Math.abs(ratio), 3)} as fast` : ''}{m.selfLocking ? ' · self-locking' : ''}</span></li>;
            })}
          </ul>
        </section>
      )}
      {belt && (
        <section><h3>Length</h3>
          <p className="mech-note">{l.type === 'belt'
            ? `Needs about ${sig(belt.fit?.need ?? belt.need, 4)} mm. Fitted: a ${belt.have ?? belt.fit?.length} mm stock belt.`
            : `Needs about ${sig(belt.fit?.need ?? belt.need, 3)} links. Fitted: ${belt.have ?? belt.fit?.length} links.`}</p>
        </section>
      )}
      <section><h3>Settings</h3><Options key={id} lab={lab} id={id} fixed={fixed} /></section>
      {p && !fixed && (
        <section><h3>Place</h3>
          <div className="mech-place">
            <span>Hole ({p.at.i}, {p.at.j})</span>
            <span className="mech-inline">Layer
              <button className="mech-ib sm" onClick={() => lab.nudgeLayer(id, -1)} disabled={p.at.layer <= 0} aria-label="Move one layer in" title="Move in (Shift+[)"><Icon n="down" size={14} /></button>
              <b>{p.at.layer}</b>
              <button className="mech-ib sm" onClick={() => lab.nudgeLayer(id, 1)} disabled={p.at.layer >= WALL.layers - 1} aria-label="Move one layer out" title="Move out (Shift+])"><Icon n="up" size={14} /></button>
            </span>
          </div>
        </section>
      )}
      {probs.length > 0 && (
        <section><h3>Problems</h3>
          {probs.map((x, k) => <div key={k} className={`mech-prob ${x.level}`}><Icon n={x.level === 'error' ? 'warn' : 'info'} size={14} /><div><b>{x.msg}</b>{x.fix && <span>{x.fix}</span>}</div></div>)}
        </section>
      )}
      {p && <section><h3>Over time</h3><Plot lab={lab} id={id} /></section>}
      {!fixed && (
        <div className="mech-actions">
          {p && (p.type === 'axle' || ROT_TYPES.has(p.type)) && <button className="mech-btn" onClick={() => lab.rotate(id)}><Icon n="rotate" size={16} /> {p.type === 'axle' ? 'Turn axle' : 'Turn 90°'} <kbd>R</kbd></button>}
          <button className="mech-btn" onClick={() => lab.camera('focus')}><Icon n="focus" size={16} /> Zoom to it</button>
          <button className="mech-btn danger" onClick={() => lab.remove(id)}><Icon n="trash" size={16} /> Remove <kbd>Del</kbd></button>
        </div>
      )}
      {fixed && <div className="mech-actions"><button className="mech-btn" onClick={() => lab.camera('focus')}><Icon n="focus" size={16} /> Zoom to it</button></div>}
    </div>
  );
}
