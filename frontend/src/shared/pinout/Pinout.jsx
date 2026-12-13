// Pinout and schematic drawings of a component, rendered as SVG.
//   <Pinout part={{ type, props }} />            an Electronics Lab part
//   <Pinout module="esp32" props={…} />          a Robotics Lab module
// Options: compact (small inline version), view 'pinout' | 'schematic', highlight (pin id or number),
// onPin(pin | null) when the pin under the pointer / keyboard focus changes, pinout (precomputed, skips the lookup).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pinoutOf, findPin, kindsIn, drawExtras, PIN_KINDS, FN_KINDS } from './data.js';
import { drawPackage } from './packages.js';
import { drawSchematic } from './symbols.js';
import { TAG, tagWidth, fnWidth } from './draw.js';
import './pinout.css';

// The pinout of { part } or { module, props }, recomputed only when the type or the props really change.
export function usePinout({ part, module, props, pinout }) {
  const type = part ? part.type : module, p = part ? part.props : props;
  const key = `${part ? 'part' : 'module'}:${type}:${JSON.stringify(p || {})}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const looked = useMemo(() => (pinout || !type ? null : pinoutOf(part ? { part: { type, props: p } } : { module: type, props: p })), [key, !!pinout]);
  return pinout || looked;
}

const kindOf = k => PIN_KINDS[k] || PIN_KINDS.passive;
// the pin's kind, unless its description already starts with it ("Output: …")
export const kindNote = p => (p.desc.toLowerCase().startsWith(kindOf(p.kind).label.toLowerCase()) ? '' : kindOf(p.kind).label);
export const pinSummary = p => `Pin ${p.n} · ${p.label || p.name}${kindNote(p) ? `: ${kindNote(p)}` : ''}`;

const left = (x, w, a) => (a === 'start' ? x : a === 'end' ? x - w : x - w / 2);
const rotate = it => (it.rot ? `rotate(${it.rot} ${it.x} ${it.y})` : undefined);

// One drawing item → SVG. Pins and label chips carry data-pin for the hover / focus handling in <Drawing>.
function Item({ it, pin, on, tab }) {
  const cls = it.c ? `po-${it.c.split(' ').join(' po-')}` : undefined;
  const style = it.fill || it.stroke ? { fill: it.fill, stroke: it.stroke } : undefined;
  switch (it.t) {
    case 'line': return <line x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} className={cls} style={style} />;
    case 'path': return <path d={it.d} className={cls} style={style} />;
    case 'rect': return <rect x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} className={cls} style={style} />;
    case 'circle': return <circle cx={it.x} cy={it.y} r={it.r} className={cls} style={style} />;
    case 'text':
      return <text x={it.x} y={it.y} textAnchor={it.a} fontSize={it.fs} className={`${cls}${it.mono ? ' po-mono' : ''}`} transform={rotate(it)}>{it.s}</text>;
    case 'tag': {
      const k = kindOf(pin?.kind), w = tagWidth(it.s), x0 = left(it.x, w, it.a);
      return (
        <g className={`po-tag${on ? ' on' : ''}`} data-pin={it.id} transform={rotate(it)} style={{ '--k': k.color, '--ki': k.ink }}>
          <rect x={x0} y={it.y - TAG.h / 2} width={w} height={TAG.h} rx="3" />
          <text x={x0 + w / 2} y={it.y} fontSize={TAG.fs}>{it.s}</text>
        </g>
      );
    }
    case 'fn': {
      const f = FN_KINDS[it.k] || {}, w = fnWidth(it.s), x0 = left(it.x, w, it.a);
      return (
        <g className={`po-fn${f.warn ? ' warn' : ''}`} transform={rotate(it)} style={{ '--k': f.color }}>
          <title>{f.label}</title>
          <rect x={x0} y={it.y - 6.5} width={w} height="13" rx="2.5" />
          <text x={x0 + w / 2} y={it.y} fontSize="9">{it.s}</text>
        </g>
      );
    }
    case 'pin': {
      if (!pin) return null;
      const k = kindOf(pin.kind), a = {
        'data-pin': it.id, tabIndex: tab ? 0 : -1, role: 'button', 'aria-label': `${pinSummary(pin)}. ${pin.desc}`,
        className: `po-pin po-${it.mode}${on ? ' on' : ''}`, style: { '--k': k.color },
      };
      return it.shape === 'circle'
        ? <circle cx={it.x} cy={it.y} r={it.w / 2} {...a} />
        : <rect x={it.x - it.w / 2} y={it.y - it.h / 2} width={it.w} height={it.h} rx={it.mode === 'dot' ? 1.5 : 3} {...a} />;
    }
    default: return null;
  }
}

// The SVG itself, memoised: the Electronics Lab inspector re-renders on every simulation tick.
const Drawing = memo(function Drawing({ drawing, po, on, tabId, label, onHover, onFocusPin, onPick, onKey }) {
  const byId = useMemo(() => new Map(po.pins.map(p => [p.id, p])), [po]);
  const [x, y, w, h] = drawing.box;
  const target = e => e.target.closest?.('[data-pin]')?.getAttribute('data-pin') ?? null;
  return (
    <svg className="po-svg" viewBox={`${x} ${y} ${w} ${h}`} style={{ aspectRatio: `${w} / ${h}` }} role="group" aria-label={label}
      onPointerOver={e => onHover(target(e))} onPointerLeave={e => e.pointerType !== 'touch' && onHover(null)}
      onFocus={e => onFocusPin(target(e))} onBlur={() => onFocusPin(null)} onClick={e => onPick(target(e))} onKeyDown={onKey}>
      {drawing.items.map((it, i) => <Item key={i} it={it} pin={it.id != null ? byId.get(it.id) : null} on={it.id != null && it.id === on} tab={it.t === 'pin' && it.id === tabId} />)}
    </svg>
  );
});

export function Legend({ po, compact = false }) {
  const fns = compact ? [] : [...new Set(po.pins.flatMap(p => (p.fn || []).map(f => f.k)))].filter(k => FN_KINDS[k]);
  return (
    <ul className="po-legend" aria-label="Pin colours">
      {kindsIn(po).map(k => <li key={k}><i style={{ background: PIN_KINDS[k].color }} />{PIN_KINDS[k].label}</li>)}
      {fns.map(k => <li key={k} className="po-lfn"><i style={{ borderColor: FN_KINDS[k].color, background: FN_KINDS[k].warn ? FN_KINDS[k].color : undefined }} />{FN_KINDS[k].label}</li>)}
    </ul>
  );
}

export default function Pinout({ part, module, props, pinout, compact = false, view = 'pinout', highlight, onPin, legend = true, caption = true, className = '' }) {
  const po = usePinout({ part, module, props, pinout });
  const [hover, setHover] = useState(null), [focus, setFocus] = useState(null), [picked, setPicked] = useState(null);
  const svgWrap = useRef(null), onPinRef = useRef(onPin), keyRef = useRef(null), last = useRef(null);
  onPinRef.current = onPin;
  const onKey = useCallback(e => keyRef.current?.(e), []); // stable, so the memoised drawing is not redrawn
  const drawing = useMemo(() => (po ? (view === 'schematic' ? drawSchematic(po) : drawExtras(drawPackage(po, { compact }), po)) : null), [po, view, compact]);
  const order = useMemo(() => (po ? po.pins.map(p => p.id) : []), [po]);
  // a pin chosen by the user wins over the highlight asked for by the parent
  const userPin = hover ?? focus ?? picked;
  const hl = findPin(po, highlight)?.id ?? null;
  const active = userPin ?? hl;
  const activePin = active != null ? findPin(po, active) : null;
  useEffect(() => {
    if (last.current === userPin) return;
    last.current = userPin;
    onPinRef.current?.(userPin != null ? findPin(po, userPin) : null);
  }, [userPin, po]);
  useEffect(() => { setHover(null); setFocus(null); setPicked(null); }, [po, view]);

  if (!po || !drawing) {
    const what = part ? part.type : module;
    return <div className={`po-wrap po-none ${className}`}>There is no pinout drawing for “{what}” yet.</div>;
  }
  keyRef.current = e => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const cur = Math.max(0, order.indexOf(focus ?? active ?? order[0]));
    let next = null;
    if (step) next = order[(cur + step + order.length) % order.length];
    else if (e.key === 'Home') next = order[0];
    else if (e.key === 'End') next = order[order.length - 1];
    if (next == null) return;
    e.preventDefault();
    svgWrap.current?.querySelector(`.po-pin[data-pin="${CSS.escape(String(next))}"]`)?.focus();
  };
  const tabId = activePin?.id ?? order[0];
  const label = `${po.title}: ${view === 'schematic' ? 'schematic' : 'pinout'}. Use the arrow keys to step through the pins.`;
  return (
    <div className={`po-wrap${compact ? ' po-compact' : ''} ${className}`}>
      <div className="po-draw" ref={svgWrap}>
        <Drawing drawing={drawing} po={po} on={active} tabId={tabId} label={label}
          onHover={setHover} onFocusPin={setFocus} onPick={setPicked} onKey={onKey} />
      </div>
      {caption && (
        <p className="po-caption" aria-live="polite">
          {activePin ? <><b>{pinSummary(activePin)}</b> — {activePin.desc}</> : <span className="po-hint">{compact ? 'Point at or tap a pin to see what it does.' : 'Point at a pin, tap it, or use Tab and the arrow keys to see what it does.'}</span>}
        </p>
      )}
      {legend && <Legend po={po} compact={compact} />}
    </div>
  );
}
