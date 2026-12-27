import { HALF_L, HALF_W, GOAL, BALL_R, clamp, lerp, hyp, wrap } from './constants.js';
import { rollSolve, lobSolve, shotSolve, setRoll } from './ball.js';
import { TUNE } from './tune.js';

const SHOTS = new Set(['shot', 'finesse', 'chip']);

/** Start a kick. The ball leaves after a short wind-up, once it is within reach of the foot. */
export function startKick(m, p, act) {
  if (p.pending || m.owner !== p) return;
  const shot = SHOTS.has(act.type), wait = p.hands ? 0.14 : shot ? 0.15 : act.type === 'lob' ? 0.1 : 0.07;
  const b = m.ball, side = (b.x - p.x) * -Math.sin(p.dir) + (b.z - p.z) * Math.cos(p.dir); // + = right foot
  const foot = shot ? (side < -0.22 ? 'L' : 'R') : side < -0.06 ? 'L' : 'R';
  const thrown = m.phase === 'restart' && m.restart.type === 'throwin';
  p.pending = { ...act, wait, age: 0 };
  p.kick = { type: thrown ? 'throwin' : p.hands ? (act.type === 'lob' || act.type === 'clear' ? 'punt' : 'throw') : shot ? (act.type === 'finesse' ? 'finesse' : 'shot') : act.type === 'lob' || act.type === 'clear' ? 'lob' : 'pass', t: 0, contact: wait, foot };
}

/** 1 = clean; rises with pressure, awkward body angle, speed and tiredness. */
function looseness(m, p, dx, dz) {
  const o = m.nearestOpp(p).d, body = Math.abs(wrap(Math.atan2(dz, dx) - p.dir));
  return m.teams[p.team].level.err * (1 + clamp(2 - o, 0, 1.4) * 0.4 + body * 0.25 + (hyp(p.vx, p.vz) / 9) * 0.25 + (1 - p.stamina) * 0.25);
}

/** 0 = clear lane, up to 1 per opponent standing in it. */
export function laneBlock(m, team, x0, z0, x1, z1) {
  const dx = x1 - x0, dz = z1 - z0, L = hyp(dx, dz) || 1; let sum = 0;
  for (const o of m.teams[1 - team].players) {
    if (o.off) continue;
    const s = ((o.x - x0) * dx + (o.z - z0) * dz) / L;
    if (s < 0.6 || s > L + 0.5) continue;
    const off = Math.abs((o.x - x0) * dz - (o.z - z0) * dx) / L, reach = 0.8 + Math.max(0, s - 2) * 0.28;
    if (off < reach) sum += 1 - off / reach;
  }
  return sum;
}

/**
 * The team-mate the stick is pointing at. Direction decides; how long the button was held only
 * separates men standing on nearly the same line (a longer hold finds the further one).
 */
export function pickTarget(m, p, dx, dz, kind, hold = 0.15) {
  const throwIn = m.phase === 'restart' && m.restart.type === 'throwin';
  const max = throwIn ? 24 : kind === 'pass' ? 46 : 62, dir = m.teams[p.team].dir, line = m.offsideOn ? m.offsideLine(p.team) : 99;
  const want = 9 + hold * 45, l = hyp(dx, dz) || 1; let best = null, bs = 1e9;
  for (const q of m.active(p.team)) {
    if (q === p) continue;
    const ex = q.x + q.vx * 0.3 - p.x, ez = q.z + q.vz * 0.3 - p.z, d = hyp(ex, ez);
    if (d < 2 || d > max) continue;
    const ang = Math.acos(clamp((ex * dx + ez * dz) / (d * l), -1, 1)) * 57.3;
    if (ang > (d < 8 ? 65 : 48)) continue;
    let s = ang + Math.abs(d - want) * 0.22 + (q.role === 'GK' ? 14 : 0);
    if (q.x * dir > line + 0.4) s += kind === 'through' ? 14 : 6;
    if (kind === 'through') s -= q.runT > 0 ? 9 : q.role === 'FW' ? 4 : 0;
    if (s < bs) { bs = s; best = q; }
  }
  return best;
}

/**
 * How much of the distance a pass gets. Normally all of it: power is worked out for you.
 * Only a really light tap at someone far away falls short, and he has to come and get it.
 */
export function reachOf(d, hold) {
  const need = clamp((d - 14) / 30, 0, 1) * 0.1 * TUNE.tapShort;
  return hold >= need ? 1 : lerp(0.55, 0.9, hold / need);
}

function launch(m, p, k, info, power, header) {
  const b = m.ball;
  b.wx = 0; b.wy = 0; b.wz = 0;
  Object.assign(b, { vx: k.vx, vy: k.vy, vz: k.vz });
  if (k.wx !== undefined) { b.wx = k.wx; b.wy = k.wy; b.wz = k.wz; } else setRoll(b, 0.95);
  if (!header && !p.hands) b.y = Math.max(BALL_R, Math.min(b.y, 0.6));
  if (!p.kick || p.kick.type === 'trap' || p.kick.type === 'touch') p.kick = { type: header ? 'header' : info.shot ? 'shot' : 'pass', t: 0.06, contact: 0.06, foot: 'R' };
  if (!header && hyp(k.vx, k.vz) > 1) p.dir = wrap(p.dir + clamp(wrap(Math.atan2(k.vz, k.vx) - p.dir), -0.9, 0.9));
  m.kicked(p, info);
  m.emit(info.shot ? 'shot' : 'kick', { p, power });
}

