import { useEffect, useRef, useState } from 'react';
import { useGame, game } from './hooks.js';
import { PARTS, pinsOf, displayName, fmtR, fmtC, fmt } from '../sim/parts.js';
import { holeName } from '../sim/sim.js';
import { WIRECOL } from '../sim/look.js';
import { LEVELS } from '../sim/levels.js';
import { needStatus } from '../game/missions.js';
import { Thumb } from './Catalog.jsx';
import { I, Stars } from './icons.jsx';
import { Pinout, PinoutModal, usePinout } from '../shared/pinout/index.js';

const valText = (k, v) => (k === 'R' ? fmtR(v) : k === 'C' ? fmtC(v) : k === 'L' ? fmt(v, 'H').replace(' ', '') : String(v));

// ---------- inspector ----------
// The selected part's pinout. Pointing at a pin lights its hole on the board; pointing at the part's hole on the
// board lights the pin here.
function PartPinout({ c }) {
  useGame('pin');
  const [open, setOpen] = useState(false), [gen, setGen] = useState(0), card = useRef(null);
  const part = { type: c.type, props: c.props };
  const po = usePinout({ part });
  useEffect(() => () => game.highlightPin(null), [c]);
  // the card stays on top while the drawer turns see-through (ElectronicsApp); a tap beside it drops the tapped pin
  useEffect(() => { game.pinCard = card.current; const off = game.subscribe('pinreset', () => setGen(n => n + 1)); return () => { off(); if (game.pinCard === card.current) game.pinCard = null; }; }, []);
  const hh = game.hoverHole, at = hh ? pinsOf(c).findIndex(p => p.x === hh.x && p.y === hh.y) : -1;
  const hl = at >= 0 ? po?.pins.find(p => p.index === at)?.id : undefined;
  return (
    <div className="po-insp" ref={card}>
      <Pinout key={gen} pinout={po} part={part} compact legend={false} highlight={hl} onPin={p => game.highlightPin(c, p)} />
      {game.pinPeek && <p className="po-peek-note">The lit hole shows on the board. Tap or click beside this card to bring the panel back.</p>}
      <button className="btn po-open" onClick={() => setOpen(true)}>Open pinout &amp; schematic</button>
      {open && <PinoutModal part={part} onClose={() => setOpen(false)} />}
    </div>
  );
}

