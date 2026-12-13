// Code workspace — the Output panel: what Verify and Upload print (compile summary, errors with the source line
// and a caret, the upload tool's log), with a progress bar while they work. Clicking an error opens its line.
import { useEffect, useRef } from 'react';
import { ide, useIde } from './session.js';
import Icon from './Icon.jsx';

export default function Output({ devId }) {
  useIde('log', 'status');
  const box = useRef(null);
  const b = devId ? ide.board(devId) : null;
  const log = b?.log || [];
  const st = b?.status || {};
  const last = log[log.length - 1];

  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log.length, last?.text]);

  const copy = () => navigator.clipboard?.writeText(log.map(l => l.text).join('\n')).then(() => ide.note('Output copied.'), () => ide.note('Could not copy: the browser blocked the clipboard.'));
  // in a short dock the panel covers the editor: fold it so the line can be seen (beside the editor it stays open)
  const jump = j => { if (ide.view.short) ide.collapse(true); ide.editor?.jump(devId, j.tab, j.line, j.col); };

  return (
    <div className="ide-out">
      {(st.busy || st.msg) && (
        <div className={`ide-out-status ${st.result || ''}`} role="status">
          <span className="ide-out-msg">{st.busy ? st.label : st.msg}</span>
          {!st.busy && st.fix === 'usb' && <button className="ide-btn sm ide-fix" onClick={() => ide.plugUsb(devId)}><Icon n="usb" size={14} />Plug in USB cable</button>}
          {st.busy && (
            st.progress == null
              ? <span className="ide-busy" aria-hidden="true" />
              : <span className="ide-prog" role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(st.progress * 100)}>
                  <span style={{ width: `${Math.round(st.progress * 100)}%` }} />
                </span>
          )}
          {!st.busy && log.length > 0 && <button className="ide-ib sm" onClick={copy} aria-label="Copy the output" title="Copy the output"><Icon n="copy" size={15} /></button>}
        </div>
      )}
      <div className="ide-out-log" ref={box} tabIndex={0} aria-label="Output" aria-live="polite">
        {!log.length && !st.busy && (
          <p className="ide-empty">Press <b>Verify</b> to check the sketch or <b>Upload</b> to put it on the board. Messages from the compiler and the upload appear here.</p>
        )}
        {log.map(l => (l.jump
          ? <button key={l.id} className={`ide-ol ${l.kind} link`} onClick={() => jump(l.jump)} title={`Open ${l.jump.tab}, line ${l.jump.line}`}>{l.text}</button>
          : <div key={l.id} className={`ide-ol ${l.kind}`}>{l.text || ' '}</div>))}
      </div>
    </div>
  );
}
