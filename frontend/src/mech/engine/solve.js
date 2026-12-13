// Mechanics Lab — dynamics. Each mechanism has one degree of freedom, its input angle q (see graph.js):
//   J_eff·q̈ = τ_drive(q̇) + Σ Q_i·(1/η_i or η'_i) − friction,   J_eff = Σ J_b·g_b² + Σ m_b·g_b²,  g_b = d pos_b / d q
// Q_i is load i (gravity, springs) seen at the input. A load the drive works against costs Q/η; a load that drives
// the motion only delivers Q·η' — and η' ≤ 0 (a self-locking worm or lead screw) means it can't move it at all.
// DC motors: τ = τ_stall·V/Vn − b·ω (b = τ_stall/ω0, taken implicitly so stiff motors stay stable). The hand crank and
// the stepper are speed sources with a torque limit. End stops, ratchets and snail cams stop the input dead.
import { TAU, G, add, mul, rad, rpmOf, wOfRpm, fmtNum } from './geom.js';
import { MOTORS, HAND, GUIDE_MU, GUIDE_DRAG, pullOut } from './parts.js';
import { analyze, normalizeDesign, gravityTorque } from './analyze.js';
import { buildMechanisms } from './graph.js';

const H = 0.001;                 // s, integration step
const TRACE_DT = 0.02, TRACE_LEN = 500;   // 10 s of history
const HAND_ACCEL = 4 * Math.PI;  // rad/s², how fast a person spins a crank up
const STEP_ACCEL = 200;          // rad/s², stepper driver ramp
const SPRING = { F0: 1, k: 0.15 }; // follower return spring: N, N/mm

export function createMechSim(design) { return new MechSim(design); }

class MechSim {
  constructor(design) { this.rebuild(design); }

  rebuild(design) {
    const keep = new Map((this.drives || []).map(d => [d.id, d]));
    const A = analyze(design);
    const { comps, compOf } = buildMechanisms(A);
    Object.assign(this, { A, design: A.design, comps, compOf, time: 0, _lastTrace: -Infinity });
    const n = A.bodies.length;
    this.pos = new Float64Array(n); this.g = new Float64Array(n); this.tq = new Float64Array(n);
    this._p2 = new Float64Array(n); this._g2 = new Float64Array(n);
    this._tr = A.bodies.map(() => []);
    for (const c of comps) { Object.assign(c, { q: 0, qd: 0, qdd: 0, stop: null, drive: null }); c.kin(0, this.pos, this.g); }
    this.drives = A.drives.map(x => {
      const m = MOTORS[x.props.model], old = keep.get(x.p.id);
      const d = x.p.type === 'motor'
        ? { id: x.p.id, type: 'motor', model: x.props.model, kind: m.kind, on: true, volts: Math.min(m.vmax, x.props.volts ?? m.vn), dir: Math.sign(x.props.dir) || 1, rpm: x.props.rpm, brake: false }
        : { id: x.p.id, type: 'crank', model: 'hand', kind: 'hand', on: true, volts: 0, dir: Math.sign(x.props.dir) || 1, rpm: x.props.rpm, brake: false };
      if (old && old.type === d.type) for (const k of ['on', 'volts', 'dir', 'rpm', 'brake']) d[k] = old[k];
      const c = comps[compOf[x.body]];
      Object.assign(d, { stalled: false, torque: 0, omega: 0, amps: 0, cmd: 0, slip: 0 });
      Object.defineProperty(d, '_c', { value: c, enumerable: false });
      if (c.drives.length === 1 && !c.locked) c.drive = d;
      return d;
    });
    const nonlinRatio = e => { const x = this.pos[e.a], h = 1e-6, y1 = e.f(x + h), y0 = e.f(x - h); return Number.isNaN(y1) || Number.isNaN(y0) ? 0 : (y1 - y0) / (2 * h); };
    this.analysis = {
      bodies: A.bodies.map(b => {
        const c = comps[compOf[b.idx]];
        return { id: b.id, parts: b.parts, kind: b.kind, ratio: this.g[b.idx], dir: Math.sign(this.g[b.idx]), driven: c.drives.length > 0 && !c.locked, mech: c.idx, input: c.root === b.idx };
      }),
      meshes: A.edges.map(e => ({ a: e.pa, b: e.pb, kind: e.kind, ratio: e.lin ? e.k : nonlinRatio(e), eta: e.etaAB, ...(e.link && { link: e.link }), ...(e.selfLock && { selfLocking: true }) })),
      problems: A.problems,
      locked: comps.some(c => c.locked),
      selfLocking: A.selfLocking,
      belts: A.lengths,
    };
    this._record(true);
    return this;
  }

