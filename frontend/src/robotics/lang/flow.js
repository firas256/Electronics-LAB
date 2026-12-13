// R-lang — "used uninitialized" warnings, worded like GCC's -Wuninitialized / -Wmaybe-uninitialized.
// A definite-assignment pass that runs alongside code generation over one function body (codegen.js drives it):
// local numbers and pointers declared without a value are tracked, and a read that comes before every path has
// written them warns. On a real board such a variable holds whatever was left in that RAM while the simulator gives
// 0, so the warning is what tells the user that the sketch only works here by luck.
//
// It errs on the quiet side: a read waits until the statement is done (`x = …`, `&x` or a reference argument turn it
// into a write), a read inside an if / ?: / && of a loop that assigns the variable somewhere is taken as a
// loop-carried value (`if (i > 0) use(prev); prev = v;`), a variable a loop assigns is not reported after it as
// "may be" (the `if (i == 0 || v < lo) lo = v;` minimum pattern), and code after return / break / continue is not checked.

const isTrue = c => !c || (c.k === 'num' && !c.f && c.v !== 0n) || (c.k === 'bool' && c.v);

// names a loop assigns with `=`, takes the address of, or passes bare to a call (maybe a reference parameter)
function writtenNames(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const x of node) writtenNames(x, out); return out; }
  if (node.k === 'asg' && node.op === '=' && node.a?.k === 'id') out.add(node.a.name);
  if (node.k === 'un' && node.op === '&' && node.a?.k === 'id') out.add(node.a.name);
  if (node.k === 'call') for (const a of node.args || []) if (a.k === 'id') out.add(a.name);
  for (const k in node) if (typeof node[k] === 'object') writtenNames(node[k], out);
  return out;
}

export class Flow {
  constructor(warn) {
    this.warn = warn;          // (node, msg)
    this.da = new Set();       // tracked variables written on every path to here
    this.ever = new Set();     // written on some path before here
    this.q = [];               // reads of the current statement, not yet reported
    this.dead = false;         // this path has ended (return / break / continue)
    this.cd = 0;               // how deep in conditional code (if / else / case / ?: / && / ||) we are
    this.loops = [];           // enclosing loops: { names it assigns, cd of its body }
    this.jumps = [];           // enclosing loops and switches: the states at their `break`s
    this.fromLoop = new Set(); // assigned inside a loop: no "may be" warning for these
    this.warned = new Set();
  }
  track(sym) { sym.flow = this; }
  read(sym, node) {
    if (sym.flow !== this || this.dead) return null;
    const e = { sym, node, off: this.loops.some(l => this.cd > l.cd && l.names.has(sym.name)) };
    this.q.push(e);
    return e;
  }
  cancel(e) { if (e) e.off = true; }
  write(sym) {
    const f = sym?.flow;
    if (!f) return;
    if (f !== this) { f.da.add(sym); f.ever.add(sym); return; }   // a lambda writing a captured local
    this.flush(sym);
    this.da.add(sym);
    this.ever.add(sym);
  }
  flush(only = null) {
    const keep = [];
    for (const e of this.q) {
      if (only && e.sym !== only) { keep.push(e); continue; }
      const { sym, node } = e;
      if (e.off || this.da.has(sym) || this.warned.has(sym) || this.fromLoop.has(sym)) continue;
      this.warned.add(sym);
      this.warn(node, this.ever.has(sym)
        ? `'${sym.name}' may be used uninitialized in this function [-Wmaybe-uninitialized]: on some paths it never gets a value, and on a real board it then holds leftover memory (the simulator reads 0)`
        : `'${sym.name}' is used uninitialized in this function [-Wuninitialized]: give it a starting value, e.g. ${sym.name} = 0, because on a real board it holds leftover memory (the simulator reads 0)`);
    }
    this.q = keep;
  }
  save() { this.flush(); return { da: new Set(this.da), dead: this.dead }; }
  restore(s) { this.da = new Set(s.da); this.dead = s.dead; }
  // paths meet: a variable counts as written only if every path still running wrote it
  join(states) {
    const live = states.filter(s => !s.dead);
    if (!live.length) { this.da = new Set(); this.dead = true; return; }
    this.da = new Set([...live[0].da].filter(x => live.every(s => s.da.has(x))));
    this.dead = false;
  }
  end() { this.flush(); this.dead = true; }

  // ---- control flow: codegen.js calls these around the statements it compiles ----
  loopStart(names) {
    const s0 = this.save();
    this.loops.push({ names: writtenNames(names), cd: this.cd, ever: new Set(this.ever) });
    this.jumps.push([]);
    return s0;
  }
  // while / for: the body may never run, unless it is `while (true)` / `for (;;)`, which only a break leaves
  loopEnd(cond, s0) {
    this.flush();
    this.popLoop();
    const exits = this.jumps.pop();
    if (isTrue(cond)) this.join(exits);
    else this.join([s0, ...exits]);
  }
  // do … while: the body runs at least once
  doEnd() {
    this.flush();
    this.popLoop();
    this.join([this.save(), ...this.jumps.pop()]);
  }
  popLoop() {
    const l = this.loops.pop();
    for (const s of this.ever) if (!l.ever.has(s)) this.fromLoop.add(s);
  }
  brk() {
    const j = this.jumps[this.jumps.length - 1];
    if (j) j.push(this.save());
    this.end();
  }
  switchStart() { this.jumps.push([]); this.cd++; return this.save(); }
  // a case label is reached from the switch itself or by falling through the case above
  caseLabel(s0) { this.join([this.save(), s0]); }
  switchEnd(s0, hasDefault) {
    this.cd--;
    const exits = this.jumps.pop();
    this.join([this.save(), ...exits, ...(hasDefault ? [] : [s0])]);
  }
}
