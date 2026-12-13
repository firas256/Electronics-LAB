// Robotics Lab — two-wheeled self-balancing robot (an inverted pendulum on a cart).
// Coordinates: x = distance rolled forward (m), θ = body tilt (rad, + = top leaning forward), ψ = heading.
// Lagrange equations with the motors' reflected rotor inertia J_r = J_m·gear² (they spin relative to the body):
//   [M + 2m_w + 2(I_w + J_r)/r²]·ẍ + [M·l·cosθ − 2J_r/r]·θ̈ = Στ/r + M·l·sinθ·θ̇² − rolling resistance
//   [M·l·cosθ − 2J_r/r]·ẍ + [I_b + M·l² + 2J_r]·θ̈        = M·g·l·sinθ − Στ
//   [I_z + 2(I_w + J_r)·(b/2)²/r²]·ψ̈                     = (τ_R − τ_L)·b/(2r)
// τ = each motor's output torque (motor.js) at its speed relative to the body, ω = v_side/r − θ̇. Integrated with
// one linearly-implicit Euler step (stiff motor/friction terms implicit, gravity explicit). Positive motor
// voltage (M+ above M−) drives that wheel forward on both sides (the kit's wiring mirrors the right motor).
import { MODULE } from '../manifest.js';
import { G, DEG, KGCM, solve, sech2, kgcm, motorParams } from './params.js';
import { outputTorque, writeMotorPhys } from './motor.js';
import { imuReading } from './sensors.js';

const WHEEL_D = { motor_n20: 42, motor_n20_enc: 42, motor_tt: 65 }, WHEEL_KG = 0.02, FALL_DEG = 75, START_TILT_DEG = 1;
// The MPU6050 sits on the lower deck, 30 mm above the axle (as on real kits): an accelerometer up at the centre
// of mass is nearly in free fall while the robot tips and barely sees the tilt at all.
const IMU_H = 0.03;

export function balanceGeometry(kit) {
  const P = kit.props || {}, [W, D, H] = MODULE[kit.type].size;
  const r = (WHEEL_D[P.motor] ?? 42) / 2000, total = (P.mass ?? 450) / 1000;
  const M = Math.max(0.05, total - 2 * WHEEL_KG), l = Math.max(0.02, (P.height ?? 180) / 1000 - r);
  return { r, M, l, b: (W - 20) / 1000, Ib: M * ((H / 1000) ** 2 + (D / 1000) ** 2) / 12, Iz: M * ((W / 1000) ** 2 + (D / 1000) ** 2) / 12, W, D };
}

export function createBalance(kit, pose, keepPose) {
  const old = keepPose ? kit.phys : null;
  return {
    x: old?.pose?.x ?? pose.x, z: old?.pose?.z ?? pose.z, heading: old?.pose?.heading ?? pose.rot,
    th: (Number.isFinite(old?.tilt) ? old.tilt : START_TILT_DEG) * DEG, vx: 0, w: 0, yaw: 0,
    phi: { L: 0, R: 0 }, fallen: !!old?.fallen, ax: 0, al: 0, push: null,
  };
}

