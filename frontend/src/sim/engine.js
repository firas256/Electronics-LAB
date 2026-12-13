// Electronics Lab — circuit engine.
// Modified nodal analysis with Newton–Raphson for nonlinear parts and
// BDF2 (Gear) implicit integration for capacitors and inductors.
// Node 0 is the earth reference; every other node has a tiny GMIN to it.

export const VT = 0.025852;          // thermal voltage kT/q at 300 K
export const GMIN = 1e-9;
export const DTMIN = 4e-6, DTMAX = 1e-3;
const GJ = 1e-12;                     // junction shunt conductance
const ok = (a, p) => Math.abs(a - p) <= 1e-9 + 1e-3 * Math.max(Math.abs(a), Math.abs(p));
const XL = 80, EXL = Math.exp(XL);
export const sexp = x => (x < XL ? Math.exp(x) : EXL * (1 + x - XL));
export const dsexp = x => (x < XL ? Math.exp(x) : EXL);
export const softplus = x => (x > 30 ? x : x < -30 ? Math.exp(x) : Math.log1p(Math.exp(x)));
export const sigmoid = x => (x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)));

// SPICE junction voltage limiting
let LIMHIT = false;
export function pnjlim(vnew, vold, vt, vcrit) {
  LIMHIT = false;
  if (vnew > vcrit && Math.abs(vnew - vold) > 2 * vt) {
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / vt;
      vnew = arg > 0 ? vold + vt * Math.log(arg) : vcrit;
    } else {
      vnew = vt * Math.log(vnew / vt);
    }
    LIMHIT = true;
  }
  return vnew;
}

