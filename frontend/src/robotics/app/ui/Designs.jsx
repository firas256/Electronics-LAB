// Robotics Lab UI — Save / Open: save the design (over the saved design it came from, or as a new one), the saved
// designs with their dates (open, rename, delete with a confirmation), and a fresh design on any board. The controller
// knows which saved design is on the bench (robo.designId) and whether it changed since (robo.dirty).
import { useEffect, useState } from 'react';
import { MODULE, MODULES } from '../../manifest.js';
import { robo, useRobo } from '../hooks.js';
import { fmtWhen, cleanName } from './logic.js';
import { okToReplace, renameSaved } from './guard.js';
import { useUi, ui } from './hooks.js';
import Modal from './Modal.jsx';
import Icon from './icons.jsx';
import { Thumb } from './Catalog.jsx';

const BOARD_TYPES = MODULES.filter(m => m.mcu).map(m => m.type);
const sameName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

function SaveTab({ onDone }) {
  useRobo('ui', 'project', 'file');
  const [name, setName] = useState(robo.project.name);
  const [busy, setBusy] = useState(false);
  const [listed, setListed] = useState(false);
  useEffect(() => { let live = true; robo.designs().finally(() => live && setListed(true)); return () => { live = false; }; }, []);
  const n = cleanName(name);
  // the saved design on the bench, if it still exists (it may have been deleted in another window)
  const cur = robo.designId != null && (!listed || robo.designList.some(d => d.id === robo.designId))
    ? robo.designList.find(d => d.id === robo.designId) || { id: robo.designId, name: robo.project.name } : null;
  const twin = n && robo.designList.find(d => d.id !== cur?.id && sameName(d.name, n));
  const save = async asNew => {
    if (!n || busy) return;
    setBusy(true);
    const meta = await robo.save(n, { asNew });
    setBusy(false);
    if (meta) onDone();
  };
  return (
    <form className="rb-save" onSubmit={e => { e.preventDefault(); save(!cur); }}>
      <label className="rb-field" htmlFor="rb-save-name"><span>Name</span>
        <input id="rb-save-name" data-autofocus onFocus={e => e.target.select()} value={name} onChange={e => setName(e.target.value)} maxLength={80} autoComplete="off" />
      </label>
      {!n && <p className="rb-form-err" role="alert">Give the design a name to save it.</p>}
      {cur && (
        <p className="rb-mute rb-small">
          {robo.dirty ? `“${cur.name}” has changes you have not saved.` : `Nothing changed since “${cur.name}” was saved.`}
          {n && !sameName(n, cur.name) ? ` Saving over it also renames it to “${n}”.` : ''}
        </p>
      )}
      {twin && <p className="rb-mute rb-small">You already have another design called “{twin.name}”. Both are kept.</p>}
      <p className="rb-mute rb-small">
        {robo.apiOnline ? 'Saved designs are kept by the lab’s local server.' : 'The lab’s server is not running, so designs are kept in this browser.'}
        {' '}Your current work is also autosaved all the time.
      </p>
      <div className="rb-dlg-acts">
        {cur && <button type="button" className="rb-btn" onClick={() => save(true)} disabled={!n || busy}><Icon n="plus" size={16} />Save as a new design</button>}
        <button type="submit" className="rb-btn rb-primary" disabled={!n || busy}><Icon n="save" size={16} />{cur ? `Save over “${cur.name}”` : 'Save'}</button>
      </div>
    </form>
  );
}

function DesignRow({ d, onOpen }) {
  const [edit, setEdit] = useState(null);
  const rename = async () => {
    const n = edit;
    setEdit(null);
    await renameSaved(d, n);
  };
  const del = async () => {
    if (await ui.ask({ title: `Delete “${d.name}”?`, text: 'The saved design is removed for good. What is on the bench now stays.', ok: 'Delete', danger: true })) robo.deleteDesign(d.id);
  };
  return (
    <li className="rb-drow">
      {edit != null ? (
        <form className="rb-drow-edit" onSubmit={e => { e.preventDefault(); rename(); }}>
          <input value={edit} onChange={e => setEdit(e.target.value)} aria-label="New name" autoFocus onFocus={e => e.target.select()} maxLength={80} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setEdit(null); } }} />
          <button type="submit" className="rb-btn sm rb-primary">Rename</button>
          <button type="button" className="rb-btn sm" onClick={() => setEdit(null)}>Cancel</button>
        </form>
      ) : (
        <>
          <button className="rb-drow-open" onClick={() => onOpen(d)}>
            <span className="rb-drow-t"><b>{d.name}</b><small>{fmtWhen(d.updated || d.created)}{d.parts > 0 ? ` · ${d.parts} part${d.parts === 1 ? '' : 's'}` : ''}</small></span>
            <span className="rb-drow-go">Open</span>
          </button>
          <button className="rb-ib sm" onClick={() => setEdit(d.name)} aria-label={`Rename ${d.name}`} title="Rename"><Icon n="pencil" size={16} /></button>
          <button className="rb-ib sm rb-danger-ghost" onClick={del} aria-label={`Delete ${d.name}`} title="Delete"><Icon n="trash" size={16} /></button>
        </>
      )}
    </li>
  );
}
function OpenTab({ onDone }) {
  useRobo('ui');
  const [loading, setLoading] = useState(true);
  useEffect(() => { let live = true; robo.designs().finally(() => live && setLoading(false)); return () => { live = false; }; }, []);
  const open = async d => {
    if (!(await okToReplace(`Opening “${d.name}”`))) return;
    if (await robo.open(d.id)) onDone();
  };
  const fresh = async type => {
    if (!(await okToReplace('A new design'))) return;
    robo.newProject(type);
    onDone();
  };
  const list = robo.designList.slice().sort((a, b) => (b.updated || b.created || 0) - (a.updated || a.created || 0));
  return (
    <>
      <h3 className="rb-h3">Saved designs</h3>
      {loading && !list.length ? <p className="rb-mute">Loading…</p> : list.length ? (
        <ul className="rb-dlist">{list.map(d => <DesignRow key={d.id} d={d} onOpen={open} />)}</ul>
      ) : <p className="rb-mute">No saved designs yet. Use Save to keep this one.</p>}
      <h3 className="rb-h3">Start a new design on…</h3>
      <ul className="rb-boards">
        {BOARD_TYPES.map(t => (
          <li key={t}><button className="rb-bcard" onClick={() => fresh(t)}><Thumb type={t} size="s" /><span>{MODULE[t].name}</span></button></li>
        ))}
      </ul>
    </>
  );
}

export default function Designs({ onClose }) {
  useUi();
  const tab = ui.designsTab;
  return (
    <Modal title={tab === 'save' ? 'Save the design' : 'Open a design'} onClose={onClose} size="rb-mid"
      head={(
        <div className="rb-seg" role="tablist" aria-label="Save or open">
          {[['save', 'Save'], ['open', 'Open']].map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => ui.set({ designsTab: k })}>{t}</button>)}
        </div>
      )}>
      {tab === 'save' ? <SaveTab onDone={onClose} /> : <OpenTab onDone={onClose} />}
    </Modal>
  );
}