  // ---------- live controls ----------
  set(id, key, value) {
    const d = this.drives.find(x => x.id === id);
    if (!d) return false;
    if (key === 'on' || key === 'brake') d[key] = !!value;
    else if (key === 'dir') d.dir = Math.sign(value) || 1;
    else if (key === 'volts' && d.type === 'motor') d.volts = Math.max(0, Math.min(MOTORS[d.model].vmax, +value || 0));
    else if (key === 'rpm' && d.kind !== 'dc') d.rpm = Math.max(0, Math.min(d.kind === 'hand' ? HAND.rpmMax : MOTORS[d.model].rpmMax, +value || 0));
    else return false;
    return true;
  }

  // ---------- time ----------
  step(dt) {
    let left = Math.max(0, Math.min(dt, 0.25));
    while (left > 1e-12) {
      const h = Math.min(H, left);
      for (const c of this.comps) this._advance(c, h);
      left -= h; this.time += h;
      this._record(false);
    }
  }

  // each body's load Q (gravity, springs) and friction fr (≥ 0), both as torques at the input (N·m)
  _loads(c) {
    const { bodies } = this.A, list = [];
    let fric = 0;
    for (const b of c.bodies) {
      const B = bodies[b], g = this.g[b];
      let Q = 0, fr;
      if (B.kind === 'rot') {
        if (B.grav.length) Q = gravityTorque(B, this.pos[b]) * g;
        fr = B.drag * Math.abs(g) / c.etaF.get(b);
      } else {
        const x = this.A.info.get(B.parts[0]);
        let F = -B.m * G * B.u[1];                                       // gravity along the guide
        if (x.p.type === 'follower') F -= SPRING.F0 + SPRING.k * this.pos[b];
        Q = F * g / 1000;
        // a guide rubs with μ × the weight resting on it (horizontal guides), plus a little drag; a hanging weight doesn't
        fr = x.p.type === 'weight' ? 0 : (GUIDE_MU * B.m * G * Math.abs(B.u[0]) + GUIDE_DRAG) * Math.abs(g) / 1000 / c.etaF.get(b);
      }
      list.push([b, Q, fr]);
      fric += fr;
    }
    return { list, fric };
  }

