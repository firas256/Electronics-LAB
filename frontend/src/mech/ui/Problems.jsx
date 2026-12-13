// Mechanics Lab — the problem list: what is wrong with the design and how to fix it. Clicking one shows its parts.
import Icon from './icons.jsx';
import { useLab } from './hooks.js';

export default function Problems({ lab }) {
  useLab(lab, 'ui', 'design');
  const list = [...lab.problems].sort((a, b) => (a.level === 'error' ? 0 : 1) - (b.level === 'error' ? 0 : 1));
  if (!list.length) {
    return (
      <div className="mech-empty">
        <Icon n="check" size={28} />
        <p>No problems. Everything that should mesh meshes.</p>
      </div>
    );
  }
  const same = p => lab.focus && lab.focus.msg === p.msg;
  return (
    <ul className="mech-probs">
      {list.map((p, k) => (
        <li key={k}>
          <button className={`mech-prob ${p.level} ${same(p) ? 'on' : ''}`} onClick={() => lab.focusProblem(p)} title="Show the parts involved">
            <Icon n={p.level === 'error' ? 'warn' : 'info'} size={15} />
            <span><b>{p.msg}</b>{p.fix && <span>{p.fix}</span>}<small>{p.parts.join(', ')}</small></span>
          </button>
        </li>
      ))}
    </ul>
  );
}
