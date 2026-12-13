// Robotics Lab UI — the build sheet: everything needed to build the design for real. Parts list, wiring table, power
// budget, torque check, pin map per board, the warnings and notes, with Print and "Download .ino" for each board.
// It names everything the way a builder does (part names, never internal ids; a supply rail after its supply) and
// opens at once: the report and the power analysis are cached (ui/live.js), and each sketch is compiled once per
// version of its text.
import { robo, useRobo } from '../hooks.js';
import { WIRE_HEX } from '../controller.js';
import { fmtV, fmtA, trim } from '../../shared/units.js';
import { report, power } from './live.js';
import { humanize, bomNotes, netLabel, tidyPinMap, torqueRow, powerRows, supplyStatus, fmtF, sheetVerdict, pinRefOf } from './logic.js';
import Modal from './Modal.jsx';
import Icon from './icons.jsx';

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function print() {
  const root = document.documentElement;
  root.classList.add('rb-printing');
  const done = () => { root.classList.remove('rb-printing'); removeEventListener('afterprint', done); };
  addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 1500);   // browsers without afterprint
}

function Table({ head, rows, empty, label }) {
  if (!rows.length) return <p className="rb-mute">{empty}</p>;
  return (
    <div className="rb-table-wrap">
      <table className="rb-table" aria-label={label}>
        <thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows}</tbody>
      </table>
    </div>
  );
}

// A sketch that does not compile cannot be uploaded, so the sheet must not call the design ready to build. Each
// board's sketch is compiled once per version of its text (the board type + the text → its first error, or '').
const compiled = new Map();
function sketchError(dev, type, src) {
  const key = `${type}\u0001${src}`;
  if (!compiled.has(key)) {
    let res = null;
    try { res = robo.sim.compileOne(dev, src); } catch { res = null; }
    compiled.set(key, res && !res.ok ? res.errors?.[0]?.msg || 'the compiler found a problem' : '');
    if (compiled.size > 32) compiled.delete(compiled.keys().next().value);
  }
  return compiled.get(key);
}
function sketchProblems() {
  const out = [];
  for (const b of robo.boards) {
    const dev = robo.sim.devices.get(b.id);
    const err = dev ? sketchError(dev, b.type, robo.sourceOf(b.id)) : '';
    if (err) {
      out.push({
        level: 'error', dev: b.id, source: 'sketch',
        msg: `The sketch does not compile yet: ${err}.`.replace(/\.\.$/, '.'),
        fix: 'Open the Code tab and press Verify to see the line, fix it, then download the sketch.',
      });
    }
  }
  return out;
}

function IssueRow({ w }) {
  const icon = w.level === 'error' ? 'error' : w.level === 'warn' ? 'warn' : 'info';
  return (
    <li className={`rb-issue ${w.level}`}>
      <Icon n={icon} size={18} />
      <div className="rb-issue-b">
        <p className="rb-issue-m">{w.dev && <b>{robo.sim.devices.get(w.dev)?.label || w.dev}: </b>}{humanize(w.msg)}</p>
        {w.fix && <p className="rb-fix"><Icon n="bulb" size={14} />{humanize(w.fix)}</p>}
      </div>
      <span className="rb-issue-src">{w.source === 'run' ? 'seen while running' : w.source === 'sketch' ? 'sketch' : w.level === 'info' ? 'note' : 'design check'}</span>
    </li>
  );
}