function Inspector() {
  useGame('ui', 'tick');
  const c = game.sel, sim = game.sim;
  if (!c || !sim.comps.includes(c)) return null;
  const def = PARTS[c.type];
  let rows = [];
  if (!c.burned && c._d && (c._d.length || c.type === 'testpoint') && def.info) { try { rows = def.info(c, sim); } catch { rows = []; } }
  const names = def.pinNamesOf(c);
  if (c.type !== 'wire' && c.type !== 'testpoint' && !def.chip && names.length && def.kind !== 'float') rows.push(['Pins', pinsOf(c).map((p, i) => `${names[i]}→${holeName(p.x, p.y).replace(/ \(.*\)/, '')}`).join('  ')]);
  const canEdit = !c.locked && def.edit;
  const choices = c.locked ? [] : game.labelChoices(c);
  return (
    <section className="card insp" aria-label="Selected part">
      <div className="tagline">
        <span className="eyebrow">Selected</span>
        {c.label && c.type !== 'wire' && <span className="tag">{c.tag && c.tag !== c.label ? `${c.tag} · ${c.label}` : c.label}</span>}
        {c.locked && <span className="tag dim">fixed</span>}
        <button className="icon-btn sm" onClick={() => game.select(null)} aria-label="Deselect">{I.close}</button>
      </div>
      <h2>{c.type === 'wire' ? 'Jumper wire' : displayName(c)}</h2>
      <p className="desc">{def.desc}</p>
      {c.burned && <div className="burn"><b>Burned out:</b> {c.why || 'destroyed'}</div>}
      {rows.length > 0 && <dl className="rows">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {canEdit && def.edit.map(ed => ed.range ? (
        <label key={ed.k} className="field">{ed.label} <b>{ed.f(c.props[ed.k])}</b>
          <input type="range" min={ed.range[0]} max={ed.range[1]} step={ed.range[2]} value={c.props[ed.k]} onChange={e => game.editProp(c, ed.k, +e.target.value, true)} />
        </label>
      ) : (
        <label key={ed.k} className="field">{ed.label}
          <select value={String(c.props[ed.k])} onChange={e => game.editProp(c, ed.k, e.target.value)}>
            {ed.opts.map(o => <option key={o} value={String(o)}>{ed.f ? ed.f(o) : o}</option>)}
          </select>
        </label>
      ))}
      {c.type === 'wire' && !c.locked && (
        <div className="swatches big">{Object.keys(WIRECOL).map(k => <button key={k} className={`sw${k === c.props.color ? ' on' : ''}`} style={{ background: WIRECOL[k] }} aria-label={`${k} wire`} onClick={() => game.setWireColor(k, true)} />)}</div>
      )}
      {choices.length > 1 && (
        <label className="field">Mission role
          <select value={c.label} onChange={e => game.relabel(c, e.target.value)}>
            {choices.map(ch => <option key={ch.label} value={ch.label}>{ch.tag && ch.tag !== ch.label ? `${ch.tag} (${ch.label})` : ch.label}{ch.note ? ` · ${ch.note}` : ''}</option>)}
          </select>
        </label>
      )}
      {def.interact === 'knob' && (
        <label className="field">Knob <b>{Math.round((c.state.pos ?? 0.5) * 100)}%</b>
          <input type="range" min="0" max="1" step="0.001" value={c.state.pos ?? 0.5} onChange={e => game.setKnob(c, +e.target.value)} />
        </label>
      )}
      {def.interact === 'press' && (
        <label className="check"><input type="checkbox" checked={!!c.state.pressed} onChange={e => game.setHeld(c, e.target.checked)} /> Hold the button down</label>
      )}
      {c.type !== 'wire' && <PartPinout key={c.id} c={c} />}
      <div className="acts">
        {!c.locked && def.kind === 'fixed' && <button className="btn" onClick={() => game.rotateComp(c)}>{I.rotate} Rotate <kbd>R</kbd></button>}
        {!c.locked && def.kind !== 'fixed' && c.type !== 'wire' && <button className="btn" onClick={() => game.flipComp(c)}>{I.flip} Flip <kbd>F</kbd></button>}
        {!c.locked && <button className="btn" onClick={() => game.removeComp(c)}>{I.trash} {c.burned ? 'Replace' : 'Remove'} <kbd>Del</kbd></button>}
      </div>
    </section>
  );
}

// ---------- mission ----------
function needLabel(it) {
  const def = PARTS[it.type];
  if (it.type === 'wire') return 'Jumper wires';
  const c = { type: it.type, props: { ...(def.props || {}), ...it.props }, state: {} };
  if (it.choose) return def.name;
  return it.type === 'resistor' ? `Resistor ${fmtR(it.props.R)}` : displayName(c);
}
function PartsNeeded({ L }) {
  const st = needStatus(L.need, game.sim.comps);
  const pre = (L.pre || []).filter(p => p.type !== 'wire' && p.type !== 'testpoint');
  return (
    <div className="need">
      <h3>Parts needed</h3>
      <ul>
        {L.need.map((it, i) => {
          const s = st[i], armed = game.tool && game.tool.type === it.type && (it.label ? game.tool.label === it.label : JSON.stringify(game.tool.props) === JSON.stringify(it.props));
          const pick = props => game.pickEntry({ type: it.type, props: props || it.props, name: needLabel(it) }, it.n === 1 || it.label ? { label: it.label, tag: it.tag } : {});
          return (
            <li key={i} className={`${s.ok ? 'ok' : ''}${armed ? ' armed' : ''}`}>
              <button className="need-main" onClick={() => pick()} title="Pick it up">
                <Thumb type={it.type} props={it.type === 'wire' ? { color: game.wireColor } : it.props} size="s" />
                <span className="need-txt">
                  <span className="nm">{it.n > 1 && <b>{it.n}× </b>}{needLabel(it)}{it.label && <span className="tag">{it.tag && it.tag !== it.label ? it.tag : it.label}</span>}</span>
                  {it.note && <span className="vl">{it.note}</span>}
                </span>
                <span className="have">{it.type === 'wire' ? (s.have ? `${s.have} placed` : '') : s.ok ? I.check : `${s.have}/${it.n}`}</span>
              </button>
              {it.choose && (
                <div className="quick">
                  {it.choose.opts.map(v => <button key={v} className="chip" onClick={() => pick({ ...it.props, [it.choose.k]: v })}>{valText(it.choose.k, v)}</button>)}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {pre.length > 0 && <p className="pre">Already on the board: {pre.map(p => `${p.label ? p.label + ' ' : ''}${PARTS[p.type].name}`).join(', ')}.</p>}
      <p className="pre">Any other part from the catalog works too.</p>
    </div>
  );
}
function Mission() {
  useGame('ui', 'tick');
  const L = game.level;
  if (!L) return null;
  if (L.sandbox) return <Sandbox />;
  const best = game.progress[L.id] || 0, res = game.result;
  let live = [];
  try { live = L.live ? L.live(game.sim) || [] : []; } catch { live = []; }
  return (
    <section className="card mission" aria-label="Mission">
      <div className="tagline"><span className="eyebrow">{L.chapter} · Mission {game.li + 1} of {LEVELS.length}</span>{best > 0 && <Stars n={best} size={14} />}</div>
      <h2>{L.title}</h2>
      <p className="brief">{L.brief}</p>
      <PartsNeeded L={L} />
      <h3>Goals</h3>
      <ul className="goals">{L.goals.map((g, i) => <li key={i}><span className={`gdot${live[i] === true ? ' ok' : ''}`} />{g}</li>)}</ul>
      <button className="btn primary wide" onClick={() => game.runTest()} disabled={game.testing}>{game.testing ? game.testText : 'Run the test'}</button>
      {res && (
        <>
          <ul className="results">{res.lines.map((l, i) => <li key={i} className={l.ok === true ? 'ok' : l.ok === false ? 'bad' : 'nt'}><span>{l.ok === true ? '✓' : l.ok === false ? '✗' : '·'}</span><span>{l.msg}</span></li>)}</ul>
          <div className={`verdict ${res.pass ? 'pass' : 'fail'}`}>{res.pass ? 'The circuit works.' : 'Not yet. Check the failed lines above.'}</div>
        </>
      )}
      {game.hints > 0 && <div className="hints">{L.hints.slice(0, game.hints).map((t, i) => <p key={i} className="hint">{I.bulb}<span>{t}</span></p>)}</div>}
      <div className="row2">
        {game.hints < L.hints.length && <button className="btn" onClick={() => game.showHint()}>Hint {game.hints + 1} of {L.hints.length}</button>}
        <button className={`btn ghost${game.resetArmed ? ' warn' : ''}`} onClick={() => game.resetLevel()}>{game.resetArmed ? 'Click again to reset' : 'Reset level'}</button>
      </div>
      <details className="learn" open={best > 0}><summary>The physics behind it</summary><p>{L.learn}</p></details>
    </section>
  );
}

function Sandbox() {
  useGame('ui');
  const [name, setName] = useState('');
  useEffect(() => { game.refreshDesigns(); }, []);
  return (
    <section className="card mission" aria-label="Sandbox">
      <div className="tagline"><span className="eyebrow">Free build</span></div>
      <h2>Sandbox</h2>
      <p className="brief">{game.level.brief}</p>
      <h3>Save this board</h3>
      <form className="save" onSubmit={e => { e.preventDefault(); const n = name.trim(); if (n) { game.saveDesign(n); setName(''); } }}>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Design name" maxLength={80} aria-label="Design name" />
        <button className="btn primary" disabled={!name.trim()}>{I.save} Save</button>
      </form>
      <h3>Saved designs</h3>
      {game.designs.length ? (
        <ul className="designs">
          {game.designs.map(d => (
            <li key={d.id}>
              <button className="d-open" onClick={() => game.openDesign(d.id)}>{I.folder}<span><b>{d.name}</b><small>{d.parts} parts · {new Date(d.updated * 1000).toLocaleString()}</small></span></button>
              <button className="icon-btn sm" onClick={() => game.deleteDesign(d.id)} aria-label={`Delete ${d.name}`}>{I.trash}</button>
            </li>
          ))}
        </ul>
      ) : <p className="pre">No saved designs yet. They are stored by the local Python server{game.apiOnline === false ? ' (offline now: kept in this browser)' : ''}.</p>}
      <div className="row2"><button className={`btn ghost${game.resetArmed ? ' warn' : ''}`} onClick={() => game.resetLevel()}>{game.resetArmed ? 'Click again to clear' : 'Clear the board'}</button></div>
      <p className="pre">Every part follows real physics: LEDs burn without a resistor, chips need power on the right pins, capacitors charge with τ = RC.</p>
    </section>
  );
}

export default function Side() {
  return (
    <aside className="side">
      <Inspector />
      <Mission />
    </aside>
  );
}
