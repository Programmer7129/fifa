import { HALF_L, GOAL, BALL_R as R, hyp, clamp } from './constants.js';
import { TUNE } from './tune.js';

const G = 9.81;
const MAGNUS = 0.0058;   // lift per unit of spin (rad/s) and speed
const MU_BOUNCE = 0.42;  // grip of the turf during a bounce
const SLIDE = 3.6;       // m/s^2 lost while the ball skids
const ROLL = 1.9;        // m/s^2 lost while it rolls

/** Air drag. Below about 9 m/s the flow is laminar and drag doubles, which is what makes shots dip late. */
const dragK = (v) => { const t = clamp((v - 9) / 8, 0, 1); return 0.021 - 0.0095 * t * t * (3 - 2 * t); };

export const makeBall = () => ({ x: 0, y: R, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, inNet: false, crossed: null, hitFrame: 0, net: null });

/** Give the ball the spin of a clean roll. */
export function setRoll(b, k = 1) { b.wz = (-b.vx / R) * k; b.wx = (b.vz / R) * k; b.wy *= 0.5; }

/** Advance the ball. `frame=false` skips posts and nets (used for prediction and solving). */
export function stepBall(b, dt, frame = true) {
  const n = frame ? Math.max(1, Math.ceil((hyp(b.vx, b.vy, b.vz) * dt) / 0.1)) : 1, h = dt / n;
  for (let i = 0; i < n; i++) {
    const v = hyp(b.vx, b.vy, b.vz), k = dragK(v) * v, air = b.y > R + 0.015 || Math.abs(b.vy) > 0.35;
    let ax = -k * b.vx, ay = -k * b.vy, az = -k * b.vz;
    if (air) {
      ax += MAGNUS * (b.wy * b.vz - b.wz * b.vy);
      ay += MAGNUS * (b.wz * b.vx - b.wx * b.vz) - G;
      az += MAGNUS * (b.wx * b.vy - b.wy * b.vx);
      const d = 1 - 0.18 * h; b.wx *= d; b.wy *= d; b.wz *= d;
    }
    const ox = b.vx, oy = b.vy, oz = b.vz;
    b.vx += ax * h; b.vy += ay * h; b.vz += az * h;
    if (!air) { b.vy = 0; b.y = R; ground(b, h); }
    const px = b.x;
    b.x += (ox + b.vx) * 0.5 * h; b.z += (oz + b.vz) * 0.5 * h; if (air) b.y += (oy + b.vy) * 0.5 * h;
    if (b.y < R) bounceTurf(b);
    if (frame) collideFrame(b, px);
  }
}

/** Friction at the contact point: pushes the ball and spins it, until it rolls. */
function grip(b, max) {
  const ux = b.vx + R * b.wz, uz = b.vz - R * b.wx, u = hyp(ux, uz);
  if (u < 1e-4) return;
  const j = Math.min(max, u / 2.5), jx = (-j * ux) / u, jz = (-j * uz) / u;
  b.vx += jx; b.vz += jz; b.wz += (1.5 / R) * jx; b.wx -= (1.5 / R) * jz;
}

function ground(b, h) {
  grip(b, SLIDE * h);
  const g = hyp(b.vx, b.vz), d = ROLL * TUNE.grass * h;
  b.wy *= 1 - 2.5 * h;
  if (g <= d) { b.vx = b.vz = b.wx = b.wz = 0; return; }
  const f = 1 - d / g; b.vx *= f; b.vz *= f; b.wx *= f; b.wz *= f;
}

function bounceTurf(b) {
  b.y = R;
  const vn = -b.vy; if (vn <= 0) return;
  const e = clamp(0.66 - 0.011 * vn, 0.42, 0.66);
  grip(b, MU_BOUNCE * (1 + e) * vn);
  b.wy *= 0.75;
  b.vy = vn * e < 0.55 ? 0 : vn * e;
  b.bounced = vn;
}

