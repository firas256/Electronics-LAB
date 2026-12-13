// Robotics Lab scene — orbit camera with damping, in millimetres (same feel as the Electronics Lab's CamCtl).
// theta turns around +Y, phi tilts from straight down (0) to near the horizon; r is the distance to the target.
import * as THREE from 'three';

export const R_MIN = 45, R_MAX = 9000;

export class OrbitCam {
  constructor(cam) {
    this.cam = cam;
    this.goal = { target: new THREE.Vector3(0, 0, 0), r: 420, theta: 0, phi: 0.78 };
    this.cur = { target: this.goal.target.clone(), r: 420, theta: 0, phi: 0.78 };
  }
  orbit(dx, dy) {
    this.goal.theta -= dx * 0.0055;
    this.goal.phi = Math.max(0.02, Math.min(1.45, this.goal.phi - dy * 0.0045));
  }
  pan(dx, dy, h) {
    const g = this.goal, k = (2 * g.r * Math.tan((this.cam.fov * Math.PI) / 360)) / h;
    const right = new THREE.Vector3(Math.cos(g.theta), 0, -Math.sin(g.theta));
    const fwd = new THREE.Vector3(-Math.sin(g.theta), 0, -Math.cos(g.theta));
    g.target.addScaledVector(right, -dx * k).addScaledVector(fwd, dy * k * (g.phi < 0.3 ? 1 : 1 / Math.max(0.35, Math.cos(g.phi))));
  }
  zoom(f, toward) {
    const g = this.goal, r1 = Math.max(R_MIN, Math.min(R_MAX, g.r * f));
    if (toward) g.target.lerp(toward, 1 - r1 / g.r);
    g.r = r1;
  }
  set(target, r, phi, theta = this.goal.theta, snap = false) {
    this.goal.target.copy(target); this.goal.r = r; this.goal.phi = phi; this.goal.theta = theta;
    if (snap) { this.cur.target.copy(target); Object.assign(this.cur, { r, phi, theta }); }
  }
  // true while still gliding toward the goal (keep rendering)
  update(dt) {
    const k = 1 - Math.exp(-dt * 12), c = this.cur, g = this.goal;
    c.target.lerp(g.target, k); c.r += (g.r - c.r) * k; c.phi += (g.phi - c.phi) * k; c.theta += (g.theta - c.theta) * k;
    const s = Math.sin(c.phi);
    this.cam.position.set(c.target.x + c.r * s * Math.sin(c.theta), c.target.y + c.r * Math.cos(c.phi), c.target.z + c.r * s * Math.cos(c.theta));
    this.cam.up.set(c.phi < 0.05 ? -Math.sin(c.theta) : 0, c.phi < 0.05 ? 0 : 1, c.phi < 0.05 ? -Math.cos(c.theta) : 0);
    this.cam.lookAt(c.target);
    const near = Math.max(0.5, c.r * 0.004), far = Math.max(8000, c.r * 12);
    if (Math.abs(this.cam.near - near) > near * 0.2 || this.cam.far !== far) { this.cam.near = near; this.cam.far = far; this.cam.updateProjectionMatrix(); }
    return c.target.distanceToSquared(g.target) > 0.01 || Math.abs(g.r - c.r) > 0.05 || Math.abs(g.phi - c.phi) > 1e-4 || Math.abs(g.theta - c.theta) > 1e-4;
  }
}
