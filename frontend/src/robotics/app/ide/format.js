// Code workspace — Auto Format (Ctrl/Cmd+T): a small C++ formatter in the spirit of the IDE's style
// (2-space indent, attached braces, case labels indented inside switch, one blank line at most).
// It only changes whitespace and a few spacing habits, never tokens, so formatted code compiles exactly as before:
// - every line is re-indented from the brace / bracket / parenthesis nesting (continuation lines inside open
//   brackets get 4 extra spaces, a statement continued without brackets gets 4 as well);
// - `case …:` / `default:` sit one level inside their switch, their statements one level deeper;
//   `public:` / `private:` / `protected:` sit at the class's own level;
// - preprocessor lines start at column 0; their backslash-continued lines are left alone;
// - block comments, raw string literals R"(…)" and string/char literals are never touched;
// - `if(` `for(` `while(` `switch(` `catch(` get a space, `){` becomes `) {`, `}else` / `else{` get spaces,
//   commas and the semicolons of a for(;;) header are followed by one space, and binary operators get a space
//   on each side (= == != < <= > >= += -= && || << >> + - / % …; never * or & which may be pointers / references,
//   never inside template arguments like static_cast<int>);
// - a statement followed by the } that closes an earlier line's block (`x();}`) is split onto two lines;
// - trailing spaces are removed and runs of blank lines become one blank line.
// Running it twice gives the same text as running it once.

