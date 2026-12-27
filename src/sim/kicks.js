import { HALF_L, HALF_W, GOAL, BALL_R, clamp, hyp, wrap } from './constants.js';
import { rollSolve, lobSolve, shotSolve } from './ball.js';

/** Queue a kick with a short wind-up. act: {type, dx, dz, power, target?} */
export function startKick(m, p, act) {
  if (p.pending || m.owner !== p) return;
  const shot = act.type === 'shot' || act.type === 'finesse' || act.type === 'chip';
  p.pending = { ...act, wait: p.hands ? 0.12 : shot ? 0.13 : 0.05 };
  p.kick = { t: shot ? 0 : 0.08, type: p.hands ? 'throw' : shot ? 'shot' : 'pass' };
}

/** 1 = no error multiplier; rises with pressure, awkward body angle and tiredness. */
function looseness(m, p, dx, dz) {
  const o = m.nearestOpp(p).d;
  const body = Math.abs(wrap(Math.atan2(dz, dx) - p.dir));
  return m.teams[p.team].level.err * (1 + clamp(2.2 - o, 0, 1.6) * 0.45 + body * 0.35 + (1 - p.stamina) * 0.3);
}

export function pickTarget(m, p, dx, dz, kind, power) {
  const want = (kind === 'lob' ? 16 : 9) + power * (kind === 'lob' ? 38 : 30);
  const max = m.phase === 'restart' && m.restart.type === 'throwin' ? 24 : kind === 'lob' ? 62 : 48;
  const line = m.offsideLine(p.team), dir = m.teams[p.team].dir;
  let best = null, bs = 1e9;
  for (const q of m.active(p.team)) {
    if (q === p) continue;
    const ex = q.x + q.vx * 0.4 - p.x, ez = q.z + q.vz * 0.4 - p.z, d = hyp(ex, ez);
    if (d < 2.5 || d > max) continue;
    const ang = Math.acos(clamp((ex * dx + ez * dz) / d, -1, 1));
    if (ang > 0.95) continue;
    let s = ang * 26 + Math.abs(d - want) * 0.32 + (q.role === 'GK' ? 8 : 0);
    if (q.x * dir > line + 0.3) s += 7;
    if (kind === 'through') s -= q.runT > 0 ? 5 : q.role === 'FW' ? 3 : 0;
    if (kind !== 'lob') s += laneBlock(m, p.team, p.x, p.z, q.x, q.z) * 4;
    if (s < bs) { bs = s; best = q; }
  }
  return best;
}

/** 0 = clear lane, up to 1 per opponent standing in it. */
export function laneBlock(m, team, x0, z0, x1, z1) {
  const dx = x1 - x0, dz = z1 - z0, L = hyp(dx, dz) || 1;
  let sum = 0;
  for (const o of m.teams[1 - team].players) {
    if (o.off) continue;
    const s = ((o.x - x0) * dx + (o.z - z0) * dz) / L;
    if (s < 0.6 || s > L + 0.5) continue;
    const off = Math.abs((o.x - x0) * dz - (o.z - z0) * dx) / L;
    const reach = 1 + s * 0.25;
    if (off < reach) sum += 1 - off / reach;
  }
  return sum;
}

function launch(m, p, vx, vy, vz, spin, info, power, header) {
  const b = m.ball;
  b.vx = vx; b.vy = vy; b.vz = vz; b.spin = spin;
  if (!header && !p.hands) b.y = Math.max(BALL_R, Math.min(b.y, 0.5));
  if (!p.kick) p.kick = { t: 0.13, type: header ? 'header' : info.shot ? 'shot' : 'pass' };
  if (!header && hyp(vx, vz) > 1) p.dir = wrap(p.dir + clamp(wrap(Math.atan2(vz, vx) - p.dir), -1.1, 1.1));
  m.kicked(p, info);
  m.emit(info.shot ? 'shot' : 'kick', { p, power });
}

