// Mechanics Lab — the parts catalog: search, parts by category, links, and the options of the tool in hand.
import { useEffect, useState } from 'react';
import { PARTS, CATEGORIES, LINKS, WALL, searchParts } from '../engine/index.js';
import { thumb, cachedThumb } from '../three/thumbs.js';
import { optionLabel } from './logic.js';
import Icon from './icons.jsx';
import { useLab } from './hooks.js';

function Thumb({ kind, type }) {
  const [url, setUrl] = useState(() => cachedThumb(kind, type));
  useEffect(() => {
    let live = true;
    if (!url) thumb(kind, type).then(u => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [kind, type, url]);
  return url ? <img src={url} alt="" draggable="false" /> : <span className="mech-thumb-wait" />;
}

function Tile({ lab, kind, type, name, desc, active, onPicked }) {
  const pick = () => {
    if (active) lab.pick(lab.tool);                    // picking the tool in hand again puts it down
    else lab.pick({ kind, type, props: {} });
    onPicked?.();
  };
  return (
    <button className={`mech-tile ${active ? 'on' : ''}`} onClick={pick} title={desc} aria-pressed={active}>
      <Thumb kind={kind} type={type} />
      <span>{name}</span>
    </button>
  );
}

function Chips({ label, value, options, onPick, fmt = v => v }) {
  return (
    <div className="mech-opt">
      <span className="mech-opt-l">{label}</span>
      <div className="mech-chips">
        {options.map(o => (
          <button key={String(o)} className={`mech-chip ${String(o) === String(value) ? 'on' : ''}`} onClick={() => onPick(o)}>{fmt(o)}</button>
        ))}
      </div>
    </div>
  );
}

// options of the tool in hand (the next part placed gets them)
export function ToolOptions({ lab }) {
  useLab(lab, 'ui');
  const t = lab.tool;
  if (!t) return null;
  if (t.kind === 'link') {
    const L = LINKS[t.type];
    return (
      <div className="mech-toolopts">
        <div className="mech-toolhead"><b>{L.name}</b><button className="mech-x" onClick={() => lab.cancel()} aria-label="Put the tool down"><Icon n="close" size={16} /></button></div>
        <p>{L.desc}</p>
        {t.type === 'belt' && <Chips label="Run" value={!!t.props.crossed} options={[false, true]} onPick={v => lab.setTool('crossed', v)} fmt={v => (v ? 'Crossed (reverses)' : 'Open')} />}
        <p className="mech-tip">{t.first ? `First end: ${t.first}. Now click the other part.` : 'Click the first part to join, then the second.'}</p>
      </div>
    );
  }
  const def = PARTS[t.type], props = { ...def.props, ...t.props };
  const isAxle = t.type === 'axle', axis = t.axis || 'z';
  return (
    <div className="mech-toolopts">
      <div className="mech-toolhead"><b>{def.name}</b><button className="mech-x" onClick={() => lab.cancel()} aria-label="Put the tool down"><Icon n="close" size={16} /></button></div>
      <p>{def.desc.replace(/`/g, '')}</p>
      {isAxle && <Chips label="Direction" value={axis} options={['z', 'x', 'y']} onPick={v => lab.setTool('axis', v)} fmt={v => ({ z: 'Through the wall', x: 'Along x →', y: 'Along y ↑' })[v]} />}
      {isAxle && axis === 'z' && <Chips label="Starts at layer" value={t.startLayer ?? 0} options={Array.from({ length: WALL.layers }, (_, k) => k)} onPick={v => lab.setTool('startLayer', v)} />}
      {def.edit.filter(e => !(t.type === 'motor' && (e.key === 'volts' || e.key === 'rpm'))).map(e => (
        <Chips key={e.key} label={e.label} value={props[e.key]} options={e.options} onPick={v => lab.setTool(e.key, v)} fmt={v => optionLabel(e, v)} />
      ))}
      <p className="mech-tip">{isAxle && axis === 'z' ? 'Click a hole in the wall.' : `Click a hole · layer ${lab.layer} (keys 0–5 or [ ]).`} Press R to turn it, Esc to stop.</p>
    </div>
  );
}

export default function Catalog({ lab, onPicked }) {
  useLab(lab, 'ui');
  const [q, setQ] = useState('');
  const t = lab.tool;
  const isOn = (kind, type) => t?.kind === kind && t.type === type;
  const found = q.trim() ? searchParts(q) : null;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const links = Object.entries(LINKS).filter(([k, L]) => !words.length || words.every(w => `${k} ${L.name} ${L.desc}`.toLowerCase().includes(w)));
  const tile = (kind, type, name, desc) => <Tile key={kind + type} lab={lab} kind={kind} type={type} name={name} desc={desc} active={isOn(kind, type)} onPicked={onPicked} />;
  return (
    <div className="mech-catalog">
      <label className="mech-search">
        <Icon n="search" size={16} />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search parts: gear, belt, cam…" aria-label="Search parts" />
        {q && <button className="mech-x" onClick={() => setQ('')} aria-label="Clear the search"><Icon n="close" size={14} /></button>}
      </label>
      <ToolOptions lab={lab} />
      <div className="mech-cat-scroll">
        {found ? (
          <section>
            <h3>{found.length + links.length ? 'Matches' : 'Nothing matches. Try "gear", "pulley" or "motor".'}</h3>
            <div className="mech-tiles">{found.map(d => tile('part', d.type, d.name, d.desc))}{links.map(([k, L]) => tile('link', k, L.name, L.desc))}</div>
          </section>
        ) : (
          <>
            {CATEGORIES.map(c => (
              <section key={c.id}>
                <h3>{c.name}</h3>
                <div className="mech-tiles">
                  {Object.values(PARTS).filter(d => d.cat === c.id).map(d => tile('part', d.type, d.name, d.desc))}
                  {c.id === 'belt' && ['belt', 'chain'].map(k => tile('link', k, LINKS[k].name, LINKS[k].desc))}
                  {c.id === 'link' && tile('link', 'rod', LINKS.rod.name, LINKS.rod.desc)}
                  {c.id === 'load' && tile('link', 'rope', LINKS.rope.name, LINKS.rope.desc)}
                </div>
              </section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
