// Code workspace — the Serial Monitor and the Serial Plotter of one board's USB serial port.
// Both work inside the workspace (board tabs, opened from the toolbar) and on their own: <SerialMonitor devId>
// opens the port while it is mounted and closes it when it goes away.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { robo, useRobo } from '../hooks.js';
import { ide, useIde, LINE_ENDINGS } from './session.js';
import { BAUDS } from './garble.js';
import { fmtStamp } from './terminal.js';
import { WINDOWS, MAX_SERIES } from './plotter.js';
import Icon from './Icon.jsx';

const LH = 18;               // monitor line height (px): fixed so only the visible lines are drawn
const OVERSCAN = 30;
const COLORS = ['#29c7e6', '#ff8a3d', '#a98cff', '#34d17a', '#ffd23e', '#ff6fae', '#7aa7ff', '#b8e05a'];
const fmtBaud = n => `${n.toLocaleString('en-US')} baud`;

// open the port of a board while a stand-alone panel is mounted
function usePort(devId, standalone) {
  const who = useId();
  useEffect(() => {
    if (!standalone || !devId || !robo.dev(devId)) return undefined;
    ide.acquire(devId, who);
    return () => ide.release(devId, who);
  }, [devId, standalone, who]);
}

// the notes above the output: no port, not running, wrong baud rate (never on a board whose Serial is its own USB:
// any rate reads it clean there)
function PortNotes({ devId }) {
  useRobo('run', 'tick', 'project');
  const b = ide.board(devId);
  const dev = robo.dev(devId);
  const sketch = ide.sketchBaud(devId);
  const notes = [];
  if (!ide.hasPort(devId)) {
    notes.push(
      <span key="usb" className="ide-chip warn"><Icon n="usb" size={14} />No port: the {dev?.label}’s USB cable is unplugged, so nothing reaches the computer.</span>,
      <button key="plug" className="ide-chip warn link" onClick={() => ide.plugUsb(devId)}>Plug in USB cable</button>,
    );
  }
  else if (!robo.running) notes.push(<span key="run" className="ide-chip"><Icon n="info" size={14} />The simulation is stopped. Press Run or Upload to start the board.</span>);
  if (sketch && sketch !== b.baud && !ide.nativeUsb(devId)) {
    notes.push(
      <button key="baud" className="ide-chip warn link" onClick={() => ide.set(devId, { baud: sketch })} title={`Switch the monitor to ${fmtBaud(sketch)}`}>
        Sketch uses {sketch.toLocaleString('en-US')} baud: switch to it
      </button>,
    );
  }
  if (b.sendNote) notes.push(<span key="send" className="ide-chip warn">{b.sendNote}</span>);
  return notes.length ? <div className="ide-notes">{notes}</div> : null;
}

