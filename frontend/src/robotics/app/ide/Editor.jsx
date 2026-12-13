// Code workspace — the sketch editor: one CodeMirror view whose state is swapped per (board, tab), so every tab
// keeps its own undo history, cursor and scroll position. Typing is written to the project (robo.setCode /
// robo.setTabs) a moment later, and at once before Verify / Upload / Save or when the editor loses focus.
import { useEffect, useRef } from 'react';
import { robo } from '../hooks.js';
import { BOARDS } from '../../sim/boards.js';
import { LIBS } from '../../libs/index.js';
import { ide } from './session.js';
import {
  EditorView, EditorState, editorExtensions, syncSpec, showDiagnostics, showExecLine, jumpTo, formatDocument,
} from './cm.js';
import { openSearchPanel } from '@codemirror/search';

const WRITE_MS = 300;

function write({ dev, tab }, text) {
  if (!robo.dev(dev)) return;
  if (tab === ide.mainName()) robo.setCode(dev, text);
  else robo.setTabs(dev, ide.tabsOf(dev).map(t => (t.name === tab ? { ...t, text } : t)));
}

export default function Editor({ devId, tab }) {
  const host = useRef(null);
  const view = useRef(null);
  const key = useRef(null);            // { dev, tab } on screen
  const states = useRef(new Map());    // "dev\ntab" → { state, scroll }
  const pending = useRef(null);        // { at: { dev, tab }, text, timer }
  const shown = useRef({ diag: '', exec: 0 });
  const jumpNext = useRef(null);

  // ---- the CodeMirror view, created once (and again if React remounts the component)
  useEffect(() => {
    key.current = null;
    const flush = () => {
      const p = pending.current;
      if (!p) return;
      clearTimeout(p.timer);
      pending.current = null;
      write(p.at, p.text);
    };
    const onChange = text => {
      const at = key.current;
      if (!at) return;
      if (pending.current && (pending.current.at.dev !== at.dev || pending.current.at.tab !== at.tab)) flush();
      clearTimeout(pending.current?.timer);
      pending.current = { at, text, timer: setTimeout(flush, WRITE_MS) };
      shown.current.diag = '';
    };
    const ctx = () => {
      const at = key.current;
      const d = at && robo.dev(at.dev);
      const own = view.current?.state.doc.toString() ?? '';
      const others = d ? [ide.mainName(), ...ide.tabsOf(d.id).map(t => t.name)].filter(n => n !== at.tab).map(n => ide.textOf(d.id, n)) : [];
      return { board: d ? BOARDS[d.type] : null, libs: LIBS, text: [own, ...others].join('\n') };
    };
    const onFormat = v => {
      if (!formatDocument(v)) ide.note('No changes needed: the code is already formatted.');
      else ide.note('Auto Format done.');
    };
    const extensions = editorExtensions({ ctx, onChange, onFormat });
    view.current = new EditorView({ parent: host.current, state: EditorState.create({ doc: '', extensions }) });
    view.current.dom.addEventListener('focusout', flush);
    const make = text => EditorState.create({ doc: text, extensions });

    ide.editor = {
      flush,
      make,
      view: () => view.current,
      focus: () => view.current?.focus(),
      format: () => view.current && onFormat(view.current),
      search: () => { if (view.current) { openSearchPanel(view.current); } },
      // put the cursor at a line of a tab (switching tab first when needed)
      jump(dev, tabName, line, col) {
        const main = tabName === ide.mainName();
        if (key.current?.dev === dev && key.current?.tab === tabName) { jumpTo(view.current, line, col); return; }
        jumpNext.current = { dev, tab: tabName, line, col };
        if (robo.codeDev !== dev) robo.showCode(dev);
        ide.openTab(dev, main ? ide.mainName() : tabName);
      },
      // replace the open tab's text as one undoable edit (examples)
      replaceAll(text) {
        const v = view.current;
        if (!v) return;
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: { anchor: 0 }, scrollIntoView: true, userEvent: 'input.replace' });
        flush();
      },
      // add "#include <name>" under the existing includes of the open tab (or at the top)
      include(header) {
        const v = view.current;
        if (!v) return false;
        const doc = v.state.doc;
        const text = doc.toString();
        if (new RegExp(`^\\s*#\\s*include\\s*[<"]${header.replace(/[.+]/g, '\\$&')}[>"]`, 'm').test(text)) return false;
        let at = 0;
        for (let i = 1; i <= doc.lines; i++) if (/^\s*#\s*include\b/.test(doc.line(i).text)) at = doc.line(i).to + 1;
        const insert = `#include <${header}>\n` + (at === 0 && text && !text.startsWith('\n') && !/^\s*(\/\/|\/\*)/.test(text) ? '\n' : '');
        const pos = Math.min(at, doc.length);
        v.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length }, scrollIntoView: true, userEvent: 'input' });
        v.focus();
        return true;
      },
      forget(dev, tabName) { states.current.delete(`${dev}\n${tabName}`); },
      rename(dev, from, to) {
        const s = states.current.get(`${dev}\n${from}`);
        states.current.delete(`${dev}\n${from}`);
        if (s) states.current.set(`${dev}\n${to}`, s);
        if (key.current?.dev === dev && key.current.tab === from) key.current = { dev, tab: to };
      },
    };
    return () => {
      flush();
      view.current.destroy();
      view.current = null;
      ide.editor = null;
    };
  }, []);

  // ---- show the tab of this board (states are kept per tab)
  const tabName = tab || ide.mainName();
  useEffect(() => {
    const v = view.current;
    if (!v || !devId) return;
    const prev = key.current;
    if (prev && prev.dev === devId && prev.tab === tabName) return;
    ide.flush();
    if (prev) states.current.set(`${prev.dev}\n${prev.tab}`, { state: v.state, scroll: v.scrollDOM.scrollTop });
    const saved = states.current.get(`${devId}\n${tabName}`);
    let state = saved?.state || ide.editor.make(ide.textOf(devId, tabName));
    const spec = syncSpec(state, ide.textOf(devId, tabName));
    if (spec) state = state.update(spec).state;
    key.current = { dev: devId, tab: tabName };
    v.setState(state);
    shown.current = { diag: '', exec: 0 };
    requestAnimationFrame(() => { if (view.current === v) v.scrollDOM.scrollTop = saved?.scroll || 0; });
    const j = jumpNext.current;
    if (j && j.dev === devId && j.tab === tabName) { jumpNext.current = null; setTimeout(() => view.current && jumpTo(view.current, j.line, j.col)); }
    refresh();
  });

  // ---- text changed elsewhere (undo in the app, a tab renamed, a design opened), diagnostics, the running line
  useEffect(() => {
    const syncText = () => {
      const v = view.current, at = key.current;
      if (!v || !at || pending.current) return;
      if (!robo.dev(at.dev)) return;
      const spec = syncSpec(v.state, ide.textOf(at.dev, at.tab));
      if (spec) { v.dispatch(spec); shown.current.diag = ''; refresh(); }
    };
    // another design was opened: no undo back into the previous design's code
    const reload = () => {
      const v = view.current, at = key.current;
      states.current.clear();
      if (!v || !at) return;
      clearTimeout(pending.current?.timer);
      pending.current = null;
      v.setState(ide.editor.make(robo.dev(at.dev) ? ide.textOf(at.dev, at.tab) : ''));
      shown.current = { diag: '', exec: 0 };
      refresh();
    };
    const offs = [
      ide.on('load', reload),
      robo.on('code', syncText), robo.on('project', syncText),
      ide.on('diag', refresh), robo.on('run', refresh), robo.on('compile', refresh), robo.on('tick', refreshExec),
    ];
    return () => offs.forEach(off => off());
  }, []);

  function refresh() {
    const v = view.current, at = key.current;
    if (!v || !at) return;
    const b = ide.board(at.dev);
    const list = [...b.diag, ...ide.runtimeDiag(at.dev)].filter(d => d.tab === at.tab);
    const sig = JSON.stringify(list.map(d => [d.line, d.col, d.msg, d.severity]));
    if (sig !== shown.current.diag) { shown.current.diag = sig; showDiagnostics(v, list); }
    refreshExec();
  }
  function refreshExec() {
    const v = view.current, at = key.current;
    if (!v || !at) return;
    const x = ide.execLine(at.dev);
    const line = x && x.tab === at.tab ? x.line : 0;
    if (line !== shown.current.exec) { shown.current.exec = line; showExecLine(v, line); }
  }

  return <div className="ide-editor" ref={host} />;
}
