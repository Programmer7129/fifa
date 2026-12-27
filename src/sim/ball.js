import { HALF_L, GOAL, BALL_R, hyp, clamp } from './constants.js';

const G = 9.81;
const AIR = 0.011;    // quadratic drag
const ROLL = 2.1;     // rolling deceleration on grass
const CURL = 0.0062;  // sideways acceleration per unit of spin and speed

export const makeBall = () => ({
  x: 0, y: BALL_R, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, inNet: false, crossed: null, hitFrame: 0,
});

/** Advance the ball. `frame=false` skips posts and nets (used for prediction). */
export function stepBall(b, dt, frame = true) {
  const n = frame ? Math.max(1, Math.ceil((hyp(b.vx, b.vy, b.vz) * dt) / 0.1)) : 1;
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    const sp = hyp(b.vx, b.vy, b.vz);
    const airborne = b.y > BALL_R + 0.02 || b.vy > 0.4;
    const k = AIR * sp;
    let ax = -k * b.vx, ay = -k * b.vy, az = -k * b.vz;
    if (airborne) {
      ay -= G;
      ax -= CURL * b.spin * b.vz;
      az += CURL * b.spin * b.vx;
    }
    b.vx += ax * h; b.vy += ay * h; b.vz += az * h;
    if (!airborne) {
      const g = hyp(b.vx, b.vz), d = ROLL * h;
      if (g <= d) { b.vx = 0; b.vz = 0; } else { b.vx -= (b.vx / g) * d; b.vz -= (b.vz / g) * d; }
      b.vy = 0;
    }
    const px = b.x;
    b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
    b.spin *= 1 - 0.35 * h;
    if (b.y < BALL_R) {
      b.y = BALL_R;
      if (b.vy < -1.1) { b.vy *= -0.56; b.vx *= 0.86; b.vz *= 0.86; b.spin *= 0.6; } else b.vy = 0;
    }
    if (frame) collideFrame(b, px);
  }
}

function collideFrame(b, px) {
  const s = Math.sign(b.x) || 1, ax = Math.abs(b.x);
  if (ax < HALF_L - 1) return;
  const R = BALL_R + 0.06;
  if (!b.inNet) {
    for (const pz of [-GOAL.halfW, GOAL.halfW]) {
      if (b.y > GOAL.h + 0.1) continue;
      const dx = b.x - s * HALF_L, dz = b.z - pz, d = hyp(dx, dz);
      if (d < R && d > 1e-5) bounce(b, dx / d, 0, dz / d, R - d);
    }
    if (Math.abs(b.z) < GOAL.halfW) {
      const dx = b.x - s * HALF_L, dy = b.y - GOAL.h, d = hyp(dx, dy);
      if (d < R && d > 1e-5) bounce(b, dx / d, dy / d, 0, R - d);
    }
  }
  const line = HALF_L + BALL_R;
  if (Math.abs(b.x) > line && Math.abs(px) <= line && !b.crossed) {
    const goal = Math.abs(b.z) < GOAL.halfW && b.y < GOAL.h;
    b.crossed = { side: s, goal };
    b.inNet = goal;
  }
  const back = HALF_L + GOAL.depth - 0.15;
  if (b.inNet) {
    if (Math.abs(b.x) > back) { b.x = s * back; b.vx *= -0.12; b.vz *= 0.4; b.vy *= 0.5; }
    if (Math.abs(b.z) > GOAL.halfW - 0.1) { b.z = clamp(b.z, -GOAL.halfW + 0.1, GOAL.halfW - 0.1); b.vz *= -0.12; b.vx *= 0.5; }
    if (b.y > GOAL.h - 0.12) { b.y = GOAL.h - 0.12; b.vy *= -0.15; }
    if (Math.abs(b.x) < HALF_L + 0.2) { b.x = s * (HALF_L + 0.2); b.vx *= -0.1; }
  } else if (b.crossed && Math.abs(b.x) < back && Math.abs(b.z) < GOAL.halfW + 0.12 && b.y < GOAL.h) {
    // side netting, from the outside
    b.z = Math.sign(b.z) * (GOAL.halfW + 0.12); b.vz *= -0.1; b.vx *= 0.3;
  }
}

function bounce(b, nx, ny, nz, push) {
  b.x += nx * push; b.y += ny * push; b.z += nz * push;
  const vn = b.vx * nx + b.vy * ny + b.vz * nz;
  if (vn < 0) {
    b.vx -= 1.68 * vn * nx; b.vy -= 1.68 * vn * ny; b.vz -= 1.68 * vn * nz;
    b.hitFrame = -vn;
  }
}

/** Launch speed for a ground ball to travel d and arrive at speed va, and how long it takes. */
export function rollSolve(d, va) {
  const s2 = ROLL / AIR, s = Math.sqrt(s2);
  const v0 = Math.sqrt((va * va + s2) * Math.exp(2 * AIR * d) - s2);
  return { v0, t: (Math.atan(v0 / s) - Math.atan(va / s)) / (AIR * s) };
}

/** Velocity that drops the ball from `from` onto (x,z) at height y, launched at `angle`. */
export function lobSolve(from, x, z, y, angle) {
  const dx = x - from.x, dz = z - from.z, d = Math.max(1, hyp(dx, dz));
  const ca = Math.cos(angle), sa = Math.sin(angle);
  let lo = 4, hi = 45, t = 1;
  for (let i = 0; i < 14; i++) {
    const v = (lo + hi) / 2;
    let px = 0, py = from.y, vx = v * ca, vy = v * sa;
    t = 0;
    while (t < 6 && (vy > 0 || py > y)) {
      const k = AIR * hyp(vx, vy);
      vx -= k * vx * 0.03; vy -= (k * vy + G) * 0.03;
      px += vx * 0.03; py += vy * 0.03; t += 0.03;
    }
    if (px < d) lo = v; else hi = v;
  }
  const v = (lo + hi) / 2;
  return { vx: (dx / d) * v * ca, vy: v * sa, vz: (dz / d) * v * ca, t };
}

/** Velocity for a struck shot of speed v that passes through (x,y,z), allowing for curl. */
export function shotSolve(from, x, y, z, v, spin = 0) {
  const dx = x - from.x, dz = z - from.z, d = Math.max(1, hyp(dx, dz));
  const t = (Math.exp(AIR * d) - 1) / (AIR * v);
  const drift = 0.5 * CURL * spin * v * 0.9 * t * t;
  // curl pushes along (-vz, vx); aim the other way
  const ex = dx + (dz / d) * drift, ez = dz - (dx / d) * drift, e = hyp(ex, ez);
  return { vx: (ex / e) * v, vz: (ez / e) * v, vy: (y - from.y + 0.5 * G * t * t) / t };
}
