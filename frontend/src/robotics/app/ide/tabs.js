// Code workspace — sketch tabs, merged for the compiler the way the Arduino IDE builds a sketch:
// the main .ino first, then the other .ino tabs in alphabetical order, concatenated; an `#include "name.h"` line
// whose name is one of the sketch's .h tabs is replaced by that tab's text (recursively, honouring `#pragma once`;
// include guards work through the compiler's own preprocessor). Every merged line remembers where it came from, so
// compiler errors and the running line map back to the right tab and line.
// Storage (APP.md): project.code[devId] is the main file's text, project.tabs[devId] = [{ name, text }] the extra tabs.

const INCLUDE_LOCAL = /^\s*#\s*include\s*"([^"]+)"/;
const MAX_INCLUDE_DEPTH = 16;

// main tab name, e.g. "Line_follower.ino" for a project called "Line follower"
export function sketchName(project) {
  const base = String(project?.name || '').normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s-]+/g, '_').slice(0, 40);
  return `${/^[A-Za-z_]/.test(base) ? base : `sketch${base ? `_${base}` : ''}`}.ino`;
}

// Merge the main text with the extra tabs → { source, map(line) → { tab, line } | null, lines }
// `main` is the main tab's name, used for its lines.
export function mergeTabs(mainText, tabs = [], main = 'sketch.ino') {
  const byName = new Map(tabs.map(t => [t.name, t]));
  const out = [], from = [];
  const once = new Set();
  const add = (text, name, depth, stack) => {
    const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
    if (/^\s*#\s*pragma\s+once\b/m.test(text)) once.add(name);
    lines.forEach((line, i) => {
      const m = INCLUDE_LOCAL.exec(line);
      const h = m && byName.get(m[1]);
      if (h && /\.h$/i.test(h.name)) {
        const loop = stack.includes(h.name) || depth >= MAX_INCLUDE_DEPTH;
        out.push(loop ? `#error "${h.name}" includes itself (directly or through another tab), so it can never end` : once.has(h.name) ? '' : `// ${line.trim()}`);
        from.push({ tab: name, line: i + 1 });
        if (!loop && !once.has(h.name)) add(h.text, h.name, depth + 1, [...stack, h.name]);
        return;
      }
      if (/^\s*#\s*pragma\s+once\b/.test(line)) line = '';
      out.push(line);
      from.push({ tab: name, line: i + 1 });
    });
  };
  add(mainText, main, 0, [main]);
  const inos = tabs.filter(t => /\.ino$/i.test(t.name)).sort((a, b) => a.name.localeCompare(b.name));
  for (const t of inos) add(t.text, t.name, 0, [t.name]);
  return {
    source: out.join('\n'),
    lines: from,
    map: line => (line >= 1 && line <= from.length ? from[line - 1] : null),
  };
}

// compile errors/warnings [{ line, col, msg }] of a merged sketch → the same with { tab, line } of the original
export function mapDiagnostics(list = [], merged, main) {
  return list.map(d => {
    const at = d.line > 0 ? merged.map(d.line) : null;
    const notes = d.notes?.map(n => {
      const a = n.line > 0 ? merged.map(n.line) : null;
      return { ...n, tab: a ? a.tab : (n.file || main), line: a ? a.line : n.line };
    });
    return { ...d, ...(notes && { notes }), tab: at ? at.tab : main, line: at ? at.line : d.line, mergedLine: d.line };
  });
}

// the full source of one board (main + tabs), as the compiler and sim.upload need it
export function sketchSource(project, devId) {
  return mergeTabs(project?.code?.[devId] ?? '', project?.tabs?.[devId] || [], sketchName(project)).source;
}

// Check a new tab name. Returns { ok, name, error } — name gets ".ino" when no extension was typed.
export function checkTabName(raw, existing = [], main = 'sketch.ino') {
  let name = String(raw || '').trim();
  if (!name) return { ok: false, error: 'Type a name for the new tab.' };
  if (!/\.[A-Za-z]+$/.test(name)) name += '.ino';
  if (!/\.(ino|h)$/i.test(name)) return { ok: false, error: 'Tabs can be .ino files (more code) or .h headers. Use one of those endings.' };
  if (!/^[A-Za-z_][\w-]*\.(ino|h)$/i.test(name)) return { ok: false, error: 'Use letters, numbers, - and _ only, starting with a letter.' };
  if (name.toLowerCase() === main.toLowerCase() || existing.some(n => n.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: `The sketch already has a tab called ${name}.` };
  }
  return { ok: true, name };
}