  _advance(c, h) {
    const d = c.drive;
    if (c.locked) {
      for (const x of this.drives) if (x._c === c) Object.assign(x, { stalled: x.on, omega: 0, torque: 0, amps: 0 });
      c.qd = 0; c.qdd = 0;
      return;
    }
    const { bodies } = this.A, g = this.g;
    const lone = c.order.length === 0 && !d;
    if (lone && (bodies[c.root].kind === 'lin' || !bodies[c.root].grav.length)) return;   // a part on its own just sits there
    let J = 0;
    for (const b of c.bodies) J += bodies[b].kind === 'rot' ? bodies[b].J * g[b] ** 2 : bodies[b].m * (g[b] / 1000) ** 2;
    J = Math.max(J, 1e-9);
    const L = this._loads(c);
    let Ff = L.fric;
    const w = c.qd, moving = Math.abs(w) > 1e-7;
    const Qsum = L.list.reduce((s, [, Q]) => s + Q, 0);
    const eff = s => L.list.reduce((t, [b, Q]) => t + (Q * s <= 0 ? Q / c.etaF.get(b) : Q * (moving ? c.etaB.get(b) : c.etaBs.get(b))), 0);

    // drive model: torque source (tau0 − bd·ω) or speed source (cmd, with a torque limit)
    let tau0 = 0, bd = 0, speed = null, limit = 0;
    const m = d && d.type === 'motor' ? MOTORS[d.model] : null;
    if (d && d.kind === 'dc') {
      const b = m.stall / wOfRpm(m.rpm);
      if (d.on && !d.brake) { tau0 = b * d.dir * wOfRpm(m.rpm) * d.volts / m.vn; bd = b; }
      else if (d.brake) bd = b;                                            // shorted windings: a strong damper
      if (!d.on || d.brake) Ff += m.drag;
    } else if (d && d.kind === 'stepper') {
      if (d.on && d.slip > 0) { d.slip -= h; d.cmd = 0; }
      else if (d.on) {
        d.cmd += Math.max(-STEP_ACCEL * h, Math.min(STEP_ACCEL * h, (d.brake ? 0 : d.dir * wOfRpm(d.rpm)) - d.cmd));
        speed = d.cmd; limit = pullOut(m, rpmOf(d.cmd));
      } else Ff += m.detent;
    } else if (d && d.on) {
      d.cmd += Math.max(-HAND_ACCEL * h, Math.min(HAND_ACCEL * h, (d.brake ? 0 : d.dir * wOfRpm(d.rpm)) - d.cmd));
      speed = d.cmd; limit = HAND.limit;
    }

    let w1, tauD, overload = false, s;
    if (speed !== null) {
      s = Math.sign(speed) || (moving ? Math.sign(w) : Math.sign(Qsum)) || 1;
      const Qe = eff(s);
      const req = speed === 0 && !moving && Math.abs(Qe) <= Ff ? 0 : J * (speed - w) / h - Qe + s * Ff;
      if (Math.abs(req) <= limit) { w1 = speed; tauD = req; }
      else if (d.kind === 'stepper') { d.slip = 0.3; tauD = 0; w1 = 0; overload = true; }   // lost steps: it buzzes, then retries
      else { overload = true; tauD = Math.sign(req) * limit; w1 = w + h * (tauD + Qe - s * Ff) / J; }
    } else {
      s = moving ? Math.sign(w) : Math.sign(tau0 + Qsum);
      if (!moving && (s === 0 || (tau0 + eff(s)) * s <= Ff)) { w1 = 0; tauD = tau0; }  // static friction or self-locking holds it
      else {
        w1 = (J * w + h * (tau0 + eff(s) - s * Ff)) / (J + h * bd);
        if (moving && w1 * w < 0) w1 = 0;                                   // friction stops a motion, never reverses it
        tauD = tau0 - bd * w1;
      }
    }

    // move, then respect ratchets, snail cams and end stops
    let q1 = c.q + h * w1, stop = null;
    for (const b of c.bodies) for (const id of bodies[b].parts) {
      const x = this.A.info.get(id);
      if (x.p.type !== 'ratchet') continue;
      const allow = x.props.allow === 'cw' ? -1 : 1;
      if (g[b] * w1 * allow < -1e-12) stop = { msg: `Ratchet ${id} only lets its axle turn ${allow > 0 ? 'counter-clockwise' : 'clockwise'}`, parts: [id] };
    }
    if (!stop && w1 !== 0) {
      const why = c.kin(q1, this._p2, this._g2);
      const blocked = c.edges.map(n => this.A.edges[n]).find(e => e.block && e.block(this.pos[e.a], this._p2[e.a]));
      if (blocked) stop = { msg: blocked.blockMsg, parts: [blocked.pa, blocked.pb] };
      else if (why) {
        let lo = c.q, hi = q1;                                               // find where it stops
        for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (c.kin(mid, this._p2, this._g2)) hi = mid; else lo = mid; }
        q1 = lo; stop = why;
      }
    }
    if (stop && stop.body === undefined) q1 = c.q;
    if (stop) w1 = 0;
    c.qdd = (w1 - w) / h; c.q = q1; c.qd = w1; c.stop = stop;
    c.kin(c.q, this.pos, this.g);

