// Mechanics Lab — design analysis, part 1: puts parts on their axles, groups them into rigid bodies, finds every
// mesh and link (with its kinematic relation and efficiency) and every collision. Part 2 (graph.js) joins the
// bodies into mechanisms. Body coordinates: a rotating body's position is its angle (rad) about its axle's +axis
// from the design pose; a linear body's position is how far (mm) it has moved along its direction from its hole.
import { WALL, MESH_TOL, AXIS, G, layerZ, pointOf, dirOfRot, add, sub, mul, dot, cross, len, unit, perp,
  segDist, TAU, wrapPi, rad, fmtNum, holeName } from './geom.js';
import { PARTS, LINKS, MOTORS, ETA, CAM_BASE, WORM_R, WORM_LEN, CHAIN_PITCH, genevaC, screwEff,
  wormGamma, screwGamma, WORM_MU, SCREW_MU, propsOf } from './parts.js';

const prob = (level, code, parts, msg, fix) => ({ level, code, parts, msg, fix });
const onGrid = v => Number.isFinite(v) && Math.abs(v * 2 - Math.round(v * 2)) < 1e-9;
const fmm = v => `${fmtNum(v, 1)} mm`;

export function normalizeDesign(design) {
  const parts = (design?.parts || []).map(p => ({
    id: String(p.id), type: p.type, props: propsOf(p),
    at: { i: Number(p.at?.i ?? 0), j: Number(p.at?.j ?? 0), layer: Number(p.at?.layer ?? 0) },
    rot: Number(p.rot) || 0,
    ...(p.axis && { axis: p.axis }), ...(p.axle && { axle: String(p.axle) }), ...(p.fixed && { fixed: true }),
  }));
  const links = (design?.links || []).map(l => ({
    id: String(l.id), type: l.type, a: String(l.a), b: String(l.b), props: { ...(LINKS[l.type]?.props || {}), ...(l.props || {}) },
  }));
  return { version: 1, parts, links };
}

// "G1 (24T gear)", "S1 (slider (piston))" …
export function label(x) {
  const t = x.props?.teeth;
  const kind = { gear: 'gear', bevel: 'bevel gear', pulley: 'pulley', sprocket: 'sprocket' }[x.p.type];
  if (kind && t) return `${x.p.id} (${t}T ${kind})`;
  if (x.p.type === 'motor') return `${x.p.id} (${x.props.model} motor)`;
  return `${x.p.id} (${x.def.name.toLowerCase()})`;
}

// belt / chain pitch length around two pulleys of pitch radius r1, r2 with centres C apart
export function wrapLength(r1, r2, C, crossed = false) {
  if (crossed) { const s = r1 + r2; return C > s ? 2 * Math.sqrt(C * C - s * s) + s * (Math.PI + 2 * Math.asin(s / C)) : NaN; }
  const d = r1 - r2;
  return C > Math.abs(d) ? 2 * Math.sqrt(C * C - d * d) + Math.PI * (r1 + r2) + 2 * d * Math.asin(d / C) : NaN;
}
// the closed GT2 belt (even length in mm) or #25 chain (whole links) that fits two pulleys / sprockets
export const stockBelt = Lreq => 2 * Math.ceil((Lreq - 0.5) / 2);
export const stockChain = Lreq => Math.ceil(Lreq / CHAIN_PITCH - 0.05);

// cam radius (mm) in the cam's own frame; φ = 0 is where the lobe points when the cam's rot is 0
export function camRadius(profile, lift, phi) {
  if (profile === 'heart') return CAM_BASE + lift * (1 - Math.abs(wrapPi(phi)) / Math.PI);
  if (profile === 'snail') { const s = ((phi % TAU) + TAU) % TAU; return CAM_BASE + lift * (1 - s / TAU); }
  const e = lift / 2, Rc = CAM_BASE + e;                       // eccentric disc
  return e * Math.cos(phi) + Math.sqrt(Rc * Rc - e * e * Math.sin(phi) ** 2);
}

// Geneva wheel angle (rad, in the driver's sense) for driver pin angle α from the line of centres.
// Engaged while |α| < π/2 − π/n: tan β = a·sin α / (C − a·cos α); otherwise the wheel dwells, locked.
export function genevaAngle(slots, alpha) {
  const step = TAU / slots, m = Math.round(alpha / TAU), d = alpha - m * TAU;
  const ae = Math.PI / 2 - Math.PI / slots, C = genevaC(slots), a = C * Math.sin(Math.PI / slots);
  const beta = Math.abs(d) <= ae ? Math.atan2(a * Math.sin(d), C - a * Math.cos(d)) : Math.sign(d) * Math.PI / slots;
  return m * step + beta;
}

// velocity of a point P on a body turning at 1 rad/s about axis a through c
const spin = (a, c, P) => cross(a, sub(P, c));
const ratioOf = (vA, vB) => dot(vA, vB) / dot(vB, vB);

