// Code workspace — the CodeMirror 6 setup of the sketch editor: C++ highlighting in an original dark theme in the
// lab's colours, autocomplete (core API, the board's pin names, included libraries and the methods of the sketch's
// library objects), hover help, compile diagnostics with the message shown at the end of the line, the line the
// board is executing, find / replace, Auto Format and comment toggling.
import { EditorView, keymap, hoverTooltip, showTooltip, tooltips, Decoration, WidgetType, ViewPlugin, MatchDecorator } from '@codemirror/view';
import { EditorState, StateField, StateEffect, Annotation } from '@codemirror/state';
import { basicSetup } from 'codemirror';
import { cpp } from '@codemirror/lang-cpp';
import { HighlightStyle, syntaxHighlighting, indentUnit, syntaxTree } from '@codemirror/language';
import { autocompletion } from '@codemirror/autocomplete';
import { setDiagnostics, lintGutter } from '@codemirror/lint';
import { indentWithTab } from '@codemirror/commands';
import { search } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import { coreCompletions, builtinMethods, coreDoc, methodDoc, LIB_DOCS } from './docs.js';
import { analyzeSketch, objectKind } from './analyze.js';
import { formatCpp } from './format.js';

// a change that came from outside the editor (undo in the app, an example, a renamed tab…): not written back
export const external = Annotation.define();

// ---------------------------------------------------------------------------------------------------------------
// theme

// the editor's background and its dimmest text: line numbers and comments stay readable (WCAG AA, 4.5 : 1 or more;
// they were 2.8 : 1 and 3.9 : 1)
export const INK = { bg: '#15181d', gutter: '#7c8796', comment: '#8a94a2', text: '#dfe3e8' };