export class Engine {
  constructor() {
    this.n = 0; this.devs = []; this.gmin = GMIN; this.fails = 0; this.iters = 0;
  }
  setup(n, devs) {
    this.n = n; this.devs = devs;
    this.A = new Float64Array(n * n);
    this.b = new Float64Array(n);
    this.x = new Float64Array(n + 1);
    this.xn = new Float64Array(n + 1);
    this.xp = new Float64Array(n + 1);
    this.diag = new Float64Array(n + 1);
    this.nz = new Int32Array(n);
    this.nld = devs.filter(d => d.nl);
    this.nl = this.nld.length > 0;
  }
  // ---- stamping helpers (node indices; 0 = earth) ----
  G(a, b, g) {
    const n = this.n, A = this.A;
    if (a) {
      A[(a - 1) * n + a - 1] += g;
      if (b) { A[(a - 1) * n + b - 1] -= g; A[(b - 1) * n + a - 1] -= g; }
    }
    if (b) A[(b - 1) * n + b - 1] += g;
  }
  I(a, i) { if (a) this.b[a - 1] += i; }
  J(a, c, v) { if (a && c) this.A[(a - 1) * this.n + c - 1] += v; }
  // nonlinear two-terminal: current i flows a->b inside the element, di/dv = g at v = Va - Vb
  NL2(a, b, i, g, v) {
    this.G(a, b, g);
    const c = i - g * v;
    this.I(a, -c); this.I(b, c);
  }
  solve() {
    const n = this.n, A = this.A, b = this.b, xn = this.xn, nz = this.nz;
    for (let k = 0; k < n; k++) {
      let p = k, mx = Math.abs(A[k * n + k]);
      for (let i = k + 1; i < n; i++) { const v = Math.abs(A[i * n + k]); if (v > mx) { mx = v; p = i; } }
      if (mx < 1e-300) { A[k * n + k] = 1e-18; continue; }
      if (p !== k) {
        for (let j = k; j < n; j++) { const t = A[k * n + j]; A[k * n + j] = A[p * n + j]; A[p * n + j] = t; }
        const t = b[k]; b[k] = b[p]; b[p] = t;
      }
      let m = 0;
      for (let j = k + 1; j < n; j++) if (A[k * n + j] !== 0) nz[m++] = j;
      const akk = A[k * n + k];
      for (let i = k + 1; i < n; i++) {
        const aik = A[i * n + k];
        if (aik === 0) continue;
        const f = aik / akk;
        const ri = i * n, rk = k * n;
        for (let q = 0; q < m; q++) { const j = nz[q]; A[ri + j] -= f * A[rk + j]; }
        b[i] -= f * b[k];
      }
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = b[i];
      const ri = i * n;
      for (let j = i + 1; j < n; j++) { const a = A[ri + j]; if (a !== 0) s -= a * xn[j + 1]; }
      xn[i + 1] = s / A[ri + i];
    }
  }
  iterate() {
    const n = this.n;
    this.A.fill(0); this.b.fill(0); this.lim = false;
    for (const d of this.devs) d.stamp(this);
    for (let i = 0; i < n; i++) { this.diag[i + 1] = this.A[i * n + i]; this.A[i * n + i] += this.gmin; }
    this.solve();
  }
  newton(maxIt) {
    const n = this.n, x = this.x, xn = this.xn;
    for (let it = 0; it < maxIt; it++) {
      this.iterate();
      this.iters++;
      let vconv = true, bad = false;
      for (let i = 1; i <= n; i++) {
        const v = xn[i];
        if (!Number.isFinite(v)) { bad = true; break; }
        if (Math.abs(v - x[i]) > 1e-6 + 1e-5 * Math.abs(v)) vconv = false;
      }
      if (bad) { x.set(this.xp); return false; }
      let conv = !this.lim;
      if (conv && !vconv && this.nl) {
        for (const d of this.nld) if (d.conv && !d.conv(xn)) { conv = false; break; }
      }
      // converged: the answer is xn itself (after 30 iterations the damped half step below would be returned instead,
      // a point between two iterates that satisfies nothing)
      if (!this.nl || conv) { x.set(xn); return true; }
      if (it > 30) { for (let i = 1; i <= n; i++) x[i] += 0.5 * (xn[i] - x[i]); }
      else x.set(xn);
    }
    return false;
  }
  gminStep() {
    const x0 = this.x.slice();
    let g = 1e-2;
    while (g > GMIN) {
      this.gmin = g;
      if (!this.newton(60)) { this.gmin = GMIN; this.x.set(x0); return false; }
      g *= 0.1;
    }
    this.gmin = GMIN;
    return this.newton(80);
  }
  step(dt, hook) {
    this.dt = dt;
    this.xp.set(this.x);
    for (const d of this.devs) if (d.pre) d.pre(this, dt);
    let ok = this.n === 0 ? true : this.newton(100);
    if (!ok) ok = this.gminStep();
    if (!ok) { this.fails++; }
    // digital parts may switch at this instant: re-solve the same time point with their new state (a re-solve that
    // does not converge makes the whole step a failure, so callers never take a stale x for the new state)
    if (ok && hook) {
      for (let r = 0; r < 4 && hook(); r++) {
        if (!this.newton(100) && !this.gminStep()) { ok = false; this.fails++; break; }
      }
    }
    this.sug = Infinity;
    for (const d of this.devs) if (d.post) d.post(this, dt);
    return ok;
  }
  floating(node) { return node > 0 && this.diag[node] < 1e-8; }
}

// ---------------- linear devices ----------------
export class Resistor {
  constructor(a, b, R) { this.a = a; this.b = b; this.R = R; this.i = 0; this.v = 0; this.pw = 0; }
  stamp(E) { E.G(this.a, this.b, 1 / this.R); }
  post(E) { const v = E.x[this.a] - E.x[this.b]; this.v = v; this.i = v / this.R; this.pw = v * this.i; }
}

// A switch whose state comes from a function (read every iteration)
export class Switch {
  constructor(a, b, on, Ron = 0.03, Roff = 1e10) { this.a = a; this.b = b; this.on = on; this.Ron = Ron; this.Roff = Roff; this.i = 0; this.v = 0; this.pw = 0; }
  get R() { return (typeof this.on === 'function' ? this.on() : this.on) ? this.Ron : this.Roff; }
  stamp(E) { E.G(this.a, this.b, 1 / this.R); }
  post(E) { const v = E.x[this.a] - E.x[this.b]; this.v = v; this.i = v / this.R; this.pw = v * this.i; }
}