export function analyze(input) {
  const design = normalizeDesign(input);
  const problems = [];
  const info = new Map();
  const seen = new Set();

  // ---------- 1. known parts, on the wall ----------
  for (const p of design.parts) {
    const def = PARTS[p.type];
    if (!def) { problems.push(prob('error', 'unknown', [p.id], `${p.id} is a "${p.type}", a part this lab doesn't have.`, 'Delete it and pick a part from the catalog.')); continue; }
    if (seen.has(p.id)) { problems.push(prob('error', 'duplicate', [p.id], `Two parts are both called ${p.id}.`, 'Give every part its own name.')); continue; }
    seen.add(p.id);
    const { i, j, layer } = p.at;
    if (!onGrid(i) || !onGrid(j) || !Number.isInteger(layer)) {
      problems.push(prob('error', 'grid', [p.id], `${p.id} is between holes at ${holeName(p.at)}.`, 'Snap it to a hole (or a half-hole slot) and a whole layer number.'));
      continue;
    }
    if (i < 0 || j < 0 || i > WALL.cols - 1 || j > WALL.rows - 1 || layer < 0 || layer >= WALL.layers) {
      problems.push(prob('error', 'wall', [p.id], `${p.id} is off the build wall at ${holeName(p.at)}, layer ${layer}.`, `Keep parts on holes 0–${WALL.cols - 1} across, 0–${WALL.rows - 1} up and layers 0–${WALL.layers - 1}.`));
      continue;
    }
    info.set(p.id, { p, def, props: p.props, c: pointOf(p.at), geo: def.geo(p.props), body: -1 });
  }
  const X = id => info.get(id);
  const all = [...info.values()];
  const of = (...types) => all.filter(x => types.includes(x.p.type));

  // ---------- 2. axles ----------
  const axles = of('axle');
  for (const x of axles) {
    const ax = AXIS[x.p.axis] ? x.p.axis : 'z', L = Math.max(1, Math.round(x.props.len));
    x.axisName = ax; x.a = AXIS[ax];
    const { i, j, layer } = x.p.at;
    if (ax === 'z') {
      x.p0 = [x.c[0], x.c[1], layerZ(layer) - 4]; x.p1 = [x.c[0], x.c[1], layerZ(Math.min(WALL.layers - 1, layer + L - 1)) + 4];
      if (layer + L > WALL.layers) problems.push(prob('warn', 'axle-long', [x.p.id], `Axle ${x.p.id} is longer than the ${WALL.layers} layers in front of the wall.`, `Make it ${WALL.layers - layer} layers long.`));
    } else {
      x.p0 = x.c; x.p1 = add(x.c, mul(x.a, 8 * L));
      const end = ax === 'x' ? i + L : j + L, max = ax === 'x' ? WALL.cols - 1 : WALL.rows - 1;
      if (end > max) problems.push(prob('error', 'wall', [x.p.id], `Axle ${x.p.id} runs off the edge of the wall.`, 'Make it shorter or move it in.'));
    }
  }
  for (let m = 0; m < axles.length; m++) for (let n = m + 1; n < axles.length; n++) {
    const A = axles[m], B = axles[n];
    const shrink = (x) => [add(x.p0, mul(x.a, 0.6)), sub(x.p1, mul(x.a, 0.6))];
    const [a0, a1] = shrink(A), [b0, b1] = shrink(B);
    if (segDist(a0, a1, b0, b1) < 3.99) problems.push(prob('error', 'axle-cross', [A.p.id, B.p.id], `Axles ${A.p.id} and ${B.p.id} run into each other.`, 'Move one of them, make it shorter, or put it in another layer.'));
  }
  const onAxle = (ax, P, ext = 0) => {
    const t = dot(sub(P, ax.p0), ax.a), L = dot(sub(ax.p1, ax.p0), ax.a);
    return len(perp(sub(P, ax.p0), ax.a)) < 0.6 && t >= -0.6 - ext && t <= L + 0.6 + ext;
  };

  // ---------- 3. rotating parts onto axles ----------
  const rotary = all.filter(x => x.def.mount === 'axle');
  for (const x of rotary) {
    let ax = null;
    if (x.p.axle) {
      ax = axles.find(a => a.p.id === x.p.axle);
      if (!ax || !onAxle(ax, x.c)) {
        problems.push(prob('error', 'no-axle', [x.p.id], `${label(x)} is no longer on axle ${x.p.axle}.`, 'Move it back onto its axle, or onto another one.'));
        continue;
      }
    } else ax = axles.find(a => onAxle(a, x.c));
    if (!ax) {
      problems.push(prob('error', 'no-axle', [x.p.id], `${label(x)} isn't on an axle.`, `Put an axle through hole ${holeName(x.p.at)} that reaches layer ${x.p.at.layer}, or move the part onto an axle.`));
      continue;
    }
    x.axle = ax; x.a = ax.a; x.axisName = ax.axisName;
    x.s = dot(sub(x.c, ax.p0), ax.a);                                     // where along the axle it sits
    if (x.p.type === 'leadscrew') {
      if (ax.axisName === 'z') { problems.push(prob('error', 'screw-axis', [x.p.id], `Lead screw ${x.p.id} sticks straight out of the wall, so its nut can't ride along the wall.`, 'Put it on an axle that runs along the wall (axis x or y).')); x.axle = null; continue; }
      if (!onAxle(ax, add(x.c, mul(ax.a, x.props.len)))) problems.push(prob('error', 'screw-long', [x.p.id, ax.p.id], `Lead screw ${x.p.id} (${x.props.len} mm) is longer than the axle it is on.`, `Use an axle at least ${Math.ceil(x.props.len / 8)} holes long, or a shorter screw.`));
    }
    if (ax.axisName !== 'z' && !['leadscrew', 'worm'].includes(x.p.type) && x.geo.ro > x.c[2] - 1)
      problems.push(prob('error', 'wall-hit', [x.p.id], `${label(x)} is too big for an axle at layer ${x.p.at.layer}: it would scrape the wall.`, `Put this axle at layer ${Math.min(WALL.layers - 1, Math.ceil((x.geo.ro + 1 - 4) / 8))} or higher, or use a smaller part.`));
  }
  // two parts in the same spot on one axle
  for (const ax of axles) {
    const on = rotary.filter(x => x.axle === ax).map(x => {
      const w = x.p.type === 'leadscrew' ? x.props.len : ax.axisName === 'z' ? 7.9 : (x.geo.w || 6);
      return x.p.type === 'leadscrew' ? [x, x.s, x.s + w] : [x, x.s - w / 2, x.s + w / 2];
    }).sort((a, b) => a[1] - b[1]);
    for (let m = 0; m + 1 < on.length; m++) if (on[m + 1][1] < on[m][2] - 0.1)
      problems.push(prob('error', 'same-spot', [on[m][0].p.id, on[m + 1][0].p.id], `${label(on[m][0])} and ${label(on[m + 1][0])} are in the same spot on axle ${ax.p.id}.`, 'Move one of them to another layer of the axle.'));
  }

  // ---------- 4. motors ----------
  const motors = of('motor');
  for (const x of motors) {
    const m = MOTORS[x.props.model];
    if (!m) { problems.push(prob('error', 'unknown', [x.p.id], `Motor ${x.p.id} has an unknown model "${x.props.model}".`, `Choose one of: ${Object.keys(MOTORS).join(', ')}.`)); continue; }
    if (x.props.volts != null && x.props.volts > m.vmax)
      problems.push(prob('warn', 'overvolt', [x.p.id], `Motor ${x.p.id} is rated for at most ${m.vmax} V but is set to ${x.props.volts} V. A real one would overheat; here it runs at ${m.vmax} V.`, `Set it to ${m.vn} V, or use a motor made for ${x.props.volts} V.`));
    let ax = x.p.axle ? axles.find(a => a.p.id === x.p.axle) : null;
    if (!ax) ax = axles.find(a => a.axisName === 'z' && a.p.at.i === x.p.at.i && a.p.at.j === x.p.at.j && a.p.at.layer === 0)
      || axles.find(a => a.axisName !== 'z' && onAxle(a, x.c, 8));
    if (!ax) {
      problems.push(prob('error', 'motor-axle', [x.p.id], `Motor ${x.p.id} has no axle to drive.`, `Put an axle in hole ${holeName(x.p.at)} starting at layer 0 (the motor sits behind the wall), or put the motor at the end of an axle along the wall.`));
      continue;
    }
    x.axle = ax; x.a = ax.a; x.axisName = ax.axisName;
  }
  for (let m = 0; m < motors.length; m++) for (let n = m + 1; n < motors.length; n++) {
    const A = motors[m], B = motors[n];
    if (!A.axle || !B.axle || A.axisName !== 'z' || B.axisName !== 'z') continue;
    if (Math.hypot(A.c[0] - B.c[0], A.c[1] - B.c[1]) < A.geo.ro + B.geo.ro - 0.5)
      problems.push(prob('error', 'motor-bump', [A.p.id, B.p.id], `Motors ${A.p.id} and ${B.p.id} bump into each other behind the wall.`, `Move them at least ${fmm(A.geo.ro + B.geo.ro)} apart.`));
  }

  // ---------- 5. rigid bodies ----------
  const bodies = [];
  const newBody = (kind, x, extra) => {
    const b = { idx: bodies.length, id: 'b:' + x.p.id, kind, parts: [], J: 0, m: 0, grav: [], drag: 0, ...extra };
    bodies.push(b); return b;
  };
  const join = (b, x) => {
    x.body = b.idx; b.parts.push(x.p.id);
    if (b.kind === 'rot') {
      b.J += x.def.J(x.props);
      const cg = x.def.cg(x.props);
      if (cg > 0 && b.axisName === 'z') b.grav.push({ m: x.def.mass(x.props), cg, phi0: rad(x.p.rot) });
    } else b.m += x.def.mass(x.props);
  };
  for (const ax of axles) { const b = newBody('rot', ax, { axisName: ax.axisName, a: ax.a, axle: ax.p.id, drag: 0.0004 }); join(b, ax); }
  for (const x of [...rotary, ...motors]) {
    if (!x.axle) continue;
    if (x.props.free) join(newBody('rot', x, { axisName: x.axisName, a: x.a, axle: x.axle.p.id, drag: 0.0002, free: true }), x);
    else join(bodies[X(x.axle.p.id).body], x);
  }
  const linear = all.filter(x => x.def.mount === 'guide');
  for (const x of linear) {
    x.u = x.p.type === 'weight' ? [0, 1, 0] : dirOfRot(x.p.rot);
    join(newBody('lin', x, { u: x.u, lo: -Infinity, hi: Infinity, stops: [] }), x);
  }
  const B = x => bodies[x.body];

  // ---------- 6. meshes and links → edges ----------
  const edges = [];
  const meshed = new Set();
  const edge = (kind, A, Bx, e) => {
    const ed = { kind, a: A.body, b: Bx.body, pa: A.p.id, pb: Bx.p.id, etaAB: ETA[kind] ?? 1, etaBA: ETA[kind] ?? 1, ...e };
    if (ed.lin) { ed.f = v => ed.k * v; ed.inv = v => v / ed.k; }
    ed.etaBAs ??= ed.etaBA;
    edges.push(ed); meshed.add(A.p.id); meshed.add(Bx.p.id);
    return ed;
  };
  const sameBody = (A, Bx) => A.body === Bx.body;
  const ready = x => x.body >= 0 && (x.def.mount !== 'axle' || x.axle);

  // spur pairs (parallel axles, same plane)
  const gears = of('gear').filter(ready);
  const collidable = rotary.filter(x => ready(x) && !['door', 'arm', 'leadscrew', 'worm'].includes(x.p.type));
  const meshPairs = new Set();
  const pairKey = (A, Bx) => [A.p.id, Bx.p.id].sort().join('|');
  for (let m = 0; m < gears.length; m++) for (let n = m + 1; n < gears.length; n++) {
    const A = gears[m], Bx = gears[n];
    if (A.axisName !== Bx.axisName || sameBody(A, Bx)) continue;
    const dv = sub(Bx.c, A.c), along = dot(dv, A.a), d = len(perp(dv, A.a)), need = A.geo.r + Bx.geo.r;
    if (Math.abs(d - need) > MESH_TOL) continue;
    if (Math.abs(along) < 1) {
      const P = add(A.c, mul(unit(perp(dv, A.a)), A.geo.r));
      // direction from the contact point, size exactly the tooth ratio (it doesn't change with small centre errors)
      const k = Math.sign(ratioOf(spin(A.a, A.c, P), spin(Bx.a, Bx.c, P))) * A.geo.r / Bx.geo.r;
      edge('spur', A, Bx, { lin: true, k, text: `${A.props.teeth}T → ${Bx.props.teeth}T` });
      meshPairs.add(pairKey(A, Bx));
    } else if (Math.abs(Math.abs(along) - 8) < 0.5 && A.axisName === 'z')
      problems.push(prob('warn', 'layer-miss', [A.p.id, Bx.p.id], `${label(A)} and ${label(Bx)} are the right distance apart to mesh, but one is in layer ${A.p.at.layer} and the other in layer ${Bx.p.at.layer}.`, 'Move one of them into the other\'s layer.'));
  }

  // bevel pairs (crossing axles; each gear sits the other's pitch radius from the crossing point)
  const bevels = of('bevel').filter(ready);
  for (let m = 0; m < bevels.length; m++) for (let n = m + 1; n < bevels.length; n++) {
    const A = bevels[m], Bx = bevels[n];
    if (Math.abs(dot(A.a, Bx.a)) > 1e-6 || sameBody(A, Bx)) continue;
    // crossing point O of the two axis lines
    const w = sub(A.c, Bx.c), n3 = cross(A.a, Bx.a);
    if (Math.abs(dot(w, n3)) > 0.5) continue;                         // axes don't cross
    const O = add(A.c, mul(A.a, -dot(w, A.a)));                      // axes are perpendicular
    const dA = len(sub(A.c, O)), dB = len(sub(Bx.c, O));
    if (Math.abs(dA - Bx.geo.r) > 0.5 || Math.abs(dB - A.geo.r) > 0.5) continue;
    const P = add(add(O, mul(unit(sub(A.c, O)), Bx.geo.r)), mul(unit(sub(Bx.c, O)), A.geo.r));
    const k = Math.sign(ratioOf(spin(A.a, A.c, P), spin(Bx.a, Bx.c, P))) * A.geo.r / Bx.geo.r;
    edge('bevel', A, Bx, { lin: true, k, text: `bevel ${A.props.teeth}T → ${Bx.props.teeth}T` });
  }

  // worm and wheel (a spur gear on a crossing axle)
  const selfLocking = [];
  for (const W of of('worm').filter(ready)) for (const Gx of gears) {
    if (Math.abs(dot(W.a, Gx.a)) > 1e-6) continue;
    const dv = sub(Gx.c, W.c);
    if (Math.abs(dot(dv, Gx.a)) > 1 || Math.abs(dot(dv, W.a)) > WORM_LEN / 2 - 2) continue;
    const off = sub(sub(dv, mul(W.a, dot(dv, W.a))), mul(Gx.a, dot(dv, Gx.a)));
    if (Math.abs(len(off) - (WORM_R + Gx.geo.r)) > MESH_TOL) continue;
    const lead = W.props.starts * Math.PI, gam = wormGamma(W.props.starts);
    const P = sub(Gx.c, mul(unit(off), Gx.geo.r));                    // pitch point, on the wheel's rim toward the worm
    // the worm's thread pushes the wheel's teeth like a nut: −lead/2π along the worm axis per radian (right-hand)
    const k = ratioOf(mul(W.a, -lead / TAU), spin(Gx.a, Gx.c, P));
    const ek = screwEff(gam, WORM_MU.kinetic), es = screwEff(gam, WORM_MU.static);
    edge('worm', W, Gx, { lin: true, k, etaAB: ek.fwd, etaBA: ek.back, etaBAs: es.back, selfLock: es.back <= 0,
      text: `${W.props.starts}-start worm → ${Gx.props.teeth}T` });
    if (es.back <= 0) selfLocking.push(W.p.id);
  }

  // rack and pinion (pinion on an axle through the wall, rack in the same layer)
  for (const R of of('rack').filter(ready)) {
    const b = B(R); let found = false;
    for (const Gx of gears) {
      if (Gx.axisName !== 'z' || Math.abs(Gx.c[2] - R.c[2]) > 1) continue;
      const w = sub(Gx.c, R.c), D = len(perp(w, R.u)), s = dot(w, R.u);
      if (Math.abs(D - Gx.geo.r) > MESH_TOL || s < -2 || s > R.props.len + 2) continue;
      const P = sub(Gx.c, mul(unit(perp(w, R.u)), Gx.geo.r));
      edge('rack', Gx, R, { lin: true, k: dot(spin(Gx.a, Gx.c, P), R.u), text: `${Gx.props.teeth}T pinion → rack` }); // mm per rad = ±r
      b.lo = Math.max(b.lo, s - R.props.len + 4); b.hi = Math.min(b.hi, s - 4);
      b.stops.push(`Rack ${R.p.id} ran off the end of pinion ${Gx.p.id}`);
      found = true;
    }
    if (!found) problems.push(prob('warn', 'loose', [R.p.id], `Rack ${R.p.id} doesn't touch any gear.`, 'Line it up with a pinion in the same layer: the pinion\'s centre must be exactly its pitch radius (teeth ÷ 2 mm) from the rack\'s line.'));
  }

  // lead screw and nut
  for (const N of of('nut').filter(ready)) {
    const b = B(N); let found = false;
    for (const S of of('leadscrew').filter(ready)) {
      const w = sub(N.c, S.c), s = dot(w, S.a);
      if (len(perp(w, S.a)) > 0.6 || s < -0.6 || s > S.props.len + 0.6) continue;
      if (s < 10 || s > S.props.len - 10) { problems.push(prob('error', 'nut-end', [N.p.id, S.p.id], `Nut ${N.p.id} hangs off the end of lead screw ${S.p.id}.`, 'Move it at least 10 mm in from either end of the screw.')); found = true; continue; }
      N.u = S.a; b.u = S.a;
      const gam = screwGamma(S.props.lead), ek = screwEff(gam, SCREW_MU.kinetic), es = screwEff(gam, SCREW_MU.static);
      edge('screw', S, N, { lin: true, k: -S.props.lead / TAU, etaAB: ek.fwd, etaBA: ek.back, etaBAs: es.back, selfLock: es.back <= 0,
        text: `${S.props.lead} mm lead screw` });
      if (es.back <= 0) selfLocking.push(S.p.id);
      b.lo = 10 - s; b.hi = S.props.len - 10 - s;
      b.stops.push(`Nut ${N.p.id} reached the end of lead screw ${S.p.id}`);
      found = true;
    }
    if (!found) problems.push(prob('warn', 'loose', [N.p.id], `Nut ${N.p.id} isn't on a lead screw.`, 'Place it on the lead screw\'s line, in the same layer.'));
  }

  // cam and follower
  for (const F of of('follower').filter(ready)) {
    const b = B(F); let found = false;
    for (const C of of('cam').filter(ready)) {
      if (C.axisName !== 'z' || Math.abs(C.c[2] - F.c[2]) > 1) continue;
      const w = sub(F.c, C.c), d0 = dot(w, F.u);
      if (len(perp(w, F.u)) > 1 || d0 <= 0) continue;
      const Rmax = CAM_BASE + C.props.lift;
      if (d0 > Rmax + 0.01) continue;
      found = true;
      if (d0 < CAM_BASE - 0.5) { problems.push(prob('error', 'inside-cam', [F.p.id, C.p.id], `Follower ${F.p.id} sits inside cam ${C.p.id}.`, `Move it out to the cam's edge: ${CAM_BASE} mm (2 holes) from the cam's centre.`)); continue; }
      const psiU = Math.atan2(F.u[1], F.u[0]), phi0 = rad(C.p.rot), prof = C.props.profile, lift = C.props.lift;
      const ed = edge('cam', C, F, { lin: false, text: `${prof} cam, ${lift} mm lift`,
        f: th => Math.max(0, camRadius(prof, lift, psiU - phi0 - th) - d0) });
      if (prof === 'snail') {
        // turning clockwise drives the step of a snail cam into the follower: it jams
        ed.block = (o, n) => { const po = psiU - phi0 - o, pn = psiU - phi0 - n; return pn > po && Math.floor(pn / TAU) > Math.floor(po / TAU); };
        ed.blockMsg = `Snail cam ${C.p.id} turned clockwise: its step hit follower ${F.p.id}. Snail cams must turn counter-clockwise`;
      }
      b.lo = 0; b.hi = Math.min(b.hi, F.props.travel);
      b.stops.push(`Follower ${F.p.id} hit the top of its guide`);
      if (Rmax - d0 > F.props.travel + 1e-6) problems.push(prob('error', 'travel', [F.p.id, C.p.id], `Cam ${C.p.id} lifts ${fmm(Rmax - d0)} but follower ${F.p.id}'s guide only allows ${fmm(F.props.travel)}: it will jam at the top.`, 'Use a longer follower guide or a cam with less lift.'));
    }
    if (!found) problems.push(prob('warn', 'loose', [F.p.id], `Follower ${F.p.id} doesn't rest on a cam.`, `Point it straight away from a cam's centre, in the cam's layer, with its tip ${CAM_BASE} mm from the centre.`));
  }

  // Geneva driver and wheel
  for (const D of of('geneva_drive').filter(ready)) for (const Wx of of('geneva_wheel').filter(ready)) {
    if (D.axisName !== 'z' || Wx.axisName !== 'z' || Math.abs(D.c[2] - Wx.c[2]) > 1) continue;
    const d = Math.hypot(Wx.c[0] - D.c[0], Wx.c[1] - D.c[1]);
    if (Math.abs(d - genevaC(Wx.props.slots)) > MESH_TOL && Math.abs(d - genevaC(D.props.slots)) > MESH_TOL) continue;
    if (D.props.slots !== Wx.props.slots) { problems.push(prob('error', 'geneva-slots', [D.p.id, Wx.p.id], `Geneva driver ${D.p.id} is made for ${D.props.slots} slots but wheel ${Wx.p.id} has ${Wx.props.slots}.`, 'Set both to the same number of slots.')); continue; }
    const n = Wx.props.slots, a0 = wrapPi(rad(D.p.rot) - Math.atan2(Wx.c[1] - D.c[1], Wx.c[0] - D.c[0]));
    edge('geneva', D, Wx, { lin: false, text: `Geneva ${n}-slot step`, f: th => -(genevaAngle(n, a0 + th) - genevaAngle(n, a0)) });
    meshPairs.add(pairKey(D, Wx));
  }

  // links: belts, chains, rods, ropes
  const linkSeen = new Set();
  const lengths = {};
  for (const l of design.links) {
    const A = X(l.a), Bx = X(l.b), kind = LINKS[l.type] ? l.type : null;
    if (!kind) { problems.push(prob('error', 'unknown', [l.id], `Link ${l.id} is a "${l.type}", which this lab doesn't have.`, 'Use a belt, chain, rod or rope.')); continue; }
    if (!A || !Bx) { problems.push(prob('error', 'link-end', [l.id], `${LINKS[kind].name} ${l.id} isn't attached at both ends.`, 'Attach both ends to parts, or delete it.')); continue; }
    if (!ready(A) || !ready(Bx)) continue;
    const key = pairKey(A, Bx) + kind;
    if (linkSeen.has(key)) { problems.push(prob('error', 'link-twice', [l.id], `${A.p.id} and ${Bx.p.id} are joined by two ${kind}s.`, 'Delete one of them.')); continue; }
    linkSeen.add(key);
    if (kind === 'belt' || kind === 'chain') {
      const want = kind === 'belt' ? 'pulley' : 'sprocket';
      if (A.p.type !== want || Bx.p.type !== want) { problems.push(prob('error', 'link-type', [l.id, A.p.id, Bx.p.id], `A ${kind} only goes around two ${want}s.`, `Attach ${l.id} to two ${want}s.`)); continue; }
      if (A.axisName !== Bx.axisName || Math.abs(dot(sub(Bx.c, A.c), A.a)) > 1) { problems.push(prob('error', 'belt-plane', [l.id, A.p.id, Bx.p.id], `${A.p.id} and ${Bx.p.id} aren't lined up, so ${kind} ${l.id} would run off.`, 'Put both on parallel axles in the same layer.')); continue; }
      const C = len(perp(sub(Bx.c, A.c), A.a));
      if (C < A.geo.ro + Bx.geo.ro) {
        problems.push(prob('error', 'collide', [A.p.id, Bx.p.id], `${label(A)} and ${label(Bx)} overlap.`, `Move them at least ${fmm(A.geo.ro + Bx.geo.ro)} apart.`));
        meshPairs.add(pairKey(A, Bx));                                  // reported once, here
        continue;
      }
      const crossed = kind === 'belt' && !!l.props.crossed;
      const Lreq = wrapLength(A.geo.r, Bx.geo.r, C, crossed);
      if (kind === 'belt') {
        const have = l.props.length ?? stockBelt(Lreq);
        lengths[l.id] = { need: Lreq, have, stock: stockBelt(Lreq) };
        if (have < Lreq - 0.5) { problems.push(prob('error', 'belt-short', [l.id, A.p.id, Bx.p.id], `Belt ${l.id} is too short: ${have} mm, but going around ${A.p.id} and ${Bx.p.id} needs ${fmm(Lreq)}.`, `Use a ${stockBelt(Lreq)} mm belt, or move the pulleys closer.`)); continue; }
        if (have > Lreq + 2) { problems.push(prob('error', 'belt-loose', [l.id, A.p.id, Bx.p.id], `Belt ${l.id} is too loose: ${have} mm around a ${fmm(Lreq)} path. It would jump teeth.`, `Use a ${stockBelt(Lreq)} mm belt, or move the pulleys further apart.`)); continue; }
      } else {
        const have = l.props.links ?? stockChain(Lreq);
        lengths[l.id] = { need: Lreq / CHAIN_PITCH, have, stock: stockChain(Lreq) };
        if (have * CHAIN_PITCH < Lreq - 0.5) { problems.push(prob('error', 'belt-short', [l.id, A.p.id, Bx.p.id], `Chain ${l.id} is too short: ${have} links, but it needs ${stockChain(Lreq)}.`, `Use ${stockChain(Lreq)} links, or move the sprockets closer.`)); continue; }
        if (have * CHAIN_PITCH > Lreq + 1.5 * CHAIN_PITCH) { problems.push(prob('error', 'belt-loose', [l.id, A.p.id, Bx.p.id], `Chain ${l.id} is too slack: ${have} links where ${stockChain(Lreq)} fit.`, `Take out links to make it ${stockChain(Lreq)} long.`)); continue; }
      }
      const k = (A.props.teeth / Bx.props.teeth) * dot(A.a, Bx.a) * (crossed ? -1 : 1);   // average ratio = tooth ratio
      edge(kind, A, Bx, { lin: true, k, link: l.id, text: `${kind === 'belt' ? (crossed ? 'crossed belt' : 'belt') : 'chain'} ${A.props.teeth}T → ${Bx.props.teeth}T` });
    } else if (kind === 'rope') {
      const [D, Wt] = A.p.type === 'drum' ? [A, Bx] : [Bx, A];
      if (D.p.type !== 'drum' || Wt.p.type !== 'weight') { problems.push(prob('error', 'link-type', [l.id], `A rope goes from a winch drum to a weight.`, `Attach ${l.id} to a drum and a weight.`)); continue; }
      if (D.axisName !== 'z') { problems.push(prob('error', 'rope-axis', [l.id, D.p.id], `Drum ${D.p.id} must turn on an axle through the wall to wind a hanging rope.`, 'Move the drum to an axle that comes out of the wall.')); continue; }
      const r = D.props.d / 2, hw = Wt.geo.h / 2;
      if (Wt.c[1] + hw > D.c[1] - r - 4) { problems.push(prob('error', 'rope-above', [l.id, Wt.p.id], `Weight ${Wt.p.id} must hang below drum ${D.p.id}.`, 'Move the weight lower than the drum.')); continue; }
      if (Math.abs(Wt.c[2] - D.c[2]) > 9) { problems.push(prob('error', 'rope-layer', [l.id, Wt.p.id], `Weight ${Wt.p.id} hangs in a different layer from drum ${D.p.id}.`, 'Put the weight in the drum\'s layer (or the next one).')); continue; }
      const side = Wt.c[0] >= D.c[0] ? 1 : -1;
      const P = add(D.c, [side * r, 0, 0]);
      const k = dot(spin(D.a, D.c, P), [0, 1, 0]), b = B(Wt);
      // a rope only pulls: once the weight is down on the floor (or on a part under it) the drum can keep paying out
      // rope (it goes slack), and turning back first takes the slack up before the weight lifts again
      edge('rope', D, Wt, { lin: false, k, link: l.id, side, text: `${D.props.d} mm drum → rope`, f: th => Math.max(b.lo, k * th), inv: v => v / k });
      b.lo = Math.max(b.lo, hw - Wt.c[1]); b.hi = Math.min(b.hi, D.c[1] - r - 4 - hw - Wt.c[1]);
      b.stops.push(`Weight ${Wt.p.id} is on the floor`, `Weight ${Wt.p.id} reached drum ${D.p.id}`);
      if (b.lo > 1e-9) problems.push(prob('error', 'floor', [Wt.p.id], `Weight ${Wt.p.id} is below the floor.`, 'Move it up so it hangs above the bottom edge of the wall.'));
    } else {                                                          // rod
      const pin = x => ['crankarm', 'arm', 'door'].includes(x.p.type);
      const [Rr, Lx] = pin(A) ? [A, Bx] : [Bx, A];
      if (!pin(Rr) || (!pin(Lx) && Lx.p.type !== 'slider')) { problems.push(prob('error', 'link-type', [l.id], `Rod ${l.id} must join a crank arm, lever or door pin to another pin or to a slider.`, 'Attach it to a crank arm, lever arm, door or slider.')); continue; }
      if (Math.abs(Rr.c[2] - Lx.c[2]) > 9) { problems.push(prob('error', 'rod-layer', [l.id], `Rod ${l.id} can't reach from layer ${Rr.p.at.layer} to layer ${Lx.p.at.layer}.`, 'Put both ends in the same layer or next-door layers.')); continue; }
      if (Rr.axisName !== 'z' || (Lx.def.mount === 'axle' && Lx.axisName !== 'z')) { problems.push(prob('error', 'rod-axis', [l.id], `Rod ${l.id}'s cranks must turn on axles through the wall.`, 'Move the crank arms to axles that come out of the wall.')); continue; }
      if (sameBody(Rr, Lx)) continue;
      rodEdge(l, Rr, Lx);
    }
  }

  function pinPoint(x, th) {
    const r = x.p.type === 'door' ? x.props.pin : x.props.r, ph = rad(x.p.rot) + th;
    return [x.c[0] + r * Math.cos(ph), x.c[1] + r * Math.sin(ph)];
  }
  function rodEdge(l, Rr, Lx) {
    const P0 = pinPoint(Rr, 0);
    if (Lx.p.type === 'slider') {
      const u = Lx.u, p0 = [Lx.c[0], Lx.c[1]];
      const L = l.props.len ?? Math.hypot(p0[0] - P0[0], p0[1] - P0[1]);
      if (L < 4) { problems.push(prob('error', 'rod-short', [l.id], `Rod ${l.id} is too short to join ${Rr.p.id} and ${Lx.p.id}.`, 'Move the slider away from the crank pin.')); return; }
      const solve = (th, sg) => {
        const P = pinPoint(Rr, th), w = [p0[0] - P[0], p0[1] - P[1]], Bc = u[0] * w[0] + u[1] * w[1];
        const disc = Bc * Bc - (w[0] * w[0] + w[1] * w[1] - L * L);
        return disc < 0 ? NaN : -Bc + sg * Math.sqrt(disc);
      };
      const sg = Math.abs(solve(0, 1)) <= Math.abs(solve(0, -1)) || Number.isNaN(solve(0, -1)) ? 1 : -1;
      edge('crank', Rr, Lx, { lin: false, link: l.id, len: L, text: `crank r ${Rr.props.r} mm → rod ${fmm(L)} → slider`, f: th => solve(th, sg), rodFail: `Rod ${l.id} can't reach slider ${Lx.p.id}` });
      const b = B(Lx); b.lo = 0; b.hi = Lx.props.travel; b.stops.push(`Slider ${Lx.p.id} hit the end of its guide`);
      return;
    }
    // four-bar: rod between two pins on different axles. Grashof's rule decides which links can turn fully.
    const Q0 = pinPoint(Lx, 0);
    const L = l.props.len ?? Math.hypot(Q0[0] - P0[0], Q0[1] - P0[1]);
    const rA = Rr.p.type === 'door' ? Rr.props.pin : Rr.props.r, rB = Lx.p.type === 'door' ? Lx.props.pin : Lx.props.r;
    const g = Math.hypot(Lx.c[0] - Rr.c[0], Lx.c[1] - Rr.c[1]);
    if (L < 4 || g < 4) { problems.push(prob('error', 'rod-short', [l.id], `Rod ${l.id} is too short to join ${Rr.p.id} and ${Lx.p.id}.`, 'Move the two pins further apart.')); return; }
    const links = [g, rA, L, rB], s = Math.min(...links), lg = Math.max(...links);
    const grashof = s + lg <= links.reduce((t, v) => t + v, 0) - s - lg + 1e-9;
    const full = { a: grashof && (s === rA || s === g), b: grashof && (s === rB || s === g) };
    // angle of the far pin, given the near one: intersect circle(centre of far axle, rFar) with circle(near pin, L)
    const make = (N, F, rF, phiF0, sg, both) => th => {
      const P = pinPoint(N, th), w = [P[0] - F.c[0], P[1] - F.c[1]], d = Math.hypot(w[0], w[1]);
      if (d > rF + L || d < Math.abs(rF - L) || d < 1e-9) return NaN;
      const aa = (rF * rF - L * L + d * d) / (2 * d), h = Math.sqrt(Math.max(0, rF * rF - aa * aa));
      const ux = w[0] / d, uy = w[1] / d;
      const phi = Math.atan2(aa * uy + sg * h * ux, aa * ux - sg * h * uy);
      return both ? th + wrapPi(phi - phiF0 - th) : wrapPi(phi - phiF0);
    };
    const branch = (N, F, rF, phiF0, both) => {
      const mp = make(N, F, rF, phiF0, 1, both)(0), mm = make(N, F, rF, phiF0, -1, both)(0);
      return Number.isNaN(mp) || (!Number.isNaN(mm) && Math.abs(wrapPi(mm)) < Math.abs(wrapPi(mp))) ? -1 : 1;
    };
    const phiA0 = rad(Rr.p.rot), phiB0 = rad(Lx.p.rot), both = grashof && s === g;
    const sgF = branch(Rr, Lx, rB, phiB0, both), sgI = branch(Lx, Rr, rA, phiA0, both);
    edge('hinge', Rr, Lx, { lin: false, link: l.id, len: L, grashof, full, links, both,
      text: `four-bar: crank ${fmm(rA)}, rod ${fmm(L)}, rocker ${fmm(rB)}`,
      f: make(Rr, Lx, rB, phiB0, sgF, both), inv: make(Lx, Rr, rA, phiA0, sgI, both), rodFail: `Rod ${l.id} pulled the linkage straight: it can't go further` });
  }

  // ---------- 7. collisions ----------
  for (let m = 0; m < collidable.length; m++) for (let n = m + 1; n < collidable.length; n++) {
    const A = collidable[m], Bx = collidable[n];
    if (A.axisName !== Bx.axisName || A.axle === Bx.axle || meshPairs.has(pairKey(A, Bx))) continue;
    const dv = sub(Bx.c, A.c);
    if (Math.abs(dot(dv, A.a)) >= (A.axisName === 'z' ? 4 : ((A.geo.w || 6) + (Bx.geo.w || 6)) / 2)) continue;
    const d = len(perp(dv, A.a)), clear = A.geo.ro + Bx.geo.ro;
    if (d >= clear - 0.05) continue;
    const bothGears = A.p.type === 'gear' && Bx.p.type === 'gear';
    const need = A.geo.r + Bx.geo.r;
    problems.push(prob('error', 'collide', [A.p.id, Bx.p.id],
      bothGears ? `${label(A)} and ${label(Bx)} overlap but don't mesh: their centres are ${fmm(d)} apart and these two need exactly ${fmm(need)}.`
        : `${label(A)} and ${label(Bx)} hit each other.`,
      bothGears ? `Move one so the centres are ${fmm(need)} apart, or put them in different layers.` : `Move them at least ${fmm(clear)} apart, or put them in different layers.`));
  }
  for (const x of collidable) {
    if (x.axisName !== 'z') continue;
    for (const ax of axles) {
      if (ax === x.axle || ax.axisName !== 'z') continue;
      if (x.c[2] < ax.p0[2] || x.c[2] > ax.p1[2]) continue;
      const d = Math.hypot(ax.c[0] - x.c[0], ax.c[1] - x.c[1]);
      if (d < x.geo.ro + 2 - 0.05) problems.push(prob('error', 'collide', [x.p.id, ax.p.id], `${label(x)} hits axle ${ax.p.id} at ${holeName(ax.p.at)}.`, `Move it away, make axle ${ax.p.id} shorter so it ends before layer ${x.p.at.layer}, or use another layer.`));
    }
  }

  // Racks, sliders, cam followers and hanging weights against the discs and axles around them. Their guides don't
  // move: anything in a guide's way is a collision. Their moving parts can only travel until they reach something:
  // that is a collision if they touch it already, otherwise it is where they stop. (Rods, doors, levers and nut
  // carriages aren't checked.)
  for (const S of linearShapes(linear, edges, X)) {
    const b = B(S.x), id = S.x.p.id;
    const linked = new Set(edges.filter(e => e.pa === id || e.pb === id).flatMap(e => [e.pa, e.pb]));
    const inZ = (z0, z1) => Math.min(z1, S.z1) - Math.max(z0, S.z0) > 0.5;
    const obstacles = [];
    for (const x of collidable) {
      if (x.axisName === 'z' && !linked.has(x.p.id) && inZ(x.c[2] - (x.geo.w || 6) / 2, x.c[2] + (x.geo.w || 6) / 2))
        obstacles.push({ ids: [x.p.id], name: label(x), pts: [x.c], R: x.geo.ro });
    }
    for (const ax of axles) {
      if ([...linked].some(l => X(l)?.axle === ax)) continue;
      // a z axle crosses the layer at its hole; an x/y axle lying in the layer runs across it
      const n = Math.ceil(len(sub(ax.p1, ax.p0)) / 2);
      const pts = ax.axisName === 'z' ? (inZ(ax.p0[2], ax.p1[2]) ? [ax.c] : [])
        : inZ(ax.c[2] - 2, ax.c[2] + 2) ? Array.from({ length: n + 1 }, (_, k) => add(ax.p0, mul(sub(ax.p1, ax.p0), k / n))) : [];
      if (pts.length) obstacles.push({ ids: [ax.p.id], name: `axle ${ax.p.id}`, pts, R: 2 });
    }
    for (const o of obstacles) {
      const fixedHit = o.pts.some(P => S.fixed.some(r => rectGap(S, r, P, 0) < o.R - 0.05));
      // offsets p of the moving part at which it touches the obstacle: one interval per point and rectangle
      const spans = o.pts.flatMap(P => S.moving.map(r => touchSpan(S, r, P, o.R - 0.05)).filter(Boolean));
      if (fixedHit || spans.some(([p0, p1]) => p0 < 0 && p1 > 0)) {
        problems.push(prob('error', 'collide', [id, ...o.ids], `${label(S.x)} and ${o.name} hit each other.`, `Move ${o.ids[0]} out of ${id}'s way, or put it in another layer.`));
        continue;
      }
      for (const [p0, p1] of spans) {
        if (p0 >= 0 && p0 < b.hi) { b.hi = p0; b.stopHi = `${label(S.x)} ran into ${o.name}`; }
        if (p1 <= 0 && p1 > b.lo) { b.lo = p1; b.stopLo = `${label(S.x)} ran into ${o.name}`; }
      }
    }
  }

  // ---------- 8. parts that touch nothing ----------
  for (const x of rotary) {
    if (!ready(x) || meshed.has(x.p.id) || !['gear', 'bevel', 'worm', 'pulley', 'sprocket', 'geneva_drive', 'geneva_wheel', 'cam', 'drum'].includes(x.p.type)) continue;
    if (problems.some(q => q.parts.includes(x.p.id))) continue;
    problems.push(prob('warn', 'loose', [x.p.id], `${label(x)} doesn't touch anything.`, { pulley: 'Join it to another pulley with a belt.', sprocket: 'Join it to another sprocket with a chain.', drum: 'Tie a weight to it with a rope.' }[x.p.type]
      || 'Move it so it meshes with another part: in the same layer, centres exactly (T1 + T2) ÷ 2 mm apart for spur gears.'));
  }

  const drives = [...motors.filter(x => x.axle), ...of('handcrank').filter(x => x.axle)];
  return { design, info, bodies, edges, problems, drives, axles, selfLocking, lengths, pinPoint };
}