const theme = EditorView.theme({
  // 13 px at 1.45 (18.85 px lines, like a code editor's default): 18+ lines fit at the default dock size on a 900 px tall screen
  '&.cm-editor': { height: '100%', fontSize: '13px', color: INK.text, backgroundColor: INK.bg },
  '.cm-scroller': { fontFamily: '"JetBrains Mono", "Cascadia Code", "SFMono-Regular", Menlo, Consolas, monospace', lineHeight: '1.45' },
  '.cm-content': { caretColor: '#b9a5ff', padding: '6px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#b9a5ff', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'rgba(155, 123, 255, 0.28) !important' },
  '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.035)' },
  '.cm-gutters': { backgroundColor: INK.bg, color: INK.gutter, border: 'none', borderRight: '1px solid #262b32' },
  '.cm-activeLineGutter': { backgroundColor: 'rgba(255, 255, 255, 0.035)', color: '#aab3be' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 8px', minWidth: '34px' },
  '.cm-foldPlaceholder': { backgroundColor: '#2a2f36', border: 'none', color: '#aab3be', padding: '0 6px' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'rgba(41, 199, 230, 0.18)', outline: '1px solid rgba(41, 199, 230, 0.45)' },
  '.cm-nonmatchingBracket': { backgroundColor: 'rgba(255, 74, 58, 0.25)' },
  '.cm-selectionMatch': { backgroundColor: 'rgba(255, 178, 62, 0.14)' },
  '.cm-searchMatch': { backgroundColor: 'rgba(255, 178, 62, 0.25)', outline: '1px solid rgba(255, 178, 62, 0.5)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(255, 178, 62, 0.5)' },
  '.cm-panels': { backgroundColor: '#1d2127', color: '#dfe3e8' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid #2f343c' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid #2f343c' },
  '.cm-panel.cm-search': { padding: '6px 30px 6px 8px', fontFamily: 'Inter, system-ui, sans-serif', fontSize: '12.5px' },
  '.cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label': { fontSize: '12.5px' },
  '.cm-textfield': { backgroundColor: '#121418', border: '1px solid #3a4049', borderRadius: '6px', color: '#eceef1', padding: '3px 6px' },
  '.cm-textfield:focus': { outline: '2px solid #9b7bff', outlineOffset: '-1px' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: '#2a2f36', border: '1px solid #3a4049', borderRadius: '6px', color: '#eceef1', padding: '3px 9px' },
  '.cm-button:hover': { backgroundColor: '#343a42' },
  '.cm-panel.cm-search [name=close]': { color: '#aab3be', fontSize: '18px', right: '8px', top: '4px' },
  '.cm-tooltip': { backgroundColor: '#1f2329', border: '1px solid #3a4049', borderRadius: '8px', color: '#dfe3e8', boxShadow: '0 8px 24px rgba(0,0,0,0.45)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: '"JetBrains Mono", Menlo, Consolas, monospace', fontSize: '12.5px', maxHeight: '15em' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'rgba(155, 123, 255, 0.3)', color: '#fff' },
  '.cm-completionDetail': { color: '#8f99a4', fontStyle: 'normal', marginLeft: '10px' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: '#c9b8ff', fontWeight: '700' },
  '.cm-completionInfo': { padding: '6px 9px', maxWidth: '320px', fontFamily: 'Inter, system-ui, sans-serif', fontSize: '12.5px', lineHeight: '1.45' },
  '.cm-completionIcon': { opacity: '0.75', width: '1.1em', paddingRight: '0.5em' },
  '.cm-tooltip-lint': { padding: '0' },
  '.cm-diagnostic': { padding: '5px 9px', fontFamily: 'Inter, system-ui, sans-serif', fontSize: '12.5px', maxWidth: '420px' },
  '.cm-diagnostic-error': { borderLeft: '3px solid #ff4a3a' },
  '.cm-diagnostic-warning': { borderLeft: '3px solid #ffb23e' },
  '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy #ff4a3a', textUnderlineOffset: '3px' },
  '.cm-lintRange-warning': { backgroundImage: 'none', textDecoration: 'underline wavy #ffb23e', textUnderlineOffset: '3px' },
  '.cm-lint-marker': { width: '0.9em', height: '0.9em' },
  '.cm-gutter-lint': { width: '1.1em' },
}, { dark: true });

const highlight = HighlightStyle.define([
  { tag: [t.controlKeyword, t.operatorKeyword], color: '#c4a8ff' },
  { tag: [t.keyword, t.definitionKeyword, t.modifier, t.self], color: '#a98cff' },
  { tag: [t.typeName, t.standard(t.typeName)], color: '#ffc46b' },
  { tag: t.namespace, color: '#ffc46b' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#5fd4ee' },
  { tag: t.function(t.definition(t.variableName)), color: '#7fe3f7', fontWeight: '600' },
  { tag: t.propertyName, color: '#a7dcef' },
  { tag: [t.number, t.bool, t.null], color: '#ff9a7a' },
  { tag: [t.string, t.special(t.string)], color: '#9fe08e' },
  { tag: [t.character, t.escape], color: '#7fe0c0' },
  { tag: [t.lineComment, t.blockComment], color: INK.comment, fontStyle: 'italic' },
  { tag: [t.processingInstruction, t.meta], color: '#ff86b8' },
  { tag: t.special(t.name), color: '#ffb0d2' },
  { tag: [t.arithmeticOperator, t.logicOperator, t.bitwiseOperator, t.compareOperator, t.updateOperator, t.definitionOperator, t.derefOperator], color: '#c9d1da' },
  { tag: [t.paren, t.squareBracket, t.brace, t.angleBracket, t.separator], color: '#97a2ae' },
  { tag: t.labelName, color: '#ffc46b' },
  { tag: t.invalid, color: '#ff4a3a' },
]);

// pin names and built-in objects, which the C++ grammar sees as plain identifiers
const coreWords = new MatchDecorator({
  regexp: /\b(?:(HIGH|LOW|INPUT|OUTPUT|INPUT_PULLUP|INPUT_PULLDOWN|LED_BUILTIN|A\d{1,2}|D\d{1,2}|LSBFIRST|MSBFIRST|CHANGE|RISING|FALLING|DEC|HEX|BIN|OCT|PI|DEG_TO_RAD|RAD_TO_DEG)|(Serial\d?|Wire1?|SPI|EEPROM|String|ESP|WiFi|SerialBT|FastLED|IrReceiver))\b/g,
  decoration: m => (m[1] ? constMark : objMark),
});
const constMark = Decoration.mark({ class: 'ide-cm-const' });
const objMark = Decoration.mark({ class: 'ide-cm-obj' });
const coreWordPlugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = coreWords.createDeco(view); }
  update(u) { this.decorations = coreWords.updateDeco(u, this.decorations); }
}, { decorations: v => v.decorations });
const coreWordTheme = EditorView.baseTheme({
  '.ide-cm-const': { color: '#ff9a7a' },
  '.ide-cm-obj': { color: '#ffc46b' },
});