// Ideal source with internal resistance (Norton form). i = current out of + terminal.
export class Battery {
  constructor(p, n, V, r) { this.p = p; this.n = n; this.V = V; this.r = r; this.i = 0; this.v = 0; this.pw = 0; }
  stamp(E) { const g = 1 / this.r; E.G(this.p, this.n, g); E.I(this.p, this.V * g); E.I(this.n, -this.V * g); }
  post(E) { const v = E.x[this.p] - E.x[this.n]; this.v = v; this.i = (this.V - v) / this.r; this.pw = this.i * this.i * this.r; }
}

// Bench supply: constant voltage with a constant-current limit (smooth CV/CC crossover)
export class PSU {
  constructor(p, n, o) { this.p = p; this.n = n; this.o = o; this.r = 0.005; this.nl = true; this.i = 0; this.v = 0; this.pw = 0; this.cc = false; }
  f(v) {
    const L = Math.max(this.o.I, 1e-4), s = 1e-3;
    const lin = (this.o.V - v) / this.r;
    const u = (L - lin) / s;
    return [L - s * softplus(u), sigmoid(u) * (-1 / this.r)];
  }
  stamp(E) {
    const v = E.x[this.p] - E.x[this.n];
    const [Io, d] = this.f(v);
    this.lv = v; this.li = Io; this.lg = d;
    E.NL2(this.p, this.n, -Io, -d, v);
  }
  conv(x) { const v = x[this.p] - x[this.n]; return ok(this.f(v)[0], this.li + this.lg * (v - this.lv)); }
  post(E) {
    const v = E.x[this.p] - E.x[this.n];
    const [Io] = this.f(v);
    this.v = v; this.i = Io; this.cc = Io > 0.97 * this.o.I; this.pw = 0;
  }
}

// Capacitor: variable-step BDF2 (Gear) companion model with local-truncation-error estimate
function lte3(v, v1, v2, v3, h0, h1, h2) {
  const f1 = (v - v1) / h0, f2 = (v1 - v2) / h1, f3 = (v2 - v3) / h2;
  const s1 = (f1 - f2) / (h0 + h1), s2 = (f2 - f3) / (h1 + h2);
  return 0.2222 * Math.abs(6 * (s1 - s2) / (h0 + h1 + h2));
}
function bdf(dt, hp, h) {
  if (h >= 2 && hp > 0) { const w = dt / hp; return [(1 + 2 * w) / (1 + w), 1 + w, (w * w) / (1 + w)]; }
  return [1, 1, 0];
}
export class Capacitor {
  constructor(a, b, C, st) {
    this.a = a; this.b = b; this.C = C; this.st = st;
    this.v1 = st.vc || 0; this.v2 = this.v1; this.v3 = this.v1; this.h = 1; this.hp = 0; this.hpp = 0;
    this.i = 0; this.v = this.v1; this.pw = 0; this.open = false;
  }
  pre(E, dt) {
    const [a0, a1, a2] = bdf(dt, this.hp, this.h), k = this.C / dt;
    this.geq = k * a0; this.ieq = k * (a1 * this.v1 - a2 * this.v2);
  }
  stamp(E) {
    if (this.open) return;
    E.G(this.a, this.b, this.geq); E.I(this.a, this.ieq); E.I(this.b, -this.ieq);
  }
  post(E, dt) {
    const v = E.x[this.a] - E.x[this.b];
    this.i = this.open ? 0 : this.geq * v - this.ieq;
    if (this.h >= 3) {
      const e = lte3(v, this.v1, this.v2, this.v3, dt, this.hp, this.hpp);
      if (e > 1e-30) { const hs = dt * Math.cbrt((2e-4 + 1e-4 * Math.abs(v)) / (e * dt * dt * dt)) ; if (hs < E.sug) E.sug = hs; }
    }
    this.v3 = this.v2; this.v2 = this.v1; this.v1 = v; this.hpp = this.hp; this.hp = dt; this.h++;
    this.v = v; this.st.vc = v;
  }
}

