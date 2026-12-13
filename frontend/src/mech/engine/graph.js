// Mechanics Lab — design analysis, part 2: joins rigid bodies into mechanisms. Each mechanism has one input (its
// drive, or any body when undriven); every other body's position is a function of the input angle q, found by
// walking the mesh graph outward. Loops must agree with the tree or the mechanism jams.
import { TAU, deg, fmtNum } from './geom.js';
import { label } from './analyze.js';

const prob = (level, code, parts, msg, fix) => ({ level, code, parts, msg, fix });
// efficiency of a path: a self-locking stage (≤ 0) dominates, otherwise efficiencies multiply
const comb = (x, y) => (x > 0 && y > 0 ? x * y : Math.min(x, y));
const SAMPLES = [0, 0.7, 1.9, 3.3, 4.6, 5.9];

export function buildMechanisms(A) {
  const { bodies, edges, problems, drives, info } = A;
  const adj = bodies.map(() => []);
  edges.forEach((e, n) => { adj[e.a].push(n); adj[e.b].push(n); });

  // connected groups of bodies
  const compOf = new Int32Array(bodies.length).fill(-1);
  const comps = [];
  for (let s = 0; s < bodies.length; s++) {
    if (compOf[s] >= 0) continue;
    const list = [s]; compOf[s] = comps.length;
    for (let k = 0; k < list.length; k++) for (const n of adj[list[k]]) {
      const o = edges[n].a === list[k] ? edges[n].b : edges[n].a;
      if (compOf[o] < 0) { compOf[o] = comps.length; list.push(o); }
    }
    comps.push({ idx: comps.length, bodies: list, edges: [], drives: [], locked: false, lockMsg: '' });
  }
  edges.forEach((e, n) => comps[compOf[e.a]].edges.push(n));
  for (const d of drives) comps[compOf[d.body]].drives.push(d.p.id);

  // walk outward from a root; a step is { b, p, e, fwd } (fwd: the edge is used from its a side to its b side)
  function walk(root) {
    const parent = new Map([[root, null]]), order = [], tree = new Set(), bad = [];
    const queue = [root];
    while (queue.length) {
      const v = queue.shift();
      for (const n of adj[v]) {
        const e = edges[n];
        const fwd = e.a === v, w = fwd ? e.b : e.a;
        if (parent.has(w) || tree.has(n)) continue;
        if (!fwd && !e.inv) bad.push({ e: n, code: 'backdrive' });
        else if (!fwd && e.etaBAs <= 0) bad.push({ e: n, code: 'selflock' });
        const st = { b: w, p: v, e: n, fwd };
        parent.set(w, st); order.push(st); tree.add(n); queue.push(w);
      }
    }
    return { root, parent, order, tree, bad };
  }

  for (const c of comps) {
    if (c.drives.length > 1) {
      c.locked = true; c.lockMsg = 'Two drives are fighting';
      problems.push(prob('error', 'two-drives', [...c.drives], `${c.drives.join(' and ')} both drive the same mechanism, so they fight each other and nothing moves.`, 'Remove one drive, or split the gear train so each drive has its own.'));
    }
    let W;
    if (c.drives.length) W = walk(info.get(c.drives[0]).body);
    else {
      const cand = [...c.bodies].sort((x, y) => (bodies[x].kind === 'rot' ? 0 : 1) - (bodies[y].kind === 'rot' ? 0 : 1));
      W = cand.map(walk).find(w => !w.bad.length) || walk(cand[0]);
    }
    Object.assign(c, { root: W.root, order: W.order, parent: W.parent });
    if (c.drives.length) for (const { e: n, code } of W.bad) {
      const e = edges[n], a = info.get(e.pa), b = info.get(e.pb);
      c.locked = true; c.lockMsg ||= 'Driven from the wrong side';
      if (code === 'selflock') problems.push(prob('error', 'worm-backdrive', [e.pa, e.pb, c.drives[0]],
        `${label(a)} is self-locking: turning ${label(b)} can't turn it back, so ${c.drives[0]} is stuck.`,
        e.kind === 'worm' ? 'Put the drive on the worm\'s axle, or use a 2-start worm (it can be driven backwards).' : 'Put the drive on the lead screw\'s axle, or use the 8 mm lead screw.'));
      else problems.push(prob('error', 'backdrive', [e.pa, e.pb, c.drives[0]],
        { cam: `A follower can't turn its cam: ${c.drives[0]} is on the follower's side of cam ${e.pa}.`, geneva: `A Geneva wheel can't turn its driver: ${c.drives[0]} is on wheel ${e.pb}'s side.` }[e.kind]
          || `A slider can't turn the crank through rod ${e.link}: ${c.drives[0]} is on the slider's side.`,
        'Put the drive on the other side, so it turns the crank, cam or Geneva driver.'));
    }

    // path efficiencies from the input to each body: forward (input drives it), back (it drives the input)
    c.etaF = new Map([[c.root, 1]]); c.etaB = new Map([[c.root, 1]]); c.etaBs = new Map([[c.root, 1]]);
    c.children = new Map(c.bodies.map(b => [b, []]));
    for (const st of c.order) {
      const e = edges[st.e];
      const out = st.fwd ? e.etaAB : e.etaBA, back = st.fwd ? e.etaBA : e.etaAB, backS = st.fwd ? e.etaBAs : e.etaAB;
      c.etaF.set(st.b, c.etaF.get(st.p) * Math.max(out, 1e-3));
      c.etaB.set(st.b, comb(c.etaB.get(st.p), back)); c.etaBs.set(st.b, comb(c.etaBs.get(st.p), backS));
      c.children.get(st.p).push(st.b);
    }

    // position and ratio of every body for input angle q: writes pos[], g[] (d pos / d q); returns null or why it can't
    c.kin = (q, pos, g) => {
      pos[c.root] = q; g[c.root] = 1;
      for (const st of c.order) {
        const e = edges[st.e], x = pos[st.p];
        if (e.lin) {
          const k = st.fwd ? e.k : 1 / e.k;
          pos[st.b] = k * x; g[st.b] = k * g[st.p];
          continue;
        }
        const fn = st.fwd ? e.f : e.inv;
        if (!fn) return { msg: 'It is driven from the wrong side', parts: [e.pa, e.pb] };
        const y = fn(x);
        if (Number.isNaN(y)) return { msg: e.rodFail || 'The linkage can\'t move further', parts: [e.pa, e.pb, e.link].filter(Boolean) };
        const h = 1e-6, yp = fn(x + h), ym = fn(x - h);
        const d = !Number.isNaN(yp) && !Number.isNaN(ym) ? (yp - ym) / (2 * h) : !Number.isNaN(yp) ? (yp - y) / h : !Number.isNaN(ym) ? (y - ym) / h : 0;
        pos[st.b] = y; g[st.b] = d * g[st.p];
      }
      for (const b of c.bodies) {
        const B = bodies[b];
        if (B.kind !== 'lin') continue;
        if (pos[b] < B.lo - 1e-7) return { msg: B.stopLo || B.stops[0] || `${B.parts[0]} reached the end of its travel`, parts: B.parts, body: b, side: -1 };
        if (pos[b] > B.hi + 1e-7) return { msg: B.stopHi || B.stops[B.stops.length - 1] || `${B.parts[0]} reached the end of its travel`, parts: B.parts, body: b, side: 1 };
      }
      return null;
    };
  }

  // loops: every mesh that isn't on the tree must agree with it, or the mechanism jams
  const pos = new Float64Array(bodies.length), g = new Float64Array(bodies.length);
  const pos0 = new Float64Array(bodies.length), g0 = new Float64Array(bodies.length);
  for (const c of comps) {
    if (c.locked) continue;
    const treeEdges = new Set(c.order.map(s => s.e));
    c.kin(0, pos0, g0);
    for (const n of c.edges) {
      if (treeEdges.has(n) || c.locked) continue;
      const e = edges[n];
      let ok = true;
      for (const q of SAMPLES) {
        const why = c.kin(q, pos, g);
        if (why && !why.body) continue;
        const want = e.lin ? e.k * (pos[e.a] - pos0[e.a]) + pos0[e.b] : e.f(pos[e.a]);
        if (Number.isNaN(want) || Math.abs(want - pos[e.b]) > 1e-6 * (1 + Math.abs(want)) + (e.lin ? 1e-9 : 1e-3)) { ok = false; break; }
      }
      if (ok) continue;
      // the parts around the loop: both tree paths up to where they meet, plus this edge
      const up = b => { const out = []; for (let s = c.parent.get(b); s; s = c.parent.get(s.p)) out.push(s); return out; };
      const pa = up(e.a), pb = up(e.b);
      const common = new Set(pa.map(s => s.e).filter(x => pb.some(s => s.e === x)));
      const loop = [...pa, ...pb].filter(s => !common.has(s.e)).map(s => edges[s.e]).concat([e]);
      const ids = [...new Set(loop.flatMap(x => [x.pa, x.pb]))];
      const spurs = loop.every(x => x.kind === 'spur');
      const flip = Math.sign(e.k) !== Math.sign(g[e.b] / (g[e.a] || 1));
      c.locked = true; c.lockMsg = 'Jammed loop';
      problems.push(prob('error', 'jam', ids,
        spurs && flip ? `${ids.join(', ')} mesh in a closed ring with an odd number of gears, so each one tries to turn the next the opposite way: they jam.`
          : `${ids.join(', ')} form a closed loop whose paths disagree about how fast or which way to turn, so the mechanism jams.`,
        spurs && flip ? 'Take one gear out of the ring, or move it so it meshes with only one neighbour.' : 'Remove one mesh or link from the loop so every part is driven along only one path.'));
    }
  }

  // the design pose must be possible, and driven linkages should get round a full turn of the input
  for (const c of comps) {
    if (c.locked) continue;
    const why = c.kin(0, pos, g);
    if (why) {
      c.locked = true; c.lockMsg = why.msg;
      problems.push(prob('error', 'rest', why.parts, `${why.msg} — even before anything moves.`, 'Move or resize the parts so they start inside their range of motion.'));
      continue;
    }
    if (!c.drives.length) {
      if (c.edges.length) {
        const ids = [...new Set(c.edges.flatMap(n => [edges[n].pa, edges[n].pb]))];
        problems.push(prob('warn', 'no-drive', ids, `Nothing drives ${ids.slice(0, 4).join(', ')}${ids.length > 4 ? '…' : ''}.`, 'Add a motor behind one of their axles, or a hand crank on one.'));
      }
      continue;
    }
    if (!c.edges.some(n => !edges[n].lin && edges[n].kind !== 'rope')) continue;      // (a taut rope is linear)
    const dir = Math.sign(info.get(c.drives[0]).props.dir || 1) || 1;
    for (let s = 1; s <= 96; s++) {
      const q = dir * s * TAU / 96, w = c.kin(q, pos, g);
      if (!w) continue;
      const hinge = c.edges.map(n => edges[n]).find(e => e.kind === 'hinge' && !e.grashof);
      const [gr, a, L, b] = hinge ? hinge.links.map(v => fmtNum(v, 0)) : [];
      problems.push(prob('warn', 'will-stop', w.parts, `${w.msg} when ${c.drives[0]} has turned ${fmtNum(deg(s * TAU / 96), 0)}°, so it can't keep turning.`,
        hinge ? `For a crank that goes all the way round it must be the shortest link, and shortest + longest ≤ the other two (Grashof). Here: axles ${gr} mm apart, crank ${a}, rod ${L}, rocker ${b} mm. Use a shorter crank arm or a longer rod.`
          : 'Give it more room to move (a longer guide or rack), or use a smaller crank or cam.'));
      break;
    }
  }
  return { comps, compOf };
}
