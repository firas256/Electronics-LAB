// Mechanics Lab — build-wall geometry: grid, layers, world coordinates and small vector helpers.
// World frame (mm): the wall is the XY plane, x to the right, y up (gravity is −y), z out of the wall.

export const PITCH = 8;                                   // mm between holes
export const WALL = { cols: 48, rows: 36, layers: 6, pitch: PITCH }; // holes i = 0…47, j = 0…35 (half holes allowed)
export const MESH_TOL = 0.3;                              // mm, centre-distance tolerance for a good mesh
export const G = 9.81;                                    // m/s²

export const layerZ = k => PITCH * k + 4;
export const holeX = i => PITCH * i;
export const holeY = j => PITCH * j;
export const pointOf = at => [holeX(at.i), holeY(at.j), layerZ(at.layer ?? 0)];

export const AXIS = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
// in-plane direction of travel for linear parts: rot 0 → +x, 90 → +y, 180 → −x, 270 → −y
export function dirOfRot(rot = 0) {
  const k = ((Math.round(rot / 90) % 4) + 4) % 4;
  return [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]][k];
}

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = a => Math.hypot(a[0], a[1], a[2]);
export const unit = a => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; };
// component of v perpendicular to unit axis a
export const perp = (v, a) => sub(v, mul(a, dot(v, a)));

export const TAU = 2 * Math.PI;
export const wrapPi = a => a - TAU * Math.round(a / TAU);
export const deg = r => r * 180 / Math.PI;
export const rad = d => d * Math.PI / 180;
export const rpmOf = w => w * 60 / TAU;
export const wOfRpm = r => r * TAU / 60;

// closest distance between two segments p0–p1 and q0–q1 (used for axles crossing)
export function segDist(p0, p1, q0, q1) {
  const d1 = sub(p1, p0), d2 = sub(q1, q0), r = sub(p0, q0);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s, t;
  if (a < 1e-12 && e < 1e-12) return len(r);
  if (a < 1e-12) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else {
    const c = dot(d1, r);
    if (e < 1e-12) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-12 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  return len(sub(add(p0, mul(d1, s)), add(q0, mul(d2, t))));
}

export const fmtNum = (v, d = 1) => (Number.isFinite(v) ? (+v.toFixed(d)).toString() : '—');
export const holeName = at => `(${fmtNum(at.i)}, ${fmtNum(at.j)})`;