// ---------------------------------------------------------------------------------------------------------------
// inline messages at the end of lines with errors, and the executing line

class MessageWidget extends WidgetType {
  constructor(msg, severity) { super(); this.msg = msg; this.severity = severity; }
  eq(o) { return o.msg === this.msg && o.severity === this.severity; }
  toDOM() {
    const el = document.createElement('span');
    el.className = `ide-cm-inline ${this.severity}`;
    el.textContent = this.msg;
    el.title = this.msg;
    return el;
  }
  ignoreEvent() { return false; }
}
const setInline = StateEffect.define();
const inlineField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setInline)) deco = e.value;
    return deco;
  },
  provide: f => EditorView.decorations.from(f),
});

const setExec = StateEffect.define();
const execLine = Decoration.line({ class: 'ide-cm-exec' });
const execField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setExec)) continue;
      const n = e.value;
      deco = n > 0 && n <= tr.state.doc.lines ? Decoration.set([execLine.range(tr.state.doc.line(n).from)]) : Decoration.none;
    }
    return deco;
  },
  provide: f => EditorView.decorations.from(f),
});
const extraTheme = EditorView.baseTheme({
  '.ide-cm-exec': { backgroundColor: 'rgba(52, 209, 122, 0.08)', boxShadow: 'inset 2px 0 0 rgba(52, 209, 122, 0.7)' },
  '.ide-cm-inline': {
    marginLeft: '18px', padding: '0 8px', borderRadius: '5px', fontFamily: 'Inter, system-ui, sans-serif', fontSize: '12px',
    whiteSpace: 'nowrap', verticalAlign: 'baseline', cursor: 'default',
  },
  '.ide-cm-inline.error': { color: '#ff8a7e', backgroundColor: 'rgba(255, 74, 58, 0.12)' },
  '.ide-cm-inline.warning': { color: '#ffcb7a', backgroundColor: 'rgba(255, 178, 62, 0.1)' },
});

// diagnostics: [{ line, col, msg, severity }] in this document's lines → lint underlines + end-of-line messages
export function showDiagnostics(view, list) {
  const doc = view.state.doc;
  const diags = [], marks = [], seen = new Set();
  for (const d of list) {
    if (!(d.line > 0)) continue;
    const ln = doc.line(Math.min(d.line, doc.lines));
    const text = ln.text;
    let from = ln.from + Math.max(0, Math.min(text.length, (d.col || 1) - 1));
    // underline the word at the column (or the whole line's code when there is no column)
    let to = from;
    if (d.col > 0) { const m = /^[\w.]+|^./.exec(text.slice(from - ln.from)); to = from + (m ? m[0].length : 0); }
    if (to <= from) { const lead = text.length - text.trimStart().length; from = ln.from + lead; to = ln.to; }
    diags.push({ from, to: Math.max(from, to), severity: d.severity === 'warning' ? 'warning' : 'error', message: d.msg, source: d.source });
    if (!seen.has(ln.number)) {
      seen.add(ln.number);
      marks.push(Decoration.widget({ widget: new MessageWidget(d.msg, d.severity === 'warning' ? 'warning' : 'error'), side: 1 }).range(ln.to));
    }
  }
  marks.sort((a, b) => a.from - b.from);
  view.dispatch(setDiagnostics(view.state, diags));
  view.dispatch({ effects: setInline.of(Decoration.set(marks, true)) });
}

export function showExecLine(view, line) {
  view.dispatch({ effects: setExec.of(line || 0) });
}

// put the cursor at line:col and scroll it into the middle
export function jumpTo(view, line, col = 1) {
  const doc = view.state.doc;
  const ln = doc.line(Math.max(1, Math.min(line, doc.lines)));
  const pos = ln.from + Math.max(0, Math.min(ln.length, col - 1));
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
  view.focus();
}