// Inductor with series winding resistance, variable-step BDF2 companion model
export class Inductor {
  constructor(a, b, L, R, st) {
    this.a = a; this.b = b; this.L = L; this.Rs = Math.max(R, 1e-4); this.st = st;
    this.i1 = st.il || 0; this.i2 = this.i1; this.i3 = this.i1; this.h = 1; this.hp = 0; this.hpp = 0;
    this.i = this.i1; this.v = 0; this.pw = 0;
  }
  pre(E, dt) {
    const [a0, a1, a2] = bdf(dt, this.hp, this.h);
    const geq = dt / (this.L * a0), ih = (a1 * this.i1 - a2 * this.i2) / a0;
    this.gs = 1 / (this.Rs + 1 / geq);
    this.i0 = this.gs * ih / geq;
  }
  stamp(E) { E.G(this.a, this.b, this.gs); E.I(this.a, -this.i0); E.I(this.b, this.i0); }
  post(E, dt) {
    const v = E.x[this.a] - E.x[this.b];
    const i = this.gs * v + this.i0;
    if (this.h >= 3) {
      const e = lte3(i, this.i1, this.i2, this.i3, dt, this.hp, this.hpp);
      if (e > 1e-30) { const hs = dt * Math.cbrt((1e-5 + 1e-4 * Math.abs(i)) / (e * dt * dt * dt)); if (hs < E.sug) E.sug = hs; }
    }
    this.i3 = this.i2; this.i2 = this.i1; this.i1 = i; this.hpp = this.hp; this.hp = dt; this.h++;
    this.i = i; this.v = v; this.pw = i * i * this.Rs; this.st.il = i;
  }
}

// ---------------- semiconductors ----------------
// Diode / LED / Zener with series resistance. P: {Is, n, Rs, BV, Ibv, nbv}
export class Diode {
  constructor(a, k, P) {
    this.a = a; this.k = k; this.P = P; this.nl = true; this.en = true;
    this.I0 = 0; this.Ir0 = 0; this.i = 0; this.v = 0; this.pw = 0; this._i = 0; this._g = 0;
  }
  iv(v) {
    const P = this.P, nvt = P.n * VT;
    if (v > 0 && P.Is > 0) {
      const Is = P.Is, Rs = P.Rs, top = v / Rs;
      let I = Math.min(Math.max(this.I0, 0), top);
      for (let k = 0; k < 120; k++) {
        const vd = nvt * Math.log1p(I / Is);
        const h = vd + I * Rs - v;
        const hp = nvt / (Is + I) + Rs;
        let In = I - h / hp;
        if (In < 0) In = I * 0.01;
        if (In > top) In = top;
        // relative test only: from a near-zero start (a junction that was off) the first steps are ~1e-15 A while
        // the answer may be 0.1 A; an absolute floor would stop there and report the diode as off
        if (Math.abs(In - I) <= 1e-10 * In) { I = In; break; }
        I = In;
      }
      this.I0 = I;
      this._i = I + GJ * v;
      this._g = 1 / (Rs + nvt / (Is + I)) + GJ;
      return;
    }
    let i = 0, g = 0;
    if (P.Is > 0) { const e = Math.exp(Math.max(v / nvt, -80)); i = P.Is * (e - 1); g = P.Is / nvt * e; }
    if (P.BV && v < 0) {
      const nb = (P.nbv || 1) * VT;
      if (v > -P.BV + 12 * nb) {
        const e = Math.exp(-(v + P.BV) / nb);
        i -= P.Ibv * e; g += P.Ibv / nb * e;
      } else {
        const Rs = P.Rs || 1e-3, top = -(v + P.BV) / Rs + P.Ibv;
        let Ir = Math.min(Math.max(this.Ir0, P.Ibv), top);
        for (let k = 0; k < 120; k++) {
          const h = P.BV + nb * Math.log(Ir / P.Ibv) + Ir * Rs + v;
          const hp = nb / Ir + Rs;
          let In = Ir - h / hp;
          if (In < P.Ibv) In = Math.max(P.Ibv, Ir * 0.01);
          if (In > top) In = top;
          if (Math.abs(In - Ir) <= 1e-15 + 1e-10 * Ir) { Ir = In; break; }
          Ir = In;
        }
        this.Ir0 = Ir;
        i -= Ir; g += 1 / (Rs + nb / Ir);
      }
    }
    this._i = i + GJ * v; this._g = g + GJ;
  }
  stamp(E) {
    if (!this.en) return;
    const v = E.x[this.a] - E.x[this.k];
    this.iv(v);
    this.lv = v; this.li = this._i; this.lg = this._g;
    E.NL2(this.a, this.k, this._i, this._g, v);
  }
  conv(x) {
    if (!this.en) return true;
    const v = x[this.a] - x[this.k];
    const p = this.li + this.lg * (v - this.lv);
    this.iv(v);
    return ok(this._i, p);
  }
  post(E) {
    const v = E.x[this.a] - E.x[this.k];
    this.v = v;
    if (!this.en) { this.i = 0; this.pw = 0; return; }
    this.iv(v); this.i = this._i; this.pw = v * this._i;
  }
}

