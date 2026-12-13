// Mechanics Lab — the 3D viewport and what floats over it: what the pointer will do, the layer picker, camera
// buttons, the problem count and short messages.
import { useEffect, useRef } from 'react';
import { WALL } from '../engine/index.js';
import Icon from './icons.jsx';
import { useLab } from './hooks.js';

function Toasts({ lab }) {
  useLab(lab, 'toast');
  return (
    <div className="mech-toasts" role="status" aria-live="polite">
      {lab.toasts.map(t => <div key={t.id} className={`mech-toast ${t.kind}`}><Icon n={t.kind === 'info' ? 'info' : 'warn'} size={15} />{t.msg}</div>)}
    </div>
  );
}

function Banner({ lab }) {
  useLab(lab, 'ui', 'hover');
  const text = lab.modeText();
  if (!text) return null;
  const g = lab.ghost;
  const why = g && !g.ok ? g.problems.find(p => p.level === 'error') : null;
  const mesh = g?.ok && g.meshes.length ? `Meshes with ${g.meshes.map(m => m.with).join(', ')}` : '';
  return (
    <div className="mech-banner">
      <span>{text}</span>
      {why && <span className="mech-banner-bad">{why.msg}</span>}
      {mesh && <span className="mech-banner-ok">{mesh}</span>}
      <button className="mech-chip" title="Put the tool down (Esc)" onClick={() => lab.cancel()}>Done</button>
    </div>
  );
}

function Layers({ lab }) {
  useLab(lab, 'ui');
  const sel = lab.part(lab.sel);
  return (
    <div className="mech-layers" role="group" aria-label="Build layer">
      <span className="mech-layers-l"><Icon n="layers" size={14} /> Layer</span>
      {Array.from({ length: WALL.layers }, (_, k) => WALL.layers - 1 - k).map(k => (
        <button key={k} className={`${lab.layer === k ? 'on' : ''} ${sel && sel.at.layer === k ? 'has' : ''}`} onClick={() => lab.setLayer(k)} title={k === 0 ? 'Layer 0, against the wall' : `Layer ${k}, ${k * 8} mm out`} aria-pressed={lab.layer === k}>{k}</button>
      ))}
      <button className={`mech-half ${lab.half ? 'on' : ''}`} onClick={() => lab.toggleHalf()} title="Half holes (H): for gear pairs whose spacing isn't a whole number of holes" aria-pressed={lab.half}>½</button>
    </div>
  );
}

function Corner({ lab, openProblems }) {
  useLab(lab, 'ui', 'design');
  const errs = lab.problems.filter(p => p.level === 'error').length, warns = lab.problems.length - errs;
  return (
    <>
      {(errs > 0 || warns > 0) && (
        <button className={`mech-probchip ${errs ? 'bad' : 'warn'}`} onClick={openProblems}>
          <Icon n="warn" size={15} /> {errs ? `${errs} problem${errs > 1 ? 's' : ''}` : `${warns} note${warns > 1 ? 's' : ''}`}
        </button>
      )}
      <div className="mech-cams" role="group" aria-label="View">
        <button className="mech-ib" onClick={() => lab.camera('fit')} title="Fit the view (F)" aria-label="Fit the view"><Icon n="fit" /></button>
        <button className="mech-ib" onClick={() => lab.camera('front')} title="Front view of the whole wall (V)" aria-label="Front view"><Icon n="front" /></button>
        <button className="mech-ib" onClick={() => lab.camera('focus')} disabled={!lab.sel} title="Zoom to the selected part" aria-label="Zoom to the selected part"><Icon n="focus" /></button>
      </div>
    </>
  );
}

export default function Stage({ lab, openProblems }) {
  const ref = useRef(null);
  useEffect(() => {
    let scene = null, dead = false;
    // the 3D code is its own chunk: the panels show while it loads
    import('../three/MechScene.js').then(({ MechScene }) => {
      if (dead) return;
      scene = new MechScene(ref.current, lab);
      if (import.meta.env.DEV) window.__mech = { lab, scene };       // dev-only handle for debugging in the browser console
    });
    return () => { dead = true; scene?.dispose(); };
  }, [lab]);
  return (
    <section className="mech-stage" aria-label="Build wall">
      <div className="mech-gl" ref={ref} />
      <Banner lab={lab} />
      <Layers lab={lab} />
      <Corner lab={lab} openProblems={openProblems} />
      <Toasts lab={lab} />
    </section>
  );
}