export default function BuildSheet({ onClose }) {
  useRobo('project', 'code', 'compile');
  const made = report();
  if (!made) {
    return <Modal title="Build sheet" onClose={onClose} size="rb-wide"><p className="rb-mute">The build sheet could not be made for this design. Press Reset and try again.</p></Modal>;
  }
  const sim = robo.sim, pa = power();
  const all = [...sketchProblems(), ...made.warnings];
  const problems = all.filter(w => w.level === 'error' || w.level === 'warn'), notes = all.filter(w => w.level !== 'error' && w.level !== 'warn');
  const verdict = sheetVerdict(all);
  const wireById = new Map(robo.project.wires.map(w => [w.id, w]));
  const netOf = w => { const x = wireById.get(w.id); return (x && netLabel(sim, pa, x.a.dev, x.a.pin)) || w.net; };
  // each end of a wire named like everywhere else in the lab: "Potentiometer 2 · pin 1 (end)"
  const ends = w => { const x = wireById.get(w.id); return x ? [pinRefOf(sim, x.a.dev, x.a.pin), pinRefOf(sim, x.b.dev, x.b.pin)] : [w.from, w.to]; };
  const supplies = powerRows(made.power, pa);
  const torque = made.torque.map(torqueRow);
  const pins = made.pins.map(b => tidyPinMap(b, sim));
  const boards = robo.boards;
  const ino = id => { const f = robo.exportIno(id); if (!f) return; download(f.name, f.text); for (const x of f.extra || []) download(x.name, x.text); };
  return (
    <Modal title="Build sheet" sub={`${robo.project.name} · ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`} onClose={onClose} size="rb-wide" className="rb-sheet-dlg"
      head={(
        <div className="rb-dlg-acts">
          <button className="rb-btn sm" onClick={print}><Icon n="print" size={16} />Print</button>
          {boards.map(b => <button key={b.id} className="rb-btn sm rb-primary" onClick={() => ino(b.id)}><Icon n="download" size={16} />{boards.length > 1 ? `${b.label} .ino` : 'Download .ino'}</button>)}
        </div>
      )}>
      <div className={`rb-verdict-box ${verdict.tone}`}>
        <Icon n={verdict.tone === 'bad' ? 'error' : verdict.tone === 'warn' ? 'warn' : 'check'} />
        <span>{verdict.text}</span>
      </div>

      <section className="rb-sheet-sec">
        <h3>Parts list</h3>
        <Table label="Parts list" head={['Qty', 'Part', 'Notes', 'Alternatives']} empty="No parts yet."
          rows={made.bom.map((r, i) => <tr key={i}><td className="rb-mono">{r.qty}</td><td><b>{humanize(r.part)}</b></td><td>{bomNotes(r, sim)}</td><td className="rb-mute">{humanize(r.alternatives)}</td></tr>)} />
      </section>

      <section className="rb-sheet-sec">
        <h3>Wiring</h3>
        <Table label="Wiring" head={['', 'From', 'To', 'Net']} empty="No wires yet."
          rows={made.wiring.map(w => {
            const mount = String(w.id).startsWith('mount:'), [from, to] = mount ? [w.from, w.to] : ends(w);
            return (
              <tr key={w.id}>
                <td>{w.color ? <span className="rb-wsw" style={{ background: WIRE_HEX[w.color] || '#888' }} title={w.color} aria-label={`${w.color} wire`} role="img" /> : null}</td>
                <td>{from}</td><td>{to}</td><td className="rb-mute">{mount ? w.net : netOf(w)}</td>
              </tr>
            );
          })} />
      </section>

      <section className="rb-sheet-sec">
        <h3>Power budget</h3>
        <Table label="Power budget" head={['Supply', 'Voltage', 'Typical', 'Peak', 'Worst case', 'Rating', 'Capacitor on rail', 'Status']} empty="Nothing draws power yet."
          rows={supplies.map((p, i) => { const st = supplyStatus(p, all); return (
            <tr key={i} className={st.tone === 'bad' ? 'rb-bad-row' : st.tone === 'warn' ? 'rb-warn-row' : ''}>
              <td><b>{p.source}</b>{p.batteryLife && <small>Battery lasts about {p.batteryLife}</small>}{p.note && <small>{humanize(p.note)}</small>}</td>
              <td className="rb-mono">{fmtV(p.v)}</td><td className="rb-mono">{fmtA(p.typA)}</td>
              <td className="rb-mono">{p.peakA != null ? fmtA(p.peakA) : '—'}</td><td className="rb-mono">{fmtA(p.worstA)}</td>
              <td className="rb-mono">{fmtA(p.ratingA)}</td><td className="rb-mono">{p.bulkF ? fmtF(p.bulkF) : '—'}</td>
              <td><span className={`rb-tag ${st.tone}`}>{st.text}</span></td>
            </tr>
          ); })} />
        <p className="rb-mute rb-small">Typical is normal running. Peak is a realistic surge: motors starting together, one servo stalling while the others strain. Worst case is everything stalled at once.</p>
      </section>

      {torque.length > 0 && (
        <section className="rb-sheet-sec">
          <h3>Torque check</h3>
          <Table label="Torque check" head={['Joint', 'Servo / motor', 'Needs', 'Has', 'Margin', '']} empty=""
            rows={torque.map((t, i) => (
              <tr key={i} className={t.ok ? '' : 'rb-bad-row'}>
                <td><b>{t.label}</b> · {t.joint}</td><td>{t.servoName}{t.volts ? ` at ${trim(t.volts, 1)} V` : ''}</td>
                <td className="rb-mono">{trim(t.needKgCm, 2)} kg·cm<small>{trim(t.needNm, 3)} N·m</small>{t.speed && <small>{trim(t.needMs, 2)} m/s</small>}</td>
                <td className="rb-mono">{trim(t.haveKgCm, 2)} kg·cm<small>{trim(t.haveNm, 3)} N·m</small>{t.speed && <small>{trim(t.haveMs, 2)} m/s</small>}</td>
                <td className="rb-mono">{t.margin ? `${trim(t.margin, 2)}×` : '—'}</td>
                <td><span className={`rb-tag ${t.ok ? 'ok' : 'bad'}`}>{t.verdict}</span>{t.note && <small>{t.note}</small>}</td>
              </tr>
            ))} />
          <p className="rb-mute rb-small">OK means the servo gives at least 1.25 × the torque the joint needs, with the arm fully stretched out and the payload in the gripper{torque.some(t => t.speed) ? ', and wheels are fast enough to catch the robot' : ''}.</p>
        </section>
      )}

      <section className="rb-sheet-sec">
        <h3>Pin map</h3>
        {pins.length ? pins.map(b => (
          <div key={b.board} className="rb-pinmap">
            <h4>{b.label}</h4>
            <Table label={`Pin map of ${b.label}`} head={['Pin', 'Connected to', 'Can do']} empty="Nothing is wired to this board yet."
              rows={b.rows.map((r, i) => <tr key={i}><td className="rb-mono"><b>{r.pin}</b>{r.count > 1 && <small>{r.count} pins</small>}</td><td>{r.to}</td><td className="rb-mute">{r.caps}</td></tr>)} />
          </div>
        )) : <p className="rb-mute">No board in this design.</p>}
      </section>

      <section className="rb-sheet-sec">
        <h3>Warnings</h3>
        {problems.length ? <ul className="rb-issue-list">{problems.map((w, i) => <IssueRow key={i} w={w} />)}</ul> : <p className="rb-mute">None.</p>}
      </section>
      {notes.length > 0 && (
        <section className="rb-sheet-sec">
          <h3>Notes</h3>
          <ul className="rb-issue-list" aria-label="Notes">{notes.map((w, i) => <IssueRow key={i} w={w} />)}</ul>
        </section>
      )}
    </Modal>
  );
}
