// Phone app — Terminal: a serial terminal over Bluetooth Classic (SPP), BLE UART, TCP or UDP. Send text with a line
// ending (or raw hex bytes in hex mode), six editable macro buttons, received lines with timestamps, hex view.
import { useLayoutEffect, useRef, useState } from 'react';
import { clockAt, useBack, useConfig, useHub, useLog, usePhone } from '../context.js';
import { LINE_ENDINGS, entryText, escapeMsg, fmtClock, lineEnding, parseHex, toHex, unescapeMsg } from '../codec.js';
import { ConnectSheet, LinkBar } from '../links.jsx';
import { AppBar, Field, Ico, Sheet } from '../ui.jsx';

const SHOW = 400;            // lines drawn (the log keeps more)
const MODES = ['bt', 'ble', 'tcp', 'udp'];

export default function Terminal() {
  const { hub, toast } = usePhone();
  useHub(hub);
  useLog(hub.log);
  const [cfg, save] = useConfig('terminal');
  const [connect, setConnect] = useState(false);
  const [text, setText] = useState('');
  const [err, setErr] = useState(null);
  const [editMode, setEditMode] = useState(false);
  const [macro, setMacro] = useState(null);
  const hist = useRef({ list: [], i: -1 });
  const box = useRef(null);
  const stick = useRef(true);
  useBack(() => { if (editMode) { setEditMode(false); return true; } return false; });

  const entries = hub.log.entries;
  const shown = entries.length > SHOW ? entries.slice(-SHOW) : entries;
  const hidden = hub.log.trimmed + entries.length - shown.length;
  useLayoutEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; });
  const onScroll = () => { const b = box.current; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 24; };

  const sendRaw = data => {
    if (hub.send(data)) { stick.current = true; return true; }
    toast(hub.busy ? 'Still connecting…' : 'Not connected: tap Connect first.', 'warn');
    return false;
  };
  const submit = e => {
    e.preventDefault();
    setErr(null);
    if (cfg.hex) {
      const r = parseHex(text);
      if (!r.ok) { setErr(r.error); return; }
      if (sendRaw(r.bytes)) setText('');
    } else if (sendRaw(text + lineEnding(cfg.ending))) {
      if (text) hist.current.list = [text, ...hist.current.list.filter(x => x !== text)].slice(0, 30);
      hist.current.i = -1;
      setText('');
    }
  };
  const histKey = e => {
    const h = hist.current;
    if (cfg.hex || !h.list.length || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    h.i = Math.max(-1, Math.min(h.list.length - 1, h.i + (e.key === 'ArrowUp' ? 1 : -1)));
    setText(h.i < 0 ? '' : h.list[h.i]);
  };
  const runMacro = (m, i) => { if (editMode) setMacro(i); else if (m.text) sendRaw(m.text); };

  return (
    <div className="ph-page">
      <AppBar title="Terminal">
        <button type="button" className={`ph-ib${cfg.hex ? ' on' : ''}`} onClick={() => save({ ...cfg, hex: !cfg.hex })} aria-pressed={cfg.hex} aria-label="Hex view and hex input" title="Hex">{Ico.hex}</button>
        <button type="button" className={`ph-ib${cfg.stamps ? ' on' : ''}`} onClick={() => save({ ...cfg, stamps: !cfg.stamps })} aria-pressed={cfg.stamps} aria-label="Timestamps" title="Timestamps">{Ico.clock}</button>
        <button type="button" className="ph-ib" onClick={() => hub.log.clear()} aria-label="Clear the terminal" title="Clear">{Ico.trash}</button>
      </AppBar>
      <LinkBar modes={MODES} onOpen={() => setConnect(true)} />
      <div className="ph-term" ref={box} onScroll={onScroll} role="log" aria-live="polite" aria-label="Received and sent data" tabIndex={0}>
        {hidden > 0 && <div className="ph-tl sys">{hidden} older lines not shown</div>}
        {!entries.length && <div className="ph-term-empty">Connect, then type below. What the robot sends appears here.</div>}
        {shown.map(e => (
          <div key={e.id} className={`ph-tl ${e.dir}`}>
            {cfg.stamps && <time>{fmtClock(clockAt(e.t), true)}</time>}
            <span className="ph-tl-d" aria-label={e.dir === 'tx' ? 'sent' : e.dir === 'rx' ? 'received' : 'note'}>{e.dir === 'tx' ? '›' : e.dir === 'rx' ? '‹' : '•'}</span>
            <span className="ph-tl-x">{cfg.hex && e.dir !== 'sys' ? toHex(e.bytes) : entryText(e)}</span>
          </div>
        ))}
      </div>
      <div className="ph-macros" role="group" aria-label="Macros">
        {cfg.macros.map((m, i) => (
          <button type="button" key={i} className={`ph-macro${editMode ? ' edit' : ''}`} onClick={() => runMacro(m, i)} title={escapeMsg(m.text)}>
            {editMode && Ico.edit}{m.label || `M${i + 1}`}
          </button>
        ))}
        <button type="button" className={`ph-ib sm${editMode ? ' on' : ''}`} onClick={() => setEditMode(v => !v)} aria-pressed={editMode} aria-label={editMode ? 'Done editing macros' : 'Edit macros'}>
          {editMode ? Ico.check : Ico.edit}
        </button>
      </div>
      <form className="ph-sendbar" onSubmit={submit}>
        <input className="ph-input" value={text} onChange={e => { setText(e.target.value); setErr(null); }} onKeyDown={histKey}
          placeholder={cfg.hex ? 'Hex bytes, e.g. 41 0A' : 'Message'} aria-label={cfg.hex ? 'Hex bytes to send' : 'Message to send'} aria-invalid={!!err}
          autoComplete="off" spellCheck="false" enterKeyHint="send" />
        {!cfg.hex && (
          <select className="ph-select sm" value={cfg.ending} onChange={e => save({ ...cfg, ending: e.target.value })} aria-label="Line ending">
            {LINE_ENDINGS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        )}
        <button type="submit" className="ph-send" aria-label="Send">{Ico.send}</button>
      </form>
      {err && <p className="ph-err ph-sendbar-err" role="alert">{err}</p>}
      {connect && <ConnectSheet modes={MODES} onClose={() => setConnect(false)} />}
      {macro !== null && <MacroSheet m={cfg.macros[macro]} n={macro} onClose={() => setMacro(null)}
        onSave={m => { save({ ...cfg, macros: cfg.macros.map((x, i) => (i === macro ? m : x)) }); setMacro(null); }} />}
    </div>
  );
}

function MacroSheet({ m, n, onSave, onClose }) {
  const [label, setLabel] = useState(m.label);
  const [text, setText] = useState(escapeMsg(m.text));
  const submit = e => { e.preventDefault(); onSave({ label: label.trim().slice(0, 10), text: unescapeMsg(text) }); };
  return (
    <Sheet title={`Macro ${n + 1}`} onClose={onClose}>
      <form className="ph-form" onSubmit={submit}>
        <Field label="Button label">{id => <input id={id} className="ph-input" value={label} maxLength={10} onChange={e => setLabel(e.target.value)} />}</Field>
        <Field label="Sends" hint="Sent exactly as typed. Use \n for a new line, \r for carriage return, \xNN for any byte.">
          {id => <input id={id} className="ph-input mono" value={text} onChange={e => setText(e.target.value)} autoComplete="off" spellCheck="false" />}
        </Field>
        <button type="submit" className="ph-btn acc wide">Save</button>
      </form>
    </Sheet>
  );
}