export function stepBalance(kit, st, ctx) {
  const dL = ctx.sub('ML'), dR = ctx.sub('MR');
  const mL = dL && ctx.st(dL), mR = dR && ctx.st(dR);
  if (!mL || !mR) return;
  const g = balanceGeometry(kit), dt = ctx.dt, { r, M, l, b } = g;
  const Jr = mL.p.Jm * mL.p.gear * mL.p.gear, Iw = 0.5 * WHEEL_KG * r * r;
  const Froll = 0.02 * (M + 2 * WHEEL_KG) * G;

  if (st.push) { if (!st.fallen) applyPush(st, g, Jr, Iw); st.push = null; }   // a robot lying on the floor ignores it
  if (st.fallen) {
    // lying on the floor: the body stays put, the wheels spin freely in the air
    for (const [dev, ms, k] of [[dL, mL, 'L'], [dR, mR, 'R']]) {
      const wr = ms.wm / ms.p.gear, o = outputTorque(ms.p, dev.drive, wr);
      const w1 = wr + dt * o.tau / (Iw + Jr - dt * o.dtau);
      ms.wm = w1 * ms.p.gear; ms.thetaM += ms.wm * dt;
      st.phi[k] += w1 * dt;
      writeMotorPhys(dev, ms, 0);
    }
    st.vx = 0; st.w = 0; st.yaw = 0;
  } else {
    const c = Math.cos(st.th), s = Math.sin(st.th);
    const y = [st.vx, st.w, st.yaw];
    const gL = [1 / r, -1, -b / (2 * r)], gR = [1 / r, -1, b / (2 * r)];
    const rel = gs => gs[0] * y[0] + gs[1] * y[1] + gs[2] * y[2];
    const TL = outputTorque(mL.p, dL.drive, rel(gL)), TR = outputTorque(mR.p, dR.drive, rel(gR));
    const sum = TL.tau + TR.tau;
    const Q = [
      sum / r + M * l * s * st.w * st.w - Froll * Math.tanh(y[0] / 0.002),
      M * G * l * s - sum,
      (TR.tau - TL.tau) * b / (2 * r) - 0.002 * Math.tanh(y[2] / 0.05),
    ];
    const dSum = [0, 1, 2].map(j => TL.dtau * gL[j] + TR.dtau * gR[j]);
    const dDif = [0, 1, 2].map(j => TR.dtau * gR[j] - TL.dtau * gL[j]);
    const D = [
      [dSum[0] / r - Froll * sech2(y[0] / 0.002) / 0.002, dSum[1] / r + 2 * M * l * s * st.w, dSum[2] / r],
      [-dSum[0], -dSum[1], -dSum[2]],
      [dDif[0] * b / (2 * r), dDif[1] * b / (2 * r), dDif[2] * b / (2 * r) - 0.002 * sech2(y[2] / 0.05) / 0.05],
    ];
    const M12 = M * l * c - 2 * Jr / r;
    const Mm = [
      [M + 2 * WHEEL_KG + 2 * (Iw + Jr) / (r * r), M12, 0],
      [M12, g.Ib + M * l * l + 2 * Jr, 0],
      [0, 0, g.Iz + 2 * WHEEL_KG * (b / 2) ** 2 + 2 * (Iw + Jr) * (b / 2) ** 2 / (r * r)],
    ];
    const A = Mm.map((row, i) => row.map((v, j) => v - dt * D[i][j]));
    const dy = solve(A, Q.map(v => v * dt));
    st.ax = dy[0] / dt; st.al = dy[1] / dt;
    st.vx += dy[0]; st.w += dy[1]; st.yaw += dy[2];
    st.th += st.w * dt;
    st.heading += st.yaw * dt / DEG;
    const psi = st.heading * DEG;
    st.x += st.vx * -Math.sin(psi) * dt * 1000;
    st.z += st.vx * -Math.cos(psi) * dt * 1000;
    // the floor's rim stops the wheels dead (and usually knocks the robot over)
    const fw = ctx.world.floor, lim = [fw.w / 2 - g.W / 2, fw.d / 2 - g.W / 2];
    if (Math.abs(st.x) > lim[0] || Math.abs(st.z) > lim[1]) {
      st.x = Math.max(-lim[0], Math.min(lim[0], st.x)); st.z = Math.max(-lim[1], Math.min(lim[1], st.z));
      st.vx = 0;
    }
    if (Math.abs(st.th) >= FALL_DEG * DEG) {
      st.th = Math.sign(st.th) * FALL_DEG * DEG; st.w = 0; st.fallen = true;
      ctx.event('warn', 'The balancing robot fell over.', 'Check the sign of your motor command, raise Kp, add Kd (tilt rate) so it reacts fast enough, and add a wheel-speed term using the encoders so it does not run away.');
    }
    const vs = { L: st.vx - st.yaw * b / 2, R: st.vx + st.yaw * b / 2 };
    for (const [dev, ms, k, T] of [[dL, mL, 'L', TL], [dR, mR, 'R', TR]]) {
      st.phi[k] += vs[k] / r * dt;
      ms.wm = (vs[k] / r - st.w) * ms.p.gear;
      ms.thetaM = (st.phi[k] - st.th) * ms.p.gear;
      writeMotorPhys(dev, ms, Math.abs(T.tau));
    }
  }

  const imu = ctx.sub('IMU');
  if (imu) {
    const env = imu.env || (imu.env = {});
    const c = Math.cos(st.th), s = Math.sin(st.th);
    Object.assign(env, imuReading({
      tilt: st.th, tiltRate: st.w, yawRate: st.yaw, latAcc: st.vx * st.yaw, tempC: env.tempC ?? 25,
      aFwd: st.ax + IMU_H * (st.al * c - st.w * st.w * s), aUp: -IMU_H * (st.al * s + st.w * st.w * c),
    }));
  }
  const ph = kit.phys || (kit.phys = {});
  ph.pose = { x: st.x, z: st.z, heading: st.heading };
  ph.tilt = st.th / DEG;
  ph.tiltRate = st.w / DEG;
  ph.fallen = st.fallen;
  ph.wheels = { L: st.phi.L, R: st.phi.R };
}