export function performKick(m, p, act, header = false) {
  const b = m.ball, r = m.rng, dir = m.teams[p.team].dir;
  let { type, dx, dz } = act; const power = act.power, hold = act.hold ?? 0.3;
  const l = hyp(dx, dz); if (l < 0.01) { dx = Math.cos(p.dir); dz = Math.sin(p.dir); } else { dx /= l; dz /= l; }
  const restart = m.phase === 'restart' ? m.restart.type : null;
  const gx = m.goalX(p.team), toGoal = hyp(gx - b.x, b.z);
  if (restart === 'throwin') type = type === 'pass' ? 'pass' : 'lob';
  if (restart === 'penalty' && type !== 'finesse' && type !== 'chip') type = 'shot';
  if (p.hands && SHOTS.has(type)) type = 'clear';
  if (SHOTS.has(type) && toGoal > 48) type = 'clear';
  const human = act.human, loose = looseness(m, p, dx, dz) * (human ? 1 - (SHOTS.has(type) ? 0.5 * TUNE.shotAssist : 0.65 * TUNE.passAssist) : 1);

  if (SHOTS.has(type)) return strike(m, p, { ...act, type, dx, dz }, { header, loose, toGoal, gx, dir });

  if (type === 'clear') {
    const a = Math.atan2(dz, dx) + r.gauss() * 0.08 * loose, d = p.hands ? 42 + power * 14 : 26 + power * 26;
    return launch(m, p, lobSolve(b, b.x + Math.cos(a) * d, b.z + Math.sin(a) * d, 0.3, 0.72, 20), {}, 0.8, header);
  }

  const q = act.target && !act.target.off ? act.target : pickTarget(m, p, dx, dz, type, hold);
  const sigma = 0.02 * loose * (1.6 - p.pass), a0 = r.gauss() * sigma;
  const spun = (x, z) => [b.x + (x - b.x) * Math.cos(a0) - (z - b.z) * Math.sin(a0), b.z + (x - b.x) * Math.sin(a0) + (z - b.z) * Math.cos(a0)];
  const inside = (x, z) => [clamp(x, -HALF_L + 1, HALF_L - 1), clamp(z, -HALF_W + 0.8, HALF_W - 0.8)];

  if (type === 'lob' || (p.hands && type === 'through')) {
    const cross = restart === 'corner' || (Math.abs(b.z) > 13 && b.x * dir > 24 && (!q || hyp(gx - q.x, q.z) < 22));
    const D = q ? hyp(q.x - b.x, q.z - b.z) : 12 + power * 34;
    const angle = restart === 'throwin' ? 0.5 : cross ? 0.46 : clamp(0.86 - D * 0.007, 0.5, 0.8), back = cross ? 8 : 26, drop = q ? (cross ? 1.7 : 0.6) : 0.2;
    let x, z, t = 1.3;
    if (q) for (let i = 0; i < 3; i++) { x = q.x + q.vx * Math.min(t, 1.6) * 0.75 + (cross ? dir * 0.8 : 0); z = q.z + q.vz * Math.min(t, 1.6) * 0.75; t = lobSolve(b, x, z, drop, angle, back).t; }
    else { x = b.x + dx * D; z = b.z + dz * D; }
    if (q && human && !restart) { const f = reachOf(D, hold); x = lerp(b.x, x, f); z = lerp(b.z, z, f); }
    const cap = restart === 'throwin' ? 24 : 70, d = hyp(x - b.x, z - b.z); if (d > cap) { x = lerp(b.x, x, cap / d); z = lerp(b.z, z, cap / d); }
    const s = d * sigma * 0.9; [x, z] = inside(x + r.gauss() * s, z + r.gauss() * s);
    return launch(m, p, lobSolve(b, x, z, drop, angle, back), { receiver: q, pass: !!q }, 0.6, header);
  }

  // along the ground
  let x, z, va = 2;
  if (q) {
    const D = hyp(q.x - b.x, q.z - b.z), zip = TUNE.passSpeed * (human ? 1 : 1.05); let t = 0.6;
    if (type === 'through') {
      // roll it into the space he is running to: mostly towards goal, bent by the stick
      let hx = dir * 0.75 + dx * 0.55, hz = dz * 0.55 - Math.sign(q.z) * 0.05; const h = hyp(hx, hz) || 1; hx /= h; hz /= h;
      const want = 5 + (human ? clamp(hold / 0.5, 0, 1) : 0.35) * 11; va = 3.6 * zip;
      let run = want; for (let i = 0; i < 4; i++) { [x, z] = inside(q.x + hx * run, q.z + hz * run); x = clamp(x, -HALF_L + 4, HALF_L - 5); t = rollSolve(hyp(x - b.x, z - b.z), va).t; run = clamp(Math.min(want, 1 + t * 8), 4, 18); }
      q.runT = 2.2;
    } else {
      va = (8 + Math.min(D, 30) * 0.05 + (human ? clamp(hold / 0.45, 0, 1) * 3 : 1)) * zip;
      for (let i = 0; i < 4; i++) { const k = Math.min(t, 1.1) * 0.9; x = q.x + q.vx * k; z = q.z + q.vz * k; t = rollSolve(hyp(x - b.x, z - b.z), va).t; }
      if (human && !restart) { const f = reachOf(D, hold); if (f < 1) { x = lerp(b.x, x, f); z = lerp(b.z, z, f); va = 0.4; } }
    }
  } else { const d = 10 + power * 26; x = b.x + dx * d; z = b.z + dz * d; }
  [x, z] = inside(...spun(x, z));
  const d = hyp(x - b.x, z - b.z) || 1, info = { receiver: q, pass: !!q, lead: q && type === 'through' ? { x, z } : null };
  if (p.hands || header) { // roll it out, or nod it down
    const k = lobSolve(b, x, z, 0.3, restart === 'throwin' ? 0.3 : 0.14, 0), c = Math.min(1, (header ? 13 : 24) / hyp(k.vx, k.vz));
    k.vx *= c; k.vz *= c; return launch(m, p, k, info, 0.35, header);
  }
  const v = clamp(rollSolve(d, va).v0 * (1 + r.gauss() * 0.02 * loose), 3.5, 30);
  launch(m, p, { vx: ((x - b.x) / d) * v, vy: d > 26 ? 1.1 : 0, vz: ((z - b.z) / d) * v }, info, clamp(v / 32, 0.25, 0.8), header);
}