export function performKick(m, p, act, header = false) {
  const b = m.ball, r = m.rng, team = m.teams[p.team], dir = team.dir;
  let { type, dx, dz, power } = act;
  const l = hyp(dx, dz); if (l < 0.01) { dx = Math.cos(p.dir); dz = Math.sin(p.dir); } else { dx /= l; dz /= l; }
  const restart = m.phase === 'restart' ? m.restart.type : null;
  const gx = m.goalX(p.team), toGoal = hyp(gx - b.x, b.z);
  if (restart === 'throwin') type = type === 'pass' ? 'pass' : 'lob';
  if (restart === 'penalty' && type !== 'finesse' && type !== 'chip') type = 'shot';
  if (p.hands && ['shot', 'finesse', 'chip'].includes(type)) type = 'clear';
  if (['shot', 'finesse', 'chip'].includes(type) && toGoal > 45) type = 'clear';
  const loose = looseness(m, p, dx, dz);

  if (type === 'shot' || type === 'finesse' || type === 'chip') {
    // Aim comes from the stick's sideways component; a neutral stick picks the far side.
    const aim = act.aim ?? (Math.abs(dz) > 0.22 ? Math.sign(dz) * clamp(0.35 + Math.abs(dz) * 0.75, 0, 0.92) : -Math.sign(b.z || 1) * 0.55);
    let tz = aim * GOAL.halfW, ty = 0.25 + power * power * 2.55 + Math.max(0, power - 0.88) * 9;
    let v = (type === 'finesse' ? 18.5 : 20) + power * (type === 'finesse' ? 7 : 12) + p.shot * 2;
    const e = 0.036 * loose * (1.55 - p.shot) * (type === 'finesse' ? 0.75 : 1) * (0.75 + power * 0.6);
    if (header) { v = 12 + power * 6; ty *= 0.8; }
    tz += r.gauss() * e * toGoal * 1.25; ty = Math.max(0.12, ty + r.gauss() * e * toGoal * 0.7);
    const spin = type === 'finesse' ? Math.sign(tz - b.z || 1) * dir * -46 : r.gauss() * 6;
    let k;
    if (type === 'chip') k = lobSolve(b, gx, clamp(tz * 0.5, -2.4, 2.4), 1.2 + power + r.gauss() * 0.4, 0.72);
    else k = shotSolve(b, gx, ty, tz, v, spin);
    m.release(p);
    return launch(m, p, k.vx, k.vy, k.vz, type === 'chip' ? 0 : spin, { shot: { p, team: p.team, id: m.kickId } }, 0.55 + power * 0.45, header);
  }

  if (type === 'clear') {
    const a = Math.atan2(dz, dx) + r.gauss() * 0.1 * loose, d = p.hands ? 42 + power * 14 : 28 + power * 24;
    const k = lobSolve(b, b.x + Math.cos(a) * d, b.z + Math.sin(a) * d, 0.3, 0.72);
    return launch(m, p, k.vx, k.vy, k.vz, 0, {}, 0.8, header);
  }

  const kind = type;
  const q = act.target && !act.target.off ? act.target : pickTarget(m, p, dx, dz, kind, power);
  const err = r.gauss() * 0.034 * loose * (1.6 - p.pass);
  const rot = (x, z) => [b.x + (x - b.x) * Math.cos(err) - (z - b.z) * Math.sin(err), b.z + (x - b.x) * Math.sin(err) + (z - b.z) * Math.cos(err)];

  if (type === 'lob' || p.hands && type === 'through') {
    const wide = Math.abs(b.z) > 13 && b.x * dir > 22;
    const cross = wide || restart === 'corner';
    const angle = restart === 'throwin' ? 0.55 : cross ? 0.5 : 0.68;
    let x, z, t = 1.4;
    if (q) {
      for (let i = 0; i < 2; i++) {
        x = q.x + q.vx * t * 0.8 + (cross ? dir * 0.8 : 0); z = q.z + q.vz * t * 0.8;
        t = lobSolve(b, x, z, 1.5, angle).t;
      }
    } else { const d = 14 + power * 34; x = b.x + dx * d; z = b.z + dz * d; }
    const reach = restart === 'throwin' ? 24 : 70, d = hyp(x - b.x, z - b.z);
    if (d > reach) { x = b.x + ((x - b.x) / d) * reach; z = b.z + ((z - b.z) / d) * reach; }
    const spread = d * 0.035 * loose * (1.6 - p.pass);
    x = clamp(x + r.gauss() * spread, -HALF_L + 1, HALF_L - 1); z = clamp(z + r.gauss() * spread, -HALF_W + 1, HALF_W - 1);
    const k = lobSolve(b, x, z, q ? (cross ? 1.75 : 0.9) : 0.2, angle);
    return launch(m, p, k.vx, k.vy, k.vz, 0, { receiver: q, pass: !!q }, 0.6, header);
  }

  // ground pass or through ball
  let x, z, va = 5.2;
  if (q) {
    let t = 0.6;
    for (let i = 0; i < 3; i++) {
      if (type === 'through') {
        va = 3.4;
        const run = clamp(4 + t * 5 + power * 6, 5, 17);
        // run into space towards goal, bending with the stick
        x = q.x + (dir * 0.86 + dx * 0.25) * run; z = q.z + (dz * 0.45 - Math.sign(q.z) * 0.06) * run;
        x = clamp(x, -HALF_L + 3, HALF_L - 5);
      } else { x = q.x + q.vx * t * 0.85; z = q.z + q.vz * t * 0.85; va = 5 + power * 3.5; }
      t = rollSolve(hyp(x - b.x, z - b.z), va).t;
    }
    if (type === 'through') q.runT = 2;
  } else { const d = 9 + power * 28; x = b.x + dx * d; z = b.z + dz * d; va = 2; }
  z = clamp(z, -HALF_W + 0.8, HALF_W - 0.8);
  [x, z] = rot(x, z);
  const d = hyp(x - b.x, z - b.z) || 1;
  if (p.hands || header) { // throw or nod it down
    const k = lobSolve(b, x, z, 0.3, restart === 'throwin' ? 0.25 : 0.12), c = Math.min(1, (header ? 13 : 24) / hyp(k.vx, k.vz));
    return launch(m, p, k.vx * c, k.vy, k.vz * c, 0, { receiver: q, pass: !!q }, 0.35, header);
  }
  const v = clamp(rollSolve(d, va).v0 * (1 + r.gauss() * 0.03 * loose), 6, 29);
  launch(m, p, ((x - b.x) / d) * v, d > 24 ? 0.9 : 0, ((z - b.z) / d) * v, 0, { receiver: q, pass: !!q }, clamp(v / 32, 0.25, 0.8), header);
}

/** First contact with a ball in the air. */
export function headBall(m, p) {
  const b = m.ball, dir = m.teams[p.team].dir, gx = m.goalX(p.team);
  if (p.queued) { const q = p.queued; p.queued = null; return performKick(m, p, q, true); }
  const adv = b.x * dir, dist = hyp(gx - b.x, b.z);
  if (adv < -22) return performKick(m, p, { type: 'clear', dx: dir, dz: Math.sign(b.z) * 0.8, power: 0 }, true);
  if (dist < 13 && !m.userOf(p)) return performKick(m, p, { type: 'shot', dx: dir, dz: 0, power: 0.25 + m.rng() * 0.3, aim: (m.rng() * 2 - 1) * 0.85 }, true);
  performKick(m, p, { type: 'pass', dx: dir * 0.6, dz: -Math.sign(b.z) * 0.4, power: 0 }, true);
}
