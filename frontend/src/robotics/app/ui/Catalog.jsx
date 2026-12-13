// Robotics Lab UI — the module catalog: every manifest module grouped by its group, search by name, part number and
// keyword, a rendered thumbnail and one-line spec per row, and an info button that opens the full pinout.
// Clicking a row picks the module; the bench shows a ghost to place it (the scene, area A).
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { GROUPS } from '../../manifest.js';
import { thumb, cachedThumb, keyOf } from '../../models/thumbs.js';
import { robo, useRobo } from '../hooks.js';
import { searchModules, groupedModules, specLine, catalogStops, moveIndex, thumbShown } from './logic.js';
import { ui } from './hooks.js';
import Icon from './icons.jsx';

// thumbnail rendered from the real 3D view, only once the row scrolls into sight. The picture it holds is kept with
// the part it shows (type + props): a list that reuses this component for another part (the mission card's "Parts
// needed" when another mission opens) shows that part's picture, never the previous one's (logic.thumbShown)
export const Thumb = memo(function Thumb({ type, props, size = 'm' }) {
  const key = keyOf(type, props);
  const [got, setGot] = useState(() => ({ key, url: cachedThumb(type, props) }));
  const url = thumbShown(got, key, () => cachedThumb(type, props));
  const el = useRef(null);
  useEffect(() => {
    if (url) return undefined;
    let live = true, io = null;
    const go = () => thumb(type, props).then(u => { if (live && u) setGot({ key, url: u }); });
    if (typeof IntersectionObserver === 'function' && el.current) {
      io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); io = null; go(); } }, { rootMargin: '160px' });
      io.observe(el.current);
    } else go();
    return () => { live = false; io?.disconnect(); };
    // `key` stands for type + props (a new props object with the same values is the same picture)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, url]);
  return <span ref={el} className={`rb-thumb ${size}`} data-thumb={type}>{url ? <img src={url} alt="" draggable="false" /> : <span className="rb-shimmer" />}</span>;
});

// The list is one stop for the Tab key (roving focus, like a tree): the arrow keys move between the group headings and
// the modules, → reaches a module's info button (← goes back), → / ← open and fold a group, Home / End jump to the ends.
// Without this a keyboard user pressed Tab about 250 times to get past the catalog to the bench.
const Row = memo(function Row({ def, on, onPick, tab }) {
  return (
    <li className={`rb-mod${on ? ' on' : ''}`}>
      <button className="rb-mod-main" data-rk={`m:${def.type}`} tabIndex={tab ? 0 : -1} onClick={() => onPick(def.type)} aria-pressed={on} title={`${def.name} — click, then click the bench to place it`}>
        <Thumb type={def.type} />
        <span className="rb-mod-txt"><b>{def.name}</b><small>{specLine(def)}</small></span>
      </button>
      <button className="rb-ib sm rb-mod-info" tabIndex={-1} onClick={() => ui.showPinout(def.type)} aria-label={`Pinout and details of the ${def.name}`} title="Pinout and details (→ from the module)"><Icon n="info" size={16} /></button>
    </li>
  );
});

