// Mechanics Lab — framing a box with the orbit camera (MechScene's CamCtl: it looks at `target` from
// target + r·(sin yaw·cos pitch, sin pitch, cos yaw·cos pitch), with +y up). Pure maths: no three.js, no DOM.
//
// 'Fit view' used to size the view from the box's width and height alone, as if seen straight on, and never framed less
// than 240 × 170 mm: a small mechanism sat in the middle of a lot of empty wall. Here every corner of the box is
// projected for the real view direction, so the box just fits, with a margin, and the smallest frame is much smaller.

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// The box around some boxes ([min, max] pairs of [x, y, z]), or null when there are none. With `front`, only what is in
// front of the wall's face (z = 0) counts: 'Fit view' looks from the front, where the wall hides a motor's body behind
// it (mission 1's reaches 60 mm to the side of its shaft and doubled the width that was framed).
export function unionBox(boxes, { front = false } = {}) {
  let lo = null, hi = null;
  for (const [a, b] of boxes) {
    if (front && b[2] <= 0) continue;
    const a2 = front ? [a[0], a[1], Math.max(0, a[2])] : a;
    lo = lo ? lo.map((v, k) => Math.min(v, a2[k])) : [...a2];
    hi = hi ? hi.map((v, k) => Math.max(v, b[k])) : [...b];
  }
  return lo ? [lo, hi] : null;
}

// the camera's right, up and back (towards the camera) directions for a yaw and pitch
export function camAxes(yaw, pitch) {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  return { right: [cy, 0, -sy], up: [-sp * sy, cp, -sp * cy], back: [sy * cp, sp, cy * cp] };
}

// The distance r at which every corner of the box (min, max: [x, y, z]) is inside the view, looking at `target`
// (default: the box centre). fov is the vertical field of view in degrees; `fill` is the share of the view's half
// width and half height the box may use (0.9 leaves a 5 % margin on each side).
export function fitDistance(min, max, { yaw, pitch, fov, aspect, fill = 0.9, target }) {
  const c = target || [0, 1, 2].map(k => (min[k] + max[k]) / 2);
  const { right, up, back } = camAxes(yaw, pitch);
  const tv = Math.tan((fov * Math.PI) / 360) * fill, th = tv * aspect;
  let r = 0;
  for (let k = 0; k < 8; k++) {
    const p = [k & 1 ? max[0] : min[0], k & 2 ? max[1] : min[1], k & 4 ? max[2] : min[2]], d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const z = dot(d, back);            // how much nearer the camera this corner is than the target
    r = Math.max(r, z + Math.abs(dot(d, right)) / th, z + Math.abs(dot(d, up)) / tv);
  }
  return r;
}

// The view for 'Fit view': the box grown to at least minW × minH (so one small gear isn't blown up to fill the
// screen and there is room around it to build), looked at from yaw/pitch → { target, r }
export function frameBox(min, max, { minW = 0, minH = 0, ...view }) {
  const lo = [...min], hi = [...max];
  for (const [k, m] of [[0, minW], [1, minH]]) {
    const s = hi[k] - lo[k];
    if (s < m) { lo[k] -= (m - s) / 2; hi[k] += (m - s) / 2; }
  }
  const target = [0, 1, 2].map(k => (lo[k] + hi[k]) / 2);
  return { target, r: fitDistance(lo, hi, { ...view, target }) };
}

// where a point lands on the screen, -1…1 across and up (for tests): camera at target + r·back, looking at target
export function project(p, target, r, { yaw, pitch, fov, aspect }) {
  const { right, up, back } = camAxes(yaw, pitch), d = [p[0] - target[0], p[1] - target[1], p[2] - target[2]];
  const depth = r - dot(d, back), tv = Math.tan((fov * Math.PI) / 360);
  return [dot(d, right) / depth / (tv * aspect), dot(d, up) / depth / tv];
}