// Bipolar transistor: Ebers–Moll transport model with high-injection knee (Ikf).
// pol = +1 NPN, -1 PNP. P: {Is, Bf, Br, Ikf}
export class BJT {
  constructor(c, b, e, P, pol) {
    this.c = c; this.b = b; this.e = e; this.P = P; this.pol = pol; this.nl = true;
    this.vbe = 0; this.vbc = 0; this.vcrit = VT * Math.log(VT / (Math.SQRT2 * P.Is));
    this.ic = 0; this.ib = 0; this.pw = 0; this.vce = 0;
  }
  ev(vbe, vbc) {
    const P = this.P, Is = P.Is;
    const ef = sexp(vbe / VT), er = sexp(vbc / VT);
    const If = Is * (ef - 1), gf = Is / VT * dsexp(vbe / VT);
    const Ir = Is * (er - 1), gr = Is / VT * dsexp(vbc / VT);
    let Ift = If, gft = gf;
    if (If > 0 && P.Ikf) {
      const q = 1 + If / P.Ikf, sq = Math.sqrt(q);
      Ift = If / sq; gft = gf * (1 + 0.5 * If / P.Ikf) / (q * sq);
    }
    const kr = 1 + 1 / P.Br;
    this.r_ic = Ift - Ir * kr; this.r_ib = If / P.Bf + Ir / P.Br + GJ * (vbe + vbc);
    this.a1 = gft; this.a2 = -gr * kr; this.b1 = gf / P.Bf + GJ; this.b2 = gr / P.Br + GJ;
  }
  stamp(E) {
    const s = this.pol, x = E.x;
    let vbe = s * (x[this.b] - x[this.e]), vbc = s * (x[this.b] - x[this.c]);
    vbe = pnjlim(vbe, this.vbe, VT, this.vcrit); if (LIMHIT) E.lim = true;
    vbc = pnjlim(vbc, this.vbc, VT, this.vcrit); if (LIMHIT) E.lim = true;
    this.vbe = vbe; this.vbc = vbc;
    this.ev(vbe, vbc);
    const { a1, a2, b1, b2 } = this;
    this.l = [this.r_ic, this.r_ib, a1, a2, b1, b2, vbe, vbc];
    const C = this.c, B = this.b, Em = this.e;
    const kc = s * (this.r_ic - a1 * vbe - a2 * vbc);
    E.J(C, C, -a2); E.J(C, B, a1 + a2); E.J(C, Em, -a1); E.I(C, -kc);
    const kb = s * (this.r_ib - b1 * vbe - b2 * vbc);
    E.J(B, C, -b2); E.J(B, B, b1 + b2); E.J(B, Em, -b1); E.I(B, -kb);
    E.J(Em, C, a2 + b2); E.J(Em, B, -(a1 + a2 + b1 + b2)); E.J(Em, Em, a1 + b1); E.I(Em, kc + kb);
  }
  conv(x) {
    const s = this.pol, L = this.l;
    const vbe = s * (x[this.b] - x[this.e]), vbc = s * (x[this.b] - x[this.c]);
    if (Math.abs(vbe - L[6]) > 0.3 || Math.abs(vbc - L[7]) > 0.3) return false;
    this.ev(vbe, vbc);
    const pc = L[0] + L[2] * (vbe - L[6]) + L[3] * (vbc - L[7]);
    const pb = L[1] + L[4] * (vbe - L[6]) + L[5] * (vbc - L[7]);
    return ok(this.r_ic, pc) && ok(this.r_ib, pb);
  }
  post(E) {
    const s = this.pol, x = E.x;
    const vbe = s * (x[this.b] - x[this.e]), vbc = s * (x[this.b] - x[this.c]);
    this.ev(Math.min(vbe, 1.5), Math.min(vbc, 1.5));
    this.ic = this.r_ic; this.ib = this.r_ib; this.vce = vbe - vbc; this.vbe = vbe; this.vbc = vbc;
    this.pw = Math.abs(this.r_ic * this.vce) + Math.abs(this.r_ib * vbe);
  }
}