// The outline of a rack, slider, follower or weight in its layer, as the 3D view draws it: rectangles [a0, a1, c0, c1]
// in mm along its direction u and across it (n = u turned 90° counter-clockwise) from its hole, for the parts that
// move with it and for its guide, which stays put; z0…z1 is how deep it is.
function linearShapes(linear, edges, X) {
  const out = [];
  for (const x of linear) {
    const u = x.u, n = [-u[1], u[0], 0], t = x.props.travel;
    let moving, fixed = [], z0 = x.c[2] - 4, z1 = x.c[2] + 4;
    if (x.p.type === 'rack') {
      // body 7 mm deep behind the pitch line and teeth 1 mm in front of it, facing the pinion; two guide shoes behind
      const pin = edges.find(e => e.kind === 'rack' && e.pb === x.p.id);
      const sd = pin ? Math.sign(dot(sub(X(pin.pa).c, x.c), n)) || 1 : 1, L = x.props.len;
      const across = (c0, c1) => (sd > 0 ? [c0, c1] : [-c1, -c0]);
      moving = [[0, L, ...across(-7, 1)]];
      fixed = [0.2, 0.8].map(k => [k * L - 4, k * L + 4, ...across(-10, -7)]);
    } else if (x.p.type === 'slider') { moving = [[-8, 8, -6.5, 6.5]]; fixed = [[-12, t + 12, -8, 8]]; }   // block; rails and end blocks
    else if (x.p.type === 'follower') { moving = [[0, t + 24, -3.6, 3.6]]; fixed = [[t + 7.5, t + 12.5, -7, 7]]; }   // push rod; bushing
    else if (x.p.type === 'weight') {
      const r = x.geo.h / 2;                                    // round, drawn resting against the wall, eye on top
      moving = [[-r, r + 5, -r, r]]; z0 = Math.max(0, x.c[2] - r); z1 = Math.max(x.c[2], r + 0.5) + r;
    } else continue;
    out.push({ x, u, n, moving, fixed, z0, z1 });
  }
  return out;
}
// how far the point P is from rectangle r of shape S moved p mm along its direction (0 inside)
function rectGap(S, [a0, a1, c0, c1], P, p) {
  const w = sub(P, S.x.c), a = dot(w, S.u) - p, c = dot(w, S.n);
  return Math.hypot(Math.max(a0 - a, 0, a - a1), Math.max(c0 - c, 0, c - c1));
}
// the offsets p (an open interval) at which rectangle r of S, moved p mm along its direction, comes within R of P
function touchSpan(S, [a0, a1, c0, c1], P, R) {
  const w = sub(P, S.x.c), a = dot(w, S.u), c = dot(w, S.n), dc = Math.max(c0 - c, 0, c - c1);
  if (dc >= R) return null;
  const h = Math.sqrt(R * R - dc * dc);
  return [a - a1 - h, a - a0 + h];
}

// gravity torque (N·m) on a body turning about a z axle, from off-centre parts (doors, levers, crank arms)
export function gravityTorque(b, angle) {
  let t = 0;
  for (const s of b.grav) t -= s.m * G * (s.cg / 1000) * Math.cos(s.phi0 + angle);
  return t;
}
