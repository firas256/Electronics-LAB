// Robotics Lab UI — the dock under the bench (a full-screen sheet on phones): the code workspace (area D, with its
// Serial Monitor and Plotter), Checks (design checks + what went wrong while running), Power (live rails and the
// power budget), the IR remote and the events log. Drag its top edge (or use the arrow keys on it) to resize; double-click
// it for the default size. It starts at 38 % of the centre column and never covers more than half of it, so the bench
// stays the main thing on screen; "Full height" gives the code the whole column on demand, and the fold button (or D)
// folds it down to its tab row.
import { useEffect, useRef, useState } from 'react';
import { robo, useRobo } from '../hooks.js';
import { CodeWorkspace } from './lazy.jsx';
import { REMOTE_KEYS } from '../../sim/devices/index.js';
import { fmtV, fmtA } from '../../shared/units.js';
import { liveRails, fmtSimTime, dockCss, dockDefault, DOCK, issueCounts, issueBadge, powerRows, supplyStatus, fmtF, humanize, moveIndex } from './logic.js';
import { issues, report, power as powerAnalysis } from './live.js';
import { useUi, useEvery } from './hooks.js';
import Icon from './icons.jsx';
import SheetGrip from './Sheet.jsx';

const TABS = [['code', 'Code', 'code'], ['checks', 'Checks', 'warn'], ['power', 'Power', 'bolt'], ['remote', 'IR remote', 'remote'], ['events', 'Events', 'list']];

const devName = id => (id ? robo.sim.devices.get(id)?.label || robo.dev(id?.split('/')[0])?.label || id : '');

// select the device an issue is about and point the inspector at its pin
function showIssue(ui, x, narrow) {
  if (!x.dev) return;
  const top = x.dev.split('/')[0];
  robo.select({ kind: 'device', id: top });
  ui.set({ focus: { dev: top, pin: x.pin || null, n: Date.now() }, ...(narrow ? { sheet: 'side' } : {}) });
}

// ---------------------------------------------------------------------------------------------------------------

const ICON = { error: 'error', warn: 'warn', info: 'info' };
function IssueItem({ x, onShow }) {
  return (
    <li className={`rb-issue ${x.level}`}>
      <Icon n={ICON[x.level] || 'info'} size={18} />
      <div className="rb-issue-b">
        <p className="rb-issue-m">
          {x.dev && <b>{devName(x.dev)}{x.pin ? ` · ${x.pin}` : ''}: </b>}{x.msg}{x.count > 1 ? <span className="rb-count">×{x.count}</span> : null}
        </p>
        {x.fix && <p className="rb-fix"><Icon n="bulb" size={14} />{x.fix}</p>}
      </div>
      <span className="rb-issue-src">{x.source === 'run' ? `while running${Number.isFinite(x.t) ? ' · ' + fmtSimTime(x.t) : ''}` : x.level === 'info' ? 'note' : 'design check'}</span>
      {x.dev && <button className="rb-btn sm" onClick={() => onShow(x)} aria-label={`Show ${devName(x.dev)}`}>Show</button>}
    </li>
  );
}