// MOSFET: square-law (level 1) with smooth threshold. pol = +1 N-channel, -1 P-channel.
// P: {Vth (magnitude), K, lambda}
export class MOSFET {
  constructor(d, g, s, P, pol) {
    this.d = d; this.g = g; this.s = s; this.P = P; this.pol = pol; this.nl = true;
    this.id = 0; this.vgs = 0; this.vds = 0; this.pw = 0;
  }
  ev(vgs, vds) {
    const P = this.P, sv = 0.04, lam = P.lambda || 0.01;
    const x = (vgs - P.Vth) / sv;
    const vov = sv * softplus(x), dv = sigmoid(x);
    const cl = 1 + lam * vds;
    let id, gm, gds;
    if (vds < vov) {
      const core = vov * vds - 0.5 * vds * vds;
      id = P.K * core * cl; gm = P.K * vds * dv * cl; gds = P.K * (vov - vds) * cl + P.K * core * lam;
    } else {
      id = 0.5 * P.K * vov * vov * cl; gm = P.K * vov * dv * cl; gds = 0.5 * P.K * vov * vov * lam;
    }
    return [id, gm, gds + 1e-9];
  }
  stamp(E) {
    const p = this.pol, x = E.x;
    let De = this.d, Se = this.s;
    if (p * (x[this.d] - x[this.s]) < 0) { De = this.s; Se = this.d; }
    const vgs = p * (x[this.g] - x[Se]), vds = p * (x[De] - x[Se]);
    const [id, gm, gds] = this.ev(vgs, vds);
    this.l = [De, Se, id, gm, gds, vgs, vds];
    const k = p * (id - gm * vgs - gds * vds);
    E.J(De, this.g, gm); E.J(De, Se, -gm - gds); E.J(De, De, gds); E.I(De, -k);
    E.J(Se, this.g, -gm); E.J(Se, Se, gm + gds); E.J(Se, De, -gds); E.I(Se, k);
  }
  conv(x) {
    const p = this.pol, L = this.l, De = L[0], Se = L[1];
    const vds = p * (x[De] - x[Se]);
    if (vds < -1e-9) return false;
    const vgs = p * (x[this.g] - x[Se]);
    const [id] = this.ev(vgs, vds);
    return ok(id, L[2] + L[3] * (vgs - L[5]) + L[4] * (vds - L[6]));
  }
  post(E) {
    const p = this.pol, x = E.x;
    let De = this.d, Se = this.s, sw = 1;
    if (p * (x[this.d] - x[this.s]) < 0) { De = this.s; Se = this.d; sw = -1; }
    const vgs = p * (x[this.g] - x[Se]), vds = p * (x[De] - x[Se]);
    const [id] = this.ev(vgs, vds);
    this.id = id * sw; this.vgs = p * (x[this.g] - x[this.s]); this.vds = p * (x[this.d] - x[this.s]);
    this.pw = Math.abs(id * vds);
  }
}