export default function Catalog() {
  useRobo('tool');
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('all');
  const [shut, setShut] = useState(() => new Set());
  const list = useRef(null);
  const tool = robo.tool;
  const picking = tool?.kind === 'place' ? tool.type : null;

  const found = useMemo(() => (q.trim() ? searchModules(q) : null), [q]);
  const groups = useMemo(() => groupedModules().filter(g => group === 'all' || g.group === group), [group]);

  const pick = type => {
    if (picking === type) robo.cancelTool();
    else robo.pick(type);
  };
  const toggle = g => setShut(s => { const n = new Set(s); n.has(g) ? n.delete(g) : n.add(g); return n; });
  const onSearchKey = e => {
    if (e.key === 'Enter' && found?.length) { e.preventDefault(); pick(found[0].type); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list.current?.querySelector('[data-rk]:not(:disabled)')?.focus(); }
    else if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); }
  };
  // roving focus: which heading or module takes the Tab stop (the last one focused, else the first one shown)
  const [cur, setCur] = useState(null);
  const keys = catalogStops({ found, groups, group, shut });
  const stop = keys.includes(cur) ? cur : keys[0];
  const onListFocus = e => { const k = e.target.closest?.('[data-rk]')?.dataset.rk; if (k) setCur(k); };
  const onListKey = e => {
    const el = document.activeElement, items = [...list.current.querySelectorAll('[data-rk]')].filter(b => !b.disabled);
    const main = el?.classList.contains('rb-mod-info') ? el.parentElement.querySelector('.rb-mod-main') : el;
    const i = items.indexOf(main);
    if (i < 0) return;
    const go = j => { e.preventDefault(); items[Math.max(0, Math.min(items.length - 1, j))]?.focus(); };
    const head = main.dataset.rk.startsWith('g:') ? main.dataset.rk.slice(2) : null;
    if (e.key === 'ArrowUp' && i === 0) { e.preventDefault(); list.current.closest('.rb-cat')?.querySelector('.rb-search input')?.focus(); }
    else if (moveIndex(e.key, i, items.length, { axis: 'v' }) != null) go(moveIndex(e.key, i, items.length, { axis: 'v' }));
    else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (head) { if (shut.has(head)) toggle(head); else items[i + 1]?.focus(); } else if (el === main) main.parentElement.querySelector('.rb-mod-info')?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (el !== main) main.focus();
      else if (head) { if (!shut.has(head) && group === 'all') toggle(head); }
      else { const h = items.slice(0, i).reverse().find(b => b.dataset.rk.startsWith('g:')); h?.focus(); }
    }
  };
  return (
    <div className="rb-cat">
      <div className="rb-cat-head">
        <h2>Modules</h2>
        <span className="rb-mute">{found ? `${found.length} found` : 'click one, then the bench'}</span>
      </div>
      <label className="rb-search">
        <Icon n="search" size={16} />
        <input id="rb-search" value={q} onChange={e => setQ(e.target.value)} onKeyDown={onSearchKey} placeholder="Search: servo, tp4056, mpu, esp32 c3…" aria-label="Search modules by name, part number or keyword" autoComplete="off" spellCheck="false" />
        {q && <button className="rb-x" onClick={() => setQ('')} aria-label="Clear the search"><Icon n="close" size={14} /></button>}
      </label>
      {!found && (
        <div className="rb-chips" role="group" aria-label="Show one group">
          {['all', ...GROUPS].map(g => (
            <button key={g} className={`rb-chip${group === g ? ' on' : ''}`} onClick={() => setGroup(g)} aria-pressed={group === g}>{g === 'all' ? 'All' : g}</button>
          ))}
        </div>
      )}
      <div className="rb-cat-list" ref={list} onKeyDown={onListKey} onFocus={onListFocus} role="group" aria-label="Modules: the arrow keys move through the list, → reaches a module's details">
        {found ? (
          found.length ? (
            <ul className="rb-mods" aria-label="Search results">{found.map(d => <Row key={d.type} def={d} on={picking === d.type} onPick={pick} tab={stop === `m:${d.type}`} />)}</ul>
          ) : (
            <p className="rb-empty">Nothing matches “{q.trim()}”. Try a part number (l298n, sg90, tp4056), a job (distance, motor driver, display) or a board (uno, esp32 c3).</p>
          )
        ) : (
          groups.map(g => {
            const open = group !== 'all' || !shut.has(g.group);
            return (
              <section key={g.group} className="rb-cat-group">
                <h3>
                  <button data-rk={`g:${g.group}`} tabIndex={stop === `g:${g.group}` ? 0 : -1} onClick={() => toggle(g.group)} aria-expanded={open} disabled={group !== 'all'}>
                    <Icon n={open ? 'down' : 'right'} size={14} /><span>{g.group}</span><span className="rb-count">{g.items.length}</span>
                  </button>
                </h3>
                {open && <ul className="rb-mods">{g.items.map(d => <Row key={d.type} def={d} on={picking === d.type} onPick={pick} tab={stop === `m:${d.type}`} />)}</ul>}
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