// Problems (errors, then warnings) first; info notes are listed apart and neutrally: they are never counted as
// problems (the badge, the side panel and the build sheet count the same way, logic.issueCounts)
function ChecksTab({ narrow }) {
  useRobo('project', 'events', 'compile', 'run');
  const ui = useUi();
  const list = issues();
  const c = issueCounts(list);
  const probs = list.filter(x => x.level === 'error' || x.level === 'warn'), notes = list.filter(x => x.level !== 'error' && x.level !== 'warn');
  const show = y => showIssue(ui, y, narrow);
  return (
    <div className={c.problems ? 'rb-pad' : ''}>
      {c.problems ? (
        <>
          <p className="rb-mute rb-small">{c.errors ? `${c.errors} problem${c.errors > 1 ? 's' : ''} would stop this robot working on a real bench.` : 'Nothing blocking, but read these warnings before you build it.'} Click Show to find the part.</p>
          <ul className="rb-issue-list" aria-label="Problems">{probs.map((x, i) => <IssueItem key={i} x={x} onShow={show} />)}</ul>
        </>
      ) : (
        <div className="rb-allgood">
          <Icon n="check" size={22} />
          <div><b>No problems found.</b><p>Every design check passes (power, grounds, pins, voltages, drivers and the code){robo.sim.time > 0 ? ' and nothing went wrong while it ran' : ''}.{robo.running ? '' : ' Press Run to see it working.'}</p></div>
        </div>
      )}
      {notes.length > 0 && (
        <div className={c.problems ? '' : 'rb-pad rb-notes-pad'}>
          <h3 className="rb-h3">Notes ({notes.length})</h3>
          <ul className="rb-issue-list" aria-label="Notes">{notes.map((x, i) => <IssueItem key={i} x={x} onShow={show} />)}</ul>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Bar({ v, max, warnAt = 0.8 }) {
  const f = max > 0 ? v / max : 0;
  return <span className={`rb-bar${f > 1 ? ' over' : f > warnAt ? ' hi' : ''}`} aria-hidden="true"><span style={{ width: `${Math.min(100, f * 100)}%` }} /></span>;
}

function PowerTab() {
  useRobo('project', 'run');
  useEvery(500, robo.running);
  const rails = liveRails(robo.sim);
  const rep = report();
  const power = powerRows(rep?.power || [], powerAnalysis());
  const found = issues();
  const live = robo.running || robo.sim.time > 0;
  return (
    <div className="rb-pad rb-power">
      <section>
        <h3 className="rb-h3">Supplies and rails {live ? 'now' : '(press Run for live values)'}</h3>
        {rails.length ? (
          <table className="rb-table">
            <thead><tr><th scope="col">Source</th><th scope="col">Voltage</th><th scope="col">Current</th><th scope="col">Load</th></tr></thead>
            <tbody>
              {rails.map(r => (
                <tr key={r.dev}>
                  <td><button className="rb-link" onClick={() => robo.select({ kind: 'device', id: r.dev })}>{r.label}</button><small>{r.note}</small></td>
                  <td className="rb-mono">{live ? fmtV(r.v) : '—'}</td>
                  <td className="rb-mono">{live && r.i != null ? fmtA(r.i) : '—'}{r.imax ? <small> of {fmtA(r.imax)}</small> : null}</td>
                  <td>{live && r.imax && r.i != null ? <Bar v={r.i} max={r.imax} /> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="rb-mute">No supply in the design yet. A board's USB cable, a battery or a power supply will show here.</p>}
      </section>
      <section>
        <h3 className="rb-h3">Power budget</h3>
        {power.length ? (
          <ul className="rb-budget">
            {power.map((p, i) => { const st = supplyStatus(p, found); return (
              <li key={i} className={st.tone}>
                <div className="rb-budget-h">
                  <b>{p.source}</b><span className="rb-mono">{fmtV(p.v)}</span>
                  <span className={`rb-tag ${st.tone}`}>{st.text}</span>
                </div>
                <div className="rb-budget-bars">
                  <span>Typical {fmtA(p.typA)}</span><Bar v={p.typA} max={p.ratingA} />
                  {p.peakA != null && <><span title="A realistic surge: motors starting together, one servo stalling while the others strain">Peak {fmtA(p.peakA)}</span><Bar v={p.peakA} max={p.ratingA} warnAt={0.9} /></>}
                  <span>Worst case {fmtA(p.worstA)}</span><Bar v={p.worstA} max={p.ratingA} warnAt={0.9} />
                  <span className="rb-mute">Rating {fmtA(p.ratingA)}{p.bulkF ? ` · capacitor on rail ${fmtF(p.bulkF)}` : ''}{p.batteryLife ? ` · battery lasts about ${p.batteryLife}` : ''}</span>
                </div>
                {p.loads?.length > 0 && <p className="rb-small rb-mute">{p.loads.map(l => `${l.label} ${fmtA(l.typA)} (up to ${fmtA(l.worstA)})`).join(' · ')}</p>}
                {p.note && <p className="rb-small rb-mute">{humanize(p.note)}</p>}
              </li>
            ); })}
          </ul>
        ) : <p className="rb-mute">Nothing draws power yet.</p>}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function RemoteTab() {
  useRobo('project', 'run');
  const [last, setLast] = useState(null);
  const [n, setN] = useState(0);
  const receivers = robo.project.devices.filter(d => d.type === 'ir_receiver');
  const press = key => { robo.remoteKey(key); setLast(key); setN(x => x + 1); };
  const onKey = e => {
    const k = REMOTE_KEYS.find(r => r.key === e.key);
    if (k && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); press(k.key); }
  };
  return (
    <div className="rb-pad rb-remote-tab">
      <div className="rb-remote" role="group" aria-label="IR remote control (21 keys)" onKeyDown={onKey}>
        {n > 0 && <span className="rb-remote-led" aria-hidden="true" key={n} />}
        <div className="rb-remote-keys">
          {REMOTE_KEYS.map(k => (
            <button key={k.key} className={`rb-rkey${/^\d$/.test(k.key) ? ' num' : /CH|VOL|EQ/.test(k.key) ? ' fn' : ''}`} onClick={() => press(k.key)} aria-label={`Remote key ${k.key}`}>
              {k.key === 'PREV' ? '⏮' : k.key === 'NEXT' ? '⏭' : k.key === 'PLAY' ? '⏯' : k.key}
            </button>
          ))}
        </div>
      </div>
      <div className="rb-remote-info">
        <h3 className="rb-h3">21-key NEC remote</h3>
        {receivers.length ? (
          <p>Each press sends the key's NEC code (address 0x00) to {receivers.map(r => r.label).join(', ')}. Read it in your sketch with the IRremote library: <code>IrReceiver.decodedIRData.command</code>.</p>
        ) : (
          <p>There is no IR receiver in this design, so nothing hears the remote. <button className="rb-link" onClick={() => robo.pick('ir_receiver')}>Add an IR receiver (VS1838B)</button></p>
        )}
        {!robo.running && receivers.length > 0 && <p className="rb-mute">Press Run first: the receiver only decodes while the simulation runs.</p>}
        {last && <p className="rb-mono">Last key: {last} (command 0x{REMOTE_KEYS.find(r => r.key === last).command.toString(16).toUpperCase().padStart(2, '0')})</p>}
        <p className="rb-mute rb-small">Tip: with the remote focused, the number keys of your keyboard press its keys.</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function EventsTab({ narrow }) {
  useRobo('events', 'run');
  const ui = useUi();
  const [lv, setLv] = useState('all');
  const ev = robo.events.filter(e => lv === 'all' || e.level === lv).slice().reverse();
  return (
    <div className="rb-pad">
      <div className="rb-chips" role="group" aria-label="Show">
        {[['all', 'All'], ['error', 'Errors'], ['warn', 'Warnings'], ['info', 'Info']].map(([k, t]) => (
          <button key={k} className={`rb-chip${lv === k ? ' on' : ''}`} aria-pressed={lv === k} onClick={() => setLv(k)}>{t}</button>
        ))}
      </div>
      {ev.length ? (
        <ol className="rb-events">
          {ev.map((e, i) => (
            <li key={i} className={e.level}>
              <span className="rb-mono rb-ev-t">{fmtSimTime(e.t)}</span>
              <Icon n={e.level === 'error' ? 'error' : e.level === 'warn' ? 'warn' : 'info'} size={16} />
              <div>
                <p>{e.dev && <b>{devName(e.dev)}: </b>}{e.msg}{e.count > 1 ? <span className="rb-count">×{e.count}</span> : null}</p>
                {e.fix && <p className="rb-fix"><Icon n="bulb" size={14} />{e.fix}</p>}
              </div>
              {e.dev && <button className="rb-btn sm" onClick={() => showIssue(ui, e, narrow)}>Show</button>}
            </li>
          ))}
        </ol>
      ) : <p className="rb-mute rb-empty">{robo.sim.time > 0 ? 'Nothing to report.' : 'Events appear here while the simulation runs: boards starting, resets, brownouts, damage.'}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Badge({ tab }) {
  useRobo('events', 'project', 'compile');
  if (tab === 'checks') {
    const b = issueBadge(issues());
    return b ? <span className={`rb-badge ${b.tone}`} aria-label={`${b.n} ${b.tone === 'bad' ? 'problem' : 'warning'}${b.n > 1 ? 's' : ''}`}>{b.n}</span> : null;
  }
  if (tab === 'events') {
    const n = robo.events.filter(x => x.level === 'error').length;
    return n ? <span className="rb-badge bad" aria-label={`${n} error${n > 1 ? 's' : ''}`}>{n}</span> : null;
  }
  return null;
}

export default function Dock({ narrow, phoneSize }) {
  const ui = useUi();
  const el = useRef(null);
  const tabs = useRef(null);
  const tab = ui.dockTab, open = phoneSize ? ui.sheet === 'dock' : ui.dockOpen;
  const max = open && !phoneSize && ui.dockMax;
  const [seen, setSeen] = useState(() => new Set([tab]));
  useEffect(() => { setSeen(s => (s.has(tab) ? s : new Set([...s, tab]))); }, [tab]);

  const total = () => el.current?.parentElement?.getBoundingClientRect().height || innerHeight;
  const height = () => el.current?.getBoundingClientRect().height || 0;
  const drag = e => {
    if (phoneSize || e.button !== 0) return;
    e.preventDefault();
    const y0 = e.clientY, h0 = height(), T = total();
    const move = ev => ui.resizeDock(h0 + (y0 - ev.clientY), T);
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.classList.remove('rb-resizing'); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
    document.body.classList.add('rb-resizing');
  };
  const sepKey = e => {
    const step = e.shiftKey ? 80 : 24;
    const to = { ArrowUp: height() + step, ArrowDown: height() - step, Home: 0, End: 1e5 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    ui.resizeDock(to, total());
  };
  // ← → move between the tabs (and wrap), Home / End go to the first and the last
  const tabKey = e => {
    if (e.target.getAttribute?.('role') !== 'tab') return;     // not the fold / full-height buttons beside the tabs
    const j = moveIndex(e.key, TABS.findIndex(t => t[0] === tab), TABS.length, { wrap: true });
    if (j == null) return;
    e.preventDefault();
    ui.set({ dockTab: TABS[j][0], dockOpen: true });
    tabs.current?.querySelectorAll('[role="tab"]')[j]?.focus();
  };
  const pick = t => (open && t === tab && !phoneSize ? ui.toggleDock(false) : ui.set({ dockTab: t, dockOpen: true }));
  const share = Math.round((ui.dockF ?? dockDefault(el.current?.parentElement?.getBoundingClientRect().height || innerHeight - 56)) * 100);

  return (
    <section ref={el} className={`rb-dock${open ? '' : ' shut'}${phoneSize ? ' sheet' : ''}${max ? ' max' : ''}`} style={!phoneSize && open && !max ? { height: dockCss(ui.dockF) } : undefined} aria-label="Code, checks and power">
      {phoneSize && open && <SheetGrip sheet={el} kind="dock" label="the code and checks panel" />}
      {!phoneSize && open && !max && (
        <div className="rb-grip" role="separator" aria-orientation="horizontal" aria-label="Resize the panel (double-click for the default size)"
          aria-valuemin={0} aria-valuemax={DOCK.max * 100} aria-valuenow={share} aria-valuetext={`${share} % of the height`}
          tabIndex={0} onPointerDown={drag} onKeyDown={sepKey} onDoubleClick={() => ui.set({ dockF: null })} title="Drag to resize · double-click for the default size" />
      )}
      <div className="rb-dock-tabs" role="tablist" aria-label="Panels" ref={tabs} onKeyDown={tabKey}>
        {TABS.map(([k, t, icon]) => (
          <button key={k} role="tab" id={`rb-tab-${k}`} aria-selected={tab === k} aria-controls={`rb-panel-${k}`} tabIndex={tab === k ? 0 : -1}
            className={`rb-tab${tab === k && open ? ' on' : ''}`} onClick={() => pick(k)}>
            <Icon n={icon} size={16} /><span>{t}</span><Badge tab={k} />
          </button>
        ))}
        <span className="rb-dock-sp" />
        {phoneSize
          ? <button className="rb-ib" onClick={() => ui.set({ sheet: null })} aria-label="Close the panel"><Icon n="close" /></button>
          : (
            <span className="rb-dock-acts">
              <button className={`rb-ib${max ? ' on' : ''}`} onClick={() => ui.toggleDockMax()} aria-pressed={max} aria-label="Full height" title={max ? 'Back to the bench (Shift+D)' : 'Full height (Shift+D)'}><Icon n={max ? 'restore' : 'maximize'} /></button>
              <button className="rb-ib" onClick={() => ui.toggleDock()} aria-expanded={open} aria-label={open ? 'Fold the panel down' : 'Open the panel'} title={open ? 'Fold the panel down (D)' : 'Open the panel (D)'}><Icon n={open ? 'down' : 'up'} /></button>
            </span>
          )}
      </div>
      {TABS.map(([k]) => (seen.has(k) || k === tab) && (
        <div key={k} id={`rb-panel-${k}`} role="tabpanel" aria-labelledby={`rb-tab-${k}`} className={`rb-panel rb-panel-${k}`} hidden={!open || tab !== k}>
          {k === 'code' ? <CodeWorkspace /> : !open || tab !== k ? null : k === 'checks' ? <ChecksTab narrow={narrow} /> : k === 'power' ? <PowerTab /> : k === 'remote' ? <RemoteTab /> : <EventsTab narrow={narrow} />}
        </div>
      ))}
    </section>
  );
}
