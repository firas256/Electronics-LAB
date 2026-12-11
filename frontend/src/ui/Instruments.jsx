import { useEffect, useRef } from 'react';
import { useGame, game } from './hooks.js';
import { MODES, MODE_TIP, TDIVS, VDIVS, PROBES } from '../game/Game.js';
import { holeName } from '../sim/sim.js';
import { fmt } from '../sim/parts.js';
import { I } from './icons.jsx';

function ProbeBtn({ k, label }) {
  const at = game.getProbe(k), on = game.probe === k;
  return (
    <button className={`probe-btn${on ? ' on' : ''}${at && !on ? ' placed' : ''}`} onClick={() => game.armProbe(k)} aria-pressed={on}>
      <span className="pdot" style={{ background: PROBES[k].col }} />
      <span><b>{label}</b><small>{on ? 'click a hole…' : at ? holeName(at.x, at.y).replace(/ \(.*\)/, '') : 'pick up'}</small></span>
    </button>
  );
}

function Multimeter() {
  useGame('dmm', 'ui');
  const D = game.sim.dmm, v = game.dmmView;
  return (
    <div className="dmm">
      <div className="dmm-body">
        <div className="lcd" aria-live="polite">
          <span className="badge">{v.badge}</span>
          <span className="val">{v.val}</span>
          <span className="unit">{v.unit}</span>
        </div>
        <div className="dial" role="radiogroup" aria-label="Meter mode">
          {MODES.map(([k, l]) => <button key={k} role="radio" aria-checked={D.mode === k} className={`mode${D.mode === k ? ' on' : ''}`} title={MODE_TIP[k]} onClick={() => game.setMode(k)}>{l}</button>)}
        </div>
      </div>
      <div className="dmm-side">
        <div className="probes"><ProbeBtn k="red" label="Red  V Ω mA" /><ProbeBtn k="black" label="Black  COM" /></div>
        <p className="note">{v.note}{v.fuseOut && <> <button className="btn sm" onClick={() => game.replaceFuse()}>Replace fuse</button></>}</p>
        <button className="btn ghost sm" onClick={() => game.stow('dmm')}>Put probes away</button>
      </div>
    </div>
  );
}