    if (d) {
      d.omega = w1; d.torque = tauD;
      const pushing = speed !== null ? Math.abs(speed) > 1e-6 : d.kind === 'dc' && d.on && !d.brake && d.volts > 0;
      d.stalled = (pushing && !!stop) || overload || d.slip > 0
        || (d.kind === 'dc' && pushing && Math.abs(w1) < 0.03 * wOfRpm(m.rpm) * d.volts / m.vn);
      d.amps = d.kind === 'dc' ? this._amps(d, tauD) : 0;
    }
    this._bodyTorques(c, L, Math.sign(w1) || s || 1, tauD);
  }

  // motor current: no-load current plus the share of stall current that the torque asks for
  _amps(d, tau) {
    const m = MOTORS[d.model];
    if (!d.on || d.volts <= 0) return 0;
    return Math.max(0, 0.08 * m.amps * d.volts / m.vn + 0.92 * m.amps * Math.abs(tau) / m.stall);
  }

  // torque (rot, N·m) or force (lin, N) each body passes on: the demand of everything downstream of it
  _bodyTorques(c, L, s, tauDrive) {
    const { bodies } = this.A, g = this.g, demand = new Map();
    const own = new Map(L.list.map(([b, Q, fr]) => [b, [Q, fr]]));
    const visit = b => {
      const B = bodies[b], gb = g[b];
      const [Q, fr] = own.get(b);
      const Qe = Q * s <= 0 ? Q / c.etaF.get(b) : Q * c.etaB.get(b);
      const inert = (B.kind === 'rot' ? B.J * gb * gb : B.m * (gb / 1000) ** 2) * c.qdd;
      let D = -Qe + inert + s * fr;
      for (const ch of c.children.get(b)) D += visit(ch);
      demand.set(b, D);
      return D;
    };
    visit(c.root);
    for (const b of c.bodies) {
      const B = bodies[b], gb = g[b];
      if (b === c.root) { this.tq[b] = c.drive ? tauDrive : demand.get(b); continue; }
      if (Math.abs(gb) < 1e-9) {                                              // not moved by the input right now
        const x = this.A.info.get(B.parts[0]);
        this.tq[b] = B.kind === 'lin' ? -(-B.m * G * B.u[1] - (x.p.type === 'follower' ? SPRING.F0 + SPRING.k * this.pos[b] : 0)) : 0;
        continue;
      }
      this.tq[b] = demand.get(b) * c.etaF.get(b) / gb * (B.kind === 'lin' ? 1000 : 1);
    }
  }

  _record(force) {
    if (!force && this.time - this._lastTrace < TRACE_DT - 1e-9) return;
    this._lastTrace = this.time;
    this._tr.forEach((t, b) => { t.push([this.time, this.pos[b]]); if (t.length > TRACE_LEN) t.shift(); });
  }

  // ---------- read-out ----------
  state(id) {
    const x = this.A.info.get(id);
    if (!x || x.body < 0) return null;
    const b = x.body, B = this.A.bodies[b], c = this.comps[this.compOf[b]];
    const v = this.g[b] * c.qd;
    const own = this.drives.find(dd => dd.id === id), d = own || c.drive;
    const common = { ratio: this.g[b], stalled: !!d?.stalled, stop: c.stop?.msg || null, locked: c.locked, mech: c.idx };
    if (B.kind === 'rot') {
      const torque = own ? own.torque : this.tq[b];
      return { angle: this.pos[b], omega: v, rpm: rpmOf(v), torque, x: 0, v: 0, force: 0, power: torque * v, ...common, ...(own && { amps: own.amps }) };
    }
    return { angle: 0, omega: 0, rpm: 0, torque: 0, x: this.pos[b], v, force: this.tq[b], power: this.tq[b] * v / 1000, ...common };
  }

  trace(id) {
    const x = this.A.info.get(id);
    return x && x.body >= 0 ? this._tr[x.body].map(p => [p[0], p[1]]) : [];
  }

  // where to draw a part now: centre (mm, world), its axle direction and absolute angle, or its slide offset
  pose(id) {
    const x = this.A.info.get(id);
    if (!x) return null;
    const p = x.body >= 0 ? this.pos[x.body] : 0;
    if (x.p.type === 'axle') return { kind: 'axle', pos: x.c, p0: x.p0, p1: x.p1, axis: x.axisName, angle: p };
    if (x.def.mount === 'guide') return { kind: 'lin', pos: add(x.c, mul(x.u, p)), u: x.u, x: p, home: x.c };
    return { kind: 'rot', pos: x.c, axis: x.axisName || 'z', angle: rad(x.p.rot) + p, spin: p };
  }

  // where to draw a link now: rod ends, belt/chain pulleys and how far the belt has run, rope ends
  linkPose(id) {
    const l = this.design.links.find(k => k.id === id), e = this.A.edges.find(k => k.link === id);
    if (!l || !e) return null;
    const A = this.A.info.get(e.pa), B = this.A.info.get(e.pb);
    if (e.kind === 'crank' || e.kind === 'hinge') {
      const z = (A.c[2] + B.c[2]) / 2;
      const a = this.A.pinPoint(A, this.pos[A.body]);
      const b = e.kind === 'crank' ? add(B.c, mul(B.u, this.pos[B.body])) : this.A.pinPoint(B, this.pos[B.body]);
      return { kind: 'rod', a: [a[0], a[1], z], b: [b[0], b[1], z], len: e.len };
    }
    if (e.kind === 'rope') {
      const r = A.props.d / 2, top = add(A.c, [e.side * r, 0, 0]), hook = add(B.c, [0, this.pos[B.body] + B.geo.h / 2, 0]);
      // slack: rope paid out beyond what the weight resting on the floor hangs from (mm)
      return { kind: 'rope', top, hook, side: e.side, slack: Math.max(0, this.pos[B.body] - e.k * this.pos[A.body]) };
    }
    return { kind: e.kind, a: A.c, b: B.c, ra: A.geo.r, rb: B.geo.r, crossed: !!l.props.crossed, run: this.pos[A.body] * A.geo.r, axis: A.axisName,
      length: this.analysis.belts[id]?.have };
  }

  // the ratio chain from the drive to a part, e.g. "M1 200 rpm → 8T:40T = 1:5 → 40 rpm, torque ×4.9"
  explain(id) {
    const x = this.A.info.get(id);
    if (!x || x.body < 0) return { steps: [], text: `${id} isn't connected.` };
    const b = x.body, c = this.comps[this.compOf[b]];
    if (c.locked) return { steps: [], text: `${c.lockMsg}: nothing in this mechanism can move.` };
    const d = c.drive;
    if (!d) return { steps: [], text: 'Nothing drives this part.' };
    const m = MOTORS[d.model];
    const inRpm = d.kind === 'dc' ? m.rpm * d.volts / m.vn : d.rpm;
    const path = [];
    for (let s = c.parent.get(b); s; s = c.parent.get(s.p)) path.unshift(s);
    const ratioText = k => {
      const a = Math.abs(k), rev = k < 0 ? ', reversed' : '';
      if (Math.abs(a - 1) < 1e-6) return `1:1${rev}`;
      return (a > 1 ? `${fmtNum(a, 2)}:1` : `1:${fmtNum(1 / a, 2)}`) + rev;
    };
    const steps = path.map(st => {
      const e = this.A.edges[st.e];
      const k = this.g[st.b] / (this.g[st.p] || 1e-12);
      const words = st.fwd ? e.text : e.text.split(' → ').reverse().join(' → ');
      const pair = ['spur', 'bevel', 'belt', 'chain', 'worm'].includes(e.kind) ? words.replace(' → ', ':') : words;
      const unitsLin = this.A.bodies[st.b].kind === 'lin';
      return { kind: e.kind, from: st.fwd ? e.pa : e.pb, to: st.fwd ? e.pb : e.pa, ratio: k,
        text: unitsLin ? `${pair}: ${fmtNum(Math.abs(k) * TAU, 1)} mm per turn` : e.lin ? `${pair} = ${ratioText(k)}` : `${pair} (now ${fmtNum(k, 3)})` };
    });
    const g = this.g[b], eta = c.etaF.get(b);
    const head = `${d.id} ${fmtNum(inRpm, 0)} rpm`;
    const tauMax = d.kind === 'dc' ? m.stall * d.volts / m.vn : d.kind === 'stepper' ? m.hold : HAND.limit;
    const tail = this.A.bodies[b].kind === 'lin'
      ? `${fmtNum(Math.abs(g) * wOfRpm(inRpm), 1)} mm/s, pushing up to ${fmtNum(tauMax * eta * 1000 / Math.max(Math.abs(g), 1e-9), 0)} N`
      : `${fmtNum(Math.abs(g) * inRpm, Math.abs(g) * inRpm < 10 ? 2 : 0)} rpm, torque ×${fmtNum(eta / Math.max(Math.abs(g), 1e-9), eta / Math.abs(g) >= 10 ? 1 : 2)}`;
    return { steps, text: [head, ...steps.map(s => s.text), tail].join(' → '), efficiency: eta };
  }

  // ---------- missions ----------
  checkMission(mission) {
    const notes = [];
    const norm = this.design;
    const setup = normalizeDesign(mission.setup || {}).parts;
    for (const sp of setup) {
      const p = norm.parts.find(x => x.id === sp.id);
      if (!p || p.type !== sp.type || p.at.i !== sp.at.i || p.at.j !== sp.at.j || p.at.layer !== sp.at.layer || (p.axis || 'z') !== (sp.axis || 'z')
        || JSON.stringify(p.props) !== JSON.stringify(sp.props)) notes.push(`${sp.id} belongs to the mission and was moved, changed or removed. Restart the mission to put it back.`);
    }
    if (notes.length) return { pass: false, stars: 0, notes, measured: {} };
    const errors = this.analysis.problems.filter(p => p.level === 'error');
    const probe = makeProbe(norm);
    const r = mission.goal.test(probe);
    const parts = countParts(norm, mission);
    const measured = { ...r.measured, parts };
    let pass = r.pass && !errors.length;
    if (errors.length) notes.push(`Fix the problems marked in red first: ${errors[0].msg}`);
    notes.push(...r.notes);
    const stars = pass ? 1 + (mission.stars || []).slice(1).filter(s => s.test(measured)).length : 0;
    return { pass, stars, notes, measured };
  }
}

// what a mission's test sees: a fresh copy of the design it can run and probe
export function makeProbe(design) {
  const sim = new MechSim(design);
  return {
    sim,
    get t() { return sim.time; },
    state: id => sim.state(id),
    set: (id, key, value) => sim.set(id, key, value),
    drive: id => sim.drives.find(d => d.id === id),
    run(seconds, each) { const n = Math.round(seconds / 0.01); for (let k = 0; k < n; k++) { sim.step(0.01); if (each) each(sim.time); } },
    // run until done() is true (→ seconds it took) or the time is up (→ Infinity)
    until(seconds, done) { const t0 = sim.time; for (let k = Math.round(seconds / 0.01); k > 0; k--) { sim.step(0.01); if (done()) return sim.time - t0; } return Infinity; },
  };
}

// parts the player added (axles don't count) plus the links they added
export function countParts(design, mission) {
  const fixed = new Set((mission?.setup?.parts || []).map(p => p.id)), fixedL = new Set((mission?.setup?.links || []).map(l => l.id));
  return design.parts.filter(p => !fixed.has(p.id) && p.type !== 'axle').length + (design.links || []).filter(l => !fixedL.has(l.id)).length;
}