function collideFrame(b, px) {
  const s = Math.sign(b.x) || 1, ax = Math.abs(b.x);
  if (ax < HALF_L - 1) return;
  const Q = R + 0.06;
  if (!b.inNet) {
    for (const pz of [-GOAL.halfW, GOAL.halfW]) {
      if (b.y > GOAL.h + 0.1) continue;
      const dx = b.x - s * HALF_L, dz = b.z - pz, d = hyp(dx, dz);
      if (d < Q && d > 1e-5) knock(b, dx / d, 0, dz / d, Q - d);
    }
    if (Math.abs(b.z) < GOAL.halfW) {
      const dx = b.x - s * HALF_L, dy = b.y - GOAL.h, d = hyp(dx, dy);
      if (d < Q && d > 1e-5) knock(b, dx / d, dy / d, 0, Q - d);
    }
  }
  const line = HALF_L + R;
  if (Math.abs(b.x) > line && Math.abs(px) <= line && !b.crossed) {
    const goal = Math.abs(b.z) < GOAL.halfW && b.y < GOAL.h;
    b.crossed = { side: s, goal };
    b.inNet = goal;
  }
  const back = HALF_L + GOAL.depth - 0.15;
  const hit = () => { const p = hyp(b.vx, b.vy, b.vz); if (p > 3 && !b.net) b.net = { x: b.x, y: b.y, z: b.z, power: p }; };
  if (b.inNet) {
    // the net gives, then drops the ball
    if (Math.abs(b.x) > back) { hit(); b.x = s * back; b.vx *= -0.1; b.vz *= 0.35; b.vy *= 0.4; b.wx *= 0.3; b.wy = 0; b.wz *= 0.3; }
    if (Math.abs(b.z) > GOAL.halfW - 0.1) { hit(); b.z = clamp(b.z, -GOAL.halfW + 0.1, GOAL.halfW - 0.1); b.vz *= -0.1; b.vx *= 0.5; }
    if (b.y > GOAL.h - 0.12) { hit(); b.y = GOAL.h - 0.12; b.vy *= -0.15; b.vx *= 0.7; }
    if (Math.abs(b.x) < HALF_L + 0.2 && b.vx * s < 0) { b.x = s * (HALF_L + 0.2); b.vx *= -0.1; }
  } else if (b.crossed && Math.abs(b.x) < back && Math.abs(b.z) < GOAL.halfW + 0.12 && b.y < GOAL.h) {
    hit(); b.z = Math.sign(b.z) * (GOAL.halfW + 0.12); b.vz *= -0.1; b.vx *= 0.3; // side netting, from outside
  }
}

function knock(b, nx, ny, nz, push) {
  b.x += nx * push; b.y += ny * push; b.z += nz * push;
  const vn = b.vx * nx + b.vy * ny + b.vz * nz;
  if (vn >= 0) return;
  b.vx -= 1.7 * vn * nx; b.vy -= 1.7 * vn * ny; b.vz -= 1.7 * vn * nz;
  b.wx *= 0.4; b.wy *= 0.4; b.wz *= 0.4; b.hitFrame = -vn;
}

/** Launch speed for a rolling ball (its spin carries part of the momentum, so drag bites 0.6 as hard) to cover d and still be moving at va, and the time it takes. */
export function rollSolve(d, va) {
  const a = ROLL * TUNE.grass; let v = Math.max(va, 0.05), t = 0;
  for (let s = 0; s < d; s += 0.5) {
    const h = Math.min(0.5, d - s), w = Math.sqrt(v * v + 2 * h * (a + 0.6 * dragK(v) * v * v));
    t += (2 * h) / (v + w); v = w;
  }
  return { v0: v, t };
}

const sim = makeBall();
const copy = (o) => Object.assign(sim, { x: 0, y: R, z: 0, wx: 0, wy: 0, wz: 0, inNet: false, crossed: null }, o);

/** Flight that comes down on (x,z) at height y. `back` is backspin, which holds the ball up and checks it on landing. */
export function lobSolve(from, x, z, y, angle, back = 0) {
  const dx = x - from.x, dz = z - from.z, d = Math.max(1, hyp(dx, dz)), ux = dx / d, uz = dz / d;
  const ca = Math.cos(angle), sa = Math.sin(angle); let lo = 3, hi = 48, t = 1;
  for (let i = 0; i < 13; i++) {
    const v = (lo + hi) / 2, b = copy({ y: from.y, vx: v * ca, vy: v * sa, vz: 0, wz: back }); t = 0;
    while (t < 6 && (b.vy > 0 || b.y > y) && !(b.y <= R && b.vy <= 0)) { stepBall(b, 0.03, false); t += 0.03; }
    if (b.x < d) lo = v; else hi = v;
  }
  const v = (lo + hi) / 2;
  return { vx: ux * v * ca, vy: v * sa, vz: uz * v * ca, wx: -uz * back, wy: 0, wz: ux * back, t };
}

/**
 * A strike at speed v that passes through (x,y,z), found by flying it and correcting the aim.
 * `rise` caps how far above the target it may climb: a soft shot then skids in low instead of looping.
 */
export function shotSolve(from, x, y, z, v, side = 0, top = 0, rise = 99) {
  const climb = Math.sqrt(2 * G * (y + rise)) / v;
  const d0 = Math.max(1, Math.abs(x - from.x)); let ay = y - from.y + 1.2, az = z - from.z, out;
  for (let i = 0; i < 10; i++) {
    const dx = x - from.x, l = hyp(dx, ay, az), ux = dx / l, uz = az / l;
    out = { vx: ux * v, vy: (ay / l) * v, vz: uz * v, wx: uz * top, wy: side, wz: -ux * top };
    const b = copy({ x: from.x, y: from.y, z: from.z, ...out }); let t = 0, px = b.x, py = b.y, pz = b.z;
    while (t < 3 && Math.abs(b.x - from.x) < d0) { px = b.x; py = b.y; pz = b.z; stepBall(b, 0.02, false); t += 0.02; }
    const f = clamp((d0 - Math.abs(px - from.x)) / (Math.abs(b.x - px) || 1), 0, 1);
    ay += (y - (py + (b.y - py) * f)) * 1.15; az += (z - (pz + (b.z - pz) * f)) * 0.95;
    ay = clamp(ay, -from.y * 0.5, hyp(d0, az) * climb);
  }
  return out;
}
