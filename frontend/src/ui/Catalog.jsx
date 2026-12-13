import { useEffect, useMemo, useRef, useState } from 'react';
import { useGame, game } from './hooks.js';
import { CATALOG, GROUPS, searchCatalog, entryValue } from '../game/catalog.js';
import { PARTS, fmtR, fmtC, fmt } from '../sim/parts.js';
import { WIRECOL } from '../sim/look.js';
import { thumb, cachedThumb } from '../three/thumbs.js';
import { I } from './icons.jsx';
import { PinoutModal } from '../shared/pinout/index.js';

export function Thumb({ type, props, size = 'm' }) {
  const [url, setUrl] = useState(() => cachedThumb(type, props));
  const key = type + JSON.stringify(props);
  useEffect(() => {
    let live = true;
    const c = cachedThumb(type, props);
    if (c !== undefined) setUrl(c); else { setUrl(undefined); thumb(type, props).then(u => live && setUrl(u)); }
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <span className={`thumb ${size}`}>{url ? <img src={url} alt="" draggable="false" /> : <span className="shimmer" />}</span>;
}

const valText = (k, v) => (k === 'R' ? fmtR(v) : k === 'C' ? fmtC(v) : k === 'L' ? fmt(v, 'H').replace(' ', '') : String(v));
const sameTool = (e, props) => game.tool && !game.tool.label && game.tool.type === e.type && JSON.stringify(game.tool.props) === JSON.stringify(props ?? e.props);

function Row({ e, onInfo }) {
  const sel = sameTool(e);
  const def = PARTS[e.type];
  return (
    <div className={`part${sel ? ' sel' : ''}`}>
      <div className="po-catrow">
        <button className="part-main" onClick={() => game.pickEntry(e)} title={def.desc || e.name} aria-pressed={sel}>
          <Thumb type={e.type} props={e.type === 'wire' ? { color: game.wireColor } : e.props} />
          <span className="part-txt">
            <span className="nm">{e.name}</span>
            <span className="vl">{entryValue(e)}</span>
          </span>
        </button>
        <button className="po-info" onClick={() => onInfo(e)} aria-label={`Pinout and schematic of ${e.name}`} title="Pinout & schematic">
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7.5" /><path d="M10 9v5M10 6.2v.1" /></svg>
        </button>
      </div>
      {e.type === 'wire' && (
        <div className="swatches" role="radiogroup" aria-label="Wire colour">
          {Object.keys(WIRECOL).map(k => (
            <button key={k} className={`sw${k === game.wireColor ? ' on' : ''}`} style={{ background: WIRECOL[k] }} aria-label={`${k} wire`} title={k}
              onClick={() => { game.setWireColor(k); if (!sameTool(e)) game.pickEntry(e); }} />
          ))}
        </div>
      )}
      {e.quick && !e.exactValue && (
        <div className="quick">
          {e.quick.map(v => {
            const props = { ...e.props, [e.vk]: v };
            return <button key={v} className={`chip${sameTool(e, props) ? ' on' : ''}`} onClick={() => game.pickEntry({ ...e, props, name: `${e.name} ${valText(e.vk, v)}` })}>{valText(e.vk, v)}</button>;
          })}
        </div>
      )}
    </div>
  );
}

export default function Catalog() {
  useGame('ui');
  const [q, setQ] = useState('');
  const [grp, setGrp] = useState('All');
  const [info, setInfo] = useState(null);
  const inp = useRef(null);
  useEffect(() => {
    const k = e => { if (e.key === '/' && !e.target.closest('input, select, textarea')) { e.preventDefault(); inp.current?.focus(); } };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, []);
  const results = useMemo(() => searchCatalog(q), [q]);
  const shown = q ? results : grp === 'All' ? CATALOG : CATALOG.filter(e => e.group === grp);
  const groups = q ? [['Results', shown]] : GROUPS.map(g => [g, shown.filter(e => e.group === g)]).filter(([, l]) => l.length);
  return (
    <aside className="catalog" aria-label="Components">
      <div className="cat-head">
        <h2>Components</h2>
        <span className="mute">{CATALOG.length} parts</span>
      </div>
      <label className="search">
        {I.search}
        <input ref={inp} value={q} onChange={e => setQ(e.target.value)} placeholder="Search: led, 330, mosfet, 555…" aria-label="Search components"
          onKeyDown={e => { if (e.key === 'Enter' && results[0]) game.pickEntry(results[0]); if (e.key === 'Escape') { setQ(''); e.currentTarget.blur(); } }} />
        {q && <button className="x" onClick={() => setQ('')} aria-label="Clear search">{I.close}</button>}
        {!q && <kbd>/</kbd>}
      </label>
      {!q && (
        <div className="groups" role="tablist">
          {['All', ...GROUPS].map(g => <button key={g} role="tab" aria-selected={grp === g} className={`chip${grp === g ? ' on' : ''}`} onClick={() => setGrp(g)}>{g}</button>)}
        </div>
      )}
      <div className="cat-list">
        {groups.map(([g, list]) => (
          <section key={g}>
            <h3>{g}</h3>
            {list.map(e => <Row key={e.key} e={e} onInfo={setInfo} />)}
          </section>
        ))}
        {q && !shown.length && <p className="empty">Nothing matches “{q}”. Try a part name like <i>relay</i>, a value like <i>4.7k</i> or <i>100uF</i>.</p>}
      </div>
      {info && <PinoutModal part={{ type: info.type, props: info.type === 'wire' ? { color: game.wireColor } : info.props }} onClose={() => setInfo(null)} />}
    </aside>
  );
}
