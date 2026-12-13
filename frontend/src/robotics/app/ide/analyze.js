// Code workspace — a quick look at a sketch for autocomplete and hover help: which libraries it includes (with
// their `requires`, only those that work on the board), which library objects it declares (`Servo arm;`,
// `Adafruit_SSD1306 display(128, 64, &Wire);`, `Servo legs[4];`), library globals (Wire, FastLED, IrReceiver…),
// String variables, and the sketch's own functions, variables and #defines. Regex-based on purpose: it must work
// while the code is half-typed and does not compile.

const libOk = (lib, board) => !lib.boards || !board || lib.boards.includes(board.core) || lib.boards.includes(board.type);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const stripComments = t => t.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '').replace(/"(?:\\.|[^"\\\n])*"/g, '""');

export function analyzeSketch(text, libs = {}, board = null) {
  const src = stripComments(String(text || ''));
  const includes = [];
  const add = h => {
    if (includes.includes(h) || !libs[h] || !libOk(libs[h], board)) return;
    includes.push(h);
    for (const r of libs[h].requires || []) add(r);
  };
  for (const m of String(text || '').matchAll(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm)) add(m[1].trim());

  const classes = new Map();           // class name → { header, spec }
  const constants = new Map();         // name → { header, value }
  const functions = new Map();         // name → { header, ret }
  const objects = new Map();           // variable → { cls, header }
  for (const h of includes) {
    const L = libs[h];
    for (const [cls, spec] of Object.entries(L.classes || {})) if (!classes.has(cls)) classes.set(cls, { header: h, spec });
    for (const [k, v] of Object.entries(L.constants || {})) constants.set(k, { header: h, value: v });
    for (const [k, f] of Object.entries(L.functions || {})) functions.set(k, { header: h, ret: f.ret || 'auto' });
    for (const [k, g] of Object.entries(L.globals || {})) {
      if (g.boards && board && !g.boards.includes(board.core) && !g.boards.includes(board.type)) continue;
      objects.set(k, { cls: g.cls, header: h });
    }
  }
  if (classes.size) {
    const names = [...classes.keys()].sort((a, b) => b.length - a.length).map(esc).join('|');
    // "Servo legs[4], arm;"  "Adafruit_SSD1306 display(128, 64, &Wire);"  "void aim(Servo &s)"
    const decl = new RegExp(`\\b(${names})\\s*(?:<[^>;]*>)?(?=[\\s*&])([^;=({)]*)`, 'g');
    for (const m of src.matchAll(decl)) {
      for (const part of m[2].replace(/\[[^\]]*\]/g, '').split(',')) {
        const name = /^\s*[*&]*\s*([A-Za-z_]\w*)\s*$/.exec(part)?.[1];
        if (name) objects.set(name, { cls: m[1], header: classes.get(m[1]).header });
      }
    }
  }
  const strings = new Set([...src.matchAll(/\bString\s+&?\s*([A-Za-z_]\w*)/g)].map(m => m[1]));
  const userFns = new Set();
  for (const m of src.matchAll(/^[ \t]*(?:static\s+|inline\s+)*[A-Za-z_][\w:<>]*[\s*&]+([A-Za-z_]\w*)\s*\([^;{}]*\)\s*(?:const\s*)?\{/gm)) {
    if (!['if', 'for', 'while', 'switch', 'return'].includes(m[1])) userFns.add(m[1]);
  }
  const userVars = new Set();
  const TYPE = '(?:const\\s+|static\\s+|volatile\\s+|unsigned\\s+|signed\\s+)*(?:int|long|short|float|double|byte|bool|boolean|char|word|String|size_t|u?int(?:8|16|32|64)_t|auto)';
  for (const m of src.matchAll(new RegExp(`\\b${TYPE}\\s*[*&]?\\s+([A-Za-z_]\\w*(?:\\s*(?:\\[[^\\]]*\\])*\\s*(?:=[^;,]*)?\\s*,\\s*[*&]?\\s*[A-Za-z_]\\w*)*)`, 'g'))) {
    for (const part of m[1].split(',')) {
      const name = /^\s*[*&]?\s*([A-Za-z_]\w*)/.exec(part)?.[1];
      if (name && !userFns.has(name)) userVars.add(name);
    }
  }
  const defines = new Set([...src.matchAll(/^\s*#\s*define\s+([A-Za-z_]\w*)/gm)].map(m => m[1]));
  return { includes, classes, constants, functions, objects, strings, userFns, userVars, defines };
}

// what kind of thing `name` is when followed by "." / "->": { kind: 'serial' | 'string' | 'esp' | 'lib', cls?, header? } | null
export function objectKind(name, info, board) {
  if (info.objects.has(name)) return { kind: 'lib', ...info.objects.get(name) };
  if (board?.serial?.some(s => s.name === name)) return { kind: 'serial' };
  if (info.strings.has(name)) return { kind: 'string' };
  if (name === 'ESP' && board && board.core !== 'avr') return { kind: 'esp' };
  return null;
}