function SendRow({ devId, label }) {
  useIde('ui');
  const [text, setText] = useState('');
  const b = ide.board(devId);
  const id = useId();
  const dev = robo.dev(devId);
  const port = ide.ports()[devId];
  const send = e => {
    e.preventDefault();
    if (ide.send(devId, text)) setText('');
  };
  return (
    <form className="ide-send" onSubmit={send}>
      <label className="ide-sr" htmlFor={`${id}-msg`}>{label}</label>
      <input
        id={`${id}-msg`} className="ide-input" value={text} onChange={e => setText(e.target.value)} autoComplete="off" spellCheck="false"
        placeholder={`Message (Enter to send to ‘${dev?.label}’${port ? ` on ${port}` : ''})`}
      />
      <button className="ide-btn" type="submit" aria-label="Send" title="Send (Enter)"><Icon n="send" size={15} /><span className="ide-hide-s">Send</span></button>
      <select className="ide-select" value={b.ending} onChange={e => ide.set(devId, { ending: e.target.value })} aria-label="Line ending">
        {LINE_ENDINGS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
      </select>
      <select className="ide-select" value={b.baud} onChange={e => ide.set(devId, { baud: +e.target.value })} aria-label="Baud rate"
        title={ide.nativeUsb(devId) ? `The ${dev?.label}’s Serial is its own USB port: any baud rate works.` : undefined}>
        {BAUDS.map(n => <option key={n} value={n}>{fmtBaud(n)}</option>)}
      </select>
    </form>
  );
}

function BoardTabs({ value, onPick, label }) {
  useRobo('project');
  const list = ide.boardList();
  if (list.length < 2) return null;
  return (
    <div className="ide-btabs" role="tablist" aria-label={label}>
      {list.map(x => (
        <button key={x.id} role="tab" aria-selected={x.id === value} className={x.id === value ? 'on' : ''} onClick={() => onPick(x.id)} title={x.port ? `${x.name} on ${x.port}` : `${x.name} (no port)`}>
          {x.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export function SerialMonitor({ devId: forced, embedded = false }) {
  useIde('serial', 'ui');
  useRobo('project');
  const devId = forced || (embedded ? ide.view.monitorDev : robo.codeDev);
  usePort(devId, !embedded);
  const box = useRef(null);
  const [vp, setVp] = useState({ top: 0, h: 240 });
  const ok = devId && robo.dev(devId);
  const b = ok ? ide.board(devId) : null;
  const term = b?.terminal;
  const n = term?.lines.length || 0;

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setVp(v => ({ ...v, h: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ok]);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && b?.autoscroll) el.scrollTop = el.scrollHeight;
  });

  if (!ok) return <div className="ide-mon"><p className="ide-empty">Add a microcontroller board to see what it prints.</p></div>;

  const top = b.autoscroll ? Math.max(0, n * LH - vp.h) : vp.top;
  const start = Math.max(0, Math.floor(top / LH) - OVERSCAN);
  const end = Math.min(n, Math.ceil((top + vp.h) / LH) + OVERSCAN);
  const rows = term.lines.slice(start, end);
  const copy = () => navigator.clipboard?.writeText(term.text(b.stamps)).then(() => ide.note('Serial output copied.'), () => ide.note('Could not copy: the browser blocked the clipboard.'));
  // scrolling up to read stops following new lines (the Autoscroll button turns it back on)
  const stopFollow = e => {
    if (e.deltaY >= 0 || !b.autoscroll) return;
    setVp({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight });
    ide.set(devId, { autoscroll: false });
  };

  return (
    <div className="ide-mon">
      {embedded && <BoardTabs value={devId} onPick={id => ide.monitorBoard(id)} label="Board" />}
      <SendRow devId={devId} label="Message to send" />
      <div className="ide-mon-tools">
        <PortNotes devId={devId} />
        <span className="ide-sp" />
        <button className={`ide-ib sm${b.autoscroll ? ' on' : ''}`} aria-pressed={b.autoscroll} onClick={() => ide.set(devId, { autoscroll: !b.autoscroll })} title="Autoscroll" aria-label="Autoscroll"><Icon n="scroll" size={15} /></button>
        <button className={`ide-ib sm${b.stamps ? ' on' : ''}`} aria-pressed={b.stamps} onClick={() => ide.set(devId, { stamps: !b.stamps })} title="Show timestamps" aria-label="Show timestamps"><Icon n="clock" size={15} /></button>
        <button className="ide-ib sm" onClick={copy} title="Copy the output" aria-label="Copy the output"><Icon n="copy" size={15} /></button>
        <button className="ide-ib sm" onClick={() => ide.clearTerminal(devId)} title="Clear the output" aria-label="Clear the output"><Icon n="clear" size={15} /></button>
      </div>
      <div
        className="ide-mon-out" ref={box} tabIndex={0} role="log" aria-label={`Serial output of ${robo.dev(devId).label}`}
        onScroll={e => { if (!b.autoscroll) setVp({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight }); }}
        onWheel={stopFollow}
      >
        {term.trimmed > 0 && <div className="ide-ml trim">{term.trimmed.toLocaleString('en-US')} older lines trimmed</div>}
        <div style={{ height: n * LH, position: 'relative' }}>
          <div style={{ transform: `translateY(${start * LH}px)` }}>
            {rows.map((l, i) => (
              <div key={start + i + term.trimmed} className="ide-ml">
                {b.stamps && <span className="ide-ts">{fmtStamp(l.t)} -&gt; </span>}{l.text}
              </div>
            ))}
          </div>
        </div>
        {!n && <p className="ide-empty abs">Nothing received yet. Text the sketch prints with Serial.print() appears here.</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function fmtTick(v, step) {
  const d = Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9)));
  return v.toFixed(d);
}

function drawPlot(cv, b, w, h, dpr) {
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const n = b.plotWindow;
  const hidden = b.plotHidden;
  const { lo, hi, step } = b.plot.range(n, hidden);
  ctx.font = '11px "Share Tech Mono", ui-monospace, monospace';
  const labels = [];
  for (let v = lo; v <= hi + step / 2; v += step) labels.push(v);
  const left = Math.ceil(Math.max(...labels.map(v => ctx.measureText(fmtTick(v, step)).width))) + 12;
  const box = { x: left, y: 8, w: Math.max(10, w - left - 10), h: Math.max(10, h - 8 - 20) };
  const Y = v => box.y + box.h - ((v - lo) / (hi - lo)) * box.h;
  const X = i => box.x + (n > 1 ? (i / (n - 1)) * box.w : 0);
  // grid and labels
  ctx.lineWidth = 1;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (const v of labels) {
    const y = Math.round(Y(v)) + 0.5;
    ctx.strokeStyle = Math.abs(v) < step / 1e6 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.07)';
    ctx.beginPath(); ctx.moveTo(box.x, y); ctx.lineTo(box.x + box.w, y); ctx.stroke();
    ctx.fillStyle = '#8f99a4';
    ctx.fillText(fmtTick(v, step), box.x - 6, y);
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const first = Math.max(0, b.plot.count - n);
  for (let k = 0; k <= 4; k++) {
    const i = Math.round((k / 4) * (n - 1));
    const x = X(i);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, box.y); ctx.lineTo(Math.round(x) + 0.5, box.y + box.h); ctx.stroke();
    ctx.fillStyle = '#6c7784';
    ctx.fillText(String(first + i), Math.min(Math.max(x, box.x + 12), box.x + box.w - 12), box.y + box.h + 5);
  }
  // series
  ctx.save();
  ctx.beginPath(); ctx.rect(box.x, box.y - 2, box.w, box.h + 4); ctx.clip();
  ctx.lineWidth = 1.7;
  ctx.lineJoin = 'round';
  b.plot.series.forEach((s, si) => {
    if (hidden.has(s.label)) return;
    const data = b.plot.window(s.label, n);
    const off = n - data.length;            // fewer samples than the window: the newest stays at the right edge
    ctx.strokeStyle = COLORS[si % COLORS.length];
    ctx.beginPath();
    let prev = null;
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (!Number.isFinite(v)) { prev = null; continue; }
      const p = [X(i + off), Y(v)];
      if (!prev) ctx.moveTo(p[0], p[1]);
      else if (b.plotInterp) { const mx = (prev[0] + p[0]) / 2; ctx.bezierCurveTo(mx, prev[1], mx, p[1], p[0], p[1]); }
      else ctx.lineTo(p[0], p[1]);
      prev = p;
    }
    ctx.stroke();
  });
  ctx.restore();
}

export function SerialPlotter({ devId: forced, embedded = false }) {
  useIde('serial', 'ui');
  useRobo('project');
  const devId = forced || (embedded ? ide.view.plotterDev : robo.codeDev);
  usePort(devId, !embedded);
  const wrap = useRef(null);
  const cv = useRef(null);
  const ok = devId && robo.dev(devId);
  const b = ok ? ide.board(devId) : null;

  useEffect(() => {
    if (!ok) return undefined;
    let raf = 0, last = '';
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const el = wrap.current, c = cv.current;
      if (!el || !c || !el.clientWidth) return;
      const bb = ide.board(devId);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = el.clientWidth, h = el.clientHeight;
      const sig = `${bb.plot.version}|${bb.plot.count}|${w}|${h}|${dpr}|${bb.plotWindow}|${bb.plotInterp}|${[...bb.plotHidden].join(',')}`;
      if (sig === last) return;
      last = sig;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      drawPlot(c, bb, w, h, dpr);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [ok, devId]);

  if (!ok) return <div className="ide-plot"><p className="ide-empty">Add a microcontroller board to plot what it prints.</p></div>;

  const series = b.plot.series;
  const toggle = label => {
    const s = new Set(b.plotHidden);
    if (s.has(label)) s.delete(label); else s.add(label);
    ide.set(devId, { plotHidden: s });
  };
  return (
    <div className="ide-plot">
      {embedded && <BoardTabs value={devId} onPick={id => ide.openPlotter(id)} label="Board" />}
      <div className="ide-plot-tools">
        <div className="ide-legend" aria-label="Series (click to show or hide)">
          {series.map((s, i) => (
            <button key={s.label} className={`ide-leg${b.plotHidden.has(s.label) ? ' off' : ''}`} aria-pressed={!b.plotHidden.has(s.label)} onClick={() => toggle(s.label)} title={b.plotHidden.has(s.label) ? `Show ${s.label}` : `Hide ${s.label}`}>
              <span className="ide-sw" style={{ background: COLORS[i % COLORS.length] }} />{s.label}
            </button>
          ))}
          {b.plot.dropped.length > 0 && <span className="ide-chip warn" title={b.plot.dropped.join(', ')}>Only {MAX_SERIES} series fit: {b.plot.dropped.length} more ignored</span>}
        </div>
        <span className="ide-sp" />
        <select className="ide-select sm" value={b.plotWindow} onChange={e => ide.set(devId, { plotWindow: +e.target.value })} aria-label="Samples shown">
          {WINDOWS.map(n => <option key={n} value={n}>{n} samples</option>)}
        </select>
        <button className={`ide-ib sm${b.plotInterp ? ' on' : ''}`} aria-pressed={b.plotInterp} onClick={() => ide.set(devId, { plotInterp: !b.plotInterp })} title="Interpolate (smooth lines)" aria-label="Interpolate"><Icon n="spline" size={15} /></button>
        <button className={`ide-ib sm${b.plotPaused ? ' on' : ''}`} aria-pressed={b.plotPaused} onClick={() => ide.set(devId, { plotPaused: !b.plotPaused })} title={b.plotPaused ? 'Resume' : 'Pause'} aria-label={b.plotPaused ? 'Resume plotting' : 'Pause plotting'}><Icon n={b.plotPaused ? 'play' : 'pause'} size={15} /></button>
        <button className="ide-ib sm" onClick={() => ide.clearPlot(devId)} title="Clear the plot" aria-label="Clear the plot"><Icon n="clear" size={15} /></button>
      </div>
      <PortNotes devId={devId} />
      <div className="ide-plot-area" ref={wrap}>
        <canvas ref={cv} role="img" aria-label={series.length ? `Plot of ${series.map(s => s.label).join(', ')}` : 'Empty plot'} />
        {!series.length && <p className="ide-empty abs">Waiting for numbers. Print one line per sample, for example <code>Serial.println(value);</code> or <code>temp:21.5,humidity:40</code>.</p>}
      </div>
      <SendRow devId={devId} label="Message to send" />
    </div>
  );
}