/**
 * Where on the goal line a shot is aimed, -1..1 across the goal. The stick is read as a real direction from
 * the ball: point at the far post and it goes to the far post. Assist nudges it off the keeper's chest.
 */
export function shotAim(m, p, dx, dz) {
  const b = m.ball, gx = m.goalX(p.team), dir = m.teams[p.team].dir;
  if (dx * dir < 0.15) return Math.sign(dz || -b.z || 1) * 0.85;
  const hit = clamp((b.z + (dz / dx) * (gx - b.x)) / GOAL.halfW, -1.6, 1.6);
  const corner = Math.sign(hit) * Math.min(0.84, Math.abs(hit) ** 0.45 * 0.84);
  return clamp(lerp(clamp(hit, -1.25, 1.25), corner, TUNE.shotAssist), -1.25, 1.25);
}

function strike(m, p, act, { header, loose, toGoal, gx, dir }) {
  const b = m.ball, r = m.rng, P = clamp(act.power, 0, 1), fin = act.type === 'finesse';
  const aim = act.aim ?? shotAim(m, p, act.dx, act.dz);
  // The longer the hold, the harder and higher. Past the red mark it starts to sail over.
  let ty = 0.14 + 1.8 * P ** 1.5 + (P > 0.86 ? ((P - 0.86) / 0.14) ** 1.5 * 0.55 : 0);
  let v = (fin ? 16 + 11 * P : 15 + 18.5 * P ** 0.8 + p.shot * 1.5) * TUNE.shotPower;
  if (header) { v = 11 + 7 * P; ty = Math.min(ty, 1.8); }
  const e = 0.04 * loose * (1.6 - p.shot) * (fin ? 0.75 : 1) * (0.7 + P * 0.7);
  const tz = aim * GOAL.halfW + r.gauss() * e * toGoal; ty = Math.max(0.12, ty + r.gauss() * e * toGoal * 0.6);
  const info = { shot: { p, team: p.team, id: m.kickId, power: P } };
  if (act.type === 'chip') return launch(m, p, lobSolve(b, gx, clamp(tz * 0.6, -2.6, 2.6), 1.1 + P * 0.9, 0.82, 30), info, 0.5, header);
  // finesse starts outside the post and bends back in; a full-blooded shot dips a little
  const bend = fin ? Math.sign(tz - b.z || 1) * dir * 48 * TUNE.curl : r.gauss() * 5, dip = fin || header ? 0 : 12 * P;
  launch(m, p, shotSolve(b, gx, ty, tz, v, bend, dip, fin ? 1.3 : 0.35 + P * 0.6), info, 0.5 + P * 0.5, header);
}

/** First contact with a ball in the air. */
export function headBall(m, p) {
  const b = m.ball, dir = m.teams[p.team].dir, dist = hyp(m.goalX(p.team) - b.x, b.z);
  if (p.queued) { const q = p.queued; p.queued = null; return performKick(m, p, q, b.y > 1.15); }
  if (b.x * dir < -22) return performKick(m, p, { type: 'clear', dx: dir, dz: Math.sign(b.z) * 0.8, power: 0 }, true);
  if (dist < 13) return performKick(m, p, { type: 'shot', dx: dir, dz: 0, power: 0.25 + m.rng() * 0.4, aim: (m.rng() * 2 - 1) * 0.85 }, true);
  performKick(m, p, { type: 'pass', dx: dir * 0.6, dz: -Math.sign(b.z) * 0.4, power: 0 }, true);
}