const KW_PAREN = /\b(if|for|while|switch|catch)\(/g;

// Split one physical line into code / literal / comment segments, carrying the multi-line state.
// state: { block: bool (inside /* */), raw: null | ')delim"' (inside a raw string) }
function scanLine(line, state) {
  const segs = [];
  let i = 0, code = '';
  const flush = () => { if (code) { segs.push({ k: 'code', s: code }); code = ''; } };
  while (i < line.length) {
    if (state.block) {
      const end = line.indexOf('*/', i);
      const stop = end < 0 ? line.length : end + 2;
      segs.push({ k: 'comment', s: line.slice(i, stop) });
      i = stop;
      if (end >= 0) state.block = false;
      continue;
    }
    if (state.raw) {
      const end = line.indexOf(state.raw, i);
      const stop = end < 0 ? line.length : end + state.raw.length;
      segs.push({ k: 'lit', s: line.slice(i, stop) });
      i = stop;
      if (end >= 0) state.raw = null;
      continue;
    }
    const c = line[i], d = line[i + 1];
    if (c === '/' && d === '/') { flush(); segs.push({ k: 'comment', s: line.slice(i) }); break; }
    if (c === '/' && d === '*') { flush(); state.block = true; continue; }
    const raw = /^(?:u8|[uUL])?R"([^()\\\s]{0,16})\(/.exec(line.slice(i));
    if (raw && (i === 0 || !/[A-Za-z0-9_]/.test(line[i - 1]))) {
      flush();
      state.raw = `)${raw[1]}"`;
      segs.push({ k: 'lit', s: raw[0] });
      i += raw[0].length;
      continue;
    }
    if (c === '"' || c === '\'') {
      flush();
      let j = i + 1;
      while (j < line.length && line[j] !== c) j += line[j] === '\\' ? 2 : 1;
      segs.push({ k: 'lit', s: line.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    code += c;
    i++;
  }
  flush();
  return segs;
}

// spacing habits inside one code segment (never across literals or comments). lit: a literal comes before /
// after this segment (it counts as an operand)
function tidy(s, lit = { before: false, after: false }) {
  return padOps(s, lit)
    .replace(KW_PAREN, '$1 (')
    .replace(/\)\{/g, ') {')
    .replace(/\}else\b/g, '} else')
    .replace(/\belse\{/g, 'else {')
    .replace(/,(?=[^\s,)\]])/g, ', ')
    .replace(/;(?=[^\s;)])/g, '; ');
}

const OPS = ['<<=', '>>=', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '&&', '||', '<<', '>>', '=', '<', '>', '+', '-', '/', '%'];
const TYPE_WORDS = /^(?:const\s+)?(?:unsigned\s+)?(?:int|long|short|float|double|char|byte|bool|boolean|word|size_t|String|u?int(?:8|16|32|64)_t|void|auto)\b/;
const NOT_OPERAND = new Set(['return', 'case', 'else', 'do', 'sizeof', 'throw', 'new', 'delete']);

// a space on each side of binary operators (see the list at the top)
function padOps(s, lit) {
  let out = '', i = 0, templ = 0;
  const lastWord = () => /([A-Za-z_]\w*)\s*$/.exec(out)?.[1] || '';
  // is the text before position i the end of an operand?
  const leftOperand = () => {
    const t = out.replace(/\s+$/, '');
    if (!t) return lit.before;
    const c = t[t.length - 1];
    if (c === ')' || c === ']') return true;
    if (!/\w/.test(c)) return false;
    return !NOT_OPERAND.has(lastWord());
  };
  const rightOperand = j => {
    const r = s.slice(j).replace(/^\s+/, '');
    if (!r) return lit.after;
    return /^(?:[\w(!~.{&*]|\+\+|--|[-+]\s*[\w(.])/.test(r);
  };
  while (i < s.length) {
    const op = OPS.find(o => s.startsWith(o, i));
    if (!op) { out += s[i++]; continue; }
    const prev = s[i - 1] || '', next = s[i + op.length] || '';
    // not binary operators: ++ -- -> << >> :: and template brackets, exponents (1e-3), unary signs
    const glued = (op === '+' && (next === '+' || prev === '+')) || (op === '-' && (next === '-' || next === '>' || prev === '-'))
      || ((op === '<' || op === '>') && (next === op || prev === op || (op === '>' && prev === '-')))
      || ((op === '-' || op === '+') && /\d[eE]$/.test(out) && /[0-9.]$/.test(out.slice(0, -1)));
    if (glued) { out += op; i += op.length; continue; }
    if (op === '<' && (/(_cast|template|vector|array)\s*$/.test(out) || TYPE_WORDS.test(s.slice(i + 1).trimStart()))) { templ++; out += op; i++; continue; }
    if (op === '>' && templ > 0) { templ--; out += op; i++; continue; }
    if (leftOperand() && rightOperand(i + op.length)) {
      out = out.replace(/\s+$/, '') + ` ${op} `;
      i += op.length;
      while (s[i] === ' ' || s[i] === '\t') i++;
      continue;
    }
    out += op;
    i += op.length;
  }
  return out;
}

export function formatCpp(src) {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const state = { block: false, raw: null };
  const stack = [];        // one entry per open {: { kind: 'switch' | 'class' | 'block', caseOpen }
  let depth = 0;           // open { … }
  let paren = 0;           // open ( … ) and [ … ] carried over lines
  let pendingSwitch = false, pendingClass = false;
  let continued = false;   // the previous code line stopped mid-statement (no ; { } , or :)
  let body = 0;            // brace-less if / for / while / else headers waiting for their statement
  let ppCont = false;      // inside a backslash-continued preprocessor line
  let blank = 0;

  const opener = () => {
    const kind = pendingSwitch ? 'switch' : pendingClass ? 'class' : 'block';
    pendingSwitch = false; pendingClass = false;
    return { kind, caseOpen: false };
  };
  // nesting and statement state after the code of one line
  const after = code => {
    if (!code) return;
    if (/\bswitch\s*\(/.test(code)) pendingSwitch = true;
    if (/^(class|struct)\b/.test(code) && !/;$/.test(code)) pendingClass = true;
    ({ depth, paren } = count(code, depth, paren, stack, opener));
    const top = stack[stack.length - 1];
    if (/^(case\b|default\s*:)/.test(code) && top?.kind === 'switch') top.caseOpen = true;
    const header = paren === 0 && (/^(\}\s*)?(else\s+)?(if|for|while)\s*\(.*\)$/.test(code) || /^(\}\s*)?(else|do)$/.test(code));
    body = header ? body + 1 : 0;
    continued = paren === 0 && !header && !';{},:'.includes(code.slice(-1)) && !/^(public|private|protected)\s*:/.test(code) && !/\)$/.test(code);
  };
  const codeOf = segs => segs.filter(x => x.k === 'code').map(x => x.s).join('').trim();

  for (let li = 0; li < lines.length; li++) {
    const original = lines[li];
    const saved = { ...state };
    // lines inside a raw string or a block comment keep their exact text
    if (state.raw || state.block) {
      const inRaw = !!state.raw;
      const segs = scanLine(original, state);
      out.push(inRaw ? original : original.replace(/\s+$/, ''));
      blank = 0;
      if (!state.raw && !state.block) after(codeOf(segs));
      continue;
    }
    const trimmed = original.trim();
    if (ppCont) {
      out.push(original.replace(/\s+$/, ''));
      ppCont = /\\$/.test(trimmed);
      continue;
    }
    if (!trimmed) {
      if (++blank <= 1 && out.length) out.push('');
      continue;
    }
    blank = 0;
    if (trimmed.startsWith('#')) {
      out.push(trimmed);
      ppCont = /\\$/.test(trimmed);
      continue;
    }

    const segs = scanLine(trimmed, state);
    const code = codeOf(segs);
    // "x();}" closing an earlier block: the } goes on a line of its own
    const close = trailingClose(segs, code);
    if (close > 0) {
      lines.splice(li, 1, trimmed.slice(0, close), trimmed.slice(close));
      li--;
      Object.assign(state, saved);
      continue;
    }
    const text = segs.map((x, k) => (x.k === 'code' ? tidy(x.s, { before: segs[k - 1]?.k === 'lit', after: segs[k + 1]?.k === 'lit' }) : x.s)).join('').replace(/\s+$/, '');

    let level = depth;
    const top = stack[stack.length - 1];
    const closing = code.startsWith('}');
    if (closing) level -= 1;
    else if (top?.kind === 'switch' && top.caseOpen && !/^(case\b|default\s*:)/.test(code)) level += 1;
    if (top?.kind === 'class' && /^(public|private|protected)\s*:/.test(code)) level -= 1;
    let indent = Math.max(0, level) * 2;
    if (code && !code.startsWith('{') && !closing) {
      if (paren > 0 && !/^[)\]]/.test(code)) indent += 4;
      else if (paren === 0 && body) indent += 2 * body;
      else if (paren === 0 && continued) indent += 4;
    }
    out.push(' '.repeat(indent) + text);
    after(code);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n') + '\n';
}

// where the trailing } of a line starts when it closes a block opened on an earlier line (0 = nothing to split)
function trailingClose(segs, code) {
  if (!/[^{}\s]\s*\}+$/.test(code)) return 0;
  let net = 0;
  for (const ch of code) net += ch === '{' ? 1 : ch === '}' ? -1 : 0;
  if (net >= 0 || code.startsWith('}')) return 0;
  let pos = segs.reduce((n, x) => n + x.s.length, 0);
  for (let k = segs.length - 1; k >= 0; k--) {
    pos -= segs[k].s.length;
    if (segs[k].k !== 'code') continue;
    const m = /\}[\s}]*$/.exec(segs[k].s);
    return m ? pos + m.index : 0;
  }
  return 0;
}

function count(code, depth, paren, stack, opener = () => ({ kind: 'block', caseOpen: false })) {
  for (const ch of code) {
    if (ch === '{') { depth++; stack.push(opener()); }
    else if (ch === '}') { depth = Math.max(0, depth - 1); stack.pop(); }
    else if (ch === '(' || ch === '[') paren++;
    else if (ch === ')' || ch === ']') paren = Math.max(0, paren - 1);
  }
  return { depth, paren };
}