// Behavioural device: fn(V, I) fills I[k] = current flowing INTO the device at pin k.
// Jacobian is taken numerically.
// lim: the largest voltage step a pin may take per Newton iteration (Infinity = no limit). The step limit halves when
// a pin turns back and grows again when it moves less than the limit, or — clipped again in the same direction while
// the Newton target came closer — doubles, so a pin that was slowed down to 1e-4 V does not crawl towards a target
// volts away until Newton gives up.
export class Behav {
  constructor(pins, fn, lim = 2) {
    const m = pins.length;
    this.pins = pins; this.fn = fn; this.nl = true; this.limv = lim;
    this.V = new Float64Array(m); this.Vl = null; this.I0 = new Float64Array(m); this.I1 = new Float64Array(m);
    this.Jm = new Float64Array(m * m); this.cur = new Float64Array(m); this.pw = 0;
  }
  stamp(E) {
    const { pins, V, I0, I1, Jm } = this, m = pins.length;
    for (let k = 0; k < m; k++) V[k] = E.x[pins[k]];
    if (this.Vl) {
      const lk = this.lk, ld = this.ld, lr = this.lr, lv = this.limv;
      for (let k = 0; k < m; k++) {
        const d = V[k] - this.Vl[k], sg = Math.sign(d), ad = Math.abs(d);
        if (ad > lk[k]) {
          if (sg === -ld[k]) lk[k] = Math.max(lk[k] * 0.5, 1e-4);
          else if (sg === ld[k] && ad < lr[k]) lk[k] = Math.min(lk[k] * 2, lv);
          V[k] = this.Vl[k] + sg * lk[k]; E.lim = true; ld[k] = sg;
        } else {
          if (sg === -ld[k] && ad > 1e-3) lk[k] = Math.max(lk[k] * 0.5, 1e-4);
          else lk[k] = Math.min(lk[k] * 1.5, lv);
          ld[k] = ad > 1e-3 ? sg : 0;
        }
        lr[k] = ad;
      }
    } else {
      this.Vl = new Float64Array(m); this.lk = new Float64Array(m).fill(this.limv); this.ld = new Float64Array(m);
      this.lr = new Float64Array(m).fill(Infinity);
    }
    this.Vl.set(V);
    this.fn(V, I0);
    for (let l = 0; l < m; l++) {
      if (!pins[l]) continue;
      const h = 1e-6 * (1 + Math.abs(V[l]));
      V[l] += h; this.fn(V, I1); V[l] -= h;
      for (let k = 0; k < m; k++) Jm[k * m + l] = (I1[k] - I0[k]) / h;
    }
    for (let k = 0; k < m; k++) {
      const a = pins[k];
      if (!a) continue;
      let c = I0[k];
      for (let l = 0; l < m; l++) {
        if (!pins[l]) continue;
        const j = Jm[k * m + l];
        c -= j * V[l];
        E.J(a, pins[l], j);
      }
      E.I(a, -c);
    }
  }
  conv(x) {
    const { pins, V, I0, I1, Jm } = this, m = pins.length;
    for (let k = 0; k < m; k++) V[k] = x[pins[k]];
    this.fn(V, I1);
    for (let k = 0; k < m; k++) {
      let p = I0[k];
      for (let l = 0; l < m; l++) p += Jm[k * m + l] * (V[l] - this.Vl[l]);
      if (!ok(I1[k], p)) return false;
    }
    return true;
  }
  post(E) {
    const { pins, V } = this, m = pins.length;
    for (let k = 0; k < m; k++) V[k] = E.x[pins[k]];
    this.Vl.set(V);
    this.fn(V, this.cur);
    let p = 0;
    for (let k = 0; k < m; k++) p += this.cur[k] * V[k];
    this.pw = Math.max(0, p);
  }
}

// Motor: winding resistance + back-EMF (k·ω) with a mechanical rotor model.
// P: {R, k, J, Tf, b}
export class Motor {
  constructor(a, b, P, st) { this.a = a; this.b = b; this.P = P; this.st = st; this.i = 0; this.v = 0; this.pw = 0; st.w = st.w || 0; }
  stamp(E) {
    const g = 1 / this.P.R, e = this.P.k * this.st.w;
    E.G(this.a, this.b, g); E.I(this.a, e * g); E.I(this.b, -e * g);
  }
  post(E, dt) {
    const P = this.P, st = this.st;
    const v = E.x[this.a] - E.x[this.b];
    const i = (v - P.k * st.w) / P.R;
    this.i = i; this.v = v; this.pw = i * i * P.R;
    const drive = P.k * i - P.b * st.w;
    let w = st.w;
    if (w === 0) {
      if (Math.abs(drive) > P.Tf) w += (drive - Math.sign(drive) * P.Tf) / P.J * dt;
    } else {
      const nw = w + (drive - Math.sign(w) * P.Tf) / P.J * dt;
      w = (nw * w < 0) ? 0 : nw;
    }
    st.w = w;
  }
}