// A shove (sim.setEnv(botId, 'push', { mmps, degps }), CONTRACTS §8): a horizontal impulse P at the body's centre of
// mass. It acts on rolling and tipping together: the generalised impulse is P·j with j = [1, l·cosθ] (the centre of
// mass moves by ẋ + l·cosθ·θ̇), so the speeds jump by Δq̇ = M⁻¹·j·P, with M the mass matrix of the step above. P is
// chosen so that the centre of mass's forward speed changes by mmps. The motors' geared rotors make the wheels hard
// to turn, so most of a push tips the body (as on the real robot); the controller must catch it. degps changes the
// turn rate directly (+ = to the left).
function applyPush(st, g, Jr, Iw) {
  const p = st.push, { r, M, l } = g, c = Math.cos(st.th);
  const Mxx = M + 2 * WHEEL_KG + 2 * (Iw + Jr) / (r * r), M12 = M * l * c - 2 * Jr / r, Mtt = g.Ib + M * l * l + 2 * Jr;
  const det = Mxx * Mtt - M12 * M12, j1 = l * c;
  const u0 = (Mtt - M12 * j1) / det, u1 = (Mxx * j1 - M12) / det;     // M⁻¹·j
  const P = p.mmps / 1000 / (u0 + j1 * u1);                           // jᵀ·M⁻¹·j > 0
  st.vx += u0 * P; st.w += u1 * P;
  st.yaw += p.degps * DEG;
}

// Can the motors catch a 10° lean? Two checks (hand calculation in tests/robotics-phys.test.mjs):
//  • speed: the lean grows like a capture point, ė = ω·e − v with ω = √(g/l) and e = l·sinθ, so the wheels must roll
//    faster than ω·l·sinθ just to keep up; we ask for twice that (the lean is caught in ln 2 / ω ≈ 0.1 s).
//  • torque: holding θ̈ = 0 at the lean while the cart accelerates needs Στ = M·g·l·sinθ / (1 + M12 / (r·Mxx))
//    (the Lagrange equations above with ẍ = Στ / (r·Mxx)), plus the usual 25 % margin.
const CATCH_DEG = 10, SPEED_FACTOR = 2, MARGIN = 1.25;
const BALANCE_PICKS = 'the 300 rpm N20 (1:100) or the TT motors';
export function balanceReport(kit) {
  const g = balanceGeometry(kit), type = kit.props?.motor || 'motor_n20_enc', p = motorParams(type);
  const th = CATCH_DEG * DEG, { r, M, l } = g;
  const Jr = p.Jm * p.gear * p.gear, Iw = 0.5 * WHEEL_KG * r * r;
  const Mxx = M + 2 * WHEEL_KG + 2 * (Iw + Jr) / (r * r), M12 = M * l * Math.cos(th) - 2 * Jr / r;
  const need = M * G * l * Math.sin(th) / (1 + M12 / (r * Mxx)), have = 2 * p.stallOutNm;
  const vNeed = SPEED_FACTOR * Math.sqrt(G * l) * Math.sin(th);
  const vTop = p.wNoLoad / p.gear * r;                  // no-load wheel speed at the rated volts, m/s
  const torqueOk = have >= need * MARGIN, speedOk = vTop >= vNeed;
  const ms = v => `${v.toFixed(2)} m/s`, name = `${p.short} (${Math.round(p.wNoLoad / p.gear * 60 / (2 * Math.PI))} rpm)`;
  const fix = type === 'motor_n20' ? `use ${BALANCE_PICKS}` : 'use faster motors or bigger wheels, or lower the centre of mass';
  const note = !speedOk
    ? `To catch a ${CATCH_DEG}° lean the wheels must reach about ${ms(vNeed)}, but ${name} motors top out at ${ms(vTop)} at ${p.vNom} V → ${fix}.`
    : !torqueOk
      ? `To catch a ${CATCH_DEG}° lean the wheels need ${kgcm(need)} but two ${name} motors give only ${kgcm(have)} at ${p.vNom} V → lower the centre of mass, make the robot lighter or use stronger motors.`
      : `To catch a ${CATCH_DEG}° lean the wheels need ${kgcm(need)} and about ${ms(vNeed)}; two ${name} motors give ${kgcm(have)} and ${ms(vTop)} at ${p.vNom} V.`;
  return {
    joints: [{
      dev: kit.id, joint: 'wheels', servo: type, volts: p.vNom, needKgCm: need / KGCM, haveKgCm: have / KGCM, needNm: need, haveNm: have,
      needMs: vNeed, haveMs: vTop, ok: torqueOk && speedOk, note,
    }],
    notes: [],
  };
}