function Scope() {
  useGame('ui');
  const cv = useRef(null), sc = game.scope;
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = cv.current; if (!c) return;
      const r = c.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
      if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
      const ctx = c.getContext('2d'), W = c.width, H = c.height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const bg = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.7);
      bg.addColorStop(0, '#0f1d17'); bg.addColorStop(1, '#08100c');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(120,220,160,0.13)'; ctx.lineWidth = 1; ctx.beginPath();
      for (let i = 1; i < 10; i++) { const x = Math.round(W * i / 10) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, H); }
      for (let i = 1; i < 8; i++) { const y = Math.round(H * i / 8) + 0.5; ctx.moveTo(0, y); ctx.lineTo(W, y); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(120,220,160,0.3)'; ctx.beginPath(); ctx.moveTo(0, H - H / 8 + 0.5); ctx.lineTo(W, H - H / 8 + 0.5); ctx.stroke();
      const Sc = game.sim.scope, buf = sc.buf, N = sc.N, n = buf.length / 2;
      ctx.font = `${11 * dpr}px "Share Tech Mono", monospace`; ctx.textBaseline = 'top';
      if (!Sc.ch[0] && !Sc.ch[1]) { ctx.fillStyle = '#8fd1a8'; ctx.fillText('Pick up the CH1 probe and touch a hole', 10 * dpr, 10 * dpr); return; }
      const ch = Sc.ch[0] ? 0 : 1;
      let start = Math.max(0, n - N), lo = Infinity, hi = -Infinity;
      for (let i = Math.max(0, n - 2 * N); i < n; i++) { const v = buf[i * 2 + ch]; if (v < lo) lo = v; if (v > hi) hi = v; }
      const roll = sc.tdiv >= 50e-3;
      if (!roll && hi - lo > 0.05) { const L = (hi + lo) / 2; for (let i = n - N; i > Math.max(1, n - 2 * N); i--) if (buf[(i - 1) * 2 + ch] < L && buf[i * 2 + ch] >= L) { start = i; break; } }
      const y0 = H - H / 8, ppv = (H / 8) / sc.vdiv;
      for (const [k, col] of [[0, '#f2c418'], [1, '#29c7e6']]) {
        if (!Sc.ch[k]) continue;
        ctx.strokeStyle = col; ctx.lineWidth = 1.8 * dpr; ctx.shadowColor = col; ctx.shadowBlur = 6 * dpr; ctx.beginPath();
        let first = true;
        for (let i = 0; i < N && start + i < n; i++) {
          const v = buf[(start + i) * 2 + k], x = (i / N) * W, y = Math.max(-2, Math.min(H + 2, y0 - v * ppv));
          if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
        }
        ctx.stroke(); ctx.shadowBlur = 0;
      }
      let f = 0;
      if (hi - lo > 0.05) {
        const L = (hi + lo) / 2, ts = [];
        for (let i = Math.max(1, n - 2 * N); i < n; i++) if (buf[(i - 1) * 2 + ch] < L && buf[i * 2 + ch] >= L) ts.push(i);
        if (ts.length > 1) f = (ts.length - 1) / ((ts[ts.length - 1] - ts[0]) * sc.tdiv * 10 / N);
      }
      ctx.fillStyle = '#cfeedd';
      ctx.fillText(`${fmt(sc.tdiv, 's')}/div  ${sc.vdiv} V/div${roll ? '  ROLL' : ''}`, 8 * dpr, 6 * dpr);
      const last = n ? buf[(n - 1) * 2 + ch] : 0;
      ctx.textAlign = 'right';
      ctx.fillText(`${f ? fmt(f, 'Hz') + '  ' : ''}${hi > lo ? 'Vpp ' + (hi - lo).toFixed(2) + ' V  ' : ''}${Number.isFinite(last) ? last.toFixed(2) : '—'} V`, W - 8 * dpr, 6 * dpr);
      ctx.textAlign = 'left';
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [sc]);
  return (
    <div className="scope">
      <canvas ref={cv} className="screen" aria-label="Oscilloscope screen" />
      <div className="scope-side">
        <label className="field">Time<select value={sc.tdiv} onChange={e => game.setTdiv(e.target.value)}>{TDIVS.map(t => <option key={t} value={t}>{fmt(t, 's')}/div</option>)}</select></label>
        <label className="field">Volts<select value={sc.vdiv} onChange={e => game.setVdiv(e.target.value)}>{VDIVS.map(v => <option key={v} value={v}>{v} V/div</option>)}</select></label>
        <div className="probes"><ProbeBtn k="ch1" label="CH1" /><ProbeBtn k="ch2" label="CH2" /><ProbeBtn k="gnd" label="Ground" /></div>
        <button className="btn ghost sm" onClick={() => game.stow('scope')}>Put probes away</button>
      </div>
    </div>
  );
}

export default function Instruments() {
  useGame('ui', 'dmm');
  const open = game.instrOpen, v = game.dmmView;
  return (
    <section className={`instr${open ? '' : ' closed'}`} aria-label="Instruments">
      <div className="instr-tabs">
        <button className={`itab${game.tab === 'dmm' ? ' on' : ''}`} onClick={() => game.setTab('dmm')}>Multimeter{!open && v.val && v.val !== '----' && <span className="peek">{v.val} {v.unit}</span>}</button>
        <button className={`itab${game.tab === 'scope' ? ' on' : ''}`} onClick={() => game.setTab('scope')}>Oscilloscope</button>
        <button className="icon-btn sm" onClick={() => game.toggleInstr()} aria-label={open ? 'Hide instruments' : 'Show instruments'} style={{ transform: open ? 'none' : 'rotate(180deg)' }}>{I.chevron}</button>
      </div>
      {open && (game.tab === 'dmm' ? <Multimeter /> : <Scope />)}
    </section>
  );
}