// Auto Format the whole document as one undoable change, keeping the cursor on the same line
export function formatDocument(view) {
  const before = view.state.doc.toString();
  const after = formatCpp(before);
  if (after === before) return false;
  const line = view.state.doc.lineAt(view.state.selection.main.head).number;
  // replace only the part that changed so the undo step and scroll position stay small
  const changes = diff(before, after);
  const doc = view.state.update({ changes }).state.doc;
  const ln = doc.line(Math.min(line, doc.lines));
  const indent = /^\s*/.exec(ln.text)[0].length;
  view.dispatch({ changes, selection: { anchor: ln.from + indent }, userEvent: 'input.format', scrollIntoView: true });
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// autocomplete and hover help. ctx() → { board, libs, text } where text is every tab of the sketch.

function analysis(ctx) {
  const c = ctx();
  const key = c.text + '\u0000' + (c.board?.type || c.board?.name || '');
  if (analysis.key !== key) { analysis.key = key; analysis.value = analyzeSketch(c.text, c.libs, c.board); }
  return { ...c, info: analysis.value };
}

const libMethodOptions = (cls, libs) => {
  for (const L of Object.values(libs)) {
    const spec = L.classes?.[cls];
    if (!spec) continue;
    const docs = LIB_DOCS[cls] || {};
    const out = Object.entries(spec.methods || {}).map(([name, ret]) => ({
      label: name, type: 'method', detail: docs[name]?.[0] || `${ret} ${name}()`, info: docs[name]?.[1], boost: docs[name] ? 1 : 0,
    }));
    for (const [name, type] of Object.entries(spec.fields || {})) out.push({ label: name, type: 'property', detail: String(type) });
    return out;
  }
  return [];
};
const staticOptions = (cls, libs) => {
  for (const L of Object.values(libs)) {
    const spec = L.classes?.[cls];
    if (!spec?.statics) continue;
    return Object.entries(spec.statics).map(([name, v]) => (v && typeof v === 'object'
      ? { label: name, type: 'function', detail: `static ${v.ret || ''} ${name}()`.replace(/\s+/g, ' ') }
      : { label: name, type: 'constant', detail: `= ${v}` }));
  }
  return [];
};

const inCommentOrString = (state, pos) => {
  const node = syntaxTree(state).resolveInner(pos, -1);
  return /Comment|String|CharLiteral/.test(node.name) && !/SystemLibString/.test(node.name);
};

export function completionSource(ctx) {
  return context => {
    const { state, pos } = context;
    // #include <… : the libraries that work on this board
    const inc = context.matchBefore(/#\s*include\s*[<"][\w.]*$/);
    if (inc) {
      const { libs, board } = ctx();
      const start = inc.text.search(/[<"][\w.]*$/) + 1;
      const opener = inc.text[start - 1];
      const ok = (L) => !L.boards || !board || L.boards.includes(board.core) || L.boards.includes(board.type);
      const options = Object.entries(libs).filter(([h, L]) => ok(L) && h !== 'Arduino.h').map(([h, L]) => ({
        label: h, type: 'namespace', info: L.doc || undefined, apply: h + (opener === '<' ? '>' : '"'),
      }));
      return { from: inc.from + start, options, validFor: /^[\w.]*$/ };
    }
    if (inCommentOrString(state, pos)) return null;
    // obj.method / obj->method / arr[i].method
    const member = context.matchBefore(/([A-Za-z_]\w*)(?:\[[^\]\n]*\])?\s*(?:\.|->)\s*\w*$/);
    if (member) {
      const m = /([A-Za-z_]\w*)(?:\[[^\]\n]*\])?\s*(?:\.|->)\s*(\w*)$/.exec(member.text);
      const { info, board, libs } = analysis(ctx);
      const k = objectKind(m[1], info, board);
      if (!k) return null;
      const options = k.kind === 'lib' ? libMethodOptions(k.cls, libs) : builtinMethods(k.kind);
      return options.length ? { from: pos - m[2].length, options, validFor: /^\w*$/ } : null;
    }
    // Class::CONSTANT
    const scoped = context.matchBefore(/([A-Za-z_]\w*)::\w*$/);
    if (scoped) {
      const m = /([A-Za-z_]\w*)::(\w*)$/.exec(scoped.text);
      const options = staticOptions(m[1], ctx().libs);
      return options.length ? { from: pos - m[2].length, options, validFor: /^\w*$/ } : null;
    }
    const word = context.matchBefore(/[A-Za-z_]\w*/);
    if (!word || (word.from === word.to && !context.explicit)) return null;
    if (!context.explicit && word.to - word.from < 2) return null;
    const { info, board } = analysis(ctx);
    const options = coreCompletions(board);
    const have = new Set(options.map(o => o.label));
    const add = o => { if (!have.has(o.label)) { have.add(o.label); options.push(o); } };
    const own = word.text;
    for (const [name, o] of info.objects) add({ label: name, type: 'variable', detail: o.cls, info: `${o.cls} object (${o.header}).`, boost: 2 });
    for (const [cls, c] of info.classes) add({ label: cls, type: 'class', detail: c.header, info: LIBDOC(c.header, ctx) });
    for (const [k, c] of info.constants) add({ label: k, type: 'constant', detail: `= ${c.value}`, info: `From ${c.header}.` });
    for (const [k, f] of info.functions) add({ label: k, type: 'function', detail: `${f.ret} ${k}()`, info: `From ${f.header}.` });
    for (const k of info.userFns) if (k !== own) add({ label: k, type: 'function', detail: 'in this sketch', boost: 1 });
    for (const k of info.userVars) if (k !== own) add({ label: k, type: 'variable', detail: 'in this sketch', boost: 1 });
    for (const k of info.defines) if (k !== own) add({ label: k, type: 'constant', detail: '#define', boost: 1 });
    return { from: word.from, options, validFor: /^\w*$/ };
  };
}
const LIBDOC = (header, ctx) => ctx().libs[header]?.doc || undefined;

function tip(title, text) {
  const dom = document.createElement('div');
  dom.className = 'ide-tip';
  const b = document.createElement('div');
  b.className = 'ide-tip-t';
  b.textContent = title;
  dom.append(b);
  if (text) {
    const p = document.createElement('div');
    p.className = 'ide-tip-d';
    p.textContent = text;
    dom.append(p);
  }
  return { dom };
}
const tipTheme = EditorView.baseTheme({
  '.ide-tip': { padding: '7px 10px', maxWidth: '380px', fontFamily: 'Inter, system-ui, sans-serif', fontSize: '12.5px', lineHeight: '1.45' },
  '.ide-tip-t': { fontFamily: '"JetBrains Mono", Menlo, Consolas, monospace', color: '#7fe3f7', fontSize: '12.5px', marginBottom: '3px', wordBreak: 'break-word' },
  '.ide-tip-d': { color: '#c4cad1' },
});

// the help for the word (or #include header) at pos, as a tooltip, or null
export function docAt(view, pos, ctx) {
  const { state } = view;
  const line = state.doc.lineAt(pos);
  // the header name on an #include line
  const inc = /^\s*#\s*include\s*[<"]([^>"]+)[>"]/.exec(line.text);
  if (inc) {
    const { libs, board } = ctx();
    const L = libs[inc[1]];
    const at = line.text.indexOf(inc[1]);
    if (pos < line.from + at || pos > line.from + at + inc[1].length) return null;
    const works = !L || !L.boards || !board || L.boards.includes(board.core) || L.boards.includes(board.type);
    const text = !L ? `This lab has no library called ${inc[1]}. Open the library list to see the ones it supports.`
      : works ? L.doc : (L.boardHint || `${inc[1]} does not work on the ${board.name}.`);
    return { pos: line.from + at, end: line.from + at + inc[1].length, above: true, create: () => tip(inc[1], text) };
  }
  const w = state.wordAt(pos);
  if (!w) return null;
  if (inCommentOrString(state, w.from + 1)) return null;
  const name = state.sliceDoc(w.from, w.to);
  if (!/^[A-Za-z_]/.test(name)) return null;
  const { info, board, libs } = analysis(ctx);
  const before = state.sliceDoc(Math.max(line.from, w.from - 80), w.from);
  const member = /([A-Za-z_]\w*)(?:\[[^\]\n]*\])?\s*(?:\.|->)\s*$/.exec(before);
  let out = null;
  if (member) {
    const k = objectKind(member[1], info, board);
    if (k) {
      const d = methodDoc(k.kind, k.cls, name);
      if (d) out = [d[0], d[1]];
      else if (k.kind === 'lib') {
        const ret = Object.values(libs).find(L => L.classes?.[k.cls])?.classes[k.cls].methods?.[name];
        if (ret) out = [`${ret} ${k.cls}::${name}()`, `A method of ${k.cls} (${k.header}).`];
      }
    }
  } else {
    const d = coreDoc(name, board);
    if (d) out = [d.title, d.text];
    else if (info.objects.has(name)) {
      const o = info.objects.get(name);
      out = [`${o.cls} ${name}`, libs[o.header]?.doc || `An object from ${o.header}.`];
    } else if (info.classes.has(name)) {
      const c = info.classes.get(name);
      out = [`class ${name}  (${c.header})`, libs[c.header]?.doc];
    } else if (info.constants.has(name)) {
      const c = info.constants.get(name);
      out = [`${name} = ${c.value}`, `A constant from ${c.header}.`];
    } else if (info.functions.has(name)) {
      const f = info.functions.get(name);
      out = [`${f.ret} ${name}()`, `A function from ${f.header}.`];
    }
  }
  if (!out) return null;
  return { pos: w.from, end: w.to, above: true, create: () => tip(out[0], out[1]) };
}

export function hoverSource(ctx) {
  return hoverTooltip((view, pos) => docAt(view, pos, ctx), { hoverTime: 350 });
}

// the same help from the keyboard: Ctrl+Shift+Space shows it for the word at the cursor, Esc, typing or moving hide it
const setDocTip = StateEffect.define();
const docTip = StateField.define({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setDocTip)) return e.value;
    return tr.docChanged || tr.selection ? null : v;
  },
  provide: f => showTooltip.from(f),
});
export const docKeys = ctx => [
  {
    key: 'Ctrl-Shift-Space',
    run: view => {
      const at = view.state.selection.main.head;
      const t = docAt(view, at, ctx) || (at > 0 ? docAt(view, at - 1, ctx) : null);
      view.dispatch({ effects: setDocTip.of(t || { pos: at, above: true, create: () => tip('No help here', 'Put the cursor on a function, a constant, a library object or an #include name.') }) });
      return true;
    },
  },
  { key: 'Escape', run: view => { if (!view.state.field(docTip, false)) return false; view.dispatch({ effects: setDocTip.of(null) }); return true; } },
];

// ---------------------------------------------------------------------------------------------------------------

// one zero-size, fixed layer on <body> for the editors' tooltips (they position themselves; the layer takes no room)
let tipHost = null;
function tooltipHost() {
  if (!tipHost || !tipHost.isConnected) tipHost = document.querySelector('body > .ide-tiphost');
  if (!tipHost) {
    tipHost = document.createElement('div');
    tipHost.className = 'ide-tiphost';
    tipHost.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:1000;';
    document.body.append(tipHost);
  }
  return tipHost;
}

// the extensions of one sketch tab: ctx() as above, onChange(text) after the user's edits, onFormat(view)
// the workspace's own keys on top of CodeMirror's: Tab indents, Shift+Alt+F is Auto Format (the IDE's Ctrl/Cmd+T
// would open a browser tab instead, so the editor uses the IDE's other binding)
export const ideKeys = onFormat => [
  indentWithTab,
  { key: 'Shift-Alt-f', run: v => { onFormat(v); return true; } },
];

export function editorExtensions({ ctx, onChange, onFormat }) {
  return [
    basicSetup,
    cpp(),
    indentUnit.of('  '),
    EditorState.tabSize.of(2),
    theme,
    syntaxHighlighting(highlight),
    coreWordPlugin,
    coreWordTheme,
    extraTheme,
    tipTheme,
    search({ top: true }),
    // tooltips live on <body>: the dock clips its own content, and completion help must not be cut off
    tooltips({ parent: tooltipHost(), position: 'fixed' }),
    lintGutter(),
    inlineField,
    execField,
    autocompletion({ override: [completionSource(ctx)], icons: true, maxRenderedOptions: 80 }),
    hoverSource(ctx),
    docTip,
    keymap.of([...docKeys(ctx), ...ideKeys(onFormat)]),
    EditorView.updateListener.of(u => {
      if (u.docChanged && !u.transactions.some(tr => tr.annotation(external))) onChange(u.state.doc.toString());
    }),
    EditorView.contentAttributes.of({ 'aria-label': 'Sketch code. Tab indents; press Escape, then Tab, to move on', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
  ];
}

// the smallest single change that turns `before` into `after`
function diff(before, after) {
  let a = 0;
  while (a < before.length && a < after.length && before[a] === after[a]) a++;
  let b = 0;
  while (b < before.length - a && b < after.length - a && before[before.length - 1 - b] === after[after.length - 1 - b]) b++;
  return { from: a, to: before.length - b, insert: after.slice(a, after.length - b) };
}

// a tab's text changed outside the editor: the transaction spec that brings an editor state up to date (keeps the
// cursor and the undo history), or null when it already matches
export function syncSpec(state, text) {
  const before = state.doc.toString();
  return before === text ? null : { changes: diff(before, text), annotations: external.of(true) };
}

export { EditorView, EditorState };
